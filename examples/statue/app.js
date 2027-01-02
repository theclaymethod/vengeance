// Zero-ray WebGPU Material-Conditioned Neural Light Transport Viewer.
// Pure WebGPU — zero WebGL / WebGL2 fallbacks.

const $ = (s) => document.querySelector(s)
const canvas = $('#canvas')
const gtImg = $('#gt')
const statusEl = $('#status')

const HERO_EYE = [-0.28, -2.55, 1.04]
const HERO_TARGET = [0.06, 0.42, 1.24]
const HERO_FOV_DEG = 59.0

const PRESETS = {
  oak:      { floor: [0.56, 0.30, 0.11], wall: [0.80, 0.78, 0.74], rough: 0.55, az: -6, el: 36, golden: 0 },
  crimson:  { floor: [0.74, 0.045, 0.075], wall: [0.80, 0.78, 0.74], rough: 0.88, az: -6, el: 36, golden: 0 },
  emerald:  { floor: [0.045, 0.62, 0.24], wall: [0.80, 0.78, 0.74], rough: 0.18, az: -6, el: 36, golden: 0 },
  gold:     { floor: [0.92, 0.68, 0.12], wall: [0.80, 0.78, 0.74], rough: 0.22, az: -6, el: 36, golden: 0 },
  cobalt:   { floor: [0.76, 0.74, 0.70], wall: [0.09, 0.24, 0.78], rough: 0.82, az: -6, el: 36, golden: 0 },
  sunspire: { floor: [0.06, 0.58, 0.62], wall: [0.86, 0.42, 0.18], rough: 0.14, az: -22, el: 21, golden: 1 },
}

const HAS_GT = new Set(['oak', 'crimson', 'emerald', 'gold', 'cobalt'])

const tonemapClear = (lin) =>
  lin
    .map((v) => {
      const c = Math.max(0, v) * 0.92
      return Math.min(1, Math.max(0, (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14)))
    })
    .map((x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055))

const SKY_CLEAR = tonemapClear([0.48 * 0.36, 0.60 * 0.36, 0.82 * 0.36])
const SKY_CLEAR_GOLDEN = tonemapClear([0.92 * 0.36, 0.62 * 0.36, 0.42 * 0.36])

// Exact spherical orbit state derived from HERO_EYE -> HERO_TARGET
function heroOrbit() {
  const dx = HERO_EYE[0] - HERO_TARGET[0]
  const dy = HERO_EYE[1] - HERO_TARGET[1]
  const dz = HERO_EYE[2] - HERO_TARGET[2]
  const r = Math.hypot(dx, dy, dz)
  return {
    target: [...HERO_TARGET],
    radius: r,
    theta: Math.atan2(dy, dx),
    phi: Math.asin(dz / r),
    fovDeg: HERO_FOV_DEG,
  }
}

const state = {
  mode: '2', // '0'=direct, '1'=concat, '2'=film, '3'=ind_film, '4'=ind_concat, 'gt'=cycles
  preset: 'oak',
  floor: [...PRESETS.oak.floor],
  wall: [...PRESETS.oak.wall],
  rough: PRESETS.oak.rough,
  az: PRESETS.oak.az,
  el: PRESETS.oak.el,
  golden: PRESETS.oak.golden,
  cam: heroOrbit(),
}

function linToHex(rgb) {
  const ch = (v) => {
    const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055
    return Math.round(Math.min(1, Math.max(0, s)) * 255).toString(16).padStart(2, '0')
  }
  return '#' + ch(rgb[0]) + ch(rgb[1]) + ch(rgb[2])
}

function hexToLin(hex) {
  const parse = (off) => {
    const s = parseInt(hex.slice(off, off + 2), 16) / 255
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return [parse(1), parse(3), parse(5)]
}

function normalize3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}

function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function eyeFromOrbit(cam) {
  const cp = Math.cos(cam.phi)
  return [
    cam.target[0] + cam.radius * cp * Math.cos(cam.theta),
    cam.target[1] + cam.radius * cp * Math.sin(cam.theta),
    cam.target[2] + cam.radius * Math.sin(cam.phi),
  ]
}

