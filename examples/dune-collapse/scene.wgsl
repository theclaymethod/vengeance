// Dune Collapse — Hyperrealistic WebGPU Sahara/Namib Golden-Hour Renderer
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
  extents:    vec4f, // x = grid_half_x, y = grid_half_z, z = dpr, w = pixel_scale
}

@group(0) @binding(1) var<uniform> P: Params;
@group(0) @binding(2) var field_tex_out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var field_tex: texture_2d<f32>;
@group(0) @binding(4) var field_smp: sampler;

// ---------------------------------------------------------------------------
// Analytic Sahara / Namib Razor-Crested Dune Geometry
// ---------------------------------------------------------------------------
// Sinuous S-curve ridge sweeping from foreground-left (z=+8) through center (z=+2) to mid-right (z=-10)
fn ridge_x(z: f32) -> f32 {
  return -0.22 * z + 1.45 * sin(0.19 * z + 0.15) + 0.35 * sin(0.41 * z - 0.5);
}

fn ridge_dx_dz(z: f32) -> f32 {
  return -0.22 + 1.45 * 0.19 * cos(0.19 * z + 0.15) + 0.35 * 0.41 * cos(0.41 * z - 0.5);
}

fn crest_height(z: f32) -> f32 {
  // Smooth rising crest toward the background so foreground NEVER occludes the midground avalanche
  return 6.0 - 0.08 * z + 0.72 * cos(0.14 * z + 0.6) + 0.22 * sin(0.32 * z);
}

// Signed distance perpendicular to the sinuous ridge (>0 on leeward slip face, <0 on windward)
fn dune_local_coords(xz: vec2f) -> vec2f {
  let rx = ridge_x(xz.y);
  let dx = xz.x - rx;
  let slope = ridge_dx_dz(xz.y);
  let inv_len = inverseSqrt(1.0 + slope * slope);
  // Perpendicular distance to crest & arc-like along-ridge coordinate
  return vec2f(dx * inv_len, xz.y);
}

fn base_dune_height(xz: vec2f) -> f32 {
  let lc = dune_local_coords(xz);
  let d = lc.x;
  let h0 = crest_height(xz.y);

  // Sharp knife-edge crest (tiny 0.035 m fillet so specular catches a razor rim)
  let sharp_pos = 0.5 * (d + sqrt(d * d + 0.0014));
  let sharp_neg = 0.5 * (-d + sqrt(d * d + 0.0014));

  // Leeward slip face: tan(33.5 deg) = 0.662, transitioning smoothly into desert floor apron
  let lee_drop = 0.662 * sharp_pos - 0.0155 * sharp_pos * sharp_pos / (1.0 + 0.065 * sharp_pos);

  // Windward flank: gentle convex ~15 deg slope with broad undulating belly
  let wind_drop = 0.265 * sharp_neg + 0.011 * sharp_neg * sharp_neg / (1.0 + 0.045 * sharp_neg);

  // Subtle macro-scale sand-sheet undulation far from crest
  let macro_wave = 0.14 * sin(xz.x * 0.27 + xz.y * 0.19) * smoothstep(2.0, 10.0, abs(d));

  return max(h0 - lee_drop - wind_drop + macro_wave, -2.5);
}

