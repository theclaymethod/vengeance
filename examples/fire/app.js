import {loadRelic} from '../../web/relic.js'
const $=s=>document.querySelector(s), canvas=$('canvas'), status=$('output')
let stopped=false
function fail(e){
 stopped=true
 document.body.classList.add('fail')
 status.hidden=false
 status.textContent=e.message
 console.error(e)
}
async function start(){
 const params=new URLSearchParams(location.search)
 document.body.classList.toggle('clean',params.has('clean'))
 const fixed=params.has('fixed')
 const stopAt=Number(params.get('frames'))
 let frames=0
 const adapter=await navigator.gpu?.requestAdapter()
 if(!adapter){document.body.classList.add('fail');status.textContent='WebGPU required';return}
 const timed=adapter.features.has('timestamp-query')
 const device=await adapter.requestDevice({requiredFeatures:timed?['timestamp-query']:[]})
 device.onuncapturederror=e=>fail(e.error)
 device.lost.then(()=>fail(Error('Graphics device lost. Reload to resume.')))
 const ctx=canvas.getContext('webgpu'),format=navigator.gpu.getPreferredCanvasFormat()
 ctx.configure({device,format})
 const net=await loadRelic('../../web/volume/model/relic.json',device)
 const module=device.createShaderModule({code:net.tally+'\n'+await (await fetch('fire.wgsl')).text()})
 const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error')
 if(errors.length)throw Error(errors.map(m=>m.lineNum+' '+m.message).join('\n'))
 const compute=entryPoint=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})
 const render=(vs,fs,blend)=>device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:vs},fragment:{module,entryPoint:fs,targets:[{format:fs==='film'?format:'rgba16float',blend}]}})
 const [shrink,film,sim,lit,scene,embers]=await Promise.all([render('full','shrink'),render('full','film'),compute('advect'),compute('illuminate'),render('full','view'),render('sparks','coal',{color:{srcFactor:'one',dstFactor:'one'},alpha:{}})])
 const linear=device.createSampler({minFilter:'linear',magFilter:'linear'})
 const volume=n=>[0,1].map(()=>device.createTexture({size:[n,n,n],dimension:'3d',format:'rgba16float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING}).createView())
 const gas=volume(64),lights=[volume(32),volume(32)]
 const uniforms=[0,1].map(()=>device.createBuffer({size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}))
 const bind=(pipeline,map)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:Object.entries(map).map(([k,v])=>({binding:+k,resource:v instanceof GPUBuffer?{buffer:v}:v}))})
 // Deterministic lattice, interpolated by the device's trilinear sampler.
 const lattice=new Uint8Array(64**3*4)
 let seed=4281
 for(let i=0;i<lattice.length;i++){
  seed=(Math.imul(1664525,seed)+1013904223)>>>0
  lattice[i]=seed>>>24
 }
 const noise=device.createTexture({size:[64,64,64],dimension:'3d',format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
 device.queue.writeTexture({texture:noise},lattice,{bytesPerRow:256,rowsPerImage:64},[64,64,64])
 const flow={9:noise.createView(),10:device.createSampler({minFilter:'linear',magFilter:'linear',addressModeU:'repeat',addressModeV:'repeat',addressModeW:'repeat'})}
 const groups=[0,1].map(i=>({
  sim:bind(sim,{...flow,1:uniforms[0],2:linear,3:gas[i],4:gas[1-i]}),
  light:lights.map((pair,j)=>bind(lit,{0:net.uniform,1:uniforms[j],2:linear,3:gas[i],5:pair[1-i],6:pair[i]})),
  scene:bind(scene,{...flow,1:uniforms[0],2:linear,3:gas[i],7:lights[1][i],8:lights[0][i]})
 }))
 const sparkGroup=gas.map(v=>bind(embers,{1:uniforms[0],2:linear,3:v}))
 let t=0,idx=0,mode=0,angle=.76,distance=2.39,height=.255,flight=0,wind=0,paused=false,valid=false,raf=0,last=0,dirty=true
 const query=timed&&device.createQuerySet({type:'timestamp',count:2})
 const resolve=timed&&device.createBuffer({size:16,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC})
 const buffer=timed&&device.createBuffer({size:16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST})
 const timings=[[],[],[],[]]
 let hdr,levels,filters,display
 function resize(w,h){
  hdr?.destroy()
  canvas.width=w;canvas.height=h
  const mipLevelCount=Math.min(7,1+Math.floor(Math.log2(Math.max(w,h))))
  hdr=device.createTexture({size:[w,h],format:'rgba16float',mipLevelCount,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING})
  levels=Array.from({length:mipLevelCount},(_,baseMipLevel)=>hdr.createView({baseMipLevel,mipLevelCount:1}))
  filters=levels.slice(0,-1).map(v=>bind(shrink,{2:linear,11:v}))
  display=bind(film,{1:uniforms[0],2:linear,11:levels[0],12:hdr.createView({baseMipLevel:Math.min(1,mipLevelCount-1)})})
 }
 let pending=false
 function draw(dt,warm=0){
  const scale=Math.min(devicePixelRatio,1920/Math.max(innerWidth,innerHeight))
  const w=Math.round(innerWidth*scale),h=Math.round(innerHeight*scale)
  if(!w||!h)return
  if(!hdr||w!==canvas.width||h!==canvas.height)resize(w,h)
  t+=dt
  if(params.has('orbit')&&!flight)angle+=dt*.26
  if(flight){
   flight+=dt*.65
   angle+=dt*.46
   distance=2.39-2.20*Math.sin(Math.min(Math.PI,flight))**2
   if(flight>=Math.PI)stopFlight()
  }
  const x=Math.sin(angle),z=Math.cos(angle)
  const eye=[x*distance,height-.52*(1-distance/2.39),z*distance,t]
  const lamp=[.52*Math.cos(t*1.35),-.48+.26*Math.sin(t*2),.52*Math.sin(t*1.35)]
  for(const j of [0,1])device.queue.writeBuffer(uniforms[j],0,new Float32Array([...eye,-x*.35,-.26,-z*.35,dt,...lamp,j,w,h,Math.min(.90,.42+.50*w/h),mode,wind,+valid,0,0]))
  const enc=device.createCommandEncoder()
  const measure=timed&&!pending&&!warm&&dt>0
  const pass=enc.beginComputePass(measure?{timestampWrites:{querySet:query,beginningOfPassWriteIndex:0}}:{})
  function run(pipeline,group,n){
   pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(n,n,n)
  }
  for(let n=warm+(dt>0);n>0;n--){run(sim,groups[idx].sim,16);idx=1-idx}
  if(mode!==0)run(lit,groups[idx].light[0],8)
  if(mode!==1)run(lit,groups[idx].light[1],8)
  pass.end()
  const begin=(view,final=false)=>enc.beginRenderPass({
   colorAttachments:[{view,loadOp:'clear',storeOp:'store'}],
   timestampWrites:final&&measure?{querySet:query,endOfPassWriteIndex:1}:undefined
  })
  const rp=begin(levels[0])
  rp.setPipeline(scene);rp.setBindGroup(0,groups[idx].scene);rp.draw(3)
  if(mode!==3){rp.setPipeline(embers);rp.setBindGroup(0,sparkGroup[idx]);rp.draw(6,320)}
  rp.end()
  for(let i=0;i<levels.length;i++){
   const final=i===filters.length
   const pass=begin(final?ctx.getCurrentTexture().createView():levels[i+1],final)
   pass.setPipeline(final?film:shrink)
   pass.setBindGroup(0,final?display:filters[i])
   pass.draw(3)
   pass.end()
  }
  if(measure){enc.resolveQuerySet(query,0,2,resolve,0);enc.copyBufferToBuffer(resolve,0,buffer,0,16)}
  device.queue.submit([enc.finish()])
  valid=dt>0
  if(measure){
   pending=true
   const series=timings[mode]
   buffer.mapAsync(GPUMapMode.READ).then(()=>{
    const [a,b]=new BigUint64Array(buffer.getMappedRange())
    if(b>a){series.push(Number(b-a)/1e6);if(series.length>180)series.shift()}
    buffer.unmap();pending=false
   }).catch(fail)
  }
 }
 const press=(el,on)=>el.setAttribute('aria-pressed',on)
 function stopFlight(){flight=0;press($('#fly'),false)}
 function wake(){
  if(!raf&&!document.hidden&&!stopped)raf=requestAnimationFrame(frame)
 }
 function refresh(){valid=false;dirty=true;wake()}
 function frame(now){
  raf=0
  if(stopped||document.hidden)return
  if(!paused||dirty)draw(paused?0:fixed?1/60:Math.min(.033,(now-last)/1000))
  last=now;dirty=false
  if(!paused && ++frames===stopAt){paused=true;$('#pause').textContent='Resume'}
  if(!paused)wake()
 }
 const buttons=[...document.querySelectorAll('nav:first-child button')]
 buttons.forEach((b,i)=>b.onclick=()=>{
  mode=i;buttons.forEach(el=>press(el,el===b))
  $('header span').textContent=['Drag to orbit · Scroll or pinch to move','Numerical scattering','Neural left · Numerical right','Orange excess · Blue deficit'][i]
  refresh()
 })
 function pause(on){paused=on;$('#pause').textContent=on?'Resume':'Pause';last=performance.now();refresh()}
 $('#pause').onclick=()=>pause(!paused)
 $('#fly').onclick=()=>{
  if(flight)stopFlight()
  else{flight=.001;press($('#fly'),true);pause(false)}
 }
 $('#wind').onclick=()=>{wind=wind?0:.44;press($('#wind'),!!wind);refresh()}
 const points=new Map()
 const span=()=>{const [a,b]=points.values();return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)}
 const zoom=f=>{stopFlight();distance=Math.max(.14,Math.min(4,distance*f));refresh()}
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);points.set(e.pointerId,e)}
 canvas.onlostpointercapture=e=>points.delete(e.pointerId)
 canvas.onpointermove=e=>{
  const prev=points.get(e.pointerId)
  if(!prev)return
  const d=points.size===2?span():0
  points.set(e.pointerId,e)
  if(d)return zoom(d/Math.max(1,span()))
  stopFlight();angle-=(e.clientX-prev.clientX)*.007
  height=Math.max(-.4,Math.min(1.4,height+(e.clientY-prev.clientY)*.006));refresh()
 }
 canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(e.deltaY*.001))}
 window.onresize=refresh
 document.onvisibilitychange=()=>{cancelAnimationFrame(raf);raf=0;last=performance.now();refresh()}
 window.fire={timings,get frames(){return frames},get time(){return t},get camera(){return [angle,height,distance]}}
 if(params.get('mode')==='numerical')buttons[1].click()
 if(params.has('flight'))$('#fly').click()
 draw(.026,80);status.hidden=true;last=performance.now();wake()
}
start().catch(fail)
