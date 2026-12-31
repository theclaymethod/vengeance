"""Train and compare Option A (Concat) vs Option B (FiLM) Material-Conditioned
Neural Light Transport MLPs (<48 KiB FP32 each) using MLX on Apple Silicon.

Both models predict linear HDR incoming diffuse indirect irradiance E_ind / pi
(Cycles DiffInd pass) given:
  (world_pos, normal, sun_dir, floor_albedo_rgb, wall_albedo_rgb, floor_roughness)

Exports WGSL-ready vec4f-packed FP32 weights:
  assets/weights_concat.f32
  assets/weights_film.f32
  assets/model_meta.json
"""

import json
import math
import time
from pathlib import Path

import mlx.core as mx
import mlx.optimizers as optim
import numpy as np
from mlx import nn

import scene_def as sd

ROOT = Path(__file__).resolve().parent
WORK = ROOT / ".scratch"
ASSETS = ROOT / "assets"
ASSETS.mkdir(exist_ok=True)


def encode_spatial_np(pos: np.ndarray, nrm: np.ndarray, tag: np.ndarray, sun: np.ndarray) -> np.ndarray:
    """Exact 32-float spatial feature encoder (8 vec4fs). Keep in lockstep with studio.wgsl."""
    pos = pos.astype(np.float32)
    nrm = nrm.astype(np.float32)
    nlen = np.maximum(np.linalg.norm(nrm, axis=-1, keepdims=True), 1e-6)
    n = nrm / nlen
    sdir = sun.astype(np.float32)
    sdir = sdir / np.maximum(np.linalg.norm(sdir, axis=-1, keepdims=True), 1e-6)

    # Normalized room coordinates ~[-1, 1]
    pn = np.stack([
        pos[..., 0] / 2.2,
        (pos[..., 1] + 0.2) / 2.4,
        (pos[..., 2] - 1.4) / 1.4,
    ], axis=-1)

    statue_c = np.array([sd.STATUE_XY[0], sd.STATUE_XY[1], 1.38], dtype=np.float32)
    win_c = np.array([sd.ROOM_X_MAX, 0.5 * (sd.WIN_Y_MIN + sd.WIN_Y_MAX), 0.5 * (sd.WIN_Z_MIN + sd.WIN_Z_MAX)], dtype=np.float32)

    d_statue = np.linalg.norm(pos - statue_c, axis=-1) / 3.0
    d_win = np.linalg.norm(pos - win_c, axis=-1) / 5.0

    # Analytical sunlit patch centroid on floor (Z = 0)
    t_hit = win_c[2] / np.maximum(sdir[..., 2], 0.1)
    spot_x = win_c[0] - sdir[..., 0] * t_hit
    spot_y = win_c[1] - sdir[..., 1] * t_hit
    spot = np.stack([spot_x, spot_y, np.zeros_like(spot_x)], axis=-1)
    dv = pos - spot
    d_spot = np.linalg.norm(dv, axis=-1)
    to_spot = -dv / np.maximum(d_spot[..., None], 1e-4)

    ndotl = np.sum(n * sdir, axis=-1)
    ndot_spot = np.sum(n * to_spot, axis=-1)
    down = np.maximum(0.0, -n[..., 2])
    h_inv = np.clip(1.0 - pos[..., 2] / sd.ROOM_Z_MAX, 0.0, 1.0)
    t_norm = tag.astype(np.float32) / 4.0

    sin1 = np.sin(math.pi * pn)
    cos1 = np.cos(math.pi * pn)
    sin2 = np.sin(2.0 * math.pi * pn)
    cos2 = np.cos(2.0 * math.pi * pn)

    return np.concatenate([
        pn, d_statue[..., None],
        n, ndotl[..., None],
        sdir, t_norm[..., None],
        sin1, (d_win)[..., None],
        cos1, (d_spot / 5.0)[..., None],
        sin2, ndot_spot[..., None],
        cos2, down[..., None],
        to_spot, h_inv[..., None],
    ], axis=-1).astype(np.float32)


