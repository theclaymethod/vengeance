// Procedural rainforest ravine: everything here is generated from code at load.
// A rock SDF is meshed with sparse surface nets, then plants are scattered over it.
// World space: +X right, +Y up, +Z into the canyon, water surface at y = 0.

// ---------- Deterministic random + noise ----------

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PERM = new Uint8Array(512);
const VALS = new Float32Array(256);
{
  const r = mulberry(7);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
  for (let i = 0; i < 256; i++) VALS[i] = r() * 2 - 1;
}

function hash2(i, j) {
  return VALS[PERM[(PERM[i & 255] + j) & 255]] * 0.5 + 0.5;
}

// Value noise in [-1, 1]
function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const X = ix & 255, Y = iy & 255, Z = iz & 255;
  const A = PERM[X] + Y, B = PERM[X + 1] + Y;
  const AA = PERM[A & 255] + Z, AB = PERM[(A + 1) & 255] + Z;
  const BA = PERM[B & 255] + Z, BB = PERM[(B + 1) & 255] + Z;
  const g = (k) => VALS[PERM[k & 511]];
  const x00 = g(AA) + (g(BA) - g(AA)) * fx;
  const x10 = g(AB) + (g(BB) - g(AB)) * fx;
  const x01 = g(AA + 1) + (g(BA + 1) - g(AA + 1)) * fx;
  const x11 = g(AB + 1) + (g(BB + 1) - g(AB + 1)) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
const bump = (x, c, w) => Math.exp(-((x - c) * (x - c)) / (w * w));

// ---------- Vector helpers ----------

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
function anyPerp(d) {
  return norm(Math.abs(d[1]) < 0.9 ? cross(d, [0, 1, 0]) : cross(d, [1, 0, 0]));
}
// Quaternion taking local +Y onto `up`, then spinning by `yaw` around it.
function quatFromUp(up, yaw) {
  const u = norm(up);
  let q;
  if (u[1] < -0.9999) {
    q = [1, 0, 0, 0];
  } else {
    const w = 1 + u[1];
    const l = Math.hypot(u[2], u[0], w);
    q = [u[2] / l, 0, -u[0] / l, w / l];
  }
  const s = Math.sin(yaw / 2), c = Math.cos(yaw / 2);
  // q * yawQuat(0, s, 0, c)
  return [
    q[0] * c - q[2] * s,
    q[3] * s + q[1] * c,
    q[2] * c + q[0] * s,
    q[3] * c - q[1] * s,
  ];
}
// Quaternion with local +Z along `fwd` and local +Y as close to world up as possible.
function quatFromFwd(fwd, roll = 0) {
  const f = norm(fwd);
  let r = cross([0, 1, 0], f);
  r = Math.hypot(...r) < 1e-4 ? [1, 0, 0] : norm(r);
  let u = cross(f, r);
  if (roll) {
    const c = Math.cos(roll), s = Math.sin(roll);
    const r2 = add(mul(r, c), mul(u, s));
    u = add(mul(u, c), mul(r, -s));
    r = r2;
  }
  const m00 = r[0], m10 = r[1], m20 = r[2];
  const m01 = u[0], m11 = u[1], m21 = u[2];
  const m02 = f[0], m12 = f[1], m22 = f[2];
  const tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    return [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4];
  }
  if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    return [s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  }
  if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    return [(m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s];
  }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
  return [(m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s];
}

// ---------- Rock SDF ----------

export const FALL = { x: -1.5, z: 10.25, lip: 3.85 };

// Bedded, jointed stone: rounded blocks separated by dark cracks. Returns outward relief.
function blocks(u, y, seed, sizeY, sizeU) {
  const w = u * 0.07 + noise3(u * 0.33, y * 0.45, seed) * 0.55 + noise3(u * 1.2, y * 1.0, seed + 9.1) * 0.16;
  const yy = (y + w) / sizeY;
  const k = Math.floor(yy);
  const fy = yy - k;
  const wid = sizeU * (0.7 + 0.9 * hash2(k, seed | 0));
  const uu = (u + hash2(k + 31, seed | 0) * 7 + noise3(y * 1.3, u * 0.7, seed + 3.3) * 0.22) / wid;
  const j = Math.floor(uu);
  const fu = uu - j;
  const e = Math.min(Math.min(fy, 1 - fy) * sizeY, Math.min(fu, 1 - fu) * wid * 0.8);
  const round = 1 - Math.exp(-e * 10);
  // Each block face is tilted a little, so beds break into ledges instead of smooth loaves
  const tilt = (fy - 0.5) * (hash2(j, k + 5) - 0.25) * 0.34 + (fu - 0.5) * (hash2(j + 9, k) - 0.5) * 0.30;
  return (0.10 + 0.52 * hash2(k * 7 + 3, j * 13 + (seed | 0)) + tilt) * round;
}

const SHORE = [[-9, 5.1], [-5, 4.95], [-3, 4.85], [-1.6, 4.6], [-0.6, 4.15], [0.7, 3.15], [2.0, 2.2], [2.9, 1.55], [4.2, 1.9], [6, 2.4]];
function shoreX(z) {
  if (z <= SHORE[0][0]) return SHORE[0][1];
  for (let i = 1; i < SHORE.length; i++) {
    if (z < SHORE[i][0]) {
      const a = SHORE[i - 1], b = SHORE[i];
      return mix(a[1], b[1], (z - a[0]) / (b[0] - a[0]));
    }
  }
  return SHORE[SHORE.length - 1][1];
}

export function bedHeight(x, z) {
  const s = (x - shoreX(z)) * 0.78 + noise3(x * 0.8, 3.1, z * 0.8) * 0.16;
  let h;
  if (s > 0) h = 0.30 * s / (1 + 0.28 * s) + 0.02;
  else h = s * 0.26 - Math.pow(Math.max(0, -s - 0.5), 1.35) * 0.52;
  h = Math.max(h, -2.5 + noise3(x * 0.5, 7.7, z * 0.5) * 0.25);
  const beyond = smooth(5.5, 7.5, z);
  h = mix(h, Math.min(h, -1.9), beyond);
  h += noise3(x * 1.9, 1.3, z * 1.9) * 0.028 + noise3(x * 5.3, 4.3, z * 5.3) * 0.009;
  return h;
}

function ell(x, y, z, cx, cy, cz, rx, ry, rz) {
  const px = x - cx, py = y - cy, pz = z - cz;
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1)) / Math.max(1e-4, k1);
}
function cap(x, y, z, a, b, ra, rb) {
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const pax = x - a[0], pay = y - a[1], paz = z - a[2];
  const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - mix(ra, rb, h);
}

