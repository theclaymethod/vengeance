// Zero-ray Material-Conditioned Neural Light Transport shader (WebGPU only, 0 WebGL).
// Exact feature encoding and vec4f weight layout match train.py lockstep.

struct Uniforms {
    view_proj : mat4x4f,
    eye       : vec4f, // xyz, unused
    sun_dir   : vec4f, // xyz normalized toward sun, unused
    floor_mat : vec4f, // rgb linear albedo, roughness
    wall_mat  : vec4f, // rgb linear albedo, roughness
    // mode: 0=direct_only, 1=concat, 2=film, 3=indirect_only_film, 4=indirect_only_concat
    // flags.y = show_tone (1.0), flags.z = golden_hour (0..1)
    flags     : vec4f,
}

struct VSOut {
    @builtin(position) clip : vec4f,
    @location(0) p    : vec3f,
    @location(1) n    : vec3f,
    @location(2) tag  : f32,
}

@group(0) @binding(0) var<uniform> u : Uniforms;
@group(0) @binding(1) var<uniform> w : array<vec4f, 2269>;

const PI : f32 = 3.14159265359;

// Room geometry constants matching scene_def.py
const ROOM_X_MAX : f32 = 2.2;
const WALL_THICK : f32 = 0.16;
const WIN_Y_MIN  : f32 = -1.05;
const WIN_Y_MAX  : f32 =  1.05;
const WIN_Z_MIN  : f32 =  0.20;
const WIN_Z_MAX  : f32 =  2.40;
const ROOM_Z_MAX : f32 =  2.80;

const STATUE_XY  : vec2f = vec2f(-0.18, 0.46);
const SPHERE_C   : vec3f = vec3f(-0.18, 0.46, 1.38);
const SPHERE_R   : f32   = 0.33;
const TORUS_C    : vec3f = vec3f(-0.18, 0.46, 1.40);
const TORUS_MR   : f32   = 0.54;
const TORUS_mr   : f32   = 0.105;

const SUN_COLOR  : vec3f = vec3f(1.0, 0.93, 0.82);
const SUN_ENERGY : f32   = 6.2;
const SKY_COLOR  : vec3f = vec3f(0.48, 0.60, 0.82);
const SKY_STR    : f32   = 0.36;

@vertex
fn vs_main(
    @location(0) pos : vec3f,
    @location(1) nrm : vec3f,
    @location(2) attr : vec3f, // (tag, u, v)
) -> VSOut {
    var out : VSOut;
    out.clip = u.view_proj * vec4f(pos, 1.0);
    out.p = pos;
    out.n = nrm;
    out.tag = attr.x;
    return out;
}

fn silu(x : vec4f) -> vec4f {
    // Hardware exp2 is ~1 cycle on Apple Silicon; exact match to x / (1 + exp(-x)).
    return x / (vec4f(1.0) + exp2(clamp(-x, vec4f(-16.0), vec4f(16.0)) * 1.44269504));
}

fn block(idx : u32, x : vec4f) -> vec4f {
    return w[idx] * x.x + w[idx + 1u] * x.y + w[idx + 2u] * x.z + w[idx + 3u] * x.w;
}

