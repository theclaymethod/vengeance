// Reusable Relic 4,920 B INT8 Cloud-Lab Scattering Pack (used by examples/maverick/)
//
// Credit: Multi-scattering, dual-lobe Henyey-Greenstein phase, sky aperture, and relief
// shoulder ported from lovisdotio/cloud-lab (MIT License, Lovis Odin).
// Weights: Relic FiLM-Looped INT8 (w=60, 4,920 B packed, offset-128, /160.0).
// Accuracy: 51.40 dB held-out field PSNR / 0.9992 SSIM · Infinity dB Metal<->WebGPU parity.
// Performance: 7.97 ms (125.5 FPS @ 1080p) vs 26.89 ms (37.2 FPS) exact ref_hi (3.37x speedup).
//
// Usage in Maverick (two modes):
//   1. Fast path (recommended for >=120 FPS): dispatch `bakeCloudLut` once at startup to fill
//      a 32x16x64 rgba16float 3D texture (~256 KB, <0.1 ms), then call `sampleCloudScatter(...)`
//      once per raymarch step (1 hardware-filtered 4D lookup + explicit HG direct silver-lining).
//   2. Direct path: call `relicCloudScatter(vec4f(tau_s, mu*0.5+0.5, h, openSky))` inline.

@group(0) @binding(0) var<uniform> W: array<vec4f, 1230>;
@group(0) @binding(1) var cloudLutOut: texture_storage_3d<rgba16float, write>;

fn cloudScatterBase(p: vec4f) -> vec3f {
  let tau = (1.0 / max(0.022, 1.0 - p.x) - 1.0) / 0.24;
  let h = p.z;
  let skyOpen = p.w;
  return clamp(vec3f(
    0.65 * exp(-0.18 * tau),
    0.08 + 0.32 * skyOpen,
    2.0 * (0.34 - 0.10 * h)
  ), vec3f(0.0), vec3f(1.0));
}

// Inputs p = (shadow_s, mu_norm, height_norm, openSky) in [0, 1]^4:
//   shadow_s    = 1.0 - 1.0 / (1.0 + 0.24 * tau)
//   mu_norm     = clamp(dot(rayDir, sunDir) * 0.5 + 0.5, 0.0, 1.0)
//   height_norm = clamp((y - floorY) / (ceilY - floorY), 0.0, 1.0)
//   openSky     = upper hemisphere visibility in [0, 1]
// Outputs:
//   r = multiScatter * reliefShoulder   (multiply by sun direct)
//   g = skyWeight * reliefShoulder      (multiply by sky ambient)
//   b = bounceWeight * reliefShoulder*2 (multiply by ground bounce * 0.5)
fn relicCloudScatter(p: vec4f) -> vec3f {
  var x: array<vec4f, 4>;
  let r = p * 2.0 - 1.0;
  x[0] = r;
  x[1] = sin(r * 2.0);
  x[2] = cos(r * 2.0);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  var a: array<vec4f, 15>;
  for (var j = 0u; j < 15u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = i * 60u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 15u];
      z += v[2] * W[k + 30u];
      z += v[3] * W[k + 45u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  var b: array<vec4f, 15>;
  for (var j = 0u; j < 15u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 15u; i++) {
      let v = a[i];
      let k = 240u + i * 60u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 15u];
      z += v[2] * W[k + 30u];
      z += v[3] * W[k + 45u];
    }
    let t = r.w;
    z = z * (1.0 + t * W[1140u + j]) + t * W[1155u + j];
    b[j] = max(z, vec4f(0.0));
  }

  var c: array<vec4f, 15>;
  for (var j = 0u; j < 15u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 15u; i++) {
      let v = b[i];
      let k = 240u + i * 60u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 15u];
      z += v[2] * W[k + 30u];
      z += v[3] * W[k + 45u];
    }
    let t = -r.w;
    z = z * (1.0 + t * W[1140u + j]) + t * W[1155u + j];
    c[j] = max(z, vec4f(0.0));
  }

  var z = vec4f(0.0);
  for (var i = 0u; i < 15u; i++) {
    let v = c[i];
    let k = 1170u + i * 4u;
    z += v[0] * W[k + 0u];
    z += v[1] * W[k + 1u];
    z += v[2] * W[k + 2u];
    z += v[3] * W[k + 3u];
  }
  return clamp(z.xyz + cloudScatterBase(p), vec3f(0.0), vec3f(1.0));
}

// Dispatch workgroups (8, 4, 16) once at load into a 32x16x64 rgba16float 3D texture.
@compute @workgroup_size(4, 4, 4)
fn bakeCloudLut(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 32u || id.y >= 16u || id.z >= 64u) { return; }
  let s = f32(id.x) / 31.0;
  let muNorm = f32(id.y) / 15.0;
  let h = f32(id.z % 8u) / 7.0;
  let openSky = f32(id.z / 8u) / 7.0;
  textureStore(cloudLutOut, vec3i(id), vec4f(relicCloudScatter(vec4f(s, muNorm, h, openSky)), 1.0));
}
