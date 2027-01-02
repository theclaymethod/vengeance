// Pilot 06: Subspace Latent Secondary-Motion / Whitewater Residual (1,800-4,600 B target).
// Designed to also ingest Physika soft/hair/liquid .vsim columns:
//   input  p = (rig_mode_0, rig_mode_1, rig_vel, rest_u)
//   output y = (wrinkle_disp, secondary_vel, foam_density) in [0,1]^3.
// base(p): linear 2-mode coarse PCA/rig deformation & smooth crest height.
// teacher(p): 16-step coupled nonlinear buckling wrinkle + high-order secondary-motion
// crease & whitewater foam-entrainment PDE relaxation field.

fn encodeSubspace(wDisp:f32, sVel:f32, foam:f32)->vec3f {
    let r = 0.5 + 0.46 * (wDisp / (1.0 + abs(wDisp)));
    let g = 0.5 + 0.46 * (sVel / (1.0 + abs(sVel)));
    let b = clamp(foam, 0.0, 1.0);
    return clamp(vec3f(r, g, b), vec3f(0.0), vec3f(1.0));
}

fn base(p:vec4f)->vec3f {
    let m0 = (p.x - 0.5) * 2.0;
    let m1 = (p.y - 0.5) * 2.0;
    let rvel = (p.z - 0.5) * 2.0;
    let u = p.w;
    let phi0 = sin(u * 3.14159265);
    let phi1 = sin(u * 6.2831853);
    // Linear 2-mode PCA rig displacement & smooth crest approximation.
    let disp = 0.65 * m0 * phi0 + 0.35 * m1 * phi1;
    let vel = 0.45 * rvel * phi0;
    let crest = clamp(0.18 + 0.35 * max(0.0, disp) + 0.15 * abs(rvel), 0.0, 1.0);
    return encodeSubspace(disp, vel, crest);
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    let m0 = (p.x - 0.5) * 2.0;
    let m1 = (p.y - 0.5) * 2.0;
    let rvel = (p.z - 0.5) * 2.0;
    let u = p.w;

    let phi0 = sin(u * 3.14159265);
    let phi1 = sin(u * 6.2831853);
    var disp = 0.65 * m0 * phi0 + 0.35 * m1 * phi1;
    var vel = 0.45 * rvel * phi0;
    var foam = 0.08;

    // Compression metric triggers nonlinear Foppl-von Karman buckling wrinkles.
    let comp = max(0.0, -m0 * 0.75 + abs(m1) * 0.65 - 0.18);
    let dt = 0.04;

    // 16-step multi-harmonic nonlinear PDE relaxation + whitewater entrainment.
    for (var step = 0u; step < 16u; step++) {
        let t = (f32(step) + 0.5) / 16.0;
        let phase = u * 12.56637 + m0 * 3.1 - rvel * t * 4.2;
        let buckle = comp * (0.42 * sin(phase) + 0.24 * sin(phase * 2.0 + m1 * 2.7) + 0.11 * cos(phase * 3.0 - u * 9.42));
        // Nonlinear cubic membrane restoring force + biharmonic crease sharpening.
        let lap = -disp * 1.35 + buckle * 1.85 - 0.42 * disp * disp * disp;
        let damp = 0.18 + 0.12 * abs(rvel);
        vel = (vel + lap * dt * 2.4) / (1.0 + damp * dt * 2.4);
        disp += vel * dt;

        // Advected crest breaking & whitewater foam entrainment density.
        let shear = abs(vel) * 0.85 + max(0.0, disp - 0.22) * 1.4 + comp * 0.65;
        let entrain = smoothstep(0.32, 1.15, shear) * (0.55 + 0.45 * sin(u * 18.8495 + t * 5.0 + m1 * 3.0));
        foam = foam * 0.88 + entrain * 0.22;
    }

    return encodeSubspace(disp, vel, clamp(foam, 0.0, 1.0));
}