fn encode_spatial(p : vec3f, n_raw : vec3f, tag : f32, sdir : vec3f) -> array<vec4f, 8> {
    let n = normalize(n_raw);
    let pn = vec3f(p.x / 2.2, (p.y + 0.2) / 2.4, (p.z - 1.4) / 1.4);
    let win_c = vec3f(ROOM_X_MAX, 0.5 * (WIN_Y_MIN + WIN_Y_MAX), 0.5 * (WIN_Z_MIN + WIN_Z_MAX));
    let d_statue = length(p - SPHERE_C) / 3.0;
    let d_win = length(p - win_c) / 5.0;
    let t_hit = win_c.z / max(sdir.z, 0.1);
    let spot = vec3f(win_c.x - sdir.x * t_hit, win_c.y - sdir.y * t_hit, 0.0);
    let dv = p - spot;
    let d_spot = length(dv);
    let to_spot = -dv / max(d_spot, 1e-4);
    let ndotl = dot(n, sdir);
    let ndot_spot = dot(n, to_spot);
    let down = max(0.0, -n.z);
    let h_inv = clamp(1.0 - p.z / ROOM_Z_MAX, 0.0, 1.0);
    let t_norm = tag / 4.0;
    return array<vec4f, 8>(
        vec4f(pn, d_statue),
        vec4f(n, ndotl),
        vec4f(sdir, t_norm),
        vec4f(sin(PI * pn), d_win),
        vec4f(cos(PI * pn), d_spot / 5.0),
        vec4f(sin(2.0 * PI * pn), ndot_spot),
        vec4f(cos(2.0 * PI * pn), down),
        vec4f(to_spot, h_inv),
    );
}

// Both models pack biases first, followed by one matrix row per output vec4.
// Keep four-block sums grouped as in the original exports.
alias Layer = array<vec4f, 14>;

fn project(x: Layer, width: u32, offset: u32, rows: u32, i: u32) -> vec4f {
    let b = offset + rows + i * width * 4u;
    var z = w[offset + i];
    z += block(b, x[0]) + block(b+4, x[1]) + block(b+8, x[2]) + block(b+12, x[3]);
    z += block(b+16, x[4]) + block(b+20, x[5]) + block(b+24, x[6]) + block(b+28, x[7]);
    if width >= 12 {
        z += block(b+32, x[8]) + block(b+36, x[9]) + block(b+40, x[10]) + block(b+44, x[11]);
        if width == 14 { z += block(b+48, x[12]) + block(b+52, x[13]); }
    } else if width == 10 {
        z += block(b+32, x[8]) + block(b+36, x[9]);
    }
    return z;
}

fn hidden(x: Layer, width: u32, offset: u32, rows: u32) -> Layer {
    var y: Layer;
    for (var i = 0u; i < rows; i++) {
        y[i] = silu(project(x, width, offset, rows, i));
    }
    return y;
}

fn indirect(s: array<vec4f, 8>, concat: bool) -> vec3f {
    // Concat includes material inputs. FiLM folds material into the weights on CPU.
    var x: Layer;
    for (var i = 0u; i < 8u; i++) { x[i] = s[i]; }
    if concat {
        let r = u.floor_mat.w;
        x[8] = u.floor_mat;
        x[9] = vec4f(u.wall_mat.rgb, r * r);
    }
    let width = select(8u, 10u, concat);
    let rows = select(12u, 14u, concat);
    let second = rows * (1u + width * 4u);
    let stride = rows * (1u + rows * 4u);
    let h1 = hidden(x, width, 0, rows);
    let h2 = hidden(h1, rows, second, rows);
    let h3 = hidden(h2, rows, second + stride, rows);
    return max(project(h3, rows, second + 2u * stride, 1, 0).xyz, vec3f(0));
}

// --- Zero-ray closed-form analytical direct shadow helpers ---

fn sphere_occ(p : vec3f, sdir : vec3f, c : vec3f, r : f32) -> f32 {
    let cp = c - p;
    let t = dot(cp, sdir);
    if (t <= 0.015) { return 1.0; }
    let d = length(cp - sdir * t);
    let pen = 0.011 * t + 0.008;
    return smoothstep(r - pen, r + pen, d);
}

