// Metres, nose along +Z, right wing along +X. Same vertex layout as hornet.js:
// position, normal, material, articulated part, surface uv.
const SKIN = 0,
  GLASS = 1,
  METAL = 2,
  DARK = 3,
  HOT = 4,
  EDGE = 5,
  SENSOR = 6,
  HELMET = 7,
  PLUME = 8
const ENGINE = { x: 1.72, y: -0.16, hinge: -7.15 }

const add = (a, b, s = 1) => a.map((v, i) => v + b[i] * s)
const sub = (a, b) => a.map((v, i) => v - b[i])
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a) => {
  const l = Math.hypot(...a) || 1
  return a.map((v) => v / l)
}
const lerp = (a, b, t) => a + (b - a) * t
const mix = (a, b, t) => a.map((v, i) => lerp(v, b[i], t))

// Stations keyed by their first column, subdivided with a monotone cubic.
function refine(rows, steps) {
  const out = []
  for (let i = 0; i < rows.length - 1; i++)
    for (let k = 0; k < steps; k++) {
      const t = k / steps,
        [a, b] = [rows[i], rows[i + 1]]
      const before = rows[Math.max(i - 1, 0)],
        after = rows[Math.min(i + 2, rows.length - 1)]
      out.push(
        a.map((v, c) => {
          const m = (b[c] - before[c]) / 2,
            n = (after[c] - v) / 2
          const value =
            v +
            t * (m + t * (3 * (b[c] - v) - 2 * m - n + t * (2 * (v - b[c]) + m + n)))
          return Math.min(Math.max(value, Math.min(v, b[c])), Math.max(v, b[c]))
        }),
      )
    }
  return [...out, rows.at(-1)]
}

// Combat's CPU triangle path stays empty: the lit airframe below is instanced.
export const bandit = () => []

