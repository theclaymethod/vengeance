import { streetPlan, edge } from './street.js'
import { dress } from './signage.js'
import { viaduct } from './fleet.js'

// Replan the packed grid into neighborhoods before anything reads it. The
// result keeps the pack layout, so trees, swing anchors and the Neon and Noir
// overlays all follow the same streets. The pack on disk stays untouched.
const ROAD = 12, PAVING = 13, GRASS = 14, TREE = 15, CANOPY = 16
const TRIM = 7, METAL = 8, CONCRETE = 9, SHOP = 10, AWNING = 11
const MASONRY = 50, RIBBON = 51, DECO = 52, BRUTAL = 53, ARCADE = 54, GLASS = 55
const ROOF = 60, TANK = 61, BEACON = 63, POOL = 64, HEDGE = 65, GRAVEL = 66
const TIMBER = 67, PATINA = 69, CLOCK = 70, PARASOL = 71, STONE = 72

// The top byte of a building seed: bit 7 marks an authored mass that keeps its
// own roofline in Neon and Noir, bits 5-6 its use, bits 0-4 a turn in 15 degree
// steps. On an awning it marks a freestanding kiosk.
const HOME = 0x80000000, OFFICE = 0xa0000000, CIVIC = 0xc0000000
const KIOSK = 0x01000000

// Outer blocks by column, listed from the start of the drive to the horizon.
const plan = new Map(Object.entries({
  '-270': 'rows slabs twins park keep court keep slabs',
  '-162': 'court deco keep rows deco slabs brutal keep',
  '-54': 'keep keep keep keep keep keep court deco',
  54: 'keep keep keep keep slabs twins keep keep',
  162: 'rows court brutal spire rows deco keep deco',
  270: 'slabs rows keep court keep keep twins keep',
}).map(([x, row]) => [Number(x), row.split(' ')]))

