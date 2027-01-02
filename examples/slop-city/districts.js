import { CANVAS, HOLOGRAM, lantern, sign, tube, TUBE } from './signage.js'

// Each stretch of the avenue keeps its own upstairs tenants, sign paints and
// paper lanterns. `until` is where it ends, in metres along the drive.
const quarters = [
  // Old Town: inns, baths and supper counters in warm paint, under tall lanterns.
  { until: -395, names: ['inn', 'sushi', 'bath', 'midnight', 'teahouse', 'pub', 'eat-tall', 'chemist', 'central'],
    paints: [['cream', 'red', 'lightbox'], ['brick', 'cream', 'lightbox'], ['oxblood', 'gold', 'bulbs'], ['slate', 'amber', 'neon'], ['butter', 'black', 'lightbox']],
    lanterns: ['brick', 'brick', 'cream', 'brick'], paper: [0.38, 0.66] },
  // The high street around the cinema: show bulbs and late bars, round lanterns.
  { until: -345, names: ['star', 'pub', 'moon', 'teahouse', 'galaxy', 'sushi', 'chemist', 'midnight', 'books-tall'],
    paints: [['black', 'amber', 'bulbs'], ['navy', 'cream', 'neon'], ['oxblood', 'cream', 'bulbs'], ['slate', 'red', 'neon'], ['cream', 'red', 'lightbox']],
    lanterns: ['rust', 'butter', 'cream', 'butter'], paper: [0.48, 0.5] },
  // The terminal: one plain civic lantern.
  { until: -268, names: ['central', 'telecom', 'inn', 'sky'],
    paints: [['navy', 'gold', 'bulbs'], ['teal', 'white', 'lightbox']],
    lanterns: ['cream'], paper: [0.56, 0.4] },
  // Downtown: electronics, telecoms and clubs in cold tube light.
  { until: Infinity, names: ['future', 'telecom', 'galaxy', 'sky', 'star', 'central', 'moon', 'midnight', 'bath', 'sushi', 'chemist'],
    paints: [['slate', 'teal', 'neon'], ['black', 'red', 'neon'], ['teal', 'white', 'lightbox'], ['navy', 'white', 'neon'], ['enamel', 'navy', 'lightbox'], ['black', 'amber', 'neon'], ['brick', 'cream', 'lightbox']],
    lanterns: ['brick', 'teal', 'brick', 'butter'], paper: [0.42, 0.56] },
]
const quarterAt = (z) => quarters.find(({ until }) => z < until)
const avenueTenants = [['music', 'navy', 'teal', 'neon'], ['ramen', 'brick', 'cream', 'lightbox'], ['pharmacy', 'mint', 'white', 'lightbox'], ['tickets', 'black', 'amber', 'neon'],
  ['steak', 'slate', 'red', 'neon'], ['laundry', 'teal', 'white', 'lightbox'], ['coffee', 'rust', 'cream', 'lightbox'], ['wine', 'black', 'red', 'neon']]

// Grates in the road and the carts on the pavement: x, y, z and plume size.
export const vents = new Float32Array([
  [-3.3, 0.1, -447, 0.9], [5.9, 0.1, -431, 0.7], [-10, 2.3, -407, 0.5], [-6.3, 0.1, -388, 0.9], [3.4, 0.1, -362, 1], [9.9, 2.3, -371.5, 0.5],
  [-8.2, 0.1, -339, 0.8], [6.4, 0.1, -318, 0.8], [-3.2, 0.1, -291, 1.1], [9.6, 0.2, -262, 1], [-6, 0.1, -240, 1], [4, 0.1, -214, 1.2],
].flat())