export function felon() {
  const lists = { solid: [], glass: [], plume: [] }
  const vertex = (p, n, mat, part, uv) =>
    (mat === GLASS ? lists.glass : mat === PLUME ? lists.plume : lists.solid).push(
      ...p, ...n, mat, part, ...uv,
    )

  // Smooth within the grid. Hard creases come from using separate grids.
  function grid(points, { mat = SKIN, part = 0, out, closed = false, uv }) {
    const rows = points.length,
      columns = points[0].length
    const at = (i, j) => points[i][closed ? (j + columns) % columns : j]
    const normals = points.map((row, i) =>
      row.map((p, j) => {
        const along = sub(
          at(Math.min(i + 1, rows - 1), j),
          at(Math.max(i - 1, 0), j),
        )
        const around = closed
          ? sub(at(i, j + 1), at(i, j - 1))
          : sub(at(i, Math.min(j + 1, columns - 1)), at(i, Math.max(j - 1, 0)))
        const n = unit(cross(along, around))
        const hint = typeof out === 'function' ? out(p) : out
        return dot(n, hint) < 0 ? n.map((v) => -v) : n
      }),
    )
    for (let i = 0; i < rows - 1; i++)
      for (let j = 0; j < (closed ? columns : columns - 1); j++) {
        const k = (j + 1) % columns
        for (const [r, c, u] of [
          [i, j, j],
          [i + 1, j, j],
          [i, k, j + 1],
          [i, k, j + 1],
          [i + 1, j, j],
          [i + 1, k, j + 1],
        ])
          vertex(
            points[r][c],
            normals[r][c],
            mat,
            part,
            uv ? uv(r, u) : [0, points[r][c][2]],
          )
      }
  }

  // Faceted lifting surface: a diamond section with creases at 30% and 72% chord.
  function wing(root, tip, axis, { part = 0, edge = 0.045 } = {}) {
    const chords = [0, edge, 0.3, 0.72, 1],
      heights = [0, 0.32, 1, 0.72, 0.04]
    const spans = Array.from({ length: 7 }, (_, i) => i / 6)
    const length = Math.hypot(...sub(tip.le, root.le))
    for (const side of [1, -1])
      for (let c = 0; c < 4; c++) {
        const points = spans.map((t) => {
          const le = mix(root.le, tip.le, t),
            te = mix(root.te, tip.te, t),
            thick = lerp(root.t, tip.t, t)
          return [c, c + 1].map((k) =>
            add(mix(le, te, chords[k]), axis, side * thick * heights[k]),
          )
        })
        grid(points, {
          mat: c === 0 ? EDGE : SKIN,
          part,
          out: axis.map((v) => v * side),
          uv: (i, j) => [chords[c + j], spans[i] * length],
        })
      }
    const outward = unit(sub(tip.le, root.le))
    const cap = [1, -1].map((side) =>
      chords.map((u, k) =>
        add(mix(tip.le, tip.te, u), axis, side * tip.t * heights[k]),
      ),
    )
    grid(cap, { mat: EDGE, part, out: outward })
  }

  function ellipsoid(center, radii, mat, rings = 12, sides = 20) {
    grid(
      Array.from({ length: rings + 1 }, (_, i) => {
        const a = lerp(0.02, Math.PI - 0.02, i / rings)
        return Array.from({ length: sides }, (_, j) => {
          const b = (j / sides) * Math.PI * 2
          return [
            center[0] + radii[0] * Math.sin(a) * Math.cos(b),
            center[1] + radii[1] * Math.sin(a) * Math.sin(b),
            center[2] + radii[2] * Math.cos(a),
          ]
        })
      }),
      { mat, closed: true, out: (p) => sub(p, center) },
    )
  }

  // Chined fuselage: [z, spine, shoulderX, shoulderY, chineX, chineY, keelX, keelY, belly].
  const hull = refine(
    [
      [10.1, -0.1, 0.004, -0.1, 0.008, -0.11, 0.004, -0.12, -0.12],
      [9.2, 0.07, 0.1, 0.04, 0.27, -0.09, 0.13, -0.22, -0.24],
      [7.8, 0.34, 0.25, 0.27, 0.63, -0.06, 0.34, -0.44, -0.47],
      [6.3, 0.56, 0.41, 0.44, 0.93, -0.02, 0.52, -0.6, -0.63],
      [4.8, 0.66, 0.55, 0.52, 1.18, 0.02, 0.66, -0.68, -0.72],
      [3.6, 0.82, 0.62, 0.58, 1.6, 0.06, 0.74, -0.66, -0.7],
      [2.4, 0.98, 0.64, 0.62, 2.14, 0.08, 0.78, -0.55, -0.58],
      [0.6, 0.94, 0.66, 0.58, 2.72, 0.08, 0.82, -0.38, -0.4],
      [-2, 0.72, 0.64, 0.46, 2.9, 0.06, 0.84, -0.26, -0.27],
      [-5, 0.46, 0.52, 0.33, 2.86, 0.03, 0.8, -0.2, -0.21],
      [-7.2, 0.3, 0.36, 0.22, 2.5, 0.02, 0.6, -0.16, -0.17],
      [-7.9, 0.24, 0.28, 0.18, 0.8, 0.02, 0.4, -0.13, -0.14],
      [-9.2, 0.14, 0.13, 0.1, 0.24, 0.02, 0.14, -0.07, -0.08],
      [-10, 0.05, 0.01, 0.03, 0.02, 0.02, 0.01, 0.01, 0.01],
    ],
    5,
  )
  for (const side of [-1, 1]) {
    const m = (x, y, z) => [x * side, y, z]
    const facets = [
      [(s) => [0, s[1]], (s) => [s[2], s[3]], [0.3, 1, 0]],
      [(s) => [s[2], s[3]], (s) => [s[4], s[5]], [0.6, 1, 0]],
      [(s) => [s[4], s[5]], (s) => [s[6], s[7]], [0.6, -1, 0]],
      [(s) => [s[6], s[7]], (s) => [0, s[8]], [0.1, -1, 0]],
    ]
    for (const [from, to, [x, y]] of facets)
      grid(
        hull.map((s) =>
          Array.from({ length: 5 }, (_, j) => {
            const [a, b] = mix(from(s), to(s), j / 4)
            return m(a, b, s[0])
          }),
        ),
        { out: [x * side, y, 0] },
      )

    // Podded engine: raked parallelogram intake flowing into a round nacelle.
    const pod = refine(
      [
        [3.3, 1.52, -0.44, 0.58, 0.43, 9, 0.16],
        [1.8, 1.58, -0.42, 0.64, 0.5, 8, 0.14],
        [-0.6, 1.68, -0.28, 0.7, 0.6, 4.5, 0.07],
        [-3, 1.72, -0.2, 0.73, 0.68, 2.8, 0],
        [-5.4, 1.72, -0.17, 0.71, 0.7, 2.1, 0],
        [ENGINE.hinge, ENGINE.x, ENGINE.y, 0.64, 0.64, 2, 0],
      ],
      6,
    )
    const ring = ([z, x, y, w, h, n, cant], index, shrink = 1) =>
      Array.from({ length: 40 }, (_, j) => {
        const a = (j / 40) * Math.PI * 2,
          c = Math.cos(a),
          s = Math.sin(a)
        const px = w * shrink * Math.sign(c) * Math.abs(c) ** (2 / n),
          py = h * shrink * Math.sign(s) * Math.abs(s) ** (2 / n)
        const rake = Math.max(0, 1 - index / 7)
        return m(
          x + px - py * cant,
          y + py + px * cant,
          z + rake * (py * 1.05 - px * 0.45),
        )
      })
    const axis = (p) => {
      const s = pod.reduce((a, b) =>
        Math.abs(b[0] - p[2]) < Math.abs(a[0] - p[2]) ? b : a,
      )
      return [p[0] - s[1] * side, p[1] - s[2], 0]
    }
    grid(
      pod.map((s, i) => ring(s, i)),
      { closed: true, out: axis },
    )
    const mouth = ring(pod[0], 0),
      throat = ring(pod[0], 0, 0.9)
    grid([mouth, throat], { mat: EDGE, closed: true, out: [0, 0, 1] })
    grid(
      [0, 1, 2, 3].map((i) =>
        ring(pod[0], 0, 0.9 - i * 0.13).map((p) => add(p, [0, 0, -i * 0.75])),
      ),
      { mat: DARK, closed: true, out: (p) => axis(p).map((v) => -v) },
    )
    grid(
      [0.52, 0.01].map((k) =>
        ring(pod[0], 0, k).map((p) => add(p, [0, 0, -2.25])),
      ),
      { mat: DARK, closed: true, out: [0, 0, 1] },
    )

    // Cranked delta, all-moving tailplane and canted all-moving fin.
    wing(
      { le: m(2.5, 0.07, 1.45), te: m(2.5, 0.05, -5.55), t: 0.17 },
      { le: m(7.05, -0.06, -3.55), te: m(7.05, -0.06, -5.05), t: 0.04 },
      [0, 1, 0],
    )
    wing(
      { le: m(2.45, 0.02, -5.75), te: m(2.45, 0.02, -8.6), t: 0.09 },
      { le: m(5.35, -0.06, -8.25), te: m(5.35, -0.06, -9.35), t: 0.03 },
      [0, 1, 0],
    )
    const cant = 0.47,
      up = [Math.sin(cant) * side, Math.cos(cant), 0]
    const fin = (h, le, te, t) => ({
      le: add(m(2.3, 0.1, le), up, h),
      te: add(m(2.3, 0.1, te), up, h),
      t,
    })
    wing(
      fin(0, -4.3, -7.75, 0.11),
      fin(3, -7.0, -8.7, 0.035),
      [Math.cos(cant) * side, -Math.sin(cant), 0],
      { edge: 0.06 },
    )

    // Thrust-vectoring nozzle, modelled straight and steered in the shader.
    const part = side < 0 ? 1 : 2
    const circle = (r, z, count = 48, notch = 0) =>
      Array.from({ length: count }, (_, j) => {
        const a = (j / count) * Math.PI * 2
        return [
          ENGINE.x * side + r * Math.cos(a),
          ENGINE.y + r * Math.sin(a),
          ENGINE.hinge + z - (j % 3 === 1 ? notch : 0),
        ]
      })
    const radial = (p) => [p[0] - ENGINE.x * side, p[1] - ENGINE.y, 0]
    const petals = (r, c) => [(c / 48) * 16, r]
    grid(
      [
        circle(0.645, 0.12),
        circle(0.66, -0.12),
        circle(0.62, -0.5),
        circle(0.6, -0.56),
        circle(0.57, -1.1),
        circle(0.49, -1.62, 48, 0.14),
      ],
      { mat: METAL, part, closed: true, out: radial, uv: petals },
    )
    grid(
      [circle(0.475, -1.6, 48, 0.14), circle(0.43, -1.15), circle(0.47, -0.5)],
      {
        mat: HOT,
        part,
        closed: true,
        out: (p) => radial(p).map((v) => -v),
        uv: petals,
      },
    )
    grid([circle(0.47, -0.5), circle(0.24, -0.46), circle(0.002, -0.52)], {
      mat: HOT,
      part,
      closed: true,
      out: [0, 0, -1],
      uv: petals,
    })
    const reach = 7.5
    grid(
      Array.from({ length: 13 }, (_, i) => {
        const t = i / 12
        return circle(0.43 + 0.2 * Math.sin(t * 2.2) - 0.36 * t * t, -1.5 - reach * t)
      }),
      {
        mat: PLUME,
        part,
        closed: true,
        out: radial,
        uv: (r, c) => [(c / 48) * 16, r / 12],
      },
    )
  }

  // Cockpit, crew and the two-piece canopy.
  const canopy = refine(
    [
      [6.55, 0.5, 0.03, 0.03],
      [6.0, 0.48, 0.3, 0.3],
      [5.2, 0.5, 0.45, 0.58],
      [4.4, 0.53, 0.5, 0.74],
      [3.6, 0.58, 0.48, 0.67],
      [2.8, 0.66, 0.38, 0.45],
      [2.1, 0.78, 0.2, 0.19],
    ],
    6,
  )
  const arch = ([z, sill, w, h], grow = 0) =>
    Array.from({ length: 25 }, (_, j) => {
      const a = (j / 24) * Math.PI,
        c = Math.cos(a)
      return [
        (w + grow) * Math.sign(c) * Math.abs(c) ** 0.85,
        sill + (h + grow) * Math.sin(a) ** 0.95,
        z,
      ]
    })
  const dome = (p) => [p[0], p[1] - 0.5, 0]
  grid(canopy.map((s) => arch(s)), { mat: GLASS, out: dome })
  const station = (z) => {
    const i = canopy.findIndex((s) => s[0] <= z)
    return mix(
      canopy[i - 1],
      canopy[i],
      (canopy[i - 1][0] - z) / (canopy[i - 1][0] - canopy[i][0]),
    )
  }
  for (const [from, to] of [
    [5.06, 4.94],
    [2.72, 2.5],
  ])
    grid([arch(station(from), 0.014), arch(station(to), 0.014)], {
      mat: EDGE,
      out: dome,
    })
  ellipsoid([0, 0.5, 4.3], [0.42, 0.2, 1.5], DARK)
  ellipsoid([0, 0.78, 3.78], [0.17, 0.34, 0.12], DARK)
  ellipsoid([0, 0.98, 4.1], [0.13, 0.145, 0.15], HELMET)
  ellipsoid([0, 0.69, 4.2], [0.25, 0.2, 0.16], DARK)
  ellipsoid([0.12, 0.53, 6.72], [0.11, 0.13, 0.13], SENSOR)
  grid(
    [0.012, 0.006].map((r, i) =>
      Array.from({ length: 8 }, (_, j) => {
        const a = (j / 8) * Math.PI * 2
        return [r * Math.cos(a), -0.11 + r * Math.sin(a), 10.05 + i * 0.95]
      }),
    ),
    { mat: METAL, closed: true, out: (p) => [p[0], p[1] + 0.11, 0] },
  )

  const { solid, glass, plume } = lists
  return {
    data: new Float32Array([solid, glass, plume].flat()),
    solid: solid.length / 10,
    glass: glass.length / 10,
    plume: plume.length / 10,
  }
}

// Per-instance frame for each live target: origin, right, up and forward.
// The spare components steer the nozzles and vary the livery.
const previous = new WeakMap()
export function formation(targets, out) {
  let count = 0
  for (const b of targets) {
    if (!b.hp) continue
    const forward = unit(b.v),
      level = unit(cross([0, 1, 0], forward)),
      above = cross(forward, level),
      bank = b.hunting ? b.bank : b.v[0] * 0.012
    const right = unit(add(level, above, bank)),
      up = cross(forward, right)
    const turn = sub(forward, previous.get(b) ?? forward)
    previous.set(b, forward)
    const steer = (axis) =>
      Math.max(-0.3, Math.min(0.3, dot(turn, axis) * 32))
    out.set(
      [...b.p, steer(up), ...right, steer(right), ...up, b.side, ...forward, 1 - b.hp / 3],
      count++ * 16,
    )
  }
  return count
}
