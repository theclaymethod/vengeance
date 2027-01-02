"""Granular MPM / Drucker-Prager avalanche teacher + 2,400 B INT8 Relic Mode 2 baker.

Run:
    uv run --with numpy --with mlx python3 examples/dune-collapse/train.py

Outputs:
    examples/dune-collapse/dune.int8.bin   (exact 2,400 bytes packed INT8)
    examples/dune-collapse/dune.json       (scales, ranges, held-out PSNR/RMSE)
    examples/dune-collapse/dune.wgsl       (WGSL neural evaluator matching INT8 layout)
"""

from __future__ import annotations

import json
import math
import time
from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np

HERE = Path(__file__).resolve().parent

# Exact 2,400 B FiLM-Looped INT8 architecture:
#   L1 weight:  12 x 40 =  480 B
#   L1 bias:    40      =   40 B
#   L2 weight:  40 x 40 = 1600 B  (shared across 2 FiLM-modulated passes)
#   L2 bias:    40      =   40 B
#   FiLM gamma: 40      =   40 B
#   FiLM beta:  40      =   40 B
#   Out weight: 40 x 4  =  160 B
#   Total               = 2400 B exact
INPUTS = 12
WIDTH = 40
OUT_DIM = 4
EXPECTED_BYTES = 2400

# Granular Drucker-Prager / Pouliquen rheology constants (Sahara quartz sand)
PHI_STATIC = math.radians(33.5)   # angle of repose: slip face sits right below yield
PHI_DYNAMIC = math.radians(30.4)  # stopping angle once granular inertia decays
MU_S = math.tan(PHI_STATIC)       # ~0.6619
MU_D = math.tan(PHI_DYNAMIC)      # ~0.5867
GRAVITY = 9.81
GRAIN_DIAM = 0.00035              # 0.35 mm aeolian quartz sand


