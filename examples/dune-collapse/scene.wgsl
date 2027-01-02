// Dune Collapse — Chladni Plate Seismic Desert (WebGPU Sahara/Namib Renderer)
// Concatenated after dune.wgsl (which provides @group(0) @binding(0) DUNE_W and eval_dune_field).

struct Params {
  cam_pos:      vec4f, // xyz = camera world pos, w = time (s)
  cam_right:    vec4f, // xyz = right, w = tan_half_fov * aspect
  cam_up:       vec4f, // xyz = up, w = tan_half_fov
  cam_fwd:      vec4f, // xyz = forward, w = aspect
  sun_dir:      vec4f, // xyz = normalized sun direction, w = wind_phase
  view_proj:    mat4x4f,
  // Up to 3 active footsteps/avalanches: (z_center, tau_age, strength, heal_factor)
  steps:        array<vec4f, 3>,
  extents:      vec4f, // x = grid_half_x (28.0), y = grid_half_z (28.0), z = dpr, w = dt_sim
  chladni:      vec4f, // x = m, y = n, z = sign_mn, w = quake_amp (0..1)
  quake_fx:     vec4f, // x = shock_radius, y = shock_amp, z = mode_shock, w = sim_reset
  scale_fx:     vec4f, // x = fly (0..1), y = cam_alt (m), z = regional_scale (m), w = mode_blend (0..1)
  chladni_prev: vec4f, // x = prev_m, y = prev_n, z = prev_sign, w = regional_shock_radius (m)
  geo_fx:       vec4f, // x = geo_rate (0.022..1.0), y = geo_phase (integrated s), z = swell_phase, w = shadow_steps (6..10)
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
// Analytic Sahara / Namib Razor-Crested Dune Geometry (Act 1 Hero Dune)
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

  let sharp_pos = 0.5 * (d + sqrt(d * d + 0.0014));
  let sharp_neg = 0.5 * (-d + sqrt(d * d + 0.0014));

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

// Radial logarithmic horizon-spanning terrain mesh:
// 0 .. 16,146 m (16+ km radius, 32+ km diameter) with dense 0.2m close-up resolution and zero square corners.
// At high altitude, smoothly recenters ahead of the camera so foreground megadunes stay ultra-dense!
fn grid_uv_to_world_radial(grid_uv: vec2f) -> vec2f {
  let theta = grid_uv.x * 6.28318530718;
  let v = grid_uv.y;
  let fly = P.scale_fx.x;
  let reg_t = smoothstep(0.35, 0.85, fly);

  // Close-up: dense around 0..35m (hero dune); Aerial: dense around 0..4,500m (foreground megadunes)
  let r_close = 2.2 * (exp(8.9 * v) - 1.0) + 18.0 * v;
  let r_aerial = 18.0 * (exp(6.82 * v) - 1.0) + 420.0 * v;
  let r = mix(r_close, r_aerial, reg_t);

  // Center at origin up close; smoothly shift to camera foreground focus at kilometer altitude
  let fwd_xz = normalize(vec2f(P.cam_fwd.x, P.cam_fwd.z) + vec2f(1e-5, 0.0));
  let aerial_center = vec2f(P.cam_pos.x, P.cam_pos.z) + fwd_xz * 1400.0;
  let center = mix(vec2f(0.0), aerial_center, reg_t);
  return center + vec2f(cos(theta) * r, sin(theta) * r);
}

// ---------------------------------------------------------------------------
// 2D Chladni Standing-Wave Eigenmode Field (Meso & Kilometer Regional Scales)
// Z(x, z) = cos(m * pi * u) * cos(n * pi * v) + sign * cos(n * pi * u) * cos(m * pi * v)
// ---------------------------------------------------------------------------
fn eval_chladni_mode(uv: vec2f, mode: vec3f) -> f32 {
  return cos(mode.x * PI * uv.x) * cos(mode.y * PI * uv.y)
       + mode.z * cos(mode.y * PI * uv.x) * cos(mode.x * PI * uv.y);
}

fn chladni_z(xz: vec2f) -> f32 {
  let uv = xz / PLATE_HALF;
  return eval_chladni_mode(uv, P.chladni.xyz);
}

fn chladni_plate_mask(xz: vec2f) -> f32 {
  let r = length(xz) / PLATE_HALF;
  return 1.0 - smoothstep(0.72, 0.98, r);
}

// Smooth, crisp nodal attraction potential: minimum along Z = 0, clean slope into ridges
fn chladni_potential(xz: vec2f) -> f32 {
  let m = chladni_plate_mask(xz);
  if (m <= 0.001) { return 0.0; }
  let z = chladni_z(xz);
  return m * sqrt(z * z + 0.035);
}

fn chladni_grad_potential(xz: vec2f) -> vec2f {
  let e = 0.16;
  let px1 = chladni_potential(xz + vec2f(e, 0.0));
  let px0 = chladni_potential(xz - vec2f(e, 0.0));
  let pz1 = chladni_potential(xz + vec2f(0.0, e));
  let pz0 = chladni_potential(xz - vec2f(0.0, e));
  return vec2f(px1 - px0, pz1 - pz0) / (2.0 * e);
}

fn regional_chladni_z(xz: vec2f) -> f32 {
  let uv = xz / max(P.scale_fx.z, 100.0);
  let gp = P.geo_fx.y;
  // Monumental, slow geological wind-drift & dune-crest migration (driven by scale-dilated geo_phase)
  let drift = vec2f(gp * 0.042, gp * 0.024);
  let warp = vec2f(
    sin(uv.y * 1.15 + 0.4 + gp * 0.14) * 0.045 + cos(uv.x * 0.65 - uv.y * 0.75 - gp * 0.10) * 0.022,
    cos(uv.x * 1.05 - 0.3 - gp * 0.12) * 0.045 + sin(uv.x * 0.75 + uv.y * 0.60 + gp * 0.09) * 0.022,
  );
  let p = uv + warp + drift;
  let z_cur = eval_chladni_mode(p, P.chladni.xyz);
  let mb = P.scale_fx.w;
  if (mb < 0.999) {
    let z_prev = eval_chladni_mode(p, P.chladni_prev.xyz);
    return mix(z_prev, z_cur, mb);
  }
  return z_cur;
}

// ---------------------------------------------------------------------------
// Procedural Hash & Noise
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
// Compute Pass 1: Bake 2,400 B INT8 Neural Avalanche Field into 160x160 Grid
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
    let half_w = 0.24 + 0.44 * pow(clamp(u, 0.0, 1.0), 0.72);
    let lobe_env = exp(-pow(v / half_w, 2.0) * 1.45) * (1.0 - smoothstep(0.72, 0.96, u));

    let dv = (xz.y - z_c);
    let du_boot = d - 0.06;
    let boot_r2 = (du_boot * du_boot) / 0.14 + (dv * dv) / 0.22;
    let boot_indent = -0.32 * str * exp(-boot_r2) * smoothstep(0.0, 0.03, tau);
    let boot_rim = 0.11 * str * exp(-pow(sqrt(boot_r2) - 1.15, 2.0) * 3.8) * smoothstep(0.0, 0.03, tau);

