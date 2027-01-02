// Clean-room Slop City Building Destruction controller:
// - Loads zero-import Blood collapse.wasm (<12 KiB)
// - Loads & bakes Relic Mode 2 dust.int8.bin (2,088 B) + occlusion.int8.bin (1,104 B) = 3,192 B
// - Steps 120 Hz physics, seats the standing block on the floors failing under it, and uploads GPU buffers.
// - plume.wgsl holds the geometry and the dust. drive.wgsl lights both with the street's own lamps and shadows.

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
    './plume.wgsl',
    './dust.wgsl',
    './occlusion.wgsl',
    './dust.int8.bin',
    './occlusion.int8.bin',
  ].map(read))
  if (dustPack.byteLength !== DUST_BYTES) throw Error('Invalid dust.int8.bin size: ' + dustPack.byteLength)
  if (occPack.byteLength !== OCCLUSION_BYTES) throw Error('Invalid occlusion.int8.bin size: ' + occPack.byteLength)
  const wasmModule = await WebAssembly.compile(wasmBytes)
  if (WebAssembly.Module.imports(wasmModule).length !== 0) throw Error('collapse.wasm must have 0 imports')
  // Both LUTs bake once at startup, so the f32 path serves every device and the f16 one is cut away.
  const portable = (code) => code.replace(/\/\/ @f16-begin[\s\S]*?\/\/ @f16-end/g, '')
  return {
    wasmModule, wasmBytes: wasmBytes.byteLength, debrisCode,
    dustCode: portable(dustCode), occCode: portable(occCode), dustPack, occPack,
  }
}

// Two lots for a staged tower. Across the park nothing stands between the driving camera and the corner
// lot, so the tower sits on the golden section with its roof in frame. `start` is where that drive begins.
// The sunken plaza lies beside the wingsuit's line into the avenue.
export const HERO_LOT = { x: 20, z: 18, w: 14, h: 32.4, d: 13, mat: 52, look: 0x80000121, seed: 221, start: -44 }
export const CANYON_LOT = { x: 20.5, z: -410, w: 14, h: 36, d: 13, mat: 52, look: 0x80000121, seed: 221 }

// The street's shadow map is the first square depth target the renderer makes. Keep a handle on it
// so the debris can stand in the same shadows as the street.
let sunShadow
export function shareSunShadow(device) {
  const create = device.createTexture
  device.createTexture = (spec) => {
    const texture = create.call(device, spec)
    const [width, height] = spec.size
    if (spec.format === 'depth32float' && width === height && width >= 512) {
      sunShadow = texture
      delete device.createTexture
    }
    return texture
  }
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
        towers.push({ x, base: Math.max(0.2, base), z, w, h, d, seed: seed & 0xffffff, mat, look: seed })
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
    x: -21.6, base: 0.2, z: -403.8, w: 16.0, h: 32.5, d: 7.5, seed: 42, mat: 50, look: 42,
  }
  const wz = fallback.z + cityTileShift(fallback.z, camZ)
  return { ...fallback, z: wz, base: Math.max(0.2, fallback.base) + surfaceAt(fallback.x, wz) }
}

const STOREYS = 16
const STOREY_FLOATS = 40
const SLAB_DEPTH = 0.62
const ARC_LIFE = 0.18

export class CollapseSim {
  constructor(wasmModule) {
    this.inst = new WebAssembly.Instance(wasmModule).exports
    this.ptr = this.inst.memory.grow(1) * 65536
    this.buf = new Float32Array(this.inst.memory.buffer, this.ptr, 4768)
    this.active = this.armed = false
    this.tower = null
    // Pre-allocated GPU staging arrays (zero per-frame GC)
    this.uniforms = new Float32Array(40)
    this.codes = new Uint32Array(this.uniforms.buffer)
    this.slabData = new Float32Array((STOREYS + 3) * 12) // floors, roof, elevator core and penthouse
    this.storeyData = new Float32Array(STOREYS * STOREY_FLOATS)
    this.voronoiData = new Float32Array(96 * 12)  // 96 dual-face Voronoi cladding panels (3 vec4f each)
    this.splinterData = new Float32Array(160 * 8) // 160 rebar + glass splinters (2 vec4f each)
    // Floor and roof poses as drawn: x, y, z, pitch, yaw, roll
    this.pose = Array.from({ length: STOREYS + 1 }, () => new Float32Array(6))
    this.drop = new Float32Array(STOREYS + 1)
    this.yielded = new Float32Array(STOREYS)
    this.broken = new Float32Array(STOREYS)
    this.shift = new Float32Array(STOREYS * 3)
    this.slabCount = this.floors = 0
  }