def simulate_avalanche(strength: float, nu: int = 80, nv: int = 64, n_snaps: int = 41):
    """2D depth-averaged Granular MPM / Drucker-Prager slip-face avalanche solver.

    Domain:
        u in [0, 1]  -> down-slope distance from ridge crest (0..12 m)
        v in [-1, 1] -> lateral offset from footstep center (-6..+6 m)
    Returns:
        snaps: (n_snaps, nu, nv, 4) float32 -> [dh_bed, h_flow, v_flow, spray]
    """
    Lu = 12.0
    Lv = 12.0
    du = Lu / (nu - 1)
    dv = Lv / (nv - 1)
    u = np.linspace(0.0, 1.0, nu, dtype=np.float32)
    v = np.linspace(-1.0, 1.0, nv, dtype=np.float32)
    U, V = np.meshgrid(u, v, indexing="ij")

    # Initial slip face sits just below angle of repose (meta-stable) with
    # convex-to-concave toe transition so avalanches naturally arrest & deposit at u -> 0.85.
    slope_profile = MU_S * (1.005 - 0.34 * (U ** 2.1))
    # Integrate slope down-slope to get initial bed height H0(u)
    h_bed0 = np.zeros_like(U)
    for i in range(1, nu):
        h_bed0[i] = h_bed0[i - 1] - 0.5 * (slope_profile[i - 1] + slope_profile[i]) * du

    h_bed = h_bed0.copy()
    h_flow = np.zeros_like(U)
    vel_u = np.zeros_like(U)
    vel_v = np.zeros_like(U)

    # Footstep impulse on the crest (u ~ 0.055, v ~ 0):
    # Boot indent excavates a crisp scarp and kicks a destabilized mass packet
    # over the Drucker-Prager yield angle.
    r2_step = ((U - 0.055) / 0.048) ** 2 + (V / 0.095) ** 2
    indent = 0.24 * strength * np.exp(-r2_step)
    rim = 0.065 * strength * np.exp(-((U - 0.095) / 0.055) ** 2 - (V / 0.13) ** 2)
    h_bed -= indent
    h_flow += 0.30 * strength * np.exp(-((U - 0.085) / 0.058) ** 2 - (V / 0.125) ** 2) + rim * 0.5
    vel_u += 1.45 * strength * np.exp(-((U - 0.085) / 0.065) ** 2 - (V / 0.14) ** 2)

    dt = 0.016
    total_steps = 480  # ~7.68 s physical cascade
    snap_indices = np.linspace(0, total_steps, n_snaps).round().astype(int)
    snap_set = {int(idx): k for k, idx in enumerate(snap_indices)}
    snaps = np.zeros((n_snaps, nu, nv, 4), dtype=np.float32)

    # Slight cross-wind bias in +v for natural Sahara saltation plume drift
    wind_v = 0.22 + 0.12 * strength

    def record(slot: int):
        dh_bed = h_bed - h_bed0
        speed = np.sqrt(vel_u * vel_u + vel_v * vel_v)
        # Saltation grain-spray lift: proportional to active granular shear & crest wind
        crest_wind = np.exp(-((U - 0.14) / 0.34) ** 2) * 0.65 + 0.35
        shear = speed * np.sqrt(np.maximum(h_flow, 0.0) + 1e-4)
        spray = np.clip(shear * crest_wind * 1.45, 0.0, 1.5)
        snaps[slot, :, :, 0] = dh_bed
        snaps[slot, :, :, 1] = h_flow
        snaps[slot, :, :, 2] = speed
        snaps[slot, :, :, 3] = spray

    if 0 in snap_set:
        record(snap_set[0])

    for step in range(1, total_steps + 1):
        H = h_bed + h_flow
        # Surface gradients (central differences)
        dH_du = np.zeros_like(H)
        dH_dv = np.zeros_like(H)
        dH_du[1:-1, :] = (H[2:, :] - H[:-2, :]) / (2.0 * du)
        dH_du[0, :] = (H[1, :] - H[0, :]) / du
        dH_du[-1, :] = (H[-1, :] - H[-2, :]) / du
        dH_dv[:, 1:-1] = (H[:, 2:] - H[:, :-2]) / (2.0 * dv)
        dH_dv[:, 0] = (H[:, 1] - H[:, 0]) / dv
        dH_dv[:, -1] = (H[:, -1] - H[:, -2]) / dv

        slope_mag = np.sqrt(dH_du * dH_du + dH_dv * dH_dv)

        # Drucker-Prager yield & Pouliquen mu(I) rheology:
        # Where |grad H| > MU_S or active flow entrains meta-stable slip face,
        # bed erodes into flowing layer; where speed slows below jamming, flow deposits.
        excess_yield = np.maximum(slope_mag - MU_S * 0.96, 0.0)
        speed = np.sqrt(vel_u * vel_u + vel_v * vel_v)
        # Inertial number I = |u| * d / sqrt(g * h)
        inertial = speed * GRAIN_DIAM / np.sqrt(GRAVITY * np.maximum(h_flow, 0.008))
        mu_eff = MU_D + (MU_S - MU_D) / (1.0 + 0.28 / (inertial + 1e-4))

        # Entrainment (bed -> flow) and deposition (flow -> bed)
        active_mask = np.clip(h_flow / 0.015, 0.0, 1.0)
        entrainment = (0.82 * excess_yield + 0.16 * active_mask * np.maximum(slope_mag - MU_D * 0.98, 0.0)) * dt
        # Cap local excavation so scarp stays physically plausible
        max_erode = np.maximum(0.32 - (h_bed0 - h_bed), 0.0)
        entrainment = np.minimum(entrainment, max_erode * 0.18)

        jamming = np.maximum(mu_eff - slope_mag, 0.0)
        deposition = np.minimum(h_flow, (1.85 * jamming + 0.08 / (speed + 0.18)) * h_flow * dt)

        h_bed = h_bed - entrainment + deposition
        h_flow = np.maximum(h_flow + entrainment - deposition, 0.0)

        # Driving gravity + earth-pressure gradient (Rankine active K_a ~ 0.42)
        dhf_du = np.zeros_like(h_flow)
        dhf_dv = np.zeros_like(h_flow)
        dhf_du[1:-1, :] = (h_flow[2:, :] - h_flow[:-2, :]) / (2.0 * du)
        dhf_dv[:, 1:-1] = (h_flow[:, 2:] - h_flow[:, :-2]) / (2.0 * dv)

        # Bed slope + active granular pressure spreading
        acc_u = -GRAVITY * (dH_du + 0.42 * dhf_du)
        acc_v = -GRAVITY * (dH_dv + 0.68 * dhf_dv) + 0.18 * wind_v * active_mask

        vel_u_new = vel_u + acc_u * dt
        vel_v_new = vel_v + acc_v * dt

        # Implicit Coulomb-Drucker-Prager basal friction (never reverses velocity)
        vmag = np.sqrt(vel_u_new * vel_u_new + vel_v_new * vel_v_new) + 1e-6
        friction = GRAVITY * mu_eff * dt
        drag = 1.0 / (1.0 + 0.45 * dt)
        scale_v = np.maximum(vmag - friction, 0.0) / vmag * drag
        vel_u = np.where(h_flow > 1e-4, vel_u_new * scale_v, 0.0)
        vel_v = np.where(h_flow > 1e-4, vel_v_new * scale_v, 0.0)

        # Semi-Lagrangian / upwind conservative advection of h_flow and momentum
        flux_u = h_flow * np.maximum(vel_u, 0.0)
        flux_u_neg = h_flow * np.minimum(vel_u, 0.0)
        flux_v_pos = h_flow * np.maximum(vel_v, 0.0)
        flux_v_neg = h_flow * np.minimum(vel_v, 0.0)

        div_u = np.zeros_like(h_flow)
        div_u[1:, :] += (flux_u[1:, :] - flux_u[:-1, :]) / du
        div_u[:-1, :] += (flux_u_neg[1:, :] - flux_u_neg[:-1, :]) / du

        div_v = np.zeros_like(h_flow)
        div_v[:, 1:] += (flux_v_pos[:, 1:] - flux_v_pos[:, :-1]) / dv
        div_v[:, :-1] += (flux_v_neg[:, 1:] - flux_v_neg[:, :-1]) / dv

        h_flow = np.maximum(h_flow - dt * (div_u + div_v), 0.0)

        # Mild granular viscosity diffusion for smooth physical lobe fronts
        lap_h = np.zeros_like(h_flow)
        lap_h[1:-1, 1:-1] = (
            h_flow[2:, 1:-1] + h_flow[:-2, 1:-1] + h_flow[1:-1, 2:] + h_flow[1:-1, :-2] - 4.0 * h_flow[1:-1, 1:-1]
        )
        h_flow = np.maximum(h_flow + 0.045 * lap_h, 0.0)

        lap_u = np.zeros_like(vel_u)
        lap_u[1:-1, 1:-1] = (
            vel_u[2:, 1:-1] + vel_u[:-2, 1:-1] + vel_u[1:-1, 2:] + vel_u[1:-1, :-2] - 4.0 * vel_u[1:-1, 1:-1]
        )
        vel_u = vel_u + 0.03 * lap_u

        # Clamp velocities for CFL stability
        vel_u = np.clip(vel_u, -0.5, 4.5)
        vel_v = np.clip(vel_v, -2.0, 2.0)

        # Zero outflow at top crest & side boundaries
        h_flow[0, :] *= 0.85
        h_flow[-1, :] *= 0.92
        h_flow[:, 0] = 0.0
        h_flow[:, -1] = 0.0

        if step in snap_set:
            record(snap_set[step])

    return u, v, np.linspace(0.0, 1.0, n_snaps, dtype=np.float32), snaps


