// Grow once from the packed trunk locations. No foliage depends on draw order.
function randomStream(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

const add = (a, b, t = 1) => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t]
const polar = (angle, rise, radius) => [Math.cos(angle) * radius, rise, Math.sin(angle) * radius]

// Growth habits are coupled so even young specimens keep a recognizable silhouette.
// Lift is the angle of the outer sprays. Taper controls how fast the crown narrows.
const species = [
  // Elm: a high fork and ascending, vase-shaped scaffold.
  {
    width: 2.78,
    height: 4.2,
    fork: 0.55,
    taper: 0.36,
    lift: 0.17,
    bark: 0.91,
    tint: [0.26, 0.43, 0.13],
  },
  // Poplar: close to a single upright leader.
  {
    width: 1.38,
    height: 6.3,
    fork: 0.38,
    taper: 0.73,
    lift: 0.66,
    bark: 0.8,
    tint: [0.14, 0.35, 0.15],
  },
  // Oak: heavy, low spreading limbs.
  {
    width: 3.36,
    height: 3.26,
    fork: 0.36,
    taper: 0.31,
    lift: -0.12,
    bark: 0.69,
    tint: [0.19, 0.33, 0.09],
  },
  // Birch: pale stem, arching tips and hanging sprays.
  {
    width: 2.24,
    height: 4.84,
    fork: 0.48,
    taper: 0.5,
    lift: -0.62,
    bark: 1.78,
    tint: [0.31, 0.46, 0.12],
  },
]

export function growTrees(pack, count) {
  const records = new Uint32Array(pack, 16, count * 8)
  const data = new Float32Array(pack, 16, count * 8)
  const city = new Uint32Array(records.length)
  const wood = [],
    leaves = [],
    ranges = []
  let n = 0
  for (let i = 0; i < records.length; i += 8) {
    const m = records[i + 6]
    if (m === 16) continue
    if (m !== 15) {
      city.set(records.subarray(i, i + 8), n)
      n += 8
      continue
    }
    const x = data[i],
      z = data[i + 2],
      height = data[i + 4]
    ranges.push({ x, z, branch: wood.length / 12, leaf: leaves.length / 12 })
    const random = randomStream(
      Math.imul(records[i], 73856093) ^ Math.imul(records[i + 2], 19349663) ^ records[i + 4],
    )
    const kind = Math.floor(random() * 4)
    const habit = species[kind]
    const age = random()
    const width = habit.width * (0.74 + 0.43 * age)
    const crown = habit.height * (0.78 + 0.18 * age + 0.2 * random()) + height * 0.22
    const fork = height * habit.fork + 0.48
    const phase = random() * 6.283
    const bark = habit.bark * (0.85 + random() * 0.3)
    const hue = random() - 0.5
    const tint = add(habit.tint, [0.13, 0.11, -0.05], hue)
    const limb = (a, b, r, s) => wood.push(...a, r, ...b, s, bark, phase, 0, 0)
    const root = [x, 0, z]
    const trunk = add(root, polar(phase, fork, 0.13 + random() * 0.24))
    const radius = 0.077 + width * 0.034 + age * 0.065
    const ankle = add(root, polar(phase + 0.68, 0.88, 0.08))
    limb(root, ankle, radius * 1.42, radius * 0.88)
    limb(ankle, trunk, radius * 0.9, radius * 0.63)
    // Recessed soil with an iron grate on the avenue, mulch in the park.
    const street = Math.abs(x) < 12
    wood.push(x, street ? 0.178 : 0.206, z, 0.64, 0, 0, 0, 0, bark, phase, street ? 1 : 2, 0)
    const leader = add(trunk, polar(phase + 1.6, crown * 0.72, 0.37))
    limb(trunk, leader, radius * 0.68, 0.032)
    for (let j = 0; j < 5; j++) limb(add(root, polar(j * 1.26, 0.09, 0.38)), ankle, 0.074, 0.09)
    const density = 14 + Math.floor(age * 4 + random() * 4)
    for (let j = 0; j < density; j++) {
      const t = (j + random() * 0.55) / density
      const az = phase + 2.39996 * j + random() * 0.48
      const spread = width * (0.7 + 0.33 * random()) * (1 - t * t) ** habit.taper
      const start = add(trunk, add(leader, trunk, -1), t * 0.92)
      const bend = Math.sin(phase + j * 4.28)
      const arch = kind === 3 ? 0.88 : kind === 2 ? 0.26 : 0.55
      const reach = kind === 0 ? 0.24 : 0.46
      const elbow = add(start, polar(az + bend * 0.52, arch + random() * 0.46, spread * reach))
      const tip = add(trunk, polar(az, crown * (0.25 + 0.72 * t) + 0.28 * bend, spread * 0.91))
      limb(start, elbow, 0.066 * (1 - 0.48 * t), 0.039)
      limb(elbow, tip, 0.041, 0.015)
      for (let k = 0; k < 5; k++) {
        const dir = az + (k - 2) * 0.8 + random() * 0.48
        const base = add(elbow, add(tip, elbow, -1), 0.24 + k * 0.18)
        const rise = 0.09 + habit.lift * (0.45 + 0.14 * k) + random() * 0.52
        const bud = add(base, polar(dir, rise, 0.33 + random() * 0.38))
        limb(base, bud, 0.019, 0.005)
        const sun = 0.58 + 0.38 * t + 0.12 * Math.cos(dir - phase)
        for (let l = 0; l < 6; l++) {
          const angle = dir + l * 2.4
          const length = 0.64 + random() * 0.61
          const pitch = random() * 1.82 - 0.79 + habit.lift
          const axis = polar(angle, Math.sin(pitch) * length, Math.cos(pitch) * length)
          const center = add(bud, axis, 0.4)
          const light = sun * (0.73 + random() * 0.5) + 0.105 * Math.sin(pitch)
          leaves.push(
            ...center,
            length,
            angle,
            pitch,
            random() * 3.14,
            kind,
            tint[0] * light,
            tint[1] * light,
            tint[2] * light,
            phase,
          )
        }
      }
    }
  }
  ranges.push({ branch: wood.length / 12, leaf: leaves.length / 12 })
  return {
    ranges,
    city: city.subarray(0, n),
    wood: new Float32Array(wood),
    leaves: new Float32Array(leaves),
  }
}

