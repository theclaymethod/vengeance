import { bandit } from './bandit.js'
import { DECK } from './cover.js'
const faces = bandit()
const delta = (a, b) => a.map((v, i) => v - b[i])
const add = (a, b, s) => a.map((v, i) => v + b[i] * s)
const dot = (a, b) => a.reduce((n, x, i) => n + x * b[i], 0)
const length = (a) => Math.hypot(...a)
const unit = (a) => {
  const n = length(a) || 1
  return a.map((x) => x / n)
}
const cross = ([a, b, c], [x, y, z]) => [
  b * z - c * y,
  c * x - a * z,
  a * y - b * x,
]
const origin = (s) => [s.x, s.y, s.z]
const level = (v) => unit([v[0], 0, v[2]])
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
export const FLARES = 6
const HUNTING = 1100,
  CLEAR = 0.25,
  REACTION = 2.4,
  AMBUSH = 7,
  MISSILE = 480
export function patrol(base, path) {
  return {
    base,
    targets: [0, -1, 1].map((side, i) => ({
      side,
      hp: 3,
      center: [
        path(base + 1710) + side * 114,
        520 + i * 24,
        base + 1890 + i * 65,
      ],
      p: [0, 0, 0],
      v: [0, 0, 85],
    })),
    shots: [],
    particles: [],
    lock: 0,
    target: null,
    cooldown: 0,
    guns: 0,
    burst: 0,
    flare: 0,
    flares: FLARES,
    hull: 1,
    kills: 0,
    grace: 5,
    reload: 0,
    ambush: 0,
    respite: 5,
    threat: null,
    shelter: null,
    scan: 0,
    soaked: 0,
    notice: null,
  }
}
function tell(c, text, seconds = 1.8) {
  c.notice = { text, left: seconds }
}
// A new leg moves the patrol ahead. Bandits already hunting stay in the fight.
export function relocate(s, base, path) {
  const c = s.combat,
    next = patrol(base, path)
  c.base = base
  if (!s.tour) {
    c.targets.forEach((b, i) => {
      if (!b.hunting) b.center = next.targets[i].center
    })
    return
  }
  Object.assign(c, { targets: next.targets, target: null, lock: 0 })
}
function puff(c, p, v, r, ttl, color, alpha) {
  c.particles.push({ p, v, r, ttl, life: ttl, color, alpha })
}
const smoke = [0.74, 0.81, 0.87],
  soot = [0.2, 0.19, 0.2],
  fire = [14, 3, 0.18]
