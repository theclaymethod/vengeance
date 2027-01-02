// Mars lighting, set and surfaces. Sky, sun and material constants follow THE RELAY's src/assemble.py and src/look.py.
// Appended to scene.wgsl, which owns the bindings and the Earth / orbit looks.

const PI = 3.14159265;
const L_GROUND = 0;
const L_TRAIL = 1;
const L_CLIFF = 2;
const L_SCUFF = 3;
const L_GRAIN = 4;
const SAND = vec3<f32>(0.290, 0.206, 0.155);

fn sun_irradiance() -> vec3<f32> {
    let z = frame.sun_dir_night.z;
    let n = frame.sun_dir_night.w;
    return 7.39 * clamp((z - 0.027) * 3.87, 0.113, 1.0) * vec3<f32>(1.0, 0.896 - 0.24 * n, 0.732 - 0.319 * n);
}

fn dusk() -> f32 { return clamp((0.174 - frame.sun_dir_night.z) / 0.145, 0.0, 1.0); }

fn ramp5(x: f32, a: vec3<f32>, b: vec3<f32>, c: vec3<f32>, d: vec3<f32>) -> vec3<f32> {
    var v = a * clamp((x - 0.747) / 0.176, 0.0, 1.0);
    v = mix(v, b, clamp((x - 0.923) / 0.060, 0.0, 1.0));
    v = mix(v, c, clamp((x - 0.983) / 0.0145, 0.0, 1.0));
    return mix(v, d, clamp((x - 0.9975) / 0.0025, 0.0, 1.0));
}

fn mars_sky(d: vec3<f32>) -> vec3<f32> {
    let k = dusk();
    let lo = mix(vec3<f32>(1.34, 0.928, 0.536), vec3<f32>(0.283, 0.316, 0.385), k);
    let hi = mix(vec3<f32>(0.449, 0.309, 0.233), vec3<f32>(0.036, 0.079, 0.161), k);
    let mu = dot(d, frame.sun_dir_night.xyz);
    var c = mix(lo, hi, clamp(max(d.z, 0.0) * 2.36 - 0.01, 0.0, 1.0));
    // Forward scattering: dust is far brighter looking toward the sun than away from it.
    let fwd = 0.5 + 0.5 * mu;
    c *= 0.34 + 1.02 * pow(fwd, 3.0);
    c = mix(c, vec3<f32>(dot(c, vec3<f32>(0.3, 0.5, 0.2))) * vec3<f32>(1.12, 0.97, 0.86), 0.50 * pow(fwd, 9.0));
    let glow = mix(
        ramp5(mu, vec3<f32>(0.071, 0.068, 0.049), vec3<f32>(0.271, 0.239, 0.202), vec3<f32>(0.619, 0.546, 0.46), vec3<f32>(1.406, 1.135, 0.851)),
        ramp5(mu, vec3<f32>(0.029, 0.049, 0.074), vec3<f32>(0.143, 0.216, 0.317), vec3<f32>(0.387, 0.633, 0.961), vec3<f32>(0.91, 1.38, 1.96)), k);
    c += glow * 2.1;
    let veil = fbm(d.xy / (abs(d.z) + 0.16) * vec2<f32>(0.55, 1.5) + vec2<f32>(4.1, -2.3));
    c *= 0.95 + 0.14 * smoothstep(0.35, 0.72, veil) * smoothstep(0.02, 0.2, d.z);
    return c * vec3<f32>(1.40, 1.31, 1.25) * (0.923 - 0.548 * k);
}

fn sun_disc(d: vec3<f32>) -> vec3<f32> {
    let mu = dot(d, frame.sun_dir_night.xyz);
    return vec3<f32>(46.0, 42.0, 38.0) * smoothstep(0.99990, 0.99996, mu) + vec3<f32>(3.4, 3.1, 2.8) * pow(clamp((mu - 0.985) / 0.015, 0.0, 1.0), 5.0);
}

// Optical depth of a layer with scale height h along a ray of length s starting at height z0.
fn layer_tau(beta: f32, h: f32, z0: f32, dz: f32, s: f32) -> f32 {
    let a = clamp(dz * s / h, -40.0, 40.0);
    let g = select((1.0 - exp(-a)) / a, 1.0 - a * 0.5, abs(a) < 0.001);
    return beta * s * exp(-max(z0, -30.0) / h) * g;
}

fn mars_air(col: vec3<f32>, wp: vec3<f32>) -> vec3<f32> {
    let v = wp - frame.cam_pos_focal.xyz;
    let s = length(v);
    let d = v / max(s, 0.001);
    let mu = dot(d, frame.sun_dir_night.xyz);
    let fwd = 0.5 + 0.5 * mu;
    let z0 = frame.cam_pos_focal.z;
    let high = layer_tau(1.0 / 7600.0, 900.0, z0, d.z, s);
    let low = layer_tau((0.10 + 1.55 * pow(fwd, 3.0)) / 820.0, 34.0, z0, d.z, max(s - 14.0, 0.0));
    let tau = high + low;
    var haze = mars_sky(normalize(vec3<f32>(d.xy, 0.045 + max(d.z, 0.0) * 0.6)));
    let dust = sun_irradiance() * vec3<f32>(0.200, 0.132, 0.068) * (0.35 + 1.15 * pow(fwd, 5.0));
    haze = mix(haze * 0.96, dust, clamp(low / max(tau, 0.0001), 0.0, 1.0) * 0.55);
    return mix(haze, col, exp(-tau));
}

// Fraction of the sky seen past the vehicle, from a top-down depth map. Darkens arches, sills and the ground beneath.
fn sky_vis(wp: vec3<f32>, N: vec3<f32>, spread: f32) -> f32 {
    if (frame.extra_params.x < 0.5) { return 1.0; }
    var tap = array<vec2<f32>, 12>(
        vec2<f32>(0.11, 0.07), vec2<f32>(-0.28, 0.16), vec2<f32>(0.19, -0.33), vec2<f32>(0.43, 0.24),
        vec2<f32>(-0.14, -0.49), vec2<f32>(-0.57, -0.10), vec2<f32>(0.05, 0.63), vec2<f32>(0.67, -0.19),
        vec2<f32>(-0.55, 0.52), vec2<f32>(0.46, -0.70), vec2<f32>(-0.71, -0.60), vec2<f32>(0.78, 0.58));
    let c = frame.sky_vp * vec4<f32>(wp + N * 0.07, 1.0);
    let uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
    if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) { return 1.0; }
    var open = 0.0;
    for (var i = 0; i < 12; i++) {
        open += textureSampleCompareLevel(sky_tex, shadow_samp, uv + tap[i] * spread * vec2<f32>(1.0, 1.0) / 13.0, c.z - 0.004);
    }
    let edge = max(abs(c.x), abs(c.y));
    return mix(open / 12.0, 1.0, smoothstep(0.86, 0.99, edge));
}

