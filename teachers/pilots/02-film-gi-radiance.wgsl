// Pilot 02: Shared-Trunk + Per-Zone FiLM Incident Radiance / GI Residual (2,400-4,200 B target).
// Domain p = (x, y, normal_yaw, zone_mood) in [0,1]^4 over a multi-zone gallery corridor.
// base(p): direct sun/skylight illumination + 1st-order ambient sky hemisphere.
// teacher(p): 32-ray hemisphere multi-bounce indirect diffuse + glossy color-bleed integral.

fn gallerySun(mood:f32)->vec3f {
    let az = mix(-0.85, 0.95, mood);
    let el = mix(0.42, 1.18, sin(mood * 3.14159265));
    return normalize(vec3f(sin(az) * cos(el), 0.34 * cos(az), sin(el) + 0.25));
}

fn gallerySkyColor(mood:f32)->vec3f {
    let warm = vec3f(0.42, 0.31, 0.22);
    let cool = vec3f(0.16, 0.27, 0.44);
    return mix(cool, warm, 0.5 - 0.5 * cos(mood * 6.2831853));
}

fn galleryNormal(yawNorm:f32)->vec3f {
    let yaw = (yawNorm - 0.5) * 6.2831853;
    return normalize(vec3f(cos(yaw) * 0.58, sin(yaw) * 0.58, 0.815));
}

fn skylightOpen(pos:vec2f)->f32 {
    // Three recessed gallery skylights along X in [-3, 3].
    let bx = abs(fract((pos.x + 3.0) * 0.5) - 0.5);
    let sx = 1.0 - smoothstep(0.18, 0.28, bx);
    let sy = 1.0 - smoothstep(0.42, 0.62, abs(pos.y));
    return sx * sy;
}

fn base(p:vec4f)->vec3f {
    let pos = vec3f((p.x - 0.5) * 6.0, (p.y - 0.5) * 2.2, 0.02);
    let n = galleryNormal(p.z);
    let sun = gallerySun(p.w);
    let sky = gallerySkyColor(p.w);
    let proj = pos.xy + sun.xy * (2.2 / max(sun.z, 0.2));
    let sunVis = skylightOpen(proj);
    let sunColor = mix(vec3f(0.96, 0.78, 0.54), vec3f(0.92, 0.46, 0.24), p.w);
    let direct = sunColor * sunVis * max(dot(n, sun), 0.0) * 0.85;
    let ambient = sky * (0.35 + 0.65 * max(n.z, 0.0)) * 0.52;
    return clamp(direct + ambient, vec3f(0.0), vec3f(1.0));
}
// --- teacher ---
fn corridorAlbedo(hitPos:vec3f, hitN:vec3f, mood:f32)->vec3f {
    // Left wall terracotta, right wall cobalt, floor travertine, ceiling plaster.
    if (hitN.y > 0.5) {
        return mix(vec3f(0.76, 0.28, 0.14), vec3f(0.84, 0.44, 0.18), mood);
    }
    if (hitN.y < -0.5) {
        return mix(vec3f(0.14, 0.34, 0.72), vec3f(0.18, 0.52, 0.64), mood);
    }
    if (hitN.z > 0.5) {
        let tile = 0.5 + 0.5 * sin(hitPos.x * 3.14159) * sin(hitPos.y * 3.14159);
        return mix(vec3f(0.46, 0.41, 0.35), vec3f(0.62, 0.56, 0.48), tile);
    }
    return vec3f(0.74, 0.72, 0.68);
}

