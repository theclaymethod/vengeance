// A working flight card is installed before the race engine is requested.
const root=document.documentElement,$=id=>document.getElementById(id)
const Q=new URLSearchParams(location.search)
const clean=Q.has('bot')||Q.has('film')||Q.has('cinema')
const posed=new Set(['menu','settings','pause','result','phone'])
const coarse=matchMedia('(pointer: coarse)').matches
const portrait=matchMedia('(orientation:portrait)')
const reduce=matchMedia('(prefers-reduced-motion:reduce)')
const key='low-orbit.settings'
const settings={fov:70,sens:1,invertY:false,shake:true,quality:coarse?'low':'auto',music:.7,sounds:.85}
const format={
  fov:v=>v+'°',sens:v=>v.toFixed(2)+'×',
  music:v=>Math.round(100*v)+'%',sounds:v=>Math.round(100*v)+'%'
}
const book=$('book'),page=$('page'),ui=$('ui'),touch=$('touch')
const controls=[...$('settings').querySelectorAll('input,select')]
let G,screen='',mode='menu',scene=Q.get('scene')||''
let launch=false,failed=false,rotated=false,stopTurn
let touchPage=coarse||scene==='phone'
const liveInput=()=>mode==='play'||mode==='grid'
const ordinary=()=>!clean&&!scene
const onPhone=()=>false
// A driver can press the accelerator during the launch checklist, before
// physics has even loaded. Carry only keys still down on the first red
// light. Never queue taps, jumps, reset or a request to capture the pointer.
const pedals=new Set()
const continuous=new Set(['KeyW','ArrowUp','KeyS','ArrowDown','KeyA','KeyD','ArrowLeft','ArrowRight','ShiftLeft','ShiftRight'])
function startGrid(){
  launch=false
  G.play(true)
  for(const code of pedals)G.input.key[code]=1
  pedals.clear()
}
addEventListener('keyup',e=>pedals.delete(e.code))
addEventListener('blur',()=>pedals.clear())
document.addEventListener('visibilitychange',()=>pedals.clear())

function updateOption(el,v){
  const k=el.name
  if(el.type==='range'){
    if(!Number.isFinite(v))v=settings[k]
    el.value=v
    settings[k]=el.valueAsNumber
    el.nextElementSibling.value=format[k](settings[k])
    if(!G&&k==='fov')$('poster').fitLens(settings[k])
  }else if(el.type==='checkbox'){
    if(typeof v==='boolean')settings[k]=v
    el.checked=settings[k]
  }else{
    if([...el.options].some(o=>o.value===v))settings[k]=v
    el.value=settings[k]
  }
}
let saved
if(ordinary())try{saved=JSON.parse(localStorage.getItem(key))}catch{}
for(const el of controls){
  const k=el.name
  updateOption(el,k==='quality'&&Q.has('q')?Q.get('q'):saved?.[k])
  el.oninput=()=>{
    if(screen!=='settings'||rotated)return
    updateOption(el,el.type==='range'?el.valueAsNumber:el.type==='checkbox'?el.checked:el.value)
    if(ordinary()){
      const copy={...settings}
      if(Q.has('q')&&k!=='quality'){
        if(saved?.quality)copy.quality=saved.quality
        else delete copy.quality
      }
      try{localStorage.setItem(key,JSON.stringify(copy));saved=copy}catch{}
    }
  }
}