def encode_material_np(mat7: np.ndarray) -> np.ndarray:
    """Exact 8-float material vector (2 vec4fs): [floor_rgb, rough, wall_rgb, rough^2]."""
    mat7 = mat7.astype(np.float32)
    r = mat7[..., 6:7]
    return np.concatenate([
        mat7[..., 0:3], r,
        mat7[..., 3:6], r * r,
    ], axis=-1).astype(np.float32)


def pack_linear_vec4(weight_mx: mx.array, bias_mx: mx.array) -> np.ndarray:
    """Pack Linear(in_dim, out_dim) into WGSL-friendly vec4f blocks:
    First out_dim floats (out_dim/4 vec4fs) are bias.
    Then for each output group g in [0, out_dim/4), store in_dim vec4fs of
    (W[4g, j], W[4g+1, j], W[4g+2, j], W[4g+3, j]).
    """
    W = np.asarray(weight_mx, dtype=np.float32)  # (out_dim, in_dim)
    b = np.asarray(bias_mx, dtype=np.float32)    # (out_dim,)
    out_dim, in_dim = W.shape
    assert out_dim % 4 == 0 and in_dim % 4 == 0, f"Shape must be /4 aligned: {W.shape}"
    g_count = out_dim // 4
    w_blocks = W.reshape(g_count, 4, in_dim).transpose(0, 2, 1).ravel()
    return np.concatenate([b, w_blocks]).astype(np.float32)


class ConcatMLP(nn.Module):
    """Option A: Direct concatenation [spatial(32), material(8)] -> 56 -> 56 -> 56 -> 4."""

    def __init__(self, in_s=32, in_m=8, width=56, out_dim=4):
        super().__init__()
        self.width = width
        self.l1 = nn.Linear(in_s + in_m, width)
        self.l2 = nn.Linear(width, width)
        self.l3 = nn.Linear(width, width)
        self.l4 = nn.Linear(width, out_dim)

    def __call__(self, s, m):
        x = mx.concatenate([s, m], axis=-1)
        x = nn.silu(self.l1(x))
        x = nn.silu(self.l2(x))
        x = nn.silu(self.l3(x))
        return self.l4(x)

    def export_f32(self) -> np.ndarray:
        parts = [
            pack_linear_vec4(self.l1.weight, self.l1.bias),
            pack_linear_vec4(self.l2.weight, self.l2.bias),
            pack_linear_vec4(self.l3.weight, self.l3.bias),
            pack_linear_vec4(self.l4.weight, self.l4.bias),
        ]
        return np.concatenate(parts).astype(np.float32)


class FiLMMLP(nn.Module):
    """Option B: FiLM Material-Modulated MLP.

    Spatial backbone: 32 -> 48 -> 48 -> 48 -> 4.
    Material FiLM encoder: affine map 8 -> 288 (3 * 2 * 48), producing (gamma, beta)
    per hidden layer directly proportional to (floor_rgb, wall_rgb, roughness, roughness^2).
    """

    def __init__(self, in_s=32, in_m=8, width=48, out_dim=4):
        super().__init__()
        self.width = width
        self.l1 = nn.Linear(in_s, width)
        self.l2 = nn.Linear(width, width)
        self.l3 = nn.Linear(width, width)
        self.l4 = nn.Linear(width, out_dim)
        # Affine FiLM generator: [gamma1, beta1, gamma2, beta2, gamma3, beta3]
        self.film = nn.Linear(in_m, 6 * width)
        # Initialize FiLM near identity (gamma = 1, beta = 0)
        b_init = np.zeros(6 * width, dtype=np.float32)
        for k in (0, 2, 4):
            b_init[k * width : (k + 1) * width] = 1.0
        self.film.bias = mx.array(b_init)
        self.film.weight = self.film.weight * 0.1

    def __call__(self, s, m):
        gb = self.film(m)
        w = self.width
        g1, b1 = gb[..., 0:w], gb[..., w : 2 * w]
        g2, b2 = gb[..., 2 * w : 3 * w], gb[..., 3 * w : 4 * w]
        g3, b3 = gb[..., 4 * w : 5 * w], gb[..., 5 * w : 6 * w]
        h = nn.silu(g1 * self.l1(s) + b1)
        h = nn.silu(g2 * self.l2(h) + b2)
        h = nn.silu(g3 * self.l3(h) + b3)
        return self.l4(h)

    def export_f32(self) -> np.ndarray:
        parts = [
            pack_linear_vec4(self.l1.weight, self.l1.bias),
            pack_linear_vec4(self.l2.weight, self.l2.bias),
            pack_linear_vec4(self.l3.weight, self.l3.bias),
            pack_linear_vec4(self.l4.weight, self.l4.bias),
            pack_linear_vec4(self.film.weight, self.film.bias),
        ]
        return np.concatenate(parts).astype(np.float32)


