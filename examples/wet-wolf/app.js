// Wet Wolf Shake — Relic Mode 2 Flagship WebGPU Showcase
// Loads 3,848 B INT8 Relic neural field (wolf.int8.bin + wolf.wgsl) to drive
// 18,000 live GPU-instanced Cosserat fur strands + 2,800 centrifugal water droplets,
// liquid streaks, misty spray, and forest rain over a sculpted timber-wolf bust.

const WEIGHT_BYTES = 3848; // 52 * (52 + 22) = 962 vec4f
const STRAND_COUNT = 22000;
const DROPLET_COUNT = 3200; // 2100 drops + 700 mist + 400 rain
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
// Deterministic PRNG (Mulberry32)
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

// ============================================================================
// Anatomical Timber Wolf Bust & Shoulders SDF
// ============================================================================
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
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

// Sculpted wolf bust SDF (symmetric in X, Y up, Z forward toward nose)
function wolfSDF(px, py, pz) {
  const ax = Math.abs(px);

  // 1. Broad muscular shoulders, chest keel & dorsal withers
  let d = sdEllipsoid(px, py, pz, 0, -0.34, -0.84, 0.56, 0.54, 0.62);
  const chest = sdEllipsoid(px, py, pz, 0, -0.66, -0.56, 0.45, 0.46, 0.52);
  d = smin(d, chest, 0.16);
  const withers = sdTaperedCapsule(px, py, pz, 0, 0.12, -0.52, 0, 0.04, -1.10, 0.25, 0.29);
  d = smin(d, withers, 0.16);

  // 2. Powerful arched neck & thick ruff
  const neck = sdTaperedCapsule(px, py, pz, 0, -0.18, -0.62, 0, 0.25, -0.02, 0.39, 0.30);
  d = smin(d, neck, 0.16);
  const ruff = sdEllipsoid(px, py, pz, 0, 0.07, -0.22, 0.42, 0.36, 0.34);
  d = smin(d, ruff, 0.14);

  // 3. Broad wolf cranium & cheek flares (zygomatic ruff)
  const skull = sdEllipsoid(px, py, pz, 0, 0.36, 0.14, 0.285, 0.265, 0.32);
  d = smin(d, skull, 0.12);
  const cheek = sdEllipsoid(ax, py, pz, 0.225, 0.23, 0.11, 0.175, 0.16, 0.21);
  d = smin(d, cheek, 0.11);

  // 4. Prominent brow ridges + subtle eye socket hollows
  const brow = sdTaperedCapsule(ax, py, pz, 0.07, 0.495, 0.35, 0.20, 0.455, 0.24, 0.072, 0.064);
  d = smin(d, brow, 0.065);
  const socket = Math.hypot(ax - 0.155, py - 0.402, pz - 0.375) - 0.068;
  d = smax(d, -socket, 0.032);

  // 5. Long tapered timber-wolf muzzle, nasal bridge & lower jaw
  const snout = sdTaperedCapsule(px, py, pz, 0, 0.34, 0.30, 0, 0.275, 0.84, 0.142, 0.084);
  d = smin(d, snout, 0.095);
  const jaw = sdTaperedCapsule(px, py, pz, 0, 0.21, 0.26, 0, 0.175, 0.75, 0.115, 0.062);
  d = smin(d, jaw, 0.075);
  const whiskerPad = sdEllipsoid(ax, py, pz, 0.062, 0.245, 0.67, 0.065, 0.056, 0.12);
  d = smin(d, whiskerPad, 0.045);

  // 6. Distinct black nose tip (rhinarium)
  const nose = sdEllipsoid(px, py, pz, 0, 0.285, 0.885, 0.072, 0.054, 0.050);
  d = smin(d, nose, 0.025);

  // 7. Tall, pointed, slightly cupped wolf ears
  // Flatten ear slightly along Z for realistic triangular silhouette
  const ear = sdTaperedCapsule(ax, py, (pz - 0.06) * 1.45 + 0.06, 0.165, 0.50, 0.06, 0.275, 0.875, 0.095, 0.112, 0.020);
  d = smin(d, ear, 0.052);
  const innerEar = sdEllipsoid(ax, py, pz, 0.215, 0.66, 0.145, 0.055, 0.135, 0.050);
  d = smax(d, -innerEar, 0.022);

  // Clean bust crop at lower shoulders/chest
  const cutBottom = -0.95 - py;
  const cutBack = -1.32 - pz;
  d = smax(d, cutBottom, 0.10);
  d = smax(d, cutBack, 0.12);

  return d;
}

