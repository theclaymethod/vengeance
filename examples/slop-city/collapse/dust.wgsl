// Relic Mode 2 Multi-Scatter Collapse Dust Field (2,088 B packed INT8, H=36, FiLM-Looped).
// Weights: 522 vec4f (2,088 B, offset-128, /160.0), 45.87 dB held-out PSNR.
// Compute pass bakes a 32x16x64 rgba16float 3D LUT once at load (<0.1 ms).

@group(0) @binding(0) var<uniform> W_dust: array<vec4f, 522>;
@group(0) @binding(1) var dustLutOut: texture_storage_3d<rgba16float, write>;

fn dustScatterBase(p: vec4f) -> vec4f {
  let tau = (1.0 / max(0.025, 1.0 - p.x) - 1.0) / 0.32;
  let h = p.z;
  let age = p.w;
  return clamp(vec4f(
    0.58 * exp(-0.22 * tau),
    0.10 + 0.36 * h,
    0.52 * exp(-1.9 * h) * (1.0 - 0.35 * age),
    0.25 + 0.45 * (1.0 - exp(-1.4 * tau))
  ), vec4f(0.0), vec4f(1.0));
}

// Inputs p = (tau_s, mu_norm, height_norm, surge_age) in [0, 1]^4.
// Outputs (direct_ms, sky_fill, street_bleed, powder_rim).
fn relicDustScatter(p: vec4f) -> vec4f {
  var x: array<vec4f, 4>;
  let r = p * 2.0 - 1.0;
  x[0] = r;
  x[1] = sin(r * 2.0);
  x[2] = cos(r * 2.0);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  // Layer 1: 16 -> 36 (9 vec4f), 4*36 = 144 vec4f [0..144)
  var a: array<vec4f, 9>;
  for (var j = 0u; j < 9u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = i * 36u + j;
      z += v[0] * W_dust[k + 0u];
      z += v[1] * W_dust[k + 9u];
      z += v[2] * W_dust[k + 18u];
      z += v[3] * W_dust[k + 27u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  // Looped shared Layer 2 (pass 1): 36 -> 36, 9*36 = 324 vec4f [144..468)
  // FiLM gamma [468..477), beta [477..486)
  var b: array<vec4f, 9>;
  for (var j = 0u; j < 9u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 9u; i++) {
      let v = a[i];
      let k = 144u + i * 36u + j;
      z += v[0] * W_dust[k + 0u];
      z += v[1] * W_dust[k + 9u];
      z += v[2] * W_dust[k + 18u];
      z += v[3] * W_dust[k + 27u];
    }
    let t = r.w;
    z = z * (1.0 + t * W_dust[468u + j]) + t * W_dust[477u + j];
    b[j] = max(z, vec4f(0.0));
  }

  // Looped shared Layer 2 (pass 2, opposite FiLM phase)
  var c: array<vec4f, 9>;
  for (var j = 0u; j < 9u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 9u; i++) {
      let v = b[i];
      let k = 144u + i * 36u + j;
      z += v[0] * W_dust[k + 0u];
      z += v[1] * W_dust[k + 9u];
      z += v[2] * W_dust[k + 18u];
      z += v[3] * W_dust[k + 27u];
    }
    let t = -r.w;
    z = z * (1.0 + t * W_dust[468u + j]) + t * W_dust[477u + j];
    c[j] = max(z, vec4f(0.0));
  }

  // Output layer: 36 -> 4, 36 vec4f [486..522)
  var z = vec4f(0.0);
  for (var i = 0u; i < 9u; i++) {
    let v = c[i];
    let k = 486u + i * 4u;
    z += v[0] * W_dust[k + 0u];
    z += v[1] * W_dust[k + 1u];
    z += v[2] * W_dust[k + 2u];
    z += v[3] * W_dust[k + 3u];
  }
  return clamp(z + dustScatterBase(p), vec4f(0.0), vec4f(1.0));
}

// Dispatch workgroups (8, 4, 16) once at load into a 32x16x64 rgba16float 3D texture.
@compute @workgroup_size(4, 4, 4)
fn bakeDustLut(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 32u || id.y >= 16u || id.z >= 64u) { return; }
  let tauS = f32(id.x) / 31.0;
  let muNorm = f32(id.y) / 15.0;
  let h = f32(id.z % 8u) / 7.0;
  let age = f32(id.z / 8u) / 7.0;
  textureStore(dustLutOut, vec3i(id), relicDustScatter(vec4f(tauS, muNorm, h, age)));
}