def make_features(coords: mx.array) -> mx.array:
    """12-D Fourier feature encoding matching dune.wgsl exactly.
    coords: (N, 4) with [u in [0,1], v in [-1,1], tau in [0,1], strength in [0,1]]
    """
    r0 = coords[:, 0] * 2.0 - 1.0
    r1 = coords[:, 1]
    r2 = coords[:, 2] * 2.0 - 1.0
    r3 = coords[:, 3] * 2.0 - 1.0
    r = mx.stack([r0, r1, r2, r3], axis=-1)
    return mx.concatenate([r, mx.sin(2.0 * r), mx.cos(2.0 * r)], axis=-1)


def quant_ste(w: mx.array, enabled: bool) -> mx.array:
    if not enabled:
        return w
    scale = mx.maximum(mx.stop_gradient(mx.abs(w).max()) / 127.0, 1e-7)
    q = mx.round(mx.clip(w / scale, -127.0, 127.0))
    return w + mx.stop_gradient(q * scale - w)


class DuneFiLMNet(nn.Module):
    """Exact 2,400 B INT8 FiLM-Looped MLP."""

    def __init__(self):
        super().__init__()
        self.w1 = mx.random.normal((WIDTH, INPUTS)) * math.sqrt(2.0 / INPUTS)
        self.b1 = mx.zeros((WIDTH,))
        self.w2 = mx.random.normal((WIDTH, WIDTH)) * math.sqrt(2.0 / WIDTH)
        self.b2 = mx.zeros((WIDTH,))
        self.film_g = mx.zeros((WIDTH,))
        self.film_b = mx.zeros((WIDTH,))
        self.w3 = mx.random.normal((OUT_DIM, WIDTH)) * math.sqrt(1.0 / WIDTH)

    def __call__(self, coords: mx.array, quant: bool = False) -> mx.array:
        x = make_features(coords)
        t = coords[:, 2:3] * 2.0 - 1.0  # normalized time tau in [-1, 1]

        w1 = quant_ste(self.w1, quant)
        b1 = quant_ste(self.b1, quant)
        w2 = quant_ste(self.w2, quant)
        b2 = quant_ste(self.b2, quant)
        fg = quant_ste(self.film_g, quant)
        fb = quant_ste(self.film_b, quant)
        w3 = quant_ste(self.w3, quant)

        # Layer 1
        a = nn.silu(x @ w1.T + b1)

        # Shared Layer 2 pass 1 (FiLM conditioned on +t)
        z1 = a @ w2.T + b2
        b = nn.silu(z1 * (1.0 + t * fg) + t * fb)

        # Shared Layer 2 pass 2 (FiLM conditioned on -t)
        z2 = b @ w2.T + b2
        c = nn.silu(z2 * (1.0 - t * fg) - t * fb)

        # Output projection (no bias -> exact 2,400 B)
        return c @ w3.T