const vpMat = new Float32Array(16)
function buildViewProj(eye, target, fovDeg, aspect, near = 0.05, far = 40.0) {
  const fwd = normalize3([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]])
  const right = normalize3(cross3(fwd, [0, 0, 1]))
  const up = cross3(right, fwd)
  const f = 1.0 / Math.tan((fovDeg * Math.PI) / 360.0)
  // WebGPU clip z in [0, 1]
  const a = far / (far - near)
  const b = (-near * far) / (far - near)
  const tx = -dot3(right, eye)
  const ty = -dot3(up, eye)
  const tz = -dot3(fwd, eye)
  // Column-major 4x4 matrix for WGSL
  vpMat.set([
    right[0] * (f / aspect), up[0] * f, fwd[0] * a, fwd[0],
    right[1] * (f / aspect), up[1] * f, fwd[1] * a, fwd[1],
    right[2] * (f / aspect), up[2] * f, fwd[2] * a, fwd[2],
    tx * (f / aspect),       ty * f,    tz * a + b, tz,
  ])
  return vpMat
}

function sunDir(azDeg, elDeg) {
  const az = (azDeg * Math.PI) / 180
  const el = (elDeg * Math.PI) / 180
  return [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)]
}

function failWebGPU(msg) {
  cancelAnimationFrame(frameLoopId)
  frameLoopId = 0
  scheduleRender = () => {}
  const vp = $('#viewport')
  vp.replaceChildren()
  const box = document.createElement('div')
  box.setAttribute('role', 'alert')
  box.style.cssText = 'padding:48px 24px;text-align:center;color:#eceae4;max-width:440px;margin:auto;line-height:1.5;'
  const title = document.createElement('div')
  title.style.cssText = 'font-size:18px;font-weight:600;margin-bottom:8px;'
  title.textContent = msg || 'WebGPU required'
  const note = document.createElement('div')
  note.style.cssText = 'font-size:13px;color:#98999e;'
  note.textContent = 'Open this page in Chrome, Edge, or Safari with WebGPU enabled.'
  box.append(title, note)
  vp.append(box)
  const panel = $('.panel')
  if (panel) panel.hidden = true
}

async function fetchBin(path) {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
  return res.arrayBuffer()
}

let gpuDevice = null
let gpuWeightBuf = null
let weightsData = {}
let currentBoundWeights = null
let filmFolded = null
let lastMaterialKey = ''
let customCameraActive = false
let frameLoopId = 0
let dirty = true
let scheduleRender = () => {}
function invalidate() {
  dirty = true
  scheduleRender()
}

// Exact algebraic FiLM folding: given material m = [floor_rgb, r, wall_rgb, r^2],
// evaluate film(m) -> (gamma, beta) for layers 1..3 and fold directly into
// W_eff = diag(gamma) * W, b_eff = gamma * b + beta in <0.05 ms on CPU!
// Mathematically identical (0.000 dB loss) while eliminating 2,304+ FMAs/pixel!
function foldFilmWeights(rawF32, m8) {
  if (!filmFolded) filmFolded = new Float32Array(2269 * 4)
  filmFolded.set(rawF32)
  const gb = new Float32Array(288)
  for (let i = 0; i < gb.length; i++) {
    let value = rawF32[1621 * 4 + i]
    const first = (1693 + Math.floor(i / 4) * 8) * 4 + i % 4
    for (let j = 0; j < 8; j++) value += rawF32[first + j * 4] * m8[j]
    gb[i] = value
  }
  const layers = [
    { bOff: 0,   inDim: 32, gOff: 0,   btOff: 48  },
    { bOff: 396, inDim: 48, gOff: 96,  btOff: 144 },
    { bOff: 984, inDim: 48, gOff: 192, btOff: 240 },
  ]
  for (const { bOff, inDim, gOff, btOff } of layers) {
    for (let i = 0; i < 48; i++) {
      const gain = gb[gOff + i]
      const bias = bOff * 4 + i
      filmFolded[bias] = rawF32[bias] * gain + gb[btOff + i]
      const first = (bOff + 12 + Math.floor(i / 4) * inDim) * 4 + i % 4
      for (let j = first; j < first + inDim * 4; j += 4) {
        filmFolded[j] = rawF32[j] * gain
      }
    }
  }
  return filmFolded
}

