import { relief, shopSigns } from './materials.js'
import { build, dot } from './worlds.js'
import { decode, lens } from './networks.js'

const U = GPUBufferUsage,
  T = GPUTextureUsage
const axes = [
  [
    [0, 0, -1],
    [0, 1, 0],
    [1, 0, 0],
  ],
  [
    [0, 0, 1],
    [0, 1, 0],
    [-1, 0, 0],
  ],
  [
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
  [
    [1, 0, 0],
    [0, 0, 1],
    [0, -1, 0],
  ],
  [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  [
    [-1, 0, 0],
    [0, 1, 0],
    [0, 0, -1],
  ],
]
const meshLayout = {
  arrayStride: 40,
  attributes: [0, 1, 2, 3].map((i) => ({
    shaderLocation: i,
    offset: 12 * i,
    format: i === 3 ? 'float32' : 'float32x3',
  })),
}
export async function engine(canvas, mode, onLost) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter || adapter.info.isFallbackAdapter) throw Error('WebGPU required')
  const timed = mode !== 'game' && adapter.features.has('timestamp-query')
  const device = await adapter.requestDevice({
    requiredFeatures: timed ? ['timestamp-query'] : [],
  })
  const { queue } = device,
    ctx = canvas.getContext('webgpu')
  let lost = false
  device.onuncapturederror = (e) => console.error(e.error.message)
  device.lost.then((info) => {
    lost = true
    onLost?.(info.message || 'WebGPU device lost. Reload to resume.')
  })
  const format = navigator.gpu.getPreferredCanvasFormat()
  if (!ctx) throw Error('WebGPU required')
  ctx.configure({
    device,
    format,
    alphaMode: 'opaque',
    usage: T.RENDER_ATTACHMENT | T.COPY_SRC,
  })
  let bytes = 0
  function buffer(size, usage) {
    bytes += size
    return device.createBuffer({ size, usage })
  }
  function tex(size, format, usage, dimension = '2d') {
    bytes += size.reduce((a, b) => a * b) * (format === 'rgba16float' ? 8 : 4)
    return device.createTexture({ size, format, usage, dimension })
  }
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
  const baking = mode === 'bake'
  const faceSize = 2048
  let path = baking || mode === 'dual' ? 'dual' : 'neural'
  const repeat = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  })
  function material(w, h, data) {
    const t = tex([w, h], 'rgba8unorm', T.TEXTURE_BINDING | T.COPY_DST)
    queue.writeTexture({ texture: t }, data, { bytesPerRow: 4 * w }, [w, h])
    return t.createView()
  }
  const stone = material(1024, 1024, relief(1024))
  const signs = shopSigns()
  const glyphs = material(signs.width, signs.height, signs.data)
  const module = device.createShaderModule({
    code: (await (await fetch('scene.wgsl')).text()) + lens,
  })
  const info = await module.getCompilationInfo()
  if (info.messages.some((m) => m.type === 'error'))
    throw Error(info.messages.map((m) => m.lineNum + ' ' + m.message).join('\n'))
  const group = (pipeline, resources) =>
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: Object.entries(resources).map(([binding, resource]) => ({
        binding: Number(binding),
        resource: resource instanceof GPUBuffer ? { buffer: resource } : resource,
      })),
    })
  const comp = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: decode }), entryPoint: 'main' },
  })
  const isMobile = mode === 'game' && (innerWidth <= 768 || matchMedia('(pointer: coarse)').matches)
  const mix = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' }
  function pipeline(v, f, blend = false, constants = undefined) {
    return device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: v, buffers: v === 'vertex' ? [meshLayout] : [] },
      fragment: {
        module,
        entryPoint: f,
        constants,
        targets: [{ format, blend: blend ? { color: mix, alpha: mix } : undefined }],
      },
      depthStencil:
        f === 'finish' || f === 'bloom'
          ? undefined
          : {
              format: 'depth32float',
              depthWriteEnabled: f === 'surface' || f === 'forest',
              depthCompare: 'less-equal',
            },
    })
  }
  const [sky, scene, portal, motes, downsample, composite, forest] = await Promise.all([
    pipeline('fullscreen', 'sky'),
    pipeline('vertex', 'surface'),
    pipeline('fullscreen', 'portal', true, isMobile ? { FIT_STEPS: 7 } : undefined),
    pipeline('sprite', 'mote', true),
    pipeline('fullscreen', 'bloom'),
    pipeline('fullscreen', 'finish', false, isMobile ? { AO_TAPS: 3, HAZE_TAPS: 4 } : undefined),
    pipeline('vertex', 'forest'),
  ])
  const meshes = [0, 1, 2, 3].map(build)
  async function load(name) {
    return Promise.all(
      meshes.map(async (_, i) => {
        const res = await fetch('assets/' + name + i + '.bin')
        if (!res.ok) throw Error('Missing ' + res.url)
        return res.arrayBuffer()
      }),
    )
  }
  const lights = await load('light'),
    fields = mode === 'bake' ? [] : await load('lens')
  const gridSize = 768,
    headerSize = 19 * 16
  const fieldSize = headerSize + gridSize * gridSize * 4
  if (
    fields.some((f) => f.byteLength !== fieldSize) ||
    lights.some((l) => l.byteLength !== 3156)
  )
    throw Error('Neural weights do not match the current model. Rebuild with fit.py.')
  let resident = -1
  const geometry = meshes.map(({ data: m }) => {
    const mesh = buffer(m.byteLength, U.VERTEX | U.COPY_DST)
    queue.writeBuffer(mesh, 0, m)
    return mesh
  })
  function slot() {
    const weights = buffer(lights[0].byteLength, U.STORAGE | U.COPY_DST)
    const volume = tex([12, 4, 16], 'rgba16float', T.STORAGE_BINDING | T.TEXTURE_BINDING, '3d')
    const bindings = group(comp, [weights, volume.createView()])
    let current = -1
    return {
      get mesh() {
        return geometry[current]
      },
      volume: volume.createView(),
      get count() {
        return meshes[current].solid
      },
      set(id) {
        if (current === id) return
        current = id

        const start = performance.now()
        queue.writeBuffer(weights, 0, lights[id])
        const event = { id, start }
        queue.onSubmittedWorkDone().then(() => (event.upload = performance.now() - start))
        const enc = device.createCommandEncoder(),
          p = enc.beginComputePass()
        p.setPipeline(comp)
        p.setBindGroup(0, bindings)
        p.dispatchWorkgroups(3, 1, 4)
        p.end()
        queue.submit([enc.finish()])
        queue.onSubmittedWorkDone().then(() => (event.decode = performance.now() - start))
        return event
      },
    }
  }
  function view(slot, face, cube) {
    const camera = buffer(128, U.UNIFORM | U.COPY_DST)
    const sets = [
      group(sky, [camera]),
      group(scene, { 0: camera, 1: slot.volume, 2: sampler, 5: stone, 6: repeat, 7: glyphs }),
      group(motes, [camera]),
      group(forest, { 0: camera, 5: stone, 6: repeat }),
    ]
    return {
      camera,
      sets,
      target:
        face === undefined
          ? null
          : cube.createView({ dimension: '2d', baseArrayLayer: face, arrayLayerCount: 1 }),
    }
  }
  // Two reusable light volumes. A crossing swaps roles without uploading or
  // decoding anything. The next preview reuses the retired slot.
  const slots = [slot(), slot()]
  const views = slots.map((light) => view(light))
  const field = buffer(headerSize, U.UNIFORM | U.COPY_DST)
  const features = tex([gridSize, gridSize], 'rgba8unorm', T.TEXTURE_BINDING | T.COPY_DST)
  function selectPath(name) {
    if (name !== 'dual' && name !== 'neural') throw Error('Unknown render path')
    path = name
  }
  function stageField(id) {
    if (resident === id) return
    queue.writeBuffer(field, 0, fields[id], 0, headerSize)
    queue.writeTexture(
      { texture: features },
      fields[id],
      { offset: headerSize, bytesPerRow: 4 * gridSize },
      [gridSize, gridSize],
    )
    resident = id
  }
  function target(width, height, views, preview) {
    const textures = []
    function attachment(format, w = width, h = height) {
      const texture = tex([w, h], format, T.RENDER_ATTACHMENT | T.TEXTURE_BINDING)
      textures.push(texture)
      return texture.createView()
    }
    const color = attachment(format)
    const light = attachment(format, Math.max(1, width >> 2), Math.max(1, height >> 2))
    const depth = attachment('depth32float')
    // The throat needs both graded images. Geometry and bloom still share targets.
    const entrance = preview && attachment(format)
    const local = preview && attachment(format)
    for (const view of views) {
      view.finish = group(composite, {
        0: view.camera, 2: sampler, 5: stone, 6: repeat,
        8: color, 9: light, 10: depth,
      })
      if (preview) view.portal = group(portal, {
        0: view.camera, 2: sampler, 3: field, 4: entrance, 8: local, 11: features.createView(),
      })
    }
    return {
      width, height, color, light, depth, entrance, local,
      down: group(downsample, { 2: sampler, 8: color }),
      free() {
        for (const t of textures) {
          bytes -= t.width * t.height * 4
          t.destroy()
        }
      },
    }
  }
  const queries = timed ? device.createQuerySet({ type: 'timestamp', count: 2 }) : null
  const resolve = timed ? buffer(256, U.QUERY_RESOLVE | U.COPY_SRC) : null
  const times = [],
    swaps = []
  let screen, cube, faces
  if (baking) {
    cube = tex([faceSize, faceSize, 6], format, T.RENDER_ATTACHMENT | T.COPY_SRC)
    faces = axes.map((_, j) => view(slots[1], j, cube))
    screen = target(faceSize, faceSize, faces, false)
  }
  let destinationDraws = 0,
    meshDraws = 0,
    draws = 0
  const cameraData = new Float32Array(32)
  function warm(id) {
    const event = slots[id % 2].set(id)
    if (!event) return
    swaps.push(event)
    event.cpu = performance.now() - event.start
    queue.onSubmittedWorkDone().then(() => (event.ready = performance.now() - event.start))
  }
  function render(s, measure = false) {
    const { world, time, eye, basis, zoom, state, fx } = s
    const next = fx[3]
    const active = baking ? 0 : world % 2
    const main = slots[active],
      primary = views[active]
    const other = slots[next % 2],
      preview = views[next % 2]
    const [radius, distance] = fx
    const forward = dot([-eye[0], 2.27 - eye[1], state[2] - eye[2]], basis[2])
    const visible =
      !baking && radius > 0 && (distance < radius + 1.25 || forward > -1.12 * radius)
    const throat = visible && distance < radius + 1.25
    // Overscan both live images equally so bent rays can leave the viewport.
    const t = throat ? Math.max(0, (distance - radius) / 1.25) : 1
    const scale = 0.64 + 0.36 * t * t * (3 - 2 * t)
    const live = path === 'dual' ? 1 : fx[2]
    if (baking) {
      slots[1].set(next)
    } else {
      warm(world)
    }
    if (visible) {
      warm(next)
      if (live < 1) stageField(next)
    }
    const enc = device.createCommandEncoder()
    if (!baking && (screen?.width !== canvas.width || screen.height !== canvas.height)) {
      screen?.free()
      screen = target(canvas.width, canvas.height, views, true)
    }
    destinationDraws = meshDraws = draws = 0
    const swapView = baking ? null : ctx.getCurrentTexture().createView()
    function draw(slot, view, eye, basis, zoom, id, state, fx, first, last) {
      const [right, up, forward] = basis
      const face = !!view.target
      cameraData.set(eye, 0)
      cameraData[3] = time
      cameraData.set(right, 4)
      cameraData[7] = face ? 1 : canvas.width / canvas.height
      cameraData.set(up, 8)
      cameraData[11] = face ? zoom : zoom * scale
      cameraData.set(forward, 12)
      cameraData[15] = id
      cameraData.set(state, 16)
      cameraData.set(fx, 20)
      cameraData[24] = s.lantern ?? 0
      cameraData[25] = s.approachSpeed ?? 0
      cameraData[26] = scale
      // Use the same decision as the loadOp, even at a float32 boundary.
      cameraData[27] = Number(throat)
      cameraData[28] = s.marble ?? 0
      cameraData[29] = 0
      cameraData[30] = 0
      cameraData[31] = 0
      queue.writeBuffer(view.camera, 0, cameraData)
      const pass = enc.beginRenderPass({
        colorAttachments: [
          {
            view: screen.color,
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
        depthStencilAttachment: {
          view: screen.depth,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
        timestampWrites:
          measure && timed && first
            ? {
                querySet: queries,
                beginningOfPassWriteIndex: 0,
              }
            : undefined,
      })
      function batch(pipe, j, n, count = 1, startVertex = 0) {
        pass.setPipeline(pipe)
        pass.setBindGroup(0, view.sets[j])
        draws++
        if (!last) {
          destinationDraws++
          if (pipe === scene || pipe === forest) meshDraws++
        }
        pass.draw(n, count, startVertex)
      }
      batch(sky, 0, 3)
      pass.setVertexBuffer(0, slot.mesh)
      batch(scene, 1, slot.count)
      // Keep alpha rejection out of the opaque pipeline for early depth testing.
      const trees = meshes[id].data.length / 10 - slot.count
      if (trees) batch(forest, 3, trees, 1, slot.count)
      batch(motes, 2, 6, isMobile ? (id < 2 ? 400 : 200) : (id < 2 ? 2400 : 830))
      pass.end()
      function post(pipe, set, attachment, end) {
        const p = enc.beginRenderPass({
          colorAttachments: [{ view: attachment, loadOp: 'clear', storeOp: 'store' }],
          timestampWrites:
            measure && timed && end ? { querySet: queries, endOfPassWriteIndex: 1 } : undefined,
        })
        p.setPipeline(pipe)
        p.setBindGroup(0, set)
        draws++
        p.draw(3)
        p.end()
        if (!last) destinationDraws++
      }
      post(downsample, screen.down, screen.light, false)
      post(
        composite,
        view.finish,
        view.target ?? (last ? (throat ? screen.local : swapView) : screen.entrance),
        last && !visible,
      )
    }
    const renderEntrance = visible && live > 0
    const destState = [...(s.destinationLit ?? [0, 0]), 7, 0]
    if (baking) {
      faces.forEach((face, i) =>
        draw(slots[1], face, [0, 2.27, -4.8], axes[i], 1, next, destState, fx, i === 0, false),
      )
    } else if (renderEntrance) {
      draw(other, preview, s.destinationEye, basis, zoom, next, destState, fx, true, false)
    }
    if (!baking) draw(
      main,
      primary,
      eye,
      basis,
      zoom,
      world,
      state,
      [radius, distance, live, next],
      !renderEntrance,
      true,
    )
    if (visible) {
      const pass = enc.beginRenderPass({
        colorAttachments: [
          { view: swapView, loadOp: throat ? 'clear' : 'load', storeOp: 'store' },
        ],
        depthStencilAttachment: { view: screen.depth, depthReadOnly: true },
        timestampWrites:
          measure && timed ? { querySet: queries, endOfPassWriteIndex: 1 } : undefined,
      })
      pass.setPipeline(portal)
      pass.setBindGroup(0, primary.portal)
      pass.draw(3)
      draws++
      pass.end()
    }
    let read
    if (measure && timed) {
      enc.resolveQuerySet(queries, 0, 2, resolve, 0)
      read = device.createBuffer({ size: 16, usage: U.COPY_DST | U.MAP_READ })
      enc.copyBufferToBuffer(resolve, 0, read, 0, 16)
    }
    queue.submit([enc.finish()])
    if (read)
      times.push(
        read.mapAsync(GPUMapMode.READ).then(() => {
          const [a, b] = new BigUint64Array(read.getMappedRange())
          const ms = Number(b - a) / 1e6
          read.destroy()
          return ms
        }),
      )
  }
  async function exportCube() {
    const size = faceSize ** 2 * 24
    const dest = device.createBuffer({ size, usage: U.MAP_READ | U.COPY_DST })
    const enc = device.createCommandEncoder()
    enc.copyTextureToBuffer(
      { texture: cube },
      { buffer: dest, bytesPerRow: faceSize * 4, rowsPerImage: faceSize },
      [faceSize, faceSize, 6],
    )
    queue.submit([enc.finish()])
    await dest.mapAsync(GPUMapMode.READ)
    const data = new Uint8Array(dest.getMappedRange()).slice()
    dest.destroy()
    if (format === 'bgra8unorm')
      for (let j = 0; j < data.length; j += 4) {
        const r = data[j + 2]
        data[j + 2] = data[j]
        data[j] = r
      }
    return data
  }
  return {
    render,
    selectPath,
    get path() {
      return path
    },
    get destinationDraws() {
      return destinationDraws
    },
    get destinationMeshDraws() {
      return meshDraws
    },
    get draws() {
      return draws
    },
    get weightsKiB() {
      return (lights[0].byteLength * slots.length + fieldSize) / 1024
    },
    exportCube,
    swaps,
    times,
    queue,
    timed,
    info: adapter.info,
    get lost() {
      return lost
    },
    get kib() {
      return (bytes + canvas.width * canvas.height * 4) / 1024
    },
  }
}
