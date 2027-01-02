import {configureCanvas, shaderSource} from '../../web/gpu.js'
import {loadRelic, openDevice} from '../../web/relic.js'
import {grove,ground,path,pebble} from './grove.js'
import {buildTruck,Truck} from './truck.js'

const query=new URLSearchParams(location.search), filming=query.has('film')
const isMobile=!filming&&(innerWidth<=768||matchMedia('(pointer: coarse)').matches)
const clayMode=query.get('clay')??'4920'
const clayActive=clayMode!=='off'&&clayMode!=='base'
const claySlip=clayMode==='off'?0:Math.min(.6,Math.max(0,parseFloat(query.get('slip')??'.15')||0))
const clayMoisture=Math.min(1,Math.max(.2,parseFloat(query.get('moisture')??'.8')||.8))
let light
const canvas=document.querySelector('canvas'), status=document.querySelector('output'), nav=document.querySelector('nav')
const slider=document.querySelector('input[type=range]'), choices=document.querySelectorAll('input[name=light]'), sound=document.querySelector('#sound'), cruise=document.querySelector('#cruise'), scaleBtn=document.querySelector('#scale')
const mix=(a,b,t)=>a+(b-a)*t
const clamp=(a,b,c)=>Math.min(c,Math.max(a,b))
const smooth=t=>t*t*(3-2*t)

// Each light is a sun position, a headlight strength, a palette and one 312 B adapter over the shared trunk.
// Rows follow the seven vec4 fields at the end of Frame in common.wgsl. The fourth column is
// lamp power, fog density, bloom, haze amount, exposure, saturation and shaft amount.
const LIGHTS={
  mist:{azimuth:-38,elevation:.9,beam:0,palette:[
    [.7,.69,.67,0],[1,.99,.96,.035],[.4,.33,.25,.012],[.86,.83,.76,.12],
    [1.36,1.35,1.33,.98],[.5,.43,.36,.8],[1,1,.99,.05]]},
  golden:{azimuth:23,elevation:.29,beam:0,palette:[
    [4.4,2.85,1.4,0],[.82,.72,.58,.028],[.52,.39,.27,.075],[1.9,1.16,.55,1],
    [1.6,1.4,1.12,.95],[.62,.46,.3,1.02],[1.04,1,.93,.52]]},
  dawn:{azimuth:52,elevation:.17,beam:.32,palette:[
    [2.0,1.35,1.22,0],[.5,.56,.72,.05],[.6,.46,.46,.05],[1.35,.86,.72,.9],
    [.7,.76,.98,.76],[.3,.26,.28,.9],[.99,.98,1.03,.5]]},
  dusk:{azimuth:-16,elevation:.1,beam:1,palette:[
    [2.0,.85,.38,1],[.1,.15,.3,.034],[.19,.13,.16,.09],[.95,.36,.14,.75],
    [.34,.44,.76,1.08],[.15,.11,.13,.94],[.94,.97,1.09,.3]]}
}

function setLight(name){
  light=name
  for(const c of choices)c.checked=c.value===name
  slider.value=LIGHTS[name].azimuth
}
for(const c of choices){
  c.onchange=()=>setLight(c.value)
  c.onclick=e=>{if(e.detail)c.blur()}
}

let audio, motor
sound.onclick=async()=>{
  sound.disabled=true
  try{
    if(!audio){
      audio=new AudioContext()
      await audio.audioWorklet.addModule('./bed.js')
      motor=new AudioWorkletNode(audio,'forest',{outputChannelCount:[2]})
      motor.connect(audio.destination)
      await audio.resume()
    }else if(audio.state==='running')await audio.suspend()
    else await audio.resume()
    sound.textContent=audio.state==='running'?'Sound on':'Sound off'
    sound.setAttribute('aria-pressed',audio.state==='running')
  }catch(e){status.textContent=e.message;console.error(e)}
  finally{sound.disabled=false}
}

let cruising=filming||!matchMedia('(prefers-reduced-motion: reduce)').matches
function setCruise(on){
  cruising=on
  cruise.textContent=on?'Cruise on':'Cruise off'
  cruise.setAttribute('aria-pressed',on)
}
setCruise(cruising)
cruise.onclick=()=>setCruise(!cruising)

