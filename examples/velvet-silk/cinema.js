// The bullet-time shots: a gust takes the sash, time all but stops while the camera circles, then it lets go.
const LENGTH = 6
const SLOWEST = 0.08

// [second, target x, y, z, azimuth, elevation, distance, lens, key light]
const path = [
  [0.0, 0.18, -0.22, 0.70, -46, 3, 6.05, 26, 196],
  [1.2, 0.42, -0.36, 0.86, -66, 2, 4.62, 30, 188],
  [2.1, 0.62, -0.44, 0.85, -84, 3, 4.02, 31, 172],
  [3.3, 0.54, -0.44, 0.81, -128, 13, 3.90, 31, 136],
  [4.6, 0.36, -0.42, 0.80, -180, 16, 4.07, 30, 110],
  [5.3, 0.16, -0.18, 0.76, -268, 10, 4.95, 28, 156]
]

const ramp = (t, a, b) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)))
  return x * x * (3 - 2 * x)
}

// A tall screen is filled by the figure and its sash, so it keeps its own framing of the same move.
// It is keyed every half second, because the sash's reach across a narrow frame changes that fast.
const tallPath = [
  [0.0, 0.46, 0.15, 0.75, -84, 3, 9.8, 30, 196],
  [0.5, 0.59, 0.19, 0.72, -76, 3, 11.4, 30, 193],
  [1.0, 0.56, 0.23, 0.74, -69, 3, 9.7, 30, 189],
  [1.5, 0.46, 0.22, 0.77, -68, 3, 9.3, 30, 183],
  [2.0, 0.50, 0.24, 0.77, -71, 4, 8.9, 30, 174],
  [2.5, 0.49, 0.28, 0.75, -68, 6, 8.7, 30, 160],
  [3.0, 0.38, 0.30, 0.76, -63, 8, 8.15, 30, 145],
  [3.5, 0.25, 0.30, 0.76, -58, 9, 7.7, 30, 138],
  [4.0, 0.14, 0.28, 0.77, -52, 11, 7.35, 30, 144],
  [4.5, 0.10, 0.27, 0.78, -46, 12, 7.25, 30, 149],
  [5.0, 0.20, 0.28, 0.83, -55, 9, 7.8, 30, 159],
  [5.5, 0.33, 0.22, 0.83, -68, 5, 11.0, 30, 175]
]

// The row: where each figure stands, which way it turns, when the gust reaches it, and its dye.
export const figures = [
  {at: [-1.68, -0.52], yaw: 0.20, delay: 0, phase: 2.1, silk: [0.50, 0.012, 0.030, 1], velvet: [2.9, 0.34, 0.42, 0]},
  {at: [0, 0], yaw: 0, delay: 0.38, phase: 0, silk: [1.75, 1.42, 1.02, 1], velvet: [1, 1, 1, 0]},
  {at: [1.68, 0.56], yaw: -0.24, delay: 0.76, phase: 4.7, silk: [0, 0, 0, 0], velvet: [0.55, 0.75, 1.9, 0]}
]
const ROW = 8
const rowPath = [
  [0.0, -0.55, -0.35, 0.78, -122, 6, 7.05, 30, 196],
  [1.4, -0.25, -0.30, 0.80, -108, 5, 7.15, 30, 188],
  [2.5, 0.05, -0.28, 0.80, -97, 6, 7.05, 30, 172],
  [4.1, 0.40, -0.22, 0.80, -76, 9, 6.82, 30, 140],
  [5.7, 0.70, -0.12, 0.80, -56, 10, 7.05, 30, 118],
  [6.8, 0.30, -0.25, 0.76, -84, 9, 7.92, 30, 156]
]
// Too narrow for the row side by side, so it is seen from upwind, one figure behind another.
const tallRowPath = [
  [0.0, -0.32, -0.00, 0.50, -147, 10, 12.0, 32, 196],
  [1.4, 0.12, -0.32, 0.48, -154, 10, 10.8, 32, 188],
  [2.5, 0.29, -0.45, 0.46, -158, 10, 10.45, 32, 172],
  [4.1, 0.31, -0.34, 0.46, -149, 11, 11.2, 32, 140],
  [5.7, 0.33, -0.23, 0.46, -139, 12, 12.75, 32, 118],
  [6.8, 0.12, -0.21, 0.48, -143, 11, 12.45, 32, 156]
]

// Cubic Hermite through the keys, so the camera never stops or kinks at one. A path repeats, `turns` times round each lap.
function along(path, length, turns, t) {
  const key = i => {
    const lap = Math.floor(i / path.length), k = [...path[i - lap * path.length]]
    k[0] += lap * length
    k[4] -= lap * turns
    return k
  }
  let i = path.length - 1
  while (path[i][0] > t) i--
  const [a, b, c, d] = [key(i - 1), key(i), key(i + 1), key(i + 2)]
  const span = c[0] - b[0], u = (t - b[0]) / span, u2 = u * u, u3 = u2 * u
  return b.map((v, j) => {
    const into = (c[j] - a[j]) / (c[0] - a[0]) * span, out = (d[j] - b[j]) / (d[0] - b[0]) * span
    return (2 * u3 - 3 * u2 + 1) * v + (u3 - 2 * u2 + u) * into + (3 * u2 - 2 * u3) * c[j] + (u3 - u2) * out
  })
}

function frame(path, length, turns, at, held) {
  const [, x, y, z, az, el, distance, fov, light] = along(path, length, turns, at)
  return {
    camera: [x, y, z, az, el, distance], fov, light,
    // The back light swells and the fill drops while time is held, so the velvet keeps only its rim.
    rim: 1 + 1.5 * held, sheen: 1 + 3 * held, fill: 1 - 0.65 * held,
    // Eased in the exponent, so the stop reads as a catch rather than a fade.
    scale: SLOWEST ** held
  }
}

// `t` runs in real seconds. `scale` is how fast the cloth's clock runs against it. Each of `gusts` is one figure's air:
// `wind` against the slider's setting, and the direction the gust comes from.
function solo(t, tall) {
  const at = t % LENGTH
  const surge = ramp(at, 0.1, 1.1) - ramp(at, 5.2, 6)
  return {
    ...frame(tall ? tallPath : path, LENGTH, tall ? 0 : 360, at, ramp(at, 1.55, 2.1) - ramp(at, 4.7, 5.4)),
    gusts: [{wind: 1 + 0.6 * surge, gust: 1 + 0.3 * Math.sin(Math.PI * ramp(at, 0.4, 2.4)), heading: -0.30 - 0.45 * surge}]
  }
}
// One gust crosses the row, figure by figure, and time catches it once every sash is out.
function row(t, tall) {
  const at = t % ROW
  return {
    ...frame(tall ? tallRowPath : rowPath, ROW, 0, at, ramp(at, 2.15, 2.7) - ramp(at, 5.9, 6.6)),
    gusts: figures.map(f => {
      const surge = ramp(at - f.delay, 0.25, 1.15) - ramp(at - f.delay * 0.3, 6.8, 7.75)
      return {wind: 0.45 + 1.15 * surge, gust: 1 + 0.35 * Math.sin(Math.PI * ramp(at - f.delay, 0.3, 2.3)), heading: -0.25 - 0.45 * surge - f.yaw}
    })
  }
}
export const shots = {solo: {length: LENGTH, stage: solo}, ensemble: {length: ROW, stage: row}}
