import { bedHeight } from './street.js'
// A curb-to-curb staggered grid. Depth in metres, face speeds in m/s.
export const W = 68,
  H = 896,
  origin = -488,
  dt = 1 / 30
const N = W * H,
  dx = 0.25,
  step = dt / dx
const field = () => new Float64Array(N)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const state = () => ({ h: field(), u: field(), v: field(), foam: field() })

// Fixed-knot ReLU network fitted by least squares to normalized hydrostatic
// pressure h² on 1024 evenly spaced depths. Bound the residual against the
// analytic pressure so extrapolation and nearly dry cells remain safe.
function pressure(h) {
  // Below 7 mm the first segment exceeds the upper residual bound.
  // Most rain cells take this exact branch without evaluating all knots.
  if (h < 0.007) return 0.5 * 9.81 * (h * h * 1.04)
  const x = Math.min(1, h / 0.12)
  const fit =
    0.06674361 * x +
    0.28726777 * Math.max(0, x - 0.1) +
    0.53982909 * Math.max(0, x - 0.3) +
    0.58569025 * Math.max(0, x - 0.6) +
    0.40299383 * Math.max(0, x - 0.85)
  const exact = h * h
  return 0.5 * 9.81 * (exact + clamp(fit * 0.0144 - exact, -0.04 * exact, 0.04 * exact))
}
export class Water {
  constructor(mode) {
    this.mode = mode
    this.a = state()
    this.b = state()
    this.bed = field()
    this.p = field()
    this.blocked = new Uint8Array(N)
    this.map = new Uint8Array(N * 4)
    this.drops = []
    this.near = new SurfaceEvents()
    this.seed = 311
    this.added = this.initial = this.drift = this.peak = 0
    for (let i = 0; i < N; i++) {
      const x = ((i % W) + 0.5) * dx - 8.5,
        z = origin + (Math.floor(i / W) + 0.5) * dx
      const dip = Math.exp(-(((x - 1.7) / 4.8) ** 2)) * (0.62 + 0.38 * Math.cos((z + 459) * 0.19))
      this.bed[i] = bedHeight(x, z) - (mode === 2 ? 0.083 * dip : 0)
      const h = mode === 2 ? Math.max(0, 0.078 - this.bed[i]) : mode === 1 ? 0.0018 : 0
      this.initial += this.a.h[i] = h
    }
  }
  random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0
    return this.seed / 4294967296
  }
  index(x, z) {
    const col = Math.floor((x + 8.5) / dx),
      row = Math.floor((z - origin) / dx)
    return col < 0 || col >= W || row < 0 || row >= H ? -1 : row * W + col
  }
  parked(x, z, reach = 1.43) {
    // Impermeable contact patches under the parked cars along each curb.
    for (const side of [-0.88, 0.88])
      for (const axle of [-reach, reach]) {
        const i = this.index(x + side, z + axle)
        if (i < 0 || this.blocked[i]) continue
        this.blocked[i] = 1
        this.initial -= this.a.h[i]
        this.a.h[i] = 0
      }
  }
  tire(x, z, speed, cross) {
    const i = this.index(x, z)
    if (i < 0 || this.blocked[i] || speed < 0.1 || this.a.h[i] < 0.0002) return
    const { u, v, foam, h } = this.a
    this.near.mark(x, z, cross ? 2 : 1)
    const kick = Math.min(1.55, speed * 0.14)
    if (cross) {
      if (i >= W) v[i - W] -= kick
      v[i] += kick
    } else {
      if (i % W) u[i - 1] -= kick
      u[i] += kick
    }
    foam[i] = Math.min(1, foam[i] + kick * 0.8)
    const intensity = Math.min(1, h[i] * 24) * kick
    for (let k = 0; k < Math.floor(intensity * 12 + this.random()); k++) {
      const side = (this.random() - 0.5) * 7
      this.drops.push({
        x,
        z,
        y: 0.06,
        vx: cross ? 0 : side,
        vz: cross ? side : 0,
        vy: 0.6 + this.random() * 2.9 * intensity,
      })
    }
  }
  advance() {
    if (!this.mode) return
    const { h, u, v, foam } = this.a,
      next = this.b
    const { bed, p, blocked } = this
    this.near.tick++
    if (this.mode === 1)
      for (let k = 0; k < 260; k++) {
        const i = Math.floor(this.random() * N)
        if (this.blocked[i]) continue
        h[i] += 0.00045
        foam[i] = 0.22
        this.near.mark((i % W + 0.5) * dx - 8.5, origin + (Math.floor(i / W) + 0.5) * dx, 0)
        this.added += 0.00045
      }
    for (let i = 0; i < N; i++) p[i] = pressure(h[i])
    function flux(i, j, velocity) {
      if (blocked[i] || blocked[j]) return 0
      const mean = 0.5 * (h[i] + h[j])
      if (mean < 1e-9) return 0
      const slope = (p[i] - p[j]) / mean + 9.81 * (bed[i] - bed[j])
      // Each donor can spend at most 24% on each of its four faces.
      return clamp(0.94 * velocity + step * slope, -1.8, 1.8)
    }
    next.h.set(h)
    for (let i = 0; i < N; i++) {
      if (i % W !== W - 1) {
        const s = (next.u[i] = flux(i, i + 1, u[i]))
        const f = s * step * (s > 0 ? h[i] : h[i + 1])
        next.h[i] -= f
        next.h[i + 1] += f
      }
      if (i < N - W) {
        const s = (next.v[i] = flux(i, i + W, v[i]))
        const f = s * step * (s > 0 ? h[i] : h[i + W])
        next.h[i] -= f
        next.h[i + W] += f
      }
      const turbulence = Math.abs(next.h[i] - h[i])
      next.foam[i] = Math.min(1, foam[i] * 0.89 + turbulence * 8)
    }
    this.b = this.a
    this.a = next
    this.drops = this.drops.filter((d) => {
      const i = this.index(d.x, d.z)
      if (i < 0 || blocked[i]) return false
      d.vy -= 9.81 * dt
      d.y += dt * d.vy
      d.x += dt * (d.vx + next.u[i])
      d.z += dt * (d.vz + next.v[i])
      return d.y > 0
    })
    this.peak = Math.max(this.peak, this.drops.length)
  }
  texture() {
    const { h, foam } = this.a
    let sum = 0
    for (let i = 0; i < N; i++) {
      sum += h[i]
      const x = i % W
      const nx = h[x ? i - 1 : i] - h[x < W - 1 ? i + 1 : i]
      const nz = h[i >= W ? i - W : i] - h[i < N - W ? i + W : i]
      this.map[4 * i] = clamp(128 + nx * 2300, 0, 255)
      this.map[4 * i + 1] = clamp(128 + nz * 2300, 0, 255)
      this.map[4 * i + 2] = foam[i] * 255
      this.map[4 * i + 3] = Math.min(255, h[i] * 3200)
    }
    this.drift = Math.max(this.drift, Math.abs(sum - this.initial - this.added) * dx * dx)
    return this.map
  }
}

