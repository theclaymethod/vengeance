// Pilot 01: Hybrid Analytic-Microfacet + Residual BRDF (840-1,600 B target).
// Domain p = (theta_h, theta_d, phi_d, roughness) in [0,1]^4 (Rusinkiewicz half-diff).
// base(p): explicit GGX + Smith G + Schlick Fresnel single-scatter microfacet lobe.
// teacher(p): 16-sample Kulla-Conty multi-scattering energy compensation +
// Charlie velvet grazing sheen + Oren-Nayar retro-reflective micro-shadowing.

fn ggxD(nh:f32, a2:f32)->f32 {
    let denom = nh * nh * (a2 - 1.0) + 1.0;
    return a2 / (3.14159265 * denom * denom + 1e-5);
}

fn smithG1(nx:f32, a2:f32)->f32 {
    let nx2 = max(nx * nx, 1e-4);
    let tan2 = max(0.0, (1.0 - nx2) / nx2);
    return 2.0 / (1.0 + sqrt(1.0 + a2 * tan2));
}

fn schlickF(vh:f32, f0:vec3f)->vec3f {
    let m = clamp(1.0 - vh, 0.0, 1.0);
    let m2 = m * m;
    return f0 + (vec3f(1.0) - f0) * (m2 * m2 * m);
}

fn halfDiffCosines(p:vec4f)->vec4f {
    let th = p.x * 1.48;
    let td = p.y * 1.48;
    let pd = p.z * 6.2831853;
    let sh = sin(th);
    let ch = cos(th);
    let sd = sin(td);
    let cd = cos(td);
    let cp = cos(pd);
    let sp = sin(pd);
    // Tangent frame with h = (sh, 0, ch), t_h = (ch, 0, -sh), b_h = (0, 1, 0).
    let wi = normalize(vec3f(sh * cd + ch * cp * sd, sp * sd, ch * cd - sh * cp * sd));
    let wo = normalize(vec3f(sh * cd - ch * cp * sd, -sp * sd, ch * cd + sh * cp * sd));
    let nl = clamp(wi.z, 0.02, 1.0);
    let nv = clamp(wo.z, 0.02, 1.0);
    let nh = clamp(ch, 0.02, 1.0);
    let vh = clamp(cd, 0.02, 1.0);
    return vec4f(nl, nv, nh, vh);
}

fn tonemapBrdf(c:vec3f)->vec3f {
    let safe = max(c, vec3f(0.0));
    return clamp(safe / (vec3f(1.0) + safe), vec3f(0.0), vec3f(1.0));
}

fn base(p:vec4f)->vec3f {
    let ang = halfDiffCosines(p);
    let nl = ang.x;
    let nv = ang.y;
    let nh = ang.z;
    let vh = ang.w;
    let rough = mix(0.06, 0.96, p.w);
    let alpha = rough * rough;
    let a2 = alpha * alpha;
    let f0 = vec3f(0.58, 0.36, 0.24);
    let albedo = vec3f(0.26, 0.14, 0.11);
    let d = ggxD(nh, a2);
    let g = smithG1(nl, a2) * smithG1(nv, a2);
    let f = schlickF(vh, f0);
    let spec = (d * g) * f / max(4.0 * nl * nv, 0.04);
    let diff = (vec3f(1.0) - f) * albedo * (nl / 3.14159265);
    return tonemapBrdf((spec * nl + diff) * 1.15);
}
// --- teacher ---
fn ggxDirectionalAlbedo(mu:f32, a2:f32)->f32 {
    let sinV = sqrt(max(0.0, 1.0 - mu * mu));
    let gV = smithG1(mu, a2);
    var acc = 0.0;
    for (var i = 0u; i < 16u; i++) {
        let u1 = (f32(i) + 0.5) / 16.0;
        let u2 = fract(f32(i) * 0.61803399 + 0.31);
        let cosT = sqrt(max(0.0, (1.0 - u1) / (1.0 + (a2 - 1.0) * u1)));
        let sinT = sqrt(max(0.0, 1.0 - cosT * cosT));
        let phi = 6.2831853 * u2;
        let h = vec3f(sinT * cos(phi), sinT * sin(phi), cosT);
        let v = vec3f(sinV, 0.0, mu);
        let vh = dot(v, h);
        let l = 2.0 * vh * h - v;
        if (l.z > 0.001 && vh > 0.001) {
            let gL = smithG1(l.z, a2);
            let weight = (gL * vh) / max(mu * cosT, 0.02);
            acc += clamp(gV * weight, 0.0, 1.6);
        }
    }
    return clamp(acc / 16.0, 0.02, 0.995);
}

