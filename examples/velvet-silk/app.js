import {createWind} from './wind.js'
import {figures as cast, shots} from './cinema.js'
import {float32ToFloat16} from '../../web/f16-weights.js'

const $ = s => document.querySelector(s)
const canvas = $('canvas'), status = $('output'), params = new URLSearchParams(location.search)
const isMobile =
  !params.has('measure') &&
  !params.has('replay') &&
  !params.has('cinema') &&
  params.get('capture') !== '1' &&
  (innerWidth <= 768 || matchMedia('(pointer: coarse)').matches)
const mainSamples = isMobile ? 1 : 4
const ensemble = params.has('ensemble'), film = shots[ensemble ? 'ensemble' : 'solo'], portrait = () => innerWidth / innerHeight < 0.7
const required = Error('WebGPU required')
let stopped = false
function fail(error) {
  stopped = true
  document.body.classList.add('fail')
  status.hidden = false
  status.textContent = error.message
  if (error !== required) console.error(error)
}

const sub = (a, b) => a.map((v, i) => v - b[i])
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = a => a.map(v => v / Math.hypot(...a))
const around = (c, r, az, el) => [c[0] + r * Math.cos(el) * Math.cos(az), c[1] + r * Math.cos(el) * Math.sin(az), c[2] + r * Math.sin(el)]
function multiply(a, b) {
  const m = new Float32Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) m[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]
  return m
}
function look(eye, at, up = [0, 0, 1]) {
  const z = unit(sub(eye, at)), x = unit(cross(up, z)), y = cross(z, x)
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]
}
function lens(fov, aspect, near, far, lift = 0) {
  const f = 1 / Math.tan(fov / 2)
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, -lift, far / (near - far), -1, 0, 0, far * near / (near - far), 0]
}
function invert(m) {
  const a = Array.from({length: 4}, (_, r) => [...Array(4)].map((_, c) => m[c * 4 + r]).concat([0, 1, 2, 3].map(c => +(c === r))))
  for (let i = 0; i < 4; i++) {
    const p = a.slice(i).reduce((best, row, k) => Math.abs(row[i]) > Math.abs(a[best][i]) ? k + i : best, i)
    ;[a[i], a[p]] = [a[p], a[i]]
    const d = a[i][i]
    a[i] = a[i].map(v => v / d)
    for (let r = 0; r < 4; r++) if (r !== i) { const k = a[r][i]; a[r] = a[r].map((v, c) => v - k * a[i][c]) }
  }
  return new Float32Array(16).map((_, i) => a[i % 4][4 + (i >> 2)])
}

