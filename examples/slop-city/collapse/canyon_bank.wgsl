// Homogeneous 4x840 B rbnk-v1 Multi-Regime Canyon & Wet-Road Expert Bank (3,360 B packed INT8).
// Architecture: w=20 (Q=5 vec4), FiLM-Looped 2-pass, 210 vec4 per expert, 840 vec4 total.
//   expId = 0u: Canyon wall occlusion
//   expId = 1u: Dust-dulled wet asphalt puddle roughness/reflection damping
//   expId = 2u: Structural stress-crack & ledge darkening
//   expId = 3u: Neon/sodium street-signage back-scatter into the pyroclastic surge wall
// Strictly homogeneous indexed dispatch: CANYON_BANK[expId * 210u + i] (100% branchless).
// Supports shader-f16 storage path (evalCanyonBankF16 / bakeCanyonBankF16) with f32 fallback.
// On devices without shader-f16, strip lines between `// @f16-begin` and `// @f16-end`.

// @f16-begin
enable f16;
@group(0) @binding(0) var<storage, read> CANYON_BANK_F16: array<vec4<f16>, 840>;
// @f16-end

@group(0) @binding(0) var<storage, read> CANYON_BANK: array<vec4f, 840>;
@group(0) @binding(1) var canyonBankLutOut: texture_storage_3d<rgba16float, write>;

// @f16-begin
fn evalCanyonBankF16(expId: u32, p: vec4f) -> vec4f {
  let base = expId * 210u;
  var x: array<vec4<f16>, 4>;
  let rf = p * 2.0 - 1.0;
  let r = vec4<f16>(rf);
  x[0] = r;
  x[1] = vec4<f16>(sin(rf * 2.0));
  x[2] = vec4<f16>(cos(rf * 2.0));
  x[3] = vec4<f16>(1.0h, r.x * r.y, r.z * r.w, r.x * r.w);

  // Layer 1: 16 -> 20 (5 vec4), 80 vec4 [0..80)
  var a: array<vec4<f16>, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4<f16>(0.0h);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = base + i * 20u + j;
      z += v[0] * CANYON_BANK_F16[k + 0u];
      z += v[1] * CANYON_BANK_F16[k + 5u];
      z += v[2] * CANYON_BANK_F16[k + 10u];
      z += v[3] * CANYON_BANK_F16[k + 15u];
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
      z += v[0] * CANYON_BANK_F16[k + 0u];
      z += v[1] * CANYON_BANK_F16[k + 5u];
      z += v[2] * CANYON_BANK_F16[k + 10u];
      z += v[3] * CANYON_BANK_F16[k + 15u];
    }
    let t = r.w;
    z = z * (1.0h + t * CANYON_BANK_F16[base + 180u + j]) + t * CANYON_BANK_F16[base + 185u + j];
    b[j] = max(z, vec4<f16>(0.0h));
  }

  // Looped shared Layer 2 (pass 2, opposite FiLM phase)
  var c: array<vec4<f16>, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4<f16>(0.0h);
    for (var i = 0u; i < 5u; i++) {
      let v = b[i];
      let k = base + 80u + i * 20u + j;
      z += v[0] * CANYON_BANK_F16[k + 0u];
      z += v[1] * CANYON_BANK_F16[k + 5u];
      z += v[2] * CANYON_BANK_F16[k + 10u];
      z += v[3] * CANYON_BANK_F16[k + 15u];
    }
    let t = -r.w;
    z = z * (1.0h + t * CANYON_BANK_F16[base + 180u + j]) + t * CANYON_BANK_F16[base + 185u + j];
    c[j] = max(z, vec4<f16>(0.0h));
  }

  // Output layer: 20 -> 4, 20 vec4 [190..210)
  var z = vec4<f16>(0.0h);
  for (var i = 0u; i < 5u; i++) {
    let v = c[i];
    let k = base + 190u + i * 4u;
    z += v[0] * CANYON_BANK_F16[k + 0u];
    z += v[1] * CANYON_BANK_F16[k + 1u];
    z += v[2] * CANYON_BANK_F16[k + 2u];
    z += v[3] * CANYON_BANK_F16[k + 3u];
  }
  return clamp(vec4f(z), vec4f(0.0), vec4f(1.0));
}