    let flow_fade = smoothstep(1.0, 0.72, tau) * heal;
    if (lobe_env > 0.002 && u > -0.15 && u < 0.97) {
      let f = eval_dune_field(u, v, min(tau, 1.0), str);
      dh_total += (f.dh_bed * 1.95 * lobe_env + boot_indent + boot_rim) * heal;
      hf_total += f.h_flow * 2.45 * lobe_env * flow_fade;
      vf_total = max(vf_total, f.v_flow * lobe_env * flow_fade);
      sp_total += f.spray * lobe_env * flow_fade;
    } else if (boot_r2 < 8.0) {
      dh_total += (boot_indent + boot_rim) * heal;
    }
  }

  textureStore(field_tex_out, vec2i(gid.xy), vec4f(dh_total, hf_total, vf_total, sp_total));
}

// ---------------------------------------------------------------------------
// Compute Pass 2: Strictly Conservative, Checkerboard-Free 256x256 Chladni FVM PDE
// Channels: r = h_sand (height above H_FLOOR), g = vibration energy,
//           b = nodal ridge factor, a = local flux speed
// ---------------------------------------------------------------------------
fn sample_chladni_h(coord: vec2i, dims: vec2i) -> f32 {
  let c = clamp(coord, vec2i(0, 0), dims - vec2i(1, 1));
  return textureLoad(chladni_in, c, 0).x;
}

// Antisymmetric conservative face flux: advects sand down -grad(V) with smooth 34-deg dune repose (CFL-safe < 0.25)
fn face_flux(hC: f32, hN: f32, vC: f32, vN: f32, adv_k: f32, diff_k: f32) -> f32 {
  // 1. Acoustic Chladni drift flux (upwind on potential difference, capped crest height for wide 34-deg dunes)
  let dv = vC - vN;
  let h_up_v = select(hN, hC, dv > 0.0);
  let h_dn_v = select(hC, hN, dv > 0.0);
  let head_room = clamp(1.0 - max(h_dn_v - 3.4, 0.0) / 2.2, 0.0, 1.0);
  let j_adv = adv_k * dv * min(h_up_v, 1.6) * head_room;

  // 2. Conservative granular diffusion + gentle angle-of-repose slumping (total coeff <= 0.18 < 0.25 => zero spikes!)
  let dh = hC - hN;
  let max_dh = 0.16;
  let excess = max(abs(dh) - max_dh, 0.0);
  let j_diff = diff_k * dh + sign(dh) * excess * 0.07;

  let j_tot = j_adv + j_diff;
  // Strict positivity & CFL clamp (4 faces * 0.14 = 0.56 < 1.0 => unconditionally smooth & volume-conserving)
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
  let scale_slow = mix(1.0, P.geo_fx.x, smoothstep(0.20, 0.80, P.scale_fx.x));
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

  // Realistic desert dune sculpting coefficients (strictly CFL-safe: diff_k + 0.07 <= 0.17 < 0.25)
  let adv_k = 1.35 * quake * (1.0 + 0.40 * P.quake_fx.z) * scale_slow;
  let diff_k = 0.085 * (0.75 + 0.25 * quake + 0.20 * P.quake_fx.z) * mix(1.0, scale_slow, 0.65);

  let fE = select(face_flux(hC, hE, vC, vE, adv_k, diff_k), 0.0, ic.x == dims.x - 1);
  let fW = select(face_flux(hC, hW, vC, vW, adv_k, diff_k), 0.0, ic.x == 0);
  let fN = select(face_flux(hC, hN, vC, vN, adv_k, diff_k), 0.0, ic.y == dims.y - 1);
  let fS = select(face_flux(hC, hS, vC, vS, adv_k, diff_k), 0.0, ic.y == 0);

  let h_new = max(hC - (fE + fW + fN + fS), 0.04);

  let r_center = length(xz);
  let shock = P.quake_fx.y * exp(-pow((r_center - P.quake_fx.x) / 3.4, 2.0));
  let pm = chladni_plate_mask(xz);
  let z_val = abs(chladni_z(xz));
  let energy = clamp((z_val * quake * pm + shock * 1.2 + P.quake_fx.z * 0.7 * pm), 0.0, 2.0);
  let nodal = pm * quake * exp(-z_val * z_val * 10.0) * smoothstep(1.3, 3.0, h_new);
  let flux_mag = (abs(fE) + abs(fW) + abs(fN) + abs(fS)) / max(dt, 0.001);

  textureStore(chladni_out, ic, vec4f(h_new, energy, nodal, clamp(flux_mag * 0.15, 0.0, 2.0)));
}

// ---------------------------------------------------------------------------
// Regional Multi-Kilometer Sahara Dune Sea & Chladni Megadune Standing Waves
// ---------------------------------------------------------------------------
fn sahara_sea_height(xz: vec2f) -> f32 {
  let p = xz * 0.0014;
  let w1 = sin(p.x * 2.1 + p.y * 1.3 + sin(p.y * 1.7) * 0.8);
  let w2 = sin(p.x * 4.3 - p.y * 2.6 + cos(p.x * 1.9) * 0.7);
  let r1 = 1.0 - sqrt(w1 * w1 + 0.04);
  let r2 = 1.0 - sqrt(w2 * w2 + 0.06);
  var undul = 0.0;
  if (P.geo_fx.w < 8.0) {
    undul = sin(p.x * 1.9 + 3.1) * cos(p.y * 1.7 + 7.4) * 12.0;
  } else {
    undul = (fbm2(p * 1.6 + vec2f(3.1, 7.4)) - 0.5) * 28.0;
  }
  return r1 * 42.0 + r2 * 18.0 + undul - 16.0;
}

// Returns vec2f(height_m, nodal_crest_factor)
fn regional_chladni_megadunes(xz: vec2f) -> vec2f {
  let gp = P.geo_fx.y;
  let z = regional_chladni_z(xz);
  // Smooth C-infinity crest shaping (zero sawtooth kinks!) with windward/leeward slip-face asymmetry
  let asym = 1.0 + 0.26 * (z / sqrt(z * z + 0.06));
  let az = sqrt(z * z + 0.016) * asym;

  // Sculpted Chladni nodal megadune ridges with slow, heavy standing-wave breathing
  let breath = 1.0 + 0.065 * sin(gp * 0.55 + z * 1.4);
  let ridge_sharp = exp(-az * 2.10);
  let ridge_broad = 1.0 - clamp(sqrt(az * az + 0.03) * 0.72, 0.0, 1.0);
  let primary_h = (ridge_sharp * 82.0 + ridge_broad * 48.0) * breath;

  // Secondary wind-carved Sahara crest ribs along megadune flanks (gradual geological drift)
  let p_sec = xz * 0.0034 + vec2f(gp * 0.018, gp * 0.010);
  let sec_wave = sin(p_sec.x * 2.6 + p_sec.y * 1.8 + z * 2.0 + sin(p_sec.y * 1.4) * 0.85);
  let sec_ridge = (1.0 - sqrt(sec_wave * sec_wave + 0.09)) * 12.0 * (0.30 + 0.70 * ridge_broad);

  // Broad regional basin undulation + slow, deep rolling crustal seismic swell (replaces fast shimmer)
  let swell_wave = sin(xz.x * 0.00072 + xz.y * 0.00048 - gp * 0.42) * 10.5
                 + cos(xz.x * 0.00042 - xz.y * 0.00065 - gp * 0.28) * 7.5;
  let macro_undul = sin(xz.x * 0.00050 + 0.6) * cos(xz.y * 0.00045 - 0.3) * 20.0
                  + swell_wave * (0.35 + 0.65 * P.chladni.w);

  // Kilometer-scale expanding heavy seismic ground-roll shockwave
  let r = length(xz);
  let reg_shock_r = P.chladni_prev.w;
  var shock_h = 0.0;
  if (P.quake_fx.y > 0.01 && reg_shock_r > 1.0) {
    let dr = r - reg_shock_r;
    shock_h = P.quake_fx.y * exp(-(dr * dr) / (460.0 * 460.0)) * sin(dr * 0.012) * 22.0;
  }

  let h = primary_h + sec_ridge + macro_undul + shock_h - 34.0;
  let nodal_crest = clamp(exp(-az * az * 6.5), 0.0, 1.0);
  return vec2f(h, nodal_crest);
}

