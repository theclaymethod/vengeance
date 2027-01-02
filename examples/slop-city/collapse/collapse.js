// Clean-room Slop City Building Destruction controller:
// - Loads zero-import Blood collapse.wasm (<12 KiB)
// - Loads & bakes Relic Mode 2 dust.int8.bin (2,088 B) + occlusion.int8.bin (1,104 B) = 3,192 B
// - Picks a prominent hero tower ahead along the avenue, steps 120 Hz physics, and uploads GPU buffers.

import { surfaceAt, cityTileShift } from '../surface.js'

export const DUST_BYTES = 2088
export const OCCLUSION_BYTES = 1104

export async function collapseSources() {
  async function read(path) {
    const r = await fetch(new URL(path, import.meta.url))
    if (!r.ok) throw Error('Collapse asset unavailable: ' + path)
    return path.endsWith('.wgsl') ? r.text() : r.arrayBuffer()
  }
  const [wasmBytes, debrisCode, dustCode, occCode, dustPack, occPack] = await Promise.all([
    './collapse.wasm',
    './debris.wgsl',
    './dust.wgsl',
    './occlusion.wgsl',
    './dust.int8.bin',
    './occlusion.int8.bin',
  ].map(read))
  if (dustPack.byteLength !== DUST_BYTES) throw Error('Invalid dust.int8.bin size: ' + dustPack.byteLength)
  if (occPack.byteLength !== OCCLUSION_BYTES) throw Error('Invalid occlusion.int8.bin size: ' + occPack.byteLength)
  const wasmModule = await WebAssembly.compile(wasmBytes)
  if (WebAssembly.Module.imports(wasmModule).length !== 0) throw Error('collapse.wasm must have 0 imports')
  return { wasmModule, wasmBytes: wasmBytes.byteLength, debrisCode, dustCode, occCode, dustPack, occPack }
}

// Extract prominent tower candidates from replanned city mesh
export function findHeroTowers(cityMesh) {
  const f = new Float32Array(cityMesh.buffer, cityMesh.byteOffset, cityMesh.length)
  const u = new Uint32Array(cityMesh.buffer, cityMesh.byteOffset, cityMesh.length)
  const towers = []
  for (let i = 0; i < cityMesh.length; i += 8) {
    const x = f[i], y = f[i + 1], z = f[i + 2]
    const w = f[i + 3], h = f[i + 4], d = f[i + 5]
    const mat = u[i + 6], seed = u[i + 7]
    const base = y - h / 2
    if (Math.abs(x) > 10 && Math.abs(x) < 42 && h >= 22 && w >= 8 && d >= 6 && mat !== 12 && mat !== 13) {
      // Merge stacked tower sections sharing roughly the same footprint
      const existing = towers.find(t => Math.hypot(t.x - x, t.z - z) < 6)
      if (existing) {
        const top = Math.max(existing.base + existing.h, y + h / 2)
        existing.base = Math.min(existing.base, base)
        existing.h = top - existing.base
        existing.w = Math.max(existing.w, w)
        existing.d = Math.max(existing.d, d)
      } else {
        towers.push({ x, base: Math.max(0.2, base), z, w, h, d, seed: seed & 0xffffff })
      }
    }
  }
  towers.sort((a, b) => a.z - b.z)
  return towers
}

export function pickHeroTower(towers, camZ) {
  // Prefer a prominent street-facing hero tower right along the avenue curb (45..95 m ahead)
  // across the endless tiled SF city, anchored cleanly to surfaceAt(x, z).
  let best = null
  let bestScore = -Infinity
  for (const t of towers) {
    const wz = t.z + cityTileShift(t.z, camZ)
    const dz = wz - camZ
    if (dz < 36 || dz > 115) continue
    const curbDist = Math.max(0, Math.abs(t.x) - t.w * 0.5)
    const idealDist = Math.abs(dz - 64)
    const score = t.h * 1.65 - curbDist * 2.8 - idealDist * 0.45
    if (score > bestScore) {
      bestScore = score
      best = { ...t, z: wz, base: Math.max(0.2, t.base) + surfaceAt(t.x, wz) }
    }
  }
  if (best) return best
  const fallback = towers[0] || {
    x: -21.6, base: 0.2, z: -403.8, w: 16.0, h: 32.5, d: 7.5, seed: 42,
  }
  const wz = fallback.z + cityTileShift(fallback.z, camZ)
  return { ...fallback, z: wz, base: Math.max(0.2, fallback.base) + surfaceAt(fallback.x, wz) }
}

