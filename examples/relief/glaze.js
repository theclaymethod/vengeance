import {bindGroup, configureCanvas, loadShader} from '../../web/gpu.js'

// Each canvas selects a comparison view through its first instance index.
export async function createGlaze(device, tally, atlas) {
  const module = await loadShader(device, new URL('./glaze.wgsl', import.meta.url), tally+'\n')
  const format = navigator.gpu.getPreferredCanvasFormat()
  const draw = await device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vertex'},
    fragment:{module,entryPoint:'fragment',targets:[{format}]}})
  const light = device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const sampler = device.createSampler({magFilter:'linear',minFilter:'linear',addressModeU:'repeat',addressModeV:'repeat'})
  const scene = bindGroup(device,draw,[atlas.createView(),sampler,light],3)
  const views = Array.from(document.querySelectorAll('canvas'), canvas => configureCanvas(canvas, device, format))
  function illuminate(x,y,z,repeats) {
    device.queue.writeBuffer(light,0,new Float32Array([x,y,z,repeats]))
    const enc = device.createCommandEncoder()
    views.forEach((ctx,i) => {
      const c = ctx.canvas
      const scale = Math.min(devicePixelRatio,2,device.limits.maxTextureDimension2D/Math.max(c.clientWidth,c.clientHeight))
      const w = Math.max(1,Math.round(c.clientWidth*scale)), h = Math.max(1,Math.round(c.clientHeight*scale))
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
      const pass = enc.beginRenderPass({colorAttachments:[{
        view:ctx.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}]})
      pass.setPipeline(draw)
      pass.setBindGroup(0,scene)
      pass.draw(3,1,0,i)
      pass.end()
    })
    device.queue.submit([enc.finish()])
  }
  return {module, views, illuminate}
}
