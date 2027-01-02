// Irregular basalt columns: a jittered hexagonal lattice clipped into true Voronoi cells.
const mix = (a, b, t) => a + (b - a) * t;
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hash = (x, y, k) => { const s = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); };
const PITCH = 0.98;
const FOOT = -24;

export function buildHeadland([hx, hy, hz], yaw) {
  const d = [Math.sin(yaw), Math.cos(yaw)], side = [d[1], -d[0]];
  const outline = (x, z) => {
    const back = -((x - hx) * d[0] + (z - hz) * d[1]);
    const across = (x - hx) * side[0] + (z - hz) * side[1];
    const t = Math.min(110, Math.max(4, back));
    return { out: Math.hypot(back - t, across) - mix(6.2, 34, ramp(4, 110, t)), back, across };
  };
  const seat = (i, j) => {
    const a = (i + (j & 1) * 0.5) * PITCH + (hash(i, j, 1) - 0.5) * 0.46;
    const b = j * PITCH * 0.866 + (hash(i, j, 2) - 0.5) * 0.46;
    return [a, b];
  };
  const out = [];
  const push = (p, n, u, v, cell) => out.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v, cell[0], cell[1]);
  const tri = (a, b, c) => { push(...a); push(...b); push(...c); };

  for (let j = -44; j <= 150; j++) for (let i = -48; i <= 48; i++) {
    const [a, b] = seat(i, j);
    const at = (p, q) => [hx + side[0] * p - d[0] * q, hz + side[1] * p - d[1] * q];
    const [x, z] = at(a, b);
    const { out: edge, back } = outline(x, z);
    const lump = Math.sin(a * 0.31 + 2) * Math.cos(b * 0.27) * 2.2 + (hash(i, j, 3) - 0.5) * 2.4;
    if (edge + lump * 0.5 > 9) continue;
    const r = hash(i, j, 4), near = Math.hypot(a, b);
    const calm = ramp(1.5, 5, near);
    let top = hy - 0.01 + calm * ((r - 0.62) * 0.30 + (hash(i, j, 5) > 0.93 ? 0.45 * r : 0) + 0.25 * Math.sin(a * 0.5) * Math.sin(b * 0.33));
    top += ramp(26, 100, back) * 9 + (hash(Math.floor(i / 3), Math.floor(j / 3), 6) > 0.8 ? ramp(9, 20, near) * 0.9 : 0);
    if (near > 1.3) {
      const rim = edge + lump * 0.5;
      if (rim > -1.6 && hash(i, j, 7) < 0.45) top -= 0.35 + 1.5 * hash(i, j, 8);
      if (rim > 0) top -= Math.pow(rim, 1.32) * 2.1 + hash(i, j, 9) * 3.2;
    }
    if (top < -20) continue;

    let poly = [[-2, -2], [2, -2], [2, 2], [-2, 2]].map(([p, q]) => [a + p, b + q]);
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      if (!di && !dj) continue;
      const [na, nb] = seat(i + di + (j & 1 && dj & 1 ? 0 : 0), j + dj);
      const mx = (a + na) / 2, my = (b + nb) / 2, nx = na - a, ny = nb - b;
      const len = Math.hypot(nx, ny), gap = 0.012;
      const s = poly.map(([p, q]) => ((p - mx) * nx + (q - my) * ny) / len + gap);
      const cut = [];
      for (let k = 0; k < poly.length; k++) {
        const m = (k + 1) % poly.length;
        if (s[k] <= 0) cut.push(poly[k]);
        if (s[k] * s[m] < 0) { const t = s[k] / (s[k] - s[m]); cut.push([mix(poly[k][0], poly[m][0], t), mix(poly[k][1], poly[m][1], t)]); }
      }
      poly = cut;
    }
    if (poly.length < 3) continue;

    const lean = near < 1.5 ? 0 : 0.085;
    const ta = (hash(i, j, 10) - 0.5) * lean * 2, tb = (hash(i, j, 11) - 0.5) * lean * 2;
    const cell = [hash(i, j, 12) * 50, top];
    const world = (p, q, y) => { const w = at(p, q); return [w[0], y, w[1]]; };
    const lid = (p, q) => top + (p - a) * ta + (q - b) * tb;
    const nTop = (() => { const gx = side[0] * ta - d[0] * tb, gz = side[1] * ta - d[1] * tb, l = Math.hypot(gx, 1, gz); return [-gx / l, 1 / l, -gz / l]; })();
    const inset = poly.map(([p, q]) => { const l = Math.hypot(p - a, q - b), k = 1 - Math.min(0.6, 0.055 / l); return [a + (p - a) * k, b + (q - b) * k]; });
    const centre = world(a, b, lid(a, b));
    let run = 0;
    for (let k = 0; k < poly.length; k++) {
      const m = (k + 1) % poly.length;
      const [p0, q0] = poly[k], [p1, q1] = poly[m], [r0, t0] = inset[k], [r1, t1] = inset[m];
      const len = Math.hypot(p1 - p0, q1 - q0);
      if (len < 1e-4) continue;
      const fx = (q1 - q0) / len, fz = -(p1 - p0) / len;
      const flat = [side[0] * fx - d[0] * fz, 0, side[1] * fx - d[1] * fz];
      const slant = [flat[0] * 0.7 + nTop[0] * 0.7, 0.72, flat[2] * 0.7 + nTop[2] * 0.7];
      const A = world(r0, t0, lid(r0, t0)), C = world(r1, t1, lid(r1, t1));
      tri([centre, nTop, centre[0], centre[2], cell], [A, nTop, A[0], A[2], cell], [C, nTop, C[0], C[2], cell]);
      const U0 = world(p0, q0, lid(p0, q0) - 0.05), U1 = world(p1, q1, lid(p1, q1) - 0.05);
      const L0 = [U0[0], FOOT, U0[2]], L1 = [U1[0], FOOT, U1[2]];
      tri([A, slant, run, A[1], cell], [U0, slant, run, U0[1], cell], [U1, slant, run + len, U1[1], cell]);
      tri([A, slant, run, A[1], cell], [U1, slant, run + len, U1[1], cell], [C, slant, run + len, C[1], cell]);
      tri([U0, flat, run, U0[1], cell], [L0, flat, run, FOOT, cell], [L1, flat, run + len, FOOT, cell]);
      tri([U0, flat, run, U0[1], cell], [L1, flat, run + len, FOOT, cell], [U1, flat, run + len, U1[1], cell]);
      run += len;
    }
  }
  return new Float32Array(out);
}