fn ground_radiance(d: vec3<f32>) -> vec3<f32> {
    return SAND / PI * (sun_irradiance() * frame.sun_dir_night.z + vec3<f32>(1.5, 1.05, 0.70));
}

fn mars_ambient(wp: vec3<f32>, N: vec3<f32>, open: f32) -> vec3<f32> {
    let up = mars_sky(normalize(N + vec3<f32>(0.0, 0.0, 0.9)));
    let sun_h = normalize(vec3<f32>(frame.sun_dir_night.xy, 0.35));
    let side = mars_sky(sun_h) * max(dot(N, sun_h), 0.0) * 0.22;
    let facing = N.z * 0.5 + 0.5;
    // Bounce comes from the ground the surface faces, so it survives under the chassis when that ground is sunlit.
    let drop = max(wp.z - (frame.rover_info.z - 0.65), 0.0);
    let patch_lit = sun_shadow_fast(vec3<f32>(wp.xy + N.xy * (0.5 + drop), wp.z - drop));
    let bounce = ground_radiance(N) * mix(0.16, 0.95, patch_lit) * mix(0.35, 1.0, open);
    return bounce * (1.0 - facing) + (up * facing + side) * open;
}

// Blurred surroundings for glossy surfaces. The ground half is darkened where the vehicle's own shadow falls.
fn mars_env(wp: vec3<f32>, R: vec3<f32>, rough: f32) -> vec3<f32> {
    let hill = 0.035 + 0.13 * fbm(vec2<f32>(atan2(R.y, R.x) * 2.1 + 3.0, 1.7));
    let soft = 0.02 + rough * 0.75;
    let sky = mars_sky(normalize(vec3<f32>(R.xy, max(R.z, 0.0) + 0.02)));
    let far = mix(ground_radiance(R) * 0.72, sky, 0.34);
    var g = ground_radiance(R);
    if (R.z < -0.02) {
        let t = (wp.z - (frame.rover_info.z - 0.65)) / -R.z;
        let hit = wp + R * min(t, 30.0);
        g *= mix(0.62, 1.0, sun_shadow_fast(hit)) * mix(0.66, 1.0, smoothstep(0.0, 1.5, t));
        g = mix(g, far, smoothstep(6.0, 60.0, t));
    }
    var c = mix(g, far, smoothstep(-soft, soft, R.z + 0.01));
    c = mix(c, sky, smoothstep(hill - soft, hill + soft, R.z));
    return c;
}

fn sun_shadow_fast(wp: vec3<f32>) -> f32 {
    if (frame.extra_params.x < 0.5) { return 1.0; }
    let c = frame.light_vp * vec4<f32>(wp, 1.0);
    let uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
    if (any(uv < vec2<f32>(0.01)) || any(uv > vec2<f32>(0.99))) { return 1.0; }
    return textureSampleCompareLevel(shadow_tex, shadow_samp, uv, c.z - 0.002);
}

