// F/A-18E Super Hornet in aircraft coordinates (metres, nose along +Z, right wing along +X).
// Adapted from Maverick's hornet.js with the cockpit seat centred at the launch origin (0, 0, 0),
// fixed forward windscreen + HUD, open rear cockpit bay for the animated canopy-blow &
// rocket-seat ejection in motion.blood, and twin glowing F414 afterburner plumes.
const PAINT = 0,
  RADOME = 1,
  GLASS = 2,
  METAL = 3,
  DARK = 4,
  TURBINE = 5,
  FRAME = 6,
  MISSILE = 7,
  LIP = 8,
  PORT = 9,
  STARBOARD = 10,
  WING = 11,
  FLAME = 12,
  SPINE = 13,
  HUD = 14,
  PLUME_OUTER = 15,
  PLUME_CORE = 16,
  ACCENT = 17

const ORIGIN_Y = -0.88
const ORIGIN_Z = -4.22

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
const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}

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

// Naval TPS PBR palette mapped onto drive.wgsl's enamel vertex-color shader.
// Values > 1.0 trigger enamel's HDR emissive bypass (afterburners, nav lights, HUD).
function shadeColor(mat, p, n) {
  const upper = smoothstep(-0.25, 0.45, n[1])
  let rgb
  switch (mat) {
    case PAINT: {
      // Tactical naval ghost-grey countershading (darker blue-grey top, lighter gull-grey belly).
      rgb = [lerp(0.38, 0.22, upper), lerp(0.42, 0.26, upper), lerp(0.46, 0.31, upper)]
      // Matte dark anti-glare panel ahead of the windscreen.
      if (n[1] > 0.52 && p[2] > 5.7 && p[2] < 7.8 && Math.abs(p[0]) < 0.32) {
        rgb = [0.055, 0.062, 0.072]
      }
      // Subtle aft soot near the twin F414 exhaust bays.
      const soot = smoothstep(-5.2, -7.4, p[2])
      if (soot > 0) rgb = mul(rgb, 1 - 0.32 * soot)
      break
    }
    case WING: {
      rgb = [lerp(0.39, 0.25, upper), lerp(0.43, 0.29, upper), lerp(0.48, 0.34, upper)]
      // Dark tactical stripe on the canted vertical fins & wingtip trim.
      if (p[1] > 2.45 && p[2] < -2.5) rgb = [0.09, 0.11, 0.145]
      break
    }
    case SPINE:
      rgb = [0.11, 0.135, 0.17]
      break
    case RADOME:
      rgb = [0.13, 0.15, 0.18]
      break
    case GLASS:
      // Gold-amber tinted forward windscreen canopy glass.
      rgb = [0.34, 0.25, 0.09]
      break
    case HUD:
      // Glowing emerald-cyan HUD combiner glass.
      rgb = [0.12, 1.85, 1.15]
      break
    case METAL:
      // Burned titanium F414 nozzle petals.
      rgb = [0.16, 0.17, 0.195]
      break
    case DARK:
      rgb = [0.032, 0.038, 0.048]
      break
    case TURBINE:
      // Glowing hot ceramic afterburner liner.
      rgb = [1.65, 0.56, 0.14]
      break
    case FLAME:
      // Incandescent V-gutter flameholder ring.
      rgb = [3.6, 1.9, 0.58]
      break
    case PLUME_OUTER:
      // Fiery orange-amber supersonic afterburner exhaust cone.
      rgb = [3.2, 0.88, 0.14]
      break
    case PLUME_CORE:
      // White-gold afterburner core & shock diamonds.
      rgb = [4.6, 2.7, 0.95]
      break
    case FRAME:
      rgb = [0.095, 0.11, 0.13]
      break
    case MISSILE:
      rgb = [0.58, 0.61, 0.64]
      break
    case LIP:
      rgb = [0.44, 0.48, 0.52]
      break
    case PORT:
      rgb = [4.6, 0.12, 0.06]
      break
    case STARBOARD:
      rgb = [0.08, 4.2, 0.48]
      break
    case ACCENT:
      rgb = [0.92, 0.62, 0.08]
      break
    default:
      rgb = [0.25, 0.29, 0.34]
  }
  // Compensate for drive.wgsl's legacy warm cargo-cabin glow on forward non-emissive surfaces
  // (local.z > 1.0 near xy = (0, 0.25)) so the Super Hornet nose stays crisp naval grey.
  if (Math.max(rgb[0], rgb[1]) <= 1) {
    const lz = p[2] + ORIGIN_Z
    const ly = p[1] + ORIGIN_Y
    const cabin =
      smoothstep(1, 3.1, lz) * (1 - smoothstep(1.4, 1.75, Math.hypot(p[0], ly - 0.25)))
    if (cabin > 0.001) {
      rgb = [rgb[0] / (1 + 0.55 * cabin), rgb[1] / (1 + 0.24 * cabin), rgb[2]]
    }
  }
  return rgb
}

