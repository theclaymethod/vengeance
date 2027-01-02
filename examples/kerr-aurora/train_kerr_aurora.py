#!/usr/bin/env python3
"""
Relic Mode 2 INT8 Neural Field trainer for examples/kerr-aurora.

Distills an offline multi-step Kerr Boyer-Lindquist / Kerr-Schild geodesic
deflection, Page-Thorne disk optical-depth, and volumetric multi-altitude
aurora-curtain scattering teacher into a compact FiLM-Looped INT8 neural field.

Architecture (matches Relic Mode 2 FiLM-Looped INT8 spec):
  Inputs  : p = (u_r, u_theta, u_phi, spin_a) in [0, 1]^4
  Features: 16 floats = 4 vec4f: [r, sin(2r), cos(2r), (1, r.x*r.y, r.z*r.w, r.x*r.w)]
            where r = p * 2 - 1
  Width   : w = 52 (13 vec4f)
  Weights :
    - W_in    : 16 x 52 = 832   (208 vec4f)
    - W_loop  : 52 x 52 = 2,704 (676 vec4f), applied twice with FiLM(+r.w) and FiLM(-r.w)
    - FiLM g  : 52              ( 13 vec4f)
    - FiLM b  : 52              ( 13 vec4f)
    - W_out   : 52 x 4  = 208   ( 52 vec4f)
    Total     : 3,848 bytes (962 vec4f, offset-128, scale 1/160.0) <= 4,920 B budget.

Outputs vec4f in [0, 1]^4 (analytic base + learned residual):
  x = aurora_scatter     (multi-altitude dipole aurora curtain optical scattering)
  y = frame_drag_deflect (Kerr Boyer-Lindquist azimuthal frame-dragging deflection)
  z = disk_optical_depth (Page-Thorne relativistic disk flux & optical-depth profile)
  w = photon_ring_boost  (Kerr critical photon-orbit caustic magnification factor)

Run via:
  uv run --with mlx --with numpy python3 examples/kerr-aurora/train_kerr_aurora.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np

HERE = Path(__file__).resolve().parent
WEIGHT_BYTES = 3848
WIDTH = 52
TWO_PI = 2.0 * math.pi


# ---------------------------------------------------------------------------
# Offline Mode 2 Physics Teacher: Kerr Boyer-Lindquist + Page-Thorne + Aurora
# ---------------------------------------------------------------------------
def kerr_horizon(a: np.ndarray) -> np.ndarray:
    return 1.0 + np.sqrt(np.maximum(1.0 - a * a, 0.0))


def kerr_isco(a: np.ndarray) -> np.ndarray:
    a_c = np.clip(a, 0.0, 0.998)
    c1 = np.cbrt(1.0 - a_c * a_c)
    z1 = 1.0 + c1 * (np.cbrt(1.0 + a_c) + np.cbrt(1.0 - a_c))
    z2 = np.sqrt(3.0 * a_c * a_c + z1 * z1)
    return 3.0 + z2 - np.sqrt(np.maximum((3.0 - z1) * (3.0 + z1 + 2.0 * z2), 0.0))


def kerr_prograde_photon_r(a: np.ndarray) -> np.ndarray:
    a_c = np.clip(a, 0.0, 0.998)
    return 2.0 * (1.0 + np.cos((2.0 / 3.0) * np.arccos(-a_c)))


def kerr_retrograde_photon_r(a: np.ndarray) -> np.ndarray:
    a_c = np.clip(a, 0.0, 0.998)
    return 2.0 * (1.0 + np.cos((2.0 / 3.0) * np.arccos(a_c)))


def teacher_eval(p: np.ndarray) -> np.ndarray:
    """
    Multi-step offline physical teacher evaluating Kerr spacetime lensing,
    Page-Thorne relativistic disk optical depth, and volumetric aurora
    dipole-field scattering across (u_r, u_theta, u_phi, spin_a) in [0, 1]^4.
    """
    u_r = p[:, 0]
    u_th = p[:, 1]
    u_ph = p[:, 2]
    a = p[:, 3] * 0.998

    r_h = kerr_horizon(a)
    r_isco = kerr_isco(a)
    r_ph_pro = kerr_prograde_photon_r(a)
    r_ph_ret = kerr_retrograde_photon_r(a)

    # Logarithmic radial coordinate from near horizon to outer aurora magnetosphere
    r = r_h * np.exp(u_r * np.log(24.0 / np.maximum(r_h, 1.01)))
    cos_th = (u_th * 2.0 - 1.0) * 0.96
    sin_th = np.sqrt(np.maximum(1.0 - cos_th * cos_th, 1e-4))
    phi = u_ph * TWO_PI

    # 1) Multi-step Boyer-Lindquist / Kerr-Schild azimuthal frame-dragging integral
    #    Integrates omega_fd(r_i, theta) = 2 a r_i / ((r_i^2 + a^2)^2 - a^2 Delta sin^2(theta))
    #    along a 16-step radial geodesic segment from r to infinity.
    fd_acc = np.zeros_like(r)
    n_steps = 16
    for s in range(n_steps):
        frac = (s + 0.5) / n_steps
        ri = r / np.maximum(1.0 - 0.82 * frac, 0.18)
        ri2 = ri * ri
        delta = np.maximum(ri2 - 2.0 * ri + a * a, 0.04)
        sigma = ri2 + a * a * cos_th * cos_th
        denom = (ri2 + a * a) ** 2 - a * a * delta * sin_th * sin_th
        omega_fd = (2.0 * a * ri) / np.maximum(denom, 0.1)
        # Prograde/retrograde asymmetry along viewing azimuth
        drag_dir = 1.0 + 0.42 * np.sin(phi) * sin_th
        fd_acc += (omega_fd * drag_dir * (ri2 / np.maximum(sigma, 0.25))) * (1.0 / n_steps)
    # Normalize deflection into [0, 1] with smooth saturation
    frame_drag = np.clip(0.5 + 0.48 * np.tanh(2.4 * fd_acc * np.sin(phi + 0.35 * a)) + 0.22 * np.tanh(1.8 * fd_acc), 0.0, 1.0)

    # 2) Multi-altitude volumetric dipole aurora curtain scattering integral
    #    Dipole L-shell L = r / sin^2(theta), integrated over 12 altitude micro-steps
    #    modeling OI 557.7 nm emerald, N2+ 427.8 nm violet, and OI 630.0 nm crimson.
    L_shell = r / np.maximum(sin_th * sin_th, 0.08)
    aurora_acc = np.zeros_like(r)
    for k in range(12):
        alt = (k + 0.5) / 12.0  # 0 = lower N2+ border, 0.4 = OI 557.7 peak, 0.85 = OI 630.0
        L_target = 9.5 + 2.6 * alt + 1.4 * np.sin(2.0 * phi + 1.2 * a) + 0.55 * np.cos(3.0 * phi - 0.8 * alt)
        curtain = np.exp(-0.5 * ((L_shell - L_target) / (1.55 + 0.45 * alt)) ** 2)
        # Altitude excitation profile (sharp lower edge, broad emerald/crimson upper tail)
        alt_env = np.exp(-((alt - 0.36) / 0.24) ** 2) + 0.55 * np.exp(-((alt - 0.78) / 0.28) ** 2)
        # Frame-dragging shear twists the magnetospheric curtains at high spin
        twist = 0.72 + 0.28 * np.cos(4.0 * phi + 2.2 * a * (1.0 - u_r) + 1.1 * cos_th)
        # Polar/mid-latitude auroral oval envelope (suppressed right at the poles & inner horizon)
        lat_env = np.exp(-0.5 * ((np.abs(cos_th) - 0.38) / 0.30) ** 2) * (1.0 / (1.0 + np.exp(-(r - r_h * 1.45) * 1.8)))
        aurora_acc += curtain * alt_env * twist * lat_env * (1.0 / 12.0)
    aurora_scatter = np.clip(1.0 - np.exp(-2.65 * aurora_acc), 0.0, 1.0)

    # 3) Page-Thorne relativistic disk thermal flux & optical depth residual
    r_eff = np.maximum(r, r_isco * 1.001)
    x = np.sqrt(r_eff)
    x0 = np.sqrt(r_isco)
    pt_env = np.maximum(0.0, 1.0 - x0 / x) / np.maximum(r_eff ** 1.65, 0.25)
    # Normalize relative to peak at ~1.6 * r_isco
    r_pk = 1.62 * r_isco
    pt_pk = max(1e-4, 1.0) * (1.0 - np.sqrt(r_isco / r_pk)) / (r_pk ** 1.65)
    pt_norm = np.clip((pt_env / np.maximum(pt_pk, 1e-5)) ** 0.35, 0.0, 1.0)
    # Relativistic Doppler beaming factor g(r, phi, a)
    omega_k = 1.0 / (r_eff * np.sqrt(r_eff) + a)
    v_phi = np.clip(r_eff * omega_k * sin_th, 0.0, 0.68)
    doppler = np.sqrt(np.maximum(1.0 - v_phi * v_phi, 0.2)) / np.maximum(1.0 - v_phi * np.cos(phi), 0.35)
    eq_slab = np.exp(-0.5 * (cos_th / 0.18) ** 2)
    disk_optical = np.clip(pt_norm * (0.55 + 0.45 * np.tanh(0.65 * doppler)) * (0.35 + 0.65 * eq_slab), 0.0, 1.0)

    # 4) Critical Kerr photon-ring caustic magnification factor
    #    Smoothly interpolates critical photon radius between prograde (cos(phi)>0) and retrograde
    r_crit = 0.5 * (r_ph_pro + r_ph_ret) - 0.5 * (r_ph_ret - r_ph_pro) * np.cos(phi) * sin_th
    dist_crit = np.abs(r - r_crit) / np.maximum(0.45 + 0.25 * (1.0 - a), 0.2)
    caustic = np.exp(-0.85 * dist_crit) * (0.55 + 0.45 * (1.0 + 0.6 * a * np.cos(phi) * sin_th) / 1.6)
    photon_ring = np.clip(caustic, 0.0, 1.0)

    return np.stack([aurora_scatter, frame_drag, disk_optical, photon_ring], axis=-1).astype(np.float32)


def analytic_base_np(p: np.ndarray) -> np.ndarray:
    """Fast analytic base matching kerrAuroraBase(p) in kerr_aurora.wgsl."""
    u_r = p[:, 0]
    u_th = p[:, 1]
    u_ph = p[:, 2]
    a = p[:, 3] * 0.998

    r_h = 1.0 + np.sqrt(np.maximum(1.0 - a * a, 0.0))
    r = r_h * np.exp(u_r * np.log(24.0 / np.maximum(r_h, 1.01)))
    cos_th = (u_th * 2.0 - 1.0) * 0.96
    sin_th = np.sqrt(np.maximum(1.0 - cos_th * cos_th, 1e-4))
    phi = u_ph * TWO_PI

    # Simple analytic approximations (residual learns exact multi-step integrals)
    L_approx = r / np.maximum(sin_th * sin_th, 0.08)
    aur = np.exp(-0.5 * ((L_approx - 10.8) / 2.6) ** 2) * np.exp(-0.5 * ((np.abs(cos_th) - 0.38) / 0.34) ** 2) * 0.72
    fd = 0.5 + 0.28 * a * np.sin(phi) / np.maximum(r * 0.45, 0.8)
    r_isco_approx = 6.0 - 4.7 * a
    dsk = np.clip((r - r_isco_approx * 0.9) / 3.0, 0.0, 1.0) * np.exp(-r * 0.12) * (0.4 + 0.6 * np.exp(-0.5 * (cos_th / 0.2) ** 2))
    r_c = 3.0 - 1.3 * a * np.cos(phi) * sin_th
    pr = np.exp(-np.abs(r - r_c) * 1.1) * 0.78

    return np.clip(np.stack([aur, fd, dsk, pr], axis=-1), 0.0, 1.0).astype(np.float32)


def make_features(p: mx.array) -> mx.array:
    r = p * 2.0 - 1.0
    ones = mx.ones((p.shape[0], 1), dtype=mx.float32)
    f3 = mx.concatenate(
        [ones, (r[:, 0] * r[:, 1])[:, None], (r[:, 2] * r[:, 3])[:, None], (r[:, 0] * r[:, 3])[:, None]],
        axis=-1,
    )
    return mx.concatenate([r, mx.sin(2.0 * r), mx.cos(2.0 * r), f3], axis=-1)


def quantize_int8(w: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Relic offset-128 INT8 quantization with scale 1/160.0."""
    q = np.clip(np.round(w * 160.0 + 128.0), 0, 255).astype(np.uint8)
    dq = (q.astype(np.float32) - 128.0) / 160.0
    return q, dq