function rockSdf(x, y, z) {
  // --- Left cliff: buttressed foot, dark undercut, bulging mossy shelf, receding ledges
  let d = 9;
  if (x < 0.8) {
    const foot = -3.0 + 0.068 * (z + 1) + noise3(4.2, 0.3, z * 0.42) * 0.26 - 0.9 * smooth(-1.6, -4.5, z) - 0.55 * smooth(6.2, 8.2, z);
    const under = (0.55 + 0.45 * noise3(1.7, 8.2, z * 0.55)) * 0.62 * bump(y, 1.55, 0.42);
    const shelf = (0.55 + 0.4 * noise3(2.9, 5.2, z * 0.5)) * bump(y, 2.72, 0.62);
    const column = Math.pow(0.5 + 0.5 * Math.sin(z * 3.1 + 1.6 * noise3(0.4, y * 0.5, z * 0.6)), 0.6) * 0.5 * smooth(1.95, 0.9, y);
    const back = 0.55 * smooth(3.25, 3.75, y) + 0.5 * smooth(5.0, 5.5, y) + 0.05 * Math.max(0, y - 3);
    d = x - (foot - under + shelf + column - back) - (blocks(z, y, 2, 0.74, 1.0) + 0.34 * blocks(z * 1.0 + 3.7, y, 17, 0.27, 0.42)) * smooth(-0.4, 0.3, y);
    if (y < 3.8 && z > -3.6 && z < 3.4) {
      // Rounded mossy shoulders on the shelf, resting on water-worn buttresses
      let b = ell(x, y, z, -3.25, 2.35, -1.25, 0.62, 0.52, 0.6);
      b = smin(b, ell(x, y, z, -3.55, 2.0, -2.05, 0.6, 0.5, 0.55), 0.12);
      b = smin(b, ell(x, y, z, -3.75, 2.75, -2.55, 0.62, 0.55, 0.6), 0.12);
      b = smin(b, ell(x, y, z, -3.5, 3.05, -1.6, 0.5, 0.42, 0.5), 0.12);
      b = smin(b, ell(x, y, z, -2.95, 1.95, -0.3, 0.5, 0.44, 0.52), 0.12);
      b = smin(b, ell(x, y, z, -2.72, 2.5, 0.75, 0.55, 0.5, 0.6), 0.12);
      b = smin(b, ell(x, y, z, -2.5, 1.95, 1.75, 0.45, 0.42, 0.5), 0.12);
      b = smin(b, ell(x, y, z, -2.5, 2.6, 2.6, 0.5, 0.45, 0.5), 0.12);
      for (const [cz, r0, top] of [[-2.35, 0.40, 1.55], [-1.7, 0.34, 1.35], [-1.05, 0.36, 1.5], [-0.35, 0.30, 1.25], [0.3, 0.38, 1.55], [1.05, 0.30, 1.2], [1.7, 0.36, 1.45], [2.5, 0.34, 1.3]]) {
        const bx = -2.92 + 0.07 * cz - 0.35 * smooth(-1.1, -2.4, cz);
        b = smin(b, cap(x, y, z, [bx + 0.1, -0.4, cz], [bx - 0.05, top, cz + 0.06], r0, r0 * 0.8), 0.12);
      }
      b -= noise3(x * 2.2, y * 1.6, z * 2.2) * 0.13 + noise3(x * 5.3, y * 4.1, z * 5.3) * 0.05;
      d = smin(d, b, 0.12);
    }
    d = Math.max(d, y - 8.2 - noise3(x * 0.6, 2, z * 0.6) * 0.7);
  }

  // --- Right cliff: nose behind the arch, recessed shaded cove, far side wall
  if (x > 0.2) {
    const over = smooth(1.55, 2.7, y);
    const nose = Math.max(1.75 + 0.35 * noise3(6.1, y * 0.4, z * 0.45) + 0.10 * Math.max(0, y - 4) - x,
      (4.75 - 1.35 * over + 0.12 * Math.max(0, y - 4) + noise3(x * 0.45, y * 0.35, 9.2) * 0.5) - z);
    const side = (6.5 - 0.95 * over + 0.14 * (z + 1) + noise3(3.3, y * 0.4, z * 0.4) * 0.45) - x;
    let dr = smin(nose, side, 0.7);
    const rel = blocks(x * 0.8 + z * 0.75, y, 5, 0.66, 1.0) + 0.34 * blocks(x * 0.8 + z * 0.75, y, 19, 0.25, 0.4);
    dr -= rel;
    dr = Math.max(dr, y - 8.6 - noise3(x * 0.6, 4, z * 0.6) * 0.7);
    d = Math.min(d, dr);
  }

  // --- Back wall: fern-choked lip with a spill notch, terrace and rising hillside behind
  if (z > 7.5) {
    const notch = bump(x, FALL.x, 0.62);
    const top = 4.15 - 0.42 * notch + 0.28 * noise3(x * 0.9, 1.1, 3.0) + Math.max(0, z - 11.4) * 1.05;
    let db = Math.max(FALL.z + 0.5 - 0.22 * notch * smooth(2.5, 3.9, y) - z - blocks(x, y, 11, 0.6, 0.9) * 0.9, y - top);
    d = smin(d, db, 0.45);
  }

  // --- Slim stone arch tucked against the right bank
  if (x > -1.2 && x < 4.2 && z > 0.8 && z < 6.2) {
    let a = ell(x, y, z, 0.66, -0.02, 2.75, 0.74, 0.5, 0.66);
    a = smin(a, ell(x, y, z, 1.2, -0.05, 2.55, 0.52, 0.38, 0.5), 0.16);
    a = smin(a, cap(x, y, z, [0.68, 0.3, 2.9], [0.98, 1.28, 3.12], 0.34, 0.24), 0.26);
    a = smin(a, cap(x, y, z, [0.98, 1.28, 3.12], [1.36, 2.3, 3.5], 0.24, 0.36), 0.2);
    a = smin(a, cap(x, y, z, [1.36, 2.3, 3.5], [2.3, 3.5, 4.3], 0.38, 0.75), 0.3);
    a -= noise3(x * 2.1, y * 2.1, z * 2.1) * 0.11 + noise3(x * 4.7, y * 5.6, z * 4.7) * 0.055;
    d = smin(d, a, 0.18);
  }

  // --- Mossy boulders in the cove and damp foreground mounds
  if (x > 2.2 && x < 6.4 && y < 3.4 && z > -0.6 && z < 4.2) {
    let b = ell(x, y, z, 3.32, 0.38, 1.95, 0.66, 0.50, 0.52);
    b = smin(b, ell(x, y, z, 3.78, 1.12, 2.15, 0.60, 0.50, 0.52), 0.10);
    b = smin(b, ell(x, y, z, 4.12, 1.78, 2.45, 0.44, 0.38, 0.42), 0.10);
    b = Math.min(b, ell(x, y, z, 3.52, 0.04, 1.02, 0.46, 0.27, 0.3));
    b = Math.min(b, ell(x, y, z, 5.05, 0.42, 1.75, 0.4, 0.75, 0.42));
    b -= noise3(x * 2.3, y * 2.3, z * 2.3) * 0.09 + noise3(x * 5.1, y * 5.1, z * 5.1) * 0.035;
    d = Math.min(d, b);
  }
  if (x < 0.4 && z < 0.5 && y < 3.4) {
    let b = ell(x, y, z, -2.5, -0.1, -3.75, 1.45, 1.36, 1.05);
    b = smin(b, ell(x, y, z, -3.55, 0.6, -2.95, 1.2, 1.12, 0.95), 0.22);
    b = smin(b, ell(x, y, z, -2.35, 0.2, -2.45, 0.58, 0.72, 0.5), 0.10);
    b = smin(b, ell(x, y, z, -4.3, 1.0, -1.6, 0.8, 0.95, 0.8), 0.14);
    b -= noise3(x * 1.5, y * 1.5, z * 1.5) * 0.14 + noise3(x * 4.1, y * 4.1, z * 4.1) * 0.05;
    d = Math.min(d, b);
  }

  d -= noise3(x * 1.35, y * 1.9, z * 1.35) * 0.085 + noise3(x * 3.4, y * 4.4, z * 3.4) * 0.045;
  return d;
}

function worldSdf(x, y, z) {
  return Math.min(rockSdf(x, y, z), (y - bedHeight(x, z)) * 0.9);
}

// ---------- Sparse surface nets ----------

function meshWorld() {
  const H = 0.105;
  const O = [-8.4, -2.9, -7.6];
  const B = 8;
  const NB = [20, 15, 27];
  const N = [NB[0] * B + 1, NB[1] * B + 1, NB[2] * B + 1];
  const sx = 1, sy = N[0], sz = N[0] * N[1];
  const D = new Float32Array(N[0] * N[1] * N[2]).fill(NaN);
  const active = [];
  const R = H * B * 0.87;
  for (let bz = 0; bz < NB[2]; bz++) for (let by = 0; by < NB[1]; by++) for (let bx = 0; bx < NB[0]; bx++) {
    const cx = O[0] + (bx + 0.5) * B * H, cy = O[1] + (by + 0.5) * B * H, cz = O[2] + (bz + 0.5) * B * H;
    if (Math.abs(worldSdf(cx, cy, cz)) > R * 2.6) continue;
    active.push([bx, by, bz]);
    for (let k = 0; k <= B; k++) for (let j = 0; j <= B; j++) {
      let id = (bx * B) + (by * B + j) * sy + (bz * B + k) * sz;
      for (let i = 0; i <= B; i++, id++) {
        if (D[id] === D[id]) continue;
        D[id] = worldSdf(O[0] + (bx * B + i) * H, O[1] + (by * B + j) * H, O[2] + (bz * B + k) * H);
      }
    }
  }
  const index = new Int32Array(D.length).fill(-1);
  const pos = [];
  const cells = [];
  const corner = [0, sx, sy, sx + sy, sz, sx + sz, sy + sz, sx + sy + sz];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8);
  for (const [bx, by, bz] of active) {
    for (let k = 0; k < B; k++) for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) {
      const X = bx * B + i, Y = by * B + j, Z = bz * B + k;
      const id = X + Y * sy + Z * sz;
      let m = 0;
      for (let c = 0; c < 8; c++) { v[c] = D[id + corner[c]]; if (v[c] < 0) m |= 1 << c; }
      if (m === 0 || m === 255) continue;
      let px = 0, py = 0, pz = 0, n = 0;
      for (const [a, b] of edges) {
        if ((v[a] < 0) === (v[b] < 0)) continue;
        const t = v[a] / (v[a] - v[b]);
        px += (a & 1) + ((b & 1) - (a & 1)) * t;
        py += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
        pz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t;
        n++;
      }
      index[id] = pos.length / 3;
      pos.push(O[0] + (X + px / n) * H, O[1] + (Y + py / n) * H, O[2] + (Z + pz / n) * H);
      cells.push(id);
    }
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => {
    if (!(a >= 0 && b >= 0 && c >= 0 && d >= 0)) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (const id of cells) {
    const s0 = D[id] < 0;
    if (s0 !== D[id + sx] < 0) quad(index[id], index[id - sy], index[id - sy - sz], index[id - sz], !s0);
    if (s0 !== D[id + sy] < 0) quad(index[id], index[id - sz], index[id - sz - sx], index[id - sx], !s0);
    if (s0 !== D[id + sz] < 0) quad(index[id], index[id - sx], index[id - sx - sy], index[id - sy], !s0);
  }
  const nv = pos.length / 3;
  const nrm = new Float32Array(nv * 3);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const q of [a, b, c]) { nrm[q] += nx; nrm[q + 1] += ny; nrm[q + 2] += nz; }
  }
  const verts = new Float32Array(nv * 8);
  for (let i = 0; i < nv; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const n = norm([nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]]);
    const dr = rockSdf(x, y, z);
    // Open-air distance along the normal: crevices and undercuts read as occluded.
    let ao = 0;
    ao += clamp(worldSdf(x + n[0] * 0.16, y + n[1] * 0.16, z + n[2] * 0.16) / 0.15, 0, 1) * 0.5;
    ao += clamp(worldSdf(x + n[0] * 0.5, y + n[1] * 0.5, z + n[2] * 0.5) / 0.46, 0, 1) * 0.5;
    verts.set([x, y, z, n[0], n[1], n[2], smooth(0.02, 0.10, dr), ao], i * 8);
  }
  return { verts, idx: new Uint32Array(idx) };
}

// ---------- Plant meshes (pos3, normal3, uv2, leafRandom) ----------

class Mesh {
  constructor() { this.v = []; this.i = []; this.area = 0; }
  vert(p, n, u, v, r) { this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v, r); return this.v.length / 9 - 1; }
  done() { return { verts: new Float32Array(this.v), idx: new Uint32Array(this.i), area: this.area }; }
}

