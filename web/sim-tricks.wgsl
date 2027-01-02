// Relic Proven Simulation & Frontier Hardware/Math WGSL Library (`web/sim-tricks.wgsl`).
//
// Codifies all 10 proven tricks (6 physics-preserving + 4 frontier hardware/math):
//   1. Curl-Potential Workgroup Fluid        (simCurlPotential2D, simWorkgroupCurlVelocity, simDivergence2D)
//   2. Conservative Antisymmetric Flux       (simAntisymmetricFlux, simConservativeFluxDivergence)
//   3. Scalar-Potential Elastic FEM PK1      (simNeoHookeanEnergy2D, simElasticPK1_2D)
//   4. SE(3) Bishop / Darboux Cloth & Hair   (SimBishopFrame, simParallelTransportBishop, simDarbouxCurvature, simApplySE3Residual)
//   5. Hybrid Blood WASM + INT8 Stress/Dust  (simHybridStressYield, simDustEmissionRate)
//   6. Cyclic-FiLM Phase Conditioning        (simCyclicFiLMPhase, simApplyCyclicFiLM)
//   7. TMU rgba8snorm w=12 Micro-Grid        (simTmuMicroGridBias, simEvalTmuMicroGridW12)
//   8. shader-f16 Storage Pattern & Guard    (storage-buffer f16 header pattern + Metal anti-pattern warnings)
//   9. FINER & SIREN Periodic Activations    (actSiren, actSiren4, actFiner, actFiner4)
//  10. Folded Low-Rank Delta Adapter         (simFoldWeightRow4, simFoldedLowRankDelta4, simFoldedLowRank2Vec4)
//
// Pure WebGPU WGSL (zero WebGL). Designed to be prepended or concatenated into
// compute or fragment pipelines without requiring optional extensions globally.

const SIM_TAU: f32 = 6.283185307179586;
const SIM_TILE_PAD: u32 = 10u; // 8x8 interior tile + 1-cell halo on each side (10x10 = 100)

// ============================================================================
// 1. Curl-Potential Workgroup Fluid (Identically Divergence-Free Velocity)
// ============================================================================
// Hard invariant outside MLP: discrete div(curl(Psi)) == 0 (< 1e-5).
// Populate `simPsiTile` in a 10x10 padded workgroup tile, call `workgroupBarrier()`,
// then read velocity via `simWorkgroupCurlVelocity(local_id.x, local_id.y, inv_2dx)`.

var<workgroup> simPsiTile: array<f32, 100>;

fn simCurlPotential2D(
  psi_l: f32,
  psi_r: f32,
  psi_d: f32,
  psi_u: f32,
  inv_2dx: f32,
) -> vec2f {
  return vec2f((psi_u - psi_d) * inv_2dx, -(psi_r - psi_l) * inv_2dx);
}

fn simWorkgroupCurlVelocity(lx: u32, ly: u32, inv_2dx: f32) -> vec2f {
  let cx = lx + 1u;
  let cy = ly + 1u;
  let psi_l = simPsiTile[cy * SIM_TILE_PAD + (cx - 1u)];
  let psi_r = simPsiTile[cy * SIM_TILE_PAD + (cx + 1u)];
  let psi_d = simPsiTile[(cy - 1u) * SIM_TILE_PAD + cx];
  let psi_u = simPsiTile[(cy + 1u) * SIM_TILE_PAD + cx];
  return simCurlPotential2D(psi_l, psi_r, psi_d, psi_u, inv_2dx);
}

fn simDivergence2D(
  u_l: vec2f,
  u_r: vec2f,
  u_d: vec2f,
  u_u: vec2f,
  inv_2dx: f32,
) -> f32 {
  return (u_r.x - u_l.x) * inv_2dx + (u_u.y - u_d.y) * inv_2dx;
}

