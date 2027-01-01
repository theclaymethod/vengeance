export const sector = 432
const historyOffset = 28 + 512 * 4
// Five previous-view vectors, one lens vector, five rival positions, six bank/contact vectors and five race-state vectors.
export const viewFloats = historyOffset + 4 * (5 + 1 + 5 + 6 + 5)
export const worlds = ['Torii Canyon', 'Karst Grotto', 'Oculus Speedway', 'Antelope Slot Canyon', 'Glacial Cathedral']
export const pickups = [94, 211, 330]
export const pickupLane = (stage, position) => 1.8 * Math.sin(((stage % worlds.length) * sector + position) * .064)
export function course(seed, world) {
  const { sin, cos } = Math
  // Cardinal cubic interpolation of seeded knots. Leave the portals straight.
  function spline(t, salt, section) {
    const i = Math.floor(t),
      f = t - i
    function knot(j) {
      let n = Math.imul(j + salt + section * 379, 0x9e3779b1) ^ seed
      n = Math.imul(n ^ (n >>> 16), 0x21f0aaad)
      return ((n ^ (n >>> 15)) | 0) / 2147483648
    }
    const a = knot(i - 1),
      b = knot(i),
      c = knot(i + 1),
      d = knot(i + 2)
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))
  }
  return function centre(t, next = false) {
    const w = Math.min(1, Math.max(0, Math.min(t - 16, sector - 12 - t) / 58))
    const k = w * w * (3 - 2 * w)
    const curve = (period, salt) => spline(t / period, salt, (world + Number(next)) % worlds.length)
    const bank = k * 0.43 * curve(49, 81)
    return [
      k * (12 * curve(57, 27) + 5 * sin(t * 0.049)),
      k * 6 * curve(52, 44),
      cos(bank),
      sin(bank),
    ]
  }
}

