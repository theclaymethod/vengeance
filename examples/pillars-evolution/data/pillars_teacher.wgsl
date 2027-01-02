// Relic Mode 2 Homogeneous 4x840 B rbnk-v1 Cosmic Epoch Expert Bank (3,360 B packed INT8)
// Teacher: @bcjordan/astro-sim 0.5.0 (MIT) — 3D HLLCSolver + S_64 Adding-Doubling + CIE 1931 Spectral
//
// Architecture: w=20 (G=5 vec4), FiLM-Looped 2-pass, 210 vec4 per epoch, 840 vec4 total.
//   expId = 0u: Epoch 0 (0.1-1 Myr)     — Molecular Cloud Collapse
//   expId = 1u: Epoch 1 (1-5 Myr)       — Five Pillars Photoevaporation
//   expId = 2u: Epoch 2 (5-30 Myr)      — Supernova Blast & Shell Shredding
//   expId = 3u: Epoch 3 (30 Myr-3 Gyr)  — Billion-Year Galactic Recycling
//
// Strictly homogeneous indexed dispatch: EPOCH_BANK[expId * 210u + i] (100% branchless).
// Supports shader-f16 storage path (evalEpochF16 / evalEpochBlendF16) with f32 fallback.
// On devices without shader-f16, strip lines between `// @f16-begin` and `// @f16-end`.
//
// Inputs:
//   pos            : vec3f in [-1, 1]^3  (3D nebula volume coordinates)
//   tmu_feat       : vec4f in [-1, 1]^4  (hardware trilinear sample from 48^3 rgba8snorm TMU-3D)
//   uv_flux        : f32   in [0, 1]     (OB-star ionizing UV flux)
//   turbulence     : f32   in [0, 1]     (Kolmogorov ISM turbulence amplitude)
//   shock_strength : f32   in [0, 1]     (supernova / collapse shock intensity)
//
// Outputs vec4f:
//   x = delta_rho_dust in [-0.5, 0.5] (signed dust density residual over TMU-3D epoch base)
//   y = ion_Halpha     in [0.0, 1.0]  (H-alpha 656.3 nm emission intensity)
//   z = ion_OIII       in [0.0, 1.0]  ([O III] 500.7 nm emission intensity)
//   w = ion_SII        in [0.0, 1.0]  ([S II] 671.6 nm emission intensity)

// @f16-begin
enable f16;
@group(0) @binding(0) var<storage, read> EPOCH_BANK_F16: array<vec4<f16>, 840>;
// @f16-end

@group(0) @binding(0) var<storage, read> EPOCH_BANK: array<vec4f, 840>;