let macroTarget=query.get('macro')==='1'||query.get('scale')==='macro'?1:0
let macroPhase=macroTarget
function setMacro(on){
  macroTarget=on?1:0
  scaleBtn.textContent=on?'Macro RC':'Full Size'
  scaleBtn.setAttribute('aria-pressed',on)
}
setMacro(!!macroTarget)
scaleBtn.onclick=()=>setMacro(!macroTarget)

let orbit=.33,pitch=.19,stickX=0,stickZ=0
const keys=new Set(), pointers=new Map()
const axis=(plus,minus)=>plus.some(k=>keys.has(k))-minus.some(k=>keys.has(k))
const driving=['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowLeft','ArrowDown','ArrowRight']
function takeWheel(){
  if(cruising)setCruise(false)
  status.classList.add('done')
}
addEventListener('keydown',e=>{
  if(!driving.includes(e.code)||e.target.matches('input')&&e.code.startsWith('Arrow')||e.metaKey||e.ctrlKey||e.altKey)return
  e.preventDefault()
  keys.add(e.code)
  takeWheel()
})
addEventListener('keyup',e=>keys.delete(e.code))
addEventListener('blur',()=>{keys.clear();stickX=stickZ=0})
slider.onpointerup=()=>slider.blur()
const lightPanel=document.querySelector('details')
lightPanel.onkeydown=e=>{
  if(e.key!=='Escape')return
  lightPanel.open=false
  lightPanel.querySelector('summary').focus()
}
canvas.onpointerdown=e=>{
  lightPanel.open=false
  canvas.setPointerCapture(e.pointerId)
  const move=e.pointerType==='touch'&&e.clientX<innerWidth/2
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,move})
  if(move)takeWheel()
}
canvas.onpointermove=e=>{
  const p=pointers.get(e.pointerId)
  if(!p)return
  const dx=e.clientX-p.x,dy=e.clientY-p.y
  if(p.move){
    stickX=clamp(-1,dx/65,1);stickZ=clamp(-1,-dy/65,1)
  }else{
    orbit-=dx*.006;pitch=clamp(.02,pitch+dy*.003,.62)
    p.x=e.clientX;p.y=e.clientY
  }
}
canvas.onlostpointercapture=e=>{
  if(pointers.get(e.pointerId)?.move)stickX=stickZ=0
  pointers.delete(e.pointerId)
}

// The lens smoothly interpolates between wide deep-focus 4x4 framing and low telephoto 1/10 macro RC framing.
class Chase{
  constructor(truck,macro=0){this.yaw=truck.yaw;this.x=truck.x;this.y=truck.y;this.z=truck.z;this.follow(truck,0,orbit,pitch,macro)}
  follow(truck,dt,orbit,pitch,macro=0){
    const ease=rate=>1-Math.exp(-rate*dt)
    const reach=mix(5.4,6.4,macro)
    const turn=truck.yaw-this.yaw
    this.yaw+=Math.atan2(Math.sin(turn),Math.cos(turn))*ease(1.5)
    this.x+=(truck.x-this.x)*ease(14);this.z+=(truck.z-this.z)*ease(14);this.y+=(truck.y-this.y)*ease(5)
    const a=this.yaw-orbit,s=Math.sin(a),c=Math.cos(a)
    const back=this.z-c*reach,edge=path(back)
    const side=clamp(edge-2.6,this.x-s*reach,edge+2.6)-this.x
    const deep=Math.max(reach*Math.abs(c),Math.sqrt(Math.max(0,3.3*3.3-side*side)))*(c<0?1:-1)
    this.side=mix(this.side??side,side,ease(9));this.deep=mix(this.deep??deep,deep,ease(9))
    const x=this.x+this.side,z=this.z+this.deep,d=Math.hypot(this.side,this.deep)
    const aimY=mix(.61,.56,macro)
    const aim=[this.x-this.side/d*.3-this.deep/d*.1,this.y+aimY,this.z-this.deep/d*.3+this.side/d*.1]
    const pitchEff=Math.max(.02,pitch-.045*macro)
    let height=Math.max(ground(x,z)+mix(.30,.20,macro),this.y+aimY+Math.sin(pitchEff)*d)
    for(let i=1;i<10;i++){
      const u=i/12,hump=ground(x+(this.x-x)*u,z+(this.z-z)*u)
      height=Math.max(height,(hump-u*(this.y-.02))/(1-u)+.1)
    }
    this.height=mix(this.height??height,height,ease(4))
    const eye=[x,this.height,z]
    const look=aim.map((v,i)=>v-eye[i]),l=Math.hypot(...look)
    this.before=this.now
    const forward=look.map(v=>v/l),flat=Math.hypot(forward[0],forward[2])
    const right=[forward[2]/flat,0,-forward[0]/flat]
    const up=[forward[1]*right[2]-forward[2]*right[1],forward[2]*right[0]-forward[0]*right[2],forward[0]*right[1]-forward[1]*right[0]]
    const portrait=clamp(.52,canvas.width/canvas.height/1.5,1)
    const focalBase=mix(2.38,4.35,macro)
    this.now={eye,right,up,forward,focal:focalBase*Math.max(.55,d/reach)*portrait,focus:l-mix(.45,.20,macro)}
    this.before??=this.now
  }
}