fn regional_eval(xz: vec2f) -> vec2f {
  let quake = P.chladni.w;
  let h_sea = sahara_sea_height(xz);
  if (quake < 0.005) {
    return vec2f(h_sea, 0.0);
  }
  let rc = regional_chladni_megadunes(xz);
  let q = smoothstep(0.0, 1.0, quake);
  return vec2f(mix(h_sea, rc.x, q), rc.y * q);
}

// ---------------------------------------------------------------------------
// Heightfield Query Helpers (Shared by Mesh, Shadows, Grains & Spray)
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

// Fast multi-scale height query for mesh, shadow raymarching & grain collisions
fn total_height_fast(xz: vec2f) -> f32 {
  let r = length(xz);
  let fly = P.scale_fx.x;

  let reg_spatial = smoothstep(24.0, 155.0, r);
  let reg_alt = smoothstep(0.36, 0.84, fly);
  let reg_w = max(reg_spatial, reg_alt);

  var h_regional = 0.0;
  if (reg_w > 0.001) {
    h_regional = regional_eval(xz).x;
  }

  let meso_w = (1.0 - smoothstep(18.0, 32.0, r)) * (1.0 - reg_alt);
  var h_meso = -2.5;
  if (meso_w > 0.001) {
    let h_base = base_dune_height(xz);
    let uv = world_to_field_uv(xz);
    let edge_fade = 1.0 - smoothstep(19.0, 27.5, r);
    if (P.chladni.w > 0.015) {
      let ch = textureSampleLevel(chladni_in, field_smp, clamp(uv, vec2f(0.002), vec2f(0.998)), 0.0);
      h_meso = mix(h_base, H_FLOOR + ch.x, edge_fade);
    } else {
      h_meso = h_base;
    }

    let aval_weight = (1.0 - smoothstep(0.15, 0.55, P.chladni.w)) * edge_fade;
    if (aval_weight > 0.001) {
      let fld = textureSampleLevel(field_tex, field_smp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0);
      h_meso += (fld.x + fld.y) * aval_weight;
    }
  } else if (reg_w < 0.999) {
    h_meso = base_dune_height(xz);
  }

  return mix(h_meso, h_regional, reg_w);
}

fn total_height_at(xz: vec2f) -> f32 {
  var h = total_height_fast(xz);
  let quake = P.chladni.w;
  let fly = P.scale_fx.x;
  if ((quake > 0.01 || P.quake_fx.y > 0.01) && fly < 0.75) {
    let r_c = length(xz);
    let edge_fade = (1.0 - smoothstep(19.0, 27.5, r_c)) * (1.0 - smoothstep(0.35, 0.75, fly));
    let shock_ring = P.quake_fx.y * exp(-pow((r_c - P.quake_fx.x) / 3.0, 2.0))
                   * sin((r_c - P.quake_fx.x) * 2.2) * 0.20 * edge_fade;
    let z_val = chladni_z(xz);
    let vib_ripple = sin(P.geo_fx.y * 32.0 + r_c * 3.0) * z_val * quake * 0.025 * chladni_plate_mask(xz) * edge_fade;
    h += shock_ring + vib_ripple;
  }
  return h;
}