// @f16-begin
fn evalEpochF16(
  expId: u32,
  pos: vec3f,
  tmu_feat: vec4f,
  uv_flux: f32,
  turbulence: f32,
  shock_strength: f32,
) -> vec4f {
  let base = expId * 210u;
  let uv_c = uv_flux * 2.0 - 1.0;
  let turb_c = turbulence * 2.0 - 1.0;
  let shock_c = shock_strength * 2.0 - 1.0;
  let r_xz = sqrt(pos.x * pos.x + pos.z * pos.z + 1e-8) * 2.0 - 1.0;
  let t = f16(0.5 * uv_c + 0.3 * shock_c + 0.2 * turb_c);

  var x: array<vec4<f16>, 4>;
  x[0] = vec4<f16>(f16(pos.x), f16(pos.y), f16(pos.z), f16(tmu_feat.x));
  x[1] = vec4<f16>(f16(tmu_feat.y), f16(tmu_feat.z), f16(tmu_feat.w), f16(uv_c));
  x[2] = vec4<f16>(f16(turb_c), f16(shock_c), f16(sin(2.0 * pos.y)), f16(cos(2.0 * pos.y)));
  x[3] = vec4<f16>(1.0h, f16(r_xz), f16(pos.y * uv_c), f16(pos.x * shock_c));

  // Layer 1: 16 -> 20 (5 vec4<f16>), 80 vec4 [0..80)
  var a: array<vec4<f16>, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4<f16>(0.0h);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = base + i * 20u + j;
      z += v[0] * EPOCH_BANK_F16[k + 0u];
      z += v[1] * EPOCH_BANK_F16[k + 5u];
      z += v[2] * EPOCH_BANK_F16[k + 10u];
      z += v[3] * EPOCH_BANK_F16[k + 15u];
    }
    a[j] = max(z, vec4<f16>(0.0h));
  }

  // Looped shared Layer 2 (pass 1): 20 -> 20, 100 vec4 [80..180), FiLM gamma [180..185), beta [185..190)
  var b: array<vec4<f16>, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4<f16>(0.0h);
    for (var i = 0u; i < 5u; i++) {
      let v = a[i];
      let k = base + 80u + i * 20u + j;
      z += v[0] * EPOCH_BANK_F16[k + 0u];
      z += v[1] * EPOCH_BANK_F16[k + 5u];
      z += v[2] * EPOCH_BANK_F16[k + 10u];
      z += v[3] * EPOCH_BANK_F16[k + 15u];
    }
    z = z * (1.0h + t * EPOCH_BANK_F16[base + 180u + j]) + t * EPOCH_BANK_F16[base + 185u + j];
    b[j] = max(z, vec4<f16>(0.0h));
  }

  // Looped shared Layer 2 (pass 2, opposite FiLM phase)
  var c: array<vec4<f16>, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4<f16>(0.0h);
    for (var i = 0u; i < 5u; i++) {
      let v = b[i];
      let k = base + 80u + i * 20u + j;
      z += v[0] * EPOCH_BANK_F16[k + 0u];
      z += v[1] * EPOCH_BANK_F16[k + 5u];
      z += v[2] * EPOCH_BANK_F16[k + 10u];
      z += v[3] * EPOCH_BANK_F16[k + 15u];
    }
    z = z * (1.0h - t * EPOCH_BANK_F16[base + 180u + j]) - t * EPOCH_BANK_F16[base + 185u + j];
    c[j] = max(z, vec4<f16>(0.0h));
  }

  // Output layer: 20 -> 4, 20 vec4 [190..210)
  var out_h = vec4<f16>(0.0h);
  for (var i = 0u; i < 5u; i++) {
    let v = c[i];
    let k = base + 190u + i * 4u;
    out_h += v[0] * EPOCH_BANK_F16[k + 0u];
    out_h += v[1] * EPOCH_BANK_F16[k + 1u];
    out_h += v[2] * EPOCH_BANK_F16[k + 2u];
    out_h += v[3] * EPOCH_BANK_F16[k + 3u];
  }
  let out = vec4f(out_h);
  return vec4f(
    clamp(out.x, -0.5, 0.5),
    clamp(out.y, 0.0, 1.0),
    clamp(out.z, 0.0, 1.0),
    clamp(out.w, 0.0, 1.0),
  );
}

fn evalEpochBlendF16(
  pos: vec3f,
  tmu_feat: vec4f,
  cosmic_age_norm: f32,
  uv_flux: f32,
  turbulence: f32,
  shock_strength: f32,
) -> vec4f {
  let s = clamp(cosmic_age_norm, 0.0, 1.0) * 3.0;
  let e0 = min(u32(floor(s)), 3u);
  let e1 = min(e0 + 1u, 3u);
  let frac = smoothstep(0.0, 1.0, fract(s));
  let v0 = evalEpochF16(e0, pos, tmu_feat, uv_flux, turbulence, shock_strength);
  let v1 = evalEpochF16(e1, pos, tmu_feat, uv_flux, turbulence, shock_strength);
  return mix(v0, v1, frac);
}
// @f16-end

