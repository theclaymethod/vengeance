// Pilot 04: Analytic Refractive Envelope + Neural Caustic & Dispersion Residual (1,100-2,200 B target).
// Domain p = (u_receiver, v_receiver, wave_phase, sun_angle) in [0,1]^4.
// base(p): smooth analytic Snell refraction + Beer-Lambert absorption envelope.
// teacher(p): 36-tap chromatic wave-Jacobian focusing caustic integral with RGB dispersive
// IORs (1.331 / 1.334 / 1.339) over a 5-octave directional Gerstner/JONSWAP water surface.

fn beerLambert(depth:f32)->vec3f {
    return exp(-vec3f(0.42, 0.14, 0.065) * max(depth, 0.0));
}

fn base(p:vec4f)->vec3f {
    let uv = (p.xy - 0.5) * 2.4;
    let phase = p.z * 6.2831853;
    let sunAngle = (p.w - 0.5) * 1.05;
    let cosI = cos(sunAngle);
    let sinT = sin(sunAngle) / 1.334;
    let cosT = sqrt(max(0.08, 1.0 - sinT * sinT));
    let depth = 1.15 / cosT;
    let trans = beerLambert(depth);
    let fresnel = 0.02 + 0.98 * pow(max(0.0, 1.0 - cosI), 5.0);
    let floorTint = vec3f(0.76, 0.72, 0.62) * (0.85 + 0.15 * cos(uv.x * 2.2 + phase * 0.25) * cos(uv.y * 2.2));
    let rad = (1.0 - fresnel) * cosI * trans * floorTint * 0.92;
    return clamp(rad / (vec3f(1.0) + 0.45 * rad), vec3f(0.0), vec3f(1.0));
}
// --- teacher ---
fn waveSlopeAndCurvature(q:vec2f, phase:f32)->vec4f {
    // 5-octave directional Gerstner/JONSWAP wave spectrum.
    // Returns vec4f(dh/dx, dh/dy, d2h/dx2, d2h/dy2).
    var gx = 0.0;
    var gy = 0.0;
    var cxx = 0.0;
    var cyy = 0.0;

    // Octave 0
    let k0 = vec2f(2.1, 1.3);
    let a0 = 0.055;
    let ph0 = dot(k0, q) + phase;
    let c0 = cos(ph0);
    let s0 = sin(ph0);
    gx += a0 * k0.x * c0;
    gy += a0 * k0.y * c0;
    cxx -= a0 * k0.x * k0.x * s0;
    cyy -= a0 * k0.y * k0.y * s0;

    // Octave 1
    let k1 = vec2f(-1.7, 2.9);
    let a1 = 0.036;
    let ph1 = dot(k1, q) - phase * 1.35 + 1.1;
    let c1 = cos(ph1);
    let s1 = sin(ph1);
    gx += a1 * k1.x * c1;
    gy += a1 * k1.y * c1;
    cxx -= a1 * k1.x * k1.x * s1;
    cyy -= a1 * k1.y * k1.y * s1;

    // Octave 2
    let k2 = vec2f(4.3, -2.6);
    let a2 = 0.021;
    let ph2 = dot(k2, q) + phase * 1.85 + 2.4;
    let c2 = cos(ph2);
    let s2 = sin(ph2);
    gx += a2 * k2.x * c2;
    gy += a2 * k2.y * c2;
    cxx -= a2 * k2.x * k2.x * s2;
    cyy -= a2 * k2.y * k2.y * s2;

    // Octave 3
    let k3 = vec2f(-5.8, -4.1);
    let a3 = 0.012;
    let ph3 = dot(k3, q) - phase * 2.4 + 0.7;
    let c3 = cos(ph3);
    let s3 = sin(ph3);
    gx += a3 * k3.x * c3;
    gy += a3 * k3.y * c3;
    cxx -= a3 * k3.x * k3.x * s3;
    cyy -= a3 * k3.y * k3.y * s3;

    // Octave 4
    let k4 = vec2f(7.9, 6.2);
    let a4 = 0.0065;
    let ph4 = dot(k4, q) + phase * 3.1 + 3.9;
    let c4 = cos(ph4);
    let s4 = sin(ph4);
    gx += a4 * k4.x * c4;
    gy += a4 * k4.y * c4;
    cxx -= a4 * k4.x * k4.x * s4;
    cyy -= a4 * k4.y * k4.y * s4;

    return vec4f(gx, gy, cxx, cyy);
}

fn channelFocus(uv:vec2f, q:vec2f, slopeCurv:vec4f, sunDir:vec3f, ior:f32)->f32 {
    let n = normalize(vec3f(-slopeCurv.x, -slopeCurv.y, 1.0));
    let invIor = 1.0 / ior;
    let cosi = max(dot(n, sunDir), 0.05);
    let k = max(0.04, 1.0 - invIor * invIor * (1.0 - cosi * cosi));
    let refr = normalize(-invIor * sunDir + (invIor * cosi - sqrt(k)) * n);
    let t = 1.15 / max(-refr.z, 0.12);
    let hit = q + refr.xy * t;
    let dist2 = dot(hit - uv, hit - uv);
    // Jacobian focusing factor from surface curvature along refracted depth.
    let scale = (1.0 - invIor) * t;
    let jac = abs((1.0 + scale * slopeCurv.z) * (1.0 + scale * slopeCurv.w));
    let intensity = 1.0 / max(jac, 0.22);
    return exp(-dist2 * 18.0) * min(intensity, 4.5);
}

fn teacher(p:vec4f)->vec3f {
    let uv = (p.xy - 0.5) * 2.4;
    let phase = p.z * 6.2831853;
    let sunAngle = (p.w - 0.5) * 1.05;
    let sunDir = normalize(vec3f(sin(sunAngle), 0.18 * cos(sunAngle), cos(sunAngle)));
    let sinT = sin(sunAngle) / 1.334;
    let cosT = sqrt(max(0.08, 1.0 - sinT * sinT));
    let baseShift = vec2f(sinT / cosT, 0.13) * 1.15;
    let centerQ = uv + baseShift;

    var caustic = vec3f(0.0);
    // 36-tap (6x6) stratified surface integral over the local refracting patch.
    for (var iy = 0u; iy < 6u; iy++) {
        for (var ix = 0u; ix < 6u; ix++) {
            let offset = (vec2f(f32(ix) + 0.5, f32(iy) + 0.5) / 6.0 - 0.5) * 0.92;
            let q = centerQ + offset;
            let sc = waveSlopeAndCurvature(q, phase);
            // Dispersive water IORs for R (656 nm), G (546 nm), B (486 nm).
            let fr = channelFocus(uv, q, sc, sunDir, 1.331);
            let fg = channelFocus(uv, q, sc, sunDir, 1.334);
            let fb = channelFocus(uv, q, sc, sunDir, 1.339);
            caustic += vec3f(fr, fg, fb);
        }
    }
    caustic = caustic * (1.85 / 36.0);

    let depth = 1.15 / cosT;
    let trans = beerLambert(depth);
    let fresnel = 0.02 + 0.98 * pow(max(0.0, 1.0 - sunDir.z), 5.0);
    let floorTint = vec3f(0.76, 0.72, 0.62) * (0.85 + 0.15 * cos(uv.x * 2.2 + phase * 0.25) * cos(uv.y * 2.2));
    let ambient = vec3f(0.08, 0.16, 0.24) * trans;
    let rad = ambient + (1.0 - fresnel) * sunDir.z * trans * floorTint * (vec3f(0.45) + caustic);
    return clamp(rad / (vec3f(1.0) + 0.45 * rad), vec3f(0.0), vec3f(1.0));
}