// Map world xz to [0,1]x[0,1] field texture UV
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
// Compute Pass: Bake 2,400 B INT8 Neural Avalanche Field into 160x160 Grid
// ---------------------------------------------------------------------------
@compute @workgroup_size(8, 8, 1)
fn update_field(@builtin(global_invocation_id) gid: vec3u) {
  let dims = textureDimensions(field_tex_out);
  if (gid.x >= dims.x || gid.y >= dims.y) { return; }

  let uv = (vec2f(gid.xy) + 0.5) / vec2f(dims);
  let xz = field_uv_to_world(uv);
  let lc = dune_local_coords(xz);
  let d = lc.x; // perpendicular distance from crest (+ = slip face)

  var dh_total = 0.0;
  var hf_total = 0.0;
  var vf_total = 0.0;
  var sp_total = 0.0;

  // Slip-face neural domain: u in [0, 1] covers d in [-0.35 m, 11.65 m]
  let u = (d + 0.35) / 12.0;

  for (var i = 0u; i < 3u; i++) {
    let st = P.steps[i];
    let z_c = st.x;
    let tau = st.y;
    let str = st.z;
    let heal = st.w; // 1 = fresh, 0 = fully wind-healed
    if (str <= 0.01 || tau <= 0.0 || heal <= 0.01) { continue; }

    let v = (xz.y - z_c) / 6.0;
    let f = eval_dune_field(u, v, min(tau, 1.0), str);

    // Organic teardrop/fan granular spreading envelope (prevents any rectangular UV box edge)
    let half_w = 0.24 + 0.44 * pow(clamp(u, 0.0, 1.0), 0.72);
    let lobe_env = exp(-pow(v / half_w, 2.0) * 1.45) * (1.0 - smoothstep(0.72, 0.96, u));

    // Crisp boot footstep crater right on the ridge crest (d ~ -0.05..0.40 m)
    let dv = (xz.y - z_c);
    let du_boot = d - 0.06;
    let boot_r2 = (du_boot * du_boot) / 0.14 + (dv * dv) / 0.22;
    let boot_indent = -0.32 * str * exp(-boot_r2) * smoothstep(0.0, 0.03, tau);
    let boot_rim = 0.11 * str * exp(-pow(sqrt(boot_r2) - 1.15, 2.0) * 3.8) * smoothstep(0.0, 0.03, tau);

    // Wind healing gradually fills the scarp and fades active flow
    let flow_fade = smoothstep(1.0, 0.72, tau) * heal;
    dh_total += (f.dh_bed * 1.95 * lobe_env + boot_indent + boot_rim) * heal;
    hf_total += f.h_flow * 2.45 * lobe_env * flow_fade;
    vf_total = max(vf_total, f.v_flow * lobe_env * flow_fade);
    sp_total += f.spray * lobe_env * flow_fade;
  }

  textureStore(field_tex_out, vec2i(gid.xy), vec4f(dh_total, hf_total, vf_total, sp_total));
}

// ---------------------------------------------------------------------------
// Procedural Hash, Noise, Aeolian Sand Ripples & Quartz Micro-Glints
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