function syncUI() {
  uploadWeightsIfNeeded()
  const isGT = state.mode === 'gt'
  canvas.hidden = isGT
  gtImg.hidden = !isGT
  if (isGT) {
    const p = PRESETS[state.preset] ? state.preset : 'oak'
    gtImg.src = `assets/gt_${p}.png`
  }

  document.querySelectorAll('#modes button').forEach((btn) => {
    const active = btn.dataset.mode === state.mode
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-pressed', String(active))
  })
  document.querySelectorAll('#presets button').forEach((btn) => {
    const active = btn.dataset.preset === state.preset
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-pressed', String(active))
  })

  const floorHex = linToHex(state.floor)
  const wallHex = linToHex(state.wall)
  $('#floorColor').value = floorHex
  $('#floorHex').textContent = floorHex.toUpperCase()
  $('#wallColor').value = wallHex
  $('#wallHex').textContent = wallHex.toUpperCase()
  $('#roughness').value = state.rough.toFixed(2)
  $('#roughVal').textContent = state.rough.toFixed(2)
  $('#sunAz').value = state.az
  $('#sunAzVal').textContent = `${state.az}°`
  $('#sunEl').value = state.el
  $('#sunElVal').textContent = `${state.el}°`

  for (const id of ['floorColor', 'wallColor', 'roughness', 'sunAz', 'sunEl', 'resetCam']) {
    $(`#${id}`).disabled = isGT
  }
  $('#modes [data-mode="gt"]').disabled = !HAS_GT.has(state.preset)
  statusEl.textContent = isGT ? 'Recorded view. Choose a live lighting mode to orbit.'
    : state.preset === 'sunspire' ? 'Golden-hour Sunspire study. Drag to orbit or adjust the sun.'
    : !state.preset ? 'Choose a room finish to compare with a reference.'
    : 'Drag to orbit. Change the finish to see where its color lands.'
  if (isGT) {
    cancelAnimationFrame(frameLoopId)
    frameLoopId = 0
  } else {
    invalidate()
  }
}

function uploadWeightsIfNeeded() {
  if (!gpuDevice || !gpuWeightBuf || !weightsData.filmF32) return
  const key = (state.mode === '1' || state.mode === '4') ? 'concat' : 'film'
  const matKey = `${key}|${state.floor[0].toFixed(4)},${state.floor[1].toFixed(4)},${state.floor[2].toFixed(4)}|${state.wall[0].toFixed(4)},${state.wall[1].toFixed(4)},${state.wall[2].toFixed(4)}|${state.rough.toFixed(4)}`
  if (key === 'film') {
    if (matKey !== lastMaterialKey) {
      const m8 = [state.floor[0], state.floor[1], state.floor[2], state.rough, state.wall[0], state.wall[1], state.wall[2], state.rough * state.rough]
      const folded = foldFilmWeights(weightsData.filmF32, m8)
      gpuDevice.queue.writeBuffer(gpuWeightBuf, 0, folded.buffer, folded.byteOffset, 1621 * 16)
      lastMaterialKey = matKey
      currentBoundWeights = 'film'
    }
  } else if (currentBoundWeights !== 'concat') {
    gpuDevice.queue.writeBuffer(gpuWeightBuf, 0, weightsData.concat)
    currentBoundWeights = 'concat'
    lastMaterialKey = matKey
  }
}

function applyPreset(name) {
  const p = PRESETS[name]
  if (!p) return
  state.preset = name
  state.floor = [...p.floor]
  state.wall = [...p.wall]
  state.rough = p.rough
  state.az = p.az
  state.el = p.el
  state.golden = p.golden || 0
  if (state.mode === 'gt' && !HAS_GT.has(name)) state.mode = '2'
  syncUI()
}