// Penumbra widens with a fixed 12-tap disc, rotated per pixel.
fn sun_shadow(wp: vec3<f32>, N: vec3<f32>, px: vec2<f32>) -> f32 {
    if (frame.extra_params.x < 0.5) { return 1.0; }
    let c = frame.light_vp * vec4<f32>(wp + N * 0.018, 1.0);
    let uv = vec2<f32>(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
    let edge = max(abs(c.x), abs(c.y));
    if (edge > 0.99) { return 1.0; }
    let a = hash21(px) * 6.2831853;
    var s = 0.0;
    for (var i = 0; i < 12; i++) {
        let r = sqrt((f32(i) + 0.5) / 12.0) * 2.3 / 4096.0;
        let t = a + f32(i) * 2.399963;
        s += textureSampleCompareLevel(shadow_tex, shadow_samp, uv + vec2<f32>(cos(t), sin(t)) * r, c.z - 0.0007);
    }
    return mix(s / 12.0, 1.0, smoothstep(0.88, 0.98, edge));
}

// Red tail bar and lamps spilling onto the tailgate, rear wheels and ground.
fn tail_spill(wp: vec3<f32>, N: vec3<f32>) -> vec3<f32> {
    if (frame.tail_l.w < 0.5) { return vec3<f32>(0.0); }
    var e = 0.0;
    for (var i = 0; i < 5; i++) {
        let v = mix(frame.tail_l.xyz, frame.tail_r.xyz, f32(i) * 0.25) - wp;
        let r2 = dot(v, v);
        e += max(dot(N, v) / sqrt(r2), 0.0) / (r2 + 0.035);
    }
    return vec3<f32>(1.0, 0.15, 0.055) * e * 0.30;
}

struct Lit {
    @location(0) color: vec4<f32>,
    @location(1) velocity: vec2<f32>,
};

fn motion(now: vec4<f32>, before: vec4<f32>) -> vec2<f32> {
    let d = now.xy / now.w - before.xy / max(before.w, 0.0001);
    return clamp(d * vec2<f32>(0.5, -0.5), vec2<f32>(-0.08), vec2<f32>(0.08));
}

fn detail(uv: vec2<f32>, layer: i32, dx: vec2<f32>, dy: vec2<f32>) -> vec4<f32> {
    return textureSampleGrad(detail_tex, aniso_samp, uv, layer, dx, dy);
}

// Brightness around 1.0 plus tangent slope, for a horizontal projection repeated every 1/scale metres.
fn ground_layer(p: vec2<f32>, scale: f32, layer: i32, dx: vec2<f32>, dy: vec2<f32>) -> vec4<f32> {
    return detail(p * scale, layer, dx * scale, dy * scale);
}

struct Relief {
    p: vec2<f32>,       // where the view ray meets the recessed height field
    shadow: f32,        // direct-sun visibility inside it
};

// Parallax occlusion against one detail layer's height. Height one is the existing surface and relief
// recesses below it, so wheel contact does not move. `fade` is zero once the relief is under a pixel,
// beyond 15 m, or under a long motion blur.
fn ground_trace(wp: vec3<f32>, scale: f32, layer: i32, depth: f32, dx: vec2<f32>, dy: vec2<f32>, fade: f32) -> Relief {
    var out = Relief(wp.xy, 1.0);
    if (fade <= 0.001) { return out; }
    let V = normalize(frame.cam_pos_focal.xyz - wp);
    let lod = max(log2(max(min(length(dx), length(dy)) * scale * 1024.0, 1.0)), 0.0);
    let d = depth * fade;
    let steps = i32(mix(24.0, 8.0, clamp(V.z, 0.0, 1.0)));
    let slide = -V.xy / max(V.z, 0.12) * d;
    var t = 0.0;
    var gap = 1.0 - textureSampleLevel(detail_tex, aniso_samp, wp.xy * scale, layer, lod).g;
    var above = 0.0;
    var above_gap = gap;
    for (var i = 0; i < steps && gap > 0.0; i++) {
        above = t;
        above_gap = gap;
        t += 1.0 / f32(steps);
        gap = (1.0 - textureSampleLevel(detail_tex, aniso_samp, (wp.xy + slide * t) * scale, layer, lod).g) - t;
    }
    for (var i = 0; i < 3; i++) {
        let m = mix(above, t, clamp(above_gap / max(above_gap - gap, 0.0001), 0.0, 1.0));
        let g = (1.0 - textureSampleLevel(detail_tex, aniso_samp, (wp.xy + slide * m) * scale, layer, lod).g) - m;
        if (g > 0.0) { above = m; above_gap = g; } else { t = m; gap = g; }
    }
    out.p = wp.xy + slide * t;
    let L = frame.sun_dir_night.xyz;
    if (L.z > 0.0 && t > 0.01) {
        let rise = L.xy / max(L.z, 0.12) * d;
        var blocked = 0.0;
        for (var i = 1; i <= 7; i++) {
            let k = t * (1.0 - f32(i) / 7.5);
            let h = textureSampleLevel(detail_tex, aniso_samp, (out.p + rise * (t - k)) * scale, layer, lod).g;
            blocked = max(blocked, k - (1.0 - h));
        }
        out.shadow = 1.0 - clamp(blocked * 5.0, 0.0, 0.85) * fade;
    }
    return out;
}

fn relief_fade(wp: vec3<f32>, depth: f32, dx: vec2<f32>, dy: vec2<f32>, blur: vec2<f32>) -> f32 {
    let dist = length(wp - frame.cam_pos_focal.xyz);
    let pixels = depth / max(min(length(dx), length(dy)), 0.00001);
    let smear = length(blur * vec2<f32>(1920.0, 804.0));
    return smoothstep(1.0, 2.5, pixels) * smoothstep(15.0, 8.0, dist) * smoothstep(48.0, 20.0, smear);
}

fn bump(N: vec3<f32>, slope: vec2<f32>, amount: f32) -> vec3<f32> {
    return normalize(N + vec3<f32>(-(slope - 0.5) * 2.0 * amount, 0.0));
}

fn sample_regolith_track(wp: vec2<f32>) -> vec4<f32> {
    let uv = (wp - track_info.xy) * track_info.z;
    if (any(uv <= vec2<f32>(0.02)) || any(uv >= vec2<f32>(0.98))) {
        return vec4<f32>(0.0);
    }
    let edge = smoothstep(0.02, 0.12, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
    return textureSampleLevel(track_tex, linear_samp, uv, 0.0) * edge;
}

fn apply_regolith_track(wp: vec2<f32>, N_in: vec3<f32>, albedo_in: vec3<f32>, open_in: f32) -> mat3x3<f32> {
    let uv = (wp - track_info.xy) * track_info.z;
    if (any(uv <= vec2<f32>(0.02)) || any(uv >= vec2<f32>(0.98))) {
        return mat3x3<f32>(N_in, albedo_in, vec3<f32>(open_in, 0.0, 0.0));
    }
    let edge = smoothstep(0.02, 0.12, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
    let tr = textureSampleLevel(track_tex, linear_samp, uv, 0.0) * edge;
    let N = normalize(N_in + vec3<f32>(-tr.z * 2.4, -tr.w * 2.4, 0.0));
    // Compacted wheel rut (h < 0) darkens and deepens cavity; displaced berm (h > 0) catches warm dust light.
    let rut = clamp(-tr.x * 11.0, 0.0, 1.0);
    let berm = clamp(tr.x * 12.0, 0.0, 1.0);
    let albedo = albedo_in * (1.0 - 0.24 * rut + 0.14 * berm);
    let open = open_in * (1.0 - 0.28 * rut + 0.08 * berm);
    return mat3x3<f32>(N, albedo, vec3<f32>(open, tr.y, 0.0));
}

fn light_matte(wp: vec3<f32>, N: vec3<f32>, albedo: vec3<f32>, px: vec2<f32>, open: f32, micro: f32) -> vec3<f32> {
    let L = frame.sun_dir_night.xyz;
    let V = normalize(frame.cam_pos_focal.xyz - wp);
    let ndl = max(dot(N, L), 0.0);
    let sh = sun_shadow(wp, N, px);
    // Fine dust scatters back toward the sun: bright with the sun behind camera, dark when backlit.
    let rim = mix(0.92, 1.42, smoothstep(-0.9, 0.9, dot(V, L)));
    var c = albedo / PI * sun_irradiance() * ndl * sh * rim * micro;
    c += albedo * mars_ambient(wp, N, mix(0.10, 1.0, open)) * relic_bounce(wp) * 0.50;
    c += albedo * tail_spill(wp, N) * 0.42;
    c += albedo * porch_light(wp, N);
    return c;
}

fn porch_light(wp: vec3<f32>, N: vec3<f32>) -> vec3<f32> {
    let v = vec3<f32>(1.39, -17.23, 2.78) - wp;
    let r2 = dot(v, v);
    return select(vec3<f32>(0.0), vec3<f32>(1.0, 0.58, 0.24) * 16.0 / (r2 + 4.0) * max(dot(N, v) / sqrt(r2), 0.0), r2 < 900.0);
}

// ---------- Sky ----------

@fragment
fn fs_mars_sky(in: SkyOut) -> Lit {
    let ray = sky_ray(in.ndc);
    var out: Lit;
    out.color = vec4<f32>(mars_sky(ray) + sun_disc(ray), 1.0);
    let now = frame.view_proj * vec4<f32>(ray * 9000.0 + frame.cam_pos_focal.xyz, 1.0);
    let before = frame.prev_view_proj * vec4<f32>(ray * 9000.0 + frame.cam_pos_focal.xyz, 1.0);
    out.velocity = motion(now, before);
    return out;
}

// ---------- Valley clipmap ----------

struct GroundOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) wp: vec3<f32>,
    @location(1) nrm: vec3<f32>,
    @location(2) ao: f32,
    @location(3) lane: f32,
    @location(4) now: vec4<f32>,
    @location(5) before: vec4<f32>,
};

@vertex
fn vs_valley(@builtin(vertex_index) vid: u32, @location(0) z: f32, @location(1) n: vec4<f32>) -> GroundOut {
    let g = draw_idx.base;
    let half = bitcast<f32>(draw_idx.pad0);
    let xy = vec2<f32>(f32(vid % g), f32(vid / g)) / f32(g - 1u) * 2.0 * half - half;
    var out: GroundOut;
    out.wp = vec3<f32>(xy, z);
    out.nrm = normalize(n.xyz);
    out.ao = n.w * 0.5 + 0.5;
    out.lane = 99.0;
    out.now = frame.view_proj * vec4<f32>(out.wp, 1.0);
    out.before = frame.prev_view_proj * vec4<f32>(out.wp, 1.0);
    out.clip = out.now;
    return out;
}

@fragment
fn fs_valley(in: GroundOut) -> Lit {
    let p = in.wp;
    let dx = dpdx(p);
    let dy = dpdy(p);
    let base = normalize(in.nrm);
    let dist = length(p - frame.cam_pos_focal.xyz);
    let steep = clamp((0.989 - base.z) * 2.986, 0.0, 1.0);

    let near_fade = relief_fade(p, 0.035, dx.xy, dy.xy, motion(in.now, in.before)) * (1.0 - smoothstep(0.1, 0.4, steep));
    let relief = ground_trace(p, 0.431, L_GROUND, 0.035, dx.xy, dy.xy, near_fade);
    let g1 = ground_layer(relief.p, 0.431, L_GROUND, dx.xy, dy.xy);
    let g2 = ground_layer(relief.p, 0.071, L_GROUND, dx.xy, dy.xy);
    let g3 = ground_layer(relief.p.yx, 1.9, L_TRAIL, dx.yx, dy.yx);

    // Cliffs: side projections at two scales keep strata horizontal.
    let w = pow(abs(base), vec3<f32>(4.0));
    let k = 0.024;
    let cx = detail(p.yz * k, L_CLIFF, dx.yz * k, dy.yz * k);
    let cy = detail(p.xz * k, L_CLIFF, dx.xz * k, dy.xz * k);
    let fx = detail(p.yz * k * 0.17, L_CLIFF, dx.yz * k * 0.17, dy.yz * k * 0.17);
    let fy = detail(p.xz * k * 0.17, L_CLIFF, dx.xz * k * 0.17, dy.xz * k * 0.17);
    let wxy = w.xy / max(w.x + w.y, 0.001);
    let near_cliff = cx * wxy.x + cy * wxy.y;
    let far_cliff = fx * wxy.x + fy * wxy.y;

    let oxide = fbm(p.xy * 0.043);
    let strata = fbm(vec2<f32>(p.z * 0.11 + oxide * 2.0, (p.x + p.y) * 0.004));
    var albedo = mix(vec3<f32>(0.222, 0.152, 0.115), vec3<f32>(0.400, 0.290, 0.218), smoothstep(0.28, 0.70, oxide));
    albedo *= 0.45 + 1.1 * g1.r * (0.55 + 0.9 * g2.r) * (0.6 + 0.8 * g3.r);
    let rock = mix(vec3<f32>(0.060, 0.038, 0.027), vec3<f32>(0.150, 0.097, 0.066), smoothstep(0.3, 0.7, strata)) * (0.35 + 1.3 * mix(near_cliff.r, far_cliff.r, 0.5));
    albedo = mix(albedo, rock, steep);

    let fade = exp(-dist / 420.0);
    var N = bump(base, g1.ba, 0.62 * fade * (1.0 - steep));
    N = bump(N, g2.ba, 0.40 * (1.0 - steep));
    N = bump(N, g3.ba, 0.34 * exp(-dist / 22.0) * (1.0 - steep));
    let sx = (near_cliff.b - 0.5) * 1.5 + (far_cliff.b - 0.5) * 2.2;
    let sz = (near_cliff.a - 0.5) * 1.5 + (far_cliff.a - 0.5) * 2.2;
    let side = normalize(vec3<f32>(-base.y, base.x, 0.0001));
    N = normalize(N - (side * sx + vec3<f32>(0.0, 0.0, 1.0) * sz) * steep * 1.15);

    let cavity = mix(1.0, 0.45 + 1.1 * mix(g1.g, near_cliff.g, steep), 0.6);
    var open = sky_vis(p, vec3<f32>(0.0, 0.0, 1.0), 0.75) * in.ao * in.ao * cavity;
    let trv = apply_regolith_track(p.xy, N, albedo, open);
    N = trv[0]; albedo = trv[1]; open = trv[2].x;
    var out: Lit;
    out.color = vec4<f32>(mars_air(light_matte(p, N, albedo, in.clip.xy, open, relief.shadow), p), 1.0);
    out.velocity = motion(in.now, in.before);
    return out;
}

// ---------- Road ----------

@vertex
fn vs_road(in: MeshIn) -> GroundOut {
    let o = objects[draw_idx.base];
    var out: GroundOut;
    out.wp = o.bmin.xyz + in.pos_q.xyz * o.bsize.xyz;
    out.nrm = oct_decode(in.oct_n);
    out.ao = 0.94;
    out.lane = (in.pos_q.w - 0.5) * 8.0;
    out.now = frame.view_proj * vec4<f32>(out.wp, 1.0);
    out.before = frame.prev_view_proj * vec4<f32>(out.wp, 1.0);
    out.clip = out.now;
    return out;
}

@fragment
fn fs_road(in: GroundOut) -> Lit {
    let p = in.wp;
    let dx = dpdx(p).xy;
    let dy = dpdy(p).xy;
    let dist = length(p - frame.cam_pos_focal.xyz);
    let chatter = fbm(p.xy * vec2<f32>(14.9, 3.0));
    let worn = clamp((0.589 - abs(abs(in.lane) - 1.21) - chatter * 0.314) * 3.16, 0.0, 1.0);

    let relief = ground_trace(p, 0.619, L_TRAIL, 0.032, dx, dy, relief_fade(p, 0.032, dx, dy, motion(in.now, in.before)));
    let trail = ground_layer(relief.p, 0.619, L_TRAIL, dx, dy);
    let grain = ground_layer(relief.p, 4.608, L_GRAIN, dx, dy);
    let fines = ground_layer(relief.p.yx, 12.94, L_GRAIN, dx.yx, dy.yx);
    let broad = ground_layer(relief.p, 0.083, L_GROUND, dx, dy);

    var albedo = mix(vec3<f32>(0.385, 0.280, 0.212), vec3<f32>(0.250, 0.176, 0.132), worn);
    albedo *= (0.38 + 1.24 * trail.r) * (0.70 + 0.60 * grain.r) * (0.80 + 0.40 * fines.r) * (0.75 + 0.5 * broad.r);

    var N = normalize(in.nrm);
    N = bump(N, trail.ba, 0.52);
    N = bump(N, grain.ba, 0.50 * exp(-dist / 12.0) * (1.0 - 0.4 * worn));
    N = bump(N, fines.ba, 0.34 * exp(-dist / 5.0));

    var open = sky_vis(p, vec3<f32>(0.0, 0.0, 1.0), 0.75) * in.ao * (0.62 + 0.76 * trail.g);
    var out: Lit;
    let shoulder = smoothstep(3.1, 3.9, abs(in.lane) + chatter * 0.5);
    albedo = mix(albedo, albedo * vec3<f32>(1.06, 1.03, 1.0), shoulder);
    let trr = apply_regolith_track(p.xy, N, albedo, open);
    N = trr[0]; albedo = trr[1]; open = trr[2].x;
    out.color = vec4<f32>(mars_air(light_matte(p, N, albedo, in.clip.xy, open, relief.shadow), p), 1.0);
    out.velocity = motion(in.now, in.before);
    return out;
}

// ---------- Stones ----------

struct StoneIn {
    @location(0) q: vec4<f32>,
    @location(1) oct_n: vec2<f32>,
};
struct StoneOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) wp: vec3<f32>,
    @location(1) ore: f32,
    @location(2) now: vec4<f32>,
    @location(3) before: vec4<f32>,
    @location(4) nrm: vec3<f32>,
};

