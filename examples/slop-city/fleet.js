// Trucks, buses, trains and spinners. Each is a short table of boxes and wheels
// that drive.wgsl expands in its vertex stage, so there is no mesh to ship.
// Road vehicles take over car slots and keep that car's lane, timing and signals.
import { sign } from './signage.js'
import { surfaceAt, TILE_Z, cityTileShift } from './surface.js'

const PAINT = 0, GLASS = 1, TRIM = 2, HEAD = 3, TAIL = 4, CABIN = 5, ROUTE = 6, CARGO = 7, METAL = 8, MARKER = 9, STRIP = 10, WHEEL = 20
const codes = new Uint32Array(1), bits = new Float32Array(codes.buffer)
const packed = (code) => ((codes[0] = code), bits[0])
const both = [-1, 1]
// One row: centre, material, size, then a windscreen rake in metres or a sign code.
const part = (x, y, z, w, h, d, material, extra = 0) => [x, y, z, material, w, h, d, extra]
const wheels = (half, radius, ...axles) => axles.flatMap((z) => both.map((s) => part(s * (half - 0.14), radius, z, 0.28, radius, 0, WHEEL)))
const lamps = (half, y, nose, tail) => both.flatMap((s) => [
  part(s * (half - 0.32), y, nose + 0.01, 0.42, 0.16, 0.06, HEAD),
  part(s * (half - 0.2), y + 0.1, -tail - 0.01, 0.22, 0.42, 0.06, TAIL),
])
const markers = (half, y, from, to, n) => both.flatMap((s) =>
  Array.from({ length: n }, (_, k) => part(s * (half + 0.01), y, from + ((to - from) * k) / (n - 1), 0.03, 0.07, 0.16, MARKER)))

function truck(length, height) {
  const nose = length / 2, tail = nose, cab = nose - 1.9
  return [
    part(0, 0.62, -0.1, 1.1, 0.22, length - 0.5, TRIM),
    part(0, 0.92, nose - 0.95, 2.28, 0.9, 1.9, PAINT),
    part(0, 1.95, nose - 1, 2.24, 1.2, 1.8, GLASS, -0.34),
    part(0, 2.62, nose - 1.16, 2.2, 0.2, 1.42, PAINT, -0.1),
    part(0, 0.5, nose - 0.04, 2.34, 0.34, 0.24, TRIM),
    part(0, 0.98, nose + 0.01, 1.3, 0.3, 0.05, METAL),
    part(0, (height + 0.92) / 2, (cab - 0.18 - tail) / 2, 2.42, height - 0.92, cab - 0.18 + tail, CARGO),
    part(0, height - 0.5, cab - 0.02, 1.7, 0.62, 0.44, METAL),
    part(0, 0.46, -tail + 0.08, 2.2, 0.14, 0.12, TRIM),
    ...both.map((s) => part(s * 1.32, 1.9, nose - 0.5, 0.1, 0.52, 0.2, TRIM)),
    ...both.map((s) => part(s * 1.1, 0.72, -0.35, 0.12, 0.42, length * 0.3, METAL)),
    ...lamps(1.14, 0.78, nose, tail), ...markers(1.21, height - 0.08, cab - 0.4, -tail + 0.2, 4),
    ...wheels(1.16, 0.48, nose - 1.25, ...(length > 9 ? [-tail + 1.5, -tail + 2.6] : [-tail + 1.7])),
  ]
}
function bus(length, decks) {
  const half = 1.26, nose = length / 2, tail = nose, top = decks * 2.05 + 1.05
  const route = packed(sign('terminal', 'black', 'amber', 'flaps'))
  const rows = [
    part(0, 0.72, 0, 2.52, 0.8, length, PAINT),
    part(0, top - 0.12, 0, 2.48, 0.28, length - 0.12, PAINT),
    part(0, top + 0.12, -length * 0.16, 1.7, 0.26, length * 0.4, METAL),
    part(0, 0.42, 0, 2.3, 0.22, length - 1, TRIM),
    part(0, top - 0.42, nose + 0.02, 1.9, 0.32, 0.06, ROUTE, route),
    part(0, top - 0.42, -tail - 0.02, 1.2, 0.28, 0.06, ROUTE, route),
    part(0, 0.5, nose, 2.46, 0.3, 0.16, TRIM),
  ]
  for (let k = 0; k < decks; k++) {
    rows.push(part(0, 1.12 + k * 2.05 + 0.66, 0, 2.5, 1.32, length - 0.04, CABIN))
    rows.push(part(0, 1.3 + k * 2.05, -tail - 0.01, 2.44, 0.7, 0.05, PAINT))
    if (k) rows.push(part(0, 0.82 + k * 2.05 + 0.02, 0, 2.53, 0.5, length + 0.01, CARGO))
  }
  return [...rows, ...both.map((s) => part(s * 1.36, 2.1, nose - 0.1, 0.1, 0.5, 0.22, TRIM)),
    ...lamps(half, 0.78, nose, tail), ...markers(half, top - 0.3, nose - 1, -tail + 1, 3), ...wheels(1.24, 0.5, nose - 2.5, -tail + 3)]
}
const carriage = [
  part(0, 0.5, 0, 2.5, 0.56, 15.2, TRIM), part(0, 1.1, 0, 2.86, 0.72, 15.7, PAINT), part(0, 2.16, 0, 2.84, 1.4, 15.6, CABIN),
  part(0, 3.1, 0, 2.8, 0.5, 15.7, PAINT), part(0, 3.46, 0, 1.9, 0.26, 11, METAL),
  ...both.map((s) => part(s * 1.44, 0.8, 0, 0.04, 0.07, 15.2, STRIP)),
  ...both.flatMap((e) => [part(0, 3.02, e * 7.87, 1.5, 0.28, 0.06, ROUTE, packed(sign('terminal', 'black', 'amber', 'flaps'))),
    ...both.map((s) => part(s * 0.95, 1.14, e * 7.87, 0.4, 0.16, 0.06, e > 0 ? HEAD : TAIL))]),
]
const spinner = [
  part(0, 0.5, 0, 2, 0.42, 4.6, PAINT, -0.5), part(0, 0.92, 0.25, 1.55, 0.5, 2.5, GLASS, -0.9), part(0, 0.3, -0.1, 1.5, 0.16, 3.8, TRIM),
  part(0, 0.86, -1.5, 1.7, 0.3, 1.5, PAINT, -0.2), part(0, 1.22, -0.2, 0.9, 0.1, 0.16, STRIP),
  ...both.flatMap((s) => [part(s * 1.12, 0.42, 1.5, 0.5, 0.5, 1.05, TRIM), part(s * 1.12, 0.42, -1.55, 0.5, 0.5, 1.05, TRIM),
    part(s * 1.12, 0.14, 1.5, 0.4, 0.06, 0.9, STRIP), part(s * 1.12, 0.14, -1.55, 0.4, 0.06, 0.9, STRIP),
    part(s * 0.6, 0.5, 2.32, 0.42, 0.1, 0.06, HEAD), part(s * 0.66, 0.62, -2.3, 0.5, 0.1, 0.06, TAIL)]),
]

