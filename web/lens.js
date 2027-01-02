// Razor-thin WebGPU API shim for Blood 0.0.30 cinematic optics (`web/optics.wasm`).
// Zero optics math, zero LUT synthesis, zero `.cube` parsing, zero preset tables in JS.
import { shaderSource } from './gpu.js'

let wasmPromise = null
const loadOpticsWasm = () => (wasmPromise ??= fetch(new URL('./optics.wasm', import.meta.url))
  .then((r) => { if (!r.ok) throw new Error(`Missing optics.wasm (${r.status})`); return r.arrayBuffer() })
  .then((b) => WebAssembly.instantiate(b, {}))
  .then(({ instance }) => { instance.exports.__wasm_call_ctors?.(); return instance.exports }))

function withWasmBytes(wasm, str, fn) {
  const bytes = new TextEncoder().encode(str), ptr = wasm.blood_alloc(bytes.length || 1, 16) >>> 0
  try { new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes); return fn(ptr, bytes.length) }
  finally { wasm.blood_free(ptr, bytes.length || 1) }
}

export async function createCinematicPost(device, format, initial = {}, options = {}) {
  const wasm = await loadOpticsWasm()
  const canF16 = device.features.has('shader-f16'), useF16 = canF16 && !options.forceF32
  const prefix = useF16
    ? 'enable f16;\nalias H = f16;\nalias H2 = vec2<f16>;\nalias H3 = vec3<f16>;\nalias H4 = vec4<f16>;\n'
    : 'alias H = f32;\nalias H2 = vec2<f32>;\nalias H3 = vec3<f32>;\nalias H4 = vec4<f32>;\n'
  const module = device.createShaderModule({ label: `relic-post-${useF16 ? 'f16' : 'f32'}`, code: prefix + await shaderSource(new URL('./post.wgsl', import.meta.url)) })
  const errs = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error')
  if (errs.length) throw new Error(errs.map((m) => `post.wgsl:${m.lineNum} ${m.message}`).join('\n'))

  const downPipe = await device.createComputePipelineAsync({ label: 'relic-bloom-4mip', layout: 'auto', compute: { module, entryPoint: 'bloom_downsample_4mip' } })
  const finalPipe = await device.createRenderPipelineAsync({ label: 'relic-final', layout: 'auto', vertex: { module, entryPoint: 'fullscreen' }, fragment: { module, entryPoint: 'cinematic_final', targets: [{ format }] } })
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge', addressModeW: 'clamp-to-edge' })
  const uniformBuf = device.createBuffer({ label: 'relic-post-u', size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  const uniformPtr = wasm.blood_alloc(128, 16) >>> 0

  const cfg = typeof initial === 'string' ? { scene: initial } : initial || {}
  let sceneId = Math.max(0, cfg.scene ? withWasmBytes(wasm, cfg.scene, (p, n) => wasm.optics_resolve_scene(p, n)) : 0)
  let mode = cfg.mode ?? (cfg.alt ? 1 : 0), lutTex = null, lutView = null, lutSize = cfg.lutSize ?? 17, lutVram = 0
  let width = 0, height = 0, sceneTex = null, sceneView = null, mips = [], mipViews = []
  const cache = new WeakMap()

  function uploadLut(size, byteLen, ptr) {
    lutTex?.destroy(); lutSize = size; lutVram = wasm.optics_lut_vram_bytes(size) >>> 0
    lutTex = device.createTexture({ dimension: '3d', size: [size, size, size], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })
    const stride = wasm.optics_lut_row_stride(size) >>> 0
    device.queue.writeTexture({ texture: lutTex }, new Uint8Array(wasm.memory.buffer, ptr, byteLen), { bytesPerRow: stride, rowsPerImage: size }, [size, size, size])
    lutView = lutTex.createView(); if (sceneTex) cache.delete(sceneTex)
  }

  function setLUT(stockOrCube, size = lutSize) {
    if (typeof stockOrCube === 'number') {
      const len = wasm.optics_lut_byte_len(size) >>> 0, ptr = wasm.blood_alloc(len, 16) >>> 0
      try { if (!wasm.optics_build_stock_lut_f16(stockOrCube >>> 0, size >>> 0, ptr, len)) throw new Error('LUT synthesis failed'); uploadLut(size, len, ptr) }
      finally { wasm.blood_free(ptr, len) }
      return
    }
    const id = typeof stockOrCube === 'string' ? withWasmBytes(wasm, stockOrCube, (p, n) => wasm.optics_resolve_stock(p, n)) : -1
    if (id >= 0) return setLUT(id, size)
    withWasmBytes(wasm, String(stockOrCube), (cp, cn) => {
      const n = wasm.optics_cube_lut_size(cp, cn) >>> 0
      if (!n) throw new Error('Invalid .cube 3D LUT')
      const len = wasm.optics_lut_byte_len(n) >>> 0, ptr = wasm.blood_alloc(len, 16) >>> 0
      try { if (!wasm.optics_parse_cube_lut_f16(cp, cn, ptr, len)) throw new Error('Failed to parse .cube LUT'); uploadLut(n, len, ptr) }
      finally { wasm.blood_free(ptr, len) }
    })
  }

  setLUT(cfg.cube ?? cfg.stock ?? (wasm.optics_scene_stock(sceneId, mode) >>> 0), lutSize)

  function resize(w, h) {
    w = Math.max(1, w | 0); h = Math.max(1, h | 0)
    if (sceneTex && width === w && height === h) return
    width = w; height = h; sceneTex?.destroy(); for (const m of mips) m.destroy()
    sceneTex = device.createTexture({ size: [w, h], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })
    sceneView = sceneTex.createView(); mips = []; let mw = w, mh = h
    for (let i = 0; i < 4; i++) {
      mw = Math.max(1, (mw + 1) >> 1); mh = Math.max(1, (mh + 1) >> 1)
      mips.push(device.createTexture({ size: [mw, mh], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING }))
    }
    mipViews = mips.map((m) => m.createView())
  }

  function groups(src) {
    let e = cache.get(src)
    if (e && e.lutView === lutView && e.mip0 === mipViews[0]) return e
    const sv = src === sceneTex ? sceneView : src.createView()
    const base = [{ binding: 0, resource: { buffer: uniformBuf } }, { binding: 1, resource: sv }, { binding: 2, resource: sampler }, ...mipViews.map((v, i) => ({ binding: i + 3, resource: v }))]
    e = { down: device.createBindGroup({ layout: downPipe.getBindGroupLayout(0), entries: base }), final: device.createBindGroup({ layout: finalPipe.getBindGroupLayout(0), entries: [...base, { binding: 7, resource: lutView }] }), lutView, mip0: mipViews[0] }
    cache.set(src, e); return e
  }

  function encode(encoder, outputView, opts = {}) {
    const src = opts.sceneTexture || sceneTex
    if (!src) throw new Error('Call resize() or pass sceneTexture')
    if (src.width !== width || src.height !== height) resize(src.width, src.height)
    wasm.optics_pack_scene_uniforms(sceneId, mode, src.width, src.height, opts.time ?? 0, opts.inputIsDisplay ? 1 : 0, lutSize, uniformPtr, 32)
    device.queue.writeBuffer(uniformBuf, 0, new Uint8Array(wasm.memory.buffer, uniformPtr, 128))
    const g = groups(src)
    if (wasm.optics_scene_needs_bloom(sceneId, mode)) {
      const cp = encoder.beginComputePass(opts.computeTimestampWrites ? { timestampWrites: opts.computeTimestampWrites } : {})
      cp.setPipeline(downPipe); cp.setBindGroup(0, g.down); cp.dispatchWorkgroups((mips[0].width + 7) >> 3, (mips[0].height + 7) >> 3, 1); cp.end()
    }
    const rp = encoder.beginRenderPass({ colorAttachments: [{ view: outputView, loadOp: 'clear', storeOp: 'store' }], ...(opts.renderTimestampWrites ? { timestampWrites: opts.renderTimestampWrites } : {}) })
    rp.setPipeline(finalPipe); rp.setBindGroup(0, g.final); rp.draw(3); rp.end()
  }

  function destroy() {
    sceneTex?.destroy(); for (const m of mips) m.destroy(); lutTex?.destroy(); uniformBuf.destroy()
    wasm.blood_free(uniformPtr, 128); sceneTex = null; mips = []; lutTex = null
  }

  return {
    resize, setLUT, encode, destroy,
    setScene(name, nextMode = 0) {
      const id = withWasmBytes(wasm, name, (p, n) => wasm.optics_resolve_scene(p, n))
      if (id >= 0) { sceneId = id; mode = nextMode; setLUT(wasm.optics_scene_stock(sceneId, mode) >>> 0, lutSize) }
    },
    get target() { return sceneView }, get sceneTexture() { return sceneTex },
    get capabilities() { return { f16: useF16, deviceSupportsF16: canF16, lutSize, lutVramBytes: lutVram, sceneId, mode } },
  }
}

export function installCinematicLook(sceneId) {
  const look = (new URLSearchParams(location.search).get('look') || 'default').toLowerCase()
  const state = { sceneId, look, active: look !== 'raw', ready: false, post: null }
  globalThis.__relicCinematic = state
  if (look === 'raw' || !globalThis.GPUCanvasContext || GPUCanvasContext.prototype.__relicHooked) return state
  const mode = look === 'alt' ? 1 : look === 'a' ? 2 : look === 'b' ? 3 : 0
  const ctxs = new Map(), origCfg = GPUCanvasContext.prototype.configure, origTex = GPUCanvasContext.prototype.getCurrentTexture, origSub = GPUQueue.prototype.submit
  GPUCanvasContext.prototype.__relicHooked = true

  GPUCanvasContext.prototype.configure = function (cfg) {
    origCfg.call(this, cfg)
    const prev = ctxs.get(this)
    if (prev && prev.device === cfg.device && prev.format === cfg.format) return
    const rec = { ctx: this, device: cfg.device, format: cfg.format, post: null, off: null, pending: false, queued: false }
    ctxs.set(this, rec)
    createCinematicPost(cfg.device, cfg.format, { scene: sceneId, mode }).then((p) => { rec.post = p; state.post = p; state.ready = true })
  }
  GPUCanvasContext.prototype.getCurrentTexture = function () {
    const r = ctxs.get(this)
    if (!r?.post || !this.canvas.width || !this.canvas.height) return origTex.call(this)
    if (!r.off || r.off.width !== this.canvas.width || r.off.height !== this.canvas.height) {
      r.off?.destroy()
      r.off = r.device.createTexture({ size: [this.canvas.width, this.canvas.height], format: r.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST })
    }
    r.pending = true; return r.off
  }
  GPUQueue.prototype.submit = function (cmds) {
    origSub.call(this, cmds)
    for (const r of ctxs.values()) if (r.device.queue === this && r.pending && !r.queued && r.post && r.off) {
      r.queued = true
      queueMicrotask(() => {
        r.queued = false; if (!r.pending) return; r.pending = false
        const enc = r.device.createCommandEncoder()
        r.post.encode(enc, origTex.call(r.ctx).createView(), { sceneTexture: r.off, time: performance.now() / 1000, inputIsDisplay: true })
        origSub.call(this, [enc.finish()])
      })
    }
  }
  return state
}
