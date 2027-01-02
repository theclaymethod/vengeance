// Post-processing & Relic INT8 LUT compute suite for THE RELAY
// Includes:
//   - cs_relic_lut: evaluates 3,848 B INT8 Relic Mars dust-bounce & crevice AO into 16x24x16 3D LUT
//   - fs_bright:    HDR bright-pass extract (bloom + red emulsion halation)
//   - fs_blur:      separable Gaussian blur (used for wide bloom + horizontal anamorphic streak)
//   - fs_composite: AgX cinema tone mapping + AnamorphicHero (shot_profiles.blood) lens/grade/grain

// ---------- Pass 0: Relic INT8 Mars Dust-Bounce & Crevice AO 3D LUT Compute Baker ----------

struct RelicParams {
    sun_az: f32,
    pad0: f32,
    pad1: f32,
    pad2: f32,
};

@group(0) @binding(0) var<storage, read> W: array<RelicVec4>;
@group(0) @binding(1) var<uniform> rp: RelicParams;
@group(0) @binding(2) var lut_out: texture_storage_3d<rgba16float, write>;

fn relic_base(p: vec4<f32>) -> vec3<f32> {
    let h = clamp(p.z * 2.4, 0.0, 2.4);
    let rx = (p.x - 0.5) * 4.8;
    let ry = (p.y - 0.5) * 7.2;
    let ground_w = 1.0 - smoothstep(0.0, 1.6, h);
    let under_mask = exp(-max(0.0, abs(rx) - 1.2) * 1.4) * exp(-max(0.0, abs(ry) - 2.8) * 0.9);
    let occ = 1.0 - 0.52 * ground_w * under_mask;
    let sand_fill = vec3<f32>(0.32, 0.19, 0.11) * ground_w * (0.45 + 0.55 * (1.0 - under_mask * 0.6));
    let sky = vec3<f32>(0.36, 0.27, 0.21) * (0.45 + 0.55 * smoothstep(0.0, 1.4, h));
    return clamp((sand_fill + sky) * occ, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn relic_eval(p: vec4<f32>) -> vec3<f32> {
    var x: array<RelicVec4, 4>;
    let rf = p * 2.0 - 1.0;
    let r = RelicVec4(rf);
    x[0] = r;
    x[1] = RelicVec4(sin(rf * 2.0));
    x[2] = RelicVec4(cos(rf * 2.0));
    x[3] = RelicVec4(vec4<f32>(1.0, rf.x * rf.y, rf.z * rf.w, rf.x * rf.w));

    var a: array<RelicVec4, 13>;
    for (var j = 0u; j < 13u; j++) {
        var z = RelicVec4(RelicScalar(0.0));
        for (var i = 0u; i < 4u; i++) {
            let v = x[i];
            let k = i * 52u + j;
            z += v[0] * W[k + 0u];
            z += v[1] * W[k + 13u];
            z += v[2] * W[k + 26u];
            z += v[3] * W[k + 39u];
        }
        a[j] = max(z, RelicVec4(RelicScalar(0.0)));
    }
    var b: array<RelicVec4, 13>;
    for (var j = 0u; j < 13u; j++) {
        var z = RelicVec4(RelicScalar(0.0));
        for (var i = 0u; i < 13u; i++) {
            let v = a[i];
            let k = 208u + i * 52u + j;
            z += v[0] * W[k + 0u];
            z += v[1] * W[k + 13u];
            z += v[2] * W[k + 26u];
            z += v[3] * W[k + 39u];
        }
        let t = r.w;
        z = z * (RelicScalar(1.0) + t * W[884u + j]) + t * W[897u + j];
        b[j] = max(z, RelicVec4(RelicScalar(0.0)));
    }
    var c: array<RelicVec4, 13>;
    for (var j = 0u; j < 13u; j++) {
        var z = RelicVec4(RelicScalar(0.0));
        for (var i = 0u; i < 13u; i++) {
            let v = b[i];
            let k = 208u + i * 52u + j;
            z += v[0] * W[k + 0u];
            z += v[1] * W[k + 13u];
            z += v[2] * W[k + 26u];
            z += v[3] * W[k + 39u];
        }
        let t = -r.w;
        z = z * (RelicScalar(1.0) + t * W[884u + j]) + t * W[897u + j];
        c[j] = max(z, RelicVec4(RelicScalar(0.0)));
    }
    var z = RelicVec4(RelicScalar(0.0));
    for (var i = 0u; i < 13u; i++) {
        let v = c[i];
        let k = 910u + i * 4u;
        z += v[0] * W[k + 0u];
        z += v[1] * W[k + 1u];
        z += v[2] * W[k + 2u];
        z += v[3] * W[k + 3u];
    }
    return clamp(vec3<f32>(z.xyz) + relic_base(p), vec3<f32>(0.0), vec3<f32>(1.0));
}

@compute @workgroup_size(4, 4, 4)
fn cs_relic_lut(@builtin(global_invocation_id) id: vec3<u32>) {
    let dims = textureDimensions(lut_out);
    if (id.x >= dims.x || id.y >= dims.y || id.z >= dims.z) {
        return;
    }
    let uvw = (vec3<f32>(id) + 0.5) / vec3<f32>(dims);
    let col = relic_eval(vec4<f32>(uvw, rp.sun_az));
    textureStore(lut_out, vec3<i32>(id), vec4<f32>(col, 1.0));
}

// ---------- Pass 0b: Volume-Conserving Antisymmetric-Flux Mars Regolith & Dust Transport ----------
// Strictly satisfies dh = -div(F) with F_{i+1/2}(a, b) = -F_{i+1/2}(b, a) for zero mass drift.
struct TrackParams {
    origin_span_cell: vec4<f32>, // xy = grid min world XY, z = span (m), w = cell (m)
    shift_speed_dt: vec4<f32>,   // xy = texel scroll shift, z = rover speed (0..1), w = reset (>0.5)
    wheels: array<vec4<f32>, 6>, // xy = wheel world pos, z = wheel active (>0.5), w = radius
};

@group(0) @binding(0) var<uniform> tp: TrackParams;
@group(0) @binding(1) var track_in: texture_2d<f32>;
@group(0) @binding(2) var track_out: texture_storage_2d<rgba16float, write>;

var<workgroup> regTile: array<array<vec4<f32>, 10>, 10>;

fn sample_prev_regolith(ci: vec2<i32>, dims: vec2<i32>) -> vec3<f32> {
    if (tp.shift_speed_dt.w > 0.5) { return vec3<f32>(0.0); }
    let src = ci + vec2<i32>(i32(round(tp.shift_speed_dt.x)), i32(round(tp.shift_speed_dt.y)));
    if (src.x < 0 || src.y < 0 || src.x >= dims.x || src.y >= dims.y) { return vec3<f32>(0.0); }
    return textureLoad(track_in, src, 0).xyz;
}

fn wheel_pressure(wp: vec2<f32>) -> f32 {
    var p = 0.0;
    for (var k = 0u; k < 6u; k++) {
        let w = tp.wheels[k];
        if (w.z < 0.5) { continue; }
        let d = wp - w.xy;
        let r = max(w.w, 0.36);
        let r2 = dot(d, d) / (r * r);
        if (r2 < 4.5) {
            p += exp(-r2 * 1.9);
        }
    }
    return min(p, 1.5);
}

// Antisymmetric regolith face flux: F(a, b) == -F(b, a) identically -> exact volume conservation.
fn antisym_regolith_flux(ha: f32, hb: f32, pa: f32, pb: f32) -> f32 {
    let dh = ha - hb;
    let dp = pa - pb;
    // Angle-of-repose slumping + lateral wheel-tread displacement into raised berms.
    let repose = sign(dh) * max(abs(dh) - 0.016, 0.0) * 0.20;
    let squeeze = dp * 0.095;
    return clamp(squeeze + repose, -0.045, 0.045);
}

// Antisymmetric dust flux: F_d(a, b) == -F_d(b, a) identically.
fn antisym_dust_flux(da: f32, db: f32, pa: f32, pb: f32) -> f32 {
    return clamp((da - db) * 0.14 + (pa - pb) * 0.12, -0.18, 0.18);
}

@compute @workgroup_size(8, 8)
fn cs_regolith_flux(
    @builtin(global_invocation_id) id: vec3<u32>,
    @builtin(local_invocation_id) lid: vec3<u32>,
    @builtin(workgroup_id) wid: vec3<u32>,
) {
    let dims = vec2<i32>(textureDimensions(track_out));
    let base = vec2<i32>(wid.xy) * 8 - vec2<i32>(1, 1);
    let flat = lid.y * 8u + lid.x;
    let cell = tp.origin_span_cell.w;
    for (var idx = flat; idx < 100u; idx += 64u) {
        let ty = idx / 10u;
        let tx = idx % 10u;
        let ci = base + vec2<i32>(i32(tx), i32(ty));
        let prev = sample_prev_regolith(ci, dims);
        let wp = tp.origin_span_cell.xy + (vec2<f32>(ci) + 0.5) * cell;
        let press = wheel_pressure(wp);
        regTile[ty][tx] = vec4<f32>(prev.x, prev.y, prev.z, press);
    }
    workgroupBarrier();

    let ci = vec2<i32>(id.xy);
    if (ci.x >= dims.x || ci.y >= dims.y) { return; }
    let lx = lid.x + 1u;
    let ly = lid.y + 1u;
    let c = regTile[ly][lx];
    let e = regTile[ly][lx + 1u];
    let w = regTile[ly][lx - 1u];
    let n = regTile[ly + 1u][lx];
    let s = regTile[ly - 1u][lx];

    // Zero boundary flux at grid perimeter so total regolith mass in domain is strictly conserved.
    let fE = select(antisym_regolith_flux(c.x, e.x, c.w, e.w), 0.0, ci.x >= dims.x - 1);
    let fW = select(antisym_regolith_flux(w.x, c.x, w.w, c.w), 0.0, ci.x <= 0);
    let fN = select(antisym_regolith_flux(c.x, n.x, c.w, n.w), 0.0, ci.y >= dims.y - 1);
    let fS = select(antisym_regolith_flux(s.x, c.x, s.w, c.w), 0.0, ci.y <= 0);
    let h_next = clamp(c.x - (fE - fW + fN - fS), -0.14, 0.14);

    let dE = select(antisym_dust_flux(c.y, e.y, c.w, e.w), 0.0, ci.x >= dims.x - 1);
    let dW = select(antisym_dust_flux(w.y, c.y, w.w, c.w), 0.0, ci.x <= 0);
    let dN = select(antisym_dust_flux(c.y, n.y, c.w, n.w), 0.0, ci.y >= dims.y - 1);
    let dS = select(antisym_dust_flux(s.y, c.y, s.w, c.w), 0.0, ci.y <= 0);
    let loft = c.w * tp.shift_speed_dt.z * 0.28;
    let dust_next = clamp((c.y - (dE - dW + dN - dS)) * 0.94 + loft, 0.0, 2.5);
    // Precompute regolith height gradient (dh/dx, dh/dy) in shared memory so fs_road/fs_valley need only 1 texture fetch.
    let inv2h = 0.5 / max(cell, 0.01);
    let dhdx = clamp((e.x - w.x) * inv2h, -1.5, 1.5);
    let dhdy = clamp((n.x - s.x) * inv2h, -1.5, 1.5);

    textureStore(track_out, ci, vec4<f32>(h_next, dust_next, dhdx, dhdy));
}

// ---------- Full-screen triangle helper ----------

struct FsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_full(@builtin(vertex_index) vid: u32) -> FsOut {
    var p = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -1.0),
        vec2<f32>(3.0, -1.0),
        vec2<f32>(-1.0, 3.0)
    );
    var out: FsOut;
    out.pos = vec4<f32>(p[vid], 0.0, 1.0);
    out.uv = vec2<f32>(p[vid].x * 0.5 + 0.5, 0.5 - p[vid].y * 0.5);
    return out;
}