function wireControls() {
  document.querySelectorAll('#modes button').forEach((btn) => {
    btn.onclick = () => {
      state.mode = btn.dataset.mode
      if (state.mode === 'gt') {
        state.cam = heroOrbit()
        customCameraActive = false
      }
      syncUI()
    }
  })
  document.querySelectorAll('#presets button').forEach((btn) => {
    btn.onclick = () => applyPreset(btn.dataset.preset)
  })
  const bindInput = (id, apply) => {
    $(`#${id}`).oninput = (e) => {
      state.preset = ''
      apply(e.target.value)
      syncUI()
    }
  }
  bindInput('floorColor', (v) => { state.floor = hexToLin(v) })
  bindInput('wallColor', (v) => { state.wall = hexToLin(v) })
  bindInput('roughness', (v) => { state.rough = parseFloat(v) })
  bindInput('sunAz', (v) => { state.az = parseFloat(v) })
  bindInput('sunEl', (v) => { state.el = parseFloat(v) })
  const resetCam = () => {
    state.cam = heroOrbit()
    customCameraActive = false
    invalidate()
  }
  $('#resetCam').onclick = resetCam

  let drag = null
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
  }
  canvas.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
    state.cam.theta -= dx * 0.008
    state.cam.phi = Math.max(-0.45, Math.min(0.65, state.cam.phi + dy * 0.006))
    customCameraActive = true
    invalidate()
  }
  canvas.onpointerup = canvas.onlostpointercapture = () => { drag = null }
  canvas.onwheel = (e) => {
    e.preventDefault()
    state.cam.radius = Math.max(1.2, Math.min(5.2, state.cam.radius + e.deltaY * 0.0025))
    customCameraActive = true
    invalidate()
  }
  canvas.onkeydown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key.toLowerCase() === 'r') { e.preventDefault(); return resetCam() }
    const step = { ArrowLeft: [0.08, 0, 0], ArrowRight: [-0.08, 0, 0], ArrowUp: [0, 0.06, 0], ArrowDown: [0, -0.06, 0], '+': [0, 0, -0.2], '=': [0, 0, -0.2], '-': [0, 0, 0.2] }[e.key]
    if (!step) return
    e.preventDefault()
    state.cam.theta += step[0]
    state.cam.phi = Math.max(-0.45, Math.min(0.65, state.cam.phi + step[1]))
    state.cam.radius = Math.max(1.2, Math.min(5.2, state.cam.radius + step[2]))
    customCameraActive = true
    invalidate()
  }
}

// Expose tiny deterministic API for automated capture/scoring scripts (no extra UI chrome).
window.__lab = {
  setState(patch) {
    if (patch.preset) applyPreset(patch.preset)
    if (patch.mode !== undefined) state.mode = String(patch.mode)
    if (patch.floor) state.floor = [...patch.floor]
    if (patch.wall) state.wall = [...patch.wall]
    if (patch.rough !== undefined) state.rough = Number(patch.rough)
    if (patch.az !== undefined) state.az = Number(patch.az)
    if (patch.el !== undefined) state.el = Number(patch.el)
    if (patch.golden !== undefined) state.golden = Number(patch.golden)
    if (patch.eye && patch.target) {
      customCameraActive = true
      state.cam = { ...state.cam, eye: patch.eye, target: patch.target, fovDeg: patch.fovDeg || HERO_FOV_DEG }
    } else if (patch.resetCamera) {
      customCameraActive = false
      state.cam = heroOrbit()
    }
    syncUI()
  },
  getState() { return structuredClone(state) },
  setCanvasSize(w, h) {
    canvas.width = w
    canvas.height = h
    if (window.__resizeTargets) window.__resizeTargets(w, h)
  },
}