// Consecutive trees in the pack normally share a block. Coalesce the
// visible runs, using the shadow frustum rather than the eye for casters.
export function visibleTrees(ranges, camera, reach = Infinity) {
  const runs = []
  const yaw = camera[4],
    sin = Math.sin(yaw),
    cos = Math.cos(yaw)
  const slope = camera[3] / camera[5]
  let start = null
  for (let i = 0; i < ranges.length; i++) {
    const tree = ranges[i]
    const dx = tree.x - camera[0],
      dz = tree.z - camera[2]
    const depth = dx * sin + dz * cos
    // Include the crown radius, pitch and camera banking at the edges.
    const visible =
      i < ranges.length - 1 &&
      ((camera[13] === 2 && camera[7] !== 2) ||
        (camera[7] === 2
          ? Math.abs(dx) < 75 && Math.abs(dz - 42) < 91
          : depth > -9 && depth < reach &&
            Math.abs(dx * cos - dz * sin) < Math.max(0, depth) * slope + 10 + 9 * slope))
    if (visible && !start) start = tree
    if (!visible && start) {
      runs.push({ start, end: tree })
      start = null
    }
  }
  return runs
}

// A twig and its leaflets, rasterized in local coordinates. Premultiplied
// values keep pale fringes out of the filtered lower-resolution levels.
export function leafAtlas(device) {
  const size = 128
  const atlas = device.createTexture({
    size: [size, size, 4],
    format: 'rgba8unorm',
    mipLevelCount: 8,
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
  })
  for (let layer = 0; layer < 4; layer++) {
    const random = randomStream(3107 + layer * 6701)
    let pixels = new Uint8Array(size * size * 4)
    function stroke(x, y, u, v, width, leaf) {
      const dx = u - x,
        dy = v - y,
        len = Math.hypot(dx, dy)
      const light = 0.6 + random() * 0.37
      for (
        let j = Math.max(0, Math.floor(Math.min(y, v) - width));
        j <= Math.min(127, Math.max(y, v) + width);
        j++
      )
        for (
          let i = Math.max(0, Math.floor(Math.min(x, u) - width));
          i <= Math.min(127, Math.max(x, u) + width);
          i++
        ) {
          const t = ((i - x) * dx + (j - y) * dy) / (len * len)
          const d = ((i - x) * dy - (j - y) * dx) / len
          if (t < 0 || t > 1) continue
          if (leaf) {
            const profile = Math.sin(Math.PI * t)
            const edge =
              layer === 2
                ? profile ** 0.5 * (0.91 + 0.19 * Math.cos(t * 25))
                : layer === 3
                  ? profile ** 0.65 * (1.4 - 0.85 * t)
                  : profile ** (layer === 1 ? 0.97 : 0.68)
            if (Math.abs(d) > width * edge) continue
          } else if (Math.abs(d) > width) continue
          const k = 4 * (j * size + i)
          pixels[k] = leaf ? Math.min(255, 255 * light * (d > 0 ? 1 : 0.76) + 25 * t) : 58
          pixels[k + 1] = leaf ? Math.round(255 * t) : 0
          pixels[k + 2] = leaf ? 255 : 0
          pixels[k + 3] = 255
        }
    }
    stroke(64, 5, 64, 114, 1, false)
    for (let row = 0; row < 7; row++)
      for (const sign of [-1, 1]) {
        const y = 10 + row * 14 + random() * 7
        const extent = (0.58 + 0.44 * random()) * (1 - row * 0.044)
        const dx = sign * 52 * extent,
          dy = 12 + random() * 16
        stroke(64, y, 64 + dx, y + dy, 0.82, false)
        for (let j = 0; j < 9; j++) {
          const t = 0.075 + j * 0.107 + random() * 0.08
          const a = 64 + dx * t,
            b = y + dy * t
          const length = 9 + random() * 10
          stroke(
            a,
            b,
            a + sign * length * (0.27 + random() * 0.66),
            b + length * (j % 2 ? -0.67 : 0.81) + random() * 6 - 3,
            [4.3, 3.05, 5.2, 3.9][layer] * (0.75 + random() * 0.46),
            true,
          )
        }
      }
    for (let side = size, level = 0; side >= 1; side /= 2, level++) {
      device.queue.writeTexture(
        { texture: atlas, mipLevel: level, origin: [0, 0, layer] },
        pixels,
        { bytesPerRow: side * 4 },
        [side, side],
      )
      const next = new Uint8Array(side * side)
      for (let i = 0; i < side / 2; i++)
        for (let j = 0; j < side / 2; j++)
          for (let k = 0; k < 4; k++) {
            const a = (i * side + j) * 8 + k,
              b = a + side * 4
            next[((i * side) / 2 + j) * 4 + k] = Math.round(
              (pixels[a] + pixels[a + 4] + pixels[b] + pixels[b + 4]) * 0.25,
            )
          }
      pixels = next
    }
  }
  return atlas.createView({ dimension: '2d-array' })
}
