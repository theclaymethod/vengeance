import { Swing } from './swing.js'

const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const ease = (x) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}
// Launch origin above the volumetric cloud deck. The F/A-18 cruises ~94 m before auto-ejection.
const door = [-4, 262, -990]
const steering = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']

// F/A-18 Super Hornet cockpit launch, canopy-blow & rocket-seat ejection into a wingsuit dive
// that hands the same body, velocity and memory to the web swing. Blood owns flight and pose.
export class Wingsuit extends Swing {
  constructor(car, walls, module) {
    super(car, walls, module)
    this.phase = 'flight'
    this.scripted = true
    this.p = [door[0], door[1], door[2]]
    this.v = [0, 0, 52]
    this.launchSpeed = 14
    this.clock = this.air = 0
    // Camera weight, heading, flight path, bank and seconds since the jump.
    this.view = [1, 0, 0, 0, 0]
    this.state.set(door, 36)
    this.state[30] = 1
    this.born = 0
  }
  // A tap can start and end between two steps, so the press is held until one reads it.
  jump() {
    this.leap = true
  }
  step(dt, keys, cars) {
    if (this.phase === 'swing') {
      // A dive held through the handoff must not cancel the first web.
      // Re-arm swing's release command when the glide input goes up.
      if (this.glideDiveHeld && !keys.has('ArrowDown')) this.glideDiveHeld = false
      if (this.glideDiveHeld) {
        keys = new Set(keys)
        keys.delete('ArrowDown')
      }
      super.step(dt, keys, cars)
      this.view[0] = Math.max(0, this.view[0] - dt / 1.6)
      this.clock = this.time - this.born
      this.air += dt
      return
    }
    if (steering.some((key) => keys.has(key))) this.scripted = false
    const state = this.state
    for (let i = 0; i < 2; i++) {
      const h = dt / 2
      this.time += h
      const t = this.air
      // The unattended line: two wide turns, a dive over the skyline, then a flare.
      const steer = this.scripted
        ? t > 1.5 && t < 9 ? 0.85 * Math.sin((t - 1.5) * 0.9) : 0
        : +keys.has('ArrowRight') - keys.has('ArrowLeft')
      const dive = this.scripted ? +(t > 5.2 && t < 7.2) : +keys.has('ArrowDown')
      const flare = this.scripted ? +(t > 7.4 && t < 8.4) * 0.6 : +keys.has('ArrowUp')
      state.set(this.p)
      state.set(this.v, 3)
      state[11] = this.time
      state[31] = this.clock
      state[32] = this.air
      const catching = this.motion.glide(
        this.ptr, state.length, h, steer, dive, flare, +(this.leap || keys.has('Space')),
      )
      this.leap = false
      if (catching < 0) throw Error('Invalid wingsuit state')
      for (let k = 0; k < 3; k++) {
        this.p[k] = state[k]
        this.v[k] = state[k + 3]
      }
      this.clock = state[31]
      this.air = state[32]
      const speed = Math.hypot(...this.v)
      const target = [
        clamp(this.v[0] * 0.08, -1.4, 1.4),
        clamp(-this.v[1] * 0.04, -1.35, 1.35),
        clamp((speed - 30) / 24, 0, 1),
        state[39] * 0.2,
      ]
      for (let k = 0; k < 4; k++) {
        this.rates[k] += ((target[k] - this.follow[k]) * 36 - 9.3 * this.rates[k]) * h
        this.follow[k] += this.rates[k] * h
      }
      const path = Math.atan2(-this.v[1], Math.hypot(this.v[0], this.v[2]))
      this.view[1] += (state[35] - this.view[1]) * (1 - Math.exp(-3.5 * h))
      this.view[2] += (path - this.view[2]) * (1 - Math.exp(-3 * h))
      this.view[3] += (state[39] - this.view[3]) * (1 - Math.exp(-5 * h))
      this.view[4] = this.air
      if (catching) {
        this.catch(keys)
        break
      }
    }
  }
  catch(keys) {
    const state = this.state
    this.phase = 'swing'
    this.glideDiveHeld = keys.has('ArrowDown')
    this.born = this.time - this.clock
    this.auto = !keys.has('Space')
    this.anchor = null
    this.cooldown = 0.2
    this.side = 0
    this.v[2] = clamp(this.v[2], 6, 36)
    // Start the swing pose lying flat, so the body swings down under the first line.
    state[20] = clamp(state[39] * 0.5, -0.8, 0.8)
    state[22] = 1.35
    state[21] = state[23] = state[24] = state[25] = 0
    state[26] = 1
    state[30] = 1
    this.rates.fill(0)
  }
  pose() {
    // The plane and the exit follow the interpolated clock, or they judder against the flier.
    const clock = this.time - this.born
    this.state[31] = clock
    if (this.air > 0) this.state[32] = Math.max(1e-3, this.air - (this.clock - clock))
    return super.pose()
  }
  camera(portrait, still) {
    const weight = ease(this.view[0])
    if (!weight) return null
    const [, heading, path, bank, air] = this.view
    const [x, y, z] = this.p
    const yaw = heading * 0.72
    const pitch = 0.17 + path * 0.6
    const distance = (portrait ? 5.5 : 3.9) + (still ? 0 : this.follow[2] * 0.7)
    const rise = distance * Math.tan(pitch + (portrait ? 0.07 : 0.085))
    const chase = [-Math.sin(yaw) * distance, rise, -Math.cos(yaw) * distance]
    // Hero 3/4 F/A-18 cruise -> explosive canopy-blow & rocket-seat climb -> wingsuit dive chase.
    const push = still ? 0 : ease((this.time - air) / 1.8)
    const eject = ease(air / 0.45)
    const settle = ease((air - 0.58) / 1.5)
    const cruise = portrait
      ? [-10.2 + 2.4 * push, 3.2 - 0.8 * push, -15.6 + 3.2 * push]
      : [-13.2 + 3.4 * push, 3.3 - 0.9 * push, -16.8 + 4.0 * push]
    // Drop the eye slightly relative to the climbing seat so the rocket kick punches upward
    // clear of the F/A-18's twin canted vertical tails in the frame.
    const rocketView = portrait
      ? [-6.8, -0.4, -10.8]
      : [-8.2, -0.5, -10.8]
    const side = [
      cruise[0] + (rocketView[0] - cruise[0]) * eject,
      cruise[1] + (rocketView[1] - cruise[1]) * eject,
      cruise[2] + (rocketView[2] - cruise[2]) * eject,
    ]
    const mix = (a, b) => a + (b - a) * settle
    const aimOffset = [-side[0], -side[1] - 0.5 * (1 - eject), -side[2] - 2.6 * (1 - eject)]
    const sideYaw = Math.atan2(aimOffset[0], aimOffset[2])
    const sidePitch = Math.atan2(-aimOffset[1], Math.hypot(aimOffset[0], aimOffset[2]))
    return {
      weight,
      eye: [x + mix(side[0], chase[0]), y + mix(side[1], chase[1]), z + mix(side[2], chase[2])],
      yaw: mix(sideYaw, yaw),
      lens: (portrait ? 1.2 : 1.58) * (still ? 1 : 1 - 0.14 * this.follow[2]),
      pitch: mix(sidePitch, pitch),
      roll: still ? 0 : mix(-0.04 * (1 - eject), bank * 0.24),
    }
  }
}