// Keep a single live copy of each form control. The outgoing sheet is an
// inert, short-lived impression which cannot receive keyboard or touch input.
function impression(){
  const copy=page.cloneNode(false)
  copy.removeAttribute('id')
  copy.className='turn'
  copy.inert=true
  copy.setAttribute('aria-hidden','true')
  copy.append($(screen).cloneNode(true))
  copy.style.top='auto'
  copy.style.height=getComputedStyle(page).height
  for(const select of copy.querySelectorAll('select'))select.value=settings[select.name]
  for(const item of copy.querySelectorAll('[id]'))item.removeAttribute('id')
  for(const item of copy.querySelectorAll('[name]'))item.removeAttribute('name')
  book.insertBefore(copy,$('spine'))
  return copy
}
function show(name,flip=false){
  if(screen===name)return
  stopTurn?.()
  const animate=flip&&screen&&ordinary()&&!reduce.matches
  const close=screen==='settings'
  const next=name&&$(name)
  const old=screen&&$(screen)
  const current=document.activeElement
  const focus=old&&old.contains(current)&&current.matches(':focus-visible')
  const sheet=animate&&impression()
  if(old){
    if(old.contains(current))current.blur()
    old.hidden=true
  }
  screen=name
  book.hidden=!name
  if(!next)return
  next.hidden=false
  if(sheet){
    G?.sound?.ui('paper')
    const timing={duration:290,easing:'cubic-bezier(.4,.05,.3,.94)',fill:'both'}
    const moves=[]
    const from=sheet.style.height,to=getComputedStyle(page).height
    if(from!==to){
      // On short screens the guide folds to half height. Change the length
      // of the binding as it opens, without showing two sets of controls.
      const fold='perspective(150rem) rotateX(90deg)'
      const open='perspective(150rem) rotateX(0deg)'
      sheet.style.transformOrigin=page.style.transformOrigin='50% 100%'
      page.style.top='auto'
      page.style.height=to
      moves.push(book.animate([{height:from},{height:to}],timing))
      moves.push(sheet.animate([{transform:open},{transform:fold,offset:.49},{transform:fold}],timing))
      moves.push(page.animate([{transform:fold},{transform:fold,offset:.5},{transform:open}],timing))
    }else{
      if(close)book.insertBefore(sheet,page)
      moves.push((close?page:sheet).animate(
        [{transform:'perspective(172rem) rotateY(0deg)'},
         {transform:'perspective(172rem) rotateY(-89.85deg)'}],
        {...timing,direction:close?'reverse':'normal'}))
    }
    stopTurn=moves[0].onfinish=()=>{
      moves[0].onfinish=stopTurn=null
      for(const move of moves)move.cancel()
      page.style.transformOrigin=page.style.top=page.style.height=''
      sheet.remove()
    }
  }
  if(focus&&name!=='checklist'){
    const target=close?next.querySelector('[data-do=settings]'):next.querySelector('button,select,input')
    target?.focus({preventScroll:true})
  }
  if(name==='result'&&ordinary()&&!reduce.matches){
    book.animate([{transform:'translateY(115%) rotate(2deg)'},{transform:'translateY(0) rotate(-1.9deg)'}],
      {duration:470,easing:'cubic-bezier(.16,.79,.23,1)'})
  }
}

function time(seconds){
  if(!Number.isFinite(seconds)||seconds<=0)return '—'
  const ms=Math.round(seconds*1000)
  return Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0')
}
function scores({place,seconds,best,record}){
  $('rank').textContent=place
  $('ordinal').textContent=['','st','nd','rd'][place]||'th'
  $('time').textContent=time(seconds)
  $('best').textContent=time(best)
  $('stamp').hidden=!record
  $('save').disabled=false
  $('save').textContent='Save photo'
}
async function photo(){
  const button=$('save')
  const previous=G.result
  button.disabled=true
  button.textContent='Saving…'
  try{
    const image=await G.photo()
    if(!image?.size)throw Error('Empty image')
    if(G.result===previous)button.textContent='Save photo'
  }catch{
    if(G.result===previous)button.textContent='Try saving again'
  }finally{
    if(G.result===previous)button.disabled=false
  }
}

// A finger can be cancelled or lost instead of lifted. Multiple touches
// on one key all have to leave before that key is considered released.
const fingers=new Map()
const steering=new Set()
const pads=[...touch.querySelectorAll('[data-key]')]
function applyTouches(){
  if(!G||clean)return
  const input=G.input.touch
  input.KeyW=+(!touch.hidden&&!rotated&&!document.hidden)
  for(const button of pads){
    const pressed=[...fingers.values()].includes(button)
    input[button.dataset.key]=+pressed
    button.classList.toggle('down',pressed)
  }
}
function clearTouches(){
  fingers.clear()
  steering.clear()
  applyTouches()
}
const steers=button=>button?.dataset.key==='KeyA'||button?.dataset.key==='KeyD'
touch.onpointerdown=e=>{
  const button=e.target.closest('[data-key]')
  if(!button||touch.hidden||rotated||e.pointerType==='mouse')return
  e.preventDefault()
  fingers.set(e.pointerId,button)
  if(steers(button))steering.add(e.pointerId)
  applyTouches()
}
// Sliding a thumb from one arrow to the other must work even when the
// browser sends the whole gesture to the first button it hit.
touch.onpointermove=e=>{
  if(!steering.has(e.pointerId))return
  const hovered=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-key]')
  const next=steers(hovered)?hovered:null
  if(next===fingers.get(e.pointerId))return
  fingers.set(e.pointerId,next)
  applyTouches()
}
function release(e){
  steering.delete(e.pointerId)
  if(fingers.delete(e.pointerId))applyTouches()
}
for(const name of ['pointerup','pointercancel','lostpointercapture'])addEventListener(name,release,true)
addEventListener('blur',clearTouches)
document.addEventListener('visibilitychange',clearTouches)
function orientation(){
  rotated=onPhone()&&(ordinary()||scene==='phone')
  $('rotate').hidden=!rotated
  book.inert=rotated
  touch.inert=rotated
  if(rotated&&liveInput())G?.pause()
  clearTouches()
  if(!rotated&&launch&&G)startGrid()
}
portrait.addEventListener('change',orientation)

