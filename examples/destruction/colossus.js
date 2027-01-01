// Cairnmaw: a hunched basalt knuckle-walker with amber crystal growths and a
// flail tail. Every frame it is rebuilt as tapered capsules for the SDF pass.
export const MAX_BONES = 64
export const ROCK = 0, CRYSTAL = 1, EYE = 2, MAW = 3

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
const sub = (a, b) => add(a, b, -1)
const len = a => Math.hypot(...a)
const unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const mix = (a, b, t) => a + (b - a) * t
const smooth = t => t * t * (3 - 2 * t)
const pulse = (t, peak) => t < peak ? smooth(t / peak) : 1 - smooth((t - peak) / (1 - peak))

export const ATTACKS = {
  swipe: {time: .75, hit: .48},
  stomp: {time: 1.0, hit: .58},
  tail: {time: 1.1, hit: .5},
  roar: {time: 1.5, hit: .42},
}

function joint(root, target, upper, lower, bend) {
  const d = sub(target, root)
  const dist = Math.min(len(d), upper + lower - .001)
  const dir = unit(d)
  const along = (upper * upper - lower * lower + dist * dist) / (2 * dist)
  const height = Math.sqrt(Math.max(0, upper * upper - along * along))
  const dot = bend[0] * dir[0] + bend[1] * dir[1] + bend[2] * dir[2]
  const normal = unit(add(bend, dir, -dot))
  return add(add(root, dir, along), normal, height)
}

