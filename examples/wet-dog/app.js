// Wet Dog Shake — Relic Mode 2 Flagship WebGPU Showcase
// Loads 3,848 B INT8 Relic neural field (dog.int8.bin + dog.wgsl) to drive
// 26,000 live GPU-instanced curly Cosserat doodle fur locks + 3,400 centrifugal water droplets,
// liquid streaks, misty spray, and studio rain over a full-body sculpted blue-merle Bernedoodle.

const WEIGHT_BYTES = 3848; // 52 * (52 + 22) = 962 vec4f
const STRAND_COUNT = 26000;
const DROPLET_COUNT = 3400; // 2250 drops + 750 mist + 400 rain
const GRID_U = 32;
const GRID_A = 16;
const CYCLE_SEC = 9.0;

const canvas = document.querySelector('canvas');
const statusEl = document.querySelector('output');
const navEl = document.querySelector('nav');
const shakeBtn = document.querySelector('#shake');
const soakBtn = document.querySelector('#soak');

const params = new URLSearchParams(location.search);
const fixedMode = params.has('fixed');

function showError(msg) {
  statusEl.textContent = msg;
  statusEl.hidden = false;
  navEl.hidden = true;
}

// ============================================================================
// Deterministic PRNG (Mulberry32) & 3D Value Noise for Blue-Merle Coat
// ============================================================================
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(ix, iy, iz) {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647)) | 0;
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177) | 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const mix = (a, b, t) => a + (b - a) * t;
  const c000 = hash3(ix, iy, iz);
  const c100 = hash3(ix + 1, iy, iz);
  const c010 = hash3(ix, iy + 1, iz);
  const c110 = hash3(ix + 1, iy + 1, iz);
  const c001 = hash3(ix, iy, iz + 1);
  const c101 = hash3(ix + 1, iy, iz + 1);
  const c011 = hash3(ix, iy + 1, iz + 1);
  const c111 = hash3(ix + 1, iy + 1, iz + 1);
  return mix(
    mix(mix(c000, c100, ux), mix(c010, c110, ux), uy),
    mix(mix(c001, c101, ux), mix(c011, c111, ux), uy),
    uz
  );
}

function fbm3(x, y, z) {
  return (
    0.55 * noise3(x, y, z) +
    0.30 * noise3(x * 2.13 + 7.1, y * 2.13 - 3.4, z * 2.13 + 1.9) +
    0.15 * noise3(x * 4.37 - 2.3, y * 4.37 + 5.7, z * 4.37 - 4.1)
  );
}

// ============================================================================
// Full-Body Sculpted Blue-Merle Bernedoodle / Aussiedoodle SDF
// ============================================================================
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
const mixNum = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

function smin(a, b, k) {
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return b * (1 - h) + a * h - k * h * (1 - h);
}

function smax(a, b, k) {
  return -smin(-a, -b, k);
}

function sdEllipsoid(px, py, pz, cx, cy, cz, rx, ry, rz) {
  const x = (px - cx) / rx;
  const y = (py - cy) / ry;
  const z = (pz - cz) / rz;
  const k0 = Math.hypot(x, y, z);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(x / rx, y / ry, z / rz);
  return k0 * (k0 - 1.0) / k1;
}

function sdTaperedCapsule(px, py, pz, ax, ay, az, bx, by, bz, ra, rb) {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const ba2 = bax * bax + bay * bay + baz * baz;
  const h = clamp((pax * bax + pay * bay + paz * baz) / ba2, 0, 1);
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.hypot(dx, dy, dz) - (ra + (rb - ra) * h);
}

// Full-body standing/shaking Bernedoodle SDF (Y up, Z forward toward nose, floor at Y = -0.62)
function dogSDF(px, py, pz) {
  const ax = Math.abs(px);

  // 1. Sturdy barrel torso, deep chest brisket & rounded rump
  let d = sdTaperedCapsule(px, py, pz, 0, 0.01, 0.16, 0, -0.01, -0.42, 0.255, 0.242);
  const chest = sdEllipsoid(px, py, pz, 0, -0.06, 0.24, 0.235, 0.235, 0.22);
  d = smin(d, chest, 0.14);
  const rump = sdEllipsoid(px, py, pz, 0, -0.01, -0.45, 0.245, 0.240, 0.255);
  d = smin(d, rump, 0.14);

  // 2. Sturdy arched neck
  const neck = sdTaperedCapsule(px, py, pz, 0, 0.08, 0.25, 0, 0.34, 0.45, 0.20, 0.17);
  d = smin(d, neck, 0.12);

  // 3. Friendly rounded plush doodle skull & full cheeks
  const skull = sdEllipsoid(px, py, pz, 0, 0.455, 0.50, 0.205, 0.195, 0.215);
  d = smin(d, skull, 0.10);
  const cheek = sdEllipsoid(ax, py, pz, 0.128, 0.355, 0.555, 0.112, 0.110, 0.130);
  d = smin(d, cheek, 0.09);

  // 4. Cute soft brow puffs & gentle eye hollows (for heterochromia eyes)
  const brow = sdEllipsoid(ax, py, pz, 0.096, 0.516, 0.665, 0.056, 0.040, 0.058);
  d = smin(d, brow, 0.046);
  const socket = Math.hypot(ax - 0.098, py - 0.452, pz - 0.708) - 0.038;
  d = smax(d, -socket, 0.016);

  // 5. Rounded teddy-bear doodle muzzle, fluffy whisker beard & chin
  const snout = sdTaperedCapsule(px, py, pz, 0, 0.382, 0.58, 0, 0.358, 0.785, 0.118, 0.094);
  d = smin(d, snout, 0.075);
  const beard = sdEllipsoid(ax, py, pz, 0.064, 0.330, 0.725, 0.074, 0.068, 0.092);
  d = smin(d, beard, 0.045);
  const chin = sdTaperedCapsule(px, py, pz, 0, 0.285, 0.58, 0, 0.268, 0.755, 0.085, 0.068);
  d = smin(d, chin, 0.055);

  // 6. Big glossy wet black doodle nose (rhinarium)
  const nose = sdEllipsoid(px, py, pz, 0, 0.376, 0.858, 0.056, 0.043, 0.042);
  d = smin(d, nose, 0.018);

  // 7. Long wavy floppy doodle ears framing both cheeks!
  // Flattened slightly along X for natural curtain-like ear lobes
  const earUpper = sdTaperedCapsule(
    (ax - 0.20) * 1.35 + 0.20, py, pz,
    0.185, 0.485, 0.47,
    0.238, 0.285, 0.48,
    0.072, 0.082
  );
  const earLower = sdTaperedCapsule(
    (ax - 0.235) * 1.45 + 0.235, py, pz,
    0.238, 0.285, 0.48,
    0.242, 0.145, 0.465,
    0.082, 0.064
  );
  const ear = smin(earUpper, earLower, 0.04);
  d = smin(d, ear, 0.038);

  // 8. Four stocky curly doodle legs + chunky paws planted solidly on y = -0.62
  // Front legs (braced slightly wide like the action stance photo)
  const frontUpper = sdTaperedCapsule(ax, py, pz, 0.165, -0.07, 0.21, 0.192, -0.34, 0.265, 0.104, 0.082);
  const frontLower = sdTaperedCapsule(ax, py, pz, 0.192, -0.34, 0.265, 0.200, -0.57, 0.295, 0.082, 0.072);
  const frontPaw = sdEllipsoid(ax, py, pz, 0.200, -0.585, 0.335, 0.078, 0.048, 0.095);
  d = smin(d, smin(frontUpper, smin(frontLower, frontPaw, 0.045), 0.055), 0.075);

  // Hind legs
  const thigh = sdEllipsoid(ax, py, pz, 0.188, -0.10, -0.44, 0.112, 0.165, 0.145);
  const hindLower = sdTaperedCapsule(ax, py, pz, 0.190, -0.22, -0.475, 0.195, -0.57, -0.455, 0.088, 0.070);
  const hindPaw = sdEllipsoid(ax, py, pz, 0.195, -0.585, -0.415, 0.074, 0.048, 0.090);
  d = smin(d, smin(thigh, smin(hindLower, hindPaw, 0.045), 0.065), 0.085);

  // 9. Plumed feathery tail curving up and back from rump!
  const tailBase = sdTaperedCapsule(px, py, pz, 0, 0.06, -0.62, 0, 0.26, -0.81, 0.078, 0.068);
  const tailTip = sdTaperedCapsule(px, py, pz, 0, 0.26, -0.81, 0, 0.43, -0.74, 0.068, 0.046);
  const tail = smin(tailBase, tailTip, 0.05);
  d = smin(d, tail, 0.07);

  // Flat ground contact at y = -0.62 so paws plant cleanly
  d = smax(d, -0.62 - py, 0.014);

  return d;
}

