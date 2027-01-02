// Dune Collapse — 5-Octave Ridged Multifractal Chladni & Multi-Scale Sahara Kernel
// Concatenated after web/multiscale.wgsl (MultiscaleUniforms, msWorldToLocal, msQuintic,
// msFootprintGate, msFootprintRoughnessLocal) and dune.wgsl (DUNE_W, eval_dune_field).

struct Params {
  cam_pos:      vec4f, // xyz = camera world pos (m), w = time (s)
  cam_right:    vec4f, // xyz = right, w = tan_half_fov * aspect
  cam_up:       vec4f, // xyz = up, w = tan_half_fov
  cam_fwd:      vec4f, // xyz = forward, w = aspect
  sun_dir:      vec4f, // xyz = normalized sun direction (10 deg elev), w = wind_phase
  view_proj:    mat4x4f, // floating-origin camera-relative viewProj
  // Up to 3 active footsteps/avalanches: (z_center, tau_age, strength, heal_factor)
  steps:        array<vec4f, 3>,
  extents:      vec4f, // x = grid_half_x (28.0), y = grid_half_z (28.0), z = dpr, w = dt_sim
  chladni:      vec4f, // x = m, y = n, z = sign_mn, w = quake_amp (0..1)
  quake_fx:     vec4f, // x = shock_radius, y = shock_amp, z = mode_shock, w = sim_reset
  scale_fx:     vec4f, // x = zoom_u (0..1), y = cam_alt (m), z = cam_dist (m), w = mesh_max_r (m)
  chladni_prev: vec4f, // x = origin_h_anchor (m), y = epic_warp_phase, z = mode_blend, w = regional_shock_radius (m)
  geo_fx:       vec4f, // x = geo_rate, y = geo_phase (integrated s), z = swell_phase, w = shadow_steps (4..6)
  ms:           MultiscaleUniforms, // Blood-packed floating origin & scale-octave uniforms
}

struct Grain {
  pos_seed: vec4f, // xyz = world pos, w = hash seed [0,1)
  vel_meta: vec4f, // xyz = world vel, w = grain size/hue factor [0,1)
}

@group(0) @binding(1) var<uniform> P: Params;
@group(0) @binding(2) var field_tex_out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var field_tex: texture_2d<f32>;
@group(0) @binding(4) var field_smp: sampler;
@group(0) @binding(5) var chladni_in: texture_2d<f32>;
@group(0) @binding(6) var chladni_out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(7) var<storage, read_write> grains: array<Grain>;
@group(0) @binding(8) var<storage, read> grains_ro: array<Grain>;

const H_FLOOR: f32 = -4.2;
const PLATE_HALF: f32 = 24.5;
const PI: f32 = 3.14159265;

// ---------------------------------------------------------------------------
// Procedural Hash & Smooth Value Noise
// ---------------------------------------------------------------------------
fn hash21(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn hash22(p: vec2f) -> vec2f {
  var p3 = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2f(0.0, 0.0)), hash21(i + vec2f(1.0, 0.0)), u.x),
    mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), u.x),
    u.y,
  );
}

fn fbm2(p: vec2f) -> f32 {
  var s = 0.0;
  var a = 0.5;
  var q = p;
  for (var i = 0; i < 3; i++) {
    s += a * vnoise(q);
    q = mat2x2f(1.6, 1.2, -1.2, 1.6) * q;
    a *= 0.5;
  }
  return s;
}

// ---------------------------------------------------------------------------
// Divergence-Free Tectonic Curl Domain Warp (breaks Cartesian grid alignment)
// ---------------------------------------------------------------------------
fn tectonic_curl(p: vec2f, phase: f32) -> vec2f {
  let d1 = vec2f(0.9511, 0.3090);
  let d2 = vec2f(-0.4150, 0.9098);
  let d3 = vec2f(-0.7660, -0.6428);
  let a1 = dot(p, d1) + phase * 0.12;
  let a2 = dot(p, d2) * 1.43 - phase * 0.09 + 1.7;
  let a3 = dot(p, d3) * 2.17 + phase * 0.07 - 2.3;
  let c1 = cos(a1);
  let c2 = 0.55 * 1.43 * cos(a2);
  let s3 = -0.28 * 2.17 * sin(a3);
  let dSdx = c1 * d1.x + c2 * d2.x + s3 * d3.x;
  let dSdy = c1 * d1.y + c2 * d2.y + s3 * d3.y;
  return vec2f(dSdy, -dSdx);
}

// ---------------------------------------------------------------------------
// Ridged Multifractal Chladni Standing-Wave Kernel
// Radiates from seismic epicenter (0, 0) with tectonic curl warp & 3-axis
// non-Cartesian interference -> razor-sharp knife crests + flat windswept pans!
// Wavelength is normalized by mode norm so physical scale stays exact across (m, n) drift.
// ---------------------------------------------------------------------------
fn eval_chladni_rosette(xz: vec2f, scale_m: f32, mode: vec3f, warp_amt: f32, gp: f32) -> f32 {
  let m = mode.x;
  let n = mode.y;
  let sgn = mode.z;
  // Normalize spatial frequency by mode norm so nodal spacing equals ~scale_m regardless of (m, n)
  let norm_scale = scale_m * max((m + n) * 0.20, 0.8);
  let u = xz / norm_scale;

  let w1 = tectonic_curl(u * 0.95, gp);
  let pw = u + w1 * warp_amt + vec2f(gp * 0.014, gp * 0.008);

  let r = length(pw);
  let theta = atan2(pw.y, pw.x);

  // 1. Epicentral radial-azimuthal Chladni standing-wave rosette
  let kr = r * 1.35;
  let twist = 0.30 * sin(kr * 0.65 + gp * 0.05);
  let ang = theta + twist;
  let radial_fade = smoothstep(0.06, 0.50, r);
  let psi_rad = (
    cos(m * kr * 0.52 - 0.30) * cos(n * ang)
    + sgn * cos(n * kr * 0.38 + 0.45) * cos(m * ang + 0.6)
  ) * 0.52;

  // 2. Non-Cartesian 3-axis (60-deg rotated) sweeping labyrinth standing wave
  let b1 = vec2f(0.9659, 0.2588);  // 15 deg
  let b2 = vec2f(0.2588, 0.9659);  // 75 deg
  let b3 = vec2f(-0.7071, 0.7071); // 135 deg
  let p1 = dot(pw, b1) * PI * 0.42;
  let p2 = dot(pw, b2) * PI * 0.42;
  let p3 = dot(pw, b3) * PI * 0.42;
  let psi_tri = (
    cos(m * p1) * cos(n * p2)
    + sgn * cos(n * p2) * cos(m * p3)
    + 0.40 * cos((n - m) * p3 + 0.5) * cos(m * p1 - 0.4)
  ) * 0.44;

  let rosette_w = radial_fade * (0.52 + 0.32 * exp(-r * 0.18));
  return clamp(mix(psi_tri, psi_rad, rosette_w), -1.0, 1.0);
}

// Razor-sharp ridged multifractal crest: ridge = pow(1.0 - clamp(asym(|psi|), 0, 1), p)
// Returns vec2f(ridge_01, flat_pan_01)
fn ridged_chladni_crest(psi: f32, p_exp: f32, asym_amt: f32) -> vec2f {
  // Smooth cusp epsilon eliminates oblique triangle sawtooth on km-scale knife crests while staying razor-sharp
  let abs_p = sqrt(psi * psi + 0.0020);
  let side = psi / sqrt(psi * psi + 0.022);
  let shaped = clamp(abs_p * (1.0 + asym_amt * side), 0.0, 1.0);
  let ridge = pow(1.0 - shaped, p_exp);
  let pan = smoothstep(0.24, 0.03, ridge);
  return vec2f(ridge, pan);
}

// Occasional dark weathered basalt outcrops (Tassili/Hamada inselbergs) inside flat continental pans
fn eval_basalt_outcrop(xz: vec2f, pan_mask: f32, r_world: f32) -> vec2f {
  let dist_gate = smoothstep(550.0, 1800.0, r_world);
  if (dist_gate * pan_mask < 0.01) {
    return vec2f(0.0, 0.0);
  }
  let p = xz * 0.00024;
  let w = tectonic_curl(p * 1.4, 0.0) * 0.24;
  let q = p + w;
  let n1 = 1.0 - abs(vnoise(q * 1.75 + vec2f(4.3, 1.9)) * 2.0 - 1.0);
  let n2 = 1.0 - abs(vnoise(q * 3.80 + vec2f(11.7, 8.2)) * 2.0 - 1.0);
  let rock_raw = n1 * 0.68 + n2 * 0.32;
  let rock_iso = smoothstep(0.65, 0.88, rock_raw) * pan_mask * dist_gate;
  let terrace = rock_iso + 0.09 * sin(rock_iso * 16.0) * rock_iso * (1.0 - rock_iso);
  let h_basalt = pow(max(terrace, 0.0), 1.35) * 240.0;
  let m_basalt = smoothstep(0.04, 0.22, rock_iso);
  return vec2f(h_basalt, m_basalt);
}