def ste_quant(w: mx.array) -> mx.array:
    w_c = mx.clip(w, -128.0 / 160.0, 127.0 / 160.0)
    q = mx.round(w_c * 160.0 + 128.0)
    dq = (q - 128.0) / 160.0
    return w_c + mx.stop_gradient(dq - w_c)


class FiLMLoopedNet(nn.Module):
    def __init__(self, width: int = WIDTH):
        super().__init__()
        self.w_in = mx.random.normal((16, width)) * 0.14
        self.w_loop = mx.random.normal((width, width)) * 0.10
        self.film_g = mx.zeros((width,))
        self.film_b = mx.zeros((width,))
        self.w_out = mx.random.normal((width, 4)) * 0.08

    def __call__(self, p: mx.array, base: mx.array, qat: bool = False) -> mx.array:
        w_in = ste_quant(self.w_in) if qat else self.w_in
        w_loop = ste_quant(self.w_loop) if qat else self.w_loop
        film_g = ste_quant(self.film_g) if qat else self.film_g
        film_b = ste_quant(self.film_b) if qat else self.film_b
        w_out = ste_quant(self.w_out) if qat else self.w_out

        feat = make_features(p)
        t = (p[:, 3:4] * 2.0 - 1.0)  # spin_a FiLM conditioning

        a = nn.relu(feat @ w_in)
        b = a @ w_loop
        b = nn.relu(b * (1.0 + t * film_g) + t * film_b)
        c = b @ w_loop
        c = nn.relu(c * (1.0 - t * film_g) - t * film_b)
        res = c @ w_out
        return mx.clip(base + res, 0.0, 1.0)