fn cyl_z_occ(p : vec3f, sdir : vec3f, cx : f32, cy : f32, z0 : f32, z1 : f32, r : f32) -> f32 {
    // Check 2D ray intersection in XY plus vertical span check
    let o = p.xy - vec2f(cx, cy);
    let d = sdir.xy;
    let a = dot(d, d);
    if (a < 1e-6) {
        if (length(o) < r && p.z < z1) { return 0.0; }
        return 1.0;
    }
    let b = dot(o, d);
    let c = dot(o, o) - r * r;
    let disc = b * b - a * c;
    if (disc < 0.0) {
        // Soft penumbra from closest approach distance
        let t_near = max(0.02, -b / a);
        let q = p + sdir * t_near;
        if (q.z < z0 - 0.03 || q.z > z1 + 0.03) { return 1.0; }
        let dist = length(q.xy - vec2f(cx, cy));
        let pen = 0.012 * t_near + 0.008;
        return smoothstep(r - pen, r + pen, dist);
    }
    let sd = sqrt(disc);
    let t0 = (-b - sd) / a;
    let t1 = (-b + sd) / a;
    let t_hi = max(t0, t1);
    if (t_hi <= 0.02) { return 1.0; }
    let t_lo = max(0.02, min(t0, t1));
    let za = p.z + sdir.z * t_lo;
    let zb = p.z + sdir.z * t_hi;
    let zmin = min(za, zb);
    let zmax = max(za, zb);
    if (zmax < z0 || zmin > z1) { return 1.0; }
    let mid_t = 0.5 * (t_lo + t_hi);
    let q = p + sdir * mid_t;
    let pen = 0.012 * mid_t + 0.006;
    let top_fade = smoothstep(z1 + pen, z1 - pen, zmin);
    let bot_fade = smoothstep(z0 - pen, z0 + pen, zmax);
    let rad = length(q.xy - vec2f(cx, cy));
    let r_fade = smoothstep(r - pen, r + pen, rad);
    return max(r_fade, max(1.0 - top_fade, 1.0 - bot_fade));
}

fn torus_rot_point(u_ang : f32) -> vec3f {
    // Matches Blender Euler((26 deg, 0, -22 deg), "XYZ")
    let cx = TORUS_MR * cos(u_ang);
    let cy = TORUS_MR * sin(u_ang);
    // Rot X (+26 deg)
    let rx = 26.0 * PI / 180.0;
    let rz = -22.0 * PI / 180.0;
    let x1 = cx;
    let y1 = cy * cos(rx);
    let z1 = cy * sin(rx);
    // Rot Z (-22 deg)
    let x2 = x1 * cos(rz) - y1 * sin(rz);
    let y2 = x1 * sin(rz) + y1 * cos(rz);
    return TORUS_C + vec3f(x2, y2, z1);
}

fn window_mask(p : vec3f, sdir : vec3f) -> f32 {
    if (sdir.x <= 0.001) { return 0.0; }
    // Allow exterior/jamb faces inside/beyond window opening cleanly
    if (p.x >= ROOM_X_MAX + WALL_THICK - 0.005) { return 1.0; }
    var vis = 1.0;
    // Inner plane X = ROOM_X_MAX
    if (p.x < ROOM_X_MAX - 0.002) {
        let t0 = (ROOM_X_MAX - p.x) / sdir.x;
        let q0 = p + sdir * t0;
        let pen = 0.011 * t0 + 0.008;
        let sy = min(smoothstep(WIN_Y_MIN - pen, WIN_Y_MIN + pen, q0.y),
                     smoothstep(WIN_Y_MAX + pen, WIN_Y_MAX - pen, q0.y));
        let sz = min(smoothstep(WIN_Z_MIN - pen, WIN_Z_MIN + pen, q0.z),
                     smoothstep(WIN_Z_MAX + pen, WIN_Z_MAX - pen, q0.z));
        vis *= sy * sz;
    }
    // Outer plane X = ROOM_X_MAX + WALL_THICK
    let t1 = (ROOM_X_MAX + WALL_THICK - p.x) / sdir.x;
    let q1 = p + sdir * t1;
    let pen1 = 0.011 * t1 + 0.008;
    let sy1 = min(smoothstep(WIN_Y_MIN - pen1, WIN_Y_MIN + pen1, q1.y),
                  smoothstep(WIN_Y_MAX + pen1, WIN_Y_MAX - pen1, q1.y));
    let sz1 = min(smoothstep(WIN_Z_MIN - pen1, WIN_Z_MIN + pen1, q1.z),
                  smoothstep(WIN_Z_MAX + pen1, WIN_Z_MAX - pen1, q1.z));
    vis *= sy1 * sz1;
    return vis;
}

