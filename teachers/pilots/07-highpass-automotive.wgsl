// Pilot 07: High Pass Automotive & Wet-Road Relic Teacher (links Techniques #1 & #5).
// Target reuse: slop-city cars/roads, asphalt, the-relay, maverick.
// Domain p = (u_surface, view_elevation, lamp_yaw, wetness_lod) in [0,1]^4.
// base(p): single-lobe GGX + flat Schlick Fresnel + smooth wet asphalt approximation.
// teacher(p): dual-lobe clearcoat (rough=0.045 over 0.42-0.74 metallic base) +
// specular AA (a = sq(min(r*r + 0.0047, 1.0))) + angle-dependent paint flop
// (mix(0.70, 1.10, nv*nv)) + mip-locked 0.6 mm metallic flake glint integral +
// coarse-mip local neon/sky bounce (mix(ambient, probe*PI, 0.65)) +
// analytical overhead streetlamp light-strip ribbon + two-regime damp/puddle
// normal flattening (97% puddle flatness).

fn hpGgxD(nh:f32, a:f32)->f32 {
    let a2 = a * a;
    let d = nh * nh * (a2 - 1.0) + 1.0;
    return a2 / (3.14159265 * d * d + 1e-5);
}

fn hpSmithG(nl:f32, nv:f32, a:f32)->f32 {
    let a2 = a * a;
    let gl = 2.0 * nl / (nl + sqrt(a2 + (1.0 - a2) * nl * nl) + 1e-5);
    let gv = 2.0 * nv / (nv + sqrt(a2 + (1.0 - a2) * nv * nv) + 1e-5);
    return gl * gv;
}

fn hpFresnel(vh:f32, f0:vec3f)->vec3f {
    let m = clamp(1.0 - vh, 0.0, 1.0);
    let m2 = m * m;
    return f0 + (vec3f(1.0) - f0) * (m2 * m2 * m);
}

fn hpHash(x:vec2f)->vec3f {
    let p3 = fract(vec3f(x.x, x.y, x.x) * vec3f(0.1031, 0.1030, 0.0973));
    let q3 = p3 + dot(p3, p3.yzx + 33.33);
    return fract((q3.xxy + q3.yzz) * q3.zyx);
}

