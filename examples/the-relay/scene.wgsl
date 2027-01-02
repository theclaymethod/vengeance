// Pure WebGPU cinema shader suite for THE RELAY — Blood 0.0.30 WASM Animation Player
// Right-handed Z-up world coordinates, metres, WebGPU [0, 1] clip depth.
// Pipeline:
//   0. Relic INT8 (3,848 B) compute LUT bake for Mars dust-bounce & crevice AO
//   1. 2048x2048 depth32float shadow map (3x3 PCF soft shadows)
//   2. rgba16float HDR scene (Mars sky + ridge mountains + regolith + instanced 20B/u16 hero meshes + decals + dust)
//   3. Half/quarter-res pre-tonemap HDR bloom + anamorphic streak + red halation
//   4. AgX cinema tone mapping + AnamorphicHero (shot_profiles.blood) lens/grade/grain composite

struct FrameUniforms {
    view: mat4x4<f32>,
    proj: mat4x4<f32>,
    view_proj: mat4x4<f32>,
    light_vp: mat4x4<f32>,
    cam_pos_focal: vec4<f32>,   // xyz = eye, w = focal_mm
    sun_dir_night: vec4<f32>,   // xyz = normalized sun dir, w = night
    env_params: vec4<f32>,      // x = clear, y = gain, z = route_m, w = power
    cut_info: vec4<f32>,        // x = cut_id, y = cut_start, z = cut_end, w = is_end_card
    lens_info: vec4<f32>,       // x = focus_m, y = fstop, z = anam, w = frame_t
    wheel_pos_0: vec4<f32>,     // xyz = L1 world pos, w = odo_tread[0]
    wheel_pos_1: vec4<f32>,     // xyz = L2 world pos, w = odo_tread[1]
    wheel_pos_2: vec4<f32>,     // xyz = L3 world pos, w = odo_tread[2]
    wheel_pos_3: vec4<f32>,     // xyz = R1 world pos, w = odo_tread[3]
    wheel_pos_4: vec4<f32>,     // xyz = R2 world pos, w = odo_tread[4]
    wheel_pos_5: vec4<f32>,     // xyz = R3 world pos, w = odo_tread[5]
    rover_info: vec4<f32>,      // xyz = rover center world pos, w = speed_kmh
    scene_flags: vec4<f32>,     // x = world_mode (0=mars, 1=earth, 2=orbit), y = wheel_vis, z = dust_time, w = odo_in_range
    cam_right: vec4<f32>,
    cam_up: vec4<f32>,
    cam_back: vec4<f32>,
    extra_params: vec4<f32>,    // x = shadow_enabled, y = relic_enabled, z = sun_az_norm, w = aspect
    rover_origin: vec4<f32>,    // xyz = R-04 local-to-world origin, w = r04_vis
    prev_view_proj: mat4x4<f32>, // camera one shutter interval away, for motion blur
    sky_vp: mat4x4<f32>,        // top-down depth map used for sky occlusion
    tail_l: vec4<f32>,          // xyz = world position, w = lamps on
    tail_r: vec4<f32>,
    refl_vp: mat4x4<f32>,       // wide camera at the helmet visor
};

