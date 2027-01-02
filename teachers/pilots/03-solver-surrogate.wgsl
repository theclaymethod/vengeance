// Pilot 03: Iterative-Solver Surrogate / Residual Step (240-1,400 B target).
// Designed to also ingest Physika .vsim columns:
//   input  p = (strain_stretch, bend_curvature, vel_rel, damping_or_gravity_phase)
//   output y = (dx_corr, dbend_corr, dvel_corr) encoded in [0,1]^3 (0.5 = zero).
// base(p): 1-pass coarse Jacobi/XPBD relaxation step.
// teacher(p): converged 24-iteration nonlinear XPBD + bending + inextensibility solver.

fn encodeCorrection(v:vec3f)->vec3f {
    // Smooth bounded mapping R^3 -> [0,1]^3 with 0 -> 0.5.
    let s = v / (vec3f(1.0) + abs(v));
    return clamp(vec3f(0.5) + 0.48 * s, vec3f(0.0), vec3f(1.0));
}

fn base(p:vec4f)->vec3f {
    let strain = (p.x - 0.5) * 2.4;
    let bend = (p.y - 0.5) * 2.6;
    let vel = (p.z - 0.5) * 2.0;
    let phase = p.w;
    let dt = 0.0166667;
    let alphaStretch = 0.04;
    let alphaBend = 0.18;
    let grav = -0.35 * sin(phase * 6.2831853);
    // Single coarse Jacobi XPBD projection step.
    let lamS = -strain / (1.0 + alphaStretch / (dt * dt));
    let lamB = -bend / (1.0 + alphaBend / (dt * dt));
    let dx = 0.45 * lamS + 0.08 * grav;
    let db = 0.40 * lamB;
    let dv = -0.22 * vel * (0.25 + 0.75 * phase) + 0.35 * lamS;
    return encodeCorrection(vec3f(dx, db, dv));
}
// --- teacher ---
fn teacher(p:vec4f)->vec3f {
    let strain0 = (p.x - 0.5) * 2.4;
    let bend0 = (p.y - 0.5) * 2.6;
    let vel0 = (p.z - 0.5) * 2.0;
    let phase = p.w;
    let dt = 0.0166667;
    let damp = mix(0.06, 0.42, phase);
    let grav = -0.35 * sin(phase * 6.2831853);

    var s = strain0;
    var b = bend0;
    var v = vel0 + grav * 0.28;
    var dxAcc = 0.0;
    var dbAcc = 0.0;
    var lamStretch = 0.0;
    var lamBend = 0.0;

    // 24-iteration coupled nonlinear XPBD + dihedral bending + inextensibility solver.
    for (var iter = 0u; iter < 24u; iter++) {
        // Asymmetric tension stiffening (inextensible under positive stretch, buckles in compression).
        let stiffS = mix(0.22, 0.008, smoothstep(-0.15, 0.12, s));
        let cStretch = s + 0.18 * s * abs(s) + 0.12 * b * b;
        let gradS = 1.0 + 0.36 * abs(s);
        let dLamS = (-cStretch - stiffS * lamStretch) / (gradS * gradS + stiffS + 0.02);
        lamStretch += dLamS;
        let ds = dLamS * gradS * 0.62;
        s += ds;
        dxAcc += ds;

        // Nonlinear dihedral bending coupled to local stretch tension.
        let tensionLock = 1.0 + 1.4 * max(0.0, s);
        let cBend = b * tensionLock + 0.14 * b * b * b - 0.09 * v;
        let gradB = tensionLock + 0.42 * b * b;
        let stiffB = 0.055;
        let dLamB = (-cBend - stiffB * lamBend) / (gradB * gradB + stiffB + 0.04);
        lamBend += dLamB;
        let db = dLamB * gradB * 0.54;
        b += db;
        dbAcc += db;

        // Rayleigh velocity damping + elastic wave feedback.
        let springForce = -0.26 * cStretch - 0.14 * cBend;
        v = (v + springForce * dt * 2.5) / (1.0 + damp * 0.18);
        s += v * dt * 0.45;
    }

    let dv = v - vel0;
    return encodeCorrection(vec3f(dxAcc, dbAcc, dv));
}