// Asymmetric wind-carved Sahara sand ripples (returns height in [0, 1])
fn ripple_height(p: vec2f, wind_phase: f32) -> f32 {
  // Organic meandering & bifurcating aeolian sand ripples
  let warp = fbm2(p * vec2f(0.42, 0.22)) * 3.6 + 0.55 * sin(p.y * 0.48 + p.x * 0.15);
  let phase = p.x * 11.2 + p.y * 1.35 + warp + wind_phase * 0.10;
  let s1 = sin(phase);
  let s2 = sin(2.0 * phase - 0.58) * 0.26;
  let s3 = sin(3.0 * phase - 1.15) * 0.08;
  let primary = 0.5 + 0.40 * (s1 + s2 + s3);

  // Subtle macro-patch modulation so ripples vary naturally in amplitude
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

  // Rich golden-hour Namib/Sahara sky: deep cobalt-indigo upper sky -> warm apricot-gold horizon
  let zenith = vec3f(0.025, 0.065, 0.24);
  let mid_sky = vec3f(0.14, 0.22, 0.48);
  let horizon = vec3f(1.02, 0.56, 0.26);

  var col = mix(horizon, mid_sky, smoothstep(0.0, 0.20, y));
  col = mix(col, zenith, smoothstep(0.12, 0.55, y));

  // Warm golden Mie glow toward the low sun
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

  // Smooth atmospheric Sahara desert horizon haze (zero hard seam)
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
// Hero Dune Mesh Render Pass (Vertex-Displaced + POM Ripples + Quartz Glints)
// ---------------------------------------------------------------------------
struct DuneVertOut {
  @builtin(position) clip_pos: vec4f,
  @location(0) world_pos: vec3f,
  @location(1) field_uv:  vec2f,
}

@vertex
fn dune_vs(@location(0) grid_uv: vec2f) -> DuneVertOut {
  let xz = field_uv_to_world(grid_uv);
  let base_h = base_dune_height(xz);
  let fld = textureSampleLevel(field_tex, field_smp, grid_uv, 0.0);
  let h = base_h + fld.x + fld.y;

  let wp = vec3f(xz.x, h, xz.y);
  var o: DuneVertOut;
  o.clip_pos = P.view_proj * vec4f(wp, 1.0);
  o.world_pos = wp;
  o.field_uv = grid_uv;
  return o;
}

fn total_height_at(xz: vec2f) -> f32 {
  let uv = world_to_field_uv(xz);
  let fld = textureSampleLevel(field_tex, field_smp, uv, 0.0);
  return base_dune_height(xz) + fld.x + fld.y;
}

// Crisp heightfield raymarch self-shadow (casts true razor-sharp crest & tongue shadow)
fn dune_shadow(wp: vec3f, sun: vec3f) -> f32 {
  var t = 0.08;
  var vis = 1.0;
  for (var i = 0; i < 14; i++) {
    let sp = wp + sun * t;
    let h = total_height_at(sp.xz);
    let diff = sp.y - h;
    if (diff < -0.005) {
      return 0.0;
    }
    vis = min(vis, clamp(diff / (0.10 * t + 0.025), 0.0, 1.0));
    t += 0.14 + 0.12 * f32(i);
  }
  return smoothstep(0.0, 1.0, vis);
}

// Band-limited sparkling quartz micro-glints (fwidth-clamped, zero aliasing)
fn quartz_glints(wp: vec3f, n: vec3f, v: vec3f, l: vec3f) -> f32 {
  let fw = max(length(fwidth(wp.xz)), 0.0025);
  // Pick a stable octave that matches screen pixel footprint
  let cell_scale = clamp(0.45 / fw, 18.0, 95.0);
  let octave = floor(log2(cell_scale));
  let f0 = exp2(octave);
  let f1 = f0 * 2.0;
  let blend = fract(log2(cell_scale));

  let h_vec = normalize(l + v);
  // Project onto local tangent plane
  let p0 = wp.xz * f0;
  let p1 = wp.xz * f1;

  let r0 = hash22(floor(p0));
  let r1 = hash22(floor(p1));

  // Random micro-facet normal perturbation around macro normal
  let t1 = normalize(cross(vec3f(0.0, 0.0, 1.0), n));
  let t2 = cross(n, t1);

  let m0 = normalize(n + t1 * ((r0.x - 0.5) * 0.55) + t2 * ((r0.y - 0.5) * 0.55));
  let m1 = normalize(n + t1 * ((r1.x - 0.5) * 0.55) + t2 * ((r1.y - 0.5) * 0.55));

  let g0 = pow(max(dot(m0, h_vec), 0.0), 140.0) * step(0.76, hash21(floor(p0) + 17.3));
  let g1 = pow(max(dot(m1, h_vec), 0.0), 140.0) * step(0.76, hash21(floor(p1) + 31.7));

  let dist_fade = 1.0 - smoothstep(14.0, 32.0, length(P.cam_pos.xyz - wp));
  return mix(g0, g1, blend) * dist_fade;
}

@fragment
fn dune_fs(in: DuneVertOut) -> @location(0) vec4f {
  let wp = in.world_pos;
  let sun = normalize(P.sun_dir.xyz);
  let V = normalize(P.cam_pos.xyz - wp);
  let dist = length(P.cam_pos.xyz - wp);

  // Sample neural avalanche residual field
  let fld = textureSampleLevel(field_tex, field_smp, in.field_uv, 0.0);
  let dh_bed = fld.x;
  let h_flow = fld.y;
  let v_flow = fld.z;
  let spray  = fld.w;

  // Macro surface normal via high-precision central differences on total heightfield
  let eps = 0.055;
  let hx1 = total_height_at(wp.xz + vec2f(eps, 0.0));
  let hx0 = total_height_at(wp.xz - vec2f(eps, 0.0));
  let hz1 = total_height_at(wp.xz + vec2f(0.0, eps));
  let hz0 = total_height_at(wp.xz - vec2f(0.0, eps));
  let macro_n = normalize(vec3f(hx0 - hx1, 2.0 * eps, hz0 - hz1));

  // Local ridge coordinate: d < 0 windward flank, d > 0 leeward slip face
  let lc = dune_local_coords(wp.xz);
  let d = lc.x;

  // Windward ripple mask: crisp ripples on windward flank, silky smooth on slip face,
  // and completely sheared smooth where avalanche tongue flows!
  let windward_mask = 1.0 - smoothstep(-0.18, 0.16, d);
  let flow_mask = clamp(h_flow * 7.5 + abs(dh_bed) * 4.5, 0.0, 1.0);
  let ripple_amp = (0.056 * windward_mask + 0.005 * (1.0 - windward_mask)) * (1.0 - 0.92 * flow_mask);

  // Tangent basis aligned with wind direction
  let T = normalize(vec3f(1.0, (hx1 - hx0) / (2.0 * eps), 0.0));
  let B = normalize(cross(macro_n, T));

  // 12-step Parallax Occlusion Mapping (POM) for silky, artifact-free wind-carved sand ripples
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

  // Ripple normal & POM self-shadowing
  let r_eps = 0.014;
  let r0 = ripple_height(p_uv, P.sun_dir.w);
  let rx = ripple_height(p_uv + vec2f(r_eps, 0.0), P.sun_dir.w);
  let rz = ripple_height(p_uv + vec2f(0.0, r_eps), P.sun_dir.w);
  let r_grad = vec2f(rx - r0, rz - r0) / r_eps;

  // Flowing avalanche grain striations (advected down-slope by neural v_flow!)
  let advect_p = vec2f(lc.x * 6.5 - P.cam_pos.w * (1.8 + v_flow * 2.2), lc.y * 14.0);
  let flow_streak = (vnoise(advect_p) - 0.5) * 0.45 + (vnoise(advect_p * 2.7) - 0.5) * 0.25;
  let flow_grad = vec2f(flow_streak * 0.25, (vnoise(advect_p + vec2f(0.0, 0.12)) - vnoise(advect_p)) * 1.4);

  // Fine sand grain micro-normal (band-limited)
  let grain_f = 0.025 * (1.0 - smoothstep(6.0, 18.0, dist));
  let gn = (hash22(floor(p_uv * 90.0)) - 0.5) * grain_f;

  let N = normalize(
    macro_n
    - T * (r_grad.x * ripple_amp * 3.1 + flow_grad.x * flow_mask * 0.45 + gn.x)
    - B * (r_grad.y * ripple_amp * 3.1 + flow_grad.y * flow_mask * 0.55 + gn.y)
  );

  // POM ripple micro-shadow toward the low sun
  var pom_shadow = 1.0;
  if (pom_scale > 0.0015) {
    let l_ts = vec3f(dot(sun, T), dot(sun, B), max(dot(sun, macro_n), 0.12));
    let l_step = (l_ts.xy / l_ts.z) * (pom_scale * 0.42);
    let h_s1 = ripple_height(p_uv + l_step * 0.5, P.sun_dir.w);
    let h_s2 = ripple_height(p_uv + l_step, P.sun_dir.w);
    let occ = max(h_s1 - r0 - 0.10, h_s2 - r0 - 0.22);
    pom_shadow = clamp(1.0 - occ * 1.95, 0.48, 1.0);
  }

  // Exact heightfield self-shadow (knife-edge crest casts deep violet shadow on slip face)
  let ndl_macro = dot(macro_n, sun);
  var shadow = 0.0;
  if (ndl_macro > -0.02) {
    shadow = dune_shadow(wp + macro_n * 0.02, sun) * pom_shadow;
  }

  // Sahara/Namib iron-oxide quartz sand albedo:
  // Warm golden-terracotta sunlit sand; freshly sheared avalanche tongue reveals
  // rich satin burnt-ochre & luminous cascading grain texture!
  let sand_base = vec3f(0.86, 0.48, 0.22);
  let sand_sheared = vec3f(0.95, 0.58, 0.29);
  let sand_scarp = vec3f(0.56, 0.28, 0.15);
  let sand_crest_dry = vec3f(0.96, 0.63, 0.34);
  let crest_band = exp(-d * d * 2.8);
  var albedo = mix(sand_base, sand_crest_dry, crest_band * 0.55);
  // Darken excavated scarp trough slightly, brighten active flowing sand tongue
  albedo = mix(albedo, sand_scarp, clamp(max(-dh_bed, 0.0) * 3.2, 0.0, 0.65));
  albedo = mix(albedo, sand_sheared, clamp(h_flow * 4.2, 0.0, 0.78));
  // Subtle ripple trough darkening (ambient occlusion in ripple valleys)
  let ripple_ao = mix(1.0, 0.78 + 0.22 * r0, windward_mask * (1.0 - flow_mask));
  albedo *= ripple_ao;

  // Explicit PBR Lighting: Oren-Nayar-like rough diffuse + GGX dielectric specular + Quartz glints
  let ndl = max(dot(N, sun), 0.0);
  let ndv = max(dot(N, V), 0.001);
  let H = normalize(sun + V);
  let ndh = max(dot(N, H), 0.0);
  let vdh = max(dot(V, H), 0.0);

  // Golden-hour sunlight (rich warm amber)
  let sun_col = vec3f(3.65, 1.85, 0.76);

  // Oren-Nayar retro-reflection boost for dry granular sand
  let rough = mix(0.74, 0.50, flow_mask);
  let sigma2 = rough * rough;
  let A_on = 1.0 - 0.5 * sigma2 / (sigma2 + 0.33);
  let B_on = 0.45 * sigma2 / (sigma2 + 0.09);
  let sin_a = sqrt(max(0.0, 1.0 - min(ndl, ndv) * min(ndl, ndv)));
  let tan_b = sqrt(max(0.0, 1.0 - max(ndl, ndv) * max(ndl, ndv))) / max(max(ndl, ndv), 0.05);
  let oren = A_on + B_on * max(0.0, dot(normalize(V - N * ndv), normalize(sun - N * ndl))) * sin_a * tan_b;

  // GGX broad sand sheen (dielectric F0 = 0.04)
  let a2 = rough * rough * rough * rough;
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let D_ggx = a2 / (3.14159 * denom * denom);
  let F_schlick = 0.04 + 0.96 * pow(1.0 - vdh, 5.0);
  let spec_broad = D_ggx * F_schlick * 0.28 / max(ndv + ndl, 0.08);

  // Band-limited sparkling quartz micro-glints
  let glint = quartz_glints(wp, N, V, sun) * (1.0 + 1.8 * flow_mask);
  let direct = (albedo * (oren / 3.14159) + vec3f(spec_broad) + vec3f(1.3, 0.86, 0.48) * glint * 1.65) * sun_col * ndl * shadow;

  // Shadowed Slip Face: Deep Indigo-Violet Zenith Skylight + Warm Desert Basin Bounce!
  let sky_fac = 0.5 + 0.5 * N.y;
  let sky_shadow = mix(vec3f(0.075, 0.072, 0.21), vec3f(0.16, 0.19, 0.44), sky_fac);
  // Warm golden bounce light reflected up from the sunlit valley floor onto the shadowed slip face
  let bounce_fac = clamp(0.32 - 0.52 * N.y + 0.42 * max(-dot(N, sun), 0.0), 0.0, 1.0);
  let bounce = vec3f(0.42, 0.20, 0.10) * bounce_fac * 0.34;

  // Sculpted cascading avalanche tongue shading:
  // Raised flowing sand lobe shows silky granular flow contrast + grazing golden rim
  let tongue_edge = smoothstep(0.055, 0.22, h_flow);
  let flow_striation = 0.72 + 0.48 * flow_streak;
  let tongue_sheen = vec3f(0.56, 0.29, 0.16) * tongue_edge * flow_striation * (0.38 + 0.62 * max(dot(N, normalize(vec3f(-0.4, 0.75, 0.3))), 0.0));

  // Translucent golden rim-scatter right along the razor crest & raised avalanche tongue
  let rim_view = pow(1.0 - ndv, 2.6) * pow(max(dot(V, -sun), 0.0), 1.6);
  let crest_rim = vec3f(1.65, 0.78, 0.28) * rim_view * (crest_band * 0.85 + tongue_edge * 0.55) * (0.35 + 0.65 * shadow);

  // Subtle backlit saltation haze hugging the active avalanche tongue
  let tongue_glow = vec3f(1.15, 0.60, 0.24) * spray * tongue_edge * (0.16 + 0.38 * pow(max(dot(V, -sun), 0.0), 1.6));

  var col = direct + albedo * (sky_shadow + bounce) + tongue_sheen + crest_rim + tongue_glow;

  // Golden-hour aerial perspective (subtle warm haze only on far flanks)
  let fog_t = 1.0 - exp(-max(dist - 10.0, 0.0) * max(dist - 10.0, 0.0) * 0.00045);
  let fog_col = eval_sky(normalize(wp - P.cam_pos.xyz)) * 0.90;
  col = mix(col, fog_col, clamp(fog_t, 0.0, 0.72));

  col = aces_tonemap(col * 1.02);
  return vec4f(pow(col, vec3f(1.0 / 2.2)), 1.0);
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
  let is_crest_wisp = iid < 600u;

  var wp = vec3f(0.0);
  var size_x = 0.02;
  var size_y = 0.02;
  var alpha = 0.0;
  var warm = 1.0;

  if (is_crest_wisp) {
    // Silky backlit wind-sheared sand streamers lifting off the razor crest
    let life = fract(h1 + t * (0.38 + 0.24 * h2));
    let z0 = (h3 * 2.0 - 1.0) * 15.0;
    let rx = ridge_x(z0);
    let x = rx - 0.08 + life * (2.4 + 1.6 * h4);
    let z = z0 + life * (0.45 + 0.35 * (h2 - 0.5));
    let h_base = base_dune_height(vec2f(rx, z0));
    let y = h_base + 0.02 + life * (0.22 + 0.22 * h4) - life * life * 0.48;
    wp = vec3f(x, y, z);
    // Elongated fine wind-streaked sand veil, never blobby circles
    let is_fine = h4 > 0.4;
    size_x = select(mix(0.08, 0.24, life), 0.022, is_fine);
    size_y = select(mix(0.025, 0.065, life), 0.012, is_fine);
    alpha = sin(life * 3.14159) * select(0.075, 0.34, is_fine);
    warm = select(1.0, 1.45, is_fine);
  } else {
    // Avalanche-driven saltating grain-spray plumes emitted from active neural spray field!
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
        let h_surf = base_dune_height(xz_emit) + fld.x + fld.y;
        let vx = 1.25 + fld.z * 0.72 + 0.55 * h2;
        let vz = 0.35 + 0.40 * (h4 - 0.5);
        let vy = 0.50 + 0.85 * clamp(spray_amt, 0.0, 1.5) * h3;
        let dt_p = life * 0.90;
        wp = vec3f(
          xz_emit.x + vx * dt_p,
          h_surf + 0.03 + vy * dt_p - 0.74 * dt_p * dt_p,
          xz_emit.y + vz * dt_p,
        );
        // 70% crisp sparkling quartz grains, 30% silky sunlit sand-mist veil
        let is_grain = h2 > 0.30;
        size_x = select(mix(0.12, 0.36, life), mix(0.014, 0.028, h3), is_grain);
        size_y = select(mix(0.06, 0.16, life), mix(0.010, 0.020, h3), is_grain);
        let fade = sin(life * 3.14159) * smoothstep(1.05, 0.68, tau) * heal;
        alpha = fade * clamp(spray_amt * 1.1, 0.0, 1.0) * select(0.11, 0.68, is_grain);
        warm = select(0.95, 1.55, is_grain);
      }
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
