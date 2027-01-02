import {GLASS,CHIP,TYRE} from './phys.js'

// The road and collision surface use the same diagonals and winding.
// A removable insert covers each strike site until the shared warning
// runs out. All shape building is done outside the race.
function bakeDeck(T,K,physics,triangles,from,to,plug=null){
  const {J}=physics
  const p=K.at((from+to)*.5)
  const origin=new T.Vector3(p.x,p.y,p.z),q=new T.Quaternion()
  const data=[],step=.5,first=plug?.i0??0,last=plug?.i1??7
  const nearby=K.METEORS.filter(m=>m.s1>=from&&m.s0<=to)
  const inHole=(s,i)=>nearby.some(m=>m.s0<=s&&s<m.s1&&m.i0<=i&&i<m.i1)
  function row(s){
    const out=[]
    for(let i=first;i<=last;i++){
      const t=K.at(s).half*(i/3.5-1)
      K.at(s,t,p)
      const x=p.x-origin.x,y=p.y-origin.y,z=p.z-origin.z
      out[i]=[[x,y,z],[x-.18*p.ux,y-.18*p.uy,z-.18*p.uz]]
    }
    return out
  }
  const side=(a,b)=>data.push(a[0],b[0],a[1],b[0],b[1],a[1])
  let next=row(from)
  for(let s=from;s<to;s+=step){
    const here=next
    next=row(s+step)
    for(let i=first;i<last;i++){
      const a=here[i],b=here[i+1],c=next[i],d=next[i+1]
      if(!plug&&inHole(s,i))continue
      data.push(a[0],b[0],c[0],b[0],d[0],c[0],
                b[1],a[1],c[1],b[1],c[1],d[1])
      if(plug){
        if(!i)side(a,c)
        if(i===6)side(d,b)
      }else{
        if(inHole(s-step,i))side(b,a)
        if(inHole(s+step,i))side(c,d)
        if(!i||inHole(s,i-1))side(a,c)
        if(i===6||inHole(s,i+1))side(d,b)
      }
    }
  }
  // The clamped teeth and flanges stay with the static body when its
  // removable insert drops away. No extra bodies are added on impact.
  if(!plug)for(const m of nearby)if(m.s>=from&&m.s<to){
    function pair([s,t]){
      K.at(s,t,p)
      const x=p.x-origin.x,y=p.y-origin.y,z=p.z-origin.z
      return [[x,y,z],[x-.18*p.ux,y-.18*p.uy,z-.18*p.uz]]
    }
    for(const w of m.wedges){
      const a=pair(w.a),b=pair(w.b),c=pair(w.c)
      data.push(a[0],c[0],b[0],a[1],b[1],c[1])
    }
    for(const e of m.rim)if(e.ds&&e.dt)side(pair(e.a),pair(e.b))
  }
  const count=data.length/3
  triangles.resize(count)
  for(let i=0;i<count;i++){
    const tri=triangles.at(i)
    for(let j=0;j<3;j++){
      const v=tri.get_mV(j),p=data[3*i+j]
      v.x=p[0];v.y=p[1];v.z=p[2]
    }
  }
  const spec=new J.MeshShapeSettings(triangles)
  const result=spec.Create()
  let slot
  try{
    if(!result.IsValid())throw Error('Invalid deck at '+from)
    slot=physics.body(result.Get(),GLASS)
    physics.add(slot,origin,q)
  }finally{result.Clear();J.destroy(spec)}
  return {slot,origin,q,count}
}
export async function deck(T,K,physics){
  const fixed=[],inserts=[]
  const {J}=physics
  const triangles=new J.TriangleList()
  // Allocate the maximum working set up front. A repeated resize then
  // reuses storage along with the binding wrappers for triangle corners.
  triangles.resize(2048)
  let stamp=performance.now(),previous=0,worst=0
  async function budget(){
    const elapsed=performance.now()-stamp
    if(elapsed>4){
      worst=Math.max(worst,elapsed)
      if(globalThis.scheduler?.yield)await scheduler.yield()
      stamp=performance.now()
    }
  }
  try{
    for(let from=2060;from<2840;from+=24){
      fixed.push(bakeDeck(T,K,physics,triangles,from,Math.min(from+24,2840)))
      await budget()
    }
    for(const m of K.METEORS){
      inserts[m.index]=bakeDeck(T,K,physics,triangles,m.s0,m.s1,m)
      await budget()
    }
  }finally{J.destroy(triangles)}
  function restore(){
    for(const {slot,origin,q} of inserts)if(!slot.added)physics.add(slot,origin,q)
    previous=0
  }
  function punch(holes){
    if(holes.length<previous)restore()
    while(previous<holes.length){
      const m=holes[previous++]
      physics.remove(inserts[m.index].slot)
    }
  }
  const all=fixed.concat(inserts)
  function dispose(){for(const {slot} of all)physics.free(slot)}
  const count=all.reduce((n,a)=>n+a.count,0)
  return {restore,punch,dispose,count,worst,inserts}
}