@vertex
fn vs_stone(in: StoneIn) -> StoneOut {
    let o = objects[draw_idx.base];
    var out: StoneOut;
    out.wp = o.bmin.xyz + in.q.xyz * o.bsize.xyz;
    out.ore = in.q.w;
    out.nrm = oct_decode(in.oct_n);
    out.now = frame.view_proj * vec4<f32>(out.wp, 1.0);
    out.before = frame.prev_view_proj * vec4<f32>(out.wp, 1.0);
    out.clip = out.now;
    return out;
}

@vertex
fn vs_stone_shadow(in: StoneIn) -> @builtin(position) vec4<f32> {
    let o = objects[draw_idx.base];
    return frame.light_vp * vec4<f32>(o.bmin.xyz + in.q.xyz * o.bsize.xyz, 1.0);
}

@fragment
fn fs_stone(in: StoneOut) -> Lit {
    let p = in.wp;
    let dx = dpdx(p);
    let dy = dpdy(p);
    let V = normalize(frame.cam_pos_focal.xyz - p);
    var N = normalize(cross(dx, dy));
    if (dot(N, V) < 0.0) { N = -N; }
    N = normalize(mix(N, normalize(in.nrm), 0.62));
    let w = pow(abs(N), vec3<f32>(3.0));
    let s = 1.617;
    let t = (detail(p.yz * s, L_TRAIL, dx.yz * s, dy.yz * s) * w.x + detail(p.xz * s, L_TRAIL, dx.xz * s, dy.xz * s) * w.y
        + detail(p.xy * s, L_TRAIL, dx.xy * s, dy.xy * s) * w.z) / (w.x + w.y + w.z);
    var albedo = mix(vec3<f32>(0.070, 0.062, 0.058), vec3<f32>(0.290, 0.205, 0.155), in.ore);
    albedo = mix(albedo, SAND * 1.1, clamp(N.z * 0.43 + 0.10, 0.0, 0.6)) * (0.42 + 1.16 * t.r);
    let c = 0.31;
    let crag = (detail(p.yz * c, L_CLIFF, dx.yz * c, dy.yz * c) * w.x + detail(p.xz * c, L_CLIFF, dx.xz * c, dy.xz * c) * w.y
        + detail(p.xy * c, L_CLIFF, dx.xy * c, dy.xy * c) * w.z) / (w.x + w.y + w.z);
    albedo *= 0.55 + 0.9 * crag.g;
    let rel = (t.ba - 0.5) * 1.1 + (crag.ba - 0.5) * 1.5;
    N = normalize(N - vec3<f32>(rel.x, rel.y, (rel.x - rel.y) * 0.5));
    var out: Lit;
    let open = (0.42 + 0.58 * clamp(N.z + 0.45, 0.0, 1.0)) * sky_vis(p, vec3<f32>(0.0, 0.0, 1.0), 0.75);
    out.color = vec4<f32>(mars_air(light_matte(p, N, albedo, in.clip.xy, open, 1.0), p), 1.0);
    out.velocity = motion(in.now, in.before);
    return out;
}

