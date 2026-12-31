import {createTide} from '../../web/tide.js'
import {createVolumeLight} from '../../web/volume.js'

const $=s=>document.querySelector(s)
const canvas=$('canvas'),scene=$('#scene'),solver=$('#solver'),button=$('button')
let failed=false
function fail(error){
  failed=true
  $('main').hidden=true
  $('output').textContent=error.message
  $('output').hidden=false
}
async function main(){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter)throw Error('WebGPU required')
  const device=await adapter.requestDevice()
  const context=canvas.getContext('webgpu')
  if(!context)throw Error('WebGPU required')
  device.lost.then(()=>fail(Error('GPU connection lost. Reload to resume.')))
  device.onuncapturederror=e=>fail(e.error)
  const format=navigator.gpu.getPreferredCanvasFormat()
  context.configure({device,format})
  const tide=await createTide(device)
  const density=device.createTexture({size:[64,64,64],dimension:'3d',format:'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING})
  const volume=await createVolumeLight(device,density)
  async function module(path,prefix=''){
    const res=await fetch(path)
    if(!res.ok)throw Error('Missing '+path)
    return device.createShaderModule({code:prefix+await res.text()})
  }
  const draw=(module,vertex,fragment)=>device.createRenderPipelineAsync({layout:'auto',
    vertex:{module,entryPoint:vertex},fragment:{module,entryPoint:fragment,targets:[{format}]}})
  const coast=await module('shade.wgsl',tide.common+'\nstruct Frame {size:vec2f,time:f32,drive:f32}\n')
  const cloud=await module('cloud.wgsl')
  const [shore,sky,fill]=await Promise.all([draw(coast,'quad','shade'),draw(cloud,'full','cloud'),
    device.createComputePipelineAsync({layout:'auto',compute:{module:cloud,entryPoint:'fill'}})])
  const bind=(pipeline,start,...items)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:items.map((resource,i)=>({binding:i+start,resource}))})
  const frame={buffer:device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})}
  const layers=tide.foam.map(layer=>bind(shore,0,tide.lattice,tide.repeat,tide.bed,tide.sampler,tide.state.createView(),frame,layer))
  const fog=bind(fill,0,tide.lattice,tide.repeat,density.createView(),frame)
  const lighting=device.createBindGroup({layout:sky.getBindGroupLayout(0),
    entries:[tide.lattice,tide.repeat,null,frame,volume.cache.createView(),tide.sampler,density.createView()]
      .flatMap((resource,binding)=>resource?[{binding,resource}]:[])})
  let paused=matchMedia('(prefers-reduced-motion: reduce)').matches
  let point=null,stroke=0,tap=null,pointer=null,lamp=[-.34,.13,.1]
  let last=0,time=0,cloudTime=0,raf=0
  let lastDensityTime=-1
  const choices=[0,1] // Learned water, numerical lighting. Remember overrides per scene.
  const drive=.82
  // Establish a moving shore before the first presentation.
  for(let i=0;i<36;i++){
    const encoder=device.createCommandEncoder()
    time=tide.advance(encoder,5/90,{drive})
    device.queue.submit([encoder.finish()])
  }
  function schedule(){
    if(!raf&&!document.hidden&&!failed)raf=requestAnimationFrame(render)
  }
  function render(now){
    raf=0
    if(failed||document.hidden)return
    const dt=paused||!last?0:Math.min((now-last)/1000,.05)
    last=now
    const clouds=scene.selectedIndex===1
    const learned=solver.selectedIndex===0
    const scale=Math.min(devicePixelRatio,1.5,1650/Math.max(innerWidth,innerHeight))
    const w=Math.max(1,Math.round(innerWidth*scale)),h=Math.max(1,Math.round(innerHeight*scale))
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    const encoder=device.createCommandEncoder()
    if(clouds)cloudTime+=dt
    else {
      const next=tide.advance(encoder,dt,{point:point??tap,stroke,drive,learned})
      if(next!==time)tap=null
      time=next
    }
    device.queue.writeBuffer(frame.buffer,0,new Float32Array([w,h,clouds?cloudTime:time,drive]))
    if(clouds && cloudTime!==lastDensityTime){
      const pass=encoder.beginComputePass()
      pass.setPipeline(fill)
      pass.setBindGroup(0,fog)
      pass.dispatchWorkgroups(16,16,16)
      pass.end()
      lastDensityTime=cloudTime
    }
    if(clouds)volume.encode(encoder,{learned,lamp})
    const pass=encoder.beginRenderPass({colorAttachments:[{view:context.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}]})
    pass.setPipeline(clouds?sky:shore)
    pass.setBindGroup(0,clouds?lighting:layers[tide.layer])
    pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
    if(!paused)schedule()
  }
  function move(e){
    if(e.pointerId!==pointer)return
    const x=e.clientX/innerWidth,y=e.clientY/innerHeight
    if(scene.selectedIndex){
      const scale=(innerWidth<=innerHeight?2.16:1.76)/Math.min(innerWidth,innerHeight)
      lamp=[(x-.5)*scale*innerWidth,(.5-y)*scale*innerHeight,.1]
      schedule()
    }else if(!paused){
      const z=1/Math.max(.14,y-.238)
      point=y>.38?[(x-.5)*Math.max(.84,innerWidth/innerHeight)*z,z]:null
      tap=point
    }
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return
    pointer=e.pointerId
    canvas.setPointerCapture(pointer)
    stroke++
    move(e)
  }
  canvas.onpointermove=move
  canvas.onlostpointercapture=e=>{if(e.pointerId===pointer){point=null;pointer=null}}
  function update(){
    last=0
    point=tap=null
    button.textContent=paused?'Resume':'Pause'
    $('p').textContent=scene.selectedIndex?'Drag to move the light through the cloud.':
      paused?'Resume to stir the water.':'Drag through the water to stir the plankton.'
    canvas.setAttribute('aria-label',$('p').textContent)
    schedule()
  }
  button.onclick=()=>{paused=!paused;update()}
  scene.onchange=()=>{
    solver.selectedIndex=choices[scene.selectedIndex]
    update()
  }
  solver.onchange=()=>{
    choices[scene.selectedIndex]=solver.selectedIndex
    update()
  }
  window.onresize=schedule
  document.onvisibilitychange=()=>{last=0;schedule()}
  if(failed)return
  $('output').hidden=true
  $('main').hidden=false
  update()
}
main().catch(fail)
