import {loadRelic} from '../../web/relic.js'

const canvas=document.querySelector('canvas'), message=document.querySelector('output')
let stopped=false
function fail(error){
  stopped=true
  message.textContent=error.message
  console.error(error)
}

async function start(){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter){message.textContent='WebGPU required';return}
  const device=await adapter.requestDevice()
  device.onuncapturederror=e=>fail(e.error)
  device.lost.then(()=>fail(Error('WebGPU device lost. Reload to resume.')))
  const context=canvas.getContext('webgpu'),format=navigator.gpu.getPreferredCanvasFormat()
  context.configure({device,format})
  const net=await loadRelic('../../web/volume/model/relic.json',device)
  const module=device.createShaderModule({code:net.tally+'\n'+await (await fetch('sky.wgsl')).text()})
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error')
  if(errors.length)throw Error(errors.map(m=>m.lineNum+' '+m.message).join('\n'))
  const compute=entryPoint=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})
  const render=(entryPoint,target)=>device.createRenderPipelineAsync({layout:'auto',
    vertex:{module,entryPoint:'full'},fragment:{module,entryPoint,targets:[{format:target}]}})
  const [phase,form,march]=await Promise.all([
    compute('phase'),compute('form'),render('march',format)])
  const bind=(pipeline,resources)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:Object.entries(resources).map(([key,resource])=>({binding:+key,resource}))})
  const field=size=>device.createTexture({size,dimension:'3d',format:'rgba16float',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING}).createView()
  const light=field([64,64,16]),bank=field([144,72,144])
  const noise=device.createTexture({size:[64,64,64],dimension:'3d',format:'r8unorm',
    usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING})
  const data=new Uint8Array(64**3)
  let seed=971
  for(let i=0;i<data.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    data[i]=seed>>>24
  }
  device.queue.writeTexture({texture:noise},data,{bytesPerRow:64,rowsPerImage:64},[64,64,64])
  const linear={minFilter:'linear',magFilter:'linear'}
  const repeat=device.createSampler({...linear,addressModeU:'repeat',addressModeV:'repeat',addressModeW:'repeat'})
  const bake=device.createCommandEncoder()
  const pass=bake.beginComputePass()
  pass.setPipeline(phase)
  pass.setBindGroup(0,bind(phase,{0:{buffer:net.uniform},1:light}))
  pass.dispatchWorkgroups(16,16,4)
  pass.end()
  device.queue.submit([bake.finish()])
  const params=device.createBuffer({size:64,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.UNIFORM})
  const shared={2:noise.createView(),3:repeat,5:{buffer:params}}
  const sampler=device.createSampler(linear)
  const shape=bind(form,{...shared,4:bank})
  const scene=bind(march,{...shared,6:sampler,7:bank,8:light})
  function resize(){
    const scale=Math.min(devicePixelRatio,1920/canvas.clientWidth,1920/canvas.clientHeight)
    canvas.width=Math.max(1,Math.round(canvas.clientWidth*scale))
    canvas.height=Math.max(1,Math.round(canvas.clientHeight*scale))
  }
  resize()
  addEventListener('resize',()=>{resize();draw(time)})
  let time=0,last=performance.now(),manual=false,paused=location.search.includes('fixed')
  let eye,yaw,pitch,heading,speed=0
  const stats=window.clouds={frames:0,draw,ready:()=>device.queue.onSubmittedWorkDone()}
  function draw(t){
    if(!manual){
      // The two legs curve around opposite sides of the outer banks.
      const a=(t-3.6)*.32
      eye=[Math.sin(a)**2*(3.8*Math.sin(a)+1.35*Math.cos(a)),.1+.35*Math.sin(a*2),7*Math.sin(a)]
      yaw=Math.atan2(-.72*eye[0]+.65*Math.sin(a)**2*Math.cos(a),5.8*Math.cos(a))
      pitch=.055*Math.cos(2*a)
      heading=yaw
    }
    device.queue.writeBuffer(params,0,new Float32Array([canvas.width,canvas.height,t,0,
      ...eye,1,Math.sin(yaw),Math.cos(yaw),Math.sin(pitch),Math.cos(pitch),
      Math.sin(heading),Math.cos(heading),0,0]))
    const encoder=device.createCommandEncoder()
    const evolve=encoder.beginComputePass()
    evolve.setPipeline(form)
    evolve.setBindGroup(0,shape)
    evolve.dispatchWorkgroups(36,18,36)
    evolve.end()
    const pass=encoder.beginRenderPass({colorAttachments:[{
      view:context.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}]})
    pass.setPipeline(march)
    pass.setBindGroup(0,scene)
    pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
    stats.frames++
  }
  const keys=new Set(),touches=new Map()
  function fly(forward,side,up){
    if(forward||side)heading=yaw+Math.atan2(side,forward)
    eye[0]+=forward*Math.sin(yaw)*Math.cos(pitch)+side*Math.cos(yaw)
    eye[1]+=up+forward*Math.sin(pitch)
    eye[2]+=forward*Math.cos(yaw)*Math.cos(pitch)-side*Math.sin(yaw)
  }
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId)
    touches.set(e.pointerId,e)
    manual=true
  }
  canvas.onlostpointercapture=e=>touches.delete(e.pointerId)
  canvas.onpointermove=e=>{
    const old=touches.get(e.pointerId)
    if(!old)return
    touches.set(e.pointerId,e)
    const other=[...touches.values()].find(p=>p!==e)
    if(other){
      const distance=p=>Math.hypot(p.clientX-other.clientX,p.clientY-other.clientY)
      fly((distance(e)-distance(old))*.015,0,0)
    }else{
      if(e.shiftKey)fly(3,0,0)
      yaw-=(e.clientX-old.clientX)*.005
      pitch=Math.max(-1.52,Math.min(1.52,pitch+(e.clientY-old.clientY)*.005))
      if(e.shiftKey){fly(-3,0,0);heading=yaw}
    }
    if(paused)draw(time)
  }
  canvas.onwheel=e=>{
    manual=true
    fly(-e.deltaY*.004,0,0)
    if(paused)draw(time)
  }
  addEventListener('keydown',e=>{
    if(e.code==='Space'&&!e.repeat)paused=!paused
    if(e.code==='KeyR'){manual=false;time=0;speed=0;draw(time)}
    if(/^Key[WASDQE]$/.test(e.code)){manual=true;keys.add(e.code)}
  })
  addEventListener('keyup',e=>keys.delete(e.code))
  addEventListener('blur',()=>keys.clear())
  const axis=(a,b)=>Number(keys.has('Key'+a))-Number(keys.has('Key'+b))
  function tick(now){
    if(stopped)return
    const dt=Math.min(.05,(now-last)*.001)
    last=now
    if(!paused)time+=dt
    if(manual){
      speed+=(axis('W','S')*2.4-speed)*(1-Math.exp(-10*dt))
      if(Math.abs(speed)<.001)speed=0
      fly(dt*speed,dt*2*axis('D','A'),dt*2*axis('E','Q'))
    }
    if(!paused||keys.size||speed)draw(time)
    requestAnimationFrame(tick)
  }
  draw(time)
  if(!stopped)message.textContent=''
  requestAnimationFrame(tick)
}
start().catch(fail)