// Bake all 4 experts into a 16x16x128 rgba16float 3D LUT (32 Z-slices per expert, dispatch 4x4x32)
@compute @workgroup_size(4, 4, 4)
fn bakeCanyonBankF16(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 16u || id.y >= 16u || id.z >= 128u) { return; }
  let expId = id.z / 32u;
  let localZ = id.z % 32u;
  let rad = f32(id.x) / 15.0;
  let h = f32(id.y) / 15.0;
  let facing = f32(localZ % 8u) / 7.0;
  let prog = f32(localZ / 8u) / 3.0;
  textureStore(canyonBankLutOut, vec3i(id), evalCanyonBankF16(expId, vec4f(rad, h, facing, prog)));
}
// @f16-end

fn evalCanyonBank(expId: u32, p: vec4f) -> vec4f {
  let base = expId * 210u;
  var x: array<vec4f, 4>;
  let r = p * 2.0 - 1.0;
  x[0] = r;
  x[1] = sin(r * 2.0);
  x[2] = cos(r * 2.0);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  // Layer 1: 16 -> 20 (5 vec4f), 80 vec4f [0..80)
  var a: array<vec4f, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = base + i * 20u + j;
      z += v[0] * CANYON_BANK[k + 0u];
      z += v[1] * CANYON_BANK[k + 5u];
      z += v[2] * CANYON_BANK[k + 10u];
      z += v[3] * CANYON_BANK[k + 15u];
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
      z += v[0] * CANYON_BANK[k + 0u];
      z += v[1] * CANYON_BANK[k + 5u];
      z += v[2] * CANYON_BANK[k + 10u];
      z += v[3] * CANYON_BANK[k + 15u];
    }
    let t = r.w;
    z = z * (1.0 + t * CANYON_BANK[base + 180u + j]) + t * CANYON_BANK[base + 185u + j];
    b[j] = max(z, vec4f(0.0));
  }

  // Looped shared Layer 2 (pass 2, opposite FiLM phase)
  var c: array<vec4f, 5>;
  for (var j = 0u; j < 5u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 5u; i++) {
      let v = b[i];
      let k = base + 80u + i * 20u + j;
      z += v[0] * CANYON_BANK[k + 0u];
      z += v[1] * CANYON_BANK[k + 5u];
      z += v[2] * CANYON_BANK[k + 10u];
      z += v[3] * CANYON_BANK[k + 15u];
    }
    let t = -r.w;
    z = z * (1.0 + t * CANYON_BANK[base + 180u + j]) + t * CANYON_BANK[base + 185u + j];
    c[j] = max(z, vec4f(0.0));
  }

  // Output layer: 20 -> 4, 20 vec4f [190..210)
  var z = vec4f(0.0);
  for (var i = 0u; i < 5u; i++) {
    let v = c[i];
    let k = base + 190u + i * 4u;
    z += v[0] * CANYON_BANK[k + 0u];
    z += v[1] * CANYON_BANK[k + 1u];
    z += v[2] * CANYON_BANK[k + 2u];
    z += v[3] * CANYON_BANK[k + 3u];
  }
  return clamp(z, vec4f(0.0), vec4f(1.0));
}

// Bake all 4 experts into a 16x16x128 rgba16float 3D LUT (32 Z-slices per expert, dispatch 4x4x32)
@compute @workgroup_size(4, 4, 4)
fn bakeCanyonBank(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 16u || id.y >= 16u || id.z >= 128u) { return; }
  let expId = id.z / 32u;
  let localZ = id.z % 32u;
  let rad = f32(id.x) / 15.0;
  let h = f32(id.y) / 15.0;
  let facing = f32(localZ % 8u) / 7.0;
  let prog = f32(localZ / 8u) / 3.0;
  textureStore(canyonBankLutOut, vec3i(id), evalCanyonBank(expId, vec4f(rad, h, facing, prog)));
}