export function createColossus() {
  const self = {x: 0, z: 10, heading: Math.PI, stride: 0, speed: 0, attack: null, clock: 0, side: 1, time: 0, roar: 0}
  const tail = Array.from({length: 8}, (_, i) => ({angle: 0, velocity: 0, i}))
  const bones = new Float32Array(MAX_BONES * 12)
  let count = 0, turning = 0

  const toWorld = p => {
    const s = Math.sin(self.heading), c = Math.cos(self.heading)
    return [self.x + p[0] * c + p[2] * s, p[1], self.z - p[0] * s + p[2] * c]
  }

  function bone(a, b, ra, rb, kind = ROCK, blend = .55) {
    const o = count++ * 12
    bones.set(toWorld(a), o); bones[o + 3] = ra
    bones.set(toWorld(b), o + 4); bones[o + 7] = rb
    bones[o + 8] = kind; bones[o + 9] = blend
  }

  function begin(name) {
    if (self.attack) return false
    self.attack = name
    self.clock = 0
    if (name === 'swipe') self.side = -self.side
    return true
  }

  // Returns the strikes that land this step, in world space.
  function update(dt, move, turn, blocked) {
    const strikes = []
    self.time += dt
    const slowed = self.attack === 'stomp' || self.attack === 'roar' ? .15 : 1
    self.speed = mix(self.speed, move * (move > 0 ? 7.5 : 4) * slowed, 1 - Math.exp(-5 * dt))
    turning = mix(turning, turn, 1 - Math.exp(-8 * dt))
    self.heading += turning * 1.9 * dt * slowed
    if (Math.abs(self.speed) > .05) {
      const nx = self.x + Math.sin(self.heading) * self.speed * dt
      const nz = self.z + Math.cos(self.heading) * self.speed * dt
      const limit = 58
      const probe = Math.sign(self.speed) * 1.8
      const wall = blocked(nx + Math.sin(self.heading) * probe, nz + Math.cos(self.heading) * probe)
      if (wall) {
        // Shouldering into a wall slows the beast and cracks it.
        strikes.push({at: [wall.p[0], 1 + 3.2 * Math.abs(Math.sin(self.time * 7)), wall.p[2]], radius: 1.9, push: 5, lift: 1, shake: .04, dust: 4})
        self.speed *= Math.exp(-2.5 * dt)
      }
      self.x = Math.max(-limit, Math.min(limit, nx))
      self.z = Math.max(-limit, Math.min(limit, nz))
    }
    const before = Math.sin(self.stride)
    self.stride += (Math.abs(self.speed) * .62 + Math.abs(turning) * 2) * dt
    if (before * Math.sin(self.stride) < 0 && Math.abs(self.speed) > 1) {
      const side = Math.sin(self.stride) > 0 ? 1 : -1
      strikes.push({at: toWorld([side * 2.4, .4, -.5]), radius: 2.3, push: 4, lift: 2, shake: .11, dust: 14})
    }

    if (self.attack) {
      const spec = ATTACKS[self.attack]
      const prior = self.clock / spec.time
      self.clock += dt
      const now = self.clock / spec.time
      if (prior < spec.hit && now >= spec.hit) {
        if (self.attack === 'swipe') for (const [f, x, y] of [[5.4, .5, 7.5], [6.4, -1.6, 5.5], [5.8, -3.2, 3.4]])
          strikes.push({at: toWorld([x * self.side, y, f]), radius: 3.4, push: 13, lift: 3, shake: .22, dust: 16})
        if (self.attack === 'stomp') {
          strikes.push({at: toWorld([0, .6, 4.2]), radius: 7.2, push: 10, lift: 8, shake: .75, dust: 90, ring: 7})
        }
        if (self.attack === 'tail') for (let a = 0; a < 7; a++) {
          const angle = Math.PI + (a - 3) * .5
          strikes.push({at: toWorld([Math.sin(angle) * 8.5, 2, Math.cos(angle) * 8.5]), radius: 3.5, push: 14, lift: 4, shake: .09, dust: 14})
        }
      }
      // The roar travels forward as a widening shock for as long as the maw is open.
      if (self.attack === 'roar' && now > spec.hit && now < .88) {
        const reach = 6 + (now - spec.hit) / (.88 - spec.hit) * 26
        const prev = 6 + (Math.max(spec.hit, prior) - spec.hit) / (.88 - spec.hit) * 26
        if (Math.floor(reach / 3.5) !== Math.floor(prev / 3.5) || prior < spec.hit)
          strikes.push({at: toWorld([0, 6.5, reach]), radius: 2.6 + reach * .09, push: 12, lift: 2, shake: .3, dust: 30, ring: 2.6 + reach * .09})
      }
      if (now >= 1) self.attack = null
    }
    pose(dt)
    return strikes
  }

  function pose(dt) {
    count = 0
    const t = self.attack ? self.clock / ATTACKS[self.attack].time : 0
    const swipe = self.attack === 'swipe' ? pulse(t, ATTACKS.swipe.hit) : 0
    const stomp = self.attack === 'stomp' ? pulse(t, ATTACKS.stomp.hit * .72) : 0
    const slam = self.attack === 'stomp' ? pulse(Math.min(1, Math.max(0, (t - .42) / .58)), .28) : 0
    const roar = self.attack === 'roar' ? pulse(t, .4) : 0
    const lash = self.attack === 'tail' ? pulse(t, .5) : 0
    self.roar = roar
    const walk = Math.min(1, Math.abs(self.speed) / 4)
    const bob = Math.abs(Math.cos(self.stride)) * .35 * walk + Math.sin(self.time * 1.7) * .09
    const rear = stomp * 2.6 - slam * 1.1 + roar * .9
    const twist = swipe * -.9 * self.side

    const hips = [0, 4.7 + bob * .7 - slam * .6, -1.9]
    const belly = [twist * .25, 5.6 + bob + rear * .4 - slam * .7, -.1]
    const chest = [twist * .55, 7.2 + bob + rear - slam * 1.5, 1.5 - rear * .25]
    const head = [twist * .9, 7.6 + bob + rear * 1.25 - slam * 2 + roar * .4, 4.4 - rear * .3 + roar * .4]

    bone(hips, belly, 1.7, 2.0, ROCK, .9)
    bone(belly, chest, 2.0, 2.55, ROCK, .9)
    bone(add(chest, [0, .9, -.4]), add(belly, [0, 1.6, -.5]), 1.7, 1.2, ROCK, .9)
    bone(chest, head, 1.5, .95, ROCK, .8)

    const snout = add(head, [0, -.15 + roar * .55, 1.55])
    const jaw = add(head, [0, -1.05 - roar * 1.25, 1.35 - roar * .25])
    bone(head, snout, 1.05, .6, ROCK, .35)
    bone(add(head, [0, -.65, -.1]), jaw, .62, .38, ROCK, .2)
    bone(add(head, [0, -.62, .35]), add(head, [0, -.7 - roar * .5, 1.05]), .32, .2, MAW, .05)
    for (const s of [-1, 1]) {
      bone(add(head, [s * .52, .5, .85]), add(head, [s * .68, .58, 1.18]), .19, .14, EYE, .02)
      bone(add(head, [s * .88, .16, .55]), add(head, [s * .98, .2, .8]), .13, .09, EYE, .02)
      // Ram horns sweep back then hook forward.
      const h1 = add(head, [s * .8, .7, -.1]), h2 = add(head, [s * 2.0, 1.55, -.5]), h3 = add(head, [s * 2.55, 1.15, .85])
      bone(h1, h2, .48, .32, CRYSTAL, .12)
      bone(h2, h3, .32, .04, CRYSTAL, .05)
    }

    const crystals = [[0, .2, 2.4, 3.2, -1.2], [-1.3, .35, 2.0, 2.3, -.9], [1.5, .1, 1.8, 2.0, -1.4], [.5, .9, 1.9, 1.7, -2.0], [-.7, .75, 1.5, 2.6, -1.9]]
    for (const [x, along, up, h, back] of crystals) {
      const base = add([belly[0] + (chest[0] - belly[0]) * along + x, belly[1] + (chest[1] - belly[1]) * along, belly[2] + (chest[2] - belly[2]) * along], [0, up - .6, -.5])
      bone(base, add(base, unit([x * .5, 1, back * .45]), h + roar * .35), .52, .03, CRYSTAL, .1)
    }

    for (const s of [-1, 1]) {
      const phase = self.stride + (s > 0 ? 0 : Math.PI)
      const step = walk * Math.sign(self.speed || 1)
      // Knuckle-walking forearms are longer and thicker than the hind legs.
      const shoulder = add(chest, [s * 2.35, .35, .2])
      let fist = [s * 3.5, .95 + Math.max(0, Math.cos(phase + Math.PI)) * 1.6 * walk, 2.4 + Math.sin(phase + Math.PI) * 1.8 * step]
      if (stomp || slam) fist = [s * mix(3.5, 2.2, stomp), Math.max(.95, fist[1] + stomp * 9 - slam * 9), fist[2] + stomp * 1.4 + slam * 2.6]
      if (swipe && s === self.side) {
        const arc = smooth(Math.min(1, t / ATTACKS.swipe.hit))
        const sweep = [s * mix(5.8, -2.8, arc), mix(9.5, 4.2, arc), mix(1.2, 6.2, Math.sin(arc * 2.4))]
        fist = fist.map((v, i) => mix(v, sweep[i], swipe))
      }
      if (roar) fist = fist.map((v, i) => mix(v, [s * 5.2, 5.4, 2.6][i], roar))
      const elbow = joint(shoulder, fist, 3.5, 3.6, [s * 1, .35, -.5])
      bone(chest, shoulder, 1.6, 1.45, ROCK, .8)
      bone(shoulder, elbow, 1.35, .9, ROCK, .35)
      bone(elbow, fist, .85, 1.2, ROCK, .45)
      bone(elbow, add(elbow, [s * 1.1, 1.3, -1.1]), .42, .02, CRYSTAL, .08)
      for (let k = -1; k <= 1; k++) {
        const root = add(fist, [k * .65, -.2, .8])
        bone(root, add(root, [k * .15, -.55, .95]), .34, .05, CRYSTAL, .08)
      }

      const hip = add(hips, [s * 1.45, -.1, 0])
      const foot = [s * 2.35, .75 + Math.max(0, Math.cos(phase)) * 1.25 * walk, -1.7 + Math.sin(phase) * 1.7 * step]
      const knee = joint(hip, foot, 2.5, 2.7, [s * .25, 0, 1])
      bone(hip, knee, 1.4, .8, ROCK, .5)
      bone(knee, foot, .82, .68, ROCK, .35)
      bone(foot, add(foot, [s * .15, -.15, 1.25]), .8, .52, ROCK, .35)
    }

    let from = add(hips, [0, -.1, -.7])
    let yaw = Math.PI
    for (const link of tail) {
      const sway = Math.sin(self.time * 1.6 - link.i * .55) * .09 + Math.sin(self.stride - link.i * .6) * .12 * walk
      const whip = self.attack === 'tail' ? Math.sin((smooth(Math.min(1, t * 1.15)) * 2 - .5) * Math.PI) * lash * (.34 + link.i * .025) : 0
      const goal = sway + whip - turning * .09
      link.velocity += ((goal - link.angle) * 160 - link.velocity * 18) * dt
      link.angle += link.velocity * dt
      yaw += link.angle
      const drop = Math.max(.75, hips[1] - (link.i + 1) * .68 + lash * link.i * .22)
      const to = [from[0] + Math.sin(yaw) * 1.35, drop, from[2] + Math.cos(yaw) * 1.35]
      bone(from, to, 1.25 - link.i * .12, 1.14 - link.i * .12, ROCK, .35)
      if (link.i % 2 === 0) bone(to, add(to, [0, 1.5 - link.i * .12, -.25]), .25, .02, CRYSTAL, .06)
      from = to
    }
    bone(from, add(from, [Math.sin(yaw), 0, Math.cos(yaw)], .35), .95, .95, CRYSTAL, .3)
  }

  pose(0)
  Object.assign(self, {bones, begin, update})
  // Copy descriptors so the follow camera samples the current pose every frame.
  return Object.defineProperties(self, Object.getOwnPropertyDescriptors({
    get count() { return count },
    get chest() { return toWorld([0, 6, 0]) },
    get mouth() { return toWorld([0, 6.9 + self.roar * 1.4, 6]) },
  }))
}
