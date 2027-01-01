// Linear scene values. The light is a rectangle parallel to the XZ plane.
struct StudioParams {
    light: vec3f, power: f32,
    tint: vec3f, roughness: f32,
    extent: vec2f, ior: f32, transmission: f32,
}
@group(0) @binding(0) var<uniform> studio: StudioParams;

fn schlick(f0: f32, cosine: f32) -> f32 {
    return f0 + (1.0 - f0) * pow(1.0 - clamp(cosine, 0.0, 1.0), 5.0);
}

fn environment(ray: vec3f) -> vec3f {
    let horizon = smoothstep(-0.25, 0.65, ray.y);
    let card = smoothstep(0.95, 0.99, abs(ray.x)) * 2.0;
    return mix(vec3f(0.045, 0.055, 0.08), vec3f(0.62, 0.74, 0.95), horizon) + vec3f(card);
}

// n faces outward. v points from the surface to the eye.
fn pbr_studio(p: vec3f, n: vec3f, v: vec3f) -> vec3f {
    let ior = max(studio.ior, 1.0);
    let ratio = (ior - 1.0) / (ior + 1.0);
    let f0 = ratio * ratio;
    let entering = dot(n, v) >= 0.0;
    let normal = select(-n, n, entering);
    let nv = max(dot(normal, v), 0.0001);
    let transmitted = refract(-v, normal, select(ior, 1.0 / ior, entering));
    let fresnel = select(1.0, schlick(f0, nv), dot(transmitted, transmitted) > 0.0);
    let glass = clamp(studio.transmission, 0.0, 1.0);
    let diffuse = studio.tint * (1.0 - glass);
    var result = environment(reflect(-v, normal)) * fresnel
        + (1.0 - fresnel) * (environment(transmitted) * studio.tint * glass + diffuse * 0.07);
    let a = pow(clamp(studio.roughness, 0.06, 1.0), 2.0);
    let a2 = a * a;
    let area = abs(studio.extent.x * studio.extent.y);
    for (var y = 0; y < 5; y++) {
        for (var x = 0; x < 5; x++) {
            let uv = ((vec2f(f32(x), f32(y)) + 0.5) / 5.0 - 0.5) * studio.extent;
            let delta = studio.light + vec3f(uv.x, 0.0, uv.y) - p;
            let d2 = max(dot(delta, delta), 0.0001);
            let l = delta * inverseSqrt(d2);
            let nl = dot(normal, l);
            if (nl <= 0.0 || l.y <= 0.0) { continue; }
            let h = normalize(l + v);
            let nh = clamp(dot(normal, h), 0.0, 1.0);
            let f = schlick(f0, dot(v, h));
            let denom = 1.0 + nh * nh * (a2 - 1.0);
            let ggx = a2 / (3.14159265 * denom * denom);
            let visibility = 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2)
                + nv * sqrt(nl * nl * (1.0 - a2) + a2));
            let brdf = diffuse * ((1.0 - f) / 3.14159265) + vec3f(f * ggx * visibility);
            result += brdf * (studio.power * area * nl * l.y / (25.0 * d2));
        }
    }
    return result;
}

// A unit sphere preview. Mesh shaders can call pbr_studio directly.
struct Preview { @builtin(position) position: vec4f, @location(0) xy: vec2f }
@vertex fn preview_vs(@builtin(vertex_index) i: u32) -> Preview {
    let xy = vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0;
    return Preview(vec4f(xy, 0.0, 1.0), xy * 1.3);
}
@fragment fn preview_fs(in: Preview) -> @location(0) vec4f {
    let r2 = dot(in.xy, in.xy);
    if (r2 > 1.0) { return vec4f(vec3f(0.025, 0.032, 0.05) * (1.0 + in.xy.y * 0.5), 1.0); }
    let p = vec3f(in.xy, sqrt(1.0 - r2));
    return vec4f(pbr_studio(p, p, vec3f(0.0, 0.0, 1.0)), 1.0);
}
