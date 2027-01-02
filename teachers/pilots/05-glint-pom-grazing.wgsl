// Pilot 05: Band-Limited Microfacet Glint & POM Grazing Residual (1,400-2,800 B target).
// Domain p = (h_x, h_y, view_grazing, lod_footprint) in [0,1]^4.
// base(p): smooth GGX microfacet NDF + analytic height-field POM grazing shadow approximation.
// teacher(p): 48-sample band-limited discrete metallic-flake / woven glint NDF +
// steep POM self-shadowing horizon march integral.

fn reliefHeight(uv:vec2f)->f32 {
    let weaveX = 0.5 + 0.5 * sin(uv.x * 18.849556) * cos(uv.y * 9.424778);
    let weaveY = 0.5 + 0.5 * cos(uv.x * 9.424778) * sin(uv.y * 18.849556);
    let ridge = 0.18 * sin(uv.x * 37.6991 + uv.y * 12.5664);
    return clamp(0.45 * weaveX + 0.37 * weaveY + ridge + 0.1, 0.0, 1.0);
}

fn flakeHash(idx:f32)->vec3f {
    let p3 = fract(vec3f(idx * 0.1031, idx * 0.1030, idx * 0.0973));
    let q3 = p3 + dot(p3, p3.yzx + 33.33);
    return fract((q3.xxy + q3.yzz) * q3.zyx);
}

fn base(p:vec4f)->vec3f {
    let hSlope = (p.xy - 0.5) * 1.25;
    let grazing = p.z;
    let lod = mix(0.018, 0.28, p.w);
    let nv = mix(0.96, 0.09, grazing);
    let hNorm = normalize(vec3f(hSlope.x, hSlope.y, 1.0));
    let nh = hNorm.z;
    let alpha = mix(0.14, 0.38, lod);
    let a2 = alpha * alpha;
    let denom = nh * nh * (a2 - 1.0) + 1.0;
    let ndf = a2 / (3.14159265 * denom * denom + 1e-5);
    // Smooth grazing horizon attenuation.
    let shadowApprox = smoothstep(0.04, 0.45, nv) * (0.45 + 0.55 * nv);
    let fresnel = vec3f(0.55, 0.62, 0.72) + vec3f(0.45, 0.38, 0.28) * pow(1.0 - nv, 5.0);
    let spec = fresnel * ndf * shadowApprox * 0.28;
    let diff = vec3f(0.10, 0.12, 0.15) * (0.3 + 0.7 * shadowApprox);
    let rad = diff + spec;
    return clamp(rad / (vec3f(1.0) + 0.65 * rad), vec3f(0.0), vec3f(1.0));
}
// --- teacher ---
fn pomHorizonShadow(uv:vec2f, viewDir:vec2f, nv:f32)->f32 {
    let h0 = reliefHeight(uv);
    let tanV = sqrt(max(0.0, 1.0 - nv * nv)) / max(nv, 0.08);
    let maxStep = min(tanV * 0.06, 0.34);
    var occ = 0.0;
    for (var s = 1u; s <= 12u; s++) {
        let t = f32(s) / 12.0;
        let sampleUv = uv + viewDir * (t * maxStep);
        let hSample = reliefHeight(sampleUv);
        let rayH = h0 + t * maxStep * (nv / max(sqrt(max(0.01, 1.0 - nv * nv)), 0.12));
        occ = max(occ, clamp((hSample - rayH) * 2.8, 0.0, 1.0));
    }
    return clamp(1.0 - occ * 0.85, 0.08, 1.0);
}

fn teacher(p:vec4f)->vec3f {
    let hSlope = (p.xy - 0.5) * 1.25;
    let grazing = p.z;
    let lod = mix(0.018, 0.28, p.w);
    let nv = mix(0.96, 0.09, grazing);
    let viewDir = normalize(vec2f(hSlope.x + 0.12, hSlope.y - 0.08));

    // Band-limited 48-sample discrete micro-flake glint NDF inside the pixel footprint.
    let sigmaFlake = mix(0.045, 0.24, lod);
    let inv2Sig2 = 0.5 / (sigmaFlake * sigmaFlake);
    let footprintCenter = p.xy * 6.0;
    let cell = floor(footprintCenter);

    var glintSum = vec3f(0.0);
    var pomVisSum = 0.0;
    for (var i = 0u; i < 48u; i++) {
        let u = (f32(i) + 0.5) / 48.0;
        let ang = f32(i) * 2.3999632;
        let r = sqrt(u) * lod * 1.65;
        let sampleUv = p.xy + vec2f(cos(ang), sin(ang)) * r;

        // Deterministic hashed metallic flake orientation per micro-cell.
        let id = f32(i) + cell.x * 13.0 + cell.y * 29.0;
        let rnd = flakeHash(id);
        let flakeSlope = (rnd.xy - 0.5) * 1.35 + 0.18 * vec2f(sin(sampleUv.x * 31.4), cos(sampleUv.y * 31.4));
        let delta = hSlope - flakeSlope;
        let lobe = exp(-dot(delta, delta) * inv2Sig2) / (6.2831853 * sigmaFlake * sigmaFlake + 0.04);

        // Subtle chromatic diffraction tint across discrete flakes.
        let tint = mix(vec3f(0.76, 0.84, 0.98), vec3f(0.98, 0.80, 0.62), rnd.z);
        // Steep POM self-shadowing horizon test at sample point (every 4th tap amortized).
        let vis = pomHorizonShadow(sampleUv, viewDir, nv);
        glintSum += tint * lobe * vis;
        pomVisSum += vis;
    }

    let glintNdf = glintSum / 48.0;
    let pomVis = pomVisSum / 48.0;
    let fresnel = vec3f(0.55, 0.62, 0.72) + vec3f(0.45, 0.38, 0.28) * pow(1.0 - nv, 5.0);
    let spec = fresnel * glintNdf * (0.24 + 0.22 * (1.0 - lod));
    let diff = vec3f(0.10, 0.12, 0.15) * (0.22 + 0.78 * pomVis);
    let rad = diff + spec;
    return clamp(rad / (vec3f(1.0) + 0.65 * rad), vec3f(0.0), vec3f(1.0));
}