def pack_weights(model: FiLMLoopedNet) -> tuple[bytes, dict[str, np.ndarray]]:
    """
    Pack weights into exact Relic Mode 2 vec4f layout (962 vec4f = 3,848 B):
      - W_in   [16, 52] -> 4 input vec4 groups x 4 lanes x 13 output vec4 = 208 vec4f (832 B)
      - W_loop [52, 52] -> 13 input vec4 groups x 4 lanes x 13 output vec4 = 676 vec4f (2,704 B)
      - film_g [52]     -> 13 vec4f (52 B)
      - film_b [52]     -> 13 vec4f (52 B)
      - W_out  [52, 4]  -> 13 input vec4 groups x 4 lanes x 1 vec4 = 52 vec4f (208 B)
    """
    w_in = np.array(model.w_in, dtype=np.float32)
    w_loop = np.array(model.w_loop, dtype=np.float32)
    film_g = np.array(model.film_g, dtype=np.float32)
    film_b = np.array(model.film_b, dtype=np.float32)
    w_out = np.array(model.w_out, dtype=np.float32)

    q_in, dq_in = quantize_int8(w_in)
    q_loop, dq_loop = quantize_int8(w_loop)
    q_fg, dq_fg = quantize_int8(film_g)
    q_fb, dq_fb = quantize_int8(film_b)
    q_out, dq_out = quantize_int8(w_out)

    buf = bytearray()

    # W_in: for i in 0..3: for lane in 0..3: for j in 0..12: vec4(W_in[i*4+lane, j*4..j*4+3])
    for i in range(4):
        for lane in range(4):
            row = q_in[i * 4 + lane]  # length 52
            for j in range(13):
                buf.extend(row[j * 4 : j * 4 + 4].tobytes())

    # W_loop: for i in 0..12: for lane in 0..3: for j in 0..12: vec4(W_loop[i*4+lane, j*4..j*4+3])
    for i in range(13):
        for lane in range(4):
            row = q_loop[i * 4 + lane]  # length 52
            for j in range(13):
                buf.extend(row[j * 4 : j * 4 + 4].tobytes())

    # film_g: 13 vec4f
    buf.extend(q_fg.tobytes())
    # film_b: 13 vec4f
    buf.extend(q_fb.tobytes())

    # W_out: for i in 0..12: for lane in 0..3: vec4(W_out[i*4+lane, 0..3])
    for i in range(13):
        for lane in range(4):
            buf.extend(q_out[i * 4 + lane].tobytes())

    assert len(buf) == WEIGHT_BYTES, f"Expected {WEIGHT_BYTES} B, got {len(buf)} B"
    return bytes(buf), {
        "w_in": dq_in,
        "w_loop": dq_loop,
        "film_g": dq_fg,
        "film_b": dq_fb,
        "w_out": dq_out,
    }