fn charlieSheen(nh:f32, nl:f32, nv:f32, rough:f32)->f32 {
    let a = max(rough * rough, 0.08);
    let invA = 1.0 / a;
    let sin2h = max(1e-4, 1.0 - nh * nh);
    let dCharlie = (2.0 + invA) * pow(sin2h, 0.5 * invA) / 6.2831853;
    let vis = 1.0 / max(4.0 * (nl + nv - nl * nv), 0.12);
    return clamp(dCharlie * vis * nl, 0.0, 1.4);
}

fn teacher(p:vec4f)->vec3f {
    let ang = halfDiffCosines(p);
    let nl = ang.x;
    let nv = ang.y;
    let nh = ang.z;
    let vh = ang.w;
    let rough = mix(0.06, 0.96, p.w);
    let alpha = rough * rough;
    let a2 = alpha * alpha;
    let f0 = vec3f(0.58, 0.36, 0.24);
    let albedo = vec3f(0.26, 0.14, 0.11);

    // Single-scatter microfacet lobe (same core as analytic base).
    let d = ggxD(nh, a2);
    let g = smithG1(nl, a2) * smithG1(nv, a2);
    let f = schlickF(vh, f0);
    let singleSpec = (d * g) * f / max(4.0 * nl * nv, 0.04);

    // Kulla-Conty 16-sample directional albedo + multi-scatter energy compensation.
    let eL = ggxDirectionalAlbedo(nl, a2);
    let eV = ggxDirectionalAlbedo(nv, a2);
    let eAvg = clamp(1.0 - 0.52 * rough * rough / (1.0 + 0.45 * rough), 0.18, 0.98);
    let fAvg = f0 + (vec3f(1.0) - f0) / 21.0;
    let fMs = (fAvg * fAvg * eAvg) / max(vec3f(1.0) - fAvg * (1.0 - eAvg), vec3f(0.05));
    let kMs = (1.0 - eL) * (1.0 - eV) / max(3.14159265 * (1.0 - eAvg), 0.08);
    let multiSpec = fMs * kMs;

    // Charlie grazing velvet sheen tinted warm-rose.
    let sheenColor = vec3f(0.46, 0.30, 0.26);
    let sheen = sheenColor * charlieSheen(nh, nl, nv, mix(0.25, 0.85, rough)) * (0.28 + 0.52 * rough);

    // Retro-reflective micro-shadowing (Oren-Nayar / cavity back-scatter).
    let sig2 = rough * rough;
    let orenA = 1.0 - 0.5 * sig2 / (sig2 + 0.33);
    let orenB = 0.45 * sig2 / (sig2 + 0.09);
    let cosPhi = cos(p.z * 6.2831853);
    let sinMax = sqrt(max(0.0, 1.0 - min(nl, nv) * min(nl, nv)));
    let tanMin = sqrt(max(0.0, 1.0 - max(nl, nv) * max(nl, nv))) / max(max(nl, nv), 0.05);
    let retro = orenA + orenB * max(0.0, cosPhi) * sinMax * tanMin;
    let diff = (vec3f(1.0) - f) * albedo * (nl * retro / 3.14159265);

    return tonemapBrdf(((singleSpec + multiSpec) * nl + diff + sheen) * 1.15);
}
