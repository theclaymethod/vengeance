// Source-only benchmark. The normal build has no teacher or reference pipeline.
import { renderer } from './renderer.js'

export async function benchmark(canvas, paths) {
  const gpu = await renderer(canvas, async (device, params) => {
    const code = (await Promise.all(['field', 'teacher'].map(async (name) =>
      (await fetch(name + '.wgsl')).text()))).join('\n')
    const module = device.createShaderModule({ code })
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'integrate', constants: { paths } },
    })
    return (pass, surface, lights, w, h) => {
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [params, surface, lights].map((buffer, binding) => ({ binding, resource: { buffer } })),
      }))
      pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(h / 8))
    }
  })
  gpu.resize(innerWidth, innerHeight)
  if (!gpu.device.features.has('timestamp-query')) throw Error('GPU timestamps required')
  let error
  gpu.device.onuncapturederror = e => { error = e.error }
  // Wait for each frame to finish. Count wall time separately from GPU timestamps.
  return async (state, count) => {
    const first = gpu.samples.length
    const start = performance.now()
    for (let i = 0; i < count; i++) {
      gpu.draw(state, true)
      await gpu.device.queue.onSubmittedWorkDone()
      if (error) throw error
    }
    const elapsed = performance.now() - start
    const samples = gpu.samples.slice(first)
    if (samples.length !== count) throw Error('Incomplete timestamp readback')
    return { elapsed, samples }
  }
}