// ---------------------------------------------------------------------------
// Analytic Hero Slip-Face Dune Crest (Octave 3 embedded seamlessly at origin)
// ---------------------------------------------------------------------------
fn ridge_x(z: f32) -> f32 {
  return -0.22 * z + 1.45 * sin(0.19 * z + 0.15) + 0.35 * sin(0.41 * z - 0.5);
}

fn ridge_dx_dz(z: f32) -> f32 {
  return -0.22 + 1.45 * 0.19 * cos(0.19 * z + 0.15) + 0.35 * 0.41 * cos(0.41 * z - 0.5);
}

fn crest_height(z: f32) -> f32 {
  return 6.0 - 0.08 * z + 0.72 * cos(0.14 * z + 0.6) + 0.22 * sin(0.32 * z);
}

fn dune_local_coords(xz: vec2f) -> vec2f {
  let rx = ridge_x(xz.y);
  let dx = xz.x - rx;
  let slope = ridge_dx_dz(xz.y);
  let inv_len = inverseSqrt(1.0 + slope * slope);
  return vec2f(dx * inv_len, xz.y);
}

fn base_dune_height(xz: vec2f) -> f32 {
  let lc = dune_local_coords(xz);
  let d = lc.x;
  let h0 = crest_height(xz.y);

  let sharp_pos = 0.5 * (d + sqrt(d * d + 0.0012));
  let sharp_neg = 0.5 * (-d + sqrt(d * d + 0.0012));

  let lee_drop = 0.662 * sharp_pos - 0.0155 * sharp_pos * sharp_pos / (1.0 + 0.065 * sharp_pos);
  let wind_drop = 0.265 * sharp_neg + 0.011 * sharp_neg * sharp_neg / (1.0 + 0.045 * sharp_neg);
  let macro_wave = 0.14 * sin(xz.x * 0.27 + xz.y * 0.19) * smoothstep(2.0, 10.0, abs(d));

  return max(h0 - lee_drop - wind_drop + macro_wave, -2.5);
}

fn world_to_field_uv(xz: vec2f) -> vec2f {
  return vec2f(
    (xz.x / P.extents.x) * 0.5 + 0.5,
    (xz.y / P.extents.y) * 0.5 + 0.5,
  );
}

fn field_uv_to_world(uv: vec2f) -> vec2f {
  return vec2f(
    (uv.x * 2.0 - 1.0) * P.extents.x,
    (uv.y * 2.0 - 1.0) * P.extents.y,
  );
}

// ---------------------------------------------------------------------------
// Continuous Logarithmic Radial Horizon Mesh (0.02 m -> 98+ km radius)
// ---------------------------------------------------------------------------
fn grid_uv_to_world_radial(grid_uv: vec2f) -> vec2f {
  let theta = grid_uv.x * 6.28318530718;
  let v = grid_uv.y;
  let cam_dist = max(P.scale_fx.z, 0.3);
  let max_r = max(P.scale_fx.w, 8500.0);

  let inner_scale = clamp(cam_dist * 0.045, 0.04, 180.0);
  let k = log(max_r / inner_scale + 1.0);
  let r = inner_scale * (exp(k * v) - 1.0);

  let shift_w = msQuintic(18.0, 220.0, cam_dist);
  let fwd_xz = normalize(vec2f(P.cam_fwd.x, P.cam_fwd.z) + vec2f(1e-5, 0.0));
  let cam_center = vec2f(P.cam_pos.x, P.cam_pos.z) + fwd_xz * min(cam_dist * 0.65, 14000.0);
  let center = mix(vec2f(0.5, 2.0), cam_center, shift_w);
  return center + vec2f(cos(theta) * r, sin(theta) * r);
}

// ---------------------------------------------------------------------------
// Meso Chladni Potential (for Octave 1 micro-grain nodal line locking & FVM)
// ---------------------------------------------------------------------------
fn chladni_z_meso(xz: vec2f) -> f32 {
  return eval_chladni_rosette(xz, PLATE_HALF * 0.85, P.chladni.xyz, 0.24, P.geo_fx.y);
}

fn chladni_plate_mask(xz: vec2f) -> f32 {
  let r = length(xz) / PLATE_HALF;
  return 1.0 - msQuintic(0.55, 0.96, r);
}

fn chladni_potential(xz: vec2f) -> f32 {
  let m = chladni_plate_mask(xz);
  if (m <= 0.001) { return 0.0; }
  let z = chladni_z_meso(xz);
  return m * sqrt(z * z + 0.025);
}

fn chladni_grad_potential(xz: vec2f) -> vec2f {
  let e = 0.16;
  let px1 = chladni_potential(xz + vec2f(e, 0.0));
  let px0 = chladni_potential(xz - vec2f(e, 0.0));
  let pz1 = chladni_potential(xz + vec2f(0.0, e));
  let pz0 = chladni_potential(xz - vec2f(0.0, e));
  return vec2f(px1 - px0, pz1 - pz0) / (2.0 * e);
}

// ---------------------------------------------------------------------------
// Unified 5-Octave Macro Terrain Evaluation (Octaves 3, 4, 5 — ZERO seam!)
// True physical wavelengths: Oct3 ~120 m, Oct4 ~2.4 km, Oct5 ~18 km
// Returns vec4f(height_m, nodal_crest_01, flat_pan_01, basalt_mask_01)
// ---------------------------------------------------------------------------
fn macro_terrain_eval(xz: vec2f) -> vec4f {
  let gp = P.geo_fx.y;
  let q_amp = P.chladni.w;
  let r_world = length(xz);
  let cam_dist = P.scale_fx.z;

  // Octave 5 (10-50 km): Continental Sahara erg mega-corridors + vast deflation pans
  var r5 = vec2f(0.0, 1.0);
  var h5 = 0.0;
  let oct5_w = msQuintic(80.0, 800.0, max(cam_dist, r_world * 0.4));
  if (oct5_w > 0.001) {
    let psi5 = eval_chladni_rosette(xz, 16500.0, vec3f(2.0, 3.0, 1.0), 0.42, gp * 0.20);
    r5 = ridged_chladni_crest(psi5, 3.10, 0.34);
    h5 = r5.x * 310.0 * oct5_w;
  }

  // Octave 4 (1-5 km): Nested Chladni rosettes & sweeping Sahara labyrinths
  let psi4 = eval_chladni_rosette(xz, 2400.0, P.chladni.xyz, 0.34, gp);
  let r4 = ridged_chladni_crest(psi4, 2.85, 0.38);
  let q_boost = 0.72 + 0.28 * smoothstep(0.0, 1.0, q_amp);
  let h4 = r4.x * (165.0 + 70.0 * r5.x) * q_boost;

  // Octave 3 (20-200 m): Knife-edged star/barchan nodal walls
  // Smoothly gated out at continental altitude (> 2.5 km) so Oct 4 rosettes & flat pans stay razor clean!
  let oct3_alt_fade = 1.0 - msQuintic(650.0, 2800.0, cam_dist);
  var r3 = vec2f(0.0, 1.0);
  var h3 = 0.0;
  if (oct3_alt_fade > 0.005) {
    let mode3 = vec3f(P.chladni.x + 1.0, P.chladni.y + 1.0, -P.chladni.z);
    let psi3 = eval_chladni_rosette(xz, 130.0, mode3, 0.28, gp * 1.15);
    r3 = ridged_chladni_crest(psi3, 2.60, 0.40);
    // Concentrate star-dune arms around rosette ridges & near-field; keep km-scale antinode pans flat & windswept!
    let pan_calm = mix(1.0, 0.12 + 0.88 * smoothstep(0.05, 0.45, r4.x), msQuintic(220.0, 1200.0, cam_dist));
    h3 = r3.x * (24.0 + 12.0 * r4.x) * oct3_alt_fade * pan_calm;
  }

  // Flat windswept pan mask (true across wide flat deflation basins between razor crests)
  let pan_mask = clamp(r4.y * (0.45 + 0.55 * r5.y) * mix(r3.y, 1.0, 1.0 - oct3_alt_fade), 0.0, 1.0);

  // Occasional dark weathered basalt outcrops protruding through continental deflation pans
  let basalt = eval_basalt_outcrop(xz, r4.y * r5.y, r_world);

  // Expanding heavy seismic ground-roll shockwave
  var shock_h = 0.0;
  let reg_shock_r = P.chladni_prev.w;
  if (P.quake_fx.y > 0.01 && reg_shock_r > 1.0) {
    let dr = r_world - reg_shock_r;
    shock_h = P.quake_fx.y * exp(-(dr * dr) / (580.0 * 580.0)) * sin(dr * 0.010) * 22.0;
  }

  // Anchor macro height at (0,0) to match hero ridge baseline (~6.5 m) -> ZERO height step/seam!
  // At close range (r < 95 m), gently cradle the hero crest so it silhouettes cleanly against 25-30% sky!
  let raw_macro = h5 + h4 + h3 + basalt.x + shock_h - P.chladni_prev.x;
  let hero_cradle = mix(0.28, 1.0, msQuintic(24.0, 110.0, r_world));
  let h_total = raw_macro * hero_cradle + 6.5 - (1.0 - hero_cradle) * 5.2;

  let crest = clamp(max(r4.x * r4.x, max(r3.x * r3.x * oct3_alt_fade * 0.90, r5.x * r5.x * 0.85)), 0.0, 1.0);
  return vec4f(h_total, crest, pan_mask, basalt.y);
}

