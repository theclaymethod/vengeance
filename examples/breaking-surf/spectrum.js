// JONSWAP storm sea with Hasselmann spreading, split across three FFT patches without overlap.
const N = 256, G = 9.81, WIND = 16, FETCH = 160000;
const PATCHES = [640, 78, 13];
const SWELL_HEIGHT = 5.2;
const TOWARD = Math.atan2(-0.88, -0.48);

function lgamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
  let y = x, s = 1.000000000190015; const t = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  for (const k of c) s += k / ++y;
  return -t + Math.log((2.5066282746310005 * s) / x);
}

export function stormSeed() {
  let state = 90210;
  const uniform = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const gauss = () => Math.sqrt(-2 * Math.log(uniform() + 1e-12)) * Math.cos(2 * Math.PI * uniform());
  const peak = 22 * Math.cbrt((G * G) / (WIND * FETCH));
  const alpha = 0.076 * Math.pow((WIND * WIND) / (FETCH * G), 0.22);
  const energy = (kx, kz) => {
    const k = Math.hypot(kx, kz), w = Math.sqrt(G * k), sigma = w <= peak ? 0.07 : 0.09;
    const s = Math.min(w > peak ? 9.77 * Math.pow(w / peak, -2.5) : 6.97 * Math.pow(w / peak, 4.06), 40) + 0.35;
    const spread = Math.exp((2 * s - 1) * Math.LN2 + 2 * lgamma(s + 1) - lgamma(2 * s + 1)) / Math.PI;
    const c = Math.abs(Math.cos((Math.atan2(kz, kx) - TOWARD) / 2));
    const S = ((alpha * G * G) / w ** 5) * Math.exp(-1.25 * (peak / w) ** 4) * Math.pow(3.3, Math.exp(-((w - peak) ** 2) / (2 * sigma * sigma * peak * peak)));
    return (S * spread * Math.pow(c, 2 * s) * 0.5 * Math.sqrt(G / k)) / k;
  };
  const cuts = [0, (2 * Math.PI * 6) / PATCHES[1], (2 * Math.PI * 5) / PATCHES[2], Infinity];
  const h0 = new Float32Array(3 * N * N * 2);
  let variance = 0;
  PATCHES.forEach((L, c) => {
    const dk = (2 * Math.PI) / L;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const kx = (x < N / 2 ? x : x - N) * dk, kz = (y < N / 2 ? y : y - N) * dk, k = Math.hypot(kx, kz);
      const a = gauss(), b = gauss();
      if (k < 1e-6 || k < cuts[c] || k >= cuts[c + 1] || x === N / 2 || y === N / 2) continue;
      const e = energy(kx, kz) * dk * dk, i = (c * N * N + y * N + x) * 2;
      variance += e;
      h0[i] = a * Math.sqrt(e / 4); h0[i + 1] = b * Math.sqrt(e / 4);
    }
  });
  const scale = SWELL_HEIGHT / (4 * Math.sqrt(variance));
  const seed = new Float32Array(3 * N * N * 4);
  for (let c = 0; c < 3; c++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = c * N * N + y * N + x, j = c * N * N + ((N - y) % N) * N + ((N - x) % N);
    const gain = c ? Math.max(scale, 0.85) : scale;
    seed[i * 4] = h0[i * 2] * gain; seed[i * 4 + 1] = h0[i * 2 + 1] * gain;
    seed[i * 4 + 2] = h0[j * 2] * gain; seed[i * 4 + 3] = -h0[j * 2 + 1] * gain;
  }
  return seed;
}