// Cross sections of brittle plate, local Y through the thickness.
// Flat cleavage, conchoidal corners, a few long edge slips. Each point
// list goes counterclockwise in XZ. The taper changes the fracture normal.
export const forms=[
  [.77,.142,.67,[[-.63,-.16],[.31,-.42],[.58,.13],[-.23,.32]]],
  [.76,.115,.73,[[-.9,-.12],[.53,-.18],[.65,.09],[-.17,.21]]],
  [.62,.17,.66,[[-.6,-.26],[.24,-.4],[.5,.08],[.29,.47],[-.39,.31]]],
  [.52,.115,.59,[[-.6,-.31],[.62,-.26],[.2,.48],[-.33,.33]]],
  [.48,.098,.7,[[-.6,-.15],[.27,-.36],[.55,.37]]],
  [.43,.12,.72,[[-.72,.031],[.4,-.44],[.49,.18],[.25,.35]]],
  [.35,.094,.62,[[-.7,-.31],[.55,-.26],[-.02,.44]]],
  [.29,.078,.67,[[-.38,-.4],[.42,-.29],[.66,.29],[-.43,.42]]],
  [.25,.073,.7,[[-.85,-.16],[.64,-.24],[.23,.31]]],
  [.19,.058,.6,[[-.57,-.33],[.5,-.31],[.29,.37],[-.36,.38]]],
  [.15,.048,.46,[[-.69,.2],[.36,-.49],[.53,.32]]],
  [.12,.044,.59,[[-.65,-.07],[.48,-.46],[.35,.41]]]
]
export function corners(id){
  const [len,h,taper,nodes]=forms[id]
  const points=[]
  for(const side of [1,-1]){
    for(const [x,z] of nodes){
      const k=side>0?1:taper
      points.push([len*(x*k+.039*side),h*.5*side,len*(z*k-.02*side)])
    }
  }
  return points
}
export function chips(physics,id,count){
  const {J,vec}=physics,spec=new J.ConvexHullShapeSettings()
  spec.mMaxConvexRadius=.004
  spec.mHullTolerance=.0005
  const points=spec.mPoints
  for(const [x,y,z] of corners(id)){
    vec.Set(x,y,z)
    points.push_back(vec)
  }
  const result=spec.Create(),slots=[]
  try{
    if(!result.IsValid())throw Error('Invalid chip '+id)
    const shape=result.Get()
    // Independent upper and lower plies delaminate, leaving the core
    // to fall through, rather than sending complete panels at the pilot.
    const kg=Math.min(24,Math.max(.21,shape.GetVolume()*1010))
    for(let i=0;i<count;i++)slots.push(physics.body(shape,CHIP,kg,true))
  }finally{result.Clear();J.destroy(spec)}
  return slots
}
export function axles(physics){
  const {J}=physics
  const wheels=[]
  for(let i=0;i<24;i++){
    const front=i%4<2
    const shape=new J.CylinderShape(front?.075:.101,front?.138:.151,.009)
    wheels.push(physics.body(shape,TYRE))
  }
  return wheels
}