fn base(p:vec4f)->vec3f {
    let u = p.x;
    let nv = mix(0.08, 0.96, p.y);
    let yaw = (p.z - 0.5) * 3.14159265;
    let wet = p.w;

    let v = vec3f(sqrt(max(0.0, 1.0 - nv * nv)), 0.0, nv);
    let l = normalize(vec3f(sin(yaw) * 0.65, cos(yaw) * 0.35, 0.72));
    let h = normalize(v + l);
    let n = vec3f(0.0, 0.0, 1.0);
    let nl = max(dot(n, l), 0.02);
    let nh = max(dot(n, h), 0.02);
    let vh = max(dot(v, h), 0.02);

    // Single-lobe GGX + flat Schlick Fresnel + smooth wet asphalt approximation.
    let isRoad = smoothstep(0.46, 0.54, u);
    let rough = mix(0.28, mix(0.48, 0.12, wet), isRoad);
    let a = rough * rough;
    let f0 = mix(vec3f(0.045), vec3f(0.03 + 0.03 * wet), isRoad);
    let albedo = mix(vec3f(0.09, 0.18, 0.34), vec3f(0.05, 0.055, 0.062) * (1.0 - 0.45 * wet), isRoad);

    let d = hpGgxD(nh, a);
    let g = hpSmithG(nl, nv, a);
    let f = hpFresnel(vh, f0);
    let spec = d * g * f / max(4.0 * nl * nv, 0.04);
    let ambient = vec3f(0.07, 0.10, 0.15);
    let lamp = vec3f(1.05, 0.72, 0.38);
    let rad = ambient * albedo + lamp * (albedo * (nl / 3.14159265) + spec * nl);
    return clamp(rad / (vec3f(1.0) + 0.75 * rad), vec3f(0.0), vec3f(1.0));
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    let u = p.x;
    let nvRaw = mix(0.08, 0.96, p.y);
    let yaw = (p.z - 0.5) * 3.14159265;
    let wet = p.w;

    let isRoad = smoothstep(0.46, 0.54, u);
    // Two-regime damp/puddle normal flattening (97% flatness inside puddle regime).
    let puddleNoise = 0.5 + 0.5 * sin(u * 19.0 + p.z * 5.0) * cos(p.y * 11.0 - u * 7.0);
    let puddleMask = smoothstep(0.52, 0.68, wet * 0.85 + puddleNoise * 0.35) * isRoad;
    let dampMask = clamp(wet * isRoad, 0.0, 1.0);
    let microTilt = vec2f(sin(u * 47.0 + p.z * 13.0), cos(u * 39.0 - p.y * 23.0)) * 0.14;
    let roadTilt = microTilt * mix(1.0, 0.03, puddleMask) * mix(1.0, 0.55, dampMask);
    let n = normalize(vec3f(roadTilt.x * isRoad, roadTilt.y * isRoad, 1.0));

    let v = vec3f(sqrt(max(0.0, 1.0 - nvRaw * nvRaw)), 0.0, nvRaw);
    let l = normalize(vec3f(sin(yaw) * 0.65, cos(yaw) * 0.35, 0.72));
    let h = normalize(v + l);
    let nl = max(dot(n, l), 0.02);
    let nv = max(dot(n, v), 0.02);
    let nh = max(dot(n, h), 0.02);
    let vh = max(dot(v, h), 0.02);

    // Specular AA: a = sq(min(r*r + 0.0047, 1.0)).
    let rCoat = 0.045;
    let aCoat = min(rCoat * rCoat + 0.0047, 1.0);
    let aCoatSq = aCoat * aCoat;
    let rMetal = mix(0.42, 0.74, 0.5 + 0.5 * sin(u * 9.424778));
    let aMetal = min(rMetal * rMetal + 0.0047, 1.0);
    let aMetalSq = aMetal * aMetal;
    let rRoad = mix(mix(0.58, 0.24, dampMask), 0.038, puddleMask);
    let aRoad = min(rRoad * rRoad + 0.0047, 1.0);
    let aRoadSq = aRoad * aRoad;

    // Angle-dependent automotive paint flop: mix(0.70, 1.10, nv*nv).
    let flop = mix(0.70, 1.10, nv * nv);
    let paintTint = vec3f(0.11, 0.24, 0.48) * flop;
    let metalF0 = mix(vec3f(0.32, 0.46, 0.68), vec3f(0.62, 0.74, 0.88), flop - 0.70);

    // Dual-lobe clearcoat (r=0.045) over metallic base (r=0.42..0.74).
    let fCoat = hpFresnel(vh, vec3f(0.04));
    let coatSpec = hpGgxD(nh, aCoatSq) * hpSmithG(nl, nv, aCoatSq) * fCoat / max(4.0 * nl * nv, 0.04);
    let baseSpec = hpGgxD(nh, aMetalSq) * hpSmithG(nl, nv, aMetalSq) * hpFresnel(vh, metalF0) / max(4.0 * nl * nv, 0.04);

    // Mip-locked 0.6 mm metallic flake glint integral (24-sample footprint filter).
    let lodFoot = mix(0.035, 0.16, wet);
    let inv2Sig2 = 0.5 / (lodFoot * lodFoot);
    var flakeAcc = vec3f(0.0);
    for (var i = 0u; i < 24u; i++) {
        let ang = f32(i) * 2.3999632;
        let rad = sqrt((f32(i) + 0.5) / 24.0) * 0.06;
        let cell = floor((vec2f(u, p.y) + vec2f(cos(ang), sin(ang)) * rad) * 42.0);
        let rnd = hpHash(cell + vec2f(f32(i) * 0.37, 1.7));
        let flakeN = normalize(vec3f((rnd.xy - 0.5) * 0.42, 1.0));
        let fh = max(dot(flakeN, h), 0.0);
        let dAng = 1.0 - fh;
        let glint = exp(-dAng * inv2Sig2 * 2.0) * (0.65 + 0.70 * rnd.z);
        flakeAcc += mix(vec3f(0.70, 0.85, 1.0), vec3f(1.0, 0.86, 0.66), rnd.z) * glint;
    }
    let flakeSpec = (flakeAcc / 24.0) * (vec3f(1.0) - fCoat) * 0.48;

    // Road specular lobe with puddle mirror boost.
    let roadF0 = vec3f(mix(0.028, 0.052, puddleMask));
    let roadSpec = hpGgxD(nh, aRoadSq) * hpSmithG(nl, nv, aRoadSq) * hpFresnel(vh, roadF0) / max(4.0 * nl * nv, 0.04);

    // Analytical overhead streetlamp light-strip ribbon along reflected view vector.
    let refl = reflect(-v, n);
    let stripProj = abs(refl.y * 1.4 - sin(yaw) * 0.35);
    let stripElev = smoothstep(0.08, 0.62, refl.z);
    let stripWidth = mix(0.06, 0.24, mix(aCoat, aRoad, isRoad));
    let ribbon = exp(-(stripProj * stripProj) / max(stripWidth * stripWidth, 0.002)) * stripElev;
    let lampStrip = vec3f(1.25, 0.78, 0.34) * ribbon * mix(0.55, 0.92 * (0.25 + 0.75 * puddleMask), isRoad);

    // Coarse-mip local neon/sky bounce: mix(ambient, probe * PI, 0.65).
    let ambient = vec3f(0.06, 0.09, 0.14);
    let neonCyan = vec3f(0.06, 0.24, 0.32);
    let neonAmber = vec3f(0.30, 0.13, 0.05);
    let probe = mix(neonCyan, neonAmber, 0.5 + 0.5 * sin(yaw + u * 3.14159265)) * (0.45 + 0.55 * max(refl.z, 0.0));
    let bounce = mix(ambient, probe * 3.14159265, 0.65);

    let carDiff = (vec3f(1.0) - fCoat) * paintTint * (nl / 3.14159265);
    let roadAlb = vec3f(0.048, 0.052, 0.058) * mix(1.0, 0.42, dampMask);
    let roadDiff = roadAlb * (nl / 3.14159265);

    let lamp = vec3f(1.05, 0.72, 0.38);
    let carRad = bounce * paintTint * 0.42 + lamp * (carDiff + (coatSpec + (vec3f(1.0) - fCoat) * baseSpec + flakeSpec) * nl) + lampStrip * fCoat;
    let roadRad = bounce * (roadAlb + hpFresnel(nv, roadF0) * (0.25 + 0.75 * puddleMask)) + lamp * (roadDiff + roadSpec * nl) + lampStrip;

    let rad = mix(carRad, roadRad, isRoad);
    return clamp(rad / (vec3f(1.0) + 0.75 * rad), vec3f(0.0), vec3f(1.0));
}