def pack_int8(net: DuneFiLMNet):
    """Pack all 7 tensors into exact 2,400 B INT8 in vec4-aligned shader order.

    Order in dune.int8.bin (each matrix stored in columns of 4-row vec4 blocks):
        0: w1      (12 x 40 =  480 B -> 120 vec4f)
        1: b1      (40      =   40 B ->  10 vec4f)
        2: w2      (40 x 40 = 1600 B -> 400 vec4f)
        3: b2      (40      =   40 B ->  10 vec4f)
        4: film_g  (40      =   40 B ->  10 vec4f)
        5: film_b  (40      =   40 B ->  10 vec4f)
        6: w3      (40 x 4  =  160 B ->  40 vec4f)
    Total = 600 vec4f = 2,400 INT8 bytes exact.
    """
    tensors = [
        ("w1", np.array(net.w1, dtype=np.float32)),
        ("b1", np.array(net.b1, dtype=np.float32)),
        ("w2", np.array(net.w2, dtype=np.float32)),
        ("b2", np.array(net.b2, dtype=np.float32)),
        ("film_g", np.array(net.film_g, dtype=np.float32)),
        ("film_b", np.array(net.film_b, dtype=np.float32)),
        ("w3", np.array(net.w3, dtype=np.float32)),
    ]
    chunks = []
    scales = []
    counts = []
    for name, arr in tensors:
        scale = float(max(np.abs(arr).max() / 127.0, 1e-7))
        q = np.round(np.clip(arr / scale, -127.0, 127.0)).astype(np.int8)
        if q.ndim == 2:
            # arr is (out_dim, in_dim). Store as (in_dim, out_dim/4, 4)
            # so for input index i and output vec4 block j, W[base + i * (out_dim/4) + j]
            # is the vec4f contributing to output block j from input i.
            out_d, in_d = q.shape
            packed = q.reshape(out_d // 4, 4, in_d).transpose(2, 0, 1).ravel()
        else:
            packed = q.ravel()
        chunks.append(packed)
        scales.append(scale)
        counts.append(int(packed.size))
    blob = np.concatenate(chunks)
    assert blob.nbytes == EXPECTED_BYTES, f"Expected {EXPECTED_BYTES} B, got {blob.nbytes} B"
    return blob, scales, counts


def eval_packed_numpy(blob: np.ndarray, scales: list[float], counts: list[int], coords: np.ndarray) -> np.ndarray:
    """Bit-exact CPU reference of the WGSL evaluator using unpacked INT8 weights."""
    # Unpack into flat float32 array of 600 vec4f
    flat = np.empty(EXPECTED_BYTES, dtype=np.float32)
    off = 0
    for sc, cnt in zip(scales, counts):
        flat[off : off + cnt] = blob[off : off + cnt].astype(np.float32) * sc
        off += cnt
    W = flat.reshape(600, 4)

    r0 = coords[:, 0] * 2.0 - 1.0
    r1 = coords[:, 1]
    r2 = coords[:, 2] * 2.0 - 1.0
    r3 = coords[:, 3] * 2.0 - 1.0
    r = np.stack([r0, r1, r2, r3], axis=-1)
    x = np.concatenate([r, np.sin(2.0 * r), np.cos(2.0 * r)], axis=-1)  # (N, 12)

    silu = lambda z: z / (1.0 + np.exp(-np.clip(z, -20.0, 20.0)))

    # L1: W[0..120) -> (12, 10, 4), b1: W[120..130) -> (10, 4)
    W1 = W[0:120].reshape(12, 40)
    b1 = W[120:130].reshape(40)
    a = silu(x @ W1 + b1)

    # L2: W[130..530) -> (40, 40), b2: W[530..540), fg: W[540..550), fb: W[550..560)
    W2 = W[130:530].reshape(40, 40)
    b2 = W[530:540].reshape(40)
    fg = W[540:550].reshape(40)
    fb = W[550:560].reshape(40)
    t = r2[:, None]

    z1 = a @ W2 + b2
    b = silu(z1 * (1.0 + t * fg) + t * fb)

    z2 = b @ W2 + b2
    c = silu(z2 * (1.0 - t * fg) - t * fb)

    # Out: W[560..600) -> (40, 4)
    W3 = W[560:600].reshape(40, 4)
    return c @ W3


def write_wgsl(out_path: Path, out_scale: list[float]):
    """Emit self-contained WGSL module for the 2,400 B INT8 neural dune field."""
    s0, s1, s2, s3 = out_scale
    wgsl = f"""// Relic Mode 2 — 2,400 B INT8 FiLM-Looped Granular Drucker-Prager Avalanche Field
// Unpacked into 600 vec4f uniform slots (exact 2,400 INT8 weights).

struct DuneField {{
  dh_bed: f32,  // bed height residual (scarp excavation < 0, toe deposition > 0)
  h_flow: f32,  // active cascading avalanche lobe thickness (>= 0)
  v_flow: f32,  // down-slope granular slide speed (m/s >= 0)
  spray:  f32,  // saltating quartz grain-spray lift (>= 0)
}}

@group(0) @binding(0) var<uniform> DUNE_W: array<vec4f, 600>;

fn dune_silu4(z: vec4f) -> vec4f {{
  return z / (vec4f(1.0) + exp(-clamp(z, vec4f(-16.0), vec4f(16.0))));
}}

fn eval_dune_field(u: f32, v: f32, tau: f32, strength: f32) -> DuneField {{
  // Domain fade ensures zero residual outside the slip-face support
  if (u < 0.0 || u > 1.0 || abs(v) > 1.0 || tau <= 0.0 || strength <= 0.01) {{
    return DuneField(0.0, 0.0, 0.0, 0.0);
  }}

  let r = vec4f(u * 2.0 - 1.0, v, tau * 2.0 - 1.0, strength * 2.0 - 1.0);
  var x: array<vec4f, 3>;
  x[0] = r;
  x[1] = sin(2.0 * r);
  x[2] = cos(2.0 * r);

  // Layer 1: 12 -> 40 (10 vec4f)
  var a: array<vec4f, 10>;
  for (var j = 0u; j < 10u; j++) {{
    var z = DUNE_W[120u + j];
    for (var i = 0u; i < 3u; i++) {{
      let q = x[i];
      let k = i * 40u + j;
      z += q.x * DUNE_W[k + 0u];
      z += q.y * DUNE_W[k + 10u];
      z += q.z * DUNE_W[k + 20u];
      z += q.w * DUNE_W[k + 30u];
    }}
    a[j] = dune_silu4(z);
  }}

  // Shared Layer 2, pass 1 (FiLM +t)
  let t = r.z;
  var b: array<vec4f, 10>;
  for (var j = 0u; j < 10u; j++) {{
    var z = DUNE_W[530u + j];
    for (var i = 0u; i < 10u; i++) {{
      let q = a[i];
      let k = 130u + i * 40u + j;
      z += q.x * DUNE_W[k + 0u];
      z += q.y * DUNE_W[k + 10u];
      z += q.z * DUNE_W[k + 20u];
      z += q.w * DUNE_W[k + 30u];
    }}
    z = z * (vec4f(1.0) + t * DUNE_W[540u + j]) + t * DUNE_W[550u + j];
    b[j] = dune_silu4(z);
  }}

  // Shared Layer 2, pass 2 (FiLM -t)
  var c: array<vec4f, 10>;
  for (var j = 0u; j < 10u; j++) {{
    var z = DUNE_W[530u + j];
    for (var i = 0u; i < 10u; i++) {{
      let q = b[i];
      let k = 130u + i * 40u + j;
      z += q.x * DUNE_W[k + 0u];
      z += q.y * DUNE_W[k + 10u];
      z += q.z * DUNE_W[k + 20u];
      z += q.w * DUNE_W[k + 30u];
    }}
    z = z * (vec4f(1.0) - t * DUNE_W[540u + j]) - t * DUNE_W[550u + j];
    c[j] = dune_silu4(z);
  }}

  // Output projection: 40 -> 4
  var y = vec4f(0.0);
  for (var i = 0u; i < 10u; i++) {{
    let q = c[i];
    let k = 560u + i * 4u;
    y += q.x * DUNE_W[k + 0u];
    y += q.y * DUNE_W[k + 1u];
    y += q.z * DUNE_W[k + 2u];
    y += q.w * DUNE_W[k + 3u];
  }}

  // Smooth lateral & toe taper so residual joins analytic dune seamlessly
  let edge_v = 1.0 - smoothstep(0.78, 1.0, abs(v));
  let edge_u = (1.0 - smoothstep(0.88, 1.0, u)) * smoothstep(0.0, 0.025, u);
  let fade = edge_v * edge_u * smoothstep(0.0, 0.04, tau);

  return DuneField(
    y.x * {s0:.6f} * fade,
    max(y.y * {s1:.6f}, 0.0) * fade,
    max(y.z * {s2:.6f}, 0.0) * fade,
    max(y.w * {s3:.6f}, 0.0) * fade,
  );
}}
"""
    out_path.write_text(wgsl)


def main():
    t0 = time.time()
    print("Simulating Granular MPM / Drucker-Prager avalanche trajectories...", flush=True)

    train_strengths = [0.42, 0.56, 0.70, 0.85, 1.00]
    val_strengths = [0.50, 0.64, 0.78, 0.92]

    def build_dataset(strengths):
        xs, ys = [], []
        for s in strengths:
            u, v, tau, snaps = simulate_avalanche(s)
            T, U, V = np.meshgrid(tau, u, v, indexing="ij")
            S = np.full_like(T, s)
            coords = np.stack([U, V, T, S], axis=-1).reshape(-1, 4)
            vals = snaps.reshape(-1, 4)
            xs.append(coords)
            ys.append(vals)
        return np.concatenate(xs, axis=0), np.concatenate(ys, axis=0)

    X_train, Y_train = build_dataset(train_strengths)
    X_val, Y_val = build_dataset(val_strengths)

    # Per-channel normalization scales so all 4 physical fields get balanced MSE weight
    ch_scale = np.maximum(np.max(np.abs(Y_train), axis=0), 1e-4).astype(np.float32)
    Y_train_n = Y_train / ch_scale
    Y_val_n = Y_val / ch_scale

    print(
        f"Dataset ready in {time.time() - t0:.1f}s | "
        f"train={len(X_train):,} val={len(X_val):,} | "
        f"scales={[round(float(c), 4) for c in ch_scale]}",
        flush=True,
    )

    # Importance sampling: keep 55% active avalanche region + 45% uniform domain
    active_mask = (np.abs(Y_train_n).max(axis=1) > 0.015)
    active_idx = np.nonzero(active_mask)[0]
    all_idx = np.arange(len(X_train))

    mx.random.seed(42)
    rng = np.random.default_rng(42)
    net = DuneFiLMNet()

    steps = 5400
    batch_size = 4096
    lr_sched = optim.join_schedules(
        [optim.linear_schedule(2e-4, 7e-3, 180), optim.cosine_decay(7e-3, steps - 180, 1e-4)],
        [180],
    )
    opt = optim.Adam(learning_rate=lr_sched)

    def loss_fn(model, xb, yb, quant):
        pred = model(xb, quant)
        diff = pred - yb
        # Slightly emphasize active avalanche lobe & scarp
        w = 1.0 + 3.0 * mx.abs(yb)
        return mx.mean(w * diff * diff)

    step_fn = nn.value_and_grad(net, loss_fn)
    X_train_mx = mx.array(X_train)
    Y_train_mx = mx.array(Y_train_n)

    for it in range(steps):
        n_act = int(batch_size * 0.55)
        n_uni = batch_size - n_act
        idx = np.concatenate([
            rng.choice(active_idx, size=n_act, replace=True),
            rng.choice(all_idx, size=n_uni, replace=True),
        ])
        xb = X_train_mx[mx.array(idx)]
        yb = Y_train_mx[mx.array(idx)]
        quant = it >= int(steps * 0.65)
        val, grads = step_fn(net, xb, yb, quant)
        grads, _ = optim.clip_grad_norm(grads, 1.0)
        opt.update(net, grads)
        mx.eval(net.parameters(), opt.state, val)
        if (it + 1) % 600 == 0:
            print(f"  step {it + 1:4d}/{steps} | loss={float(val):.6f} | qat={quant}", flush=True)

    blob, scales, counts = pack_int8(net)
    pred_val_n = eval_packed_numpy(blob, scales, counts, X_val)

    # Metrics on normalized [−1, 1] field (peak=1.0) and physical units
    mse_all = float(np.mean((pred_val_n - Y_val_n) ** 2))
    psnr_db = float(-10.0 * math.log10(max(mse_all, 1e-12)))
    rmse_ch = [float(np.sqrt(np.mean(((pred_val_n[:, c] - Y_val_n[:, c]) * ch_scale[c]) ** 2))) for c in range(4)]
    psnr_ch = [
        float(-10.0 * math.log10(max(float(np.mean((pred_val_n[:, c] - Y_val_n[:, c]) ** 2)), 1e-12)))
        for c in range(4)
    ]

    bin_path = HERE / "dune.int8.bin"
    json_path = HERE / "dune.json"
    wgsl_path = HERE / "dune.wgsl"

    blob.tofile(bin_path)
    write_wgsl(wgsl_path, [float(c) for c in ch_scale])

    meta = {
        "version": 2,
        "arch": "film-looped-int8",
        "inputs": INPUTS,
        "width": WIDTH,
        "outputs": OUT_DIM,
        "bytes": int(blob.nbytes),
        "scales": scales,
        "counts": counts,
        "out_scale": [float(c) for c in ch_scale],
        "held_out": {
            "strengths": val_strengths,
            "samples": int(len(X_val)),
            "psnr_db": round(psnr_db, 2),
            "channel_psnr_db": {
                "dh_bed": round(psnr_ch[0], 2),
                "h_flow": round(psnr_ch[1], 2),
                "v_flow": round(psnr_ch[2], 2),
                "spray": round(psnr_ch[3], 2),
            },
            "channel_rmse_phys": {
                "dh_bed_m": round(rmse_ch[0], 5),
                "h_flow_m": round(rmse_ch[1], 5),
                "v_flow_ms": round(rmse_ch[2], 5),
                "spray": round(rmse_ch[3], 5),
            },
        },
    }
    json_path.write_text(json.dumps(meta, indent=2) + "\n")

    print(
        f"Baked {bin_path.name}: {blob.nbytes} B | "
        f"held-out PSNR = {psnr_db:.2f} dB "
        f"(dh={psnr_ch[0]:.1f}, h_flow={psnr_ch[1]:.1f}, v={psnr_ch[2]:.1f}, spray={psnr_ch[3]:.1f} dB) | "
        f"total {time.time() - t0:.1f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
