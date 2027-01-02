import { extent } from './fleet.js'

// The street runs along +Z. Pick points on the street-facing walls of actual
// building masses, keeping the cable out of the gaps at intersections.
export function facades(pack) {
  const walls = []
  const count = new Uint32Array(pack)[0]
  const boxes = new Float32Array(pack, 16, count * 8)
  for (let i = 0; i < boxes.length; i += 8) {
    const [x, y, z, w, h, d] = boxes.subarray(i, i + 6)
    const face = x - (Math.sign(x) * w) / 2
    if (w > 3 && d > 3 && h > 10 && Math.abs(face) > 10 && Math.abs(face) < 42)
      walls.push({
        x: face,
        far: x + (Math.sign(x) * w) / 2,
        top: y + h / 2,
        base: y - h / 2,
        start: z - d / 2,
        end: z + d / 2,
      })
  }
  return walls
}
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const add = (a, b, t = 1) => a.map((v, i) => v + t * b[i])
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0)
const unit = (a) => {
  const length = Math.hypot(...a) || 1
  return a.map((v) => v / length)
}

// Clip the open cable segment against the full building masses. A roof
// setback may clear the front wall but still cut through a nearer side wall.
function visible(p, anchor, walls) {
  const delta = add(anchor, p, -1)
  return !walls.some((w) => {
    let enter = 0,
      exit = 1 - 1e-5
    const clip = (k, lo, hi) => {
      if (Math.abs(delta[k]) < 1e-6) return p[k] >= lo && p[k] <= hi
      const a = (lo - p[k]) / delta[k],
        b = (hi - p[k]) / delta[k]
      enter = Math.max(enter, Math.min(a, b))
      exit = Math.min(exit, Math.max(a, b))
      return enter <= exit
    }
    return (
      clip(0, Math.min(w.x, w.far), Math.max(w.x, w.far)) &&
      clip(2, w.start, w.end) &&
      clip(1, w.base, w.top)
    )
  })
}

