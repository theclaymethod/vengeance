import {loadVengeance} from '../../web/vengeance.js'

const $ = id => document.getElementById(id)
const dir = '../../.scratch/metal-fit/'
const title = {metal:'Metal', coreml:'Core ML', target:'Target roughness'}
function fail(error) {
  $('status').textContent = error.message
  $('viewer').hidden = true
}

async function show() {
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) throw Error('WebGPU required')
  const device = await adapter.requestDevice()
  device.onuncapturederror = e => fail(e.error)
  device.lost.then(() => fail(Error('WebGPU device lost. Reload to resume.')))
  async function get(path) {
    const response = await fetch(path,{cache:'no-store'})
    if (!response.ok) throw Error('Run examples/metal-fit/run.sh after preparing Tidal Glaze, then reload.')
    return response
  }
  const field = await loadVengeance('../../dist/relief/vengeance.json',device)
  const scores = await (await get(dir+'result.json')).json()
  const target = new Float32Array(await (await get(dir+'target.f32')).arrayBuffer())
  const points = new Float32Array(65536*2)
  for(let i=0; i<65536; i++) points.set([(i%256+.5)/256,((i>>8)+.5)/256],i*2)
  const original = await field.evaluate(points)
  if (field.bytes !== 8160 || target.length !== 65536 || original.length !== 65536*4)
    throw Error('Expected a 256 × 256 Tidal Glaze fit')
  const maps = {original}
  for (const name of ['metal','coreml']) {
    if (!(name in scores)) continue
    const bytes = new Uint8Array(await (await get(dir+name+'.int8.bin')).arrayBuffer())
    if(bytes.length!==field.bytes) throw Error('Incomplete fit')
    device.queue.writeBuffer(field.uniform,0,Float32Array.from(bytes,x=>(x-128)/160))
    maps[name] = await field.evaluate(points)
  }
  field.uniform.destroy()
  maps.target = original.slice()
  target.forEach((r,i)=>maps.target[i*4+3]=r)
  const select = $('method')
  for (const [name,pixels] of Object.entries(maps)) {
    if (name !== 'target') {
      let sum=0
      for(let k=4096; k<65536; k++){
        const i=(k*40503+73)%65536
        sum+=(pixels[i*4+3]-target[i])**2
      }
      const error=Math.sqrt(sum/61440)
      if(!Number.isFinite(error) || Math.abs(error-scores[name])>1e-5)
        throw Error('WebGPU and the saved fit disagree. Rebuild the example.')
      if(pixels.some((v,i)=>i%4!==3 && v!==original[i])) throw Error('Surface changed during fitting')
    }
    if(name!=='original') select.add(new Option(title[name],name))
  }
  const source = await (await get('../relief/glaze.wgsl')).text()
  const module = device.createShaderModule({code:field.tally+'\n'+source})
  const format = navigator.gpu.getPreferredCanvasFormat()
  const pipeline = await device.createRenderPipelineAsync({layout:'auto',
    vertex:{module,entryPoint:'vertex'},fragment:{module,entryPoint:'fragment',targets:[{format}]}})
  const atlas = device.createTexture({size:[256,256,2],format:'rgba16float',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
  const light = device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const group = device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
    {binding:3,resource:atlas.createView()},{binding:4,resource:device.createSampler({
      minFilter:'linear',magFilter:'linear',addressModeU:'repeat',addressModeV:'repeat'})},
    {binding:5,resource:{buffer:light}}]})
  const canvases = [...document.querySelectorAll('canvas')].map(canvas=>{
    const ctx = canvas.getContext('webgpu')
    if(!ctx) throw Error('WebGPU required')
    ctx.configure({device,format})
    return ctx
  })
  function draw(){
    if(document.hidden || $('viewer').hidden) return
    const a = Number($('sun').value)*Math.PI/180
    device.queue.writeBuffer(light,0,new Float32Array([.8*Math.cos(a),.8*Math.sin(a),.6,2.3]))
    const enc = device.createCommandEncoder()
    canvases.forEach((ctx,i)=>{
      const c=ctx.canvas
      const scale=Math.min(devicePixelRatio,2,device.limits.maxTextureDimension2D/Math.max(c.clientWidth,c.clientHeight))
      const w=Math.max(1,Math.round(c.clientWidth*scale)),h=Math.max(1,Math.round(c.clientHeight*scale))
      if(c.width!==w || c.height!==h){c.width=w;c.height=h}
      const pass=enc.beginRenderPass({colorAttachments:[{view:ctx.getCurrentTexture().createView(),
        loadOp:'clear',storeOp:'store'}]})
      pass.setPipeline(pipeline)
      pass.setBindGroup(0,group)
      pass.draw(3,1,0,i)
      pass.end()
    })
    device.queue.submit([enc.finish()])
  }
  function upload(name,z){
    device.queue.writeTexture({texture:atlas,origin:[0,0,z]},new Float16Array(maps[name]),
      {bytesPerRow:2048},[256,256,1])
  }
  function change(){
    const key=select.value
    upload(key,1)
    $('finish').textContent=title[key]+(key==='target'?'':' fit')
    $('download').hidden=key==='target'
    $('download').href=dir+key+'.int8.bin'
    $('score').textContent=key==='target'?'The requested finish, applied directly to the original surface.':
      'Roughness error fell from '+scores.original.toFixed(4)+' to '+scores[key].toFixed(4)+
      ' on 61,440 samples kept out of the fit. Lower is better.'
    draw()
  }
  upload('original',0)
  $('status').textContent='Watch the reflections spread as the light moves. Only roughness changes. The shape stays fixed.'
  $('viewer').hidden=false
  select.onchange=change
  $('sun').oninput=draw
  document.addEventListener('visibilitychange',draw)
  const resize=new ResizeObserver(draw)
  canvases.forEach(ctx=>resize.observe(ctx.canvas))
  change()
}
show().catch(fail)
