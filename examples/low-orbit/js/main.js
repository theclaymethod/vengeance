import {names,loaded} from './gate.js'
import * as T from 'three'
import * as K from './track.js'
import {Race} from './kart.js'
import {drive} from './pilot.js'
import {controls,automated} from './input.js'
import {Rig} from './camera.js'
import {Engine,U} from './core.js'
import {COUNTDOWN,STILL,coast,coastAge} from './timing.js'
import {setScene} from './scenes.js'
import {linkLights} from './light.js'
import {Training} from './training.js'
import {sampler} from './subtick.js'
import {Quality} from './quality.js'
import {photo,result} from './finish.js'
import {soundContext} from './gesture.js'
import {makeSound} from './sound.js'

const Q=new URLSearchParams(location.search),cinema=Q.has('cinema'),manual=Q.has('man')||cinema
const isMobile=!cinema&&(innerWidth<=768||matchMedia('(pointer: coarse)').matches)
const profile=Q.has('bootProfile'),bootMarks=[]
const stamp=name=>{if(profile)bootMarks.push([name,performance.now()])}
stamp('modules')
const canvas=document.querySelector('#gl')
const card=window.flightCard
const settings=card?.settings||{fov:70,sens:1,invertY:false,shake:true,quality:'auto',music:.7,sounds:.85}
if(Q.has('q'))settings.quality=Q.get('q')
else if(cinema)settings.quality='high'
else if(isMobile)settings.quality='low'
const P=new Engine(canvas,automated),{R,C,gpu}=P,mods={},race=new Race()
card?.mark('engine')
const quality=new Quality(P,settings.quality)
const initial=settings.quality==='auto'?'high':settings.quality
const st={mode:'menu',q:initial,initial,s:0,r:race.cars[0],cars:race.cars,cam:C.position,
    scene:'',countdown:COUNTDOWN,events:[],race}