// World-space impulses survive camera motion. Rebuild only the visible
// 24 × 40 m patch at 8 texels/m. R is swept film, G is a travelling ring.
export const nearSize = [192, 320]
class SurfaceEvents {
  tick = 0
  cursor = 0
  events = new Float32Array(16384 * 4)
  pixels = new Uint8Array(nearSize[0] * nearSize[1] * 2)
  mark(x, z, kind) {
    const a = this.events, i = this.cursor
    a[i] = x
    a[i + 1] = z
    a[i + 2] = this.tick + 1
    a[i + 3] = kind
    this.cursor = (i + 4) % a.length
  }
  texture(x, z) {
    const [w, h] = nearSize, a = this.events, out = this.pixels
    out.fill(0)
    for (let i = 0; i < a.length; i += 4) {
      const age = this.tick + 1 - a[i + 2], kind = a[i + 3]
      if (!a[i + 2] || age >= (kind ? 45 : 11)) continue
      const u = a[i] * 8 - Math.floor(x * 8) + w / 2 - 0.5
      const v = a[i + 1] * 8 - Math.floor(z * 8) + h / 2 - 0.5
      if (u < 5 || v < 5 || u >= w - 5 || v >= h - 5) continue
      const r = kind ? 2 : 4
      for (let j = Math.round(v) - r; j <= Math.round(v) + r; j++)
        for (let k = Math.round(u) - r; k <= Math.round(u) + r; k++) {
          const dx = k - u, dz = j - v
          const strength = kind
            ? (1 - age / 45) * (1 - Math.max(Math.abs(dx) * (kind === 1 ? .7 : .36), Math.abs(dz) * (kind === 1 ? .36 : .7)))
            : (1 - age / 11) * (1 - Math.abs(Math.sqrt(dx * dx + dz * dz) - .34 * age))
          const dst = 2 * (j * w + k) + (kind ? 0 : 1)
          out[dst] = Math.max(out[dst], strength * 255)
        }
    }
    return out
  }
}
