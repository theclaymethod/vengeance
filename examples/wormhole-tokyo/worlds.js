// World units are metres. Z increases along the route.
export const names = [
  'Kyoto Moss Shrine',
  'Tokyo Rain Alley',
  'Sea-Cave Limestone Grotto',
  'Concrete Pantheon',
]
export const beacons = [
  [-2.62, 1.44, 1.15],
  [2.62, 1.44, 1.15],
]
export const sub = (a, b) => a.map((v, i) => v - b[i])
export const add = (a, b) => a.map((v, i) => v + b[i])
export const mul = (a, s) => a.map((v) => v * s)
export const cross = ([x, y, z], [a, b, c]) => [y * c - z * b, z * a - x * c, x * b - y * a]
export const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1))
export const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0)

export function build(id) {
  let treeStart
  let seed = 93 + id,
    verts = []
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const tau = Math.PI * 2,
    brass = [0.38, 0.23, 0.08],
    black = [0.032, 0.036, 0.04],
    cedar = [0.22, 0.069, 0.026],
    basalt = [0.13, 0.145, 0.14],
    moss = [0.055, 0.18, 0.046],
    ivory = [0.66, 0.61, 0.52],
    paper = [1, 0.4, 0.095],
    blue = [0.015, 0.52, 1],
    red = [1, 0.025, 0.075]
  const sides = [-1, 1]
  // Surface IDs match scene.wgsl. Each world is one interleaved draw.
  const floor = 1,
    lamp = 2,
    wood = 3,
    leaf = 4,
    sign = 5,
    rock = 6,
    concrete = 7,
    tiles = 8,
    metal = 9,
    shoji = 10,
    canopy = 11,
    facade = 12,
    display = 13
  function tri(a, b, c, col, mat = 0) {
    let n = unit(cross(sub(b, a), sub(c, a)))
    for (let p of [a, b, c]) verts.push(...p, ...n, ...col, mat)
  }
  function quad(a, b, c, d, ...m) {
    tri(a, b, c, ...m)
    tri(a, c, d, ...m)
  }
  function block(lo, hi, ...m) {
    for (let j = 0; j < 4; j++) {
      let k = (j + 1) % 4
      quad(lo[j], lo[k], hi[k], hi[j], ...m)
    }
    quad(...lo, ...m)
    quad(...hi, ...m)
  }
  function box(x, y, z, w, h, d, ...m) {
    let plane = (t) =>
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([a, b]) => [x + a * w * 0.5, t, z + b * d * 0.5])
    block(plane(y - h / 2), plane(y + h / 2), ...m)
  }
  function pillar(x, y, z, r, h, end, n, col, mat = 0, rot = 0, lean = 0) {
    let ring = (s, t, o) =>
      Array.from({ length: n }, (_, j) => [
        x + o + s * Math.cos((j * tau) / n + rot),
        t,
        z + s * Math.sin((j * tau) / n + rot),
      ])
    let a = ring(r, y, 0),
      b = ring(end, y + h, lean)
    for (let j = 0; j < n; j++) {
      let k = (j + 1) % n
      quad(a[j], a[k], b[k], b[j], col, mat)
      tri(b[k], b[j], [x + lean, y + h, z], col, mat)
    }
  }
  function rod(a, b, r, col, mat = metal, n = 7) {
    const axis = unit(sub(b, a))
    const h = unit(cross(axis, Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]))
    const v = cross(axis, h)
    const edge = (p, i) =>
      add(p, add(mul(h, r * Math.cos((i * tau) / n)), mul(v, r * Math.sin((i * tau) / n))))
    for (let i = 0; i < n; i++)
      quad(edge(a, i), edge(b, i), edge(b, i + 1), edge(a, i + 1), col, mat)
  }
  function lantern(x, y, z, r, col) {
    const parts = [
      [-1.37, 0.52],
      [-1.15, 0.52],
      [-0.96, 0.82],
      [-0.58, 0.97],
      [0, 1],
      [0.58, 0.97],
      [0.96, 0.82],
      [1.15, 0.52],
      [1.37, 0.52],
    ]
    for (let j = 1; j < parts.length; j++) {
      const [a, ra] = parts[j - 1],
        [b, rb] = parts[j]
      const cap = j === 1 || j === 8
      pillar(
        x,
        y + a * r,
        z,
        r * ra,
        r * (b - a),
        r * rb,
        16,
        cap ? black : col,
        cap ? metal : lamp,
      )
    }
  }
  function stoneLight(x, z) {
    for (const [y, r, h, e, col, mat] of [
      [0, 0.52, 0.18, 0.48, basalt],
      [0.18, 0.45, 0.14, 0.24, moss],
      [0.32, 0.2, 0.78, 0.145, basalt],
      [1.1, 0.22, 0.18, 0.45, basalt],
      [1.28, 0.46, 0.1, 0.44, moss],
      [1.38, 0.26, 0.45, 0.26, paper, lamp],
      [1.83, 0.6, 0.08, 0.55, basalt],
      [1.91, 0.55, 0.15, 0.29, moss],
      [2.06, 0.29, 0.17, 0.1, basalt],
      [2.23, 0.12, 0.11, 0.14, basalt],
      [2.34, 0.14, 0.16, 0, moss],
    ])
      pillar(x, y, z, r, h, e, 6, col, mat)
    for (let k = 0; k < 6; k++)
      pillar(
        x + 0.27 * Math.cos((tau * k) / 6),
        1.37,
        z + 0.27 * Math.sin((tau * k) / 6),
        0.053,
        0.49,
        0.053,
        6,
        basalt,
      )
  }
  function shrine() {
    // Deep eaves and paper screens along the two covered walks.
    for (const s of sides) {
      for (let j = -3; j <= 4; j++) {
        const z = 4 * j
        box(s * 5.7, 0.32, z, 2.6, 0.64, 3.98, basalt)
        box(s * 5.38, 2.1, z, 0.16, 2.9, 4, [0.88, 0.52, 0.23], shoji)
        for (const offset of [-1.82, -0.12, 1.67]) {
          for (let k = 0; k < 5; k++)
            box(s * 5.19, 2.12, z + offset + 0.064 * k, 0.09, 2.4, 0.046, black, wood)
        }
        for (const h of [0.66, 0.84, 3.28, 3.54, 3.79]) box(s * 5, h, z, 1.36, 0.14, 4, cedar, wood)
        for (const q of [-1.94, 0]) box(s * 4.61, 2, z + q, 0.25, 3.5, 0.23, cedar, wood)
        for (let k = 0; k < 16; k++) {
          const zz = z - 2 + k * 0.25
          rod([s * 3.66, 3.53, zz], [s * 6.7, 4.81, zz], 0.075, cedar, wood, 5)
          rod([s * 3.55, 3.68, zz], [s * 6.7, 4.99, zz], 0.138, black, metal, 7)
        }
        box(s * 3.64, 3.59, z, 0.17, 0.19, 4, black, metal)
        rod([s * 3.93, 2.72, z], [s * 3.93, 3.75, z], 0.021, black)
        lantern(s * 3.93, 2.57, z, 0.32, paper)
        for (const dh of [-0.4, 0.4])
          pillar(s * 3.93, 2.54 + dh, z, 0.19, 0.057, 0.19, 16, black, metal)
        for (let k = 0; k < 8; k++) {
          const a = (tau * k) / 8
          const pt = (r, h) => [s * 3.93 + r * Math.cos(a), 2.57 + h, z + r * Math.sin(a)]
          for (const side of sides) {
            rod(pt(0.323, 0), pt(0.305, side * 0.23), 0.004, black, metal, 3)
            rod(pt(0.305, side * 0.23), pt(0.179, side * 0.38), 0.005, black, metal, 3)
          }
        }
        if ((j + s) % 2 === 0) stoneLight(s * 3.58, z + 1.25)
        for (let k = 0; k < 35; k++) {
          const pos = [s * (3.25 + rand() * 1.18), rand() * 0.19, z + rand() * 4 - 2]
          const sz = 0.095 + rand() * 0.32
          pillar(pos[0], -0.04, pos[2], sz, sz * 0.7, sz * 0.68, 7, mul(moss, 0.4 + rand()))
          for (let l = 0; l < 16; l++) {
            const a = rand() * tau,
              dx = Math.cos(a),
              dz = Math.sin(a)
            const tip = add(pos, [dx * sz * 1.35, sz * (0.5 + rand()), dz * sz * 1.35])
            tri(
              add(pos, [-dz * 0.028, 0, dx * 0.028]),
              add(pos, [dz * 0.028, 0, -dx * 0.028]),
              tip,
              mul(moss, 0.5 + rand() * 2),
              leaf,
            )
          }
        }
      }
    }
    // A curved kasagi, tie beam and tapered torii posts.
    for (const z of [8.8, 15, -10]) {
      for (const s of sides) {
        pillar(s * 2.94, 0, z, 0.29, 5.76, 0.205, 20, cedar, wood, 0, -s * 0.23)
        pillar(s * 2.94, 0, z, 0.34, 0.86, 0.32, 20, black, metal)
        for (const h of [0.85, 4.54, 5.35])
          pillar(s * (2.94 - 0.04 * h), h, z, 0.28, 0.1, 0.28, 20, brass, metal)
      }
      box(0, 4.92, z, 7.54, 0.29, 0.27, cedar, wood)
      box(0, 5.32, z, 0.52, 0.86, 0.25, cedar, wood)
      for (let k = -18; k < 18; k++) {
        const row = (i, h, w) => [i * 0.24, h + 0.43 * (i / 18) ** 4, z + w]
        for (const [h, t, w, col] of [
          [5.54, 0.29, 0.26, cedar],
          [5.83, 0.16, 0.39, black],
        ]) {
          const face = (i) => [row(i, h, -w), row(i, h, w), row(i, h + t, w), row(i, h + t, -w)]
          block(face(k), face(k + 1), col, wood)
        }
      }
    }
    treeStart = verts.length / 10
    for (let j = 0; j < 68; j++) {
      const x = (rand() - 0.5) * 39,
        z = rand() > 0.35 ? 13 + rand() * 22 : -12 - rand() * 15
      const h = 9 + rand() * 17
      pillar(x, 0, z, 0.13 + rand() * 0.51, h, 0.08, 7, black, wood, 0, rand() * 1.7 - 0.85)
      for (let l = 0; l < 9; l++) {
        const a = rand() * tau
        const p = [x, 3 + rand() * (h - 4), z]
        const q = add(p, [Math.cos(a) * 3, rand() * 1.8, Math.sin(a) * 3])
        rod(p, q, 0.05, black, wood, 4)
        for (let k = 0; k < 6; k++) {
          const b = add(q, [rand() * 2 - 1, rand() - 0.5, rand() * 2 - 1])
          const green = mul(moss, 0.29 + rand() * 0.53)
          for (let j = 0; j < 7; j++) {
            const point = (t) =>
              add(b, [Math.cos(t) * 1.46, Math.sin(t) * 0.86, Math.sin(t * 2) * 0.27])
            tri(b, point((j * tau) / 7), point(((j + 1) * tau) / 7), green, leaf)
          }
        }
      }
    }
  }
  // The last atlas column holds a horizontal label turned on its side.
  function placard(x, y, z, w, h, side, index, turned = false) {
    for (const [u, v] of [
      [0, 0],
      [0, 1],
      [1, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ])
      verts.push(
        x - side * (u - 0.5) * w,
        y + (0.5 - v) * h,
        z,
        0,
        0,
        side,
        ...(turned ? [v, 1 - u] : [u, v]),
        index,
        sign,
      )
  }
  function alley() {
    for (const s of sides) {
      const neon = s > 0 ? red : blue
      // Continue the street behind the exit without reseeding the fitted view.
      const streetSeed = seed
      for (let j = -6; j <= 6; j++) {
        if (j === -3) seed = streetSeed
        const z = j * 4,
          high = 8 + rand() * 11
        box(s * 5.62, high / 2, z, 2, high, 4, mul(ivory, 0.2 + rand() * 0.42), tiles)
        box(s * 4.4, 0.11, z, 0.95, 0.22, 4, basalt)
        box(s * 4.23, 1.56, z, 0.24, 2.65, 3.4, black, metal)
        if ((j + s + 3) % 3 === 0) {
          for (let k = 0; k < 37; k++)
            box(
              s * 4.03,
              0.26 + k * 0.067,
              z,
              0.098,
              0.054,
              3.28,
              mul(basalt, 0.42 + rand() * 0.54),
              metal,
            )
        }
        for (let k = -2; k <= 2; k++) {
          box(
            s * 4.09,
            1.7,
            z + k * 0.61,
            0.08,
            2.1,
            0.55,
            k === -1 ? paper : mul(neon, 0.28),
            shoji,
          )
        }
        for (const h of [4.5, 7.5, 10.5]) {
          if (h >= high) continue
          box(s * 4.51, h, z, 0.22, 1.65, 3.3, black, metal)
          for (let k = -2; k <= 2; k++)
            box(
              s * 4.38,
              h,
              z + k * 0.61,
              0.08,
              1.46,
              0.54,
              rand() < 0.3 ? mul(paper, 0.48) : [0.02, 0.035, 0.06],
              shoji,
            )
          box(s * 4.18, h - 0.97, z, 0.94, 0.16, 3.53, basalt)
        }
        for (let k = 0; k < 3; k++) {
          const x = s * (4.06 + k * 0.17)
          rod([x, 0, z - 1.86], [x, high, z - 1.86], 0.052 + k * 0.015, basalt)
          for (const h of [0.5, 2.4, 3.8, 6.8])
            pillar(x, h, z - 1.86, 0.103, 0.072, 0.103, 8, black, metal)
        }
        const tint = (j + 3 + (s > 0 ? 1 : 0)) % 3 === 0 ? paper : neon
        quad(
          [s * 4.55, 3.45, z - 1.76],
          [s * 4.55, 3.45, z + 1.76],
          [s * 3.4, 2.94, z + 1.76],
          [s * 3.4, 2.94, z - 1.76],
          mul(tint, 0.32),
          canopy,
        )
        box(s * 3.41, 2.8, z, 0.08, 0.3, 3.54, mul(tint, 0.37), canopy)
        box(s * 3.51, 2.85, z, 0.06, 0.064, 3.36, tint, lamp)
        if (j % 2 === 0)
          for (let k = -1; k <= 1; k++)
            lantern(s * 3.65, 2.28, z + k * 0.72, 0.23, [1, 0.105, 0.025])
        const x = s * (3.34 + 0.33 * rand()),
          y = 4.95 + rand() * 1.1
        box(x, y, z + 0.68, 1.04, 3.23, 0.23, black, metal)
        const index = ((j + 6 + (s > 0 ? 1 : 0)) % 3) + (s > 0 ? 3 : 0)
        for (const side of sides) placard(x, y, z + 0.68 + side * 0.13, 1, 3.19, side, index)
        for (const h of [y - 1.2, y + 1.2])
          rod([x, h, z + 0.68], [s * 4.73, h, z + 0.68], 0.068, black)
        // Louvered air conditioning unit and utility cabinets.
        const dx = s * 3.85
        box(dx, 3.91, z - 0.86, 0.69, 0.77, 1.27, basalt, metal)
        for (let k = 0; k < 19; k++)
          box(s * 3.483, 3.63 + k * 0.032, z - 0.86, 0.065, 0.019, 1.08, black, metal)
        for (let k = 0; k < 2; k++) {
          box(s * 3.96, 0.58 + k * 0.26, z + 1.61, 0.39, 0.49, 0.42, basalt, metal)
          box(s * 3.74, 0.67 + k * 0.26, z + 1.61, 0.05, 0.074, 0.26, black, metal)
        }
        for (const h of [3.39, 6.8, 6.99]) rod([s * 4, h, z - 2], [s * 4, h, z + 2], 0.053, black)
      }
    }
    for (let j = 0; j < 27; j++) {
      const z = rand() * 21 + 3,
        height = 6.55 + rand() * 4,
        slope = rand() * 3 - 1.5
      const knot = (k) => [k, height + k * slope * 0.24 + k * k * 0.061, z + 0.09 * k]
      for (let k = -5; k < 5; k++) rod(knot(k), knot(k + 1), 0.016, black, metal, 4)
    }
    junction()
  }
  // The cross street runs from z = 26 to 32. Everything past it closes the
  // view down the alley, which is all the Kyoto sphere shows from a distance.
  function junction() {
    const front = 32
    const white = [0.95, 0.86, 0.66]
    function tower(x0, x1, z, depth, high, tint) {
      const x = (x0 + x1) / 2,
        w = x1 - x0
      box(x, high / 2, z + depth / 2, w, high, depth, tint, facade)
      box(x, high + 0.18, z + depth / 2, w + 0.24, 0.36, depth + 0.24, black, metal)
      const tank = x + w * (rand() * 0.4 - 0.2)
      pillar(tank, high + 0.3, z + 1.4, 0.62, 1.5, 0.62, 12, basalt, metal)
      rod([tank + 1, high, z + 1], [tank + 1, high + 3.4, z + 1], 0.05, black)
      box(tank + 1, high + 3.4, z + 1, 0.2, 0.2, 0.2, red, display)
    }
    for (let x = -2.7; x < 3; x += 0.9)
      box(x, 0.012, 28.1, 0.46, 0.024, 2.3, mul(ivory, 0.2), display)
    box(0, 0.09, front - 0.45, 40, 0.18, 0.9, basalt)

    // Corner shop: a lit room behind glazing bars, shelves and an awning.
    const left = -4.6,
      right = 1.2,
      mid = (left + right) / 2,
      width = right - left
    box(mid, 1.6, front + 2.6, width, 3.2, 0.1, mul(white, 0.62), display)
    box(mid, 3.04, front + 1.3, width, 0.08, 2.6, white, display)
    box(mid, 3.66, front + 1.5, width, 1.16, 3.2, [0.2, 0.05, 0.035], tiles)
    for (const x of [left, right]) box(x, 1.6, front + 1.3, 0.16, 3.2, 2.7, cedar, wood)
    box(mid, 0.3, front, width, 0.42, 0.14, cedar, wood)
    for (let k = 0; k <= 6; k++)
      box(left + (k * width) / 6, 1.7, front, 0.075, 2.7, 0.09, black, metal)
    box(mid, 2.28, front, width, 0.06, 0.09, black, metal)
    const goods = [red, blue, paper, [0.12, 0.7, 0.22], white, [0.9, 0.24, 0.5]]
    for (const [z, rows] of [
      [front + 0.75, [0.62, 1.02]],
      [front + 2.2, [0.8, 1.28, 1.76, 2.24]],
    ])
      for (const y of rows) {
        box(mid, y - 0.03, z, width - 0.5, 0.045, 0.42, black, metal)
        for (let x = left + 0.45; x < right - 0.4; x += 0.2) {
          const h = 0.16 + rand() * 0.18
          const shade = goods[Math.floor(rand() * goods.length)]
          box(x, y + h / 2, z, 0.15, h, 0.2, mul(shade, 0.3 + rand() * 0.4), display)
        }
      }
    for (let k = 0; k < 15; k++) {
      const a = left + (k * width) / 15,
        b = left + ((k + 1) * width) / 15
      const shade = k % 2 ? mul(ivory, 0.75) : [0.5, 0.035, 0.03]
      quad(
        [a, 3.06, front],
        [b, 3.06, front],
        [b, 2.7, front - 1],
        [a, 2.7, front - 1],
        shade,
        display,
      )
      box((a + b) / 2, 2.6, front - 1, b - a, 0.22, 0.03, shade, display)
    }
    placard(mid, 3.64, front - 0.13, 3.5, 1.08, -1, 6, true)
    box(mid, 3.64, front - 0.06, 3.62, 1.16, 0.1, black, metal)
    for (const x of [-4.2, 0.8]) lantern(x, 2.2, front - 1.1, 0.23, [1, 0.105, 0.025])
    for (const [x, tint] of [
      [1.72, blue],
      [2.48, red],
    ]) {
      box(x, 0.98, front + 0.1, 0.72, 1.84, 0.6, mul(tint, 0.5), display)
      box(x, 1.28, front - 0.22, 0.58, 0.92, 0.04, white, display)
      for (let k = 0; k < 12; k++)
        box(
          x - 0.2 + (k % 4) * 0.135,
          1.02 + Math.floor(k / 4) * 0.28,
          front - 0.26,
          0.08,
          0.19,
          0.03,
          goods[k % 4],
          display,
        )
    }

    // Neighbours along the cross street, each with a lit ground floor.
    for (const [a, b, h, tint, glow] of [
      [-24, -15, 17, [0.12, 0.13, 0.17], blue],
      [-15, -9.4, 12, [0.2, 0.13, 0.11], paper],
      [-9.4, -4.7, 8.6, [0.1, 0.13, 0.17], blue],
      [3, 7.6, 10.4, [0.19, 0.12, 0.12], paper],
      [7.6, 14, 15, [0.11, 0.12, 0.16], red],
      [14, 24, 19, [0.16, 0.14, 0.14], paper],
    ]) {
      tower(a, b, front, 6, h, tint)
      const c = (a + b) / 2,
        w = b - a
      box(c, 1.5, front - 0.05, w - 0.7, 2.1, 0.1, mul(glow, 0.5), display)
      for (let x = a + 0.35; x < b; x += 0.72)
        box(x, 1.5, front - 0.12, 0.07, 2.2, 0.08, black, metal)
      box(c, 2.86, front - 0.35, w - 0.4, 0.14, 0.7, mul(glow, 0.8), display)
    }
    for (const [x, y, index] of [
      [-5.3, 5.4, 1],
      [3.6, 5.2, 4],
      [6.9, 5.9, 3],
      [-8.7, 5.6, 0],
    ]) {
      box(x, y, front - 0.45, 1.04, 3.23, 0.23, black, metal)
      placard(x, y, front - 0.58, 1, 3.19, -1, index)
    }

    // Two skyline rows. Distance fog separates them from the street.
    for (const [z, row] of [
      [
        41,
        [
          [-20, 16],
          [-13.5, 13],
          [-7.5, 18],
          [-2.2, 11.5],
          [2.6, 20],
          [8.2, 14],
          [14, 21],
          [21, 15],
        ],
      ],
      [
        50,
        [
          [-23, 29],
          [-15.5, 34],
          [-9, 24],
          [-3.8, 31],
          [1.2, 26],
          [6.6, 37],
          [13, 28],
          [20, 33],
        ],
      ],
    ])
      for (let k = 0; k < row.length - 1; k++)
        tower(row[k][0], row[k + 1][0] - 0.5, z, 4, row[k][1], [
          0.09 + rand() * 0.07,
          0.1 + rand() * 0.04,
          0.14 + rand() * 0.06,
        ])
  }
  function grotto() {
    // Closed, eroded rock masses. Average adjacent tangents before shading to
    // keep the rounded shoulders continuous across the longitude seam.
    function crag(x, y, z, w, h, d, m, n) {
      function point(i, j) {
        const a = (i * tau) / m,
          b = Math.PI * (j / n - 0.5)
        const u = Math.cos(b),
          v = Math.sin(b)
        const l = x + w * u * Math.cos(a),
          t = y + v * h,
          k = z + d * u * Math.sin(a)
        const r =
          1 +
          0.11 * Math.sin(2.71 * l + k + 0.61 * t) +
          0.095 * Math.sin(t * 4 + l * 0.46 - k * 0.5) +
          0.056 * Math.cos(k * 4.3 + t * 2) +
          0.028 * Math.sin(l * 10 + t * 9)
        return [
          x + (l - x) * r + 0.38 * Math.sin(t * 1.2),
          t + 0.23 * Math.sin(l * 2 + k),
          z + (k - z) * r,
        ]
      }
      const rows = Array.from({ length: n + 1 }, (_, j) =>
        Array.from({ length: m }, (_, i) => {
          const p = point(i, j)
          const normal = unit(
            cross(sub(point(i, j + 1), point(i, j - 1)), sub(point(i + 1, j), point(i - 1, j))),
          )
          return [...p, ...normal, ...ivory, rock]
        }),
      )
      for (let j = 0; j < n; j++)
        for (let i = 0; i < m; i++) {
          const k = (i + 1) % m,
            a = rows[j],
            b = rows[j + 1]
          verts.push(...a[i], ...b[i], ...a[k], ...a[k], ...b[i], ...b[k])
        }
    }
    for (const s of sides) {
      for (let j = -3; j <= 4; j++) {
        const z = j * 4
        crag(s * (7.4 + rand()), 2, z, 3.16, 6.3, 4.5, 36, 30)
        crag(s * 5.5, 7.2, z, 3.2, 2.8, 4.2, 27, 19)
        for (let l = 0; l < 8; l++)
          crag(
            s * (3.8 + rand() * 2),
            -0.16,
            z + rand() * 4,
            rand() * 0.79 + 0.28,
            rand() * 1.3 + 0.3,
            1.04,
            10,
            8,
          )
      }
    }
    for (const z of [-10, 6.1, 17]) {
      crag(0.1, 7.92, z, 7.6, 2.87, 2.3, 56, 29)
      for (const s of sides) crag(s * 4.3, 5.63, z, 1.83, 2.84, 2.31, 28, 24)
      for (let i = 0; i < 53; i++) {
        const x = rand() * 10 - 5,
          y = 5.86 - rand() * 1.17 - 0.066 * x * x
        pillar(x, y, z + rand() * 2 - 1, 0.018, 2.5, 0.41, 7, ivory, rock)
      }
    }
    for (let j = 0; j < 9; j++)
      crag(rand() * 32 - 16, -2, 29 + rand() * 9, 4, rand() * 7, 5, 18, 18)
  }
  function rotunda() {
    function arc(r, h, a) {
      return [r * Math.cos(a), h, r * Math.sin(a)]
    }
    function course(r, end, y, h, count, gap, col) {
      for (let i = 0; i < count; i++) {
        const edge = (a) => [arc(r, y, a), arc(end, y, a), arc(end, y + h, a), arc(r, y + h, a)]
        block(
          edge((tau * i) / count + gap),
          edge((tau * (i + 1)) / count - gap),
          mul(col, 0.94 + rand() * 0.09),
          concrete,
        )
      }
    }
    course(12.54, 13, 0, 10, 96, 0, ivory)
    course(11.9, 12.55, 0, 0.39, 96, 0.0005, basalt)
    course(11.36, 12.56, 0.39, 8.2, 48, 0.044, ivory)
    course(11.31, 13, 8.59, 0.54, 96, 0, ivory)
    course(10.98, 13, 9.13, 0.56, 96, 0, basalt)
    course(4.55, 13, 9.69, 0.97, 144, 0, ivory)
    course(4.35, 4.62, 9.61, 1.48, 144, 0, ivory)
    for (let j = 0; j < 48; j++) {
      const a = (tau * j) / 48
      quad(
        arc(12.49, 0.5, a - 0.0019),
        arc(12.49, 8.56, a - 0.0019),
        arc(12.49, 8.56, a + 0.0019),
        arc(12.49, 0.5, a + 0.0019),
        paper,
        lamp,
      )
    }
  }
  quad(
    [-55, 0, -55],
    [55, 0, -55],
    [55, 0, 55],
    [-55, 0, 55],
    [
      [0.105, 0.116, 0.128],
      [0.041, 0.042, 0.048],
      [0.022, 0.36, 0.38],
      [0.68, 0.58, 0.43],
    ][id],
    floor,
  )
  for (const [x, , z] of beacons) {
    for (const [y, r, h, e, c, m] of [
      [0, 0.42, 0.09, 0.38, basalt],
      [0.09, 0.36, 0.05, 0.36, brass, metal],
      [0.14, 0.33, 0.59, 0.245, id === 3 ? ivory : basalt],
      [0.73, 0.25, 0.05, 0.29, brass, metal],
      [0.78, 0.29, 0.04, 0.29, paper, lamp],
      [0.82, 0.3, 0.065, 0.26, black, metal],
    ])
      pillar(x, y, z, r, h, e, 26, c, m)
  }
  ;[shrine, alley, grotto, rotunda][id]()
  return { data: new Float32Array(verts), solid: treeStart ?? verts.length / 10 }
}