async function init() {
  wireControls()
  syncUI()

  if (!navigator.gpu) {
    return failWebGPU('WebGPU required')
  }
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter) {
    return failWebGPU('WebGPU required')
  }
  const device = await adapter.requestDevice()
  gpuDevice = device
  device.lost.then((info) => failWebGPU(`WebGPU device lost: ${info.message}`))
  device.onuncapturederror = (e) => {
    console.error('WebGPU error:', e.error)
    statusEl.textContent = `GPU error: ${e.error?.message || e.error}`
  }

  const ctx = canvas.getContext('webgpu')
  if (!ctx) return failWebGPU('WebGPU required')
  const format = navigator.gpu.getPreferredCanvasFormat()
  ctx.configure({ device, format, alphaMode: 'opaque' })

  const [wgsl, vBufRaw, iBufRaw, wConcatRaw, wFilmRaw] = await Promise.all([
    fetch('studio.wgsl').then((r) => r.text()),
    fetchBin('assets/room.vertices'),
    fetchBin('assets/room.indices'),
    fetchBin('assets/weights_concat.f32'),
    fetchBin('assets/weights_film.f32'),
  ])

  const paddedBytes = 2269 * 16
  const pad = (ab) => {
    const out = new Uint8Array(paddedBytes)
    out.set(new Uint8Array(ab).subarray(0, Math.min(ab.byteLength, paddedBytes)))
    return out
  }
  weightsData = { concat: pad(wConcatRaw), filmF32: new Float32Array(pad(wFilmRaw).buffer) }

  const vBuf = device.createBuffer({
    size: vBufRaw.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  })
  device.queue.writeBuffer(vBuf, 0, vBufRaw)

  const iBuf = device.createBuffer({
    size: iBufRaw.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  })
  device.queue.writeBuffer(iBuf, 0, iBufRaw)
  const indexCount = iBufRaw.byteLength / 4

  const uniformBuf = device.createBuffer({
    size: 144, // 64 (mat4) + 5 * 16 (vec4)
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  gpuWeightBuf = device.createBuffer({
    size: paddedBytes,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  uploadWeightsIfNeeded()

  const module = device.createShaderModule({ code: wgsl })
  const info = await module.getCompilationInfo()
  const shaderErrs = info.messages.filter((m) => m.type === 'error')
  if (shaderErrs.length) {
    throw new Error('WGSL error: ' + shaderErrs.map((m) => `L${m.lineNum}:${m.linePos} ${m.message}`).join(' | '))
  }
  const isMobile = innerWidth <= 768 || matchMedia('(pointer: coarse)').matches
  const vertexBuffers = [{
    arrayStride: 36,
    attributes: [
      { format: 'float32x3', offset: 0, shaderLocation: 0 },
      { format: 'float32x3', offset: 12, shaderLocation: 1 },
      { format: 'float32x3', offset: 24, shaderLocation: 2 },
    ],
  }]
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main', buffers: vertexBuffers },
    fragment: { module, entryPoint: isMobile ? 'fs_main_mobile' : 'fs_main', targets: [{ format }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    multisample: { count: 1 },
  })
  const giPipeline = isMobile ? await device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module, entryPoint: 'vs_main', buffers: vertexBuffers },
    fragment: { module, entryPoint: 'fs_gi', targets: [{ format: 'rgba16float' }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    multisample: { count: 1 },
  }) : null

  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: isMobile
      ? [{ binding: 0, resource: { buffer: uniformBuf } }]
      : [
          { binding: 0, resource: { buffer: uniformBuf } },
          { binding: 1, resource: { buffer: gpuWeightBuf } },
        ],
  })
  const giBindGroup0 = giPipeline ? device.createBindGroup({
    layout: giPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuf } },
      { binding: 1, resource: { buffer: gpuWeightBuf } },
    ],
  }) : null
  const giW = 64, giH = 48
  const giTex = giPipeline ? device.createTexture({
    size: [giW, giH],
    format: 'rgba16float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  }) : null
  const giView = giTex ? giTex.createView() : null
  const giDepthTex = giPipeline ? device.createTexture({
    size: [giW, giH],
    format: 'depth24plus',
    usage: GPUTextureUsage.RENDER_ATTACHMENT,
  }) : null
  const giDepthView = giDepthTex ? giDepthTex.createView() : null
  const giSampler = giPipeline ? device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) : null
  const giSampleGroup = giPipeline ? device.createBindGroup({
    layout: pipeline.getBindGroupLayout(1),
    entries: [
      { binding: 0, resource: giView },
      { binding: 1, resource: giSampler },
    ],
  }) : null

  let depthTex = null
  let depthView = null
  function resizeTargets(w, h) {
    depthTex?.destroy()
    depthTex = device.createTexture({
      size: [w, h],
      format: 'depth24plus',
      sampleCount: 1,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    })
    depthView = depthTex.createView()
    invalidate()
  }
  if (isMobile) {
    canvas.width = 360
    canvas.height = 270
  }
  resizeTargets(canvas.width, canvas.height)
  window.__resizeTargets = resizeTargets

  const uData = new Float32Array(36)

  scheduleRender = () => {
    if (!frameLoopId && !document.hidden && state.mode !== 'gt' && dirty) {
      frameLoopId = requestAnimationFrame(renderFrame)
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(frameLoopId)
      frameLoopId = 0
    } else if (dirty) {
      scheduleRender()
    }
  })

  function renderFrame() {
    frameLoopId = 0
    if (document.hidden || state.mode === 'gt' || !dirty) return
    dirty = false

    const eye = (customCameraActive && state.cam.eye) ? state.cam.eye : eyeFromOrbit(state.cam)
    const target = state.cam.target
    const vp = buildViewProj(eye, target, state.cam.fovDeg || HERO_FOV_DEG, canvas.width / canvas.height)
    const sdir = sunDir(state.az, state.el)

    uData.set(vp, 0)
    uData.set([eye[0], eye[1], eye[2], canvas.width], 16)
    uData.set([sdir[0], sdir[1], sdir[2], canvas.height], 20)
    uData.set([state.floor[0], state.floor[1], state.floor[2], state.rough], 24)
    uData.set([state.wall[0], state.wall[1], state.wall[2], 0.78], 28)
    uData.set([Number(state.mode), 1, state.golden || 0, isMobile ? 1 : 0], 32)
    device.queue.writeBuffer(uniformBuf, 0, uData)

    const g = state.golden || 0
    const clear = [
      SKY_CLEAR[0] * (1 - g) + SKY_CLEAR_GOLDEN[0] * g,
      SKY_CLEAR[1] * (1 - g) + SKY_CLEAR_GOLDEN[1] * g,
      SKY_CLEAR[2] * (1 - g) + SKY_CLEAR_GOLDEN[2] * g,
    ]

    const enc = device.createCommandEncoder()
    const modeNum = Number(state.mode)
    if (giPipeline && modeNum >= 1 && modeNum <= 4) {
      const giPass = enc.beginRenderPass({
        colorAttachments: [{
          view: giView,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }],
        depthStencilAttachment: {
          view: giDepthView,
          depthLoadOp: 'clear',
          depthStoreOp: 'discard',
          depthClearValue: 1,
        },
      })
      giPass.setPipeline(giPipeline)
      giPass.setBindGroup(0, giBindGroup0)
      giPass.setVertexBuffer(0, vBuf)
      giPass.setIndexBuffer(iBuf, 'uint32')
      giPass.drawIndexed(indexCount)
      giPass.end()
    }
    const pass = enc.beginRenderPass({
      colorAttachments: [{
        view: ctx.getCurrentTexture().createView(),
        loadOp: 'clear',
        storeOp: 'store',
        clearValue: { r: clear[0], g: clear[1], b: clear[2], a: 1 },
      }],
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
        depthClearValue: 1,
      },
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, bindGroup)
    if (giSampleGroup) pass.setBindGroup(1, giSampleGroup)
    pass.setVertexBuffer(0, vBuf)
    pass.setIndexBuffer(iBuf, 'uint32')
    pass.drawIndexed(indexCount)
    pass.end()
    device.queue.submit([enc.finish()])
  }

  window.__ready = true
  invalidate()
}

init().catch((err) => {
  console.error(err)
  failWebGPU(err.message || 'WebGPU required')
})
