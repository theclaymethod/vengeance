import {configureCanvas, shaderSource, bindGroup} from '../../web/gpu.js'
import {createOptics,dof,bloom} from '../../web/weather-optics.js'
import {dolly,focusDistance} from '../../web/weather-camera.js'
import {createShutter} from '../../web/weather-shutter.js'
import {loadRelic} from '../../web/relic.js'
import {wheelMesh} from './wheels.js'
import {slopCity} from './traffic.js'

async function openCanvasF16(canvas, fail){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter)throw Error('WebGPU required')
  const hasF16=adapter.features.has('shader-f16')
  const device=await adapter.requestDevice({requiredFeatures:hasF16?['shader-f16']:[]})
  device.onuncapturederror=e=>fail(e.error)
  device.lost.then(()=>fail(Error('WebGPU device lost. Reload to resume.')))
  const format=navigator.gpu.getPreferredCanvasFormat()
  return {device, format, context:configureCanvas(canvas, device, format), hasF16}
}

const $=s=>document.querySelector(s)
const canvas=$('canvas'),pause=$('#pause'),view=$('#view'),slow=$('#slow')
const shutter=$('#shutter'),degrees=$('#degrees'),history=createShutter()
const movingCamera=$('#dolly'),focusMode=$('#focusMode'),aperture=$('#aperture'),intensity=$('#bloom')
const bounds=input=>Math.min(+input.max,Math.max(+input.min,input.valueAsNumber||+input.min))
const rain=$('#rain'),fog=$('#fog'),lighting=$('#lighting')
let failed=false
function fail(e){
  failed=true
  $('main').hidden=true
  $('output').textContent=e.message
  $('output').hidden=false
}
async function main(){
  const isMobile=innerWidth<=768||matchMedia('(pointer: coarse)').matches
  const msaaSamples=isMobile?1:4
  const {device, format, context, hasF16} = await openCanvasF16(canvas, fail)
  const [field,fleet]=await Promise.all([loadRelic('./relief/relic.json',device),slopCity(device,hasF16)])
  const source = name => shaderSource(name + ".wgsl")
  const [common,water,traffic,weather,resolve,road]=await Promise.all(
    ['common','water','traffic','../../web/weather','../../web/weather-shutter','road'].map(source))
  const shader=(code,prefix='')=>device.createShaderModule({code:prefix+common+'\n'+code})
  const hydro=shader(water)
  const surface=shader([field.tally,water,weather,resolve,road].join('\n'))
  const f16Header=hasF16
    ?'enable f16;\nalias MetroScalar=f16;\nalias MetroVec4=vec4<f16>;\n'
    :'alias MetroScalar=f32;\nalias MetroVec4=vec4<f32>;\n'
  const car=shader(fleet.shader+'\n'+traffic,f16Header)
  const compute=(module,entryPoint)=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})
  // With shutter and optics off, skip the auxiliary motion/depth attachments.
  function variants(descriptor){
    const {fragment}=descriptor
    const mist=fragment.entryPoint==='mist'
    const moving={...fragment,entryPoint:mist?'mist':fragment.entryPoint+'Moving',
      targets:[...fragment.targets,{format:'rgba16float',writeMask:mist?0:GPUColorWrite.ALL}]}
    return Promise.all([descriptor,{...descriptor,fragment:moving}].map(p=>device.createRenderPipelineAsync(p)))
  }
  const finish=target=>device.createRenderPipelineAsync({layout:'auto',vertex:{module:surface,entryPoint:'full'},
    fragment:{module:surface,entryPoint:'street',targets:[{format:target}]}})
  const [bake,crush,filterStone,seed,pressure,collect,draw,photograph,optics,paints,metals,sprays]=await Promise.all([
    compute(surface,'bake'),compute(surface,'crush'),compute(surface,'filterStone'),
    compute(hydro,'seed'),compute(hydro,'pressure'),compute(hydro,'collect'),
    finish(format),finish('rgba16float'),createOptics(device,format),
    variants({layout:'auto',
      vertex:{module:car,entryPoint:'body',buffers:[{arrayStride:32,stepMode:'instance',attributes:[
        {shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x3'},
        {shaderLocation:2,offset:24,format:'uint32x2'}]},
        {arrayStride:40,attributes:[
          {shaderLocation:3,offset:0,format:'float32x3'},{shaderLocation:4,offset:12,format:'float32x3'},
          {shaderLocation:5,offset:24,format:'float32'},{shaderLocation:6,offset:28,format:'float32x3'}]}]},
      multisample:{count:msaaSamples},
      depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'},
      fragment:{module:car,entryPoint:'paint',targets:[{format:'rgba16float'}]}}),
    variants({layout:'auto',
      vertex:{module:car,entryPoint:'wheel',buffers:[{arrayStride:16,attributes:[
        {shaderLocation:0,offset:0,format:'float32x4'}]}]},
      multisample:{count:msaaSamples},
      depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'},
      fragment:{module:car,entryPoint:'metal',targets:[{format:'rgba16float'}]}}),
    variants({layout:'auto',vertex:{module:car,entryPoint:'spray'},primitive:{topology:'triangle-strip'},
      multisample:{count:msaaSamples},
      depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'less'},
      fragment:{module:car,entryPoint:'mist',targets:[{format:'rgba16float',blend:{
        color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},
        alpha:{srcFactor:'one',dstFactor:'one-minus-src-alpha'}}}]}})
  ])
  const bind = (pipeline,start,...resources) => bindGroup(device,pipeline,resources,start)
  const texture=size=>device.createTexture({size,format:'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC}).createView()
  const relief=texture([256,256])
  const sampler=device.createSampler({addressModeU:'repeat',addressModeV:'repeat',minFilter:'linear',magFilter:'linear'})
  const values=new Float32Array(84)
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
  // A 2 mm texel covers the full near field, including the 1.35 m dolly.
  const stone=device.createTexture({size:[4096,4096],mipLevelCount:7,format:'rgba8unorm',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING})
  const level=baseMipLevel=>stone.createView({baseMipLevel,mipLevelCount:1})
  dispatch(encoder,crush,bindGroup(device,crush,{2:relief,3:sampler,4:frame,15:level(0)}),512,512)
  for(let i=1;i<stone.mipLevelCount;i++){
    dispatch(encoder,filterStone,bind(filterStone,14,level(i-1),level(i)),512>>i,512>>i)
  }
  const stoneView=stone.createView()
  const stoneSampler=device.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear'})
  device.queue.submit([encoder.finish()])
  field.uniform.destroy()
  const mesh=wheelMesh()
  const wheels=device.createBuffer({size:mesh.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST})
  device.queue.writeBuffer(wheels,0,mesh)
  const grid=()=>texture([384,640])
  const pools=[grid(),grid()],pipes=[grid(),grid()]
  const passes=paints.map((paint,i)=>({
    paint,rims:metals[i],spray:sprays[i],
    cars:fleet.cameras.map(camera=>bind(paint,0,camera,null,null,null,frame,null,...fleet.resources)),
    wheelGroups:fleet.cameras.map(camera=>bind(metals[i],0,camera,null,null,null,frame,null,...fleet.resources.slice(0,4))),
    droplets:pools.map(s=>bind(sprays[i],4,frame,s))
  }))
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
  let velocities,velocitySamples
  function resize(w,h,moving){
    history.reset()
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
    coverage=msaaSamples>1?image('rgba16float',msaaSamples):null
    depth=image('depth24plus',msaaSamples)
    velocitySamples=moving&&msaaSamples>1?image('rgba16float',msaaSamples):null
    velocities=moving?[image('rgba16float'),image('rgba16float')]:[street,mirror]
    display=[draw,photograph].map(pipe=>pools.map((s,i)=>
      bind(pipe,2,relief,sampler,frame,s,null,pipes[i],null,street,mirror,clamp,...velocities,stoneView,null,stoneSampler)))
  }
  function drawCars(enc,target,offset){
    const moving=velocities[0]!==street
    const {paint,cars,rims,wheelGroups,spray,droplets}=passes[Number(moving)]
    const colorAttachments=[coverage
      ? {view:coverage,resolveTarget:target,loadOp:'clear',storeOp:'discard'}
      : {view:target,loadOp:'clear',storeOp:'store'}]
    if(moving){
      colorAttachments.push(velocitySamples
        ? {view:velocitySamples,resolveTarget:velocities[offset],loadOp:'clear',storeOp:'discard'}
        : {view:velocities[offset],loadOp:'clear',storeOp:'store'})
    }
    const pass=enc.beginRenderPass({colorAttachments,
      depthStencilAttachment:{view:depth,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'discard'}})
    pass.setPipeline(paint)
    pass.setBindGroup(0,cars[offset])
    fleet.draw(pass,studio())
    pass.setPipeline(rims)
    pass.setBindGroup(0,wheelGroups[offset])
    pass.setVertexBuffer(0,wheels)
    pass.draw(mesh.length/4,studio()?4:16)
    if(!offset&&!studio()){
      pass.setPipeline(spray)
      pass.setBindGroup(0,droplets[ticks%2])
      // Tire spray, two rain populations and near-road rebound droplets.
      const drops=isMobile
        ? 16*24+(values[3]>0?24*28:0)
        : 16*320+(values[3]>0?2*96*112+48*48:0)
      pass.draw(4,drops)
    }
    pass.end()
  }
  if(new URLSearchParams(location.search).get('view')==='turntable')view.selectedIndex=4
  let rotation=Math.PI/4
  const studio=()=>view.selectedIndex===4
  let stopped=matchMedia('(prefers-reduced-motion: reduce)').matches
  let rate=1,steer=0,ticks=0,last=0,raf=0,fraction=0,reset=true,frameCount=0
  let contact=null,press=null
  function request(){
    if(!raf&&!document.hidden&&!failed)raf=requestAnimationFrame(render)
  }
  function lensSettings(){
    const time=ticks/90
    const i=Math.floor(time*5.2/20)%2*2
    const lamp=values[13+i*4]+values[46+i*4]-values[76]
    const depth=lamp>20?lamp-40:lamp
    // A planar reflection intersects the road between the camera and lamp.
    const puddle=Math.max(.93,depth*.46/(.46+values[45+i*4]))
    const nextDepth=depth+20+values[46+(2-i)*4]-values[46+i*4]
    const focus=focusDistance(focusMode.value,time,bounds($('#focus')),depth,puddle,nextDepth)
    return {
      ...dof(Number.isFinite(focus)?focus:8,focusMode.value==='off'?0:bounds(aperture)),
      ...bloom(bounds($('#threshold')),bounds(intensity))
    }
  }
  function write(binding,angle=0,frameRate=0,post=false){
    values.set([canvas.width,canvas.height,ticks/90,rain.valueAsNumber/100,studio()?rotation:steer,view.selectedIndex,
      ...(press??[99,99]),ticks%516961,fog.valueAsNumber/100,lighting.selectedIndex])
    fleet.pose(values,studio()?0:ticks/90,steer)
    if(binding===frame){
      values[76]=movingCamera.checked&&!studio()?dolly(ticks/90):0
      values[77]=Number(post)
      values[78]=isMobile?1:0
      const motion=history.sample({time:ticks/90,angle,frameRate,poses:values.subarray(12,28),
        camera:[0,.46,fleet.route+values[76]]})
      values[11]=Number(angle>0&&motion.some(v=>v!==0))
      values.set(motion,60)
    }
    device.queue.writeBuffer(binding.buffer,0,values)
  }
  function render(now){
    raf=0
    if(document.hidden||failed)return
    const scale=isMobile?Math.min(devicePixelRatio,.55):Math.min(devicePixelRatio,2,1920/Math.max(innerWidth,innerHeight))
    const w=Math.max(1,Math.round(innerWidth*scale)),h=Math.max(1,Math.round(innerHeight*scale))
    const angle=shutter.value==='custom'?Math.min(360,Math.max(0,degrees.valueAsNumber||0)):+shutter.value
    const post=!isMobile&&view.selectedIndex===0&&((focusMode.value!=='off'&&bounds(aperture)>0)||bounds(intensity)>0)
    const moving=!studio()&&(angle>0||post)
    const hasMoving=velocities&&velocities[0]!==street
    if(!display||canvas.width!==w||canvas.height!==h||hasMoving!==moving)resize(w,h,moving)
    if(post)optics.resize(w,h)
    const elapsed=last&&!stopped&&!studio()?(now-last)*rate:0
    const enc=device.createCommandEncoder()
    if(reset){
      dispatch(enc,seed,initial[ticks%2])
      reset=false
    }
    fraction+=isMobile?Math.min(2,elapsed*.022):Math.min(5,elapsed*.09)
    last=now
    const n=isMobile?Math.min(1,Math.floor(fraction)):Math.floor(fraction)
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
    write(frame,angle,elapsed>0&&elapsed<250?1000/elapsed:0,post)
    if(view.selectedIndex===0||studio()){
      fleet.update(values)
      drawCars(enc,street,0)
      if(!studio()&&(!isMobile||frameCount%3===0))drawCars(enc,mirror,1)
    }
    frameCount++
    const output=context.getCurrentTexture().createView()
    const pass=enc.beginRenderPass({colorAttachments:[{view:post?optics.target:output,loadOp:'clear',storeOp:'store'}]})
    pass.setPipeline(post?photograph:draw)
    pass.setBindGroup(0,display[Number(post)][ticks%2])
    pass.draw(3)
    pass.end()
    if(post)optics.encode(enc,output,lensSettings())
    device.queue.submit([enc.finish()])
    if(!stopped&&!studio())request()
  }
  function move(e){
    if(contact!==e.pointerId)return
    const x=(e.clientX-innerWidth/2)/innerHeight,y=e.clientY/innerHeight-.281
    const zoom=Math.min(1,.54+.34*innerWidth/innerHeight)
    if(studio()){
      rotation=dragAngle+(e.clientX-dragX)*Math.PI*2/innerWidth
    }else if(view.selectedIndex)press=[x*Math.min(7.5*innerHeight/innerWidth,12),(1-e.clientY/innerHeight)*12]
    else if(steering){
      steer=Math.max(-.52,Math.min(.65,1.7*(e.clientX/innerWidth-.5)))
      request()
    }
    else if(!stopped&&y>.035)press=[.46*x/y,.46*zoom/y+values[76]]
    else press=null
    request()
  }
  let steering=false,dragAngle=0,dragX=0
  const controls=$('details')
  controls.onkeydown=e=>{
    if(e.key!=='Escape')return
    controls.open=false
    $('summary').focus()
  }
  canvas.onpointerdown=e=>{
    controls.open=false
    if(!e.isPrimary||e.button!==0)return
    dragAngle=rotation;dragX=e.clientX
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
      if(studio())rotation+=e.key==='ArrowLeft'?-Math.PI/36:Math.PI/36
      else steer=Math.max(-.52,Math.min(.65,steer+(e.key==='ArrowLeft'?-.05:.05)))
      request()
    }
  }
  function update(){
    history.reset()
    last=0
    contact=press=null
    canvas.setAttribute('aria-label',studio()?'Drag or use arrow keys to rotate the car.':'Drag near the horizon or use arrow keys to steer. Touch the road to move water.')
    pause.textContent=stopped?'Resume':'Pause'
    $('p').textContent=[
      stopped?'Open Controls to compare lighting and fog on this frame.':'Drag near the headlights to steer. Touch a puddle to stir it.',
      'Brighter blue shows deeper water. White marks the tires.',
      'Arrows show where the water flows. Brighter streaks move faster.',
      'Gold shows raised pavement. Dark grooves collect water.',
      'Drag to rotate. Use the arrow keys for small turns.'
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
  fog.oninput=lighting.onchange=request
  shutter.onchange=()=>{
    $('#customShutter').hidden=shutter.value!=='custom'
    request()
  }
  degrees.oninput=request
  movingCamera.onchange=update
  focusMode.onchange=request
  for(const input of [aperture,intensity,$('#focus'),$('#threshold')])input.oninput=request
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
