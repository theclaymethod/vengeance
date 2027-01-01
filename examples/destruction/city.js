export const BAY = 1.5
export const FLOOR = 1.2
export const LIMIT = 62
export const GRID = {x: 48, y: 16, z: 48}
export const REGION = {origin: [-48, 0, -48], size: [96, 40, 96]}

const GRAVITY = 16
const STRIDE = 16
const PILE = 128

export function createCity() {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const chunks = [], buildings = []
  const pile = new Float32Array(PILE * PILE)
  const pileCell = (x, z) => {
    const i = Math.min(PILE - 1, Math.max(0, Math.floor(x + PILE / 2)))
    const k = Math.min(PILE - 1, Math.max(0, Math.floor(z + PILE / 2)))
    return k * PILE + i
  }

  const styles = [
    {tint: [.62, .34, .24], kind: 0},
    {tint: [.74, .68, .55], kind: 0},
    {tint: [.20, .36, .44], kind: 1},
    {tint: [.44, .47, .52], kind: 0},
    {tint: [.16, .22, .34], kind: 1},
    {tint: [.70, .52, .30], kind: 0},
  ]

  for (let bx = -4; bx <= 4; bx++) for (let bz = -5; bz <= 3; bz++) {
    if (Math.abs(bx) <= 0 && bz >= -1) continue
    const cx = bx * 11.5 + (random() - .5) * 1.2
    const cz = bz * 11.5 + (random() - .5) * 1.2
    const nx = 3 + Math.floor(random() * 2), nz = 3 + Math.floor(random() * 2)
    const near = Math.hypot(bx, bz + 2)
    const floors = Math.max(3, Math.round(4 + random() * 9 + (near < 2.5 ? 6 * random() : 0)))
    const style = styles[Math.floor(random() * styles.length)]
    const building = {cells: new Map(), nx, nz, floors, total: 0, standing: 0, ground: nx * nz, dirty: false, fallen: false, chunks: []}
    for (let y = 0; y < floors; y++) for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
      const edge = i === 0 || k === 0 || i === nx - 1 || k === nz - 1
      const roofDetail = y === floors - 1
      const chunk = {
        b: buildings.length, i, y, k,
        home: [cx + (i - (nx - 1) / 2) * BAY, (y + .5) * FLOOR, cz + (k - (nz - 1) / 2) * BAY],
        p: null, q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0],
        size: [BAY * (edge ? .99 : .96), FLOOR * .98, BAY * (edge ? .99 : .96)],
        tint: style.tint.map(c => c * (.88 + .24 * random())),
        kind: roofDetail ? 2 : style.kind,
        state: 0, delay: 0, rest: 0, glow: 0,
      }
      chunk.p = chunk.home.slice()
      building.cells.set(y * 100 + i * 10 + k, chunk)
      building.chunks.push(chunk)
      chunks.push(chunk)
    }
    building.total = building.standing = building.chunks.length
    buildings.push(building)
  }

  const data = new Float32Array(chunks.length * STRIDE)
  const occupancy = new Uint8Array(GRID.x * GRID.y * GRID.z)
  let destroyed = 0
  let active = []

  function write(index) {
    const c = chunks[index], o = index * STRIDE
    data.set(c.p, o); data[o + 3] = c.kind
    data.set(c.q, o + 4)
    data.set(c.size, o + 8); data[o + 11] = c.glow
    data.set(c.tint, o + 12); data[o + 15] = c.state
  }

  function release(c, velocity, delay = 0) {
    if (c.state !== 0) return false
    const building = buildings[c.b]
    c.state = 1
    c.delay = delay
    c.v = velocity.slice()
    c.w = [(random() - .5) * 5, (random() - .5) * 3, (random() - .5) * 5]
    c.size = c.size.map(s => s * (.62 + .3 * random()))
    building.standing--
    building.dirty = true
    destroyed++
    active.push(c)
    return true
  }

  // Anything no longer connected to the ground through face neighbours falls.
  function settleSupport(building) {
    building.dirty = false
    const seen = new Set(), queue = []
    let ground = 0
    for (const c of building.chunks) if (c.state === 0 && c.y === 0) {
      ground++
      seen.add(c); queue.push(c)
    }
    if (!building.fallen && ground < building.ground * .52) {
      building.fallen = true
      const lean = [(random() - .5) * 2.4, 0, (random() - .5) * 2.4]
      for (const c of building.chunks) release(c, [lean[0] * c.y * .18, -1, lean[2] * c.y * .18], .06 * c.y + random() * .18)
      building.dirty = false
      return
    }
    const steps = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
    const reach = new Map(queue.map(c => [c, 0]))
    for (let head = 0; head < queue.length; head++) {
      const c = queue[head]
      for (const [di, dy, dk] of steps) {
        const i = c.i + di, y = c.y + dy, k = c.k + dk
        if (i < 0 || k < 0 || y < 0 || i >= building.nx || k >= building.nz) continue
        const n = building.cells.get(y * 100 + i * 10 + k)
        if (!n || n.state !== 0) continue
        // Sideways spans only carry a few bays before they shear off.
        const span = dy === 1 ? 0 : reach.get(c) + 1
        if (span > 2 || (seen.has(n) && reach.get(n) <= span)) continue
        seen.add(n); reach.set(n, span); queue.push(n)
      }
    }
    for (const c of building.chunks) if (c.state === 0 && !seen.has(c))
      release(c, [(random() - .5) * 1.5, -.5, (random() - .5) * 1.5], .05 + random() * .2)
    building.dirty = false
  }

  function strike(center, radius, push, lift) {
    let hits = 0
    for (const building of buildings) {
      for (const c of building.chunks) {
        const dx = c.p[0] - center[0], dy = c.p[1] - center[1], dz = c.p[2] - center[2]
        const d = Math.hypot(dx, dy, dz)
        if (d > radius) continue
        const falloff = 1 - d / radius
        const speed = push * (.35 + falloff)
        const v = [dx / (d || 1) * speed + (random() - .5) * 2, dy / (d || 1) * speed * .4 + lift * falloff + random() * 2, dz / (d || 1) * speed + (random() - .5) * 2]
        if (c.state === 0) { if (release(c, v)) hits++ }
        else if (c.delay <= 0) {
          if (c.state === 2) { c.state = 1; active.push(c) }
          for (let a = 0; a < 3; a++) c.v[a] += v[a] * .6
        }
      }
    }
    return hits
  }

  // Falling masonry knocks loose the standing bays it lands against.
  function chip(at) {
    for (const building of buildings) {
      const first = building.chunks[0].home
      if (at[0] < first[0] - BAY || at[2] < first[2] - BAY || at[0] > first[0] + building.nx * BAY || at[2] > first[2] + building.nz * BAY) continue
      for (const c of building.chunks)
        if (c.state === 0 && Math.hypot(c.p[0] - at[0], c.p[1] - at[1], c.p[2] - at[2]) < 1.4)
          release(c, [(random() - .5) * 3, 0, (random() - .5) * 3])
    }
  }

  function update(dt, dust) {
    for (const building of buildings) if (building.dirty) settleSupport(building)
    const next = []
    for (const c of active) {
      if (c.delay > 0) {
        c.delay -= dt
        next.push(c)
        continue
      }
      c.v[1] -= GRAVITY * dt
      for (let a = 0; a < 3; a++) c.p[a] += c.v[a] * dt
      const [x, y, z, w] = c.q, [ax, ay, az] = c.w
      const q = [
        x + .5 * dt * (ax * w + ay * z - az * y),
        y + .5 * dt * (ay * w + az * x - ax * z),
        z + .5 * dt * (az * w + ax * y - ay * x),
        w - .5 * dt * (ax * x + ay * y + az * z),
      ]
      const len = Math.hypot(...q)
      c.q = q.map(n => n / len)
      const cell = pileCell(c.p[0], c.p[2])
      const floor = pile[cell] + Math.min(c.size[0], c.size[1]) * .45
      if (c.p[1] <= floor) {
        const impact = -c.v[1]
        c.p[1] = floor
        if (impact > 7) {
          dust(c.p, 2, 1.4)
          if (random() < .3) chip(c.p)
        }
        c.v[1] = impact > 3 ? impact * .22 : 0
        c.v[0] *= .58; c.v[2] *= .58
        c.w = c.w.map(n => n * .5)
        if (Math.hypot(...c.v) < 1.1) {
          c.state = 2
          c.rest = floor
          if (pile[cell] < 3.2) pile[cell] += c.size[1] * .22
          continue
        }
      }
      next.push(c)
    }
    active = next
  }

  function pack() {
    occupancy.fill(0)
    for (let n = 0; n < chunks.length; n++) {
      write(n)
      const c = chunks[n]
      const i = Math.floor((c.p[0] - REGION.origin[0]) / REGION.size[0] * GRID.x)
      const j = Math.floor(c.p[1] / REGION.size[1] * GRID.y)
      const k = Math.floor((c.p[2] - REGION.origin[2]) / REGION.size[2] * GRID.z)
      if (i < 0 || j < 0 || k < 0 || i >= GRID.x || j >= GRID.y || k >= GRID.z) continue
      const o = (k * GRID.y + j) * GRID.x + i
      occupancy[o] = Math.min(255, occupancy[o] + (c.state === 0 ? 110 : 60))
    }
    return data
  }

  // Standing blocks push the colossus back so it has to break its way through.
  function blocking(x, z, radius) {
    for (const building of buildings) for (const c of building.chunks) {
      if (c.state !== 0 || c.y > 3) continue
      if (Math.abs(c.p[0] - x) < radius + BAY / 2 && Math.abs(c.p[2] - z) < radius + BAY / 2) return c
    }
    return null
  }

  return {
    chunks, data, occupancy, strike, update, pack, blocking, buildings,
    count: chunks.length,
    get ruined() { return destroyed / chunks.length },
    get moving() { return active.length },
  }
}