function dogNormal(x, y, z) {
  const e = 0.004;
  const nx = dogSDF(x + e, y, z) - dogSDF(x - e, y, z);
  const ny = dogSDF(x, y + e, z) - dogSDF(x, y - e, z);
  const nz = dogSDF(x, y, z + e) - dogSDF(x, y, z - e);
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function dogSpineU(z) {
  return clamp((0.86 - z) / 1.72, 0, 1);
}

function dogRadialAng(x, y, u) {
  const cy = 0.40 - 0.39 * smoothstep(0.14, 0.44, u) + 0.22 * smoothstep(0.80, 1.0, u);
  let a = Math.atan2(x, y - cy);
  if (a < 0) a += Math.PI * 2;
  return a / (Math.PI * 2);
}

// Authentic Blue-Merle Bernedoodle Coat Markings (modeled directly on Clayton's dog)
function dogCoatSample(x, y, z, nx, ny, nz) {
  const ax = Math.abs(x);

  // 1. Big glossy wet black nose
  const noseDist = Math.hypot(x / 0.068, (y - 0.376) / 0.054, (z - 0.858) / 0.056);
  if (noseDist < 1.04 && z > 0.81) {
    return { r: 0.02, g: 0.022, b: 0.026, matId: 1.0, ao: 0.95 };
  }

  // Eye socket rim
  const eyeDist = Math.hypot(ax - 0.100, y - 0.452, z - 0.692);
  const nearEye = smoothstep(0.036, 0.062, eyeDist);

  // 2. Multi-scale Blue-Merle base coat (rich charcoal/slate-black patches over cool silver-grey)
  const mLarge = fbm3(x * 3.0 + 1.4, y * 3.0 - 0.8, z * 3.0 + 2.2);
  const mFine = fbm3(x * 9.0 - 3.1, y * 9.0 + 1.9, z * 9.0 - 0.7);
  const silverBase = [0.34, 0.37, 0.42];
  const slateMid = [0.11, 0.125, 0.15];
  const charcoalDark = [0.028, 0.032, 0.038];

  // Bold mottled merle patches across crown, back, flanks
  const darkPatch = smoothstep(0.45, 0.62, mLarge);
  const fineDapple = smoothstep(0.38, 0.65, mFine);
  let r = mixNum(silverBase[0], slateMid[0], fineDapple * 0.72);
  let g = mixNum(silverBase[1], slateMid[1], fineDapple * 0.72);
  let b = mixNum(silverBase[2], slateMid[2], fineDapple * 0.72);

  r = mixNum(r, charcoalDark[0], darkPatch * 0.90);
  g = mixNum(g, charcoalDark[1], darkPatch * 0.90);
  b = mixNum(b, charcoalDark[2], darkPatch * 0.90);

  // Rich charcoal-slate mask around eyes & cheeks (makes white muzzle, blaze, rust brows & eyes pop!)
  const faceMask = smoothstep(0.035, 0.11, ax) * smoothstep(0.42, 0.66, z) * smoothstep(0.30, 0.42, y) * smoothstep(0.58, 0.48, y);
  r = mixNum(r, 0.045, faceMask * 0.82);
  g = mixNum(g, 0.050, faceMask * 0.82);
  b = mixNum(b, 0.060, faceMask * 0.82);

  // Darker charcoal curtain ears with silver-grey wavy highlights
  const isEar = smoothstep(0.155, 0.205, ax) * smoothstep(0.28, 0.38, z) * smoothstep(0.62, 0.52, z) * smoothstep(0.08, 0.18, y) * smoothstep(0.56, 0.46, y);
  if (isEar > 0.01) {
    const earStreak = smoothstep(0.48, 0.74, noise3(x * 12.0, y * 4.5, z * 12.0));
    const er = mixNum(0.042, 0.28, earStreak * 0.62);
    const eg = mixNum(0.046, 0.30, earStreak * 0.62);
    const eb = mixNum(0.054, 0.34, earStreak * 0.62);
    r = mixNum(r, er, isEar * 0.92);
    g = mixNum(g, eg, isEar * 0.92);
    b = mixNum(b, eb, isEar * 0.92);
  }

  // Dark charcoal patch on outer left front upper leg (just like the action photo!)
  const leftShoulderDark = smoothstep(0.06, 0.18, x) * smoothstep(-0.34, -0.08, y) * smoothstep(0.05, 0.28, z) * (1.0 - smoothstep(-0.02, 0.14, y));
  r = mixNum(r, 0.032, leftShoulderDark * 0.84);
  g = mixNum(g, 0.035, leftShoulderDark * 0.84);
  b = mixNum(b, 0.042, leftShoulderDark * 0.84);

  // 3. Warm Cinnamon / Rust-Tan Markings:
  // 3a. Curly lower legs & paws (below y = -0.24, organic noisy edge)
  const legEdge = -0.23 + 0.065 * (mLarge - 0.5);
  const isLegTan = smoothstep(legEdge + 0.05, legEdge - 0.06, y);
  const tanNoise = 0.86 + 0.28 * mFine;
  const tanR = 0.50 * tanNoise, tanG = 0.23 * tanNoise, tanB = 0.095 * tanNoise;
  r = mixNum(r, tanR, isLegTan * 0.94);
  g = mixNum(g, tanG, isLegTan * 0.94);
  b = mixNum(b, tanB, isLegTan * 0.94);

  // 3b. Cute Rust-Tan Eyebrow Pips right above both eyes!
  const browDist = Math.hypot((ax - 0.090) / 0.058, (y - 0.520) / 0.042, (z - 0.655) / 0.075);
  const browPip = 1.0 - smoothstep(0.45, 1.05, browDist);
  r = mixNum(r, 0.62, browPip * 0.96);
  g = mixNum(g, 0.28, browPip * 0.96);
  b = mixNum(b, 0.10, browPip * 0.96);

  // Subtle warm rust kiss at lower cheek/beard corners
  const cheekTan = (1.0 - smoothstep(0.05, 0.11, Math.hypot(ax - 0.095, y - 0.285, z - 0.68))) * 0.62;
  r = mixNum(r, 0.50, cheekTan);
  g = mixNum(g, 0.26, cheekTan);
  b = mixNum(b, 0.12, cheekTan);

  // 4. Crisp White Markings:
  // 4a. Fluffy white muzzle & chin beard
  const muzzleW = (1.0 - smoothstep(0.085, 0.145, Math.hypot(x * 0.95, (y - 0.345) * 1.15, (z - 0.745) * 0.88))) * smoothstep(0.60, 0.69, z);
  // 4b. Narrow white blaze between the eyes up onto the crown!
  const blazeW = (1.0 - smoothstep(0.020, 0.048, ax)) * smoothstep(0.39, 0.45, y) * smoothstep(0.66, 0.54, y) * smoothstep(0.45, 0.64, z);
  // 4c. White chest bib (visible above & below the plaid bandana)
  const chestW = (1.0 - smoothstep(0.075, 0.155, ax)) * smoothstep(0.14, 0.32, z) * smoothstep(-0.24, -0.02, y) * smoothstep(0.34, 0.18, y);
  // 4d. Tiny white toe tips on the front of the paws!
  const frontToeW = smoothstep(-0.53, -0.57, y) * smoothstep(0.365, 0.405, z) * (1.0 - smoothstep(0.03, 0.08, Math.abs(ax - 0.20)));
  const hindToeW = smoothstep(-0.53, -0.57, y) * smoothstep(-0.375, -0.345, z) * smoothstep(-0.46, -0.40, z) * (1.0 - smoothstep(0.03, 0.075, Math.abs(ax - 0.195)));

  const whiteMask = clamp(Math.max(muzzleW, blazeW * 0.92, chestW * 0.95, frontToeW, hindToeW), 0, 1);
  r = mixNum(r, 0.88, whiteMask);
  g = mixNum(g, 0.87, whiteMask);
  b = mixNum(b, 0.84, whiteMask);

  // 5. Plumed Feathery Tail: dark charcoal at root -> light cream / silver feathering along plume!
  const tailPlume = smoothstep(-0.66, -0.76, z) * smoothstep(0.10, 0.28, y);
  const tailRoot = smoothstep(-0.58, -0.66, z) * (1.0 - tailPlume) * smoothstep(0.0, 0.14, y);
  r = mixNum(r, 0.06, tailRoot * 0.72);
  g = mixNum(g, 0.065, tailRoot * 0.72);
  b = mixNum(b, 0.075, tailRoot * 0.72);
  r = mixNum(r, 0.80, tailPlume * 0.90);
  g = mixNum(g, 0.78, tailPlume * 0.90);
  b = mixNum(b, 0.74, tailPlume * 0.90);

  const ao = clamp(0.64 + 0.36 * (ny * 0.5 + 0.5), 0.45, 1.0) * (0.48 + 0.52 * nearEye);
  return { r, g, b, matId: 0.0, ao };
}

// ============================================================================
// Surface Nets Mesh Extraction + Heterochromia Eyes + Plaid Bandana + Floor
// ============================================================================
function buildDogMesh() {
  const nx = 64, ny = 68, nz = 84;
  const minX = -0.44, maxX = 0.44;
  const minY = -0.66, maxY = 0.70;
  const minZ = -0.94, maxZ = 0.96;
  const dx = (maxX - minX) / (nx - 1);
  const dy = (maxY - minY) / (ny - 1);
  const dz = (maxZ - minZ) / (nz - 1);

  const grid = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    const z = minZ + k * dz;
    for (let j = 0; j < ny; j++) {
      const y = minY + j * dy;
      const rowOff = (k * ny + j) * nx;
      for (let i = 0; i < nx; i++) {
        grid[rowOff + i] = dogSDF(minX + i * dx, y, z);
      }
    }
  }

  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const positions = [];
  const edges = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const corners = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const vals = new Float32Array(8);

  const gIdx = (i, j, k) => (k * ny + j) * nx + i;
  const cIdx = (i, j, k) => (k * (ny - 1) + j) * (nx - 1) + i;

  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = grid[gIdx(i + corners[c][0], j + corners[c][1], k + corners[c][2])];
          vals[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0, sy = 0, sz = 0, count = 0;
        for (let e = 0; e < 12; e++) {
          const a = edges[e][0], b = edges[e][1];
          const va = vals[a], vb = vals[b];
          if ((va < 0) === (vb < 0)) continue;
          const t = va / (va - vb);
          sx += corners[a][0] + (corners[b][0] - corners[a][0]) * t;
          sy += corners[a][1] + (corners[b][1] - corners[a][1]) * t;
          sz += corners[a][2] + (corners[b][2] - corners[a][2]) * t;
          count++;
        }
        let px = minX + (i + sx / count) * dx;
        let py = minY + (j + sy / count) * dy;
        let pz = minZ + (k + sz / count) * dz;

        const f = dogSDF(px, py, pz);
        const [gnx, gny, gnz] = dogNormal(px, py, pz);
        px -= f * gnx;
        py -= f * gny;
        pz -= f * gnz;

        cellVert[cIdx(i, j, k)] = positions.length / 3;
        positions.push(px, py, pz);
      }
    }
  }

  const indices = [];
  const pushQuad = (v0, v1, v2, v3, flip) => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (flip) {
      indices.push(v0, v2, v1, v0, v3, v2);
    } else {
      indices.push(v0, v1, v2, v0, v2, v3);
    }
  };

  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const v000 = grid[gIdx(i, j, k)] < 0;
        if (i < nx - 1 && v000 !== (grid[gIdx(i + 1, j, k)] < 0)) {
          pushQuad(
            cellVert[cIdx(i, j - 1, k - 1)],
            cellVert[cIdx(i, j, k - 1)],
            cellVert[cIdx(i, j, k)],
            cellVert[cIdx(i, j - 1, k)],
            !v000
          );
        }
        if (j < ny - 1 && v000 !== (grid[gIdx(i, j + 1, k)] < 0)) {
          pushQuad(
            cellVert[cIdx(i - 1, j, k - 1)],
            cellVert[cIdx(i - 1, j, k)],
            cellVert[cIdx(i, j, k)],
            cellVert[cIdx(i, j, k - 1)],
            !v000
          );
        }
        if (k < nz - 1 && v000 !== (grid[gIdx(i, j, k + 1)] < 0)) {
          pushQuad(
            cellVert[cIdx(i - 1, j - 1, k)],
            cellVert[cIdx(i, j - 1, k)],
            cellVert[cIdx(i, j, k)],
            cellVert[cIdx(i - 1, j, k)],
            !v000
          );
        }
      }
    }
  }

  const bodyVertCount = positions.length / 3;
  const extraVerts = [];
  const extraIndices = [];

  // 1. Subtle Heterochromia Eyeballs:
  // Right eye (x < 0, viewer's left): matId = 2.0 (warm amber-brown)
  // Left eye (x > 0, viewer's right): matId = 2.5 (pale hazel/gold-green)
  const eyeDefs = [
    { c: [-0.098, 0.452, 0.716], matId: 2.0 },
    { c: [0.098, 0.452, 0.716], matId: 2.5 },
  ];
  const eyeR = 0.039;
  const segU = 14, segV = 10;
  for (const eye of eyeDefs) {
    const [ex, ey, ez] = eye.c;
    const base = bodyVertCount + extraVerts.length / 12;
    for (let iv = 0; iv <= segV; iv++) {
      const phi = (iv / segV) * Math.PI;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      for (let iu = 0; iu <= segU; iu++) {
        const theta = (iu / segU) * Math.PI * 2;
        const nx = sp * Math.cos(theta);
        const ny = cp;
        const nz = sp * Math.sin(theta);
        const px = ex + nx * eyeR;
        const py = ey + ny * eyeR;
        const pz = ez + nz * eyeR;
        extraVerts.push(px, py, pz, nx, ny, nz, 0.8, 0.5, 0.2, eye.matId, dogSpineU(pz), 1.0);
      }
    }
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = base + iv * (segU + 1) + iu;
        const b = a + segU + 1;
        extraIndices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }

  // 2. Parametric Woven Plaid Bandana draped around the collar with V-point down the front chest!
  // Wraps smoothly around neck (theta in [-pi, pi], 0 = front chest center) with triangular drop in front.
  const bCols = 36, bRows = 10;
  const bBase = bodyVertCount + extraVerts.length / 12;
  for (let ir = 0; ir <= bRows; ir++) {
    const v = ir / bRows; // 0 = upper collar fold, 1 = lower V-point hem
    for (let ic = 0; ic <= bCols; ic++) {
      const uFrac = ic / bCols;
      const theta = (uFrac - 0.5) * Math.PI * 2; // 0 = front center (+Z), +/-pi = back of neck
      const frontWeight = Math.pow(Math.max(Math.cos(theta * 0.5), 0), 2.2);
      // Natural cloth folds
      const fold = 0.008 * Math.sin(theta * 5.0 + v * 4.0) * v;
      const drop = (0.045 + 0.255 * frontWeight) * v;

      // Collar centerline & elliptical radius hugging neck/chest just outside fur
      const radX = mixNum(0.205, 0.238, v * frontWeight) + fold;
      const radZ = mixNum(0.200, 0.245, v * frontWeight) + fold;
      const cx = 0.0;
      const cy = 0.235 - 0.065 * Math.cos(theta) - drop;
      const cz = 0.345 + 0.045 * v * frontWeight;

      const px = cx + Math.sin(theta) * radX;
      const py = cy;
      const pz = cz + Math.cos(theta) * radZ;

      // Outward normal
      const nnx = Math.sin(theta);
      const nny = -0.18 * frontWeight;
      const nnz = Math.cos(theta);
      const nl = Math.hypot(nnx, nny, nnz) || 1;
      const ao = mixNum(0.82, 1.0, v) * (0.88 + 0.12 * Math.cos(theta * 5.0 + v * 4.0));

      // Store bandana UV in color.rg, matId = 3.0 in color.a
      extraVerts.push(
        px, py, pz,
        nnx / nl, nny / nl, nnz / nl,
        uFrac * 2.2, v * 1.15, 0.0, 3.0,
        dogSpineU(pz), ao
      );
    }
  }
  for (let ir = 0; ir < bRows; ir++) {
    for (let ic = 0; ic < bCols; ic++) {
      const a = bBase + ir * (bCols + 1) + ic;
      const b = a + bCols + 1;
      extraIndices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  // 3. Wet Slate & Mossy Grass Studio Floor Disc at y = -0.62 (matId = 4.0)
  const fSeg = 48;
  const fRad = 4.2;
  const fBase = bodyVertCount + extraVerts.length / 12;
  extraVerts.push(0, -0.62, 0, 0, 1, 0, 0, 0, 0, 4.0, 0.5, 1.0);
  for (let i = 0; i <= fSeg; i++) {
    const a = (i / fSeg) * Math.PI * 2;
    extraVerts.push(Math.cos(a) * fRad, -0.62, Math.sin(a) * fRad, 0, 1, 0, 0, 0, 0, 4.0, 0.5, 1.0);
  }
  for (let i = 0; i < fSeg; i++) {
    extraIndices.push(fBase, fBase + 1 + i + 1, fBase + 1 + i);
  }

  const totalVerts = bodyVertCount + extraVerts.length / 12;
  const vbuf = new Float32Array(totalVerts * 12);
  for (let i = 0; i < bodyVertCount; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const [nnx, nny, nnz] = dogNormal(px, py, pz);
    const coat = dogCoatSample(px, py, pz, nnx, nny, nnz);
    const o = i * 12;
    vbuf[o + 0] = px; vbuf[o + 1] = py; vbuf[o + 2] = pz;
    vbuf[o + 3] = nnx; vbuf[o + 4] = nny; vbuf[o + 5] = nnz;
    vbuf[o + 6] = coat.r; vbuf[o + 7] = coat.g; vbuf[o + 8] = coat.b; vbuf[o + 9] = coat.matId;
    vbuf[o + 10] = dogSpineU(pz); vbuf[o + 11] = coat.ao ?? 0.9;
  }
  vbuf.set(extraVerts, bodyVertCount * 12);

  const ibuf = new Uint32Array(indices.length + extraIndices.length);
  ibuf.set(indices, 0);
  ibuf.set(extraIndices, indices.length);

  return { vbuf, ibuf, bodyVertCount, bodyIndexCount: indices.length };
}

// ============================================================================
// Stratified 26,000 Curly Doodle Fur Strands + 3,400 Water Droplets
// ============================================================================
function buildFurAndDroplets(mesh) {
  const rng = mulberry32(20270519);
  const { vbuf, ibuf, bodyIndexCount } = mesh;

  const triCount = bodyIndexCount / 3;
  const cdf = new Float32Array(triCount);
  let totalWeight = 0;

  for (let t = 0; t < triCount; t++) {
    const i0 = ibuf[t * 3] * 12;
    const i1 = ibuf[t * 3 + 1] * 12;
    const i2 = ibuf[t * 3 + 2] * 12;

    const x0 = vbuf[i0], y0 = vbuf[i0 + 1], z0 = vbuf[i0 + 2];
    const x1 = vbuf[i1], y1 = vbuf[i1 + 1], z1 = vbuf[i1 + 2];
    const x2 = vbuf[i2], y2 = vbuf[i2 + 1], z2 = vbuf[i2 + 2];
    const cx = (x0 + x1 + x2) / 3;
    const cy = (y0 + y1 + y2) / 3;
    const cz = (z0 + z1 + z2) / 3;

    const matSum = vbuf[i0 + 9] + vbuf[i1 + 9] + vbuf[i2 + 9];
    const nearEye = Math.hypot(Math.abs(cx) - 0.098, cy - 0.452, cz - 0.716) < 0.058;
    const flatPawSole = cy < -0.608;
    let w = 0;
    if (matSum < 0.5 && !nearEye && !flatPawSole) {
      const ex1 = x1 - x0, ey1 = y1 - y0, ez1 = z1 - z0;
      const ex2 = x2 - x0, ey2 = y2 - y0, ez2 = z2 - z0;
      const crx = ey1 * ez2 - ez1 * ey2;
      const cry = ez1 * ex2 - ex1 * ez2;
      const crz = ex1 * ey2 - ey1 * ex2;
      const area = 0.5 * Math.hypot(crx, cry, crz);
      // Extra plush density on head, floppy ears, white muzzle, curly legs & plumed tail
      const headBoost = 1.0 + 0.95 * smoothstep(0.28, 0.55, cz);
      const tailBoost = 1.0 + 0.85 * smoothstep(-0.58, -0.78, cz);
      w = area * headBoost * tailBoost;
    }
    totalWeight += w;
    cdf[t] = totalWeight;
  }

  function sampleSurfacePoint() {
    const r = rng() * totalWeight;
    let lo = 0, hi = triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < r) lo = mid + 1;
      else hi = mid;
    }
    const i0 = ibuf[lo * 3] * 12;
    const i1 = ibuf[lo * 3 + 1] * 12;
    const i2 = ibuf[lo * 3 + 2] * 12;
    let u = rng(), v = rng();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v;
    const px = w * vbuf[i0] + u * vbuf[i1] + v * vbuf[i2];
    const py = w * vbuf[i0 + 1] + u * vbuf[i1 + 1] + v * vbuf[i2 + 1];
    const pz = w * vbuf[i0 + 2] + u * vbuf[i1 + 2] + v * vbuf[i2 + 2];
    const nx = w * vbuf[i0 + 3] + u * vbuf[i1 + 3] + v * vbuf[i2 + 3];
    const ny = w * vbuf[i0 + 4] + u * vbuf[i1 + 4] + v * vbuf[i2 + 4];
    const nz = w * vbuf[i0 + 5] + u * vbuf[i1 + 5] + v * vbuf[i2 + 5];
    const nl = Math.hypot(nx, ny, nz) || 1;
    const cr = w * vbuf[i0 + 6] + u * vbuf[i1 + 6] + v * vbuf[i2 + 6];
    const cg = w * vbuf[i0 + 7] + u * vbuf[i1 + 7] + v * vbuf[i2 + 7];
    const cb = w * vbuf[i0 + 8] + u * vbuf[i1 + 8] + v * vbuf[i2 + 8];
    return { px, py, pz, nx: nx / nl, ny: ny / nl, nz: nz / nl, cr, cg, cb };
  }

  // 1. Pick 420 local clump attractors across the body for wet capillary doodle ringlets
  const CLUMP_COUNT = 420;
  const clumps = new Float32Array(CLUMP_COUNT * 3);
  for (let c = 0; c < CLUMP_COUNT; c++) {
    const s = sampleSurfacePoint();
    clumps[c * 3] = s.px;
    clumps[c * 3 + 1] = s.py;
    clumps[c * 3 + 2] = s.pz;
  }

  // 2. Generate 26,000 StrandSeed records (20 floats = 80 bytes each)
  const strandData = new Float32Array(STRAND_COUNT * 20);
  const dropletAnchors = [];

  for (let i = 0; i < STRAND_COUNT; i++) {
    const s = sampleSurfacePoint();
    const u = dogSpineU(s.pz);
    const ang = dogRadialAng(s.px, s.py, u);
    const ax = Math.abs(s.px);

    let bestC = 0, bestD2 = 1e9;
    for (let c = 0; c < CLUMP_COUNT; c++) {
      const dx = s.px - clumps[c * 3];
      const dy = s.py - clumps[c * 3 + 1];
      const dz = s.pz - clumps[c * 3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestC = c; }
    }

    const isEar = smoothstep(0.155, 0.205, ax) * smoothstep(0.28, 0.38, s.pz) * smoothstep(0.62, 0.52, s.pz) * smoothstep(0.08, 0.18, s.py) * smoothstep(0.55, 0.45, s.py);
    const isTail = smoothstep(-0.60, -0.74, s.pz) * smoothstep(0.06, 0.22, s.py);
    const isMuzzle = smoothstep(0.62, 0.78, s.pz) * smoothstep(0.44, 0.30, s.py);
    const isLeg = smoothstep(-0.20, -0.45, s.py);
    const eyeRingDist = Math.hypot(ax - 0.098, s.py - 0.452, s.pz - 0.716);
    const nearEyeTrim = 1.0 - smoothstep(0.056, 0.125, eyeRingDist);
    const bridgeTrim = (1.0 - smoothstep(0.02, 0.08, ax)) * smoothstep(0.39, 0.45, s.py) * smoothstep(0.52, 0.45, s.py) * smoothstep(0.62, 0.72, s.pz);

    // Doodle coat length & curly lock geometry by anatomical zone:
    let hairLen = 0.086 + 0.068 * isEar + 0.105 * isTail + 0.014 * isLeg;
    hairLen *= mixNum(1.0, 0.56, isMuzzle);
    // Trim fur cleanly around eye sockets & nose bridge so both heterochromia eyes read clearly!
    hairLen *= mixNum(1.0, 0.30, Math.max(nearEyeTrim, bridgeTrim * 0.8));
    // Keep collar area under bandana slightly trimmer so bandana sits cleanly on top
    const underBandana = smoothstep(0.16, 0.30, s.pz) * smoothstep(0.44, 0.34, s.pz) * smoothstep(-0.04, 0.08, s.py) * smoothstep(0.26, 0.18, s.py);
    hairLen *= mixNum(1.0, 0.48, underBandana);
    hairLen *= 0.80 + 0.40 * rng();

    const radius = (0.0070 + 0.0024 * isTail + 0.0016 * isLeg) * mixNum(1.0, 0.74, isMuzzle) * (0.82 + 0.36 * rng());

    // Helical doodle curl parameters (amp, freq in radians along strand)
    let curlAmp = 0.017 + 0.010 * isLeg - 0.005 * isTail;
    let curlFreq = 8.2 + 3.8 * isLeg - 3.0 * isEar - 4.8 * isTail;
    if (isMuzzle > 0.3 || nearEyeTrim > 0.3) {
      curlAmp *= 0.50;
      curlFreq *= 0.72;
    }
    curlAmp *= 0.75 + 0.50 * rng();
    curlFreq *= 0.82 + 0.36 * rng();

    // Subtle natural coat-tone jitter (preserves merle mottling & crisp white/rust markings)
    const toneJitter = 0.86 + 0.28 * rng();
    const cr = clamp(s.cr * toneJitter, 0.03, 0.94);
    const cg = clamp(s.cg * toneJitter, 0.03, 0.94);
    const cb = clamp(s.cb * toneJitter, 0.035, 0.94);

    const o = i * 20;
    strandData[o + 0] = s.px;
    strandData[o + 1] = s.py;
    strandData[o + 2] = s.pz;
    strandData[o + 3] = u;

    strandData[o + 4] = s.nx;
    strandData[o + 5] = s.ny;
    strandData[o + 6] = s.nz;
    strandData[o + 7] = ang;

    strandData[o + 8] = clumps[bestC * 3];
    strandData[o + 9] = clumps[bestC * 3 + 1];
    strandData[o + 10] = clumps[bestC * 3 + 2];
    strandData[o + 11] = hairLen;

    strandData[o + 12] = cr;
    strandData[o + 13] = cg;
    strandData[o + 14] = cb;
    strandData[o + 15] = radius;

    strandData[o + 16] = curlAmp;
    strandData[o + 17] = curlFreq;
    strandData[o + 18] = rng();
    strandData[o + 19] = isEar;

    if (i < 3000 && s.py > -0.45) {
      dropletAnchors.push({
        px: s.px + s.nx * hairLen * 0.82,
        py: s.py + s.ny * hairLen * 0.82,
        pz: s.pz + s.nz * hairLen * 0.82,
        nx: s.nx, ny: s.ny, nz: s.nz, u, ang,
      });
    }
  }

  // 3. Generate 3,400 DropletSeed records (16 floats = 64 bytes each)
  const dropletData = new Float32Array(DROPLET_COUNT * 16);
  for (let i = 0; i < DROPLET_COUNT; i++) {
    const o = i * 16;
    if (i >= 3000) {
      // Kind 2: Ambient backlit rain streaks
      const rx = (rng() - 0.5) * 5.2;
      const rz = (rng() - 0.5) * 4.4 - 0.1;
      dropletData[o + 0] = rx;
      dropletData[o + 1] = 0;
      dropletData[o + 2] = rz;
      dropletData[o + 3] = 0;

      dropletData[o + 4] = 0;
      dropletData[o + 5] = 1;
      dropletData[o + 6] = 0;
      dropletData[o + 7] = 0;

      dropletData[o + 8] = 0;
      dropletData[o + 9] = 0.5 + rng();
      dropletData[o + 10] = 0.0045 + rng() * 0.004;
      dropletData[o + 11] = 2.0;

      dropletData[o + 12] = 0;
      dropletData[o + 13] = 0;
      dropletData[o + 14] = 0;
      dropletData[o + 15] = rng();
      continue;
    }

    const a = dropletAnchors[i % dropletAnchors.length];
    const isMist = i >= 2250;
    const launchPhase = 0.04 + rng() * 0.70;
    const speedScale = isMist ? (0.55 + rng() * 0.85) : (0.85 + rng() * 1.15);
    const size = isMist ? (0.042 + rng() * 0.056) : (0.0085 + rng() * 0.0115);

    dropletData[o + 0] = a.px;
    dropletData[o + 1] = a.py;
    dropletData[o + 2] = a.pz;
    dropletData[o + 3] = a.u;

    dropletData[o + 4] = a.nx;
    dropletData[o + 5] = a.ny;
    dropletData[o + 6] = a.nz;
    dropletData[o + 7] = a.ang;

    dropletData[o + 8] = launchPhase;
    dropletData[o + 9] = speedScale;
    dropletData[o + 10] = size;
    dropletData[o + 11] = isMist ? 1.0 : 0.0;

    dropletData[o + 12] = (rng() - 0.5) * 2.0;
    dropletData[o + 13] = (rng() - 0.5) * 2.0;
    dropletData[o + 14] = (rng() - 0.5) * 2.0;
    dropletData[o + 15] = rng();
  }

  return { strandData, dropletData };
}