// ---------------------------------------------------------------------------
// Compute Pass 1: Bake 2,400 B INT8 Neural Avalanche Field into Grid
// Cohesive, sculpted Step avalanche tongue with lateral levees & excavated scarp
// ---------------------------------------------------------------------------
@compute @workgroup_size(8, 8, 1)
fn update_field(@builtin(global_invocation_id) gid: vec3u) {
  let dims = textureDimensions(field_tex_out);
  if (gid.x >= dims.x || gid.y >= dims.y) { return; }

  let uv = (vec2f(gid.xy) + 0.5) / vec2f(dims);
  let xz = field_uv_to_world(uv);
  let lc = dune_local_coords(xz);
  let d = lc.x;

  var dh_total = 0.0;
  var hf_total = 0.0;
  var vf_total = 0.0;
  var sp_total = 0.0;

  let u = (d + 0.35) / 12.0;

  for (var i = 0u; i < 3u; i++) {
    let st = P.steps[i];
    let z_c = st.x;
    let tau = st.y;
    let str = st.z;
    let heal = st.w;
    if (str <= 0.01 || tau <= 0.0 || heal <= 0.01) { continue; }

    let v = (xz.y - z_c) / 6.0;
    let half_w = 0.25 + 0.46 * pow(clamp(u, 0.0, 1.0), 0.70);
    let vn = abs(v) / half_w;
    let lobe_env = exp(-vn * vn * 1.40) * (1.0 - smoothstep(0.74, 0.97, u));

    let dv = xz.y - z_c;
    let du_boot = d - 0.08;
    let boot_r2 = (du_boot * du_boot) / 0.16 + (dv * dv) / 0.24;
    let boot_indent = -0.44 * str * exp(-boot_r2) * smoothstep(0.0, 0.03, tau);
    let boot_rim = 0.16 * str * exp(-pow(sqrt(boot_r2) - 1.15, 2.0) * 3.6) * smoothstep(0.0, 0.03, tau);

    let u_front = clamp(0.10 + tau * 0.76, 0.10, 0.88);
    let tongue_long = smoothstep(0.01, 0.09, u) * (1.0 - smoothstep(u_front - 0.14, u_front + 0.04, u));
    let levee = exp(-pow(vn - 0.74, 2.0) * 14.0) * tongue_long * 0.18 * str;
    let toe_nose = exp(-pow((u - (u_front - 0.05)) / 0.085, 2.0)) * exp(-vn * vn * 2.2) * 0.26 * str * smoothstep(0.08, 0.28, tau);

    let flow_fade = smoothstep(1.0, 0.72, tau) * heal;
    if (lobe_env > 0.002 && u > -0.15 && u < 0.97) {
      let f = eval_dune_field(u, v, min(tau, 1.0), str);
      dh_total += (f.dh_bed * 2.55 * lobe_env + boot_indent + boot_rim + levee) * heal;
      hf_total += (f.h_flow * 3.60 * lobe_env + toe_nose) * flow_fade;
      vf_total = max(vf_total, f.v_flow * 1.25 * lobe_env * flow_fade);
      sp_total += f.spray * 1.35 * lobe_env * flow_fade;
    } else if (boot_r2 < 8.0) {
      dh_total += (boot_indent + boot_rim) * heal;
    }
  }

  textureStore(field_tex_out, vec2i(gid.xy), vec4f(dh_total, hf_total, vf_total, sp_total));
}

// ---------------------------------------------------------------------------
// Compute Pass 2: Conservative 256x256 Meso Chladni FVM PDE (Zero-Boundary Residual)
// ---------------------------------------------------------------------------
fn sample_chladni_h(coord: vec2i, dims: vec2i) -> f32 {
  let c = clamp(coord, vec2i(0, 0), dims - vec2i(1, 1));
  return textureLoad(chladni_in, c, 0).x;
}

fn face_flux(hC: f32, hN: f32, vC: f32, vN: f32, adv_k: f32, diff_k: f32) -> f32 {
  let dv = vC - vN;
  let h_up_v = select(hN, hC, dv > 0.0);
  let h_dn_v = select(hC, hN, dv > 0.0);
  let head_room = clamp(1.0 - max(h_dn_v - 3.4, 0.0) / 2.2, 0.0, 1.0);
  let j_adv = adv_k * dv * min(h_up_v, 1.6) * head_room;

  let dh = hC - hN;
  let max_dh = 0.16;
  let excess = max(abs(dh) - max_dh, 0.0);
  let j_diff = diff_k * dh + sign(dh) * excess * 0.07;

  let j_tot = j_adv + j_diff;
  let h_up = select(hN, hC, j_tot > 0.0);
  let lim = 0.14 * max(h_up, 0.0);
  return clamp(j_tot, -lim, lim);
}

@compute @workgroup_size(8, 8, 1)
fn step_chladni(@builtin(global_invocation_id) gid: vec3u) {
  let dims_u = textureDimensions(chladni_out);
  if (gid.x >= dims_u.x || gid.y >= dims_u.y) { return; }

  let dims = vec2i(dims_u);
  let ic = vec2i(gid.xy);
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(dims_u);
  let xz = field_uv_to_world(uv);
  let h_base_sand = max(base_dune_height(xz) - H_FLOOR, 0.05);

  if (P.quake_fx.w > 0.5) {
    textureStore(chladni_out, ic, vec4f(h_base_sand, 0.0, 0.0, 0.0));
    return;
  }

  let hC = sample_chladni_h(ic, dims);
  let quake = P.chladni.w;
  let scale_slow = mix(1.0, P.geo_fx.x, msQuintic(10.0, 80.0, P.scale_fx.z));
  let dt = clamp(P.extents.w, 0.001, 0.025) * scale_slow;

  if (quake < 0.015) {
    let h_relax = mix(hC, h_base_sand, clamp(dt * 3.8, 0.0, 1.0));
    textureStore(chladni_out, ic, vec4f(h_relax, 0.0, 0.0, 0.0));
    return;
  }

  let cell_world = (2.0 * P.extents.x) / f32(dims_u.x);
  let hE = sample_chladni_h(ic + vec2i(1, 0), dims);
  let hW = sample_chladni_h(ic - vec2i(1, 0), dims);
  let hN = sample_chladni_h(ic + vec2i(0, 1), dims);
  let hS = sample_chladni_h(ic - vec2i(0, 1), dims);

  let vC = chladni_potential(xz);
  let vE = chladni_potential(xz + vec2f(cell_world, 0.0));
  let vW = chladni_potential(xz - vec2f(cell_world, 0.0));
  let vN = chladni_potential(xz + vec2f(0.0, cell_world));
  let vS = chladni_potential(xz - vec2f(0.0, cell_world));

  let adv_k = 1.25 * quake * (1.0 + 0.35 * P.quake_fx.z) * scale_slow;
  let diff_k = 0.085 * (0.75 + 0.25 * quake + 0.20 * P.quake_fx.z) * mix(1.0, scale_slow, 0.65);

  let fE = select(face_flux(hC, hE, vC, vE, adv_k, diff_k), 0.0, ic.x == dims.x - 1);
  let fW = select(face_flux(hC, hW, vC, vW, adv_k, diff_k), 0.0, ic.x == 0);
  let fN = select(face_flux(hC, hN, vC, vN, adv_k, diff_k), 0.0, ic.y == dims.y - 1);
  let fS = select(face_flux(hC, hS, vC, vS, adv_k, diff_k), 0.0, ic.y == 0);

  let h_new = max(hC - (fE + fW + fN + fS), 0.04);

  let r_center = length(xz);
  let shock = P.quake_fx.y * exp(-pow((r_center - P.quake_fx.x) / 3.4, 2.0));
  let pm = chladni_plate_mask(xz);
  let z_val = abs(chladni_z_meso(xz));
  let energy = clamp((z_val * quake * pm + shock * 1.2 + P.quake_fx.z * 0.7 * pm), 0.0, 2.0);
  let nodal = pm * quake * exp(-z_val * z_val * 12.0) * smoothstep(1.3, 3.0, h_new);
  let flux_mag = (abs(fE) + abs(fW) + abs(fN) + abs(fS)) / max(dt, 0.001);

  textureStore(chladni_out, ic, vec4f(h_new, energy, nodal, clamp(flux_mag * 0.15, 0.0, 2.0)));
}

