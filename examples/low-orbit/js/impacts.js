import {Physics,TUMBLE,loadJolt} from './phys.js'
import {orbit} from './track.js'

// The chassis remains a single tumbling assembly. At departure the state
// passes from the four wheel contacts to a 170 kg compound Jolt body.
export function impacts(T,J){
  const physics=new Physics(J)
  const {Vector3,Quaternion,Matrix4,Euler}=T
  const hull=physics.frame()
  const poses=Array.from({length:6},()=>({
    slot:physics.body(hull,TUMBLE,170),p:new Vector3(),q:new Quaternion(),owner:null
  }))
  hull.Release()
  const mat=new Matrix4(),wheel=new Quaternion(),a=new Euler()
  const w=new Vector3(),v=new Vector3()
  const effects=[]
  const gravity={angle:0}
  function launch(o,r){
    const {p,q,slot}=o,f=r.freeFrame
    mat.set(f.rx,f.ux,-f.fx,0,f.ry,f.uy,-f.fy,0,f.rz,f.uz,-f.fz,0,0,0,0,1)
    q.setFromRotationMatrix(mat).normalize()
    const sign=r.fallSide
    w.set(-.42+r.pitchV*.58,-.62*sign,-2.64*sign-r.rollV*.53).applyQuaternion(q)
    q.multiply(wheel.setFromEuler(a.set(r.pitch,-r.yaw,-r.roll,'YXZ')))
    p.set(f.x+f.ux*f.height,f.y+f.uy*f.height,f.z+f.uz*f.height)
    v.set(f.vx,f.vy,f.vz)
    physics.add(slot,p,q,v,w)
    r.tumble=o;o.owner=r
  }
  function stop(o){
    physics.remove(o.slot)
    if(o.owner)o.owner.tumble=null
    o.owner=null
  }
  function reset(){
    for(const o of poses)stop(o)
    for(const mod of effects)mod.reset?.()
  }
  function tick(race,dt){
    for(const r of race.cars){
      const o=poses[r.id]
      if(!r.fall||!r.freeFrame.active){if(o.owner)stop(o);continue}
      if(o.owner!==r){if(o.owner)stop(o);launch(o,r)}
    }
    for(const mod of effects)mod.before?.(race,dt)
    if(!physics.active)return
    const s=race.cars[0].s
    if(gravity.angle||s>2030&&s<3000){
      const n=orbit(s,gravity)
      physics.vec.Set(-9.81*n.x,-9.81*n.y,-9.81*n.z)
      physics.system.SetGravity(physics.vec)
    }
    physics.step(dt)
    for(const o of poses)if(o.owner)physics.read(o.slot,o.p,o.q)
    for(const mod of effects)mod.after?.(race,dt)
  }
  function dispose(){
    reset()
    for(const mod of effects)mod.dispose?.()
    physics.dispose()
  }
  return {physics,tick,reset,poses,effects,dispose}
}
export async function buildPhysics(T){
  const J=await loadJolt()
  return impacts(T,J)
}