export function camera(width, height, state, previous) {
  const { travel, time, boost, seed, gi } = state
  const raced = travel % sector
  const free = Math.min(1, Math.min(raced, sector - raced) / 36)
  const gain = free * free * (3 - 2 * free)
  // Pull the eye back, never the racer forward, so pads and pickups still fire
  // under the hull. Every offset fades at the gates to keep crossings seamless.
  const pull = (state.pull || 0) * gain
  const kick = Math.min(1.16, state.kick ?? boost)
  const gap = 7 + pull
  const progress = raced - pull
  const lane = state.lane * (travel < 36 ? 1 : gain),
    lean = state.lean * gain
  const stage = Math.floor(travel / sector),
    world = stage % worlds.length
  const distance = progress + 7
  const remaining = sector - progress
  // Move the virtual eye with the racer near the gate. Limit its retreat
  // at distance so the preview looks down the entry stretch.
  const entry = 7 - Math.min(remaining, 6)
  const preview = !state.rear && remaining < 94
  const data = new Float32Array(viewFloats)
  const { sin, cos, hypot } = Math
  const path = course(seed, world)
  const centre = (z, next = false) => path(z + (next ? entry : distance), next)
  for (let j = -64; j < 192; j++) {
    const offset = 28 + 4 * (64 + j)
    data.set(centre(j), offset)
    if (preview) data.set(centre(j, true), offset + 1024)
  }
  const at = (z, x, y) => {
    const [a, b, c, s] = centre(z)
    return [a + x * c - y * s, b + x * s + y * c, z]
  }
  // Skim the deck, but rise over a crest that would hide the road 44 units out.
  let eyeHeight = 3.48 - gain * (0.73 + 0.35 * kick)
  const follow = gain * (state.follow ?? state.lane) * .78
  const road = (z) => at(z, lane, 0)[1]
  const horizon = road(44),
    low = at(0, follow, eyeHeight)[1]
  let hidden = 1
  for (let z = 6; z <= 30; z += 3)
    hidden += Math.exp(((road(z) + 0.2 - (horizon * z) / 44) / (1 - z / 44) - low) * 3)
  const crest = gain * 0.8 * (1 - Math.exp(-Math.log(hidden) / 4.5))
  eyeHeight += crest
  const eye = at(0, follow, eyeHeight)
  eye[1] += gain * (state.heave || 0) * .32
  const ship = at(gap, lane, 1.04 + gain * (state.heave || 0) + .026 * sin(time * 4))
  // Keep pods in course space. Fade through the portal and during close passes.
  if (!state.rear && state.rivals) {
    for (const [i, pod] of state.rivals.entries()) {
      const z = pod.travel - travel
      const fade = Math.min(1, (z + 4) / 2, (86 - z) / 16, (sector - raced - z) / 10,
        (raced + z) / 8 + (stage === 0 ? 1 : 0))
      if (fade > 0) {
        data.set([...at(gap + z, pod.lane, .96 + .04 * sin(time * 4 + i)), fade], historyOffset + 24 + 4 * i)
        data.set([pod.lean, pod.grind, pod.hit], historyOffset + 44 + 4 * i)
      }
    }
  }
  data.set([lean, (state.grind || 0) * gain, state.hit || 0, (state.bank || 0) * gain], historyOffset + 64)
  data[historyOffset + 22] = state.scrape || 0
  // Only trace the ghost on the visible stretch of this side of the gate.
  if (state.ghost && !state.rear) {
    const [z, x] = state.ghost
    const ahead = raced + z
    const fade = Math.min(1, (z + 4) / 3, (65 - z) / 18, ahead / 12,
      (sector - ahead) / 12, raced / 12, (sector - raced) / 12)
    if (fade > 0) data.set([...at(gap + z, x, 1.04), fade], data.length - 16)
  }
  const portrait = Math.max(0, Math.min(1, (1 - width / height) / 0.4))
  const aimHeight = 2.08 + portrait * 0.84 + gain * 0.24 * kick + 0.5 * crest
  const dest = at(state.rear ? -12 : 12, follow + lane * .14 + gain * (state.lead || 0), aimHeight)
  // The forward target reaches past the straight entrance before the eye does.
  // Keep the aim continuous through the straight tangent.
  if (!state.rear && progress < 6) {
    const t = progress / 6
    const blend = t * t * (3 - 2 * t)
    dest[0] *= blend
    dest[1] = aimHeight + (dest[1] - aimHeight) * blend
  }
  const unit = (a) => a.map((x) => x / hypot(...a))
  const cross = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x]
  const front = unit(dest.map((x, i) => x - eye[i]))
  const [, , c, s] = centre(5)
  const right = unit(cross([-s * 0.78 - lean * 0.052, c, 0], front))
  const up = cross(front, right)
  const focal = Math.max(0.36, Math.min(0.79, (width / height) * 1.04) - kick * (0.115 - portrait * 0.056))
  data.set([
    width,
    height,
    time,
    0,
    ...eye,
    distance,
    ...right,
    lean,
    ...up,
    boost,
    ...front,
    focal,
    ...at(state.rear ? -progress - 5.72 : sector - progress + 5.72, 0, 3.48),
    gi,
    ...ship,
    entry,
  ])
  // XYZ is relative to the current track origin. Shift the previous eye back
  // by the distance it traversed so stationary geometry reprojects in world space.
  const shutter = state.shutterAngle
  if (previous) {
    const view = previous.view
    data.set(view.subarray(4, 20), historyOffset)
    const traversed = distance - view[7]
    data[historyOffset + 2] -= traversed
    data.set(view.subarray(view.length - 8, view.length - 4), historyOffset + 16)
    data[historyOffset + 18] -= traversed
  }
  data.set([state.focus ?? 12, state.aperture ?? 0], historyOffset + 20)
  // A negative fraction keeps the original speed effect. Zero closes the
  // shutter, including the first frame after a cut.
  data[data.length - 20] = state.motionSpeed ?? 0
  data[data.length - 19] = shutter == null ? -1 : previous ? shutter / 360 : 0
  data[data.length - 18] = state.bloomIntensity ?? 1
  new Uint32Array(data.buffer)[3] = world
  // One clock for both sides of the portal. Ease the handoff to blue hour.
  const dusk = state.dusk ?? 0
  const x = Math.max(0, Math.min(1, (dusk - .68) / .3))
  const night = x * x * (3 - 2 * x)
  const gold = dusk * dusk * (1 - night)
  data.set([dusk, gold, night, .035 + .965 * night + .44 * gold], data.length - 12)
  if (!state.rear) {
    const i = pickups.findIndex(z => z > raced)
    if (i >= 0 && pickups[i] - raced < 84) {
      const z = pickups[i], lane = pickupLane(stage, z)
      const draw = state.magnet > 0 ? Math.max(0, 1 - (z - raced) / 28) : 0
      const x = lane + (state.lane - lane) * draw * draw
      data.set([...at(z - progress + 7, x, 1.42 + .14 * sin(time * 4)), i + 1], data.length - 8)
    }
    data.set([state.surge || 0, state.magnet || 0, state.overdrive || 0, state.pad || 0], data.length - 4)
  }
  return data
}