def soft_nonneg(z):
    # Smoothly map linear MLP output to non-negative irradiance (exact softplus / clamp).
    # Using ReLU/max(0, z) gives crisp zeros & super fast WGSL, and we also train cleanly.
    return mx.maximum(z, 0.0)


def load_eval_validation():
    """Load Cycles GT validation pixels strictly for reporting (NEVER trained on!)."""
    items = []
    for p in sd.UNSEEN_PRESETS:
        npz = WORK / "eval" / f"gt_{p['id']}.npz"
        if not npz.exists():
            continue
        d = np.load(npz)
        pos = d["Position"].reshape(-1, 3)
        nrm = d["Normal"].reshape(-1, 3)
        ind = d["DiffInd"].astype(np.float32).reshape(-1, 3)
        idx = d["IndexMA"].reshape(-1)
        nlen = np.linalg.norm(nrm, axis=1)
        valid = (nlen > 0.5) & np.isfinite(ind).all(axis=1)
        sdir = sd.sun_direction_to_light(p["sun_azimuth_deg"], p["sun_elevation_deg"])
        mat7 = np.array([*p["floor_rgb"], *p["wall_rgb"], p["floor_roughness"]], dtype=np.float32)
        s_feat = encode_spatial_np(pos[valid], nrm[valid], idx[valid], np.broadcast_to(sdir, (valid.sum(), 3)))
        m_feat = encode_material_np(np.broadcast_to(mat7, (valid.sum(), 7)))
        items.append((p["id"], s_feat, m_feat, np.clip(ind[valid], 0.0, 12.0)))
    return items


def train_variant(name, model, s_all, m_all, y_all, steps=6500, batch_size=8192, seed=42):
    mx.random.seed(seed)
    t0 = time.perf_counter()
    n_samples = len(y_all)
    lr = optim.cosine_decay(3.2e-3, steps, end=1.2e-4)
    opt = optim.Adam(learning_rate=lr)

    def loss_fn(net, sb, mb, yb):
        pred = mx.maximum(net(sb, mb), 0.0)[..., :3]
        err = pred - yb
        # Linear Charbonnier + mild sqrt-space perceptual error so dark underside & bright ceiling both match!
        l_lin = mx.mean(err * err + 0.025 * mx.sqrt(err * err + 1e-6))
        l_log = mx.mean((mx.sqrt(pred + 1e-4) - mx.sqrt(yb + 1e-4)) ** 2)
        return l_lin + 0.12 * l_log

    val_and_grad = nn.value_and_grad(model, loss_fn)
    state = [model.state, opt.state, mx.random.state]

    def step_fn(s_data, m_data, y_data):
        ids = mx.random.randint(0, n_samples, (batch_size,))
        loss, grads = val_and_grad(model, s_data[ids], m_data[ids], y_data[ids])
        opt.update(model, grads)
        return loss

    compiled_step = mx.compile(step_fn, inputs=state, outputs=state)
    for i in range(steps):
        loss = compiled_step(s_all, m_all, y_all)
        mx.eval(state, loss)
        if i % 1300 == 0 or i == steps - 1:
            print(f"[{name:6s}] step {i:4d}/{steps}: loss={loss.item():.6f} ({time.perf_counter()-t0:.1f}s)", flush=True)

    train_s = time.perf_counter() - t0
    packed = model.export_f32()
    kib = packed.nbytes / 1024.0
    assert kib < 48.0, f"{name} exceeded 48 KiB cap: {kib:.2f} KiB"
    out_path = ASSETS / f"weights_{name}.f32"
    packed.tofile(out_path)
    print(f"[{name:6s}] exported {out_path.name}: {len(packed)} floats = {packed.nbytes} B ({kib:.2f} KiB) in {train_s:.2f}s", flush=True)
    return {"name": name, "floats": int(len(packed)), "bytes": int(packed.nbytes), "kib": round(float(kib), 3), "train_s": round(float(train_s), 2)}