// ============================================================================
// 2. Conservative Antisymmetric Flux (Exact Mass / Grain Conservation)
// ============================================================================
// Hard invariant outside MLP: F_ij == -F_ji => |sum(dh)| < 1e-6.
// Both the analytic diffusive term and the learned residual are antisymmetrized
// across every cell interface so mass leaving cell i enters cell j identically.

fn simAntisymmetricFlux(
  h_i: f32,
  h_j: f32,
  residual_ij: f32,
  residual_ji: f32,
  mobility: f32,
) -> f32 {
  return mobility * (h_i - h_j) + 0.5 * (residual_ij - residual_ji);
}

fn simConservativeFluxDivergence(
  f_right: f32,
  f_left: f32,
  f_up: f32,
  f_down: f32,
  dt_over_dx: f32,
) -> f32 {
  return -dt_over_dx * ((f_right - f_left) + (f_up - f_down));
}

// ============================================================================
// 3. Scalar-Potential Elastic FEM (First Piola-Kirchhoff Stress PK1)
// ============================================================================
// Hard invariant outside MLP: SO(2) frame-indifference, symmetric Cauchy stress
// (P * F^T), and conservative energy potential Psi(I1, J).

fn simNeoHookeanEnergy2D(F: mat2x2f, mu: f32, lambda: f32) -> f32 {
  let i1 = dot(F[0], F[0]) + dot(F[1], F[1]);
  let j = max(determinant(F), 1e-4);
  let log_j = log(j);
  return 0.5 * mu * (i1 - 2.0) - mu * log_j + 0.5 * lambda * log_j * log_j;
}

fn simElasticPK1_2D(
  F: mat2x2f,
  mu: f32,
  lambda: f32,
  dPsi_dI1_res: f32,
  dPsi_dJ_res: f32,
) -> mat2x2f {
  let j = max(determinant(F), 1e-4);
  let log_j = log(j);
  // Cofactor matrix of 2x2 column-major F satisfies F^T * cofF = J * I.
  let cof0 = vec2f(F[1].y, -F[1].x);
  let cof1 = vec2f(-F[0].y, F[0].x);
  let c1 = 2.0 * (0.5 * mu + dPsi_dI1_res);
  let cj = (-mu + lambda * log_j) / j + dPsi_dJ_res;
  return mat2x2f(F[0] * c1 + cof0 * cj, F[1] * c1 + cof1 * cj);
}

// ============================================================================
// 4. SE(3) Bishop / Darboux Cloth & Hair Frame
// ============================================================================
// Hard invariant outside MLP: SE(3) rigid-motion equivariance & twist-free
// parallel transport (no Frenet-Serret inflection flips).

struct SimBishopFrame {
  t: vec3f,
  n: vec3f,
  b: vec3f,
};

fn simParallelTransportBishop(prev: SimBishopFrame, next_t_raw: vec3f) -> SimBishopFrame {
  let next_t = normalize(next_t_raw);
  let axis = cross(prev.t, next_t);
  let sin_a = length(axis);
  var n = prev.n;
  if (sin_a > 1e-6) {
    let k = axis / sin_a;
    let cos_a = clamp(dot(prev.t, next_t), -1.0, 1.0);
    // Rodrigues rotation of prev.n around k by angle(prev.t, next_t).
    n = n * cos_a + cross(k, n) * sin_a + k * (dot(k, n) * (1.0 - cos_a));
  }
  n = normalize(n - next_t * dot(n, next_t));
  let b = normalize(cross(next_t, n));
  return SimBishopFrame(next_t, n, b);
}

fn simDarbouxCurvature(f0: SimBishopFrame, f1: SimBishopFrame, inv_ds: f32) -> vec3f {
  let dt = f1.t - f0.t;
  let dn = f1.n - f0.n;
  return vec3f(dot(dt, f0.n), dot(dt, f0.b), dot(dn, f0.b)) * inv_ds;
}