function randomStream(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export function replan(pack) {
  const [count, cars, meshBytes, citySeed] = new Uint32Array(pack, 0, 4)
  const source = new Float32Array(pack, 16, count * 8)
  const codes = new Uint32Array(pack, 16, count * 8)
  const random = randomStream(citySeed ^ 0x51a7e)
  const pick = (...list) => list[Math.floor(random() * list.length)]
  const between = (a, b) => a + (b - a) * random()
  const paint = () => Math.floor(random() * 0xffffff)
  const out = []
  function box(x, y, z, w, h, d, material, seed = 0) {
    if (material === ROAD && !seed && Math.abs(x) - w / 2 < edge) {
      // Trim the packed slab, including the split beside the sunken court.
      const cut = edge - (Math.abs(x) - w / 2)
      x += Math.sign(x) * cut / 2
      w -= cut
    }
    out.push([x, y, z, w, h, d, material, seed >>> 0])
  }
  // Stand a box on a base height instead of centring it.
  const stand = (x, base, z, w, h, d, material, seed) => box(x, base + h / 2, z, w, h, d, material, seed)
  const tree = (x, z, height = between(4.2, 6.8)) => stand(x, 0, z, 0.24, height, 0.24, TREE)
  const turned = (step) => (step << 24) >>> 0

  // Six bars turned by 30 degrees each close an exact twelve-sided drum or cone.
  function round(x, base, z, size, h, material, tint = 0) {
    for (let k = 0; k < 6; k++)
      stand(x, base, z, size, h, size * Math.tan(Math.PI / 12), material, turned(2 * k) | tint)
  }
  // Draw seeds until the shader picks this wall: brick or limestone, then a tone.
  function finish(brick, tone) {
    for (;;) {
      const seed = (paint() | HOME) >>> 0
      if (seed % 3 !== 0 === brick && (seed >>> 5) % 6 === tone) return seed
    }
  }
  function waterTank(x, base, z, size = 2.5) {
    for (const i of [-1, 1]) for (const j of [-1, 1])
      stand(x + i * size * 0.34, base, z + j * size * 0.34, 0.16, 2.1, 0.16, METAL)
    stand(x, base + 1.9, z, size, 0.16, size, METAL)
    round(x, base + 2.05, z, size * 0.92, size * 1.05, TANK, paint() & 255)
    round(x, base + 2.05 + size * 1.05, z, size * 1.02, size * 0.42, ROOF, 3)
  }
  function cooling(x, base, z, n = 2) {
    for (let i = 0; i < n; i++) {
      stand(x, base, z + (i - (n - 1) / 2) * 2.5, 2.2, 1.5, 2.1, CONCRETE, 91)
      stand(x, base + 1.5, z + (i - (n - 1) / 2) * 2.5, 1.5, 0.14, 1.5, METAL)
    }
  }
  function mast(x, base, z, h) {
    stand(x, base, z, 0.5, h * 0.55, 0.5, METAL)
    stand(x, base + h * 0.55, z, 0.22, h * 0.45, 0.22, METAL)
    stand(x, base + h, z, 0.62, 0.62, 0.62, BEACON, paint())
  }
  function parapet(x, base, z, w, d, h = 0.7, material = TRIM) {
    for (const s of [-1, 1]) {
      stand(x + s * (w / 2 - 0.15), base, z, 0.3, h, d, material)
      stand(x, base, z + s * (d / 2 - 0.15), w - 0.6, h, 0.3, material)
    }
  }
  function rooftop(x, base, z, w, d, tall) {
    const at = (u, v) => [x + u * w, z + v * d]
    if (w < 7 || d < 7) return
    const kind = tall > 75 ? pick('mast', 'plant', 'plant') : pick('tank', 'tank', 'cooling', 'plant', 'garden')
    const [px, pz] = at(pick(-0.3, 0.3), pick(-0.28, 0.28))
    if (kind === 'tank') {
      waterTank(px, base, pz, between(2.3, 3.4))
      if (random() < 0.4) waterTank(px, base, pz + Math.sign(z - pz || 1) * 4.2, 2.3)
    } else if (kind === 'cooling') cooling(px, base, pz, pick(2, 3))
    else if (kind === 'mast') mast(px, base, pz, between(9, 19))
    else if (kind === 'plant') {
      stand(px, base, pz, w * 0.3, between(2.6, 5.5), d * 0.3, CONCRETE, paint())
      cooling(px + (x > px ? 1 : -1) * w * 0.28, base, pz, 2)
    } else {
      stand(px, base, pz, w * 0.34, 0.55, d * 0.36, HEDGE)
      stand(x, base, z - d * 0.28 * Math.sign(pz - z), w * 0.3, 0.14, d * 0.2, TIMBER)
    }
  }
  function mass(x, base, z, w, h, d, material, seed) {
    stand(x, base, z, w, h, d, material, seed)
    parapet(x, base + h, z, w, d, 0.7, material === DECO || material === BRUTAL ? STONE : TRIM)
    return base + h
  }

  // `side` points from the building toward the avenue: +1 on the west side.
  function shopfront(face, z, span, side, flag = 0, color = paint()) {
    box(face + side * 0.1, 1.72, z, 0.14, 2.9, span - 0.3, SHOP, color)
    for (let j = 0; j <= 3; j++)
      box(face + side * 0.2, 1.72, z + (j / 3 - 0.5) * (span - 0.3), 0.14, 3, 0.1, METAL)
    box(face + side * 0.8, 3.36, z, 1.5, 0.34, span - 0.2, AWNING, color | flag)
  }
  function rowhouse(x, z, width, depth, stories, side, shop, seed) {
    const h = stories * 3.5 + 0.8
    const face = x + (side * depth) / 2
    const base = 0.17
    stand(x, base, z, depth, h, width - 0.06, MASONRY, seed)
    stand(face + side * 0.22, base + h - 0.55, z, 0.6, 0.72, width + 0.06, pick(PATINA, TRIM, STONE), seed)
    for (const s of [-1, 1]) {
      stand(x - side * depth * 0.22, base + h, z + s * (width / 2 - 0.45), 1.5, between(1.3, 2.4), 0.6, MASONRY, seed)
      stand(x, base + h, z + s * (width / 2 - 0.1), depth, 0.42, 0.24, STONE)
    }
    if (shop) {
      shopfront(face, z, width, side)
    } else {
      const door = z + width * 0.26 * pick(-1, 1)
      for (let k = 0; k < 4; k++)
        stand(face + side * (0.3 + 0.34 * (3 - k)), base, door, 0.36, 0.26 * (k + 1), 1.7, STONE, 40)
      box(face + side * 0.06, 2.42, door, 0.12, 2.35, 1.08, TIMBER, seed & 255)
      box(face + side * 0.22, 3.82, door, 0.44, 0.24, 1.72, STONE, 40)
      if (random() < 0.5) {
        const bay = z - (door - z)
        stand(face + side * 0.42, base, bay, 0.84, h - 3.6, width * 0.44, MASONRY, seed)
        stand(face + side * 0.45, base + h - 3.6, bay, 1, 0.26, width * 0.48, STONE)
      }
      stand(face + side * 1.9, base, z, 0.08, 0.95, width * 0.38, METAL)
      stand(face + side * 1.1, base, z - Math.sign(door - z) * width * 0.28, 1, 0.55, width * 0.3, HEDGE)
    }
    if (stories > 3) {
      // Iron landings with a ladder, as bolted to older walk-ups.
      const at = z + width * pick(-0.2, 0.2)
      for (let k = 1; k < stories; k++) {
        const y = base + 0.8 + k * 3.5
        box(face + side * 0.62, y, at, 1.1, 0.07, 2.7, METAL)
        box(face + side * 1.15, y + 0.5, at, 0.05, 0.05, 2.7, METAL)
        box(face + side * 1.15, y + 0.95, at, 0.05, 0.05, 2.7, METAL)
        for (const s of [-1, 0, 1]) box(face + side * 1.15, y + 0.48, at + s * 1.33, 0.05, 0.95, 0.05, METAL)
        if (k > 1) box(face + side * 0.5, y - 1.75, at + 1.1, 0.07, 3.5, 0.4, METAL)
      }
    }
    if (random() < 0.45) waterTank(x - side * depth * 0.1, base + h, z, 2.2)
    else if (random() < 0.6) cooling(x, base + h, z, 1)
    else stand(x - side * depth * 0.2, base + h, z, 3, 2.3, 2.4, CONCRETE, 60)
  }

  // A tower whose shoulders step back at uneven heights, with fluted corners.
  function stepped(x, z, w, d, heights, seed, side = 0) {
    let base = 0.17
    let width = w, depth = d
    heights.forEach((h, k) => {
      const top = mass(x, base, z, width, h, depth, DECO, seed)
      for (const i of [-1, 1]) for (const j of [-1, 1])
        stand(x + i * (width / 2 - 0.7), base, z + j * (depth / 2 - 0.7), 1.9, h + 2.2, 1.9, STONE, seed)
      if (k < heights.length - 1) {
        // Flank each setback with a lower shoulder so the crown rises in stages.
        stand(x, top, z, width * 0.5, heights[k + 1] * 0.34, depth * 0.94, DECO, seed)
      }
      base = top
      x -= side * width * 0.05
      width *= 0.76
      depth *= 0.74
    })
    stand(x, base, z, width * 0.9, 5, depth * 0.9, PATINA, seed)
    box(x, base + 5 + width * 0.65, z, width * 0.84, width * 1.3, depth * 0.84, ROOF, seed & 255)
    mast(x, base + 4 + width * 1.1, z, width * 1.1)
    return base
  }
  function twins(x, z, h) {
    const seed = (paint() | OFFICE) >>> 0
    mass(x, 0.17, z, 74, 13, 42, RIBBON, seed)
    for (const s of [-1, 1]) {
      const height = h * (s < 0 ? 1 : 0.9)
      const cx = x + s * 19
      stand(cx, 13, z, 17, height, 21, GLASS, seed)
      stand(cx + s * 3, 13, z, 13, height + 7, 15, GLASS, seed)
      for (const j of [-1, 1]) stand(cx, 13, z + j * 10.8, 2.2, height + 3, 0.8, TRIM)
      cooling(cx - s * 4, height + 13, z, 3)
      mast(cx + s * 3, height + 20, z, 15)
    }
    stand(x, 13 + h * 0.56, z, 22, 5.4, 6, GLASS, seed)
  }
  function brutal(x, z, scale = 1) {
    const seed = (paint() | HOME) >>> 0
    mass(x - 6, 0.17, z + 8, 70, 15, 44, BRUTAL, seed)
    for (const [dx, dz, w, d, h] of [[-24, 2, 17, 26, 62], [-7, 12, 15, 20, 88], [11, -1.4, 18, 24, 47], [27, 10, 12, 17, 71]]) {
      const top = mass(x + dx, 15, z + dz, w, h * scale, d, BRUTAL, seed)
      stand(x + dx, top - 11, z + dz - 1, w + 3.4, 7.5, d + 3, BRUTAL, seed)
      stand(x + dx - w * 0.5, 0, z + dz + 3, 4, top + 5, 5, CONCRETE, 70)
      rooftop(x + dx, top, z + dz, w, d, top)
    }
  }
  function slabs(x, z) {
    for (const [dz, h, dx] of [[-25, 24.5, -4], [0, 42, 3], [25, 31.5, -2]]) {
      const seed = (paint() | (dz ? HOME : OFFICE)) >>> 0
      const top = mass(x + dx, 3.6, z + dz, 76, h, 12, RIBBON, seed)
      for (let j = -4; j <= 4; j++) stand(x + dx + j * 8.8, 0.17, z + dz, 1.1, 3.5, 9, CONCRETE, 70)
      stand(x + dx - 30, top, z + dz, 7, 4.5, 8, CONCRETE, 50)
      stand(x + dx + 8, top, z + dz, 26, 2.2, 5, GLASS, seed)
      waterTank(x + dx + 29, top, z + dz, 3)
    }
    for (const dz of [-12.5, 12.5]) stand(x, 0.17, z + dz, 74, 0.1, 11, GRASS)
  }
  function court(x, z) {
    const seed = (paint() | HOME) >>> 0
    const heights = [1, 2, 3, 4].map(() => 3.5 * Math.round(between(5, 9)))
    const tops = [
      [x, z - 25, 82, heights[0], 15],
      [x, z + 25, 82, heights[1], 15],
      [x - 33.5, z, 15, heights[2], 35],
      [x + 33.5, z, 15, heights[3], 35],
    ].map(([cx, cz, w, h, d]) => {
      const top = mass(cx, 0.17, cz, w, h, d, MASONRY, seed)
      rooftop(cx, top, cz, w, d, top)
      return top
    })
    stand(x + 32.6, 0.17, z - 24.6, 17, tops[0] + 15, 17, MASONRY, seed)
    box(x + 32.6, tops[0] + 19.5, z - 24.6, 17.6, 9, 17.6, ROOF, 2)
    stand(x, 0.17, z, 50, 0.1, 33, GRASS)
  }
  function rows(x, z) {
    for (const s of [-1, 1]) {
      let at = -41
      while (at < 36) {
        const width = between(6.2, 8.6)
        const h = 3.5 * pick(3, 3, 4, 4, 5) + 0.8
        const seed = (paint() | HOME) >>> 0
        stand(x + at + width / 2, 0.17, z + s * 25, width - 0.1, h, between(13, 16), MASONRY, seed)
        stand(x + at + width / 2, h, z + s * 25, 1.2, between(1.4, 2.6), 2.2, MASONRY, seed)
        if (random() < 0.3) waterTank(x + at + width / 2, h + 0.17, z + s * 22, 2.3)
        at += width
      }
    }
    stand(x, 0.17, z, 80, 0.1, 26, GRASS)
    for (let k = 0; k < 9; k++) stand(x - 36 + k * 9, 0.2, z, 0.3, 1.5, 24, HEDGE)
  }
  function spire(x, z) {
    const seed = (paint() | OFFICE) >>> 0
    mass(x, 0.17, z, 62, 10, 50, RIBBON, seed)
    let base = 10, size = 21
    for (const h of [74, 48, 32]) {
      for (const turn of [0, 1]) stand(x, base, z, turn ? size * 0.72 : size, h + turn * 0.6, turn ? size : size * 0.72, GLASS, seed)
      base += h
      size *= 0.72
    }
    box(x, base + 15, z, size, 30, size, ROOF, 1)
    mast(x, base + 24, z, 22)
  }
  function square(x, z) {
    stand(x, 0.17, z, 84, 0.08, 67, GRASS)
    for (const k of [1, 11]) box(x, 0.28, z, 96, 0.06, 3.2, GRAVEL, turned(k * 2))
    round(x, 0.17, z, 22, 0.3, POOL)
    round(x + 24, 0.2, z + 14, 11, 6, ARCADE, CIVIC)
    round(x + 24, 6.2, z + 14, 12.5, 6.5, ROOF, 1)
  }
  const build = {
    rows, court, slabs, brutal, spire, twins: (x, z) => twins(x, z, 128), park: square,
    deco: (x, z) => stepped(x, z, 52, 46, [26, 38, 34, 24], (paint() | OFFICE) >>> 0),
  }

  // Old Town. Corner shops and stoops under the surviving brick tower.
  function oldTown() {
    for (const [side, from, houses] of [[1, -428.4, 4], [-1, -478, 4]]) {
      let z = from
      for (let k = 0; k < houses; k++) {
        const width = [7.2, 7.4, 6.2, 7.6][k]
        const depth = between(14, 17)
        const face = -side * between(13.2, 13.8)
        rowhouse(face - (side * depth) / 2, z + width / 2, width, depth,
          side > 0 ? [4, 8, 3, 9][k] : [3, 6, 4, 5][k], side, k !== (side > 0 ? 2 : 1),
          finish(...(side > 0 ? [[false, 2], [true, 1], [false, 3], [true, 0]] : [[true, 0], [false, 4], [true, 5], [false, 2]])[k]))
        z += width
      }
      stand(-side * 35.5, 0.17, from + 14, 9, 0.1, 27, GRASS)
      box(-side * 31, 1, from + 14, 0.2, 1.7, 27, TIMBER, 90)
    }
  }
  // A garden court that opens to the junction. Its long wing shelters the park.
  function gardenCourt() {
    const seed = finish(false, 4)
    const top = mass(36, 0.17, -374, 45, 24.5, 19, MASONRY, seed)
    const back = mass(52, 0.17, -406.2, 13, 28, 45, MASONRY, seed)
    stand(51, top, -374, 14, 11, 15, MASONRY, seed)
    box(51, top + 14.5, -374, 15, 7, 16, ROOF, 2)
    for (let k = 0; k < 3; k++) shopfront(13.5, -380.3 + k * 6.3, 6.2, -1)
    for (let floor = 1; floor < 7; floor++)
      for (const x of [19.5, 27.4, 35.3, 43.2]) {
        box(x, floor * 3.5 + 0.3, -384.3, 3.1, 0.16, 1.6, CONCRETE, 90)
        box(x, floor * 3.5 + 0.85, -385.05, 3.1, 0.95, 0.07, METAL)
        if ((floor * 7 + Math.round(x)) % 3 === 0)
          stand(x - 0.9, floor * 3.5 + 0.38, -384.6, 0.9, 0.7, 0.6, HEDGE)
      }
    waterTank(21, top, -369, 3.4)
    waterTank(25.4, top, -369, 2.7)
    stand(34, top, -374, 9, 2.6, 7, CONCRETE, 80)
    stand(21, top, -378, 8, 0.6, 5, HEDGE)
    cooling(52, back, -420, 3)
    waterTank(52, back, -396, 3)
    stand(29, 0.17, -406, 31, 0.07, 42, PAVING)
    for (const [x, z, w, d] of [[18, -397, 7, 9], [39, -397, 9, 9], [39, -420, 9, 11]]) {
      stand(x, 0.2, z, w, 0.34, d, CONCRETE, 110)
      stand(x, 0.5, z, w - 0.7, 0.3, d - 0.7, HEDGE)
      tree(x, z, 5.2)
    }
    round(24, 0.17, -413, 8.6, 0.5, STONE, 90)
    round(24, 0.3, -413, 7.6, 0.43, POOL)
    stand(24, 0.17, -413, 1, 2.4, 1, STONE, 90)
    for (const at of [-400.5, -426]) {
      stand(28, 0.2, at, 12, 0.34, 4, CONCRETE, 110)
      stand(28, 0.5, at, 11.3, 0.34, 3.3, HEDGE)
    }
    for (const at of [-418, -408]) stand(31.5, 0.17, at, 0.8, 0.5, 4, TIMBER, 30)
    tree(31, -400.5, 5)
    tree(25, -426, 5)
    tree(41.5, -408, 6.4)
    tree(15.8, -389.5, 4.8)
  }
  // The civic stretch. A long arcaded hall sits back from the avenue and a
  // clock tower closes it, so the canyon widens before downtown.
  function transitHall() {
    const seed = (0x54a18b | CIVIC) >>> 0
    const [x, z, length] = [-31, -314, 56]
    stand(x, 0.17, z, 27, 0.9, length + 3, STONE, 40)
    for (let k = 0; k < 4; k++) stand(-16.6 + k * 0.45, 0.17, z, 0.5, 0.72 - k * 0.18, length - 4, STONE, 40)
    stand(x, 1, z, 23, 24, length, ARCADE, seed)
    stand(x, 25, z, 24.4, 1.1, length + 1.4, STONE, seed)
    stand(x, 26.1, z, 22, 2.6, length - 1, STONE, 120)
    for (const [w, y, h] of [[19.5, 28.7, 2.6], [15.5, 31.3, 2], [10.5, 33.3, 1.4]])
      stand(x, y, z, w, h, length - 4, PATINA, seed)
    stand(x, 34.7, z, 4.2, 1.5, length - 10, GLASS, seed)
    for (let k = 0; k <= 8; k++) {
      const at = z + (k / 8 - 0.5) * (length - 1.6)
      stand(-19.1, 1, at, 1.1, 24.4, 1.5, STONE, seed)
      if (k % 2 === 0) stand(-19.1, 26.1, at, 1.3, 3.6, 1.3, STONE, seed)
    }
    // Projecting pavilions break the long elevation and bring it within reach.
    for (const [at, width, h] of [[-337.9, 9.4, 29], [-313.5, 11, 31]]) {
      stand(-22, 0.17, at, 12.4, h, width, ARCADE, seed)
      stand(-22, h + 0.17, at, 13.4, 1, width + 1, STONE, seed)
      stand(-22, h + 1.17, at, 11, 2.2, width - 1.4, STONE, 120)
      for (const s of [-1, 1]) stand(-15.9, 0.17, at + s * (width / 2 - 0.5), 1, h, 1.3, STONE, seed)
      box(-22, h + 6, at, 11.6, 5.4, width - 0.6, ROOF, 1)
    }
    const tower = -280.5
    stand(-23.5, 0.17, tower, 9.4, 48, 9.4, DECO, seed)
    for (const i of [-1, 1]) for (const j of [-1, 1])
      stand(-23.5 + i * 4.5, 0.17, tower + j * 4.5, 1.4, 58, 1.4, STONE, seed)
    stand(-23.5, 48, tower, 10.6, 0.8, 10.6, STONE, seed)
    stand(-23.5, 48.8, tower, 9, 8.6, 9, STONE, 120)
    box(-23.5, 53, tower, 9.5, 7, 7, CLOCK)
    box(-23.5, 53, tower, 7, 7, 9.5, CLOCK)
    stand(-23.5, 57.4, tower, 10.8, 0.9, 10.8, STONE, seed)
    box(-23.5, 64.5, tower, 9.4, 12.5, 9.4, ROOF, 1)
    mast(-23.5, 69, tower, 9)
    for (const at of [-328.5, -303.5, -293]) {
      stand(-14.9, 0.17, at, 2.6, 3.3, 5, PATINA, 1)
      stand(-14.9, 3.47, at, 3.4, 0.22, 5.8, PATINA, 3)
      shopfront(-13.6, at, 5, 1, KIOSK)
    }
    for (const at of [-323, -298, -287.5]) tree(-14.6, at, 4.6)
    for (const at of [-320.2, -307.2]) stand(-14.4, 0.17, at, 1, 0.5, 2.6, TIMBER, 30)
  }
  // A sunken cafe court cut into the park edge, one storey below the pavement.
  const pit = { x: 29, z: -299, w: 30, d: 29, floor: -3 }
  function sunkenPlaza() {
    const { x, z, w, d, floor } = pit
    const west = x - w / 2, east = x + w / 2
    box(x, floor - 0.1, z, w, 0.2, d, PAVING)
    for (const s of [-1, 1]) box(x, floor / 2 + 0.1, z + s * (d / 2 + 0.16), w + 0.72, -floor + 0.34, 0.4, CONCRETE, 100)
    box(east + 0.16, floor / 2 + 0.1, z, 0.4, -floor + 0.34, d, CONCRETE, 100)
    for (let k = 0; k < 10; k++) {
      const top = -0.15 - k * 0.3
      box(west + 0.28 + k * 0.56, (top + floor) / 2, z, 0.56, top - floor, d, STONE, 120)
    }
    for (let k = 0; k < 4; k++) box(east - 0.2, floor + 1.5, z + (k - 1.5) * 7, 0.3, 2.7, 6.4, SHOP, 61 + k * 47)
    box(east - 1.1, 0.02, z, 2.6, 0.26, d, CONCRETE, 120)
    round(x + 1, floor, z, 8.4, 0.42, STONE, 90)
    round(x + 1, floor + 0.1, z, 7.5, 0.4, POOL)
    stand(x + 1, floor, z, 1, 1.9, 1, STONE, 90)
    for (const [dx, dz] of [[6.5, -10.5], [7, 9.5], [-4, 10.8], [-3.5, -10.6], [8.3, -4.8], [8.5, 4.2]]) {
      stand(x + dx, floor, z + dz, 0.09, 2.5, 0.09, METAL)
      for (const k of [0, 3]) stand(x + dx, floor + 2.1, z + dz, 2.5, 0.75, 2.5, PARASOL, turned(k) | Math.round(Math.abs(dx * 7 + dz)))
      round(x + dx, floor + 0.7, z + dz, 0.95, 0.06, TIMBER, 200)
    }
    for (const s of [-1, 1]) {
      stand(x + 2, 0.17, z + s * (d / 2 + 1.3), w - 5, 0.65, 1.4, HEDGE)
      for (const dx of [-9, 1, 11]) tree(x + dx, z + s * (d / 2 + 3.4), 5)
    }
    for (const at of [-10, 0, 10]) tree(east + 4, z + at, 5.6)
  }
  function greatLawn() {
    for (const [k, x, z] of [[3, 64, -310], [9, 64, -310]]) box(x, 0.24, z, 72, 0.07, 2.8, GRAVEL, turned(k))
    for (const s of [-1, 1]) box(54, 0.23, -308 + s * 31, 82, 0.07, 2.6, GRAVEL)
    round(64, 0.2, -310, 15, 0.1, GRAVEL)
    round(64, 0.2, -310, 9, 0.45, STONE, 90)
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3
      stand(64 + 4.6 * Math.cos(a), 0.6, -310 + 4.6 * Math.sin(a), 0.34, 4, 0.34, STONE)
    }
    round(64, 4.6, -310, 11, 0.35, STONE)
    round(64, 4.9, -310, 10.6, 3.6, ROOF, 1)
    // The far block trades lawn for a pond and a low glazed conservatory.
    for (const [x, z, size] of [[35, -224, 25], [46, -214, 20], [27, -211, 15]]) {
      round(x, 0.17, z, size + 0.9, 0.08, STONE, 90)
      round(x, 0.19, z, size, 0.1, POOL)
    }
    const seed = (0x2299aa | CIVIC) >>> 0
    mass(78, 0.17, -214, 15, 8, 44, ARCADE, seed)
    for (const [w, y] of [[13, 8], [9.5, 11], [5, 13.4]]) stand(78, y, -214, w, 3, 41, GLASS, seed)
    round(78, 8, -214, 16, 9, GLASS, CIVIC | 7)
    round(78, 17, -214, 17, 7, ROOF, 1)
    for (let z = -247; z < -190; z += 9.5) tree(17.5, z, 5.6)
  }
  function downtown() {
    stepped(-34, -221, 41, 57, [25, 43, 41, 27], (0x4471d2 | OFFICE) >>> 0, 0.6)
    for (let k = 0; k < 8; k++) shopfront(-13.5, -245.6 + k * 7, 6.9, 1)
  }

  // A steel viaduct carries the elevated line over each junction. Its piers stand
  // in the cross street's median, clear of both travel directions and the avenue.
  function elevated() {
    const { junctions, deck, rail, half } = viaduct
    const reach = 300
    for (const z of junctions) {
      box(0, deck + 0.5, z, reach * 2, 0.9, half * 2 - 0.6, METAL)
      box(0, rail - 0.28, z, reach * 2, 0.24, half * 2, CONCRETE, 80)
      for (const s of [-1, 1]) {
        box(0, deck + 0.75, z + s * half, reach * 2, 1.9, 0.22, METAL)
        box(0, deck - 0.14, z + s * half, reach * 2, 0.16, 0.6, METAL)
        box(0, deck + 1.74, z + s * half, reach * 2, 0.1, 0.5, METAL)
        box(0, rail - 0.1, z + s * 0.72, reach * 2, 0.16, 0.1, METAL)
        for (let x = -60; x <= 60; x += 3) box(x, deck + 0.75, z + s * (half + 0.14), 0.14, 1.9, 0.1, METAL)
      }
      for (let x = -60; x <= 60; x += 3) box(x, deck - 0.02, z, 0.26, 0.34, half * 2, METAL)
      for (const x of [-96, -76, -56, -36, -13.2, 13.2, 36, 56, 76, 96]) {
        stand(x, 0, z, 1.15, deck - 1.1, 1.15, CONCRETE, 66)
        stand(x, 0, z, 1.9, 1, 1.9, CONCRETE, 50)
        for (const [w, y] of [[2.6, 2.1], [4.6, 1.5], [6.6, 0.9]]) box(x, deck - y, z, 1.3, 0.62, w, METAL)
      }
    }
  }

  const ground = (m) => m === ROAD || m === PAVING || m === GRASS
  // The pack spaces blocks 108 m across and 88 m along the avenue.
  const locate = (x, z) => [108 * Math.round((x - 54) / 108) + 54, Math.round((z + 484) / 88)]
  // Parcels for authored buildings: x and z ranges, then whether trees go too.
  // A building leaves with its whole footprint, including glazing and awnings.
  const cleared = [
    [-44, -12, -430, -399.6, false],
    [12, 43, -481, -449, false],
    [12, 60, -431, -363, true],
    [-45, -12, -343, -275, true],
    [12, 50, -322, -276, true],
    [55, 73, -319, -301, true],
    [14, 62, -239, -201, true],
    [68, 88, -238, -190, true],
    [-58, -12, -252, -188, true],
  ]
  const inside = (x, z, [a, b, from, to]) => x > a && x < b && z > from && z < to
  const demolished = []
  for (let i = 0; i < source.length; i += 8) {
    const [x, , z, w, , d] = source.subarray(i, i + 6)
    const m = codes[i + 6]
    if (m < 1 || m > 4 || !cleared.some((parcel) => inside(x, z, parcel))) continue
    const near = 1.7, far = 0.45
    const [left, right] = x < 0 ? [far, near] : [near, far]
    demolished.push([x - w / 2 - left, x + w / 2 + right, z - d / 2 - far, z + d / 2 + far])
  }
  const tops = new Map()
  for (let i = 0; i < source.length; i += 8) {
    const row = source.subarray(i, i + 6)
    const [x, y, z, w, h, d] = row
    let m = codes[i + 6]
    const seed = codes[i + 7]
    if (m === CANOPY) continue
    const [column, block] = locate(x, z)
    const kind = plan.get(column)?.[block] ?? 'keep'
    const replaced = kind !== 'keep' && Math.abs(x - column) < 43
    if (!ground(m)) {
      if (replaced) continue
      if (m === TREE ? cleared.some((parcel) => parcel[4] && inside(x, z, parcel))
        : demolished.some((footprint) => inside(x, z, footprint))) continue
    } else if (x === 54 && z === -308) {
      // Leave an opening in each ground layer for the sunken court.
      const edges = [x - w / 2, pit.x - pit.w / 2, pit.x + pit.w / 2, x + w / 2]
      const rails = [z - d / 2, pit.z - pit.d / 2, pit.z + pit.d / 2, z + d / 2]
      const slab = (x0, x1, z0, z1) => box((x0 + x1) / 2, y, (z0 + z1) / 2, x1 - x0, h, z1 - z0, m, seed)
      slab(edges[0], edges[1], rails[0], rails[3])
      slab(edges[2], edges[3], rails[0], rails[3])
      slab(edges[1], edges[2], rails[0], rails[1])
      slab(edges[1], edges[2], rails[2], rails[3])
      continue
    } else if (m === GRASS && x === 54 && z === -396) continue
    // Only the closest blocks carry modelled windows. Shade them everywhere else.
    if ((m === 1 || m === 3) && (Math.abs(x) > 110 || z > -175))
      m = m === 1 ? MASONRY : [RIBBON, DECO, BRUTAL][seed % 3]
    if (w > 4 && d > 4 && ((m >= 1 && m <= 4) || (m >= MASONRY && m <= GLASS))) {
      const top = y + h / 2
      if (!(tops.get(seed)?.top > top)) tops.set(seed, { x, z, w, d, top })
    }
    box(x, y, z, w, h, d, m, seed)
  }
  for (const { x, z, w, d, top } of tops.values()) rooftop(x, top, z, w, d, top)
  for (const [x, row] of plan) row.forEach((kind, k) => build[kind]?.(x, -484 + 88 * k))
  oldTown()
  gardenCourt()
  transitHall()
  sunkenPlaza()
  greatLawn()
  downtown()
  elevated()
  streetPlan(box, ROAD, PAVING)
  dress({ out, box, stand })

  const tail = new Uint8Array(pack, 16 + 32 * count)
  const result = new ArrayBuffer(16 + 32 * out.length + tail.byteLength)
  new Uint32Array(result, 0, 4).set([out.length, cars, meshBytes, citySeed])
  const values = new Float32Array(result, 16, out.length * 8)
  const words = new Uint32Array(result, 16, out.length * 8)
  out.forEach((row, i) => {
    values.set(row.slice(0, 6), i * 8)
    words.set(row.slice(6), i * 8 + 6)
  })
  new Uint8Array(result, 16 + 32 * out.length).set(tail)
  return result
}
