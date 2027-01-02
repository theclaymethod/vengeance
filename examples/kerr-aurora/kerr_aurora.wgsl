// Relic Mode 2 INT8 Neural Field: Kerr Spacetime Lensing + Volumetric Aurora Scattering
//
// Weights: Relic FiLM-Looped INT8 (w = 52, 3,848 B packed, offset-128, scale 1/160.0 -> 962 vec4f).
// Held-out PSNR: 38.92 dB (vs 18.94 dB analytic base).
//
// Inputs p = (u_r, u_theta, u_phi, spin_a) in [0, 1]^4:
//   p.x = u_r     (log-radial coordinate from Kerr horizon r_h to outer aurora shell r = 24 M)
//   p.y = u_theta (polar coordinate: cos(theta) = (2 * u_theta - 1) * 0.96)
//   p.z = u_phi   (azimuthal phase around spin axis [0, 1))
//   p.w = spin_a  (dimensionless Kerr spin a / 0.998 in [0, 1])
//
// Outputs vec4f in [0, 1]^4:
//   x = aurora_scatter     (multi-altitude dipole aurora curtain optical scattering)
//   y = frame_drag_deflect (Kerr Boyer-Lindquist azimuthal frame-dragging deflection)
//   z = disk_optical_depth (Page-Thorne relativistic disk flux & optical-depth profile)
//   w = photon_ring_boost  (Kerr critical photon-orbit caustic magnification factor)

const KA_TWO_PI: f32 = 6.28318530718;

struct LutParams {
  spin_norm: f32,
  pad0: f32,
  pad1: f32,
  pad2: f32,
  dims: vec4<u32>, // nx (u_r), ny (u_theta), nz (u_phi), pad
};

@group(0) @binding(0) var<uniform> LP: LutParams;
@group(0) @binding(1) var<storage, read> W: array<vec4f>;
@group(0) @binding(2) var neural_lut_out: texture_storage_3d<rgba16float, write>;

fn kerrAuroraBase(p: vec4f) -> vec4f {
  let u_r = p.x;
  let u_th = p.y;
  let u_ph = p.z;
  let a = p.w * 0.998;

  let r_h = 1.0 + sqrt(max(1.0 - a * a, 0.0));
  let r = r_h * exp(u_r * log(24.0 / max(r_h, 1.01)));
  let cos_th = (u_th * 2.0 - 1.0) * 0.96;
  let sin_th = sqrt(max(1.0 - cos_th * cos_th, 1e-4));
  let phi = u_ph * KA_TWO_PI;

  let L_approx = r / max(sin_th * sin_th, 0.08);
  let aur = exp(-0.5 * pow((L_approx - 10.8) / 2.6, 2.0))
          * exp(-0.5 * pow((abs(cos_th) - 0.38) / 0.34, 2.0)) * 0.72;
  let fd = 0.5 + 0.28 * a * sin(phi) / max(r * 0.45, 0.8);
  let r_isco_approx = 6.0 - 4.7 * a;
  let dsk = clamp((r - r_isco_approx * 0.9) / 3.0, 0.0, 1.0)
          * exp(-r * 0.12)
          * (0.4 + 0.6 * exp(-0.5 * pow(cos_th / 0.2, 2.0)));
  let r_c = 3.0 - 1.3 * a * cos(phi) * sin_th;
  let pr = exp(-abs(r - r_c) * 1.1) * 0.78;

  return clamp(vec4f(aur, fd, dsk, pr), vec4f(0.0), vec4f(1.0));
}

fn relicKerrAurora(p: vec4f) -> vec4f {
  var x: array<vec4f, 4>;
  let r = p * 2.0 - 1.0;
  x[0] = r;
  x[1] = sin(2.0 * r);
  x[2] = cos(2.0 * r);
  x[3] = vec4f(1.0, r.x * r.y, r.z * r.w, r.x * r.w);

  var a: array<vec4f, 13>;
  for (var j = 0u; j < 13u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 4u; i++) {
      let v = x[i];
      let k = i * 52u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 13u];
      z += v[2] * W[k + 26u];
      z += v[3] * W[k + 39u];
    }
    a[j] = max(z, vec4f(0.0));
  }

  var b: array<vec4f, 13>;
  for (var j = 0u; j < 13u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 13u; i++) {
      let v = a[i];
      let k = 208u + i * 52u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 13u];
      z += v[2] * W[k + 26u];
      z += v[3] * W[k + 39u];
    }
    let t = r.w;
    z = z * (1.0 + t * W[884u + j]) + t * W[897u + j];
    b[j] = max(z, vec4f(0.0));
  }

  var c: array<vec4f, 13>;
  for (var j = 0u; j < 13u; j++) {
    var z = vec4f(0.0);
    for (var i = 0u; i < 13u; i++) {
      let v = b[i];
      let k = 208u + i * 52u + j;
      z += v[0] * W[k + 0u];
      z += v[1] * W[k + 13u];
      z += v[2] * W[k + 26u];
      z += v[3] * W[k + 39u];
    }
    let t = -r.w;
    z = z * (1.0 + t * W[884u + j]) + t * W[897u + j];
    c[j] = max(z, vec4f(0.0));
  }

  var z = vec4f(0.0);
  for (var i = 0u; i < 13u; i++) {
    let v = c[i];
    let k = 910u + i * 4u;
    z += v[0] * W[k + 0u];
    z += v[1] * W[k + 1u];
    z += v[2] * W[k + 2u];
    z += v[3] * W[k + 3u];
  }
  return clamp(z + kerrAuroraBase(p), vec4f(0.0), vec4f(1.0));
}

@compute @workgroup_size(4, 4, 4)
fn bake_neural_lut(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= LP.dims.x || gid.y >= LP.dims.y || gid.z >= LP.dims.z) { return; }
  let u_r = (f32(gid.x) + 0.5) / f32(LP.dims.x);
  let u_th = (f32(gid.y) + 0.5) / f32(LP.dims.y);
  let u_ph = (f32(gid.z) + 0.5) / f32(LP.dims.z);
  let val = relicKerrAurora(vec4f(u_r, u_th, u_ph, LP.spin_norm));
  textureStore(neural_lut_out, vec3<i32>(i32(gid.x), i32(gid.y), i32(gid.z)), val);
}