fn simApplySE3Residual(frame: SimBishopFrame, local_delta: vec3f) -> vec3f {
  return frame.t * local_delta.x + frame.n * local_delta.y + frame.b * local_delta.z;
}

// ============================================================================
// 5. Hybrid Blood WASM + INT8 Stress / Dust Helper
// ============================================================================
// Hard invariant outside MLP: rigid-body impulses, contact separation, and
// fracture graph topology stay deterministic in zero-import Blood WASM; GPU
// INT8 residual predicts continuous stress concentration and dust emission.

fn simHybridStressYield(wasm_stress: f32, neural_residual: f32, yield_limit: f32) -> f32 {
  return max(0.0, wasm_stress + neural_residual - yield_limit);
}

fn simDustEmissionRate(excess_stress: f32, impact_speed: f32, neural_plume: f32) -> f32 {
  return max(0.0, excess_stress * max(impact_speed, 0.0) * (1.0 + clamp(neural_plume, -0.5, 2.0)));
}

// ============================================================================
// 6. Cyclic-FiLM Phase Conditioning (Exact S^1 Loop Closure)
// ============================================================================
// Hard invariant outside MLP: simCyclicFiLMPhase(0.0) == simCyclicFiLMPhase(1.0)
// bit-identically via fract() before 2*pi embedding, eliminating wrap seams.

fn simCyclicFiLMPhase(phase01: f32) -> vec2f {
  let wrapped = fract(phase01);
  let angle = wrapped * SIM_TAU;
  return vec2f(cos(angle), sin(angle));
}

fn simApplyCyclicFiLM(
  h: vec4f,
  phase_cs: vec2f,
  gamma_c: vec4f,
  gamma_s: vec4f,
  beta_c: vec4f,
  beta_s: vec4f,
) -> vec4f {
  let gamma = vec4f(1.0) + phase_cs.x * gamma_c + phase_cs.y * gamma_s;
  let beta = phase_cs.x * beta_c + phase_cs.y * beta_s;
  return h * gamma + beta;
}

// ============================================================================
// 9. FINER & SIREN Periodic Activations (Declared before #7 w=12 decoder)
// ============================================================================
// Bounded finite outputs in [-1, 1]. FINER dynamically expands neuron frequency
// bandwidth via |z| + 1 for just 2 extra ALU ops (abs + fma) before sin().

fn actSiren(z: f32, omega0: f32) -> f32 {
  return sin(omega0 * z);
}

fn actSiren4(z: vec4f, omega0: f32) -> vec4f {
  return sin(omega0 * z);
}

fn actFiner(z: f32, omega0: f32) -> f32 {
  return sin(omega0 * (abs(z) + 1.0) * z);
}

fn actFiner4(z: vec4f, omega0: f32) -> vec4f {
  return sin(omega0 * (abs(z) + vec4f(1.0)) * z);
}

// ============================================================================
// 7. TMU rgba8snorm w=12 Micro-Grid Decoder
// ============================================================================
// Sample a 32x32 or 64x64 rgba8snorm texture with hardware bilinear filtering:
//   let feat = textureSampleLevel(microGrid, linearSamp, uv, 0.0);
// Offloads spatial positional encoding to fixed-function TMU and feeds 4 channels
// into an ultra-compact 4 -> 12 -> 3 FINER decoder (99 weights).

fn simTmuMicroGridBias(sample_snorm: vec4f, scale: f32) -> vec4f {
  return sample_snorm * scale;
}