export class Swing {
  constructor(car, walls, module) {
    this.walls = walls
    this.auto = true
    this.p = [car.x, 2.8, car.z]
    this.launchSpeed = car.speed
    this.v = [Math.sin(car.yaw) * car.speed, 16, 18 + Math.cos(car.yaw) * car.speed * 0.55]
    this.side = 0
    this.time = this.cooldown = 0
    this.follow = [0, 0, 0, 0]
    this.rates = [0, 0, 0, 0]
    this.motion = new WebAssembly.Instance(module).exports
    // Reserve two pages beyond Blood's stack and data for this swing's lifetime.
    this.ptr = this.motion.memory.grow(2) * 65536
    const { buffer } = this.motion.memory
    this.state = new Float64Array(buffer, this.ptr, 48)
    this.state[26] = 1
    this.rig = new Float32Array(buffer, this.ptr + this.state.byteLength, 160 * 12)
    this.cloth = new Float32Array(buffer, this.rig.byteOffset + this.rig.byteLength, 2000 * 9)
  }
  attach(steer) {
    const [x, y, z] = this.p
    let best = Infinity
    const lead = clamp(this.v[2] * 0.79, 14, 25)
    const heading = unit([this.v[0] + steer * 10, 0, this.v[2]])
    for (const wall of this.walls) {
      const height = Math.min(y + 25, wall.top - 1)
      if (height < Math.max(wall.base + 1, y + 5)) continue
      for (const offset of [0, -6, 6]) {
        const az = clamp(z + lead + offset, wall.start + 1, wall.end - 1)
        const point = [wall.x, height, az]
        const delta = add(point, this.p, -1)
        const range = Math.hypot(...delta)
        if (az < z + 5 || range > 43 || !visible(this.p, point, this.walls)) continue
        const alignment = dot(heading, unit([delta[0], 0, delta[2]]))
        const score =
          Math.abs(az - z - lead) +
          range * 0.3 -
          13 * alignment -
          Math.min(22, height - y) * 0.48 -
          (Math.sign(wall.x) === (steer || -this.side) ? 6.5 : 0)
        if (score < best) {
          best = score
          this.anchor = point
        }
      }
    }
    if (!this.anchor) return
    this.side = Math.sign(this.anchor[0] - x)
    this.state.set(this.anchor, 6)
    this.state[10] = this.side
    this.state[12] = Math.hypot(...add(this.anchor, this.p, -1))
    this.state[13] = 0
    if (y <= 1.1) this.v[1] = 11
  }
  step(dt, keys, cars) {
    const steer = +keys.has('ArrowRight') - keys.has('ArrowLeft')
    const dive = keys.has('ArrowDown')
    const hold = (this.auto || keys.has('Space')) && !dive
    const state = this.state
    for (let i = 0; i < 2; i++) {
      const h = dt / 2
      this.time += h
      this.cooldown -= h
      if (hold && !this.anchor && this.cooldown <= 0) this.attach(steer)
      state.set(this.p)
      state.set(this.v, 3)
      state[9] = +!!this.anchor
      const release = this.motion.advance(
        this.ptr, state.length, h, steer, +keys.has('ArrowUp'), +dive, +hold,
      )
      if (release < 0) throw Error('Invalid swing state')
      for (let k = 0; k < 3; k++) {
        this.p[k] = state[k]
        this.v[k] = state[k + 3]
      }
      if (!hold) this.anchor = null
      if (this.anchor && (release || !visible(this.p, this.anchor, this.walls))) {
        this.anchor = null
        // Let the hero arc through the airborne flip/twist/arch transition before
        // shooting the next web, scaling air-time slightly with nadir compression.
        this.cooldown = 0.52 + 0.14 * clamp(state[28], 0, 1)
      }
      let floor = 1
      if (this.p[1] < 7) {
        for (let j = 0; j < cars.length; j += 8) {
          const dx = this.p[0] - cars[j],
            dz = this.p[2] - cars[j + 2]
          const yaw = cars[j + 3]
          const { half, reach, height } = extent(j / 8)
          if (
            Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)) < half &&
            Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw)) < reach
          )
            // Vault onto a tall roof over a few frames instead of snapping to it.
            floor = Math.max(floor, Math.min(height + 1.2, Math.max(2.6, this.p[1] + 24 * h)))
        }
      }
      if (this.p[1] < floor) {
        this.p[1] = floor
        // A hard landing rolls through, turning part of the fall into pace.
        this.v[2] += clamp((-this.v[1] - 6) * 0.3, 0, 6)
        this.v[1] = 0
        this.v[2] += Math.min(0, 10 - this.v[2]) * (1 - Math.exp(-4 * h))
        if (hold) this.v[1] = 10
      }
      // Dynamic Insomniac-style chase camera offsets (zeroed automatically by gpu.js
      // under prefers-reduced-motion):
      // - trail: horizontal lag behind lateral motion + slight arc breathing room
      // - lift: vertical lag + nadir compression dip + low-angle street-skim framing
      // - zoom: speed + G-load + apex launch FOV breathing & subtle pullback
      // - roll: smooth bank-following roll lagging behind the hero's body bank
      const speed = clamp((Math.hypot(...this.v) - 10) / 22, 0, 1)
      const gLoad = clamp(state[27] / 3.4, 0, 1)
      const compress = clamp(state[28], 0, 1)
      const launch = clamp(state[29], 0, 1)
      const lowSkim = clamp((8.5 - this.p[1]) / 6.0, 0, 1)
      const target = [
        clamp(this.v[0] * 0.13 + this.side * state[15] * 0.28, -1.75, 1.75),
        clamp(-this.v[1] * 0.082 - compress * 0.34 - lowSkim * lowSkim * 0.85, -1.45, 1.35),
        clamp(speed * 0.82 + compress * 0.34 + launch * 0.24 + gLoad * 0.14, 0, 1.35),
        clamp(state[20] * 0.135 + this.side * state[15] * 0.052, -0.17, 0.17),
      ]
      const omegas = [8.5, 9.0, 5.2, 7.2]
      for (let k = 0; k < 4; k++) {
        const omega = omegas[k]
        this.rates[k] +=
          ((target[k] - this.follow[k]) * omega * omega - 1.58 * omega * this.rates[k]) * h
        this.follow[k] += this.rates[k] * h
      }
    }
  }
  pose() {
    // Draw at the interpolated camera time without advancing the simulation.
    this.state.set(this.p)
    this.state.set(this.v, 3)
    this.state[9] = +!!this.anchor
    this.state[11] = this.time
    const count = this.motion.pose(
      this.ptr, this.state.length, this.rig.byteOffset, this.rig.length,
      this.cloth.byteOffset, this.cloth.length,
    )
    if (count < 0) throw Error('Invalid swing rig')
    return count
  }
}