export class CollapseSim {
  constructor(wasmModule) {
    this.inst = new WebAssembly.Instance(wasmModule).exports
    this.ptr = this.inst.memory.grow(1) * 65536
    this.buf = new Float32Array(this.inst.memory.buffer, this.ptr, 4768)
    this.active = false
    this.tower = null
    // Pre-allocated GPU staging arrays (zero per-frame GC)
    this.uniforms = new Float32Array(16)
    this.slabData = new Float32Array(17 * 12)     // 16 slabs + 1 central elevator core (3 vec4f each)
    this.voronoiData = new Float32Array(96 * 12)  // 96 dual-face Voronoi cladding panels (3 vec4f each)
    this.splinterData = new Float32Array(160 * 8) // 160 rebar + glass splinters (2 vec4f each)
    this.slabCount = 0
  }

  trigger(tower, seed = 42) {
    this.tower = tower
    this.active = true
    const floors = this.inst.init_collapse(
      this.ptr, 4768,
      tower.x, tower.base, tower.z,
      tower.w, tower.h, tower.d,
      (seed ^ tower.seed) >>> 0,
    )
    this.slabCount = Math.max(0, Math.min(16, floors)) + 1 // +1 for elevator core
    this.pack()
  }

  reset() {
    this.active = false
    this.tower = null
    this.slabCount = 0
    this.uniforms.fill(0)
  }

  step(dt) {
    if (!this.active) return
    this.inst.step_collapse(this.ptr, 4768, Math.min(0.05, Math.max(0.001, dt)))
    this.pack()
  }

  pack() {
    const b = this.buf
    const u = this.uniforms
    u[0] = b[0]; u[1] = b[1]; u[2] = b[2]; u[3] = this.active ? 1 : 0
    u[4] = b[3] * 0.5; u[5] = b[4]; u[6] = b[5] * 0.5; u[7] = b[7]
    u[8] = b[9]; u[9] = b[10]; u[10] = b[11]; u[11] = b[12]
    u[12] = b[18]; u[13] = b[19]; u[14] = b[20]; u[15] = b[21]

    // Scale 1: 16 tilting floor slabs + central elevator core
    const floors = Math.min(16, Math.round(b[6]))
    const sd = this.slabData
    for (let i = 0; i < floors; i++) {
      const s = 32 + i * 16
      const d = i * 12
      sd[d + 0] = b[s + 0]; sd[d + 1] = b[s + 1]; sd[d + 2] = b[s + 2]; sd[d + 3] = b[s + 12]
      sd[d + 4] = b[s + 6]; sd[d + 5] = b[s + 7]; sd[d + 6] = b[s + 8]; sd[d + 7] = b[s + 13]
      sd[d + 8] = b[s + 14]; sd[d + 9] = 0.42; sd[d + 10] = b[s + 15]; sd[d + 11] = 0.0
    }
    // Central elevator core
    const cd = floors * 12
    const coreH = b[18]
    sd[cd + 0] = b[0]; sd[cd + 1] = b[1] + coreH * 0.5; sd[cd + 2] = b[2]; sd[cd + 3] = 0.0
    sd[cd + 4] = b[20]; sd[cd + 5] = 0.0; sd[cd + 6] = -b[19]; sd[cd + 7] = b[12]
    sd[cd + 8] = Math.max(2.6, b[3] * 0.22); sd[cd + 9] = coreH * 0.5; sd[cd + 10] = Math.max(2.6, b[5] * 0.22); sd[cd + 11] = 1.0
    this.slabCount = floors + 1

    // Scale 2: 96 dual-face Voronoi cladding panels
    const vd = this.voronoiData
    for (let p = 0; p < 96; p++) {
      const s = 288 + p * 16
      const d = p * 12
      vd[d + 0] = b[s + 0]; vd[d + 1] = b[s + 1]; vd[d + 2] = b[s + 2]; vd[d + 3] = b[s + 15]
      vd[d + 4] = b[s + 6]; vd[d + 5] = b[s + 7]; vd[d + 6] = b[s + 8]; vd[d + 7] = b[s + 14]
      vd[d + 8] = b[s + 12]; vd[d + 9] = b[s + 13]; vd[d + 10] = 0.36; vd[d + 11] = 0.0
    }

    // Scale 3: 160 rebar & glass splinters
    const sp = this.splinterData
    for (let k = 0; k < 160; k++) {
      const s = 1824 + k * 12
      const d = k * 8
      sp[d + 0] = b[s + 0]; sp[d + 1] = b[s + 1]; sp[d + 2] = b[s + 2]; sp[d + 3] = b[s + 11] > 0.5 ? b[s + 9] : 0.0
      sp[d + 4] = b[s + 6]; sp[d + 5] = b[s + 7]; sp[d + 6] = b[s + 8]; sp[d + 7] = b[s + 10]
    }
  }

  talusSlice() {
    return this.buf.subarray(3744, 4768)
  }
}

