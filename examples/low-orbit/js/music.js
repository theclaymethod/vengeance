// LOW ORBIT • 120 bpm. All lengths in the score are in quarter notes.
// The little rise, leap and sigh cross the bar line. Keeping the four
// notes fixed lets the same phrase go from B minor to D in daylight.
import { GAP, FINISH } from './track.js'

const beat = .5
const notes = {
  b:[35,54,59,62,69,73],   // Bm9
  g:[31,50,59,64,69,74],   // G6/9
  e:[40,55,59,62,66,71],   // Em9
  a:[33,52,57,62,69,71],   // A9sus
  f:[30,52,57,61,66,73],   // F#m7
  t:[35,55,62,66,69,74],   // Gmaj9/B
  u:[33,52,61,64,71,76],   // Aadd9
  h:[26,50,57,64,66,74],   // Dadd9
  j:[28,47,55,62,66,71],   // Em9
  i:[37,52,57,61,69,76],   // A/C#
  d:[38,54,57,64,69,74],   // Dadd9
  l:[30,50,57,64,69,74],   // Dadd9/F#
  r:[33,55,59,62,67,74]    // G/A
}
const bars = {
  lights:'bgatefgu', italy:'btgefgau', rocks:'bbefbgef',
  inverted:'etbfegra', rise:'hjlgabi'
}
const call = [[0,69,.59],[.76,71,.58],[1.49,78,1.72],[3.49,76,2.83]]
const answer = [[.48,74,1.04],[1.74,71,.46],[2.48,69,1.71],[4.5,66,2.38]]
const under = [[.25,71,1.25],[1.97,69,.62],[2.75,62,1.56],[4.51,64,2.45]]
const pitch = n => 440*2**((n-69)/12)
const clip = v => Math.max(0, Math.min(1,v))