export function transport() {
  const data = []

  function vertex(p, n, mat) {
    const rgb = shadeColor(mat, p, n)
    data.push(p[0], p[1] + ORIGIN_Y, p[2] + ORIGIN_Z, n[0], n[1], n[2], rgb[0], rgb[1], rgb[2])
  }

  // points[i][j]; normals are smoothed across the grid and oriented by hint(p).
  function grid(points, { mat, closed = false, hint, flat = false }) {
    const ni = points.length,
      nj = points[0].length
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
          [i, j],
          [i + 1, j],
          [i, k],
          [i, k],
          [i + 1, j],
          [i + 1, k],
        ]
        for (let t = 0; t < 6; t += 3) {
          const tri = corners.slice(t, t + 3)
          let face
          if (flat) {
            const [a, b, c] = tri.map(([r, q]) => points[r][q])
            face = unit(cross(sub(b, a), sub(c, a)))
            if (hint && dot(face, hint(a)) < 0) face = mul(face, -1)
          }
          for (const [r, q] of tri) {
            vertex(points[r][q], face ?? mul(normals[r][q], s), mat)
          }
        }
      }
  }

  // Superellipse loft: stations are [z, x, y, halfWidth, top, bottom, exponent, cant].
  function loft(stations, { mat, steps = 5, sides = 36, warp }) {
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
    grid(points, {
      mat,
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
  function foil(stations, axis, { mat = WING, u0 = 0, u1 = 1, caps = true, chord = 16 } = {}) {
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
      for (let k = 0; k < 4; k++) {
        const a = stations[i],
          b = stations[i + 1],
          t = k / 4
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
    grid(top, { mat, hint: () => axis })
    grid(bottom, { mat, hint: () => mul(axis, -1) })
    const back = unit(sub(stations[0].te, stations[0].le))
    for (const [edge, direction] of [
      [0, mul(back, -1)],
      [chord, back],
    ])
      if (us[edge] > 0.001 && us[edge] < 0.999)
        grid([top.map((r) => r[edge]), bottom.map((r) => r[edge])], {
          mat: DARK,
          hint: () => direction,
        })
    if (caps) {
      const outward = unit(sub(sections.at(-1).le, sections[0].le))
      for (const [row, sign] of [
        [0, -1],
        [sections.length - 1, 1],
      ])
        grid([top[row], bottom[row]], {
          mat,
          hint: () => mul(outward, sign),
        })
    }
  }

  function quad(a, b, c, d, mat) {
    const n = unit(cross(sub(b, a), sub(d, a)))
    for (const p of [a, b, c, a, c, d]) vertex(p, n, mat)
  }

  function ellipsoid(center, radii, mat, rings = 10, sides = 16) {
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
    grid(points, { mat, closed: true, hint: (p) => sub(p, center) })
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
    { mat: RADOME, sides: 44 },
  )
  loft(
    [[6.9, 0, -0.04, 0.53, 0.5, 0.52, 2.15], ...body.filter((s) => s[0] < 6.9)],
    { mat: PAINT, sides: 48 },
  )
  // Blended deck joining fuselage to both engine nacelles.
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
    { mat: PAINT, sides: 44 },
  )
  // Dark tactical dorsal spine behind the cockpit.
  loft(
    [
      [2.75, 0, 0.56, 0.34, 0.42, 0.3, 2.2],
      [1.6, 0, 0.5, 0.4, 0.4, 0.3, 2.3],
      [0, 0, 0.46, 0.32, 0.33, 0.3, 2.2],
      [-2.2, 0, 0.42, 0.18, 0.18, 0.2, 2],
      [-3.6, 0, 0.36, 0.02, 0.03, 0.03, 2],
    ],
    { mat: SPINE, sides: 32 },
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
      const fade = Math.max(0, 1 - index / 5)
      return [
        p[0],
        p[1],
        p[2] +
          fade * ((p[1] + 0.25) * 0.85 - (p[0] * side - 1.2) * 0.35) -
          depth,
      ]
    }
    const shell = loft(nacelle, { mat: PAINT, sides: 40, warp: rake(0) })
    const mouth = shell[0]
    const centre = [1.2 * side, -0.25]
    const inset = (p, k, dz) => [
      centre[0] + (p[0] - centre[0]) * k,
      centre[1] + (p[1] - centre[1]) * k,
      p[2] + dz,
    ]
    grid(
      [mouth, mouth.map((p) => inset(p, 0.965, 0.03)), mouth.map((p) => inset(p, 0.88, -0.04))],
      { mat: LIP, closed: true, hint: () => [0, 0, 1] },
    )
    grid(
      [0, 1, 2, 3].map((i) =>
        mouth.map((p) => inset(p, 0.88 - i * 0.1, -0.04 - i * 0.6)),
      ),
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
      { mat: DARK, closed: true, hint: () => [0, 0, 1] },
    )
    // Boundary-layer diverter plate between intake and forebody.
    quad(m([0.74, 0.18, 3.3]), m([0.78, -0.52, 2.8]), m([0.74, -0.5, 1]), m([0.7, 0.2, 1]), DARK)

    // Leading-edge extension (LEX strakes).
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
      4,
    )
    for (const upper of [1, -1]) {
      const points = edge.map(([z, outer]) => {
        const inner = Math.min(0.42, outer - 0.06)
        return Array.from({ length: 10 }, (_, j) => {
          const t = j / 9,
            x = lerp(inner, outer, t)
          const centreY = 0.3 - 0.05 * t
          const half = (0.015 + 0.17 * (1 - t) ** 1.6) * Math.min(1, (7.2 - z) * 0.5)
          return [x * side, centreY + upper * half * (upper > 0 ? 1 : 0.6), z]
        })
      })
      grid(points, { mat: PAINT, hint: () => [0, upper, 0] })
    }

    // Main swept wing: dogtooth snag at mid-span, flaps & ailerons.
    const height = (x) => 0.27 - (x - 1.5) * 0.038
    const leading = (x, snag) => 1.5 - (x - 1.5) * 0.49 + snag
    const trailing = (x) => -2.95 + (x - 1.5) * 0.055
    const wingAt = (x, snag, t) => ({
      le: [x * side, height(x), leading(x, snag)],
      te: [x * side, height(x), trailing(x)],
      t,
    })
    const up = [0, 1, 0]
    foil([wingAt(1.5, 0, 0.055), wingAt(4.4, 0, 0.044)], up, { u1: 0.745 })
    foil([wingAt(4.4, 0.26, 0.044), wingAt(6.55, 0.26, 0.034)], up, { u1: 0.745 })
    foil([wingAt(1.5, 0, 0.055), wingAt(2.05, 0, 0.052)], up, { u0: 0.745, chord: 6 })
    foil([wingAt(2.08, 0, 0.052), wingAt(4.38, 0, 0.044)], up, { u0: 0.755, chord: 6 })
    foil([wingAt(4.43, 0.26, 0.044), wingAt(6.55, 0.26, 0.034)], up, { u0: 0.755, chord: 6 })

    // Wingtip launch rail and AIM-9 Sidewinder.
    const tipY = height(6.55)
    loft(
      [
        [-0.35, 6.62 * side, tipY, 0.01, 0.01, 0.01, 4],
        [-0.65, 6.62 * side, tipY, 0.075, 0.085, 0.085, 4],
        [-2.7, 6.62 * side, tipY, 0.075, 0.085, 0.085, 4],
        [-2.95, 6.62 * side, tipY, 0.01, 0.01, 0.01, 4],
      ],
      { mat: FRAME, steps: 2, sides: 10 },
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
      { mat: MISSILE, steps: 2, sides: 12 },
    )
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 4 + (k * Math.PI) / 2,
        d = [Math.cos(a), Math.sin(a), 0]
      const at = (r, z) => [mx + d[0] * r, tipY + d[1] * r, z]
      quad(at(0.06, -2.45), at(0.25, -2.75), at(0.25, -2.94), at(0.06, -2.94), MISSILE)
      quad(at(0.06, -0.28), at(0.16, -0.48), at(0.16, -0.6), at(0.06, -0.62), FRAME)
    }
    // Glowing port (red) & starboard (green) wingtip nav lights.
    ellipsoid([6.66 * side, tipY + 0.095, -0.62], [0.06, 0.045, 0.14], side < 0 ? PORT : STARBOARD, 6, 10)

    // Twin canted vertical stabilizers + rudders + squadron amber fin-cap flash.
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
    foil([finAt(0), finAt(0.25), finAt(2.25), finAt(3.15)], finAxis, { u1: 0.695 })
    foil([finAt(0), finAt(0.24)], finAxis, { u0: 0.695, chord: 6 })
    foil([finAt(0.27), finAt(2.22)], finAxis, { u0: 0.708, chord: 6 })
    foil([finAt(2.25), finAt(3.15)], finAxis, { u0: 0.695, chord: 6 })
    const tip = finAt(3.15)
    loft(
      [
        [tip.le[2] - 0.25, tip.le[0], tip.le[1], 0.01, 0.01, 0.01, 2],
        [tip.le[2] - 0.7, tip.le[0], tip.le[1], 0.075, 0.08, 0.08, 2],
        [tip.te[2] - 0.05, tip.le[0], tip.le[1], 0.06, 0.065, 0.065, 2],
        [tip.te[2] - 0.35, tip.le[0], tip.le[1], 0.008, 0.008, 0.008, 2],
      ],
      { mat: ACCENT, steps: 2, sides: 10 },
    )
    // Anti-collision strobe on vertical tail tip.
    ellipsoid([tip.le[0], tip.le[1] + 0.08, tip.te[2] - 0.15], [0.05, 0.05, 0.08], PORT, 6, 8)

    // All-moving horizontal stabilators.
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
    )

    // Twin F414 afterburner nozzles: collar, 16 serrated petals, glowing liner & flameholder.
    const cx = 0.74 * side
    const circle = (r, z, count = 40, notch = 0) =>
      Array.from({ length: count }, (_, j) => {
        const a = (j / count) * Math.PI * 2
        return [cx + r * Math.cos(a), r * Math.sin(a), z - (j % 4 === 2 ? notch : 0)]
      })
    const radial = (p) => [p[0] - cx, p[1], 0]
    grid(
      [circle(0.578, -6.75), circle(0.6, -6.92), circle(0.575, -7.12), circle(0.555, -7.28)],
      { mat: METAL, closed: true, hint: radial },
    )
    for (let k = 0; k < 16; k++) {
      const from = (k / 16) * Math.PI * 2,
        width = (Math.PI * 2) / 16
      const flap = (r, z, notch) =>
        Array.from({ length: 4 }, (_, j) => {
          const a = from + width * (0.04 + (0.92 * j) / 3)
          const lift = 1 + 0.012 * Math.sin((j / 3) * Math.PI)
          return [
            cx + r * lift * Math.cos(a),
            r * lift * Math.sin(a),
            z - notch * (1 - Math.abs(j - 1.5) / 1.5),
          ]
        })
      grid(
        [flap(0.548, -7.24, 0), flap(0.535, -7.7, 0), flap(0.47, -8.24, 0.1)],
        { mat: METAL, hint: radial, flat: true },
      )
    }
    // Glowing ceramic afterburner liner recessed behind petals.
    grid(
      [
        [0.46, -8.2],
        [0.425, -8.0],
        [0.41, -7.8],
        [0.46, -7.42],
      ].map(([r, z]) => circle(r, z, 36)),
      { mat: TURBINE, closed: true, hint: (p) => mul(radial(p), -1) },
    )
    // Incandescent flameholder rings.
    for (const [ring, rTube] of [
      [0.265, 0.024],
      [0.13, 0.018],
    ])
      grid(
        Array.from({ length: 7 }, (_, i) => {
          const b = (i / 6) * Math.PI * 2
          return circle(ring + rTube * Math.cos(b), -7.82 + rTube * Math.sin(b), 24)
        }),
        {
          mat: FLAME,
          closed: true,
          hint: (p) => {
            const r = Math.hypot(p[0] - cx, p[1])
            return [(p[0] - cx) * (1 - ring / r), p[1] * (1 - ring / r), p[2] + 7.82]
          },
        },
      )
    grid(
      [circle(0.46, -7.42, 24), circle(0.26, -7.44, 24), circle(0.01, -7.75, 24)],
      { mat: FLAME, closed: true, hint: () => [0, 0, -1] },
    )

    // Twin HDR Afterburner Exhaust Cones (outer orange-amber plume + inner white-gold shock diamonds).
    grid(
      [
        circle(0.39, -8.12, 24),
        circle(0.36, -8.75, 24),
        circle(0.26, -9.65, 24),
        circle(0.14, -10.55, 24),
        circle(0.015, -11.45, 24),
      ],
      { mat: PLUME_OUTER, closed: true, hint: radial },
    )
    grid(
      [
        circle(0.27, -8.08, 20),
        circle(0.21, -8.58, 20),
        circle(0.25, -8.98, 20),
        circle(0.14, -9.48, 20),
        circle(0.17, -9.85, 20),
        circle(0.01, -10.45, 20),
      ],
      { mat: PLUME_CORE, closed: true, hint: radial },
    )

    // Tail-boom fairings outboard of the nozzles.
    loft(
      [
        [-4.6, 1.24 * side, -0.12, 0.02, 0.02, 0.02, 2],
        [-5.6, 1.26 * side, -0.1, 0.16, 0.2, 0.2, 2],
        [-7.0, 1.24 * side, -0.04, 0.09, 0.12, 0.12, 2],
        [-7.5, 1.22 * side, 0, 0.01, 0.01, 0.01, 2],
      ],
      { mat: PAINT, steps: 3, sides: 14 },
    )
  }

  // Open cockpit tub, instrument coaming, glowing HUD combiner & fixed forward windscreen.
  // (The movable main bubble canopy & rocket ejection seat are animated live in motion.blood.)
  loft(
    [
      [5.85, 0, 0.46, 0.06, 0.08, 0.06, 2],
      [5.4, 0, 0.5, 0.36, 0.17, 0.08, 3],
      [4.4, 0, 0.54, 0.46, 0.16, 0.08, 3],
      [3.2, 0, 0.62, 0.4, 0.16, 0.08, 3],
      [2.6, 0, 0.7, 0.18, 0.2, 0.08, 2],
    ],
    { mat: DARK, sides: 24 },
  )
  // Glare shield & HUD housing.
  ellipsoid([0, 0.78, 5.15], [0.24, 0.14, 0.2], DARK, 8, 14)
  quad([-0.11, 0.9, 5.22], [0.11, 0.9, 5.22], [0.09, 1.09, 5.14], [-0.09, 1.09, 5.14], HUD)

  // Fixed forward windscreen + cockpit sill rails (rear bubble jettisons on ejection).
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
    6,
  )
  const arch = ([z, sill, w, h], grow = 0) =>
    Array.from({ length: 25 }, (_, j) => {
      const a = (j / 24) * Math.PI
      const c = Math.cos(a)
      return [
        (w + grow) * Math.sign(c) * Math.abs(c) ** 0.92,
        sill + (h + grow) * Math.sin(a) ** 0.9,
        z,
      ]
    })
  const dome = (p) => [p[0], p[1] - 0.6, 0]
  // Fixed forward windscreen section (z >= 5.48).
  const windscreen = canopy.filter((s) => s[0] >= 5.48)
  grid(
    windscreen.map((s) => arch(s)),
    { mat: GLASS, hint: dome },
  )
  // Forward windscreen bow frame & rear canopy deck bow.
  for (const [from, to] of [
    [5.58, 5.46],
    [2.32, 2.16],
  ]) {
    const at = (z) => {
      const i = canopy.findIndex((s) => s[0] <= z)
      const a = canopy[i - 1],
        b = canopy[i]
      return mix(a, b, (a[0] - z) / (a[0] - b[0]))
    }
    grid([arch(at(from), 0.014), arch(at(to), 0.014)], { mat: FRAME, hint: dome })
  }
  // Cockpit sill rails along both sides of the open bay.
  for (const side of [-1, 1]) {
    const rail = (lift, grow) =>
      canopy.map(([z, sill, w]) => [side * (w + grow), sill + lift, z])
    grid([rail(-0.05, 0.012), rail(0.06, 0.018)], {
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

  return new Float32Array(data)
}