fn direct_sun_shadow(p : vec3f, n : vec3f, sdir : vec3f) -> f32 {
    if (dot(n, sdir) <= 0.0) { return 0.0; }
    let ps = p + n * 0.004;
    var vis = window_mask(ps, sdir);
    if (vis < 0.001) { return 0.0; }
    // Plinth cylinders
    vis *= cyl_z_occ(ps, sdir, STATUE_XY.x, STATUE_XY.y, 0.0, 0.14, 0.54);
    vis *= cyl_z_occ(ps, sdir, STATUE_XY.x, STATUE_XY.y, 0.14, 0.50, 0.40);
    // Tapered stem (4 spheres on desktop, 2 on mobile)
    vis *= sphere_occ(ps, sdir, vec3f(STATUE_XY.x, STATUE_XY.y, 0.65), 0.115);
    vis *= sphere_occ(ps, sdir, vec3f(STATUE_XY.x, STATUE_XY.y, 1.00), 0.095);
    if (u.flags.w < 0.5) {
        vis *= sphere_occ(ps, sdir, vec3f(STATUE_XY.x, STATUE_XY.y, 0.78), 0.106);
        vis *= sphere_occ(ps, sdir, vec3f(STATUE_XY.x, STATUE_XY.y, 1.10), 0.088);
    }
    // Central sphere
    vis *= sphere_occ(ps, sdir, SPHERE_C, SPHERE_R);
    // Tilted torus ring (16 spheres on desktop, 6 on mobile)
    let torusN = select(16u, 6u, u.flags.w > 0.5);
    let torusR = select(TORUS_mr * 1.03, TORUS_mr * 1.15, u.flags.w > 0.5);
    let angStep = (2.0 * PI) / f32(torusN);
    for (var i = 0u; i < torusN; i++) {
        vis *= sphere_occ(ps, sdir, torus_rot_point(f32(i) * angStep), torusR);
    }
    return vis;
}

fn rect_sky_factor(p : vec3f, n : vec3f, center : vec3f, face_n : vec3f, area : f32) -> f32 {
    let dv = center - p;
    let d2 = max(dot(dv, dv), 0.15);
    let d = sqrt(d2);
    let l = dv / d;
    let c1 = max(0.0, dot(n, l));
    let c2 = max(0.0, dot(face_n, -l));
    // Smooth finite-aperture form factor approximation
    return (area * c1 * c2) / (PI * d2 + area * 0.85);
}

fn direct_sky_irr(p : vec3f, n : vec3f, sky_col : vec3f) -> vec3f {
    // Open right window (facing -X into room) + open front wall (facing +Y into room)
    // Pure closed-form geometry form factor calibrated to Cycles sky-only DiffDir.
    let f_win = rect_sky_factor(p, n, vec3f(2.2, 0.0, 1.3), vec3f(-1.0, 0.0, 0.0), 4.62);
    let f_front = rect_sky_factor(p, n, vec3f(0.0, -2.6, 1.4), vec3f(0.0, 1.0, 0.0), 12.32);
    let f = clamp(0.2566 * f_win + 0.9776 * f_front + 0.0366, 0.0, 1.0);
    return sky_col * (SKY_STR * f);
}