// ---------------------------------------------------------------------------
// Unified Multi-Scale Heightfield Query (ZERO Patch Seam!)
// ---------------------------------------------------------------------------
fn sample_chladni_field(xz: vec2f) -> vec4f {
  let uv = world_to_field_uv(xz);
  let in_bounds = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  if (in_bounds < 0.5) {
    let h_outer = max(base_dune_height(xz) - H_FLOOR, 0.05);
    return vec4f(h_outer, 0.0, 0.0, 0.0);
  }
  return textureSampleLevel(chladni_in, field_smp, clamp(uv, vec2f(0.002), vec2f(0.998)), 0.0);
}

fn total_height_fast(xz: vec2f) -> f32 {
  let r = length(xz);
  let cam_dist = P.scale_fx.z;

  let macro_w = msQuintic(14.0, 58.0, r);
  let alt_macro = msQuintic(85.0, 420.0, cam_dist);
  let w_macro = max(macro_w, alt_macro);

  var h = 0.0;
  if (w_macro > 0.999) {
    h = macro_terrain_eval(xz).x;
  } else if (w_macro < 0.001) {
    h = base_dune_height(xz);
  } else {
    h = mix(base_dune_height(xz), macro_terrain_eval(xz).x, w_macro);
  }

  let inner_taper = (1.0 - msQuintic(11.0, 22.0, r)) * (1.0 - msQuintic(60.0, 220.0, cam_dist));
  if (inner_taper > 0.001) {
    let uv = world_to_field_uv(xz);
    let fld = textureSampleLevel(field_tex, field_smp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0);
    let aval_w = (1.0 - smoothstep(0.35, 0.85, P.chladni.w)) * inner_taper;
    h += (fld.x + fld.y) * aval_w;

    if (P.chladni.w > 0.02) {
      let ch = textureSampleLevel(chladni_in, field_smp, clamp(uv, vec2f(0.002), vec2f(0.998)), 0.0);
      let h_base_sand = max(base_dune_height(xz) - H_FLOOR, 0.05);
      let dh_fvm = clamp(ch.x - h_base_sand, -1.8, 2.2);
      h += dh_fvm * inner_taper * P.chladni.w * 0.55;
    }
  }

  return h;
}

fn total_height_at(xz: vec2f) -> f32 {
  var h = total_height_fast(xz);
  let cam_dist = P.scale_fx.z;
  let quake = P.chladni.w;
  if ((quake > 0.01 || P.quake_fx.y > 0.01) && cam_dist < 180.0) {
    let r_c = length(xz);
    let edge_fade = (1.0 - msQuintic(12.0, 23.0, r_c)) * (1.0 - msQuintic(35.0, 160.0, cam_dist));
    let shock_ring = P.quake_fx.y * exp(-pow((r_c - P.quake_fx.x) / 3.0, 2.0))
                   * sin((r_c - P.quake_fx.x) * 2.2) * 0.18 * edge_fade;
    h += shock_ring;
  }
  return h;
}

// ---------------------------------------------------------------------------
// Compute Pass 3: Octave 1 Hopping Sunlit Quartz Micro-Grains (1 mm - 5 cm)
// ---------------------------------------------------------------------------
@compute @workgroup_size(64, 1, 1)
fn step_grains(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  let grain_count = arrayLength(&grains);
  if (idx >= grain_count) { return; }
  let hero_count = (grain_count * 7u) / 10u;

  let fi = f32(idx);
  let r1 = hash21(vec2f(fi * 0.173, 1.37));
  let r2 = hash21(vec2f(fi * 0.317, 5.11));
  let r3 = hash21(vec2f(fi * 0.619, 9.73));
  let r4 = hash21(vec2f(fi * 0.881, 3.41));

  if (P.quake_fx.w > 0.5) {
    var xz = vec2f(0.0);
    if (idx < hero_count) {
      let z0 = mix(-4.5, 9.5, r1);
      let d0 = mix(-3.5, 7.5, r2 * r2 * 0.5 + r2 * 0.5);
      xz = vec2f(ridge_x(z0) + d0, z0);
    } else {
      let j = f32(idx - hero_count);
      let side = max(floor(sqrt(f32(grain_count - hero_count))), 1.0);
      let gx = (floor(j / side) + r1) / side;
      let gz = (fract(j / side) * side + r2) / side;
      xz = (vec2f(gx, gz) * 2.0 - 1.0) * 16.0;
    }
    let y0 = total_height_fast(xz) + 0.008 + 0.005 * r3;
    grains[idx] = Grain(vec4f(xz.x, y0, xz.y, r3), vec4f(0.0, 0.0, 0.0, r4));
    return;
  }

  var g = grains[idx];
  var pos = g.pos_seed.xyz;
  let seed = g.pos_seed.w;
  var vel = g.vel_meta.xyz;
  let gsize = g.vel_meta.w;

  let scale_slow = mix(1.0, P.geo_fx.x, msQuintic(8.0, 45.0, P.scale_fx.z));
  let dt = clamp(P.extents.w, 0.001, 0.033) * scale_slow;
  let t = P.geo_fx.y;
  let quake = P.chladni.w;
  if (P.geo_fx.w < 5.5 && quake < 0.02 && idx >= hero_count) {
    return;
  }

  let h_surf = total_height_fast(pos.xz);
  let uv = clamp(world_to_field_uv(pos.xz), vec2f(0.0), vec2f(1.0));
  let fld = textureSampleLevel(field_tex, field_smp, uv, 0.0);

  let pm = chladni_plate_mask(pos.xz);
  let z_val = abs(chladni_z_meso(pos.xz));
  let r_c = length(pos.xz);
  let shock = P.quake_fx.y * exp(-pow((r_c - P.quake_fx.x) / 3.2, 2.0));
  let vib = z_val * max(quake, 0.14) * pm + shock * 1.25 + P.quake_fx.z * 0.85 * pm;

  let j_hash = hash22(vec2f(fi * 0.071 + floor(t * 24.0) * 0.13, seed * 19.7));
  let j_ang = j_hash.x * 6.283185;
  let j_dir = vec2f(cos(j_ang), sin(j_ang));

  let on_ground = pos.y <= h_surf + 0.035;
  if (on_ground) {
    pos.y = max(pos.y, h_surf + 0.008);

    let flow_spd = fld.z;
    let spray_amt = fld.w + fld.y * 2.2;
    if (flow_spd > 0.03 || spray_amt > 0.03) {
      vel.x = mix(vel.x, 1.55 + flow_spd * 1.85 + j_dir.x * 0.40, 0.42);
      vel.z = mix(vel.z, 0.22 * j_dir.y, 0.34);
      if (j_hash.y < clamp(0.20 + spray_amt * 0.45, 0.0, 0.85)) {
        vel.y = 0.42 + (0.75 + 1.10 * clamp(spray_amt, 0.0, 1.4)) * j_hash.x;
      }
    } else if (vib > 0.10) {
      let grad = chladni_grad_potential(pos.xz);
      let g_len = length(grad);
      let drift_dir = select(vec2f(0.0), -grad / max(g_len, 0.04), g_len > 0.01);
      let speed = (1.6 + 4.8 * clamp(g_len, 0.0, 1.6)) * clamp(vib, 0.0, 1.4);
      let target_v = drift_dir * speed + j_dir * (0.55 * vib);
      vel.x = mix(vel.x, target_v.x, clamp(dt * 9.0, 0.0, 0.80));
      vel.z = mix(vel.z, target_v.y, clamp(dt * 9.0, 0.0, 0.80));
      if (j_hash.y < clamp(0.10 + 0.38 * vib, 0.0, 0.78)) {
        vel.y = (0.28 + 1.45 * clamp(vib, 0.0, 1.2)) * (0.35 + 0.80 * j_hash.x);
      }
    } else {
      let lc = dune_local_coords(pos.xz);
      let near_crest = exp(-lc.x * lc.x * 2.2);
      if (near_crest > 0.40 && j_hash.y > 0.93) {
        vel.x = 0.85 + 0.65 * j_hash.x;
        vel.y = 0.22 + 0.30 * seed;
        vel.z = 0.15 * (j_hash.x - 0.5);
      } else {
        vel *= exp(-15.0 * dt);
      }
    }
  } else {
    vel.y -= 9.81 * dt;
    if (pm > 0.05) {
      let grad = chladni_grad_potential(pos.xz);
      vel.x -= grad.x * (1.8 * max(quake, 0.15)) * dt;
      vel.z -= grad.y * (1.8 * max(quake, 0.15)) * dt;
    }
    vel.x *= exp(-0.45 * dt);
    vel.z *= exp(-0.45 * dt);
  }

  pos += vel * dt;

  let h_new = total_height_fast(pos.xz);
  if (pos.y < h_new + 0.008) {
    pos.y = h_new + 0.008;
    if (vel.y < -0.22) {
      vel.y = -vel.y * 0.24;
      vel.x *= 0.65;
      vel.z *= 0.65;
    } else {
      vel.y = 0.0;
    }
  }

  let bound = 19.5;
  if (abs(pos.x) > bound || abs(pos.z) > bound) {
    pos.x = clamp(pos.x, -bound, bound);
    pos.z = clamp(pos.z, -bound, bound);
    vel.x = -vel.x * 0.35;
    vel.z = -vel.z * 0.35;
    pos.y = total_height_fast(pos.xz) + 0.009;
  }

  grains[idx] = Grain(vec4f(pos, seed), vec4f(vel, gsize));
}