// ============================================================================
// Matrix Helpers (Column-Major for WGSL)
// ============================================================================
function mat4Perspective(fovy, aspect, near, far) {
  const f = 1.0 / Math.tan(fovy * 0.5);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, far * nf, -1,
    0, 0, near * far * nf, 0,
  ]);
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return {
    mat: new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1,
    ]),
    right: [xx, xy, xz],
    up: [yx, yy, yz],
  };
}

function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

// ============================================================================
// Living Simulation Cycle: Soaking Rain -> Explosive Shake -> Dry Bloom -> Loop
// ============================================================================
function evaluateCycle(t) {
  const ct = ((t % CYCLE_SEC) + CYCLE_SEC) % CYCLE_SEC;

  if (ct < 2.6) {
    return {
      shakePhase: 0.0,
      globalWetness: 1.0,
      rainIntensity: 1.0,
      shakeEnergy: 0.0,
      dryWaveFront: -0.35,
    };
  }
  if (ct < 5.3) {
    const u = (ct - 2.6) / 2.7;
    return {
      shakePhase: u,
      globalWetness: 1.0,
      rainIntensity: clamp(1.0 - smoothstep(0.0, 0.35, u) * 0.85, 0.15, 1.0),
      shakeEnergy: 1.0,
      dryWaveFront: -0.25 + 1.60 * smoothstep(0.08, 0.92, u),
    };
  }
  if (ct < 7.5) {
    return {
      shakePhase: 1.0,
      globalWetness: 1.0,
      rainIntensity: 0.06,
      shakeEnergy: 0.0,
      dryWaveFront: 1.35,
    };
  }
  const r = (ct - 7.5) / 1.5;
  const s = smoothstep(0, 1, r);
  return {
    shakePhase: 0.0,
    globalWetness: 1.0,
    rainIntensity: 0.06 + 0.94 * s,
    shakeEnergy: 0.0,
    dryWaveFront: mixNum(1.35, -0.35, s),
  };
}