fn ggx_spec(n : vec3f, v : vec3f, l : vec3f, rough : f32) -> f32 {
    let ndl = max(dot(n, l), 0.0);
    let ndv = max(dot(n, v), 1e-4);
    if (ndl <= 0.0) { return 0.0; }
    let h = normalize(v + l);
    let ndh = max(dot(n, h), 0.0);
    let vdh = max(dot(v, h), 0.0);
    let a = max(rough * rough, 0.008);
    let a2 = a * a;
    let denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let D = a2 / (PI * denom * denom);
    let k = (rough + 1.0);
    let g_k = (k * k) * 0.125;
    let G = (ndl / (ndl * (1.0 - g_k) + g_k)) * (ndv / (ndv * (1.0 - g_k) + g_k));
    let F = 0.04 + 0.96 * pow(1.0 - vdh, 5.0);
    return min((D * G * F) / max(4.0 * ndl * ndv, 1e-4), 12.0) * ndl;
}

fn surface_albedo(tag : f32) -> vec3f {
    if (tag < 0.5) { return u.floor_mat.rgb; }
    if (tag < 1.5) { return u.wall_mat.rgb; }
    if (tag < 2.5) { return vec3f(0.90, 0.89, 0.87); } // ceiling
    if (tag < 3.5) { return vec3f(0.91, 0.90, 0.88); } // statue
    return vec3f(0.87, 0.86, 0.84); // plinth & window wall
}

fn surface_roughness(tag : f32) -> f32 {
    if (tag < 0.5) { return u.floor_mat.w; }
    if (tag < 1.5) { return 0.78; }
    if (tag < 2.5) { return 0.85; }
    if (tag < 3.5) { return 0.72; }
    return 0.80;
}