export function trigger(s, key) {
  const c = s.combat
  if (!c || s.impact) return
  const p = origin(s)
  if (key === 'Space') c.burst = 0.19
  if (key === 'KeyM' && c.lock === 1 && c.cooldown <= 0) {
    c.shots.push({
      p: add(p, s.right, -4),
      v: add(add([0, 0, 0], s.direction, s.speed + 95), s.right, -26),
      target: c.target,
      life: 3,
    })
    c.cooldown = 0.75
  }
  if (key === 'KeyX' && c.flare <= 0 && c.flares > 0) {
    c.flare = 1.4
    if (!s.tour) c.flares--
    for (const side of [-1, 1])
      for (let i = 0; i < 5; i++)
        c.shots.push({
          p: add(p, s.right, side * 5),
          v: add(
            add([0, -9 - i * 6, 0], s.direction, s.speed * 0.93),
            s.right,
            side * (26 + i * 12),
          ),
          flare: true,
          life: 1.3,
        })
  }
}
function masked(a, b, ground) {
  const d = delta(b, a)
  for (let t = 0.05; t < 1; t += 0.05) {
    const q = add(a, d, t)
    if (q[1] < ground(q[0], q[2])) return true
  }
  return false
}
function steer(b, aim, speed, turn, dt) {
  const f = unit(b.v),
    side = unit(cross([0, 1, 0], f))
  let want = unit(delta(aim, b.p))
  if (dot(f, want) < -0.9) want = unit(add(want, side, 0.7))
  const angle = Math.acos(clamp(dot(f, want), -1, 1))
  const next = unit(add(f, delta(want, f), Math.min(1, (turn * dt) / (angle || 1))))
  const rate = dot(delta(next, f), side) / dt
  b.bank += (clamp(rate * -2, -1.5, 1.5) - b.bank) * (1 - Math.exp(-dt * 4))
  const pace = length(b.v) + (speed - length(b.v)) * (1 - Math.exp(-dt * 1.4))
  b.v = next.map((v) => v * pace)
  b.p = add(b.p, b.v, dt)
}
// The hunter works onto the jet's six. Once cloud hides the jet it overshoots
// above the deck on the jet's heading, which hands over the counterattack.
function pursue(s, b, dt, { ground, cover }) {
  const c = s.combat,
    p = origin(s),
    d = delta(p, b.p),
    range = length(d),
    f = unit(b.v)
  const through = cover.transmission(b.p, p, s.time, s.deck)
  const walled = range < 2500 && masked(b.p, p, ground)
  b.sees = !walled && through > CLEAR
  b.blind = b.sees ? 0 : b.blind + dt
  let aim, speed
  if (c.ambush > 0) {
    b.heading = unit(add(b.heading, level(s.direction), dt * 0.9))
    const ahead = dot(delta(b.p, p), b.heading)
    speed = s.speed + clamp((420 - ahead) * 0.6, -50, 170)
    aim = add(p, b.heading, ahead + 320)
    aim[1] = DECK.ceiling + 92 + 14 * Math.sin(s.time * 0.9)
    b.track = 0
  } else {
    b.heading = level(s.direction)
    const astern = dot(unit(d), s.direction) > 0.2
    // Trail far enough back that a launch always leaves time to react.
    const trail = clamp((MISSILE - s.speed) * (REACTION + 0.5), 320, 850)
    speed = astern ? s.speed + clamp((range - trail) * 0.4, -70, 190) : 260
    aim = add(p, [0, 1, 0], range < 180 ? 70 : 28)
    const aligned =
      b.sees && range < HUNTING && dot(unit(d), f) > 0.82 && c.grace <= 0
    if (!b.sees && b.blind > 0.55 && b.peak > 0.3 && !walled && s.wet > 0.18)
      evade(s, 'They lost you')
    b.track = clamp(b.track + dt * (aligned ? 1 / 2.8 : -1 / 1.3), 0, 1)
    b.peak = b.track && Math.max(b.peak, b.track)
    const arrival = range / Math.max(60, MISSILE - dot(unit(d), s.direction) * s.speed)
    if (b.track === 1 && c.reload <= 0 && range > 260 && arrival > REACTION) {
      c.reload = 8
      b.track = 0
      c.shots.push({
        p: add(b.p, [0, -1, 0], 3),
        v: f.map((v) => v * (length(b.v) + 60)),
        hostile: true,
        guided: true,
        blind: 0,
        arrival,
        life: 7,
      })
    }
  }
  const floor =
    Math.max(ground(b.p[0], b.p[2]), ground(b.p[0] + f[0] * 110, b.p[2] + f[2] * 110)) + 50
  aim[1] = Math.max(aim[1], floor)
  steer(b, aim, speed, 0.85, dt)
  b.p[1] += Math.max(0, floor - b.p[1]) * (1 - Math.exp(-dt * 3))
}
function evade(s, text) {
  s.combat.ambush = AMBUSH
  tell(s.combat, text)
}
// Returns false once the missile is spent.
function home(s, a, dt, { ground, cover }) {
  const c = s.combat,
    p = origin(s),
    velocity = s.direction.map((v) => v * s.speed)
  if (a.guided) {
    const d = delta(p, a.p)
    a.arrival = length(d) / Math.max(60, dot(delta(a.v, velocity), unit(d)))
    if (!a.decoy && a.arrival < REACTION) {
      a.decoy = c.shots.find((f) => f.flare && f.life > 0)
      if (a.decoy) tell(c, 'Flares worked')
    }
    const fogged = cover.transmission(a.p, p, s.time, s.deck) < CLEAR
    a.blind = fogged || masked(a.p, p, ground) ? a.blind + dt : 0
    if (a.decoy ? a.decoy.life <= 0 : a.blind > 0.35) {
      a.guided = false
      a.life = Math.min(a.life, 1.3)
      if (!a.decoy && fogged) evade(s, 'Missile lost you')
    } else {
      const aim = a.decoy
        ? a.decoy.p
        : add(p, velocity, Math.min(a.arrival, 1.2))
      const pace = Math.min(MISSILE, length(a.v) + 170 * dt),
        f = unit(a.v),
        want = unit(delta(aim, a.p)),
        angle = Math.acos(clamp(dot(f, want), -1, 1))
      a.v = unit(
        add(f, delta(want, f), Math.min(1, (1.25 * dt) / (angle || 1))),
      ).map((v) => v * pace)
    }
  }
  const old = a.p
  a.p = add(old, a.v, dt)
  for (let j = 0; j < 3; j++)
    puff(c, add(old, a.v, (dt * j) / 3), [1, 2, 0], 3.4, 1.1, soot, 0.8)
  const line = delta(a.p, old),
    t = clamp(dot(delta(p, old), line) / (dot(line, line) || 1), 0, 1)
  if (a.guided && !a.decoy && length(delta(p, add(old, line, t))) < 11) {
    c.hull = Math.max(0, c.hull - 0.34)
    c.struck = 1
    blast(c, p, 44)
    if (!s.still) s.rollRate += 1.5
    if (c.hull) tell(c, 'Hit · Hull damaged', 2.4)
    else s.impact = s.downed = true
    return false
  }
  if (a.decoy && length(delta(a.decoy.p, a.p)) < 14) {
    blast(c, a.p, 30)
    return false
  }
  return a.life > 0 && a.p[1] > ground(a.p[0], a.p[2])
}
function blast(c, p, count) {
  for (let i = 0; i < count; i++) {
    const v = [Math.sin(i * 73), Math.cos(i * 47), Math.sin(i * 17)].map(
      (x) => x * (15 + (i % 35)),
    )
    puff(
      c,
      p,
      v,
      i % 3 ? 8 : 17,
      i % 3 ? 0.25 + (i % 9) * 0.055 : 1.25,
      i % 3 ? fire : [0.092, 0.08, 0.07],
      0.94,
    )
  }
}
// Best real vapour ahead within a comfortable turn and climb.
function findShelter(s, { ground, cover }) {
  const p = origin(s),
    yaw = Math.atan2(s.direction[0], s.direction[2])
  const score = (q) => {
    const d = delta(q, p),
      range = length(d),
      turn = Math.atan2(d[0], d[2]) - yaw
    return (
      cover.immersion(q, s.time, s.deck) -
      Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 0.28 -
      range / 2600 -
      (Math.abs(d[1]) / range) * 0.3
    )
  }
  // Keep the current choice unless another is clearly better.
  const held = s.combat.shelter
  let best = 0.16,
    found = null
  if (held && dot(delta(held.p, p), s.direction) > 90 && score(held.p) > 0.1) {
    found = { p: held.p, range: length(delta(held.p, p)) }
    best = score(held.p) + 0.25
  }
  for (const range of [170, 290, 430, 600, 800])
    for (const turn of [-0.7, -0.38, -0.14, 0.14, 0.38, 0.7])
      for (const y of [248, 280]) {
        const q = [
          p[0] + Math.sin(yaw + turn) * range,
          y,
          p[2] + Math.cos(yaw + turn) * range,
        ]
        if (ground(q[0], q[2]) + 30 > y) continue
        const value = score(q)
        if (value <= best) continue
        best = value
        found = { p: q, range: length(delta(q, p)) }
      }
  return found
}
// A fast exit through a cloud surface throws vapour and primes the seeker.
function punch(s, dt) {
  const c = s.combat
  c.soaked = s.wet > 0.16 ? 1.3 : c.soaked - dt
  const above = s.y > DECK.ceiling - 22
  const climb = s.direction[1] * s.speed
  if (above !== c.above && c.soaked > 0 && Math.abs(climb) > 16) {
    const p = origin(s)
    for (let i = 0; i < 46; i++) {
      const a = i * 2.39996,
        r = 9 + (i % 7) * 3
      puff(
        c,
        add(add(p, [Math.cos(a) * r, (i % 5) * -3, Math.sin(a) * r], 1), s.direction, 26),
        [Math.cos(a) * 15, climb * 0.35, Math.sin(a) * 15],
        7 + (i % 4) * 3,
        1.5,
        [0.95, 0.96, 1],
        0.3,
      )
    }
    c.soaked = 0
    c.punched = 1
    if (above && c.ambush > 0) {
      c.ambush = AMBUSH
      tell(c, 'Cloud punch · Strike now', 2.2)
    }
  }
  c.above = above
}
function pursuit(s, dt, world) {
  const c = s.combat
  c.grace = s.tour ? 5 : c.grace - dt
  c.reload -= dt
  c.struck = Math.max(0, (c.struck ?? 0) - dt * 1.8)
  c.punched = Math.max(0, (c.punched ?? 0) - dt * 1.4)
  if (c.notice && (c.notice.left -= dt) <= 0) c.notice = null
  if (s.tour) return
  if (!c.briefed) {
    c.briefed = true
    tell(c, 'Bandits above the cloud deck', 3.5)
  }
  punch(s, dt)
  if (c.ambush > 0) c.ambush -= dt * (s.wet > 0.16 ? 0.35 : 1)
  const alive = c.targets.filter((b) => b.hp)
  if (!alive.length) {
    if (c.respite === 5) tell(c, 'Sky clear · Rearmed', 3)
    c.respite -= dt
    if (c.respite <= 0) {
      const next = patrol(
        Math.floor((s.z + 600) / world.period) * world.period,
        world.path,
      )
      Object.assign(c, {
        targets: next.targets,
        flares: FLARES,
        hull: 1,
        ambush: 0,
        respite: 5,
        grace: 4,
      })
    }
  } else if (!alive.some((b) => b.hunting) && c.grace < 3) {
    const p = origin(s)
    const b = alive
      .filter((b) => length(b.p))
      .sort((m, n) => length(delta(m.p, p)) - length(delta(n.p, p)))[0]
    if (b)
      Object.assign(b, {
        hunting: true,
        track: 0,
        peak: 0,
        blind: 0,
        bank: 0,
        heading: level(s.direction),
      })
  }
  for (const b of alive) if (b.hunting) pursue(s, b, dt, world)
  const hunter = alive.find((b) => b.hunting)
  c.threat = hunter ?? null
  c.scan -= dt
  if (c.scan <= 0) {
    c.scan = 0.25
    c.shelter = hunter && c.ambush <= 0 ? findShelter(s, world) : null
  }
}
export function inbound(c) {
  return c.shots
    .filter((a) => a.hostile && a.guided && !a.decoy)
    .sort((a, b) => a.arrival - b.arrival)[0]
}
// Direction to the nearest cover as it appears from the cockpit.
function toward(s) {
  const shelter = s.combat.shelter
  if (!shelter) return ''
  const d = unit(delta(shelter.p, origin(s))),
    across = dot(d, unit(cross([0, 1, 0], level(s.direction)))),
    rise = d[1] - s.direction[1]
  if (Math.hypot(across, rise) < 0.12) return ' ahead'
  const octant = Math.round(Math.atan2(rise, across) / (Math.PI / 4)) & 7
  return ' ' + '→↗↑↖←↙↓↘'[octant]
}
// The one line that matters most right now.
export function alarm(s, flareKey) {
  const c = s.combat,
    missile = inbound(c)
  if (missile)
    return missile.arrival < REACTION && c.flares
      ? 'Missile · Flares now' + flareKey
      : 'Missile · Get into cloud' + toward(s)
  if (c.notice) return c.notice.text
  if (s.tour) return ''
  if (c.ambush > 0)
    return s.y < DECK.ceiling
      ? 'Ambush · Punch up through the cloud'
      : 'Ambush · Strike now'
  if (c.threat?.track > 0.12)
    return s.wet > 0.2
      ? 'Hiding · Stay in cloud'
      : 'Bandit locking · Get into cloud' + toward(s)
  return ''
}
export function fight(s, dt, firing, world) {
  const { ground, cover } = world
  const c = s.combat,
    p = origin(s)
  c.cooldown -= dt
  c.flare -= dt
  c.guns -= dt
  pursuit(s, dt, world)
  if (s.impact) return
  const striking = c.ambush > 0
  let best = striking ? 0.72 : 0.86,
    target = null
  for (const b of c.targets) {
    if (!b.hp) continue
    if (!b.hunting) {
      const phase = (s.time - 5) * 0.44 + b.side * 0.4
      // Racetrack patrol, with a vertical weave on each turn.
      b.p = add(
        b.center,
        [
          110 * (1 - Math.cos(phase)),
          25 * Math.sin(phase * 2),
          195 * Math.sin(phase),
        ],
        1,
      )
      b.v = [
        48.4 * Math.sin(phase),
        22 * Math.cos(phase * 2),
        85.8 * Math.cos(phase),
      ]
    }
    const d = delta(b.p, p),
      score = dot(unit(d), s.direction) + (b === c.target ? 0.075 : 0)
    if (length(d) > (striking ? 1500 : 1050) || score <= best) continue
    if (masked(p, b.p, ground)) continue
    if (!s.tour && cover.transmission(p, b.p, s.time, s.deck) < CLEAR) continue
    best = score
    target = b
  }
  c.lock = target && target === c.target ? Math.min(1, c.lock + dt / (striking ? 0.22 : 0.52)) : 0
  c.target = target
  c.burst = firing ? Math.max(0.05, c.burst - dt) : c.burst - dt
  if (c.burst > 0 && c.guns <= 0) {
    c.guns = 0.04
    const start = add(p, s.right, 1.7)
    let aim = s.direction
    if (target) {
      const d = delta(target.p, start)
      if (dot(unit(d), aim) > 0.985)
        aim = unit(add(d, target.v, length(d) / 1150))
    }
    c.shots.push({ p: start, v: add([0, 0, 0], aim, 1220), life: 0.9 })
  }
  c.particles = c.particles.filter((a) => {
    a.p = add(a.p, a.v, dt)
    return (a.life -= dt) > 0
  })
  c.shots = c.shots.filter((a) => {
    if (a.hostile) return (a.life -= dt) > 0 && home(s, a, dt, world)
    const old = a.p
    if (a.target?.hp) {
      const d = delta(a.target.p, old)
      const aim = unit(add(d, a.target.v, length(d) / 850))
      a.v = add(
        a.v,
        delta(add([0, 0, 0], aim, 950), a.v),
        1 - Math.exp(-dt * 12),
      )
      a.v = add([0, 0, 0], unit(a.v), Math.min(950, length(a.v)))
    }
    a.p = add(old, a.v, dt)
    if (a.flare) {
      a.v[1] -= dt * 27
      puff(c, a.p, [0, 3, 0], 1, 0.5, smoke, 0.55)
    } else {
      if (a.target)
        for (let j = 0; j < 5; j++)
          puff(
            c,
            add(old, a.v, (dt * j) / 5),
            [3, 4, 0],
            4.5,
            0.85,
            smoke,
            0.84,
          )
      const line = delta(a.p, old)
      for (const b of c.targets) {
        if (!b.hp) continue
        const t = Math.min(
          1,
          Math.max(0, dot(delta(b.p, old), line) / (dot(line, line) || 1)),
        )
        if (length(delta(b.p, add(old, line, t))) > 9) continue
        b.hp = Math.max(0, b.hp - (a.target ? 3 : 1))
        if (!b.hp) {
          c.kills++
          if (b.hunting) {
            c.grace = 5
            if (striking) tell(c, 'Ambush kill')
            c.ambush = 0
          }
          if (c.target === b) {
            c.lock = 0
            c.target = null
          }
        }
        if (b.hp) {
          for (let i = 0; i < 9; i++) {
            const v = [Math.sin(i * 73), Math.cos(i * 47), Math.sin(i * 17)]
            puff(c, b.p, v.map((x) => x * (15 + i)), 2, 0.25 + i * 0.055, fire, 0.94)
          }
        } else blast(c, b.p, 90)
        return false
      }
    }
    return (a.life -= dt) > 0 && a.p[1] > ground(a.p[0], a.p[2])
  })
}
// Geometry and soft particles share the terrain depth buffer before cloud compositing.
export function geometry(c, V, data) {
  let n = 0
  const vertex = (p, color, x = 0, y = 0, alpha = 1) => {
    if (n + 9 > data.length) return
    data.set([...p, ...color, x, y, alpha], n)
    n += 9
  }
  for (const b of c.targets) {
    if (!b.hp) continue
    const f = unit(b.v),
      r = unit(cross([0, 1, 0], f)),
      u = cross(f, r)
    const bank = b.v[0] * 0.012
    for (const face of faces)
      for (const [x, y, z] of face.points)
        vertex(
          add(add(add(b.p, r, x - y * bank), u, y + x * bank), f, z),
          face.color,
        )
  }
  const solid = n / 9
  const sprite = (p, r, color, alpha, axis = V.up) => {
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ])
      vertex(add(add(p, V.right, x * r), axis, y * r), color, x, y, alpha)
  }
  for (const a of c.particles)
    sprite(
      a.p,
      a.r * (1.7 - a.life / a.ttl),
      a.color,
      (a.alpha * a.life) / a.ttl,
    )
  for (const a of c.shots) {
    const size = a.flare ? 0.42 : a.target || a.hostile ? 1.15 : 0.55
    sprite(a.p, size, [24, 9, 1], 1, add(V.up, unit(a.v), a.flare ? 5 : 18))
    sprite(a.p, size * 2, fire, 0.85)
  }
  return [solid, n / 9 - solid]
}
