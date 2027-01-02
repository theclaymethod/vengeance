// Relic Mode 2 Stress & Dynamic Canyon Occlusion Field (1,104 B packed INT8, H=24, FiLM-Looped).
// Weights: 276 vec4 (1,104 B, offset-128, /160.0), 49.91 dB held-out PSNR.
// Supports shader-f16 storage path (bakeOcclusionLutF16) with f32 uniform fallback (bakeOcclusionLut).
// On devices without shader-f16, strip lines between `// @f16-begin` and `// @f16-end`.

// @f16-begin
enable f16;
@group(0) @binding(0) var<storage, read> W_occ_f16: array<vec4<f16>, 276>;
// @f16-end

@group(0) @binding(0) var<uniform> W_occ: array<vec4f, 276>;
@group(0) @binding(1) var occLutOut: texture_storage_3d<rgba16float, write>;

fn occlusionBase(p: vec4f) -> vec4f {
  let rad = p.x;
  let h = p.y;
  let facing = p.z;
  let prog = p.w;
  return clamp(vec4f(
    prog * exp(-2.2 * rad) * (1.0 - 0.55 * h),
    prog * exp(-1.8 * rad) * exp(-2.5 * h),
    prog * exp(-3.4 * rad) * (0.5 + 0.5 * facing),
    prog * exp(-2.4 * rad) * exp(-5.0 * h)
  ), vec4f(0.0), vec4f(1.0));
}

// @f16-begin
fn relicCanyonOcclusionF16(p: vec4f) -> vec4f {
  var x: array<vec4<f16>, 4>;
  let rf = p * 2.0 - 1.0;
  let r = vec4<f16>(rf);
  x[0] = r;
  x[1] = vec4<f16>(sin(rf * 2.0));
  x[2] = vec4<f16>(cos(rf * 2.0));
  x[3] = vec4<f16>(1.0h, r.x * r.y, r.z * r.w, r.x * r.w);

  var a: array<vec4<f16>, 6>;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4<f16>(0.0h);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = i * 24u + j;
      z += v[0] * W_occ_f16[k + 0u];
      z += v[1] * W_occ_f16[k + 6u];
      z += v[2] * W_occ_f16[k + 12u];
      z += v[3] * W_occ_f16[k + 18u];
    }
    a[j] = max(z, vec4<f16>(0.0h));
  }

  var b: array<vec4<f16>, 6>;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4<f16>(0.0h);
    for (var i = 0u; i < 6u; i++) {
      let v = a[i];
      let k = 96u + i * 24u + j;
      z += v[0] * W_occ_f16[k + 0u];
      z += v[1] * W_occ_f16[k + 6u];
      z += v[2] * W_occ_f16[k + 12u];
      z += v[3] * W_occ_f16[k + 18u];
    }
    let t = r.w;
    z = z * (1.0h + t * W_occ_f16[240u + j]) + t * W_occ_f16[246u + j];
    b[j] = max(z, vec4<f16>(0.0h));
  }

  var c: array<vec4<f16>, 6>;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4<f16>(0.0h);
    for (var i = 0u; i < 6u; i++) {
      let v = b[i];
      let k = 96u + i * 24u + j;
      z += v[0] * W_occ_f16[k + 0u];
      z += v[1] * W_occ_f16[k + 6u];
      z += v[2] * W_occ_f16[k + 12u];
      z += v[3] * W_occ_f16[k + 18u];
    }
    let t = -r.w;
    z = z * (1.0h + t * W_occ_f16[240u + j]) + t * W_occ_f16[246u + j];
    c[j] = max(z, vec4<f16>(0.0h));
  }

  var z = vec4<f16>(0.0h);
  for (var i = 0u; i < 6u; i++) {
    let v = c[i];
    let k = 252u + i * 4u;
    z += v[0] * W_occ_f16[k + 0u];
    z += v[1] * W_occ_f16[k + 1u];
    z += v[2] * W_occ_f16[k + 2u];
    z += v[3] * W_occ_f16[k + 3u];
  }
  return clamp(vec4f(z) + occlusionBase(p), vec4f(0.0), vec4f(1.0));
}