// Contiguous per-object storage entry written in a single writeBuffer call per frame.
struct ObjectData {
    model: mat4x4<f32>,
    bmin: vec4<f32>,            // xyz = mesh local AABB min
    bsize: vec4<f32>,           // xyz = mesh local AABB size
    tint_emit: vec4<f32>,       // rgb = multiplier, w = emissive boost
    extra: vec4<f32>,           // y = is_rover, z = is_habitat, w = is_wheel
    prev_model: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> frame: FrameUniforms;
@group(0) @binding(1) var<storage, read> objects: array<ObjectData>;
@group(0) @binding(2) var shadow_tex: texture_depth_2d;
@group(0) @binding(3) var shadow_samp: sampler_comparison;
@group(0) @binding(4) var decal_tex: texture_2d<f32>;
@group(0) @binding(5) var linear_samp: sampler;
@group(0) @binding(6) var relic_lut: texture_3d<f32>;
@group(0) @binding(7) var sky_tex: texture_depth_2d;
@group(0) @binding(8) var detail_tex: texture_2d_array<f32>;
@group(0) @binding(9) var aniso_samp: sampler;
@group(0) @binding(10) var refl_tex: texture_2d<f32>;
@group(0) @binding(11) var screen_tex: texture_2d<f32>;
@group(0) @binding(12) var track_tex: texture_2d<f32>;
@group(0) @binding(13) var<uniform> track_info: vec4<f32>; // xy = grid min world XY, z = invSpan, w = cell (m)

// Push/uniform draw index selecting into the contiguous `objects` storage buffer.
struct DrawIndex {
    base: u32,
    pad0: u32,
    pad1: u32,
    pad2: u32,
};
@group(1) @binding(0) var<uniform> draw_idx: DrawIndex;

// ---------- Helpers ----------

fn hash21(p: vec2<f32>) -> f32 {
    var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

fn noise2(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash21(i);
    let b = hash21(i + vec2<f32>(1.0, 0.0));
    let c = hash21(i + vec2<f32>(0.0, 1.0));
    let d = hash21(i + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm(p: vec2<f32>) -> f32 {
    var v = 0.0;
    var a = 0.5;
    var q = p;
    let rot = mat2x2<f32>(0.80, -0.60, 0.60, 0.80);
    for (var i = 0; i < 5; i++) {
        v += a * noise2(q);
        q = rot * q * 2.03 + vec2<f32>(17.1, 31.7);
        a *= 0.5;
    }
    return v;
}

fn srgb_to_linear(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow(max((c + 0.055) / 1.055, vec3<f32>(0.0)), vec3<f32>(2.4));
    return select(hi, lo, c <= vec3<f32>(0.04045));
}

fn oct_decode(f: vec2<f32>) -> vec3<f32> {
    var n = vec3<f32>(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
    if (n.z < 0.0) {
        let t = -n.z;
        n.x += select(t, -t, n.x >= 0.0);
        n.y += select(t, -t, n.y >= 0.0);
    }
    return normalize(n);
}

fn orbit_sky(d: vec3<f32>, sun: vec3<f32>, mu: f32) -> vec3<f32> {
    let mars = frame.cut_info.x >= 16.0;
    let air = select(vec3<f32>(0.16, 0.42, 0.95), vec3<f32>(0.85, 0.36, 0.16), mars);
    let above = d.z + 0.035;
    let day = clamp(0.55 + 0.45 * dot(sun.xy, d.xy), 0.25, 1.0);
    var col = vec3<f32>(0.003, 0.004, 0.008);
    if (above > 0.0) {
        let sp = floor(d * 380.0);
        let sh = hash21(sp.xy + sp.z * 73.1);
        col += vec3<f32>(0.86, 0.90, 1.0) * smoothstep(0.9972, 0.9999, sh) * smoothstep(0.012, 0.07, above);
        col += air * (exp(-above * 130.0) * 1.15 + exp(-above * 24.0) * 0.16) * day;
        col += vec3<f32>(1.0, 0.94, 0.86) * pow(mu, 900.0) * 9.0;
        col += vec3<f32>(0.45, 0.65, 1.0) * pow(mu, 40.0) * 0.18;
    } else {
        // Flat-projected surface, faded to its mean toward the limb so it does not alias.
        let uv = d.xy / (0.07 - above) * 1.7;
        let far = smoothstep(0.0, -0.11, above);
        let broad = mix(0.5, fbm(uv * 0.9 + 3.1), far);
        let fine = mix(0.5, fbm(uv * 4.3 - 7.7 + broad * 2.0), far);
        var ground: vec3<f32>;
        if (mars) {
            ground = mix(vec3<f32>(0.075, 0.022, 0.010), vec3<f32>(0.34, 0.125, 0.052), smoothstep(0.3, 0.7, broad));
            ground *= 0.62 + 0.76 * fine;
        } else {
            let cloud = smoothstep(0.46, 0.78, broad * 0.5 + fine * 0.55);
            ground = mix(vec3<f32>(0.006, 0.024, 0.070), vec3<f32>(0.34, 0.39, 0.47), cloud * 0.85);
        }
        col = ground * day;
        col = mix(col, air * 0.75 * day, exp(above * 55.0) * 0.85);
    }
    return col;
}

// Orbit and Earth skies. Mars lives in mars.wgsl.
fn sample_sky(dir: vec3<f32>) -> vec3<f32> {
    let d = normalize(dir);
    let sun = normalize(frame.sun_dir_night.xyz);
    let night = frame.sun_dir_night.w;
    let mode = frame.scene_flags.x;
    let mu = max(dot(d, sun), 0.0);

    // Orbit / deep space (B / C shots): the planet hides the stars behind it.
    if (mode > 1.5) {
        return orbit_sky(d, sun, mu);
    }

    // Earth Starbase twilight (A shots)
    if (mode > 0.5) {
        let h = clamp(d.z, -0.1, 1.0);
        let zenith = mix(vec3<f32>(0.06, 0.11, 0.22), vec3<f32>(0.012, 0.022, 0.05), night);
        let horizon = mix(vec3<f32>(0.68, 0.42, 0.26), vec3<f32>(0.14, 0.12, 0.18), night);
        let t = pow(clamp(1.0 - max(h, 0.0), 0.0, 1.0), 2.4);
        var col = mix(zenith, horizon, t);
        col += vec3<f32>(1.0, 0.60, 0.30) * pow(mu, 10.0) * (0.48 - 0.25 * night);
        col += vec3<f32>(1.0, 0.92, 0.78) * pow(mu, 280.0) * 5.0;
        if (d.z < 0.0) {
            col = mix(col, vec3<f32>(0.016, 0.028, 0.045), clamp(-d.z * 8.0, 0.0, 1.0));
        }
        return col;
    }

    return vec3<f32>(0.0);
}

fn sample_env_refl(dir: vec3<f32>, rough: f32) -> vec3<f32> {
    return sample_sky(dir) * mix(0.85, 0.22, rough);
}

// Baked Relic INT8 dust bounce around the vehicle, as a multiplier near 1.
fn relic_bounce(world_pos: vec3<f32>) -> vec3<f32> {
    let rel = world_pos - frame.rover_info.xyz;
    let q = vec3<f32>(rel.x / 4.8 + 0.5, rel.y / 7.2 + 0.5, (rel.z + 0.651) / 2.4);
    if (frame.extra_params.y < 0.5 || any(q < vec3<f32>(0.0)) || any(q > vec3<f32>(1.0))) { return vec3<f32>(1.0); }
    let c = textureSampleLevel(relic_lut, linear_samp, q, 0.0).rgb / vec3<f32>(0.34, 0.24, 0.18);
    let edge = max(max(abs(q.x - 0.5), abs(q.y - 0.5)), q.z - 0.5);
    return mix(clamp(c, vec3<f32>(0.4), vec3<f32>(1.5)), vec3<f32>(1.0), smoothstep(0.34, 0.5, edge));
}

// ---------- Pass 1: Shadow Map Vertex Shader (20B quantized + octahedral verts) ----------

struct MeshIn {
    @location(0) pos_q: vec4<f32>,  // unorm16x4: xyz = normalized AABB pos, w = ao / 1.3
    @location(1) oct_n: vec2<f32>,  // snorm16x2: octahedral normal
    @location(2) col_r: vec4<f32>,  // unorm8x4: rgb = sRGB color, w = roughness
    @location(3) mat_p: vec4<u32>,  // uint8x4: x = metal (0..255), y = mat_class, z = emit_hint, w = flags
};

@vertex
fn vs_shadow(in: MeshIn, @builtin(instance_index) iid: u32) -> @builtin(position) vec4<f32> {
    let o = objects[draw_idx.base + iid];
    let local_pos = o.bmin.xyz + in.pos_q.xyz * o.bsize.xyz;
    let wp = o.model * vec4<f32>(local_pos, 1.0);
    return frame.light_vp * wp;
}

// ---------- Pass 2a: Full-screen atmospheric sky dome + mountain silhouettes ----------

struct SkyOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_sky(@builtin(vertex_index) vid: u32) -> SkyOut {
    var p = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -1.0),
        vec2<f32>(3.0, -1.0),
        vec2<f32>(-1.0, 3.0)
    );
    var out: SkyOut;
    out.pos = vec4<f32>(p[vid], 0.99999, 1.0);
    out.ndc = p[vid];
    return out;
}

fn sky_ray(ndc: vec2<f32>) -> vec3<f32> {
    let ray = vec2<f32>(ndc.x / max(frame.proj[0][0], 0.001), ndc.y / max(frame.proj[1][1], 0.001));
    return normalize(frame.cam_right.xyz * ray.x + frame.cam_up.xyz * ray.y - frame.cam_back.xyz);
}

@fragment
fn fs_sky(in: SkyOut) -> @location(0) vec4<f32> {
    if (frame.cut_info.w > 0.5) {
        return vec4<f32>(0.010, 0.010, 0.012, 1.0);
    }
    return vec4<f32>(sample_sky(sky_ray(in.ndc)), 1.0);
}

// ---------- Pass 2b: Coastal water (Earth cuts) ----------

struct TerrainOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
};

@vertex
fn vs_terrain(@location(0) grid_uv: vec2<f32>) -> TerrainOut {
    let s = grid_uv * 2.0 - 1.0;
    let warp = s * (0.24 + 0.76 * abs(s)) * 780.0;
    let anchor = select(
        vec2<f32>(frame.rover_info.x, frame.rover_info.y),
        vec2<f32>(frame.cam_pos_focal.x, frame.cam_pos_focal.y),
        frame.rover_info.x == 0.0 && frame.rover_info.y == 0.0
    );
    let world_xy = anchor + warp;
    let h = -0.25;
    let wp = vec3<f32>(world_xy, h);

    var out: TerrainOut;
    out.world_pos = wp;
    out.clip = frame.view_proj * vec4<f32>(wp, 1.0);
    return out;
}

@fragment
fn fs_terrain(in: TerrainOut) -> @location(0) vec4<f32> {
    if (frame.cut_info.w > 0.5) { discard; }
    let mode = frame.scene_flags.x;
    if (mode > 1.5) { discard; }

    let p = in.world_pos.xy;
    let dist = length(in.world_pos - frame.cam_pos_focal.xyz);
    var N = vec3<f32>(0.0, 0.0, 1.0);
    let V = normalize(frame.cam_pos_focal.xyz - in.world_pos);
    {
        let wave = sin(p.x * 0.45 + p.y * 1.1 + frame.scene_flags.z * 0.7) * 0.025;
        N = normalize(vec3<f32>(wave, wave * 1.4, 1.0));
        let R = reflect(-V, N);
        let fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
        let refl = sample_sky(R);
        let base = vec3<f32>(0.009, 0.024, 0.045);
        var col = mix(base, refl, fresnel * 0.85);
        let pad_d = length(p);
        col += vec3<f32>(1.0, 0.50, 0.20) * frame.env_params.w * exp(-pad_d * 0.009) * 0.5;
        let fog = 1.0 - exp(-dist * 0.0012);
        col = mix(col, sample_sky(normalize(vec3<f32>(in.world_pos.xy - frame.cam_pos_focal.xy, 10.0))), fog);
        return vec4<f32>(col, 1.0);
    }
}

// ---------- Pass 2c: Real THE RELAY Hero Meshes (Instanced 6 Wheels, PBR, Decals, PCF, Relic) ----------

struct MeshOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) world_nrm: vec3<f32>,
    @location(2) local_pos: vec3<f32>,
    @location(3) local_nrm: vec3<f32>,
    @location(4) albedo: vec3<f32>,
    @location(5) rma: vec3<f32>,          // roughness, metallic, ao
    @location(6) @interpolate(flat) mat_class: u32,
    @location(7) @interpolate(flat) emit_hint: f32,
    @location(8) @interpolate(flat) obj_flags: vec3<f32>, // is_rover, is_habitat, is_wheel
    @location(9) now: vec4<f32>,
    @location(10) before: vec4<f32>,
};

