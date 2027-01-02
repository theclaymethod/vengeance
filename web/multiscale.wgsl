// Relic Multi-Scale Neural Layering WGSL library.
// Drop-in helpers for 8-order-of-magnitude (1 mm -> 100+ km) WebGPU scenes:
//   - Jitter-free Float32 hi/lo camera-relative origin reconstruction
//   - C2 quintic logarithmic scale-octave band weights (parity with web/multiscale.js)
//   - fwidth/derivative Nyquist anti-aliasing footprint gate
//   - Energy-preserving 3-band residual cascade combiner

// 64-byte (4 x vec4f) uniform block matching `packMultiscaleUniforms` in `web/multiscale.js`.
struct MultiscaleUniforms {
  origin_hi: vec4f,    // xyz = floating origin high f32 (m), w = rebase_count
  origin_lo: vec4f,    // xyz = floating origin low f32 (m),  w = altitude_m
  band_weights: vec4f, // x = micro, y = meso, z = regional,    w = log10(scale_m)
  scale_params: vec4f, // x = distance_m, y = scale_m, z = threshold_m, w = aux
};

// Reconstruct camera-relative local position (meters) from a split Float64
// world coordinate (world_hi, world_lo) without Float32 cancellation jitter.
// By Sterbenz's lemma, `world_hi - origin_hi` is bit-exact near the camera,
// and `world_lo - origin_lo` restores sub-millimeter precision at 100+ km.
// The `clamp` barrier prevents Metal/LLVM fast-math from reassociating
// `(world_hi - origin_hi) + (world_lo - origin_lo)` into
// `(world_hi + world_lo) - (origin_hi + origin_lo)`, which would discard `lo`.
fn msWorldToLocal(world_hi: vec3f, world_lo: vec3f, ms: MultiscaleUniforms) -> vec3f {
  let d_hi = clamp(world_hi - ms.origin_hi.xyz, vec3f(-1e30), vec3f(1e30));
  let d_lo = world_lo - ms.origin_lo.xyz;
  return d_hi + d_lo;
}

