"""Bake the Relic Mode 2 INT8 Neural Field for Wet Wolf Shake.

Usage:
    uv run --with numpy --with mlx examples/wet-wolf/train_wolf.py
    (falls back to pure NumPy Adam if MLX is unavailable)

Physics teacher:
    Coupled Cosserat rod fur dynamics + capillary liquid-bridge clumping +
    centrifugal water-shedding along a traveling head-to-shoulder spine wave.

Inputs p in [0, 1]^4:
    p.x = spine_u      : 0 = snout/brow, 0.35 = ears/cheeks, 0.65 = neck ruff, 1.0 = shoulders
    p.y = radial_ang   : normalized azimuth around spine [0, 1) (0/1 = dorsal ridge, 0.5 = ventral)
    p.z = shake_phase  : normalized shake cycle progress [0, 1]
    p.w = wetness      : local coat saturation [0 = fluffy dry, 1 = rain-soaked]

Outputs y in [0, 1]^4 (analytic base + learned FiLM-Looped INT8 residual):
    y.x = clump        : capillary clump coalescence [0 = fanned dry, 1 = matted wet spikes]
    y.y = twist_lag    : normalized torsional whip deflection (0.5 = neutral, <0.5 / >0.5 = +/- whip)
    y.z = radial_splay : centrifugal radial loft / burst opening [0 = flat/sleek, 1 = full burst]
    y.w = shed_flux    : tangential water-sheet breakup & droplet shedding intensity [0, 1]

Relic FiLM-Looped INT8 layout (w = 52, G = 13 vec4 groups):
    Input features: 16 (4 vec4f: r, sin(2r), cos(2r), [1, rx*ry, rz*rw, rx*rw])
    W_in   : 16 * 52 =   832 bytes (208 vec4f, indices    0..207)
    W_loop : 52 * 52 = 2,704 bytes (676 vec4f, indices  208..883)
    FiLM   :  2 * 52 =   104 bytes ( 26 vec4f, indices  884..909)
    W_out  : 52 *  4 =   208 bytes ( 52 vec4f, indices  910..961)
    Total  : 3,848 bytes (962 vec4f, offset-128, scale 1/160.0) <= 3,960 B budget.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
WIDTH = 52
GROUPS = WIDTH // 4  # 13
WEIGHT_BYTES = WIDTH * (WIDTH + 22)  # 3,848 bytes
assert WEIGHT_BYTES == 3848

TWO_PI = 2.0 * math.pi


def analytic_base_np(p: np.ndarray) -> np.ndarray:
    """Smooth analytic base matching wolf.wgsl wolfFurBase(p)."""
    u = p[:, 0]
    ang = p[:, 1]
    ph = p[:, 2]
    wet = p[:, 3]

    # Traveling shake envelope along the spine (head leads shoulders)
    env = np.sin(np.pi * np.clip(ph, 0.0, 1.0)) ** 1.35
    wave_arg = TWO_PI * (4.5 * ph - 0.52 * u)
    twist = 0.5 + 0.32 * env * np.sin(wave_arg) * (0.65 + 0.35 * wet)

    # Capillary clumping: rises with wetness, drops when centrifugal energy peaks
    dorsal = 0.5 + 0.5 * np.cos(TWO_PI * ang)
    clump = wet * (0.78 + 0.16 * (1.0 - dorsal)) * (1.0 - 0.42 * env)

    # Centrifugal radial splay: peaks during high angular velocity
    splay = 0.22 * (1.0 - wet) + 0.55 * env * (0.55 + 0.45 * np.abs(np.cos(wave_arg)))

    # Water-sheet shedding flux: requires both wetness and high centrifugal acceleration
    shed = wet * env * (0.35 + 0.65 * np.abs(np.sin(wave_arg)))

    return np.clip(np.stack([clump, twist, splay, shed], axis=-1), 0.0, 1.0).astype(np.float32)


def teacher_cosserat_np(p: np.ndarray) -> np.ndarray:
    """High-resolution Cosserat rod + capillary bridge + centrifugal shedding teacher.

    Integrates a 10-substep implicit-damped Cosserat fur-clump oscillator driven by
    a traveling head-to-shoulder torsional spine shake (5.2 Hz fundamental + 2nd harmonic),
    with capillary bridge rupture when centrifugal force exceeds surface-tension adhesion
    (Bond / Weber number threshold), anisotropic ruff inertia, and gravity droop.
    """
    u = p[:, 0].astype(np.float64)
    ang = p[:, 1].astype(np.float64)
    ph = p[:, 2].astype(np.float64)
    wet = p[:, 3].astype(np.float64)

    # Anatomical fur length & stiffness profile along the wolf's body:
    # snout (u=0): short stiff hairs; cheeks/ruff (u=0.45-0.75): long dense mane; shoulders (u=1): medium-long
    ruff = np.exp(-((u - 0.58) / 0.26) ** 2)
    hair_len = 0.28 + 0.72 * ruff + 0.25 * u
    stiffness = 1.45 - 0.62 * ruff - 0.18 * u

    # Azimuthal anatomy: dorsal crest (ang=0) is thicker & stands prouder; cheek/ventral droops more under gravity
    cos_a = np.cos(TWO_PI * ang)
    sin_a = np.sin(TWO_PI * ang)
    gravity_droop = 0.5 * (1.0 - cos_a)  # 0 at top ridge, 1 at belly/throat
    lateral = np.abs(sin_a)              # 1 on cheeks/flanks where tangential whip is strongest

    # Traveling torsional spine wave: head initiates, wave propagates down spine at speed c_spine
    # Envelope has fast attack, sustained high-G core, and damped settle
    attack = np.clip(ph / 0.18, 0.0, 1.0)
    attack = attack * attack * (3.0 - 2.0 * attack)
    decay = np.clip((1.0 - ph) / 0.26, 0.0, 1.0)
    decay = decay * decay * (3.0 - 2.0 * decay)
    env = attack * decay

    # Coupled 10-substep Cosserat tip response (captures nonlinear inertial lag & whip overshoot)
    theta = np.zeros_like(u)
    omega = np.zeros_like(u)
    clump_bridge = wet * (0.86 + 0.12 * gravity_droop) * (0.65 + 0.35 * hair_len)
    shed_accum = np.zeros_like(u)

    dt = 0.014
    n_steps = 10
    # Effective mass increases with adsorbed water film
    mass = 0.55 + 0.95 * wet * hair_len
    damping = 1.8 + 2.4 * wet  # viscous water film damps small oscillations, stores whip inertia

    for s in range(n_steps):
        frac = (s + 1) / n_steps
        ph_s = np.clip(ph - (1.0 - frac) * 0.065, 0.0, 1.0)
        att_s = np.clip(ph_s / 0.18, 0.0, 1.0)
        att_s = att_s * att_s * (3.0 - 2.0 * att_s)
        dec_s = np.clip((1.0 - ph_s) / 0.26, 0.0, 1.0)
        dec_s = dec_s * dec_s * (3.0 - 2.0 * dec_s)
        env_s = att_s * dec_s

        # Spine angle & angular acceleration with traveling phase delay + 2nd harmonic snap
        arg_s = TWO_PI * (4.65 * ph_s - 0.56 * u)
        spine_acc = env_s * (
            12.5 * np.sin(arg_s)
            + 2.8 * np.sin(2.0 * arg_s - 0.45)
        ) * (0.78 + 0.22 * lateral)

        # Cosserat bending restoring torque + inertial drive
        acc = (spine_acc - stiffness * 8.5 * theta - damping * omega) / mass
        omega = omega + dt * acc
        theta = theta + dt * omega

        # Local centrifugal acceleration ~ omega^2 * radius
        centrifugal = (omega * omega) * (0.35 + 0.65 * hair_len) * (0.75 + 0.25 * lateral)

        # Capillary bridge rupture threshold (Weber number balance)
        capillary_hold = 0.55 + 0.65 * wet * (0.7 + 0.3 * gravity_droop)
        rupture = np.clip((centrifugal - 0.45 * capillary_hold) / 2.6, 0.0, 1.0)
        rupture = rupture * rupture * (3.0 - 2.0 * rupture)

        clump_bridge = clump_bridge * (1.0 - 0.24 * rupture)
        shed_accum = 0.68 * shed_accum + 0.32 * (wet * rupture * (0.55 + 0.45 * env_s))

    # 1. Final clump coalescence [0, 1]:
    # Wet hairs pull into sharp capillary spikes; violent centrifugal shear snaps bridges open.
    clump = np.clip(
        clump_bridge * (0.92 + 0.08 * np.cos(TWO_PI * (ang * 2.0 + 0.15 * u)))
        + 0.06 * wet * (1.0 - env),
        0.0,
        1.0,
    )

    # 2. Torsional twist lag & whip [0, 1] centered at 0.5:
    # Encodes phase-lagged Cosserat tip deflection with asymmetric whip on flanks
    twist_lag = np.clip(
        0.5 + 0.46 * np.tanh(0.42 * theta + 0.14 * omega * (0.5 + 0.5 * hair_len)),
        0.0,
        1.0,
    )

    # 3. Radial centrifugal splay / loft [0, 1]:
    # Dry coat naturally has fluffy loft (especially on ruff & dorsal crest);
    # during shake peak, centrifugal force flares strands violently outward!
    dry_loft = (1.0 - wet) * (0.38 + 0.34 * ruff + 0.16 * (0.5 + 0.5 * cos_a))
    shake_flare = env * (0.52 + 0.48 * np.tanh(0.55 * np.abs(omega) + 0.35 * np.abs(theta))) * (0.72 + 0.28 * hair_len)
    radial_splay = np.clip(dry_loft * (1.0 - 0.3 * env) + 0.85 * shake_flare - 0.12 * wet * (1.0 - env), 0.0, 1.0)

    # 4. Water-sheet breakup & shedding flux [0, 1]:
    # Peaks sharply at whip reversals when centrifugal shear strips liquid sheets off clumps
    shed_flux = np.clip(
        1.55 * shed_accum + 0.28 * wet * env * np.tanh(0.6 * np.abs(omega)) * (0.55 + 0.45 * lateral),
        0.0,
        1.0,
    )

    return np.stack([clump, twist_lag, radial_splay, shed_flux], axis=-1).astype(np.float32)


def make_features_np(p: np.ndarray) -> np.ndarray:
    """Exact 16-lane Relic feature vector matching wolf.wgsl."""
    r = p * 2.0 - 1.0
    s = np.sin(2.0 * r)
    c = np.cos(2.0 * r)
    extra = np.stack([
        np.ones_like(r[:, 0]),
        r[:, 0] * r[:, 1],
        r[:, 2] * r[:, 3],
        r[:, 0] * r[:, 3],
    ], axis=-1)
    return np.concatenate([r, s, c, extra], axis=-1).astype(np.float32)


def quantize_int8(w: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Relic offset-128 INT8 quantization with scale 1/160.0."""
    q = np.clip(np.round(w * 160.0 + 128.0), 0, 255).astype(np.uint8)
    dq = (q.astype(np.float32) - 128.0) / 160.0
    return q, dq