@vertex
fn vs_sky_depth(in: MeshIn, @builtin(instance_index) iid: u32) -> @builtin(position) vec4<f32> {
    let o = objects[draw_idx.base + iid];
    return frame.sky_vp * o.model * vec4<f32>(o.bmin.xyz + in.pos_q.xyz * o.bsize.xyz, 1.0);
}

@vertex
fn vs_mesh(in: MeshIn, @builtin(instance_index) iid: u32) -> MeshOut {
    let o = objects[draw_idx.base + iid];
    let local_pos = o.bmin.xyz + in.pos_q.xyz * o.bsize.xyz;
    let local_nrm = oct_decode(in.oct_n);
    let wp = o.model * vec4<f32>(local_pos, 1.0);
    let wn = normalize((o.model * vec4<f32>(local_nrm, 0.0)).xyz);

    var out: MeshOut;
    out.clip = frame.view_proj * wp;
    out.world_pos = wp.xyz;
    out.world_nrm = wn;
    out.local_pos = local_pos;
    out.local_nrm = local_nrm;
    out.albedo = srgb_to_linear(in.col_r.rgb) * o.tint_emit.rgb;
    out.rma = vec3<f32>(in.col_r.a, f32(in.mat_p.x) / 255.0, clamp(in.pos_q.w * 1.3, 0.25, 1.25));
    out.mat_class = in.mat_p.y;
    out.emit_hint = f32(in.mat_p.z) / 255.0;
    out.obj_flags = o.extra.yzw;
    out.now = out.clip;
    out.before = frame.prev_view_proj * o.prev_model * vec4<f32>(local_pos, 1.0);
    return out;
}

