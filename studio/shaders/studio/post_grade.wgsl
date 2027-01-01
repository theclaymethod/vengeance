struct Grade { exposure: f32, bloom: f32, threshold: f32, use_agx: u32 }
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var smooth_sampler: sampler;
@group(0) @binding(2) var<uniform> grade: Grade;

fn aces_fit(x: vec3f) -> vec3f {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3f(0.0), vec3f(1.0));
}

// AgX default contrast approximation in log exposure space.
fn agx(x: vec3f) -> vec3f {
    let inset = mat3x3f(vec3f(0.842479, 0.042328, 0.042376),
        vec3f(0.078433, 0.878469, 0.078434), vec3f(0.079223, 0.079166, 0.879143));
    let outset = mat3x3f(vec3f(1.196879, -0.052896, -0.052972),
        vec3f(-0.098020, 1.151903, -0.098043), vec3f(-0.099029, -0.098961, 1.151073));
    let t = clamp((log2(max(inset * x, vec3f(1e-8))) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
    let t2 = t * t;
    let t4 = t2 * t2;
    let y = 15.5*t4*t2 - 40.14*t4*t + 31.96*t4 - 6.868*t2*t + 0.4298*t2 + 0.1191*t - 0.00232;
    return pow(clamp(outset * y, vec3f(0.0), vec3f(1.0)), vec3f(2.2));
}

@vertex fn grade_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
    let xy = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
    return vec4f(xy, 0.0, 1.0);
}

@fragment fn grade_fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
    let step_uv = 1.0 / vec2f(textureDimensions(hdr));
    let uv = pos.xy * step_uv;
    var halo = vec3f(0.0);
    for (var y = -2; y <= 2; y++) {
        for (var x = -2; x <= 2; x++) {
            let offset = vec2f(f32(x), f32(y));
            let sample_rgb = textureSampleLevel(hdr, smooth_sampler, uv + offset * step_uv * 2.0, 0.0).rgb;
            let weight = f32((3 - abs(x)) * (3 - abs(y))) / 81.0;
            halo += weight * max(sample_rgb - vec3f(grade.threshold), vec3f(0.0));
        }
    }
    let scene = textureSampleLevel(hdr, smooth_sampler, uv, 0.0).rgb + grade.bloom * halo;
    let exposed = max(scene * exp2(grade.exposure), vec3f(0.0));
    var mapped = aces_fit(exposed);
    if (grade.use_agx != 0u) { mapped = agx(exposed); }
    let srgb = select(12.92 * mapped, 1.055 * pow(mapped, vec3f(1.0 / 2.4)) - 0.055, mapped > vec3f(0.0031308));
    return vec4f(srgb, 1.0);
}
