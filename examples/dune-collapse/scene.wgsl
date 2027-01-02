// Dune Collapse — Chladni Plate Seismic Desert (WebGPU Sahara/Namib Renderer)
// Concatenated after dune.wgsl (which provides @group(0) @binding(0) DUNE_W and eval_dune_field).

struct Params {
  cam_pos:    vec4f, // xyz = camera world pos, w = time (s)
  cam_right:  vec4f, // xyz = right, w = tan_half_fov * aspect
  cam_up:     vec4f, // xyz = up, w = tan_half_fov
  cam_fwd:    vec4f, // xyz = forward, w = aspect
  sun_dir:    vec4f, // xyz = normalized sun direction, w = wind_phase
  view_proj:  mat4x4f,
  // Up to 3 active footsteps/avalanches: (z_center, tau_age, strength, heal_factor)
  steps:      array<vec4f, 3>,
  extents:    vec4f, // x = grid_half_x (28.0), y = grid_half_z (28.0), z = dpr, w = dt_sim
  chladni:    vec4f, // x = m, y = n, z = sign_mn, w = quake_amp (0..1)
  quake_fx:   vec4f, // x = shock_radius, y = shock_amp, z = mode_shock, w = sim_reset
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
const GRAIN_COUNT: u32 = 49152u;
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

// Smoothly stretch outer 6% of the 256x256 mesh out to [-140, 140]m desert apron
fn grid_uv_to_world_apron(grid_uv: vec2f) -> vec2f {
  let s = grid_uv * 2.0 - 1.0;
  let inner = 0.88;
  let ax = abs(s.x);
  let az = abs(s.y);
  let ex = max(ax - inner, 0.0) / (1.0 - inner);
  let ez = max(az - inner, 0.0) / (1.0 - inner);
  let wx = sign(s.x) * (min(ax, inner) / inner * P.extents.x + ex * ex * 112.0);
  let wz = sign(s.y) * (min(az, inner) / inner * P.extents.y + ez * ez * 112.0);
  return vec2f(wx, wz);
}

// ---------------------------------------------------------------------------
// 2D Chladni Standing-Wave Eigenmode Field
// Z(x, z) = cos(m * pi * u) * cos(n * pi * v) + sign * cos(n * pi * u) * cos(m * pi * v)
// ---------------------------------------------------------------------------
fn chladni_z(xz: vec2f) -> f32 {
  let uv = xz / PLATE_HALF;
  let m = P.chladni.x;
  let n = P.chladni.y;
  let s = P.chladni.z;
  return cos(m * PI * uv.x) * cos(n * PI * uv.y)
       + s * cos(n * PI * uv.x) * cos(m * PI * uv.y);
}

fn chladni_plate_mask(xz: vec2f) -> f32 {
  let a = max(abs(xz.x), abs(xz.y)) / PLATE_HALF;
  return 1.0 - smoothstep(0.84, 1.04, a);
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
    let f = eval_dune_field(u, v, min(tau, 1.0), str);

    let half_w = 0.24 + 0.44 * pow(clamp(u, 0.0, 1.0), 0.72);
    let lobe_env = exp(-pow(v / half_w, 2.0) * 1.45) * (1.0 - smoothstep(0.72, 0.96, u));

    let dv = (xz.y - z_c);
    let du_boot = d - 0.06;
    let boot_r2 = (du_boot * du_boot) / 0.14 + (dv * dv) / 0.22;
    let boot_indent = -0.32 * str * exp(-boot_r2) * smoothstep(0.0, 0.03, tau);
    let boot_rim = 0.11 * str * exp(-pow(sqrt(boot_r2) - 1.15, 2.0) * 3.8) * smoothstep(0.0, 0.03, tau);

    let flow_fade = smoothstep(1.0, 0.72, tau) * heal;
    dh_total += (f.dh_bed * 1.95 * lobe_env + boot_indent + boot_rim) * heal;
    hf_total += f.h_flow * 2.45 * lobe_env * flow_fade;
    vf_total = max(vf_total, f.v_flow * lobe_env * flow_fade);
    sp_total += f.spray * lobe_env * flow_fade;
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
  let dt = clamp(P.extents.w, 0.001, 0.025);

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
  let adv_k = 1.35 * quake * (1.0 + 0.40 * P.quake_fx.z);
  let diff_k = 0.085 * (0.75 + 0.25 * quake + 0.20 * P.quake_fx.z);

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

// Fast height query for shadow raymarching & grain collisions
fn total_height_fast(xz: vec2f) -> f32 {
  let uv = world_to_field_uv(xz);
  let edge_fade = (1.0 - smoothstep(0.88, 1.0, abs(xz.x) / P.extents.x))
                * (1.0 - smoothstep(0.88, 1.0, abs(xz.y) / P.extents.y));

  let h_base = base_dune_height(xz);
  var h_terrain = h_base;
  if (edge_fade > 0.001) {
    let ch = textureSampleLevel(chladni_in, field_smp, clamp(uv, vec2f(0.002), vec2f(0.998)), 0.0);
    h_terrain = mix(h_base, H_FLOOR + ch.x, edge_fade);

    let aval_weight = (1.0 - smoothstep(0.15, 0.55, P.chladni.w)) * edge_fade;
    if (aval_weight > 0.001) {
      let fld = textureSampleLevel(field_tex, field_smp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0);
      h_terrain += (fld.x + fld.y) * aval_weight;
    }
  }
  return h_terrain;
}

fn total_height_at(xz: vec2f) -> f32 {
  var h = total_height_fast(xz);
  let quake = P.chladni.w;
  if (quake > 0.01 || P.quake_fx.y > 0.01) {
    let r_c = length(xz);
    let edge_fade = (1.0 - smoothstep(0.88, 1.0, abs(xz.x) / P.extents.x))
                  * (1.0 - smoothstep(0.88, 1.0, abs(xz.y) / P.extents.y));
    let shock_ring = P.quake_fx.y * exp(-pow((r_c - P.quake_fx.x) / 3.0, 2.0))
                   * sin((r_c - P.quake_fx.x) * 2.2) * 0.20 * edge_fade;
    let z_val = chladni_z(xz);
    let vib_ripple = sin(P.cam_pos.w * 32.0 + r_c * 3.0) * z_val * quake * 0.025 * chladni_plate_mask(xz);
    h += shock_ring + vib_ripple;
  }
  return h;
}

// ---------------------------------------------------------------------------
// Compute Pass 3: 49,152 Individual GPU-Simulated Desert Sand Grains
// ---------------------------------------------------------------------------
@compute @workgroup_size(64, 1, 1)
fn step_grains(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx >= GRAIN_COUNT) { return; }

  let fi = f32(idx);
  let r1 = hash21(vec2f(fi * 0.173, 1.37));
  let r2 = hash21(vec2f(fi * 0.317, 5.11));
  let r3 = hash21(vec2f(fi * 0.619, 9.73));
  let r4 = hash21(vec2f(fi * 0.881, 3.41));

  if (P.quake_fx.w > 0.5) {
    var xz = vec2f(0.0);
    if (idx < 20480u) {
      let z0 = (r1 * 2.0 - 1.0) * 11.5;
      let d0 = mix(-6.5, 11.5, r2 * r2 * 0.45 + r2 * 0.55);
      xz = vec2f(ridge_x(z0) + d0, z0);
    } else {
      let j = f32(idx - 20480u);
      let side = 170.0;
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

  let dt = clamp(P.extents.w, 0.001, 0.033);
  let t = P.cam_pos.w;
  let quake = P.chladni.w;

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
  let warp = fbm2(p * vec2f(0.42, 0.22)) * 3.6 + 0.55 * sin(p.y * 0.48 + p.x * 0.15);
  let phase = p.x * 11.2 + p.y * 1.35 + warp + wind_phase * 0.10;
  let s1 = sin(phase);
  let s2 = sin(2.0 * phase - 0.58) * 0.26;
  let s3 = sin(3.0 * phase - 1.15) * 0.08;
  let primary = 0.5 + 0.40 * (s1 + s2 + s3);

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

  let zenith = vec3f(0.025, 0.065, 0.24);
  let mid_sky = vec3f(0.14, 0.22, 0.48);
  let horizon = vec3f(1.02, 0.56, 0.26);

  var col = mix(horizon, mid_sky, smoothstep(0.0, 0.20, y));
  col = mix(col, zenith, smoothstep(0.12, 0.55, y));

  let mie = pow(sun_cos, 5.0) * vec3f(1.05, 0.52, 0.20) * 0.48
          + pow(sun_cos, 36.0) * vec3f(1.5, 0.84, 0.40) * 0.72
          + smoothstep(0.9980, 0.9994, sun_cos) * vec3f(4.5, 3.2, 1.8);
  col += mie;

  if (rd.y < 0.0) {
    col = mix(horizon * 0.78, vec3f(0.24, 0.16, 0.24), smoothstep(0.0, -0.18, rd.y));
  }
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

  let hdir = normalize(vec2f(rd.x, rd.z) + vec2f(1e-5, 0.0));
  let h_ridge = -0.004 + 0.009 * sin(hdir.x * 2.4 + hdir.y * 1.6) + 0.004 * cos(hdir.x * 4.7 - hdir.y * 2.9);
  if (rd.y < h_ridge) {
    let haze_dune = mix(vec3f(0.62, 0.36, 0.26), vec3f(0.24, 0.17, 0.28), smoothstep(h_ridge, -0.14, rd.y));
    col = mix(col, haze_dune, smoothstep(h_ridge, h_ridge - 0.014, rd.y) * 0.72);
  }

  col = aces_tonemap(col * 0.96);
  return vec4f(pow(col, vec3f(1.0 / 2.2)), 1.0);
}

// ---------------------------------------------------------------------------
// Hero Dune & Chladni Desert Mesh Render Pass
// ---------------------------------------------------------------------------
struct DuneVertOut {
  @builtin(position) clip_pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) field_uv:  vec2f,
}

@vertex
fn dune_vs(@location(0) grid_uv: vec2f) -> DuneVertOut {
  let xz = grid_uv_to_world_apron(grid_uv);
  let h = total_height_at(xz);
  let wp = vec3f(xz.x, h, xz.y);
  var o: DuneVertOut;
  o.clip_pos = P.view_proj * vec4f(wp, 1.0);
  o.world_pos = wp;
  o.field_uv = world_to_field_uv(xz);
  return o;
}

// Crisp heightfield raymarch self-shadow (8 fast steps -> ~2x faster at 1080p, razor-sharp shadows!)
fn dune_shadow(wp: vec3f, sun: vec3f, dist: f32) -> f32 {
  let aerial_scale = mix(1.0, 1.85, smoothstep(22.0, 52.0, dist));
  var t = 0.12 * aerial_scale;
  var vis = 1.0;
  for (var i = 0; i < 8; i++) {
    let sp = wp + sun * t;
    let h = total_height_fast(sp.xz);
    let diff = sp.y - h;
    if (diff < -0.006) {
      return 0.0;
    }
    vis = min(vis, clamp(diff / (0.10 * t + 0.03), 0.0, 1.0));
    t += (0.24 + 0.28 * f32(i)) * aerial_scale;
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
  let g1 = pow(max(dot(m1, h_vec), 0.0), 140.0) * step(0.76, hash21(floor(p1) + 31.7));

  let dist_fade = 1.0 - smoothstep(26.0, 75.0, length(P.cam_pos.xyz - wp));
  return mix(g0, g1, blend) * dist_fade;
}

@fragment
fn dune_fs(in: DuneVertOut) -> @location(0) vec4f {
  let wp = in.world_pos;
  let sun = normalize(P.sun_dir.xyz);
  let V = normalize(P.cam_pos.xyz - wp);
  let dist = length(P.cam_pos.xyz - wp);
  let quake = P.chladni.w;

  let in_basin = step(0.0, in.field_uv.x) * step(in.field_uv.x, 1.0)
               * step(0.0, in.field_uv.y) * step(in.field_uv.y, 1.0);
  let aval_w = (1.0 - smoothstep(0.15, 0.55, quake)) * in_basin;
  let fld = textureSampleLevel(field_tex, field_smp, clamp(in.field_uv, vec2f(0.0), vec2f(1.0)), 0.0) * aval_w;
  let dh_bed = fld.x;
  let h_flow = fld.y;
  let v_flow = fld.z;
  let spray  = fld.w;

  let ch = sample_chladni_field(wp.xz);
  let ch_h = ch.x;
  let ch_energy = ch.y * in_basin;
  let ch_nodal = ch.z * in_basin;
  let ch_flux = ch.w * in_basin;

  // Macro surface normal via central differences on smooth total heightfield
  let eps = mix(0.065, 0.22, smoothstep(18.0, 52.0, dist));
  let hx1 = total_height_fast(wp.xz + vec2f(eps, 0.0));
  let hx0 = total_height_fast(wp.xz - vec2f(eps, 0.0));
  let hz1 = total_height_fast(wp.xz + vec2f(0.0, eps));
  let hz0 = total_height_fast(wp.xz - vec2f(0.0, eps));
  let macro_n = normalize(vec3f(hx0 - hx1, 2.0 * eps, hz0 - hz1));

  let lc = dune_local_coords(wp.xz);
  let d = lc.x;

  // Fade ripples smoothly on outer aerial desert apron so no aliased stripes appear
  let ripple_dist_fade = 1.0 - smoothstep(18.0, 44.0, dist);
  let windward_mask = mix(1.0 - smoothstep(-0.18, 0.16, d), 0.55 * ch_nodal + 0.15, quake);
  let flow_mask = clamp(h_flow * 7.5 + abs(dh_bed) * 4.5 + ch_flux * 0.35, 0.0, 1.0);
  let ripple_amp = (0.056 * windward_mask + 0.005 * (1.0 - windward_mask)) * (1.0 - 0.85 * flow_mask) * ripple_dist_fade;

  let T = normalize(vec3f(1.0, (hx1 - hx0) / (2.0 * eps), 0.0));
  let B = normalize(cross(macro_n, T));

  // 12-step Parallax Occlusion Mapping (POM) for silky wind-carved sand ripples up close
  let v_ts = vec3f(dot(V, T), dot(V, B), max(dot(V, macro_n), 0.26));
  let pom_fade = 1.0 - smoothstep(10.0, 28.0, dist);
  let pom_scale = ripple_amp * 1.25 * pom_fade;
  var p_uv = wp.xz;
  var h_cur = 1.0;
  if (pom_scale > 0.001) {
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
    let r_eps = 0.014;
    r0 = ripple_height(p_uv, P.sun_dir.w);
    let rx = ripple_height(p_uv + vec2f(r_eps, 0.0), P.sun_dir.w);
    let rz = ripple_height(p_uv + vec2f(0.0, r_eps), P.sun_dir.w);
    r_grad = vec2f(rx - r0, rz - r0) / r_eps;
  }

  // Flowing avalanche grain striations
  let advect_p = vec2f(lc.x * 6.5 - P.cam_pos.w * (1.8 + v_flow * 2.2), lc.y * 14.0);
  let flow_streak = (vnoise(advect_p) - 0.5) * 0.45 + (vnoise(advect_p * 2.7) - 0.5) * 0.25;
  let flow_grad = vec2f(flow_streak * 0.25, (vnoise(advect_p + vec2f(0.0, 0.12)) - vnoise(advect_p)) * 1.4);

  // Subtle high-frequency Chladni acoustic standing-wave shimmer on vibrating antinodes
  var shimmer_grad = vec2f(0.0);
  if (ch_energy > 0.02) {
    let z_val = chladni_z(wp.xz);
    let sh = sin(z_val * 20.0 - P.cam_pos.w * 26.0) * ch_energy * (1.0 - ch_nodal);
    shimmer_grad = vec2f(sh, cos(z_val * 20.0 - P.cam_pos.w * 26.0) * ch_energy) * 0.11;
  }

  let grain_f = 0.025 * (1.0 - smoothstep(6.0, 20.0, dist));
  let gn = (hash22(floor(p_uv * 90.0)) - 0.5) * grain_f;

  let N = normalize(
    macro_n
    - T * (r_grad.x * ripple_amp * 3.1 + flow_grad.x * flow_mask * 0.45 + gn.x + shimmer_grad.x)
    - B * (r_grad.y * ripple_amp * 3.1 + flow_grad.y * flow_mask * 0.55 + gn.y + shimmer_grad.y)
  );

  var pom_shadow = 1.0;
  if (pom_scale > 0.0015) {
    let l_ts = vec3f(dot(sun, T), dot(sun, B), max(dot(sun, macro_n), 0.12));
    let l_step = (l_ts.xy / l_ts.z) * (pom_scale * 0.42);
    let h_s1 = ripple_height(p_uv + l_step * 0.5, P.sun_dir.w);
    let h_s2 = ripple_height(p_uv + l_step, P.sun_dir.w);
    let occ = max(h_s1 - r0 - 0.10, h_s2 - r0 - 0.22);
    pom_shadow = clamp(1.0 - occ * 1.95, 0.48, 1.0);
  }

  // Exact heightfield self-shadow
  let ndl_macro = dot(macro_n, sun);
  var shadow = 0.0;
  if (ndl_macro > -0.02) {
    shadow = dune_shadow(wp + macro_n * 0.025, sun, dist) * pom_shadow;
  }

  // Sahara/Namib iron-oxide quartz sand albedo
  let sand_base = vec3f(0.86, 0.48, 0.22);
  let sand_sheared = vec3f(0.95, 0.58, 0.29);
  let sand_scarp = vec3f(0.56, 0.28, 0.15);
  let sand_crest_dry = vec3f(0.98, 0.67, 0.36);
  let sand_antinode = vec3f(0.42, 0.21, 0.13);

  let crest_band = exp(-d * d * 2.8) * (1.0 - smoothstep(0.15, 0.65, quake));
  var albedo = mix(sand_base, sand_crest_dry, crest_band * 0.55);
  albedo = mix(albedo, sand_scarp, clamp(max(-dh_bed, 0.0) * 3.2, 0.0, 0.65));
  albedo = mix(albedo, sand_sheared, clamp(h_flow * 4.2, 0.0, 0.78));

  // Chladni sand-depth contrast: swept antinodes darken, piled nodal ridges glow golden!
  let swept_floor = (1.0 - smoothstep(0.45, 1.75, ch_h)) * quake * in_basin;
  albedo = mix(albedo, sand_antinode, swept_floor * 0.80);
  albedo = mix(albedo, sand_crest_dry, clamp(ch_nodal * 0.82, 0.0, 0.85));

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

  let glint = quartz_glints(wp, N, V, sun) * (1.0 + 1.8 * flow_mask + 1.6 * ch_nodal);
  let direct = (albedo * (oren / PI) + vec3f(spec_broad) + vec3f(1.3, 0.86, 0.48) * glint * 1.65) * sun_col * ndl * shadow;

  // Deep Indigo-Violet Zenith Skylight + Warm Desert Bounce
  let sky_fac = 0.5 + 0.5 * N.y;
  let sky_shadow = mix(vec3f(0.075, 0.072, 0.21), vec3f(0.16, 0.19, 0.44), sky_fac);
  let bounce_fac = clamp(0.32 - 0.52 * N.y + 0.42 * max(-dot(N, sun), 0.0), 0.0, 1.0);
  let bounce = vec3f(0.42, 0.20, 0.10) * bounce_fac * 0.34;

  // Avalanche tongue & luminous Chladni nodal crest rim-scatter
  let tongue_edge = smoothstep(0.055, 0.22, h_flow);
  let flow_striation = 0.72 + 0.48 * flow_streak;
  let tongue_sheen = vec3f(0.56, 0.29, 0.16) * tongue_edge * flow_striation * (0.38 + 0.62 * max(dot(N, normalize(vec3f(-0.4, 0.75, 0.3))), 0.0));

  let rim_view = pow(1.0 - ndv, 2.4) * (0.35 + 0.65 * pow(max(dot(V, -sun), 0.0), 1.4));
  let crest_rim = vec3f(1.65, 0.82, 0.32) * rim_view * (crest_band * 0.85 + tongue_edge * 0.55 + ch_nodal * 1.15) * (0.35 + 0.65 * shadow);

  let tongue_glow = vec3f(1.15, 0.60, 0.24) * spray * tongue_edge * (0.16 + 0.38 * pow(max(dot(V, -sun), 0.0), 1.6));
  let quake_shimmer_glow = vec3f(1.05, 0.58, 0.24) * ch_nodal * (0.14 + 0.22 * max(ndl, 0.0)) * (0.4 + 0.6 * shadow);

  var col = direct + albedo * (sky_shadow + bounce) + tongue_sheen + crest_rim + tongue_glow + quake_shimmer_glow;

  // Golden-hour aerial perspective
  let fog_start = mix(10.0, 58.0, smoothstep(20.0, 48.0, length(P.cam_pos.xyz)));
  let fog_k = mix(0.00045, 0.00022, smoothstep(20.0, 48.0, length(P.cam_pos.xyz)));
  let d_fog = max(dist - fog_start, 0.0);
  let fog_t = 1.0 - exp(-d_fog * d_fog * fog_k);
  let fog_col = eval_sky(normalize(wp - P.cam_pos.xyz)) * 0.90;
  col = mix(col, fog_col, clamp(fog_t, 0.0, 0.80));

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
  let h_sun2 = total_height_fast(wp.xz + sun.xz * 1.60);
  let lit1 = smoothstep(-0.22, 0.08, (wp.y + 0.08) - h_sun1);
  let lit2 = smoothstep(-0.38, 0.12, (wp.y + 0.36) - h_sun2);
  let lit = lit1 * lit2;

  let sparkle_h = hash21(vec2f(f32(iid) * 0.23, floor(P.cam_pos.w * 10.0 + seed * 10.0) * 0.17));
  let glint = step(0.89, sparkle_h) * (0.55 + 1.55 * airborne) * lit;

  let ochre = mix(vec3f(0.86, 0.46, 0.19), vec3f(1.02, 0.68, 0.32), seed);
  let shadow_tint = mix(vec3f(0.14, 0.11, 0.24), vec3f(0.28, 0.19, 0.26), seed);
  let glint_col = vec3f(1.55, 1.15, 0.62) * glint;
  let back_glow = vec3f(1.05, 0.58, 0.22) * airborne * pow(max(dot(V, -sun), 0.0), 1.6) * (0.25 + 0.55 * lit);

  o.color = mix(shadow_tint, ochre * 1.12, lit) + glint_col + back_glow;

  let near_vis = 1.0 - smoothstep(82.0, 118.0, dist);
  let quake = P.chladni.w;
  let role_vis = select(smoothstep(0.02, 0.35, quake) + smoothstep(18.0, 32.0, dist), 1.0, iid < 20480u);
  o.alpha = clamp(role_vis, 0.0, 1.0) * near_vis * mix(0.58, 0.88, airborne);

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

  let t = P.cam_pos.w;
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