// ---------------------------------------------------------------------------
// Octave 2 (0.5 - 5 m): Sharp Asymmetric Wind-Carved Sand Ripples
// ---------------------------------------------------------------------------
fn ripple_height(p: vec2f, wind_phase: f32) -> f32 {
  let is_mobile = P.geo_fx.w < 5.5;
  var warp = 0.0;
  if (is_mobile) {
    warp = vnoise(p * vec2f(0.45, 0.24)) * 2.8 + 0.48 * sin(p.y * 0.52 + p.x * 0.16);
  } else {
    warp = fbm2(p * vec2f(0.45, 0.24)) * 3.2 + 0.48 * sin(p.y * 0.52 + p.x * 0.16);
  }
  let phase = p.x * 10.5 + p.y * 1.45 + warp + wind_phase * 0.08;
  let s1 = sin(phase);
  let s2 = sin(2.0 * phase - 0.68) * 0.30;
  let s3 = sin(3.0 * phase - 1.32) * 0.11;
  let primary = 0.5 + 0.38 * (s1 + s2 + s3);

  if (is_mobile) {
    return clamp(primary, 0.0, 1.0);
  }
  let patch_m = 0.74 + 0.26 * vnoise(p * 0.35);
  return clamp(0.5 + (primary - 0.5) * patch_m, 0.0, 1.0);
}

// ---------------------------------------------------------------------------
// Deep-Gradient Sahara Desert Sky (10 deg Low Raking Sun + Dusty Golden Horizon)
// ---------------------------------------------------------------------------
struct SkyOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn sky_vs(@builtin(vertex_index) vid: u32) -> SkyOut {
  let pts = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: SkyOut;
  o.pos = vec4f(pts[vid], 0.9999, 1.0);
  o.uv = pts[vid] * 0.5 + 0.5;
  return o;
}

fn eval_sky(rd: vec3f) -> vec3f {
  let sun = normalize(P.sun_dir.xyz);
  let y = max(rd.y, 0.0);
  let sun_cos = max(dot(rd, sun), 0.0);

  // Rich deep-gradient desert sky: twilight cobalt-indigo zenith -> slate-blue -> warm golden-amber horizon
  let zenith = vec3f(0.014, 0.042, 0.22);
  let mid_sky = vec3f(0.085, 0.155, 0.42);
  let warm_band = vec3f(0.68, 0.34, 0.16);
  let horizon = vec3f(1.02, 0.50, 0.19);
  let dust_belt = vec3f(0.76, 0.38, 0.18);

  var col = mix(horizon, warm_band, smoothstep(0.0, 0.065, y));
  col = mix(col, mid_sky, smoothstep(0.045, 0.165, y));
  col = mix(col, zenith, smoothstep(0.12, 0.42, y));

  let mie = pow(sun_cos, 4.0) * vec3f(1.05, 0.46, 0.16) * 0.36
          + pow(sun_cos, 28.0) * vec3f(1.42, 0.72, 0.28) * 0.52
          + smoothstep(0.9982, 0.9995, sun_cos) * vec3f(3.6, 2.2, 1.1);
  col += mie * (0.36 + 0.64 * exp(-abs(rd.y) * 5.4));

  col = mix(col, dust_belt, smoothstep(0.015, -0.18, rd.y) * 0.55);
  return col;
}

fn aces_tonemap(x: vec3f) -> vec3f {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3f(0.0), vec3f(1.0));
}

@fragment
fn sky_fs(in: SkyOut) -> @location(0) vec4f {
  let ndc = in.uv * 2.0 - 1.0;
  let rd = normalize(
    P.cam_fwd.xyz
    + P.cam_right.xyz * (ndc.x * P.cam_right.w)
    + P.cam_up.xyz * (ndc.y * P.cam_up.w)
  );
  var col = eval_sky(rd);
  col = aces_tonemap(col * 0.98);
  return vec4f(pow(col, vec3f(1.0 / 2.2)), 1.0);
}

// ---------------------------------------------------------------------------
// 5-Octave Sahara Terrain Mesh Pass (Floating-Origin Camera-Relative Projection)
// ---------------------------------------------------------------------------
struct DuneVertOut {
  @builtin(position) clip_pos:  vec4f,
  @location(0) world_pos:       vec3f,
  @location(1) local_pos:       vec3f,
  @location(2) field_uv:        vec2f,
}

@vertex
fn dune_vs(@location(0) grid_uv: vec2f) -> DuneVertOut {
  let xz = grid_uv_to_world_radial(grid_uv);
  let h = total_height_at(xz);
  let wp = vec3f(xz.x, h, xz.y);
  let lp = msWorldToLocal(wp, vec3f(0.0), P.ms);
  var o: DuneVertOut;
  o.clip_pos = P.view_proj * vec4f(lp, 1.0);
  o.world_pos = wp;
  o.local_pos = lp;
  o.field_uv = world_to_field_uv(xz);
  return o;
}

// Fast multi-scale heightfield raymarch self-shadow (6 desktop / 4 mobile steps)
fn dune_shadow(wp: vec3f, sun: vec3f, dist: f32) -> f32 {
  let scale_m = clamp(dist * 0.022, 0.25, 160.0);
  let steps = i32(clamp(P.geo_fx.w, 4.0, 6.0));
  let stride = 6.0 / f32(steps);
  var t = 0.16 * scale_m;
  var vis = 1.0;
  for (var i = 0; i < steps; i++) {
    let sp = wp + sun * t;
    let h = total_height_fast(sp.xz);
    let diff = sp.y - h;
    if (diff < -0.008 * scale_m) {
      return 0.0;
    }
    vis = min(vis, clamp(diff / (0.11 * t + 0.028 * scale_m), 0.0, 1.0));
    let fi = f32(i) * stride;
    t += (0.34 + 0.48 * fi) * scale_m * stride;
  }
  return smoothstep(0.0, 1.0, vis);
}

// Warm ochre/quartz micro-grain facets (Octave 1, msFootprintGate-clamped, NEVER white dots)
fn quartz_micro_facets(wp: vec3f, lp: vec3f, n: vec3f, v: vec3f, l: vec3f) -> f32 {
  let gate = msFootprintGate(lp, 36.0);
  if (gate < 0.01) { return 0.0; }

  let h_vec = normalize(l + v);
  let p0 = wp.xz * 85.0;
  let r0 = hash22(floor(p0));

  let t1 = normalize(cross(vec3f(0.0, 0.0, 1.0), n));
  let t2 = cross(n, t1);
  let m0 = normalize(n + t1 * ((r0.x - 0.5) * 0.48) + t2 * ((r0.y - 0.5) * 0.48));

  let g0 = pow(max(dot(m0, h_vec), 0.0), 75.0) * step(0.75, hash21(floor(p0) + 17.3));
  return g0 * gate * 0.45;
}

