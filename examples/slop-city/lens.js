import shots from './shot_profiles.json' with { type: 'json' }

export { shots }
const light = 'rgba16float'
const levels = 6

// Each octave adds `spread` of the one outside it, so divide by the series sum.
const series = (spread, n = levels) => Array.from({ length: n }, (_, k) => spread ** k).reduce((a, b) => a + b)

export function packShot(shot, width, height, seconds, mipLevels = levels) {
  const { bloom, halation, grain } = shot
  return new Float32Array([
    width, height, seconds, +(shot.curve === 'display'),
    2 ** shot.exposure, shot.speed, shot.contrast, shot.saturation,
    ...shot.fog, shot.vignette,
    bloom.gain / series(bloom.spread, mipLevels), bloom.threshold, bloom.knee, bloom.spread,
    halation.gain / series(halation.spread, mipLevels), halation.threshold, halation.spread, shot.fringe,
    ...halation.tint, shot.squeeze ?? 1,
    grain.amount, Math.max(1, (grain.size * height) / 1080), grain.chroma, 0,
  ])
}

// The same stock without anything that spreads, moves or depends on the frame.
export const flat = (shot) => ({
  ...shot, vignette: 0, fringe: 0,
  bloom: { ...shot.bloom, gain: 0 }, halation: { ...shot.halation, gain: 0 }, grain: { ...shot.grain, amount: 0 },
})

// const lens = await createLens(device, navigator.gpu.getPreferredCanvasFormat())
// lens.develop(encoder, sceneTexture, context.getCurrentTexture().createView(), 'neutral', seconds)
// The scene is a full-size rgba16float texture of linear light with TEXTURE_BINDING usage.
export async function createLens(device, format, maxLevels = levels) {
  const response = await fetch(new URL('lens.wgsl', import.meta.url))
  if (!response.ok) throw Error('Could not load lens.wgsl (' + response.status + ')')
  const module = device.createShaderModule({ label: 'lens', code: await response.text() })
  const pipeline = (entryPoint, target, blend) => device.createRenderPipelineAsync({
    label: 'lens ' + entryPoint, layout: 'auto',
    vertex: { module, entryPoint: 'screen' },
    fragment: { module, entryPoint, targets: [{ format: target, blend }] },
  })
  const add = { srcFactor: 'one', dstFactor: 'one' }
  const [gather, narrow, widen, develop] = await Promise.all([
    pipeline('gather', light), pipeline('narrow', light), pipeline('widen', light, { color: add, alpha: add }), pipeline('develop', format),
  ])
  const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' })
  const uniform = device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  const group = (stage, resources) => device.createBindGroup({
    layout: stage.getBindGroupLayout(0),
    entries: Object.entries(resources).map(([binding, resource]) => ({ binding: +binding, resource })),
  })
  let width, height, pyramid, views, inner
  const sources = new Map()
  function resize(scene) {
    width = scene.width
    height = scene.height
    pyramid?.destroy()
    sources.clear()
    pyramid = device.createTexture({
      label: 'lens pyramid', size: [Math.ceil(width / 4), Math.ceil(height / 4)], format: light,
      mipLevelCount: Math.min(maxLevels, 1 + Math.floor(Math.log2(Math.ceil(Math.max(width, height) / 4)))),
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    })
    views = Array.from({ length: pyramid.mipLevelCount }, (_, baseMipLevel) => pyramid.createView({ baseMipLevel, mipLevelCount: 1 }))
    const down = views.slice(1).map((view, k) => ({ stage: narrow, view, group: group(narrow, { 1: views[k], 2: sampler }) }))
    const up = views.slice(0, -1).map((view, k) => ({ stage: widen, view, over: true, group: group(widen, { 0: { buffer: uniform }, 1: views[k + 1], 2: sampler }) }))
    inner = [...down, ...up.reverse()]
  }
  function groupsFor(scene) {
    if (!sources.has(scene)) {
      const view = scene.createView()
      sources.set(scene, {
        gather: group(gather, { 0: { buffer: uniform }, 1: view, 2: sampler }),
        develop: group(develop, { 0: { buffer: uniform }, 1: view, 2: sampler, 3: views[0] }),
      })
    }
    return sources.get(scene)
  }
  return {
    develop(encoder, scene, target, profile, seconds = 0) {
      const shot = typeof profile === 'string' ? shots[profile] : profile
      if (!shot) throw Error('Unknown shot profile ' + profile)
      if (scene.width !== width || scene.height !== height) resize(scene)
      device.queue.writeBuffer(uniform, 0, packShot(shot, width, height, seconds, pyramid.mipLevelCount))
      const groups = groupsFor(scene)
      const draw = (stage, bound, view, over) => {
        const pass = encoder.beginRenderPass({
          label: stage.label, colorAttachments: [{ view, loadOp: over ? 'load' : 'clear', storeOp: 'store' }],
        })
        pass.setPipeline(stage)
        pass.setBindGroup(0, bound)
        pass.draw(3)
        pass.end()
      }
      if (shot.bloom.gain + shot.halation.gain > 0) {
        draw(gather, groups.gather, views[0])
        for (const { stage, group, view, over } of inner) draw(stage, group, view, over)
      }
      draw(develop, groups.develop, target)
    },
  }
}