fn ggx_d(ndh: f32, rough: f32) -> f32 {
    let a = rough * rough;
    let a2 = a * a;
    let d = ndh * ndh * (a2 - 1.0) + 1.0;
    return a2 / max(3.14159265 * d * d, 0.0001);
}

fn smith_g(ndv: f32, ndl: f32, rough: f32) -> f32 {
    let r = rough + 1.0;
    let k = (r * r) / 8.0;
    let gv = ndv / max(ndv * (1.0 - k) + k, 0.0001);
    let gl = ndl / max(ndl * (1.0 - k) + k, 0.0001);
    return gv * gl;
}

struct CastMaterial {
    albedo: vec3<f32>,
    rough: f32,
    metal: f32,
    glow: vec3<f32>,
    bead: f32,
};

// Classes 10 and up come from the film's coats: temper steel, gold visor, crew and lamps.
fn cast_material(class_id: u32, base: vec3<f32>, lp: vec3<f32>, ln: vec3<f32>) -> CastMaterial {
    var m = CastMaterial(base, 0.5, 0.0, vec3<f32>(0.0), 0.0);
    switch class_id {
        case 10u: {
            let angle = atan2(lp.y, lp.x);
            let panel = noise2(vec2<f32>(angle * 7.0, lp.z * 0.6));
            let hair = noise2(vec2<f32>(angle * 420.0, lp.z * 3.0));
            let wave = lp.z + 0.20 * noise2(vec2<f32>(angle * 9.0, lp.z * 0.7));
            // Temper colours sit either side of each weld ring.
            let seam = abs(fract(wave / 1.83 - 0.06) - 0.5) * 1.83;
            let tint = 0.5 + 0.5 * cos(6.2831853 * (vec3<f32>(0.0, 0.33, 0.67) + seam * 3.1 + panel * 0.35));
            let heat = exp(-seam * 2.6);
            m.albedo = mix(vec3<f32>(0.42, 0.44, 0.47), mix(vec3<f32>(0.30, 0.25, 0.46), tint * vec3<f32>(0.62, 0.50, 0.66), 0.45), heat * 0.8) * (0.82 + 0.3 * panel) * (0.92 + 0.16 * hair);
            m.rough = 0.22 + 0.14 * panel + 0.06 * hair;
            m.metal = 0.92;
            // Braided weld bead on the seam.
            let bead = 1.0 - smoothstep(0.012, 0.022, seam);
            let braid = sin(angle * 520.0 + sin(seam * 900.0) * 1.4);
            m.albedo = mix(m.albedo, vec3<f32>(0.46, 0.38, 0.27) * (0.75 + 0.35 * braid), bead);
            m.rough = mix(m.rough, 0.42, bead);
            m.bead = bead * braid * 0.22 + (hair - 0.5) * 0.02;
        }
        case 12u: { m.albedo = vec3<f32>(0.9, 0.56, 0.23); m.rough = 0.06; m.metal = 1.0; }
        case 13u: { m.rough = 0.52; m.albedo = base * (0.88 + 0.24 * noise2(lp.xz * 900.0)); }
        case 14u: { m.rough = 0.16; }
        case 15u: {
            m.albedo = base * (0.5 + 1.8 * noise2(vec2<f32>(atan2(lp.z, lp.x) * 60.0, length(lp.xz) * 300.0)));
            m.rough = 0.08;
        }
        case 16u: { m.rough = 0.05; }
        case 17u: { m.rough = 0.65; }
        case 18u: { m.glow = base * 2.4; }
        default: {}
    }
    return m;
}