fn traceCorridor(o:vec3f, d:vec3f)->vec4f {
    // Axis-aligned gallery box: x in [-3.2, 3.2], y in [-1.25, 1.25], z in [0, 2.2].
    var tMin = 99.0;
    var nHit = vec3f(0.0, 0.0, 1.0);
    if (d.x > 1e-4) {
        let t = (3.2 - o.x) / d.x;
        if (t > 1e-3 && t < tMin) { tMin = t; nHit = vec3f(-1.0, 0.0, 0.0); }
    } else if (d.x < -1e-4) {
        let t = (-3.2 - o.x) / d.x;
        if (t > 1e-3 && t < tMin) { tMin = t; nHit = vec3f(1.0, 0.0, 0.0); }
    }
    if (d.y > 1e-4) {
        let t = (1.25 - o.y) / d.y;
        if (t > 1e-3 && t < tMin) { tMin = t; nHit = vec3f(0.0, -1.0, 0.0); }
    } else if (d.y < -1e-4) {
        let t = (-1.25 - o.y) / d.y;
        if (t > 1e-3 && t < tMin) { tMin = t; nHit = vec3f(0.0, 1.0, 0.0); }
    }
    if (d.z > 1e-4) {
        let t = (2.2 - o.z) / d.z;
        if (t > 1e-3 && t < tMin) { tMin = t; nHit = vec3f(0.0, 0.0, -1.0); }
    } else if (d.z < -1e-4) {
        let t = -o.z / d.z;
        if (t > 1e-3 && t < tMin) { tMin = t; nHit = vec3f(0.0, 0.0, 1.0); }
    }
    // Central gallery plinth columns at x = -1.0 and x = 1.0.
    for (var k = 0u; k < 2u; k++) {
        let cx = mix(-1.05, 1.05, f32(k));
        let oc = o.xy - vec2f(cx, 0.0);
        let a = dot(d.xy, d.xy);
        if (a > 1e-5) {
            let b = dot(oc, d.xy);
            let c = dot(oc, oc) - 0.28 * 0.28;
            let disc = b * b - a * c;
            if (disc > 0.0) {
                let t = (-b - sqrt(disc)) / a;
                let hz = o.z + t * d.z;
                if (t > 1e-3 && t < tMin && hz > 0.0 && hz < 1.65) {
                    tMin = t;
                    let hp = o.xy + t * d.xy - vec2f(cx, 0.0);
                    nHit = normalize(vec3f(hp.x, hp.y, 0.0));
                }
            }
        }
    }
    return vec4f(nHit, tMin);
}

fn teacher(p:vec4f)->vec3f {
    let pos = vec3f((p.x - 0.5) * 6.0, (p.y - 0.5) * 2.2, 0.02);
    let n = galleryNormal(p.z);
    let sun = gallerySun(p.w);
    let sky = gallerySkyColor(p.w);
    let sunColor = mix(vec3f(0.96, 0.78, 0.54), vec3f(0.92, 0.46, 0.24), p.w);

    // Direct sun visibility through ceiling skylights and plinths.
    let directHit = traceCorridor(pos + n * 0.01, sun);
    let directHitPos = pos + sun * directHit.w;
    var direct = vec3f(0.0);
    if (directHit.z < -0.5 && skylightOpen(directHitPos.xy) > 0.15) {
        direct = sunColor * skylightOpen(directHitPos.xy) * max(dot(n, sun), 0.0) * 0.88;
    }

    // Build orthonormal tangent basis around receiver normal n.
    let up = vec3f(0.0, 0.0, 1.0);
    let tVec = normalize(cross(up, n) + vec3f(0.001, 0.0, 0.0));
    let bVec = cross(n, tVec);

    var indirect = vec3f(0.0);
    for (var i = 0u; i < 32u; i++) {
        let u = (f32(i) + 0.5) / 32.0;
        let phi = f32(i) * 2.3999632;
        let r = sqrt(u);
        let localDir = vec3f(r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - u)));
        var dir = normalize(tVec * localDir.x + bVec * localDir.y + n * localDir.z);
        var orig = pos + n * 0.015;
        var throughput = vec3f(1.0);

        for (var bounce = 0u; bounce < 2u; bounce++) {
            let hit = traceCorridor(orig, dir);
            let hitPos = orig + dir * hit.w;
            let hitN = hit.xyz;
            // Escape through skylight aperture to sky dome.
            if (hitN.z < -0.5 && skylightOpen(hitPos.xy) > 0.15) {
                indirect += throughput * sky * skylightOpen(hitPos.xy) * 1.15;
                break;
            }
            let alb = corridorAlbedo(hitPos, hitN, p.w);
            // Glossy wall reflection highlight on first bounce.
            let gloss = pow(max(dot(reflect(-sun, hitN), -dir), 0.0), 10.0) * 0.22;
            let shadowHit = traceCorridor(hitPos + hitN * 0.015, sun);
            let shadowPos = hitPos + sun * shadowHit.w;
            if (shadowHit.z < -0.5 && skylightOpen(shadowPos.xy) > 0.15) {
                let sVis = skylightOpen(shadowPos.xy);
                let ndl = max(dot(hitN, sun), 0.0);
                indirect += throughput * sunColor * sVis * (alb * ndl * 0.92 + vec3f(gloss));
            }
            // Secondary diffuse bounce direction.
            throughput *= alb * 0.78;
            orig = hitPos + hitN * 0.015;
            let a2 = phi * 5.17 + f32(bounce) * 2.1;
            let z2 = clamp(fract(u * 19.3 + f32(bounce) * 0.41) * 0.85 + 0.12, 0.1, 0.98);
            let rr = sqrt(max(0.0, 1.0 - z2 * z2));
            dir = normalize(hitN + vec3f(rr * cos(a2), rr * sin(a2), z2));
        }
    }

    let radiance = direct + indirect / 32.0;
    return clamp(radiance / (vec3f(1.0) + 0.35 * radiance), vec3f(0.0), vec3f(1.0));
}