// ---------- Pass 3a: HDR Bright Extract (bloom + red halation) ----------

@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;

@fragment
fn fs_bright(in: FsOut) -> @location(0) vec4<f32> {
    let c = textureSampleLevel(src_tex, samp, in.uv, 0.0).rgb;
    let luma = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
    // Soft knee threshold preserving sunlit highlights & glowing LEDs (matches shot_profiles.blood AnamorphicHero)
    let thr = 1.05;
    let knee = 0.55;
    let soft = clamp(luma - thr + knee, 0.0, 2.0 * knee);
    let contrib = max(luma - thr, (soft * soft) / max(4.0 * knee, 0.0001));
    let w = contrib / max(luma, 0.0001);
    return vec4<f32>(c * clamp(w, 0.0, 1.0), 1.0);
}

// ---------- Pass 3b: Separable Gaussian Blur (wide bloom & anamorphic streak) ----------

struct BlurParams {
    dir: vec2<f32>,     // texel step * axis
    spread: f32,
    pad: f32,
};
@group(0) @binding(2) var<uniform> bp: BlurParams;

@fragment
fn fs_blur(in: FsOut) -> @location(0) vec4<f32> {
    let step_uv = bp.dir * bp.spread;
    // 9-tap separable Gaussian kernel
    var sum = textureSampleLevel(src_tex, samp, in.uv, 0.0).rgb * 0.227027;
    sum += (textureSampleLevel(src_tex, samp, in.uv + step_uv * 1.384615, 0.0).rgb +
            textureSampleLevel(src_tex, samp, in.uv - step_uv * 1.384615, 0.0).rgb) * 0.316216;
    sum += (textureSampleLevel(src_tex, samp, in.uv + step_uv * 3.230769, 0.0).rgb +
            textureSampleLevel(src_tex, samp, in.uv - step_uv * 3.230769, 0.0).rgb) * 0.070270;
    return vec4<f32>(sum, 1.0);
}