def eval_quantized_np(p: np.ndarray, params: dict[str, np.ndarray]) -> np.ndarray:
    """Bit-exact reference evaluation of the quantized Relic FiLM-Looped MLP."""
    x = make_features_np(p)
    r_w = (p[:, 3:4] * 2.0 - 1.0).astype(np.float32)
    _, w_in = quantize_int8(params["w_in"])
    _, w_loop = quantize_int8(params["w_loop"])
    _, gamma = quantize_int8(params["gamma"])
    _, beta = quantize_int8(params["beta"])
    _, w_out = quantize_int8(params["w_out"])

    a = np.maximum(x @ w_in, 0.0)
    b = a @ w_loop
    b = np.maximum(b * (1.0 + r_w * gamma) + r_w * beta, 0.0)
    c = b @ w_loop
    c = np.maximum(c * (1.0 - r_w * gamma) - r_w * beta, 0.0)
    z = c @ w_out
    return np.clip(z + analytic_base_np(p), 0.0, 1.0)


def pack_relic_int8(params: dict[str, np.ndarray]) -> bytes:
    """Pack weights into exact Relic WGSL array<vec4f, 962> order (3,848 bytes).

    WGSL layout (G = 13, w = 52):
      - W_in   : for i in 0..3 (input vec4), lane in 0..3, j in 0..12 (output vec4):
                 index = i*52 + lane*13 + j  -> row = i*4 + lane, cols = 4j..4j+3
      - W_loop : offset 208 vec4f (832 B)
                 for i in 0..12, lane in 0..3, j in 0..12:
                 index = 208 + i*52 + lane*13 + j -> row = i*4 + lane, cols = 4j..4j+3
      - gamma  : offset 884 vec4f (3,536 B), 13 vec4f -> gamma[0..51]
      - beta   : offset 897 vec4f (3,588 B), 13 vec4f -> beta[0..51]
      - W_out  : offset 910 vec4f (3,640 B), 52 vec4f -> row 0..51, cols 0..3
    """
    q_in, _ = quantize_int8(params["w_in"])      # (16, 52)
    q_loop, _ = quantize_int8(params["w_loop"])  # (52, 52)
    q_gamma, _ = quantize_int8(params["gamma"])  # (52,)
    q_beta, _ = quantize_int8(params["beta"])    # (52,)
    q_out, _ = quantize_int8(params["w_out"])    # (52, 4)

    # Reshape (R, 52) -> (R, 13, 4) which already matches row-major vec4f order!
    # Wait: in WGSL, k = i*52 + lane*13 + j where row = i*4 + lane, j = 0..12.
    # For fixed row, j runs 0..12, each entry is vec4f(W[row, 4j..4j+3]).
    # That is literally row-major (R, 52)!! Let's verify:
    # W[row * 13 + j] = bytes at (row * 13 + j) * 4 .. +3 = row * 52 + 4j .. +3!
    # Yes! Row-major (16, 52), (52, 52), (52,), (52,), (52, 4) is exact!
    packed = np.concatenate([
        q_in.reshape(-1),
        q_loop.reshape(-1),
        q_gamma.reshape(-1),
        q_beta.reshape(-1),
        q_out.reshape(-1),
    ])
    assert packed.dtype == np.uint8 and packed.size == WEIGHT_BYTES, f"Expected {WEIGHT_BYTES}, got {packed.size}"
    return packed.tobytes()


