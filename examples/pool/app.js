import {macroLens} from '../../web/macro-lens.js'
import './controls.bundle.js'
const $=s=>document.querySelector(s)
const canvas=$('canvas'), message=$('#message'), radio=$('ui-radio-group')
const dock=$('.dock'), root=document.documentElement, sweep=$('#sweep')
const rad=Math.PI/180, clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
const get=async path=>{
  const r=await fetch(path)
  if (!r.ok) throw Error(path+' '+r.status)
  return r
}
const binary=async name=>(await get('assets/'+name+'.bin')).arrayBuffer()
let views
const props=[
  ['az','Sun azimuth',0,359,1,'°'],['el','Sun elevation',24,88,1,'°'],
  ['clarity','Water clarity',.5,2,.01,'×'],['depth','Water depth',1.85,3.8,.01,' m'],
  ['amp','Wave amplitude',0,1.6,.01,'×']
]
let view=0, mode=1, live=true, state, tick=0, impulse=[0,0,0], reset=true
// The path-traced Moss view borrows the recorded Basin light.
const lightOf=i=>views[i].light??i
let dirty=true, relight=true, caustics=true, drag, frame=0, failed=false
let schedule=()=>{}
const coarse=matchMedia('(hover:none) and (pointer:coarse)')
// Until the first interaction the camera sways around its opening view.
let drifting=false, driftStart=0
function sway(){
  if(!drifting)return [0,0]
  const t=(performance.now()-driftStart)/1000
  return [9*Math.sin(t*.26),1.6*Math.sin(t*.19)]
}
function settle(){
  const [yaw,pitch]=sway()
  drifting=false
  state.yaw+=yaw;state.pitch=clamp(state.pitch+pitch,-84,89)
}
function restore(){
  drifting=false
  sweep.checked=false
  state=structuredClone(views[view])
  if(mode===2){
    const {az,el,depth,clarity,amp}=views[lightOf(view)]
    Object.assign(state,{az,el,depth,clarity,amp})
  }
  impulse=[0,0,0]; tick=0
  reset=caustics=relight=dirty=true
  refresh()
  schedule()
}
function refresh(){
  for(const [id,,,,step,unit] of props){
    const el=$('#'+id)
    el.value=state[id]; el.disabled=mode===2
    el.previousElementSibling.textContent=state[id].toFixed(step===1?0:2)+unit
  }
  document.querySelectorAll('nav button').forEach((b,i)=>b.setAttribute('aria-pressed',i===view))
  $('#play').textContent=live?'Pause waves':'Play waves'
  $('#play').disabled=sweep.disabled=mode===2
  $('#help').textContent=mode===2
    ? 'Recorded light and waves. Orbit freely or select a view to reset the camera.'
    : coarse.matches
      ? 'Drag to ripple. Use two fingers to orbit and pinch to zoom.'
      : 'Drag to ripple. Shift-drag or use arrow keys to orbit. Scroll to zoom.'
  $('#caption').textContent=mode===2
    ? 'The photon-traced reference. Its light and waves are recorded. Drag to orbit.'
    : coarse.matches
      ? 'Drag to make ripples. Use two fingers to look around.'
      : 'Drag to make ripples. Go underwater to see how the waves bend light.'
}
function camera(){
  const [yaw,pitch]=sway()
  const a=(state.yaw+yaw)*rad,b=(state.pitch+pitch)*rad
  const c=Math.cos(a),s=Math.sin(a),h=Math.cos(b),v=Math.sin(b)
  const forward=[-s*h,-v,-c*h],right=[c,0,-s],up=[-s*v,h,-c*v]
  // Only the overview needs fitting. Pulling back the submerged cameras
  // on a phone can move them through the water surface or a wall.
  const reach=view===0 ? state.radius*Math.max(1,Math.sqrt(1.3*canvas.clientHeight/canvas.clientWidth)) : state.radius
  const eye=state.target.map((x,i)=>x-reach*forward[i])
  eye[1]=Math.max(-state.depth+.12,eye[1])
  if(eye[1]<0) for(const i of [0,2])eye[i]=clamp(eye[i],-2.91,2.91)
  if(Math.abs(eye[1])<.025)eye[1]=eye[1]<0?-.025:.025
  return {eye,forward,right,up}
}
function orbit(x,y){
  state.yaw+=x;state.pitch=clamp(state.pitch+y,-84,89)
  dirty=true;schedule()
}
function drop(e){
  const {eye,forward,right,up}=camera()
  const box=canvas.getBoundingClientRect()
  if(!box.width||!box.height)return
  const u=(2*(e.clientX-box.left)-box.width)/box.height*.49
  const v=(1-2*(e.clientY-box.top)/box.height)*.49
  const dir=forward.map((x,i)=>x+right[i]*u+up[i]*v)
  if(Math.abs(dir[1])<1e-4)return
  // In Tiles the camera is submerged and looks away from the surface.
  // Stir the column above the selected floor tile in that case.
  const plane=eye[1]<0&&dir[1]<0 ? -state.depth : 0
  const t=(plane-eye[1])/dir[1]
  const x=eye[0]+t*dir[0], z=eye[2]+t*dir[2]
  if(t>0&&Math.max(Math.abs(x),Math.abs(z))<3){
    impulse=[x,z,e.type==='pointerdown'?-.042:-.012]
    if(!live){live=true;refresh()}
    dirty=true;schedule()
  }
}
function fail(e){
  if(failed)return
  failed=true
  root.toggleAttribute('data-unsupported',true)
  message.hidden=false
  const text=e.message || e
  message.textContent=text
  if(text==='WebGPU required'){
    const note=document.createElement('small')
    note.textContent='Open this page in a recent Chrome, Edge, or Safari with WebGPU enabled.'
    message.append(note)
  }else{
    const retry=document.createElement('button')
    retry.textContent='Reload'
    retry.onclick=()=>location.reload()
    message.append(retry)
    if(typeof e!=='string')console.error(e)
  }
}
async function start(){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter)return fail('WebGPU required')
  views=await (await get('assets/views.json')).json()
  for(const [id,title,min,max,step] of props){
    const label=document.createElement('label')
    label.innerHTML=title+'<output for="'+id+'"></output><input aria-label="'+title+'" id="'+id+'" type="range" min="'+min+'" max="'+max+'" step="'+step+'">'
    $('section').append(label)
    $('#'+id).oninput=e=>{
      settle()
      state[id]=+e.target.value
      if(id==='az')sweep.checked=false
      if(id==='clarity'||id==='el')relight=true
      if(id!=='clarity')caustics=true
      dirty=true;refresh();schedule()
    }
  }
  radio.addEventListener('valuechange',e=>{
    settle()
    mode=+e.detail.value
    if(mode===2){live=false;return restore()}
    caustics=relight=dirty=true; refresh(); schedule()
  })
  const show=i=>{view=i;live=false;restore()}
  const play=()=>{if(mode!==2){settle();live=!live;refresh();schedule()}}
  document.querySelectorAll('nav button').forEach((b,i)=>b.onclick=()=>show(i))
  $('#reset').onclick=restore
  $('#play').onclick=play
  sweep.onchange=()=>{
    settle()
    if(sweep.checked&&!live)play()
  }

  const pointers=new Map()
  let pinch=null
  function twoFinger(){
    const [a,b]=[...pointers.values()]
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)}
  }
  canvas.oncontextmenu=e=>e.preventDefault()
  canvas.onpointerdown=e=>{
    settle()
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if(pointers.size===2){
      drag=null
      pinch=twoFinger()
      return
    }
    if(!e.isPrimary)return
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,orbit:e.shiftKey||e.button!==0||mode===2||e.altKey}
    if(!drag.orbit)drop(e)
  }
  canvas.onpointermove=e=>{
    if(!pointers.has(e.pointerId))return
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if(pointers.size===2&&pinch){
      const next=twoFinger()
      orbit((pinch.x-next.x)*.32,(next.y-pinch.y)*.28)
      if(next.d>10&&pinch.d>10){
        state.radius=clamp(state.radius*(pinch.d/next.d),.5,12)
        dirty=true;schedule()
      }
      pinch=next
      return
    }
    if(!drag||e.pointerId!==drag.id||!canvas.hasPointerCapture(e.pointerId))return
    if(drag.orbit)orbit((drag.x-e.clientX)*.32,(e.clientY-drag.y)*.28)
    else drop(e)
    drag.x=e.clientX;drag.y=e.clientY
  }
  canvas.onlostpointercapture=e=>{
    pointers.delete(e.pointerId)
    if(pointers.size<2)pinch=null
    if(drag&&e.pointerId===drag.id){
      if(root.hasAttribute('data-bare')&&Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)<6)root.removeAttribute('data-bare')
      drag=null
    }
  }
  canvas.onwheel=e=>{e.preventDefault();settle();state.radius=clamp(state.radius*Math.exp(e.deltaY*.001),.5,12);dirty=true;schedule()}
  canvas.onkeydown=e=>{
    const deltas={ArrowRight:[5,0],ArrowLeft:[-5,0],ArrowUp:[0,5],ArrowDown:[0,-5]}
    if(deltas[e.key]){e.preventDefault();settle();orbit(...deltas[e.key])}
  }
  window.onkeydown=e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||e.target.matches('select'))return
    const key=e.key.toLowerCase()
    if(/^[1-3]$/.test(key))radio.api.setValue(String(key-1))
    else if(key==='['||key===']')show((view+(key===']'?1:views.length-1))%views.length)
    else if(key===' '&&!e.repeat&&!e.target.closest('button,ui-radio,input[type=checkbox]')){e.preventDefault();play()}
    else if(key==='r')restore()
    else if(key==='c')dock.api.toggle()
    else if(key==='escape'){root.removeAttribute('data-bare');dock.api.close()}
    else if(key==='h')root.toggleAttribute('data-bare')
  }
  restore()
  drifting=!matchMedia('(prefers-reduced-motion: reduce)').matches
  driftStart=performance.now()
  const gpu=await adapter.requestDevice(), queue=gpu.queue
  gpu.onuncapturederror=e=>fail(e.error)
  gpu.lost.then(()=>fail('GPU connection lost. Reload to resume.'))
  const ctx=canvas.getContext('webgpu'),format=navigator.gpu.getPreferredCanvasFormat()
  if(!ctx)return fail('WebGPU required')
  ctx.configure({device:gpu,format,alphaMode:'opaque'})
  const sources=await Promise.all(['../../web/caustics.wgsl','water.wgsl','moss.wgsl'].map(async path=>(await get(path)).text()))
  const code=sources.join('\n')
  const module=gpu.createShaderModule({code})
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error')
  if(errors.length)throw Error(errors.map(m=>m.lineNum+' '+m.message).join('\n'))
  const storage=GPUBufferUsage.STORAGE
  function buf(data,usage=storage){
    const buffer=gpu.createBuffer({size:data.byteLength||data,usage:usage|GPUBufferUsage.COPY_DST})
    if(data.byteLength)queue.writeBuffer(buffer,0,data)
    return {buffer}
  }
  const isMobile=innerWidth<=768||matchMedia('(pointer: coarse)').matches
  const msaaSamples=isMobile?1:4, causticSize=isMobile?128:384, causticSamples=isMobile?1:4
  const [initial,beamData,mediumData]=await Promise.all(['initial','beam','medium'].map(binary))
  const waves=[buf(initial.byteLength),buf(initial.byteLength)]
  const uniforms=buf(128,GPUBufferUsage.UNIFORM)
  const beam=buf(beamData),medium=buf(mediumData),mesh=buf(160*160*32)
  function tex(width,layers,extra){
    return gpu.createTexture({size:[width,width,layers],format:'rgba16float',
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|extra})
  }
  const rawFlux=tex(causticSize,5,GPUTextureUsage.RENDER_ATTACHMENT)
  const samples=causticSamples>1?gpu.createTexture({size:[causticSize,causticSize],format:'rgba16float',sampleCount:causticSamples,
    usage:GPUTextureUsage.RENDER_ATTACHMENT}).createView():null
  const field=tex(causticSize,10,GPUTextureUsage.STORAGE_BINDING)
  const volume=tex(128,3,GPUTextureUsage.STORAGE_BINDING)
  const lut=volume.createView(),light=field.createView()
  const layers=Array.from({length:5},(_,i)=>rawFlux.createView({dimension:'2d',baseArrayLayer:i,arrayLayerCount:1}))
  const sampler=addressModeU=>gpu.createSampler({minFilter:'linear',magFilter:'linear',addressModeU,addressModeV:addressModeU})
  const linear=sampler('clamp-to-edge'),periodic=sampler('repeat')
  const compute=entryPoint=>gpu.createComputePipeline({layout:'auto',compute:{module,entryPoint}})
  const smooth=compute('smoothFlux')
  const step=compute('stepWave'), displace=compute('beam'), scatter=compute('medium')
  const add={srcFactor:'one',dstFactor:'one',operation:'add'}
  const project=gpu.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'project'},multisample:{count:causticSamples},
    fragment:{module,entryPoint:'density',targets:[{format:'rgba16float',blend:{color:add,alpha:add}}]}})
  // Stones and moss draw first. The full-screen water sits at the far plane,
  // so samples they cover skip its volume integral.
  const scenic=(vertex,fragment,depth,cullMode='none')=>gpu.createRenderPipeline({layout:'auto',
    vertex:{module,entryPoint:vertex},fragment:{module,entryPoint:fragment,targets:[{format}]},
    primitive:{cullMode},multisample:{count:msaaSamples},
    depthStencil:{format:'depth32float',depthWriteEnabled:depth,depthCompare:depth?'greater':'greater-equal'}})
  const lens=isMobile?null:await macroLens(gpu,format)
  const screen=scenic('screen','shade',false)
  const carve=scenic('carve','chisel',true), blades=scenic('grow','leaf',true)
  const bind=(p,resources)=>bindOnly(p,p===smooth?resources:{0:uniforms,...resources})
  function bindOnly(p,resources){
    const entries=Object.entries(resources)
    return gpu.createBindGroup({layout:p.getBindGroupLayout(0),entries:entries.map(([binding,resource])=>({binding:+binding,resource}))})
  }
  const smoothGroup=bind(smooth,{7:rawFlux.createView(),10:periodic,11:light})
  const waveGroups=waves.map((src,i)=>bind(step,{1:src,2:waves[1-i]}))
  const beamGroups=waves.map(src=>bind(displace,{1:src,3:beam,5:mesh}))
  const pathGroup=bind(scatter,{3:medium,4:lut})
  const meshGroup=bind(project,{6:mesh})
  const plane=width=>gpu.createTexture({size:[width,width],format:'rgba16float',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING}).createView()
  const bed=plane(1024),canopy=plane(256)
  // One repeating 2 × 2 slab atlas. Only the final material needs mip levels.
  const stoneMap=gpu.createTexture({size:[1024,1024],format:'rgba16float',mipLevelCount:11,
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING})
  const level=baseMipLevel=>stoneMap.createView({baseMipLevel,mipLevelCount:1})
  const relief=stoneMap.createView()
  const stoneFilter=gpu.createSampler({minFilter:'linear',magFilter:'linear',mipmapFilter:'linear',
    addressModeU:'repeat',addressModeV:'repeat'})
  const limit=isMobile?4096:160000,candidates=768*768+49152*4
  const tufts=buf(limit*48),lit=buf(limit*48)
  const draws=buf(36,storage|GPUBufferUsage.INDIRECT|GPUBufferUsage.COPY_SRC)
  const sown=buf(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.INDIRECT)
  const plant=compute('plantBed'),sow=compute('sow'),cast=compute('castShade'),tend=compute('tend')
  const castGroup=bind(cast,{14:canopy})
  const tendGroup=bind(tend,{7:light,9:linear,10:periodic,15:canopy,17:draws,18:tufts,19:lit,20:sown})
  const carveGroup=bind(carve,{7:light,9:linear,10:periodic,15:canopy})
  const bladeGroup=bind(blades,{18:tufts,21:lit})
  const leaves=[]
  for(let i=0;i<50;i+=5)leaves.push(i,i+1,i+2,i+2,i+1,i+3,i+2,i+3,i+4)
  const leafGrid=buf(new Uint16Array(leaves),GPUBufferUsage.INDEX)
  queue.writeBuffer(draws.buffer,0,new Uint32Array([leaves.length,0,0,0,0,0,1,1,0]))
  {
    const enc=gpu.createCommandEncoder()
    const heights=plane(1024)
    const cut=compute('cutStone'),finish=compute('finishStone'),reduce=compute('reduceStone')
    const bake=[[cut,bindOnly(cut,{22:heights}),128,128],
      [finish,bindOnly(finish,{22:level(0),23:heights}),128,128]]
    for(let i=1;i<stoneMap.mipLevelCount;i++){
      const groups=Math.ceil((stoneMap.width>>i)/8)
      bake.push([reduce,bindOnly(reduce,{22:level(i),23:level(i-1)}),groups,groups])
    }
    for(const [pipe,group,x,y] of [...bake,[plant,bindOnly(plant,{12:bed}),128,128],
      [sow,bindOnly(sow,{9:linear,13:bed,16:tufts,17:draws,24:relief,25:stoneFilter}),64,candidates/4096]]){
      const pass=enc.beginComputePass()
      pass.setPipeline(pipe);pass.setBindGroup(0,group);pass.dispatchWorkgroups(x,y);pass.end()
    }
    enc.copyBufferToBuffer(draws.buffer,32,sown.buffer,0,4)
    enc.copyBufferToBuffer(draws.buffer,20,sown.buffer,4,12)
    queue.submit([enc.finish()])
  }
  const sceneGroups=waves.map(src=>bind(screen,{1:src,7:light,8:lut,9:linear,10:periodic,13:bed,15:canopy,24:relief,25:stoneFilter}))
  let msaa,depth
  const ids=[]
  const gridStep=isMobile?2:1
  for(let y=0;y<196;y+=gridStep)for(let x=0;x<196;x+=gridStep){
    const i=y*197+x
    ids.push(i,i+gridStep,i+197*gridStep,i+197*gridStep,i+gridStep,i+198*gridStep)
  }
  const grid=buf(new Uint16Array(ids),GPUBufferUsage.INDEX)
  let phase=0, loaded=-1
  async function reference(i){
    const [photons,paths]=await Promise.all([binary('photons'+i),binary('paths'+i)])
    if(failed||mode!==2||lightOf(view)!==i)return
    const raw=new Uint8Array(photons),path=new Float32Array(paths)
    const map=new Float16Array(causticSize*causticSize*10*4)
    if(causticSize===384){
      for(let j=0;j<raw.length;j+=3){
        for(let k=0;k<3;k++)map[j/3*4+k]=Math.expm1(raw[j+k]/83)
      }
    }else{
      for(let l=0;l<10;l++)for(let y=0;y<causticSize;y++)for(let x=0;x<causticSize;x++){
        const sy=Math.floor(y*384/causticSize), sx=Math.floor(x*384/causticSize)
        const dst=((l*causticSize+y)*causticSize+x)*4, src=((l*384+sy)*384+sx)*3
        for(let k=0;k<3;k++)map[dst+k]=Math.expm1(raw[src+k]/83)
      }
    }
    queue.writeTexture({texture:field},map,{bytesPerRow:causticSize*8,rowsPerImage:causticSize},[causticSize,causticSize,10])
    const pathsTexture=new Float16Array(128*128*3*4)
    for(let j=0;j<128*128;j++)for(let l=0;l<3;l++)for(let k=0;k<3;k++)
      pathsTexture[(l*128*128+j)*4+k]=path[j*12+l*3+k]
    queue.writeTexture({texture:volume},pathsTexture,{bytesPerRow:128*8,rowsPerImage:128},[128,128,3])
    loaded=i
  }
  const values=new Float32Array(32)
  let lastStep=0, raf=0, drawing=false, queued=false, inFlight=0
  schedule=()=>{
    if(failed||document.hidden)return
    if(drawing||inFlight>1){queued=true;return}
    if(!raf)raf=requestAnimationFrame(run)
  }
  function run(now){
    raf=0
    if(failed||document.hidden)return
    drawing=true
    draw(now).then(submitted=>{
      if(!submitted)drawing=false
      proceed()
    },fail)
  }
  function proceed(){
    if(queued||live||drifting||dirty){queued=false;schedule()}
  }
  document.addEventListener('visibilitychange',()=>{
    cancelAnimationFrame(raf);raf=0
    pointers.clear();pinch=drag=null
    if(!document.hidden){dirty=true;schedule()}
  })
  new ResizeObserver(()=>{dirty=true;schedule()}).observe(canvas)
  async function draw(now){
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(failed||document.hidden||!w||!h)return
    const scale=isMobile?Math.min(devicePixelRatio,.5):Math.min(devicePixelRatio,1920/w,1200/h)
    const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale))
    if(canvas.width!==width||canvas.height!==height){
      canvas.width=width;canvas.height=height
      dirty=true
    }
    if(mode===2&&loaded!==lightOf(view)){
      await reference(lightOf(view))
      if(failed||document.hidden||mode!==2||loaded!==lightOf(view))return
      dirty=true
    }
    if(drifting)dirty=true
    const advance=live && now-lastStep>=1000/65
    if(!dirty&&!advance)return
    if(reset){phase=0;queue.writeBuffer(waves[0].buffer,0,initial);reset=false}
    if(mode!==2)loaded=-1
    if(advance&&sweep.checked){
      state.az=(state.az+.6)%360
      const az=$('#az')
      az.value=Math.round(state.az)%360
      az.previousElementSibling.textContent=az.value+'°'
    }
    const {eye,forward,right,up}=camera()
    const a=state.az*rad,b=state.el*rad,c=Math.cos(b)
    const sun=[Math.sin(a)*c,Math.sin(b),Math.cos(a)*c,c/Math.sqrt(1.335**2-c*c)]
    values.set([...eye,.49,...forward,Math.hypot(...eye.map((x,i)=>x-state.target[i])),...right,canvas.width,...up,canvas.height,
      ...sun,state.depth,state.amp,1/state.clarity,mode,...impulse,tick,isMobile?1:0,causticSize,0,0])
    queue.writeBuffer(uniforms.buffer,0,values)
    const enc=gpu.createCommandEncoder()
    function dispatch(pipe,group,n,z=1){
      const pass=enc.beginComputePass()
      pass.setPipeline(pipe);pass.setBindGroup(0,group);pass.dispatchWorkgroups(n,n,z);pass.end()
    }
    if(advance&&(!isMobile||tick%2===0)){
      dispatch(step,waveGroups[phase],20);phase=1-phase
      impulse=[0,0,0]
    }
    if(advance){tick++;lastStep=now}
    const render=(view,pipe,group,resolveTarget)=>{
      const pass=enc.beginRenderPass({colorAttachments:[{view,resolveTarget,loadOp:'clear',storeOp:resolveTarget?'discard':'store',clearValue:[0,0,0,0]}]})
      pass.setPipeline(pipe);pass.setBindGroup(0,group);return pass
    }
    if(mode===1&&relight)dispatch(scatter,pathGroup,16)
    const updateCaustics=mode===1&&(caustics||(advance&&(!isMobile||tick%6===0)))
    if(updateCaustics){
      dispatch(displace,beamGroups[phase],20)
      for(let i=0;i<5;i++){
        const p=samples?render(samples,project,meshGroup,layers[i]):render(layers[i],project,meshGroup)
        p.setIndexBuffer(grid.buffer,'uint16');p.drawIndexed(ids.length,3,0,0,i*3);p.end()
      }
      dispatch(smooth,smoothGroup,causticSize/8,5)
    }
    const shade=caustics||(advance&&(!isMobile||tick%6===0))
    caustics=relight=dirty=false
    if(depth?.width!==canvas.width||depth.height!==canvas.height){
      msaa?.destroy();depth?.destroy()
      const target=format=>gpu.createTexture({size:[canvas.width,canvas.height],format,sampleCount:msaaSamples,
        usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TRANSIENT_ATTACHMENT})
      msaa=msaaSamples>1?target(format):null
      depth=target('depth32float')
    }
    if(shade)dispatch(cast,castGroup,32)
    const garden=eye[1]>0
    if(garden&&(!isMobile||tick%4===0||!frame)){
      enc.clearBuffer(draws.buffer,4,4)
      const pass=enc.beginComputePass()
      pass.setPipeline(tend);pass.setBindGroup(0,tendGroup)
      pass.dispatchWorkgroupsIndirect(sown.buffer,4);pass.end()
    }
    const swapView=ctx.getCurrentTexture().createView()
    const colorAttach=msaa
      ? {view:msaa.createView(),resolveTarget:lens.target(canvas.width,canvas.height),loadOp:'clear',storeOp:'discard',clearValue:[0,0,0,1]}
      : {view:swapView,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,1]}
    const pass=enc.beginRenderPass({
      colorAttachments:[colorAttach],
      depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthStoreOp:'discard',depthClearValue:0}})
    if(garden){
      pass.setPipeline(carve);pass.setBindGroup(0,carveGroup);pass.draw((isMobile?18*10:72*40)*6,9)
      pass.setPipeline(blades);pass.setBindGroup(0,bladeGroup)
      pass.setIndexBuffer(leafGrid.buffer,'uint16');pass.drawIndexedIndirect(draws.buffer,0)
    }
    pass.setPipeline(screen);pass.setBindGroup(0,sceneGroups[phase]);pass.draw(3)
    pass.end()
    if(lens)lens.develop(enc,swapView)
    const submittedMode=mode
    queue.submit([enc.finish()])
    // Two frames may overlap on the GPU, so one slow frame does not skip a refresh.
    inFlight++;drawing=false
    proceed()
    await queue.onSubmittedWorkDone()
    inFlight--
    if(failed)return true
    message.hidden=true
    canvas.dataset.frame=String(++frame)
    canvas.dataset.mode=String(submittedMode)
    return true
  }
  schedule()
}
start().catch(fail)