// Create GPU resources, bake both Mode 2 INT8 LUTs once, and return draw hooks for gpu.js
export function createCollapseGPU(device, sources, module, camera, streetView, group, tex, upload, lightFormat, mainSamples = 4) {
  const U = GPUBufferUsage, T = GPUTextureUsage, q = device.queue

  // 1) Bake 2,088 B Mode 2 dust scattering LUT (32x16x64 rgba16float)
  const dustLut = device.createTexture({
    size: [32, 16, 64], format: 'rgba16float', dimension: '3d',
    usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
  })
  const dustWeights = upload(Float32Array.from(new Uint8Array(sources.dustPack), x => (x - 128) / 160), U.UNIFORM)
  const bakeDust = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: sources.dustCode }), entryPoint: 'bakeDustLut' },
  })

  // 2) Bake 1,104 B Mode 2 canyon occlusion LUT (16x16x32 rgba16float)
  const occLut = device.createTexture({
    size: [16, 16, 32], format: 'rgba16float', dimension: '3d',
    usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
  })
  const occWeights = upload(Float32Array.from(new Uint8Array(sources.occPack), x => (x - 128) / 160), U.UNIFORM)
  const bakeOcc = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: sources.occCode }), entryPoint: 'bakeOcclusionLut' },
  })

  // Dispatch both Mode 2 bakes in a single startup command buffer (<0.15 ms total)
  const initEnc = device.createCommandEncoder()
  const cpass = initEnc.beginComputePass()
  cpass.setPipeline(bakeDust)
  cpass.setBindGroup(0, group(bakeDust, { 0: { buffer: dustWeights }, 1: dustLut.createView() }))
  cpass.dispatchWorkgroups(8, 4, 16)
  cpass.setPipeline(bakeOcc)
  cpass.setBindGroup(0, group(bakeOcc, { 0: { buffer: occWeights }, 1: occLut.createView() }))
  cpass.dispatchWorkgroups(4, 4, 8)
  cpass.end()
  q.submit([initEnc.finish()])
  dustWeights.destroy()
  occWeights.destroy()

  // Seeded 64^3 3D fbm noise for billowing pyroclastic dust
  const dustNoise = device.createTexture({
    size: [64, 64, 64], format: 'r8unorm', dimension: '3d',
    usage: T.TEXTURE_BINDING | T.COPY_DST,
  })
  let seed = 9187
  const noiseBytes = new Uint8Array(64 * 64 * 64)
  for (let i = 0; i < noiseBytes.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    noiseBytes[i] = seed >>> 24
  }
  q.writeTexture({ texture: dustNoise }, noiseBytes, { bytesPerRow: 64, rowsPerImage: 64 }, [64, 64, 64])
  const dustWrap = device.createSampler({
    minFilter: 'linear', magFilter: 'linear',
    addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat',
  })
  const linear = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })

  const uniformBuf = device.createBuffer({ size: 64, usage: U.UNIFORM | U.COPY_DST })
  const slabBuf = device.createBuffer({ size: 17 * 48, usage: U.VERTEX | U.COPY_DST })
  const voronoiBuf = device.createBuffer({ size: 96 * 48, usage: U.VERTEX | U.COPY_DST })
  const splinterBuf = device.createBuffer({ size: 160 * 32, usage: U.VERTEX | U.COPY_DST })
  const talusBuf = device.createBuffer({ size: 1024 * 4, usage: U.STORAGE | U.COPY_DST })

  const instLayout = (stride, ...formats) => {
    let offset = 0
    const attributes = formats.map((format, i) => {
      const a = { shaderLocation: i, format, offset }
      offset += 16
      return a
    })
    return { arrayStride: stride, stepMode: 'instance', attributes }
  }

  const debrisPipe = (entryPoint, buffers, samples) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint, buffers },
      fragment: samples ? { module, entryPoint: 'collapseDebrisFrag', targets: [{ format: lightFormat }] } : undefined,
      depthStencil: { format: 'depth32float', depthCompare: 'less-equal', depthWriteEnabled: true },
      multisample: { count: samples || 1 },
    })

  // Pipelines per pass: 0=main(4x MSAA desktop / 1x mobile), 1=wet mirror(1x), 2=shadow(depth-only 1x)
  const passPipes = [mainSamples, 1, 0].map(samples => ({
    slab: debrisPipe('collapseSlab', [instLayout(48, 'float32x4', 'float32x4', 'float32x4')], samples),
    voronoi: debrisPipe('collapseVoronoi', [instLayout(48, 'float32x4', 'float32x4', 'float32x4')], samples),
    splinter: debrisPipe('collapseSplinter', [instLayout(32, 'float32x4', 'float32x4')], samples),
    talus: debrisPipe('collapseTalus', [], samples),
  }))

  // Quarter-res dust raymarch + 4-tap tent composite pipelines
  const dustMarchPipe = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'sky' },
    fragment: { module, entryPoint: 'dustMarch', targets: [{ format: lightFormat }] },
  })
  const dustOverPipe = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'sky' },
    fragment: {
      module,
      entryPoint: 'dustOver',
      targets: [{
        format: lightFormat,
        blend: {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          alpha: { srcFactor: 'zero', dstFactor: 'one' },
        },
      }],
    },
  })

  const occView = occLut.createView()
  const dustLutView = dustLut.createView()
  const dustNoiseView = dustNoise.createView()
  const cUniform = { buffer: uniformBuf }
  const talusRes = { buffer: talusBuf }

  // Bind groups for debris passes (created per pass camera uniform)
  function makePassGroups(passId, camUniform) {
    const p = passPipes[passId]
    const cam = { buffer: camUniform }
    if (passId === 2) {
      return {
        slab: group(p.slab, { 0: cam, 46: cUniform }),
        voronoi: group(p.voronoi, { 0: cam }),
        splinter: group(p.splinter, { 0: cam }),
        talus: group(p.talus, { 0: cam, 46: cUniform, 48: talusRes }),
      }
    }
    const shared = { 0: cam, 3: linear, 26: streetView, 46: cUniform, 47: occView }
    return {
      slab: group(p.slab, shared),
      voronoi: group(p.voronoi, shared),
      splinter: group(p.splinter, shared),
      talus: group(p.talus, { ...shared, 48: talusRes }),
    }
  }

  let dustTarget, dustMarchGroup, dustOverGroup, prevDepth
  function drawDust(encoder, depthTex, frameTex) {
    if (depthTex !== prevDepth) {
      dustTarget?.destroy()
      dustTarget = tex([Math.ceil(depthTex.width / 4), Math.ceil(depthTex.height / 4)], lightFormat)
      dustMarchGroup = group(dustMarchPipe, {
        0: camera,
        3: linear,
        23: depthTex.createView(),
        46: cUniform,
        49: dustLutView,
        51: dustNoiseView,
        52: dustWrap,
      })
      dustOverGroup = group(dustOverPipe, {
        0: camera,
        3: linear,
        46: cUniform,
        50: dustTarget.createView(),
      })
      prevDepth = depthTex
    }
    const p1 = encoder.beginRenderPass({ colorAttachments: [{ view: dustTarget.createView(), loadOp: 'clear', storeOp: 'store' }] })
    p1.setPipeline(dustMarchPipe)
    p1.setBindGroup(0, dustMarchGroup)
    p1.draw(3)
    p1.end()

    const p2 = encoder.beginRenderPass({ colorAttachments: [{ view: frameTex.createView(), loadOp: 'load', storeOp: 'store' }] })
    p2.setPipeline(dustOverPipe)
    p2.setBindGroup(0, dustOverGroup)
    p2.draw(3)
    p2.end()
  }

  function uploadSim(sim) {
    q.writeBuffer(uniformBuf, 0, sim.uniforms)
    if (!sim.active) return
    q.writeBuffer(slabBuf, 0, sim.slabData, 0, sim.slabCount * 12)
    q.writeBuffer(voronoiBuf, 0, sim.voronoiData)
    q.writeBuffer(splinterBuf, 0, sim.splinterData)
    q.writeBuffer(talusBuf, 0, sim.talusSlice())
  }

  function drawDebris(pass, passId, groups, sim) {
    if (!sim.active) return
    const p = passPipes[passId]
    // 1) Tilting floor slabs + central elevator core
    if (sim.slabCount > 0) {
      pass.setPipeline(p.slab)
      pass.setBindGroup(0, groups.slab)
      pass.setVertexBuffer(0, slabBuf)
      pass.draw(36, sim.slabCount)
    }
    // 2) Dual-face Voronoi cladding panels (84 verts per 7-sided prism)
    pass.setPipeline(p.voronoi)
    pass.setBindGroup(0, groups.voronoi)
    pass.setVertexBuffer(0, voronoiBuf)
    pass.draw(84, 96)
    // 3) Steel rebar & glass splinters (12 verts per elongated shard)
    pass.setPipeline(p.splinter)
    pass.setBindGroup(0, groups.splinter)
    pass.setVertexBuffer(0, splinterBuf)
    pass.draw(12, 160)
    // 4) Local 32x32 rubble talus heightmap (31x31 quads = 5766 verts)
    pass.setPipeline(p.talus)
    pass.setBindGroup(0, groups.talus)
    pass.draw(31 * 31 * 6)
  }

  return {
    uniformBuf,
    occView,
    makePassGroups,
    uploadSim,
    drawDebris,
    drawDust,
  }
}
