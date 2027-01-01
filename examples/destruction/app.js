import {openCanvas, loadScene} from '../../web/gpu.js'
import {createCity, GRID, REGION} from './city.js'
import {createColossus, MAX_BONES} from './colossus.js'

const canvas = document.querySelector('canvas')
const output = document.querySelector('output')
const fail = e => { output.textContent = e.message; console.error(e) }

const SUN = (v => v.map(n => n / Math.hypot(...v)))([-.5, .62, .6])
const MAX_MOTES = 4096

const sub = (a, b) => a.map((v, i) => v - b[i])
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = a => a.map(v => v / Math.hypot(...a))
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

function view(eye, right, up, forward) {
  return [
    right[0], up[0], forward[0], 0,
    right[1], up[1], forward[1], 0,
    right[2], up[2], forward[2], 0,
    -dot(right, eye), -dot(up, eye), -dot(forward, eye), 1,
  ]
}
function times(a, b) {
  const m = new Array(16).fill(0)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    for (let k = 0; k < 4; k++) m[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]
  return m
}

async function start() {
  if (!navigator.gpu) throw Error('WebGPU required')
  const {device, format, context} = await openCanvas(canvas, fail)
  const {net, module, bind, compute} = await loadScene(device, 'model/relic.json', 'scene.wgsl')

  const buffer = (size, usage) => device.createBuffer({size, usage: usage | GPUBufferUsage.COPY_DST})
  const uniform = buffer(272, GPUBufferUsage.UNIFORM)
  let city = createCity()
  let beast = createColossus()
  const chunkBuffer = buffer(city.data.byteLength, GPUBufferUsage.STORAGE)
  const boneBuffer = buffer(MAX_BONES * 48, GPUBufferUsage.STORAGE)
  const cells = new Uint32Array(GRID.x * GRID.y * GRID.z)
  const cellBuffer = buffer(cells.byteLength, GPUBufferUsage.STORAGE)
  const moteData = new Float32Array(MAX_MOTES * 8)
  const moteBuffer = buffer(moteData.byteLength, GPUBufferUsage.VERTEX)
  const volume = device.createTexture({size: [GRID.x, GRID.y, GRID.z], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING}).createView()
  const shadow = device.createTexture({size: [2048, 2048], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING}).createView()
  const linear = device.createSampler({minFilter: 'linear', magFilter: 'linear'})
  const compare = device.createSampler({compare: 'less', minFilter: 'linear', magFilter: 'linear'})

  const blend = {
    color: {srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha'},
    alpha: {srcFactor: 'one', dstFactor: 'one-minus-src-alpha'},
  }
  const draw = (vertex, fragment, {depthWrite = true, depthCompare = 'less', cull = 'none', alpha = false, buffers = []} = {}) =>
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {module, entryPoint: vertex, buffers},
      fragment: {module, entryPoint: fragment, targets: [{format, ...(alpha && {blend})}]},
      primitive: {cullMode: cull},
      depthStencil: {format: 'depth24plus', depthWriteEnabled: depthWrite, depthCompare},
    })
  const moteLayout = [{arrayStride: 32, stepMode: 'instance', attributes: [0, 1].map(shaderLocation => ({shaderLocation, offset: 16 * shaderLocation, format: 'float32x4'}))}]

  const [light, caster, sky, ground, blocks, colossus, motes] = await Promise.all([
    compute('light'),
    device.createRenderPipelineAsync({layout: 'auto', vertex: {module, entryPoint: 'shadowCast'}, primitive: {cullMode: 'none'}, depthStencil: {format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less', depthBias: 2, depthBiasSlopeScale: 2}}),
    draw('screen', 'heavens', {depthWrite: false, depthCompare: 'always'}),
    draw('plane', 'street'),
    draw('block', 'facade'),
    draw('hull', 'flesh'),
    draw('mote', 'puff', {depthWrite: false, alpha: true, buffers: moteLayout}),
  ])

  const lightGroup = bind(light, {0: net.uniform, 1: uniform, 2: cellBuffer, 3: volume})
  const casterGroup = bind(caster, {1: uniform, 4: chunkBuffer})
  const skyGroup = bind(sky, {1: uniform})
  const shading = {5: volume, 6: linear, 7: shadow, 8: compare, 9: boneBuffer}
  const groundGroup = bind(ground, {1: uniform, ...shading})
  const blockGroup = bind(blocks, {1: uniform, 4: chunkBuffer, ...shading})
  const beastGroup = bind(colossus, {1: uniform, 5: volume, 6: linear, 7: shadow, 8: compare, 9: boneBuffer})
  const moteGroup = bind(motes, {1: uniform, 5: volume, 6: linear})

  let particles = []
  let shake = 0
  let ring = [0, 0, 0, 0]
  let seed = 3
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647

  function spawn(at, count, spread, kind = 0) {
    for (let n = 0; n < count; n++) {
      if (particles.length >= MAX_MOTES) particles.shift()
      const a = random() * Math.PI * 2, r = random() * spread
      const dust = kind === 0
      particles.push({
        kind,
        p: [at[0] + Math.cos(a) * r, Math.max(.2, at[1] + (random() - .5) * spread), at[2] + Math.sin(a) * r],
        v: dust ? [Math.cos(a) * (1 + random() * 3), random() * 1.8, Math.sin(a) * (1 + random() * 3)]
          : [Math.cos(a) * (2 + random() * 8), 2 + random() * 8, Math.sin(a) * (2 + random() * 8)],
        size: dust ? .6 + random() * 1.2 : .07 + random() * .13,
        age: 0,
        life: dust ? 2 + random() * 3 : 1 + random() * 1.4,
      })
    }
  }
  const dust = (at, count, spread) => spawn(at, count, spread)

  function simulate(dt, input) {
    for (const hit of beast.update(dt, input.move, input.turn, (x, z) => city.blocking(x, z, 2))) {
      const broken = city.strike(hit.at, hit.radius, hit.push, hit.lift)
      shake = Math.max(shake, hit.shake)
      spawn(hit.at, hit.dust, hit.radius * .6)
      if (broken) spawn(hit.at, Math.min(60, broken * 2), hit.radius * .5, 1)
      if (hit.ring) ring = [hit.at[0], hit.at[2], hit.ring * .35, 1]
    }
    city.update(dt, dust)
    for (const m of particles) {
      m.age += dt
      const drag = Math.exp(-(m.kind ? .4 : 1.5) * dt)
      m.v[0] *= drag; m.v[2] *= drag
      m.v[1] = m.kind ? m.v[1] - 16 * dt : m.v[1] * drag + .25 * dt
      for (let a = 0; a < 3; a++) m.p[a] += m.v[a] * dt
      if (m.p[1] < .1) { m.p[1] = .1; m.v[1] *= -.3 }
      if (!m.kind) m.size += dt * .6
    }
    particles = particles.filter(m => m.age < m.life)
    shake *= Math.exp(-3.5 * dt)
    ring[2] += dt * 22
    ring[3] = Math.max(0, ring[3] - dt * 1.3)
  }

  const camera = {orbit: .8, pitch: .32, distance: 31, focus: null}
  let depth, depthSize = '', clock = 0

  function render(dt) {
    clock += dt
    const scale = Math.min(devicePixelRatio, 1600 / Math.max(innerWidth, innerHeight))
    const w = Math.round(innerWidth * scale), h = Math.round(innerHeight * scale)
    if (!w || !h) return
    if (depthSize !== w + 'x' + h) {
      canvas.width = w; canvas.height = h
      depth?.destroy()
      depth = device.createTexture({size: [w, h], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT})
      depthSize = w + 'x' + h
    }
    const chest = beast.chest
    camera.focus ??= chest
    camera.focus = camera.focus.map((v, i) => v + (chest[i] - v) * (1 - Math.exp(-6 * dt)))
    const yaw = beast.heading + Math.PI + camera.orbit
    const narrow = Math.max(1, Math.min(1.15, h / w * .55))
    const distance = camera.distance * narrow
    const target = [camera.focus[0], camera.focus[1] + .5, camera.focus[2]]
    const eye = [
      target[0] + Math.sin(yaw) * Math.cos(camera.pitch) * distance,
      Math.max(2, target[1] + Math.sin(camera.pitch) * distance),
      target[2] + Math.cos(yaw) * Math.cos(camera.pitch) * distance,
    ]
    const quake = [Math.sin(clock * 47) * shake, Math.sin(clock * 61) * shake, Math.sin(clock * 53) * shake]
    const forward = unit(sub(target.map((v, i) => v + quake[i]), eye))
    const right = unit(cross(forward, [0, 1, 0]))
    const up = cross(right, forward)
    const tan = Math.tan(.48)
    const tanX = w > h ? tan * w / h : tan * .95, tanY = w > h ? tan : tan * .95 * h / w
    const near = .5, far = 400
    const projection = [1 / tanX, 0, 0, 0, 0, 1 / tanY, 0, 0, 0, 0, far / (far - near), 1, 0, 0, -near * far / (far - near), 0]
    const viewProj = times(projection, view(eye, right, up, forward))

    const sunForward = SUN.map(n => -n)
    const sunRight = unit(cross(sunForward, [0, 1, 0]))
    const sunUp = cross(sunRight, sunForward)
    const centre = [camera.focus[0], 0, camera.focus[2]]
    const sunEye = centre.map((v, i) => v + SUN[i] * 90)
    const half = 48
    const sunProj = times([1 / half, 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, 1 / 180, 0, 0, 0, 0, 1], view(sunEye, sunRight, sunUp, sunForward))

    const low = [1e9, 1e9, 1e9], high = [-1e9, -1e9, -1e9]
    for (let b = 0; b < beast.count; b++) for (const end of [0, 4]) {
      const o = b * 12 + end, r = beast.bones[o + 3] + .7
      for (let a = 0; a < 3; a++) {
        low[a] = Math.min(low[a], beast.bones[o + a] - r)
        high[a] = Math.max(high[a], beast.bones[o + a] + r)
      }
    }

    device.queue.writeBuffer(uniform, 0, new Float32Array([
      ...viewProj, ...sunProj,
      ...eye, clock, ...right, tanX, ...up, tanY, ...forward, beast.roar,
      ...SUN, beast.count,
      ...low, 0, ...high, 0,
      ...ring,
      beast.x, beast.z, Math.sin(beast.heading), Math.cos(beast.heading),
    ]))
    device.queue.writeBuffer(boneBuffer, 0, beast.bones)
    device.queue.writeBuffer(chunkBuffer, 0, city.pack())
    cells.set(city.occupancy)
    for (const m of particles) {
      if (m.kind) continue
      const i = Math.floor((m.p[0] - REGION.origin[0]) / REGION.size[0] * GRID.x)
      const j = Math.floor(m.p[1] / REGION.size[1] * GRID.y)
      const k = Math.floor((m.p[2] - REGION.origin[2]) / REGION.size[2] * GRID.z)
      if (i >= 0 && j >= 0 && k >= 0 && i < GRID.x && j < GRID.y && k < GRID.z) cells[(k * GRID.y + j) * GRID.x + i] += 1 << 16
    }
    device.queue.writeBuffer(cellBuffer, 0, cells)
    let n = 0
    for (const m of particles) {
      const fade = Math.min(1, m.age * 8) * (1 - m.age / m.life)
      moteData.set([...m.p, m.size, ...(m.kind ? [.55, .82, .95, fade] : [.66, .55, .45, .34 * fade])], n++ * 8)
    }
    if (n) device.queue.writeBuffer(moteBuffer, 0, moteData, 0, n * 8)

    const encoder = device.createCommandEncoder()
    const pre = encoder.beginComputePass()
    pre.setPipeline(light); pre.setBindGroup(0, lightGroup)
    pre.dispatchWorkgroups(GRID.x / 4, GRID.y / 4, GRID.z / 4)
    pre.end()
    const shade = encoder.beginRenderPass({colorAttachments: [], depthStencilAttachment: {view: shadow, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'store'}})
    shade.setPipeline(caster); shade.setBindGroup(0, casterGroup); shade.draw(36, city.count)
    shade.end()
    const pass = encoder.beginRenderPass({
      colorAttachments: [{view: context.getCurrentTexture().createView(), loadOp: 'clear', clearValue: [0, 0, 0, 1], storeOp: 'store'}],
      depthStencilAttachment: {view: depth.createView(), depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard'},
    })
    pass.setPipeline(sky); pass.setBindGroup(0, skyGroup); pass.draw(3)
    pass.setPipeline(ground); pass.setBindGroup(0, groundGroup); pass.draw(6)
    pass.setPipeline(blocks); pass.setBindGroup(0, blockGroup); pass.draw(36, city.count)
    pass.setPipeline(colossus); pass.setBindGroup(0, beastGroup); pass.draw(36)
    if (n) {
      pass.setPipeline(motes); pass.setBindGroup(0, moteGroup); pass.setVertexBuffer(0, moteBuffer); pass.draw(6, n)
    }
    pass.end()
    device.queue.submit([encoder.finish()])
  }

  const held = new Set()
  const stick = {id: null, x: 0, y: 0, move: 0, turn: 0}
  const attacks = {KeyJ: 'swipe', Space: 'stomp', KeyE: 'tail', KeyR: 'roar'}
  const score = document.querySelector('#score')

  function rebuild() {
    city = createCity()
    beast = createColossus()
    particles = []
    camera.focus = null
    camera.orbit = .8
  }
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (attacks[e.code]) {
      e.preventDefault()
      if (!e.repeat) beast.begin(attacks[e.code])
    } else if (/^(Key[WASD]|Arrow)/.test(e.code)) {
      e.preventDefault()
      held.add(e.code)
    }
  })
  addEventListener('keyup', e => held.delete(e.code))
  addEventListener('blur', () => held.clear())
  for (const button of document.querySelectorAll('[data-attack]'))
    button.onclick = () => beast.begin(button.dataset.attack)
  document.querySelector('#rebuild').onclick = rebuild

  let drag = null
  canvas.onpointerdown = e => {
    canvas.setPointerCapture(e.pointerId)
    if (e.pointerType === 'touch' && e.clientX < innerWidth / 2) Object.assign(stick, {id: e.pointerId, x: e.clientX, y: e.clientY})
    else drag = {id: e.pointerId, x: e.clientX, y: e.clientY, travel: 0}
  }
  canvas.onpointermove = e => {
    if (e.pointerId === stick.id) {
      stick.turn = Math.max(-1, Math.min(1, (stick.x - e.clientX) / 60))
      stick.move = Math.max(-1, Math.min(1, (stick.y - e.clientY) / 60))
    } else if (drag && e.pointerId === drag.id) {
      camera.orbit -= (e.clientX - drag.x) * .006
      camera.pitch = Math.max(.02, Math.min(1.1, camera.pitch + (e.clientY - drag.y) * .004))
      drag.travel += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y)
      drag.x = e.clientX; drag.y = e.clientY
    }
  }
  canvas.onpointerup = canvas.onpointercancel = e => {
    if (e.pointerId === stick.id) Object.assign(stick, {id: null, move: 0, turn: 0})
    else if (drag && e.pointerId === drag.id) {
      if (e.type === 'pointerup' && drag.travel < 6) beast.begin('swipe')
      drag = null
    }
  }
  canvas.onwheel = e => {
    e.preventDefault()
    camera.distance = Math.max(18, Math.min(60, camera.distance * Math.exp(e.deltaY * .001)))
  }

  const key = (...codes) => codes.some(c => held.has(c)) ? 1 : 0
  const input = () => ({
    move: key('KeyW', 'ArrowUp') - key('KeyS', 'ArrowDown') || stick.move,
    turn: key('KeyA', 'ArrowLeft') - key('KeyD', 'ArrowRight') || stick.turn,
  })

  let shown = -1
  function report() {
    const percent = Math.floor(city.ruined * 100)
    if (percent !== shown) score.textContent = (shown = percent) + '% of the city brought down'
  }

  const fixed = new URLSearchParams(location.search).has('fixed')
  let frames = 0, previous = performance.now()
  function advance(seconds, controls = {move: 0, turn: 0}) {
    for (let t = 0; t < seconds - 1e-9; t += 1 / 60) simulate(1 / 60, controls)
    render(Math.min(seconds, .2))
    report()
  }
  window.kaiju = {
    advance, device,
    begin: name => beast.begin(name),
    get city() { return city },
    get beast() { return beast },
    get frames() { return frames },
    camera,
  }
  function tick(now) {
    const dt = Math.min(.05, Math.max(0, now - previous) / 1000)
    previous = now
    if (dt) {
      simulate(dt, input())
      render(dt)
      report()
      frames++
    }
    requestAnimationFrame(tick)
  }
  advance(1 / 60)
  if (!fixed) requestAnimationFrame(tick)
}
start().catch(fail)