fn tonemap_aces(x : vec3f) -> vec3f {
    let c = max(x, vec3f(0.0)) * 0.92;
    return clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

fn linear_to_srgb(c : vec3f) -> vec3f {
    let x = clamp(c, vec3f(0.0), vec3f(1.0));
    let lo = 12.92 * x;
    let hi = 1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055;
    return select(hi, lo, x <= vec3f(0.0031308));
}

@group(1) @binding(0) var gi_tex : texture_2d<f32>;
@group(1) @binding(1) var gi_samp : sampler;

@fragment
fn fs_gi(s : VSOut) -> @location(0) vec4f {
    let n = normalize(s.n);
    let sdir = normalize(u.sun_dir.xyz);
    let mode = i32(round(u.flags.x));
    let golden = clamp(u.flags.z, 0.0, 1.0);
    var e_ind = vec3f(0.0);
    if (mode >= 1 && mode <= 4) {
        e_ind = indirect(encode_spatial(s.p, n, s.tag, sdir), mode == 1 || mode == 4);
        if (golden > 0.0) {
            e_ind *= mix(vec3f(1.0), vec3f(1.08, 0.92, 0.78), golden);
        }
    }
    return vec4f(e_ind, 1.0);
}

@fragment
fn fs_main_mobile(s : VSOut) -> @location(0) vec4f {
    let n = normalize(s.n);
    let v = normalize(u.eye.xyz - s.p);
    let sdir = normalize(u.sun_dir.xyz);
    let albedo = surface_albedo(s.tag);
    let rough = surface_roughness(s.tag);

    let mode = i32(round(u.flags.x));
    let golden = clamp(u.flags.z, 0.0, 1.0);
    let sun_col = mix(SUN_COLOR, vec3f(1.0, 0.72, 0.36), golden);
    let sky_col = mix(SKY_COLOR, vec3f(0.28, 0.64, 0.76), golden);
    let uv = s.clip.xy / vec2f(max(u.eye.w, 1.0), max(u.sun_dir.w, 1.0));
    var e_ind = vec3f(0.0);
    if (mode >= 1 && mode <= 4) {
        e_ind = textureSampleLevel(gi_tex, gi_samp, uv, 0.0).rgb;
    }

    if (mode == 3 || mode == 4) {
        let out_c = select(e_ind, linear_to_srgb(tonemap_aces(e_ind)), u.flags.y > 0.5);
        return vec4f(out_c, 1.0);
    }

    let shadow = select(direct_sun_shadow(s.p, n, sdir), 0.0, s.tag > 1.5 && s.tag < 2.5);
    let ndl = max(0.0, dot(n, sdir));
    let ndv = max(0.0, dot(n, v));
    let sun_diff_irr = sun_col * (SUN_ENERGY / PI) * ndl * shadow;
    let sky_irr = direct_sky_irr(s.p, n, sky_col);

    let fresnel_d = 0.04 + 0.96 * pow(1.0 - ndv, 5.0) * (1.0 - rough * 0.65);
    var lin = albedo * (1.0 - fresnel_d * 0.85) * (sun_diff_irr + sky_irr + e_ind);

    let spec = ggx_spec(n, v, sdir, rough);
    lin += sun_col * SUN_ENERGY * spec * shadow;

    let smooth_w = clamp(1.0 - rough, 0.0, 1.0);
    let f_env = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    let env_col = mix(sky_col * SKY_STR * 0.38, e_ind * 0.65 + sky_col * SKY_STR * 0.25, f32(mode > 0));
    lin += env_col * f_env * mix(0.18, 0.95, smooth_w * smooth_w);

    let out_col = linear_to_srgb(tonemap_aces(lin));
    return vec4f(out_col, 1.0);
}

@fragment
fn fs_main(s : VSOut) -> @location(0) vec4f {
    let n = normalize(s.n);
    let v = normalize(u.eye.xyz - s.p);
    let sdir = normalize(u.sun_dir.xyz);
    let albedo = surface_albedo(s.tag);
    let rough = surface_roughness(s.tag);

    let mode = i32(round(u.flags.x));
    let golden = clamp(u.flags.z, 0.0, 1.0);
    let sun_col = mix(SUN_COLOR, vec3f(1.0, 0.72, 0.36), golden);
    let sky_col = mix(SKY_COLOR, vec3f(0.28, 0.64, 0.76), golden);
    var e_ind = vec3f(0.0);
    if (mode >= 1 && mode <= 4) {
        e_ind = indirect(encode_spatial(s.p, n, s.tag, sdir), mode == 1 || mode == 4);
        if (golden > 0.0) {
            e_ind *= mix(vec3f(1.0), vec3f(1.08, 0.92, 0.78), golden);
        }
    }

    if (mode == 3 || mode == 4) {
        // Raw indirect irradiance visualization
        let out_c = select(e_ind, linear_to_srgb(tonemap_aces(e_ind)), u.flags.y > 0.5);
        return vec4f(out_c, 1.0);
    }

    let shadow = select(direct_sun_shadow(s.p, n, sdir), 0.0, s.tag > 1.5 && s.tag < 2.5);
    let ndl = max(0.0, dot(n, sdir));
    let ndv = max(0.0, dot(n, v));
    let sun_diff_irr = sun_col * (SUN_ENERGY / PI) * ndl * shadow;
    let sky_irr = direct_sky_irr(s.p, n, sky_col);

    // Principled BSDF dielectric Fresnel energy conservation (Specular IOR 0.5 -> F0 = 0.04)
    let fresnel_d = 0.04 + 0.96 * pow(1.0 - ndv, 5.0) * (1.0 - rough * 0.65);
    var lin = albedo * (1.0 - fresnel_d * 0.85) * (sun_diff_irr + sky_irr + e_ind);

    // Direct sun GGX specular highlight (responds live to floor_roughness!)
    let spec = ggx_spec(n, v, sdir, rough);
    lin += sun_col * SUN_ENERGY * spec * shadow;

    // Gentle glossy Fresnel reflection on dielectric surfaces (0 rays)
    let smooth_w = clamp(1.0 - rough, 0.0, 1.0);
    let f_env = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    let env_col = mix(sky_col * SKY_STR * 0.38, e_ind * 0.65 + sky_col * SKY_STR * 0.25, f32(mode > 0));
    lin += env_col * f_env * mix(0.18, 0.95, smooth_w * smooth_w);

    let out_col = linear_to_srgb(tonemap_aces(lin));
    return vec4f(out_col, 1.0);
}
