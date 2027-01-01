import {loadRelic} from '../../web/relic.js'

const $ = id => document.getElementById(id)
const bundle = '../../dist/relief/'
const bytes = n => n.toLocaleString('en-US')+' B'
async function get(path) {
  const r = await fetch(path, {cache:'no-store'})
  if (!r.ok) throw Error('Missing '+path+'. Run the recipe below, then reload.')
  return r
}

async function show() {
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) throw Error('WebGPU required')
  const device = await adapter.requestDevice()
  let stopped = false
  function stop(message) {
    stopped = true
    $('viewer').hidden = true
    $('status').textContent = message
  }
  device.onuncapturederror = e => stop(e.error.message)
  device.lost.then(() => stop('WebGPU device lost. Reload to resume.'))
  const [field,m,raw,shader] = await Promise.all([
    loadRelic(bundle+'relic.json',device),
    get(bundle+'metrics.json').then(r => r.json()),
    get(bundle+'reference.bin').then(r => r.arrayBuffer()),
    get('./glaze.wgsl').then(r => r.text())
  ])
  if (field.meta.crc32 !== m.weightsCRC || field.meta.teacher_crc32 !== m.teacherCRC ||
      raw.byteLength !== m.size*m.size*16 || !field.tally || !field.code.startsWith(field.tally)) {
    throw Error('Mismatched relief bundle. Run the recipe below, then reload.')
  }
  const module = device.createShaderModule({code:field.tally+'\n'+shader})
  const info = await module.getCompilationInfo()
  const error = info.messages.find(m => m.type === 'error')
  if (error) throw Error('WGSL line '+error.lineNum+' · '+error.message)
  const format = navigator.gpu.getPreferredCanvasFormat()
  const [compute,draw] = await Promise.all([
    device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'bake'}}),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vertex'},
      fragment:{module,entryPoint:'fragment',targets:[{format}]}})
  ])
  const bind = (pipeline,start,...resources) => device.createBindGroup({
    layout:pipeline.getBindGroupLayout(0),
    entries:resources.map((resource,i) => ({binding:start+i,resource}))
  })
  const atlas = device.createTexture({size:[m.size,m.size,2],format:'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING})
  const reference = device.createBuffer({size:raw.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST})
  device.queue.writeBuffer(reference,0,raw)
  const encoder = device.createCommandEncoder()
  const pass = encoder.beginComputePass()
  pass.setPipeline(compute)
  pass.setBindGroup(0,bind(compute,0,{buffer:field.uniform},{buffer:reference},atlas.createView()))
  pass.dispatchWorkgroups(m.size/8,m.size/8)
  pass.end()
  device.queue.submit([encoder.finish()])
  reference.destroy()
  field.uniform.destroy()

  const light = device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const sampler = device.createSampler({magFilter:'linear',minFilter:'linear',addressModeU:'repeat',addressModeV:'repeat'})
  const scene = bind(draw,3,atlas.createView(),sampler,{buffer:light})
  const views = Array.from(document.querySelectorAll('canvas'),canvas => {
    const ctx = canvas.getContext('webgpu')
    if (!ctx) throw Error('WebGPU required')
    ctx.configure({device,format})
    return ctx
  })
  const angle = $('angle'), elevation = $('elevation'), repeats = $('repeats')
  function render() {
    if (stopped || document.hidden) return
    const a = angle.valueAsNumber*Math.PI/180, b = elevation.valueAsNumber*Math.PI/180
    device.queue.writeBuffer(light,0,new Float32Array([
      Math.cos(a)*Math.cos(b),Math.sin(a)*Math.cos(b),Math.sin(b),repeats.valueAsNumber
    ]))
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
  let frame
  function update() {
    for (const input of [angle,elevation,repeats]) {
      document.querySelector('output[for='+input.id+']').value = input.value+(input===repeats?'×':'°')
    }
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(render)
  }
  for (const {canvas} of views.slice(0,2)) {
    function point(e) {
      const rect = canvas.getBoundingClientRect()
      angle.value = 360*((e.clientX-rect.left)/rect.width-0.5)
      elevation.value = 88-85*(e.clientY-rect.top)/rect.height
      update()
    }
    canvas.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return
      canvas.setPointerCapture(e.pointerId)
      point(e)
    }
    canvas.onpointermove = e => { if (canvas.hasPointerCapture(e.pointerId)) point(e) }
  }
  document.querySelector('.controls').oninput = update
  document.addEventListener('visibilitychange',update)
  const observer = new ResizeObserver(update)
  for (const {canvas} of views) observer.observe(canvas)
  if (stopped) return
  $('status').textContent = 'Drag either surface to turn the light. Drag down for grazing light.'
  $('size').textContent = bytes(field.bytes)+' INT8'
  $('normal').textContent = m.normalMeanDeg.toFixed(2)+'° mean error'
  $('height').textContent = m.heightMAE.toFixed(4)+' MAE'
  $('roughness').textContent = m.roughnessMAE.toFixed(4)+' MAE'
  $('accuracy').textContent = 'Before edge correction and filtering, the 95th percentile normal error was '+m.normalP95Deg.toFixed(2)+'° across '+
    m.samples.toLocaleString('en-US')+' held-out points. The error map compares the finished tiles. MAE is mean absolute error on a 0–1 scale.'
  $('payload').textContent = 'Web bundle '+bytes(m.webBundleBytes)+' including weights, manifest, decoder and both WGSL files. The comparison adds a '+bytes(raw.byteLength)+' reference tile.'
  $('viewer').hidden = false
  update()
}
show().catch(e => {
  $('status').textContent = e.message.startsWith('Missing ') ? 'Relief bundle missing. Run the recipe below, then reload.' : e.message
})