const actions={
  pause(e){
    if(!window.SCENE_READY||(e?.code==='Escape'&&card?.escape(e)))return
    pause(e)
  },
  enter(e){
    if(!window.SCENE_READY||card?.enter(e))return
    if(st.mode==='menu'||st.mode==='end')play(true,e)
    else if(st.mode==='pause')pause(e)
  }
}
const input=controls(canvas,st,settings,actions),rig=new Rig(C,K,input.look,settings)
const training=new Training()
const sample=Q.get('fraction')==='0'?null:sampler()
let time=0,before='play',finish=0,snap=true
let pendingTicks=0,previousInput
let presented,lastS,lastScene,lastFov
let pilot=Q.has('bot')||cinema,skill=+(Q.get('skill')||2)
let mode,hint,slate
function sync(force=false){
  if(!window.SCENE_READY)return
  if(!force&&mode===st.mode&&hint===st.hint&&slate===st.scene)return
  const changed=mode!==st.mode
  mode=st.mode;hint=st.hint;slate=st.scene
  if(mode==='end'&&!G.result)G.result=result(G.r,!manual&&!pilot&&!st.scene&&!Q.has('film'))
  if(changed||force)G.sound?.mode(mode)
  card?.sync(G)
}
function resize(){
  const mobile=!cinema&&(innerWidth<=768||matchMedia('(pointer: coarse)').matches)
  const ratio=mobile?Math.min(devicePixelRatio,0.8):Math.min(devicePixelRatio,2,Math.sqrt(3686400/(innerWidth*innerHeight)))
  P.size(Math.max(1,Math.round(innerWidth*ratio)),Math.max(1,Math.round(innerHeight*ratio)),+(Q.get('rs')||1))
  snap=true
}
resize()
addEventListener('resize',resize)
function reset(){
  finish=0;time=0;snap=true
  pendingTicks=0;previousInput=null
  presented=null
  st.after=0;st.events=[];G.result=null
  training.endLap();st.hint=''
  rig.reset();input.look.zero();input.clear()
  for(const mod of Object.values(mods))mod.reset?.()
}
function play(countdown=true,e){
  reset()
  race.reset()
  st.mode=countdown?'grid':'play';st.countdown=countdown?COUNTDOWN:0;st.scene=''
  if(e)input.lock(e)
  G.sound?.unlock(soundContext())
  G.sound?.start()
  sync(true)
  step(0)
}
function pause(e){
  if(st.mode==='pause'){
    st.mode=before
    G.sound?.unlock(soundContext())
    if(e)input.lock(e)
  }else if(st.mode==='play'||st.mode==='grid'){
    before=st.pausedFrom=st.mode;st.mode='pause'
    input.release();input.clear()
  }else return
  sync()
}
function quit(){
  input.release()
  reset()
  race.reset()
  st.mode='menu';st.countdown=COUNTDOWN;st.scene=''
  draw(0)
  sync(true)
}
function draw(dt,start){
  // A reset creates a fresh roster. Discard all six faces of the old
  // reflection probe, including the faces that were behind the player.
  if(st.cars!==race.cars){rig.reset();snap=true}
  st.cars=race.cars;st.r=race.cars[0];st.s=st.r.s
  // Resizing a photo discards both attachments. Let the grade select
  // between them now, even if there won't be a second display frame.
  if(!dt&&quality.msaa&&!R.properties.get(P.hdr).__webglFramebuffer){
    P.hdr.samples=quality.msaa
    R.initRenderTarget(P.hdr)
  }
  quality.start(st,settings.quality,dt,snap||!window.SCENE_READY)
  // Exercise the shadow caster, nested turns and reduced kart geometry in
  // the two existing hidden draws. Initial map sizes and MSAA stay fixed.
  if(!window.SCENE_READY&&dt){
    if(st.scene==='gate')st.q='high'
    if(st.scene==='pack')st.q='low'
  }
  const view=G.view=sample?sample(st):st
  // A still can be a new scene or a second exposure of a live frame.
  // The fractional sampler reuses its proxies across race resets.
  view.repaint=!dt&&presented===race.cars&&lastS===view.s&&lastScene===view.scene
  presented=race.cars;lastS=view.s;lastScene=view.scene
  rig.tick(time,dt,view)
  lastFov=settings.fov
  P.prepare(time,view,K)
  for(const mod of Object.values(mods))mod.update?.(time,dt,view)
  illuminate?.(time,view)
  P.render(view,snap)
  if(view.repaint)view.repaint=false
  quality.stop(start)
  snap=false
}
function seekScene(name){
  reset()
  time=setScene(name,st,race,K)
  finish=st.after||0
  draw(0)
  sync(true)
}
// Spread expensive bursts over two presentations. Only carry whole
// 240 Hz ticks from the current input. Always accept its first tick,
// and settle the rest with that same input before the next sample.
function splitFrame(dt,pendingTicks){
  const ticks=dt*240
  const excess=(ticks+pendingTicks-9)*0.65
  return Math.max(0,Math.min(Math.floor(ticks)-1,Math.ceil(excess-1e-9)))
}
function step(dt){
  const elapsed=dt
  const start=quality.ext===null&&settings.quality==='auto'?performance.now():0
  const u=input.read(dt)
  if(st.mode==='pause'||st.mode==='end'){
    if(snap||settings.quality!==quality.mode||lastFov!==settings.fov)draw(0)
    return
  }
  let carry=0
  if(dt>0&&st.mode==='play'&&!finish&&(pendingTicks||dt>9/240&&race.strikes.length&&race.impacts?.physics.active>64)){
    carry=pendingTicks/240
    pendingTicks=splitFrame(dt,pendingTicks)
    dt+=carry-pendingTicks/240
  }
  if(finish){
    const previous=coast(finish)
    finish+=dt
    dt=coast(finish)-previous
  }
  time+=dt
  st.events=[]
  let physics=dt
  if(st.mode==='grid'){
    race.prime?.(pilot?{gas:skill>0&&st.countdown<=.095}:u,st.countdown)
    physics=Math.max(0,dt-st.countdown)
    st.countdown=Math.max(0,st.countdown-dt)
    if(st.countdown<1e-9){st.mode='play';st.countdown=0}
  }
  if(st.mode==='play'){
    let prior
    if(carry){
      race.step(carry,previousInput)
      if(race.events.length)prior=race.events.slice()
      physics-=carry
    }
    const command=pilot?drive(race,skill):u||undefined
    if(dt&&pendingTicks)previousInput=command
    race.step(physics,command)
    if(prior)race.events.unshift(...prior)
    st.events=race.events
    st.hint=pilot||st.scene?'':training.update(race.cars[0],dt)
    if(race.cars[0].finished&&!finish)finish=coastAge(race)
    if(finish>=STILL){
      if(pilot){play(false);return}
      st.mode='end';input.release()
    }
    st.after=finish
  }
  draw(dt,start)
  sync()
  if(st.mode!=='menu'&&elapsed>0)G.sound?.update(elapsed,st)
  if(st.mode==='end')st.events=[]
}
const G=window.G={P,R,C,K,T,U,gpu,race,st,mods,rig,input,settings,quality,training,play,pause,step,seekScene,draw,bootMarks,
    quit,photo:()=>photo(G,!automated),sound:makeSound(settings,{ctx:soundContext()}),result:null,
    get r(){return race.cars[0]},get time(){return time},set bot(v){pilot=!!v},set skill(v){skill=v}}
