// Composable Poimandres-grade Cinematic Optics & Post-Processing Engine for Relic.
// Single-pass 4-mip Karis-weighted compute bloom + fused shader-f16/f32 final pass.

import { shaderSource } from './gpu.js'
import { buildStockLUT, createLUTTexture, parseCubeLUT, STOCK_IDS } from './luts.js'

const UNIFORM_BYTES = 128 // 8 x vec4f

export const DEFAULT_PRESET = Object.freeze({
  lens: {
    focalLengthMm: 35,
    fStop: 2.0,
    anamorphicSqueeze: 1.0,
    format: 'spherical',
  },
  stock: 'agx',
  lutSize: 17,
  lutFormat: 'rgba16float',
  bloom: {
    intensity: 0.28,
    threshold: 0.92,
    knee: 0.45,
    radius: 1.0,
  },
  flare: {
    streaks: 0.0,
    ghosts: 0.08,
    starburst: 0.06,
    tint: [0.78, 0.88, 1.0],
  },
  halation: {
    intensity: 0.14,
    threshold: 0.85,
    tint: [1.0, 0.24, 0.06],
  },
  ca: {
    strength: 0.0015,
  },
  vignette: {
    strength: 0.30,
    softness: 0.72,
  },
  tonemap: {
    mode: 'agx', // 'agx' | 'aces' | 'lut'
    exposure: 0.0,
    lutIntensity: 1.0,
  },
  grain: {
    intensity: 0.032,
    size: 1.35,
    chroma: 0.30,
  },
  sharpen: {
    intensity: 0.16,
  },
})

// Poimandres-style composable effect builders.
export const Effects = Object.freeze({
  lens: (focalLengthMm = 35, fStop = 2.0, anamorphicSqueeze = 1.0) => ({
    lens: {
      focalLengthMm,
      fStop,
      anamorphicSqueeze,
      format: anamorphicSqueeze > 1.05 ? 'anamorphic' : 'spherical',
    },
  }),
  lut: (stock = 'kodak2383', { size = 17, intensity = 1.0, format = 'rgba16float' } = {}) => ({
    stock,
    lutSize: size,
    lutFormat: format,
    tonemap: { lutIntensity: intensity },
  }),
  bloom: (intensity = 0.32, threshold = 0.92, knee = 0.45, radius = 1.0) => ({
    bloom: { intensity, threshold, knee, radius },
  }),
  flare: ({ streaks = 0.22, ghosts = 0.14, starburst = 0.12, tint = [0.68, 0.84, 1.0] } = {}) => ({
    flare: { streaks, ghosts, starburst, tint },
  }),
  halation: (intensity = 0.20, threshold = 0.84, tint = [1.0, 0.24, 0.06]) => ({
    halation: { intensity, threshold, tint },
  }),
  ca: (strength = 0.002) => ({ ca: { strength } }),
  vignette: (strength = 0.32, softness = 0.70) => ({ vignette: { strength, softness } }),
  tonemap: ({ mode = 'agx', exposure = 0.0, lutIntensity = 1.0 } = {}) => ({
    tonemap: { mode, exposure, lutIntensity },
  }),
  grain: (intensity = 0.036, size = 1.4, chroma = 0.35) => ({
    grain: { intensity, size, chroma },
  }),
  sharpen: (intensity = 0.18) => ({ sharpen: { intensity } }),
})

