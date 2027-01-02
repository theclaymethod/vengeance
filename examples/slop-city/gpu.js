import { transport } from './transport.js'
import { cloudSources, cloudBank } from './cloud-bank.js'
import { collapseSources, createCollapseGPU, findHeroTowers, pickHeroTower, CollapseSim } from './collapse/collapse.js'
import { peopleBytes, posePeople } from './people.js'
import { createShutter } from './shutter.js'
import { splitStorefronts, streetMap, streetSize } from './signage.js'
import { district, vents } from './districts.js'
import { streetCards } from './cards.js'
import { createLens, flat, shots } from './lens.js'
import { airborne, airborneBatches, fleetBatches, fleetTable, placeFleet, poseAirborne } from './fleet.js'
import { growTrees, leafAtlas, visibleTrees } from './trees.js'
import { W, H, nearSize } from './water.js'
import { surfaceAt, surfaceSlope, TILE_Z, cityTileShift } from './surface.js'

const _qs = new URLSearchParams(location.search)
const _fullQualityQuery =
  _qs.has('measure') || _qs.has('replay') || _qs.has('cinema') || _qs.get('capture') === '1'
export function isMobilePerf() {
  return !_fullQualityQuery && (innerWidth <= 768 || matchMedia('(pointer: coarse)').matches)
}

// The HDR lens and multisampled scene scale with pixel count, including on Retina.
export function renderScale() {
  if (isMobilePerf()) {
    return Math.min(devicePixelRatio, 0.75, Math.sqrt((320 * 1000) / Math.max(1, innerWidth * innerHeight)))
  }
  return Math.min(devicePixelRatio, Math.sqrt(1920 * 1080 / Math.max(1, innerWidth * innerHeight)))
}

const streetLooks = {
  neon: { ...shots.neon, squeeze: 2.2 },
  neon_storm: { ...shots.neon_storm, squeeze: 2.2 },
  neon_dusk: { ...shots.neon_dusk, squeeze: 2.2 },
  neon_haze: { ...shots.neon_haze, squeeze: 2.2 },
  noir: { ...shots.noir, squeeze: 2.2 },
}
const NEON_MOODS = {
  neon: { shot: 'neon', skyTint: [1.0, 1.0, 1.0, 1.0], atmo: [1.0, 1.0] },
  neon_storm: { shot: 'neon_storm', skyTint: [0.78, 0.94, 1.24, 1.18], atmo: [1.28, 1.22] },
  neon_dusk: { shot: 'neon_dusk', skyTint: [1.24, 0.88, 0.84, 0.92], atmo: [1.14, 1.18] },
  neon_haze: { shot: 'neon_haze', skyTint: [0.88, 1.14, 1.12, 1.48], atmo: [1.18, 1.42] },
}
const moodFor = (s) => (s.weather === 5 ? (NEON_MOODS[s.mood] ?? NEON_MOODS.neon) : NEON_MOODS.neon)
const probeSize = [192, 80, 24]
const bytes = probeSize[0] * probeSize[1] * probeSize[2] * 4
export const reflectionBytes = bytes + 560

// Order boxes by their far edge along the avenue. Every game camera faces +Z
// with less than a quarter turn of yaw and lens, so passed blocks form a prefix.
function alongAvenue(mesh) {
  const data = new Float32Array(mesh.buffer, mesh.byteOffset, mesh.length)
  const words = new Uint32Array(mesh.buffer, mesh.byteOffset, mesh.length)
  const n = mesh.length / 8
  const reach = new Float32Array(n)
  for (let i = 0; i < n; i++) reach[i] = data[i * 8 + 2] + Math.hypot(data[i * 8 + 3], data[i * 8 + 5]) / 2
  const order = Uint32Array.from(reach.keys()).sort((a, b) => reach[a] - reach[b])
  const sorted = new Uint32Array(mesh.length)
  order.forEach((from, to) => sorted.set(words.subarray(from * 8, from * 8 + 8), to * 8))
  return { boxes: sorted, edges: reach.sort() }
}
// Sills, mullions and cables are two thirds of the city's boxes and too thin to
// see through night haze. Keep them apart so distance can drop them.
function splitTrim(mesh) {
  const data = new Float32Array(mesh.buffer, mesh.byteOffset, mesh.length)
  const rows = [[], []]
  for (let i = 0; i < mesh.length; i += 8) {
    const [, middle] = data.slice(i + 3, i + 6).sort()
    rows[+(middle < 0.35)].push(i)
  }
  return rows.map((list) => {
    const own = new Uint32Array(list.length * 8)
    list.forEach((from, k) => own.set(mesh.subarray(from, from + 8), k * 8))
    return own
  })
}
function firstAhead(edges, z) {
  let low = 0, high = edges.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (edges[middle] < z) low = middle + 1
    else high = middle
  }
  return low
}

// Subdivide long road, sidewalk, paving, and park slabs so per-vertex surfaceAt(x, z)
// curves smoothly over San Francisco rolling hills without chord flattening.
function subdivideTerrain(mesh) {
  const data = new Float32Array(mesh.buffer, mesh.byteOffset, mesh.length)
  const words = new Uint32Array(mesh.buffer, mesh.byteOffset, mesh.length)
  const out = []
  for (let i = 0; i < mesh.length; i += 8) {
    const m = words[i + 6]
    const w = data[i + 3], d = data[i + 5]
    const isGround = m === 12 || m === 13 || m === 14 || m === 64 || m === 66
    if (!isGround || (d <= 6.2 && w <= 8.2)) {
      out.push(data[i], data[i + 1], data[i + 2], w, data[i + 4], d, m, words[i + 7])
      continue
    }
    const nx = Math.max(1, Math.ceil(w / 8))
    const nz = Math.max(1, Math.ceil(d / 6))
    const sw = w / nx, sd = d / nz
    const x0 = data[i] - w * 0.5 + sw * 0.5
    const z0 = data[i + 2] - d * 0.5 + sd * 0.5
    const y = data[i + 1], h = data[i + 4], seed = words[i + 7]
    for (let ix = 0; ix < nx; ix++) {
      for (let iz = 0; iz < nz; iz++) {
        out.push(x0 + ix * sw, y, z0 + iz * sd, sw, h, sd, m, seed)
      }
    }
  }
  const f32 = new Float32Array(out)
  const u32 = new Uint32Array(f32.buffer)
  for (let i = 6; i < out.length; i += 8) {
    u32[i] = out[i]
    u32[i + 1] = out[i + 1]
  }
  return u32
}

// Draw sorted city/district boxes across the wrapped TILE_Z corridor.
function drawWrappedBoxes(pass, vbuf, edges, minWorldZ, maxWorldZ, everything) {
  if (!edges.length) return
  pass.setVertexBuffer(0, vbuf)
  if (everything || maxWorldZ - minWorldZ >= TILE_Z - 1) {
    pass.drawIndexed(36, edges.length, 0, 0, 0)
    return
  }
  const wrap = (z) => -528 + ((((z + 528) % TILE_Z) + TILE_Z) % TILE_Z)
  const a = wrap(minWorldZ)
  const b = wrap(maxWorldZ)
  if (a <= b) {
    const first = firstAhead(edges, a)
    const last = firstAhead(edges, b)
    if (first < last) pass.drawIndexed(36, last - first, 0, 0, first)
  } else {
    const first = firstAhead(edges, a)
    if (first < edges.length) pass.drawIndexed(36, edges.length - first, 0, 0, first)
    const last = firstAhead(edges, b)
    if (last > 0) pass.drawIndexed(36, last, 0, 0, 0)
  }
}