// ---------------------------------------------------------------------------
// Compute Pass 3: Individual GPU-Simulated Desert Sand Grains (49,152 desktop / 12,288 mobile)
// ---------------------------------------------------------------------------
@compute @workgroup_size(64, 1, 1)
fn step_grains(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  let grain_count = arrayLength(&grains);
  if (idx >= grain_count) { return; }
  let hero_count = (grain_count * 5u) / 12u;

  let fi = f32(idx);
  let r1 = hash21(vec2f(fi * 0.173, 1.37));
  let r2 = hash21(vec2f(fi * 0.317, 5.11));
  let r3 = hash21(vec2f(fi * 0.619, 9.73));
  let r4 = hash21(vec2f(fi * 0.881, 3.41));

  if (P.quake_fx.w > 0.5) {
    var xz = vec2f(0.0);
    if (idx < hero_count) {
      let z0 = (r1 * 2.0 - 1.0) * 11.5;
      let d0 = mix(-6.5, 11.5, r2 * r2 * 0.45 + r2 * 0.55);
      xz = vec2f(ridge_x(z0) + d0, z0);
    } else {
      let j = f32(idx - hero_count);
      let side = max(floor(sqrt(f32(grain_count - hero_count))), 1.0);
      let gx = (floor(j / side) + r1) / side;
      let gz = (fract(j / side) * side + r2) / side;
      xz = (vec2f(gx, gz) * 2.0 - 1.0) * (PLATE_HALF * 1.02);
    }
    let y0 = total_height_fast(xz) + 0.014 + 0.008 * r3;
    grains[idx] = Grain(vec4f(xz.x, y0, xz.y, r3), vec4f(0.0, 0.0, 0.0, r4));
    return;
  }

  var g = grains[idx];
  var pos = g.pos_seed.xyz;
  let seed = g.pos_seed.w;
  var vel = g.vel_meta.xyz;
  let gsize = g.vel_meta.w;

  let scale_slow = mix(1.0, P.geo_fx.x, smoothstep(0.20, 0.72, P.scale_fx.x));
  let dt = clamp(P.extents.w, 0.001, 0.033) * scale_slow;
  let t = P.geo_fx.y;
  let quake = P.chladni.w;
  if (P.geo_fx.w < 8.0 && quake < 0.02 && P.scale_fx.x < 0.15 && idx >= hero_count) {
    return;
  }

  let h_surf = total_height_fast(pos.xz);
  let uv = clamp(world_to_field_uv(pos.xz), vec2f(0.0), vec2f(1.0));
  let fld = textureSampleLevel(field_tex, field_smp, uv, 0.0);

  let pm = chladni_plate_mask(pos.xz);
  let z_val = abs(chladni_z(pos.xz));
  let r_c = length(pos.xz);
  let shock = P.quake_fx.y * exp(-pow((r_c - P.quake_fx.x) / 3.2, 2.0));
  let vib = z_val * quake * pm + shock * 1.35 + P.quake_fx.z * 0.90 * pm;

  let j_hash = hash22(vec2f(fi * 0.071 + floor(t * 24.0) * 0.13, seed * 19.7));
  let j_ang = j_hash.x * 6.283185;
  let j_dir = vec2f(cos(j_ang), sin(j_ang));

  let on_ground = pos.y <= h_surf + 0.045;
  if (on_ground) {
    pos.y = max(pos.y, h_surf + 0.014);

    // Act 1 Avalanche Saltation & Down-Slope Cascade
    let aval_w = 1.0 - smoothstep(0.15, 0.55, quake);
    let flow_spd = fld.z * aval_w;
    let spray_amt = (fld.w + fld.y * 1.8) * aval_w;
    if (flow_spd > 0.04 || spray_amt > 0.04) {
      vel.x = mix(vel.x, 1.35 + flow_spd * 1.65 + j_dir.x * 0.45, 0.38);
      vel.z = mix(vel.z, 0.25 * j_dir.y, 0.32);
      if (j_hash.y < clamp(0.16 + spray_amt * 0.48, 0.0, 0.85)) {
        vel.y = 0.55 + (0.90 + 1.30 * clamp(spray_amt, 0.0, 1.5)) * j_hash.x;
      }
    } else if (quake < 0.05) {
      let lc = dune_local_coords(pos.xz);
      let near_crest = exp(-lc.x * lc.x * 1.8);
      if (near_crest > 0.35 && j_hash.y > 0.92) {
        vel.x = 1.1 + 0.9 * j_hash.x;
        vel.y = 0.35 + 0.45 * seed;
        vel.z = 0.2 * (j_hash.x - 0.5);
      } else {
        vel *= exp(-14.0 * dt);
      }
    }

    // Act 2 & 3 Seismic Earthquake & Chladni Plate Migration
    if (vib > 0.08) {
      let grad = chladni_grad_potential(pos.xz);
      let g_len = length(grad);
      let drift_dir = select(vec2f(0.0), -grad / max(g_len, 0.04), g_len > 0.01);
      let speed = (4.2 + 7.5 * clamp(g_len, 0.0, 1.8)) * clamp(vib, 0.0, 1.6);
      let target_v = drift_dir * speed + j_dir * (1.2 * vib);
      vel.x = mix(vel.x, target_v.x, clamp(dt * 10.0, 0.0, 0.85));
      vel.z = mix(vel.z, target_v.y, clamp(dt * 10.0, 0.0, 0.85));

      if (j_hash.y < clamp(0.18 + 0.52 * vib, 0.0, 0.90)) {
        vel.y = (0.70 + 2.65 * clamp(vib, 0.0, 1.5)) * (0.35 + 0.85 * j_hash.x);
      }
    } else if (quake >= 0.05) {
      vel.x *= exp(-16.0 * dt);
      vel.z *= exp(-16.0 * dt);
      vel.y = 0.0;
      pos.y = h_surf + 0.018;
    }
  } else {
    vel.y -= 9.81 * dt;
    if (quake > 0.1 && pm > 0.05) {
      let grad = chladni_grad_potential(pos.xz);
      vel.x -= grad.x * (2.8 * quake) * dt;
      vel.z -= grad.y * (2.8 * quake) * dt;
    }
    vel.x *= exp(-0.45 * dt);
    vel.z *= exp(-0.45 * dt);
  }

  pos += vel * dt;

  let h_new = total_height_fast(pos.xz);
  if (pos.y < h_new + 0.014) {
    pos.y = h_new + 0.014;
    if (vel.y < -0.25) {
      vel.y = -vel.y * 0.26;
      vel.x *= 0.68;
      vel.z *= 0.68;
    } else {
      vel.y = 0.0;
    }
  }

  let bound = PLATE_HALF * 1.04;
  if (abs(pos.x) > bound || abs(pos.z) > bound) {
    pos.x = clamp(pos.x, -bound, bound);
    pos.z = clamp(pos.z, -bound, bound);
    vel.x = -vel.x * 0.4;
    vel.z = -vel.z * 0.4;
    pos.y = total_height_fast(pos.xz) + 0.016;
  }

  grains[idx] = Grain(vec4f(pos, seed), vec4f(vel, gsize));
}

// ---------------------------------------------------------------------------
// Aeolian Sand Ripples & Quartz Micro-Glints
// ---------------------------------------------------------------------------
fn ripple_height(p: vec2f, wind_phase: f32) -> f32 {
  let is_mobile = P.geo_fx.w < 8.0;
  var warp = 0.0;
  if (is_mobile) {
    warp = vnoise(p * vec2f(0.42, 0.22)) * 3.2 + 0.55 * sin(p.y * 0.48 + p.x * 0.15);
  } else {
    warp = fbm2(p * vec2f(0.42, 0.22)) * 3.6 + 0.55 * sin(p.y * 0.48 + p.x * 0.15);
  }
  let phase = p.x * 11.2 + p.y * 1.35 + warp + wind_phase * 0.10;
  let s1 = sin(phase);
  let s2 = sin(2.0 * phase - 0.58) * 0.26;
  let s3 = sin(3.0 * phase - 1.15) * 0.08;
  let primary = 0.5 + 0.40 * (s1 + s2 + s3);

  if (is_mobile) {
    return clamp(primary, 0.0, 1.0);
  }
  let patch_m = 0.72 + 0.28 * vnoise(p * 0.35);
  let fine = vnoise(p * 32.0 + vec2f(wind_phase * 0.25, 0.0)) * 0.05;
  return clamp(0.5 + (primary - 0.5) * patch_m + fine, 0.0, 1.0);
}

// ---------------------------------------------------------------------------
// Sky & Distant Layered Sahara Dune Sea (Fullscreen Background Pass)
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

  // Rayleigh deep twilight-indigo zenith -> warm dusty cobalt -> golden-amber Sahara horizon
  let zenith = vec3f(0.022, 0.062, 0.24);
  let mid_sky = vec3f(0.14, 0.21, 0.45);
  let horizon = vec3f(1.04, 0.56, 0.26);
  let dust_belt = vec3f(0.76, 0.42, 0.24);

  var col = mix(horizon, mid_sky, smoothstep(0.0, 0.14, y));
  col = mix(col, zenith, smoothstep(0.09, 0.46, y));

  // Continuous Mie desert dust forward-scattering glow (zero discontinuity across rd.y = 0)
  let mie = pow(sun_cos, 4.0) * vec3f(1.05, 0.52, 0.22) * 0.42
          + pow(sun_cos, 32.0) * vec3f(1.50, 0.84, 0.40) * 0.62
          + smoothstep(0.9980, 0.9994, sun_cos) * vec3f(4.2, 3.0, 1.7);
  col += mie * (0.42 + 0.58 * exp(-abs(rd.y) * 5.5));

  // Smooth C1 blend below horizon (no hard line at rd.y = 0!)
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
// Hero Dune & Multi-Kilometer Chladni Sahara Mesh Render Pass
// ---------------------------------------------------------------------------
struct DuneVertOut {
  @builtin(position) clip_pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) field_uv:  vec2f,
}

@vertex
fn dune_vs(@location(0) grid_uv: vec2f) -> DuneVertOut {
  let xz = grid_uv_to_world_radial(grid_uv);
  let h = total_height_at(xz);
  let wp = vec3f(xz.x, h, xz.y);
  var o: DuneVertOut;
  o.clip_pos = P.view_proj * vec4f(wp, 1.0);
  o.world_pos = wp;
  o.field_uv = world_to_field_uv(xz);
  return o;
}

