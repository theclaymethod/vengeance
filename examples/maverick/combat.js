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
export const CHAFF = 6
// Each seeker colour-codes its missile and is fooled by exactly one decoy.
export const SEEKERS = {
  heat: {
    name: 'Heat',
    decoy: 'flare',
    stock: 'flares',
    wait: 'flare',
    call: 'Flares',
    smoke: [0.86, 0.79, 0.72],
    glow: [18, 4.5, 0.4],
  },
  radar: {
    name: 'Radar',
    decoy: 'chaff',
    stock: 'chaff',
    wait: 'chaffCooldown',
    call: 'Chaff',
    smoke: [0.7, 0.8, 0.95],
    glow: [1.6, 6, 18],
  },
}
const DECOY_LIFE = 1.6,
  DECOY_WAIT = 1.4,
  FOIL = 170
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
    chunks: [],
    blasts: [],
    lock: 0,
    target: null,
    cooldown: 0,
    guns: 0,
    burst: 0,
    flare: 0,
    flares: FLARES,
    chaffCooldown: 0,
    chaff: CHAFF,
    seeker: 'heat',
    fooled: 0,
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
function tell(c, text, seconds = 1.8, urgent = false) {
  c.notice = { text, left: seconds, urgent }
}
function aheadTargets(s, ground) {
  const fwd = level(s.direction)
  const right = unit(cross([0, 1, 0], fwd))
  return [0, -1, 1].map((side, i) => {
    const px = s.x + fwd[0] * (1450 + i * 65) + right[0] * side * 114
    const pz = s.z + fwd[2] * (1450 + i * 65) + right[2] * side * 114
    const py = Math.max(520 + i * 24, (ground ? ground(px, pz) : 0) + 160)
    return {
      side,
      hp: 3,
      center: [px, py, pz],
      p: [0, 0, 0],
      v: [fwd[0] * 85, 0, fwd[2] * 85],
    }
  })
}
// A new leg moves the patrol ahead. Bandits already hunting stay in the fight.
export function relocate(s, base, path, ground) {
  const c = s.combat,
    offCanyon = !s.tour && (Math.abs(s.x - path(s.z)) > 700 || s.direction[2] < -0.2),
    nextTargets = offCanyon ? aheadTargets(s, ground) : patrol(base, path).targets
  c.base = base
  if (!s.tour) {
    c.targets.forEach((b, i) => {
      if (!b.hunting) b.center = nextTargets[i].center
    })
    return
  }
  Object.assign(c, { targets: nextTargets, target: null, lock: 0 })
}
function puff(c, p, v, r, ttl, color, alpha, drag = 0) {
  c.particles.push({ p, v, r, ttl, life: ttl, color, alpha, drag })
}
// Smoke laid at even spacing, so a trail is equally dense at any frame rate.
function trail(c, a, old, spacing, drift, ...look) {
  const line = delta(a.p, old),
    span = length(line)
  let at = a.carry ?? 0
  for (; at < span; at += spacing)
    puff(c, add(old, line, at / span), [...drift], ...look)
  a.carry = at - span
}
const smoke = [0.74, 0.81, 0.87],
  ASH = [0.6, 0.6, 0.64],
  fire = [14, 3, 0.18],
  SOOT = [0.075, 0.066, 0.06],
  DUST = [0.42, 0.31, 0.22],
  STEEL = [0.085, 0.09, 0.1],
  SPLINTER = [0.05, 0.085, 0.12]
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
    c.flare = DECOY_WAIT
    warnMismatch(c, 'heat')
    if (!s.tour) c.flares--
    for (const side of [-1, 1])
      for (let i = 0; i < 5; i++)
        c.shots.push({
          p: add(p, s.right, side * 5),
          v: add(
            add([0, 9 - i * 9, 0], s.direction, s.speed * 1.28),
            s.right,
            side * (8 + i * 15),
          ),
          flare: true,
          life: DECOY_LIFE,
        })
  }
  if (key === 'KeyZ' && c.chaffCooldown <= 0 && c.chaff > 0) {
    c.chaffCooldown = DECOY_WAIT
    warnMismatch(c, 'radar')
    if (!s.tour) c.chaff--
    for (const side of [-1, 1]) {
      const at = add(add(p, s.right, side * 5), s.direction, -3),
        v = add(
          add([0, 5, 0], s.direction, s.speed * 1.12),
          s.right,
          side * 24,
        )
      c.shots.push({ p: at, v, chaff: true, life: DECOY_LIFE })
      scatter(c, at, v, s.still)
    }
  }
}
// A burst of tumbling foil. Reduced motion slows the tumble to avoid flicker.
function scatter(c, p, v, still) {
  for (let i = 0; i < FOIL; i++) {
    const y = 1 - (2 * i + 1) / FOIL,
      around = i * 2.39996,
      flat = Math.sqrt(1 - y * y),
      push = 12 + ((i * 7) % 23) * 1.7
    c.particles.push({
      p,
      v: add(v, [Math.cos(around) * flat, y, Math.sin(around) * flat], push),
      r: 0.045 + (i % 4) * 0.015,
      ttl: 1.5 + (i % 9) * 0.1,
      life: 1.5 + (i % 9) * 0.1,
      drag: 0.5,
      foil: i * 1.7,
      tumble: (still ? 0.8 : 7) + (i % 5),
    })
  }
}
function warnMismatch(c, seeker) {
  const missile = inbound(c)
  if (!missile || missile.seeker === seeker) return
  const needed = SEEKERS[missile.seeker]
  tell(c, `${needed.name} missile · Use ${needed.call.toLowerCase()}`, 1, true)
}
function decoyFor(c, seeker) {
  const { decoy } = SEEKERS[seeker]
  return c.shots.find((a) => a[decoy] && a.life > 0)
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
    if (b.track > 0 && decoyFor(c, c.seeker)) {
      if (b.track > 0.12 && !inbound(c)) {
        tell(c, `${SEEKERS[c.seeker].name} lock broken`)
        c.fooled = 1
      }
      b.track = 0
    } else b.track = clamp(b.track + dt * (aligned ? 1 / 2.8 : -1 / 1.3), 0, 1)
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
        seeker: c.seeker,
        blind: 0,
        arrival,
        life: 7,
      })
      c.seeker = c.seeker === 'heat' ? 'radar' : 'heat'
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
      a.decoy = decoyFor(c, a.seeker)
      if (a.decoy) {
        tell(c, SEEKERS[a.seeker].call + ' worked')
        c.fooled = 1
        a.side = Math.sign(dot(delta(a.decoy.p, p), s.right)) || 1
      }
    }
    const fogged = cover.transmission(a.p, p, s.time, s.deck) < CLEAR
    a.blind = fogged || masked(a.p, p, ground) ? a.blind + dt : 0
    if (a.decoy ? a.arrival < 0.2 : a.blind > 0.35) {
      a.guided = false
      a.life = Math.min(a.life, a.decoy ? 0.95 : 1.3)
      if (!a.decoy && fogged) evade(s, 'Missile lost you')
    } else {
      // A fooled missile streaks past a wingtip and bursts ahead, where the
      // player can see that the decoy worked.
      const intercept = add(p, velocity, Math.min(a.arrival, 1.2))
      const aim = a.decoy
        ? add(add(intercept, s.right, a.side * 15), [0, 1, 0], 6)
        : intercept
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
  trail(c, a, old, 4, [1, 2, 0], 3, 2.8, SEEKERS[a.seeker].smoke, 0.8)
  const line = delta(a.p, old),
    t = clamp(dot(delta(p, old), line) / (dot(line, line) || 1), 0, 1)
  if (a.guided && !a.decoy && length(delta(p, add(old, line, t))) < 11) {
    c.hull = Math.max(0, c.hull - 0.34)
    c.struck = 1
    const lethal = c.hull < 0.01
    // The warhead goes off on the side it came from, clear of the canopy.
    explode(s, add(p, unit(a.v), -6), {
      r: lethal ? 9 : 3.7,
      v: velocity.map((v) => v * (lethal ? 0.5 : 1)),
      drag: lethal ? 1.1 : 0.35,
      life: lethal ? 2 : 1.5,
      chunks: lethal ? 0 : 9,
      sparks: 90,
      jolt: lethal ? 0 : 1,
    })
    if (!s.still) s.rollRate += 1.5
    if (!lethal) tell(c, 'Hit · Hull damaged', 2.4)
    else {
      c.hull = 0
      s.impact = true
      s.cause = 'Shot down'
    }
    return false
  }
  const flying = a.life > 0 && a.p[1] > ground(a.p[0], a.p[2])
  if (!flying && a.decoy)
    explode(s, a.p, { r: 9, v: a.v.map((v) => v * 0.5), life: 4, chunks: 8, sparks: 80 })
  else if (!flying && a.life > 0)
    explode(s, a.p, { r: 11, life: 5, chunks: 10, sparks: 80, lift: 3 })
  return flying
}
export const BLASTS = 6
export const POCKETS = 16
const BLAST_FLOATS = 20
const chance = (n) => {
  const x = Math.sin(n * 127.1) * 43758.5453
  return x - Math.floor(x)
}
// A detonation is a handful of fuel pockets, not one sphere. Most light at once,
// three cook off late, and the last four smoulder low and hold the smoke together.
function ignite(seed, normal, push) {
  return Array.from({ length: POCKETS }, (_, i) => {
    const h = (k) => chance(seed + i * 3.17 + k * 0.73),
      late = i >= 9 && i < 12,
      low = i >= 12,
      y = 1 - (2 * ((i * 7) % POCKETS) + 1) / POCKETS,
      flat = Math.sqrt(1 - y * y),
      turn = i * 2.39996 + h(0)
    let out = [Math.cos(turn) * flat, y, Math.sin(turn) * flat]
    if (normal) out = unit(add(out, normal, Math.max(0, -dot(out, normal)) * 2 + (low ? 0 : 0.35)))
    return {
      out,
      push: push.map((v) => v * (low ? 0.25 : 0.35 + 0.95 * h(1))),
      delay: late ? 0.2 + 0.4 * h(2) : low ? 0.04 : 0.13 * h(2) * h(3),
      reach: i === 0 ? 0.1 : low ? 0.5 + 0.35 * h(4) : late ? 0.75 + 0.45 * h(4) : 0.4 + 0.62 * h(4),
      size: low ? 0.3 + 0.16 * h(5) : late ? 0.26 + 0.12 * h(5) : 0.27 + 0.27 * h(5),
      lift: low ? 0.12 + 0.25 * h(6) : 0.65 + 0.75 * h(6),
      lag: low ? 0.5 + 0.4 * h(7) : 0.5 * h(7) * h(8),
      cooling: low ? 2.6 : late ? 1.1 : 0.6 + 0.9 * h(9),
      peak: low ? 1700 : late ? 2450 : 1900 + 380 * h(10),
    }
  })
}
// Where each pocket is now: thrown out hard, stopped by drag, then lifted by its own heat.
function pocket(a, b, trail) {
  const t = b.age - a.delay
  if (t <= 0) return null
  const open = 1 - Math.exp(-t * 7.5),
    rise = a.lift * ((0.34 * t * t) / (0.5 + t)),
    spread = a.reach * (open + 0.07 * t)
  let p = add(b.p, a.out, spread * b.r)
  p = add(p, a.push, (1 - Math.exp(-t * 2.2)) / 2.2)
  p = add(p, trail, a.lag)
  p[1] += rise * b.r
  return {
    p,
    r: b.r * a.size * (0.25 + 0.75 * (1 - Math.exp(-t * 11)) + 0.3 * (1 - Math.exp(-t * 0.8)) + 0.03 * t),
    kelvin: 640 + ((a.peak - 640) * Math.exp(-t * a.cooling) + (b.still ? 0 : 950) * Math.exp(-t * 16)) * (b.still ? 0.86 : 1),
    t,
  }
}
// Display colour of a glowing body. incandescence in common.wgsl is the same curve.
const glowing = (kelvin) => {
  const radiance = 2.5 * Math.exp(23587 * 0.42 * (1 / 1800 - 1 / kelvin))
  return [[23587, 1, 1], [26160, 1.678, 1.6], [30942, 3.885, 1.3]].map(
    ([c, k, power]) => radiance * (k * Math.exp((23587 - c) / kelvin)) ** power,
  )
}
// Fireball, pressure wave, burning wreckage and sparks. The volume itself is
// marched in blast.wgsl. `normal` throws everything off a slope.
export function explode(
  s,
  p,
  { r, v = [0, 0, 0], life = 3, chunks = 0, sparks = 0, normal, lift = 0, drag = 1.1, paint = STEEL, jolt = 0, wreck = false, push = [0, 0, 0] },
) {
  const c = s.combat,
    size = r / 20
  c.blasts.push({
    p: add(p, normal ?? [0, 1, 0], lift),
    v,
    r,
    age: 0,
    life,
    seed: (c.serial = (c.serial ?? 0) + 1) * 13.7,
    still: s.still,
    drag,
    wreck,
    from: p,
    pockets: ignite(c.serial * 13.7, normal, push),
  })
  if (c.blasts.length > BLASTS) c.blasts.shift()
  if (!s.still) {
    s.shake = Math.max(s.shake, clamp((r * 1.3) / Math.max(20, length(delta(p, origin(s)))), 0, 1))
    s.hitch = Math.max(s.hitch, jolt)
  }
  const spray = (i, count) => {
    const y = 1 - (2 * i + 1) / count,
      flat = Math.sqrt(1 - y * y),
      out = [Math.cos(i * 2.39996) * flat, y, Math.sin(i * 2.39996) * flat]
    return normal ? unit(add(out, normal, Math.max(0, -dot(out, normal)) * 2 + 0.25)) : out
  }
  for (let i = 0; i < chunks; i++) {
    const out = spray(i, chunks)
    c.chunks.push({
      p: add(p, out, 2),
      v: add(add(v, push, 0.5), out, (30 + ((i * 17) % 53)) * (0.55 + 0.45 * size)),
      size: (0.13 + ((i * 7) % 10) ** 2 * 0.0075) * (0.6 + 0.5 * size),
      seed: i * 2.31,
      spin: (s.still ? 1.5 : 5) + (i % 7),
      smoky: i % 5 === 0,
      paint,
      kelvin: 1500 + ((i * 37) % 11) * 60,
      age: 0,
      life: 2.4 + (i % 5) * 0.5,
    })
  }
  for (let i = 0; i < sparks; i++) {
    const ttl = 0.45 + ((i * 11) % 13) ** 2 * 0.011
    c.particles.push({
      p,
      v: add(add(v, push, 0.4), spray(i, sparks), (34 + ((i * 29) % 97) * 1.1) * (0.5 + 0.5 * size)),
      r: 0.035 + ((i * 5) % 7) * 0.008 * (0.5 + size),
      ttl,
      life: ttl,
      drag: 0.9 + (i % 5) * 0.35,
      kelvin: 2500 - ((i * 13) % 7) * 90,
      spark: true,
    })
  }
  if (!normal) return
  const along = unit(cross(normal, [0.31, 0.2, 0.93])),
    across = cross(normal, along)
  for (let i = 0; i < 34; i++) {
    const turn = i * 2.39996,
      out = add(along.map((x) => x * Math.cos(turn)), across, Math.sin(turn))
    puff(
      c,
      add(add(p, out, 4), normal, 1.5),
      add(out.map((x) => x * (34 + (i % 6) * 7)), normal, 3 + (i % 4) * 2),
      4 + (i % 4),
      1.5 + (i % 5) * 0.25,
      DUST,
      0.5,
      1.9,
    )
  }
}
function shatter(s, b) {
  explode(s, b.p, {
    r: 17,
    v: b.v.map((v) => v * 0.45),
    life: 8,
    chunks: 30,
    sparks: 190,
    paint: SPLINTER,
  })
}
// Everything that keeps moving after the jet is gone.
export function settle(c, dt, ground) {
  for (const b of c.blasts) {
    b.age += dt
    b.v = b.v.map((v) => v * Math.exp(-dt * b.drag))
    b.p = add(b.p, b.v, dt)
  }
  c.blasts = c.blasts.filter((b) => b.age < b.life)
  c.chunks = c.chunks.filter((a) => {
    const old = a.p
    a.age += dt
    a.v = a.v.map((v) => v * Math.exp(-dt * 0.55))
    a.v[1] -= dt * 19
    a.p = add(old, a.v, dt)
    const floor = ground(a.p[0], a.p[2])
    if (a.p[1] < floor) {
      a.p[1] = floor
      a.v = [a.v[0] * 0.55, Math.abs(a.v[1]) * 0.3, a.v[2] * 0.55]
      a.spin *= 0.6
    }
    if (a.smoky && a.life > 0.5) {
      const from = c.particles.length,
        width = 0.2 + a.size * 0.9
      trail(c, a, old, width * 0.6, [0, 2.2, 0], width, 1.3, SOOT, 0.8 * Math.min(1, a.life))
      for (const q of c.particles.slice(from)) {
        const n = (c.soot = ((c.soot ?? 0) + 1) % 997),
          stray = [0, 1, 2].map((k) => (chance(n + k * 0.31) - 0.5) * width * 1.3)
        Object.assign(q, {
          p: add(q.p, stray, 1),
          v: add(q.v, stray, 1.6),
          r: width * (0.55 + 0.9 * chance(n + 0.77)),
          kelvin: a.kelvin * (0.82 + 0.3 * chance(n + 0.53)) * Math.exp(-a.age * 0.5),
          ball: 1 + (n % 23),
        })
      }
    }
    return (a.life -= dt) > 0
  })
  c.particles = c.particles.filter((a) => {
    if (a.drag) a.v = a.v.map((v) => v * Math.exp(-dt * a.drag))
    if (a.spark) a.v[1] -= dt * 24
    a.p = add(a.p, a.v, dt)
    return (a.life -= dt) > 0
  })
}
// Packs the live fireballs for the shaders, far to near. Returns how many there are.
export function fireballs(c, V, out, pockets, sightline) {
  out.fill(0)
  pockets.fill(0)
  const range = (b) => length(delta(b.p, V.position))
  const live = [...c.blasts].sort((a, b) => range(b) - range(a))
  live.forEach((b, i) => {
    const t = b.age,
      far = range(b),
      // Smoke thins out as the jet flies through it.
      clear = b.wreck ? 1 : clamp((far / b.r - 1.1) / 1.8, 0, 1),
      fade = clamp((b.life - t) / (b.life * 0.4), 0, 1),
      dissolve = clamp((t / Math.min(b.life, 6.0) - 0.16) / 0.84, 0, 1),
      calm = b.still ? 0 : 1,
      wave = clamp(1 - t / 0.6, 0, 1)
    let trail = delta(b.from, b.p)
    const stretch = length(trail)
    if (stretch > b.r * 3) trail = trail.map((x) => (x * b.r * 3) / stretch)
    let core = [0, 0, 0],
      weight = 0
    b.pockets.forEach((a, k) => {
      const q = pocket(a, b, trail)
      if (!q) return
      pockets.set([...q.p, q.r, q.kelvin, q.t, 0, 0], (i * POCKETS + k) * 8)
      const w = q.r * q.r * Math.exp(-9900 / q.kelvin) + 1e-9
      core = add(core, q.p, w)
      weight += w
    })
    core = weight ? core.map((x) => x / weight) : b.p
    const flash = calm * 26 * Math.exp(-t * 24),
      burning = 5.5 * Math.exp(-t * 1.5) * (1 - Math.exp(-t * 30)) * (b.still ? 0.6 : 1),
      cookoff = b.pockets.slice(9, 12).reduce((n, a) => n + 2.4 * calm * Math.exp(-(((t - a.delay - 0.05) / 0.07) ** 2)), 0),
      flicker = 1 + calm * 0.12 * Math.sin(t * 47 + b.seed) * Math.sin(t * 29),
      power = (flash + burning * flicker + cookoff) * fade * clear,
      hue = glowing(1750 + 1000 * Math.exp(-t * 9))
    out.set(
      [
        ...b.p,
        b.r,
        0.72 + 0.5 * (1 - Math.exp(-t * 3)) + 0.1 * t,
        clear,
        b.seed,
        // The blast shoves thin cloud out of its own sightline.
        sightline(V.position, core) ** 0.2,
        // Starts near Mach 2 and settles to the speed of sound.
        345 * t + b.r * 0.9 * (1 - Math.exp(-t * 16)),
        calm * 0.034 * wave * wave * clamp((b.r * 9) / far, 0, 1),
        calm * Math.exp(-t * 0.8),
        t,
        ...hue.map((x) => (x / hue[0]) * power),
        (14 * Math.exp(-t * 0.18) + 1.6) * (1 - 0.72 * dissolve * dissolve),
        ...core,
        b.r * 1.35 * dissolve ** 1.35,
      ],
      i * BLAST_FLOATS,
    )
  })
  return live.length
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
  c.fooled = Math.max(0, c.fooled - dt * 2)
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
      const offCanyon =
        Math.abs(s.x - world.path(s.z)) > 700 || s.direction[2] < -0.2
      const nextTargets = offCanyon
        ? aheadTargets(s, world.ground)
        : patrol(
            Math.floor((s.z + 600) / world.period) * world.period,
            world.path,
          ).targets
      Object.assign(c, {
        targets: nextTargets,
        flares: FLARES,
        chaff: CHAFF,
        hull: 1,
        ambush: 0,
        respite: 5,
        grace: 4,
      })
    }
  } else {
    const p = origin(s)
    const fresh = aheadTargets(s, world.ground)
    alive.forEach((b, i) => {
      if (!b.hunting && length(delta(b.center, p)) > 3600)
        b.center = fresh[i % fresh.length].center
    })
    if (!alive.some((b) => b.hunting) && c.grace < 3) {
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
// The decoy that would fool the incoming missile right now, if one is ready.
export function counter(c) {
  const missile = inbound(c)
  if (!missile || missile.arrival >= REACTION) return null
  const seeker = SEEKERS[missile.seeker]
  return c[seeker.stock] > 0 && c[seeker.wait] <= 0 ? seeker : null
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
export function alarm(s, flareKey = '', chaffKey = '') {
  const c = s.combat,
    missile = inbound(c),
    key = { flare: flareKey, chaff: chaffKey }
  if (missile && !c.notice?.urgent) {
    const ready = counter(c)
    return (
      SEEKERS[missile.seeker].name +
      ' missile · ' +
      (ready
        ? ready.call + ' now' + key[ready.decoy]
        : 'Get into cloud' + toward(s))
    )
  }
  if (c.notice) return c.notice.text
  if (s.tour) return ''
  if (c.ambush > 0)
    return s.y < DECK.ceiling
      ? 'Ambush · Punch up through the cloud'
      : 'Ambush · Strike now'
  if (c.threat?.track > 0.12)
    return s.wet > 0.2
      ? 'Hiding · Stay in cloud'
      : SEEKERS[c.seeker].name + ' lock · Get into cloud' + toward(s)
  return ''
}
export function fight(s, dt, firing, world) {
  const { ground, cover } = world
  const c = s.combat,
    p = origin(s)
  c.cooldown -= dt
  c.flare -= dt
  c.chaffCooldown -= dt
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
      closing = delta(b.v, s.direction.map((v) => v * s.speed)),
      nearest = clamp(-dot(d, closing) / (dot(closing, closing) || 1), -dt, 0)
    // A bandit that runs into the jet from behind never causes the collision.
    if (!s.tour && dot(d, s.direction) > -3 && length(add(d, closing, nearest)) < 8.5) {
      b.hp = 0
      c.kills++
      shatter(s, b)
      s.impact = true
      s.cause = 'Mid-air collision'
      return
    }
    const score = dot(unit(d), s.direction) + (b === c.target ? 0.075 : 0)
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
  settle(c, dt, ground)
  c.shots = c.shots.filter((a) => {
    if (a.hostile) {
      a.life -= dt
      return home(s, a, dt, world)
    }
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
    if (a.flare || a.chaff) {
      a.v = a.v.map((v) => v * Math.exp(-dt * (a.flare ? 0.3 : 0.5)))
      if (a.flare) {
        a.v[1] -= dt * 27
        const drift = a.v.map((v) => v * 0.86)
        trail(c, a, old, 4.5, drift, 1.3, 1.3, ASH, 0.75, 0.3)
      }
      if (a.p[1] <= ground(a.p[0], a.p[2])) a.life = 0
    } else {
      if (a.target) trail(c, a, old, 3.6, [3, 4, 0], 4, 1.5, smoke, 0.84)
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
        } else shatter(s, b)
        return false
      }
    }
    return (a.life -= dt) > 0 && a.p[1] > ground(a.p[0], a.p[2])
  })
}
const SUN = [-0.838, 0.531, -0.123],
  SILVER = [0.85, 0.95, 1.1],
  CORNERS = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ]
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
  for (const a of c.chunks) {
    const turn = a.seed + a.life * a.spin,
      long = [Math.sin(a.seed) * Math.cos(turn), Math.sin(turn), Math.cos(a.seed) * Math.cos(turn)],
      wide = unit(cross(long, [Math.cos(a.seed), 0.4, -Math.sin(a.seed)])),
      thick = cross(long, wide),
      shrink = a.size * Math.min(1, a.life * 2.5) * clamp((dot(delta(a.p, V.position), V.forward) - 14) / 24, 0, 1),
      heat = glowing(a.kelvin * Math.exp(-a.age * 0.7))
    const corners = [[1.5, 0.1, 0], [-0.9, 0.8, 0.1], [-0.7, -0.9, -0.05], [0, 0, 0.34]].map(([x, y, z]) =>
      add(add(add(a.p, long, x * shrink), wide, y * shrink), thick, z * shrink),
    )
    for (const [i, j, k] of [[0, 1, 2], [0, 1, 3], [1, 2, 3], [2, 0, 3]]) {
      const normal = unit(cross(delta(corners[j], corners[i]), delta(corners[k], corners[i]))),
        lit = 0.16 + 0.95 * Math.abs(dot(normal, SUN))
      const color = a.paint.map((v, m) => v * lit + heat[m] * 0.5)
      for (const m of [i, j, k]) vertex(corners[m], color)
    }
  }
  const solid = n / 9
  const sprite = (p, r, color, alpha, axis = V.up) => {
    for (const [x, y] of CORNERS)
      vertex(add(add(p, V.right, x * r), axis, y * r), color, x, y, alpha)
  }
  // Half vector between the sun and the viewer. Foil flashes when it faces this.
  const half = unit(delta(SUN, V.forward))
  const foil = (a) => {
    const spin = a.foil + a.life * a.tumble,
      long = [
        Math.sin(a.foil) * Math.cos(spin),
        Math.sin(spin),
        Math.cos(a.foil) * Math.cos(spin),
      ],
      facing = unit(cross(long, [Math.cos(a.foil), 0.3, -Math.sin(a.foil)])),
      flash = Math.abs(dot(facing, half)) ** 14,
      shade = Math.abs(facing[1]),
      across = unit(cross(long, V.forward)),
      fade = Math.min(1, a.life * 2.5)
    for (const [x, y] of CORNERS)
      vertex(
        add(add(a.p, across, x * a.r), long, y * a.r * 6),
        SILVER.map((v) => v * (0.3 + 0.7 * shade + flash * 22)),
        x,
        y,
        -fade,
      )
  }
  const near = (p) => clamp((dot(delta(p, V.position), V.forward) - 3) / 9, 0, 1)
  for (const a of c.particles) {
    if (a.foil !== undefined) {
      foil(a)
      continue
    }
    if (a.spark) {
      const burn = a.life / a.ttl,
        pace = delta(a.v, V.travel),
        long = unit(pace),
        side = unit(cross(long, V.forward)),
        heat = glowing(a.kelvin * (0.52 + 0.48 * burn)),
        half = 0.15 + Math.min(4, length(pace) * 0.02)
      for (const [x, y] of CORNERS)
        vertex(
          add(add(a.p, side, x * a.r * 2), long, y * half),
          heat.map((v) => v * 2.2),
          x,
          y,
          Math.min(1, burn * 2) * near(a.p),
        )
      continue
    }
    // Smoke thins out as the camera flies through it.
    const alpha = ((a.alpha * a.life) / a.ttl) * near(a.p)
    if (alpha <= 0.01) continue
    if (!a.ball) {
      sprite(a.p, a.r * (1.7 - a.life / a.ttl), a.color, alpha)
      continue
    }
    const age = 1 - a.life / a.ttl,
      heat = glowing(a.kelvin * Math.exp(-age * 2.6))
    sprite(a.p, a.r * (1 + 2.6 * age), a.color.map((v, m) => v + heat[m]), a.ball * 2 + Math.min(0.98, alpha * 1.3) * clamp((dot(delta(a.p, V.position), V.forward) - 14) / 30, 0, 1))
  }
  for (const a of c.shots) {
    if (a.chaff) continue
    if (a.flare) {
      const burn = Math.min(1, a.life * 3)
      sprite(a.p, 2.6, [9, 3.2, 0.5], 0.3 * burn)
      sprite(a.p, 0.95, [40, 27, 13], burn)
      continue
    }
    if (a.hostile) sprite(a.p, 5.5, SEEKERS[a.seeker].glow, 0.5)
    const size = a.target || a.hostile ? 1.15 : 0.55
    sprite(a.p, size, [24, 9, 1], 1, add(V.up, unit(a.v), 18))
    sprite(a.p, size * 2, fire, 0.85)
  }
  return [solid, n / 9 - solid]
}