// Twilight band and the pad's lamps, stretched into the vertical streaks polished steel shows.
fn floodlit_env(R: vec3<f32>) -> vec3<f32> {
    let az = atan2(R.y, R.x);
    let up = R.z;
    var col = mix(vec3<f32>(0.40, 0.22, 0.16), vec3<f32>(0.08, 0.14, 0.30), smoothstep(-0.05, 0.45, up));
    col = mix(vec3<f32>(0.035, 0.028, 0.028), col, smoothstep(-0.35, -0.02, up));
    let low = exp(-(up + 0.12) * (up + 0.12) * 7.0);
    col += vec3<f32>(1.0, 0.46, 0.14) * pow(noise2(vec2<f32>(az * 17.0, up * 1.2)), 6.0) * low * 5.0;
    col += vec3<f32>(0.62, 0.78, 1.0) * pow(noise2(vec2<f32>(az * 29.0 + 13.0, up * 2.0)), 9.0) * low * 7.0;
    return col;
}

// Sample crisp procedural vector decals on rover doors (SPACEX / KESTREL 04), rear quarters (R 04), and tailgate
fn sample_rover_decal(lp: vec3<f32>, ln: vec3<f32>) -> vec4<f32> {
    var out = vec4<f32>(0.0);
    // +X Door panel (facing camera in D05, D06, D07): positioned slightly lower & left so X blade clears door handle!
    if (ln.x > 0.72 && lp.x > 11.43 && lp.x < 11.55 && lp.y >= -18.84 && lp.y <= -17.88 && lp.z >= 1.04 && lp.z <= 1.38) {
        let u = (lp.y - (-18.84)) / (-17.88 - (-18.84));
        let v = (1.38 - lp.z) / (1.38 - 1.04);
        return textureSampleLevel(decal_tex, linear_samp, vec2<f32>(u, v * 0.5), 0.0);
    }
    // -X Door panel (mirrored)
    if (ln.x < -0.72 && lp.x > 8.45 && lp.x < 8.57 && lp.y >= -18.84 && lp.y <= -17.88 && lp.z >= 1.04 && lp.z <= 1.38) {
        let u = (-17.88 - lp.y) / (-17.88 - (-18.84));
        let v = (1.38 - lp.z) / (1.38 - 1.04);
        return textureSampleLevel(decal_tex, linear_samp, vec2<f32>(u, v * 0.5), 0.0);
    }
    // +X Rear Quarter panel: || R 04
    if (ln.x > 0.72 && lp.x > 11.40 && lp.x < 11.56 && lp.y >= -15.86 && lp.y <= -15.16 && lp.z >= 1.52 && lp.z <= 1.68) {
        let u = (lp.y - (-15.86)) / (-15.16 - (-15.86));
        let v = (1.68 - lp.z) / (1.68 - 1.52);
        return textureSampleLevel(decal_tex, linear_samp, vec2<f32>(u * 0.5, 0.5 + v * 0.5), 0.0);
    }
    // -X Rear Quarter panel: || R 04
    if (ln.x < -0.72 && lp.x > 8.44 && lp.x < 8.60 && lp.y >= -15.86 && lp.y <= -15.16 && lp.z >= 1.52 && lp.z <= 1.68) {
        let u = (-15.16 - lp.y) / (-15.16 - (-15.86));
        let v = (1.68 - lp.z) / (1.68 - 1.52);
        return textureSampleLevel(decal_tex, linear_samp, vec2<f32>(u * 0.5, 0.5 + v * 0.5), 0.0);
    }
    // +Y Rear Tailgate: SPACEX + MARS / 04 (note: looking at +Y rear in D07, decreasing X goes LEFT -> RIGHT!)
    if (ln.y > 0.72 && lp.y > -14.00 && lp.y < -13.78 && lp.x >= 9.25 && lp.x <= 10.75 && lp.z >= 0.96 && lp.z <= 1.44) {
        let u = (10.75 - lp.x) / (10.75 - 9.25);
        let v = (1.44 - lp.z) / (1.44 - 0.96);
        return textureSampleLevel(decal_tex, linear_samp, vec2<f32>(0.5 + u * 0.5, 0.5 + v * 0.5), 0.0);
    }
    return out;
}