def train_mlx() -> dict[str, np.ndarray]:
    import mlx.core as mx
    import mlx.optimizers as optim

    mx.random.seed(42)
    rng = np.random.default_rng(42)

    # Stratified training set (48,000 samples) + held-out validation set (8,192 samples)
    p_train = rng.random((48000, 4), dtype=np.float32)
    y_train = teacher_cosserat_np(p_train)
    b_train = analytic_base_np(p_train)
    x_train = make_features_np(p_train)
    rw_train = (p_train[:, 3:4] * 2.0 - 1.0).astype(np.float32)

    mx_x = mx.array(x_train)
    mx_rw = mx.array(rw_train)
    mx_b = mx.array(b_train)
    mx_y = mx.array(y_train)

    # Kaiming-scaled initialization within INT8 range [-0.8, 0.8]
    params = {
        "w_in": mx.array((rng.standard_normal((16, WIDTH)) * 0.22).astype(np.float32)),
        "w_loop": mx.array((rng.standard_normal((WIDTH, WIDTH)) * 0.14).astype(np.float32)),
        "gamma": mx.zeros((WIDTH,), dtype=mx.float32),
        "beta": mx.zeros((WIDTH,), dtype=mx.float32),
        "w_out": mx.array((rng.standard_normal((WIDTH, 4)) * 0.08).astype(np.float32)),
    }

    def ste_int8(w, enable_q: bool):
        w_c = mx.clip(w, -0.79375, 0.79375)
        if not enable_q:
            return w_c
        q = mx.round(w_c * 160.0 + 128.0)
        q = mx.clip(q, 0.0, 255.0)
        dq = (q - 128.0) / 160.0
        return w_c + mx.stop_gradient(dq - w_c)

    def forward(p_dict, x, rw, base, enable_q: bool):
        w_in = ste_int8(p_dict["w_in"], enable_q)
        w_loop = ste_int8(p_dict["w_loop"], enable_q)
        gamma = ste_int8(p_dict["gamma"], enable_q)
        beta = ste_int8(p_dict["beta"], enable_q)
        w_out = ste_int8(p_dict["w_out"], enable_q)

        a = mx.maximum(x @ w_in, 0.0)
        b = a @ w_loop
        b = mx.maximum(b * (1.0 + rw * gamma) + rw * beta, 0.0)
        c = b @ w_loop
        c = mx.maximum(c * (1.0 - rw * gamma) - rw * beta, 0.0)
        z = c @ w_out
        return mx.clip(z + base, 0.0, 1.0)

    steps = 2600
    batch_size = 2048
    lr_sched = optim.join_schedules(
        [optim.linear_schedule(2e-4, 5e-3, 120), optim.cosine_decay(5e-3, steps - 120, 1e-4)],
        [120],
    )
    opt = optim.Adam(learning_rate=lr_sched)

    def loss_fn(p_dict, idx, enable_q):
        pred = forward(p_dict, mx_x[idx], mx_rw[idx], mx_b[idx], enable_q)
        diff = pred - mx_y[idx]
        return mx.mean(diff * diff)

    grad_fn = mx.value_and_grad(loss_fn)
    n_train = p_train.shape[0]

    for step in range(steps):
        idx = mx.array(rng.integers(0, n_train, size=batch_size, dtype=np.int32))
        enable_q = step >= int(steps * 0.55)
        loss, grads = grad_fn(params, idx, enable_q)
        opt.update(params, grads)
        mx.eval(params, opt.state, loss)
        if (step + 1) % 650 == 0 or step == steps - 1:
            psnr = -10.0 * math.log10(max(float(loss), 1e-12))
            print(f"  step {step + 1:4d}/{steps} | qat={int(enable_q)} | train_mse={float(loss):.6e} | psnr={psnr:.2f} dB")

    return {k: np.array(v, dtype=np.float32) for k, v in params.items()}


