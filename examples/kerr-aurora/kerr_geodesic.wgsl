// Kerr-Schild GR Geodesic Ray Tracer + Page-Thorne Accretion Disk + Lensed Volumetric Aurora
// Adapted from https://github.com/bcjordan/astro-sim (MIT License) with Relic Mode 2 INT8 neural field
// and multi-altitude magnetospheric aurora ribbons warped by Kerr spacetime.

const PI: f32 = 3.14159265358979323846;
const TWO_PI: f32 = 6.28318530718;

struct Params {
  eye_pos_sx: vec4<f32>,
  tet_t: vec4<f32>,
  tet_r: vec4<f32>,
  tet_u: vec4<f32>,
  tet_f: vec4<f32>,
  view_cfg: vec4<f32>,   // sy, r_asymp, aurora_gain, disk_gain
  hole0: vec4<f32>,      // a, rh, rin, rout
  hole1: vec4<f32>,      // thick, opacity, gain, tpeak
  hole2: vec4<f32>,      // clump, time, period, far
  disc_map: vec4<f32>,   // base, inv_span, n0, n1
  dims: vec4<u32>,       // W, H, max_steps, flags (bit1=stars)
  tex_dims: vec4<u32>,   // disc_w, disc_h, heat_len, pad
};

struct Ray { x: vec3<f32>, p: vec3<f32> };

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> heat_lut: array<f32>;
@group(0) @binding(2) var<storage, read> bb_lut: array<vec4<f32>>;
@group(0) @binding(3) var disc_tex: texture_2d<f32>;
@group(0) @binding(4) var disc_samp: sampler;
@group(0) @binding(5) var neural_lut: texture_3d<f32>;
@group(0) @binding(6) var lut_samp: sampler;
@group(0) @binding(7) var out_rad_tex: texture_storage_2d<rgba16float, write>;
@group(1) @binding(0) var disc_tex_out: texture_storage_2d<rgba16float, write>;