// Multi-scale heightfield raymarch self-shadow (10 steps desktop / 6 steps mobile, adapts from 12m close-up to 680m megadunes)
fn dune_shadow(wp: vec3f, sun: vec3f, dist: f32) -> f32 {
  let cam_alt = P.scale_fx.y;
  let scale_m = mix(1.0, 38.0, smoothstep(24.0, 320.0, max(cam_alt, dist * 0.25)));
  let steps = i32(clamp(P.geo_fx.w, 4.0, 10.0));
  let stride = 10.0 / f32(steps);
  var t = 0.14 * scale_m;
  var vis = 1.0;
  for (var i = 0; i < steps; i++) {
    let sp = wp + sun * t;
    let h = total_height_fast(sp.xz);
    let diff = sp.y - h;
    if (diff < -0.008 * scale_m) {
      return 0.0;
    }
    vis = min(vis, clamp(diff / (0.11 * t + 0.03 * scale_m), 0.0, 1.0));
    let fi = f32(i) * stride;
    t += (0.26 + 0.34 * fi) * scale_m * stride;
  }
  return smoothstep(0.0, 1.0, vis);
}

// Band-limited sparkling quartz micro-glints (fwidth-clamped, zero aliasing)
fn quartz_glints(wp: vec3f, n: vec3f, v: vec3f, l: vec3f) -> f32 {
  let fw = max(length(fwidth(wp.xz)), 0.0025);
  let cell_scale = clamp(0.45 / fw, 12.0, 95.0);
  let octave = floor(log2(cell_scale));
  let f0 = exp2(octave);
  let f1 = f0 * 2.0;
  let blend = fract(log2(cell_scale));

  let h_vec = normalize(l + v);
  let p0 = wp.xz * f0;
  let p1 = wp.xz * f1;

  let r0 = hash22(floor(p0));
  let r1 = hash22(floor(p1));

  let t1 = normalize(cross(vec3f(0.0, 0.0, 1.0), n));
  let t2 = cross(n, t1);

  let m0 = normalize(n + t1 * ((r0.x - 0.5) * 0.55) + t2 * ((r0.y - 0.5) * 0.55));
  let m1 = normalize(n + t1 * ((r1.x - 0.5) * 0.55) + t2 * ((r1.y - 0.5) * 0.55));

  let g0 = pow(max(dot(m0, h_vec), 0.0), 140.0) * step(0.76, hash21(floor(p0) + 17.3));
  let dist_fade = 1.0 - smoothstep(26.0, 75.0, length(P.cam_pos.xyz - wp));
  if (P.geo_fx.w < 8.0) {
    return g0 * dist_fade;
  }
  let g1 = pow(max(dot(m1, h_vec), 0.0), 140.0) * step(0.76, hash21(floor(p1) + 31.7));
  return mix(g0, g1, blend) * dist_fade;
}

