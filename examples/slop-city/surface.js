// Shared San Francisco-style terrain elevation contract for Slop City.
// Kept bit-for-bit identical in formula to surfaceAt/surfaceSlope in drive.wgsl.

export const TILE_Z = 704 // 8 exact 88 m city blocks ([-528, +176))
export const TRAFFIC_SPAN_Z = 440 // 5 exact 88 m city blocks

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/**
 * Deterministic multi-harmonic San Francisco terrain elevation in metres.
 * - Longitudinal Nob Hill / Russian Hill crests & dips along the avenue (z)
 *   with ~16-24 m elevation relief and realistic SF grades.
 * - Smooth valley trough across the avenue centerline (|x| <= 11.5 m) so the
 *   road stays level laterally while conforming to rolling longitudinal hills.
 * - Gentle terraced cross-street hillsides on both flanks (|x| > 11.5 m).
 */
export function surfaceAt(x, z) {
  const p = z + 468.0
  const longHill =
    8.6 * Math.sin(p * 0.0165) +
    4.2 * Math.sin(p * 0.029 - 0.75) +
    3.0 * Math.cos(p * 0.0092 + 0.35) +
    14.0

  const ax = Math.abs(x)
  const flank = smoothstep(11.5, 28.0, ax)
  const dist = Math.max(0.0, ax - 11.5)
  const sx = x >= 0 ? 1.0 : -1.0
  const ridge =
    0.085 * dist * Math.min(1.0, dist / 60.0 + 0.55) * (0.65 + 0.35 * Math.sin(z * 0.011 + sx * 1.1)) +
    2.4 * Math.sin(x * 0.024 + z * 0.008)
  const rawSide = Math.max(0.0, ridge)
  const stepSize = 3.2
  const s = rawSide / stepSize
  const fs = Math.floor(s)
  const terraced = (fs + smoothstep(0.18, 0.82, s - fs)) * stepSize
  const sideLift = flank * Math.min(34.0, terraced)

  return longHill + sideLift
}

/**
 * Terrain slope gradient { dx, dz } at (x, z) via central finite differences.
 * Matches surfaceSlope(x, z) in drive.wgsl.
 */
export function surfaceSlope(x, z) {
  const eps = 0.5
  const dx = (surfaceAt(x + eps, z) - surfaceAt(x - eps, z)) / (2.0 * eps)
  const dz = (surfaceAt(x, z + eps) - surfaceAt(x, z - eps)) / (2.0 * eps)
  return { dx, dz }
}

/**
 * Rigid Z shift (multiple of TILE_Z) placing a base city coordinate z0 into
 * the active open-world window [refZ - 132, refZ + 572) around refZ.
 */
export function cityTileShift(z0, refZ) {
  return Math.floor((refZ + 220.0 - z0) / TILE_Z + 0.5) * TILE_Z
}