const body = (half, length, height, rows) => ({ half, reach: length / 2, height, rows })
const models = {
  van: body(1.21, 7.4, 3.2, truck(7.4, 3.2)),
  hauler: body(1.21, 10.6, 3.9, truck(10.6, 3.9)),
  bus: body(1.26, 12, 3.1, bus(12, 1)),
  decker: body(1.26, 11, 5.15, bus(11, 2)),
  carriage: body(1.45, 15.8, 3.6, carriage),
  spinner: body(1.35, 4.7, 1.3, spinner),
}
const names = Object.keys(models)
const livery = {
  van: [['ramen', 'brick', 'cream'], ['bakery', 'cream', 'black'], ['laundry', 'teal', 'white'], ['coffee', 'rust', 'cream']],
  hauler: [['music', 'navy', 'teal'], ['deli', 'slate', 'amber'], ['news', 'butter', 'black']],
  bus: [['coffee', 'mint', 'white'], ['theatre', 'sky', 'navy']],
  decker: [['cinema', 'oxblood', 'gold'], ['hotel', 'brick', 'cream']],
}
// Car slots that carry a heavy vehicle. The rest stay cars.
const slots = new Map(Object.entries({
  31: 'bus', 38: 'van', 11: 'hauler', 90: 'decker', 80: 'hauler', 96: 'bus',
  10: 'van', 28: 'van', 51: 'van', 70: 'hauler', 36: 'van', 56: 'bus', 58: 'hauler', 77: 'van',
  13: 'van', 33: 'hauler', 54: 'bus', 32: 'van', 55: 'bus', 73: 'hauler', 74: 'van', 22: 'bus',
}).map(([slot, name]) => [Number(slot), name]))

const car = { half: 1, reach: 2.3, height: 1.4 }
// Half width, half length and roof height of whatever occupies a slot.
export const extent = (slot) => (slots.has(slot) ? models[slots.get(slot)] : car)