@fragment
fn dune_fs(in: DuneVertOut) -> @location(0) vec4f {
  let wp = in.world_pos;
  let lp = in.local_pos;
  let sun = normalize(P.sun_dir.xyz);
  let cam_vec = P.cam_pos.xyz - wp;
  let dist = length(cam_vec);
  let V = cam_vec / max(dist, 0.0001);
  let r_world = length(wp.xz);
  let cam_dist = P.scale_fx.z;
  let is_mobile = P.geo_fx.w < 5.5;

  // Macro 5-octave descriptors (seamless across all scales; single evaluation reused for normal!)
  let macro_info = macro_terrain_eval(wp.xz);
  let macro_crest = macro_info.y;
  let pan_mask = macro_info.z;
  let basalt_mask = macro_info.w;

  // Interior-tapered neural avalanche & meso Chladni descriptors (zero at r >= 22 m)
  let inner_taper = (1.0 - msQuintic(11.0, 22.0, r_world)) * (1.0 - msQuintic(60.0, 220.0, cam_dist));
  let aval_w = (1.0 - smoothstep(0.35, 0.85, P.chladni.w)) * inner_taper;
  var fld = vec4f(0.0);
  if (aval_w > 0.001) {
    fld = textureSampleLevel(field_tex, field_smp, clamp(in.field_uv, vec2f(0.0), vec2f(1.0)), 0.0) * aval_w;
  }
  let dh_bed = fld.x;
  let h_flow = fld.y;
  let v_flow = fld.z;
  let spray  = fld.w;

  var ch_nodal = 0.0;
  var ch_flux = 0.0;
  if (inner_taper > 0.001 && P.chladni.w > 0.02) {
    let ch = sample_chladni_field(wp.xz);
    ch_nodal = ch.z * inner_taper;
    ch_flux = ch.w * inner_taper;
  }

  let nodal_total = max(ch_nodal, macro_crest);

  // Fast 2-tap forward-difference surface normal (reusing h0 -> cuts fragment ALU by ~40%!)
  let eps = clamp(dist * 0.0024, 0.015, 22.0);
  let h0 = total_height_fast(wp.xz);
  let hx1 = total_height_fast(wp.xz + vec2f(eps, 0.0));
  let hz1 = total_height_fast(wp.xz + vec2f(0.0, eps));
  let macro_n = normalize(vec3f(h0 - hx1, eps, h0 - hz1));
  let slope_x = (hx1 - h0) / eps;

  let lc = dune_local_coords(wp.xz);
  let d = lc.x;
  let T = normalize(vec3f(1.0, slope_x, 0.0));
  let B = normalize(cross(macro_n, T));

  // Octave 2 (0.5-5 m): Sharp asymmetric wind-carved sand ripples gated by msFootprintGate
  let gate_rip = msFootprintGate(lp, 1.85);
  let gate_rib = msFootprintGate(lp, 0.22);
  let flow_mask = clamp(h_flow * 6.0 + abs(dh_bed) * 3.8 + ch_flux * 0.30, 0.0, 1.0);
  let windward_local = mix(1.0 - smoothstep(-0.18, 0.16, d), 0.72, msQuintic(14.0, 48.0, r_world));
  let ripple_amp = (0.056 * windward_local + 0.008 * (1.0 - windward_local))
                 * (1.0 - 0.88 * flow_mask) * (1.0 - basalt_mask) * gate_rip;

  // POM for crisp wind-carved ripples up close (8 desktop steps; analytic gradient on mobile)
  let v_ts = vec3f(dot(V, T), dot(V, B), max(dot(V, macro_n), 0.26));
  let pom_scale = ripple_amp * 1.25 * (1.0 - msQuintic(5.0, 18.0, dist));
  var p_uv = wp.xz;
  var h_cur = 1.0;
  if (!is_mobile && pom_scale > 0.001) {
    let step_uv = (v_ts.xy / v_ts.z) * (pom_scale / 8.0);
    var prev_diff = 1.0;
    for (var s = 0; s < 8; s++) {
      let rh = ripple_height(p_uv, P.sun_dir.w);
      let diff = h_cur - rh;
      if (diff <= 0.0) {
        let frac = prev_diff / max(prev_diff - diff, 1e-4);
        p_uv -= step_uv * (1.0 - frac);
        break;
      }
      prev_diff = diff;
      p_uv += step_uv;
      h_cur -= 1.0 / 8.0;
    }
  }

  var r0 = 0.5;
  var r_grad = vec2f(0.0);
  if (ripple_amp > 0.0004) {
    // Fast analytic ripple derivative (zero extra noise taps, crisp asymmetric crests!)
    let warp = vnoise(p_uv * vec2f(0.45, 0.24)) * 2.9 + 0.48 * sin(p_uv.y * 0.52 + p_uv.x * 0.16);
    let ph = p_uv.x * 10.5 + p_uv.y * 1.45 + warp + P.sun_dir.w * 0.08;
    r0 = clamp(0.5 + 0.38 * (sin(ph) + 0.30 * sin(2.0 * ph - 0.68) + 0.11 * sin(3.0 * ph - 1.32)), 0.0, 1.0);
    let dr_dph = 0.38 * (cos(ph) + 0.60 * cos(2.0 * ph - 0.68) + 0.33 * cos(3.0 * ph - 1.32));
    r_grad = vec2f(10.5, 1.45) * dr_dph;
  }

  // Secondary meso wind-carved sand ribs on star-dune flanks (2-6 m wavelength, Nyquist-gated)
  var rib_grad = vec2f(0.0);
  if (gate_rib > 0.01 && basalt_mask < 0.85) {
    let mp = wp.xz * 0.22;
    let wm = sin(mp.y * 0.42 + mp.x * 0.19) * 1.5;
    let mph = mp.x * 1.55 + mp.y * 0.72 + wm + P.geo_fx.y * 0.08;
    let dm = (cos(mph) + 0.45 * cos(2.0 * mph - 0.6)) * 0.065 * gate_rib * (1.0 - basalt_mask) * (1.0 - 0.75 * pan_mask);
    rib_grad = vec2f(dm * 1.55, dm * 0.72);
  }

  // Flowing Step avalanche slip-face striations
  var flow_streak = 0.0;
  var flow_grad = vec2f(0.0);
  if (flow_mask > 0.005) {
    let advect_p = vec2f(lc.x * 6.5 - P.geo_fx.y * (1.8 + v_flow * 2.4), lc.y * 15.0);
    flow_streak = (vnoise(advect_p) - 0.5) * 0.52 + (vnoise(advect_p * 2.6) - 0.5) * 0.28;
    flow_grad = vec2f(flow_streak * 0.30, (vnoise(advect_p + vec2f(0.0, 0.12)) - vnoise(advect_p)) * 1.65);
  }

  // Basalt outcrop fractured volcanic rock micro-normal
  var rock_grad = vec2f(0.0);
  if (basalt_mask > 0.02) {
    let rp = wp.xz * 0.016;
    let rn0 = vnoise(rp);
    let rnx = vnoise(rp + vec2f(0.15, 0.0));
    let rnz = vnoise(rp + vec2f(0.0, 0.15));
    rock_grad = vec2f(rnx - rn0, rnz - rn0) * (2.2 * basalt_mask);
  }

  // Octave 1 micro-grain normal perturbation (msFootprintGate-gated at 48 cyc/m)
  let gate_micro = msFootprintGate(lp, 48.0);
  let gn = (hash22(floor(p_uv * 96.0)) - 0.5) * (0.036 * gate_micro * (1.0 - basalt_mask));

  let N = normalize(
    macro_n
    - T * (r_grad.x * ripple_amp * 3.1 + rib_grad.x + flow_grad.x * flow_mask * 0.55 + gn.x + rock_grad.x)
    - B * (r_grad.y * ripple_amp * 3.1 + rib_grad.y + flow_grad.y * flow_mask * 0.62 + gn.y + rock_grad.y)
  );

  // Exact multi-scale heightfield self-shadow
  let ndl_macro = dot(macro_n, sun);
  var shadow = 0.0;
  if (ndl_macro > -0.02) {
    let shadow_cutoff = select(max(cam_dist * 3.0, 12000.0), 4200.0, is_mobile);
    if (dist > shadow_cutoff) {
      shadow = smoothstep(-0.02, 0.24, ndl_macro);
    } else {
      let bias = clamp(dist * 0.0012, 0.015, 2.6);
      shadow = dune_shadow(wp + macro_n * bias, sun, dist);
    }
  }

  // Rich Sahara/Namib iron-oxide ochre quartz sand + flat deflation pan + dark weathered basalt
  let sand_base = vec3f(0.76, 0.34, 0.11);
  let sand_crest_dry = vec3f(0.96, 0.52, 0.18);
  let sand_pan = vec3f(0.45, 0.21, 0.095);      // compacted windswept deflation pan / reg gravel
  let sand_sheared = vec3f(0.95, 0.54, 0.20);   // freshly fluidized avalanche tongue
  let sand_scarp = vec3f(0.38, 0.16, 0.075);    // dark excavated scarp face
  let basalt_col = vec3f(0.065, 0.055, 0.052);  // dark weathered Sahara volcanic basalt

  let hero_crest = exp(-d * d * 2.8) * inner_taper;
  var albedo = mix(sand_base, sand_pan, pan_mask * 0.68);
  albedo = mix(albedo, sand_crest_dry, clamp(max(hero_crest * 0.58, nodal_total * 0.72), 0.0, 0.80));
  albedo = mix(albedo, sand_scarp, clamp(max(-dh_bed, 0.0) * 3.6, 0.0, 0.76));
  albedo = mix(albedo, sand_sheared, clamp(h_flow * 4.8, 0.0, 0.84));
  albedo = mix(albedo, basalt_col, basalt_mask);

  let ripple_ao = mix(1.0, 0.76 + 0.24 * r0, windward_local * (1.0 - flow_mask) * gate_rip * (1.0 - basalt_mask));
  albedo *= ripple_ao;

  // LEADR / Toksvig footprint-to-roughness conversion (web/multiscale.wgsl)
  let base_rough = mix(mix(0.68, 0.48, flow_mask), 0.88, basalt_mask);
  let rough_rip = msFootprintRoughnessLocal(base_rough, 0.14 * (1.0 - basalt_mask), lp, 1.85);
  let rough = msFootprintRoughnessLocal(rough_rip, 0.07 * (1.0 - basalt_mask), lp, 48.0);

  // PBR Lighting: Oren-Nayar rough diffuse + GGX dielectric specular + Octave 1 warm quartz facets
  let ndl = max(dot(N, sun), 0.0);
  let ndv = max(dot(N, V), 0.001);
  let H = normalize(sun + V);
  let ndh = max(dot(N, H), 0.0);
  let vdh = max(dot(V, H), 0.0);

  let sun_col = vec3f(3.35, 1.56, 0.54);

  let sigma2 = rough * rough;
  let A_on = 1.0 - 0.5 * sigma2 / (sigma2 + 0.33);
  let B_on = 0.45 * sigma2 / (sigma2 + 0.09);
  let sin_a = sqrt(max(0.0, 1.0 - min(ndl, ndv) * min(ndl, ndv)));
  let tan_b = sqrt(max(0.0, 1.0 - max(ndl, ndv) * max(ndl, ndv))) / max(max(ndl, ndv), 0.05);
  let oren = A_on + B_on * max(0.0, dot(normalize(V - N * ndv), normalize(sun - N * ndl))) * sin_a * tan_b;

  let a2 = rough * rough * rough * rough;
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let D_ggx = a2 / (PI * denom * denom);
  let F_schlick = 0.04 + 0.96 * pow(1.0 - vdh, 5.0);
  let spec_broad = D_ggx * F_schlick * 0.22 / max(ndv + ndl, 0.08);

  let glint = quartz_micro_facets(wp, lp, N, V, sun) * (1.0 + 1.1 * flow_mask) * (1.0 - basalt_mask);
  let direct = (albedo * (oren / PI) + vec3f(spec_broad) + vec3f(0.95, 0.56, 0.22) * glint) * sun_col * ndl * shadow;

  // Deep Indigo-Violet Zenith Skylight + Warm Desert Bounce (architectural shadow valleys!)
  let sky_fac = 0.5 + 0.5 * N.y;
  let sky_shadow = mix(vec3f(0.065, 0.058, 0.21), vec3f(0.14, 0.165, 0.42), sky_fac);
  let bounce_fac = clamp(0.32 - 0.52 * N.y + 0.42 * max(-dot(N, sun), 0.0), 0.0, 1.0);
  let bounce = vec3f(0.42, 0.18, 0.07) * bounce_fac * 0.34;

  // Strong cohesive Step avalanche tongue sheen & knife-edge crest rim-scatter
  let tongue_edge = smoothstep(0.04, 0.18, h_flow);
  let flow_striation = 0.72 + 0.52 * flow_streak;
  let tongue_sheen = vec3f(0.58, 0.28, 0.12) * tongue_edge * flow_striation * (0.40 + 0.60 * max(dot(N, normalize(vec3f(-0.4, 0.75, 0.3))), 0.0));

  let rim_view = pow(1.0 - ndv, 2.5) * (0.34 + 0.66 * pow(max(dot(V, -sun), 0.0), 1.4));
  let crest_rim = vec3f(1.38, 0.64, 0.22) * rim_view * (hero_crest * 0.80 + tongue_edge * 0.60 + nodal_total * 0.75) * (0.25 + 0.75 * shadow) * (1.0 - basalt_mask);

  let tongue_glow = vec3f(0.95, 0.46, 0.16) * spray * tongue_edge * (0.14 + 0.30 * pow(max(dot(V, -sun), 0.0), 1.6));

  var col = direct + albedo * (sky_shadow + bounce) + tongue_sheen + crest_rim + tongue_glow;

  // Multi-scale dusty golden Sahara aerial perspective + seamless horizon dissolve (0.3 m -> 98 km)
  let rd_view = normalize(wp - P.cam_pos.xyz);
  let sky_match = eval_sky(vec3f(rd_view.x, max(rd_view.y, -0.015), rd_view.z));
  let sun_fwd = pow(max(dot(rd_view, sun), 0.0), 4.0);
  let warm_haze = mix(sky_match * 0.94, vec3f(0.98, 0.50, 0.22), 0.18 + 0.22 * sun_fwd);

  // Adaptive extinction: crystal clear foreground/midground at all scales (0.3 m -> 30 km),
  // dissolving smoothly into warm dusty Sahara haze toward the distant horizon!
  let log_d = clamp((log2(max(cam_dist, 0.3)) + 1.74) / 16.6, 0.0, 1.0);
  let fog_start = mix(24.0, 14000.0, log_d * log_d);
  let fog_rate = mix(0.00020, 0.000014, log_d);
  let d_fog = max(dist - fog_start, 0.0);
  let height_att = exp(-max(wp.y + 20.0, 0.0) * 0.0012);
  var fog_t = 1.0 - exp(-d_fog * fog_rate * (0.55 + 0.45 * height_att));

  let max_r = max(P.scale_fx.w, 8500.0);
  let shift_w = msQuintic(18.0, 220.0, cam_dist);
  let fwd_xz = normalize(vec2f(P.cam_fwd.x, P.cam_fwd.z) + vec2f(1e-5, 0.0));
  let mesh_center = mix(vec2f(0.5, 2.0), vec2f(P.cam_pos.x, P.cam_pos.z) + fwd_xz * min(cam_dist * 0.65, 14000.0), shift_w);
  let r_mesh = length(wp.xz - mesh_center);
  let horizon_dissolve = msQuintic(max_r * 0.72, max_r * 0.96, r_mesh);
  fog_t = max(clamp(fog_t, 0.0, 0.94), horizon_dissolve);
  col = mix(col, warm_haze, fog_t);

  col = aces_tonemap(col * 1.02);
  return vec4f(pow(col, vec3f(1.0 / 2.2)), 1.0);
}

