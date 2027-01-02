import { camera, sector, viewFloats } from './track.js'

export const shaders = ['field', 'lighting', 'material', 'craft', 'finish']

async function load(name) {
  const r = await fetch(name)
  if (!r.ok) throw Error(name + ' ' + r.status)
  return r
}
function unpack(buf) {
  const view = new DataView(buf),
    out = []
  let offset = 0
  for (const length of [320, 20, 400, 20, 80, 4, 40, 40, 40, 40, 40]) {
    const scale = view.getFloat32(offset, true)
    offset += 4
    for (let j = 0; j < length; j++) out.push(scale * view.getInt8(offset++))
  }
  return new Float32Array(out)
}
export async function renderer(canvas, referencePass = null) {
  const gpu = navigator.gpu
  const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw Error('WebGPU required')
  const timing = adapter.features.has('timestamp-query')
  const bgra =
    gpu.getPreferredCanvasFormat() === 'bgra8unorm' && adapter.features.has('bgra8unorm-storage')
  const format = bgra ? 'bgra8unorm' : 'rgba8unorm'
  // The default 128 MiB binding cannot hold a full-resolution surface above UHD.
  const { maxBufferSize, maxStorageBufferBindingSize, maxTextureDimension2D } = adapter.limits
  const device = await adapter.requestDevice({
    requiredLimits: { maxBufferSize, maxStorageBufferBindingSize, maxTextureDimension2D },
    requiredFeatures: [
      ...(timing ? ['timestamp-query'] : []),
      ...(bgra ? ['bgra8unorm-storage'] : []),
    ],
  })
  const context = canvas.getContext('webgpu')
  const U = GPUBufferUsage,
    T = GPUTextureUsage
  context.configure({ device, format, usage: T.STORAGE_BINDING | T.RENDER_ATTACHMENT | T.COPY_SRC })
  const buffer = (size, usage) => device.createBuffer({ size, usage })
  const uniform = (size) => buffer(size, U.UNIFORM | U.COPY_DST)
  const lighting = load('lighting.bin').then(r => r.arrayBuffer())
  const params = uniform(viewFloats * 4),
    weights = uniform(261 * 16)
  const files = typeof PACKED === 'undefined' ? shaders : ['scene']
  const [weightsFile, ...source] = await Promise.all([
    lighting, ...files.map(async name => (await load(name + '.wgsl')).text()),
  ])
  const module = device.createShaderModule({
    code: source
      .join('\n')
      .replace('texture_storage_2d<rgba8unorm', 'texture_storage_2d<' + format),
  })
  const info = await module.getCompilationInfo()
  if (info.messages.length)
    throw Error(info.messages.map((m) => m.lineNum + ' ' + m.message).join('\n'))
  const q = new URLSearchParams(location.search)
  const mobile = !referencePass && !q.has('studio') && !q.has('cinema') && (innerWidth <= 768 || matchMedia('(pointer: coarse)').matches)
  const names = ['trace', 'light', 'shade', 'finish']
  const mobileConsts = {
    light: { AIR_STEPS: 16 },
    shade: { AIR_STEPS: 16 },
    finish: { SHIP_STEPS: 28, RIVAL_STEPS: 16, MOTION_TAPS: 3, BLOOM_TAPS: 2 },
  }
  const pipes = await Promise.all(
    names.map((entryPoint) =>
      device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module, entryPoint, constants: mobile ? mobileConsts[entryPoint] : undefined },
      }),
    ),
  )
  device.queue.writeBuffer(weights, 0, unpack(weightsFile))
  const reference = referencePass && (await referencePass(device, params))
  const query = timing && device.createQuerySet({ type: 'timestamp', count: 8 })
  const resolved = timing && buffer(256, U.QUERY_RESOLVE | U.COPY_SRC)
  const read = timing && buffer(64, U.COPY_DST | U.MAP_READ)
  const samples = []
  let busy = false,
    width,
    height,
    resources,
    groups
  let previous
  function resetHistory() {
    previous = undefined
  }
  function resize(w, h) {
    if (w === width && h === height) return
    resetHistory()
    width = canvas.width = w
    height = canvas.height = h
    for (const i of [1, 2, 4]) resources?.[i].destroy()
    resources = [
      params,
      buffer(w * h * 16, U.STORAGE),
      buffer(32 * (reference ? w * h : Math.ceil(w / 6) * Math.ceil(h / 6)), U.STORAGE),
      weights,
      buffer(w * h * 8, U.STORAGE),
    ]
    groups = [
      [0, 1],
      [0, 1, 2, 3],
      [0, 1, 2, 4],
    ].map(bind)
  }
  function bind(indices, i) {
    return device.createBindGroup({
      layout: pipes[i].getBindGroupLayout(0),
      entries: indices.map((binding) => {
        const item = resources[binding]
        return {
          binding,
          resource:
            binding === 5
              ? context.getCurrentTexture().createView()
              : { buffer: item },
        }
      }),
    })
  }
  function draw(state, measure = false) {
    const { time, travel, seed, rear, shutterAngle } = state
    const stage = Math.floor(travel / sector)
    const dt = previous ? time - previous.time : 0
    // Use the simulation interval, including fixed-step film renders. Never
    // stretch a shutter across a seek, a lens switch or a wormhole.
    const valid = shutterAngle > 0 && dt > 0 && dt <= .1 &&
      previous.shutterAngle === shutterAngle && previous.seed === seed &&
      previous.rear === rear && previous.stage === stage &&
      travel >= previous.travel && travel - previous.travel <= 130 * dt + .001
    const view = camera(width, height, state, valid ? previous : undefined)
    state.shutterHistoryValid = valid
    state.shutterSeconds = valid ? dt * shutterAngle / 360 : 0
    previous = { view, time, travel, seed, rear, stage, shutterAngle }
    device.queue.writeBuffer(params, 0, view)
    const encoder = device.createCommandEncoder()
    const timer = measure && timing && !busy
    const lighting = state.gi
    for (let i = 0; i < 4; i++) {
      if (i === 1 && !state.gi) continue
      const pass = encoder.beginComputePass(
        timer
          ? {
              timestampWrites: {
                querySet: query,
                beginningOfPassWriteIndex: 2 * i,
                endOfPassWriteIndex: 2 * i + 1,
              },
            }
          : {},
      )
      if (i === 1 && state.gi === 2) {
        reference(pass, resources[1], resources[2], width, height)
        pass.end()
        continue
      }
      pass.setPipeline(pipes[i])
      pass.setBindGroup(0, i === 3 ? bind([0, 1, 4, 5], 3) : groups[i])
      const stride = i === 1 ? 48 : 8
      pass.dispatchWorkgroups(Math.ceil(width / stride), Math.ceil(height / stride))
      pass.end()
    }
    if (timer) {
      encoder.resolveQuerySet(query, 0, 8, resolved, 0)
      encoder.copyBufferToBuffer(resolved, 0, read, 0, 64)
    }
    device.queue.submit([encoder.finish()])
    if (timer) {
      busy = true
      read.mapAsync(GPUMapMode.READ).then(() => {
        const q = new BigUint64Array(read.getMappedRange())
        samples.push(
          [Number(q[7] - q[0]), ...names.map((_, i) =>
            i === 1 && !lighting ? 0 : Number(q[i * 2 + 1] - q[i * 2]))].map(
            (x) => x / 1e6,
          ),
        )
        read.unmap()
        busy = false
      })
    }
  }
  return { device, resize, draw, resetHistory, samples, info: adapter.info }
}