function wolfNormal(x, y, z) {
  const e = 0.004;
  const nx = wolfSDF(x + e, y, z) - wolfSDF(x - e, y, z);
  const ny = wolfSDF(x, y + e, z) - wolfSDF(x, y - e, z);
  const nz = wolfSDF(x, y, z + e) - wolfSDF(x, y, z - e);
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function wolfSpineU(z) {
  return clamp((0.86 - z) / 2.12, 0, 1);
}

function wolfRadialAng(x, y, u) {
  const cy = 0.28 - 0.14 * smoothstep(0.0, 0.45, u) - 0.42 * smoothstep(0.45, 1.0, u);
  let a = Math.atan2(x, y - cy); // 0 = dorsal top, pi/-pi = ventral
  if (a < 0) a += Math.PI * 2;
  return a / (Math.PI * 2);
}

// Timber wolf coat coloration + material classification (0=coat, 1=nose)
function wolfCoatSample(x, y, z, nx, ny, nz) {
  const ax = Math.abs(x);
  // Wet black nose pad
  const noseDist = Math.hypot(x / 0.088, (y - 0.285) / 0.068, (z - 0.885) / 0.068);
  if (noseDist < 1.06 && z > 0.82) {
    return { r: 0.025, g: 0.027, b: 0.032, matId: 1.0, furMask: 0.0 };
  }

  // Eye socket bare rim
  const eyeDist = Math.hypot(ax - 0.148, y - 0.398, z - 0.365);
  const nearEye = smoothstep(0.068, 0.115, eyeDist);

  // Dorsal-ventral coat gradient (dark charcoal saddle -> silver-taupe flanks -> pale cream cheeks/throat)
  const u = wolfSpineU(z);
  const cy = 0.28 - 0.14 * smoothstep(0.0, 0.45, u) - 0.42 * smoothstep(0.45, 1.0, u);
  const dorsal = clamp((y - cy + 0.12) / 0.52, 0, 1);

  // Dark muzzle bridge & brow mask
  const snoutBridge = smoothstep(0.28, 0.72, z) * smoothstep(0.24, 0.36, y) * (1 - smoothstep(0.06, 0.15, ax));
  // Pale cheek ruff & lower muzzle/chin
  const paleCheek = smoothstep(0.12, 0.30, ax) * smoothstep(0.42, 0.06, y) * smoothstep(-0.35, 0.25, z);
  const paleChin = smoothstep(0.32, 0.15, y) * smoothstep(0.15, 0.70, z);
  const paleChest = smoothstep(-0.12, -0.68, y) * smoothstep(-0.95, -0.25, z);
  // Dark ear tips
  const earTip = smoothstep(0.68, 0.88, y) * smoothstep(0.14, 0.28, ax);

  // Base timber wolf palette (linear RGB)
  let r = 0.46, g = 0.44, b = 0.41;
  // Dark dorsal saddle
  const saddle = smoothstep(0.42, 0.88, dorsal) * smoothstep(0.25, -0.85, z);
  r = r * (1 - 0.70 * saddle) + 0.10 * saddle;
  g = g * (1 - 0.70 * saddle) + 0.11 * saddle;
  b = b * (1 - 0.68 * saddle) + 0.13 * saddle;

  // Warm tawny behind ears & neck ruff transition
  const tawny = smoothstep(0.05, 0.35, z) * smoothstep(0.25, 0.55, y) * 0.28;
  r += tawny * 0.18;
  g += tawny * 0.08;

  // Pale cream-silver cheeks, chin & chest ruff
  const pale = clamp(paleCheek * 0.85 + paleChin * 0.85 + paleChest * 0.72, 0, 1);
  r = r * (1 - pale) + 0.76 * pale;
  g = g * (1 - pale) + 0.74 * pale;
  b = b * (1 - pale) + 0.71 * pale;

  // Dark muzzle bridge & ear tips
  const darkMark = clamp(snoutBridge * 0.72 + earTip * 0.75, 0, 1);
  r *= 1 - 0.65 * darkMark;
  g *= 1 - 0.64 * darkMark;
  b *= 1 - 0.60 * darkMark;

  // Subtle ambient occlusion near eye sockets & underside
  const ao = clamp(0.62 + 0.38 * (ny * 0.5 + 0.5), 0.45, 1.0) * (0.45 + 0.55 * nearEye);

  return { r, g, b, matId: 0.0, furMask: nearEye, ao };
}

// ============================================================================
// Surface Nets Mesh Extraction + Eyeball Spheres
// ============================================================================
function buildWolfMesh() {
  const nx = 64, ny = 64, nz = 78;
  const minX = -0.78, maxX = 0.78;
  const minY = -1.04, maxY = 0.96;
  const minZ = -1.42, maxZ = 1.02;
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
        grid[rowOff + i] = wolfSDF(minX + i * dx, y, z);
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

        // 1 Newton step onto exact wolfSDF == 0 for crisp ear tips & snout
        const f = wolfSDF(px, py, pz);
        const [gnx, gny, gnz] = wolfNormal(px, py, pz);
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
        // X-edge
        if (i < nx - 1 && v000 !== (grid[gIdx(i + 1, j, k)] < 0)) {
          pushQuad(
            cellVert[cIdx(i, j - 1, k - 1)],
            cellVert[cIdx(i, j, k - 1)],
            cellVert[cIdx(i, j, k)],
            cellVert[cIdx(i, j - 1, k)],
            !v000
          );
        }
        // Y-edge
        if (j < ny - 1 && v000 !== (grid[gIdx(i, j + 1, k)] < 0)) {
          pushQuad(
            cellVert[cIdx(i - 1, j, k - 1)],
            cellVert[cIdx(i - 1, j, k)],
            cellVert[cIdx(i, j, k)],
            cellVert[cIdx(i, j, k - 1)],
            !v000
          );
        }
        // Z-edge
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

  // Pack vertex attributes: pos(3), norm(3), color(4), meta(2) = 12 floats / vertex
  const bodyVertCount = positions.length / 3;
  const eyeVerts = [];
  const eyeIndices = [];

  // Add two amber-gold wolf eyeballs seated in the orbital sockets
  const eyeCenters = [[-0.146, 0.398, 0.362], [0.146, 0.398, 0.362]];
  const eyeR = 0.050;
  const segU = 14, segV = 10;
  for (const [ex, ey, ez] of eyeCenters) {
    const base = bodyVertCount + eyeVerts.length / 12;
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
        eyeVerts.push(px, py, pz, nx, ny, nz, 0.9, 0.55, 0.12, 2.0, wolfSpineU(pz), 1.0);
      }
    }
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = base + iv * (segU + 1) + iu;
        const b = a + segU + 1;
        eyeIndices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }

  const totalVerts = bodyVertCount + eyeVerts.length / 12;
  const vbuf = new Float32Array(totalVerts * 12);
  for (let i = 0; i < bodyVertCount; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const [nnx, nny, nnz] = wolfNormal(px, py, pz);
    const coat = wolfCoatSample(px, py, pz, nnx, nny, nnz);
    const o = i * 12;
    vbuf[o + 0] = px; vbuf[o + 1] = py; vbuf[o + 2] = pz;
    vbuf[o + 3] = nnx; vbuf[o + 4] = nny; vbuf[o + 5] = nnz;
    vbuf[o + 6] = coat.r; vbuf[o + 7] = coat.g; vbuf[o + 8] = coat.b; vbuf[o + 9] = coat.matId;
    vbuf[o + 10] = wolfSpineU(pz); vbuf[o + 11] = coat.ao ?? 0.9;
  }
  vbuf.set(eyeVerts, bodyVertCount * 12);

  const ibuf = new Uint32Array(indices.length + eyeIndices.length);
  ibuf.set(indices, 0);
  ibuf.set(eyeIndices, indices.length);

  return { vbuf, ibuf, bodyVertCount, bodyIndexCount: indices.length };
}