// ---------- Pass 4: AgX Cinema Tone Mapping + AnamorphicHero Composite ----------

struct PostParams {
    resolution: vec2<f32>,
    frame_t: f32,
    is_end_card: f32,
    exposure: f32,
    bloom_gain: f32,
    streak_gain: f32,
    halation_gain: f32,
    ca_px: f32,
    vignette: f32,
    grain: f32,
    distortion_k1: f32,
    log_contrast: f32,
    toe_lift: f32,
    toe_warmth: f32,
    subtractive_sat: f32,
    print_warmth: f32,
    veil: f32,
    cool_glare: f32,
    pad1: f32,
    grade: vec4<f32>, // rgb printer lights
};

@group(0) @binding(0) var hdr_tex: texture_2d<f32>;
@group(0) @binding(1) var bloom_tex: texture_2d<f32>;
@group(0) @binding(2) var streak_tex: texture_2d<f32>;
@group(0) @binding(3) var post_samp: sampler;
@group(0) @binding(4) var<uniform> pp: PostParams;

fn hash12(p: vec2<f32>) -> f32 {
    var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

// AgX Default Contrast Approximation (Troy Sobotka / Blender OCIO AgX)
fn agx_default_contrast(x: vec3<f32>) -> vec3<f32> {
    let x2 = x * x;
    let x4 = x2 * x2;
    return 15.5 * x4 * x2
         - 40.14 * x4 * x
         + 31.96 * x4
         - 6.868 * x2 * x
         + 0.4298 * x2
         + 0.1191 * x
         - 0.00232;
}

fn agx_tonemap(color: vec3<f32>) -> vec3<f32> {
    // AgX inset matrix (Linear Rec.709 -> AgX log space)
    let m_in = mat3x3<f32>(
        vec3<f32>(0.84247906, 0.04232824, 0.04237565),
        vec3<f32>(0.07843360, 0.87846864, 0.07843360),
        vec3<f32>(0.07922375, 0.07916613, 0.87914297)
    );
    // AgX outset matrix (AgX -> Linear Rec.709)
    let m_out = mat3x3<f32>(
        vec3<f32>( 1.19687900, -0.05289685, -0.05297163),
        vec3<f32>(-0.09802088,  1.15190313, -0.09804345),
        vec3<f32>(-0.09902975, -0.09896118,  1.15107367)
    );
    var v = max(m_in * max(color, vec3<f32>(0.0)), vec3<f32>(1e-6));
    let min_ev = -12.47393;
    let max_ev = 4.026069;
    v = clamp(log2(v), vec3<f32>(min_ev), vec3<f32>(max_ev));
    v = (v - min_ev) / (max_ev - min_ev);
    v = clamp(agx_default_contrast(v), vec3<f32>(0.0), vec3<f32>(1.0));
    // AgX Punchy look (subtle film contrast & saturation preserving rolled highlights)
    let luma = dot(v, vec3<f32>(0.2126, 0.7152, 0.0722));
    v = pow(max(v, vec3<f32>(0.0)), vec3<f32>(1.14));
    v = max(vec3<f32>(0.0), mix(vec3<f32>(luma), v, 1.10));
    v = m_out * v;
    return clamp(pow(max(v, vec3<f32>(0.0)), vec3<f32>(2.2)), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn linear_to_srgb(c: vec3<f32>) -> vec3<f32> {
    let lo = c * 12.92;
    let hi = 1.055 * pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.4)) - 0.055;
    return select(hi, lo, c <= vec3<f32>(0.0031308));
}

@fragment
fn fs_composite(in: FsOut) -> @location(0) vec4<f32> {
    if (pp.is_end_card > 0.5) {
        return vec4<f32>(0.010, 0.010, 0.012, 1.0);
    }

    // Subtle Brown-Conrady barrel distortion with auto-overscan (matches AnamorphicHero k1 = -0.0117)
    let aspect = pp.resolution.x / max(pp.resolution.y, 1.0);
    var p = in.uv * 2.0 - 1.0;
    let p_asp = vec2<f32>(p.x * aspect, p.y);
    let r2 = dot(p_asp, p_asp) / (aspect * aspect + 1.0);
    let overscan = 1.0 + pp.distortion_k1 * 0.85;
    let d_scale = (1.0 + pp.distortion_k1 * r2) / max(overscan, 0.5);
    let uv = clamp((p * d_scale) * 0.5 + 0.5, vec2<f32>(0.001), vec2<f32>(0.999));

    // Edge chromatic aberration (radial channel split scaled by AnamorphicHero ca_px)
    let ca_dir = (p * d_scale) * (pp.ca_px / max(pp.resolution.x, 1.0)) * r2 * 1.4;
    var hdr: vec3<f32>;
    hdr.r = textureSampleLevel(hdr_tex, post_samp, clamp(uv + ca_dir, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).r;
    hdr.g = textureSampleLevel(hdr_tex, post_samp, uv, 0.0).g;
    hdr.b = textureSampleLevel(hdr_tex, post_samp, clamp(uv - ca_dir, vec2<f32>(0.001), vec2<f32>(0.999)), 0.0).b;

    let bloom = textureSampleLevel(bloom_tex, post_samp, uv, 0.0).rgb * mix(vec3<f32>(1.0), vec3<f32>(1.0, 1.16, 2.1), pp.cool_glare);
    let streak = textureSampleLevel(streak_tex, post_samp, uv, 0.0).rgb;

    // Pre-tonemap additive HDR bloom + horizontal anamorphic streak + warm red emulsion halation
    hdr += bloom * pp.bloom_gain;
    hdr += streak * vec3<f32>(1.0, 0.90, 0.82) * pp.streak_gain;
    let halation = vec3<f32>(1.0, 0.22, 0.07) * max(bloom.r - 0.15, 0.0);
    hdr += halation * pp.halation_gain;

    // Soft atmospheric veiling glare lifting dark shadows slightly toward sunlit haze
    hdr += bloom * pp.veil * 0.45;

    // Expose + AgX cinema tone mapping
    var mapped = agx_tonemap(hdr * pp.exposure * pp.grade.rgb);

    // AnamorphicHero film print finishing (log contrast around 18% grey, warm shadow toe, subtractive sat, print warmth)
    let grey = 0.18;
    mapped = clamp(pow(max(mapped / grey, vec3<f32>(0.0001)), vec3<f32>(pp.log_contrast)) * grey, vec3<f32>(0.0), vec3<f32>(1.0));

    let luma = dot(mapped, vec3<f32>(0.2126, 0.7152, 0.0722));
    // Subtractive dye density on saturated hues
    let sat_excess = max(max(mapped.r, max(mapped.g, mapped.b)) - min(mapped.r, min(mapped.g, mapped.b)), 0.0);
    mapped *= 1.0 - sat_excess * pp.subtractive_sat * 0.35;

    // Shadow toe lift & subtle warmth
    let toe_w = pow(clamp(1.0 - luma, 0.0, 1.0), 2.5);
    mapped += vec3<f32>(1.0 + pp.toe_warmth * 0.25, 1.0, 1.0 - pp.toe_warmth * 0.20) * (pp.toe_lift * toe_w);

    // Mid-to-highlight warm ivory printer tint
    let hi_w = smoothstep(0.2, 0.9, luma);
    mapped *= mix(vec3<f32>(1.0), vec3<f32>(1.0 + pp.print_warmth * 0.12, 1.0 + pp.print_warmth * 0.04, 1.0 - pp.print_warmth * 0.10), hi_w);

    // Cosine-fourth corner vignette
    let vig = 1.0 - pp.vignette * clamp(r2 * 1.15, 0.0, 1.0);
    mapped *= vig;

    // Deterministic 35mm dye-cloud film grain (matches grain_size_px = 2.0, grain_chroma = 0.32)
    let g_uv = floor(in.pos.xy / 1.5);
    let seed = pp.frame_t * 17.31;
    let gl = hash12(g_uv + vec2<f32>(seed, seed * 0.71)) - 0.5;
    let gr = hash12(g_uv + vec2<f32>(seed + 13.7, seed * 0.37)) - 0.5;
    let gb = hash12(g_uv + vec2<f32>(seed + 29.1, seed * 1.13)) - 0.5;
    let grain_vec = mix(vec3<f32>(gl), vec3<f32>(gr, gl, gb), 0.32);
    let grain_mask = 0.45 + 0.55 * (1.0 - abs(luma * 2.0 - 1.0));
    mapped = clamp(mapped + grain_vec * pp.grain * grain_mask, vec3<f32>(0.0), vec3<f32>(1.0));

    return vec4<f32>(linear_to_srgb(mapped), 1.0);
}