// ---------- Vehicle, ships and habitat ----------

struct Surface {
    albedo: vec3<f32>,
    rough: f32,
    metal: f32,
    N: vec3<f32>,
    glow: vec3<f32>,
};

fn shade_hero(in: MeshOut, s: Surface) -> vec3<f32> {
    let V = normalize(frame.cam_pos_focal.xyz - in.world_pos);
    let L = frame.sun_dir_night.xyz;
    let H = normalize(L + V);
    let N = s.N;
    let ndl = max(dot(N, L), 0.0);
    let ndv = max(dot(N, V), 0.02);
    let f0 = mix(vec3<f32>(0.04), s.albedo, s.metal);
    let F = f0 + (1.0 - f0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
    let spec = ggx_d(max(dot(N, H), 0.0), s.rough) * smith_g(ndv, ndl, s.rough) * F / max(4.0 * ndv * ndl, 0.01);
    let diff = s.albedo * (1.0 - s.metal);

    let vehicle = in.obj_flags.x > 0.5 || in.obj_flags.z > 0.5;
    let ao = clamp(in.rma.z, 0.35, 1.0);
    var open = ao;
    if (vehicle) { open *= sky_vis(in.world_pos + N * 0.24, N, 0.34); }
    let occ = mix(0.12, 1.0, open);
    let sh = sun_shadow(in.world_pos, N, in.clip.xy);

    var c = (diff / PI + min(spec, vec3<f32>(3.0))) * sun_irradiance() * ndl * sh;
    c += (diff + f0 * 0.10) * mars_ambient(in.world_pos, N, occ) * relic_bounce(in.world_pos) * 0.70;
    let R = reflect(-V, N);
    let Fe = f0 + (max(vec3<f32>(1.0 - s.rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    c += mars_env(in.world_pos, R, s.rough) * Fe * occ * mix(1.0, 0.72, s.rough) * select(1.0, 0.68, in.obj_flags.x > 0.5);
    if (vehicle) { c += (diff + f0 * 0.16) / PI * card_fill(in.world_pos, N) * mix(0.10, 1.0, open); }
    c += (diff + f0 * 0.5) * tail_spill(in.world_pos, N);
    c += diff * porch_light(in.world_pos, N);
    // E04 looks into a closed helmet at night: only dim sky and the porch lamp reach the face.
    if (abs(frame.cut_info.x - 35.0) < 0.5 && in.mat_class >= 13u) {
        c *= vec3<f32>(0.13, 0.16, 0.26);
        c += s.albedo * vec3<f32>(1.0, 0.5, 0.16) * pow(max(dot(N, normalize(vec3<f32>(1.39, -17.23, 2.78) - in.world_pos)), 0.0), 3.0) * 0.22;
    }
    return c + s.glow;
}

// The film keys the camera side of the rover with a broad skylight card, out of specular rays (assemble.py, 'reflected skylight').
fn card_fill(wp: vec3<f32>, N: vec3<f32>) -> vec3<f32> {
    if (frame.rover_origin.w < 0.5) { return vec3<f32>(0.0); }
    let v = frame.rover_origin.xyz + vec3<f32>(15.7, -19.7, 5.59) - wp;
    let r2 = dot(v, v);
    return vec3<f32>(0.897, 0.86, 0.84) * 170.0 / (PI * (r2 + 17.0)) * clamp(dot(N, v) / sqrt(r2) * 0.75 + 0.25, 0.0, 1.0);
}

fn hero_surface(in: MeshOut) -> Surface {
    var s: Surface;
    s.albedo = in.albedo;
    s.rough = clamp(in.rma.x, 0.08, 0.96);
    s.metal = in.rma.y;
    s.N = normalize(in.world_nrm);
    s.glow = vec3<f32>(0.0);
    let lp = in.local_pos;
    let V = normalize(frame.cam_pos_focal.xyz - in.world_pos);
    let rover = in.obj_flags.x > 0.5;
    let face = normalize(cross(dpdx(in.world_pos), dpdy(in.world_pos)));
    if (rover && (in.mat_class == 1u || in.mat_class == 3u)) { s.N = face; }
    if (dot(s.N, V) < 0.0) { s.N = -s.N; }
    let wheel = in.obj_flags.z > 0.5;

    let along = select(lp.y, lp.x, abs(in.local_nrm.y) > 0.6);
    // Screen-space footprints in uniform control flow for analytic pre-filtering of brushed steel.
    let fw_along = length(vec2<f32>(dpdx(along), dpdy(along)));
    let fw_z = length(vec2<f32>(dpdx(lp.z), dpdy(lp.z)));
    let wear_uv = vec2<f32>(along, lp.z) * 1.29;
    let wear = textureSample(detail_tex, aniso_samp, wear_uv, L_SCUFF).r;
    let grime = textureSample(detail_tex, aniso_samp, wear_uv * 0.7 + 0.37, L_GRAIN).r;

    let arc = vec2<f32>(atan2(lp.z, lp.y) * 0.65, lp.x);
    let sc = textureSample(detail_tex, aniso_samp, arc * vec2<f32>(3.7, 1.27), L_SCUFF).r;
    let dustn = textureSample(detail_tex, aniso_samp, arc * 3.6, L_GRAIN).r;

    if (wheel) {
        let rad = length(lp.yz);
        let hub = smoothstep(0.47, 0.44, rad);
        let crown = clamp((rad - 0.642) * 146.0, 0.0, 1.0);
        if (in.mat_class == 2u && hub < 0.5) {
            let polish = clamp(pow(sc, 3.0) * 0.55 + crown, 0.0, 1.0);
            let cover = clamp((dustn - 0.42) * 0.42 * (1.0 - polish) * smoothstep(0.60, 0.635, rad), 0.0, 0.30);
            s.albedo = mix(mix(vec3<f32>(0.028, 0.034, 0.039), vec3<f32>(0.30, 0.335, 0.345), polish), vec3<f32>(0.24, 0.145, 0.085), cover);
            s.metal = 0.726 - cover;
            s.rough = clamp(0.583 - polish * 0.25 + cover * 0.5, 0.26, 0.9);
        } else {
            s.albedo = mix(s.albedo * 0.55, vec3<f32>(0.20, 0.13, 0.085), dustn * 0.16);
            s.rough = clamp(s.rough + 0.10 * dustn, 0.20, 0.9);
            s.metal *= 0.9;
        }
        return s;
    }

    switch in.mat_class {
        case 1u: {
            if (rover) {
                let keep_hi = (1.0 - smoothstep(0.28, 0.95, fw_along * 2.6)) * (1.0 - smoothstep(0.28, 0.95, fw_z * 155.0));
                let keep_lo = (1.0 - smoothstep(0.28, 0.95, fw_along * 1.1)) * (1.0 - smoothstep(0.28, 0.95, fw_z * 61.0));
                let n_hi = mix(0.5, noise2(vec2<f32>(along * 2.6, lp.z * 155.0)), keep_hi);
                let n_lo = mix(0.5, noise2(vec2<f32>(along * 1.1, lp.z * 61.0)), keep_lo);
                let hair = n_hi * 0.55 + n_lo * 0.45;
                let low = clamp(1.543 - (wear * 0.571 + lp.z + 0.02), 0.0, 1.0) * 0.716;
                s.albedo = mix(mix(vec3<f32>(0.455, 0.424, 0.385), vec3<f32>(0.640, 0.603, 0.560), hair), vec3<f32>(0.183, 0.087, 0.042), low);
                s.metal = 0.823 * (1.0 - low * 0.55);
                s.rough = 0.233 + low * 0.28 + (grime - 0.5) * 0.10 + (1.0 - keep_hi) * 0.032;
                let bump_w = max(keep_hi, keep_lo * 0.75);
                s.N = normalize(s.N + vec3<f32>(0.0, 0.0, (hair - 0.5) * 0.030 * bump_w));
            } else {
                let plate = noise2(vec2<f32>(atan2(lp.y, lp.x) * 9.0, lp.z * 0.55));
                let ring = smoothstep(0.90, 1.0, abs(fract(lp.z / 1.83) * 2.0 - 1.0));
                s.albedo = vec3<f32>(0.38, 0.36, 0.34) * (0.80 + 0.22 * plate) * (1.0 - 0.22 * ring);
                s.rough = 0.38 + 0.16 * plate;
                s.metal = 0.90;
            }
        }
        case 3u: {
            let low = clamp(1.25 - lp.z, 0.0, 1.0) * grime * select(0.0, 0.42, rover);
            s.albedo = mix(s.albedo * (0.7 + 0.9 * wear), vec3<f32>(0.20, 0.118, 0.072), low * 0.5);
            s.rough = 0.56 + low * 0.3;
        }
        case 5u: { s.glow = vec3<f32>(1.0, 0.036, 0.010) * 3.0; }
        case 6u: { s.glow = vec3<f32>(1.0, 0.43, 0.11) * 2.6 * step(0.15, in.albedo.g) * select(1.0, 0.0, rover && lp.y > -17.0); }
        case 7u: { s.glow = vec3<f32>(1.0, 0.455, 0.118) * 3.0 * in.emit_hint; }
        case 9u: { s.glow = vec3<f32>(0.80, 0.91, 1.0) * select(5.0, 3.0, lp.y > -19.0); }
        case 10u, 12u, 13u, 14u, 15u, 16u, 17u, 18u: {
            let m = cast_material(in.mat_class, in.albedo, lp, in.local_nrm);
            s.albedo = m.albedo;
            s.rough = max(m.rough, 0.08);
            s.metal = m.metal;
            s.glow = m.glow;
        }
        default: {
            s.albedo *= 0.72 + 0.45 * wear;
            let low = clamp(1.1 - lp.z, 0.0, 1.0) * grime * select(0.0, 0.35, rover);
            s.albedo = mix(s.albedo, vec3<f32>(0.22, 0.13, 0.08), low);
        }
    }
    if (rover && in.local_nrm.y > 0.5 && lp.y > -13.94 && lp.z > 1.575 && lp.z < 1.635 && abs(lp.x - 10.0) < 1.44) {
        s.glow = max(s.glow, vec3<f32>(1.0, 0.036, 0.010) * 2.6);
    }
    return s;
}

fn hero_lit(in: MeshOut) -> Lit {
    let s = hero_surface(in);
    var out: Lit;
    out.color = vec4<f32>(mars_air(shade_hero(in, s), in.world_pos), 1.0);
    // The film holds the bodywork sharper than its shutter angle implies; wheels and ground keep the full streak.
    out.velocity = motion(in.now, in.before) * select(1.0, 0.35, in.obj_flags.x > 0.5 || (in.mat_class == 2u && abs(frame.cut_info.x - 25.0) < 0.5));
    return out;
}

@fragment
fn fs_mars_hero(in: MeshOut) -> Lit { return hero_lit(in); }

// Kept apart from fs_mars_hero: a discard turns off hidden-surface removal for everything drawn with it.
@fragment
fn fs_mars_hero_windowed(in: MeshOut) -> Lit {
    let lit = hero_lit(in);
    if ((in.mat_class == 4u && in.local_pos.z > 1.40) || in.mat_class == 12u) { discard; }
    return lit;
}

@fragment
fn fs_mars_glass(in: MeshOut) -> Lit {
    if (in.mat_class != 4u || in.local_pos.z <= 1.40) { discard; }
    let V = normalize(frame.cam_pos_focal.xyz - in.world_pos);
    var N = normalize(in.world_nrm);
    if (dot(N, V) < 0.0) { N = -N; }
    let R = reflect(-V, N);
    let fres = 0.05 + 0.95 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    let env = mars_env(in.world_pos, R, 0.09);
    let film = vec3<f32>(0.020, 0.026, 0.031) * mars_ambient(in.world_pos, N, 1.0);
    var out: Lit;
    let c = env * fres * 1.1 + film;
    out.color = vec4<f32>(c, clamp(0.30 + fres, 0.0, 0.95));
    out.velocity = motion(in.now, in.before);
    return out;
}

// Helmet visor: a gold mirror outside, thinned to a dark tint when the solar filter clears for E04.
@fragment
fn fs_visor(in: MeshOut) -> Lit {
    if (in.mat_class != 12u) { discard; }
    let V = normalize(frame.cam_pos_focal.xyz - in.world_pos);
    var N = normalize(in.world_nrm);
    if (dot(N, V) < 0.0) { N = -N; }
    let R = reflect(-V, N);
    var env = mars_env(in.world_pos, R, 0.04);
    var coverage = 1.0;
    if (abs(frame.cut_info.x - 34.0) < 0.5) {
        let q = frame.refl_vp * vec4<f32>(R, 0.0);
        let uv = clamp(q.xy / max(q.w, 0.05) * vec2<f32>(0.5, -0.5) + 0.5, vec2<f32>(0.002), vec2<f32>(0.998));
        let raw = q.xy / max(q.w, 0.05);
        let inside = smoothstep(1.0, 0.82, max(abs(raw.x), abs(raw.y)));
        env = mix(env, textureSampleLevel(refl_tex, linear_samp, uv, 0.0).rgb, smoothstep(0.02, 0.2, q.w) * inside);
    }
    let fres = pow(1.0 - max(dot(N, V), 0.0), 5.0);
    var c = env * mix(vec3<f32>(0.90, 0.62, 0.34), vec3<f32>(1.0), fres);
    if (abs(frame.cut_info.x - 35.0) < 0.5) {
        coverage = 0.10 + 0.6 * fres;
        c = env * vec3<f32>(0.35, 0.45, 0.6) * coverage + porch_glint(in.world_pos, R);
    }
    var out: Lit;
    out.color = vec4<f32>(c, coverage);
    out.velocity = motion(in.now, in.before);
    return out;
}

fn porch_glint(wp: vec3<f32>, R: vec3<f32>) -> vec3<f32> {
    let to = normalize(vec3<f32>(1.39, -17.23, 2.78) - wp);
    return vec3<f32>(1.0, 0.55, 0.18) * (pow(max(dot(R, to), 0.0), 3000.0) * 9.0 + pow(max(dot(R, to), 0.0), 200.0) * 0.25);
}

// ---------- Dash display ----------

struct ScreenOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) now: vec4<f32>,
    @location(2) before: vec4<f32>,
};

// Placed where src/relay_scene.py puts the instrument lamps, in vehicle coordinates.
@vertex
fn vs_screen(@builtin(vertex_index) vid: u32) -> ScreenOut {
    var corner = array<vec2<f32>, 6>(vec2(0.0, 0.0), vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, 1.0), vec2(1.0, 0.0), vec2(1.0, 1.0));
    let uv = corner[vid];
    let up = vec3<f32>(0.0, -0.2214, 0.9752);
    let local = vec3<f32>(10.454, -18.298, 1.676) + vec3<f32>(-1.0, 0.0, 0.0) * (uv.x - 0.5) * 0.52
        + up * (uv.y - 0.5) * 0.1625 + vec3<f32>(0.0, 0.9752, 0.2214) * 0.014;
    let o = objects[draw_idx.base];
    var out: ScreenOut;
    out.now = frame.view_proj * o.model * vec4<f32>(local, 1.0);
    out.before = frame.prev_view_proj * o.prev_model * vec4<f32>(local, 1.0);
    out.clip = out.now;
    out.uv = vec2<f32>(uv.x, 1.0 - uv.y);
    return out;
}

@fragment
fn fs_screen(in: ScreenOut) -> Lit {
    var out: Lit;
    out.color = vec4<f32>(textureSample(screen_tex, linear_samp, in.uv).rgb * 2.6, 1.0);
    out.velocity = motion(in.now, in.before);
    return out;
}

// ---------- Wheel dust and shutter ----------

@group(1) @binding(1) var air_src: texture_2d<f32>;
@group(1) @binding(2) var air_depth: texture_depth_multisampled_2d;
@group(1) @binding(3) var air_vel: texture_2d<f32>;
@group(1) @binding(4) var air_noise: texture_3d<f32>;
@group(1) @binding(5) var wrap_samp: sampler;

fn plume_density(p: vec3<f32>, back: vec2<f32>, mid: vec3<f32>) -> f32 {
    let rel = p - mid;
    let s = dot(rel.xy, back);
    let side = abs(rel.x * back.y - rel.y * back.x);
    let age = max(s, 0.0);
    let width = 0.30 + 0.16 * age;
    let height = 0.18 + 0.15 * age;
    let lane = (side - 1.15 * exp(-age / 5.0)) / width;
    let z = rel.z + 0.64;
    var d = exp(-lane * lane) * exp(-max(z, 0.0) / height) * smoothstep(-3.9, 0.6, s) * exp(-age / 22.0) * smoothstep(46.0, 30.0, s);
    let drift = vec3<f32>(0.0, frame.scene_flags.z * 0.35, -frame.scene_flags.z * 0.25);
    let a = textureSampleLevel(air_noise, wrap_samp, (p + drift) * 0.115, 0.0).r;
    let b = textureSampleLevel(air_noise, wrap_samp, (p + drift * 1.7) * 0.41, 0.0).r;
    var trDust = 0.0;
    if (age < 12.0 && side < 4.0) {
        trDust = sample_regolith_track(p.xy).y * exp(-max(z, 0.0) / max(height * 1.4, 0.25));
    }
    d = (d + trDust * 0.55) * smoothstep(0.26, 0.86, a * 0.66 + b * 0.34) * 2.1;
    return d;
}

@fragment
fn fs_air(in: SkyOut) -> @location(0) vec4<f32> {
    let px = vec2<i32>(in.pos.xy);
    let src = textureLoad(air_src, px, 0).rgb;
    let back = normalize(frame.wheel_pos_2.xy - frame.wheel_pos_0.xy + vec2<f32>(0.0, 0.0001));
    let speed = clamp(frame.rover_info.w / 24.0, 0.0, 1.0);
    if (speed < 0.02 || frame.scene_flags.y < 0.5) { return vec4<f32>(src, 1.0); }
    let depth = textureLoad(air_depth, px, 0);
    let ray = sky_ray(in.ndc);
    let zv = frame.proj[3][2] / (depth + frame.proj[2][2]);
    let surf = select(abs(zv) / max(dot(ray, -frame.cam_back.xyz), 0.01), 4000.0, depth >= 0.99999);
    let mid = (frame.wheel_pos_2.xyz + frame.wheel_pos_5.xyz) * 0.5;

    let o = frame.cam_pos_focal.xyz - mid;
    let lo = vec3<f32>(dot(o.xy, back), o.x * back.y - o.y * back.x, o.z);
    let ld = vec3<f32>(dot(ray.xy, back), ray.x * back.y - ray.y * back.x, ray.z);
    let inv = 1.0 / select(ld, vec3<f32>(0.00001), abs(ld) < vec3<f32>(0.00001));
    let t0 = (vec3<f32>(-4.0, -7.5, -0.9) - lo) * inv;
    let t1 = (vec3<f32>(46.0, 7.5, 6.5) - lo) * inv;
    let tn = min(t0, t1);
    let tf = max(t0, t1);
    let a = max(max(max(tn.x, tn.y), tn.z), 0.25);
    let b = min(min(min(tf.x, tf.y), tf.z), surf);
    if (b <= a) { return vec4<f32>(src, 1.0); }

    let steps = 16;
    let h = (b - a) / f32(steps);
    let jitter = hash21(in.pos.xy + frame.scene_flags.z * 7.0);
    let mu = dot(ray, frame.sun_dir_night.xyz);
    let g = 0.55;
    let phase = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * mu, 1.5)) + 0.03;
    let tint = vec3<f32>(0.90, 0.54, 0.235);
    let sun = sun_irradiance() * tint * phase;
    let amb = mars_sky(vec3<f32>(0.0, 0.0, 1.0)) * tint * 0.26;
    var through = 1.0;
    var glow = vec3<f32>(0.0);
    for (var i = 0; i < steps; i++) {
        let p = frame.cam_pos_focal.xyz + ray * (a + (f32(i) + jitter) * h);
        let d = plume_density(p, back, mid) * 0.44 * speed;
        if (d > 0.0004) {
            let k = exp(-d * h);
            let lit = sun * mix(0.12, 1.0, sun_shadow_fast(p)) + amb + tail_spill(p, normalize(frame.tail_l.xyz * 0.5 + frame.tail_r.xyz * 0.5 - p)) * tint * 0.12;
            glow += through * (1.0 - k) * lit;
            through *= k;
        }
    }
    return vec4<f32>(src * through + glow, 1.0);
}

@fragment
fn fs_shutter(in: SkyOut) -> @location(0) vec4<f32> {
    let size = vec2<f32>(textureDimensions(air_src));
    let uv = in.pos.xy / size;
    let v = textureLoad(air_vel, vec2<i32>(in.pos.xy), 0).rg;
    if (length(v * size) < 0.7) { return textureLoad(air_src, vec2<i32>(in.pos.xy), 0); }
    let jitter = hash21(in.pos.xy) - 0.5;
    var sum = vec3<f32>(0.0);
    for (var i = 0; i < 13; i++) {
        let t = (f32(i) + 0.5 + jitter) / 13.0 - 0.5;
        sum += min(textureSampleLevel(air_src, linear_samp, clamp(uv + v * t, vec2<f32>(0.0005), vec2<f32>(0.9995)), 0.0).rgb, vec3<f32>(30.0));
    }
    return vec4<f32>(sum / 13.0, 1.0);
}