@fragment
fn dune_fs(in: DuneVertOut) -> @location(0) vec4f {
  let wp = in.world_pos;
  let sun = normalize(P.sun_dir.xyz);
  let V = normalize(P.cam_pos.xyz - wp);
  let dist = length(P.cam_pos.xyz - wp);
  let r_world = length(wp.xz);
  let quake = P.chladni.w;
  let fly = P.scale_fx.x;

  // Logarithmic distance/altitude regime gating (zero pop, zero shimmer)
  let reg_spatial = smoothstep(24.0, 155.0, r_world);
  let reg_alt = smoothstep(0.36, 0.84, fly);
  let reg_w = max(reg_spatial, reg_alt);
  let meso_mask = (1.0 - smoothstep(18.0, 30.0, r_world)) * (1.0 - reg_alt);

  let aval_w = (1.0 - smoothstep(0.15, 0.55, quake)) * meso_mask;
  var fld = vec4f(0.0);
  if (aval_w > 0.001) {
    fld = textureSampleLevel(field_tex, field_smp, clamp(in.field_uv, vec2f(0.0), vec2f(1.0)), 0.0) * aval_w;
  }
  let dh_bed = fld.x;
  let h_flow = fld.y;
  let v_flow = fld.z;
  let spray  = fld.w;

  var ch_h = 2.0;
  var ch_energy = 0.0;
  var ch_nodal = 0.0;
  var ch_flux = 0.0;
  if (meso_mask > 0.001) {
    let ch = sample_chladni_field(wp.xz);
    ch_h = ch.x;
    ch_energy = ch.y * meso_mask;
    ch_nodal = ch.z * meso_mask;
    ch_flux = ch.w * meso_mask;
  }

  // Regional kilometer-scale Chladni crest/trough descriptors
  var reg_nodal = 0.0;
  var reg_trough = 0.0;
  if (reg_w > 0.001 && quake > 0.005) {
    let rz = abs(regional_chladni_z(wp.xz));
    reg_nodal = exp(-rz * rz * 7.0) * quake * reg_w;
    reg_trough = smoothstep(0.35, 1.35, rz) * quake * reg_w;
  }
  let nodal_total = max(ch_nodal, reg_nodal);

  // Footprint-matched macro surface normal (central differences on desktop, 2-tap forward diff on mobile)
  let is_mobile = P.geo_fx.w < 8.0;
  let eps = clamp(dist * 0.0028, 0.06, 6.5);
  var macro_n = vec3f(0.0, 1.0, 0.0);
  var slope_x = 0.0;
  if (is_mobile) {
    let h0 = total_height_fast(wp.xz);
    let hx1 = total_height_fast(wp.xz + vec2f(eps, 0.0));
    let hz1 = total_height_fast(wp.xz + vec2f(0.0, eps));
    macro_n = normalize(vec3f(h0 - hx1, eps, h0 - hz1));
    slope_x = (hx1 - h0) / eps;
  } else {
    let hx1 = total_height_fast(wp.xz + vec2f(eps, 0.0));
    let hx0 = total_height_fast(wp.xz - vec2f(eps, 0.0));
    let hz1 = total_height_fast(wp.xz + vec2f(0.0, eps));
    let hz0 = total_height_fast(wp.xz - vec2f(0.0, eps));
    macro_n = normalize(vec3f(hx0 - hx1, 2.0 * eps, hz0 - hz1));
    slope_x = (hx1 - hx0) / (2.0 * eps);
  }

  let lc = dune_local_coords(wp.xz);
  let d = lc.x;

  // Close-range aeolian ripples (smoothly gated out past 18..42m)
  let ripple_dist_fade = (1.0 - smoothstep(18.0, 42.0, dist)) * (1.0 - reg_alt);
  let windward_mask = mix(1.0 - smoothstep(-0.18, 0.16, d), 0.55 * ch_nodal + 0.15, quake);
  let flow_mask = clamp(h_flow * 7.5 + abs(dh_bed) * 4.5 + ch_flux * 0.35, 0.0, 1.0);
  let ripple_amp = (0.056 * windward_mask + 0.005 * (1.0 - windward_mask)) * (1.0 - 0.85 * flow_mask) * ripple_dist_fade;

  let T = normalize(vec3f(1.0, slope_x, 0.0));
  let B = normalize(cross(macro_n, T));

  // Parallax Occlusion Mapping (POM) for silky wind-carved sand ripples up close (12 desktop / analytical normal on mobile)
  let v_ts = vec3f(dot(V, T), dot(V, B), max(dot(V, macro_n), 0.26));
  let pom_fade = (1.0 - smoothstep(10.0, 28.0, dist)) * (1.0 - reg_alt);
  let pom_scale = ripple_amp * 1.25 * pom_fade;
  var p_uv = wp.xz;
  var h_cur = 1.0;
  if (!is_mobile && pom_scale > 0.001) {
    let step_uv = (v_ts.xy / v_ts.z) * (pom_scale / 12.0);
    var prev_diff = 1.0;
    for (var s = 0; s < 12; s++) {
      let rh = ripple_height(p_uv, P.sun_dir.w);
      let diff = h_cur - rh;
      if (diff <= 0.0) {
        let frac = prev_diff / max(prev_diff - diff, 1e-4);
        p_uv -= step_uv * (1.0 - frac);
        break;
      }
      prev_diff = diff;
      p_uv += step_uv;
      h_cur -= 1.0 / 12.0;
    }
  }

  var r0 = 0.5;
  var r_grad = vec2f(0.0);
  if (ripple_amp > 0.0005) {
    if (is_mobile) {
      let warp = vnoise(p_uv * vec2f(0.42, 0.22)) * 3.2 + 0.55 * sin(p_uv.y * 0.48 + p_uv.x * 0.15);
      let ph = p_uv.x * 11.2 + p_uv.y * 1.35 + warp + P.sun_dir.w * 0.10;
      r0 = clamp(0.5 + 0.40 * (sin(ph) + 0.26 * sin(2.0 * ph - 0.58) + 0.08 * sin(3.0 * ph - 1.15)), 0.0, 1.0);
      let dr_dph = 0.40 * (cos(ph) + 0.52 * cos(2.0 * ph - 0.58) + 0.24 * cos(3.0 * ph - 1.15));
      r_grad = vec2f(11.2, 1.35) * dr_dph;
    } else {
      let r_eps = 0.014;
      r0 = ripple_height(p_uv, P.sun_dir.w);
      let rx = ripple_height(p_uv + vec2f(r_eps, 0.0), P.sun_dir.w);
      let rz = ripple_height(p_uv + vec2f(0.0, r_eps), P.sun_dir.w);
      r_grad = vec2f(rx - r0, rz - r0) / r_eps;
    }
  }

  // Flowing avalanche grain striations (close-up only)
  var flow_streak = 0.0;
  var flow_grad = vec2f(0.0);
  if (flow_mask > 0.005) {
    let advect_p = vec2f(lc.x * 6.5 - P.geo_fx.y * (1.8 + v_flow * 2.2), lc.y * 14.0);
    flow_streak = (vnoise(advect_p) - 0.5) * 0.45 + (vnoise(advect_p * 2.7) - 0.5) * 0.25;
    flow_grad = vec2f(flow_streak * 0.25, (vnoise(advect_p + vec2f(0.0, 0.12)) - vnoise(advect_p)) * 1.4);
  }

  // Subtle macro wind-carved sand ribs on kilometer megadunes (band-limited via fwidth, slow geological drift)
  let fw_xz = max(length(fwidth(wp.xz)), 0.01);
  let macro_rib_vis = reg_w * (1.0 - smoothstep(8.0, 26.0, fw_xz));
  var macro_rib_grad = vec2f(0.0);
  if (macro_rib_vis > 0.01) {
    let mp = wp.xz * 0.042;
    let warp_m = sin(mp.y * 0.4 + mp.x * 0.18) * 1.6;
    let mphase = mp.x * 1.45 + mp.y * 0.85 + warp_m + P.geo_fx.y * 0.18;
    let dm = cos(mphase) * 0.055 * macro_rib_vis;
    macro_rib_grad = vec2f(dm * 1.45, dm * 0.85);
  }

  // Close-range Chladni acoustic standing-wave shimmer (attenuated cleanly with altitude so km scale has zero tabletop vibration)
  var shimmer_grad = vec2f(0.0);
  let shimmer_fade = 1.0 - smoothstep(0.20, 0.65, fly);
  if (ch_energy > 0.02 && shimmer_fade > 0.005) {
    let z_val = chladni_z(wp.xz);
    let sh = sin(z_val * 20.0 - P.geo_fx.y * 26.0) * ch_energy * (1.0 - ch_nodal) * shimmer_fade;
    shimmer_grad = vec2f(sh, cos(z_val * 20.0 - P.geo_fx.y * 26.0) * ch_energy * shimmer_fade) * 0.11;
  }

  let grain_f = 0.025 * (1.0 - smoothstep(6.0, 20.0, dist));
  let gn = (hash22(floor(p_uv * 90.0)) - 0.5) * grain_f;

  let N = normalize(
    macro_n
    - T * (r_grad.x * ripple_amp * 3.1 + flow_grad.x * flow_mask * 0.45 + gn.x + shimmer_grad.x + macro_rib_grad.x)
    - B * (r_grad.y * ripple_amp * 3.1 + flow_grad.y * flow_mask * 0.55 + gn.y + shimmer_grad.y + macro_rib_grad.y)
  );

  var pom_shadow = 1.0;
  if (!is_mobile && pom_scale > 0.0015) {
    let l_ts = vec3f(dot(sun, T), dot(sun, B), max(dot(sun, macro_n), 0.12));
    let l_step = (l_ts.xy / l_ts.z) * (pom_scale * 0.42);
    let h_s1 = ripple_height(p_uv + l_step * 0.5, P.sun_dir.w);
    let h_s2 = ripple_height(p_uv + l_step, P.sun_dir.w);
    let occ = max(h_s1 - r0 - 0.10, h_s2 - r0 - 0.22);
    pom_shadow = clamp(1.0 - occ * 1.95, 0.48, 1.0);
  }

  // Exact multi-scale heightfield self-shadow (skip far horizon haze pixels on mobile)
  let ndl_macro = dot(macro_n, sun);
  var shadow = 0.0;
  if (ndl_macro > -0.02) {
    if (is_mobile && dist > 3800.0) {
      shadow = smoothstep(-0.02, 0.22, ndl_macro);
    } else {
      let bias = mix(0.025, 0.85, reg_w);
      shadow = dune_shadow(wp + macro_n * bias, sun, dist) * pom_shadow;
    }
  }

  // Sahara/Namib iron-oxide quartz sand albedo
  let sand_base = vec3f(0.86, 0.48, 0.22);
  let sand_sheared = vec3f(0.95, 0.58, 0.29);
  let sand_scarp = vec3f(0.56, 0.28, 0.15);
  let sand_crest_dry = vec3f(0.99, 0.69, 0.36);
  let sand_antinode = vec3f(0.42, 0.21, 0.14);

  let crest_band = exp(-d * d * 2.8) * (1.0 - smoothstep(0.15, 0.65, quake)) * meso_mask;
  var albedo = mix(sand_base, sand_crest_dry, crest_band * 0.55);
  albedo = mix(albedo, sand_scarp, clamp(max(-dh_bed, 0.0) * 3.2, 0.0, 0.65));
  albedo = mix(albedo, sand_sheared, clamp(h_flow * 4.2, 0.0, 0.78));

  // Chladni sand-depth contrast: swept antinode troughs darken to deep terracotta-ochre, piled nodal crests glow golden!
  let swept_floor = (1.0 - smoothstep(0.45, 1.75, ch_h)) * quake * meso_mask;
  albedo = mix(albedo, sand_antinode, clamp(swept_floor * 0.80 + reg_trough * 0.62, 0.0, 0.82));
  albedo = mix(albedo, sand_crest_dry, clamp(nodal_total * 0.82, 0.0, 0.86));

  let ripple_ao = mix(1.0, 0.78 + 0.22 * r0, windward_mask * (1.0 - flow_mask) * ripple_dist_fade);
  albedo *= ripple_ao;

  // PBR Lighting: Oren-Nayar rough diffuse + GGX dielectric specular + Quartz glints
  let ndl = max(dot(N, sun), 0.0);
  let ndv = max(dot(N, V), 0.001);
  let H = normalize(sun + V);
  let ndh = max(dot(N, H), 0.0);
  let vdh = max(dot(V, H), 0.0);

  let sun_col = vec3f(3.65, 1.85, 0.76);

  let rough = mix(0.74, 0.50, flow_mask);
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
  let spec_broad = D_ggx * F_schlick * 0.28 / max(ndv + ndl, 0.08);

  let glint = quartz_glints(wp, N, V, sun) * (1.0 + 1.8 * flow_mask + 1.6 * ch_nodal) * (1.0 - reg_alt);
  let direct = (albedo * (oren / PI) + vec3f(spec_broad) + vec3f(1.3, 0.86, 0.48) * glint * 1.65) * sun_col * ndl * shadow;

  // Deep Indigo-Violet Zenith Skylight + Warm Desert Bounce (rich violet-ochre shadow troughs!)
  let sky_fac = 0.5 + 0.5 * N.y;
  let sky_shadow = mix(vec3f(0.085, 0.068, 0.22), vec3f(0.17, 0.19, 0.44), sky_fac);
  let bounce_fac = clamp(0.32 - 0.52 * N.y + 0.42 * max(-dot(N, sun), 0.0), 0.0, 1.0);
  let bounce = vec3f(0.44, 0.21, 0.10) * bounce_fac * 0.36;

  // Avalanche tongue & luminous Chladni nodal crest rim-scatter (both meso & kilometer megadunes)
  let tongue_edge = smoothstep(0.055, 0.22, h_flow);
  let flow_striation = 0.72 + 0.48 * flow_streak;
  let tongue_sheen = vec3f(0.56, 0.29, 0.16) * tongue_edge * flow_striation * (0.38 + 0.62 * max(dot(N, normalize(vec3f(-0.4, 0.75, 0.3))), 0.0));

  let rim_view = pow(1.0 - ndv, 2.3) * (0.38 + 0.62 * pow(max(dot(V, -sun), 0.0), 1.35));
  let crest_rim = vec3f(1.70, 0.86, 0.34) * rim_view * (crest_band * 0.85 + tongue_edge * 0.55 + nodal_total * 1.05) * (0.35 + 0.65 * shadow);

  let tongue_glow = vec3f(1.15, 0.60, 0.24) * spray * tongue_edge * (0.16 + 0.38 * pow(max(dot(V, -sun), 0.0), 1.6));
  let quake_shimmer_glow = vec3f(1.05, 0.58, 0.24) * nodal_total * (0.10 + 0.20 * max(ndl, 0.0)) * (0.4 + 0.6 * shadow);

  var col = direct + albedo * (sky_shadow + bounce) + tongue_sheen + crest_rim + tongue_glow + quake_shimmer_glow;

  // Multi-kilometer Rayleigh/Mie Sahara golden-hour aerial perspective + seamless horizon dissolve
  let rd_view = normalize(wp - P.cam_pos.xyz);
  let sky_match = eval_sky(vec3f(rd_view.x, max(rd_view.y, -0.02), rd_view.z));
  let sun_fwd = pow(max(dot(rd_view, sun), 0.0), 4.0);
  let warm_haze = mix(sky_match * 0.94, vec3f(1.02, 0.56, 0.28), 0.18 + 0.24 * sun_fwd);

  // Adaptive aerial perspective: crystal clear close-up, rich contrast in foreground/midground,
  // warm dusty Sahara layers across 2.5..15 km dissolving invisibly into the horizon
  let cam_alt = P.scale_fx.y;
  let aerial_t = smoothstep(25.0, 260.0, cam_alt);
  let fog_dist_scale = mix(0.00026, 0.000105, aerial_t);
  let fog_start = mix(18.0, 2200.0, aerial_t);
  let d_fog = max(dist - fog_start, 0.0);
  let height_att = exp(-max(wp.y + 30.0, 0.0) * 0.0020);
  var fog_t = 1.0 - exp(-d_fog * fog_dist_scale * (0.62 + 0.38 * height_att));

  // Guaranteed seamless dissolve to sky horizon before radial mesh outer rim (centered on camera at altitude)
  let fwd_xz = normalize(vec2f(P.cam_fwd.x, P.cam_fwd.z) + vec2f(1e-5, 0.0));
  let mesh_center = mix(vec2f(0.0), vec2f(P.cam_pos.x, P.cam_pos.z) + fwd_xz * 1400.0, smoothstep(0.35, 0.85, fly));
  let r_mesh = length(wp.xz - mesh_center);
  let horizon_dissolve = smoothstep(10500.0, 15200.0, r_mesh);
  fog_t = max(clamp(fog_t, 0.0, 0.96), horizon_dissolve);
  col = mix(col, warm_haze, fog_t);

  col = aces_tonemap(col * 1.02);
  return vec4f(pow(col, vec3f(1.0 / 2.2)), 1.0);
}