// ---------------------------------------------------------------------------
// Octave 1 (1 mm - 5 cm): Hopping Sunlit Quartz Micro-Grains Render Pass
// Warm ochre/quartz mineral tints ONLY — strictly shaded & gated (ZERO white dot sprites!)
// ---------------------------------------------------------------------------
struct GrainOut {
  @builtin(position) clip_pos: vec4f,
  @location(0) local_uv: vec2f,
  @location(1) color:    vec3f,
  @location(2) alpha:    f32,
}

@vertex
fn grains_vs(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> GrainOut {
  var o: GrainOut;
  let quad = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0),  vec2f(-1.0, 1.0),
  );
  let corner = quad[vid];
  o.local_uv = corner;

  let g = grains_ro[iid];
  let wp = g.pos_seed.xyz;
  let seed = g.pos_seed.w;
  let vel = g.vel_meta.xyz;
  let gsize = g.vel_meta.w;

  let cam_vec = P.cam_pos.xyz - wp;
  let dist = length(cam_vec);
  let cam_dist = P.scale_fx.z;

  // Strictly Octave 1 close-range visibility: fades cleanly to 0 by 16-28 m (ZERO 00:02 aerial dots!)
  let near_vis = (1.0 - msQuintic(12.0, 24.0, dist)) * (1.0 - msQuintic(14.0, 28.0, cam_dist));
  if (near_vis <= 0.01) {
    o.clip_pos = vec4f(2.0, 2.0, 2.0, 1.0);
    o.alpha = 0.0;
    o.color = vec3f(0.0);
    return o;
  }

  let V = cam_vec / max(dist, 0.001);
  let sun = normalize(P.sun_dir.xyz);

  let spd = length(vel);
  let airborne = clamp(spd * 0.35, 0.0, 1.0);

  // Realistic 2.5 - 8.5 mm quartz/ochre micro-grains
  let radius = mix(0.0025, 0.0085, gsize) * (1.0 + 0.22 * airborne);

  // Accurate 2-tap sun shadow check so grains in the lee slip-face shadow NEVER glow white!
  let h_s1 = total_height_fast(wp.xz + sun.xz * 0.75);
  let h_s2 = total_height_fast(wp.xz + sun.xz * 2.80);
  let lit1 = smoothstep(-0.14, 0.05, (wp.y + sun.y * 0.75) - h_s1);
  let lit2 = smoothstep(-0.26, 0.08, (wp.y + sun.y * 2.80) - h_s2);
  let lit = lit1 * lit2;

  // Real warm mineral tints: burnt ochre, amber quartz, iron-oxide sienna — NEVER white!
  let mineral_a = vec3f(0.68, 0.31, 0.11);
  let mineral_b = vec3f(0.88, 0.48, 0.18);
  let mineral_c = vec3f(0.50, 0.23, 0.10);
  let ochre = mix(mix(mineral_a, mineral_b, seed), mineral_c, step(0.78, gsize) * 0.55);
  let shadow_tint = mix(vec3f(0.10, 0.075, 0.16), vec3f(0.18, 0.11, 0.15), seed);

  // Subtle warm amber specular facet (strictly sunlit & bounded -> zero white dot sprites)
  let sparkle_h = hash21(vec2f(f32(iid) * 0.23, floor(P.geo_fx.y * 8.0 + seed * 10.0) * 0.17));
  let glint = step(0.92, sparkle_h) * (0.16 + 0.26 * airborne) * lit;
  let glint_col = vec3f(0.58, 0.34, 0.13) * glint;
  let back_glow = vec3f(0.55, 0.28, 0.10) * airborne * pow(max(dot(V, -sun), 0.0), 1.8) * (0.14 + 0.32 * lit);

  o.color = mix(shadow_tint, ochre, lit) + glint_col + back_glow;
  o.alpha = near_vis * mix(0.45, 0.78, airborne);

  let lp = msWorldToLocal(wp, vec3f(0.0), P.ms);
  let local_corner = lp + vec3f(0.0, radius * 0.5, 0.0)
                   + P.cam_right.xyz * (corner.x * radius)
                   + P.cam_up.xyz * (corner.y * radius);
  o.clip_pos = P.view_proj * vec4f(local_corner, 1.0);
  return o;
}

