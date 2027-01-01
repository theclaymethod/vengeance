import { sign } from './signage.js'

// Older tenants upstairs, in the order the shops appear along the avenue.
const upstairs = ['midnight', 'telecom', 'galaxy', 'chemist', 'star', 'sushi', 'sky', 'inn', 'central', 'bath', 'moon', 'pub', 'future', 'teahouse']
const paints = [['brick', 'cream', 'lightbox'], ['slate', 'teal', 'neon'], ['cream', 'red', 'lightbox'], ['black', 'amber', 'neon'],
  ['teal', 'white', 'lightbox'], ['slate', 'red', 'neon'], ['navy', 'cream', 'neon']]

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
      box(side * 62, 165, 262, 110, 330, 64, 40, 7)
      box(side * 9, 128, 262, 3, 256, 50, 38, 11)
      for (let j = 0; j < 4; j++)
        box(side * (148 + j * 13), 62 + (j % 2) * 24, -420 + j * 118, 34, 124 + (j % 2) * 48, 46, 40, 19 + j * 3)
    }
    for (const y of [74, 142]) box(0, y, 262, 20, 7, 34, 38, 7)
    const [x, z] = [57, -176]
    box(x, 49, z + 5, 46, 98, 9, 38, 23)
    for (const edge of [-1, 1]) box(x + edge * 22.4, 50, z - 0.4, 2.4, 104, 4, 38, 23)
    box(x, 47, z - 0.2, 38, 56, 1.2, 39, sign('moonlight', 'black', 'cream', 'lightbox'))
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
  // Neon stacks a second and third storey of tenants above the street's own signs.
  function tenants() {
    shops.sort((a, b) => a[1] - b[1])
    shops.forEach(([x, z, d], k) => {
      const side = Math.sign(x)
      let top = 0
      for (let i = 0; i < city.length; i += 8) {
        const [bx, by, bz, w, h, depth] = data.subarray(i, i + 6)
        if (w > 5 && depth > 5 && bz - depth / 2 < z && bz + depth / 2 > z && Math.abs(bx - (side * w) / 2 - x) < 1.6) top = Math.max(top, by + h / 2)
      }
      const blade = (name, base, at, width, out) => {
        if (base + width * 4 > top + 2.5) return base
        const [field, ink, finish] = paints[(k * 3 + name.length) % paints.length]
        const cx = x - side * (out + width / 2)
        box(cx, base + width * 2, at, width, width * 4, 0.34, 80, sign(name, field, ink, finish))
        for (const t of [0.15, 0.85]) box(x - side * (out + 0.1) / 2, base + width * 4 * t, at, out + 0.2, 0.12, 0.12, 34, k)
        return base + width * 4 + 0.5
      }
      // Each storey starts above the last, so no name covers another on its own wall.
      let base = blade(upstairs[k % upstairs.length], 6.3 + (k % 3) * 0.7, z + d * 0.2, 1.45 + (k % 2) * 0.35, 0.5)
      base = blade(upstairs[(k * 5 + 3) % upstairs.length], base, z - d * 0.12, 1.2 + ((k + 1) % 3) * 0.2, 0.5 + (k % 2) * 0.9)
      if (k % 2) blade(upstairs[(k * 3 + 8) % upstairs.length], base, z + d * 0.3, 1.9, 0.4)
      services(x - side * 0.3, z, side, d, (k * 7919 + 12345) & 0xffff)
    })
  }
  if (!noir) {
    horizon()
    tenants()
  }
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
        box(cx, base + height, z, width + 0.6, noir ? 0.42 : 0.9, depth + 0.6, noir ? 33 : 38, seed)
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
    box(x, base + 8, z, 0.24, 11, 0.24, 33, seed)
  }
  const output = new Float32Array(boxes)
  const codes = new Uint32Array(output.buffer)
  for (let i = 6; i < boxes.length; i += 8) {
    codes[i] = boxes[i]
    codes[i + 1] = boxes[i + 1]
  }
  return output
}