// ---------------------------------------------------------------------------
// 49,152 Individual GPU-Simulated Desert Sand Grains Render Pass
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
  let near_vis = (1.0 - smoothstep(68.0, 125.0, dist)) * (1.0 - smoothstep(0.32, 0.65, P.scale_fx.x));
  let quake = P.chladni.w;
  let hero_count = (arrayLength(&grains_ro) * 5u) / 12u;
  let role_vis = select(smoothstep(0.02, 0.35, quake) + smoothstep(18.0, 32.0, dist), 1.0, iid < hero_count);
  let vis_mask = clamp(role_vis, 0.0, 1.0) * near_vis;
  if (vis_mask <= 0.01) {
    o.clip_pos = vec4f(2.0, 2.0, 2.0, 1.0);
    o.alpha = 0.0;
    o.color = vec3f(0.0);
    return o;
  }

  let V = cam_vec / max(dist, 0.001);
  let sun = normalize(P.sun_dir.xyz);

  let spd = length(vel);
  let airborne = clamp(spd * 0.30, 0.0, 1.0);

  // Fine, realistic sand grain scale: delicate quartz micro-grains up close, silky golden streams from above
  let base_r = mix(0.006, 0.013, gsize);
  let aerial_r = mix(0.032, 0.068, gsize);
  let radius = mix(base_r, aerial_r, smoothstep(14.0, 50.0, dist)) * (1.0 + 0.35 * airborne);

  // Physical sun exposure: grains on shadowed slip-face stay naturally shaded; sunlit/airborne grains glint!
  let h_sun1 = total_height_fast(wp.xz + sun.xz * 0.45);
  let lit1 = smoothstep(-0.22, 0.08, (wp.y + 0.08) - h_sun1);
  var lit = lit1;
  if (P.geo_fx.w >= 8.0) {
    let h_sun2 = total_height_fast(wp.xz + sun.xz * 1.60);
    let lit2 = smoothstep(-0.38, 0.12, (wp.y + 0.36) - h_sun2);
    lit = lit1 * lit2;
  }

  let sparkle_h = hash21(vec2f(f32(iid) * 0.23, floor(P.geo_fx.y * 10.0 + seed * 10.0) * 0.17));
  let glint = step(0.89, sparkle_h) * (0.55 + 1.55 * airborne) * lit;

  let ochre = mix(vec3f(0.86, 0.46, 0.19), vec3f(1.02, 0.68, 0.32), seed);
  let shadow_tint = mix(vec3f(0.14, 0.11, 0.24), vec3f(0.28, 0.19, 0.26), seed);
  let glint_col = vec3f(1.55, 1.15, 0.62) * glint;
  let back_glow = vec3f(1.05, 0.58, 0.22) * airborne * pow(max(dot(V, -sun), 0.0), 1.6) * (0.25 + 0.55 * lit);

  o.color = mix(shadow_tint, ochre * 1.12, lit) + glint_col + back_glow;
  o.alpha = vis_mask * mix(0.58, 0.88, airborne);

  let world_corner = wp + vec3f(0.0, radius * 0.5, 0.0)
                   + P.cam_right.xyz * (corner.x * radius)
                   + P.cam_up.xyz * (corner.y * radius);
  o.clip_pos = P.view_proj * vec4f(world_corner, 1.0);
  return o;
}