// A leaf: a folded strip that starts along `dir` and droops toward local -Y.
function blade(m, base, dir, up, len, width, { segs = 3, droop = 0.6, fold = 0.35, wave = 0, rnd = 0, tip = null } = {}) {
  let p = base;
  let d = norm(dir);
  if (segs === 1) {
    // Two-triangle leaf creased along its midrib, for small or distant foliage.
    let side = cross(up, d);
    side = Math.hypot(...side) < 1e-4 ? anyPerp(d) : norm(side);
    const n = norm(cross(d, side));
    const w = width(0.38) * 0.5;
    const mid = add(add(p, mul(d, len * 0.42)), mul(n, fold * w));
    const end = add(add(p, mul(d, len * 0.94)), [0, -droop * len * 0.4, 0]);
    const nd = norm(add(n, mul(d, droop * 0.4)));
    const a = m.vert(p, n, 0, 0, rnd), b = m.vert(end, nd, 0, 1, rnd);
    const l = m.vert(add(mid, mul(side, -w)), norm(add(n, mul(side, fold))), -1, 0.42, rnd);
    const q = m.vert(add(mid, mul(side, w)), norm(add(n, mul(side, -fold))), 1, 0.42, rnd);
    m.i.push(a, b, l, a, q, b);
    m.area += w * len;
    return end;
  }
  const step = len / segs;
  let prev = null;
  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    let side = cross(up, d);
    side = Math.hypot(...side) < 1e-4 ? anyPerp(d) : norm(side);
    const n = norm(cross(d, side));
    const w = width(t) * 0.5;
    const wv = wave ? Math.sin(t * 19 + rnd * 40) * wave * w : 0;
    const lift = fold * w;
    const pl = add(add(p, mul(side, -w)), mul(n, lift + wv));
    const pr = add(add(p, mul(side, w)), mul(n, lift - wv));
    const nl = norm(add(n, mul(side, fold * 0.9)));
    const nr = norm(add(n, mul(side, -fold * 0.9)));
    let cur;
    if (w < 1e-4) {
      const c = m.vert(p, n, 0, t, rnd);
      cur = [c, c, c];
    } else {
      cur = [m.vert(pl, nl, -1, t, rnd), m.vert(p, n, 0, t, rnd), m.vert(pr, nr, 1, t, rnd)];
    }
    if (prev) {
      const quad = (a, b, c, e) => {
        if (a !== b) m.i.push(a, b, c);
        if (c !== e) m.i.push(b, e, c);
      };
      quad(prev[0], prev[1], cur[0], cur[1]);
      quad(prev[1], prev[2], cur[1], cur[2]);
      m.area += step * (w + width((s - 1) / segs) * 0.5);
    }
    prev = cur;
    if (s < segs) {
      p = add(p, mul(d, step));
      d = norm(add(d, [0, -droop / segs, 0]));
    }
  }
  return p;
}

function stem(m, pts, r, rnd) {
  // Three-sided stem; u = 3 marks it as woody for the shader.
  let prev = null;
  for (let s = 0; s < pts.length; s++) {
    const d = norm(sub(pts[Math.min(s + 1, pts.length - 1)], pts[Math.max(s - 1, 0)]));
    const a = anyPerp(d), b = cross(d, a);
    const rr = r * (1 - 0.7 * s / (pts.length - 1));
    const cur = [];
    for (let k = 0; k < 3; k++) {
      const n = add(mul(a, Math.cos(k * 2.0944)), mul(b, Math.sin(k * 2.0944)));
      cur.push(m.vert(add(pts[s], mul(n, rr)), n, 3, s / pts.length, rnd));
    }
    if (prev) for (let k = 0; k < 3; k++) {
      const q = (k + 1) % 3;
      m.i.push(prev[k], prev[q], cur[k], prev[q], cur[q], cur[k]);
    }
    prev = cur;
  }
}

const ovate = (w) => (t) => w * Math.pow(Math.sin(Math.PI * Math.pow(clamp(t, 0, 1), 0.62)), 0.85) * (t > 0.999 ? 0 : 1);
const lance = (w) => (t) => (t > 0.999 ? 0 : w * Math.sin(Math.PI * (0.08 + 0.92 * Math.pow(t, 0.75))));
const heart = (w) => (t) => (t > 0.999 ? 0 : w * Math.pow(1 - t, 0.72) * Math.min(1, 0.62 + t * 2.6));
const strap = (w) => (t) => (t > 0.999 ? 0 : w * (0.35 + 0.65 * smooth(0, 0.4, t)) * Math.pow(1 - Math.pow(t, 5), 0.6));

function shrubMesh(r, leaves, segs, leafLen, leafWid) {
  const m = new Mesh();
  const lean = r() * 6.28;
  const pts = [];
  let p = [0, 0, 0], d = norm([Math.cos(lean) * 0.25, 1, Math.sin(lean) * 0.25]);
  for (let i = 0; i < 5; i++) {
    pts.push(p);
    p = add(p, mul(d, 0.2));
    d = norm(add(d, [Math.cos(lean) * 0.22, -0.16, Math.sin(lean) * 0.22]));
  }
  if (segs > 1) stem(m, pts, 0.014, r());
  for (let i = 0; i < leaves; i++) {
    const t = 0.18 + 0.82 * (i / (leaves - 1));
    const k = Math.min(3.999, t * 4);
    const q = Math.floor(k);
    const o = add(mul(pts[q], 1 - (k - q)), mul(pts[q + 1], k - q));
    const a = i * 2.4 + r() * 0.5;
    const out = [Math.cos(a), 0.34 + r() * 0.35, Math.sin(a)];
    const l = leafLen * (0.72 + r() * 0.5) * (i === leaves - 1 ? 1.15 : 1);
    blade(m, o, out, [0, 1, 0], l, ovate(l * leafWid * (0.85 + r() * 0.3)), { segs, droop: 0.9 + r() * 0.7, fold: 0.34, rnd: r() });
  }
  return m.done();
}

function canopyMesh(r, twigs, perTwig, segs) {
  const m = new Mesh();
  for (let w = 0; w < twigs; w++) {
    const a = (w / twigs) * 6.28 + r();
    let d = norm([Math.cos(a) * 0.9, 0.55 + r() * 0.5, Math.sin(a) * 0.9]);
    let p = [0, 0, 0];
    const pts = [p];
    for (let i = 0; i < 4; i++) { p = add(p, mul(d, 0.2)); pts.push(p); d = norm(add(d, [0, -0.2, 0])); }
    if (segs > 1) stem(m, pts, 0.008, r());
    for (let i = 0; i < perTwig; i++) {
      const k = Math.min(3.999, (0.15 + 0.85 * (i / (perTwig - 1))) * 4), q = Math.floor(k);
      const o = add(mul(pts[q], 1 - (k - q)), mul(pts[q + 1], k - q));
      const la = a + (i % 2 ? 1 : -1) * (0.7 + r() * 0.5) * (i === perTwig - 1 ? 0 : 1);
      const l = 0.27 * (0.7 + r() * 0.55);
      blade(m, o, [Math.cos(la), 0.15 + r() * 0.45, Math.sin(la)], [0, 1, 0], l, ovate(l * 0.5), { segs, droop: 0.7 + r() * 0.8, fold: 0.3, rnd: r() });
    }
  }
  return m.done();
}

function nestFernMesh(r, n, segs) {
  const m = new Mesh();
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996 + r() * 0.3;
    const age = i / n;
    const l = mix(1.0, 0.62, age) * (0.8 + r() * 0.35);
    const tilt = mix(0.75, 2.6, age);
    blade(m, [Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03], [Math.cos(a), tilt, Math.sin(a)], [0, 1, 0], l, strap(0.15 * (0.8 + r() * 0.4)),
      { segs, droop: mix(1.9, 0.5, age) * (0.7 + r() * 0.6), fold: 0.28, wave: 0.34, rnd: r() });
  }
  return m.done();
}

// Pinnate frond in the local YZ plane, arching from +Y-ish toward +Z and drooping.
function pinnate(m, r, base, az, { len, tilt, droop, pairs, leaf, width, segs, leafDroop, angle = 1.0, prof }) {
  const pts = [base];
  let d = norm([Math.cos(az), tilt, Math.sin(az)]);
  const K = 12;
  const dirs = [d];
  let p = base;
  for (let i = 0; i < K; i++) {
    p = add(p, mul(d, len / K));
    d = norm(add(d, [0, -droop / K, 0]));
    pts.push(p);
    dirs.push(d);
  }
  const rs = r();
  if (pairs > 9) stem(m, pts.filter((_, i) => i % 2 === 0), 0.006, rs);
  for (let i = 0; i < pairs; i++) {
    const t = 0.1 + 0.9 * (i / (pairs - 1));
    const k = Math.min(K - 0.001, t * K), q = Math.floor(k);
    const o = add(mul(pts[q], 1 - (k - q)), mul(pts[q + 1], k - q));
    const fd = dirs[q];
    const side = norm(cross([0, 1, 0], fd));
    const up = norm(cross(fd, side));
    const l = leaf * prof(t) * (0.9 + r() * 0.2);
    if (l < 0.01) continue;
    for (const sgn of [-1, 1]) {
      const fwd = mix(0.35, 1.5, t * t) / angle;
      const dir = add(add(mul(side, sgn), mul(fd, fwd)), mul(up, 0.18 + r() * 0.12));
      blade(m, o, dir, up, l, lance(width * (0.75 + 0.25 * prof(t))), { segs, droop: leafDroop * (0.7 + r() * 0.6), fold: 0.3, rnd: rs * 0.7 + r() * 0.3 });
    }
  }
}

const fernProf = (t) => Math.pow(Math.sin(Math.PI * Math.pow(t, 0.55) * 0.985), 0.75);
const palmProf = (t) => 0.35 + 0.65 * Math.sin(Math.PI * clamp(0.1 + t * 0.86, 0, 1));

function swordFernMesh(r, fronds, pairs, segs) {
  const m = new Mesh();
  for (let i = 0; i < fronds; i++) {
    const age = i / fronds;
    pinnate(m, r, [0, 0, 0], i * 2.39996 + r() * 0.4, {
      len: (0.78 + r() * 0.35) * mix(1, 0.7, age), tilt: mix(0.7, 2.2, age), droop: mix(1.8, 0.8, age) * (0.8 + r() * 0.5),
      pairs, leaf: 0.17, width: 0.042 * (16 / pairs), segs, leafDroop: 0.4, prof: fernProf,
    });
  }
  return m.done();
}

