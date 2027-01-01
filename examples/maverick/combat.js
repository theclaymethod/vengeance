import { bandit } from './bandit.js'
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
    kills: 0,
  }
}
function puff(c, p, v, r, ttl, color, alpha) {
  c.particles.push({ p, v, r, ttl, life: ttl, color, alpha })
}
const smoke = [0.74, 0.81, 0.87],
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
  if (key === 'KeyX' && c.flare <= 0) {
    c.flare = 1.4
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
export function fight(s, dt, firing, ground) {
  const c = s.combat,
    p = origin(s)
  c.cooldown -= dt
  c.flare -= dt
  c.guns -= dt
  let best = 0.86,
    target = null
  for (const b of c.targets) {
    if (!b.hp) continue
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
    const d = delta(b.p, p),
      range = length(d),
      score = dot(unit(d), s.direction) + (b === c.target ? 0.075 : 0)
    if (range > 1050 || score <= best) continue
    let visible = true
    for (let t = 0.05; t < 1; t += 0.05) {
      const q = add(p, d, t)
      if (q[1] < ground(q[0], q[2])) {
        visible = false
        break
      }
    }
    if (visible) {
      best = score
      target = b
    }
  }
  c.lock = target && target === c.target ? Math.min(1, c.lock + dt / 0.52) : 0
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
          if (c.target === b) {
            c.lock = 0
            c.target = null
          }
        }
        for (let i = 0; i < (b.hp ? 9 : 90); i++) {
          const v = [Math.sin(i * 73), Math.cos(i * 47), Math.sin(i * 17)].map(
            (x) => x * (15 + (i % 35)),
          )
          puff(
            c,
            b.p,
            v,
            b.hp ? 2 : i % 3 ? 8 : 17,
            i % 3 ? 0.25 + (i % 9) * 0.055 : 1.25,
            i % 3 ? fire : [0.092, 0.08, 0.07],
            0.94,
          )
        }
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
    const size = a.flare ? 0.42 : a.target ? 1.15 : 0.55
    sprite(a.p, size, [24, 9, 1], 1, add(V.up, unit(a.v), a.flare ? 5 : 18))
    sprite(a.p, size * 2, fire, 0.85)
  }
  return [solid, n / 9 - solid]
}