// Add architecture to the existing parcels, leaving the playable street and
// the attachment walls intact. Authored masses keep their own roofline. Records use the city's box layout.
export function district(city, noir) {
  const data = new Float32Array(city.buffer, city.byteOffset, city.length)
  const boxes = []
  const shops = []
  const roofs = new Map()
  function box(x, y, z, w, h, d, material, seed) {
    boxes.push(x, y, z, w, h, d, material, seed)
  }
  // Risers, condensers and slack service lines bolted over the old masonry.
  function services(x, z, side, d, seed) {
    const face = x - side * 0.22
    box(face, 9.6, z + d * 0.32, 0.34, 11, 0.34, 34, seed)
    box(face, 9.6, z + d * 0.37, 0.18, 11, 0.18, 34, seed)
    for (let j = 0; j < 4; j++) {
      const r = (seed >>> (j * 4)) & 15
      if (r < 5) continue
      const y = 6.3 + j * 2.7
      const at = z + d * (0.24 - (r % 4) * 0.13)
      box(x - side * 0.5, y, at, 0.8, 0.82, 1.15, 34, seed + j)
      box(x - side * 0.5, y - 0.5, at, 0.9, 0.08, 1.3, 38, seed)
    }
    if (side < 0 && seed % 3 === 0) {
      const y = 12 + (seed % 4)
      for (let j = 0; j < 2; j++)
        box(0, y + j * 0.32, z + d * 0.3 + j * 0.45, 34, 0.045, 0.045, 38, seed)
    }
  }
  // The avenue ends at a split megastructure. Slabs beyond the park and the
  // back blocks step down toward it, so every view has a near, mid and far mass.
  function horizon() {
    for (const side of [-1, 1]) {
      for (let j = 0; j < 4; j++)
        box(side * (148 + j * 13), 62 + (j % 2) * 24, -420 + j * 118, 34, 124 + (j % 2) * 48, 46, 40, 19 + j * 3)
    }
    // West of the avenue a split monolith. East of it a stepped ziggurat, set
    // back onto the east hillside so the open-world avenue stays unobstructed.
    box(-94, 165, 262, 110, 330, 64, 40, 7)
    box(-41, 128, 262, 3, 256, 50, 38, 11)
    ziggurat(220, 330, 110, 7, 27, 3)
    ziggurat(-250, 120, 105, 6, 30, 5)
    const [x, z] = [60, -176]
    box(x, 32, z + 5, 46, 64, 9, 38, 23)
    for (const edge of [-1, 1]) box(x + edge * 22.4, 34, z - 0.4, 2.4, 70, 4, 38, 23)
    box(x, 34, z - 0.2, 38, 46, 1.2, 39, sign('moonlight', 'black', 'cream', 'gilt'))
  }
  // Battered terraces with raked buttresses at the quarters and a lit crown.
  function ziggurat(x, z, half, tiers, rise, seed) {
    for (let k = 0; k < tiers; k++) {
      const size = half * (1 - (0.82 * k) / tiers)
      const y = k * rise
      box(x, y + rise / 2, z, size * 2, rise, size * 1.5, 41, seed + k * 13)
      box(x, y + rise, z, size * 2 + 3, 1.6, size * 1.5 + 3, 38, seed)
      for (const s of [-1, 1]) for (const t of [0.32, 0.94])
        box(x + s * size * t, y + rise / 2, z - size * 0.75, size * 0.05 + 1.5, rise + 3, 7, 38, seed + k)
    }
    const top = tiers * rise
    box(x, top + 9, z, half * 0.22, 18, half * 0.2, 41, seed + 5)
    for (const s of [-1, 1]) {
      box(x + s * half * 0.1, top + 22, z, 1.6, 44, 1.6, 34, seed)
      box(x + s * half * 0.1, top + 45, z, 2.4, 2.4, 2.4, 33, 0)
    }
  }
  // Raw slabs pinned between blade walls, with a cantilevered upper body.
  function monolith(x, z, w, d, h, seed, tint) {
    box(x, h / 2, z, w, h, d, 38, seed)
    for (const s of [-1, 1]) {
      box(x + s * (w / 2 + 0.5), h * 0.53, z, 1.6, h * 1.06, d + 4, 38, seed + 9)
      box(x + s * (w / 2 + 0.5), h * 0.53, z - d / 2 - 2.1, 0.4, h * 0.9, 0.2, 33, tint)
    }
    box(x, h * 0.68, z - 2, w + 6, h * 0.16, d + 9, 41, seed)
    for (const t of [0.59, 0.77]) box(x, h * t, z - 2, w + 7, 1.1, d + 10, 34, seed)
    box(x, h + 5, z, w * 0.5, 10, d * 0.5, 34, seed)
    box(x, h + 20, z, 0.5, 22, 0.5, 34, seed)
    box(x, h + 31, z, 0.9, 0.9, 0.9, 33, 0)
  }
  // A city block on stilts over the sunken plaza. Its end wall is a screen.
  function stiltBlock() {
    const [x, z, w, d] = [39, -299, 38, 33]
    for (const px of [22, 33, 46, 56]) for (const s of [-1, 1]) {
      box(px, 7, z + s * 17.6, 2.2, 14, 2.2, 38, 31)
      box(px, 12.6, z + s * 16.4, 3.4, 2, 5, 34, 31)
    }
    box(x, 14.6, z, w + 2, 1.6, d + 4, 34, 31)
    for (const s of [-1, 1]) box(x, 13.7, z + s * 12, w, 0.16, 0.5, 33, 7)
    box(x, 46, z, w, 62, d, 41, 44)
    box(x - 5, 88, z + 3, w * 0.62, 24, d * 0.7, 41, 51)
    box(x + 3, 105, z + 3, w * 0.3, 14, d * 0.4, 38, 51)
    for (const y of [15.6, 35, 56, 77]) box(x, y, z, w + 1.6, 0.9, d + 1.6, 38, 31)
    for (const s of [-1, 1]) box(x - w / 2 - 0.4, 46, z + s * (d / 2 + 0.4), 0.5, 62, 0.5, 33, s < 0 ? 7 : 6)
    box(x + 1, 46, z - d / 2 - 0.7, 31, 39, 0.9, 39, sign('sky', 'black', 'cream', 'painted'))
    box(x - w / 2 - 0.7, 51, z + 1, 0.9, 30, 20, 39, sign('sky', 'black', 'cream', 'lightbox'))
  }
  // Street wall where the daylight city keeps its pond: shops, a podium of
  // stacked units, then two monoliths.
  function podium() {
    const face = 14.2, from = -248, units = 8
    box(face + 15, 12.6, -220, 30, 17, 56, 41, 62)
    box(face + 15, 2.2, -220, 29.6, 4.4, 56, 34, 62)
    for (let k = 0; k < units; k++) {
      const z = from + 3.5 + k * 7
      // A third of the shops are shut in Noir.
      const code = (+(noir && k % 3 === 1) << 29) | ((1 + ((k * 7) % 11)) << 24) | ((k * 41) & 255)
      box(face - 0.05, 1.72, z, 0.16, 2.9, 6.5, 10, code)
      box(face - 0.1, 2, z + 3.5, 0.5, 4, 0.4, 34, 62)
      const [name, field, ink, finish] = avenueTenants[k]
      box(face - 0.2, 4.1, z, 0.18, 0.85, 6.2, 80, sign(name, field, ink, finish))
      if (k % 2) box(face - 0.68, 2.98, z, 1.35, 0.84, 6, CANVAS, (1 << 24) | (1 << 4) | [1, 9, 12, 6][k >> 1])
      shops.push([face, z, 6.6, 21])
      const bulge = 1.2 + ((k * 5) % 3) * 0.7
      for (let j = 0; j < 3; j++) if ((k + j * 2) % 3)
        box(face - bulge / 2, 7.4 + j * 4.6, z, bulge, 3.5, 5.2, (k + j) % 3 === 2 ? 32 : 41, k * 31 + j)
    }
    monolith(36, -234, 20, 22, 126, 71, 6)
    monolith(38, -204, 24, 18, 88, 83, 7)
  }
  // Glazed bridges tie the canyon together beyond the interchange.
  function skybridges() {
    // Noir lifts the middle bridge clear of the moon for most of the drive.
    for (const [z, y, tint] of [[-236, 41, 7], [-150, noir ? 98 : 62, 6], [-118, 36, 2]]) {
      box(0, y, z, 52, 3.4, 4.4, 32, tint)
      for (const s of [-1, 1]) {
        box(0, y - 2, z + s * 2.3, 52, 0.5, 0.5, 34, tint)
        box(0, y + 2, z + s * 2.3, 52, 0.5, 0.5, 34, tint)
        box(0, y - 2.3, z + s * 2.3, 52, 0.12, 0.3, 33, tint)
        for (let x = -24; x <= 24; x += 3) box(x, y, z + s * 2.36, 0.22, 4.4, 0.22, 34, tint)
      }
      for (const x of [-27, 27]) box(x, y * 0.5 + 4, z, 7, y + 12, 9, 38, tint * 5)
    }
  }
  function holograms() {
    box(-13.5, 23, -232, 21, 10.5, 0.4, HOLOGRAM, sign('sky', 'black', 'amber', 'lightbox'))
    for (const [x, y, z, height, name, ink] of [
      [-11.2, 31, -430, 17, 'galaxy', 'teal'], [11.4, 33, -388, 19, 'future', 'red'], [-12, 42, -345, 22, 'midnight', 'teal'],
      [13.4, 29, -318, 17, 'telecom', 'amber'], [13.6, 37, -250, 22, 'star', 'red'], [-10.5, 47, -205, 26, 'future', 'teal'],
    ]) box(x, y, z, height / 4, height, 0.3, HOLOGRAM, sign(name, 'black', ink, 'neon'))
  }
  // Tubes trace the street walls so the canyon keeps its edges in the haze.
  function edges() {
    shops.forEach(([x, z, d], k) => {
      const side = Math.sign(x)
      if (k % 2) return
      box(x - side * 0.3, 11.4, z - d / 2, 0.09, 13, 0.09, 33, [7, 6, 2][k % 3])
    })
  }
  // Carts, vending machines, bollards and hanging lanterns fill the kerb wherever
  // the base street leaves a gap. The walking lane stays open.
  function kerb() {
    const taken = []
    for (let i = 0; i < city.length; i += 8) {
      const [x, y, z, w, h, d] = data.subarray(i, i + 6)
      if (Math.abs(x) > 8.4 && Math.abs(x) < 11 && y - h / 2 < 3 && h > 0.3 && d < 20) taken.push([x, z, w / 2, d / 2])
    }
    const free = (x, z, w, d) => Math.abs(z - 88 * Math.round(z / 88)) > 15 &&
      !taken.some(([a, b, c, e]) => Math.abs(a - x) < c + w + 0.15 && Math.abs(b - z) < e + d + 0.3)
    const machines = [['coffee', 'brick', 'white'], ['telecom', 'teal', 'white'], ['star', 'navy', 'amber'], ['sky', 'mint', 'white']]
    let n = 0
    for (const side of [-1, 1]) for (let z = -474; z < -176; z += 3.1) {
      const x = side * 9.75, pick = (n * 7 + (side > 0 ? 3 : 0)) % 9
      n++
      if (pick < 2 && free(x, z, 0.7, 1.5)) {
        // Food cart: counter, noren, lanterns and a striped roof.
        box(x, 0.72, z, 1.1, 1.1, 2.7, 67, 40)
        box(x, 1.3, z, 1.3, 0.08, 2.9, 8, 0)
        for (const s of [-1, 1]) box(x + side * 0.5, 1.8, z + s * 1.3, 0.07, 1.3, 0.07, 8, 0)
        box(x, 2.5, z, 1.7, 0.14, 3.1, TUBE, tube('white', ['brick', 'teal', 'oxblood'][n % 3], 2))
        box(x - side * 0.8, 2.18, z, 0.05, 0.5, 2.7, CANVAS, (2 << 4) | [8, 1, 6][n % 3])
        box(x, 2.38, z, 0.1, 0.07, 2.5, TUBE, tube('amber', 'cream', 1))
        const { lanterns, paper } = quarterAt(z)
        const [wide, tall] = paper.map((size) => size * 0.8)
        for (const s of [-1, 0, 1]) box(x - side * 0.92, 2.34 - tall / 2, z + s * 1.15, wide, tall, wide, CANVAS, lantern(lanterns[(n + s + 1) % lanterns.length]))
      } else if (pick < 5 && free(x, z, 0.5, 1)) {
        for (const s of pick === 4 ? [0] : [-0.5, 0.5]) {
          const [name, field, ink] = machines[(n + (s > 0)) % machines.length]
          box(x, 1.12, z + s, 0.72, 1.9, 0.94, 34, n)
          for (const e of [-1, 1]) box(x + e * 0.38, 1.16, z + s, 0.05, 1.7, 0.84, 80, sign(name, field, ink, 'lightbox'))
        }
      } else if (pick < 7 && free(x, z, 0.2, 1.2)) {
        for (const s of [-1, 0, 1]) {
          box(side * 9, 0.56, z + s, 0.1, 0.78, 0.1, 34, n)
          box(side * 9, 0.9, z + s, 0.11, 0.05, 0.11, 33, 7)
        }
      } else if (free(x, z, 0.6, 1)) {
        box(x, 0.66, z, 0.9, 1, 1.5, 34, n)
        box(x, 1.2, z, 0.96, 0.1, 1.56, 38, n)
      }
    }
    // Lantern strings and service cable between the walls.
    for (let k = 0; k < 9; k++) {
      const z = -462 + k * 31, y = 9.4 + (k % 3) * 1.3
      if (Math.abs(z - 88 * Math.round(z / 88)) < 11) continue
      const { lanterns, paper: [wide, tall] } = quarterAt(z)
      for (let j = -8; j < 8; j++) {
        const t = (j + 0.5) / 8, sag = 1.5 * (1 - t * t)
        box(t * 13.6, y - sag, z, 1.72, 0.04, 0.04, 34, k)
        if (k % 2 === 0) box(t * 13.6, y - sag - 0.03 - tall / 2, z, wide, tall, wide, CANVAS, lantern(lanterns[(j + 8) % lanterns.length]))
      }
    }
  }
  for (let i = 0; i < city.length; i += 8) {
    const [x, y, z, w, h, d] = data.subarray(i, i + 6)
    const m = city[i + 6],
      seed = city[i + 7]
    if (((m >= 1 && m <= 4) || (m >= 50 && m <= 55 && !(seed >>> 31))) && w > 4 && d > 4) {
      const roof = roofs.get(seed)
      if (!roof || roof.top < y + h / 2) roofs.set(seed, { x, z, w, d, top: y + h / 2 })
    }
    if (m === 10 && Math.abs(x) < 17 && y > 0 && d > 5.2) shops.push([x, z, d])
  }
  // Both night districts stack a second and third storey of tenants above the street's own signs.
  function tenants() {
    shops.sort((a, b) => a[1] - b[1])
    const hung = new Map()
    shops.forEach(([x, z, d, own = 0], k) => {
      const quarter = quarterAt(z)
      const side = Math.sign(x)
      let top = own
      for (let i = 0; i < city.length; i += 8) {
        const [bx, by, bz, w, h, depth] = data.subarray(i, i + 6)
        if (w > 5 && depth > 5 && bz - depth / 2 < z && bz + depth / 2 > z && Math.abs(bx - (side * w) / 2 - x) < 1.6) top = Math.max(top, by + h / 2)
      }
      const blade = (storey, base, at, width, out) => {
        if (base + width * 4 > top + 2.5) return base
        // Deal names in turn, so a tenant never returns until its quarter runs out.
        const turn = hung.get(quarter) ?? 0
        hung.set(quarter, turn + 1)
        const { names, paints } = quarter
        const name = names[turn % names.length]
        const [field, ink, finish] = paints[(turn + Math.floor(turn / paints.length)) % paints.length]
        const cx = x - side * (out + width / 2)
        box(cx, base + width * 2, at, width, width * 4, 0.34, 80, sign(name, field, ink, finish, noir && (k + storey) % 3 === 0))
        for (const t of [0.15, 0.85]) box(x - side * (out + 0.1) / 2, base + width * 4 * t, at, out + 0.2, 0.12, 0.12, 34, k)
        return base + width * 4 + 0.5
      }
      // Each storey starts above the last, so no name covers another on its own wall.
      let base = blade(0, 6.3 + (k % 3) * 0.7, z + d * 0.2, 1.45 + (k % 2) * 0.35, 0.5)
      base = blade(1, base, z - d * 0.12, 1.2 + ((k + 1) % 3) * 0.2, 0.5 + (k % 2) * 0.9)
      if (k % 2) blade(2, base, z + d * 0.3, 1.9, 0.4)
      services(x - side * 0.3, z, side, d, (k * 7919 + 12345) & 0xffff)
    })
  }
  horizon()
  stiltBlock()
  podium()
  skybridges()
  tenants()
  edges()
  kerb()
  if (!noir) holograms()
  // The east side is a park. Put transit towers at its edge so the spans
  // have real supports without adding obstacles to either travel lane.
  for (const [z, height] of [
    [-413, 34],
    [-327, 39],
  ]) {
    if (noir) {
      const x = 26
      for (let j = 0; j < 5; j++) {
        const h = 17 + (4 - j) * 5
        const w = 18 - j * 3
        box(x, h / 2 + j * 6, z, w, h, w, 32, 12)
        box(x, h + j * 6, z, w + 0.45, 0.24, w + 0.45, 33, 12)
      }
      for (let j = -3; j <= 3; j++) {
        const h = 53 - Math.abs(j) * 5
        box(x + j * 1.7, h / 2, z, 0.93, h, 18.7, 34, 12)
        box(x + j * 1.7, h - 3, z, 0.32, 6, 18.94, 33, 12)
      }
      box(x, 56, z, 0.35, 13, 0.35, 33, 12)
    } else {
      // Twelve tangent slabs enclose a cylindrical interchange with luminous rings.
      for (let k = 0; k < 12; k++) {
        const a = (k * Math.PI) / 6
        const seed = ((2 * k) << 24) | 4
        const x = 24 + Math.sin(a) * 7
        const cz = z + Math.cos(a) * 7
        box(x, height * 0.65, cz, 3.99, height * 1.3, 0.58, 36, seed)
        // Steel service spines follow the tangent of the glazed drum.
        const tangent = k % 3 === 0 ? 0.56 : 0.16
        box(x + Math.sin(a) * 0.38, height * 0.65, cz + Math.cos(a) * 0.38,
          tangent, height * 1.3, 0.34, 36, seed)
        for (const y of [5, height - 3, height + 3, height * 1.3])
          box(x, y, cz, 4.58, 0.45, 2.5, 37, seed)
      }
      box(24, height * 0.65, z, 10, height * 1.3, 10, 32, 4)
    }
    box(0, height, z, 48, 3.8, 5, 32, 4)
    // Carry the span over the low west frontage into the tower behind it.
    box(-35, height, z, 22, 3.8, 5, 32, 4)
    box(-35, height - 2.2, z, 22, 0.69, 4, 34, 3)
    // Layer the transit deck, maintenance conduits and inset strip lights.
    for (const side of [-1, 1]) {
      box(0, height - 2.2, z + side * 2.2, 48, 0.69, 0.95, 34, 3)
      box(0, height - 2.62, z + side * 2.2, 48, 0.12, 0.64, 33, 2)
      box(0, height + 2, z + side * 2.35, 48, 0.39, 0.74, 34, 3)
      for (let j = -7; j <= 7; j++) {
        box(j * 3, height, z + side * 2.53, 0.21, 3.9, 0.38, 34, 3)
        if (j % 3 === 0)
          box(j * 3, height - 2.17, z + side * 2.71, 1.6, 0.19, 0.12, 33, 2)
      }
    }
    for (let j = -7; j <= 7; j++)
      box(j * 3, height - 2.12, z, 0.32, 0.48, 4.1, 34, 3)
  }
  for (const [seed, { x, z, w, d, top }] of roofs) {
    const side = Math.sign(x)
    const high = noir ? 9 + (seed % 35) : 18 + (seed % 59) + (Math.abs(x) > 45 ? 32 : 0)
    const style = seed % 3
    const floors = noir ? 5 : 3
    let base = top - 0.1
    for (let j = 0; j < floors; j++) {
      const taper = noir ? 0.91 - j * 0.145 : 0.85 - j * 0.13
      const height = high * (noir ? [0.46, 0.23, 0.15, 0.1, 0.06][j] : [0.48, 0.33, 0.19][j])
      const cx = x + (noir ? 0 : side * w * (j % 2 ? -0.13 : 0.09))
      const width = w * taper,
        depth = d * taper
      box(cx, base + height / 2, z, width, height, depth,
        noir ? 32 : style === 1 ? 35 : style === 0 ? 38 : 32, seed)
      if (noir || style !== 1) {
        box(cx, base + height, z, width + 0.6, noir ? 0.42 : 0.9, depth + 0.6, noir && seed % 3 === 0 ? 33 : 38, seed)
        for (const sign of [-1, 1]) {
          box(
            cx + sign * width * 0.47,
            base + height / 2,
            z,
            0.62,
            height + 1.2,
            depth + 0.8,
            34,
            seed,
          )
        }
      }
      base += height
    }
    if (!noir) {
      const mast = x + side * w * 0.09
      for (let j = -1; j <= 1; j++) {
        const h = 2 + ((seed + j + 1) % 4)
        box(mast, base + h / 2, z + j * d * 0.14, w * 0.23, h, d * 0.11, 34, seed)
      }
      box(mast, base + 6, z, 0.38, 12, 0.38, 34, seed)
      box(mast, base + 12, z, 0.42, 0.62, 0.42, 33, 0)
      continue
    }
    box(x, base + 3, z, 2.1, 6, 2.1, 34, seed)
    box(x, base + 8, z, 0.24, 11, 0.24, 34, seed)
    box(x, base + 13.6, z, 0.42, 0.62, 0.42, 33, 0)
  }
  const output = new Float32Array(boxes)
  const codes = new Uint32Array(output.buffer)
  for (let i = 6; i < boxes.length; i += 8) {
    codes[i] = boxes[i]
    codes[i + 1] = boxes[i + 1]
  }
  return output
}