function instruction(id){
  const strip=$('hint')
  const line=id==='drift'?(coarse?'Hold Drift as you steer':'Hold Space in a turn to drift'):
    id==='shift'?(coarse?'Boost: burn the charge':'Shift: burn the charge'):''
  if(strip.textContent===line)return
  strip.hidden=!line
  strip.textContent=line
  if(line&&!reduce.matches)strip.animate([{bottom:'-3rem'},{bottom:'1.28rem'}],{duration:155,easing:'ease-out'})
}
function sync(game){
  if(failed)return
  const st=game.st
  const changed=scene!==st.scene||mode!==st.mode
  const green=mode==='grid'&&st.mode==='play'&&scene===st.scene
  mode=st.mode
  scene=st.scene
  const drive=liveInput()
  root.classList.toggle('driving',drive)
  if(clean)return
  touchPage=coarse||scene==='phone'
  $('keyboard').hidden=touchPage
  $('screenKeys').hidden=!touchPage
  $('shade').hidden=mode!=='pause'
  const touchWas=!touch.hidden
  touch.hidden=!(coarse||innerWidth<=768)||!drive||!!scene
  // The countdown and the first racing tick share the same set of fingers.
  if((changed&&!green)||touchWas!==!touch.hidden)orientation()
  if(launch&&rotated)return
  instruction(mode==='play'&&!scene?st.hint:'')
  if((scene&&!posed.has(scene))||drive)show('')
  else if(mode==='end'){
    scores(game.result)
    show('result')
  }else if(mode==='pause')show('pause')
  else if(scene==='settings'||(!changed&&screen==='settings'))show('settings')
  else show('home')
}
// Count only completed response bodies, including resources that arrived
// before START. There is no assumed total size and no timer-based progress.
let transfers
function measure(){
  const bytes=performance.getEntriesByType('navigation').concat(performance.getEntriesByType('resource'))
    .reduce((sum,entry)=>sum+(entry.encodedBodySize||0),0)
  $('received').textContent=bytes?(bytes/1e6).toFixed(2)+' MB':''
}
function stopMeter(){
  transfers?.disconnect()
  transfers=null
  $('received').textContent=''
}
function mark(id){
  const box=$('checklist').querySelector('[data-system="'+id+'"]')
  if(!box)return
  box.classList.add('done')
  box.setAttribute('aria-checked','true')
  const count=$('checklist').querySelectorAll('.box.done').length
  $('count').textContent=count+' / 4'
  $('activity').textContent=count===4?'Ready to race':
    count===3?'Preparing graphics':'Loading flight systems'
}
function ready(game){
  if(failed||G)return
  G=game
  stopMeter()
  root.classList.add('live')
  if(launch&&!rotated)startGrid()
  else sync(game)
}
function error(){
  stopMeter()
  failed=true
  launch=false
  show('error')
}
function start(event){
  if(failed||rotated||launch)return
  if(G)G.play(true,event)
  else{
    launch=true
    show('checklist')
    if(window.PerformanceObserver?.supportedEntryTypes?.includes('resource')){
      transfers=new PerformanceObserver(measure)
      transfers.observe({type:'resource',buffered:true})
      measure()
    }
  }
}
function cancel(){
  stopMeter()
  launch=false
  pedals.clear()
  show('home')
}
function back(){
  show(mode==='pause'?'pause':'home',true)
}
function escape(){
  if(screen==='settings')back()
  else if(launch)cancel()
  else return rotated
  return true
}
function enter(event){
  if(rotated||failed||launch)return true
  if(screen==='settings'){
    if(!event||event.target===document.body)back()
    return true
  }
  if(!G&&screen==='home'){
    start()
    return true
  }
  return false
}
ui.addEventListener('click',e=>{
  const button=e.target.closest('button[data-do]')
  if(!button||button.disabled||button.closest('[hidden],[inert]')||rotated)return
  switch(button.dataset.do){
    case 'start':start(e);break
    case 'pause':G?.pause(e);break
    case 'settings':show('settings',true);break
    case 'back':back();break
    case 'cancel':cancel();break
    case 'quit':G.quit();break
    case 'save':photo();break
    case 'retry':location.reload();break
  }
})
addEventListener('keydown',e=>{
  if(clean||e.repeat||e.ctrlKey||e.metaKey||e.altKey)return
  if(launch&&!rotated&&continuous.has(e.code)&&!e.defaultPrevented){
    pedals.add(e.code)
    e.preventDefault()
    return
  }
  if(G)return
  if(e.code==='Escape'&&escape())e.preventDefault()
  else if(e.code==='Enter'&&e.target===document.body&&enter(e))e.preventDefault()
},true)

window.flightCard={settings,mark,ready,sync,error,escape,enter}
if(!clean){
  const ring=$('spine').firstElementChild
  for(let i=1;i<8;i++)$('spine').append(ring.cloneNode(true))
  $('keyboard').hidden=touchPage
  $('screenKeys').hidden=!touchPage
  if(!scene||posed.has(scene))show(scene==='settings'?'settings':'home')
  orientation()
}
