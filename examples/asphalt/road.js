import {loadVengeance} from '../../web/vengeance.js'
import {wheelMesh} from './wheels.js'
import {metropolis} from './traffic.js'

const $=s=>document.querySelector(s)
const canvas=$('canvas'),rain=$('input'),pause=$('#pause'),view=$('#view'),slow=$('#slow')
let failed=false
function fail(e){
  failed=true
  $('main').hidden=true
  $('output').textContent=e.message
  $('output').hidden=false
}
async function main(){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter)throw Error('WebGPU required')
  const device=await adapter.requestDevice()
  device.lost.then(()=>fail(Error('GPU connection lost. Reload to resume.')))
  device.onuncapturederror=e=>fail(e.error)
  const context=canvas.getContext('webgpu')
  if(!context)throw Error('WebGPU required')
  const format=navigator.gpu.getPreferredCanvasFormat()
  context.configure({device,format})
  const [field,fleet]=await Promise.all([loadVengeance('./relief/vengeance.json',device),metropolis(device)])
  async function source(name){
    const res=await fetch(name+'.wgsl')
    if(!res.ok)throw Error('Missing '+name+' shader')
    return res.text()
  }
  const [common,water,traffic,road]=await Promise.all(['common','water','traffic','road'].map(source))
  const shader=code=>device.createShaderModule({code:common+'\n'+code})
  const hydro=shader(water)
  const surface=shader(field.tally+'\n'+water+'\n'+road)
  const car=shader(fleet.shader+'\n'+traffic)
  const compute=(module,entryPoint)=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})
  const [bake,seed,pressure,collect,draw,paint,rims,spray]=await Promise.all([
    compute(surface,'bake'),compute(hydro,'seed'),compute(hydro,'pressure'),compute(hydro,'collect'),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module:surface,entryPoint:'full'},
      fragment:{module:surface,entryPoint:'street',targets:[{format}]}}),
    device.createRenderPipelineAsync({layout:'auto',
      vertex:{module:car,entryPoint:'car',buffers:[{arrayStride:32,stepMode:'instance',attributes:[
        {shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x3'},
        {shaderLocation:2,offset:24,format:'uint32x2'}]},
        {arrayStride:28,attributes:[
          {shaderLocation:3,offset:0,format:'float32x3'},{shaderLocation:4,offset:12,format:'float32x3'},
          {shaderLocation:5,offset:24,format:'float32'}]}]},
      multisample:{count:4},
      depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'},
      fragment:{module:car,entryPoint:'paint',targets:[{format:'rgba16float'}]}}),
    device.createRenderPipelineAsync({layout:'auto',
      vertex:{module:car,entryPoint:'wheel',buffers:[{arrayStride:16,attributes:[
        {shaderLocation:0,offset:0,format:'float32x4'}]}]},
      multisample:{count:4},
      depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'},
      fragment:{module:car,entryPoint:'metal',targets:[{format:'rgba16float'}]}}),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module:car,entryPoint:'spray'},
      multisample:{count:4},
      depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'less'},
      fragment:{module:car,entryPoint:'mist',targets:[{format:'rgba16float',blend:{
        color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},
        alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}}}]}})
  ])
  const bind=(pipeline,start,...resources)=>device.createBindGroup({
    layout:pipeline.getBindGroupLayout(0),entries:resources.flatMap((resource,i)=>resource?[{binding:start+i,resource}]:[])})
  const texture=size=>device.createTexture({size,format:'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC}).createView()
  const relief=texture([256,256])
  const sampler=device.createSampler({addressModeU:'repeat',addressModeV:'repeat',minFilter:'linear',magFilter:'linear'})
  const values=new Float32Array(44)
  const uniform=()=>({buffer:device.createBuffer({size:values.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})})
  const frame=uniform()
  const dispatch=(enc,pipeline,group,x=48,y=80)=>{
    const pass=enc.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(x,y)
    pass.end()
  }
  const encoder=device.createCommandEncoder()
  dispatch(encoder,bake,bind(bake,0,{buffer:field.uniform},relief),32,32)
  device.queue.submit([encoder.finish()])
  field.uniform.destroy()
  const cars=fleet.cameras.map(camera=>bind(paint,0,camera,null,null,null,frame,null,...fleet.resources))
  const mesh=wheelMesh()
  const wheels=device.createBuffer({size:mesh.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST})
  device.queue.writeBuffer(wheels,0,mesh)
  const wheelGroups=fleet.cameras.map(camera=>bind(rims,0,camera,null,null,null,frame,null,...fleet.resources.slice(0,4)))
  const grid=()=>texture([384,640])
  const pools=[grid(),grid()],pipes=[grid(),grid()]
  const droplets=pools.map(s=>bind(spray,4,frame,s))
  const initial=pools.map((s,i)=>bind(seed,2,relief,sampler,frame,null,s,null,pipes[i]))
  const steps=Array.from({length:5},()=>{
    const tick=uniform()
    const pairs=pools.map((s,i)=>({
      force:bind(pressure,4,tick,s,null,pipes[i],pipes[1-i]),
      transport:bind(collect,4,tick,s,pools[1-i],pipes[1-i])
    }))
    return {tick,pairs}
  })
  let targets=[],display,street,mirror,depth,coverage
  const clamp=device.createSampler({minFilter:'linear',magFilter:'linear'})
  function resize(w,h){
    for(const tex of targets)tex.destroy()
    targets=[]
    canvas.width=w;canvas.height=h
    const image=(format,sampleCount=1)=>{
      const usage=GPUTextureUsage.RENDER_ATTACHMENT|(sampleCount===1?GPUTextureUsage.TEXTURE_BINDING:0)
      const tex=device.createTexture({size:[w,h],format,sampleCount,usage})
      targets.push(tex)
      return tex.createView()
    }
    street=image('rgba16float');mirror=image('rgba16float')
    // Reuse the multisample attachments across the street and reflected views.
    coverage=image('rgba16float',4);depth=image('depth24plus',4)
    display=pools.map((s,i)=>bind(draw,2,relief,sampler,frame,s,null,pipes[i],null,street,mirror,clamp))
  }
  function drawCars(enc,target,offset){
    const pass=enc.beginRenderPass({colorAttachments:[{view:coverage,resolveTarget:target,loadOp:'clear',storeOp:'discard'}],
      depthStencilAttachment:{view:depth,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'discard'}})
    pass.setPipeline(paint)
    pass.setBindGroup(0,cars[offset])
    fleet.draw(pass)
    pass.setPipeline(rims)
    pass.setBindGroup(0,wheelGroups[offset])
    pass.setVertexBuffer(0,wheels)
    pass.draw(mesh.length/4,16)
    if(!offset){
      pass.setPipeline(spray)
      pass.setBindGroup(0,droplets[ticks%2])
      pass.draw(6,16*320)
    }
    pass.end()
  }
  let stopped=matchMedia('(prefers-reduced-motion: reduce)').matches
  let rate=1,steer=0,ticks=0,last=0,raf=0,fraction=0,reset=true
  let contact=null,press=null
  function request(){
    if(!raf&&!document.hidden&&!failed)raf=requestAnimationFrame(render)
  }
  function write(binding){
    values.set([canvas.width,canvas.height,ticks/90,rain.valueAsNumber/100,steer,view.selectedIndex,
      ...(press??[99,99]),ticks])
    fleet.pose(values,ticks/90,steer)
    device.queue.writeBuffer(binding.buffer,0,values)
  }
  function render(now){
    raf=0
    if(document.hidden||failed)return
    const scale=Math.min(devicePixelRatio,2,1920/Math.max(innerWidth,innerHeight))
    const w=Math.max(1,Math.round(innerWidth*scale)),h=Math.max(1,Math.round(innerHeight*scale))
    if(!display||canvas.width!==w||canvas.height!==h)resize(w,h)
    const enc=device.createCommandEncoder()
    if(reset){
      dispatch(enc,seed,initial[ticks%2])
      reset=false
    }
    if(last&&!stopped)fraction+=Math.min(5,(now-last)*.09*rate)
    last=now
    const n=Math.floor(fraction)
    fraction-=n
    for(let i=0;i<n;i++){
      const {tick,pairs}=steps[i]
      const pair=pairs[ticks%2]
      ticks++
      write(tick)
      dispatch(enc,pressure,pair.force)
      dispatch(enc,collect,pair.transport)
    }
    if(n&&contact===null)press=null
    write(frame)
    if(view.selectedIndex===0){
      fleet.update(values)
      drawCars(enc,street,0)
      drawCars(enc,mirror,1)
    }
    const pass=enc.beginRenderPass({colorAttachments:[{view:context.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}]})
    pass.setPipeline(draw)
    pass.setBindGroup(0,display[ticks%2])
    pass.draw(3)
    pass.end()
    device.queue.submit([enc.finish()])
    if(!stopped)request()
  }
  function move(e){
    if(contact!==e.pointerId)return
    const x=(e.clientX-innerWidth/2)/innerHeight,y=e.clientY/innerHeight-.281
    const zoom=Math.min(1,.54+.34*innerWidth/innerHeight)
    if(view.selectedIndex)press=[x*Math.min(7.5*innerHeight/innerWidth,12),(1-e.clientY/innerHeight)*12]
    else if(steering)steer=Math.max(-.52,Math.min(.65,1.7*(e.clientX/innerWidth-.5)))
    else if(!stopped&&y>.035)press=[.46*x/y,.46*zoom/y]
    else press=null
    request()
  }
  let steering=false
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return
    contact=e.pointerId
    canvas.setPointerCapture(contact)
    steering=e.clientY<innerHeight*.36&&view.selectedIndex===0
    move(e)
  }
  canvas.onpointermove=move
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{
    if(e.pointerId!==contact)return
    contact=null
    if(e.type!=='pointerup')press=null
  }
  canvas.onkeydown=e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault()
      steer=Math.max(-.52,Math.min(.65,steer+(e.key==='ArrowLeft'?-.05:.05)))
      request()
    }
  }
  function update(){
    last=0
    contact=press=null
    pause.textContent=stopped?'Resume':'Pause'
    $('p').textContent=[
      stopped?'Change the rain to compare this frame.':'Drag near the headlights to steer. Touch a puddle to stir it.',
      'Brighter blue shows deeper water. White marks the tires.',
      'Arrows show where the water flows. Brighter streaks move faster.',
      'Gold shows raised pavement. Dark grooves collect water.'
    ][view.selectedIndex]
    request()
  }
  pause.onclick=()=>{stopped=!stopped;update()}
  slow.onclick=()=>{
    rate=rate===1 ? .25 : 1
    slow.setAttribute('aria-pressed',String(rate!==1))
    slow.textContent=rate===1?'1×':'¼×'
    update()
  }
  $('#replay').onclick=()=>{
    ticks=fraction=steer=0
    reset=true
    stopped=false
    update()
  }
  rain.oninput=()=>{if(stopped)reset=true;request()}
  $('#car').onchange=()=>{fleet.select();update()}
  view.onchange=update
  window.onresize=request
  document.onvisibilitychange=update
  if(failed)return
  $('main').hidden=false
  $('output').hidden=true
  update()
}
main().catch(fail)