fn ss(a: f32, b: f32, x: f32) -> f32 {
  let t = clamp((x - a) / (b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn h1(x_in: u32) -> u32 {
  var x = x_in ^ (x_in >> 16u);
  x = x * 0x7feb352du;
  x = x ^ (x >> 15u);
  x = x * 0x846ca68bu;
  return x ^ (x >> 16u);
}

fn h4(x: i32, y: i32, z: i32, w: i32) -> u32 {
  let hx = bitcast<u32>(x) * 0x8da6b343u;
  let hy = bitcast<u32>(y) * 0xd8163841u;
  let hz = bitcast<u32>(z) * 0xcb1ab31fu;
  let hw = bitcast<u32>(w) * 0x165667b1u;
  return h1(hx ^ h1(hy ^ h1(hz ^ hw)));
}

fn grd(h: u32, x: f32, y: f32, z: f32, w: f32) -> f32 {
  let k = h & 31u;
  let a = select(y, x, k < 24u);
  let b = select(z, y, k < 16u);
  let c = select(w, z, k < 8u);
  return select(a, -a, (k & 1u) != 0u) + select(b, -b, (k & 2u) != 0u) + select(c, -c, (k & 4u) != 0u);
}

fn qu(t: f32) -> f32 { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

fn noise3(x_in: f32, y_in: f32, z_in: f32) -> f32 {
  let fx = floor(x_in); let fy = floor(y_in); let fz = floor(z_in);
  let X = i32(fx); let Y = i32(fy); let Z = i32(fz);
  let x = x_in - fx; let y = y_in - fy; let z = z_in - fz;
  let a = qu(x); let b = qu(y); let c = qu(z);
  var r: f32 = 0.0;
  for (var i: i32 = 0; i < 8; i = i + 1) {
    let p = i & 1; let q = (i >> 1) & 1; let s = i >> 2;
    r = r + select(1.0 - a, a, p != 0) * select(1.0 - b, b, q != 0) * select(1.0 - c, c, s != 0)
          * grd(h4(X + p, Y + q, Z + s, 7) % 24u, x - f32(p), y - f32(q), z - f32(s), 0.0);
  }
  return r * 0.95;
}

fn fbm(p_in: vec3<f32>, octaves: i32) -> f32 {
  var p = p_in; var a: f32 = 0.5; var s: f32 = 0.0;
  for (var i: i32 = 0; i < octaves; i = i + 1) {
    s = s + a * noise3(p.x, p.y, p.z);
    p = p * 2.03 + vec3<f32>(17.1, 3.7, 9.2);
    a = a * 0.5;
  }
  return s;
}

// Exact Kerr-Schild oblate spheroid radius & Hamiltonian flow (G = c = M = 1)
fn ksr(x: vec3<f32>, a: f32) -> f32 {
  let q = dot(x, x) - a * a;
  return sqrt(0.5 * (q + sqrt(q * q + 4.0 * a * a * x.z * x.z)));
}

fn flow(y: Ray, s: f32, E: f32, r: f32) -> Ray {
  let x = y.x; let p = y.p; let a2 = s * s; let r2 = r * r;
  let A = 1.0 / (r2 + a2); let W = r2 * r2 + a2 * x.z * x.z; let iW = 1.0 / W;
  let f = 2.0 * r * r2 * iW;
  let l = vec3<f32>((r * x.x + s * x.y) * A, (r * x.y - s * x.x) * A, x.z / r);
  let xy = x.x * p.x + x.y * p.y; let cr = x.y * p.x - x.x * p.y;
  let N = r * xy + s * cr; let S = E + N * A + x.z * p.z / r; let fS = f * S;
  let D = 1.0 / (r * (x.x * x.x + x.y * x.y) * A * A + x.z * x.z / (r * r2));
  let dr = vec3<f32>(x.x * A * D, x.y * A * D, x.z * D / r2);
  let fr = (f / r) * (3.0 - 4.0 * r2 * r2 * iW);
  let fz = -2.0 * f * a2 * x.z * iW;
  let Gr = xy * A - 2.0 * r * N * A * A - x.z * p.z / r2;
  let k = 0.5 * S * S * fr + fS * Gr;
  return Ray(
    p - l * fS,
    dr * k + vec3<f32>(fS * (r * p.x - s * p.y) * A, fS * (r * p.y + s * p.x) * A, fS * p.z / r + 0.5 * S * S * fz)
  );
}

fn start_ray(X: f32, Y: f32, E_out: ptr<function, f32>) -> Ray {
  var a = P.eye_pos_sx.w * (2.0 * X / f32(P.dims.x) - 1.0);
  var b = P.view_cfg.x * (1.0 - 2.0 * Y / f32(P.dims.y));
  let n = 1.0 / sqrt(1.0 + a * a + b * b);
  a = a * n; b = b * n;
  let cov = P.tet_t + a * P.tet_r + b * P.tet_u + n * P.tet_f;
  *E_out = -cov.x;
  return Ray(P.eye_pos_sx.xyz, cov.yzw);
}

fn omega_kerr(R: f32, a: f32) -> f32 { return 1.0 / (R * sqrt(R) + a); }
fn clock_rate(R: f32, a: f32) -> f32 {
  let q = 1.0 / (R * sqrt(R));
  return (1.0 + a * q) / sqrt(max(1.0 - 3.0 / R + 2.0 * a * q, 1e-4));
}
fn planck550(T: f32, T0: f32) -> f32 {
  return (exp(26160.0 / T0) - 1.0) / (exp(min(26160.0 / max(T, 300.0), 80.0)) - 1.0);
}
fn bb_sample(T: f32) -> vec3<f32> {
  let u = clamp(log(max(T, 1.0) / 1000.0) / 3.6888795, 0.0, 1.0) * 255.0;
  let i = min(u32(u), 254u);
  return mix(bb_lut[i].rgb, bb_lut[i + 1u].rgb, u - f32(i));
}

fn asymptotic_escape_dir(x: vec3<f32>, d_loc: vec3<f32>, r: f32) -> vec3<f32> {
  let rhat = normalize(x);
  let cp = clamp(dot(rhat, d_loc), 0.0, 1.0);
  let perp = rhat - d_loc * cp;
  return normalize(d_loc - perp * ((1.0 / max(r, 1.0)) * (2.0 / (1.0 + cp) - cp)));
}

fn sample_neural(r: f32, cos_th: f32, phi: f32, rh: f32) -> vec4<f32> {
  let u_r = clamp(log(max(r, rh) / max(rh, 1.01)) / log(24.0 / max(rh, 1.01)), 0.0, 1.0);
  let u_th = clamp((cos_th / 0.96) * 0.5 + 0.5, 0.0, 1.0);
  let u_ph = fract(phi / TWO_PI);
  return textureSampleLevel(neural_lut, lut_samp, vec3<f32>(u_r, u_th, u_ph), 0.0);
}

fn clumps_tex(R: f32, ph: f32, zh: f32) -> f32 {
  let w = omega_kerr(R, P.hole0.x);
  let lr = log(R) * 13.0;
  let vb = (lr + 0.3 * zh - P.disc_map.x) * P.disc_map.y;
  let vf = (lr - P.disc_map.x) * P.disc_map.y;
  let u0 = P.hole2.y / P.hole2.z; let v0 = u0 - floor(u0); let g0 = 1.0 - abs(2.0 * v0 - 1.0);
  let t0 = (ph - w * (v0 - 0.5) * P.hole2.z) * (0.5 / PI);
  let b0 = textureSampleLevel(disc_tex, disc_samp, vec2<f32>(t0, vb), 0.0).r;
  let f0 = textureSampleLevel(disc_tex, disc_samp, vec2<f32>(t0, vf), 0.0).g;
  let u1 = u0 + 0.5; let v1 = u1 - floor(u1); let g1 = 1.0 - abs(2.0 * v1 - 1.0);
  let t1 = (ph - w * (v1 - 0.5) * P.hole2.z) * (0.5 / PI);
  let b1 = textureSampleLevel(disc_tex, disc_samp, vec2<f32>(t1, vb), 0.0).b;
  let f1 = textureSampleLevel(disc_tex, disc_samp, vec2<f32>(t1, vf), 0.0).a;
  return exp(P.hole2.x * (g0 * (1.6 * b0 + 1.3 * (0.28 - abs(2.0 * f0))) + g1 * (1.6 * b1 + 1.3 * (0.28 - abs(2.0 * f1)))));
}

// Gossamer volumetric multi-altitude aurora curtains suspended in curved Kerr magnetosphere.
// Spectral lines: N2+ 427.8 nm electric violet-blue (lower border), OI 557.7 nm vivid emerald (core),
// OI 630.0 nm crimson-ruby (upper tips), modulated by Relic Mode 2 neural aurora_scatter.
fn eval_aurora_emission(pos: vec3<f32>, r: f32, a: f32, rh: f32, time: f32, nf: vec4<f32>) -> vec3<f32> {
  let inv_r = 1.0 / max(r, 1e-4);
  let cos_th = clamp(pos.z * inv_r, -1.0, 1.0);
  let abs_cos = abs(cos_th);
  // Keep equatorial line-of-sight cleanly open so the jet-black D-shaped Kerr shadow stays crisp
  if (abs_cos < 0.24 || abs_cos > 0.94) { return vec3<f32>(0.0); }

  let sin2_th = max(1.0 - cos_th * cos_th, 0.05);
  let phi = atan2(pos.y, pos.x);
  let drag_twist = (nf.y - 0.5) * 1.35 * a + 0.24 * a * (rh / max(r, rh));
  let ph = phi + drag_twist;
  let t = time * 0.36;

  // Dipole L-shell coordinate L = r / sin^2(theta)
  let L = r / sin2_th;

  // Two delicate harmonic ribboning curtain sheets (distinct, crisp folds rather than fog)
  let fold1 = 1.25 * sin(2.0 * ph - t * 0.52 + 0.5 * cos_th)
            + 0.58 * sin(5.0 * ph + t * 0.78);
  let fold2 = 1.45 * cos(3.0 * ph + t * 0.44 - 0.7 * cos_th)
            + 0.48 * sin(7.0 * ph - t * 0.88);

  let d1 = (L - (10.5 + fold1)) / 0.62;
  let d2 = (L - (14.8 + fold2)) / 0.74;
  let c1 = exp(-0.5 * d1 * d1);
  let c2 = exp(-0.5 * d2 * d2) * 0.78;
  let c_sum = c1 + c2;
  if (c_sum < 0.012) { return vec3<f32>(0.0); }

  // Crisp vertical magnetic field-line striations (shimmering curtain rays)
  let r1 = 0.5 + 0.5 * sin(31.0 * ph + 2.6 * sin(6.0 * ph - t * 0.55) - t * 1.55);
  let r2 = 0.55 + 0.45 * sin(53.0 * ph - t * 1.9);
  let rays = (0.18 + 0.82 * r1 * r1) * r2;

  // Altitude along the magnetic curtain (starts cleanly above the disk plane)
  let alt_h = (abs(pos.z) - 2.35) / 5.2;
  if (alt_h < -0.10 || alt_h > 1.25) { return vec3<f32>(0.0); }

  let lower_cut = ss(-0.06, 0.12, alt_h);
  let upper_fade = 1.0 - ss(0.72, 1.22, alt_h);

  // Multi-altitude emission profiles (N2+ 427.8 nm, OI 557.7 nm, OI 630.0 nm)
  let p_violet = exp(-pow((alt_h - 0.08) / 0.10, 2.0)) * lower_cut;
  let p_green  = exp(-pow((alt_h - 0.28) / 0.22, 2.0)) * lower_cut;
  let p_red    = exp(-pow((alt_h - 0.70) / 0.28, 2.0)) * upper_fade;

  let col_violet  = vec3<f32>(0.48, 0.16, 1.55);
  let col_emerald = vec3<f32>(0.05, 1.42, 0.58);
  let col_crimson = vec3<f32>(1.45, 0.12, 0.30);

  let spec = col_violet * (0.95 * p_violet)
           + col_emerald * (1.25 * p_green)
           + col_crimson * (0.68 * p_red);

  // Smooth polar & radial envelope + Relic Mode 2 neural field scattering modulation
  let lat_env = ss(0.24, 0.40, abs_cos) * (1.0 - ss(0.84, 0.94, abs_cos));
  let r_env = ss(rh * 1.8, rh * 3.0, r) * (1.0 - ss(17.5, 22.0, r));
  return spec * (c_sum * rays * lat_env * r_env * (0.38 + 1.45 * nf.x));
}

fn starfield_bg(d: vec3<f32>) -> vec3<f32> {
  let gl = abs(dot(d, normalize(vec3<f32>(0.24, -0.56, 0.79))));
  var col = vec3<f32>(0.14, 0.22, 0.44) * (exp(-gl * gl * 16.0) * 0.010);
  let cf = d * 195.0;
  let cell = vec3<i32>(floor(cf));
  let hh = h4(cell.x, cell.y, cell.z, 913);
  let u = f32(hh & 0xffffffu) * (1.0 / 16777216.0);
  if (u > 0.9905) {
    let jit = (vec3<f32>(f32((hh >> 3u) & 255u), f32((hh >> 11u) & 255u), f32((hh >> 19u) & 255u)) / 255.0 - 0.5) * 0.65;
    let f = fract(cf) - 0.5 - jit;
    let core = exp(-dot(f, f) * 56.0);
    let mag = pow((u - 0.9905) / 0.0095, 2.2) * 4.5;
    col = col + bb_sample(mix(3800.0, 18000.0, f32((hh >> 5u) & 255u) / 255.0)) * (mag * core);
  }
  return col;
}

fn trace_single_ray(px: u32, py: u32) -> vec4<f32> {
  let a = P.hole0.x;
  let rh = P.hole0.y;
  let rin = P.hole0.z;
  let rout = P.hole0.w;
  let thick = P.hole1.x;
  let opacity = P.hole1.y;
  let gain = P.hole1.z * P.view_cfg.w;
  let tpeak = P.hole1.w;
  let far_r = P.hole2.w;
  let r_asymp = P.view_cfg.y;
  let aurora_gain = P.view_cfg.z;
  let use_stars = (P.dims.w & 2u) != 0u;
  let nh = f32(P.tex_dims.z - 1u);
  let iw = 1.0 / log(rout / rin);
  let s = -a;

  var E: f32 = 1.0;
  var y = start_ray(f32(px) + 0.5, f32(py) + 0.5, &E);
  let Lz = -(y.x.x * y.p.y - y.x.y * y.p.x);

  // Gentle 2x2 ordered dither on first step eliminates volume banding without grain
  let bayer = f32(((px & 1u) << 1u) | (py & 1u)) * 0.25;

  var c = vec3<f32>(0.0);
  var T: f32 = 1.0;
  var out_dir = vec4<f32>(0.0);

  var prev_z = y.x.z;
  var prev_dir = normalize(y.p);
  var total_turn: f32 = 0.0;
  var r_min: f32 = 1e6;
  var min_pos = y.x;
  var captured = false;

  for (var i: u32 = 0u; i < P.dims.z; i = i + 1u) {
    let r = ksr(y.x, s);
    if (r < r_min) {
      r_min = r;
      min_pos = y.x;
    }
    if (r < rh * 1.02 || T < 0.003) {
      if (r < rh * 1.02) { captured = true; }
      T = 0.0;
      break;
    }

    let k = flow(y, s, E, r);
    let v = max(length(k.x), 1e-6);
    let dir_now = k.x / v;
    let rdotv = dot(y.x, k.x);

    if (i > 0u) {
      total_turn = total_turn + acos(clamp(dot(prev_dir, dir_now), -1.0, 1.0));
    }
    prev_dir = dir_now;

    if (r > far_r && rdotv > 0.0) {
      out_dir = vec4<f32>(dir_now, 1.0);
      break;
    }
    if (r_asymp > 0.0 && r > r_asymp && rdotv > 0.0) {
      out_dir = vec4<f32>(asymptotic_escape_dir(y.x, dir_now, r), 1.0);
      break;
    }

    // Fast adaptive step: coarse in outer flat space, tight near photon sphere & disk
    var st = 0.16 * r * (1.0 + 1.4 * ss(16.0, 42.0, r));
    if (r < 5.2) {
      st = min(st, max(0.085 * (r - rh * 0.90), 0.045));
    }
    let R = sqrt(max(y.x.x * y.x.x + y.x.y * y.x.y, 1e-6));
    let H_d = thick * R;
    let az = abs(y.x.z);

    var in_slab = false;
    if (R < rout * 1.10 && R > rin * 0.65) {
      let gap = az - 2.4 * H_d;
      st = min(st, max(0.45 * H_d, 0.62 * gap));
      in_slab = gap < 0.0;
    } else if (R < rout * 1.45) {
      st = min(st, max(0.45 * H_d, 0.55 * (abs(R - rout) + az)));
    }

    let in_aurora_box = (aurora_gain > 0.0) && (r > rh * 1.75) && (r < 21.5) && (az > 2.0) && (az < 9.2);
    if (in_aurora_box) {
      st = min(st, 0.44 + 0.022 * r);
    }

    let h = st / v;
    let m = y.x + k.x * (0.5 * h);

    // 1) Relativistic Page-Thorne Accretion Disk (with Relic neural optical-depth modulation)
    if (in_slab && gain > 0.0) {
      let rk = ksr(m, s);
      let Rm = sqrt(max(rk * rk * (1.0 - m.z * m.z / max(rk * rk, 1e-6)), 1e-6));
      if (Rm > rin && Rm < rout) {
        let zh = m.z / (thick * Rm);
        let edge = ss(rin, rin * 1.12, Rm) * ss(rout, rout * 0.62, Rm);
        let slab = exp(-0.5 * zh * zh) - 0.0198;
        if (slab * edge > 0.0006) {
          let ph_m = atan2(m.y, m.x);
          let nf_d = sample_neural(rk, m.z / max(rk, 1e-4), ph_m, rh);
          let em = (E - omega_kerr(Rm, a) * Lz) * clock_rate(Rm, a);
          let g = clamp(1.0 / max(em, 1e-3), 0.56, 2.35);
          let clp = clumps_tex(Rm, ph_m, zh);
          let dt = opacity * (0.76 + 0.44 * nf_d.z) * slab * edge * clp * em * st / (v * thick * Rm);
          let u = log(Rm / rin) * iw * nh;
          let j = min(u32(max(u, 0.0)), P.tex_dims.z - 2u);
          let Te = tpeak * mix(heat_lut[j], heat_lut[j + 1u], u - f32(j)) * g;
          let ab = 1.0 - exp(-dt);
          c = c + bb_sample(Te) * (gain * planck550(Te, tpeak) * T * ab);
          T = T * (1.0 - ab);
        }
      }
    }

    // 2) Volumetric Multi-Altitude Aurora Ribbons in Curved Kerr Spacetime
    if (in_aurora_box && abs(m.z) > 2.05 && abs(m.z) < 9.0) {
      let rm = length(m);
      let ph_a = atan2(m.y, m.x);
      let nf_a = sample_neural(rm, m.z / max(rm, 1e-4), ph_a, rh);
      if (nf_a.x > 0.03) {
        let ae = eval_aurora_emission(m, rm, a, rh, P.hole2.y, nf_a);
        let grav_shift = sqrt(max(1.0 - 1.5 / max(rm, 1.8), 0.42));
        // Lensed rear aurora gets subtle gravitational brightening; foreground stays delicate
        let lens_boost = select(0.55, 1.18, total_turn > 0.55 || dot(m, P.eye_pos_sx.xyz) < 0.0);
        let d_aur = ae * (aurora_gain * st * 0.088 * grav_shift * lens_boost);
        c = c + d_aur * T;
        let aur_op = clamp((d_aur.r + d_aur.g + d_aur.b) * 0.035, 0.0, 0.12);
        T = T * (1.0 - aur_op);
      }
    }

    // Symplectic semi-implicit step (1 flow() evaluation per step -> 2x faster than RK2)
    let p_next = y.p + k.p * h;
    let x_next = y.x + (k.x + (p_next - y.p) * 0.5) * h;

    // Track equatorial crossings for razor-sharp n=1 / n=2 photon sub-ring amplification
    if ((prev_z * x_next.z) <= 0.0 && i > 2u) {
      let f_cross = abs(prev_z) / max(abs(prev_z) + abs(x_next.z), 1e-6);
      let xc = mix(y.x, x_next, f_cross);
      let Rc = length(xc.xy);
      if (Rc > rin * 0.85 && Rc < rout * 0.98 && total_turn > 1.55) {
        let ph_c = atan2(xc.y, xc.x);
        let nf_p = sample_neural(Rc, 0.0, ph_c, rh);
        let em = (E - omega_kerr(max(Rc, rin), a) * Lz) * clock_rate(max(Rc, rin), a);
        let g = clamp(1.0 / max(em, 0.15), 0.58, 2.5);
        let sub_boost = ss(1.55, 2.85, total_turn) * (0.55 + 1.35 * nf_p.w);
        let ring_col = mix(vec3<f32>(1.0, 0.58, 0.22), vec3<f32>(0.94, 0.98, 1.0), clamp((g - 0.85) * 0.9, 0.0, 1.0));
        c = c + ring_col * (sub_boost * g * g * 0.36 * T * P.view_cfg.w);
      }
    }

    prev_z = x_next.z;
    y = Ray(x_next, p_next);
    if (i == P.dims.z - 1u) { T = 0.0; }
  }

  // Razor-sharp n=1 / n=2 critical photon ring caustic outlining 360 deg of the D-shaped shadow
  if (!captured && total_turn > 1.85 && T > 0.003) {
    let ph_min = atan2(min_pos.y, min_pos.x);
    let nf_min = sample_neural(r_min, min_pos.z / max(r_min, 1e-4), ph_min, rh);
    let n1 = ss(1.85, 2.75, total_turn) * 0.45;
    let n2 = ss(2.55, 3.65, total_turn) * 1.15;
    let grazing = (n1 + n2) * (0.45 + 1.20 * nf_min.w);
    let prograde = clamp(0.5 + 0.5 * (-Lz / max(r_min * 1.4, 1.0)), 0.0, 1.0);
    let rim_col = mix(vec3<f32>(1.0, 0.56, 0.20), vec3<f32>(0.92, 0.98, 1.0), prograde);
    let aur_tint = vec3<f32>(0.10, 0.92, 0.55) * (0.24 * aurora_gain * nf_min.x);
    c = c + (rim_col * 0.98 + aur_tint) * (grazing * T * (0.65 + 0.75 * prograde));
  }

  if (use_stars && out_dir.w > 0.5 && T > 0.003) {
    c = c + starfield_bg(out_dir.xyz) * T;
  }
  return vec4<f32>(c, T);
}

@compute @workgroup_size(16, 16)
fn bake_disc(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= P.tex_dims.x || gid.y >= P.tex_dims.y) { return; }
  let q = (f32(gid.x) + 0.5) * (2.0 * PI / f32(P.tex_dims.x));
  let lr = P.disc_map.x + (f32(gid.y) + 0.5) / (P.disc_map.y * f32(P.tex_dims.y));
  let cq = 2.4 * cos(q); let sq = 2.4 * sin(q);
  let c0 = vec3<f32>(cq + 13.1 * P.disc_map.z, sq, lr);
  let b0 = clamp(fbm(c0, 5), -1.0, 1.0);
  let f0 = clamp(fbm(vec3<f32>(c0.x * 1.9 + 3.0, c0.y * 1.9, lr * 1.9 + 9.0), 4), -1.0, 1.0);
  let c1 = vec3<f32>(cq + 13.1 * P.disc_map.w, sq + 7.7, lr);
  let b1 = clamp(fbm(c1, 5), -1.0, 1.0);
  let f1 = clamp(fbm(vec3<f32>(c1.x * 1.9 + 3.0, c1.y * 1.9, lr * 1.9 + 9.0), 4), -1.0, 1.0);
  textureStore(disc_tex_out, vec2<i32>(i32(gid.x), i32(gid.y)), vec4<f32>(b0, f0, b1, f1));
}

@compute @workgroup_size(8, 8)
fn trace_base(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= P.dims.x || gid.y >= P.dims.y) { return; }
  let res = trace_single_ray(gid.x, gid.y);
  textureStore(out_rad_tex, vec2<i32>(i32(gid.x), i32(gid.y)), res);
}