export function composePreset(...parts) {
  const out = {
    lens: { ...DEFAULT_PRESET.lens },
    stock: DEFAULT_PRESET.stock,
    lutSize: DEFAULT_PRESET.lutSize,
    lutFormat: DEFAULT_PRESET.lutFormat,
    bloom: { ...DEFAULT_PRESET.bloom },
    flare: { ...DEFAULT_PRESET.flare, tint: [...DEFAULT_PRESET.flare.tint] },
    halation: { ...DEFAULT_PRESET.halation, tint: [...DEFAULT_PRESET.halation.tint] },
    ca: { ...DEFAULT_PRESET.ca },
    vignette: { ...DEFAULT_PRESET.vignette },
    tonemap: { ...DEFAULT_PRESET.tonemap },
    grain: { ...DEFAULT_PRESET.grain },
    sharpen: { ...DEFAULT_PRESET.sharpen },
  }
  for (const part of parts) {
    if (!part) continue
    if (part.stock !== undefined) out.stock = part.stock
    if (part.lutSize !== undefined) out.lutSize = part.lutSize
    if (part.lutFormat !== undefined) out.lutFormat = part.lutFormat
    if (part.label !== undefined) out.label = part.label
    if (part.cinematographer !== undefined) out.cinematographer = part.cinematographer
    for (const key of ['lens', 'bloom', 'flare', 'halation', 'ca', 'vignette', 'tonemap', 'grain', 'sharpen']) {
      if (part[key]) out[key] = { ...out[key], ...part[key] }
    }
  }
  return out
}

function packUniforms(buf, preset, width, height, time, inputIsDisplay, lutSize) {
  const { lens, bloom, flare, halation, ca, vignette, tonemap, grain, sharpen } = preset
  const toneMode = tonemap.mode === 'aces' ? 1 : tonemap.mode === 'lut' ? 2 : 0
  // Wider lenses have stronger physical cos^4 edge falloff; telephoto is flatter.
  const focalFactor = Math.min(2.2, Math.max(0.35, 36.0 / Math.max(lens.focalLengthMm || 35, 14)))
  const exposureGain = Math.pow(2, tonemap.exposure || 0)

  // frame
  buf[0] = width
  buf[1] = height
  buf[2] = time
  buf[3] = inputIsDisplay ? 1 : 0
  // grade
  buf[4] = exposureGain
  buf[5] = tonemap.lutIntensity ?? 1.0
  buf[6] = lutSize
  buf[7] = toneMode
  // bloom
  buf[8] = bloom.intensity ?? 0
  buf[9] = bloom.threshold ?? 0.92
  buf[10] = bloom.knee ?? 0.45
  buf[11] = bloom.radius ?? 1.0
  // optics
  buf[12] = halation.intensity ?? 0
  buf[13] = halation.threshold ?? 0.85
  buf[14] = ca.strength ?? 0
  buf[15] = Math.max(1.0, lens.anamorphicSqueeze ?? 1.0)
  // halationTintVig
  buf[16] = halation.tint?.[0] ?? 1.0
  buf[17] = halation.tint?.[1] ?? 0.24
  buf[18] = halation.tint?.[2] ?? 0.06
  buf[19] = vignette.strength ?? 0
  // flare
  buf[20] = flare.streaks ?? 0
  buf[21] = flare.ghosts ?? 0
  buf[22] = flare.starburst ?? 0
  buf[23] = vignette.softness ?? 0.72
  // flareTintSharp
  buf[24] = flare.tint?.[0] ?? 0.78
  buf[25] = flare.tint?.[1] ?? 0.88
  buf[26] = flare.tint?.[2] ?? 1.0
  buf[27] = sharpen.intensity ?? 0
  // grain
  buf[28] = grain.intensity ?? 0
  buf[29] = Math.max(1.0, (grain.size ?? 1.35) * Math.max(height / 1080, 0.75))
  buf[30] = grain.chroma ?? 0.3
  buf[31] = focalFactor
}

function makeShaderPrefix(useF16) {
  if (useF16) {
    return 'enable f16;\nalias H = f16;\nalias H2 = vec2<f16>;\nalias H3 = vec3<f16>;\nalias H4 = vec4<f16>;\n'
  }
  return 'alias H = f32;\nalias H2 = vec2<f32>;\nalias H3 = vec3<f32>;\nalias H4 = vec4<f32>;\n'
}

/**
 * Create a composable WebGPU cinematic post-processing pipeline.
 *
 * @param {GPUDevice} device
 * @param {GPUTextureFormat} format - swapchain / target texture format
 * @param {object} [initialPreset] - preset or composed effects object
 * @param {object} [options] - { forceF32?: boolean, mode?: 'fused' | 'split' }
 */
