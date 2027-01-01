// Lit signs and shopfronts, binned along the avenue for reflection rays.
// Layout: the height of the tallest card, 192 vec2u (first, count), west then
// east, then 32-byte cards.
import { SIGN, TUBE } from './signage.js'

const SHOP = 10, STRIP = 33
const origin = -520, step = 4, bins = 96
const inner = 8.9, outer = 17.2

export function streetCards(meshes) {
  const lists = Array.from({ length: bins * 2 }, () => [])
  for (const mesh of meshes) {
    const data = new Float32Array(mesh.buffer, mesh.byteOffset, mesh.length)
    const words = new Uint32Array(mesh.buffer, mesh.byteOffset, mesh.length)
    for (let i = 0; i < mesh.length; i += 8) {
      const material = words[i + 6]
      if (material !== SHOP && material !== SIGN && material !== TUBE && material !== STRIP) continue
      const [x, y, z, w, h, d] = data.subarray(i, i + 6)
      const reach = Math.abs(x)
      if (reach < inner || reach - w / 2 > outer || y < 0 || Math.max(w, h, d) < 0.9) continue
      const side = x > 0 ? bins : 0
      const first = Math.max(0, Math.floor((z - d / 2 - origin) / step))
      const last = Math.min(bins - 1, Math.floor((z + d / 2 - origin) / step))
      for (let bin = first; bin <= last; bin++) lists[side + bin].push([x, y, z, words[i + 7], w / 2, h / 2, d / 2, material])
    }
  }
  const total = lists.reduce((n, list) => n + list.length, 0)
  const head = 4 + lists.length * 2
  const out = new Float32Array(head + total * 8)
  const words = new Uint32Array(out.buffer)
  let next = 0
  lists.forEach((list, bin) => {
    words.set([next, list.length], 4 + bin * 2)
    for (const [x, y, z, code, a, b, c, material] of list) {
      const at = head + next++ * 8
      out[0] = Math.max(out[0], y + b)
      out.set([x, y, z, 0, a, b, c], at)
      words[at + 3] = code
      words[at + 7] = material
    }
  })
  return out
}