// Keep each long vehicle's nose at its car's stop line and its flank in lane.
export function placeFleet(data) {
  const placed = new Float32Array(data), words = new Uint32Array(placed.buffer)
  for (const [slot, name] of slots) {
    const at = slot * 8, dir = placed[at + 3], cross = placed[at + 5] === 2
    if (at >= placed.length) continue
    words[at + 7] = liveryOf(slot)
    placed[at + (cross ? 0 : 2)] -= dir * (models[name].reach - 2.3) * (placed[at + 5] ? 1 : 0)
    if (!cross && Math.abs(placed[at]) < 10) placed[at] = Math.sign(placed[at]) * (placed[at + 5] ? 4.55 : 7.15)
  }
  return placed
}

// The elevated line crosses the avenue on a viaduct at each of these junctions.
// Anything flying the avenue has to clear `deck` to `deck + train` metres there.
export const viaduct = { junctions: [-352, -176], deck: 13.4, rail: 14.75, train: 3.7, half: 3.7 }
const carriages = 5, loop = 460, pace = 17
const cruisers = [[-5, 27, 1, 21, 40], [5.5, 47, -1, 26, 150], [-3, 51, 1, 30, 260], [6, 63, -1, 23, 330], [0, 84, 1, 34, 90], [-7, 29, -1, 19, 235]]
const trains = viaduct.junctions.length * carriages
export const airborne = trains + cruisers.length

// Rows use the car stream layout: position, heading, unused, wheel turn, state, livery.
export function poseAirborne(out, time, refZ = -352) {
  const words = new Uint32Array(out.buffer, out.byteOffset, out.length)
  let n = 0
  const put = (x, y, z, yaw, kind, code) => {
    out.set([x, y, z, yaw, 0, 0], n * 8)
    words[n * 8 + 6] = (names.indexOf(kind) + 1) << 8
    words[n++ * 8 + 7] = code
  }
  viaduct.junctions.forEach((baseZ, line) => {
    const z = baseZ + cityTileShift(baseZ, refZ)
    const dir = line % 2 ? -1 : 1
    const head = ((time * pace + (line ? 96 : 172)) % loop) - loop / 2
    for (let k = 0; k < carriages; k++) {
      const x = dir * (head - k * 16.1)
      put(x, viaduct.rail + surfaceAt(0, z), z, (dir * Math.PI) / 2, 'carriage', sign('terminal', line ? 'slate' : 'enamel', 'amber', 'painted'))
    }
  })
  cruisers.forEach(([x, y, dir, speed, phase], k) => {
    const z = refZ - 140 + (((dir * (time * speed + phase) + 140) % 420) + 420) % 420
    const cx = x + Math.sin(time * 0.5 + k) * 0.8
    put(cx, y + surfaceAt(cx, z) + Math.sin(time * 0.7 + k * 2), z, dir > 0 ? 0 : Math.PI, 'spinner', sign('sky', k % 2 ? 'black' : 'slate', 'teal', 'painted'))
  })
}

// Headers come first, one per kind: where its rows start, boxes, wheels.
export function fleetTable() {
  const rows = names.map((name) => models[name].rows)
  let first = names.length + 1
  const heads = [new Array(8).fill(0)]
  for (const list of rows) {
    const round = list.filter((row) => row[3] === WHEEL).length
    heads.push([first, list.length - round, round, 0, 0, 0, 0, 0])
    first += list.length
  }
  return new Float32Array([...heads, ...rows.flat()].flat())
}

function vertexCount(name) {
  const round = models[name].rows.filter((row) => row[3] === WHEEL).length
  return (models[name].rows.length - round) * 36 + round * 144
}
export const airborneBatches = () => [['carriage', 0, trains], ['spinner', trains, cruisers.length]]
  .map(([name, first, count]) => ({ vertices: vertexCount(name), first, count }))
const proxy = ({ half, reach, height }) => [half, reach, reach, height, 0, 0, 0, 0]
// Draw batches for the heavy slots. `profile` is the box that car paint reflects.
export function fleetBatches(cars) {
  return names.map((name, k) => {
    return {
      kind: k + 1, profile: proxy(models[name]), vertices: vertexCount(name),
      ids: [...slots].filter(([slot, kind]) => kind === name && slot < cars).map(([slot]) => slot),
    }
  })
}
function liveryOf(slot) {
  const choices = livery[slots.get(slot)]
  return sign(...choices[slot % choices.length], 'lightbox')
}