  // Stand the tower in the street, whole and lit, before any charge fires.
  arm(tower, camZ) {
    const z = tower.z + cityTileShift(tower.z, camZ)
    this.start({ ...tower, z, base: 0.2 + surfaceAt(tower.x, z) }, tower.seed)
    this.armed = true
  }

  trigger(tower, seed = 42) {
    if (this.armed) {
      this.armed = false
      return
    }
    this.start(tower, seed)
  }

  start(tower, seed) {
    this.tower = tower
    this.active = true
    this.floors = Math.max(1, Math.min(STOREYS, this.inst.init_collapse(
      this.ptr, 4768,
      tower.x, tower.base, tower.z,
      tower.w, tower.h, tower.d,
      (seed ^ tower.seed) >>> 0,
    )))
    this.storey = tower.h / this.floors
    for (let i = 0; i <= this.floors; i++) this.pose[i].set([tower.x, tower.base + i * this.storey, tower.z, 0, 0, 0])
    this.drop.fill(0)
    this.yielded.fill(-1)
    this.broken.fill(-1)
    this.storeyData.fill(0)
    this.pack()
  }

  reset() {
    this.active = this.armed = false
    this.tower = null
    this.slabCount = this.floors = 0
    this.uniforms.fill(0)
  }

  step(dt) {
    if (!this.active || this.armed) return
    const h = Math.min(0.05, Math.max(0.001, dt))
    this.inst.step_collapse(this.ptr, 4768, h)
    this.settle(h)
    this.pack()
  }

  // The solver lets every floor fall once its own columns go. What is drawn obeys one more rule: nothing
  // hangs in the air. Floors that still have their walls ride down as one block on the storey failing under
  // them, and a storey only breaks when the block above has crushed it.
  settle(h) {
    const b = this.buf, t = b[7], n = this.floors, rise = this.storey
    const ease = 1 - Math.exp(-7 * h)
    for (let i = 0; i <= n; i++) {
      const s = 32 + i * 16
      const roof = i === n
      const at = this.pose[i]
      const before = at[1]
      if (!roof && this.yielded[i] < 0 && b[s + 12] >= 1) {
        this.yielded[i] = t
        this.storeyData.set(at.subarray(0, 3), i * STOREY_FLOATS + 32)
        this.storeyData.set(this.pose[i + 1].subarray(0, 3), i * STOREY_FLOATS + 36)
      }
      const loose = roof ? this.broken[n - 1] >= 0 : this.broken[i] >= 0
      let x = this.tower.x, z = this.tower.z, pitch = 0, roll = 0
      let y = roof ? at[1] + (loose ? (this.drop[n] - 18 * h) * h : 0) : Math.max(this.tower.base, b[s + 1] - rise * 0.5)
      if (i) {
        const under = this.pose[i - 1]
        y = Math.max(under[1] + SLAB_DEPTH, Math.min(y, under[1] + rise))
        // A standing block leans as one. A crushed floor keeps the solver's own tumble.
        pitch = under[3]
        roll = under[5]
        x = under[0] - Math.sin(roll) * (y - under[1])
        z = under[2] + Math.sin(pitch) * (y - under[1])
      }
      if (!roof && (loose || !i || this.broken[i - 1] >= 0)) {
        const lean = loose ? 0.34 : 0.13
        pitch = Math.max(-lean, Math.min(lean, b[s + 6]))
        roll = Math.max(-lean, Math.min(lean, b[s + 8]))
        if (loose) {
          x = b[s]
          z = b[s + 2]
        }
      }
      at[0] += (x - at[0]) * ease
      at[1] = Math.min(at[1], y)
      at[2] += (z - at[2]) * ease
      at[3] += (pitch - at[3]) * ease
      at[5] += (roll - at[5]) * ease
      this.drop[i] = (at[1] - before) / h
    }
    for (let i = 0; i < n; i++) {
      if (this.broken[i] >= 0 || this.yielded[i] < 0) continue
      const gap = (this.pose[i + 1][1] - this.pose[i][1]) / rise
      const last = i === n - 1 && t - this.yielded[i] > 0.6 && this.drop[i] > -1.5 && this.broken[Math.max(0, i - 1)] >= 0
      if (gap > 0.76 && !last) continue
      this.broken[i] = t
      const d = this.storeyData, o = i * STOREY_FLOATS, low = this.pose[i], high = this.pose[i + 1]
      d.set(low.subarray(0, 3), o + 16)
      d.set(high.subarray(0, 3), o + 20)
      for (let k = 3; k < 6; k++) d[o + 21 + k] = (low[k] + high[k]) * 0.5
      d[o + 28] = b[32 + i * 16 + 3] * 0.35
      d[o + 29] = this.drop[i + 1] * 0.45
      d[o + 30] = b[32 + i * 16 + 5] * 0.35
    }
  }