export async function createCinematicPost(device, format, initialPreset = {}, options = {}) {
  const canF16 = device.features.has('shader-f16')
  const useF16 = canF16 && !options.forceF32
  const mode = options.mode === 'split' ? 'split' : 'fused'

  const wgslUrl = new URL('./post.wgsl', import.meta.url)
  const rawSource = await shaderSource(wgslUrl)
  const module = device.createShaderModule({
    label: `relic-cinematic-post-${useF16 ? 'f16' : 'f32'}`,
    code: makeShaderPrefix(useF16) + rawSource,
  })
  const info = await module.getCompilationInfo()
  const errors = info.messages.filter((m) => m.type === 'error')
  if (errors.length) {
    throw new Error(errors.map((m) => `post.wgsl:${m.lineNum} ${m.message}`).join('\n'))
  }

  const downPipeline = await device.createComputePipelineAsync({
    label: 'relic-post-bloom-4mip',
    layout: 'auto',
    compute: { module, entryPoint: 'bloom_downsample_4mip' },
  })

  const makeRenderPipe = (entryPoint, targetFormat) =>
    device.createRenderPipelineAsync({
      label: `relic-post-${entryPoint}`,
      layout: 'auto',
      vertex: { module, entryPoint: 'fullscreen' },
      fragment: { module, entryPoint, targets: [{ format: targetFormat }] },
    })

  const finalPipeline = await makeRenderPipe('cinematic_final', format)

  let splitPipes = null
  if (mode === 'split') {
    const [pBloom, pGrade, pGrain] = await Promise.all([
      makeRenderPipe('split_bloom_flare', 'rgba16float'),
      makeRenderPipe('split_grade_lut', 'rgba16float'),
      makeRenderPipe('split_grain_rcas', format),
    ])
    splitPipes = { pBloom, pGrade, pGrain }
  }

  const sampler = device.createSampler({
    label: 'relic-post-linear',
    minFilter: 'linear',
    magFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    addressModeW: 'clamp-to-edge',
  })

  const uniformBuffer = device.createBuffer({
    label: 'relic-post-uniforms',
    size: UNIFORM_BYTES,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const uniformData = new Float32Array(UNIFORM_BYTES / 4)

  let preset = composePreset(initialPreset)
  let lutResource = null
  let lutView = null

  function resolveLUT(stockOrCube, size, lutFormat) {
    let lutObj
    if (typeof stockOrCube === 'string') {
      if (STOCK_IDS.includes(stockOrCube)) {
        lutObj = buildStockLUT(stockOrCube, size)
      } else {
        lutObj = parseCubeLUT(stockOrCube)
      }
    } else if (stockOrCube && stockOrCube.data && stockOrCube.size) {
      lutObj = stockOrCube
    } else {
      lutObj = buildStockLUT('agx', size)
    }
    return createLUTTexture(device, lutObj, { format: lutFormat })
  }

  let width = 0
  let height = 0
  let sceneTex = null
  let sceneView = null
  let mips = []
  let mipViews = []
  let splitA = null
  let splitB = null
  let splitAView = null
  let splitBView = null

  // Cache bind groups per source texture so external textures avoid per-frame reallocation.
  const bindCache = new WeakMap()

  function setLUT(stockOrCube, size = preset.lutSize, lutFormat = preset.lutFormat) {
    const next = resolveLUT(stockOrCube, size, lutFormat)
    lutResource?.texture.destroy()
    lutResource = next
    lutView = next.texture.createView()
    // Invalidate cached final bind groups since lutView changed.
    if (sceneTex) bindCache.delete(sceneTex)
    return { size: next.size, format: next.format, vramBytes: next.vramBytes }
  }

  setLUT(preset.stock, preset.lutSize, preset.lutFormat)

  function createMip(w, h, idx) {
    return device.createTexture({
      label: `relic-post-mip${idx}`,
      size: [Math.max(1, w), Math.max(1, h)],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    })
  }

  function resize(w, h) {
    w = Math.max(1, Math.floor(w))
    h = Math.max(1, Math.floor(h))
    if (sceneTex && width === w && height === h) return
    width = w
    height = h

    sceneTex?.destroy()
    for (const m of mips) m.destroy()
    splitA?.destroy()
    splitB?.destroy()

    sceneTex = device.createTexture({
      label: 'relic-post-scene',
      size: [w, h],
      format: 'rgba16float',
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_DST,
    })
    sceneView = sceneTex.createView()

    const w0 = Math.max(1, Math.ceil(w / 2))
    const h0 = Math.max(1, Math.ceil(h / 2))
    const w1 = Math.max(1, Math.ceil(w0 / 2))
    const h1 = Math.max(1, Math.ceil(h0 / 2))
    const w2 = Math.max(1, Math.ceil(w1 / 2))
    const h2 = Math.max(1, Math.ceil(h1 / 2))
    const w3 = Math.max(1, Math.ceil(w2 / 2))
    const h3 = Math.max(1, Math.ceil(h2 / 2))

    mips = [
      createMip(w0, h0, 0),
      createMip(w1, h1, 1),
      createMip(w2, h2, 2),
      createMip(w3, h3, 3),
    ]
    mipViews = mips.map((m) => m.createView())

    if (mode === 'split') {
      const mkSplit = (label) =>
        device.createTexture({
          label,
          size: [w, h],
          format: 'rgba16float',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        })
      splitA = mkSplit('relic-post-split-a')
      splitB = mkSplit('relic-post-split-b')
      splitAView = splitA.createView()
      splitBView = splitB.createView()
    }
  }

  function getGroups(srcTex) {
    let entry = bindCache.get(srcTex)
    if (entry && entry.lutView === lutView && entry.mip0 === mipViews[0]) {
      return entry
    }
    const srcView = srcTex === sceneTex ? sceneView : srcTex.createView()
    const downGroup = device.createBindGroup({
      layout: downPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: srcView },
        { binding: 2, resource: sampler },
        { binding: 3, resource: mipViews[0] },
        { binding: 4, resource: mipViews[1] },
        { binding: 5, resource: mipViews[2] },
        { binding: 6, resource: mipViews[3] },
      ],
    })
    const finalGroup = device.createBindGroup({
      layout: finalPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: srcView },
        { binding: 2, resource: sampler },
        { binding: 3, resource: mipViews[0] },
        { binding: 4, resource: mipViews[1] },
        { binding: 5, resource: mipViews[2] },
        { binding: 6, resource: mipViews[3] },
        { binding: 7, resource: lutView },
      ],
    })

    let splitGroups = null
    if (splitPipes) {
      splitGroups = {
        bloom: device.createBindGroup({
          layout: splitPipes.pBloom.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: srcView },
            { binding: 2, resource: sampler },
            { binding: 3, resource: mipViews[0] },
            { binding: 4, resource: mipViews[1] },
            { binding: 5, resource: mipViews[2] },
            { binding: 6, resource: mipViews[3] },
          ],
        }),
        grade: device.createBindGroup({
          layout: splitPipes.pGrade.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: splitAView },
            { binding: 2, resource: sampler },
            { binding: 7, resource: lutView },
          ],
        }),
        grain: device.createBindGroup({
          layout: splitPipes.pGrain.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: uniformBuffer } },
            { binding: 1, resource: splitBView },
            { binding: 2, resource: sampler },
          ],
        }),
      }
    }

    entry = { downGroup, finalGroup, splitGroups, lutView, mip0: mipViews[0] }
    bindCache.set(srcTex, entry)
    return entry
  }

  function setPreset(nextPreset) {
    const merged = composePreset(nextPreset)
    const lutChanged =
      merged.stock !== preset.stock ||
      merged.lutSize !== preset.lutSize ||
      merged.lutFormat !== preset.lutFormat
    preset = merged
    if (lutChanged) {
      setLUT(preset.stock, preset.lutSize, preset.lutFormat)
    }
  }

  function update(partial) {
    setPreset(composePreset(preset, partial))
  }

  function encode(encoder, outputView, opts = {}) {
    const srcTex = opts.sceneTexture || sceneTex
    if (!srcTex) throw new Error('Call post.resize(w, h) or pass opts.sceneTexture before encode()')
    if (srcTex.width !== width || srcTex.height !== height) {
      resize(srcTex.width, srcTex.height)
    }
    const time = opts.time ?? 0
    const inputIsDisplay = opts.inputIsDisplay ?? false

    packUniforms(uniformData, preset, srcTex.width, srcTex.height, time, inputIsDisplay, lutResource.size)
    device.queue.writeBuffer(uniformBuffer, 0, uniformData)

    const { downGroup, finalGroup, splitGroups } = getGroups(srcTex)
    const needsBloom =
      (preset.bloom.intensity ?? 0) > 0 ||
      (preset.halation.intensity ?? 0) > 0 ||
      (preset.flare.streaks ?? 0) > 0 ||
      (preset.flare.ghosts ?? 0) > 0

    // Pass 1: Single-pass 4-mip Karis compute downsampler
    if (needsBloom) {
      const cPassDesc = opts.computeTimestampWrites
        ? { label: 'relic-post-bloom-4mip', timestampWrites: opts.computeTimestampWrites }
        : { label: 'relic-post-bloom-4mip' }
      const cPass = encoder.beginComputePass(cPassDesc)
      cPass.setPipeline(downPipeline)
      cPass.setBindGroup(0, downGroup)
      const wgX = Math.ceil(mips[0].width / 8)
      const wgY = Math.ceil(mips[0].height / 8)
      cPass.dispatchWorkgroups(wgX, wgY, 1)
      cPass.end()
    }

    // Pass 2: Fused final pass (or 3-pass split mode for benchmarking)
    if (mode === 'split' && splitPipes && splitGroups) {
      const drawSplit = (pipe, group, view, tsWrites) => {
        const desc = {
          colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }],
        }
        if (tsWrites) desc.timestampWrites = tsWrites
        const p = encoder.beginRenderPass(desc)
        p.setPipeline(pipe)
        p.setBindGroup(0, group)
        p.draw(3)
        p.end()
      }
      drawSplit(splitPipes.pBloom, splitGroups.bloom, splitAView, opts.splitBloomTimestampWrites)
      drawSplit(splitPipes.pGrade, splitGroups.grade, splitBView, opts.splitGradeTimestampWrites)
      drawSplit(splitPipes.pGrain, splitGroups.grain, outputView, opts.renderTimestampWrites)
      return
    }

    const rPassDesc = {
      label: 'relic-post-fused-final',
      colorAttachments: [{ view: outputView, loadOp: 'clear', storeOp: 'store' }],
    }
    if (opts.renderTimestampWrites) {
      rPassDesc.timestampWrites = opts.renderTimestampWrites
    }
    const rPass = encoder.beginRenderPass(rPassDesc)
    rPass.setPipeline(finalPipeline)
    rPass.setBindGroup(0, finalGroup)
    rPass.draw(3)
    rPass.end()
  }

  function destroy() {
    sceneTex?.destroy()
    for (const m of mips) m.destroy()
    splitA?.destroy()
    splitB?.destroy()
    lutResource?.texture.destroy()
    uniformBuffer.destroy()
    sceneTex = null
    mips = []
    lutResource = null
  }

  return {
    resize,
    setPreset,
    update,
    setLUT,
    encode,
    destroy,
    get target() {
      return sceneView
    },
    get sceneTexture() {
      return sceneTex
    },
    get preset() {
      return preset
    },
    get capabilities() {
      return {
        f16: useF16,
        deviceSupportsF16: canF16,
        mode,
        lutSize: lutResource?.size ?? preset.lutSize,
        lutFormat: lutResource?.format ?? preset.lutFormat,
        lutVramBytes: lutResource?.vramBytes ?? 0,
        stock: preset.stock,
      }
    },
  }
}
