// Structure-borne sound. The listener sits inside the helmet. The engine,
// the deck and the other drivers all reach it through the seat and straps.
import {automated} from './input.js'
import {SWITCHES} from './timing.js'
import {bounds, panelPhase, GAP} from './track.js'
import {makeMusic} from './music.js'

const {min,max,abs,floor,sin,cos,exp,sqrt,PI}=Math
const clamp=(v,lo=0,hi=1)=>min(hi,max(lo,v))
const smooth=(lo,hi,v)=>{const x=clamp((v-lo)/(hi-lo));return x*x*(3-2*x)}
const hz=[440,493.883,554.365,587.330,659.255,739.989,783.991]
const gantries=[5.4,25.6,43.4,58,70.4]

// The shader fans the panes apart at both ends of a split. Use the same
// coordinates for the singing glass, including the narrow two-colour lip.
function colour(s,t,ribbon){
  const {left,right}=bounds(s,t,ribbon),width=(right-left)/7
  if(width<=0)return 3
  let p=(t-left)/width
  if(width<2.3){
    const d=s<3500?min(s-3000,3330-s):3921-s
    const origin=width<1.5?7:0
    p=origin+(p-origin)*(width/3+(1-width/3)*smooth(0,36,d))
  }
  return clamp(p,0,6.9999)
}

function generator(seed){
  return ()=>{
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5
    return (seed>>>0)/4294967296
  }
}

// Avoid filling the automation queue with the tiny settling deltas from
// suspension and steering. Every audible change has a continuous envelope.
function aim(p,v,t,tau=.035,tolerance=.002){
  if(abs(p.lastAim-v)<=.000001+abs(v)*tolerance)return
  p.lastAim=v
  p.setTargetAtTime(v,t,tau)
}

