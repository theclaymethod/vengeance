// Metres, nose along +Z, right wing along +X.
// Vertex: position, normal, material, control-surface part, surface uv.
const PAINT = 0,
  RADOME = 1,
  GLASS = 2,
  METAL = 3,
  DARK = 4,
  TURBINE = 5,
  FRAME = 6,
  MISSILE = 7,
  HELMET = 8,
  LIP = 9,
  PORT = 10,
  STARBOARD = 11,
  WING = 12,
  VISOR = 13,
  SUIT = 14,
  FLAME = 15,
  MASK = 16,
  HOSE = 17,
  STRAP = 18,
  BUCKLE = 19,
  GLOVE = 20,
  HOUSING = 21

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a) => {
  const l = Math.hypot(...a)
  return l > 1e-9 ? mul(a, 1 / l) : [0, 0, 0]
}
const lerp = (a, b, t) => a + (b - a) * t
const mix = (a, b, t) => a.map((v, i) => lerp(v, b[i], t))

// Catmull-Rom through stations whose first column is the ordering coordinate.
function spline(rows, steps) {
  const out = []
  for (let i = 0; i < rows.length - 1; i++) {
    const p0 = rows[Math.max(i - 1, 0)],
      p1 = rows[i],
      p2 = rows[i + 1],
      p3 = rows[Math.min(i + 2, rows.length - 1)]
    for (let k = 0; k < steps; k++) {
      const t = k / steps
      out.push(
        p1.map((v, c) => {
          const m1 = (p2[c] - p0[c]) * 0.5,
            m2 = (p3[c] - p1[c]) * 0.5,
            t2 = t * t,
            t3 = t2 * t
          const value =
            (2 * t3 - 3 * t2 + 1) * v +
            (t3 - 2 * t2 + t) * m1 +
            (-2 * t3 + 3 * t2) * p2[c] +
            (t3 - t2) * m2
          return Math.max(Math.min(value, Math.max(v, p2[c])), Math.min(v, p2[c]))
        }),
      )
    }
  }
  out.push(rows[rows.length - 1])
  return out
}