// ============================================================================
// Main WebGPU Initialization & Loop
// ============================================================================
async function main() {
  if (!navigator.gpu) {
    showError('WebGPU required');
    return;
  }

  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    showError('WebGPU required');
    return;
  }

  const device = await adapter.requestDevice();
  device.onuncapturederror = (e) => showError('WebGPU error: ' + (e.error?.message || e.error));
  device.lost.then(() => showError('WebGPU device lost. Reload to resume.'));

  const ctx = canvas.getContext('webgpu');
  if (!ctx) {
    showError('WebGPU required');
    return;
  }
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const [weightsRes, dogWgslRes, sceneWgslRes] = await Promise.all([
    fetch('dog.int8.bin', { cache: 'no-store' }),
    fetch('dog.wgsl', { cache: 'no-store' }),
    fetch('scene.wgsl', { cache: 'no-store' }),
  ]);
  if (!weightsRes.ok || !dogWgslRes.ok || !sceneWgslRes.ok) {
    throw new Error('Failed to load Relic neural field or shaders');
  }

  const weightsU8 = new Uint8Array(await weightsRes.arrayBuffer());
  if (weightsU8.byteLength !== WEIGHT_BYTES) {
    throw new Error(`Expected ${WEIGHT_BYTES} B dog.int8.bin, got ${weightsU8.byteLength}`);
  }
  const weightsF32 = new Float32Array(WEIGHT_BYTES);
  for (let i = 0; i < WEIGHT_BYTES; i++) {
    weightsF32[i] = (weightsU8[i] - 128) / 160.0;
  }

  const [dogWgsl, sceneWgsl] = await Promise.all([dogWgslRes.text(), sceneWgslRes.text()]);
  const shaderModule = device.createShaderModule({
    label: 'wet-dog-scene',
    code: dogWgsl + '\n' + sceneWgsl,
  });
  const compInfo = await shaderModule.getCompilationInfo();
  const compErrors = compInfo.messages.filter((m) => m.type === 'error');
  if (compErrors.length) {
    throw new Error(compErrors.map((m) => `line ${m.lineNum}: ${m.message}`).join('\n'));
  }

  const mesh = buildDogMesh();
  const { strandData, dropletData } = buildFurAndDroplets(mesh);

  const weightsBuf = device.createBuffer({
    size: weightsF32.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(weightsBuf, 0, weightsF32);

  const uniformBuf = device.createBuffer({
    size: 256,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const bodyVBuf = device.createBuffer({
    size: mesh.vbuf.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(bodyVBuf, 0, mesh.vbuf);

  const bodyIBuf = device.createBuffer({
    size: mesh.ibuf.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(bodyIBuf, 0, mesh.ibuf);

  const strandSeedBuf = device.createBuffer({
    size: strandData.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(strandSeedBuf, 0, strandData);

  // StrandState = 6 vec4f = 96 bytes per strand
  const strandStateBuf = device.createBuffer({
    size: STRAND_COUNT * 96,
    usage: GPUBufferUsage.STORAGE,
  });

  const fieldGridBuf = device.createBuffer({
    size: GRID_U * GRID_A * 16,
    usage: GPUBufferUsage.STORAGE,
  });

  const dropletSeedBuf = device.createBuffer({
    size: dropletData.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(dropletSeedBuf, 0, dropletData);

  // DropletState = 3 vec4f = 48 bytes per droplet
  const dropletStateBuf = device.createBuffer({
    size: DROPLET_COUNT * 48,
    usage: GPUBufferUsage.STORAGE,
  });

  const fieldGridCompute = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: shaderModule, entryPoint: 'evalNeuralFieldGrid' },
  });
  const strandCompute = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: shaderModule, entryPoint: 'updateStrands' },
  });
  const dropletCompute = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: shaderModule, entryPoint: 'updateDroplets' },
  });

  const depthFormat = 'depth24plus';

  const bgPipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module: shaderModule, entryPoint: 'vertBg' },
    fragment: { module: shaderModule, entryPoint: 'fragBg', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
    depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: 'always' },
  });

  const bodyPipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: {
      module: shaderModule,
      entryPoint: 'vertBody',
      buffers: [{
        arrayStride: 48,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x3' },
          { shaderLocation: 1, offset: 12, format: 'float32x3' },
          { shaderLocation: 2, offset: 24, format: 'float32x4' },
          { shaderLocation: 3, offset: 40, format: 'float32x2' },
        ],
      }],
    },
    fragment: { module: shaderModule, entryPoint: 'fragBody', targets: [{ format }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: 'less' },
  });

  const furPipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module: shaderModule, entryPoint: 'vertFur' },
    fragment: { module: shaderModule, entryPoint: 'fragFur', targets: [{ format }] },
    primitive: { topology: 'triangle-strip', cullMode: 'none' },
    depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: 'less' },
  });

  const dropletPipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module: shaderModule, entryPoint: 'vertDroplet' },
    fragment: {
      module: shaderModule,
      entryPoint: 'fragDroplet',
      targets: [{
        format,
        blend: {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
        },
      }],
    },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: 'less' },
  });

  const fieldGridComputeBG = device.createBindGroup({
    layout: fieldGridCompute.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: weightsBuf } },
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 8, resource: { buffer: fieldGridBuf } },
    ],
  });
  const strandComputeBG = device.createBindGroup({
    layout: strandCompute.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 2, resource: { buffer: strandSeedBuf } },
      { binding: 3, resource: { buffer: strandStateBuf } },
      { binding: 9, resource: { buffer: fieldGridBuf } },
    ],
  });
  const dropletComputeBG = device.createBindGroup({
    layout: dropletCompute.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: weightsBuf } },
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 4, resource: { buffer: dropletSeedBuf } },
      { binding: 5, resource: { buffer: dropletStateBuf } },
    ],
  });
  const bgBG = device.createBindGroup({
    layout: bgPipeline.getBindGroupLayout(0),
    entries: [{ binding: 1, resource: { buffer: uniformBuf } }],
  });
  const bodyBG = device.createBindGroup({
    layout: bodyPipeline.getBindGroupLayout(0),
    entries: [{ binding: 1, resource: { buffer: uniformBuf } }],
  });
  const furBG = device.createBindGroup({
    layout: furPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 6, resource: { buffer: strandStateBuf } },
    ],
  });
  const dropletBG = device.createBindGroup({
    layout: dropletPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 7, resource: { buffer: dropletStateBuf } },
    ],
  });

  let depthTex = null;
  let depthView = null;
  let curW = 0, curH = 0;

  function ensureSize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (w !== curW || h !== curH) {
      curW = w;
      curH = h;
      canvas.width = w;
      canvas.height = h;
      depthTex?.destroy();
      depthTex = device.createTexture({
        size: [w, h],
        format: depthFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      depthView = depthTex.createView();
    }
  }

  // Interactive Orbit Camera (Hero 3/4 Front-Facing Full-Body Doodle Framing)
  let camAz = 0.33;
  let camEl = 0.14;
  let camDist = 3.20;
  const target = [0.0, 0.03, 0.04];

  let dragging = false;
  let lastX = 0, lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    camAz -= (e.clientX - lastX) * 0.007;
    camEl = clamp(camEl + (e.clientY - lastY) * 0.006, -0.35, 0.72);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const endDrag = () => { dragging = false; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    camDist = clamp(camDist + e.deltaY * 0.002, 1.85, 4.8);
  }, { passive: false });

  let simTime = 0.4;
  let lastNow = performance.now();
  let rafId = 0;

  shakeBtn.addEventListener('click', () => {
    simTime = 2.62;
  });
  soakBtn.addEventListener('click', () => {
    simTime = 0.2;
  });

  const uniformF32 = new Float32Array(52);

  function renderFrame(t) {
    ensureSize();
    const aspect = curW / curH;
    const fov = 0.58;

    const az = camAz + 0.05 * Math.sin(t * 0.35);
    const el = camEl + 0.015 * Math.cos(t * 0.45);
    const effDist = aspect < 1.0 ? camDist / Math.pow(aspect, 0.58) : camDist;
    const eye = [
      target[0] + effDist * Math.cos(el) * Math.sin(az),
      target[1] + effDist * Math.sin(el),
      target[2] + effDist * Math.cos(el) * Math.cos(az),
    ];

    const proj = mat4Perspective(fov, aspect, 0.08, 40.0);
    const view = mat4LookAt(eye, target, [0, 1, 0]);
    const viewProj = mat4Mul(proj, view.mat);

    const state = evaluateCycle(t);

    uniformF32.set(viewProj, 0);
    uniformF32[16] = 1; uniformF32[21] = 1; uniformF32[26] = 1; uniformF32[31] = 1;
    uniformF32[32] = eye[0]; uniformF32[33] = eye[1]; uniformF32[34] = eye[2]; uniformF32[35] = t;
    uniformF32[36] = view.right[0]; uniformF32[37] = view.right[1]; uniformF32[38] = view.right[2]; uniformF32[39] = aspect;
    uniformF32[40] = view.up[0]; uniformF32[41] = view.up[1]; uniformF32[42] = view.up[2]; uniformF32[43] = Math.tan(fov * 0.5);
    uniformF32[44] = state.shakePhase;
    uniformF32[45] = state.globalWetness;
    uniformF32[46] = state.rainIntensity;
    uniformF32[47] = t;
    uniformF32[48] = state.shakeEnergy;
    uniformF32[49] = state.dryWaveFront;
    uniformF32[50] = t;
    uniformF32[51] = 0;

    device.queue.writeBuffer(uniformBuf, 0, uniformF32);

    const encoder = device.createCommandEncoder();

    const cpass = encoder.beginComputePass();
    cpass.setPipeline(fieldGridCompute);
    cpass.setBindGroup(0, fieldGridComputeBG);
    cpass.dispatchWorkgroups(Math.ceil((GRID_U * GRID_A) / 64));

    cpass.setPipeline(strandCompute);
    cpass.setBindGroup(0, strandComputeBG);
    cpass.dispatchWorkgroups(Math.ceil(STRAND_COUNT / 64));

    cpass.setPipeline(dropletCompute);
    cpass.setBindGroup(0, dropletComputeBG);
    cpass.dispatchWorkgroups(Math.ceil(DROPLET_COUNT / 64));
    cpass.end();

    const rpass = encoder.beginRenderPass({
      colorAttachments: [{
        view: ctx.getCurrentTexture().createView(),
        clearValue: { r: 0.02, g: 0.03, b: 0.05, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: depthView,
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });

    rpass.setPipeline(bgPipeline);
    rpass.setBindGroup(0, bgBG);
    rpass.draw(3);

    rpass.setPipeline(bodyPipeline);
    rpass.setBindGroup(0, bodyBG);
    rpass.setVertexBuffer(0, bodyVBuf);
    rpass.setIndexBuffer(bodyIBuf, 'uint32');
    rpass.drawIndexed(mesh.ibuf.length);

    rpass.setPipeline(furPipeline);
    rpass.setBindGroup(0, furBG);
    rpass.draw(12, STRAND_COUNT);

    rpass.setPipeline(dropletPipeline);
    rpass.setBindGroup(0, dropletBG);
    rpass.draw(6, DROPLET_COUNT);

    rpass.end();
    device.queue.submit([encoder.finish()]);
  }

  // Deterministic cinema & verification hook
  window.dogFrame = async (t) => {
    simTime = t;
    renderFrame(t);
    await device.queue.onSubmittedWorkDone();
  };

  statusEl.hidden = true;
  navEl.hidden = false;

  if (fixedMode) {
    renderFrame(simTime);
    await device.queue.onSubmittedWorkDone();
    return;
  }

  function tick(now) {
    if (document.hidden) {
      rafId = 0;
      return;
    }
    const dt = Math.min((now - lastNow) * 0.001, 0.05);
    lastNow = now;
    simTime += dt;
    renderFrame(simTime);
    rafId = requestAnimationFrame(tick);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !rafId && !fixedMode) {
      lastNow = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  });

  lastNow = performance.now();
  rafId = requestAnimationFrame(tick);
}

main().catch((err) => {
  console.error(err);
  showError(err?.message || String(err));
});