@compute @workgroup_size(4, 4, 4)
fn bakeOcclusionLutF16(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 16u || id.y >= 16u || id.z >= 32u) { return; }
  let rad = f32(id.x) / 15.0;
  let h = f32(id.y) / 15.0;
  let facing = f32(id.z % 8u) / 7.0;
  let prog = f32(id.z / 8u) / 3.0;
  textureStore(occLutOut, vec3i(id), relicCanyonOcclusionF16(vec4f(rad, h, facing, prog)));
}
// @f16-end

// Inputs p = (radial_norm, height_norm, facing_norm, surge_progress) in [0, 1]^4.
// Outputs (canyon_ao, dust_veil_darken, stress_crack_darken, wet_asphalt_damp).
fn relicCanyonOcclusion(p: vec4f) -> vec4f {
  var x: array<vec4f, 4>;
  let r = p * 2.0 - 1.0;
  x[0] = r;
  x[1] = sin(r * 2.0);
  x[2] = cos(r * 2.0);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  // Layer 1: 16 -> 24 (6 vec4f), 4*24 = 96 vec4f [0..96)
  var a: array<vec4f, 6>;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = i * 24u + j;
      z += v[0] * W_occ[k + 0u];
      z += v[1] * W_occ[k + 6u];
      z += v[2] * W_occ[k + 12u];
      z += v[3] * W_occ[k + 18u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  // Looped shared Layer 2 (pass 1): 24 -> 24, 6*24 = 144 vec4f [96..240)
  // FiLM gamma [240..246), beta [246..252)
  var b: array<vec4f, 6>;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 6u; i++) {
      let v = a[i];
      let k = 96u + i * 24u + j;
      z += v[0] * W_occ[k + 0u];
      z += v[1] * W_occ[k + 6u];
      z += v[2] * W_occ[k + 12u];
      z += v[3] * W_occ[k + 18u];
    }
    let t = r.w;
    z = z * (1.0 + t * W_occ[240u + j]) + t * W_occ[246u + j];
    b[j] = max(z, vec4f(0.0));
  }

  // Looped shared Layer 2 (pass 2)
  var c: array<vec4f, 6>;
  for (var j = 0u; j < 6u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 6u; i++) {
      let v = b[i];
      let k = 96u + i * 24u + j;
      z += v[0] * W_occ[k + 0u];
      z += v[1] * W_occ[k + 6u];
      z += v[2] * W_occ[k + 12u];
      z += v[3] * W_occ[k + 18u];
    }
    let t = -r.w;
    z = z * (1.0 + t * W_occ[240u + j]) + t * W_occ[246u + j];
    c[j] = max(z, vec4f(0.0));
  }

  // Output layer: 24 -> 4, 24 vec4f [252..276)
  var z = vec4f(0.0);
  for (var i = 0u; i < 6u; i++) {
    let v = c[i];
    let k = 252u + i * 4u;
    z += v[0] * W_occ[k + 0u];
    z += v[1] * W_occ[k + 1u];
    z += v[2] * W_occ[k + 2u];
    z += v[3] * W_occ[k + 3u];
  }
  return clamp(z + occlusionBase(p), vec4f(0.0), vec4f(1.0));
}

// Dispatch workgroups (4, 4, 8) once at load into a 16x16x32 rgba16float 3D texture.
@compute @workgroup_size(4, 4, 4)
fn bakeOcclusionLut(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 16u || id.y >= 16u || id.z >= 32u) { return; }
  let rad = f32(id.x) / 15.0;
  let h = f32(id.y) / 15.0;
  let facing = f32(id.z % 8u) / 7.0;
  let prog = f32(id.z / 8u) / 3.0;
  textureStore(occLutOut, vec3i(id), relicCanyonOcclusion(vec4f(rad, h, facing, prog)));
}
