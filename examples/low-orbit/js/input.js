// The player owns the orbit offsets. Nothing in the camera writes back to them.
const query=new URLSearchParams(location.search)
export const automated=!!(navigator.webdriver||window.__offlineTest||query.has('man')||query.has('bot')||query.has('scene')||query.has('film')||query.has('cinema'))
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
const codes=new Set('KeyA KeyD KeyS KeyW KeyQ KeyE KeyR KeyV ShiftLeft ShiftRight ArrowLeft ArrowUp ArrowRight ArrowDown Space'.split(' '))
export function controls(cv,st,settings,actions) {
  let pending=false, button=0, connected=false, pad0=0
  const key={}, tap={}, touch={}, look={yaw:0,pitch:0,zero(){this.yaw=this.pitch=0}}
  const active=()=>st.mode==='play'||st.mode==='grid'
  const down=(...list)=>list.some(code=>key[code]||tap[code]||touch[code])?1:0
  function clear(){for (const keys of [key,tap,touch])for(const code in keys)keys[code]=0}
  function move(dx,dy){
    const sensitivity=0.0021*settings.sens
    look.yaw+=sensitivity*dx
    look.pitch=clamp(look.pitch-dy*sensitivity*(settings.invertY?-1:1),-1.02,.356)
  }
  function release(){
    if(!automated&&document.pointerLockElement===cv)document.exitPointerLock()
  }
  async function lock(e){
    if(automated||!e?.isTrusted||navigator.webdriver||pending||!navigator.userActivation?.isActive||
      matchMedia('(pointer:coarse)').matches||document.pointerLockElement||!cv.requestPointerLock)return
    pending=true
    try{await cv.requestPointerLock({unadjustedMovement:true})}
    catch(err){
      if(err.name==='NotSupportedError'&&!automated&&!navigator.webdriver&&active()){
        try{await cv.requestPointerLock()}catch{}
      }
    }finally{pending=false}
  }
  addEventListener('mousemove',e=>{
    if(active()&&(automated||document.pointerLockElement===cv||(e.buttons&1)))move(e.movementX,e.movementY)
  })
  cv.addEventListener('pointerdown',e=>{
    if(!active()||e.pointerType!=='mouse')return
    if(e.button===1){e.preventDefault();look.zero()}
    else if(e.button===0)lock(e)
  })
  addEventListener('keydown',e=>{
    if(e.repeat||e.defaultPrevented)return
    if(e.code==='Escape'){actions.pause(e);return}
    if(!active()){if(e.code==='Enter'&&e.target===document.body)actions.enter(e);return}
    if(!codes.has(e.code))return
    e.preventDefault()
    if(e.code==='KeyV')look.zero()
    tap[e.code]=key[e.code]=1
  })
  addEventListener('keyup',e=>{key[e.code]=0})
  addEventListener('blur',()=>{clear();if(!automated&&active())actions.pause()})
  document.addEventListener('visibilitychange',()=>{if(document.hidden){clear();if(!automated&&active())actions.pause()}})
  document.addEventListener('pointerlockchange',()=>{
    const held=document.pointerLockElement===cv
    if(connected&&!held&&active()&&!automated)actions.pause()
    connected=held
  })
  function read(dt){
    const gp=automated?window.__testGamepad:Array.from(navigator.getGamepads?.()||[]).find(g=>g?.mapping==='standard')
    const btn=n=>gp?.buttons[n]?.value||0,axis=n=>{const v=gp?.axes[n]||0;return Math.sign(v)*Math.max(0,(Math.abs(v)-.12)/.88)}
    if(btn(9)&&!button)actions.pause()
    button=btn(9)
    if(!active()){
      const confirm=!pad0&&btn(0)
      pad0=btn(0)
      if(confirm)actions.enter()
      return null
    }
    if(btn(11))look.zero()
    if(gp)move(axis(2)*990*dt,axis(3)*740*dt)
    const value={
      steer:clamp(down('KeyD','ArrowRight')-down('KeyA','ArrowLeft')+axis(0)+(touch.steer||0),-1,1),
      gas:Math.max(btn(7),down('KeyW','ArrowUp')),brake:Math.max(btn(6),down('KeyS','ArrowDown')),
      hop:!!(down('Space')||(!pad0&&btn(0))),boost:!!(down('ShiftLeft','ShiftRight')||btn(2)||btn(1)),
      left:!!(down('KeyQ')||btn(4)),right:!!(down('KeyE')||btn(5)),reset:!!(down('KeyR')||btn(3))
    }
    if(!btn(0))pad0=0
    for(const code in tap)tap[code]=0
    return value
  }
  return {read,key,touch,look,lock,release,clear}
}
