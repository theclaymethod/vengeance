import {frameHistory} from './frame.js'
import {fracture} from './fracture.js'
import {loadRelic} from '../../web/relic.js'

const canvas=document.querySelector('canvas')
const fail=e=>{document.querySelector('output').textContent=e.message;console.error(e)}
async function start(){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter){document.querySelector('output').textContent='WebGPU required';return}
  const device=await adapter.requestDevice()
  device.onuncapturederror=e=>fail(e.error)
  const ctx=canvas.getContext('webgpu'),format=navigator.gpu.getPreferredCanvasFormat()
  ctx.configure({device,format})
  const net=await loadRelic('model/relic.json',device)
  const module=device.createShaderModule({code:net.tally+'\n'+await (await fetch('scene.wgsl')).text()})
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error')
  if(errors.length)throw Error(errors.map(m=>m.lineNum+' '+m.message).join('\n'))
  const uniform=device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const bind=(pipe,map)=>device.createBindGroup({layout:pipe.getBindGroupLayout(0),entries:Object.entries(map).map(([binding,v])=>({binding:+binding,resource:v instanceof GPUBuffer?{buffer:v}:v}))})
  const linear=device.createSampler({minFilter:'linear',magFilter:'linear'})
  const {mesh,bodies,count}=fracture()
  const upload=(array,usage)=>{
    const buf=device.createBuffer({size:array.byteLength,usage:usage|GPUBufferUsage.COPY_DST})
    device.queue.writeBuffer(buf,0,array)
    return buf
  }
  const {history,failure}=frameHistory()
  const floors=upload(history,GPUBufferUsage.STORAGE)
  const vertices=upload(mesh,GPUBufferUsage.VERTEX),chunks=upload(bodies,GPUBufferUsage.STORAGE)
  const centers=device.createBuffer({size:count*16,usage:GPUBufferUsage.STORAGE})
  const response=device.createBuffer({size:count*16,usage:GPUBufferUsage.STORAGE})
  const volume=device.createTexture({size:[48,32,40],dimension:'3d',format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING}).createView()
  const compute=entryPoint=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})
  const particleCount=12288
  const particles=device.createBuffer({size:particleCount*64,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.VERTEX})
  const [burst,spray,motion,transport,pipe]=await Promise.all([compute('burst'),device.createRenderPipelineAsync({
    layout:'auto',vertex:{module,entryPoint:'splinter',buffers:[{arrayStride:64,stepMode:'instance',attributes:[0,1,2,3].map(shaderLocation=>({shaderLocation,offset:16*shaderLocation,format:'float32x4'}))}]},
    fragment:{module,entryPoint:'fleck',targets:[{format,blend:{color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}}}]},
    depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'less'}
  }),compute('advance'),compute('light'),device.createRenderPipelineAsync({
    layout:'auto',vertex:{module,entryPoint:'project',buffers:[{arrayStride:32,attributes:[0,1].map(shaderLocation=>({shaderLocation,offset:16*shaderLocation,format:'float32x4'}))}]},
    fragment:{module,entryPoint:'surface',targets:[{format}]},depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'}
  })])
  const transforms=bind(motion,{0:net.uniform,1:uniform,2:chunks,3:centers,8:response,10:floors})
  const field=bind(transport,{0:net.uniform,1:uniform,3:centers,4:volume})
  const group=bind(pipe,{10:floors,11:centers,9:response,1:uniform,2:chunks,5:volume,6:linear})
  const simulate=bind(burst,{1:uniform,5:volume,6:linear,7:particles})
  const renderParticles=bind(spray,{1:uniform})
  let depth,steer=0
  canvas.onpointermove=e=>{steer=e.clientX/innerWidth-.5}
  canvas.onpointerleave=()=>{steer=0}
  function draw(t){
    const scale=Math.min(devicePixelRatio,1920/Math.max(innerWidth,innerHeight))
    const w=Math.round(innerWidth*scale),h=Math.round(innerHeight*scale)
    if(!w||!h)return
    if(!depth||canvas.width!==w||canvas.height!==h){
      canvas.width=w;canvas.height=h
      depth?.destroy()
      depth=device.createTexture({size:[w,h],format:'depth24plus',usage:GPUTextureUsage.RENDER_ATTACHMENT})
    }
    const time=t
    const angle=-.65+.85*Math.sin(t*1.256637)+steer*2
    device.queue.writeBuffer(uniform,0,new Float32Array([w,h,time,t,Math.sin(angle),.84,Math.cos(angle),failure]))
    const encoder=device.createCommandEncoder()
    const pre=encoder.beginComputePass()
    pre.setPipeline(motion);pre.setBindGroup(0,transforms);pre.dispatchWorkgroups(Math.ceil(count/64))
    pre.setPipeline(transport);pre.setBindGroup(0,field);pre.dispatchWorkgroups(12,8,10)
    pre.setPipeline(burst);pre.setBindGroup(0,simulate);pre.dispatchWorkgroups(particleCount/128)
    pre.end()
    const pass=encoder.beginRenderPass({colorAttachments:[{view:ctx.getCurrentTexture().createView(),loadOp:'clear',clearValue:[.707,.751,.783,1],storeOp:'store'}],
      depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'}})
    pass.setPipeline(pipe);pass.setBindGroup(0,group);pass.setVertexBuffer(0,vertices)
    pass.draw(mesh.length/8)
    pass.setPipeline(spray);pass.setBindGroup(0,renderParticles);pass.setVertexBuffer(0,particles)
    pass.draw(3,particleCount)
    pass.end()
    device.queue.submit([encoder.finish()])
  }
  const slider=document.querySelector('input')
  const play=document.querySelector('#play')
  const fixed=new URLSearchParams(location.search).has('fixed')
  let playing=!fixed, time=0, previous=performance.now()
  function setPlaying(value){
    playing=value
    play.textContent=playing?'Pause':'Play'
    previous=performance.now()
  }
  play.onclick=()=>setPlaying(!playing)
  document.querySelector('#replay').onclick=()=>{time=0;setPlaying(true)}
  slider.oninput=()=>{time=Number(slider.value);setPlaying(false);draw(time)}
  canvas.addEventListener('pointermove',()=>{if(!playing&&!fixed)draw(time)})
  canvas.addEventListener('pointerleave',()=>{if(!playing&&!fixed)draw(time)})
  window.addEventListener('resize',()=>{if(!playing&&!fixed)draw(time)})
  window.scene={draw,frames:0,device,particleCount}
  function tick(now){
    if(playing){
      time=(time+Math.max(0,now-previous)/1000)%5
      slider.value=time
      draw(time)
      scene.frames++
    }
    previous=now
    requestAnimationFrame(tick)
  }
  if(fixed){
    document.querySelector('nav').hidden=true
    draw(0)
  }else requestAnimationFrame(tick)
}
start().catch(fail)