fn evalEpoch(
  expId: u32,
  pos: vec3f,
  tmu_feat: vec4f,
  uv_flux: f32,
  turbulence: f32,
  shock_strength: f32,
) -> vec4f {
  let base = expId * 210u;
  let uv_c = uv_flux * 2.0 - 1.0;
  let turb_c = turbulence * 2.0 - 1.0;
  let shock_c = shock_strength * 2.0 - 1.0;
  let r_xz = sqrt(pos.x * pos.x + pos.z * pos.z + 1e-8) * 2.0 - 1.0;
  let t = 0.5 * uv_c + 0.3 * shock_c + 0.2 * turb_c;

  var x: array<vec4f, 4>;
  x[0] = vec4f(pos.x, pos.y, pos.z, tmu_feat.x);
  x[1] = vec4f(tmu_feat.y, tmu_feat.z, tmu_feat.w, uv_c);
  x[2] = vec4f(turb_c, shock_c, sin(2.0 * pos.y), cos(2.0 * pos.y));
  x[3] = vec4f(1.0, r_xz, pos.y * uv_c, pos.x * shock_c);

  // Layer 1: 16 -> 20 (5 vec4f), 80 vec4f [0..80)
  var a: array<vec4f, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = base + i * 20u + j;
      z += v[0] * EPOCH_BANK[k + 0u];
      z += v[1] * EPOCH_BANK[k + 5u];
      z += v[2] * EPOCH_BANK[k + 10u];
      z += v[3] * EPOCH_BANK[k + 15u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  // Looped shared Layer 2 (pass 1): 20 -> 20, 100 vec4f [80..180), FiLM gamma [180..185), beta [185..190)
  var b: array<vec4f, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 5u; i++) {
      let v = a[i];
      let k = base + 80u + i * 20u + j;
      z += v[0] * EPOCH_BANK[k + 0u];
      z += v[1] * EPOCH_BANK[k + 5u];
      z += v[2] * EPOCH_BANK[k + 10u];
      z += v[3] * EPOCH_BANK[k + 15u];
    }
    z = z * (1.0 + t * EPOCH_BANK[base + 180u + j]) + t * EPOCH_BANK[base + 185u + j];
    b[j] = max(z, vec4f(0.0));
  }

  // Looped shared Layer 2 (pass 2, opposite FiLM phase)
  var c: array<vec4f, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 5u; i++) {
      let v = b[i];
      let k = base + 80u + i * 20u + j;
      z += v[0] * EPOCH_BANK[k + 0u];
      z += v[1] * EPOCH_BANK[k + 5u];
      z += v[2] * EPOCH_BANK[k + 10u];
      z += v[3] * EPOCH_BANK[k + 15u];
    }
    z = z * (1.0 - t * EPOCH_BANK[base + 180u + j]) - t * EPOCH_BANK[base + 185u + j];
    c[j] = max(z, vec4f(0.0));
  }

  // Output layer: 20 -> 4, 20 vec4f [190..210)
  var out = vec4f(0.0);
  for (var i = 0u; i < 5u; i++) {
    let v = c[i];
    let k = base + 190u + i * 4u;
    out += v[0] * EPOCH_BANK[k + 0u];
    out += v[1] * EPOCH_BANK[k + 1u];
    out += v[2] * EPOCH_BANK[k + 2u];
    out += v[3] * EPOCH_BANK[k + 3u];
  }
  return vec4f(
    clamp(out.x, -0.5, 0.5),
    clamp(out.y, 0.0, 1.0),
    clamp(out.z, 0.0, 1.0),
    clamp(out.w, 0.0, 1.0),
  );
}

fn evalEpochBlend(
  pos: vec3f,
  tmu_feat: vec4f,
  cosmic_age_norm: f32,
  uv_flux: f32,
  turbulence: f32,
  shock_strength: f32,
) -> vec4f {
  let s = clamp(cosmic_age_norm, 0.0, 1.0) * 3.0;
  let e0 = min(u32(floor(s)), 3u);
  let e1 = min(e0 + 1u, 3u);
  let frac = smoothstep(0.0, 1.0, fract(s));
  let v0 = evalEpoch(e0, pos, tmu_feat, uv_flux, turbulence, shock_strength);
  let v1 = evalEpoch(e1, pos, tmu_feat, uv_flux, turbulence, shock_strength);
  return mix(v0, v1, frac);
}