export function makeSound(settings={},options={}){
  let x=options.ctx,ready=false,dead=false,armed=false,stage='menu'
  const clock=options.clock||(()=>x.currentTime)
  let graph,score,run,noise,crank,fragment,knocks,random,quietAt=-Infinity
  const loops=[],transients=new Set(),ribbon={},wear=generator(875102),texture=generator(372459)
  function retired(){transients.delete(this)}
  function track(src){
    transients.add(src)
    src.onended=retired
    return src
  }

  // gesture.js owns the device. Importing this file, looking at a posed
  // scene, and calling unlock without a gesture context are all silent.
  function unlock(context=x){
    if(dead||!context||context.state==='closed')return false
    const offline=options.clock&&context instanceof OfflineAudioContext
    if(!offline&&(automated||navigator.webdriver||document.hidden))return false
    if(ready)return context===x
    x=context;ready=true
    return true
  }

  function amp(value=1,out){
    const g=x.createGain()
    g.gain.value=value
    if(out)g.connect(out)
    return g
  }
  function pan(out,v=0){
    const p=x.createStereoPanner()
    p.pan.value=clamp(v,-1,1)
    p.connect(out)
    return p
  }
  function filter(type,freq,q=.1){
    const f=x.createBiquadFilter()
    f.type=type;f.frequency.value=freq;f.Q.value=q
    return f
  }
  function oscillator(freq,wave){
    const o=x.createOscillator()
    if(wave)o.setPeriodicWave(wave)
    o.frequency.value=freq
    return o
  }
  function loop(src,out,offset){
    src.connect(out)
    if(offset===undefined)src.start(clock())
    else src.start(clock(),offset)
    loops.push(src)
    return src
  }
  function dust(rate=1){
    const src=x.createBufferSource()
    src.buffer=noise;src.loop=true;src.playbackRate.value=rate
    return src
  }
  function reflection(src,out,seconds,freq,gain,pos){
    const d=x.createDelay(.2)
    d.delayTime.value=seconds
    src.connect(d).connect(filter('lowpass',freq)).connect(amp(gain)).connect(pan(out,pos))
  }

  // Shared excitation for tyres, the regulator and loose chips. Colour
  // comes from the mechanical and vocal resonances in the graph.
  function makePatches(){
    noise=x.createBuffer(1,65536,24000)
    const data=noise.getChannelData(0)
    let state=39009783
    for(let i=0;i<data.length;i++){
      state^=state<<13;state^=state>>>17;state^=state<<5
      data[i]=state/2147483648
    }
    // Successive pressure pulses differ in strength and spacing. The
    // alternating stroke is still audible at the low end of a small speaker.
    const real=new Float32Array(46),imag=new Float32Array(46)
    for(let i=1;i<real.length;i++){
      const p=2*PI*i*.426
      const a=(1+.29*exp(-.53*(i-3)**2))/(1+.103*i*i)
      real[i]=a*(1+.68*cos(p))
      imag[i]=a*(.68*sin(p)-.25)
    }
    crank=x.createPeriodicWave(real,imag)
    // Small irregular fragments have several modes that are not simple
    // multiples of the loudest one. Keep those separate from the long,
    // tuned resonances of the intact optical panes.
    const modes=new Float32Array(44)
    modes[7]=.19;modes[10]=1;modes[13]=.31;modes[19]=.42
    modes[26]=.62;modes[31]=.17;modes[39]=.29;modes[43]=.19
    fragment=x.createPeriodicWave(new Float32Array(modes.length),modes)
    knocks=[]
  }
  // Short rubber impacts on the bevel. Build the variations in separate
  // frames of the countdown, while all the wheels are still at rest.
  function prepareJoints(playing){
    const rnd=wear
    while(knocks.length<9&&(playing||run.elapsed>.49+knocks.length*.043)){
      const buffer=x.createBuffer(1,1392,24000)
      const d=buffer.getChannelData(0)
      // Recursive damped modes, from the broad suspension resonance up
      // to the short leading click. No per-sample transcendental work.
      for(const [f,level,loss] of [[133+38*rnd(),1,104],[354+190*rnd(),.39,156],[780+540*rnd(),.16,244]]){
        const w=f*2*PI/24000,r=exp(-loss/24000),a=2*r*cos(w),b=r*r
        let y=0,p=-level*sin(w)/r
        for(let i=0;i<d.length;i++){
          d[i]+=y
          const next=a*y-b*p
          p=y;y=next
        }
      }
      let grain=0,decay=1
      for(let i=0;i<d.length;i++){
        grain+=.32*(rnd()-.5-grain)
        d[i]=(d[i]+grain*2.2*decay)*min(1,i/53,(d.length-i)/72)
        decay*=.99
      }
      knocks.push(buffer)
    }
  }
  function resonance(out,freq,q,pos,rate=1){
    const g=amp(0,pan(out,pos))
    const f=filter('bandpass',freq,q)
    f.connect(g)
    loop(dust(rate),f,texture()*noise.duration)
    return {level:g.gain,tune:f.frequency}
  }
  function power(out,player){
    const position=pan(out)
    const level=amp(0,position)
    const src=oscillator(28,crank)
    const inlet=filter('lowpass',player?710:380)
    inlet.connect(level)
    loop(src,inlet)
    if(player){
      // Ignition jitter, exhaust turbulence and motor speed share one
      // phase. Pressure noise is loudest at the top of a cylinder stroke.
      const slow=filter('lowpass',24)
      loop(dust(),slow,.15)
      slow.connect(amp(511)).connect(src.detune)
      const flutter=amp(.16)
      src.connect(amp(.63)).connect(flutter.gain)
      const shell=filter('bandpass',261,1.1)
      loop(dust(.84),shell,1.19)
      shell.connect(flutter).connect(level)
    }
    return {speed:src.frequency,level:level.gain,pan:position.pan,cut:inlet.frequency,body:inlet.Q}
  }
  function setup(){
    makePatches()
    const b=graph={}
    // Linear through ordinary running levels, with a soft ceiling for
    // coincident wheel strikes, music accents and collisions at full gain.
    const shaper=x.createWaveShaper()
    const curve=new Float32Array(4097)
    for(let i=0;i<curve.length;i++){
      const a=(i-2048)/1024,v=abs(a)
      curve[i]=v<.62?a:Math.sign(a)*(.62+.28*Math.tanh((v-.62)/.28))
    }
    shaper.curve=curve
    shaper.connect(x.destination)
    b.main=amp(.5,shaper)
    b.sounds=amp(clamp(settings.sounds??.85),b.main)
    b.music=amp(clamp(settings.music??.7),b.main)
    b.score=amp(0,amp(1.37,b.music))
    b.seat=amp(0,b.sounds)
    b.breath=amp(0,b.sounds)
    b.suit=amp(0,b.sounds)
    // All returns are upstream of the seat gate. Between the two lips
    // of the gap the only remaining path to the output is the regulator.
    const cut=filter('highpass',31)
    cut.connect(b.seat)
    b.deck=amp(1,cut)
    b.frame=amp(1,b.deck)
    b.echo=amp(0)
    b.frame.connect(b.echo)
    reflection(b.echo,b.deck,.031,1800,.28,-.78)
    reflection(b.echo,b.deck,.064,1250,.21,.7)
    reflection(b.echo,b.deck,.117,1040,.14,-.26)
    b.engine=power(b.frame,true)
    b.opponents=Array.from({length:5},()=>power(b.frame,false))
    b.front=pan(b.frame,-.11);b.rear=pan(b.frame,.11)
    b.ribs=resonance(b.frame,186,2.1,.04,.78)
    b.left=resonance(b.frame,302,.8,-.63,.81)
    b.right=resonance(b.frame,386,.8,.63,1.07)
    b.drive=resonance(b.frame,850,.73,.04)
    b.skid=resonance(b.frame,194,14,-.25,.78)
    b.scrub=resonance(b.frame,391,11,.3,.64)
    b.burn=resonance(b.frame,376,1.1,.24,.91)
    b.throat=resonance(b.breath,400,4.7,.02,.96)
    b.mouth=resonance(b.breath,1210,2.38,-.07,.91)
    b.vent=resonance(b.breath,2700,2.4,.16)
    b.chest=resonance(b.breath,179,2.7,-.02,.96)
    const voice=amp(0,b.breath)
    // Glottal pulses carry a few low partials. High frequencies
    // come from the constriction and the valve, not the folds.
    const harmonics=new Float32Array([0,.81,0.59,.34,.19,.057,.039])
    const airway=x.createPeriodicWave(new Float32Array(harmonics.length),harmonics)
    const folds=loop(oscillator(110,airway),voice)
    const tension=filter('lowpass',38)
    loop(dust(),tension,1.3)
    tension.connect(amp(867)).connect(folds.detune)
    b.voice={level:voice.gain,tune:folds.frequency}
    const glass=amp(1,b.frame)
    reflection(glass,b.deck,.034,2600,.31,-.73)
    reflection(glass,b.deck,.053,2950,.25,.68)
    b.glass=glass
    const edge=new Float32Array(43)
    edge[8]=1;edge[21]=.17;edge[41]=.057
    const bowed=x.createPeriodicWave(new Float32Array(edge.length),edge)
    b.notes=hz.map((f,i)=>{
      const g=amp(0,pan(glass,(i-3)*.19))
      const o=loop(oscillator(f/8,bowed),g)
      return {level:g.gain,detune:o.detune}
    })
    score=makeMusic(x,b.score,clock)
  }

  function volume(p,value,t){
    if(p.lastAim===value)return
    // There is no animation tick under the paused card. A slider can
    // change while the output is closed. Install its exact value before
    // reopening, without letting the old gain through during a crossfade.
    if(t>=quietAt){
      p.setValueAtTime(value,t)
      p.lastAim=value
    }else aim(p,value,t,.012,0)
  }
  function volumes(t){
    volume(graph.sounds.gain,clamp(settings.sounds??.85),t)
    volume(graph.music.gain,clamp(settings.music??.7),t)
  }
  function start(){
    if(dead)return
    armed=true;stage=''
    if(!ready)return
    if(!graph)setup()
    random=generator(64198)
    const t=clock()
    if(run){
      clearRim(t)
      aim(run.events.gain,0,t,.007)
    }
    run={events:amp(1,graph.frame),lamp:0,grid:false,lane:-1,elapsed:0,
         crossed:-1,front:null,rear:null,gap:false,nextHit:0}
    volumes(t)
    score.start()
  }
  function mode(name){
    if(dead||!name)return
    if(!run&&ready&&armed)start()
    if(name===stage)return
    stage=name
    if(!graph)return
    score.mode(name)
    const t=clock(),b=graph
    volumes(t)
    const active=name==='play'||name==='grid'
    if(!active)clearRim(t)
    quietAt=active?Infinity:t+(name==='end'?4:.17)
    if(name==='menu')armed=false
    const gap=run.gap
    aim(b.seat.gain,active&&!gap?1:0,t,active?.022:.009)
    aim(b.score.gain,active&&!gap?1:0,t,name==='end'?.44:active?.035:.011)
    aim(b.breath.gain,active?1:0,t,.01)
    aim(b.suit.gain,name==='menu'||name==='end'?1:0,t,.01)
  }
  function dispose(){
    if(dead)return
    dead=true
    score?.dispose()
    if(graph){
      const t=clock()
      aim(graph.main.gain,0,t,.004)
      for(const o of loops)o.stop(t+.048)
      for(const src of transients)src.stop(t+.048)
    }
    loops.length=0
    transients.clear()
    run=score=graph=crank=fragment=noise=knocks=x=null
  }

  // Transient sources stop at the end of their own envelopes. Nothing
  // needs a timer, and a restart retires the previous event bus as a unit.
  function strike(src,out,t,level,rise,tail,position,offset){
    track(src)
    const g=amp(0),p=g.gain
    p.setValueAtTime(0,t)
    p.linearRampToValueAtTime(level,t+rise)
    p.setTargetAtTime(0,t+rise,tail)
    src.connect(g)
    g.connect(position?pan(out,position):out)
    if(offset===undefined)src.start(t)
    else src.start(t,offset)
    src.stop(t+rise+tail*8+.007)
  }
  function ring(t,f,level,tail,pos=0,bend=1,rise=.002,out=run.events){
    const o=oscillator(f)
    if(bend!==1){
      o.frequency.setValueAtTime(f,t)
      o.frequency.setTargetAtTime(f*bend,t,tail*.42)
    }
    strike(o,out,t,level,rise,tail,pos)
  }
  function puff(t,f,q,level,rise,tail,pos=0,bend=1,out=run.events){
    const f1=filter('bandpass',f,q)
    f1.connect(out)
    if(bend!==1){
      f1.frequency.setValueAtTime(f,t)
      f1.frequency.setTargetAtTime(f*bend,t,tail*.7)
    }
    strike(dust(),f1,t,level,rise,tail,pos,random()*noise.duration)
  }
  function relay(t,amount,pos){
    puff(t,1370,.84,.29*amount,.001,.009,pos)
    ring(t,422,.056*amount,.014,pos,.71)
    puff(t+.024,893,1.45,.15*amount,.002,.018,pos)
  }
  function radio(t,amount){
    relay(t,amount,-.24)
    puff(t+.013,1090,.82,.088*amount,.012,.05,-.23,1.6)
    puff(t+.093,1460,.85,.15*amount,.003,.012,-.22)
  }
  function ui(){
    if(!graph)return
    volumes(clock())
    if(stage!=='menu'&&stage!=='end')return
    const t=clock()+.002,out=graph.suit
    puff(t,1260,.62,.086,.019,.029,-.2,.54,out)
    puff(t+.042,1880,.73,.037,.008,.014,-.24,.61,out)
    ring(t+.08,331,.043,.023,-.15,.76,.003,out)
  }
  function glass(t,index,amount,pos){
    const f=hz[index]
    ring(t,f,.053*amount,.154,pos,1,.006)
    ring(t+.009,f*1.0032,.026*amount,.211,-pos,1,.013)
    ring(t+.002,f*2.674,.034*amount,.082,pos)
    ring(t+.004,f*5.118,.012*amount,.037,pos)
  }
  function thump(t,amount,pos,scale=1){
    // A short rigid impact reaches the seat before the frame flexes.
    puff(t,480*scale,.74,.58*amount,.002,.024,pos,.37)
    ring(t+.001,176*scale,.122*amount,.035,pos,.67)
    ring(t+.008,101*scale,.223*amount,.073,0,.59,.005)
    puff(t+.018,166*scale,1.09,.59*amount,.019,.068,-pos,.61)
    ring(t+.021,558*scale,.028*amount,.039,-pos,.97)
  }
  // Follow the inside rail as the two ribbons separate. Its left edge
  // can be several metres to the right of the centre of the course.
  function kerb(s,t){
    const {left,right}=bounds(s,t,ribbon)
    return t>(left+right)*.5?.64:-.64
  }
  function clearRim(t,release=false){
    const rim=run.rim
    if(!rim)return
    aim(rim.level,0,t,.019)
    rim.src.stop(t+.148)
    if(release&&t-rim.start>.17){
      const a=smooth(.17,.36,t-rim.start)*rim.strength
      ring(t,1037,.060*a,.094,rim.pos,.993,.004)
      ring(t+.005,2367,.047*a,.052,rim.pos,.988,.005)
      ring(t+.011,680,.092*a,.069,rim.pos,.97,.003)
    }
    run.rim=null
  }
  function scrape(t,r,load,spd){
    // The impact reports transverse speed only. Continued rubbing comes
    // from travel along the rail while a loaded tyre still touches it.
    const {left,right}=bounds(r.s,r.t,ribbon)
    const extent=.70*abs(cos(r.yaw))+.59*abs(sin(r.yaw))
    const clearance=min(r.t-left,right-r.t)-extent
    const push=load*smooth(.41,.94,r.edge)*smooth(4,38,spd)*(1-smooth(.02,.21,clearance))
    if(!push)return 0
    if(!run.rim){
      const src=track(dust())
      const pos=r.t>(left+right)*.5?.64:-.64
      const g=amp(0,pan(run.events,pos))
      const tube=filter('bandpass',491,13)
      const shoe=filter('bandpass',1630,38)
      src.connect(filter('lowpass',47)).connect(amp(3400)).connect(shoe.detune)
      src.connect(tube).connect(amp(1.07,g))
      src.connect(shoe).connect(amp(1.31,g))
      src.connect(filter('bandpass',2367,39)).connect(amp(.67,g))
      src.connect(filter('bandpass',1340,3.2)).connect(amp(.19,g))
      src.connect(filter('bandpass',297,1.56)).connect(amp(.78,g))
      src.start(t,(run.elapsed*.49)%noise.duration)
      run.rim={src,pos,start:t,strength:0,level:g.gain,tube:tube.frequency,shoe:shoe.frequency}
    }
    const rim=run.rim,stress=smooth(.02,.4,t-rim.start)
    rim.strength=max(rim.strength,push)
    aim(rim.level,push*(.86+.17*stress),t,.011)
    aim(rim.tube,336+spd*3.5+182*stress,t,.018)
    aim(rim.shoe,1500+spd*3-599*stress,t,.015)
    return min(1,push)
  }
  function debris(t,size,pos,n,dull=0){
    const out=dull?filter('lowpass',6600-5480*dull,.2):run.events
    if(dull)out.connect(amp(1-.68*dull,run.events))
    // A large hole leaves larger, lower fragments. Leave the fine
    // crystals cut free beyond the finish on their original envelope.
    const impact=n>4&&dull>0
    const scale=impact?clamp(.94/size,.62,1.32):1
    let length=n===3&&dull?.098:.16
    if(n>4)length=impact?.12+.29*size+.15*random():.28+.18*size+.09*random()
    puff(t,2070,1.19,.16*size,.003,.015,pos,.77,out)
    for(let i=0;i<2*n;i++){
      const d=(i+random())/(2*n),delay=.004+d*d*length
      const f=scale*(118+random()*168)/(size*.26+.74)
      const emphasis=dull?(i%4===0?1.38:.66):1
      const a=(1-d*.58)*size*(.72+.58*random())*emphasis
      const p=clamp(pos+(.49+1.17*d)*(random()-.5),-.96,.96)
      const chip=oscillator(f,fragment)
      strike(chip,out,t+delay,.078*a,.0008,(.008+random()*.022)/scale,p)
      if(i%5===0)puff(t+delay,1490,1.21,.15*a,.001,.011,p,1,out)
    }
    if(n>4){
      // The smallest beads skip further down the pane and land a few
      // frames apart after the large fragments have lost their ring.
      const count=size>.93?3:2
      let d=.078+random()*.091
      for(let i=0;i<count;i++){
        d+=.04+random()*.132
        const f=impact?(1560+random()*1320)*scale:1650+random()*1570
        const side=clamp(pos*.68+random()-.5,-.94,.94)
        ring(t+d,f,(.039-.004*i)*size,.021+random()*.01,side,1,.002,out)
        ring(t+d+.003,f*1.523,.015*size,.012,side,1,.002,out)
      }
    }
  }
  function impulse(e,r,t){
    const {type,id,power:a}=e
    const side=e.t-r.t
    if(type==='meteor'){
      // The road carries the low pulse much farther than the bright
      // reflections of the small shards.
      const p=clamp(side*.078,-.8,.8)
      const d=Math.hypot(e.s-r.s,side)
      const far=smooth(16,43,d)
      const hit=t+.038+d*.001
      const strength=(.49+.55*a)*(1-.14*far)
      thump(hit,strength,p*.46,1.12-.25*a)
      puff(hit+.014,276,.93,.75*strength,.017,.116,p,.32)
      ring(hit+.027,104*strength,.127*strength,.126,-p*.39,.42)
      debris(hit+.04+.03*a,.49+.55*a,p,7,.17+.66*far)
      return
    }
    if(id){
      const d=abs(e.s-r.s)
      if(d>26)return
      const pos=clamp(.21*side,-.86,.86)
      const w=1-smooth(1,26,d)
      if(type==='fall'){
        radio(t+.067,w)
        puff(t+.039,648,2.1,.183*w,.051,.21,pos,.25)
      }else if(type==='land'&&a>.55)thump(t,.26*a*w,pos)
      else if(type==='jet'||type==='boost')puff(t,479,1,.092*w,.012,.059,pos,1.9)
      return
    }
    switch(type){
      case 'launch':
        thump(t,.6,0,1.23)
        puff(t+.02,370,.73,.26,.061,.18,.23,2.7)
        break
      case 'hop':
        puff(t,351,.9,.42,.012,.038,0,.48)
        ring(t,256,.07,.047,0,.42)
        break
      case 'land':
      case 'respawn':
        thump(t,.32+1.19*a,.09,1.27-.48*a)
        if(type==='respawn'){
          radio(t+.074,.92)
          puff(t,372,.65,.3,.029,.167,-.22,2.35)
        }
        if(a>.72){
          const n=floor(colour(r.s,r.t,ribbon))
          glass(t+.014,n,1.68,-.32)
          glass(t+.063,(n+4)%7,1.18,.62)
          puff(t+.043,586,1.1,.19,.064,.27,-.53,2.7)
        }
        break
      case 'hit':
        if(t>=run.nextHit){
          run.nextHit=t+.056
          thump(t,.22+.7*a,.14,1.28)
          puff(t+.024,1370,.84,.186*a,.002,.029,-.23)
          ring(t+.039,329,.057*a,.031,-.24,.83)
        }
        break
      case 'jet':
        puff(t,527,.77,.47,.007,.062,-.69*a,2.5)
        ring(t+.003,149,.12,.069,-.36*a,.52)
        break
      case 'boost':
      case 'release':
      case 'ramp':{
        const w=type==='release'?.64*a:1
        puff(t,450,1.01,.264*w,.024,.15,.26,2.32)
        ring(t,124,.102*w,.11,.13,.48,.012)
        if(type==='ramp')puff(t+.043,219,3.1,.27,.29,.51,-.28,3.8)
        break
      }
      case 'edge':{
        const pos=kerb(e.s,e.t)
        const hit=.6*smooth(4,40,abs(r.v))+.58*a
        puff(t,711,1.2,.68*hit,.002,.038,pos,.56)
        ring(t,211,.27*hit,.049,pos,.59)
        ring(t+.002,1156,.106*hit,.058,pos,.95)
        ring(t+.003,2367,.11*hit,.035,pos,.97)
        debris(t,.42*hit,pos,4,.29)
        break
      }
      case 'chip':{
        const pos=clamp(e.lane/5-.6,-.73,.73)
        if(r.finished){
          debris(t,.47+.48*a,pos,3)
          break
        }
        // Contact reports include the source lane and size, but no body
        // ID. Treat closely spaced matching hits as damped rebounds.
        const last=run.chips??=new Map(),key=2*e.lane+a
        const repeat=run.elapsed<last.get(key)
        last.set(key,run.elapsed+.37)
        ring(t,417,.112*a,.017,pos,.52)
        debris(t,.47+.48*a,pos,3,repeat?.76:.04)
        break
      }
      case 'drop':
        puff(t,480,1,.27,.027,.133,-.34,.36)
        break
      case 'fall':
        thump(t,.68,.31)
        radio(t+.072,.8)
        puff(t+.155,635,1.5,.25,.22,.39,.26,.45)
        break
      case 'finish':
        glass(t+.049,3,1.77,-.52)
        ring(t+.083,880,.028,.54,.35,1,.071)
        ring(t+.115,1479.98,.013,.37,-.68,1,.084)
        puff(t,328,.91,.182,.19,.38,.24,3.52)
        break
      case 'out':debris(t,.38,.23,5)
    }
  }

  function joints(t,dt,r,strength,key,offset){
    const phase=panelPhase(r.s+offset),prior=run[key]
    run[key]=strength?phase:null
    if(prior===null||!strength)return
    const distance=phase-prior
    // Avoid bursts on return from a fall, reset, or a shortcut to the
    // lower deck. Otherwise every crossing gets its sub-frame offset.
    if(abs(distance)>5||floor(phase)===floor(prior))return
    const sign=distance>0?1:-1
    const last=floor(phase)+(sign<0?1:0)
    const first=floor(prior)+(sign>0?1:0)
    for(let i=first;sign*(last-i)>=0;i+=sign){
      const src=track(x.createBufferSource())
      src.buffer=knocks[floor(random()*knocks.length)]
      src.playbackRate.value=(.88+.26*random())*(key==='front'?1.07:.91)
      const mount=i%6===0||i%17===0
      const volume=(mount?.089:.039)*(.54+.94*random())*strength
      src.connect(amp(volume,graph[key]))
      src.start(t+clamp((i-prior)/distance)*dt)
    }
  }
  function road(t,dt,r,spd,load,drift){
    const b=graph
    const moving=smooth(.4,12,spd)
    const contact=load*moving
    const v=clamp(spd/64)
    const arm=.59*cos(r.yaw)
    const pressure=load*smooth(.06,1.4,spd)*(.18+.82*smooth(0,27,spd))
    joints(t,dt,r,pressure,'front',arm)
    joints(t,dt,r,pressure,'rear',-arm)
    const slip=clamp(drift*.83+abs(r.lat)*.035+r.brake*.78)
    const rub=(.015+.056*v+.019*slip)*contact
    aim(b.left.level,rub*(1-.19*r.steer),t)
    aim(b.right.level,rub*(1+.19*r.steer),t)
    aim(b.left.tune,162+440*v+170*slip,t)
    aim(b.right.tune,183+425*v+130*slip,t)
    aim(b.drive.level,contact*(.017*v+.018*slip+.057*r.edge),t)
    aim(b.drive.tune,469+510*v+140*r.edge,t)
    const sing=contact*slip
    const f=117+86*v+25*abs(r.steer)+13*sin(run.elapsed*4.1)
    aim(b.skid.level,.57*sing,t,.046)
    aim(b.scrub.level,.162*sing,t,.059)
    aim(b.skid.tune,f,t,.067)
    aim(b.scrub.tune,f*1.87+16*sin(run.elapsed*3),t,.092)

    const c=colour(r.s,r.t,ribbon)
    if(contact>.25&&(c<run.lane-.035||c>run.lane+1.035||run.lane<0)){
      const old=run.lane
      run.lane=floor(c)
      if(old>=0&&run.elapsed-run.crossed>.074){
        glass(t,run.lane,.85+.29*v,(run.lane-3)*.18)
        run.crossed=run.elapsed
      }
    }
    const ringLevel=(.013+.009*v+.004*sin(run.elapsed*5.3))*contact
    for(let j=0;j<7;j++)aim(b.notes[j].level,j===run.lane?ringLevel:0,t,j===run.lane?.052:.103)
    if(run.lane>=0)aim(b.notes[run.lane].detune,clamp((load-1)*4-2*slip,-5,4),t,.059,.015)
  }

  function motors(t,st,spd,drift){
    const b=graph,r=st.r,grid=stage==='grid'
    const throttle=grid?(r.gasHeld?.68:0):r.gas
    const boost=r.boost
    const w=run.elapsed
    const tremor=sin(13*w)+.48*sin(18*w+2)+.3*sin(37*w)
    const idle=1-smooth(2,14,spd)
    const torque=clamp(throttle-.8*r.brake)
    const strain=abs(r.steer)*drift
    const rate=28+spd*.81+torque*(8+12*idle)+3*drift-6*strain+8*boost+(1.04*idle+.31)*tremor
    const fall=1-.91*smooth(.07,.38,r.fall)
    const coast=1-.96*smooth(.02,.67,st.after||0)
    const air=1-.55*smooth(.07,.29,r.air)
    aim(b.engine.speed,rate,t,.057,.0007)
    const dock=1-smooth(72,94,r.s)
    // Intake pressure comes up with throttle. Once the open
    // structure stops reflecting it, wind masks these harmonics.
    const induction=torque*smooth(1,12,spd)*(1-smooth(66,268,r.s))
    const load=1-.28*strain-.18*smooth(31,46,spd)+.18*dock*smooth(6,36,spd)
    aim(b.engine.cut,237+spd*1.8+torque*141+boost*53+177*induction,t,.04)
    aim(b.engine.body,.1+0.34*induction,t,.055)
    aim(b.engine.level,(.137+.035*idle+.037*torque+.019*boost+.012*tremor)*load*fall*coast*air*(1+0.56*induction),t)
    // The mounting points of the overhead trusses get closer together
    // towards the exit. Their low resonance vanishes with the last roof.
    let mount=0
    if(dock)for(const s of gantries)mount=max(mount,1-smooth(.4,5,abs(r.s-s)))
    aim(b.ribs.level,mount*smooth(6,40,spd)*.38,t,.021)
    aim(b.ribs.tune,132+spd*2.5,t,.068)
    aim(b.echo.gain,dock*(.87+mount*.61),t,.035)
    aim(b.burn.level,coast*fall*(.087*boost+.032*r.draft),t,.034)
    aim(b.burn.tune,249+spd*3.1+249*boost,t,.08)
    for(let i=1;i<=5;i++){
      const e=b.opponents[i-1],car=st.cars[i]
      if(!car){aim(e.level,0,t);continue}
      const ds=car.s-r.s,side=car.t-r.t
      const range=sqrt(ds*ds+side*side)
      const near=1-smooth(2,16,range)
      const a=!car.fall&&car.h<2?near*fall*air*coast:0
      // The exposed rear motor comes into earshot beside the seat. At
      // the same time its higher harmonics clear the neighbour's chassis.
      const beside=a&&!grid?(1-smooth(.32,2.45,abs(ds)))*(1-smooth(1.48,3.95,abs(side)))*
        smooth(5,30,spd)*smooth(.55,1.23,abs(side)):0
      aim(e.level,a*(.038+.034*(1-smooth(2,6,range))+.022*car.boost+.059*beside),t,.043)
      aim(e.cut,380+66*beside,t,.033)
      aim(e.body,.1+12*beside,t,.025)
      if(a<.003)continue
      // Sideways motion dominates the pitch of a close parallel pass.
      const dt=run.elapsed-e.lastSeen
      let approach=(r.v-car.v)*ds/max(range,1)
      if(beside&&dt>0&&dt<.1)approach+=beside*clamp((e.lastRange-range)/dt-approach,-16,16)
      e.lastSeen=run.elapsed;e.lastRange=range
      const idleBlip=grid?16*max(0,sin(3.8*w-2.75*i))**8:0
      const rev=(27+idleBlip+abs(car.v)*1.21+9*car.boost+2.3*sin(7.24*w+i))*(.782+.094*i)
      aim(e.speed,rev*(1+clamp(approach/155,-.22,.22)),t,.058)
      aim(e.pan,clamp(side*(.31+.19*beside),-.94,.94),t,.065)
    }
  }

  function regulator(t,r){
    const b=graph,gap=run.gap
    // Resolve a full inhalation and an open, slower exhalation over the
    // actual ballistic arc. Steering or a higher launch can change its span.
    const remaining=(r.vh+sqrt(r.vh*r.vh+28*max(r.h,0)))/14
    const u=gap?r.air/max(.01,r.air+remaining):(run.elapsed*.222+.39)%1
    const level=gap?1:.069
    const intake=smooth(.004,0.048,u)*(1-smooth(0.26,.423,u))
    const open=1-.39*smooth(.082,.186,u)+.14*smooth(.19,.23,u)
    const inhale=intake*open
    const exhale=smooth(.46,.534,u)*(1-smooth(.548,.983,u))
    const flow=level*(inhale+exhale*0.92)*(1+.057*sin(93*u)+.077*sin(146*u)+.04*sin(278*u))
    // A narrowed glottis produces the hollow low pressure fluctuation.
    // A little voicing only at the beginning of the release distinguishes
    // a human breath from the supply blowing steadily through a hose.
    const catchAir=.15*inhale*(1-smooth(.077,.16,u))
    const voice=level*(catchAir+exhale*(1-smooth(.54,.698,u)))
    aim(b.voice.level,0.017*voice*(1+.23*sin(102*u)),t,.034)
    aim(b.voice.tune,156-51*smooth(.456,.637,u)+4*sin(u*57),t,.03)
    aim(b.chest.level,(.16+.22*exhale)*flow,t,.031)
    aim(b.throat.level,.48*flow,t,.024)
    aim(b.mouth.level,(.086+.099*inhale)*flow,t,.022)
    aim(b.vent.level,0.6*(.015+.024*inhale)*flow,t,.019)
    aim(b.chest.tune,171+25*inhale-32*u,t,.041)
    aim(b.throat.tune,338+372*inhale+165*exhale-144*u,t,.047)
    aim(b.mouth.tune,1163+570*inhale+84*exhale-248*u,t,.035)
    aim(b.vent.tune,2180+412*inhale-241*u,t,.052)
  }
  function update(dt,st){
    if(dead||!ready||!armed||!st)return
    mode(st.mode)
    if(!run)return
    const t=clock(),b=graph
    volumes(t)
    if(stage!=='grid'&&stage!=='play')return
    const r=st.r
    run.elapsed+=dt
    if(knocks.length<9)prepareJoints(stage==='play')
    const gap=r.flight==='gap'
    const lip=r.s<GAP[0]&&r.s>GAP[0]-5&&r.v>10
    const gate=gap?0:lip?smooth(0,5,GAP[0]-r.s):1
    if(gap!==run.gap){
      clearRim(t)
      run.gap=gap
      run.front=run.rear=null
    }
    const exit=1-.89*smooth(.24,1.45,st.after||0)
    aim(b.seat.gain,gate*exit,t,gap?.003:lip?.011:.018)
    const spd=abs(r.v),drift=abs(r.drift)
    const load=r.air||r.fall||!r.touchMask?0:clamp(r.normalLoad,.54,1.35)
    const rub=!gap&&load&&r.edge>.41?scrape(t,r,load,spd):0
    if(!rub&&run.rim)clearRim(t,true)
    const throttle=stage==='grid'?0:clamp(r.gas-r.brake*.8)
    const lead=throttle*smooth(0,11,spd)*(1-smooth(65,268,r.s))
    const room=Math.max(.22*rub,0.19*lead)
    aim(b.score.gain,gate*(1-room*clamp(settings.sounds??.85)),t,gap?.003:lip?.011:rub?.012:.029)
    score.update(dt,st)
    regulator(t,r)
    if(gap)return
    if(stage==='grid'){
      run.grid=true
      while(run.lamp<3&&st.countdown<=SWITCHES[run.lamp]){
        run.lamp++
        relay(t+.003,1,-.08)
        ring(t+.011,587.33,.089,.073,0,1,.004)
        ring(t+.012,1174.66,.023,.042,.06)
        if(run.lamp===1)radio(t+.29,.86)
      }
    }else if(run.grid){
      run.grid=false
      relay(t,1,.13)
      ring(t+.006,880,.083,.112,0,1,.006)
      puff(t+.026,320,.77,.216,.049,.136,-.16,1.86)
    }
    motors(t,st,spd,drift)
    road(t,dt,r,spd,load,drift)
    for(const e of st.events)impulse(e,r,t+.001)
  }
  return {unlock,start,mode,update,ui,dispose}
}