  pack() {
    const b = this.buf, u = this.uniforms, n = this.floors, t = b[7]
    const { tower, pose, storey, yielded, broken } = this
    u[0] = b[0]; u[1] = b[1]; u[2] = b[2]; u[3] = 1
    u[4] = b[3] * 0.5; u[5] = b[4]; u[6] = b[5] * 0.5; u[7] = t
    // The solver's surge outruns a real one. Slow it so the front rolls up the street in view.
    u[8] = Math.min(4 + b[9] * 0.95, 5 + 64 * (1 - Math.exp(-0.27 * Math.max(0, t - 0.35)))); u[9] = Math.max(7, b[10] * 0.92); u[10] = t ? b[11] : 0; u[11] = b[12]
    u[12] = b[18]; u[13] = b[19]; u[14] = b[20]; u[15] = b[21]
    u[16] = n; u[17] = storey; u[18] = pose[n][1]; u[19] = 0
    this.codes[20] = tower.mat >= 50 && tower.mat <= 55 ? tower.mat : 50
    this.codes[21] = tower.look >>> 0

    const sd = this.slabData, st = this.storeyData
    const hw = b[3] * 0.5, hd = b[5] * 0.5
    const age = (since) => (since < 0 ? -1 : t - since)
    for (let i = 0; i < n; i++) {
      const s = 32 + i * 16, d = i * 12, o = i * STOREY_FLOATS
      const low = pose[i], high = pose[i + 1]
      sd.set(low.subarray(0, 3), d)
      sd[d + 1] -= 0.3
      sd[d + 3] = broken[i] >= 0 ? b[s + 12] : 0
      sd.set(low.subarray(3, 6), d + 4)
      sd[d + 7] = b[s + 13]
      sd[d + 8] = hw - 0.4; sd[d + 9] = 0.28; sd[d + 10] = hd - 0.4; sd[d + 11] = 0
      st.set(low.subarray(0, 3), o)
      st.set(high.subarray(0, 3), o + 4)
      st.set(low.subarray(3, 6), o + 8)
      st.set(high.subarray(3, 6), o + 12)
      st[o + 3] = age(broken[i]); st[o + 7] = age(yielded[i])
      st[o + 11] = hw; st[o + 15] = hd
    }
    const box = (slot, [x, y, z, pitch, yaw, roll], lift, w, h, d, kind, state = 0) => {
      const o = slot * 12
      sd[o] = x - Math.sin(roll) * lift; sd[o + 1] = y + lift; sd[o + 2] = z + Math.sin(pitch) * lift; sd[o + 3] = state
      sd[o + 4] = pitch; sd[o + 5] = yaw; sd[o + 6] = roll; sd[o + 7] = 0
      sd[o + 8] = w; sd[o + 9] = h; sd[o + 10] = d; sd[o + 11] = kind
    }
    const roof = pose[n]
    box(n, roof, 0, hw - 0.36, 0.3, hd - 0.36, 0, broken[n - 1] >= 0 ? 1 : 0)
    // The core stays inside the walls until they are gone, then stands a moment longer as a stump.
    const shaft = Math.max(2, Math.min(b[18], roof[1] - b[1] + 1)) * 0.5
    box(n + 1, [b[0], b[1], b[2], b[20] * 0.7, 0, -b[19] * 0.7], shaft, Math.max(1.6, b[3] * 0.15), shaft, Math.max(1.6, b[5] * 0.15), 1)
    box(n + 2, roof, 1.7, hw * 0.34, 1.7, hd * 0.3, 1)
    this.slabCount = n + 3
    this.packFlashes(t)
    this.packLoose()
  }

