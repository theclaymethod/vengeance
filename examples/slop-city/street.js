// Metres from the centreline. The packed sidewalk starts at 8.5 m and
// ends 7 m short of each junction. Road seeds label the strips in paint().
export const edge = 8.5, gutter = 7.9, fall = 0.02
const spacing = 22, halfLength = 0.45
export function streetPlan(box, road, paving) {
  for (let z = -484; z <= 132; z += 88) {
    for (const side of [-1, 1]) {
      // The vertex stage lifts the strips from gutter to crown across junctions.
      const strip = (a, b, start, end, tag) =>
        box(side * (a + b) / 2, -0.04, z + (start + end) / 2, b - a, 0.08, end - start, road, tag)
      strip(0, gutter, -44, 44, 1)
      let start = -44
      for (let at = -44 + spacing / 2; at < 44; at += spacing) {
        strip(gutter, edge, start, at - halfLength, 2)
        strip(gutter, edge, at - halfLength, at + halfLength, 3)
        start = at + halfLength
      }
      strip(gutter, edge, start, 44, 2)
      box(side * (edge + 0.12), 0.176, z, 0.24, 0.012, 74, paving, 1)
    }
  }
}

export function bedHeight(x, z) {
  const l = Math.abs(x)
  const inlet = l > gutter && Math.abs(z - (Math.floor(z / spacing) + 0.5) * spacing) < halfLength
  return (edge - l) * fall - (inlet ? 0.006 : 0)
}