def eval_indirect_metrics(model, val_items):
    rows = {}
    for pid, sf, mf, y in val_items:
        pred = np.asarray(mx.maximum(model(mx.array(sf), mx.array(mf)), 0.0)[..., :3], dtype=np.float32)
        err = pred - y
        mse = float(np.mean(err ** 2))
        l1 = float(np.mean(np.abs(err)))
        psnr = float(-10.0 * np.log10(max(mse, 1e-8)))
        rows[pid] = {"psnr_db": round(psnr, 3), "l1": round(l1, 5), "mse": round(mse, 6)}
    mean_psnr = float(np.mean([r["psnr_db"] for r in rows.values()]))
    mean_l1 = float(np.mean([r["l1"] for r in rows.values()]))
    return {"mean_psnr_db": round(mean_psnr, 3), "mean_l1": round(mean_l1, 5), "per_preset": rows}


def main():
    ds_path = WORK / "train" / "dataset.npz"
    print(f"Loading {ds_path}...", flush=True)
    d = np.load(ds_path)
    s_np = encode_spatial_np(d["pos"], d["nrm"], d["tag"], d["sun"])
    m_np = encode_material_np(d["mat"])
    y_np = d["ind"].astype(np.float32)
    print(f"Dataset ready: {len(y_np):,} samples | spatial={s_np.shape[1]} | material={m_np.shape[1]}", flush=True)

    # Check mean/std sanity
    print(f"Target DiffInd range: min={y_np.min():.3f}, mean={y_np.mean():.3f}, p99={np.percentile(y_np, 99):.3f}, max={y_np.max():.3f}", flush=True)

    s_all = mx.array(s_np)
    m_all = mx.array(m_np)
    y_all = mx.array(y_np)
    mx.eval(s_all, m_all, y_all)

    val_items = load_eval_validation()

    # Option A: Concat MLP
    mx.random.seed(101)
    model_a = ConcatMLP()
    meta_a = train_variant("concat", model_a, s_all, m_all, y_all, steps=7000, batch_size=8192, seed=101)
    eval_a = eval_indirect_metrics(model_a, val_items)
    meta_a["indirect_eval"] = eval_a
    print(f"Option A (Concat) unseen DiffInd: mean PSNR={eval_a['mean_psnr_db']:.2f} dB, L1={eval_a['mean_l1']:.5f}", flush=True)

    # Option B: FiLM Material-Modulated MLP
    mx.random.seed(101)
    model_b = FiLMMLP()
    meta_b = train_variant("film", model_b, s_all, m_all, y_all, steps=7000, batch_size=8192, seed=101)
    eval_b = eval_indirect_metrics(model_b, val_items)
    meta_b["indirect_eval"] = eval_b
    print(f"Option B (FiLM)   unseen DiffInd: mean PSNR={eval_b['mean_psnr_db']:.2f} dB, L1={eval_b['mean_l1']:.5f}", flush=True)

    summary = {
        "n_train_samples": int(len(y_np)),
        "concat": meta_a,
        "film": meta_b,
        "winner": "film" if eval_b["mean_psnr_db"] >= eval_a["mean_psnr_db"] else "concat",
    }
    (ASSETS / "model_meta.json").write_text(json.dumps(summary, indent=2))
    print(f"\n=== WINNER (unseen DiffInd): {summary['winner'].upper()} ===", flush=True)


if __name__ == "__main__":
    main()