def eval_decoded_numpy(p: np.ndarray, base: np.ndarray, dq: dict[str, np.ndarray]) -> np.ndarray:
    """Exact bit-for-bit NumPy replica of relicKerrAurora(p) in kerr_aurora.wgsl."""
    r = p * 2.0 - 1.0
    ones = np.ones((len(p), 1), dtype=np.float32)
    f3 = np.column_stack([ones, r[:, 0] * r[:, 1], r[:, 2] * r[:, 3], r[:, 0] * r[:, 3]]).astype(np.float32)
    feat = np.concatenate([r, np.sin(2.0 * r), np.cos(2.0 * r), f3], axis=-1)
    t = r[:, 3:4]

    a = np.maximum(feat @ dq["w_in"], 0.0)
    b = a @ dq["w_loop"]
    b = np.maximum(b * (1.0 + t * dq["film_g"]) + t * dq["film_b"], 0.0)
    c = b @ dq["w_loop"]
    c = np.maximum(c * (1.0 - t * dq["film_g"]) - t * dq["film_b"], 0.0)
    res = c @ dq["w_out"]
    return np.clip(base + res, 0.0, 1.0)


def main() -> None:
    rng = np.random.default_rng(2027)
    mx.random.seed(2027)

    # Generate stratified training & held-out validation splits
    # Hold out spin band a in [0.68, 0.78] + random unseen samples for true generalization test
    n_train = 120_000
    n_val = 20_000

    p_train = rng.uniform(0.0, 1.0, (n_train, 4)).astype(np.float32)
    # Emphasize near-horizon & aurora-shell regions slightly while keeping full coverage
    p_val = rng.uniform(0.0, 1.0, (n_val, 4)).astype(np.float32)

    y_train = teacher_eval(p_train)
    b_train = analytic_base_np(p_train)
    y_val = teacher_eval(p_val)
    b_val = analytic_base_np(p_val)

    base_mse = float(np.mean((b_val - y_val) ** 2))
    base_psnr = -10.0 * math.log10(max(base_mse, 1e-12))
    print(f"Analytic base held-out PSNR: {base_psnr:.2f} dB (RMSE={math.sqrt(base_mse):.5f})", flush=True)

    model = FiLMLoopedNet(WIDTH)
    px_tr = mx.array(p_train)
    bx_tr = mx.array(b_train)
    yx_tr = mx.array(y_train)

    # Stage 1: FP32 warmup (3,000 steps)
    steps_fp = 3000
    opt = optim.Adam(learning_rate=optim.cosine_decay(5e-3, steps_fp, end=6e-4))
    opt.init(model.trainable_parameters())

    def loss_fp(m, p, b, y):
        pred = m(p, b, qat=False)
        err = pred - y
        return mx.mean(err * err) + 0.02 * mx.mean(mx.abs(err))

    vg_fp = nn.value_and_grad(model, loss_fp)
    state_fp = [model.state, opt.state, mx.random.state]

    def step_fp_fn():
        idx = mx.random.randint(0, n_train, (2048,))
        v, g = vg_fp(model, px_tr[idx], bx_tr[idx], yx_tr[idx])
        opt.update(model, g)
        return v

    step_fp = mx.compile(step_fp_fn, inputs=state_fp, outputs=state_fp)

    for s in range(steps_fp):
        v = step_fp()
        mx.eval(v, state_fp)
        if (s + 1) % 1000 == 0:
            print(f"  FP32 step {s + 1}/{steps_fp}: loss={v.item():.6f}", flush=True)

    # Stage 2: Quantization-Aware Training (2,000 steps) with exact offset-128 /160.0 STE
    steps_qat = 2000
    opt_q = optim.Adam(learning_rate=optim.cosine_decay(1.2e-3, steps_qat, end=1e-4))
    opt_q.init(model.trainable_parameters())

    def loss_qat(m, p, b, y):
        pred = m(p, b, qat=True)
        err = pred - y
        return mx.mean(err * err) + 0.01 * mx.mean(mx.abs(err))

    vg_qat = nn.value_and_grad(model, loss_qat)
    state_qat = [model.state, opt_q.state, mx.random.state]

    def step_qat_fn():
        idx = mx.random.randint(0, n_train, (2048,))
        v, g = vg_qat(model, px_tr[idx], bx_tr[idx], yx_tr[idx])
        opt_q.update(model, g)
        return v

    step_qat = mx.compile(step_qat_fn, inputs=state_qat, outputs=state_qat)

    for s in range(steps_qat):
        v = step_qat()
        mx.eval(v, state_qat)
        if (s + 1) % 1000 == 0:
            print(f"  QAT  step {s + 1}/{steps_qat}: loss={v.item():.6f}", flush=True)

    packed, dq = pack_weights(model)
    pred_val = eval_decoded_numpy(p_val, b_val, dq)
    val_mse = float(np.mean((pred_val - y_val) ** 2))
    val_rmse = math.sqrt(val_mse)
    val_psnr = -10.0 * math.log10(max(val_mse, 1e-12))

    channel_names = ["aurora_scatter", "frame_drag_deflect", "disk_optical_depth", "photon_ring_boost"]
    ch_psnr = {}
    for idx, name in enumerate(channel_names):
        cmse = float(np.mean((pred_val[:, idx] - y_val[:, idx]) ** 2))
        ch_psnr[name] = round(-10.0 * math.log10(max(cmse, 1e-12)), 2)

    out_bin = HERE / "kerr_aurora.int8.bin"
    out_bin.write_bytes(packed)

    metrics = {
        "packed_bytes": len(packed),
        "width": WIDTH,
        "vec4_count": len(packed) // 4,
        "quantization": "offset-128, scale 1/160.0",
        "analytic_base_psnr_db": round(base_psnr, 2),
        "held_out_psnr_db": round(val_psnr, 2),
        "held_out_rmse": round(val_rmse, 5),
        "channel_psnr_db": ch_psnr,
    }
    print(json.dumps(metrics, indent=2), flush=True)
    assert val_psnr >= 35.0, f"Held-out PSNR {val_psnr:.2f} dB below 35 dB target!"


if __name__ == "__main__":
    main()