// C2-continuous quintic smoothstep on [edge0, edge1].
fn msQuintic(edge0: f32, edge1: f32, x: f32) -> f32 {
  let t = clamp((x - edge0) / max(edge1 - edge0, 1e-6), 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

// Custom-transition logarithmic octave band solver.
// `transitions` = vec4f(microToMesoMin, microToMesoMax, mesoToRegionalMin, mesoToRegionalMax)
// in log10(meters). Returns normalized vec3f(micro, meso, regional) summing to 1.0.
fn msBandWeightsCustom(alt_m: f32, dist_m: f32, transitions: vec4f) -> vec3f {
  let scale_m = max(max(abs(alt_m), abs(dist_m)), 1e-6);
  let log_s = log2(scale_m) * 0.3010299956639812;
  let t1 = msQuintic(transitions.x, transitions.y, log_s);
  let t2 = msQuintic(transitions.z, transitions.w, log_s);
  return vec3f(1.0 - t1, t1 * (1.0 - t2), t1 * t2);
}

// Canonical 3-band logarithmic quintic solver matching `computeScaleBands` in JS:
//   micro    : 1e-3 m .. 1 m      (transition [-0.5, +0.5] in log10 m)
//   meso     : 1 m    .. 1e3 m    (transition [ 2.5,  3.5] in log10 m)
//   regional : 1e3 m  .. 1.5e5 m+
fn msBandWeights(alt_m: f32, dist_m: f32) -> vec3f {
  return msBandWeightsCustom(alt_m, dist_m, vec4f(-0.5, 0.5, 2.5, 3.5));
}

// Compute-safe Nyquist footprint gate given an explicit world-space pixel
// footprint in meters and feature frequency in cycles/meter.
// Note: WGSL requires `low < high` in `smoothstep`, so we compute
// `1.0 - smoothstep(0.35, 1.2, footprint * feature_freq)`.
fn msFootprintGateFromSize(footprint_m: f32, feature_freq: f32) -> f32 {
  return 1.0 - smoothstep(0.35, 1.2, max(footprint_m, 0.0) * max(feature_freq, 0.0));
}

// Continuous fragment-stage Nyquist anti-aliasing gate using screen-space
// derivatives of the camera-relative local position. Prevents sub-pixel
// shimmer and popping as features cross scale octaves.
fn msFootprintGate(pos_local: vec3f, feature_freq: f32) -> f32 {
  let dx = dpdx(pos_local);
  let dy = dpdy(pos_local);
  let footprint = max(length(dx), length(dy));
  return msFootprintGateFromSize(footprint, feature_freq);
}

// LEADR / Toksvig footprint-to-roughness conversion.
// Folds sub-pixel normal variance into effective GGX roughness as fine surface
// features fall below the pixel Nyquist limit:
//   r_eff = sqrt(clamp(base_rough^2 + normal_var * (1 - gate), 0, 1))
// Ensures macro sand-grain glints transition smoothly into satin dune slopes
// with zero aliasing shimmer across logarithmic zoom octaves.
fn msFootprintRoughness(
  base_rough: f32,
  normal_var: f32,
  footprint_m: f32,
  feature_freq: f32,
) -> f32 {
  let gate = msFootprintGateFromSize(footprint_m, feature_freq);
  let r = clamp(base_rough, 0.0, 1.0);
  let v = max(normal_var, 0.0);
  return sqrt(clamp(r * r + v * (1.0 - gate), 0.0, 1.0));
}

// Fragment-stage convenience wrapper for `msFootprintRoughness` using
// screen-space derivatives of `pos_local` to measure the world-space footprint.
fn msFootprintRoughnessLocal(
  base_rough: f32,
  normal_var: f32,
  pos_local: vec3f,
  feature_freq: f32,
) -> f32 {
  let dx = dpdx(pos_local);
  let dy = dpdy(pos_local);
  let footprint = max(length(dx), length(dy));
  return msFootprintRoughness(base_rough, normal_var, footprint, feature_freq);
}

// Energy-preserving 3-band residual cascade combiner.
// Gated-out fine-band weight cascades cleanly up into the next coarser band:
//   eff_micro + eff_meso + eff_regional == w.x + w.y + w.z == 1.0 identically.
fn msCascadeBlend(
  micro_val: vec3f,
  meso_val: vec3f,
  regional_val: vec3f,
  w: vec3f,
  gate_micro: f32,
  gate_meso: f32,
) -> vec3f {
  let gm = clamp(gate_micro, 0.0, 1.0);
  let ge = clamp(gate_meso, 0.0, 1.0);
  let eff_micro = w.x * gm;
  let carry_to_meso = w.x * (1.0 - gm);
  let eff_meso = (w.y + carry_to_meso) * ge;
  let carry_to_regional = (w.y + carry_to_meso) * (1.0 - ge);
  let eff_regional = w.z + carry_to_regional;
  return micro_val * eff_micro + meso_val * eff_meso + regional_val * eff_regional;
}

// Scalar variant of `msCascadeBlend` for height, roughness, or foam fields.
fn msCascadeBlendF32(
  micro_val: f32,
  meso_val: f32,
  regional_val: f32,
  w: vec3f,
  gate_micro: f32,
  gate_meso: f32,
) -> f32 {
  let gm = clamp(gate_micro, 0.0, 1.0);
  let ge = clamp(gate_meso, 0.0, 1.0);
  let eff_micro = w.x * gm;
  let carry_to_meso = w.x * (1.0 - gm);
  let eff_meso = (w.y + carry_to_meso) * ge;
  let carry_to_regional = (w.y + carry_to_meso) * (1.0 - ge);
  let eff_regional = w.z + carry_to_regional;
  return micro_val * eff_micro + meso_val * eff_meso + regional_val * eff_regional;
}