function palmFrondMesh(r, pairs, segs) {
  const m = new Mesh();
  pinnate(m, r, [0, 0, 0], Math.PI / 2, {
    len: 1.0, tilt: 0.42, droop: 1.15, pairs, leaf: 0.36, width: 0.021, segs, leafDroop: 1.25, prof: palmProf,
  });
  return m.done();
}

function bambooMesh(r) {
  const m = new Mesh();
  let p = [0, 0, 0], d = norm([0, 0.25, 1]);
  const pts = [p];
  for (let i = 0; i < 6; i++) { p = add(p, mul(d, 0.17)); pts.push(p); d = norm(add(d, [0, -0.15, 0])); }
  stem(m, pts, 0.006, 0.5);
  for (let i = 0; i < 15; i++) {
    const k = Math.min(5.999, (0.1 + 0.9 * (i / 14)) * 6), q = Math.floor(k);
    const o = add(mul(pts[q], 1 - (k - q)), mul(pts[q + 1], k - q));
    const s = i % 2 ? 1 : -1;
    const l = 0.30 * (0.7 + r() * 0.6);
    blade(m, o, [s * (0.5 + r() * 0.5), 0.05 - r() * 0.3, 0.9], [0, 1, 0], l, lance(l * 0.125), { segs: 3, droop: 1.1 + r() * 0.9, fold: 0.25, rnd: r() });
  }
  return m.done();
}

function singleLeafMesh(r, kind) {
  const m = new Mesh();
  if (kind === 'heart') blade(m, [0, 0, 0], [0, -0.25, 1], [0, 1, 0], 1, heart(0.92), { segs: 4, droop: 0.9, fold: 0.22, rnd: 0.5 });
  if (kind === 'fallen') blade(m, [0, 0.03, -0.5], [0, 0.32, 1], [0, 1, 0], 1, ovate(0.42), { segs: 4, droop: 0.75, fold: 0.5, rnd: 0.5 });
  if (kind === 'weed') for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    blade(m, [Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05], [Math.cos(a) * 0.35, 1.3, Math.sin(a) * 0.35], [0, 1, 0.01], 0.6 + r() * 0.5, strap(0.055), { segs: 5, droop: 0.5 + r() * 0.5, fold: 0.15, wave: 0.5, rnd: r() });
  }
  return m.done();
}

function taroMesh(r) {
  const m = new Mesh();
  for (let i = 0; i < 6; i++) {
    const a = i * 2.39996 + r() * 0.6;
    const h = 0.55 + r() * 0.5;
    const pts = [];
    for (let k = 0; k <= 5; k++) {
      const t = k / 5;
      pts.push([Math.cos(a) * 0.45 * t * t * h, h * (t - 0.12 * t * t), Math.sin(a) * 0.45 * t * t * h]);
    }
    stem(m, pts, 0.013, r());
    const e = pts[5];
    const l = 0.46 * (0.75 + r() * 0.5);
    blade(m, sub(e, mul([Math.cos(a), 0, Math.sin(a)], l * 0.12)), [Math.cos(a), 0.1, Math.sin(a)], [0, 1, 0], l, heart(l * 0.72), { segs: 7, droop: 1.25, fold: 0.2, wave: 0.2, rnd: r() });
  }
  return m.done();
}

function mossMesh(r) {
  const m = new Mesh();
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4 + r();
    const o = [Math.cos(a) * 0.35 * r(), 0, Math.sin(a) * 0.35 * r()];
    blade(m, o, [Math.cos(a), 0.5 + r() * 1.3, Math.sin(a)], [0, 1, 0], 0.75 + r() * 0.5, ovate(0.55), { segs: 1, droop: 0.9, fold: 0.3, rnd: r() });
  }
  return m.done();
}

function flowerMesh(r) {
  const m = new Mesh();
  for (let f = 0; f < 5; f++) {
    const c = [(r() - 0.5) * 1.4, r() * 0.9, (r() - 0.5) * 1.4];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * 6.283 + f;
      blade(m, c, [Math.cos(a), 0.55, Math.sin(a)], [0, 1, 0], 0.36, ovate(0.3), { segs: 2, droop: 0.6, fold: 0.1, rnd: r() });
    }
  }
  return m.done();
}

function stoneMesh(seed) {
  // Subdivided octahedron, squashed and roughened so stones are irregular, never ovals.
  const m = new Mesh();
  const map = new Map();
  const point = (d) => {
    const key = d.map((x) => Math.round(x * 4096)).join();
    if (map.has(key)) return map.get(key);
    const n = norm(d);
    let k = 1 + noise3(n[0] * 1.3 + seed, n[1] * 1.3, n[2] * 1.3) * 0.34 + noise3(n[0] * 3.1, n[1] * 3.1 + seed, n[2] * 3.1) * 0.10;
    for (let c = 0; c < 4; c++) {
      const f = norm([noise3(c * 3.7, seed, 0.5), noise3(c * 5.1, 0.5, seed), noise3(0.5, c * 4.3, seed)]);
      k = Math.min(k, 0.83 / Math.max(0.05, dot(n, f)));
    }
    const id = m.vert(mul(n, k), n, 0, 0.5, hash2(seed * 17, 3));
    map.set(key, id);
    return id;
  };
  const N = 9;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const at = (i, j) => point([(sx * i) / N, (sy * j) / N, (sz * (N - i - j)) / N]);
    for (let i = 0; i < N; i++) for (let j = 0; j < N - i; j++) {
      m.i.push(at(i, j), at(i + 1, j), at(i, j + 1));
      if (i + j < N - 1) m.i.push(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
    }
  }
  const acc = new Float32Array(m.v.length / 3);
  for (let t = 0; t < m.i.length; t += 3) {
    const P = [0, 1, 2].map((q) => m.v.slice(m.i[t + q] * 9, m.i[t + q] * 9 + 3));
    let n = cross(sub(P[1], P[0]), sub(P[2], P[0]));
    if (dot(n, P[0]) < 0) n = mul(n, -1);
    for (let q = 0; q < 3; q++) for (let c = 0; c < 3; c++) acc[m.i[t + q] * 3 + c] += n[c];
  }
  for (let i = 0; i < m.v.length / 9; i++) {
    const n = norm([acc[i * 3], acc[i * 3 + 1], acc[i * 3 + 2]]);
    m.v[i * 9 + 3] = n[0]; m.v[i * 9 + 4] = n[1]; m.v[i * 9 + 5] = n[2];
  }
  return m.done();
}

// ---------- Tubes: trunks, boughs, lianas, bamboo culms (pos3, n3, uv2, kind, sway) ----------

class Tubes {
  constructor() { this.v = []; this.i = []; }
  add(pts, radii, sides, kind, sway = 0) {
    let a = anyPerp(norm(sub(pts[1], pts[0])));
    let len = 0;
    const base = this.v.length / 10;
    for (let s = 0; s < pts.length; s++) {
      const d = norm(sub(pts[Math.min(s + 1, pts.length - 1)], pts[Math.max(s - 1, 0)]));
      a = norm(sub(a, mul(d, dot(a, d))));
      const b = cross(d, a);
      if (s) len += Math.hypot(...sub(pts[s], pts[s - 1]));
      for (let k = 0; k <= sides; k++) {
        const t = (k / sides) * Math.PI * 2;
        const n = add(mul(a, Math.cos(t)), mul(b, Math.sin(t)));
        const lump = sides > 5 ? 1 + 0.16 * noise3(n[0] * 1.5 + pts[s][0] * 2, n[1] * 1.5 + pts[s][1] * 2, n[2] * 1.5 + pts[s][2] * 2) : 1;
        const p = add(pts[s], mul(n, radii[s] * lump));
        this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], k / sides, len, kind, sway * Math.sin(Math.PI * Math.min(1, s / (pts.length - 1)) * (sway < 0 ? 0.5 : 1)));
      }
    }
    for (let s = 0; s < pts.length - 1; s++) for (let k = 0; k < sides; k++) {
      const q = base + s * (sides + 1) + k;
      this.i.push(q, q + 1, q + sides + 1, q + 1, q + sides + 2, q + sides + 1);
    }
  }
  done() { return { verts: new Float32Array(this.v), idx: new Uint32Array(this.i) }; }
}

// ---------- World assembly ----------

// Material ids, mirrored by MATS in scene.wgsl
const MAT = { shrub: 0, canopy: 1, nest: 2, fern: 3, palm: 4, dry: 5, bamboo: 6, ivy: 7, taro: 8, moss: 9, fallen: 10, flower: 11, stone: 12, weed: 13 };

// Breaks in the canopy: each lets the sun reach a target sphere [x, y, z, radius].
const GAPS = [
  [0.95, 1.2, 2.9, 0.7], [1.3, 2.9, 3.4, 0.8], [3.5, 0.9, 1.8, 0.8], [3.3, 0.3, 0.7, 0.55], [2.3, 0.2, 2.3, 0.45],
  [5.0, 0.3, -1.3, 0.55], [4.3, 0.1, -0.6, 0.45], [-2.4, 2.7, 0.6, 0.9], [-3.1, 4.5, -0.4, 0.7], [-2.2, 1.0, 2.3, 0.6], [-2.9, 0.9, 0.6, 0.6],
  [-1.3, 1.0, -3.9, 0.6],
  [3.7, 3.9, -2.1, 0.55], [-1.3, 0.8, 8.6, 0.9], [-0.9, 3.0, 7.4, 0.7], [0.4, 2.2, 6.6, 0.5], [1.4, 4.6, 3.6, 0.8], [-1.9, 4.2, 4.6, 0.7],
];