async function load(file, type) {
  const response = await fetch('model/' + file)
  if (!response.ok) throw Error('Missing model/' + file)
  return response[type]()
}
async function unpack() {
  const [drape, fibres, packed, quantized] = await Promise.all([load('drape.json', 'json'), load('fibres.json', 'json'), load('drape.bin', 'blob'), load('fibres.int8', 'arrayBuffer')])
  const raw = new Uint8Array(await new Response(packed.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())
  const sizes = [drape.gown, drape.sash], total = sizes.reduce((n, [c, r]) => n + c * r, 0) * 3
  const points = []
  let at = 0
  for (const [cols, rows] of sizes) {
    const out = new Float32Array(cols * rows * 4), v = new Int32Array(cols * rows)
    for (let axis = 0; axis < 3; axis++) for (let r = 0, i = 0; r < rows; r++) for (let c = 0; c < cols; c++, i++, at++) {
      const z = raw[at] | raw[total + at] << 8
      const guess = c && r ? v[i - 1] + v[i - cols] - v[i - cols - 1] : c ? v[i - 1] : r ? v[i - cols] : 0
      v[i] = guess + (z & 1 ? -(z + 1) / 2 : z / 2)
      out[i * 4 + axis] = v[i] * drape.unit
    }
    points.push(out)
  }
  const probes = (raw.length - total * 2) / 13, sky = new Uint8Array(probes * 4), transfer = new Float32Array(probes * 12)
  for (let k = 0, p = total * 2; k < 13; k++) for (let i = 0, v = 0; i < probes; i++) {
    v = v + raw[p++] & 255
    if (k < 4) sky[i * 4 + k] = v
    else transfer[i * 12 + k - 4] = (v - 128) / 127 * drape.bounce
  }
  const signed = new Int8Array(quantized), weights = new Float32Array(signed.length)
  const {width: w, inputs} = fibres, parts = [w, w * inputs, w, w * w, 4, 4 * w]
  let k = 0
  for (const scales of fibres.scales) parts.forEach((n, j) => { for (const end = k + n; k < end; k++) weights[k] = signed[k] * scales[j] })
  return {drape, points, probes, sky, transfer, weights, bytes: packed.size + quantized.byteLength}
}

async function start() {
  document.body.classList.toggle('clean', params.has('clean'))
  const adapter = await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'})
  if (!adapter) throw required
  const timed = adapter.features.has('timestamp-query')
  const hasF16 = adapter.features.has('shader-f16')
  const requiredFeatures = []
  if (timed) requiredFeatures.push('timestamp-query')
  if (hasF16) requiredFeatures.push('shader-f16')
  const device = await adapter.requestDevice({requiredFeatures})
  device.onuncapturederror = e => fail(e.error)
  device.lost.then(info => info.reason === 'destroyed' || fail(Error('Graphics device lost. Reload to resume.')))
  const context = canvas.getContext('webgpu'), format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({device, format, alphaMode: 'opaque'})
  const text = file => fetch(file).then(r => r.text())
  const [model, cloth, frameCode, prepareCode, filmCode, windCode] = await Promise.all([unpack(), ...['cloth', 'frame', 'prepare', 'film', 'wind'].map(name => text(name + '.wgsl'))])
  const weightHeader = hasF16
    ? 'enable f16;\nalias WScalar = f16;\nalias WVec4 = vec4<f16>;\nstruct WPair { lo: vec4<f16>, hi: vec4<f16> }\n@group(0) @binding(1) var<uniform> weights: array<WPair, 253>;\nfn W(i: u32) -> WVec4 { let p = weights[i >> 1u]; return select(p.lo, p.hi, (i & 1u) != 0u); }\n'
    : 'alias WScalar = f32;\nalias WVec4 = vec4<f32>;\n@group(0) @binding(1) var<uniform> weights: array<vec4f, 506>;\nfn W(i: u32) -> WVec4 { return weights[i]; }\n'
  const clothSrc = weightHeader + cloth
  const filmSrc = isMobile ? filmCode.replaceAll('texture_depth_multisampled_2d', 'texture_depth_2d') : filmCode
  const modules = [clothSrc, clothSrc + frameCode, prepareCode, filmSrc].map(code => device.createShaderModule({code}))
  for (const m of modules) {
    const errors = (await m.getCompilationInfo()).messages.filter(e => e.type === 'error')
    if (errors.length) throw Error(errors.map(e => e.lineNum + ': ' + e.message).join('\n'))
  }
  const [surface, perFrame, prepare, post_] = modules

  // ---- Buffers and textures ----
  const U = GPUBufferUsage, T = GPUTextureUsage
  const buffer = (data, usage) => {
    const b = device.createBuffer({size: data.byteLength, usage: usage | U.COPY_DST})
    device.queue.writeBuffer(b, 0, data)
    return b
  }
  const space = (size, usage = U.STORAGE) => device.createBuffer({size, usage})
  const texture = (size, kind, usage, extra = {}) => device.createTexture({size, format: kind, usage, ...extra})
  const weightData = hasF16
    ? Uint16Array.from(model.weights, float32ToFloat16)
    : model.weights
  const weights = buffer(weightData, U.UNIFORM)
  const sky = buffer(model.sky, U.STORAGE), transfer = buffer(model.transfer, U.STORAGE)
  const noise = texture([64, 64, 64], 'rgba8unorm', T.TEXTURE_BINDING | T.COPY_DST, {dimension: '3d'})
  const lattice = new Uint8Array(64 ** 3 * 4)
  for (let i = 0, seed = 4281; i < lattice.length; i++) { seed = Math.imul(1664525, seed) + 1013904223 >>> 0; lattice[i] = seed >>> 24 }
  device.queue.writeTexture({texture: noise}, lattice, {bytesPerRow: 256, rowsPerImage: 64}, [64, 64, 64])
  const shadow = n => texture([n, n], 'depth32float', T.RENDER_ATTACHMENT | T.TEXTURE_BINDING).createView()
  const linear = device.createSampler({minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear'})
  const tile = device.createSampler({minFilter: 'linear', magFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat'})
  const compare = device.createSampler({compare: 'less-equal', minFilter: 'linear', magFilter: 'linear'})
  const blank = texture([1, 1], 'rgba16float', T.TEXTURE_BINDING).createView(), noGlow = space(32)

  // ---- Layouts ----
  const all = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT | GPUShaderStage.COMPUTE, compute = GPUShaderStage.COMPUTE
  const layout = entries => device.createBindGroupLayout({entries: Object.entries(entries).map(([binding, v]) => ({binding: +binding, visibility: all, ...v}))})
  const read = {buffer: {type: 'read-only-storage'}}, write = {buffer: {type: 'storage'}, visibility: compute}, uniform = {buffer: {}}
  const group = (l, map) => device.createBindGroup({layout: l, entries: Object.entries(map).map(([binding, v]) => ({binding: +binding, resource: v instanceof GPUBuffer ? {buffer: v} : v}))})
  const sceneOnly = layout({0: uniform, 11: uniform})
  const world = layout({0: uniform, 1: uniform, 2: {texture: {sampleType: 'depth'}}, 3: {texture: {sampleType: 'depth'}}, 4: {sampler: {type: 'comparison'}}, 5: {texture: {viewDimension: '3d'}},
    6: {sampler: {}}, 7: read, 8: {texture: {}}, 9: {sampler: {}}, 10: {texture: {}}, 11: uniform})
  const sheetLayout = layout({0: uniform, 1: read, 2: read})
  const gatherLayout = layout({0: read, 1: write, 3: {storageTexture: {format: 'rgba16float'}, visibility: compute}, 4: read, 5: read}), glowLayout = layout({2: write})
  const empty = layout({}), emptyGroup = group(empty, {})
  const worldMap = (f, mirror) => ({0: f.scene, 1: weights, 2: f.keyMap, 3: f.rimMap, 4: compare, 5: noise.createView(), 6: tile, 7: f.bounce, 8: f.ground, 9: linear, 10: mirror, 11: f.pose})

  // ---- Cloth ----
  const [gownPoints, sashPoints] = model.points, home = space(gownPoints.byteLength + sashPoints.byteLength, U.STORAGE | U.COPY_DST)
  device.queue.writeBuffer(home, 0, gownPoints)
  device.queue.writeBuffer(home, gownPoints.byteLength, sashPoints)
  const points = [{buffer: home, offset: 0, size: gownPoints.byteLength}, {buffer: home, offset: gownPoints.byteLength, size: sashPoints.byteLength}]
  const meshing = layout({0: {...uniform, visibility: compute}, 1: {...read, visibility: compute}, 2: {...read, visibility: compute}, 3: write, 4: {...uniform, visibility: compute}})
  const [every, sparse, settle] = await Promise.all(['every', 'sparse', 'settle'].map(entryPoint =>
    device.createComputePipelineAsync({layout: device.createPipelineLayout({bindGroupLayouts: [meshing]}), compute: {module: prepare, entryPoint}})))
  // Both figures of a kind share their triangles.
  const lists = {}
  const indices = (cols, rows, step) => lists[cols + ':' + step] ??= (() => {
    const list = new Uint32Array(Math.ceil((cols - 1) / step) * Math.ceil((rows - 1) / step) * 6)
    let k = 0
    for (let y = 0; y < rows - 1; y += step) for (let x = 0; x < cols - 1; x += step) {
      const a = y * cols + x, across = Math.min(step, cols - 1 - x), b = a + across, d = a + Math.min(step, rows - 1 - y) * cols, e = d + across
      list.set([a, e, b, a, d, e], k)
      k += 6
    }
    return {buffer: buffer(list, U.INDEX), count: list.length}
  })()
  const posed = ([x, y, yaw], silk = [0, 0, 0, 0], velvet = [1, 1, 1, 0]) => buffer(new Float32Array([x, y, Math.cos(yaw), Math.sin(yaw), ...silk, ...velvet]), U.UNIFORM)
  const figures = []
  let probes = 0
  for (const role of ensemble ? cast : [{at: [0, 0], yaw: 0, phase: 0}]) {
    const pose = posed([...role.at, role.yaw], role.silk, role.velvet)
    // A row of three steps twice as far through time, which halves the cost of each solver.
    const wind = await createWind(device, windCode, home, noise.createView(), {STEP: isMobile ? 1 / 120 : ensemble ? 1 / 480 : 1 / 960, phase: role.phase, rounds: isMobile ? 0 : 8, maxSubsteps: isMobile ? 2 : 0})
    const shadowSize = isMobile ? 512 : 2048
    const f = {role, pose, wind, scene: space(400, U.UNIFORM | U.COPY_DST), keyMap: shadow(shadowSize), rimMap: shadow(shadowSize),
      bounce: space(model.probes * 4), ground: texture([96, 96], 'rgba16float', T.TEXTURE_BINDING | T.STORAGE_BINDING).createView()}
    f.sceneGroup = group(sceneOnly, {0: f.scene, 11: pose})
    f.mirrorWorld = group(world, worldMap(f, blank))
    f.gatherGroup = group(gatherLayout, {0: transfer, 1: f.bounce, 3: f.ground, 4: sky, 5: wind.shade})
    // The drape is meshed where it was made, then stood in place.
    const origin = posed([0, 0, 0])
    probes = 0
    f.sheets = [model.drape.gown, model.drape.sash].map(([c, r], silk) => {
      const wrap = !silk, cols = wrap ? c * 2 + 1 : c * 2 - 1, rows = r * 2 - 1, count = cols * rows
      const info = new ArrayBuffer(32)
      new Uint32Array(info).set([cols, rows, +wrap, probes])
      new Float32Array(info).set([silk, 0, 1 / (cols - 1), 1 / (rows - 1)], 4)
      probes += Math.ceil(c / 2) * Math.ceil(r / 2) * (1 + silk)
      const sheet = buffer(info, U.UNIFORM), mesh = space(count * 64, U.STORAGE | U.COPY_SRC), glow = space(count * 32)
      const bind = (from, place) => group(meshing, {0: sheet, 1: from, 2: sky, 3: mesh, 4: place})
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass()
      const cover = [Math.ceil(cols / 8), Math.ceil(rows / 8)]
      pass.setBindGroup(0, bind(points[silk], origin))
      for (const pipeline of [every, settle]) { pass.setPipeline(pipeline); pass.dispatchWorkgroups(...cover) }
      pass.setBindGroup(0, bind(points[silk], pose)); pass.setPipeline(every); pass.dispatchWorkgroups(...cover)
      pass.end()
      device.queue.submit([encoder.finish()])
      // The narrow sash needs the same pleats in its shadow and reflection.
      const coarse = indices(cols, rows, 2)
      const far = (ensemble || isMobile) && !silk ? indices(cols, rows, 4) : coarse
      return {cols, rows, mesh, meshing: wind.moved.map(copy => bind(copy[silk], pose)), fine: indices(cols, rows, 1), coarse, far, group: group(sheetLayout, {0: sheet, 1: mesh, 2: glow}), dark: group(sheetLayout, {0: sheet, 1: mesh, 2: noGlow}), glowGroup: group(glowLayout, {2: glow})}
    })
    figures.push(f)
  }
  // The figure the views are aimed at. Its lamps also light the floor.
  const hero = figures.find(f => !f.role.at[0]) ?? figures[0]
  const {wind, sheets} = hero

  // ---- Pipelines ----
  const pipelineLayout = (...bindGroupLayouts) => device.createPipelineLayout({bindGroupLayouts})
  const full = pipelineLayout(world, sheetLayout), flat = pipelineLayout(sceneOnly, sheetLayout)
  const hdr = 'rgba16float', depth = 'depth24plus'
  // Three figures stand small enough for their soft shadows to take fewer samples.
  const soft = ['velvet', 'silk', 'plinthStone', 'backdrop'], taps = isMobile ? {NEAR_TAPS: 4, LIT_TAPS: 6} : ensemble ? {NEAR_TAPS: 8, LIT_TAPS: 10} : {}
  const draw = (vertex, fragment, {cull = 'none', count = mainSamples, blend, write = true, test = 'less', l = full, zFormat = depth} = {}) => device.createRenderPipelineAsync({
    layout: l, vertex: {module: surface, entryPoint: vertex}, fragment: fragment ? {module: surface, entryPoint: fragment, constants: soft.includes(fragment) ? taps : {}, targets: [{format: hdr, blend}]} : undefined,
    primitive: {cullMode: cull}, multisample: {count}, depthStencil: {format: zFormat, depthWriteEnabled: write, depthCompare: test}})
  const post = (entryPoint, target) => device.createRenderPipelineAsync({layout: 'auto', vertex: {module: post_, entryPoint: 'full'}, fragment: {module: post_, entryPoint, targets: [{format: target}]}})
  const over = {color: {srcFactor: 'one', dstFactor: 'one-minus-src-alpha'}, alpha: {srcFactor: 'one', dstFactor: 'one-minus-src-alpha'}}
  const map = {count: 1, l: flat, zFormat: 'depth32float'}, image = {count: 1}
  const [keyDepth, keyPlinth, rimDepth, rimPlinth, backdrop, plinth, velvet, silk, pile, binding, cap, mirrored, mirroredPlinth, gather, illuminate, shrink, lift, show] = await Promise.all([
    draw('keyDepth', null, map), draw('keyPlinth', null, map), draw('rimDepth', null, map), draw('rimPlinth', null, map),
    draw('room', 'backdrop', {write: false, test: 'less-equal'}), draw('plinth', 'plinthStone'), draw('drape', 'velvet'), draw('drape', 'silk'), draw('pile', 'strand', {cull: 'back', blend: over, write: false}),
    draw('binding', 'velvet'), draw('cap', 'lacquer'),
    draw('mirrored', 'mirrorColour', image), draw('mirroredPlinth', 'mirrorStone', image),
    device.createComputePipelineAsync({layout: pipelineLayout(sceneOnly, empty, gatherLayout), compute: {module: perFrame, entryPoint: 'gather'}}),
    device.createComputePipelineAsync({layout: pipelineLayout(world, sheetLayout, glowLayout), compute: {module: perFrame, entryPoint: 'illuminate'}}),
    post('shrink', hdr), post('lift', hdr), post('film', format)])

  // ---- Screen targets ----
  const focus = buffer(new Float32Array(4), U.UNIFORM)
  let targets
  function resize(w, h) {
    targets?.owned.forEach(t => t.destroy())
    canvas.width = w; canvas.height = h
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1), levels = Math.min(isMobile ? 3 : 6, 1 + Math.floor(Math.log2(Math.max(hw, hh)))), attach = T.RENDER_ATTACHMENT, sampled = attach | T.TEXTURE_BINDING
    const colour = mainSamples > 1 ? texture([w, h], hdr, attach, {sampleCount: mainSamples}) : null, z = texture([w, h], depth, sampled, {sampleCount: mainSamples}), flatImage = texture([w, h], hdr, sampled)
    const halo = texture([hw, hh], hdr, sampled, {mipLevelCount: levels}), mirror = texture([hw, hh], hdr, sampled, {mipLevelCount: levels}), mirrorZ = texture([hw, hh], depth, attach)
    const mips = t => [...Array(levels)].map((_, baseMipLevel) => t.createView({baseMipLevel, mipLevelCount: 1}))
    const chain = views => views.slice(1).map((view, i) => ({view, group: group(shrink.getBindGroupLayout(0), {0: views[i], 1: linear})}))
    const haloMips = mips(halo), mirrorMips = mips(mirror)
    targets = {owned: [colour, z, flatImage, halo, mirror, mirrorZ].filter(Boolean), colour: (colour ?? flatImage).createView(), z: z.createView(), flat: flatImage.createView(), mirror: mirrorMips[0], mirrorZ: mirrorZ.createView(), halo: haloMips[0],
      haloChain: chain(haloMips), mirrorChain: chain(mirrorMips), world: figures.map(f => group(world, worldMap(f, mirror.createView()))),
      lift: group(lift.getBindGroupLayout(0), {0: flatImage.createView(), 1: linear}), show: group(show.getBindGroupLayout(0), {0: flatImage.createView(), 1: linear, 2: halo.createView(), 3: z.createView(), 4: focus})}
  }

  // ---- State ----
  const rad = Math.PI / 180, centre = [0.1, -0.1, 0.7], views = {
    whole: ensemble ? [0, -0.35, 0.72, -90, 9, 11.55] : [0.18, -0.2, 0.645, -87, 7, 6.2], silk: [0.045, -0.20, 1.17, -74, 10, 0.68], velvet: [-0.20, -0.20, 0.42, -122, 12, 1.05]}
  // Too narrow for the row side by side, so a tall screen sees it from upwind, one figure behind another.
  const whole = views.whole
  const stand = () => { views.whole = !portrait() ? whole : ensemble ? [0.1, -0.2, 0.5, -150, 11, 14.85] : [0.4, -0.2, 0.7, -87, 7, 6.2] }
  stand()
  let goal = [...(views[params.get('view')] || views.whole)], camera = [...goal], speed = goal.map(() => 0)
  let network = params.get('network') === '0' ? 0 : 1, blend = network, angle = Number(params.get('light')) || 0, time = Number(params.get('t')) || 0
  let paused = params.has('paused') || matchMedia('(prefers-reduced-motion: reduce)').matches, held = !!angle, raf = 0, last = 0, rimReady = false, pending = false, frames = 0, layers = 12, detail = 'fine', settling = true
  let strength = params.has('wind') ? Math.min(1, Math.max(0, Number(params.get('wind')) || 0)) : 0.75, blown = false, meshed = 'fine'
  // The bullet-time shot's clock, or null outside it. `composed` means the shot frames a tall screen itself. `taken` means the viewer has the camera,
  // and `framed` that they chose a named view, which brings its own lens back.
  let shot = null, since = 0, taken = false, framed = false, from = null, lit = 0, fov = 24, glide = 0, slow = 1
  // How far the rim lamp has gone over to the shot, and what the shot asks of it and the fill.
  let follow = 0, rimGain = 1, rimSheen = 1, fillGain = 1
  const samples = [], query = timed && device.createQuerySet({type: 'timestamp', count: 2})
  const resolved = timed && space(16, U.QUERY_RESOLVE | U.COPY_SRC), readback = timed && space(16, U.MAP_READ | U.COPY_DST)
  // Mean wind at full strength, in metres per second.
  const GALE = 3.2
  const sweep = t => 176 + 34 * Math.sin(t * 0.42 - 0.9)

  function uniforms(w, h) {
    const aspect = w / h, [x, y, z, az, el, distance] = camera
    // Narrow screens stand further back for the whole figure, and for the shot that circles it.
    const composed = shot !== null && !taken && portrait()
    const room = composed ? 0 : shot !== null && !framed ? 1 : Math.min(1, Math.max(0, distance - 2))
    // The row is wider than a single figure, so it needs a wider screen before it can stop standing back.
    const fit = 1 + (Math.max(1, (ensemble ? portrait() ? 0.46 : 1.6 : 1.04) / aspect) - 1) * room, angleOfView = fov * rad
    // Keep the sash clear of the controls in the full view.
    const lift = params.has('clean') ? 0 : Math.min(1, Math.max(0, distance - 3)) * 0.11
    const at = [x, y, z], eye = around(at, distance * fit, az * rad, el * rad)
    device.queue.writeBuffer(focus, 0, new Float32Array([distance * fit, 0.05, 30, 0]))
    const view = multiply(lens(angleOfView, aspect, 0.05, 30, lift), look(eye, at))
    // In the shot the rim lamp stays behind the figure, wherever the camera goes.
    const behind = az + 120 - 57, back = 57 + (behind - 360 * Math.round(behind / 360)) * follow
        const edge = 1 + (rimGain - 1) * follow, soft = 1 + (fillGain - 1) * follow
    // Cool back rim separates the matte velvet silhouette cleanly from the dark backdrop.
    const rimColour = [5.6, 7.2, 9.8].map((c, i) => (c + ([6.2, 7.2, 9.0][i] - c) * follow) * edge)
    // Dim the key as it swings behind the camera. Front light would wash black velvet grey.
    const front = Math.max(0, Math.cos((angle - az) * rad)), power = 1 - 0.62 * front * front
    const inverse = invert(view)
    const pixel = 2 * Math.tan(angleOfView / 2) * distance * fit / h
    const near = Math.min(1, Math.max(0, (0.0016 - pixel) / 0.001))
    layers = isMobile ? 0 : near > 0 ? 6 : ensemble ? 0 : 3
    // Triangles smaller than a few pixels cost more shading than they add detail.
    detail = isMobile ? 'far' : pixel > (ensemble ? 0.0024 : 0.0008) ? ensemble ? 'far' : 'coarse' : ensemble && pixel > 0.0008 ? 'coarse' : 'fine'
    // Every figure has the same lamps, standing around it.
    const ambientRim = shot === null && !params.has('step') && !follow
    const rimDrift = 64.6 + 8 * Math.sin(time * 0.27)
    for (const f of figures) {
      const [dx, dy] = f.role.at, here = p => [p[0] + dx, p[1] + dy, p[2]], middle = here(centre)
      const key = around(middle, 3.4, angle * rad, 25 * rad), rim = follow ? around(middle, 3.7, back * rad, 26 * rad) : ambientRim ? around(middle, 3.6, rimDrift * rad, 26 * rad) : here([1.35, 2.85, 2.25]), fill = here([0.6, -2.6, 3.6])
      const mapped = p => multiply(lens(40 * rad, 1, 1.6, 6.5), look(p, here([0.1, -0.1, 0.62])))
      const data = new Float32Array(100)
      data.set(view, 0); data.set(mapped(key), 16); data.set(mapped(rim), 32); data.set(inverse, 48)
      // w holds each lamp's reference distance, so colours read as irradiance at the sculpture.
      data.set([...eye, 1, ...key, 3.4, 11.5 * power, 10.1 * power, 8.7 * power, 0, ...rim, 3.6, ...rimColour, 0, ...fill, 4.2, 0.62 * soft, 0.62 * soft, 0.70 * soft, 0], 64)
      data.set([w, h, near, blend, layers, 1 + (rimSheen - 1) * follow], 92)
      device.queue.writeBuffer(f.scene, 0, data)
    }
  }

  function render() {
    const scale = isMobile
      ? Math.min(devicePixelRatio, 0.75, Math.sqrt((320 * 1000) / Math.max(1, innerWidth * innerHeight)))
      : Math.min(devicePixelRatio, 1920 / Math.max(innerWidth, innerHeight)), w = Math.round(innerWidth * scale), h = Math.round(innerHeight * scale)
    if (!w || !h) return
    if (!targets || w !== canvas.width || h !== canvas.height) resize(w, h)
    uniforms(w, h)
    document.body.classList.toggle('close', shot !== null || camera[5] < 3)
    const encoder = device.createCommandEncoder(), measure = timed && !pending
    const colour = (view, resolveTarget) => ({view, resolveTarget, loadOp: 'clear', storeOp: resolveTarget ? 'discard' : 'store', clearValue: [0, 0, 0, 0]})
    const z = (view, keep) => ({view, depthLoadOp: 'clear', depthStoreOp: keep ? 'store' : 'discard', depthClearValue: 1})
    const indexed = (pass, sheet, lod, n = 1) => { pass.setIndexBuffer(sheet[lod].buffer, 'uint32'); pass.drawIndexed(sheet[lod].count, n) }
    // Shadows, reflections and fuzz stay on the surface the row is drawn with.
    const lod = detail === 'far' ? 'far' : 'coarse'

    const windDue = !isMobile || frames === 0 || frames % 3 === 0
    const shadowDue = !isMobile || frames === 0 || frames % 3 === 1
    const mirrorDue = !isMobile || frames === 0 || frames % 3 === 2
    const stampOnFirst = measure && windDue
    if (windDue || (detail === 'fine' && meshed !== 'fine')) {
      const first = encoder.beginComputePass(stampOnFirst ? {timestampWrites: {querySet: query, beginningOfPassWriteIndex: 0}} : {})
      if (blown && windDue) { figures.forEach((f, i) => f.wind.encode(first, !isMobile ? frames % figures.length === i : frames % 6 === 0)); if (frames % 2) rimReady = false }
      if ((blown && windDue) || (detail === 'fine' && meshed !== 'fine')) {
        const step = detail === 'fine' ? 1 : 2
        first.setPipeline(step === 1 ? every : sparse)
        for (const f of figures) for (const sheet of f.sheets) { first.setBindGroup(0, sheet.meshing[f.wind.side]); first.dispatchWorkgroups(Math.ceil(sheet.cols / step / 8), Math.ceil(sheet.rows / step / 8)) }
        meshed = detail; blown = false
      }
      if (windDue) {
        first.setPipeline(gather)
        for (const f of figures) {
          first.setBindGroup(0, f.sceneGroup); first.setBindGroup(1, emptyGroup); first.setBindGroup(2, f.gatherGroup)
          first.dispatchWorkgroups(Math.ceil(model.probes / 64))
        }
      }
      first.end()
    }
    if (shadowDue) {
      for (const f of figures) for (const [view, cloth, stone] of rimReady ? [[f.keyMap, keyDepth, keyPlinth]] : [[f.keyMap, keyDepth, keyPlinth], [f.rimMap, rimDepth, rimPlinth]]) {
        const pass = encoder.beginRenderPass({colorAttachments: [], depthStencilAttachment: z(view, true)})
        pass.setBindGroup(0, f.sceneGroup)
        pass.setPipeline(cloth)
        for (const sheet of f.sheets) { pass.setBindGroup(1, sheet.dark); indexed(pass, sheet, lod) }
        pass.setPipeline(stone); pass.draw(48 * 256)
        pass.end()
      }
      rimReady = true
    }
    if (shadowDue) {
      const lit = encoder.beginComputePass()
      lit.setPipeline(illuminate)
      // A row is relit one figure a frame. Only its fuzz and reflection lag, by two frames at most.
      for (const f of paused || !frames ? figures : [figures[frames % figures.length]]) for (const sheet of f.sheets) {
        lit.setBindGroup(0, f.mirrorWorld); lit.setBindGroup(1, sheet.dark); lit.setBindGroup(2, sheet.glowGroup)
        lit.dispatchWorkgroups(Math.ceil((sheet.cols + 1) / 16), Math.ceil((sheet.rows + 1) / 16))
      }
      lit.end()
    }

    const quad = (view, pipeline, bound, end) => {
      const pass = encoder.beginRenderPass({colorAttachments: [colour(view)], timestampWrites: end && measure ? {querySet: query, endOfPassWriteIndex: 1} : undefined})
      pass.setPipeline(pipeline); pass.setBindGroup(0, bound); pass.draw(3); pass.end()
    }
    if (mirrorDue) {
      const below = encoder.beginRenderPass({colorAttachments: [colour(targets.mirror)], depthStencilAttachment: z(targets.mirrorZ)})
      for (const f of figures) {
        below.setBindGroup(0, f.mirrorWorld)
        below.setPipeline(mirrored)
        for (const sheet of f.sheets) { below.setBindGroup(1, sheet.group); indexed(below, sheet, lod) }
        below.setPipeline(mirroredPlinth); below.draw(48 * 256)
      }
      below.end()
      for (const mip of targets.mirrorChain) quad(mip.view, shrink, mip.group)
    }

    const main = encoder.beginRenderPass({colorAttachments: [colour(targets.colour, mainSamples > 1 ? targets.flat : undefined)], depthStencilAttachment: z(targets.z, true), timestampWrites: measure && !stampOnFirst ? {querySet: query, beginningOfPassWriteIndex: 0} : undefined})
    figures.forEach((f, i) => {
      main.setBindGroup(0, targets.world[i])
      const [gown, sash] = f.sheets
      main.setBindGroup(1, gown.group)
      main.setPipeline(velvet); indexed(main, gown, detail)
      main.setPipeline(binding); main.draw(224 * 12 * 6)
      main.setPipeline(cap); main.draw(224 * 6 * 6)
      main.setBindGroup(1, sash.group); main.setPipeline(silk); indexed(main, sash, detail)
      main.setPipeline(plinth); main.draw(48 * 256)
    })
    main.setBindGroup(0, targets.world[figures.indexOf(hero)]); main.setBindGroup(1, sheets[1].group)
    main.setPipeline(backdrop); main.draw(3)
    main.setPipeline(pile)
    if (layers) figures.forEach((f, i) => { main.setBindGroup(0, targets.world[i]); main.setBindGroup(1, f.sheets[0].group); indexed(main, f.sheets[0], lod, layers) })
    main.end()
    quad(targets.halo, lift, targets.lift)
    for (const mip of targets.haloChain) quad(mip.view, shrink, mip.group)
    quad(context.getCurrentTexture().createView(), show, targets.show, true)
    if (measure) { encoder.resolveQuerySet(query, 0, 2, resolved, 0); encoder.copyBufferToBuffer(resolved, 0, readback, 0, 16) }
    device.queue.submit([encoder.finish()])
    frames++
    if (measure) {
      pending = true
      readback.mapAsync(GPUMapMode.READ).then(() => {
        const [a, b] = new BigUint64Array(readback.getMappedRange())
        if (b > a) { samples.push(Number(b - a) / 1e6); if (samples.length > 600) samples.shift() }
        readback.unmap(); pending = false
      }).catch(e => stopped || fail(e))
    }
  }

  // Moves the shot on by `dt` real seconds and returns what the wind should do in that time.
  function direct(dt) {
    shot = (shot + dt) % film.length
    since += dt
    const tall = portrait(), s = film.stage(shot, tall), u = Math.min(1, since / 0.9), join = u * u * (3 - 2 * u)
    if (!taken) {
      // A square screen has little room beside the figure, so the shot aims back at it. A tall one has its own path.
      const narrow = tall || ensemble ? 0 : Math.min(1, Math.max(0, (1 - innerWidth / innerHeight) * 1.8))
      const pose = s.camera.map((v, i) => i < 2 ? v + ([0.14, -0.16][i] - v) * narrow : v)
      // Ease from wherever the camera was onto the path.
      camera = pose.map((v, i) => {
        if (join === 1) return v
        const start = i === 3 ? from[3] + 360 * Math.round((v - from[3]) / 360) : from[i]
        return start + (v - start) * join
      })
      goal = [...camera]; speed.fill(0)
      fov += (s.fov - fov) * join
    }
    if (!held) angle = lit + (s.light - lit) * join
    slow = s.scale; rimGain = s.rim; rimSheen = s.sheen; fillGain = s.fill
    return [dt * s.scale, figures.map((f, i) => [strength * s.gusts[i].wind * GALE, s.gusts[i]])]
  }
  function advance(dt) {
    const ambient = shot === null && !params.has('step')
    if (!paused && !held) time += dt
    if (!paused && dt > 0) {
      const breezeWave = ambient ? strength * (0.88 + 0.24 * Math.sin(time * 0.48) + 0.1 * Math.sin(time * 1.17 + 0.9)) : strength
      const [step, blasts] = shot === null ? [dt, figures.map(() => [breezeWave * GALE])] : direct(dt)
      figures.forEach(({wind}, i) => {
        const still = wind.still
        wind.advance(Math.min(step, 1 / 40), ...blasts[i])
        blown ||= !(still && wind.still)
      })
    }
    if (shot === null) {
      glide *= Math.exp(-2.5 * dt)
      if (!held) angle = sweep(time) + glide
      if (ambient && !paused && dt > 0 && frames % 2) rimReady = false
    }
    if (shot === null || framed) fov += (24 - fov) * (1 - Math.exp(-5.2 * dt))
    // Critically damped springs, so a new view can interrupt the current move.
    settling = false
    for (let i = 0; i < 6; i++) {
      const k = 5.2, d = camera[i] - goal[i], e = Math.exp(-k * dt), c = speed[i] + k * d
      camera[i] = goal[i] + (d + c * dt) * e
      speed[i] = (speed[i] - k * c * dt) * e
      if (Math.abs(d) > 2e-3 || Math.abs(speed[i]) > 2e-3) settling = true
    }
    const lamps = shot === null ? 0 : 1
    if (follow !== lamps) {
      follow += (lamps - follow) * (1 - Math.exp(-5 * dt))
      if (Math.abs(lamps - follow) < 2e-3) follow = lamps
      else settling = true
      rimReady = false
    }
    // A moving rim lamp needs its shadow drawn again.
    if (follow && dt > 0) rimReady = false
    if ((shot === null || framed) && Math.abs(24 - fov) > 0.02) settling = true
    blend += (network - blend) * (1 - Math.exp(-9 * dt))
    if (Math.abs(network - blend) > 1e-3) settling = true; else blend = network
  }
  const press = (buttons, chosen) => buttons.forEach(b => b.setAttribute('aria-pressed', b === chosen))
  const slider = $('#light'), breeze = $('#wind'), pause = $('#pause')
  function wake() { if (!raf && !document.hidden && !stopped && !params.has('step')) raf = requestAnimationFrame(tick) }
  function tick(now) {
    raf = 0
    if (stopped) return
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000))
    last = now
    advance(dt); render()
    if (!held) slider.value = angle
    if (settling || (!paused && (shot !== null || !(held && !strength && figures.every(f => f.wind.still))))) wake()
  }
  const refresh = () => { if (!raf) last = performance.now(); wake() }
  const setPaused = on => { paused = on; if (!on) held = false; pause.textContent = on ? 'Play' : 'Pause'; refresh() }

  const viewButtons = [...document.querySelectorAll('[data-view]')], modelButtons = [...document.querySelectorAll('[data-network]')]
  const cinema = $('#cinema')
  let chosen = viewButtons.find(b => b.dataset.view === (params.get('view') || 'whole')) || viewButtons[0]
  const aim = view => { goal = [...views[view]]; goal[3] += 360 * Math.round((camera[3] - goal[3]) / 360) }
  // Touching the camera during the shot hands it over. Time keeps its own course.
  const take = () => {
    if (shot === null || taken) return
    taken = true
    goal = [...camera]
  }
  function setCinema(on) {
    if (on === (shot !== null)) return
    cinema.setAttribute('aria-pressed', on)
    if (on) {
      shot = 0; since = 0; taken = framed = held = false; from = [...camera]; lit = angle
      press(viewButtons, null)
      if (paused) setPaused(false)
    } else {
      shot = null; slow = 1; glide = angle - sweep(time)
      if (!taken) { aim(chosen.dataset.view); press(viewButtons, chosen) }
    }
    refresh()
  }
  cinema.onclick = () => setCinema(shot === null)
  viewButtons.forEach(b => b.onclick = () => { take(); framed = taken; chosen = b; aim(b.dataset.view); press(viewButtons, b); refresh() })
  modelButtons.forEach(b => b.onclick = () => { network = Number(b.dataset.network); press(modelButtons, b); refresh() })
  press(modelButtons, modelButtons[1 - network])
  press(viewButtons, chosen)
  // Steering the light stops its sweep but lets the cloth keep moving.
  slider.oninput = () => { angle = Number(slider.value); held = true; refresh() }
  breeze.oninput = () => { strength = Number(breeze.value); refresh() }
  breeze.value = strength
  pause.onclick = () => setPaused(!paused)
  pause.textContent = paused ? 'Play' : 'Pause'
  const limit = () => { goal[4] = Math.min(62, Math.max(1, goal[4])); goal[5] = Math.min(ensemble ? 16 : 8, Math.max(0.45, goal[5])) }
  const turn = (x, y) => { take(); goal[3] -= x; goal[4] += y; limit(); refresh() }
  const zoom = k => { take(); goal[5] *= k; limit(); refresh() }
  const fingers = new Map(), span = () => { const [a, b] = fingers.values(); return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, e) }
  canvas.onlostpointercapture = e => fingers.delete(e.pointerId)
  canvas.onpointermove = e => {
    const before = fingers.get(e.pointerId)
    if (!before) return
    const d = fingers.size === 2 ? span() : 0
    fingers.set(e.pointerId, e)
    if (d) zoom(d / Math.max(1, span())); else turn((e.clientX - before.clientX) * 0.3, (e.clientY - before.clientY) * 0.25)
  }
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)) }, {passive: false})
  canvas.onkeydown = e => {
    const move = {ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 4], ArrowDown: [0, -4]}[e.key]
    if (move) turn(...move); else if (e.key === '+' || e.key === '=') zoom(0.85); else if (e.key === '-') zoom(1.18); else return
    e.preventDefault()
  }
  let tall = portrait()
  window.onresize = () => {
    if (tall !== portrait()) {
      tall = !tall
      stand()
      if (shot === null && chosen.dataset.view === 'whole') aim('whole')
    }
    refresh()
  }
  document.onvisibilitychange = () => { cancelAnimationFrame(raf); raf = 0; refresh() }
  window.velvet = {samples, figures, length: film.length, model: model.bytes, get frames() { return frames }, get angle() { return angle }, wind, sheets, GALE, get camera() { return goal }, views, device,
    get shot() { return shot }, get slow() { return slow }, setCinema,
    async step(dt, pose, light) { if (pose) { camera = [...pose]; goal = [...pose] } if (light) { angle = light; held = true } advance(dt); render(); await device.queue.onSubmittedWorkDone() }}
  const row = $('#ensemble')
  row.setAttribute('aria-pressed', ensemble)
  // The row is built on load, so the switch reloads the page and keeps the shot running.
  row.onclick = () => {
    const next = new URLSearchParams(location.search)
    ensemble ? next.delete('ensemble') : next.set('ensemble', '')
    shot === null ? next.delete('cinema') : next.set('cinema', '')
    location.search = next
  }
  advance(0)
  if (params.has('cinema')) {
    const still = paused
    setCinema(true)
    if (still) setPaused(true)
  }
  render()
  await device.queue.onSubmittedWorkDone()
  status.hidden = true
  last = performance.now()
  wake()
}
start().catch(fail)