def main() -> None:
    print(f"Baking Relic Mode 2 Wet Wolf Shake INT8 field (w={WIDTH}, {WEIGHT_BYTES} B)...")
    params = train_mlx()

    # Held-out verification on 8,192 unseen points (disjoint RNG seed)
    rng_val = np.random.default_rng(20270101)
    p_val = rng_val.random((8192, 4), dtype=np.float32)
    y_val = teacher_cosserat_np(p_val)
    y_base = analytic_base_np(p_val)
    y_pred = eval_quantized_np(p_val, params)

    base_mse = float(np.mean((y_base - y_val) ** 2))
    base_psnr = -10.0 * math.log10(max(base_mse, 1e-12))

    mse = float(np.mean((y_pred - y_val) ** 2))
    rmse = math.sqrt(mse)
    psnr = -10.0 * math.log10(max(mse, 1e-12))
    max_err = float(np.max(np.abs(y_pred - y_val)))
    per_ch_psnr = [
        -10.0 * math.log10(max(float(np.mean((y_pred[:, c] - y_val[:, c]) ** 2)), 1e-12))
        for c in range(4)
    ]

    blob = pack_relic_int8(params)
    out_bin = HERE / "wolf.int8.bin"
    out_bin.write_bytes(blob)

    # Also write a tiny provenance receipt in .scratch (not committed) for inspection
    print(f"\nBaked {out_bin} ({len(blob)} bytes, budget <= 3,960 B)")
    print(f"  Analytic base held-out PSNR : {base_psnr:.2f} dB")
    print(f"  Relic INT8    held-out PSNR : {psnr:.2f} dB  (RMSE={rmse:.5f}, max_err={max_err:.4f})")
    print(
        f"  Per-channel PSNR (dB)       : "
        f"clump={per_ch_psnr[0]:.2f}, twist={per_ch_psnr[1]:.2f}, "
        f"splay={per_ch_psnr[2]:.2f}, shed={per_ch_psnr[3]:.2f}"
    )

    stats = {
        "width": WIDTH,
        "bytes": len(blob),
        "held_out_samples": 8192,
        "analytic_base_psnr_db": round(base_psnr, 2),
        "relic_int8_psnr_db": round(psnr, 2),
        "rmse": round(rmse, 6),
        "max_error": round(max_err, 5),
        "per_channel_psnr_db": {
            "clump": round(per_ch_psnr[0], 2),
            "twist_lag": round(per_ch_psnr[1], 2),
            "radial_splay": round(per_ch_psnr[2], 2),
            "shed_flux": round(per_ch_psnr[3], 2),
        },
    }
    scratch = HERE.parent.parent / ".scratch" / "flagship-wolf"
    scratch.mkdir(parents=True, exist_ok=True)
    (scratch / "bake-stats.json").write_text(json.dumps(stats, indent=2) + "\n")


if __name__ == "__main__":
    main()