// One kinematic proxy per occupied kart. Tyres remain four independent
// cylinders so the springs and steering can move without the cabin.
export function cabins(physics){
  const {J,vec,quat}=physics
  const spec=new J.StaticCompoundShapeSettings()
  const part=(shape,x,y,z)=>{
    vec.Set(x,y,z)
    quat.Set(0,0,0,1)
    spec.AddShapeShape(vec,quat,shape,0)
  }
  part(physics.box(.305,.082,.787),0,.158,-.02)
  part(physics.box(.277,.103,.45),0,.292,-.267)
  part(physics.box(.20,.096,.131),0,.216,-.80)
  for(const sign of [-1,1])part(physics.box(.123,.086,.352),sign*.435,.195,-.01)
  part(physics.box(.248,.143,.186),0,.339,.593)
  part(physics.box(.234,.224,.186),0,.559,.039)
  part(new J.SphereShape(.217),0,.966,.036)
  const result=spec.Create()
  try{
    if(!result.IsValid())throw Error('Invalid cabin proxy')
    const shape=result.Get()
    return Array.from({length:6},()=>physics.body(shape,TYRE))
  }finally{result.Clear();J.destroy(spec)}
}

// A kinematic tyre and a fixed panel can squeeze a chip between two
// effectively infinite masses. If the solver runs out of iterations, keep
// the contact on the skin from which it arrived. An open cut has no skin.
export function panelContact(T,K,physics){
  const hull=forms.map((_,i)=>corners(i).map(p=>new T.Vector3(...p)))
  const a={},axis=new T.Vector3(),local=new T.Vector3(),tip=new T.Vector3(),inv=new T.Quaternion()
  return (e,holes)=>{
    const {p,q,slot}=e
    K.at(e.section,0,a)
    const x=p.x-a.x,y=p.y-a.y,z=p.z-a.z
    const t=x*a.rx+y*a.ry+z*a.rz
    const ds=(x*a.fx+y*a.fy+z*a.fz)/Math.max(.4,1-a.bend*t)
    const s=e.section+=ds
    K.at(s,t,a)
    const h=e.height=(p.x-a.x)*a.ux+(p.y-a.y)*a.uy+(p.z-a.z)*a.uz
    if(Math.abs(h+.09)>e.event.size+.165){e.face=h>-.09?1:-1;return}
    if(!K.supports(s,t,holes)){e.face=0;return}
    const side=e.face||(e.face=h>-.09?1:-1)
    const height=side*(h+.09)-.09
    if(height>e.event.size+.027)return
    axis.set(a.ux*side,a.uy*side,a.uz*side)
    local.copy(axis).applyQuaternion(inv.copy(q).conjugate())
    let lift=-height
    for(const point of hull[e.id]){
      const amount=-height-local.dot(point)
      if(amount<=Math.max(.016,lift))continue
      const {x,y,z}=tip.copy(point).applyQuaternion(q)
      if(K.supports(s+(x*a.fx+y*a.fy+z*a.fz)/a.scale,t+x*a.rx+y*a.ry+z*a.rz,holes))
        lift=amount
    }
    if(lift<=.016)return
    const delta=lift-.004
    p.addScaledVector(axis,delta);e.height+=side*delta
    physics.set(slot,p,q)
    const v=slot.body.GetLinearVelocity()
    const vx=v.GetX(),vy=v.GetY(),vz=v.GetZ()
    const rebound=-1.25*(vx*axis.x+vy*axis.y+vz*axis.z)
    if(rebound>0){
      physics.vec.Set(vx+axis.x*rebound,vy+axis.y*rebound,vz+axis.z*rebound)
      slot.body.SetLinearVelocity(physics.vec)
    }
  }
}
