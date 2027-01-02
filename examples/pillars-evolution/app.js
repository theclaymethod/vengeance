// WebGPU API shim. Time, camera, palettes and uniform packing live in cosmic/cosmic.blood.
import { uploadRelicWeights } from '../../web/f16-weights.js'
import { resolveBankLayout } from '../../web/expert-bank.js'
import { isMobileDevice, mobileRenderScale } from '../../web/mobile-perf.js'
import { createCinematicPost } from '../../web/lens.js'

const STATE = 32, COSMOS = 212, BAND = 0, AGE = 1, PLAY = 2, TRAVEL = 6, SETTLE = 7, SUBFRAMES = 8
const query = new URLSearchParams(location.search)
const fixed = query.has('fixed'), raw = query.get('look') === 'raw', mobile = isMobileDevice()
const canvas = document.querySelector('canvas'), status = document.querySelector('body > output'), form = document.querySelector('form')
const $ = (s) => form.querySelector(s), $$ = (s) => [...form.querySelectorAll(s)]
const say = (text) => { status.textContent = text; status.hidden = !text }

async function load(path, kind) {
  const r = await fetch(new URL(path, import.meta.url))
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`)
  return r[kind]()
}

async function start() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) return say('WebGPU required')
  const device = await adapter.requestDevice({ requiredFeatures: ['shader-f16', 'timestamp-query'].filter((f) => adapter.features.has(f)) })
  device.lost.then((e) => e.reason !== 'destroyed' && say('The GPU was reset. Reload to continue.'))
  device.addEventListener('uncapturederror', (e) => console.error(e.error.message))

  const [wasm, tmuBytes, bankBytes, teacher, bakeCode, nebulaCode] = await Promise.all([
    load('cosmic/cosmic.wasm', 'arrayBuffer'), load('data/pillars_tmu3d.bin', 'arrayBuffer'), load('data/pillars_epochs_4x840.int8.bin', 'arrayBuffer'),
    load('data/pillars_teacher.wgsl', 'text'), load('bake.wgsl', 'text'), load('nebula.wgsl', 'text'),
  ])
  const { instance: { exports: cosmic } } = await WebAssembly.instantiate(wasm)
  cosmic.__wasm_call_ctors?.()
  const statePtr = cosmic.memory.grow(1) * 65536, outPtr = statePtr + STATE * 4
  const state = new Float32Array(cosmic.memory.buffer, statePtr, STATE)
  const set = (key, value) => cosmic.cosmic_set(statePtr, STATE, key, value)
  cosmic.cosmic_reset(statePtr, STATE)

  const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu')
  context.configure({ device, format, alphaMode: 'opaque' })
  const post = raw ? null : await createCinematicPost(device, format, { scene: 'kerr-aurora', mode: { a: 2, alt: 1 }[query.get('look')] ?? 3 })

  if (resolveBankLayout(bankBytes.byteLength, { expertBytes: 840 }).k !== 4) throw new Error('Expected four epoch experts')
  const weights = uploadRelicWeights(device, new Uint8Array(bankBytes), { usage: 'storage' })
  const teacherCode = weights.isF16 ? teacher : teacher.replace(/\/\/ @f16-begin[\s\S]*?\/\/ @f16-end/g, '')
  const shader = (label, code) => device.createShaderModule({ label, code })
  const bakeModule = shader('bake', `${teacherCode}\n${bakeCode.replace('EVAL_EPOCH', weights.isF16 ? 'evalEpochF16' : 'evalEpoch')}`)
  const nebula = shader('nebula', nebulaCode)

  const volumeTexture = (label, size, fmt = 'rgba16float', usage = GPUTextureUsage.STORAGE_BINDING) =>
    device.createTexture({ label, size, dimension: '3d', format: fmt, usage: usage | GPUTextureUsage.TEXTURE_BINDING })
  const tmu = volumeTexture('tmu', [48, 48, 48], 'rgba8snorm', GPUTextureUsage.COPY_DST)
  device.queue.writeTexture({ texture: tmu }, tmuBytes, { bytesPerRow: 192, rowsPerImage: 48 }, [48, 48, 48])
  const field = volumeTexture('field', [64, 64, 256])
  const noise = volumeTexture('noise', mobile ? [96, 96, 96] : [128, 128, 128], 'rgba8unorm')
  const medium = volumeTexture('medium', mobile ? [104, 88, 60] : [192, 160, 104])
  const light = volumeTexture('light', mobile ? [60, 52, 36] : [96, 84, 56])
  const cosmos = device.createBuffer({ label: 'cosmos', size: COSMOS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  const linear = { minFilter: 'linear', magFilter: 'linear' }, tile = { addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat' }
  const clampSampler = device.createSampler(linear), wrapSampler = device.createSampler({ ...linear, ...tile })

  const compute = (module, entryPoint) => device.createComputePipelineAsync({ label: entryPoint, layout: 'auto', compute: { module, entryPoint } })
  const draw = (vertex, fragment, target, constants) => device.createRenderPipelineAsync({
    label: fragment, layout: 'auto', vertex: { module: nebula, entryPoint: vertex }, fragment: { module: nebula, entryPoint: fragment, targets: [{ format: target }], constants },
  })
  const [bake, bakeNoise, compose, lightPass, march, resolve, composite] = await Promise.all([
    compute(bakeModule, 'bake'), compute(nebula, 'bake_noise'), compute(nebula, 'compose'), compute(nebula, 'light'),
    draw('screen', 'march', 'rgba16float', mobile ? { MAX_STEPS: 60, STEP_MIN: 0.026, STEP_FINE: 0.014, STEP_MAX: 0.085 } : {}),
    draw('screen', 'resolve', 'rgba16float'),
    draw('sight', raw ? 'composite_display' : 'composite', raw ? format : 'rgba16float'),
  ])

  const all = { 0: { buffer: cosmos }, 1: wrapSampler, 2: clampSampler, 3: noise.createView(), 4: field.createView(), 5: medium.createView(), 6: light.createView(), 8: noise.createView(), 9: medium.createView(), 10: light.createView() }
  const bind = (pipeline, slots, table = all) => device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: slots.map((binding) => ({ binding, resource: table[binding] })) })
  const bakeGroup = bind(bake, [0, 1, 2, 3, 4], { 0: { buffer: weights.buffer }, 1: tmu.createView(), 2: clampSampler, 3: field.createView(), 4: { buffer: cosmos } })
  const noiseGroup = bind(bakeNoise, [8]), composeGroup = bind(compose, [0, 1, 2, 3, 4, 9]), lightGroup = bind(lightPass, [0, 2, 5, 10]), marchGroup = bind(march, [0, 1, 2, 3, 5, 6])

  let volume, history, resolveGroups, compositeGroups, turn = 0, fieldKey = ''
  const scale = Number(query.get('volume')) || (mobile ? 0.48 : 0.5)
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    const size = mobileRenderScale(window, { canvas, forceMobile: mobile, desktopDprMax: Math.min(2, Math.sqrt(2.1e6 / (w * h))) })
    if (volume && canvas.width === size.width && canvas.height === size.height) return
    canvas.width = size.width; canvas.height = size.height
    post?.resize(size.width, size.height)
    for (const t of [volume, ...history ?? []]) t?.destroy()
    const target = (label) => device.createTexture({ label, size: [Math.ceil(size.width * scale), Math.ceil(size.height * scale)], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING })
    volume = target('volume'); history = [target('history-a'), target('history-b')]
    const views = history.map((t) => t.createView())
    resolveGroups = views.map((_, i) => bind(resolve, [0, 7, 11], { ...all, 7: volume.createView(), 11: views[1 - i] }))
    compositeGroups = views.map((view) => bind(composite, [0, 2, 7], { ...all, 7: view }))
  }

  function dispatch(encoder, pipeline, group, { width, height, depthOrArrayLayers: depth }, writes) {
    const pass = encoder.beginComputePass({ timestampWrites: writes })
    pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(Math.ceil(width / 4), Math.ceil(height / 4), Math.ceil(depth / 4)); pass.end()
  }
  function fill(encoder, pipeline, group, view, writes) {
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }], timestampWrites: writes })
    pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3); pass.end()
  }

  const boot = device.createCommandEncoder()
  dispatch(boot, bakeNoise, noiseGroup, noise)
  device.queue.submit([boot.finish()])

  function render(stamps) {
    device.queue.writeBuffer(cosmos, 0, cosmic.memory.buffer, outPtr, COSMOS * 4)
    const encoder = device.createCommandEncoder(), key = state.subarray(6, 9).join()
    const at = (i) => stamps && { querySet: stamps, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 }
    if (key !== fieldKey) { dispatch(encoder, bake, bakeGroup, field); fieldKey = key }
    dispatch(encoder, compose, composeGroup, medium, at(0))
    dispatch(encoder, lightPass, lightGroup, light, at(1))
    fill(encoder, march, marchGroup, volume.createView(), at(2))
    turn = 1 - turn
    fill(encoder, resolve, resolveGroups[turn], history[turn].createView())
    const output = context.getCurrentTexture().createView()
    fill(encoder, composite, compositeGroups[turn], post ? post.target : output, at(3))
    post?.encode(encoder, output, { time: state[15], computeTimestampWrites: at(4), renderTimestampWrites: at(5) })
    return encoder
  }
  const packed = (ok) => { if (!ok) throw new Error('cosmic.wasm rejected the frame') }
  const step = (dt) => packed(cosmic.cosmic_step(statePtr, STATE, outPtr, COSMOS, dt, canvas.width, canvas.height))
  const film = (t, pass) => packed(cosmic.cosmic_film(statePtr, STATE, outPtr, COSMOS, t, pass, canvas.width, canvas.height))
  const submit = (stamps) => device.queue.submit([render(stamps).finish()])

  const bands = ['hubble', 'visible', 'jwst']
  if (query.has('band')) set(BAND, Math.max(0, bands.indexOf(query.get('band'))))
  if (query.has('age')) set(AGE, Number(query.get('age')))
  for (const [name, keyId] of [['uv', 3], ['turbulence', 4], ['shock', 5]]) if (query.has(name)) set(keyId, Number(query.get(name)))
  set(SETTLE, 0)

  window.pillarsFrame = (t = 0) => { resize(); for (let pass = 0; pass < SUBFRAMES; pass++) { film(t, pass); submit() } }
  window.pillars = { device, state, resize, step, submit }

  if (fixed) {
    resize()
    if (query.has('age')) for (let pass = 0; pass < SUBFRAMES; pass++) { step(0); submit() }
    else window.pillarsFrame(Number(query.get('t')) || 0)
    await device.queue.onSubmittedWorkDone()
    document.documentElement.dataset.ready = ''
    return say('')
  }

  const age = $('#age'), readout = $('.age output'), play = $('#play'), epochs = $$('[data-age]')
  let shownAge = ''
  function syncAge() {
    const text = `${state[18].toPrecision(state[18] < 100 ? 2 : 3)} ${state[19] ? 'Gyr' : 'Myr'}`
    if (text !== shownAge) { readout.textContent = shownAge = text; age.setAttribute('aria-valuetext', text) }
    age.value = state[20]
    epochs.forEach((b, i) => b.setAttribute('aria-pressed', i === state[21]))
  }
  function syncControls() {
    play.textContent = state[1] ? 'Pause' : 'Play'
    for (const b of $$('[data-band]')) b.setAttribute('aria-pressed', Number(b.dataset.band) === state[5])
  }
  age.oninput = () => { set(PLAY, 0); set(AGE, age.valueAsNumber); syncControls() }
  play.onclick = () => { set(PLAY, state[1] ? 0 : 1); syncControls() }
  for (const b of epochs) b.onclick = () => set(TRAVEL, Number(b.dataset.age))
  for (const b of $$('[data-band]')) b.onclick = () => { set(BAND, Number(b.dataset.band)); syncControls() }
  for (const input of $$('[data-key]')) {
    input.value = state[Number(input.dataset.key) + 3]
    input.oninput = () => set(Number(input.dataset.key), input.valueAsNumber)
  }
  $('#tune').onclick = ({ currentTarget }) => { const panel = $('#physics'); panel.hidden = !panel.hidden; currentTarget.setAttribute('aria-expanded', !panel.hidden) }
  form.onsubmit = (e) => e.preventDefault()

  const touches = new Map(), spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y) }
  canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); touches.set(e.pointerId, { x: e.clientX, y: e.clientY }) }
  canvas.onpointermove = (e) => {
    const last = touches.get(e.pointerId)
    if (!last) return
    const before = touches.size === 2 ? spread() : 0
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (touches.size === 1) cosmic.cosmic_drag(statePtr, STATE, e.clientX - last.x, e.clientY - last.y)
    else if (before) cosmic.cosmic_zoom(statePtr, STATE, Math.log(before / Math.max(spread(), 1)))
  }
  canvas.onpointerup = canvas.onpointercancel = (e) => touches.delete(e.pointerId)
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); cosmic.cosmic_zoom(statePtr, STATE, e.deltaY * 0.0012) }, { passive: false })

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) set(PLAY, 0)
  syncControls()
  form.hidden = false
  let before = performance.now()
  requestAnimationFrame(function frame(now) {
    resize()
    step(Math.max(0, now - before) / 1000)
    before = now
    submit()
    syncAge()
    requestAnimationFrame(frame)
  })
  say('')
}

start().catch((error) => { console.error(error); say('The nebula could not start. Reload to try again.') })
