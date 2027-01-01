import {openCanvas, loadScene} from '../../web/gpu.js'

const canvas=document.querySelector('canvas')
const fail=e=>{document.querySelector('output').textContent=e.message;console.error(e)}
async function start(){
  const {device, format, context:ctx} = await openCanvas(canvas, fail)
  const {net, module, bind} = await loadScene(device, 'model/relic.json', 'scene.wgsl')
  const uniform=device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const linear=device.createSampler({minFilter:'linear',magFilter:'linear'})
  const field=device.createTexture({size:[256,128],format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING}).createView()
  const bake=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'focus'}})
  const init=device.createCommandEncoder(),pre=init.beginComputePass()
  pre.setPipeline(bake)
  pre.setBindGroup(0,bind(bake,{0:net.uniform,2:field}))
  pre.dispatchWorkgroups(32,16)
  pre.end()
  device.queue.submit([init.finish()])
  const pipe=await device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'full'},fragment:{module,entryPoint:'bench',targets:[{format}]}})
  const group=bind(pipe,{1:uniform,3:field,4:linear})
  let steer=0
  canvas.onpointermove=e=>{steer=e.clientY/innerHeight-.5}
  canvas.onpointerleave=()=>{steer=0}
  function draw(t){
    const scale=Math.min(devicePixelRatio,1920/Math.max(innerWidth,innerHeight))
    const w=Math.round(innerWidth*scale),h=Math.round(innerHeight*scale)
    if(!w||!h)return
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    device.queue.writeBuffer(uniform,0,new Float32Array([w,h,t,steer]))
    const encoder=device.createCommandEncoder()
    const pass=encoder.beginRenderPass({colorAttachments:[{view:ctx.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}]})
    pass.setPipeline(pipe)
    pass.setBindGroup(0,group)
    pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
  }
  const start=performance.now()
  window.scene={draw,frames:0,device}
  function tick(now){draw((now-start)/1000);scene.frames++;requestAnimationFrame(tick)}
  if(location.search.includes('fixed'))draw(0)
  else requestAnimationFrame(tick)
}
start().catch(fail)
