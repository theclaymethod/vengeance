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
const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a]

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
  constructor(car, walls) {
    this.walls = walls
    this.auto = true
    this.p = [car.x, 2.8, car.z]
    this.v = [Math.sin(car.yaw) * car.speed, 13, 16 + Math.cos(car.yaw) * car.speed * 0.55]
    this.side = 0
    this.roll = 1
    this.bank = this.pitch = this.load = this.time = this.cooldown = 0
    this.tension = this.steer = 0
    this.follow = [0, 0, 0, 0]
    this.rates = [0, 0, 0, 0]
    this.reach = [0, 1, 0]
    this.rig = new Float32Array(96 * 12)
  }
  attach(steer) {
    const [x, y, z] = this.p
    let best = Infinity
    const lead = clamp(this.v[2] * 0.76, 11, 23)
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
          (Math.sign(wall.x) === (steer || -this.side) ? 5 : 0)
        if (score < best) {
          best = score
          this.anchor = point
        }
      }
    }
    if (!this.anchor) return
    this.side = Math.sign(this.anchor[0] - x)
    this.length = Math.hypot(...add(this.anchor, this.p, -1))
    this.age = 0
    if (y <= 1.1) this.v[1] = 11
  }
  step(dt, keys, cars) {
    const steer = +keys.has('ArrowRight') - keys.has('ArrowLeft')
    const dive = keys.has('ArrowDown')
    const hold = (this.auto || keys.has('Space')) && !dive
    if (this.anchor && !hold && !dive && this.p[1] > 6 && this.roll === 1) this.roll = 0
    if (!hold) this.anchor = null
    this.roll = Math.min(1, this.roll + dt / 0.61)
    // Take up slack on approach. The spring can pull, never push.
    for (let i = 0; i < 2; i++) {
      const h = dt / 2
      this.time += h
      this.cooldown -= h
      if (hold && !this.anchor && this.cooldown <= 0) this.attach(steer)
      const a = this.anchor
      const p = this.p,
        v = this.v
      this.steer += (steer - this.steer) * (1 - Math.exp(-11 * h))
      v[0] +=
        (this.steer * 17 -
          v[0] * 2.1 -
          p[0] * 3.2 -
          Math.sign(p[0]) * Math.max(0, Math.abs(p[0]) - 5) ** 2 * 6) *
        h
      // A released rise hangs a little, then falls at full weight.
      const coasting = !a && !dive
      v[1] -= (dive ? 34 : coasting && v[1] > 0 ? 13 : 16) * h
      v[2] +=
        ((a ? 6 : 0) +
          (keys.has('ArrowUp') ? 7 : 0) +
          (dive ? 5 : 0) -
          v[2] * (coasting ? 0.04 : 0.1)) *
        h
      let force = 0
      if (a) {
        this.age += h
        const line = add(a, p, -1)
        const dir = unit(line)
        this.reach = dir
        const range = Math.hypot(...line)
        const reel =
          clamp(line[2] * 0.12, 0, 1) * (3 + clamp(12 - p[1] - Math.min(0, v[1]) * 0.45, 0, 10))
        this.length = Math.max(6, Math.min(range, this.length) - reel * h)
        const extension = range - this.length
        force = clamp(extension * 210 + 22 * (reel - dot(v, dir)), 0, 95)
        // Walls sit far to the side. Ease their sideways pull so the line lifts
        // and carries the flight while steering keeps its authority.
        this.v = add(v, [dir[0] * 0.35, dir[1], dir[2]], force * h)
      }
      this.tension += (Math.min(1, force / 48) - this.tension) * h * 14
      this.v[2] = clamp(this.v[2], 6, 36)
      this.p = add(p, this.v, h)
      if (a) {
        const passed = this.p[2] - a[2]
        const rising = this.v[1] > 2 && passed > 9
        if (
          rising ||
          passed > 12 ||
          this.age > 2.1 ||
          this.p[1] > a[1] - 1 ||
          !visible(this.p, a, this.walls)
        ) {
          this.anchor = null
          this.cooldown = 0.27
        }
      }
      if (Math.abs(this.p[0]) > 7.5) {
        this.p[0] = Math.sign(this.p[0]) * 7.5
        this.v[0] *= -0.18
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
      this.load += (+!!this.anchor - this.load) * h * 12
      this.bank += (clamp(this.v[0] * 0.045 + this.steer * 0.25, -0.65, 0.65) - this.bank) * h * 7
      this.pitch +=
        (clamp(0.32 - this.v[1] * 0.043 + (dive ? 0.66 : 0), -0.45, 1.36) - this.pitch) * h * 7
      // Spring the camera offsets, not the world position. A fast turn or
      // catch leads the lens briefly without letting the player leave frame.
      const speed = clamp((Math.hypot(...this.v) - 10) / 21, 0, 1)
      const target = [
        clamp(this.v[0] * 0.115, -1.4, 1.4),
        clamp(-this.v[1] * 0.079, -1.35, 1.35),
        speed,
        this.bank * 0.1 + this.side * this.tension * 0.038,
      ]
      for (let k = 0; k < 4; k++) {
        const omega = k === 2 ? 6 : 10
        this.rates[k] +=
          ((target[k] - this.follow[k]) * omega * omega - 1.55 * omega * this.rates[k]) * h
        this.follow[k] += this.rates[k] * h
      }
    }
  }
  pose() {
    let count = 0
    const bone = (a, b, r, s, color) => {
      this.rig.set([...a, r, ...b, s, ...color, 0], count++ * 12)
    }
    const dark = [0.052, 0.09, 0.14],
      shell = [0.83, 0.91, 0.91],
      copper = [1, 0.32, 0.065],
      teal = [0.025, 0.48, 0.51]
    const run = clamp(2 - this.p[1], 0, 1)
    const curl = Math.sin(Math.PI * this.roll)
    const angle =
      this.pitch - 0.32 * this.tension + 2 * Math.PI * this.roll * this.roll * (3 - 2 * this.roll)
    const yaw = Math.atan2(this.v[0], this.v[2]) * 0.76 + this.side * this.load * 0.19
    const turn = ([x, y, z]) => [
      x * Math.cos(yaw) + z * Math.sin(yaw),
      y,
      z * Math.cos(yaw) - x * Math.sin(yaw),
    ]
    const up = turn(unit([this.bank, Math.cos(angle), Math.sin(angle)]))
    const right = unit(cross(up, turn([0, -Math.sin(angle), Math.cos(angle)])))
    const forward = cross(right, up)
    const at = (x, y, z) => add(add(add(this.p, right, x), up, y), forward, z)
    bone(at(0, -0.12, 0), at(0, 0.32, 0), 0.135, 0.208, dark)
    bone(at(0, 0.16, -0.035), at(0, 0.35, -0.03), 0.153, 0.195, teal)
    bone(at(0, 0.4, 0), at(0, 0.57, 0.04), 0.09, 0.078, dark)
    bone(at(0, 0.57, 0.045), at(0, 0.72, 0.06), 0.14, 0.142, shell)
    bone(at(0, 0.6, 0.063), at(0, 0.66, 0.064), 0.148, 0.15, dark)
    bone(at(0, 0.47, 0), at(0, 0.49, 0), 0.122, 0.124, copper)
    // Two split tails flutter in the slipstream, trailing the neck.
    for (const side of [-1, 1]) {
      let tail = at(side * 0.048, 0.47, -0.085)
      for (let j = 1; j <= 8; j++) {
        const t = j / 8,
          wave = this.time * 11 - 6 * t
        const next = add(tail, [
          -0.013 * this.v[0] * t + side * 0.012,
          0.038 * Math.sin(wave) - 0.014 - 0.004 * this.v[1],
          -0.108,
        ])
        bone(tail, next, 0.035 - 0.019 * t, 0.034 - 0.019 * t, copper)
        tail = next
      }
    }
    // Solve equal-length two-link chains with a pole vector for the bend.
    const joint = (a, b, pole, len) => {
      const d = add(b, a, -1),
        n = unit(d)
      const bend = unit(add(pole, n, -dot(pole, n)))
      return add(add(a, d, 0.5), bend, Math.sqrt(Math.max(0, len * len - dot(d, d) * 0.25)))
    }
    for (const s of [-1, 1]) {
      const stride = s * Math.sin(this.time * 15) * run
      bone(at(s * 0.129, 0.58, 0.043), at(s * 0.136, 0.65, 0.048), 0.033, 0.035, teal)
      bone(at(s * 0.11, -0.107, 0), at(s * 0.144, 0.055, 0), 0.045, 0.031, copper)
      const shoulder = at(0.221 * s, 0.35, 0)
      const lift = this.side === s ? this.load : 0
      const spread = 0.64 - 0.34 * run - 0.34 * curl + 0.065 * Math.sin(this.time * 5 + s)
      const free = at(s * spread, 0.12 - 0.24 * run - 0.17 * this.load, -0.29 + stride * 0.35)
      const aimed = add(shoulder, this.reach, 0.65)
      const hand = add(free, add(aimed, free, -1), lift)
      const elbow = joint(shoulder, hand, add(at(s * 0.4, -0.45, -1), this.p, -1), 0.335)
      bone(shoulder, elbow, 0.092, 0.062, dark)
      bone(shoulder, add(shoulder, add(elbow, shoulder, -1), 0.35), 0.103, 0.09, shell)
      bone(elbow, hand, 0.078, 0.043, teal)
      bone(add(hand, unit(add(elbow, hand, -1)), 0.12), hand, 0.066, 0.05, copper)
      bone(hand, add(hand, unit(add(hand, elbow, -1)), 0.095), 0.055, 0.044, dark)
      bone(at(0.155 * s, 0.404, -0.172), at(0.012 * s, 0.22, -0.227), 0.025, 0.019, shell)
      if (this.anchor && s === this.side) bone(hand, this.anchor, 0.012, 0.036, [1.25, 1.15, 0.84])
      const hip = at(0.102 * s, -0.085, 0)
      const tuck =
        (1 - run) *
        (0.11 +
          0.39 * curl +
          0.14 * this.tension +
          0.16 * (s === this.side ? 1 : 0) +
          0.057 * Math.sin(this.time * 6 + s))
      const kick = clamp(this.v[1] * 0.035, -0.42, 0.38) * (s === this.side ? 1 : 0.42)
      let foot = at(
        0.17 * s,
        -0.91 + tuck + Math.abs(stride) * 0.12 + Math.abs(kick) * 0.31,
        (-0.29 + kick) * (1 - run) + stride * 0.39,
      )
      const leg = add(foot, hip, -1)
      if (dot(leg, leg) > 0.92 * 0.92) foot = add(hip, unit(leg), 0.92)
      const knee = joint(hip, foot, add(forward, right, s * 0.28), 0.461)
      bone(hip, knee, 0.112, 0.076, dark)
      bone(knee, foot, 0.089, 0.052, teal)
      bone(knee, add(knee, add(foot, knee, -1), 0.28), 0.091, 0.085, shell)
      bone(foot, add(foot, forward, 0.18), 0.073, 0.055, dark)
      bone(add(foot, up, -0.05), add(add(foot, forward, 0.18), up, -0.05), 0.034, 0.025, copper)
    }
    return count
  }
}