@fragment
fn grains_fs(in: GrainOut) -> @location(0) vec4f {
  if (in.alpha <= 0.01) { discard; }
  let r2 = dot(in.local_uv, in.local_uv);
  if (r2 > 1.0) { discard; }
  let core = smoothstep(1.0, 0.22, r2);
  let col = aces_tonemap(in.color);
  return vec4f(pow(col, vec3f(1.0 / 2.2)), in.alpha * core);
}

// ---------------------------------------------------------------------------
// Backlit Wind-Blown Saltating Quartz Grain-Spray Particles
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

  let fi = f32(iid);
  let h1 = hash21(vec2f(fi * 0.137, 1.71));
  let h2 = hash21(vec2f(fi * 0.293, 4.19));
  let h3 = hash21(vec2f(fi * 0.517, 9.37));
  let h4 = hash21(vec2f(fi * 0.731, 2.83));

  let t = P.geo_fx.y;
  let quake = P.chladni.w;
  let aval_w = 1.0 - smoothstep(0.15, 0.55, quake);
  let is_crest_wisp = iid < 600u;

  var wp = vec3f(0.0);
  var size_x = 0.02;
  var size_y = 0.02;
  var alpha = 0.0;
  var warm = 1.0;

  if (is_crest_wisp) {
    let life = fract(h1 + t * (0.38 + 0.24 * h2));
    let z0 = (h3 * 2.0 - 1.0) * 15.0;
    let rx = ridge_x(z0);
    let x = rx - 0.08 + life * (2.4 + 1.6 * h4);
    let z = z0 + life * (0.45 + 0.35 * (h2 - 0.5));
    let h_base = base_dune_height(vec2f(rx, z0));
    let y = h_base + 0.02 + life * (0.22 + 0.22 * h4) - life * life * 0.48;
    wp = vec3f(x, y, z);
    let is_fine = h4 > 0.4;
    size_x = select(mix(0.08, 0.24, life), 0.022, is_fine);
    size_y = select(mix(0.025, 0.065, life), 0.012, is_fine);
    alpha = sin(life * PI) * select(0.075, 0.34, is_fine) * aval_w;
    warm = select(1.0, 1.45, is_fine);
  } else if (aval_w > 0.01) {
    let slot = iid % 3u;
    let st = P.steps[slot];
    let z_c = st.x;
    let tau = st.y;
    let str = st.z;
    let heal = st.w;

    if (str > 0.01 && tau > 0.0 && tau < 1.05 && heal > 0.05) {
      let life = fract(h1 + t * (0.62 + 0.48 * h2));
      let d_emit = 0.08 + (h3 * h3) * (1.4 + tau * 7.6);
      let v_emit = (h4 * 2.0 - 1.0) * (0.48 + d_emit * 0.30);
      let z_emit = z_c + v_emit;
      let rx = ridge_x(z_emit);
      let xz_emit = vec2f(rx + d_emit, z_emit);

      let uv = world_to_field_uv(xz_emit);
      let fld = textureSampleLevel(field_tex, field_smp, uv, 0.0);
      let spray_amt = fld.w + fld.y * 2.4;

      if (spray_amt > 0.03) {
        let h_surf = total_height_fast(xz_emit);
        let vx = 1.25 + fld.z * 0.72 + 0.55 * h2;
        let vz = 0.35 + 0.40 * (h4 - 0.5);
        let vy = 0.50 + 0.85 * clamp(spray_amt, 0.0, 1.5) * h3;
        let dt_p = life * 0.90;
        wp = vec3f(
          xz_emit.x + vx * dt_p,
          h_surf + 0.03 + vy * dt_p - 0.74 * dt_p * dt_p,
          xz_emit.y + vz * dt_p,
        );
        let is_grain = h2 > 0.30;
        size_x = select(mix(0.12, 0.36, life), mix(0.014, 0.028, h3), is_grain);
        size_y = select(mix(0.06, 0.16, life), mix(0.010, 0.020, h3), is_grain);
        let fade = sin(life * PI) * smoothstep(1.05, 0.68, tau) * heal * aval_w;
        alpha = fade * clamp(spray_amt * 1.1, 0.0, 1.0) * select(0.11, 0.68, is_grain);
        warm = select(0.95, 1.55, is_grain);
      }
    }
  } else if (quake > 0.15) {
    let life = fract(h1 + t * (0.45 + 0.35 * h2));
    let xz_emit = (vec2f(h3, h4) * 2.0 - 1.0) * (PLATE_HALF * 0.95);
    let z_val = abs(chladni_z(xz_emit));
    let vib = z_val * quake + P.quake_fx.z * 0.8;
    if (vib > 0.25) {
      let h_surf = total_height_fast(xz_emit);
      wp = vec3f(
        xz_emit.x + (h2 - 0.5) * 1.8 * life,
        h_surf + 0.15 + life * (1.2 + 2.0 * vib) - life * life * 1.4,
        xz_emit.y + (h1 - 0.5) * 1.8 * life,
      );
      size_x = mix(0.24, 0.64, life);
      size_y = mix(0.16, 0.40, life);
      alpha = sin(life * PI) * clamp(vib * 0.38, 0.0, 0.30) * 0.14;
      warm = 1.15;
    }
  }

  let world_corner = wp + P.cam_right.xyz * (corner.x * size_x) + P.cam_up.xyz * (corner.y * size_y);
  o.clip_pos = P.view_proj * vec4f(world_corner, 1.0);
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
  let col = vec3f(1.0, 0.72, 0.38) * in.warm;
  return vec4f(col, in.alpha * soft);
}