export function hornet() {
  const opaque = [],
    glass = []

  function vertex(list, p, n, material, part, uv) {
    list.push(...p, ...n, material, part, ...uv)
  }

  // points[i][j]; normals are smoothed across the grid and oriented by hint(p).
  function grid(points, uvs, { mat, part = 0, closed = false, hint, flat }) {
    const ni = points.length,
      nj = points[0].length
    const list = mat === GLASS ? glass : opaque
    const normals = points.map((row, i) =>
      row.map((p, j) => {
        const a = points[Math.max(i - 1, 0)][j],
          b = points[Math.min(i + 1, ni - 1)][j]
        const c = row[closed ? (j + nj - 1) % nj : Math.max(j - 1, 0)],
          d = row[closed ? (j + 1) % nj : Math.min(j + 1, nj - 1)]
        let n = unit(cross(sub(b, a), sub(d, c)))
        if (!dot(n, n)) {
          const k = i === 0 ? 1 : i === ni - 1 ? ni - 2 : i
          n = unit(
            cross(
              sub(points[Math.min(k + 1, ni - 1)][j], points[k - 1]?.[j] ?? p),
              sub(points[k][(j + 1) % nj], points[k][(j + nj - 1) % nj]),
            ),
          )
        }
        return n
      }),
    )
    let sign = 0
    if (hint)
      for (let i = 0; i < ni; i++)
        for (let j = 0; j < nj; j++)
          sign += dot(normals[i][j], unit(hint(points[i][j])))
    const s = sign < 0 ? -1 : 1
    const limit = closed ? nj : nj - 1
    for (let i = 0; i < ni - 1; i++)
      for (let j = 0; j < limit; j++) {
        const k = (j + 1) % nj
        const corners = [
          [i, j, j],
          [i + 1, j, j],
          [i, k, j + 1],
          [i, k, j + 1],
          [i + 1, j, j],
          [i + 1, k, j + 1],
        ]
        for (let t = 0; t < 6; t += 3) {
          const tri = corners.slice(t, t + 3)
          let face
          if (flat) {
            const [a, b, c] = tri.map(([r, q]) => points[r][q])
            face = unit(cross(sub(b, a), sub(c, a)))
            if (hint && dot(face, hint(a)) < 0) face = mul(face, -1)
          }
          for (const [r, q, u] of tri) {
            const uv = uvs ? uvs(r, u) : [u / limit, points[r][q][2]]
            vertex(
              list,
              points[r][q],
              face ?? mul(normals[r][q], s),
              mat,
              part,
              uv,
            )
          }
        }
      }
  }

  // Superellipse loft: stations are [z, x, y, halfWidth, top, bottom, exponent, cant].
  function loft(stations, { mat, steps = 7, sides = 48, warp, part }) {
    const rows = spline(stations, steps)
    const ring = ([z, x, y, w, top, bottom, n, cant = 0], index) =>
      Array.from({ length: sides }, (_, j) => {
        const a = (j / sides) * Math.PI * 2,
          c = Math.cos(a),
          s = Math.sin(a)
        const px = w * Math.sign(c) * Math.abs(c) ** (2 / n),
          py = (s > 0 ? top : bottom) * Math.sign(s) * Math.abs(s) ** (2 / n)
        const p = [
          x + px * Math.cos(cant) - py * Math.sin(cant),
          y + px * Math.sin(cant) + py * Math.cos(cant),
          z,
        ]
        return warp ? warp(p, index, c, s) : p
      })
    const points = rows.map(ring)
    const axis = rows.map((r) => [r[1], r[2], r[0]])
    grid(points, null, {
      mat,
      part,
      closed: true,
      hint: (p) => {
        let best = axis[0]
        for (const a of axis)
          if (Math.abs(a[2] - p[2]) < Math.abs(best[2] - p[2])) best = a
        return [p[0] - best[0], p[1] - best[1], 0]
      },
    })
    return points
  }

  // Airfoil slab between span stations {le, te, t} thickened along `axis`.
  function foil(
    stations,
    axis,
    { mat = WING, part = 0, u0 = 0, u1 = 1, caps = true, spanOf, chord = 22 },
  ) {
    const naca = (u) =>
      Math.max(
        0,
        5 *
          (0.2969 * Math.sqrt(u) -
            0.126 * u -
            0.3516 * u * u +
            0.2843 * u ** 3 -
            0.1036 * u ** 4),
      )
    const sections = []
    for (let i = 0; i < stations.length - 1; i++)
      for (let k = 0; k < 6; k++) {
        const a = stations[i],
          b = stations[i + 1],
          t = k / 6
        sections.push({
          le: mix(a.le, b.le, t),
          te: mix(a.te, b.te, t),
          t: lerp(a.t, b.t, t),
        })
      }
    sections.push(stations.at(-1))
    const us = Array.from({ length: chord + 1 }, (_, j) => {
      const s = j / chord
      return u0 + (u1 - u0) * (u0 === 0 ? s ** 1.8 : s)
    })
    const surface = (side) =>
      sections.map((s) => {
        const length = Math.hypot(...sub(s.te, s.le))
        return us.map((u) =>
          add(mix(s.le, s.te, u), mul(axis, side * s.t * length * naca(u))),
        )
      })
    const top = surface(1),
      bottom = surface(-1)
    const span = (i) => (spanOf ? spanOf(sections[i].le) : i)
    const uvs = (i, j) => [us[Math.min(j, chord)], span(i)]
    grid(top, uvs, { mat, part, hint: () => axis })
    grid(bottom, uvs, { mat, part, hint: () => mul(axis, -1) })
    const back = unit(sub(stations[0].te, stations[0].le))
    for (const [edge, direction] of [
      [0, mul(back, -1)],
      [chord, back],
    ])
      if (us[edge] > 0.001 && us[edge] < 0.999)
        grid([top.map((r) => r[edge]), bottom.map((r) => r[edge])], null, {
          mat: DARK,
          part,
          hint: () => direction,
        })
    if (caps) {
      const outward = unit(sub(sections.at(-1).le, sections[0].le))
      for (const [row, sign] of [
        [0, -1],
        [sections.length - 1, 1],
      ])
        grid([top[row], bottom[row]], uvs.bind(null), {
          mat,
          part,
          hint: () => mul(outward, sign),
        })
    }
  }

  function quad(a, b, c, d, mat, part = 0) {
    const n = unit(cross(sub(b, a), sub(d, a)))
    for (const p of [a, b, c, a, c, d])
      vertex(mat === GLASS ? glass : opaque, p, n, mat, part, [0, p[2]])
  }

  // Round section swept along a smoothed path, optionally flattened into webbing.
  function tube(path, radius, mat, [wide, deep] = [1, 1], steps = 24) {
    const points = spline(
      path.map((p, i) => [i, ...p]),
      Math.ceil(steps / (path.length - 1)),
    ).map((r) => r.slice(1))
    const last = points.length - 1
    const rings = points.map((p, i) => {
      const along = unit(sub(points[Math.min(i + 1, last)], points[Math.max(i - 1, 0)]))
      const across = unit(cross(along, Math.abs(along[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0])),
        side = cross(across, along)
      const r = radius(i / last)
      return Array.from({ length: 14 }, (_, j) => {
        const a = (j / 14) * Math.PI * 2
        return add(
          add(p, mul(side, Math.cos(a) * r * wide)),
          mul(across, Math.sin(a) * r * deep),
        )
      })
    })
    grid(rings, (i, j) => [j / 14, (i / last) * (path.length - 1)], {
      mat,
      closed: true,
      hint: (p) =>
        sub(
          p,
          points.reduce((a, b) =>
            Math.hypot(...sub(b, p)) < Math.hypot(...sub(a, p)) ? b : a,
          ),
        ),
    })
  }

  function ellipsoid(center, radii, mat, rings = 12, sides = 20) {
    const points = Array.from({ length: rings + 1 }, (_, i) => {
      const a = (i / rings) * Math.PI
      return Array.from({ length: sides }, (_, j) => {
        const b = (j / sides) * Math.PI * 2
        return [
          center[0] + radii[0] * Math.sin(a) * Math.cos(b),
          center[1] + radii[1] * Math.sin(a) * Math.sin(b),
          center[2] - radii[2] * Math.cos(a),
        ]
      })
    })
    grid(points, null, { mat, closed: true, hint: (p) => sub(p, center) })
  }

  // Forebody and centre fuselage.
  const body = [
    [9.75, 0, -0.14, 0.012, 0.012, 0.012, 2],
    [9.3, 0, -0.12, 0.15, 0.13, 0.14, 2],
    [8.4, 0, -0.09, 0.32, 0.29, 0.3, 2],
    [7.2, 0, -0.05, 0.5, 0.47, 0.48, 2.1],
    [6.0, 0, 0, 0.64, 0.6, 0.64, 2.3],
    [4.8, 0, 0.02, 0.72, 0.63, 0.74, 2.5],
    [3.4, 0, 0.02, 0.76, 0.66, 0.78, 2.8],
    [2.0, 0, 0.04, 0.8, 0.68, 0.72, 3],
    [0, 0, 0.08, 0.84, 0.62, 0.62, 3],
    [-2, 0, 0.1, 0.7, 0.55, 0.55, 2.6],
    [-4, 0, 0.1, 0.52, 0.46, 0.44, 2.4],
    [-6.2, 0, 0.12, 0.34, 0.34, 0.3, 2.2],
    [-7.6, 0, 0.14, 0.15, 0.17, 0.17, 2],
    [-8.15, 0, 0.14, 0.02, 0.03, 0.03, 2],
  ]
  loft(
    body.filter((s) => s[0] >= 7.2).concat([[6.9, 0, -0.04, 0.53, 0.5, 0.52, 2.15]]),
    { mat: RADOME, sides: 80 },
  )
  loft(
    [[6.9, 0, -0.04, 0.53, 0.5, 0.52, 2.15], ...body.filter((s) => s[0] < 6.9)],
    { mat: PAINT, sides: 80 },
  )
  // Blended deck that joins the fuselage to both nacelles.
  loft(
    [
      [2.8, 0, 0.1, 0.5, 0.34, 0.34, 3],
      [1.0, 0, 0.1, 1.15, 0.4, 0.36, 3.6],
      [-1.0, 0, 0.1, 1.38, 0.42, 0.46, 4],
      [-3.2, 0, 0.12, 1.32, 0.37, 0.44, 3.5],
      [-5.2, 0, 0.12, 1.12, 0.27, 0.33, 3],
      [-6.6, 0, 0.12, 0.7, 0.16, 0.2, 2.4],
      [-7.1, 0, 0.12, 0.2, 0.06, 0.08, 2],
    ],
    { mat: PAINT, sides: 80 },
  )
  // Dorsal spine behind the canopy.
  loft(
    [
      [2.75, 0, 0.56, 0.34, 0.42, 0.3, 2.2],
      [1.6, 0, 0.5, 0.4, 0.4, 0.3, 2.3],
      [0, 0, 0.46, 0.32, 0.33, 0.3, 2.2],
      [-2.2, 0, 0.42, 0.18, 0.18, 0.2, 2],
      [-3.6, 0, 0.36, 0.02, 0.03, 0.03, 2],
    ],
    { mat: PAINT },
  )

  for (const side of [-1, 1]) {
    const m = (p) => [p[0] * side, p[1], p[2]]

    // Canted rectangular caret intake flowing into a round engine nacelle.
    const nacelle = [
      [3.15, 1.2, -0.25, 0.4, 0.44, 0.44, 7, 0.22],
      [2.3, 1.2, -0.23, 0.44, 0.48, 0.48, 7, 0.21],
      [0.8, 1.13, -0.19, 0.5, 0.52, 0.52, 5, 0.17],
      [-1.0, 0.98, -0.12, 0.58, 0.57, 0.57, 3.2, 0.09],
      [-3.0, 0.82, -0.06, 0.62, 0.6, 0.6, 2.2, 0],
      [-5.0, 0.76, -0.01, 0.62, 0.6, 0.6, 2, 0],
      [-6.85, 0.74, 0, 0.575, 0.575, 0.575, 2, 0],
    ].map((s) => [s[0], s[1] * side, s[2], s[3], s[4], s[5], s[6], s[7] * side])
    const rake = (depth) => (p, index) => {
      const fade = Math.max(0, 1 - index / 7)
      return [
        p[0],
        p[1],
        p[2] +
          fade * ((p[1] + 0.25) * 0.85 - (p[0] * side - 1.2) * 0.35) -
          depth,
      ]
    }
    const shell = loft(nacelle, { mat: PAINT, sides: 72, warp: rake(0) })
    const mouth = shell[0]
    const centre = [1.2 * side, -0.25]
    const inset = (p, k, dz) => [
      centre[0] + (p[0] - centre[0]) * k,
      centre[1] + (p[1] - centre[1]) * k,
      p[2] + dz,
    ]
    grid(
      [mouth, mouth.map((p) => inset(p, 0.965, 0.03)), mouth.map((p) => inset(p, 0.88, -0.04))],
      null,
      { mat: LIP, closed: true, hint: () => [0, 0, 1] },
    )
    grid(
      [0, 1, 2, 3].map((i) =>
        mouth.map((p) => inset(p, 0.88 - i * 0.1, -0.04 - i * 0.6)),
      ),
      null,
      {
        mat: DARK,
        closed: true,
        hint: (p) => [centre[0] - p[0], centre[1] - p[1], 0],
      },
    )
    grid(
      [
        mouth.map((p) => inset(p, 0.58, -1.85)),
        mouth.map((p) => [centre[0], centre[1], p[2] - 1.9]),
      ],
      null,
      { mat: DARK, closed: true, hint: () => [0, 0, 1] },
    )
    // Boundary-layer diverter plate between intake and forebody.
    quad(m([0.74, 0.18, 3.3]), m([0.78, -0.52, 2.8]), m([0.74, -0.5, 1]), m([0.7, 0.2, 1]), DARK)

    // Leading-edge extension.
    const edge = spline(
      [
        [7.15, 0.5],
        [6.2, 0.74],
        [5.1, 0.98],
        [4.1, 1.3],
        [3.2, 1.78],
        [2.4, 2.18],
        [1.7, 2.33],
        [1.0, 2.34],
        [0.2, 2.05],
        [-0.6, 1.6],
      ],
      5,
    )
    for (const upper of [1, -1]) {
      const points = edge.map(([z, outer]) => {
        const inner = Math.min(0.42, outer - 0.06)
        return Array.from({ length: 13 }, (_, j) => {
          const t = j / 12,
            x = lerp(inner, outer, t)
          const centreY = 0.3 - 0.05 * t
          const half = (0.015 + 0.17 * (1 - t) ** 1.6) * Math.min(1, (7.2 - z) * 0.5)
          return [x * side, centreY + upper * half * (upper > 0 ? 1 : 0.6), z]
        })
      })
      grid(points, (i, j) => [j / 12, points[i][0][2]], {
        mat: PAINT,
        hint: () => [0, upper, 0],
      })
    }

    // Wing: snag at mid-span, drooped ailerons and flaps.
    const height = (x) => 0.27 - (x - 1.5) * 0.038
    const leading = (x, snag) => 1.5 - (x - 1.5) * 0.49 + snag
    const trailing = (x) => -2.95 + (x - 1.5) * 0.055
    const wingAt = (x, snag, t) => ({
      le: [x * side, height(x), leading(x, snag)],
      te: [x * side, height(x), trailing(x)],
      t,
    })
    const spanOf = (p) => Math.abs(p[0])
    const up = [0, 1, 0]
    const inner = [wingAt(1.5, 0, 0.055), wingAt(4.4, 0, 0.044)]
    const outer = [wingAt(4.4, 0.26, 0.044), wingAt(6.55, 0.26, 0.034)]
    foil(inner, up, { u1: 0.745, spanOf })
    foil(outer, up, { u1: 0.745, spanOf })
    foil([wingAt(1.5, 0, 0.055), wingAt(2.05, 0, 0.052)], up, {
      u0: 0.745,
      spanOf,
      chord: 8,
    })
    foil([wingAt(2.08, 0, 0.052), wingAt(4.38, 0, 0.044)], up, {
      u0: 0.755,
      part: side < 0 ? 7 : 8,
      spanOf,
      chord: 8,
    })
    foil([wingAt(4.43, 0.26, 0.044), wingAt(6.55, 0.26, 0.034)], up, {
      u0: 0.755,
      part: side < 0 ? 5 : 6,
      spanOf,
      chord: 8,
    })

    // Wingtip launch rail and AIM-9.
    const tipY = height(6.55)
    loft(
      [
        [-0.35, 6.62 * side, tipY, 0.01, 0.01, 0.01, 4],
        [-0.65, 6.62 * side, tipY, 0.075, 0.085, 0.085, 4],
        [-2.7, 6.62 * side, tipY, 0.075, 0.085, 0.085, 4],
        [-2.95, 6.62 * side, tipY, 0.01, 0.01, 0.01, 4],
      ],
      { mat: FRAME, steps: 2, sides: 12 },
    )
    const mx = 6.76 * side
    loft(
      [
        [0.25, mx, tipY, 0.004, 0.004, 0.004, 2],
        [0.12, mx, tipY, 0.05, 0.05, 0.05, 2],
        [-0.1, mx, tipY, 0.068, 0.068, 0.068, 2],
        [-2.95, mx, tipY, 0.068, 0.068, 0.068, 2],
        [-3.0, mx, tipY, 0.004, 0.004, 0.004, 2],
      ],
      { mat: MISSILE, steps: 2, sides: 14 },
    )
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2,
        d = [Math.cos(a), Math.sin(a), 0]
      const at = (r, z) => [mx + d[0] * r, tipY + d[1] * r, z]
      quad(at(0.06, -2.45), at(0.25, -2.75), at(0.25, -2.94), at(0.06, -2.94), MISSILE)
      quad(at(0.06, -0.28), at(0.16, -0.48), at(0.16, -0.6), at(0.06, -0.62), FRAME)
    }
    quad(
      [6.7 * side, tipY + 0.095, -0.5],
      [6.62 * side, tipY + 0.095, -0.5],
      [6.62 * side, tipY + 0.095, -0.75],
      [6.7 * side, tipY + 0.095, -0.75],
      side < 0 ? PORT : STARBOARD,
    )

    // Canted vertical tail with separate rudder.
    const cant = 0.35
    const finDir = [Math.sin(cant) * side, Math.cos(cant), 0]
    const finAxis = [Math.cos(cant) * side, -Math.sin(cant), 0]
    const root = [1.06 * side, 0.36, 0]
    const finAt = (h) => {
      const k = h / 3.15
      const base = add(root, mul(finDir, h))
      return {
        le: [base[0], base[1], lerp(-2.05, -4.9, k)],
        te: [base[0], base[1], lerp(-5.55, -6.4, k)],
        t: lerp(0.036, 0.026, k),
      }
    }
    const heightOf = (p) => dot(sub(p, root), finDir)
    const finOptions = { spanOf: heightOf }
    foil([finAt(0), finAt(0.25), finAt(2.25), finAt(3.15)], finAxis, {
      ...finOptions,
      u1: 0.695,
    })
    foil([finAt(0), finAt(0.24)], finAxis, { ...finOptions, u0: 0.695, chord: 8 })
    foil([finAt(0.27), finAt(2.22)], finAxis, {
      ...finOptions,
      u0: 0.708,
      part: side < 0 ? 3 : 4,
      chord: 8,
    })
    foil([finAt(2.25), finAt(3.15)], finAxis, { ...finOptions, u0: 0.695, chord: 8 })
    const tip = finAt(3.15)
    loft(
      [
        [tip.le[2] - 0.25, tip.le[0], tip.le[1], 0.01, 0.01, 0.01, 2],
        [tip.le[2] - 0.7, tip.le[0], tip.le[1], 0.075, 0.08, 0.08, 2],
        [tip.te[2] - 0.05, tip.le[0], tip.le[1], 0.06, 0.065, 0.065, 2],
        [tip.te[2] - 0.35, tip.le[0], tip.le[1], 0.008, 0.008, 0.008, 2],
      ],
      { mat: FRAME, steps: 3, sides: 12 },
    )

    // All-moving stabilator.
    const stabAt = (x, y, le, te, t) => ({
      le: [x * side, y, le],
      te: [x * side, y, te],
      t,
    })
    foil(
      [
        stabAt(1.28, 0.04, -4.75, -7.6, 0.04),
        stabAt(4.3, -0.1, -7.2, -8.38, 0.028),
      ],
      up,
      { part: side < 0 ? 1 : 2, spanOf },
    )

    // F414 nozzle: collar, sixteen serrated flaps, liner and turbine face.
    const nozzle = side < 0 ? 9 : 10
    const cx = 0.74 * side
    const circle = (r, z, count = 64, notch = 0) =>
      Array.from({ length: count }, (_, j) => {
        const a = (j / count) * Math.PI * 2
        return [cx + r * Math.cos(a), r * Math.sin(a), z - (j % 4 === 2 ? notch : 0)]
      })
    const radial = (p) => [p[0] - cx, p[1], 0]
    grid(
      [circle(0.578, -6.75), circle(0.6, -6.92), circle(0.575, -7.12), circle(0.555, -7.28)],
      null,
      { mat: METAL, closed: true, hint: radial },
    )
    for (let k = 0; k < 16; k++) {
      const from = (k / 16) * Math.PI * 2,
        width = (Math.PI * 2) / 16
      const flap = (r, z, notch) =>
        Array.from({ length: 5 }, (_, j) => {
          const a = from + width * (0.04 + (0.92 * j) / 4)
          const lift = 1 + 0.012 * Math.sin((j / 4) * Math.PI)
          return [
            cx + r * lift * Math.cos(a),
            r * lift * Math.sin(a),
            z - notch * (1 - Math.abs(j - 2) / 2),
          ]
        })
      grid(
        [flap(0.548, -7.24, 0), flap(0.535, -7.7, 0), flap(0.47, -8.24, 0.1)],
        (i, j) => [k + j / 4, i / 2],
        { mat: METAL, part: nozzle, hint: radial, flat: true },
      )
    }
    // Corrugated ceramic liner, recessed behind the petal tips.
    grid(
      [
        [0.462, -8.22],
        [0.43, -8.08],
        [0.405, -7.94],
        [0.428, -7.86],
        [0.41, -7.76],
        [0.44, -7.68],
        [0.424, -7.58],
        [0.47, -7.42],
      ].map(([r, z]) =>
        Array.from({ length: 96 }, (_, j) => {
          const a = (j / 96) * Math.PI * 2
          const ridge = r - (j % 4 < 2 ? 0.014 : 0)
          return [cx + ridge * Math.cos(a), ridge * Math.sin(a), z]
        }),
      ),
      null,
      { mat: TURBINE, part: nozzle, closed: true, hint: (p) => mul(radial(p), -1), flat: true },
    )
    // Concentric V-gutter flameholder with radial struts.
    for (const [ring, tube] of [
      [0.265, 0.024],
      [0.13, 0.018],
    ])
      grid(
        Array.from({ length: 9 }, (_, i) => {
          const b = (i / 8) * Math.PI * 2
          return circle(ring + tube * Math.cos(b), -7.82 + tube * Math.sin(b), 48)
        }),
        null,
        {
          mat: FLAME,
          closed: true,
          hint: (p) => {
            const r = Math.hypot(p[0] - cx, p[1])
            return [(p[0] - cx) * (1 - ring / r), p[1] * (1 - ring / r), p[2] + 7.82]
          },
        },
      )
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2
      const at = (r, w) => [
        cx + r * Math.cos(a) - w * Math.sin(a),
        r * Math.sin(a) + w * Math.cos(a),
        -7.8,
      ]
      quad(at(0.1, -0.012), at(0.41, -0.012), at(0.41, 0.012), at(0.1, 0.012), FLAME)
    }
    grid(
      [circle(0.47, -7.42), circle(0.33, -7.4), circle(0.16, -7.4), circle(0.001, -7.75)],
      null,
      { mat: TURBINE, closed: true, hint: () => [0, 0, -1] },
    )

    // Tail-boom fairings outboard of the nozzles.
    loft(
      [
        [-4.6, 1.24 * side, -0.12, 0.02, 0.02, 0.02, 2],
        [-5.6, 1.26 * side, -0.1, 0.16, 0.2, 0.2, 2],
        [-7.0, 1.24 * side, -0.04, 0.09, 0.12, 0.12, 2],
        [-7.5, 1.22 * side, 0, 0.01, 0.01, 0.01, 2],
      ],
      { mat: PAINT, steps: 4, sides: 16 },
    )
  }

  // Cockpit tub, seat and pilot under the bubble.
  loft(
    [
      [5.85, 0, 0.46, 0.06, 0.08, 0.06, 2],
      [5.4, 0, 0.5, 0.36, 0.17, 0.08, 3],
      [4.4, 0, 0.54, 0.46, 0.16, 0.08, 3],
      [3.2, 0, 0.62, 0.4, 0.16, 0.08, 3],
      [2.6, 0, 0.7, 0.18, 0.2, 0.08, 2],
    ],
    { mat: DARK, sides: 32 },
  )
  // Ejection seat: bucket, cushioned back, side rails and a split headbox.
  loft(
    [
      [4.03, 0, 0.84, 0.002, 0.002, 0.002, 7],
      [4.025, 0, 0.84, 0.17, 0.28, 0.14, 7],
      [3.99, 0, 0.84, 0.195, 0.31, 0.16, 7],
      [3.86, 0, 0.84, 0.2, 0.32, 0.16, 7],
      [3.85, 0, 0.84, 0.002, 0.002, 0.002, 7],
    ],
    { mat: DARK, steps: 2, sides: 28 },
  )
  for (const side of [-1, 1]) {
    tube(
      [
        [0.205 * side, 0.68, 4.08],
        [0.205 * side, 1.0, 4.0],
        [0.17 * side, 1.27, 3.93],
      ],
      () => 0.02,
      FRAME,
    )
    loft(
      [
        [4.07, 0.085 * side, 1.16, 0.002, 0.002, 0.002, 5],
        [4.064, 0.085 * side, 1.16, 0.05, 0.088, 0.088, 5],
        [4.035, 0.085 * side, 1.16, 0.066, 0.104, 0.104, 5],
        [3.9, 0.085 * side, 1.17, 0.07, 0.115, 0.11, 5],
        [3.89, 0.085 * side, 1.17, 0.002, 0.002, 0.002, 5],
      ],
      { mat: DARK, steps: 2, sides: 20 },
    )
  }
  tube(
    [-0.06, -0.03, 0.03, 0.06].map((x) => [
      x,
      1.315 - Math.abs(x) * 0.5,
      4.0,
    ]),
    () => 0.011,
    STRAP,
  )

  // Torso, flying arms, survival vest and the four-point harness.
  loft(
    [
      [4.02, 0, 0.82, 0.14, 0.13, 0.15, 3],
      [4.13, 0, 0.83, 0.205, 0.16, 0.17, 3],
      [4.26, 0, 0.82, 0.2, 0.145, 0.17, 2.8],
      [4.36, 0, 0.79, 0.15, 0.11, 0.13, 2.6],
      [4.42, 0, 0.77, 0.08, 0.06, 0.08, 2.2],
      [4.44, 0, 0.76, 0.002, 0.002, 0.002, 2],
    ],
    { mat: SUIT, steps: 5, sides: 40 },
  )
  ellipsoid([0, 0.965, 4.17], [0.085, 0.05, 0.075], SUIT, 18, 28)
  for (const side of [-1, 1]) {
    ellipsoid([0.2 * side, 0.905, 4.18], [0.085, 0.082, 0.09], SUIT, 18, 28)
    tube(
      [
        [0.225 * side, 0.9, 4.18],
        [0.275 * side, 0.79, 4.27],
        [0.27 * side, 0.7, 4.38],
        [0.24 * side, 0.69, 4.52],
        [0.2 * side, 0.71, 4.64],
      ],
      (t) => 0.066 - 0.026 * t + 0.004 * Math.sin(t * 46),
      SUIT,
    )
    // Gloved fists closed around the stick and throttle.
    ellipsoid([0.192 * side, 0.722, 4.675], [0.034, 0.026, 0.042], GLOVE, 14, 20)
    for (let k = 0; k < 4; k++) {
      const z = 4.668 + k * 0.017,
        y = 0.728 - k * 0.006
      tube(
        [
          [0.215 * side, y, z],
          [0.196 * side, y + 0.026, z + 0.016],
          [0.168 * side, y + 0.014, z + 0.022],
          [0.166 * side, y - 0.018, z + 0.014],
        ],
        (t) => 0.0098 * (1 - 0.3 * t ** 6),
        GLOVE,
      )
    }
    tube(
      [
        [0.18 * side, 0.64, 4.72],
        [0.182 * side, 0.72, 4.705],
        [0.18 * side, 0.768, 4.695],
      ],
      (t) => 0.013 + 0.005 * t,
      DARK,
    )
    // Thighs run forward under the instrument coaming.
    tube(
      [
        [0.09 * side, 0.68, 4.25],
        [0.115 * side, 0.685, 4.55],
        [0.12 * side, 0.67, 4.95],
      ],
      (t) => 0.085 - 0.018 * t,
      SUIT,
    )
    tube(
      [
        [0.085 * side, 1.0, 4.1],
        [0.1 * side, 0.985, 4.2],
        [0.098 * side, 0.94, 4.315],
        [0.085 * side, 0.86, 4.385],
        [0.05 * side, 0.75, 4.42],
      ],
      () => 0.017,
      STRAP,
      [1.5, 0.55],
    )
    ellipsoid([0.095 * side, 0.915, 4.35], [0.024, 0.018, 0.012], BUCKLE, 8, 12)
    // Survival-vest pouches.
    loft(
      [
        [4.402, 0.125 * side, 0.8, 0.002, 0.002, 0.002, 6],
        [4.396, 0.125 * side, 0.8, 0.03, 0.043, 0.038, 6],
        [4.3, 0.125 * side, 0.8, 0.036, 0.05, 0.045, 6],
      ],
      { mat: SUIT, steps: 2, sides: 20 },
    )
  }

  // HGU-style helmet. Angles run around the vertical axis from straight ahead.
  const head = [0, 1.135, 4.3]
  const shell = (radii, from, to, mat, { lift = 0, edge = 0.008, squash = 0 } = {}) => {
    const ni = 26,
      nj = 40
    const at = (i, j, grow) => {
      const u = i / ni,
        v = j / nj
      const azimuth = lerp(from[0], to[0], v)
      const dip = squash * Math.cos(azimuth) ** 6
      const elevation = lerp(from[1] + dip, to[1], u)
      const r = Math.cos(elevation)
      return [
        head[0] + (radii[0] + grow) * r * Math.sin(azimuth),
        head[1] + (radii[1] + grow) * Math.sin(elevation),
        head[2] + (radii[2] + grow) * r * Math.cos(azimuth),
      ]
    }
    const out = (p) => sub(p, head)
    const full = to[0] - from[0] > 6.28
    const rows = Array.from({ length: ni + 1 }, (_, i) =>
      Array.from({ length: nj + 1 }, (_, j) => at(i, j, lift)),
    )
    grid(rows, null, { mat, hint: out })
    const rim = (inner, outer) =>
      grid([outer, inner], null, { mat, hint: (p) => sub(p, head) })
    rim(
      rows[0].map((_, j) => at(0, j, lift - edge)),
      rows[0],
    )
    if (full) return
    rim(
      rows[ni].map((_, j) => at(ni, j, lift - edge)),
      rows[ni],
    )
    for (const j of [0, nj])
      rim(
        rows.map((_, i) => at(i, j, lift - edge)),
        rows.map((r) => r[j]),
      )
  }
  const size = [0.128, 0.142, 0.158]
  const turn = Math.PI
  // The open face sits behind the visor. Ear cups bulge below the temples.
  shell(size, [-turn, -0.62], [turn, 1.5], HELMET, { squash: 0.5 })
  shell(size, [0.95, -0.95], [2 * turn - 0.95, -0.55], HELMET)
  ellipsoid([0, 1.13, 4.3], [0.112, 0.125, 0.138], DARK, 20, 28)
  for (const side of [-1, 1]) {
    ellipsoid([0.116 * side, 1.1, 4.29], [0.026, 0.05, 0.048], HELMET, 16, 24)
    ellipsoid([0.139 * side, 1.15, 4.345], [0.011, 0.017, 0.017], BUCKLE, 10, 16)
  }
  // Mirrored visor below its raised housing and centre track.
  shell(size, [-1.28, -0.3], [1.28, 0.5], VISOR, { lift: 0.0075, squash: 0.2 })
  shell(size, [-1.36, 0.46], [1.36, 0.98], HOUSING, { lift: 0.015, edge: 0.018 })
  shell(size, [-0.13, 0.95], [0.13, 1.42], HOUSING, { lift: 0.01, edge: 0.012 })
  ellipsoid([0, 1.262, 4.42], [0.014, 0.011, 0.016], BUCKLE, 10, 14)

  // Oxygen mask: hard shell, exhalation valve, bayonets and a ribbed hose.
  loft(
    [
      [4.485, 0, 1.052, 0.016, 0.018, 0.022, 2.4],
      [4.478, 0, 1.053, 0.032, 0.034, 0.038, 2.6],
      [4.455, 0, 1.058, 0.048, 0.05, 0.05, 2.6],
      [4.42, 0, 1.065, 0.064, 0.056, 0.056, 2.5],
      [4.37, 0, 1.068, 0.078, 0.05, 0.054, 2.5],
    ],
    { mat: MASK, steps: 5, sides: 40 },
  )
  ellipsoid([0, 1.052, 4.484], [0.017, 0.017, 0.008], BUCKLE, 10, 20)
  for (const side of [-1, 1]) {
    tube(
      [
        [0.06 * side, 1.07, 4.43],
        [0.098 * side, 1.078, 4.395],
        [0.122 * side, 1.085, 4.345],
      ],
      () => 0.012,
      STRAP,
      [1, 0.6],
    )
    ellipsoid([0.122 * side, 1.087, 4.348], [0.012, 0.016, 0.018], BUCKLE, 8, 14)
  }
  tube(
    [
      [0, 1.02, 4.462],
      [0.012, 0.965, 4.49],
      [0.05, 0.9, 4.475],
      [0.105, 0.83, 4.44],
      [0.15, 0.74, 4.4],
    ],
    (t) => 0.0195 + 0.0032 * Math.sign(Math.sin(t * 150)),
    HOSE,
    [1, 1],
    96,
  )
  ellipsoid([0, 0.78, 5.15], [0.24, 0.14, 0.2], DARK)
  quad([-0.11, 0.9, 5.22], [0.11, 0.9, 5.22], [0.09, 1.08, 5.14], [-0.09, 1.08, 5.14], GLASS)

  // Bubble canopy: [z, sill, halfWidth, height].
  const canopy = spline(
    [
      [6.75, 0.52, 0.03, 0.04],
      [6.2, 0.53, 0.32, 0.3],
      [5.5, 0.55, 0.47, 0.59],
      [4.7, 0.57, 0.53, 0.82],
      [3.9, 0.62, 0.52, 0.77],
      [3.1, 0.68, 0.45, 0.6],
      [2.4, 0.76, 0.32, 0.3],
      [2.05, 0.8, 0.14, 0.08],
    ],
    8,
  )
  const arch = ([z, sill, w, h], grow = 0) =>
    Array.from({ length: 33 }, (_, j) => {
      const a = (j / 32) * Math.PI
      const c = Math.cos(a)
      return [
        (w + grow) * Math.sign(c) * Math.abs(c) ** 0.92,
        sill + (h + grow) * Math.sin(a) ** 0.9,
        z,
      ]
    })
  const dome = (p) => [p[0], p[1] - 0.6, 0]
  grid(
    canopy.map((s) => arch(s)),
    null,
    { mat: GLASS, hint: dome },
  )
  for (const [from, to] of [
    [5.58, 5.46],
    [2.98, 2.82],
  ]) {
    const at = (z) => {
      const i = canopy.findIndex((s) => s[0] <= z)
      const a = canopy[i - 1],
        b = canopy[i]
      return mix(a, b, (a[0] - z) / (a[0] - b[0]))
    }
    grid([arch(at(from), 0.012), arch(at(to), 0.012)], null, {
      mat: FRAME,
      hint: dome,
    })
  }
  for (const side of [-1, 1]) {
    const rail = (lift, grow) =>
      canopy.map(([z, sill, w]) => [side * (w + grow), sill + lift, z])
    grid([rail(-0.05, 0.012), rail(0.06, 0.018)], null, {
      mat: FRAME,
      hint: () => [side, 0.2, 0],
    })
  }

  // Blade antennas and arrester hook.
  for (const [z, y, h] of [
    [1.15, 0.88, 0.34],
    [-1.25, 0.72, 0.24],
    [2.2, -0.68, -0.28],
  ])
    foil(
      [
        { le: [0, y, z], te: [0, y, z - 0.45], t: 0.07 },
        { le: [0, y + h, z - 0.22], te: [0, y + h, z - 0.47], t: 0.06 },
      ],
      [1, 0, 0],
      { mat: FRAME, chord: 6 },
    )
  loft(
    [
      [-3.6, 0, -0.44, 0.05, 0.05, 0.05, 2],
      [-6.9, 0, -0.36, 0.045, 0.045, 0.045, 2],
      [-7.3, 0, -0.42, 0.08, 0.06, 0.06, 3],
    ],
    { mat: FRAME, steps: 2, sides: 10 },
  )

  const welds = new Map()
  for (let i = 0; i < opaque.length; i += 10) {
    const material = opaque[i + 6]
    if (material !== PAINT && material !== RADOME && material !== WING) continue
    const key = [0, 1, 2].map((k) => Math.round(opaque[i + k] * 500)).join()
    if (!welds.has(key)) welds.set(key, [])
    welds.get(key).push(i)
  }
  for (const shared of welds.values()) {
    const normals = shared.map((i) => opaque.slice(i + 3, i + 6))
    shared.forEach((i, k) => {
      const smooth = unit(
        normals
          .filter((n) => dot(n, normals[k]) > 0.72)
          .reduce(add, [0, 0, 0]),
      )
      opaque.splice(i + 3, 3, ...smooth)
    })
  }

  return {
    data: new Float32Array(opaque.concat(glass)),
    opaque: opaque.length / 10,
    glass: glass.length / 10,
  }
}