// Frustum-cull tiled trees using their wrapped world Z coordinate.
function visibleTiledTrees(ranges, camera, refZ, reach = Infinity) {
  const runs = []
  const yaw = camera[4], sin = Math.sin(yaw), cos = Math.cos(yaw)
  const slope = camera[3] / camera[5]
  let start = null
  for (let i = 0; i < ranges.length; i++) {
    const tree = ranges[i]
    let visible = false
    if (i < ranges.length - 1) {
      const tz = tree.z + cityTileShift(tree.z, refZ)
      const dx = tree.x - camera[0]
      const dz = tz - camera[2]
      const depth = dx * sin + dz * cos
      visible =
        (camera[13] === 2 && camera[7] !== 2) ||
        (camera[7] === 2
          ? Math.abs(dx) < 75 && Math.abs(dz - 42) < 91
          : depth > -9 && depth < reach &&
            Math.abs(dx * cos - dz * sin) < Math.max(0, depth) * slope + 10 + 9 * slope)
    }
    if (visible && !start) start = tree
    if (!visible && start) {
      runs.push({ start, end: tree })
      start = null
    }
  }
  return runs
}

export async function renderer(canvas, device, pack, code, materials, signs, fields) {
  const [day, night, neon, noir] = fields
  const lighting = [day, day, day, night, day, neon, noir]
  const context = canvas.getContext('webgpu')
  if (!context) throw Error('WebGPU required')
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format })
  const U = GPUBufferUsage,
    T = GPUTextureUsage,
    q = device.queue
  const [count, cars, meshBytes] = new Uint32Array(pack, 0, 3)
  const carData = placeFleet(pack.slice(16 + 32 * count, 16 + 32 * (count + cars))).buffer
  const buffer = (size, usage) => device.createBuffer({ size, usage: usage | U.COPY_DST })
  function upload(data, usage = U.VERTEX) {
    const out = buffer(data.byteLength, usage)
    q.writeBuffer(out, 0, data)
    return out
  }
  const forest = growTrees(pack, count)
  const { ranges } = forest
  // Walls, storefronts, awning cloth and holograms, each in order along the avenue.
  const blocks = (mesh) => {
    const [walls, ...rest] = splitStorefronts(mesh)
    const [solid, trim] = splitTrim(new Uint32Array(walls.buffer, walls.byteOffset, walls.length))
    return [solid, ...rest, trim].map((part) => {
      const { boxes, edges } = alongAvenue(part)
      return { buffer: upload(boxes), edges }
    })
  }
  const skyline = [false, true].map(noir => district(forest.city, noir))
  const districts = skyline.map(blocks)
  const city = blocks(subdivideTerrain(forest.city))
  // One list per theme: the plain street, then the street under each district.
  const cards = [[], [skyline[0]], [skyline[1]]].map((extra) => upload(streetCards([forest.city, ...extra]), U.STORAGE))
  // Without its atlas a sign keeps its paint and shape but carries no words.
  const signSize = [signs?.width ?? 1, signs?.height ?? 1]
  const signMap = device.createTexture({
    size: signSize, format: 'rgba8unorm', mipLevelCount: signs ? 7 : 1,
    usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT,
  })
  if (signs) {
    for (let mipLevel = 0; mipLevel < signMap.mipLevelCount; mipLevel++) {
      const [resizeWidth, resizeHeight] = signSize.map(side => side >> mipLevel)
      const level = await createImageBitmap(signs, { resizeWidth, resizeHeight, resizeQuality: 'high', colorSpaceConversion: 'none' })
      q.copyExternalImageToTexture({ source: level }, { texture: signMap, mipLevel }, [resizeWidth, resizeHeight])
      level.close()
    }
    signs.close()
  }
  const street = device.createTexture({ size: streetSize, format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST })
  q.writeTexture({ texture: street }, streetMap(forest.city, skyline), { bytesPerRow: streetSize[0] * 4 }, streetSize)
  const branches = upload(forest.wood)
  const sprays = upload(forest.leaves)
  const leafView = leafAtlas(device)
  const leafFilter = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' })
  // Keep simulation order stable. Batch the draw stream by generated body.
  const source = new Float32Array(carData)
  const stream = new Uint32Array((cars + 1 + airborne) * 8)
  const aloft = new Float32Array(stream.buffer, (cars + 1) * 32)
  const batches = fleetBatches(cars)
  const heavy = new Set(batches.flatMap((batch) => batch.ids))
  const parts = upload(fleetTable(), U.STORAGE)
  const sources = upload(vents)
  const models = ['fastback', 'saloon', 'hatch', 'touring']
  let player = Math.max(0, models.indexOf(new URLSearchParams(location.search).get('car')))
  let offset = pack.byteLength - meshBytes
  let bodies
  for (let family = 0; family < models.length; family++) {
    const vertices = new Uint32Array(pack, offset, 1)[0]
    offset += 4
    const profile = new Float32Array(pack, offset, 8)
    offset += profile.byteLength
    const mesh = upload(pack.slice(offset, offset + vertices * 28))
    offset += vertices * 28
    const ids = []
    for (let i = 0; i < cars; i++) {
      if (!heavy.has(i) && Math.min(models.length - 1, Math.floor(source[8 * i + 4] * models.length)) === family) ids.push(i)
    }
    if (family === player) ids.push(cars)
    batches.push({ profile, mesh, vertices, ids })
    if (family === 0) bodies = batches.length - 1
  }
  const vehicles = buffer(stream.byteLength, U.VERTEX)
  // The draw stream and reflection lists share instance indices, even after a
  // body change. Each entry holds pose, profile, seed, brake state and span.
  const total = cars + 1
  const flights = airborneBatches()
  const proxies = new Float32Array(total * 16)
  const meta = new Uint32Array(proxies.buffer)
  const links = new Uint32Array(total * (total - 1))
  const traffic = buffer(proxies.byteLength, U.STORAGE)
  const neighbors = buffer(links.byteLength, U.STORAGE)
  function updateReflections() {
    let end = 0
    for (let i = 0; i < total; i++) {
      const base = i * 16
      meta[base + 14] = end
      for (let j = 0; j < total; j++) {
        if (i === j) continue
        const dx = proxies[base] - proxies[j * 16]
        const dz = proxies[base + 1] - proxies[j * 16 + 1]
        // 13 m ray plus the distance from each center to the far end of its body.
        if (Math.hypot(dx, dz) < 13 + Math.max(3, proxies[base + 5]) + Math.max(3, proxies[j * 16 + 5])) links[end++] = j
      }
      meta[base + 15] = end
    }
    q.writeBuffer(traffic, 0, proxies)
    if (end) q.writeBuffer(neighbors, 0, links, 0, end)
  }
  const points = buffer(16384 * 16, U.VERTEX)
  const indices = []
  for (let i = 0; i < 24; i += 4) indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3)
  const index = upload(new Uint16Array(indices), U.INDEX)
  const [clouds, collapseAssets] = await Promise.all([cloudSources(), collapseSources()])
  const mobile = isMobilePerf()
  const mainSamples = mobile ? 1 : 4
  let wgslCode = code + '\n' + clouds.code + '\n' + collapseAssets.debrisCode
  if (mobile) {
    wgslCode = wgslCode
      .replaceAll('texture_depth_multisampled_2d', 'texture_depth_2d')
      .replace('select(1.,2.,c.params.w==1.)', 'select(1.,4.,c.params.w==1.)')
      .replace('if(glossy && !mirrored && nightScene() && abs(dir.x)>.02){', 'if(false && glossy && !mirrored && nightScene() && abs(dir.x)>.02){')
      .replace('fn vehicleLight(b:Hit,d:vec3f,background:vec3f,rough:f32)->vec3f {', 'fn vehicleLight(b:Hit,d:vec3f,background:vec3f,rough:f32)->vec3f { return background; ')
      .replace('clamp(length(delta)*512.*exp2(-lod),4.,12.)', 'clamp(length(delta)*512.*exp2(-lod),2.,6.)')
      .replaceAll('for(var i=0;i<12;i++){', 'for(var i=0;i<5;i++){')
      .replace('for(var i=1;i<=5;i++){', 'for(var i=1;i<=3;i++){')
      .replace('for(var i=0;i<64;i++){', 'for(var i=0;i<32;i++){')
      .replaceAll('2.6+t*.036', '5.2+t*.072')
      .replace('2.6+start*.036', '5.2+start*.072')
  }
  const module = device.createShaderModule({ code: wgslCode })
  const info = await module.getCompilationInfo()
  for (const m of info.messages) if (m.type === 'error') throw Error(m.lineNum + ' ' + m.message)
  // Expand the four-channel latent mip chain once. The material pass then
  // needs just two filtered texture fetches outside close masonry.
  async function decodeMaterials() {
    const layers = 6, levels = 10, side = 512
    const header = layers * (16 * 4 + 16 + 8 * 16 + 8) * 4
    const texels = layers * (4 ** levels - 1) / 3
    const depthStart = header + texels * 4
    // A cached pre-depth bake can survive a shader reload on the local server.
    if (materials.byteLength === depthStart) {
      const fresh = await fetch(new URL('./materials.bin', import.meta.url), { cache: 'reload' })
      if (!fresh.ok) throw Error('Could not refresh materials.bin (' + fresh.status + ')')
      materials = await fresh.arrayBuffer()
    }
    if (materials.byteLength !== depthStart + texels / 2)
      throw Error('Rebake materials.bin with materials.py --heights-only')
    const depth = device.createTexture({
      size: [side, side, 3], format: 'r8unorm', mipLevelCount: levels,
      usage: T.COPY_DST | T.TEXTURE_BINDING,
    })
    let offset = depthStart
    for (let mipLevel = 0; mipLevel < levels; mipLevel++) {
      const width = side >> mipLevel
      q.writeTexture({ texture: depth, mipLevel }, materials, { offset, bytesPerRow: width, rowsPerImage: width },
        [width, width, 3])
      offset += width * width * 3
    }
    const coefficients = upload(materials.slice(0, header), U.STORAGE)
    const latent = upload(materials.slice(header, depthStart), U.STORAGE)
    const atlas = device.createTexture({
      size: [side, side, layers * 2], format: 'rgba8unorm', mipLevelCount: levels,
      usage: T.STORAGE_BINDING | T.TEXTURE_BINDING,
    })
    const pipeline = device.createComputePipeline({
      layout: 'auto', compute: { module, entryPoint: 'decodeMaterial' },
    })
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setPipeline(pipeline)
    for (let level = 0; level < levels; level++) {
      const view = atlas.createView({ dimension: '2d-array', baseMipLevel: level, mipLevelCount: 1 })
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 16, resource: { buffer: coefficients } },
          { binding: 17, resource: { buffer: latent } },
          { binding: 18, resource: view },
        ],
      }))
      const groups = Math.ceil((side >> level) / 8)
      pass.dispatchWorkgroups(groups, groups, layers)
    }
    const moments = device.createTexture({
      size: [side, side], format: 'rgba8unorm', mipLevelCount: levels, usage: T.STORAGE_BINDING | T.TEXTURE_BINDING,
    })
    const level = (baseMipLevel) => moments.createView({ baseMipLevel, mipLevelCount: 1 })
    for (let k = 0; k < levels; k++) {
      const reduce = device.createComputePipeline({
        layout: 'auto', compute: { module, entryPoint: k ? 'averageSlopes' : 'squareSlopes' },
      })
      pass.setPipeline(reduce)
      pass.setBindGroup(0, device.createBindGroup({
        layout: reduce.getBindGroupLayout(0),
        entries: [{ binding: 19, resource: level(k) },
          k ? { binding: 29, resource: level(k - 1) } : { binding: 11, resource: atlas.createView({ dimension: '2d-array' }) }],
      }))
      const groups = Math.ceil((side >> k) / 8)
      pass.dispatchWorkgroups(groups, groups)
    }
    pass.end()
    q.submit([encoder.finish()])
    coefficients.destroy()
    latent.destroy()
    return [atlas.createView({ dimension: '2d-array' }), moments.createView(), depth.createView()]
  }
  const [atlas, moments, wallDepth] = await decodeMaterials()
  const tile = device.createSampler({
    addressModeU: 'repeat', addressModeV: 'repeat',
    minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 4,
  })
  const layout = (arrayStride, stepMode, first, ...formats) => {
    let offset = 0
    const attributes = formats.map((format, i) => {
      const entry = { shaderLocation: first + i, format, offset }
      offset += format.endsWith('4') ? 16 : format.endsWith('3') ? 12 : format.endsWith('2') ? 8 : 4
      return entry
    })
    return { arrayStride, stepMode, attributes }
  }
  const boxes = layout(32, 'instance', 0, 'float32x3', 'float32x3', 'uint32x2')
  const body = layout(28, 'vertex', 3, 'float32x3', 'float32x3', 'float32')
  const limbs = buffer(160 * 48, U.VERTEX)
  const fabric = buffer(2000 * 36, U.VERTEX)
  const walkers = buffer(peopleBytes, U.VERTEX)
  const gaits = new Float32Array(peopleBytes / 4)
  const segment = layout(48, 'instance', 0, 'float32x4', 'float32x4', 'float32x4')
  const panel = layout(36, 'vertex', 0, 'float32x3', 'float32x3', 'float32x3')
  const particles = layout(16, 'instance', 6, 'float32x4')
  const lightFormat = 'rgba16float'
  const over = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }
  const added = { srcFactor: 'src-alpha', dstFactor: 'one' }
  const blends = { splash: over, steam: over, lightPool: added, hologram: added }
  const pipe = (entryPoint, buffers, fragment, samples, constants) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint, buffers },
      fragment: fragment
        ? {
            module,
            entryPoint: fragment,
            constants,
            targets: fragment === 'cutLeaves' ? [] : [
              {
                format: lightFormat,
                blend: blends[fragment] && { color: blends[fragment], alpha: { srcFactor: 'zero', dstFactor: 'one' } },
              },
            ],
          }
        : undefined,
      depthStencil: {
        format: 'depth32float',
        depthCompare: 'less-equal',
        depthWriteEnabled: !blends[fragment],
      },
      multisample: { count: samples, alphaToCoverageEnabled: samples > 1 && entryPoint === 'sprig' },
    })
  const tex = (size, format, sampleCount = 1, mipLevelCount = 1) =>
    device.createTexture({
      size,
      format,
      sampleCount,
      mipLevelCount,
      usage: T.RENDER_ATTACHMENT | (sampleCount === 1 || format === 'depth32float' ? T.TEXTURE_BINDING : 0),
    })
  const reactions = device.createTexture({
    size: nearSize, format: 'rg8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST,
  })
  const water = device.createTexture({
    size: [W, H],
    format: 'rgba8unorm',
    usage: T.TEXTURE_BINDING | T.COPY_DST,
  })
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
  const size = probeSize
  if (fields.some(f => f && f.byteLength !== reflectionBytes)) throw Error('Invalid avenue reflection field')
  const probes = device.createTexture({
    size, dimension: '3d', format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST,
  })
  const weights = buffer(560, U.STORAGE)
  let activeField
  function selectLighting(next) {
    if (!next || next === activeField) return
    q.writeTexture({ texture: probes }, new Uint8Array(next, 0, bytes),
      { bytesPerRow: size[0] * 4, rowsPerImage: size[1] }, size)
    q.writeBuffer(weights, 0, next, bytes, 560)
    activeField = next
  }
  const wrap = device.createSampler({ addressModeU: 'repeat', minFilter: 'linear', magFilter: 'linear' })
  const compare = device.createSampler({
    compare: 'less-equal',
    minFilter: 'linear',
    magFilter: 'linear',
  })
  const shadow = tex(mobile ? [512, 512] : [2048, 2048], 'depth32float')
  const fallback = tex([1, 1], format)
  const fallbackDepth = tex([1, 1], 'depth32float')
  const passes = [0, 1, 2].map((id) => {
    const samples = id === 0 ? mainSamples : 1
    const fragment = id === 2 ? undefined : 'paint'
    const solid = { mirrored: +(id === 1), cutout: 0 }
    const cut = { ...solid, cutout: 1 }
    return {
      uniform: buffer(112, U.UNIFORM),
      samples,
      wing: pipe('membrane', [panel], id === 2 ? undefined : 'fabric', samples),
      fleet: pipe('hauler', [boxes], id === 2 ? undefined : 'livery', samples, id === 2 ? undefined : { mirrored: +(id === 1) }),
      hologram: id === 2 ? null : pipe('box', [boxes], 'hologram', samples, { mirrored: +(id === 1) }),
      steam: id === 0 ? pipe('vent', [layout(16, 'instance', 0, 'float32x4')], 'steam', samples) : null,
      storefronts: id === 2 ? [] : [solid, cut].map(constants => pipe('box', [boxes], 'storefront', samples, constants)),
      pipelines: [
        pipe('box', [boxes], fragment, samples, solid),
        pipe('car', [boxes, body], fragment, samples, cut),
        ...(id === 2 ? [] : [pipe('sky', [], 'horizon', samples)]),
        ...(id === 0 ? [pipe('spray', [particles], 'splash', samples)] : []),
        ...(id === 0 ? [pipe('beam', [boxes], 'lightPool', samples)] : []),
        pipe('branch', [segment], id === 2 ? undefined : 'foliage', samples),
        pipe('sprig', [segment], id === 2 ? 'cutLeaves' : 'foliage', samples),
        pipe('limb', [segment], id === 2 ? undefined : 'suit', samples),
      ],
    }
  })
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const tunnel = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'sky' },
    fragment: { module, entryPoint: 'shutter', targets: [{ format: lightFormat }] },
  })
  const halveWet = device.createRenderPipeline({
    layout: 'auto', vertex: { module, entryPoint: 'sky' },
    fragment: { module, entryPoint: 'halve', targets: [{ format: lightFormat }] },
  })
  const film = await createLens(device, format, mobile ? 1 : 6)
  const shutter = createShutter(device, module, lightFormat, total)
  const lens = buffer(16, U.UNIFORM)
  let finishGroup, wetChain
  let theme = 0, poured, level
  let targets = [],
    width,
    height
  const group = (pipeline, resources) => device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: Object.entries(resources).map(([binding, resource]) => ({ binding: Number(binding), resource })),
  })
  const camera = { buffer: passes[0].uniform }
  const collapseGPU = createCollapseGPU(device, collapseAssets, module, camera, street.createView(), group, tex, upload, lightFormat, mainSamples)
  const heroTowers = findHeroTowers(forest.city)
  const collapseSim = new CollapseSim(collapseAssets.wasmModule)
  const collapsePassGroups = passes.map((p, id) => collapseGPU.makePassGroups(id, p.uniform))
  const distantCity = pipe('skyline', [], 'farWindows', mainSamples)
  const towers = group(distantCity, { 0: camera, 3: sampler, 26: street.createView() })
  const aircraft = pipe('transport', [panel], 'enamel', mainSamples)
  const flight = buffer(32, U.UNIFORM)
  const cabin = group(aircraft, { 0: camera, 40: { buffer: flight } })
  let plane, bank
  // Each link reads one level and writes the next.
  const mip = (texture, baseMipLevel) => texture.createView({ baseMipLevel, mipLevelCount: 1 })
  const link = (pipeline, from, to) => ({ pipeline, view: to, group: group(pipeline, { 3: sampler, 30: from }) })
  const wetLevels = mobile ? 3 : 6
  // Double-buffered live car cubemap probe (256^2 desktop / 128^2 mobile).
  const cubeSide = mobile ? 128 : 256
  const cubeMips = mobile ? 8 : 9
  const carProbes = [0, 1].map(() =>
    device.createTexture({
      size: [cubeSide, cubeSide, 6],
      format: lightFormat,
      mipLevelCount: cubeMips,
      usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING | T.STORAGE_BINDING,
    }),
  )
  const carProbeViews = carProbes.map(t => t.createView({ dimension: 'cube' }))
  const carProbeFaces = carProbes.map(t =>
    Array.from({ length: 6 }, (_, f) =>
      t.createView({ dimension: '2d', baseArrayLayer: f, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }),
    ),
  )
  const carProbeDepth = tex([cubeSide, cubeSide], 'depth32float')
  const cubeSampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' })
  const cubeDownsample = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'downsampleCube' },
  })
  const cubeMipGroups = carProbes.map(t =>
    Array.from({ length: cubeMips - 1 }, (_, k) =>
      device.createBindGroup({
        layout: cubeDownsample.getBindGroupLayout(0),
        entries: [
          { binding: 38, resource: t.createView({ dimension: '2d-array', baseMipLevel: k, mipLevelCount: 1, baseArrayLayer: 0, arrayLayerCount: 6 }) },
          { binding: 39, resource: t.createView({ dimension: '2d-array', baseMipLevel: k + 1, mipLevelCount: 1, baseArrayLayer: 0, arrayLayerCount: 6 }) },
        ],
      }),
    ),
  )
  const probeUniforms = Array.from({ length: 6 }, () => buffer(112, U.UNIFORM))
  const probeBox = pipe('box', [boxes], 'paint', 1, { mirrored: 0, cutout: 0 })
  const probeStorefronts = [0, 1].map(cutout => pipe('box', [boxes], 'storefront', 1, { mirrored: 0, cutout }))
  const probeSky = pipe('sky', [], 'horizon', 1)
  const probeHologram = pipe('box', [boxes], 'hologram', 1, { mirrored: 0 })
  let probeBindGroups = []
  let activeProbe = 0
  let probeFace = 0
  let probeNeedsInit = true
  let probeWeather = -1
  let probeMood = ''
  const probeCenter = [0, 1.05, -468]
  const probeSpecs = [
    [Math.PI / 2, 1],
    [-Math.PI / 2, 1],
    [0, 2],
    [0, 3],
    [0, 1],
    [Math.PI, 1],
  ]
  const probeScratch = new Float32Array(28)
  function downsampleProbe(encoder, idx) {
    const cpass = encoder.beginComputePass({ label: 'car probe mip downsample' })
    cpass.setPipeline(cubeDownsample)
    for (let k = 1; k < cubeMips; k++) {
      const side = Math.max(1, cubeSide >> k)
      const groups = Math.ceil(side / 8)
      cpass.setBindGroup(0, cubeMipGroups[idx][k - 1])
      cpass.dispatchWorkgroups(groups, groups, 6)
    }
    cpass.end()
  }
  function renderProbeFace(encoder, dstIdx, f, s, districtMesh) {
    const [yaw, clockY] = probeSpecs[f]
    const mood = moodFor(s)
    probeScratch.set([
      probeCenter[0], probeCenter[1], probeCenter[2], 1,
      yaw, 1, s.weather, 0,
      cubeSide, cubeSide, s.x, s.z,
      s.time, clockY, 0, 0,
      0, 0, 0, 0,
      ...mood.skyTint,
      mood.atmo[0], mood.atmo[1], 0, 0,
    ])
    q.writeBuffer(probeUniforms[f], 0, probeScratch)
    const ppass = encoder.beginRenderPass({
      label: 'car probe face ' + f,
      colorAttachments: [{ view: carProbeFaces[dstIdx][f], loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: {
        view: carProbeDepth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    })
    const bg = probeBindGroups[f]
    ppass.setIndexBuffer(index, 'uint16')
    const meshes = districtMesh ? [city, districtMesh] : [city]
    const minZ = probeCenter[2] - 72
    const maxZ = probeCenter[2] + 72
    const partsToDraw = f === 2 || f === 3 ? [0] : [0, 1, 2]
    for (const part of partsToDraw) {
      if (part === 0) {
        ppass.setPipeline(probeBox)
        ppass.setBindGroup(0, bg.box[1 - dstIdx])
      } else {
        ppass.setPipeline(probeStorefronts[part - 1])
        ppass.setBindGroup(0, bg.storefronts[part - 1])
      }
      for (const { buffer: vbuf, edges } of meshes.map(m => m[part])) {
        drawWrappedBoxes(ppass, vbuf, edges, minZ, maxZ, false)
      }
    }
    ppass.setPipeline(probeSky)
    ppass.setBindGroup(0, bg.sky)
    ppass.draw(3)
    if (f !== 3 && districtMesh && districtMesh[3].edges.length) {
      ppass.setPipeline(probeHologram)
      ppass.setBindGroup(0, bg.hologram)
      ppass.setVertexBuffer(0, districtMesh[3].buffer)
      ppass.drawIndexed(36, districtMesh[3].edges.length)
    }
    ppass.end()
  }
  function halveAll(encoder, chain) {
    for (const { pipeline, view, group } of chain) {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.draw(3)
      pass.end()
    }
  }
  function resize() {
    width = canvas.width = Math.round(innerWidth * renderScale())
    height = canvas.height = Math.round(innerHeight * renderScale())
    for (const t of targets) t?.destroy()
    const wetDiv = mobile ? 4 : 2
    const half = [Math.max(4, Math.ceil(width / wetDiv)), Math.max(4, Math.ceil(height / wetDiv))]
    targets = [
      mainSamples > 1 ? tex([width, height], lightFormat, mainSamples) : null,
      tex([width, height], 'depth32float', mainSamples),
      tex(half, lightFormat, 1, wetLevels),
      tex(half, 'depth32float'),
      tex([width, height], lightFormat),
    ]
    wetChain = Array.from({ length: wetLevels - 1 }, (_, k) => link(halveWet, mip(targets[2], k), mip(targets[2], k + 1)))
    finishGroup = null
    shutter.resize()
    bindPasses()
  }
  function bindPasses() {
    const signs = { buffer: cards[theme] }
    passes.forEach(({ pipelines, uniform, storefronts, fleet, hologram, steam, wing }, id) => {
      const camera = { buffer: uniform }
      passes[id].wingGroup = group(wing, { 0: camera })
      const signage = { 0: camera, 3: sampler, 26: street.createView() }
      passes[id].fleetGroup = group(fleet, id === 2 ? { 0: camera, 28: { buffer: parts } } : {
        ...signage, 4: shadow.createView(), 5: compare, 6: probes.createView(), 7: { buffer: weights }, 8: wrap,
        9: { buffer: traffic }, 22: signMap.createView(), 28: { buffer: parts }, 34: signs,
      })
      if (hologram) passes[id].hologramGroup = group(hologram, { ...signage, 22: signMap.createView(), 46: { buffer: collapseGPU.uniformBuf } })
      if (steam) passes[id].steamGroup = group(steam, signage)
      passes[id].storefrontGroups = storefronts.map(storefront => {
        const resources = { 0: { buffer: uniform }, 3: sampler, 4: shadow.createView(), 5: compare, 6: probes.createView(),
          7: { buffer: weights }, 8: wrap, 12: tile, 22: signMap.createView(), 26: street.createView(), 46: { buffer: collapseGPU.uniformBuf } }
        return device.createBindGroup({
          layout: storefront.getBindGroupLayout(0),
          entries: Object.entries(resources).map(([binding, resource]) => ({ binding: Number(binding), resource })),
        })
      })
      passes[id].probeGroups = [0, 1].map(pIdx =>
        id === 2
          ? null
          : [0, 1].map(k => {
              const pipeline = pipelines[k]
              const resources = [
                { buffer: uniform },
                water.createView(),
                (id === 1 ? fallback : targets[2]).createView(),
                sampler,
                shadow.createView(),
                compare,
                probes.createView(),
                { buffer: weights },
                wrap,
                { buffer: traffic },
                { buffer: neighbors },
                atlas,
                tile,
              ]
              const entries = resources.map((resource, binding) => ({ resource, binding }))
              entries.push(
                { binding: 22, resource: signMap.createView() },
                { binding: 26, resource: street.createView() },
                { binding: 27, resource: reactions.createView() },
                { binding: 31, resource: moments },
                { binding: 33, resource: (id === 1 ? fallbackDepth : targets[3]).createView() },
                { binding: 34, resource: signs },
                { binding: 35, resource: wallDepth },
                { binding: 36, resource: carProbeViews[pIdx] },
                { binding: 37, resource: cubeSampler },
                { binding: 46, resource: { buffer: collapseGPU.uniformBuf } },
                { binding: 47, resource: collapseGPU.occView },
              )
              return device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries,
              })
            }),
      )
      passes[id].groups = pipelines.map((pipeline, k) => {
        if (id !== 2 && k < 2) return passes[id].probeGroups[0][k]
        const resources = [{ buffer: uniform }]
        const entries = resources.map((resource, binding) => ({ resource, binding }))
        if (id === 2 && k === 0) entries.push({ binding: 46, resource: { buffer: collapseGPU.uniformBuf } })
        if (!id && k === 4) entries.push({ binding: 9, resource: { buffer: traffic } })
        // The sky also draws the distant streets, hazed with the shop glow.
        if (id !== 2 && k === 2) entries.push({ binding: 3, resource: sampler }, { binding: 26, resource: street.createView() })
        const tree = k === pipelines.length - 3 || k === pipelines.length - 2
        if (tree && (id !== 2 || k === pipelines.length - 2)) {
          entries.push({ binding: 20, resource: leafView }, { binding: 21, resource: leafFilter })
          if (id !== 2) entries.push({ binding: 4, resource: shadow.createView() }, { binding: 5, resource: compare },
            { binding: 3, resource: sampler }, { binding: 26, resource: street.createView() })
        }
        return device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries,
        })
      })
    })
    probeBindGroups = Array.from({ length: 6 }, (_, f) => {
      const pCam = { buffer: probeUniforms[f] }
      const pSignage = { 0: pCam, 3: sampler, 26: street.createView() }
      return {
        box: [0, 1].map(readIdx =>
          group(probeBox, {
            0: pCam,
            1: water.createView(),
            2: fallback.createView(),
            3: sampler,
            4: shadow.createView(),
            5: compare,
            6: probes.createView(),
            7: { buffer: weights },
            8: wrap,
            9: { buffer: traffic },
            10: { buffer: neighbors },
            11: atlas,
            12: tile,
            22: signMap.createView(),
            26: street.createView(),
            27: reactions.createView(),
            31: moments,
            33: fallbackDepth.createView(),
            34: signs,
            35: wallDepth,
            36: carProbeViews[readIdx],
            37: cubeSampler,
            46: { buffer: collapseGPU.uniformBuf },
            47: collapseGPU.occView,
          }),
        ),
        storefronts: probeStorefronts.map(sf =>
          group(sf, {
            0: pCam,
            3: sampler,
            4: shadow.createView(),
            5: compare,
            6: probes.createView(),
            7: { buffer: weights },
            8: wrap,
            12: tile,
            22: signMap.createView(),
            26: street.createView(),
            46: { buffer: collapseGPU.uniformBuf },
          }),
        ),
        sky: group(probeSky, pSignage),
        hologram: group(probeHologram, { ...pSignage, 22: signMap.createView(), 46: { buffer: collapseGPU.uniformBuf } }),
      }
    })
  }
  resize()
  const uniforms = new Float32Array(28)
  let frameIndex = 0
  function draw(s) {
    frameIndex++
    if (
      width !== Math.round(innerWidth * renderScale()) ||
      height !== Math.round(innerHeight * renderScale())
    )
      resize()
    const districtMesh = districts[s.weather - 5]
    selectLighting(lighting[s.weather])
    if (theme !== Math.max(0, s.weather - 4)) {
      theme = Math.max(0, s.weather - 4)
      bindPasses()
    }
    const swing = s.swing
    const motion = swing && !reducedMotion.matches && !s.probe
    const degrees = s.probe || reducedMotion.matches ? 0 : window.shutterAngle
    const exposure = shutter.begin(s, degrees, !!s.probe)
    const pace = Math.max(0, Math.min(1, ((swing?.launchSpeed ?? s.speed) - 4) / 10))
    const drive = s.probe || reducedMotion.matches ? 0 : pace * pace * (3 - 2 * pace)
    const speed = degrees === undefined && !s.finished
      ? motion ? Math.min(1, swing.follow[2]) : .52 * drive
      : 0
    const lensed = !mobile && (speed > .01 || exposure)
    if (lensed) targets[5] ??= tex([width, height], lightFormat)
    if (speed > .01 && !finishGroup) {
      finishGroup = device.createBindGroup({
        layout: tunnel.getBindGroupLayout(0),
        entries: [
          { binding: 13, resource: targets[4].createView() },
          { binding: 14, resource: sampler },
          { binding: 15, resource: { buffer: lens } },
        ],
      })
    }
    const segments = swing?.pose() || 0
    if (segments) q.writeBuffer(limbs, 0, swing.rig, 0, segments * 12)
    const panels = segments ? swing.state[40] : 0
    if (panels) q.writeBuffer(fabric, 0, swing.cloth, 0, panels * 9)
    // The drop sees the whole city, so distant planting stays in the frame.
    const aerialView = swing && swing.p[1] > 45
    const glide = swing?.view && swing.phase === 'flight' && !s.probe
    const mist = glide && swing.p[1] > 42
    if (mist) bank ??= cloudBank(device, clouds, module, camera, group, tex, upload)
    const aboard = glide && swing.state[31] < 8
    if (aboard) {
      plane ??= upload(transport())
      const a = swing.state, air = a[32]
      q.writeBuffer(flight, 0, new Float32Array([
        a[36] + 2.4 * air * air, a[37] + .7 * air * air, a[38] + 52 * a[31], a[31], air, 0, 0, 0,
      ]))
    }
    const refZ = swing ? swing.p[2] : s.z
    const peopleSpan = 352
    const eyeWorld = swing ? swing.p[2] - 8 : s.z - 10
    const pShift = Math.floor((eyeWorld + 484) / peopleSpan) * peopleSpan
    const strides = s.probe ? 0 : posePeople(gaits, s.time, eyeWorld - pShift)
    if (strides) {
      for (let k = 0; k < strides; k++) {
        const b = k * 12
        gaits[b + 2] += pShift
        gaits[b + 6] += pShift
        const h = surfaceAt(gaits[b], gaits[b + 2])
        gaits[b + 1] += h
        gaits[b + 5] += h
      }
      q.writeBuffer(walkers, 0, gaits, 0, strides * 12)
    }
    let hero = 0
    let dst = 0
    for (const batch of batches) {
      batch.first = dst / 8
      for (const i of batch.ids) {
        if (i === cars) hero = dst / 8
        const base = dst * 2
        const yaw = s.instances[i * 8 + 3]
        proxies[base] = s.instances[i * 8]
        proxies[base + 1] = s.instances[i * 8 + 2]
        proxies[base + 2] = Math.cos(yaw)
        proxies[base + 3] = Math.sin(yaw)
        proxies.set(batch.profile, base + 4)
        meta[base + 12] = s.codes[i * 8 + 7]
        meta[base + 13] = s.codes[i * 8 + 6]
        for (let j = 0; j < 8; j++) stream[dst++] = s.codes[i * 8 + j]
        if (batch.kind) stream[dst - 2] |= batch.kind << 8
      }
    }
    poseAirborne(aloft, s.time, refZ)
    updateReflections()
    collapseGPU.uploadSim(collapseSim)
    q.writeBuffer(vehicles, 0, stream)
    q.writeBuffer(points, 0, s.spray, 0, s.n * 4)
    // The water steps at half the display rate, so most frames reuse its map.
    if (s.mode && (poured !== s.water || level !== s.water.near.tick)) {
      q.writeTexture({ texture: water }, s.water.texture(), { bytesPerRow: W * 4 }, [W, H])
      poured = s.water
      level = s.water.near.tick
    }
    const encoder = device.createCommandEncoder()
    // Time-sliced double-buffered 256^2 rgba16float live car cubemap probe.
    // Runs in Drive mode only; Swing & Wingsuit skip probe updates cleanly.
    if (!swing && !s.probe) {
      const movedFar = !mobile && Math.hypot(s.x - probeCenter[0], s.z - probeCenter[2]) > 20
      const carHillY = surfaceAt(s.x, s.z) + (s.y || 0)
      if (probeNeedsInit || probeWeather !== s.weather || probeMood !== (s.mood || 'neon') || movedFar) {
        probeCenter[0] = s.x
        probeCenter[1] = carHillY + 1.05
        probeCenter[2] = s.z
        for (let f = 0; f < 6; f++) renderProbeFace(encoder, activeProbe, f, s, districtMesh)
        downsampleProbe(encoder, activeProbe)
        probeFace = 0
        probeNeedsInit = false
        probeWeather = s.weather
        probeMood = s.mood || 'neon'
      } else if (!mobile) {
        const writeProbe = 1 - activeProbe
        if (probeFace === 0) {
          probeCenter[0] = s.x
          probeCenter[1] = carHillY + 1.05
          probeCenter[2] = s.z
        }
        const facesThisFrame = 1
        for (let step = 0; step < facesThisFrame && probeFace < 6; step++, probeFace++) {
          renderProbeFace(encoder, writeProbe, probeFace, s, districtMesh)
        }
        if (probeFace >= 6) {
          downsampleProbe(encoder, writeProbe)
          activeProbe = writeProbe
          probeFace = 0
        }
      }
    }
    const passOrder = s.mode
      ? mobile
        ? frameIndex <= 2
          ? [2, 1, 0]
          : frameIndex % 4 === 0
            ? [2, 0]
            : frameIndex % 2 === 0
              ? [1, 0]
              : [0]
        : [2, 1, 0]
      : mobile && frameIndex > 2 && frameIndex % 4 !== 0
        ? [0]
        : [2, 0]
    for (const id of passOrder) {
      const { pipelines, groups, probeGroups, uniform, storefronts, storefrontGroups, fleet, fleetGroup, hologram, hologramGroup, steam, steamGroup, wing, wingGroup } = passes[id]
      const hpScale = s.probe || reducedMotion.matches || swing ? 0 : 1
      const cam = s.cam
      const slipYaw = cam ? cam.heading : s.yaw
      const morph = s.morph || 0
      const follow = width < height ? 9 + morph * 2.2 : (cam?.dist ?? 7.4)
      uniforms.set([
        s.x - slipYaw * (3 + morph * 1.1),
        (cam?.height ?? 2.95) + (s.y || 0),
        s.z - follow,
        width / height,
        slipYaw * 0.5,
        width < height ? 1.12 : 1.58,
        s.weather,
        id,
        width,
        height,
        s.x,
        s.z,
        s.time,
      ])
      uniforms[13] = uniforms[14] = uniforms[15] = 0
      const mood = moodFor(s)
      uniforms.set([
        s.pitch || 0,
        s.roll || 0,
        morph,
        s.thrusterGlow || 0,
        ...mood.skyTint,
        mood.atmo[0],
        mood.atmo[1],
        s.boostLevel || 0,
        s.probe ? 0 : hero + 1,
      ], 16)
      const staged = [0, 2, 5, 6].includes(s.weather) && !s.probe
      if (staged) {
        // A low chase car on a longer lens, smoothly opening up when swapped into flight.
        const sway = reducedMotion.matches ? 0 : 1
        const chase = (width < height ? 9.8 : 8.9) + morph * 2.0
        uniforms.set([
          s.x - slipYaw * (3.6 + morph * 1.2) + sway * 0.035 * Math.sin(s.time * 0.83),
          (1.92 + morph * 0.82) + (s.y || 0) + sway * 0.022 * Math.sin(s.time * 1.31 + 0.6),
          s.z - chase,
        ])
        uniforms[5] = (width < height ? 1.3 : 1.86) * (1 - morph * 0.14)
        uniforms[14] = (cam?.pitch ?? 0.018) + sway * 0.0022 * Math.sin(s.time * 0.59)
        uniforms[15] = sway * (slipYaw * 0.035 + (cam?.roll ?? 0) + 0.0018 * Math.sin(s.time * 0.71))
      }
      // 4-term High Pass chase camera in Drive & Fly mode (zeroed under prefers-reduced-motion):
      // (a) 50% slip-angle heading blend, (b) high-pass longitudinal jerk spring,
      // (c) lateral-G sway + subtle horizon roll, (d) speed + acceleration FOV breathing.
      if (hpScale > 0 && cam) {
        uniforms[0] -= cam.latG * 0.24
        uniforms[2] -= cam.jerk * 0.62
        uniforms[15] += cam.latG * 0.022 * (1 - morph * 0.5)
        uniforms[5] *= 1 - cam.fov
      }
      // Move both the reflection and main cameras. Swing blends from this
      // same chase pose even after the parked car's speed has been zeroed.
      uniforms[2] -= .95 * drive
      uniforms[5] *= 1 - .055 * drive
      const carGround = surfaceAt(s.x, s.z)
      if (!swing && !s.probe) {
        const camGround = surfaceAt(uniforms[0], uniforms[2])
        const slope = surfaceSlope(s.x, s.z)
        const baseEyeY = uniforms[1]
        uniforms[1] = Math.max(camGround + 1.35, baseEyeY + camGround * 0.55 + carGround * 0.45)
        const basePitch = staged ? uniforms[14] : Math.atan2(0.089, 0.996)
        uniforms[14] = basePitch - Math.atan(slope.dz) * 0.72 * (1 - morph)
      }
      if (swing) {
        uniforms[10] = swing.p[0]
        uniforms[11] = swing.p[2]
        const [x, y, z] = swing.p
        const [trail, lift, zoom, roll] = motion ? swing.follow : [0, 0, 0, 0]
        const distance = (width < height ? 6.7 : 5.1) * (staged ? 1.32 : 1) + zoom * 0.64
        const rise = 1.17 + lift
        // Leave from the driving camera, keep its momentum for a beat and let
        // the swinger pull away before the follow camera takes over.
        const since = swing.view ? 2 : swing.time
        const t = Math.min(1, since / 1.1)
        const blend = t * t * (3 - 2 * t)
        const lag = since * Math.exp(-5 * since)
        const mix = (a, b) => a + (b - a) * blend
        uniforms.set([
          x + mix(uniforms[0] - s.x, -trail),
          y + mix(uniforms[1] - 2.8, rise) - 13 * lag,
          z + mix(uniforms[2] - s.z, -distance) - 8 * lag,
        ])
        uniforms[4] = mix(uniforms[4], Math.atan2(trail, distance) * 1.12)
        uniforms[5] = mix(uniforms[5], (width < height ? 1.14 : 1.58) * (staged ? 1.12 : 1) * (1 - 0.17 * zoom))
        uniforms[14] = mix(uniforms[14] || Math.atan2(0.089, 0.996), Math.atan2(rise, distance) - 0.103)
        uniforms[15] = mix(uniforms[15], roll)
        // Glide camera, easing into the swing camera after the catch.
        const shot = swing.camera?.(width < height, reducedMotion.matches)
        if (shot) {
          const { weight, eye, yaw, lens, pitch, roll } = shot
          const to = [...eye, uniforms[3], yaw, lens]
          for (const k of [0, 1, 2, 4, 5]) uniforms[k] += (to[k] - uniforms[k]) * weight
          uniforms[14] += (pitch - uniforms[14]) * weight
          uniforms[15] += (roll - uniforms[15]) * weight
        }
      }
      if (s.cameraOverride && !s.probe) {
        const o = s.cameraOverride
        if (o.eye) uniforms.set(o.eye, 0)
        if (Number.isFinite(o.yaw)) uniforms[4] = o.yaw
        if (Number.isFinite(o.lens)) uniforms[5] = o.lens
        if (Number.isFinite(o.pitch)) uniforms[14] = o.pitch
        if (Number.isFinite(o.roll)) uniforms[15] = o.roll
      }
      if (s.probe) {
        uniforms.set([0, surfaceAt(0, s.probe.z) + 1.4, s.probe.z, 1, s.probe.yaw, 1])
        uniforms.set([0, s.probe.z, 0, s.probe.up ? 2 : 1], 10)
      }
      if (!id && exposure) uniforms[13] = -1
      if (!id && s.mode) {
        const wEyeZ = -488 + ((((uniforms[2] + 488) % 224) + 224) % 224)
        q.writeTexture({ texture: reactions }, s.water.near.texture(uniforms[0], wEyeZ),
          { bytesPerRow: nearSize[0] * 2 }, nearSize)
      }
      q.writeBuffer(uniform, 0, uniforms)
      const pass = encoder.beginRenderPass({
        label: ['main', 'wet mirror', 'shadow'][id],
        colorAttachments:
          id === 2
            ? []
            : [
                {
                  view: id ? mip(targets[2], 0) : (mainSamples > 1 ? targets[0] : targets[4]).createView(),
                  loadOp: 'clear',
                  storeOp: id || mainSamples === 1 ? 'store' : 'discard',
                  resolveTarget: id || mainSamples === 1 ? undefined : targets[4].createView(),
                },
              ],
        depthStencilAttachment: {
          view: (id === 2 ? shadow : targets[id * 2 + 1]).createView(),
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: id || exposure || mist || collapseSim.active ? 'store' : 'discard',
        },
      })
      if (id === 1 && !s.probe) {
        // Hills can rise above the flat horizon, so allow generous headroom for uphill reflections.
        const lean = Math.abs(Math.tan(uniforms[15])) * uniforms[3]
        const horizon = 0.5 - 0.5 * (Math.tan(uniforms[14] || Math.atan2(0.089, 0.996)) * uniforms[5] + lean)
        const top = Math.min(targets[3].height - 1, Math.max(0, Math.floor((horizon - 0.35) * targets[3].height)))
        pass.setScissorRect(0, top, targets[3].width, targets[3].height - top)
      }
      function use(k) {
        pass.setPipeline(pipelines[k])
        pass.setBindGroup(0, id !== 2 && k < 2 ? probeGroups[activeProbe][k] : groups[k])
      }
      use(0)
      pass.setIndexBuffer(index, 'uint16')
      // Probes look every way. An overcast sun behind the camera casts forward,
      // while the moon ahead throws every shadow back toward it.
      const everything = s.probe || (id === 2 && [1, 3, 4].includes(s.weather))
      const passed = uniforms[2] - (id === 2 && districtMesh ? 50 : 12)
      const farBound = refZ + (mobile ? (id === 0 ? 280 : 160) : 572)
      const meshes = districtMesh ? [city, districtMesh] : [city]
      const trimmed = districtMesh && !s.probe ? uniforms[2] + [150, 70, 90][id] : farBound
      const partsOrder = mobile ? (id === 2 ? [0] : [0, 1, 2]) : [0, 4, 1, 2]
      for (const part of partsOrder) {
        const shop = part === 1 || part === 2
        if (shop && storefronts.length) {
          pass.setPipeline(storefronts[part - 1])
          pass.setBindGroup(0, storefrontGroups[part - 1])
        }
        const hi = part === 4 ? Math.min(trimmed, farBound) : farBound
        for (const { buffer, edges } of meshes.map((mesh) => mesh[part])) {
          drawWrappedBoxes(pass, buffer, edges, passed, hi, everything)
        }
      }
      if (!mobile || id === 0) {
        const runs = visibleTiledTrees(ranges, uniforms, refZ, mobile ? 100 : districtMesh && !s.probe && !aerialView ? [170, 60][id] : Infinity)
        use(pipelines.length - 3)
        pass.setVertexBuffer(0, branches)
        for (const { start, end } of runs) pass.draw(42, end.branch - start.branch, 0, start.branch)
        use(pipelines.length - 2)
        pass.setVertexBuffer(0, sprays)
        for (const { start, end } of runs) pass.draw(6, end.leaf - start.leaf, 0, start.leaf)
      }
      use(1)
      pass.setVertexBuffer(0, vehicles)
      // Cull only raster work. Off-camera vehicles still contribute to paint and glass.
      const sin = Math.sin(uniforms[4]), cos = Math.cos(uniforms[4])
      const pitch = uniforms[14] || Math.atan2(.089, .996)
      const sp = Math.sin(pitch), cp = Math.cos(pitch)
      const sr = Math.sin(uniforms[15]), cr = Math.cos(uniforms[15])
      const slope = uniforms[3] / uniforms[5]
      const margin = Math.hypot(1, slope)
      const refY = surfaceAt(uniforms[10], uniforms[11])
      function inView(i) {
        const x = proxies[i * 16], vz = proxies[i * 16 + 1], dz = vz - uniforms[2]
        const reach = Math.max(4, proxies[i * 16 + 5] + 1.5)
        if (id === 2) return Math.abs(x) < 85 && Math.abs(dz - 42) < 110
        const vh = surfaceAt(x, vz) + 1 + (i === hero ? (s.y || 0) : 0)
        const dx = x - uniforms[0], dy = (id === 1 ? 2 * refY - vh : vh) - uniforms[1]
        const z = dx * sin + dz * cos
        const depth = z * cp - dy * sp
        const side = (dx * cos - dz * sin) * cr - (dy * cp + z * sp) * sr
        // The sphere encloses the longest body at any yaw.
        return depth > -reach && Math.abs(side) < slope * depth + margin * reach
      }
      const hauling = () => {
        pass.setPipeline(fleet)
        pass.setBindGroup(0, fleetGroup)
      }
      if (!s.probe) hauling()
      for (const [k, { mesh, vertices, ids, first }] of batches.entries()) {
        if (s.probe) break
        if (k === bodies) use(1)
        if (mesh) pass.setVertexBuffer(1, mesh)
        let start = first
        for (let i = first; i <= first + ids.length; i++) {
          if (i < first + ids.length && inView(i)) continue
          if (i > start) pass.draw(vertices, i - start, 0, start)
          start = i + 1
        }
      }
      if (!s.probe && (!mobile || id === 0)) {
        hauling()
        for (const { kind, vertices, first, count } of flights) pass.draw(vertices, count, 0, total + first)
      }
      if ((segments || strides) && (!mobile || id === 0)) {
        use(pipelines.length - 1)
        for (const [rig, n] of [[walkers, strides], [limbs, segments]]) {
          if (!n) continue
          pass.setVertexBuffer(0, rig)
          pass.draw(12 * 7 * 6, n)
        }
      }
      if (panels) {
        pass.setPipeline(wing)
        pass.setBindGroup(0, wingGroup)
        pass.setVertexBuffer(0, fabric)
        pass.draw(panels)
      }
      if (!id && aboard) {
        pass.setPipeline(aircraft)
        pass.setBindGroup(0, cabin)
        pass.setVertexBuffer(0, plane)
        pass.draw(plane.size / 36)
      }
      if (!id && glide && uniforms[1] > 29) {
        pass.setPipeline(distantCity)
        pass.setBindGroup(0, towers)
        pass.drawIndexed(36, 89 * 50 * 2)
      }
      // Sky last, so only open sky pays for clouds and the moon.
      if (id !== 2) {
        use(2)
        pass.draw(3)
      }
      if (districtMesh && hologram && !s.probe) {
        pass.setPipeline(hologram)
        pass.setBindGroup(0, hologramGroup)
        pass.setVertexBuffer(0, districtMesh[3].buffer)
        if (districtMesh[3].edges.length) pass.drawIndexed(36, districtMesh[3].edges.length)
      }
      pass.setVertexBuffer(0, vehicles)
      if (!id && (s.weather === 3 || districtMesh) && !s.probe) {
        use(4)
        pass.draw(36, total)
      }
      if (!id && s.n) {
        use(3)
        pass.setVertexBuffer(0, points)
        pass.draw(3, mobile ? Math.min(s.n, 2048) : s.n)
      }
      if (steam && districtMesh && !s.probe) {
        pass.setPipeline(steam)
        pass.setBindGroup(0, steamGroup)
        pass.setVertexBuffer(0, sources)
        pass.draw(42, vents.length / 4)
      }
      if (!s.probe && collapseSim.active) {
        collapseGPU.drawDebris(pass, id, collapsePassGroups[id], collapseSim)
      }
      pass.end()
      if (id === 1 && districtMesh) halveAll(encoder, wetChain)
    }
    if (collapseSim.active && !s.probe) collapseGPU.drawDust(encoder, targets[1], targets[4])
    if (mist) bank(encoder, targets[1], targets[4])
    if (lensed) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: targets[5].createView(), loadOp: 'clear', storeOp: 'store' }],
      })
      if (exposure) {
        shutter.finish(pass, targets, passes[0].uniform, traffic, hero, s, uniforms)
      } else {
        q.writeBuffer(lens, 0, new Float32Array([speed, swing?.follow[0] ?? s.yaw, swing?.follow[1] ?? 0, swing?.time ?? s.time]))
        pass.setPipeline(tunnel)
        pass.setBindGroup(0, finishGroup)
        pass.draw(3)
      }
      pass.end()
    }
    const stock = districtMesh ? (s.weather === 6 ? streetLooks.noir : streetLooks[moodFor(s).shot]) : shots.display
    film.develop(encoder, targets[lensed ? 5 : 4], context.getCurrentTexture().createView(), s.probe ? flat(stock) : stock, s.time)
    shutter.remember(uniforms, proxies)
    q.submit([encoder.finish()])
  }
  function nextBody() {
    shutter.reset()
    batches[bodies + player].ids.pop()
    player = (player + 1) % models.length
    batches[bodies + player].ids.push(cars)
    return models[player]
  }
  function demolish(camZ, seed = 42) {
    const tower = pickHeroTower(heroTowers, camZ)
    collapseSim.trigger(tower, seed)
    return tower
  }
  function stepCollapse(dt) {
    collapseSim.step(dt)
  }
  function resetCollapse() {
    collapseSim.reset()
  }
  return { draw, carData, nextBody, demolish, stepCollapse, resetCollapse, collapseSim, collapseMeta: { wasmBytes: collapseAssets.wasmBytes, dustBytes: collapseAssets.dustPack.byteLength, occlusionBytes: collapseAssets.occPack.byteLength } }
}