  // Up to four arcs light the street at once, newest first.
  packFlashes(t) {
    const u = this.uniforms
    u.fill(0, 24, 40)
    let slot = 0
    for (let i = this.floors - 1; i >= 0 && slot < 4; i--) {
      const since = t - Math.max(this.yielded[i], this.broken[i])
      if (this.yielded[i] < 0 || since > ARC_LIFE) continue
      const at = this.pose[i], o = 24 + slot++ * 4
      const strike = Math.abs(Math.sin((Math.floor(since * 60) + i * 7) * 12.9898) * 43758.5453) % 1
      u[o] = at[0] - Math.sign(at[0]) * (u[4] + 0.8)
      u[o + 1] = at[1] + this.storey * 0.5
      u[o + 2] = at[2] - u[6] - 0.8
      u[o + 3] = (1 - (since / ARC_LIFE) ** 2) * (0.5 + 0.9 * strike) * 2.4
    }
  }

  // The solver releases loose pieces from where it has the floor. Move each one to where the floor is drawn,
  // then drape the ones on the ground over the hill.
  packLoose() {
    const b = this.buf, base = b[1], rise = this.storey
    const datum = surfaceAt(b[0], b[2])
    const { pose, shift } = this
    const place = (out, d, s, floor) => {
      const k = Math.min(floor, this.floors - 1) * 3
      const y = b[s + 1] - base
      const x = b[s] + shift[k]
      const z = b[s + 2] + shift[k + 2]
      const low = Math.max(0, 1 - Math.max(0, y) / 9)
      out[d] = x
      out[d + 1] = base + y * shift[k + 1] + (surfaceAt(x, z) - datum) * low
      out[d + 2] = z
    }
    for (let i = 0; i < this.floors; i++) {
      if (this.yielded[i] !== b[7]) continue
      const s = 32 + i * 16
      shift[i * 3] = pose[i][0] - b[s]
      shift[i * 3 + 1] = Math.min(1, (pose[i][1] + rise * 0.5 - base) / Math.max(1, b[s + 1] - base))
      shift[i * 3 + 2] = pose[i][2] - b[s + 2]
    }
    const vd = this.voronoiData
    for (let p = 0; p < 96; p++) {
      const s = 288 + p * 16, d = p * 12
      vd[d + 3] = b[s + 15]
      if (b[s + 15] < 0.5) continue
      place(vd, d, s, (p / 6) | 0)
      vd[d + 4] = b[s + 6]; vd[d + 5] = b[s + 7]; vd[d + 6] = b[s + 8]; vd[d + 7] = b[s + 14]
      vd[d + 8] = b[s + 12] * 0.72; vd[d + 9] = b[s + 13] * 0.72; vd[d + 10] = 0.3; vd[d + 11] = 0
    }
    const sp = this.splinterData
    for (let k = 0; k < 160; k++) {
      const s = 1824 + k * 12, d = k * 8
      sp[d + 3] = b[s + 11] > 0.5 ? b[s + 9] : 0
      if (!sp[d + 3]) continue
      place(sp, d, s, (k / 10) | 0)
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

  // 64^3 Worley billow + curl volume for the plume and for fracture grain
  const billows = device.createTexture({
    size: [64, 64, 64], format: 'rgba8snorm', dimension: '3d',
    usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
  })
  const bakeBillows = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'bakeBillows' } })
  const noiseEnc = device.createCommandEncoder()
  const noisePass = noiseEnc.beginComputePass()
  noisePass.setPipeline(bakeBillows)
  noisePass.setBindGroup(0, group(bakeBillows, { 54: billows.createView() }))
  noisePass.dispatchWorkgroups(16, 16, 16)
  noisePass.end()
  q.submit([noiseEnc.finish()])
  const dustWrap = device.createSampler({
    minFilter: 'linear', magFilter: 'linear',
    addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat',
  })
  const linear = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
  const compare = device.createSampler({ compare: 'less-equal', minFilter: 'linear', magFilter: 'linear' })
  const shadowView = sunShadow.createView()

  const uniformBuf = device.createBuffer({ size: 160, usage: U.UNIFORM | U.COPY_DST })
  const slabBuf = device.createBuffer({ size: (STOREYS + 3) * 48, usage: U.VERTEX | U.COPY_DST })
  const voronoiBuf = device.createBuffer({ size: 96 * 48, usage: U.VERTEX | U.COPY_DST })
  const splinterBuf = device.createBuffer({ size: 160 * 32, usage: U.VERTEX | U.COPY_DST })
  const storeyBuf = device.createBuffer({ size: STOREYS * STOREY_FLOATS * 4, usage: U.STORAGE | U.COPY_DST })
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

  const debrisPipe = (entryPoint, buffers, samples, fragment = 'collapseDebrisFrag') =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint, buffers },
      fragment: samples ? { module, entryPoint: fragment, targets: [{ format: lightFormat }] } : undefined,
      depthStencil: { format: 'depth32float', depthCompare: 'less-equal', depthWriteEnabled: true },
      multisample: { count: samples || 1 },
    })

  // Pipelines per pass: 0=main(4x MSAA desktop / 1x mobile), 1=wet mirror(1x), 2=shadow(depth-only 1x)
  const passPipes = [mainSamples, 1, 0].map(samples => ({
    slab: debrisPipe('collapseSlab', [instLayout(48, 'float32x4', 'float32x4', 'float32x4')], samples),
    voronoi: debrisPipe('collapseVoronoi', [instLayout(48, 'float32x4', 'float32x4', 'float32x4')], samples),
    splinter: debrisPipe('collapseSplinter', [instLayout(32, 'float32x4', 'float32x4')], samples),
    talus: debrisPipe('collapseTalus', [], samples),
    shell: debrisPipe('collapseShell', [], samples, 'collapseShellFrag'),
    column: debrisPipe('collapseColumn', [], samples),
  }))
  // Squibs cover what is behind them and arcs only add, so both share one premultiplied blend.
  const burstPipe = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'collapseBurst' },
    fragment: {
      module,
      entryPoint: 'collapseBurstFrag',
      targets: [{
        format: lightFormat,
        blend: {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          alpha: { srcFactor: 'zero', dstFactor: 'one' },
        },
      }],
    },
    depthStencil: { format: 'depth32float', depthCompare: 'less-equal', depthWriteEnabled: false },
    multisample: { count: mainSamples },
  })

  // Half-res dust raymarch + depth-aware composite. One sample per pixel means the mobile tier.
  const stepScale = mainSamples === 1 ? 0.55 : 1
  const dustMarchPipe = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module, entryPoint: 'sky' },
    fragment: { module, entryPoint: 'dustMarch', constants: { stepScale }, targets: [{ format: lightFormat }] },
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
  const billowView = billows.createView()
  const cUniform = { buffer: uniformBuf }
  const talusRes = { buffer: talusBuf }
  const storeyRes = { buffer: storeyBuf }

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
        shell: group(p.shell, { 0: cam, 46: cUniform, 53: storeyRes }),
        column: group(p.column, { 0: cam, 46: cUniform, 53: storeyRes }),
      }
    }
    const lit = { 0: cam, 3: linear, 4: shadowView, 5: compare, 26: streetView, 46: cUniform, 51: billowView, 52: dustWrap }
    const shared = { ...lit, 47: occView }
    return {
      slab: group(p.slab, shared),
      voronoi: group(p.voronoi, shared),
      splinter: group(p.splinter, shared),
      talus: group(p.talus, { ...shared, 48: talusRes }),
      shell: group(p.shell, { ...shared, 53: storeyRes }),
      column: group(p.column, { ...shared, 53: storeyRes }),
      burst: passId ? null : group(burstPipe, { ...lit, 53: storeyRes }),
    }
  }

  let dustTarget, dustMarchGroup, dustOverGroup, prevDepth
  let dusty = false
  function drawDust(encoder, depthTex, frameTex) {
    if (!dusty) return
    if (depthTex !== prevDepth) {
      dustTarget?.destroy()
      dustTarget = tex([Math.ceil(depthTex.width / 2), Math.ceil(depthTex.height / 2)], lightFormat)
      dustMarchGroup = group(dustMarchPipe, {
        0: camera,
        3: linear,
        4: shadowView,
        5: compare,
        23: depthTex.createView(),
        26: streetView,
        46: cUniform,
        49: dustLutView,
        51: billowView,
        52: dustWrap,
      })
      dustOverGroup = group(dustOverPipe, {
        0: camera,
        3: linear,
        23: depthTex.createView(),
        50: dustTarget.createView(),
      })
      prevDepth = depthTex
    }
    const p1 = encoder.beginRenderPass({ label: 'dust march', colorAttachments: [{ view: dustTarget.createView(), loadOp: 'clear', storeOp: 'store' }] })
    p1.setPipeline(dustMarchPipe)
    p1.setBindGroup(0, dustMarchGroup)
    p1.draw(3)
    p1.end()

    const p2 = encoder.beginRenderPass({ label: 'dust over', colorAttachments: [{ view: frameTex.createView(), loadOp: 'load', storeOp: 'store' }] })
    p2.setPipeline(dustOverPipe)
    p2.setBindGroup(0, dustOverGroup)
    p2.draw(3)
    p2.end()
  }

  function uploadSim(sim) {
    q.writeBuffer(uniformBuf, 0, sim.uniforms)
    dusty = sim.active && sim.uniforms[10] > 0.01
    if (!sim.active) return
    q.writeBuffer(storeyBuf, 0, sim.storeyData)
    q.writeBuffer(slabBuf, 0, sim.slabData, 0, sim.slabCount * 12)
    q.writeBuffer(voronoiBuf, 0, sim.voronoiData)
    q.writeBuffer(splinterBuf, 0, sim.splinterData)
    q.writeBuffer(talusBuf, 0, sim.talusSlice())
  }

  function drawDebris(pass, passId, groups, sim) {
    if (!sim.active) return
    const p = passPipes[passId]
    // 0) Standing facade and the perimeter steel behind it
    pass.setPipeline(p.shell)
    pass.setBindGroup(0, groups.shell)
    pass.draw(36, 80 * sim.floors)
    pass.setPipeline(p.column)
    pass.setBindGroup(0, groups.column)
    pass.draw(36, 20 * sim.floors)
    if (sim.armed) {
      pass.setPipeline(p.slab)
      pass.setBindGroup(0, groups.slab)
      pass.setVertexBuffer(0, slabBuf)
      pass.draw(36, sim.slabCount)
      return
    }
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
    // 5) Squibs and arcs, blended over everything solid
    if (groups.burst) {
      pass.setPipeline(burstPipe)
      pass.setBindGroup(0, groups.burst)
      pass.draw(6, 64 * sim.floors)
    }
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