// ============================================================================
// Stratified 18,000 Fur Strand + 2,800 Droplet Seed Generation
// ============================================================================
function buildFurAndDroplets(mesh) {
  const rng = mulberry32(20270511);
  const { vbuf, ibuf, bodyIndexCount } = mesh;

  // Build weighted triangle CDF for furred triangles (skip nose, eyes, bottom/back crop)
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

    // Exclude black nose, eye sockets, and crop planes
    const matSum = vbuf[i0 + 9] + vbuf[i1 + 9] + vbuf[i2 + 9];
    const nearEye = Math.hypot(Math.abs(cx) - 0.148, cy - 0.398, cz - 0.365) < 0.088;
    const nearCrop = cy < -0.90 || cz < -1.26;
    let w = 0;
    if (matSum < 0.5 && !nearEye && !nearCrop) {
      const ex1 = x1 - x0, ey1 = y1 - y0, ez1 = z1 - z0;
      const ex2 = x2 - x0, ey2 = y2 - y0, ez2 = z2 - z0;
      const crx = ey1 * ez2 - ez1 * ey2;
      const cry = ez1 * ex2 - ex1 * ez2;
      const crz = ex1 * ey2 - ey1 * ex2;
      const area = 0.5 * Math.hypot(crx, cry, crz);
      // Extra fur density on cheek ruff, neck mane & shoulders
      const ruffBoost = 1.0 + 0.85 * Math.exp(-Math.pow((cz + 0.15) / 0.42, 2));
      w = area * ruffBoost;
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

  // 1. Pick 320 local clump attractors across the body for sharp wet capillary spikes
  const CLUMP_COUNT = 320;
  const clumps = new Float32Array(CLUMP_COUNT * 3);
  for (let c = 0; c < CLUMP_COUNT; c++) {
    const s = sampleSurfacePoint();
    clumps[c * 3] = s.px;
    clumps[c * 3 + 1] = s.py;
    clumps[c * 3 + 2] = s.pz;
  }

  // 2. Generate 18,000 StrandSeed records (16 floats = 64 bytes each)
  const strandData = new Float32Array(STRAND_COUNT * 16);
  const dropletAnchors = [];

  for (let i = 0; i < STRAND_COUNT; i++) {
    const s = sampleSurfacePoint();
    const u = wolfSpineU(s.pz);
    const ang = wolfRadialAng(s.px, s.py, u);
    const ax = Math.abs(s.px);

    // Find nearest clump attractor
    let bestC = 0, bestD2 = 1e9;
    for (let c = 0; c < CLUMP_COUNT; c++) {
      const dx = s.px - clumps[c * 3];
      const dy = s.py - clumps[c * 3 + 1];
      const dz = s.pz - clumps[c * 3 + 2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) { bestD2 = d2; bestC = c; }
    }

    // Anatomical fur length profile: dense velvety snout/brow, lush cheek ruff, neck mane & chest!
    const ruffBell = Math.exp(-Math.pow((u - 0.56) / 0.28, 2));
    const cheekFlare = Math.exp(-Math.pow((s.pz - 0.04) / 0.22, 2)) * smoothstep(0.14, 0.34, ax);
    const earMask = smoothstep(0.54, 0.72, s.py) * smoothstep(0.12, 0.24, ax);
    let hairLen = 0.052 + 0.20 * ruffBell + 0.14 * u + 0.11 * cheekFlare;
    hairLen *= (1.0 - 0.52 * earMask);
    // Snout hairs stay short and velvety (but long enough to overlap seamlessly!)
    hairLen *= mixNum(1.0, 0.48, smoothstep(0.36, 0.78, s.pz));
    hairLen *= 0.82 + 0.38 * rng();

    // Natural strand width (wider on mane/ruff & chest, finer on snout)
    const radius = (0.0052 + 0.0042 * ruffBell + 0.0028 * u) * mixNum(1.0, 0.68, smoothstep(0.36, 0.78, s.pz)) * (0.80 + 0.40 * rng());

    // Subtle natural guard-hair color variation
    const toneJitter = 0.82 + 0.36 * rng();
    const silverGuard = rng() > 0.82 ? 0.10 : 0.0;
    const cr = clamp(s.cr * toneJitter + silverGuard, 0.03, 0.88);
    const cg = clamp(s.cg * toneJitter + silverGuard, 0.03, 0.88);
    const cb = clamp(s.cb * toneJitter + silverGuard * 1.05, 0.04, 0.90);

    const o = i * 16;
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

    if (i < 2800) {
      dropletAnchors.push({
        px: s.px + s.nx * hairLen * 0.78,
        py: s.py + s.ny * hairLen * 0.78,
        pz: s.pz + s.nz * hairLen * 0.78,
        nx: s.nx, ny: s.ny, nz: s.nz, u, ang,
      });
    }
  }

  // 3. Generate 3,200 DropletSeed records (16 floats = 64 bytes each)
  const dropletData = new Float32Array(DROPLET_COUNT * 16);
  for (let i = 0; i < DROPLET_COUNT; i++) {
    const o = i * 16;
    if (i >= 2800) {
      // Kind 2: Ambient backlit forest rain streaks
      const rx = (rng() - 0.5) * 5.2;
      const rz = (rng() - 0.5) * 4.4 - 0.35;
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
    const isMist = i >= 2100;
    const launchPhase = 0.04 + rng() * 0.70;
    const speedScale = isMist ? (0.55 + rng() * 0.85) : (0.85 + rng() * 1.15);
    const size = isMist ? (0.042 + rng() * 0.058) : (0.009 + rng() * 0.012);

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

function mixNum(a, b, t) {
  return a + (b - a) * t;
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
// Living Simulation Cycle: Soaking Rain -> Explosive Shake -> Dry Settle -> Loop
// ============================================================================
function evaluateCycle(t) {
  const ct = ((t % CYCLE_SEC) + CYCLE_SEC) % CYCLE_SEC;

  if (ct < 2.6) {
    // Phase 1: Soaking rain, dark capillary-clumped wet fur
    return {
      shakePhase: 0.0,
      globalWetness: 1.0,
      rainIntensity: 1.0,
      shakeEnergy: 0.0,
      dryWaveFront: -0.35,
    };
  }
  if (ct < 5.3) {
    // Phase 2: Explosive centrifugal shake burst!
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
    // Phase 3: Fluffy dry silver-tipped settle
    return {
      shakePhase: 1.0,
      globalWetness: 1.0,
      rainIntensity: 0.08,
      shakeEnergy: 0.0,
      dryWaveFront: 1.35,
    };
  }
  // Phase 4: Rain returns & re-soaks the coat smoothly
  const r = (ct - 7.5) / 1.5;
  const s = smoothstep(0, 1, r);
  return {
    shakePhase: 0.0,
    globalWetness: 1.0,
    rainIntensity: 0.08 + 0.92 * s,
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

  // Load 3,848 B Relic INT8 weights + WGSL shaders in parallel
  const [weightsRes, wolfWgslRes, sceneWgslRes] = await Promise.all([
    fetch('wolf.int8.bin', { cache: 'no-store' }),
    fetch('wolf.wgsl', { cache: 'no-store' }),
    fetch('scene.wgsl', { cache: 'no-store' }),
  ]);
  if (!weightsRes.ok || !wolfWgslRes.ok || !sceneWgslRes.ok) {
    throw new Error('Failed to load Relic neural field or shaders');
  }

  const weightsU8 = new Uint8Array(await weightsRes.arrayBuffer());
  if (weightsU8.byteLength !== WEIGHT_BYTES) {
    throw new Error(`Expected ${WEIGHT_BYTES} B wolf.int8.bin, got ${weightsU8.byteLength}`);
  }
  const weightsF32 = new Float32Array(WEIGHT_BYTES);
  for (let i = 0; i < WEIGHT_BYTES; i++) {
    weightsF32[i] = (weightsU8[i] - 128) / 160.0;
  }

  const [wolfWgsl, sceneWgsl] = await Promise.all([wolfWgslRes.text(), sceneWgslRes.text()]);
  const shaderModule = device.createShaderModule({
    label: 'wet-wolf-scene',
    code: wolfWgsl + '\n' + sceneWgsl,
  });
  const compInfo = await shaderModule.getCompilationInfo();
  const compErrors = compInfo.messages.filter((m) => m.type === 'error');
  if (compErrors.length) {
    throw new Error(compErrors.map((m) => `line ${m.lineNum}: ${m.message}`).join('\n'));
  }

  // Build sculpted wolf mesh + 18,000 fur strands + 2,800 water droplets
  const mesh = buildWolfMesh();
  const { strandData, dropletData } = buildFurAndDroplets(mesh);

  // Create GPU buffers
  const weightsBuf = device.createBuffer({
    size: weightsF32.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(weightsBuf, 0, weightsF32);

  const uniformBuf = device.createBuffer({
    size: 256, // 2 mat4 + 5 vec4 = 208 B -> 256 B aligned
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

  // Live 32x16 Relic INT8 Neural Field Grid (512 vec4f = 8,192 bytes)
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

  // Compute pipelines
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

  // Render pipelines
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

  // Bind groups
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

  // Depth texture management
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

  // Interactive Orbit Camera (3/4 Hero Wolf Portrait Framing with room for spray halo)
  let camAz = 0.68;
  let camEl = 0.12;
  let camDist = 3.25;
  const target = [0.0, 0.10, -0.06];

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
    camEl = clamp(camEl + (e.clientY - lastY) * 0.006, -0.45, 0.72);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  const endDrag = () => { dragging = false; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    camDist = clamp(camDist + e.deltaY * 0.002, 1.85, 4.4);
  }, { passive: false });

  // Cycle clock & interactive triggers
  let simTime = 0.4; // Start in soaked rain state
  let lastNow = performance.now();
  let rafId = 0;

  shakeBtn.addEventListener('click', () => {
    simTime = 2.62; // Launch immediate explosive centrifugal shake
  });
  soakBtn.addEventListener('click', () => {
    simTime = 0.2; // Reset to drenched rain-soaked coat
  });

  const uniformF32 = new Float32Array(52); // 208 bytes

  function renderFrame(t) {
    ensureSize();
    const aspect = curW / curH;
    const fov = 0.62; // ~35.5 deg telephoto portrait lens

    // Subtle slow cinematic camera drift in live/deterministic mode
    const az = camAz + 0.055 * Math.sin(t * 0.35);
    const el = camEl + 0.015 * Math.cos(t * 0.45);
    const eye = [
      target[0] + camDist * Math.cos(el) * Math.sin(az),
      target[1] + camDist * Math.sin(el),
      target[2] + camDist * Math.cos(el) * Math.cos(az),
    ];

    const proj = mat4Perspective(fov, aspect, 0.08, 40.0);
    const view = mat4LookAt(eye, target, [0, 1, 0]);
    const viewProj = mat4Mul(proj, view.mat);

    const state = evaluateCycle(t);

    uniformF32.set(viewProj, 0);
    // invViewProj slot (16..31) unused, keep identity
    uniformF32[16] = 1; uniformF32[21] = 1; uniformF32[26] = 1; uniformF32[31] = 1;
    // camPos (32..35)
    uniformF32[32] = eye[0]; uniformF32[33] = eye[1]; uniformF32[34] = eye[2]; uniformF32[35] = t;
    // camRight (36..39)
    uniformF32[36] = view.right[0]; uniformF32[37] = view.right[1]; uniformF32[38] = view.right[2]; uniformF32[39] = aspect;
    // camUp (40..43)
    uniformF32[40] = view.up[0]; uniformF32[41] = view.up[1]; uniformF32[42] = view.up[2]; uniformF32[43] = Math.tan(fov * 0.5);
    // sim (44..47)
    uniformF32[44] = state.shakePhase;
    uniformF32[45] = state.globalWetness;
    uniformF32[46] = state.rainIntensity;
    uniformF32[47] = t;
    // sim2 (48..51)
    uniformF32[48] = state.shakeEnergy;
    uniformF32[49] = state.dryWaveFront;
    uniformF32[50] = t;
    uniformF32[51] = 0;

    device.queue.writeBuffer(uniformBuf, 0, uniformF32);

    const encoder = device.createCommandEncoder();

    // Compute pass: Live 3,848 B Relic INT8 neural field grid -> 14,000 strands + 3,200 droplets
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

    // Render pass: Backdrop -> Wolf Body -> 18,000 Fur Strands -> Water Droplets & Mist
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
    rpass.draw(8, STRAND_COUNT);

    rpass.setPipeline(dropletPipeline);
    rpass.setBindGroup(0, dropletBG);
    rpass.draw(6, DROPLET_COUNT);

    rpass.end();
    device.queue.submit([encoder.finish()]);
  }

  // Deterministic hook for examples/cinema/capture.mjs & verification harness
  window.wolfFrame = async (t) => {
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