export function buildWorld(sunDir) {
  const r = mulberry(20261231);
  const terrain = meshWorld();
  const tubes = new Tubes();
  const plants = {};
  const def = (name, mesh, opts = {}) => { plants[name] = { name, mesh, inst: [], shadow: true, reflect: true, ...opts }; };
  def('shrubA', shrubMesh(r, 9, 3, 0.36, 0.44));
  def('shrubB', shrubMesh(r, 12, 3, 0.28, 0.38));
  def('shrubFar', shrubMesh(r, 9, 1, 0.34, 0.46));
  def('canopyA', canopyMesh(r, 4, 7, 2));
  def('canopyB', canopyMesh(r, 5, 6, 2));
  def('canopyFar', canopyMesh(r, 4, 6, 1));
  def('nest', nestFernMesh(r, 17, 9));
  def('fernA', swordFernMesh(r, 11, 18, 2));
  def('fernB', swordFernMesh(r, 9, 15, 1));
  def('fernFar', swordFernMesh(r, 7, 9, 1));
  def('palm', palmFrondMesh(r, 46, 4));
  def('bamboo', bambooMesh(r));
  def('heart', singleLeafMesh(r, 'heart'));
  def('taro', taroMesh(r));
  def('moss', mossMesh(r), { shadow: false, reflect: false });
  def('fallen', singleLeafMesh(r, 'fallen'), { shadow: false });
  def('flower', flowerMesh(r), { shadow: false });
  def('weed', singleLeafMesh(r, 'weed'), { shadow: false, reflect: false });
  for (let i = 0; i < 4; i++) def(`stone${i}`, stoneMesh(3.7 + i * 5.3));

  const put = (name, p, scale, q, mat, hue = 0, bright = 1) => {
    const phase = r() * 6.28;
    // Keep the sight line from the opening shot to the falls free of stray leaves
    const d = p[2] + 6;
    if (p[2] > 2.5 && p[2] < 9.9 && p[0] / d > -0.121 && p[0] / d < -0.062 && Math.abs((p[1] - 2.0) / d) < 0.115) return;
    // Thin the crowns across the slot so lit haze shows through, as in the reference
    if (mat === MAT.canopy && p[2] > 1 && p[2] < 11 && p[0] / d > -0.15 && p[0] / d < 0.075 && phase < 5.0) return;
    plants[name].inst.push(p[0], p[1], p[2], scale, q[0], q[1], q[2], q[3], mat, hue, bright, phase);
  };
  const jitter = (v, k) => norm([v[0] + (r() - 0.5) * k, v[1] + (r() - 0.5) * k, v[2] + (r() - 0.5) * k]);

  // --- Area-weighted surface sampling
  const V = terrain.verts, I = terrain.idx;
  const tri = I.length / 3;
  const cdf = new Float32Array(tri);
  let total = 0;
  for (let t = 0; t < tri; t++) {
    const a = I[t * 3] * 8, b = I[t * 3 + 1] * 8, c = I[t * 3 + 2] * 8;
    const u = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]];
    const w = [V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]];
    total += Math.hypot(...cross(u, w)) * 0.5;
    cdf[t] = total;
  }
  const sample = () => {
    const x = r() * total;
    let lo = 0, hi = tri - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < x) lo = m + 1; else hi = m; }
    let u = r(), w = r();
    if (u + w > 1) { u = 1 - u; w = 1 - w; }
    const a = I[lo * 3] * 8, b = I[lo * 3 + 1] * 8, c = I[lo * 3 + 2] * 8;
    const o = [];
    for (let k = 0; k < 8; k++) o.push(V[a + k] * (1 - u - w) + V[b + k] * u + V[c + k] * w);
    return { p: [o[0], o[1], o[2]], n: norm([o[3], o[4], o[5]]), sand: o[6], ao: o[7] };
  };
  const scatter = (perM2, fn) => {
    const n = Math.floor(total * perM2);
    for (let i = 0; i < n; i++) fn(sample());
  };

  // Clearings where bare stratified stone stays visible.
  const clearing = (p) => {
    let c = noise3(p[0] * 0.55 + 3, p[1] * 0.75, p[2] * 0.55) * 0.5 + 0.5;
    if (p[0] < 0 && p[2] < 5) c -= 0.55 * smooth(2.35, 1.5, p[1]);             // left undercut + buttresses
    if (p[0] > 1.8 && p[2] > 1.5 && p[2] < 5.4) c -= 0.6 * smooth(2.3, 1.3, p[1]); // shaded cove
    c -= 0.5 * bump(p[0], 2.5, 0.9) * bump(p[1], 4.6, 1.1) * (p[2] < 5 ? 1 : 0);   // stone bluff beside the arch
    if (p[0] > 0.1 && p[0] < 1.9 && p[1] < 2.3 && p[2] < 4) c -= 0.9;              // bare arch leg
    if (p[2] < -1.8 && p[1] < 2.0) c -= 0.5;
    if (p[0] < 0 && p[1] > 3.3) c += 0.2;
    if (p[0] < 0 && p[2] < 3) c -= 0.34 * bump(p[1], 2.5, 0.75);
    c -= 0.5 * bump(p[0], FALL.x, 0.75) * smooth(8.5, 9.5, p[2]) * smooth(3.7, 3.3, p[1]);
    return c;
  };
  const inFront = (p) => p[2] > -5.6 && Math.abs(p[0]) < 9;
  const outward = (n, k) => norm([n[0] * k, n[1] * k + (1 - k) * 0.9, n[2] * k]);

  // --- Dense foliage wall
  const lens = (p) => mix(0.5, 1, smooth(2.0, 6.5, Math.hypot(p[0], p[1] - 2.6, p[2] + 6)));
  scatter(44, ({ p, n, sand, ao }) => {
    if (p[1] < 0.3 || sand > 0.5 || !inFront(p)) return;
    const c = clearing(p) + 0.12 * n[1];
    if (r() > smooth(0.30, 0.62, c) * (0.35 + 0.65 * ao)) return;
    const far = p[2] > 6.5;
    if (far && r() < 0.3) return;
    const s = (far ? 0.62 : 0.46) * (0.65 + r() * 0.75) * lens(p);
    const name = far ? 'shrubFar' : r() < 0.5 ? 'shrubA' : 'shrubB';
    put(name, add(p, mul(n, -0.03)), s, quatFromUp(jitter(outward(n, 0.62), 0.9), r() * 6.28), MAT.shrub, r() - 0.5 + (r() < 0.18 ? 0.5 : 0), 0.75 + r() * 0.5);
  });
  scatter(5.2, ({ p, n, sand, ao }) => {
    if (p[1] < 0.35 || sand > 0.5 || !inFront(p) || n[1] < -0.35) return;
    const c = clearing(p);
    if (r() > smooth(0.22, 0.5, c) * (0.4 + 0.6 * ao)) return;
    const far = p[2] > 6;
    const s = (0.42 + r() * 0.5) * (far ? 1.15 : 1) * lens(p);
    put(far ? 'fernFar' : r() < (p[2] < -1 ? 0.95 : 0.15) ? 'fernA' : 'fernB', add(p, mul(n, -0.02)), s, quatFromUp(jitter(outward(n, 0.5), 0.5), r() * 6.28), MAT.fern, r() - 0.5, 0.8 + r() * 0.45);
  });
  scatter(0.75, ({ p, n, sand }) => {
    if (p[1] < 1.6 || sand > 0.5 || !inFront(p) || n[1] < -0.3 || clearing(p) < 0.3) return;
    put('nest', p, 0.42 + r() * 0.42, quatFromUp(jitter(outward(n, 0.35), 0.35), r() * 6.28), MAT.nest, r() - 0.5, 0.85 + r() * 0.4);
  });

  // Ivy trailing down steep and overhanging stone.
  const ivy = (p0, n, len, leafScale, hue) => {
    let p = add(p0, mul(n, 0.05));
    const pts = [p];
    const steps = Math.ceil(len / 0.1);
    let vx = (r() - 0.5) * 0.3, vz = (r() - 0.5) * 0.3;
    for (let i = 0; i < steps; i++) {
      vx = vx * 0.9 + (r() - 0.5) * 0.24; vz = vz * 0.9 + (r() - 0.5) * 0.24;
      p = add(p, [vx * 0.1, -0.095, vz * 0.1]);
      if (p[1] < 0.15) break;
      if (rockSdf(p[0], p[1], p[2]) < 0.04) p = add(p, mul(n, 0.06));
      pts.push(p);
      if (r() < 0.9) {
        const a = Math.atan2(n[2], n[0]) + (r() - 0.5) * 2.8;
        put('heart', p, leafScale * (0.55 + r() * 0.95), quatFromFwd([Math.cos(a), -0.5 - r() * 0.9, Math.sin(a)], (r() - 0.5) * 0.9), MAT.ivy, hue + (r() - 0.5) * 0.5, 0.75 + r() * 0.6);
      }
    }
    if (pts.length > 2) tubes.add(pts, pts.map(() => 0.005), 3, 1, 0);
  };
  scatter(1.5, ({ p, n, sand }) => {
    if (p[1] < 1.3 || sand > 0.5 || !inFront(p) || n[1] > 0.45) return;
    if (clearing(p) < 0.16 + r() * 0.3) return;
    ivy(p, n, 0.5 + r() * r() * 2.0, 0.055 + r() * 0.05, r() * 0.5 - 0.3);
  });

  // --- Lianas and aerial roots: wandering, sagging, never plumb
  const liana = (a, b, sag, rad, kind) => {
    const pts = [];
    const n = 26;
    const s = r() * 50;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const w = Math.sin(Math.PI * t);
      pts.push([
        mix(a[0], b[0], t) + noise3(s, t * 3.4, 0.2) * 0.20 * (0.3 + w) + noise3(s, t * 11, 3.2) * 0.035,
        mix(a[1], b[1], t) - sag * w * (1.15 - 0.3 * t),
        mix(a[2], b[2], t) + noise3(0.7, t * 3.1, s) * 0.20 * (0.3 + w),
      ]);
    }
    tubes.add(pts, pts.map((_, i) => rad * (0.85 + 0.3 * noise3(s, i * 0.6, 7))), rad > 0.016 ? 6 : 4, kind, 0.04);
    return pts;
  };
  let hung = 0;
  for (let i = 0; i < 6000 && hung < 110; i++) {
    const { p, n } = sample();
    if (p[1] < 2.1 || p[1] > 6.8 || p[2] < -4 || p[2] > 7.5 || n[1] > 0.25) continue;
    if (p[0] < 0 ? n[0] < 0.3 : n[2] > -0.1 && n[0] > -0.3) continue;
    hung++;
    const start = add(p, mul(n, 0.12));
    const drop = Math.min(p[1] - 0.1, 0.9 + r() * 2.9);
    const end = [start[0] + n[0] * r() * 0.5 + (r() - 0.5) * 0.7, start[1] - drop, start[2] + n[2] * r() * 0.5 + (r() - 0.5) * 0.7];
    liana(start, end, (r() - 0.3) * 0.16, 0.004 + r() * r() * 0.013, r() < 0.6 ? 2 : 1);
  }
  for (let i = 0; i < 26; i++) {
    const z = -2.6 + r() * 4.2, x = -3.15 + 0.12 * (z + 2) + r() * 0.35, y = 2.5 + r() * 1.2;
    if (r() < 0.45) liana([x, y, z], [x + 0.1 + r() * 0.35, y - 1.1 - r() * 1.3, z + (r() - 0.5) * 0.5], (r() - 0.4) * 0.14, 0.003 + r() * 0.006, r() < 0.65 ? 2 : 1);
    else ivy([x, y, z], [0.9, 0, -0.4], 0.5 + r() * 1.3, 0.05 + r() * 0.03, r() * 0.5 - 0.2);
  }
  // Swagged lianas that cross open air between boughs and ledges.
  liana([-4.3, 6.4, 0.5], [-3.0, 3.1, 1.9], 0.7, 0.022, 1);
  liana([-3.9, 5.6, -1.6], [-3.35, 1.0, -0.9], 0.25, 0.012, 2);
  liana([-4.1, 5.2, -2.1], [-3.5, 1.7, -1.9], 0.35, 0.010, 2);
  liana([-3.7, 6.0, 0.4], [-2.6, 0.5, 0.9], 0.2, 0.011, 2);
  liana([1.9, 7.2, 3.0], [2.7, 1.1, 3.0], 0.25, 0.010, 2);
  liana([2.3, 7.4, 2.6], [2.35, 1.5, 3.1], 0.3, 0.013, 1);
  liana([3.2, 7.2, 2.2], [5.2, 4.6, 1.3], 1.3, 0.020, 1);
  liana([4.3, 5.2, 1.3], [5.0, 0.7, 1.1], 0.3, 0.010, 2);

  // --- Trees: mossy boughs and backlit leaf canopy closing the sky slit
  const tree = (p0, d0, len, rad, depth, o) => {
    const n = 7;
    const pts = [p0], radii = [rad];
    let p = p0, d = norm(d0);
    for (let i = 1; i <= n; i++) {
      d = norm(add(d, [(r() - 0.5) * o.wander, (r() - 0.5) * o.wander + o.lift, (r() - 0.5) * o.wander]));
      p = add(p, mul(d, len / n));
      pts.push(p);
      radii.push(rad * (1 - 0.55 * i / n));
      if (depth > 0 && i >= (o.first ?? 2) && r() < o.split) {
        const ax = jitter(anyPerp(d), 1.6);
        tree(p, add(mul(d, 0.75), mul(ax, 0.85)), len * (0.5 + r() * 0.22), radii[i] * 0.62, depth - 1, { ...o, first: 1 });
      }
      if (depth <= o.leafDepth && i >= 2) {
        const k = o.leaves * (depth === 0 ? 1 : 0.4);
        for (let c = 0; c < k; c++) {
          if (c + r() > k) break;
          const q = add(p, mul([r() - 0.5, r() - 0.5, r() - 0.5], 0.4));
          put(o.mesh ?? (r() < 0.5 ? 'canopyA' : 'canopyB'), q, o.scale * (0.65 + r() * 0.7), quatFromUp(jitter([d[0] * 0.5, 0.8, d[2] * 0.5], 1.2), r() * 6.28), MAT.canopy, o.hue + (r() - 0.5) * 0.6, 0.8 + r() * 0.4);
        }
      }
    }
    if (rad > 0.008) tubes.add(pts, radii, rad > 0.09 ? 10 : rad > 0.03 ? 6 : 4, 0, 0);
    if (rad > 0.07 && o.epi) {
      for (let i = 1; i < n; i++) if (r() < o.epi) {
        put(r() < 0.35 ? 'nest' : 'fernB', add(pts[i], [0, radii[i] * 0.8, 0]), 0.26 + r() * 0.24, quatFromUp(jitter([0, 1, 0], 0.7), r() * 6.28), r() < 0.35 ? MAT.nest : MAT.fern, r() * 0.5, 1);
      }
      for (let i = 2; i < n; i++) if (r() < 0.5) ivy(add(pts[i], [0, -radii[i], 0]), [0, 0, -1], 0.4 + r() * 1.0, 0.085, 0.1);
    }
  };
  const near = { wander: 0.42, lift: 0.03, split: 0.75, leafDepth: 1, leaves: 2.6, scale: 0.62, hue: 0.35, epi: 0.6 };
  // Leaning left bough that sweeps up across the opening
  tree([-4.3, 5.2, 3.0], [0.78, 0.72, -0.05], 4.6, 0.19, 2, near);
  tree([-3.9, 6.6, 6.2], [0.75, 0.62, 0.1], 4.0, 0.14, 2, { ...near, hue: 0.5 });
  tree([-4.5, 6.6, 0.2], [0.55, 0.65, 0.1], 3.2, 0.13, 2, { ...near, hue: 0.0 });
  // Bright tree standing over the arch, leaning into the gap
  tree([2.0, 4.0, 4.3], [-0.24, 1, -0.05], 3.9, 0.12, 2, { ...near, hue: 0.65, lift: 0.05 });
  tree([1.95, 3.2, 3.9], [-0.55, 0.62, -0.2], 1.6, 0.06, 2, { ...near, hue: 0.7, scale: 0.5, epi: 0 });
  tree([2.3, 5.6, 4.6], [-0.7, 0.7, 0.1], 3.2, 0.1, 2, { ...near, hue: 0.55 });
  tree([2.7, 6.6, 3.4], [-0.6, 0.55, -0.35], 2.8, 0.09, 2, { ...near, hue: 0.35 });
  tree([4.6, 7.2, 2.8], [-0.35, 0.5, -0.7], 3.0, 0.11, 2, { ...near, hue: 0.2 });
  // Misty hillside forest behind the falls
  const farTree = { wander: 0.34, lift: 0.05, split: 0.72, leafDepth: 1, leaves: 3.2, scale: 1.05, hue: 0.45, epi: 0, mesh: 'canopyFar' };
  for (let i = 0; i < 15; i++) {
    const x = mix(-6.5, 5.5, (i + 0.5) / 15) + (r() - 0.5) * 0.9;
    const z = 11.6 + r() * 2.8;
    tree([x, 4.0 + (z - 11.4) * 1.0, z], [(r() - 0.5) * 0.4, 1, -0.16], 3.6 + r() * 2.2, 0.11, 2, farTree);
  }

  // --- Bamboo culms and drooping sprays, upper right
  for (let i = 0; i < 8; i++) {
    const b = [5.7 + r() * 1.0, 0.3, 0.2 + r() * 2.0];
    const lean = [-0.10 - r() * 0.26, 1, -0.05 - r() * 0.2];
    const pts = [], rad = [];
    for (let k = 0; k <= 15; k++) {
      const t = k / 15;
      pts.push([b[0] + lean[0] * t * 7 * (0.5 + t * 0.7), b[1] + 7 * t - 0.9 * t * t, b[2] + lean[2] * t * 7 * (0.5 + t * 0.7)]);
      rad.push(0.042 * (1 - 0.6 * t));
    }
    tubes.add(pts, rad, 8, 3, 0);
    for (let k = 9; k <= 15; k++) for (let s = 0; s < 5; s++) {
      const a = r() * 6.28;
      const d = [Math.cos(a) - 0.45, 0.12 - r() * 0.5, Math.sin(a) - 0.3];
      const len = 0.25 + r() * 0.7;
      const e = add(pts[k], mul(norm(d), len));
      tubes.add([pts[k], add(mul(add(pts[k], e), 0.5), [0, 0.06, 0]), e], [0.007, 0.006, 0.004], 3, 3, 0);
      for (let q = 0; q < 2; q++) put('bamboo', q ? e : mul(add(pts[k], e), 0.5), 0.62 + r() * 0.45, quatFromFwd(jitter(d, 0.9), (r() - 0.5) * 0.8), MAT.bamboo, r() - 0.25, 0.8 + r() * 0.5);
    }
  }

  // --- Palms: overlapping, arching, drooping fronds
  const palm = (c, n, len, { from = 0, to = 6.28, pitch = 0.35, trunk = null, dry = 0 } = {}) => {
    for (let i = 0; i < n; i++) {
      const a = mix(from, to, (i + 0.5) / n) + (r() - 0.5) * 0.35;
      const up = pitch + (i % 3) * 0.28 - 0.15 + (r() - 0.5) * 0.2;
      put('palm', c, len * (0.8 + r() * 0.35), quatFromFwd([Math.cos(a), up, Math.sin(a)], (r() - 0.5) * 0.7), MAT.palm, r() - 0.5, 0.85 + r() * 0.35);
    }
    for (let i = 0; i < dry; i++) {
      const a = mix(from, to, r());
      put('palm', add(c, [0, -0.1, 0]), len * (0.65 + r() * 0.2), quatFromFwd([Math.cos(a), -0.75 - r() * 0.5, Math.sin(a)], (r() - 0.5) * 0.9), MAT.dry, r() - 0.5, 1);
    }
    if (trunk) {
      const pts = [];
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        pts.push([mix(trunk[0], c[0], t), mix(trunk[1], c[1], t), mix(trunk[2], c[2], t) + 0.15 * Math.sin(t * 3)]);
      }
      tubes.add(pts, pts.map((_, k) => 0.075 + 0.02 * Math.sin(k * 2.1)), 8, 0, 0);
    }
  };
  palm([4.75, 4.05, -2.1], 10, 1.7, { from: 1.7, to: 4.5, pitch: 0.22, trunk: [5.4, 0.4, -1.5], dry: 0 });
  put('palm', [4.7, 3.85, -2.05], 1.2, quatFromFwd([-0.95, -0.35, 0.25], 0.5), MAT.dry, 0, 1);
  put('palm', [4.9, 3.75, -1.9], 1.05, quatFromFwd([-0.5, -0.9, 0.3], -0.4), MAT.dry, 0.3, 0.8);
  palm([3.05, 6.0, 2.5], 13, 1.5, { pitch: 0.28, trunk: [3.3, 3.6, 3.2], dry: 4 });
  palm([5.0, 5.9, 0.3], 11, 1.7, { from: 1.6, to: 5.4, pitch: 0.2, trunk: [5.7, 2.6, 0.9], dry: 2 });
  palm([-4.15, 5.7, 1.6], 10, 1.45, { from: -1.9, to: 1.7, pitch: 0.2, dry: 1 });

  // --- Signature plants placed by hand against the reference framing
  const nest = (p, s, tilt, hue = 0.3) => put('nest', p, s, quatFromUp(tilt, r() * 6.28), MAT.nest, hue, 1.25);
  nest([-3.35, 4.1, -0.7], 0.88, [0.2, 1, -0.25], 0.5);
  nest([-2.95, 4.15, 0.35], 0.62, [0.25, 1, -0.1], 0.4);
  nest([-2.55, 4.5, 2.6], 0.66, [0.3, 1, -0.2]);
  nest([-3.0, 3.1, -1.25], 0.5, [0.3, 1, -0.3]);
  nest([2.9, 2.25, 2.1], 0.72, [-0.3, 1, -0.3], 0.4);
  nest([4.8, 2.6, 1.0], 0.6, [-0.3, 1, -0.4]);
  const fern = (p, s, tilt, hue = 0.2, br = 1.15) => put('fernA', p, s, quatFromUp(tilt, r() * 6.28), MAT.fern, hue, br);
  fern([-2.9, 1.42, -2.55], 0.5, [0.1, 1, -0.1]);
  fern([-2.45, 1.02, -2.35], 0.42, [0.3, 1, -0.1]);
  fern([-1.05, 0.95, -3.85], 0.40, [0.35, 1, 0.1], 0.4, 1.3);
  fern([-1.45, 1.05, -4.0], 0.34, [0.1, 1, -0.1], 0.5, 1.3);
  fern([-2.35, 1.0, 1.6], 0.72, [0.45, 1, -0.3], 0.3);
  fern([-2.3, 1.3, 2.6], 0.7, [0.5, 1, -0.25], 0.5);
  fern([3.95, 0.28, 1.05], 0.5, [-0.05, 1, -0.2], 0.5, 1.4);
  fern([3.1, 0.35, 1.45], 0.42, [-0.3, 1, -0.3], 0.4, 1.3);
  fern([3.28, 0.86, 1.72], 0.40, [-0.5, 1, -0.5], 0.5, 1.2);
  fern([4.15, 1.42, 1.85], 0.44, [0.2, 1, -0.7], 0.3, 1.1);
  fern([3.62, 1.66, 1.9], 0.34, [-0.5, 1, -0.4], 0.5, 1.2);
  fern([2.75, 0.3, 2.0], 0.5, [-0.3, 1, -0.3], 0.5, 1.3);
  fern([1.15, 0.35, 2.35], 0.3, [-0.1, 1, -0.3], 0.5, 1.3);
  fern([0.55, 0.5, 2.75], 0.28, [-0.4, 1, -0.3], 0.5, 1.3);

  // Fern tufts and leaves sheathing the upper arch
  for (let i = 0; i < 46; i++) {
    const t = r();
    const c = t < 0.3 ? [mix(0.75, 1.0, t / 0.3), mix(0.6, 1.3, t / 0.3), 3.05] : [mix(1.0, 2.1, (t - 0.3) / 0.7), mix(1.3, 3.4, (t - 0.3) / 0.7), mix(3.1, 4.1, (t - 0.3) / 0.7)];
    const a = r() < 0.75 ? Math.PI + (r() - 0.5) * 2.2 : -1.57 + (r() - 0.5);
    const o = [Math.cos(a), 0.3, Math.sin(a) * 0.8];
    const p = add(c, mul(o, 0.27 + 0.1 * t));
    if (r() < 0.45) put('fernB', p, 0.24 + r() * 0.22, quatFromUp(add(o, [0, 0.5, 0]), r() * 6.28), MAT.fern, 0.3 + r() * 0.4, 1.2);
    else put('shrubB', p, 0.28 + r() * 0.3, quatFromUp(add(o, [0, 0.4, 0]), r() * 6.28), MAT.canopy, 0.5 + r() * 0.5, 1.15);
  }
  // Ferns crowding the waterfall lip on both sides
  for (let i = 0; i < 70; i++) {
    const s = i % 2 ? 1 : -1;
    const x = FALL.x + s * (0.42 + r() * r() * 2.6);
    const y = 3.75 + r() * 0.5;
    put(r() < 0.6 ? 'fernFar' : 'shrubFar', [x, y, FALL.z + 0.25 + r() * 0.5], 0.55 + r() * 0.5, quatFromUp([-s * 0.25, 1, -0.9], r() * 6.28), r() < 0.5 ? MAT.fern : MAT.shrub, r() * 0.6, 1.1);
  }

  // Right bank understorey: broad taro and shrubs in front of the dark cove wall
  const ground = (x, z) => [x, bedHeight(x, z) - 0.02, z];
  for (const [x, z, s] of [[5.15, -1.35, 0.95], [5.55, -0.75, 1.1], [5.0, -0.35, 0.8], [5.6, 0.2, 1.1], [5.2, -2.0, 0.8], [5.9, -1.6, 1.25], [4.55, 1.6, 0.6]]) {
    put('taro', ground(x, z), s, quatFromUp([-0.12, 1, -0.1], r() * 6.28), MAT.taro, r() * 0.5 - 0.1, 1);
  }
  for (let i = 0; i < 420; i++) {
    const z = -3.2 + r() * 7.2;
    const x = mix(Math.max(shoreX(z) + 0.75, 4.9 - 0.25 * (z + 1)), 7.0, Math.pow(r(), 0.8));
    if (x < shoreX(z) + 0.7) continue;
    if (z > 1.8 && x < 5.0) continue;
    const g = ground(x, z);
    const h = r() * 1.0;
    if (r() < 0.25) put('fernB', g, 0.35 + r() * 0.35, quatFromUp(jitter([-0.15, 1, -0.2], 0.4), r() * 6.28), MAT.fern, r() - 0.5, 0.9);
    else put(r() < 0.6 ? 'shrubA' : 'shrubB', add(g, [0, h * smooth(4.9, 6.2, x), 0]), 0.5 + r() * 0.62, quatFromUp(jitter([-0.3, 1, -0.3], 0.7), r() * 6.28), MAT.shrub, r() - 0.55, 0.85 + r() * 0.3);
  }
  // Seedlings breaking up the sand
  for (let i = 0; i < 46; i++) {
    const z = -1.8 + r() * 4.2;
    const x = shoreX(z) + 0.35 + r() * 1.3;
    put(r() < 0.5 ? 'shrubA' : 'fernB', ground(x, z), 0.12 + r() * 0.14, quatFromUp(jitter([0, 1, 0], 0.4), r() * 6.28), r() < 0.5 ? MAT.shrub : MAT.fern, r() * 0.6, 1.1);
  }

  // --- Foreground moss: real sprigs on upward faces
  scatter(1100, ({ p, n, sand }) => {
    if (p[2] > 0 || p[0] > 0.4 || sand > 0.5 || p[1] < 0.12) return;
    const m = n[1] * 0.9 + noise3(p[0] * 1.6, p[1] * 1.6, p[2] * 1.6) * 0.5;
    const nearCam = smooth(5.2, 2.0, p[2] + 6);
    if (r() > smooth(0.42, 0.75, m) * (0.12 + 0.88 * nearCam)) return;
    put('moss', p, 0.012 + r() * 0.013, quatFromUp(jitter(n, 0.5), r() * 6.28), MAT.moss, noise3(p[0] * 2.3, 4.2, p[2] * 2.3) + (r() - 0.5) * 0.5, 0.75 + r() * 0.5);
  });
  scatter(420, ({ p, n, sand }) => {
    if (p[2] < 0.2 || p[2] > 4 || p[0] < -0.6 || p[0] > 4.6 || p[1] > 2.6 || p[1] < 0.1 || sand > 0.5) return;
    if (r() > smooth(0.35, 0.75, n[1] + noise3(p[0] * 2, p[1] * 2, p[2] * 2) * 0.5)) return;
    put('moss', p, 0.02 + r() * 0.02, quatFromUp(jitter(n, 0.5), r() * 6.28), MAT.moss, (r() - 0.3) * 0.8, 0.8 + r() * 0.5);
  });

  // --- Half-buried irregular stones along the wet sand line
  const stone = (x, z, s, flat, hue, bury = 0.42) => {
    const g = bedHeight(x, z);
    const q = quatFromUp(jitter([0, 1, 0], 0.28), r() * 6.28);
    plants[`stone${Math.floor(r() * 4)}`].inst.push(x, g + s * flat * (0.5 - bury), z, s, ...q, MAT.stone, hue, flat, r() * 6.28);
  };
  for (const [x, z, s, f, h] of [[4.35, -0.55, 0.17, 0.66, 0.1], [4.42, -0.95, 0.21, 0.55, 0.05], [4.62, -1.35, 0.19, 0.4, 0.15], [4.78, -1.22, 0.15, 0.3, 0.95], [5.0, -1.72, 0.25, 0.35, 0.9], [5.15, -1.28, 0.14, 0.6, 0.2], [5.32, -1.55, 0.17, 0.55, 0.12], [4.9, -2.1, 0.22, 0.42, 0.3], [5.25, -2.05, 0.16, 0.5, 0.8], [3.95, 0.1, 0.12, 0.5, 0.3]]) stone(x, z, s, f, h);
  for (let i = 0; i < 300; i++) {
    const z = -3.4 + Math.pow(r(), 1.3) * 6;
    const x = shoreX(z) - 0.5 + r() * r() * 2.0;
    stone(x, z, 0.022 + r() * r() * 0.085, 0.45 + r() * 0.3, r());
  }
  for (let i = 0; i < 60; i++) {
    const z = -1 + r() * 5;
    stone(5.0 + r() * 1.5, z, 0.08 + r() * 0.2, 0.6, r() * 0.4, 0.3);
  }

  // --- Leaf litter on sand, moss and water
  for (let i = 0; i < 210; i++) {
    const z = -3 + r() * 6.4;
    const x = shoreX(z) + 0.1 + r() * 2.2;
    const g = bedHeight(x, z);
    put('fallen', [x, g + 0.012, z], 0.07 + r() * 0.10, quatFromUp(jitter([0, 1, 0], 0.5), r() * 6.28), MAT.fallen, r() - 0.5, 0.7 + r() * 0.7);
  }
  for (let i = 0; i < 26; i++) {
    const x = -2.4 + r() * 6.4, z = -4 + r() * 12;
    if (x > shoreX(z) - 0.2 || rockSdf(x, 0, z) < 0.15) continue;
    put('fallen', [x, 0.006, z], 0.05 + r() * 0.05, quatFromUp([0, 1, 0.02], r() * 6.28), MAT.fallen, r() * 0.8, 1.35);
  }
  scatter(3, ({ p, n, sand }) => {
    if (p[2] > -0.5 || p[0] > 0.4 || sand > 0.5 || p[1] < 0.4 || n[1] < 0.6) return;
    put('fallen', add(p, mul(n, 0.02)), 0.09 + r() * 0.08, quatFromUp(n, r() * 6.28), MAT.fallen, 0.3 + r() * 0.5, 1.2);
  });
  for (let i = 0; i < 9; i++) {
    const z = -1.5 + r() * 3, x = shoreX(z) + 0.4 + r() * 1.2, a = r() * 6.28, l = 0.25 + r() * 0.5;
    const e = [x + Math.cos(a) * l, 0, z + Math.sin(a) * l];
    tubes.add([[x, bedHeight(x, z) + 0.015, z], [(x + e[0]) / 2 + 0.04, bedHeight((x + e[0]) / 2, (z + e[2]) / 2) + 0.04, (z + e[2]) / 2], [e[0], bedHeight(e[0], e[2]) + 0.012, e[2]]], [0.011, 0.009, 0.005], 5, 0, 0);
  }

  // Orchids on the left bank, as in the opening shot
  for (const [x, y, z, s] of [[-2.72, 3.75, 1.3, 0.085], [-2.62, 3.66, 1.42, 0.07], [-2.35, 2.62, 1.3, 0.06], [-1.35, 1.2, -3.6, 0.045]]) {
    put('flower', [x, y, z], s, quatFromUp([0.5, 1, -0.6], r() * 6.28), MAT.flower, 0, 1);
  }

  // Submerged weed beds
  for (let i = 0; i < 520; i++) {
    const z = -5 + r() * 12, x = -2.4 + r() * 7;
    const g = bedHeight(x, z);
    if (g > -0.45 || rockSdf(x, g + 0.1, z) < 0.05 || noise3(x * 0.9, 2, z * 0.9) < 0.05) continue;
    put('weed', [x, g - 0.02, z], Math.min(0.9, -g * 0.55) * (0.5 + r() * 0.7), quatFromUp(jitter([0, 1, 0], 0.5), r() * 6.28), MAT.weed, r() - 0.5, 1);
  }

  // --- Occupancy for the baked light volume: rock + leaf-area density
  const dims = [80, 64, 96];
  const origin = [-9, -2.8, -8];
  const cell = 0.25;
  const density = new Float32Array(dims[0] * dims[1] * dims[2]);
  const at = (i, j, k) => i + dims[0] * (j + dims[1] * k);
  for (let k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let i = 0; i < dims[0]; i++) {
    const x = origin[0] + (i + 0.5) * cell, y = origin[1] + (j + 0.5) * cell, z = origin[2] + (k + 0.5) * cell;
    density[at(i, j, k)] = 9 * clamp(0.5 - worldSdf(x, y, z) / cell, 0, 1);
  }
  for (const name in plants) {
    const { mesh, inst } = plants[name];
    if (name === 'moss' || name === 'weed' || name.startsWith('stone')) continue;
    for (let q = 0; q < inst.length; q += 12) {
      const s = inst[q + 3];
      const qx = inst[q + 4], qy = inst[q + 5], qz = inst[q + 6], qw = inst[q + 7];
      const along = name === 'palm' || name === 'bamboo' || name === 'heart';
      const up = along
        ? [2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 1 - 2 * (qx * qx + qy * qy)]
        : [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)];
      const taps = s > 0.25 ? 4 : 1;
      for (let t = 0; t < taps; t++) {
        const o = taps === 1 ? 0 : ((t + 0.5) / taps) * s * 0.9;
        const fx = (inst[q] + up[0] * o - origin[0]) / cell - 0.5;
        const fy = (inst[q + 1] + up[1] * o - origin[1]) / cell - 0.5;
        const fz = (inst[q + 2] + up[2] * o - origin[2]) / cell - 0.5;
        const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
        if (ix < 0 || iy < 0 || iz < 0 || ix > dims[0] - 2 || iy > dims[1] - 2 || iz > dims[2] - 2) continue;
        // The high canopy toward the falls is thinned for sky light so the canyon glows with haze
        const y = inst[q + 1], z = inst[q + 2];
        const thin = mix(0.55, 0.22, smooth(3.5, 7, z) * smooth(3.0, 6.0, y));
        const a = (thin * 0.5 * mesh.area * s * s) / (cell * cell * cell) / taps;
        for (let c = 0; c < 8; c++) {
          const wx = c & 1 ? fx - ix : 1 - fx + ix, wy = c & 2 ? fy - iy : 1 - fy + iy, wz = c & 4 ? fz - iz : 1 - fz + iz;
          density[at(ix + (c & 1), iy + ((c >> 1) & 1), iz + (c >> 2))] += a * wx * wy * wz;
        }
      }
    }
  }
  const packed = new Uint8Array(density.length);
  for (let i = 0; i < density.length; i++) packed[i] = clamp(density[i] / 10, 0, 1) * 255;

  // --- Waterfall: overlapping strands that leave the lip, hit a ledge and split.
  // pos3, u in [-1,1], fall distance, strand seed, kind (0 strand, 1 splash card)
  const fv = [], fi = [];
  const strand = (x0, w0, w1, drift, out, y0, y1, seed) => {
    const n = 22;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const y = mix(y0, y1, t);
      const x = x0 + drift * t + noise3(seed, t * 3, 1) * 0.07 * t;
      const w = mix(w0, w1, Math.pow(t, 0.7)) * (1 + 0.2 * noise3(seed, t * 5, 4));
      const z = FALL.z + 0.34 - out * Math.sqrt(t) - (t === 0 ? -0.3 : 0);
      fv.push(x - w / 2, y, z, -1, y0 - y, seed, 0, x + w / 2, y, z, 1, y0 - y, seed, 0);
      if (i) { const q = fv.length / 7 - 4; fi.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
  };
  const L = FALL.lip;
  strand(FALL.x - 0.02, 0.78, 1.02, 0.02, 0.44, L, -0.05, 1.3);
  strand(FALL.x - 0.16, 0.26, 0.38, -0.06, 0.52, L + 0.01, -0.05, 4.7);
  strand(FALL.x + 0.19, 0.22, 0.34, 0.08, 0.56, L + 0.02, -0.05, 8.1);
  strand(FALL.x - 0.44, 0.20, 0.30, -0.10, 0.36, L - 0.05, -0.05, 12.9);
  strand(FALL.x + 0.46, 0.20, 0.30, 0.12, 0.40, L - 0.08, -0.05, 17.2);
  strand(FALL.x + 0.10, 0.20, 0.52, 0.12, 0.66, 1.75, -0.05, 21.4);
  for (let i = 0; i < 4; i++) {
    const q = fv.length / 7, w = 0.95 + i * 0.22, h = 0.42 + i * 0.16, z = FALL.z - 0.28 - i * 0.16;
    fv.push(FALL.x - w, -0.04, z, -1, 0, i * 3.1, 1, FALL.x + w, -0.04, z, 1, 0, i * 3.1, 1, FALL.x - w, h, z, -1, 1, i * 3.1, 1, FALL.x + w, h, z, 1, 1, i * 3.1, 1);
    fi.push(q, q + 1, q + 2, q + 1, q + 3, q + 2);
  }
  const falls = { verts: new Float32Array(fv), idx: new Uint32Array(fi) };

  // Shadow casters first; plants standing in a canopy gap are drawn but cast nothing.
  const casts = (i, q) => {
    for (const [x, y, z, rad] of GAPS) {
      const d = [i[q] - x, i[q + 1] - y, i[q + 2] - z];
      const t = dot(d, sunDir);
      if (t > rad * 0.8 && Math.hypot(...sub(d, mul(sunDir, t))) < rad * (0.75 + 0.5 * (i[q + 11] / 6.28)) + i[q + 3] * 0.35) return false;
    }
    return true;
  };
  const list = Object.values(plants).filter((p) => p.inst.length).map((p) => {
    const on = [], off = [];
    for (let q = 0; q < p.inst.length; q += 12) (p.shadow && casts(p.inst, q) ? on : off).push(p.inst.slice(q, q + 12));
    return { name: p.name, mesh: p.mesh, inst: new Float32Array([...on, ...off].flat()), count: p.inst.length / 12, casters: on.length, reflect: p.reflect };
  });
  return { terrain, tubes: tubes.done(), falls, plants: list, volume: { dims, origin, cell, packed } };
}