const context={T,K,R,C,U,mods}
if(!automated){
  const join=()=>G.sound.unlock(soundContext())
  for(const type of ['pointerdown','pointerup','keydown'])addEventListener(type,join,{capture:true,passive:true})
  addEventListener('pagehide',e=>{if(!e.persisted)G.sound.dispose()})
}
const physicsReady=names.includes('racer')&&Q.get('jolt')!=='0'?
  import('./impacts.js').then(mod=>mod.buildPhysics(T)):Promise.resolve(null)
stamp('modules-requested')
const ready=physicsReady.then(impacts=>{
  stamp('jolt')
  context.impacts=G.impacts=race.impacts=impacts
  card?.mark('physics')
})
// Submit the longest glass program before the geometry and textures.
let deckReady
const startGlass=+(Q.get('preflight')??3)>1&&names.includes('road')&&!Q.has('cold')
if(startGlass){
  const {opticalDeck}=await import('./roadGlass.js')
  context.deck=opticalDeck(T,R)
  // Match the position and normal attributes of the real glass. The
  // uniforms belong to the material created by the road itself.
  const glass=new T.Mesh(new T.PlaneGeometry(),context.deck)
  P.road.add(glass)
  deckReady=queueShaders(P.road)
  P.road.remove(glass)
  glass.geometry.dispose()
  stamp('optics')
}
const builders=await loaded
stamp('modules-loaded')
const preflight=+(Q.get('preflight')??3)
const advance=[]
const enqueue=layer=>advance.push(queueShaders(layer))
function queueShaders(layer){
  const prev=R.getRenderTarget()
  R.setRenderTarget(layer===P.post?null:P.hdr)
  const pending=R.compileAsync(layer,C)
  R.setRenderTarget(prev)
  return pending
}
let glassReady,skyReady
if(preflight>1)context.compileSky=root=>{
  P.sky.add(root)
  skyReady=queueShaders(P.sky)
  stamp('horizon')
}
async function build(builder,i){
  if(names[i]==='shards')await ready
  stamp('start '+names[i])
  const layer=await builder.build(context)
  stamp('end '+names[i])
  if(preflight>1&&names[i]==='road'){
    // Compile refraction while the sky charts and Jolt are in flight.
    P.road.add(layer.root)
    // The hidden gate exposure uses both the high and distant material.
    const sample=new T.Mesh(layer.root.children[0].geometry,layer.cheap)
    P.road.add(sample)
    glassReady=queueShaders(P.road)
    P.road.remove(sample)
    stamp('glass')
  }
  return layer
}
let illuminate,vehicleReady
if(Q.get('concurrent')!=='0'){
  // Bind the six sets of prism lights once, before the physics world exists.
  const early=preflight>1&&names.includes('racer')
  if(early)context.glints=builders[names.indexOf('shards')]?.makePrisms(T)
  const pending=builders.map(build)
  async function scenery(){
    if(preflight<3)return
    // Start both sides of the gantries as soon as the steel, the glass
    // and the altitude effects are available. Clear the temporary scene
    // memberships when the complete layers are attached in course order.
    const draft={}
    await Promise.all(pending.map(async (promise,i)=>{
      const name=names[i]
      if(name==='shards'||name==='earth'||name==='racer')return
      const layer=draft[name]=await promise
      P.attach(name,layer)
    }))
    for(const layer of [P.world,P.fx,P.probeScene,P.post])enqueue(layer)
    draft.road?.prepareMirrors?.(enqueue,initial,draft)
    stamp('scenery')
  }
  async function vehicles(){
    if(!early)return
    const [r,d,s,g,a]=await Promise.all(['racer','road','sparks','station','spaceAurora'].map(name=>pending[names.indexOf(name)]))
    illuminate=linkLights(r,d,U,K,s,g,a,context.glints&&{prisms:context.glints})
    P.world.add(r.root)
    vehicleReady=queueShaders(P.world)
    P.world.remove(r.root)
    stamp('vehicles')
  }
  const [layers]=await Promise.all([Promise.all(pending),vehicles(),scenery()])
  await ready
  layers.forEach((layer,i)=>{
    mods[names[i]]=layer
    P.attach(names[i],layer)
  })
}else{
  await ready
  for(let i=0;i<builders.length;i++){
    const mod=mods[names[i]]=await build(builders[i],i)
    P.attach(names[i],mod)
  }
}
illuminate??=mods.racer&&linkLights(mods.racer,mods.road,U,K,mods.sparks,mods.station,mods.spaceAurora,mods.shards)
card?.mark('world')
const scene=Q.get('scene')
// The first narrow-phase contact is more expensive than steady-state
// contacts. Use the time while the driver links its programs to drop one
// batch of glass on an isolated piece of track. Nothing is presented.
async function primeContacts(){
  const {impacts}=race
  const field=mods.shards?.sim
  if(!impacts||!field||Q.get('warmJolt')==='0')return
  const hit=K.METEORS[0]
  try{
    race.reset(hit.s-12,45)
    race.holes.push(hit)
    field.release(hit)
    let steps=0
    while(steps<36){
      await new Promise(resolve=>setTimeout(resolve,0))
      const start=performance.now()
      do{
        impacts.tick(race,1/240)
        steps++
      }while(steps<36&&performance.now()-start<2.4)
    }
  }finally{
    race.reset()
  }
  stamp('contacts')
}
// Compile the moving rig, launch plumes and glass memory before the first
// lamp. Nothing from this pass survives reset or reaches the visible canvas.
async function warmStart(){
  const start=performance.now()
  stamp('warm')
  if(preflight){
    const waiting=[...advance,deckReady,vehicleReady,skyReady,glassReady??queueShaders(P.road),...[P.world,P.sky,P.fx,P.probeScene,P.post].map(queueShaders)]
    mods.road?.prepareMirrors?.(layer=>waiting.push(queueShaders(layer)),initial)
    stamp('queued')
    await Promise.all([...waiting,primeContacts()])
    context.deck?.dispose()
    context.deck=null
    stamp('linked')
  }
  time=setScene('gate',st,race,K)
  for(const c of race.cars){c.launch=1;c.boost=1;c.jet=c.id%2===0?1:-1;c.land=.94}
  draw(1/60)
  stamp('first')
  time=setScene('pack',st,race,K)
  st.r.drift=1;st.r.yaw=.62
  draw(1/60)
  stamp('second')
  reset()
  race.reset()
  st.countdown=COUNTDOWN;st.scene='';st.mode='menu'
  G.warmMillis=performance.now()-start
}
if(!Q.has('cold'))await warmStart()
const skyMode=Q.get('sky')??(isMobile?'net20':'net36')
if(skyMode!=='off'&&window.shim){
  const {createSky}=await import('../relic-sky.js')
  const sky=window.sky=createSky(window.shim)
  const mood=Q.get('mood')||'night'
  sky.state.gain=[1.274,1.055]
  await sky.load([mood==='night'?skyMode:`${skyMode}:${mood}`])
  sky.warm([skyMode])
  sky.state.mood=mood
  sky.state.mode=skyMode
}
if(cinema){
  play(false)
  for(let i=0;i<90;i++)step(1/60)
  window.shim?.debug?.context?.present?.()
}else if(scene)seekScene(scene)
else if(pilot)play(true)
else {st.mode='menu';draw(0)}
let lastCinemaT=0
window.lowOrbitFrame=(t=0)=>{
  const dt=t>lastCinemaT?Math.min(.1,t-lastCinemaT):(t===0?0:1/60)
  lastCinemaT=t
  step(dt)
  window.shim?.debug?.context?.present?.()
}
window.SCENE_READY=true
G.sharp=mods.earth?.stream?.start()||Promise.resolve({missed:[]})
if(st.mode==='end')G.result=result(G.r,false)
card?.mark('ready')
card?.ready(G)
sync()
if(!manual){
  let last
  function loop(now){
    requestAnimationFrame(loop)
    const dt=last?Math.min(.08,(now-last)*.001):0
    last=now
    if(!document.hidden&&(!scene||Q.has('animate')))step(dt)
  }
  requestAnimationFrame(loop)
}