export function makeMusic(ctx,destination,clock) {
  const gain = (dest,value) => {
    const g = ctx.createGain()
    g.gain.value = value
    g.connect(dest)
    return g
  }
  function wave(harmonics) {
    let im = Float32Array.of(0,...harmonics)
    return ctx.createPeriodicWave(new Float32Array(im.length),im)
  }
  let wood,brass,hollow,ribbon,keys
  const patch=[
    ()=>wood=wave([1,.41,.25,.26,.17,.12,.098,.12,.058,.039,.041,.034,.016,.029]),
    ()=>brass=wave([1,.49,.31,.28,.24,.18,.14,.12,.10,.09,.08,.08,.065,.064,.062,.055]),
    ()=>hollow=wave([1,.17,.18,.15,.09,.082,.113,.07,.045,.062,.06,.01,.04,.04]),
    ()=>ribbon=wave([1,.55,.29,.22,.20,.164,.14,.11,.1,.1,.079,.07,.067,.049,.048]),
    ()=>keys=wave([1,.19,.08,.15,.048,.024,.051,.047,.01,.02])
  ]
  // Repeatable skins and a short stereo room. No samples, requests or timers.
  let seed = 913497
  const random = () => ((seed = Math.imul(seed,1664525)+1013904223|0)/2147483648)
  const fs = ctx.sampleRate
  const noise = ctx.createBuffer(1,Math.round(fs*.28),fs)
  const room = ctx.createBuffer(2,Math.min(32768,Math.round(fs*.675)),fs)
  function filter(dest,type,cut,q=.58) {
    const f=ctx.createBiquadFilter()
    f.type=type
    f.frequency.value=cut
    f.Q.value=q
    f.connect(dest)
    return f
  }
  const level=1.15
  const bus = gain(destination,level)
  const send = gain(bus,1)
  const wet = ctx.createConvolver()
  wet.connect(filter(gain(bus,1.41),'lowpass',3900))
  send.connect(filter(wet,'highpass',215))
  const echo = ctx.createDelay(.5)
  echo.delayTime.value = beat*.75
  echo.connect(filter(gain(bus,.14),'lowpass',2000))
  send.connect(echo)
  const seats = []
  for(let j=-4;j<=4;j++) {
    const p = ctx.createStereoPanner()
    p.pan.value=j*.225
    p.connect(send)
    seats[j+4]=p
  }
  // Do one small piece of work per grid frame. A direct entry into a
  // running race can skip the grid; the room will join in a moment later.
  let warmed=0, cursor=0
  const lead=Math.round(fs*.019), plane=room.length-lead
  function warm(playing) {
    while(warmed<patch.length) {
      patch[warmed++]()
      if(!playing) return
    }
    if(cursor===0) {
      const samples=noise.getChannelData(0)
      for(let j=0;j<samples.length;j++) samples[j]=random()
    }
    if(cursor<2*plane) {
      const right=cursor>=plane
      const v=room.getChannelData(right?1:0)
      const start=lead+(right?cursor-plane:cursor)
      const end=Math.min(v.length,start+4096)
      for(let j=start;j<end;j++) {
        const k=1-j/v.length
        v[j]=random()*k*k*(k*.45+.55)
      }
      cursor+=end-start
    } else {
      wet.buffer=room
      ++cursor
    }
  }
  let band,on,muted=false
  let edge=0,gateEnd=0,from=level
  function gate(t,closed,d) {
    if(muted===closed&&d>0) return
    const a=bus.gain
    const last=muted?0:level
    const held=gateEnd<=t?last:from+(last-from)*clip((t-edge)/(gateEnd-edge))
    const value=closed?0:level
    if(a.cancelAndHoldAtTime) a.cancelAndHoldAtTime(t)
    else a.cancelScheduledValues(t)
    // Pin both boundaries. Otherwise a ramp scheduled ahead by the
    // offline mixer would start at the *previous* gain automation event.
    a.setValueAtTime(d?held:value,t)
    if(d) a.linearRampToValueAtTime(value,t+d)
    edge=t;gateEnd=t+d;from=held;muted=closed
  }
  function open() {
    band = [ctx.createGain(),...seats.map(()=>ctx.createGain()),...seats.map(()=>ctx.createGain())]
    band[0].connect(bus)
    for(let j=0;j<9;j++) {
      band[j+1].connect(seats[j])
      band[j+10].connect(band[j+1])
    }
    on = new Set()
  }
  function close(t,release) {
    if(!band) return
    for(let j=0;j<10;j++) {
      const g=band[j].gain
      g.setValueAtTime(1,t)
      g.linearRampToValueAtTime(0,t+release)
    }
    for(const source of on) source.stop(t+release+.002)
    band=null
  }
  function source(t,end,shape,n,out) {
    let src
    if(shape) {
      src=ctx.createOscillator()
      if(shape!=='sine') src.setPeriodicWave(shape)
      src.frequency.value=pitch(n)
    } else {
      src=ctx.createBufferSource()
      src.buffer=noise
    }
    src.connect(out)
    src.start(t)
    src.stop(end+.004)
    const live=on
    live.add(src)
    src.onended=()=>live.delete(src)
    return src
  }
  function env(t,end,dest,level,attack,decay,hold,fade) {
    const g=gain(dest,0)
    const e=g.gain
    e.setValueAtTime(0,t)
    e.linearRampToValueAtTime(level,t+attack)
    e.exponentialRampToValueAtTime(level*hold,Math.min(end,t+attack+decay))
    if(end>t+attack+decay) e.linearRampToValueAtTime(level*hold*.91,end)
    e.exponentialRampToValueAtTime(level*hold*.14,end+fade*.55)
    e.exponentialRampToValueAtTime(.00005,end+fade)
    e.linearRampToValueAtTime(0,end+fade+.003)
    return g
  }
  // Picked bass, slightly sharp at first. The moving lowpass follows
  // right-hand pressure. Ghost notes have both less weight and less bite.
  function bass(t,n,d,v) {
    const end=t+d
    const sub=n<30
    const g=env(t,end,band[0],v*(sub?.128:.141),.012,.19,.57,.116)
    const lp=filter(g,'lowpass',920,.77)
    lp.frequency.setValueAtTime(150+v*930,t)
    lp.frequency.exponentialRampToValueAtTime(n>42?298:164,t+d*.62)
    const o=source(t,end+.132,wood,n,lp)
    o.detune.setValueAtTime(6+13*v,t)
    o.detune.exponentialRampToValueAtTime(.1,t+.04)
    o.detune.linearRampToValueAtTime(-9,end)
    source(t,end+.132,'sine',sub?n+12:n,gain(g,sub?.49:.29))
  }
  function violin(t,n,d,v,p) {
    const end=t+d
    for(let k of [-1,1]) {
      const g=env(t,end,band[14+p*k],v*.038,.29,.93,.84,1.19)
      const o=source(t,end+1.19,ribbon,n,g)
      o.detune.setValueAtTime(11*k,t)
      o.detune.linearRampToValueAtTime(4*k,t+d*.36)
      o.detune.linearRampToValueAtTime(8*k,end)
    }
  }
  function sing(t,n,d,v,p) {
    const end=t+d
    for(let k of [-1,0,1]) {
      const g=env(t,end,band[5+p+k*2],v*(k?.043:.088),k?.044:.027,.24,.78,.43)
      const lp=filter(g,'lowpass',1720,.66)
      lp.frequency.setValueAtTime(800,t)
      lp.frequency.linearRampToValueAtTime(2250+.65*pitch(n),t+.068)
      lp.frequency.exponentialRampToValueAtTime(1180,end)
      const o=source(t,end+.43,k?hollow:brass,n,lp)
      const tune=o.detune
      tune.setValueAtTime(k*12-(n===78?93:14),t)
      tune.linearRampToValueAtTime(k*7,t+(n===78?.084:.046))
      for(let j=0,u=t+.24;u<end;u+=.11,j++)
        tune.linearRampToValueAtTime(k*6+Math.min(7,j*2)*(j%2?-1:1),u)
      tune.linearRampToValueAtTime(k*4-12,end+.15)
    }
    const attack=env(t,t+.171,band[p+5],v*.029,.018,.13,.08,.17)
    const overtone=source(t,t+.346,'sine',n+12,attack)
    overtone.detune.setValueAtTime(15,t)
    overtone.detune.linearRampToValueAtTime(-3,t+.1)
  }
  function warmth(t,n,d,v,p) {
    const g=env(t,t+d,band[p+5],v*.079,.076,.25,.82,.46)
    const o=source(t,t+d+.46,brass,n-12,filter(g,'lowpass',1080))
    o.detune.setValueAtTime(-38,t)
    o.detune.linearRampToValueAtTime(2,t+.105)
    o.detune.linearRampToValueAtTime(-6,t+d)
  }
  // The descant only joins once the wheels have found the far ribbon.
  // Its attack is slow, so the four front edges still belong to the solo.
  function halo(t,n,d,v,p) {
    for(let k of [-1,1]) {
      const left=p*k
      const g=env(t,t+d,band[left+5],v*.049,.164,.24,.82,.63)
      const lp=filter(g,'lowpass',2030)
      const o=source(t,t+d+.63,k<0?keys:hollow,n,lp)
      o.detune.setValueAtTime(k*13-23,t)
      o.detune.linearRampToValueAtTime(2.7*k,t+.18)
      o.detune.linearRampToValueAtTime(6.2*k,t+d)
    }
  }
  function harp(t,n,d,v,p) {
    const g=env(t,t+d,band[p+5],v*.043,.009,d,.13,.162)
    const o=source(t,t+d+.162,keys,n,g)
    o.detune.setValueAtTime(16,t)
    o.detune.linearRampToValueAtTime(-4,t+.054)
  }
  function thump(t,n,d,v) {
    const g=env(t,t+.196,band[0],v*.198,.003,.193,.04,.045)
    const o=source(t,t+.241,'sine',30,g)
    o.frequency.setValueAtTime(194,t)
    o.frequency.exponentialRampToValueAtTime(62,t+.038)
    o.frequency.exponentialRampToValueAtTime(44,t+.185)
    for(let j=10;j<19;j++) {
      const a=band[j].gain
      a.setValueAtTime(1,t)
      a.linearRampToValueAtTime(1-v*.47,t+.025)
      a.linearRampToValueAtTime(1,t+.195)
    }
  }
  function skin(t,n,d,v,p) {
    const snare=n===1, l=snare?.15:.062
    const g=env(t,t+l,band[5+p],v*(snare?.117:.067),.004,l,.021,.035)
    source(t,t+l+.035,null,0,filter(g,'bandpass',snare?1850:4800,snare?.73:1.21))
    if(snare) {
      const k=env(t,t+.085,band[0],v*.029,.002,.08,.052,.032)
      const a=source(t,t+.117,hollow,54,k)
      a.frequency.setValueAtTime(212,t)
      a.frequency.exponentialRampToValueAtTime(154,t+.052)
    }
  }
  let state='menu',scene='',bar=0,next=0,pending=[],recent=[],rest=0
  let step=0
  function build(r) {
    const s=r.s
    const part=s<66?'pulse':s<1125?'lights':s<1950?'italy':
      s<2650?'rocks':s<GAP[1]?'inverted':'rise'
    if(scene!==part){scene=part;bar=0;step=0;pending=[]}
    recent=recent.filter(a=>a[0]+a[3]>next-.18)
    const lights=scene==='lights', italy=scene==='italy', rocks=scene==='rocks'
    const flip=scene==='inverted', sunrise=scene==='rise'
    const j=bar%8
    const off=bar%2
    const weight=.86+clip(Math.abs(r.drift||0))*.19+clip(r.boost||0)*.17
    function add(fn,u,n,d,v,p=0) {
      pending.push([next+u*beat,fn,n,d*beat,v,p])
    }
    function phrase(pattern,transpose,level) {
      for(const [u,n,d] of pattern) {
        const pressure=level*(u>=3?.93:n===78?1.08:1)
        add(sing,u+.027,n+transpose,d,pressure)
        if(sunrise) add(warmth,u+.057,n+transpose,d,pressure*.83)
      }
    }
    if(part==='pulse') {
      add(bass,0,35,.49,bar===0?1:.78)
      add(thump,0,0,0,.69)
    } else {
      const prelude=flip&&s>3230
      // Seven colours, seven bass notes. In a longer race hold the
      // fourth and sixth before stepping into the leading note.
      const last=step
      if(sunrise) step=bar<4?bar:s<4310?3:s<4470?4:s<4640?5:6
      const dominant=sunrise&&step===6
      const a=notes[prelude?(s>3440?'u':s>3335?'a':'r'):bars[part][sunrise?step:j]]
      const intensity=sunrise?1.01:italy?.91:rocks?.56:flip?.69:bar<2?.53:.82
      for(let k=1;k<=4;k++)
        add(violin,k*.019,a[k],3.9,intensity*(k>2?.78:1),k%2?3:-4)
      if(sunrise&&!dominant) {
        const chorus=bar===0||j===0&&s<4310||step===4&&last!==4
        if(chorus) {
          phrase(call,0,1.23)
          add(halo,.05,76,.63,.63,3)
          add(halo,.81,78,.64,.67,3)
          add(halo,1.68,81,1.77,.95,3)
          add(halo,3.58,83,2.74,.86,-3)
        }
        if(step===1||step===5&&last===4) {
          add(halo,2.55,81,.8,.74,3)
          add(halo,3.35,78,.76,.84,-3)
        }
        if(step===2) {
          phrase(answer,0,.94)
          add(halo,.45,78,1.99,.81,3)
          add(halo,2.6,76,1.77,.86,3)
        }
        if(step===3&&last===2) {
          add(halo,.49,71,2.11,.88,-3)
          add(halo,2.92,76,.97,.74,3)
        }
        if(step===last&&!chorus) {
          add(sing,.51,off?69:71,1.31,.79,0)
          add(sing,2.04,off?71:74,1.82,.94,1)
        }
        add(violin,.07,a[5],4,.61,2)
      } else if(lights) {
        if(j===0) phrase(call,0,1.01)
        if(j===2) add(sing,1.48,64,2.52,.54,-1)
        if(j===4) phrase(call,-12,1.02)
        if(j===6) phrase(answer,0,.62)
      } else if(italy&&!off) {
        if(j%4===0) phrase(call,0,1.04)
        else {
          add(sing,.48,74,1.06,.83)
          add(sing,1.71,71,1.44,.81)
          add(sing,3.49,78,2.17,.86)
        }
      } else if(flip&&!off&&!prelude) phrase(under,0,.76)
      else if(rocks&&off) add(sing,.53,a[4],2.28,.46,1)
      if(dominant) {
        add(sing,.015,69,1.36,.72)
        add(sing,1.54,71,1.26,.84)
        add(sing,3,73,.93,.97)
        add(halo,.018,76,1.45,.86,-3)
        add(halo,1.58,78,1.28,.89,-3)
        add(halo,3.01,81,.93,.95,3)
      } else if(prelude) {
        if(s<3335) {
          add(sing,.19,69,1.97,.64)
          add(sing,2.56,71,1.27,.67)
        } else if(s<3440) {
          add(sing,.02,74,2.36,.76)
          add(sing,2.53,71,1.26,.68)
        } else {
          add(sing,.04,76,3.72,.91)
        }
      }
      const b=a[0], pedal=rocks||flip&&!prelude||lights&&bar<2
      const drive=pedal?.78:sunrise?1.07:1
      if(sunrise) {
        add(bass,.03,b,1.28,1.09)
        add(bass,1.49,b+12,.39,.76)
        add(bass,2.04,b,.65,1)
        const fifth=step===2?b+8:step===6?b+3:b+7
        add(bass,2.77,fifth,.34,.76)
        add(bass,3.49,b+12,.39,.81)
      } else {
        add(bass,.034,b,pedal?1.49:off?.59:1.19,drive)
        if(!pedal) add(bass,off?.78:1.25,b+12,.27,drive*.56)
        add(bass,1.575,b,pedal?.89:.41,drive*.83)
        if(!pedal) add(bass,2.27,b+7,.58,drive*.71)
        add(bass,2.988,b,off||rocks?.87:.38,drive*.96)
        if(!off&&!rocks) add(bass,3.55,b+12,.28,drive*.69)
      }
      const rhythm=pedal?[0,2.51]:italy||sunrise?[0,1,2,3]:off?[0,1.51,2,3.5]:[0,1,2,3]
      for(let k of rhythm) add(thump,k,0,0,(k===0?1:.76)*drive)
      if(!rocks&&!(lights&&j<2)) {
        for(let k of (pedal?[2]:[1,3])) add(skin,k+.021,1,.34,.8*drive,-1)
        for(let k=0;k<4;k++) {
          if((lights&&j<2||pedal)&&k%2) continue
          add(skin,k+.514,0,.21,(k%2?.67:.53)*drive,k%2?-2:2)
        }
      }
      const steps=off?[2,4,3,1,4,5,3,2]:[1,3,4,5,2,4,3,5]
      for(let k=0;k<steps.length;k++) {
        if(pedal&&k%3!==1 || lights&&bar<2&&k<4) continue
        const at=k*.5+(k%2?.022:0)
        add(harp,at,a[steps[k]],.68,weight*intensity*(k%3===1?.78:.47),k%2?3:-3)
        if(sunrise&&k%2===1 || prelude&&k>3)
          add(harp,at+.238,a[steps[k]]+12,.44,weight*.34,k%3===1?-4:4)
      }
    }
    bar++
    next+=beat*(part==='pulse'?1:4)
    pending.sort((a,b)=>a[0]-b[0])
  }
  function cue(t) {
    scene=''
    next=t+.012
    bar=0
    pending=[]
    recent=[]
  }
  function finish(t) {
    scene='out'
    pending=[]
    recent=[]
    close(t,.15)
    open()
    const c=notes.d
    function last(fn,u,n,d,v,p=0) {
      pending.push([t+u,fn,n,d,v,p])
    }
    last(thump,0,0,0,1)
    last(bass,.035,c[0],1.67,1.15)
    for(let k=1;k<c.length;k++) {
      last(violin,k*.012,c[k],2.57,1.16,k%2?-4:3)
      last(harp,k*.047,c[k],1.15,.86,k%2?2:-2)
    }
    last(sing,.014,74,1.94,1.16)
    last(warmth,.063,74,2.04,.97)
    last(halo,.053,78,1.84,1.17,-3)
    last(halo,.285,81,1.53,.84,4)
    last(harp,.31,81,1.46,.84,3)
    last(harp,.485,86,1.38,.58,-3)
    pending.sort((a,b)=>a[0]-b[0])
  }
  function mode(name) {
    if(name===state) return
    const t=clock()
    if(name==='pause') {
      rest=t
      // Re-enter held notes without another kick. Notes already queued
      // within the short lookahead also return on the original grid.
      for(const a of recent) {
        const [at,fn,n,d,v,p]=a
        if(at>=t) pending.push(a)
        else if(fn===violin||fn===sing||fn===warmth||fn===halo) {
          const remaining=at+d-t
          if(remaining>(fn===violin||fn===halo?.38:.18))
            pending.push([t+.011,fn,n,remaining,v*.86,p])
        }
      }
      recent=[]
      pending.sort((a,b)=>a[0]-b[0])
      close(t,.02)
      gate(t,true,.017)
    } else if(name==='menu') {
      close(t,.029)
      gate(t,true,.022)
      cue(t)
    } else if(state==='pause') {
      next+=t-rest
      for(let note of pending) note[0]+=t-rest
    }
    state=name
  }
  function update(dt,st) {
    mode(st.mode)
    if(cursor<=2*plane) warm(state==='play')
    if(state!=='play') return
    const t=clock(), r=st.r
    if(r.flight==='gap'||scene==='gap'&&r.fall) {
      if(scene!=='gap') {
        gate(t,true,0)
        close(t,.009)
        pending=[]
        recent=[]
        scene='gap'
      }
      return
    }
    gate(t,r.s>=GAP[0]-8&&r.s<GAP[0]&&r.v>1,.024)
    if(scene!=='out'&&(r.finished||!r.fall&&r.s>=FINISH)) finish(t+.005)
    if(!band) {
      open()
      if(!scene||scene==='gap') cue(t)
    }
    const until=t+.109
    if(scene!=='out') {
      if(next<t-1) cue(t)
      // Let the current chord ring across the beam. A pickup this late
      // would produce two downbeats just a fraction of a beat apart.
      const crossing=r.v>0&&FINISH-r.s<r.v*.35
      if(next<=until&&!crossing) build(r)
    }
    while(pending.length&&pending[0][0]<=until) {
      const a=pending.shift(),[when,fn,n,d,v,p]=a
      if(when>t-.084) {
        recent.push(a)
        fn(Math.max(t+.002,when),n,d,v,p)
      }
    }
  }
  function start() {
    const t=clock()
    close(t,.026)
    gate(t,true,.024)
    cue(t)
    state='grid'
  }
  return {start,mode,update,dispose(){
    close(clock(),.018)
    bus.disconnect()
  }}
}