@fragment
fn fs_mesh(in: MeshOut) -> @location(0) vec4<f32> {
    if (frame.cut_info.w > 0.5) { discard; }

    var N = normalize(in.world_nrm);
    let V = normalize(frame.cam_pos_focal.xyz - in.world_pos);
    if (dot(N, V) < 0.0) { N = -N; }
    let L = normalize(frame.sun_dir_night.xyz);
    let H = normalize(L + V);

    var albedo = in.albedo;
    var rough = clamp(in.rma.x, 0.07, 0.96);
    var metal = clamp(in.rma.y, 0.0, 1.0);
    let ao = clamp(in.rma.z, 0.30, 1.25);
    var emissive = vec3<f32>(0.0);

    let is_rover = in.obj_flags.x > 0.5;
    let is_hab = in.obj_flags.y > 0.5;
    let is_wheel = in.obj_flags.z > 0.5;
    let mode = frame.scene_flags.x;

    // Screen-space footprints in uniform control flow for analytic pre-filtering of brushed steel.
    let brush_coord = select(in.local_pos.y, in.local_pos.x, abs(in.local_nrm.y) > 0.6);
    let fw_brush = length(vec2<f32>(dpdx(brush_coord), dpdy(brush_coord)));
    let fw_z = length(vec2<f32>(dpdx(in.local_pos.z), dpdy(in.local_pos.z)));

    // ---------- Material Overrides matching src/look.py ----------
    if (in.mat_class == 1u) {
        // Brushed stainless steel (analytically pre-filtered horizontal mill hairlines to prevent moiré)
        let keep_hi = (1.0 - smoothstep(0.28, 0.95, fw_brush * 3.8)) * (1.0 - smoothstep(0.28, 0.95, fw_z * 210.0));
        let keep_lo = (1.0 - smoothstep(0.28, 0.95, fw_brush * 1.1)) * (1.0 - smoothstep(0.28, 0.95, fw_z * 85.0));
        let hair = mix(0.5, noise2(vec2<f32>(brush_coord * 3.8, in.local_pos.z * 210.0)), keep_hi);
        let streak = mix(0.5, noise2(vec2<f32>(brush_coord * 1.1, in.local_pos.z * 85.0)), keep_lo);
        let micro = mix(hair, streak, 0.35);
        // Subtle lower-edge road dust spray (look.py brushed())
        let dust_spray = is_rover && in.local_pos.z < 1.08;
        let low_d = select(0.0, clamp((1.08 - in.local_pos.z) / 0.55, 0.0, 1.0) * (0.35 + 0.65 * noise2(in.local_pos.yz * 4.5)), dust_spray);
        let steel_base = mix(vec3<f32>(0.48, 0.49, 0.51), vec3<f32>(0.64, 0.65, 0.68), micro);
        albedo = mix(steel_base, vec3<f32>(0.24, 0.16, 0.11), low_d * 0.46);
        rough = clamp(0.24 + (0.5 - micro) * 0.05 + low_d * 0.24 + (1.0 - keep_hi) * 0.032, 0.18, 0.58);
        metal = mix(0.84, 0.30, low_d * 0.60);
        let b = (hair - 0.5) * 0.012 * keep_hi;
        N = normalize(N + vec3<f32>(0.0, 0.0, b));
    } else if (in.mat_class == 2u || is_wheel) {
        // Wheel grouser drum: clean dark anodized gunmetal-charcoal (no leopard spots on hubs!)
        let rad = length(in.local_pos.yz);
        let on_tread = smoothstep(0.56, 0.64, rad);
        let crown = smoothstep(0.625, 0.649, rad);
        let fine_grain = noise2(in.local_pos.yz * 110.0 + in.local_pos.x * 75.0);
        let radial_brush = noise2(vec2<f32>(rad * 90.0, atan2(in.local_pos.z, in.local_pos.y) * 14.0));
        if (in.mat_class == 8u) {
            // Clean machined stainless wheel hub ring
            albedo = mix(vec3<f32>(0.24, 0.25, 0.27), vec3<f32>(0.42, 0.43, 0.46), radial_brush);
            rough = 0.28 + fine_grain * 0.06;
            metal = 0.84;
        } else if (in.mat_class == 3u) {
            albedo = vec3<f32>(0.022, 0.024, 0.028);
            rough = 0.58;
            metal = 0.16;
        } else {
            // Dark anodized drum & grousers matching ref_1688.png / ref_1792.png!
            let gunmetal = mix(vec3<f32>(0.028, 0.032, 0.038), vec3<f32>(0.18, 0.195, 0.21), crown * (0.45 + 0.55 * fine_grain));
            let tread_dust = on_tread * (1.0 - crown) * (1.0 - clamp(ao, 0.0, 1.0)) * 0.42;
            albedo = mix(gunmetal, vec3<f32>(0.28, 0.19, 0.12), tread_dust);
            rough = clamp(0.46 - crown * 0.16 + fine_grain * 0.08 + tread_dust * 0.28, 0.24, 0.82);
            metal = mix(0.68, 0.18, tread_dust);
        }
    } else if (in.mat_class == 3u) {
        // Matte dark carbon / wheel arch flares / gaskets with faint dusty scuffs
        let scuff = noise2(in.local_pos.yz * 12.0 + in.local_pos.x * 7.0);
        let flare_dust = select(0.0, smoothstep(0.95, 0.55, in.local_pos.z) * 0.14 * scuff, is_rover);
        albedo = mix(vec3<f32>(0.020, 0.022, 0.026), vec3<f32>(0.20, 0.14, 0.10), flare_dust);
        rough = 0.58 + flare_dust * 0.3;
        metal = 0.16;
    } else if (in.mat_class == 4u) {
        // Tinted laminated cab glass
        albedo = vec3<f32>(0.022, 0.034, 0.044);
        rough = 0.09;
        metal = 0.55;
    } else if (in.mat_class == 5u) {
        // Rear red LED tail-lights (triggers HDR bloom + red emulsion halation!)
        albedo = vec3<f32>(0.85, 0.05, 0.02);
        emissive = vec3<f32>(5.2, 0.22, 0.08);
        rough = 0.20;
    } else if (in.mat_class == 6u) {
        // Rear amber marker LEDs
        albedo = vec3<f32>(0.95, 0.32, 0.04);
        emissive = vec3<f32>(3.8, 0.95, 0.12);
        rough = 0.22;
    } else if (in.mat_class == 7u) {
        // Habitat warm porch tungsten glow
        emissive = vec3<f32>(2.8, 1.35, 0.42) * in.emit_hint;
    }

    if (in.mat_class >= 10u) {
        let cast_s = cast_material(in.mat_class, in.albedo, in.local_pos, in.local_nrm);
        albedo = cast_s.albedo;
        rough = cast_s.rough;
        metal = cast_s.metal;
        emissive = cast_s.glow;
        N = normalize(N + vec3<f32>(0.0, 0.0, cast_s.bead));
    }

    // ---------- Crisp Rover Vector Decals (SPACEX / KESTREL 04 / R 04) ----------
    if (is_rover && in.mat_class == 1u) {
        let dec = sample_rover_decal(in.local_pos, in.local_nrm);
        if (dec.a > 0.01) {
            let ink_col = vec3<f32>(0.018, 0.019, 0.022);
            albedo = mix(albedo, ink_col, dec.a * 0.94);
            rough = mix(rough, 0.62, dec.a);
            metal = mix(metal, 0.08, dec.a);
        }
    }

    // Procedural front LED lightbar & rear continuous red tailbar (matching D05 & D07!)
    if (is_rover) {
        // Rear continuous red lightbar across tailgate top edge
        if (in.local_nrm.y > 0.5 && in.local_pos.y > -13.94 && in.local_pos.z > 1.56 && in.local_pos.z < 1.65 && abs(in.local_pos.x - 10.0) < 1.48) {
            emissive = max(emissive, vec3<f32>(5.8, 0.26, 0.08));
        }
        // Subtle door handle LED white dot (seen sharply in D06!)
        if (in.local_pos.x > 11.49 && abs(in.local_pos.y - (-17.88)) < 0.025 && abs(in.local_pos.z - 1.405) < 0.015) {
            emissive = max(emissive, vec3<f32>(3.4, 3.8, 4.2));
        }
        // Front cool-white DRL lightbar (seen sharply in D05!)
        if (in.local_nrm.y < -0.5 && in.local_pos.y < -20.60 && in.local_pos.z > 1.24 && in.local_pos.z < 1.32 && abs(in.local_pos.x - 10.0) < 1.45) {
            emissive = max(emissive, vec3<f32>(4.2, 4.4, 4.8));
        }
    }

    let ndl = max(dot(N, L), 0.0);
    let ndv = max(dot(N, V), 0.001);
    let ndh = max(dot(N, H), 0.0);
    let hdv = max(dot(H, V), 0.0);

    let f0 = mix(vec3<f32>(0.04), albedo, metal);
    let F = f0 + (1.0 - f0) * pow(1.0 - hdv, 5.0);
    let D = ggx_d(ndh, rough);
    let G = smith_g(ndv, ndl, rough);
    let spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);
    let kd = (1.0 - F) * (1.0 - metal);

    let sun_col = select(vec3<f32>(2.9, 2.5, 2.2), vec3<f32>(3.8, 3.6, 3.4), mode > 1.5) * (1.0 - 0.50 * frame.sun_dir_night.w);

    var col = (kd * albedo / 3.14159265 + spec) * sun_col * ndl;

    if (in.mat_class == 10u) {
        // The booster's polished skin mirrors the floodlit pad around it.
        let W = normalize(N + vec3<f32>(noise2(in.local_pos.yz * 1.7) - 0.5, noise2(in.local_pos.xz * 1.7) - 0.5, 0.0) * 0.07);
        col += floodlit_env(reflect(-V, W)) * mix(vec3<f32>(0.04), albedo, metal) * 0.42;
    }
    if (mode > 1.5) {
        // Planet-shine: a broad soft key from below the camera, so hulls read against space.
        let key = normalize(V + vec3<f32>(0.0, 0.0, -0.7));
        col += (albedo * (1.0 - metal) * 0.55 + mix(vec3<f32>(0.04), albedo, metal) * 0.42) * vec3<f32>(0.62, 0.74, 1.0) * pow(max(dot(N, key), 0.0), 1.5) * ao;
    }

    // Neutralized sky reflection for stainless steel, glass, and machined rims
    let R = reflect(-V, N);
    let env_refl = sample_env_refl(R, rough);
    let F_env = f0 + (max(vec3<f32>(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    let refl_gain = select(1.05, 0.92, in.mat_class == 1u);
    col += env_refl * F_env * ao * refl_gain;

    // Hemisphere diffuse ambient + Relic INT8 Mars dust-bounce & crevice AO
    let sky_amb = select(vec3<f32>(0.44, 0.34, 0.28), vec3<f32>(0.18, 0.24, 0.34), mode > 0.5);
    let ground_amb = select(vec3<f32>(0.30, 0.20, 0.14), vec3<f32>(0.08, 0.07, 0.06), mode > 0.5);
    let hemi = mix(ground_amb, sky_amb, N.z * 0.5 + 0.5);
    col += albedo * (1.0 - metal) * hemi * ao;

    // Habitat warm porch light
    if (is_hab) {
        let porch = vec3<f32>(1.39, -17.23, 2.78);
        let lp = porch - in.world_pos;
        let ld2 = dot(lp, lp);
        if (ld2 < 120.0) {
            col += vec3<f32>(1.0, 0.58, 0.24) * (12.0 / (ld2 + 2.0)) * max(dot(N, normalize(lp)), 0.0);
        }
    }

    if (abs(frame.cut_info.x - 35.0) < 0.5 && !is_rover) { col *= 0.2; }
    col += emissive;

    // Atmospheric aerial perspective on Mars/Earth (clamps fog haze so backlit Starship keeps metallic shading!)
    if (mode < 1.5) {
        let dist = length(in.world_pos - frame.cam_pos_focal.xyz);
        let fog_d = select(0.0011, 0.0012, mode > 0.5);
        let fog = 1.0 - exp(-dist * fog_d);
        let view_ray = normalize(vec3<f32>(in.world_pos.xy - frame.cam_pos_focal.xy, max(0.0, in.world_pos.z - frame.cam_pos_focal.z) + dist * 0.05));
        let raw_fog = sample_sky(view_ray);
        let fog_col = select(min(raw_fog, vec3<f32>(0.82, 0.60, 0.40)), raw_fog, mode > 0.5);
        col = mix(col, fog_col, clamp(fog, 0.0, 0.50));
    }

    return vec4<f32>(col, 1.0);
}

