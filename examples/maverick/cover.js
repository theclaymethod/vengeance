// CPU twin of density() in clouds.wgsl. It shares the noise bytes, clock and
// constants, so cover follows the vapour on screen. The jet's own wake is left
// out on purpose: flying through a bank must not erase the cover it gives.
export const DECK = { floor: 212, ceiling: 338 }
const BANK = 360,
  EXTINCTION = 0.058
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

export function createCover(bytes, { period, start, path }) {
  const texel = (x, y, z) =>
    bytes[((z & 127) << 14) | ((y & 127) << 7) | (x & 127)] / 255
  const noise = (x, y, z) => {
    x -= 0.5
    y -= 0.5
    z -= 0.5
    const i = Math.floor(x),
      j = Math.floor(y),
      k = Math.floor(z)
    const u = x - i,
      v = y - j,
      w = z - k
    const row = (b, c) => texel(i, b, c) * (1 - u) + texel(i + 1, b, c) * u
    const slab = (c) => row(j, c) * (1 - v) + row(j + 1, c) * v
    return slab(k) * (1 - w) + slab(k + 1) * w
  }
  const bank = (z, closed) => {
    const m = z - start - Math.floor((z - start) / period) * period
    return Math.max(
      smooth(0, 110, m) * (1 - smooth(BANK - 110, BANK, m)),
      closed * smooth(560, 700, m) * (1 - smooth(1560, 1700, m)),
    )
  }
  function density([x, y, z], time, closed) {
    const h = (y - DECK.floor) / (DECK.ceiling - DECK.floor)
    if (h <= 0 || h >= 1) return 0
    const b = bank(z, closed)
    if (b <= 0) return 0
    const qx = x * 0.03 + time * 0.06,
      qy = y * 0.03,
      qz = z * 0.03
    const field =
      noise(qx, qy, qz) * 0.55 +
      noise(qx * 2.17 + 7, qy * 2.17 + 7, qz * 2.17 + 7) * 0.28 +
      0.095
    const profile = smooth(0, 0.18, h) * (1 - smooth(0.45, 1, h))
    const clump = noise(x * 0.0085 + 17, 9, z * 0.0085 + 3)
    const lane = Math.max(smooth(20, 110, Math.abs(x - path(z))), closed)
    return (
      clamp((field - 0.625 + profile * 0.2 + (clump - 0.5) * 0.95) * 5) *
      profile *
      b *
      (0.06 + 0.94 * lane)
    )
  }
  return {
    density,
    // Fraction of light surviving between two points.
    transmission(a, b, time, closed) {
      const d = b.map((v, i) => v - a[i])
      const length = Math.hypot(...d)
      let from = 0,
        to = 1
      if (Math.abs(d[1]) > 1e-3) {
        const p = (DECK.floor - a[1]) / d[1],
          q = (DECK.ceiling - a[1]) / d[1]
        from = Math.max(0, Math.min(p, q))
        to = Math.min(1, Math.max(p, q))
      } else if (a[1] < DECK.floor || a[1] > DECK.ceiling) return 1
      if (from >= to) return 1
      const n = Math.min(24, Math.ceil(((to - from) * length) / 24))
      let depth = 0
      for (let i = 0; i < n; i++) {
        const t = from + ((i + 0.5) / n) * (to - from)
        depth += density(a.map((v, k) => v + d[k] * t), time, closed)
      }
      return Math.exp((-depth * EXTINCTION * (to - from) * length) / n)
    },
    // How deep the jet sits in vapour, averaged over its surroundings.
    immersion(p, time, closed) {
      let sum = density(p, time, closed) * 2
      for (const [x, y, z] of [
        [26, 0, 0],
        [-26, 0, 0],
        [0, 16, 0],
        [0, -16, 0],
        [0, 0, 30],
        [0, 0, -30],
      ])
        sum += density([p[0] + x, p[1] + y, p[2] + z], time, closed)
      return sum / 8
    },
  }
}