fn simEvalTmuMicroGridW12(
  feat: vec4f,
  w_in: array<vec4f, 12>,
  b_in: array<vec4f, 3>,
  w_out: array<vec4f, 9>,
  b_out: vec3f,
  omega0: f32,
) -> vec3f {
  var h: array<vec4f, 3>;
  for (var g = 0u; g < 3u; g++) {
    let base = g * 4u;
    let z = b_in[g]
      + feat.x * w_in[base + 0u]
      + feat.y * w_in[base + 1u]
      + feat.z * w_in[base + 2u]
      + feat.w * w_in[base + 3u];
    h[g] = actFiner4(z, omega0);
  }
  let r = b_out.x + dot(h[0], w_out[0]) + dot(h[1], w_out[1]) + dot(h[2], w_out[2]);
  let g_ch = b_out.y + dot(h[0], w_out[3]) + dot(h[1], w_out[4]) + dot(h[2], w_out[5]);
  let b_ch = b_out.z + dot(h[0], w_out[6]) + dot(h[1], w_out[7]) + dot(h[2], w_out[8]);
  return vec3f(r, g_ch, b_ch);
}

// ============================================================================
// 8. shader-f16 Storage Pattern & Metal Anti-Pattern Warnings
// ============================================================================
// RECOMMENDED PATTERN (when `device.features.has('shader-f16')`):
//   enable f16;
//   @group(0) @binding(0) var<storage, read> W: array<vec4<f16>>;
//
// WHY `var<storage, read>` AND NOT `var<uniform>`:
//   WGSL requires `var<uniform>` array elements to have 16-byte stride, whereas
//   `vec4<f16>` has 8-byte stride. Binding as `var<storage, read>` is valid WGSL,
//   stays resident in Apple GPU L1 constant cache for <= 10 KiB Relic weights,
//   delivers ~2.1x faster dual-issue FP16 FMA, and has 0.000 dB PSNR drop from
//   Relic offset-128 / 160.0 INT8 weights.
//
// METAL / APPLE GPU ANTI-PATTERN WARNINGS (DO NOT USE IN INNER LOOPS):
//   1. NEVER use `dot4I8Packed` on Metal/Apple GPUs: lacks native fast path in
//      WebGPU->MSL translation and regresses MLP ALU throughput.
//   2. NEVER call `unpack4x8unorm` / `unpack4x8snorm` inline inside inner matmul
//      loops on Metal: burns shift/mask/float-convert ALU every pixel instead of
//      pre-decoding once at buffer upload into `array<vec4<f16>>` (or `vec4f`).
//
// Init/offline/debug reference decoders only (do NOT call in hot matmul loops):

fn simDecodeRelicOffset128(byte_val: u32) -> f32 {
  return (f32(byte_val & 0xffu) - 128.0) / 160.0;
}

fn simDecodeRelicOffset128Vec4(packed_u32: u32) -> vec4f {
  return vec4f(
    simDecodeRelicOffset128(packed_u32),
    simDecodeRelicOffset128(packed_u32 >> 8u),
    simDecodeRelicOffset128(packed_u32 >> 16u),
    simDecodeRelicOffset128(packed_u32 >> 24u),
  );
}

// ============================================================================
// 10. Folded Low-Rank Delta Adapter (Zero-Branch Multi-Regime Adaptation)
// ============================================================================
// Express per-zone/material weight delta as dW = alpha * U * V^T.
// Prefer `simFoldWeightRow4` at state-switch/upload time (0 extra fragment FLOPs),
// or `simFoldedLowRankDelta4` / `simFoldedLowRank2Vec4` for branchless runtime
// modulation (avoids the 77.6x WGSL `switch(regimeId)` warp-divergence cliff).

fn simFoldWeightRow4(base_w: vec4f, u_scalar: f32, v_row: vec4f, alpha: f32) -> vec4f {
  return base_w + (alpha * u_scalar) * v_row;
}

fn simFoldedLowRankDelta4(x: vec4f, u_col: vec4f, v_row: vec4f, alpha: f32) -> vec4f {
  return (alpha * dot(v_row, x)) * u_col;
}

fn simFoldedLowRank2Vec4(
  x: vec4f,
  u0: vec4f,
  v0: vec4f,
  u1: vec4f,
  v1: vec4f,
  alpha: f32,
) -> vec4f {
  return alpha * (dot(v0, x) * u0 + dot(v1, x) * u1);
}
