import {forms,corners,chips,axles,cabins,deck,panelContact} from './shardsHull.js'
import {edgeCrystals} from './shardsExit.js'
const {max,min,sin,cos,hypot,abs,PI}=Math
const SLOTS=13

function plan(T,K,m,density){
  let seed=77119+m.index*92851
  function random(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
  const set=[]
  const V=()=>new T.Vector3(),q=new T.Quaternion(),mat=new T.Matrix4()
  for(let id=0;id<forms.length;id++){
    const h=forms[id][1],size=Math.max(...corners(id).map(([x,y,z])=>hypot(x,z)))
    const repeat=density*(m.t1-m.t0>=9?4:2.5)*(id<3?.73:1)
    for(let j=0;j<Math.round(repeat);j++){
      let s,t,best=-1
      // Pack the largest sharp pieces first, without starting overlapping
      // hulls inside the neighbouring glass. Use the same fracture each lap.
      for(let k=0;k<7;k++){
        const w=.11+size
        const y=m.s0+w+(m.s1-m.s0-2*w)*random()
        const x=m.t0+w+(m.t1-m.t0-2*w)*random()
        if(K.retained(m,y,x,size+.028))continue
        let clearance=20
        for(const b of set)clearance=min(clearance,hypot(y-b.s,x-b.t)-size-b.size)
        if(clearance>best){s=y;t=x;best=clearance}
      }
      if(best<.023)continue
      const frame=K.at(s,t)
      const {x,y,z,rx,ry,rz,ux,uy,uz,fx,fy,fz}=frame
      mat.set(rx,ux,-fx,0,ry,uy,-fy,0,rz,uz,-fz,0,0,0,0,1)
      const rot=new T.Quaternion().setFromRotationMatrix(mat).normalize()
      const spin=PI*random()
      rot.multiply(q.set(0,sin(spin),0,cos(spin)))
      const p=new T.Vector3(x-.09*ux,y-.09*uy,z-.09*uz)
      const outward=hypot(s-m.s,t-m.t),theta=Math.atan2(s-m.s,t-m.t)+(random()-.5)*.94
      const throwAway=4.1+random()*10.7+min(1,m.r)*.6
      const down=random()<.17||outward<m.r
      const low=random()<.49
      const loft=down?-3.2-random()*14:low?1.05+random()*2.1:4.1+random()*6.2
      const sx=cos(theta)*throwAway
      const sf=sin(theta)*throwAway-(2.3+random()*6.4)
      const v=new T.Vector3(rx*sx+fx*sf+ux*loft,ry*sx+fy*sf+uy*loft,rz*sx+fz*sf+uz*loft)
      const w=V().set(random()-.5,random()-.5,random()-.5).normalize().multiplyScalar(5+random()*23)
      set.push({p,rot,id,s,t,w,v,size,h,down,lane:Math.floor((t+10.5)/3),meteor:m.index})
    }
  }
  return set
}

export async function simulation(T,K,impacts,low=false){
  const {physics:world}=impacts
  const constrain=panelContact(T,K,world)
  const surface=await deck(T,K,world)
  const V=()=>new T.Vector3(),Q=()=>new T.Quaternion()
  const plans=K.METEORS.map(m=>plan(T,K,m,low?.53:1))
  const wheels=axles(world).map((slot,i)=>({slot,p:V(),q:Q(),id:i>>2}))
  const nearbyWheels=[]
  const shells=cabins(world).map(slot=>({slot,old:V()}))
  // Up to four small pieces per shape from the player and two from each
  // rival can be in flight together during a single-file finish.
  const pools=forms.map((_,id)=>chips(world,id,id>=10?14:SLOTS).map(slot=>({
    slot,p:V(),q:Q(),oldP:V(),oldQ:Q(),id,age:0,event:null,cool:0,last:0,
    section:0,face:0,height:0,skip:0,isolated:false,next:null
  })))
  const queued=[],active=[],born=new Set(),exits=Array(6).fill(null)
  const matrix=new T.Matrix4(),part=Q(),axis=Q(),rot=Q(),rp={},v=V(),wheel=V()
  const angles=new T.Euler()
  const sweep=V(),inverse=Q(),zero=V()
  const axle=new T.Quaternion(0,0,-Math.SQRT1_2,Math.SQRT1_2)
  const oldest=2.4
  // World Y is only a spatial index. Adjacent bins include every pair
  // closer than 2.5 m, even through a bank. Wrapping adds candidates.
  const bands=Array(32).fill(null)
  const band=p=>Math.floor(p.y*.4)
  let current=0
  function setIsolated(e,value){
    if(e.isolated===value)return
    const J=world.J
    world.bi.SetMotionQuality(e.slot.body.GetID(),value?J.EMotionQuality_Discrete:J.EMotionQuality_LinearCast)
    e.isolated=value
  }
  function retire(i){
    const e=active[i]
    setIsolated(e,false)
    e.next=null
    world.remove(e.slot)
    active[i]=active[active.length-1]
    active.pop()
  }
  function release(m,pieces=plans[m.index]){
    if(born.has(m.index))return
    born.add(m.index)
    for(const crack of pieces){
      if(crack.wait)queued.push(crack)
      else emit(crack)
    }
  }
  function emit(crack){
    const pool=pools[crack.id]
    let item=pool.find(e=>!e.slot.added)
    if(!item){
      item=pool.reduce((a,b)=>a.age>b.age?a:b)
      retire(active.indexOf(item))
    }
    item.p.copy(crack.p)
    item.q.copy(crack.rot)
    item.oldP.copy(crack.p)
    item.oldQ.copy(crack.rot)
    item.age=item.cool=item.last=item.skip=0
    item.event=crack
    item.face=0;item.section=crack.s;item.height=crack.exit?.08:-.09
    world.add(item.slot,item.p,item.q,crack.v,crack.w)
    active.push(item)
  }
  function trackKart(c,dt){
    const first=c.id*4
    const shell=shells[c.id]
    // A chip can travel past its cut. Test its current position in 3D.
    // A falling kart already has its own tumbling hull in the same world.
    let nearby=false
    if(!c.fall){
      K.pose(c,rp)
      v.set(rp.x+c.h*rp.ux,rp.y+c.h*rp.uy,rp.z+c.h*rp.uz)
      for(let i=0;i<active.length;i++)if(active[i].p.distanceToSquared(v)<20){nearby=true;break}
    }
    if(!nearby){
      for(let j=0;j<4;j++)world.remove(wheels[first+j].slot)
      world.remove(shell.slot)
      return
    }
    const {rx,ry,rz,ux,uy,uz,fx,fy,fz}=rp
    matrix.set(rx,ux,-fx,0,ry,uy,-fy,0,rz,uz,-fz,0,0,0,0,1)
    rot.setFromRotationMatrix(matrix).normalize()
    rot.multiply(part.setFromEuler(angles.set(c.pitch,-c.yaw,-c.roll,'YXZ')))
    // A respawn is discontinuous and must never launch the fragments.
    const snap=!shell.slot.added||shell.old.distanceToSquared(v)>1.21||c.recovery>.08
    if(snap){world.remove(shell.slot);world.add(shell.slot,v,rot,zero,zero)}
    else world.move(shell.slot,v,rot,dt)
    shell.old.copy(v)
    const lock=-.34*max(-1,min(1,c.steer-.83*c.drift))
    if(world.collisionSteps<3){
      // Split only the time steps in which a chip can touch a swept kart.
      // Include travel to the current pose, the potential relative motion
      // over a fixed step, and the fragment's horizontal bounding radius.
      inverse.copy(rot).conjugate()
      for(let i=0;i<active.length;i++){
        const e=active[i]
        if(e.p.distanceToSquared(v)>6.25)continue
        const r=e.event.size+.075
        sweep.subVectors(e.p,v).applyQuaternion(inverse)
        if(abs(sweep.x)>.75+r||sweep.y<-.06-r||sweep.y>1.23+r||sweep.z< -1-r||sweep.z>1.13+r)continue
        const upper=abs(sweep.x)<.28+r&&abs(sweep.z)<.49+r&&sweep.y>.43-r
        if(upper){world.collisionSteps=3;break}
        if(sweep.y<.41+r)world.collisionSteps=2
      }
    }
    for(let j=0;j<4;j++){
      const {p,q,slot}=wheels[first+j],front=j<2
      const r=front?.139:.152
      wheel.set((j%2?1:-1)*(front?.55:.58),r+c.wheels[j],front?-.59:.59)
      p.copy(wheel).applyQuaternion(rot).add(v)
      const a=front?lock:0
      q.copy(rot).multiply(axis.set(0,sin(a*.5),0,cos(a*.5))).multiply(axle)
      if(snap){
        world.remove(slot)
        world.add(slot,p,q,zero,zero)
      }else world.move(slot,p,q,dt)
    }
  }
  function reset(){
    world.collisionSteps=1
    nearbyWheels.length=0;bands.fill(null)
    while(active.length)retire(active.length-1)
    for(const {slot} of wheels)world.remove(slot)
    for(const {slot} of shells)world.remove(slot)
    queued.length=0
    born.clear();exits.fill(null);surface.restore();current=0
  }
  // Jolt still integrates every chip at the full rate. Only skip its
  // additional continuous cast when no surface or body is in reach.
  // Allow 0.2 m per deferred projection and over 0.8 m of free space
  // beyond the nearer face. Always sweep unusually fast pieces.
  function isolated(e){
    if(e.event.exit||abs(e.height+.09)<e.event.size+.95+.2*e.skip)return false
    if(e.p.distanceToSquared(e.oldP)>.16)return false
    const row=band(e.p)
    for(let j=row-1;j<=row+1;j++){
      for(let o=bands[j&31];o;o=o.next){
        // Each horizontal radius is below 0.67 m. The extra 1.1 m
        // includes thickness, spin and a full tick of relative travel.
        if(o!==e&&e.p.distanceToSquared(o.p)<(1.1+e.event.size+o.event.size)**2)return false
      }
    }
    for(const shell of shells)if(shell.slot.added&&e.p.distanceToSquared(shell.old)<16)return false
    for(const o of impacts.poses)if(o.owner&&e.p.distanceToSquared(o.p)<16)return false
    return true
  }
  function before(race,dt){
    world.collisionSteps=1
    surface.punch(race.holes)
    if(current<race.holes.length){
      while(current<race.holes.length){
        const m=race.holes[current++]
        const strike=race.strikes.find(s=>s.m===m)
        if(strike&&strike.age<=dt+.00001)release(m)
      }
    }
    // The release can trail the first impact by several physics steps.
    // Test the lip again in case a following car or fragment has arrived.
    for(let i=queued.length-1;i>=0;i--){
      const f=queued[i]
      if(--f.wait)continue
      queued.splice(i,1)
      if(active.some(e=>e.p.distanceToSquared(f.p)<(f.size+e.event.size+.006)**2))continue
      if(race.cars.some(c=>c.id!==f.driver&&!c.fall&&abs(c.s-f.s)<1.68&&abs(c.t-f.t)<.85+f.size))continue
      emit(f)
    }
    for(const car of race.cars){
      if(car.flight==='out'&&car.oldS<K.FINISH+14&&!born.has(car.id+100)){
        exits[car.id]={t:car.t,v:car.v,lat:car.lat}
        release({index:car.id+100},edgeCrystals(T,K,car,low,race.cars,active))
      }
    }
    if(!active.length)return
    for(const c of race.cars)trackKart(c,dt)
    bands.fill(null)
    for(const e of active){
      const i=band(e.p)&31
      e.next=bands[i];bands[i]=e
    }
    for(const e of active)setIsolated(e,isolated(e))
    nearbyWheels.length=0
    for(const w of wheels)if(w.slot.added)nearbyWheels.push(w)
  }
  function after(race,dt){
    if(!active.length)return
    for(let i=active.length-1;i>=0;i--){
      const e=active[i]
      e.age+=dt
      e.cool-=dt
      const f=e.event
      e.oldP.copy(e.p);e.oldQ.copy(e.q)
      world.read(e.slot,e.p,e.q)
      if(e.age>oldest||e.p.y<f.p.y-(f.exit?85:31)){
        retire(i)
        continue
      }
      if(!f.exit){
        // Far from the panel both the render pass and interpolation
        // weight stay constant. Bound the accumulated motion to 0.6 m.
        if(abs(e.height)>2.5&&e.skip<3&&e.p.distanceToSquared(e.oldP)<.04)e.skip++
        else {constrain(e,race.holes);e.skip=0}
      }
      // Ask Jolt only about active, physically adjacent wheels.
      if(e.cool<=0)for(const w of nearbyWheels){
        if(w.p.distanceToSquared(e.p)>.81)continue
        if(world.system.WereBodiesInContact(w.slot.body.GetID(),e.slot.body.GetID())){
          const c=race.cars[w.id]
          race.events.push({type:'chip',id:w.id,s:c.s,t:c.t,lane:f.lane,power:min(1,.28+f.size)})
          e.cool=.18
          e.last=e.age
          break
        }
      }
    }
    if(!active.length){
      for(const w of wheels)world.remove(w.slot)
      for(const e of shells)world.remove(e.slot)
    }
  }
  function dispose(){
    reset()
    for(const pool of pools)for(const e of pool)world.free(e.slot)
    for(const w of wheels)world.free(w.slot)
    for(const e of shells)world.free(e.slot)
    surface.dispose()
  }
  const sim={active,pools,wheels,surface,plans,release,reset,before,after,dispose,exits}
  impacts.effects.push(sim)
  return sim
}