@fragment
fn grains_fs(in: GrainOut) -> @location(0) vec4f {
  if (in.alpha <= 0.01) { discard; }
  let r2 = dot(in.local_uv, in.local_uv);
  if (r2 > 1.0) { discard; }
  let core = smoothstep(1.0, 0.18, r2);
  let col = aces_tonemap(in.color);
  return vec4f(pow(col, vec3f(1.0 / 2.2)), in.alpha * core);
}

// ---------------------------------------------------------------------------
// Backlit Wind-Blown Crest Wisps & Avalanche Dust Mist (Properly Tonemapped)
// ---------------------------------------------------------------------------
struct SprayOut {
  @builtin(position) clip_pos: vec4f,
  @location(0) local_uv: vec2f,
  @location(1) alpha:    f32,
  @location(2) warm:     f32,
}

@vertex
fn spray_vs(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> SprayOut {
  var o: SprayOut;
  let quad = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0),  vec2f(-1.0, 1.0),
  );
  let corner = quad[vid];
  o.local_uv = corner;

  let cam_dist = P.scale_fx.z;
  let close_vis = 1.0 - msQuintic(16.0, 38.0, cam_dist);
  if (close_vis <= 0.01) {
    o.clip_pos = vec4f(2.0, 2.0, 2.0, 1.0);
    o.alpha = 0.0;
    o.warm = 1.0;
    return o;
  }

  let fi = f32(iid);
  let h1 = hash21(vec2f(fi * 0.137, 1.71));
  let h2 = hash21(vec2f(fi * 0.293, 4.19));
  let h3 = hash21(vec2f(fi * 0.517, 9.37));
  let h4 = hash21(vec2f(fi * 0.731, 2.83));

  let t = P.geo_fx.y;
  let is_crest_wisp = iid < 480u;

  var wp = vec3f(0.0);
  var size_x = 0.02;
  var size_y = 0.02;
  var alpha = 0.0;
  var warm = 1.0;

  if (is_crest_wisp) {
    let life = fract(h1 + t * (0.34 + 0.22 * h2));
    let z0 = (h3 * 2.0 - 1.0) * 14.0;
    let rx = ridge_x(z0);
    let x = rx - 0.06 + life * (2.2 + 1.4 * h4);
    let z = z0 + life * (0.40 + 0.30 * (h2 - 0.5));
    let h_base = base_dune_height(vec2f(rx, z0));
    let y = h_base + 0.02 + life * (0.20 + 0.18 * h4) - life * life * 0.44;
    wp = vec3f(x, y, z);
    size_x = mix(0.09, 0.26, life);
    size_y = mix(0.028, 0.075, life);
    alpha = sin(life * PI) * 0.08 * close_vis;
    warm = 0.90;
  } else {
    let slot = iid % 3u;
    let st = P.steps[slot];
    let z_c = st.x;
    let tau = st.y;
    let str = st.z;
    let heal = st.w;

    if (str > 0.01 && tau > 0.0 && tau < 1.05 && heal > 0.05) {
      let life = fract(h1 + t * (0.58 + 0.42 * h2));
      let d_emit = 0.08 + (h3 * h3) * (1.4 + tau * 7.6);
      let v_emit = (h4 * 2.0 - 1.0) * (0.48 + d_emit * 0.30);
      let z_emit = z_c + v_emit;
      let rx = ridge_x(z_emit);
      let xz_emit = vec2f(rx + d_emit, z_emit);

      let uv = world_to_field_uv(xz_emit);
      let fld = textureSampleLevel(field_tex, field_smp, uv, 0.0);
      let spray_amt = fld.w + fld.y * 2.2;

      if (spray_amt > 0.03) {
        let h_surf = total_height_fast(xz_emit);
        let vx = 1.25 + fld.z * 0.70 + 0.50 * h2;
        let vz = 0.30 + 0.35 * (h4 - 0.5);
        let vy = 0.42 + 0.70 * clamp(spray_amt, 0.0, 1.4) * h3;
        let dt_p = life * 0.85;
        wp = vec3f(
          xz_emit.x + vx * dt_p,
          h_surf + 0.03 + vy * dt_p - 0.74 * dt_p * dt_p,
          xz_emit.y + vz * dt_p,
        );
        size_x = mix(0.10, 0.32, life);
        size_y = mix(0.05, 0.14, life);
        let fade = sin(life * PI) * smoothstep(1.05, 0.68, tau) * heal * close_vis;
        alpha = fade * clamp(spray_amt * 0.95, 0.0, 1.0) * 0.14;
        warm = 1.00;
      }
    }
  }

  let lp = msWorldToLocal(wp, vec3f(0.0), P.ms);
  let local_corner = lp + P.cam_right.xyz * (corner.x * size_x) + P.cam_up.xyz * (corner.y * size_y);
  o.clip_pos = P.view_proj * vec4f(local_corner, 1.0);
  o.alpha = alpha;
  o.warm = warm;
  return o;
}

@fragment
fn spray_fs(in: SprayOut) -> @location(0) vec4f {
  if (in.alpha <= 0.002) { discard; }
  let r2 = dot(in.local_uv, in.local_uv);
  if (r2 > 1.0) { discard; }
  let soft = exp(-r2 * 3.4) * (1.0 - r2);
  let col = aces_tonemap(vec3f(0.88, 0.48, 0.20) * in.warm);
  return vec4f(pow(col, vec3f(1.0 / 2.2)), in.alpha * soft);
}