async function start(){
  const device = await openDevice()
  let lost=false
  device.lost.then(info=>{lost=true;if(info.reason!=='destroyed')status.textContent='The graphics device was lost. Reload to keep driving.'})
  const format=navigator.gpu.getPreferredCanvasFormat()
  const context=configureCanvas(canvas,device,format)
  const source=name=>shaderSource(`./${name}.wgsl`)
  const names=Object.keys(LIGHTS)
  const useInt8=clayMode==='4920'
  const [fields,ridge,clayCode,clayBytes,common,...parts]=await Promise.all([
    Promise.all(names.map(name=>loadRelic(`./model/${name}/relic.json`,device))),
    loadRelic('./model/relief/relic.json',device),
    useInt8?shaderSource('./clay/int8.wgsl'):clayMode==='fit'?shaderSource('./clay/residual.wgsl'):Promise.resolve('fn clayDelta(height:f32,side:f32,travel:f32)->f32{return 0.;}\n'),
    useInt8?fetch('./clay/4920.int8.bin').then(r=>{if(!r.ok)throw Error('Failed to load clay weights');return r.arrayBuffer()}):Promise.resolve(null),
    ...['common','mud','scene','light','lens'].map(source)])
  const [mudCode,scene,lighting,lens]=await Promise.all(parts.map(async(code,i)=>{
    const prefix=i===2?fields[0].tally+'\n':''
    const suffix=i===0?'\n'+clayCode:''
    const module=device.createShaderModule({code:prefix+common+code+suffix})
    for(const m of (await module.getCompilationInfo()).messages)
      if(m.type==='error')throw Error(`${['mud','scene','light','lens'][i]} ${m.lineNum}: ${m.message}`)
    return module
  }))

  const U=GPUBufferUsage,T=GPUTextureUsage
  // The learned relief tile is decoded once; the mud and water sample it as a normal map.
  async function decode(field,size){
    const module=device.createShaderModule({code:field.tally+`
@group(0) @binding(1) var atlas:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8)
fn bake(@builtin(global_invocation_id) id:vec3u){
  let r=neural(Patch((vec2f(id.xy)+.5)/${size}.));
  textureStore(atlas,id.xy,vec4f(r.tilt,r.height,r.roughness));
}`})
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'bake'}})
    const view=device.createTexture({size:[size,size],format:'rgba16float',usage:T.STORAGE_BINDING|T.TEXTURE_BINDING}).createView()
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[{binding:0,resource:{buffer:field.uniform}},{binding:1,resource:view}]}))
    pass.dispatchWorkgroups(size/8,size/8);pass.end()
    device.queue.submit([encoder.finish()])
    return view
  }
  function buffer(data,usage){
    const b=device.createBuffer({size:data.byteLength,usage:usage|U.COPY_DST})
    device.queue.writeBuffer(b,0,data)
    return b
  }
  const texture=(width,height,format,usage,mipLevelCount=1)=>
    device.createTexture({size:[width,height],format,mipLevelCount,usage:usage|T.TEXTURE_BINDING})
  function upload(image,format){
    const levels=Math.log2(Math.min(image.width,image.height))-2
    const out=texture(image.width,image.height,format,T.COPY_DST|T.RENDER_ATTACHMENT,levels)
    for(let mipLevel=0;mipLevel<levels;mipLevel++){
      device.queue.copyExternalImageToTexture({source:image},{texture:out,mipLevel,premultipliedAlpha:true},[image.width,image.height])
      const half=document.createElement('canvas')
      half.width=image.width/2;half.height=image.height/2
      const c=half.getContext('2d')
      c.imageSmoothingQuality='high'
      c.drawImage(image,0,0,half.width,half.height)
      image=half
    }
    return out.createView()
  }
  const woods=grove(), body=buildTruck(), stones=pebble(), chips=pebble(1)
  const vertex=data=>buffer(data,U.VERTEX)
  const wood=vertex(woods.wood),sprays=vertex(woods.sprays),leaves=vertex(woods.leaves),fronds=vertex(woods.fronds),
    rocks=vertex(woods.rocks),grit=vertex(woods.grit),chassis=vertex(body),sphere=vertex(stones),chip=vertex(chips)
  const tStep=isMobile?2:1
  const indices=new Uint32Array((800/tStep)*(192/tStep)*6)
  for(let j=0,n=0;j<800;j+=tStep)for(let i=0;i<192;i+=tStep){
    const k=j*193+i, dj=193*tStep
    for(const v of [k,k+dj,k+tStep,k+tStep,k+dj,k+dj+tStep])indices[n++]=v
  }
  const terrain=buffer(indices,U.INDEX)
  const DROPS=isMobile?2048:8192
  const frameData=new Float32Array(148)
  const frame=buffer(frameData,U.UNIFORM)
  const springs=buffer(woods.clumps,U.STORAGE),drops=buffer(new Float32Array(DROPS*8),U.STORAGE)
  const clayWeights=clayBytes?buffer(new Uint8Array(clayBytes),U.STORAGE):null
  const grain=texture(256,256,'r8unorm',T.COPY_DST)
  device.queue.writeTexture({texture:grain},woods.noise,{bytesPerRow:256},[256,256])
  const mud=[0,1].map(()=>texture(256,2560,'rgba16float',T.STORAGE_BINDING).createView())
  const shadowSize=isMobile?1024:2048
  const shadow=texture(shadowSize,shadowSize,'depth32float',T.RENDER_ATTACHMENT).createView()

  const quad={stepMode:'instance',arrayStride:48,attributes:[0,1,2].map(i=>({format:'float32x4',shaderLocation:i,offset:i*16}))}
  const mesh={...quad,stepMode:'vertex'}
  const rock=[{arrayStride:12,attributes:[{format:'float32x3',shaderLocation:0,offset:0}]},
    {...quad,attributes:quad.attributes.map((a,i)=>({...a,shaderLocation:i+1}))}]
  const targets=[{format:'rgba8unorm-srgb'},{format:'rgba16float'}]
  function solid(entry,paint,{buffers=[],strip=false,shade=false,cut=false}={}){
    return device.createRenderPipelineAsync({layout:'auto',
      vertex:{module:scene,entryPoint:entry,buffers,constants:{SHADE_MAP:+shade}},
      primitive:{topology:strip?'triangle-strip':'triangle-list'},
      depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:shade?'less':'greater',
        ...shade&&{depthBias:2,depthBiasSlopeScale:1.5}},
      fragment:shade&&!cut?undefined:{module:scene,entryPoint:paint,targets:shade?[]:targets,constants:{SHADE_MAP:+shade}}})
  }
  const post=(module,entryPoint,output='rgba16float',constants)=>device.createRenderPipelineAsync({layout:'auto',
    vertex:{module,entryPoint:'screen'},fragment:{module,entryPoint,constants,targets:[{format:output}]}})
  const compute=(module,entryPoint,constants)=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint,constants}})
  const one=[quad],list={buffers:one,strip:true},hull={buffers:[mesh]},boulder={buffers:rock}
  const p=Object.fromEntries(await Promise.all(Object.entries({
    press:compute(mudCode,'press',useInt8||clayMode==='fit'?{slip:claySlip,moisture:clayMoisture}:undefined),sway:compute(mudCode,'sway'),splash:compute(mudCode,'splash'),radiance:compute(lighting,'radiance',isMobile?{RAD_STEPS:8}:undefined),
    soil:solid('soil','soilPaint'),trunk:solid('trunk','bark',list),stone:solid('stone','granite',boulder),
    sprig:solid('sprig','sprigPaint',list),fallen:solid('fallen','fallenPaint',{buffers:one}),frond:solid('frond','frondPaint',list),
    chassis:solid('chassis','chassisPaint',hull),splatter:solid('splatter','splatterPaint',{strip:true}),
    trunkShade:solid('trunk','bark',{...list,shade:true}),stoneShade:solid('stone','granite',{...boulder,shade:true}),
    frondShade:solid('frond','frondPaint',{...list,shade:true,cut:true}),chassisShade:solid('chassis','chassisPaint',{...hull,shade:true}),
    shade:post(lighting,'shade','rgba16float',isMobile?{AO_TAPS:4}:undefined),wetten:post(lighting,'wetten','rgba16float',isMobile?{SSR_STEPS:8}:undefined),settle:post(lens,'settle'),gatherDown:post(lens,'gatherDown'),
    bokeh:post(lens,'bokeh','rgba16float',isMobile?{BOKEH_TAPS:16}:undefined),glowDown:post(lens,'glowDown'),glowAcross:post(lens,'glowAcross','rgba16float',isMobile?{GLOW_RAD:4}:undefined),glowUp:post(lens,'glowUp','rgba16float',isMobile?{GLOW_RAD:4}:undefined),
    develop:post(lens,'develop',format)
  }).map(async([name,pipeline])=>[name,await pipeline])))

  const fixed={1:{buffer:frame},2:grain.createView(),
    3:device.createSampler({magFilter:'linear',minFilter:'linear',mipmapFilter:'linear',addressModeU:'repeat',addressModeV:'repeat',maxAnisotropy:8}),
    4:upload(woods.sheets.sprays,'rgba8unorm'),5:upload(woods.sheets.leaves,'rgba8unorm'),
    6:upload(woods.sheets.litter,'rgba8unorm-srgb'),7:upload(woods.sheets.fronds,'rgba8unorm'),
    10:{buffer:springs},11:{buffer:springs},12:{buffer:drops},13:{buffer:drops},14:shadow,
    15:device.createSampler({compare:'less',magFilter:'linear',minFilter:'linear'}),
    21:device.createSampler({magFilter:'linear',minFilter:'linear'}),
    31:upload(woods.sheets.loam,'rgba8unorm'),32:await decode(ridge,256),...clayWeights&&{33:{buffer:clayWeights}}}
  const slots={press:useInt8?[1,2,3,8,9,33]:[1,2,3,8,9],sway:[1,2,3,10],splash:[1,12],radiance:[0,1,2,3,14,15,18,19],
    soil:[1,2,3,6,30,31,32],trunk:[1,2,3],stone:[1,2,3],sprig:[1,2,3,4],fallen:[1,3,5,30],frond:[1,3,7,11],chassis:[1,2,3],splatter:[1,13],
    trunkShade:[1],stoneShade:[1,2,3],frondShade:[1,3,7,11],chassisShade:[1],
    shade:[1,2,3,14,15,16,17,18,20,21],wetten:[1,2,3,16,17,18,21,22],settle:[1,16,18,21,23,24],gatherDown:[1,25],
    bokeh:[1,21,26],glowDown:[21,26],glowAcross:[21,28],glowUp:[21,29],develop:[1,21,25,27,28]}

  let views,groups,textures=[]
  function resize(){
    for(const t of textures)t.destroy()
    textures=[]
    const scale=isMobile?Math.min(devicePixelRatio,0.70):Math.min(devicePixelRatio,1920/innerWidth,1920/innerHeight)
    const w=canvas.width=Math.max(8,Math.round(innerWidth*scale))
    const h=canvas.height=Math.max(8,Math.round(innerHeight*scale))
    const make=(w,h,format='rgba16float',usage=T.RENDER_ATTACHMENT)=>{
      const t=texture(Math.max(1,Math.ceil(w)),Math.max(1,Math.ceil(h)),format,usage)
      textures.push(t)
      return t.createView()
    }
    views={albedo:make(w,h,'rgba8unorm-srgb'),normal:make(w,h),depth:make(w,h,'depth32float'),
      grid:make(w/6,h/6,'rgba16float',T.STORAGE_BINDING),lit:make(w,h),wet:make(w,h),history:[make(w,h),make(w,h)],
      half:make(w/2,h/2),bokeh:make(w/2,h/2),glow:make(w/8,h/8),soft:make(w/8,h/8),
      tiles:[Math.ceil(Math.ceil(w/6)/8),Math.ceil(Math.ceil(h/6)/8)]}
    const bind=(name,r)=>device.createBindGroup({
      layout:p[name].getBindGroupLayout(0),entries:slots[name].map(binding=>({binding,resource:r[binding]}))})
    groups=[0,1].map(k=>{
      const r={...fixed,0:{buffer:fields[0].uniform},8:mud[k],9:mud[1-k],30:mud[1-k],16:views.albedo,17:views.normal,18:views.depth,19:views.grid,20:views.grid,
        22:views.lit,23:views.wet,24:views.history[k],25:views.history[1-k],26:views.half,27:views.bokeh,28:views.glow,29:views.soft}
      const out=Object.fromEntries(Object.keys(slots).map(name=>[name,bind(name,r)]))
      out.fields=Object.fromEntries(names.map((name,i)=>[name,bind('radiance',{...r,0:{buffer:fields[i].uniform}})]))
      return out
    })
  }
  device.pushErrorScope('validation')
  resize()
  const problem=await device.popErrorScope()
  if(problem)throw Error(problem.message)

  setLight(Object.hasOwn(LIGHTS,query.get('light'))?query.get('light'):'mist')
  const truck=new Truck(filming?7.9:3.2), chase=new Chase(truck,filming?0:smooth(macroPhase))
  let tick=0,clear=true,emitted=0
  addEventListener('resize',()=>{resize();clear=true})
  const halton=(i,b)=>{let f=1,r=0;while(i){f/=b;r+=f*(i%b);i=Math.floor(i/b)}return r}

  function draw(time,dt,angle,macro,view){
    const k=tick&1,g=groups[k],{now,before}=chase
    const {elevation,beam,palette}=LIGHTS[light]
    const az=angle*Math.PI/180,level=Math.cos(elevation),wheels=truck.wheels(),wading=wheels.filter((v,i)=>i%8===7&&v>.05).length,
      clayBoost=1+2.2*claySlip+.65*clayMoisture,
      spawn=Math.round((560*clayBoost+260*wading)*dt*Math.min(1,Math.abs(truck.speed)))
    const step=tick%8+1,jitter=[(halton(step,2)-.5)*2/canvas.width,(halton(step,3)-.5)*2/canvas.height]
    const flat=Math.hypot(now.forward[0],now.forward[2])
    const bokeh=mix(8.5,34,macro)*clamp(.3,(now.focus/5)**1.3,1)*canvas.height/1080*Math.max(1,.75/(canvas.width/canvas.height))
    frameData.set([...now.eye,time,...now.right,canvas.width/canvas.height,...now.up,now.focal,...now.forward,dt,
      Math.sin(az)*level,Math.sin(elevation),Math.cos(az)*level,+clear,...before.eye,tick,...before.right,now.focus,
      ...before.up,bokeh,
      ...before.forward,now.eye[2]+22*now.forward[2]/flat,...jitter,canvas.width,canvas.height,emitted,spawn,before.focal,beam,
      ...truck.matrix(),...truck.before,...wheels,...palette.flat(),claySlip,clayMoisture,+clayActive,0,...truck.loads,
      macro,truck.whip[0],truck.whip[1],0])
    device.queue.writeBuffer(frame,0,frameData)
    emitted=(emitted+spawn)%DROPS
    clear=false
    tick++
    const encoder=device.createCommandEncoder()
    const run=(name,...size)=>{
      const c=encoder.beginComputePass({label:name})
      c.setPipeline(p[name]);c.setBindGroup(0,name==='radiance'?g.fields[light]:g[name]);c.dispatchWorkgroups(...size);c.end()
    }
    const use=(pass,name,...buffers)=>{
      pass.setPipeline(p[name]);pass.setBindGroup(0,g[name]);buffers.forEach((b,i)=>pass.setVertexBuffer(i,b))
    }
    const full=(name,view)=>{
      const pass=encoder.beginRenderPass({label:name,colorAttachments:[{view,loadOp:'clear',storeOp:'store'}]})
      use(pass,name);pass.draw(3);pass.end()
    }
    const doHeavy=!isMobile||(tick&1)===1
    if(doHeavy)run('press',32,320)
    run('sway',Math.ceil(woods.clumps.length/8/64))
    run('splash',DROPS/64)
    const gritCount=isMobile?Math.ceil(woods.grit.length/12*0.5):woods.grit.length/12
    const frondCount=isMobile?Math.ceil(woods.fronds.length/12*0.5):woods.fronds.length/12
    const leafCount=isMobile?Math.ceil(woods.leaves.length/12*0.5):woods.leaves.length/12
    const sprayCount=isMobile?Math.ceil(woods.sprays.length/12*0.5):woods.sprays.length/12
    const solids=[['trunk',24,woods.wood.length/12,wood],['stone',stones.length/3,woods.rocks.length/12,sphere,rocks],
      ['stone',chips.length/3,gritCount,chip,grit],['frond',18,frondCount,fronds],['chassis',body.length/12,1,chassis]]
    if(doHeavy){
      const cast=encoder.beginRenderPass({label:'shadow',colorAttachments:[],
        depthStencilAttachment:{view:shadow,depthClearValue:1,depthLoadOp:'clear',depthStoreOp:'store'}})
      for(const [name,verts,count,...buffers] of solids){use(cast,name+'Shade',...buffers);cast.draw(verts,count)}
      cast.end()
    }
    const pass=encoder.beginRenderPass({label:'surfaces',
      colorAttachments:[views.albedo,views.normal].map(view=>({view,loadOp:'clear',storeOp:'store'})),
      depthStencilAttachment:{view:views.depth,depthClearValue:0,depthLoadOp:'clear',depthStoreOp:'store'}})
    for(const [name,verts,count,...buffers] of solids){use(pass,name,...buffers);pass.draw(verts,count)}
    use(pass,'soil');pass.setIndexBuffer(terrain,'uint32');pass.drawIndexed(indices.length)
    use(pass,'fallen',leaves);pass.draw(24,leafCount)
    use(pass,'sprig',sprays);pass.draw(4,sprayCount)
    use(pass,'splatter');pass.draw(4,DROPS)
    pass.end()
    run('radiance',...views.tiles)
    full('shade',views.lit)
    full('wetten',views.wet)
    full('settle',views.history[1-k])
    full('gatherDown',views.half)
    full('bokeh',views.bokeh)
    full('glowDown',views.glow)
    full('glowAcross',views.soft)
    full('glowUp',views.glow)
    full('develop',view??context.getCurrentTexture().createView())
    device.queue.submit([encoder.finish()])
  }

  status.textContent=''
  if(filming){
    document.querySelector('small').hidden=true
    const dt=1/60
    const roll=(time,view)=>{
      const macro=smooth(clamp(0,(time-1.6)/1.8,1))
      truck.step(dt,...truck.cruise(),claySlip,macro)
      chase.follow(truck,dt,.35-.025*time,.185+.004*time,macro)
      draw(time+3,dt,+slider.value,macro,view)
    }
    const spare=texture(canvas.width,canvas.height,format,T.RENDER_ATTACHMENT).createView()
    for(let i=0;i<90;i++)roll(-1.5+i*dt,spare)
    await device.queue.onSubmittedWorkDone()
    window.forestFrame=t=>roll(t)
    window.forestLight=setLight
    return
  }
  nav.hidden=false
  status.classList.add('hint')
  status.textContent=matchMedia('(pointer: coarse)').matches?'Drag on the left to drive and on the right to look.':'Drive with WASD or arrow keys. Drag to look.'
  setTimeout(()=>status.classList.add('done'),9000)
  let last
  const rebase=dz=>{
    truck.z+=dz
    truck.before[14]+=dz
    chase.z+=dz
    if(chase.now)chase.now.eye[2]+=dz
    if(chase.before&&chase.before!==chase.now)chase.before.eye[2]+=dz
  }
  const loop=stamp=>{
    if(lost)return
    const dt=clamp(0,(stamp-(last??stamp))/1000,1/30)
    last=stamp
    const step=dt/1.8
    macroPhase=macroTarget>macroPhase?Math.min(macroTarget,macroPhase+step):Math.max(macroTarget,macroPhase-step)
    const macro=smooth(macroPhase)
    const throttle=clamp(-1,stickZ+axis(['KeyW','ArrowUp'],['KeyS','ArrowDown']),1)
    const steer=clamp(-1,stickX+axis(['KeyD','ArrowRight'],['KeyA','ArrowLeft']),1)
    truck.step(dt,...cruising?truck.cruise():[throttle,steer],claySlip,macro)
    chase.follow(truck,dt,orbit,pitch,macro)
    if(truck.z>=256)rebase(-128)
    else if(truck.z<-128)rebase(128)
    if(tick>=640000)tick-=640000
    motor?.port.postMessage(Math.abs(truck.speed))
    draw((stamp/1000)%3600,dt,+slider.value,macro)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}
start().catch(e=>{status.className='';status.textContent=e.message;console.error(e)})
