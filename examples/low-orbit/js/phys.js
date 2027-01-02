// Stream the compact binary on ordinary static hosts. Compile it during
// the initial GPU preparation, before the first interactive frame.
export async function loadJolt(url){
  const path='../vendor/jolt/jolt-physics'
  if(url||typeof window==='undefined'||!globalThis.DecompressionStream)return (await import(path+'.wasm.js')).default(url?{locateFile:()=>url}:{})
  async function binary(){
    const res=await fetch(new URL(path+'.bin',import.meta.url))
    if(!res.ok)throw Error('Missing Jolt binary ('+res.status+')')
    const pipe=res.body.pipeThrough(new DecompressionStream('gzip'))
    return WebAssembly.compile(await new Response(pipe).arrayBuffer())
  }
  async function retry(load){
    for(let k=0;;k++){
      try{return await load(k)}
      catch(e){if(k===2)throw e;await new Promise(resolve=>setTimeout(resolve,280<<k))}
    }
  }
  // The static host can serve the JS bindings as a second compact file.
  // If a policy blocks blob modules, use the original neighbouring file.
  async function bindings(k){
    if(!k)try{
      const integrity='sha384-THOfzR4J1F6XLFu62g+USamSUtnVOe0a8YdR7k2QmNIi/659L2ZQQvhjp6i2CkWl'
      const res=await fetch(new URL(path+'.js.bin',import.meta.url),{integrity,redirect:'error'})
      if(res.ok){
        const pipe=res.body.pipeThrough(new DecompressionStream('gzip'))
        const js=await new Response(pipe,{headers:{'Content-Type':'text/javascript'}}).blob()
        const id=URL.createObjectURL(js)
        try{return await import(id)}finally{URL.revokeObjectURL(id)}
      }
    }catch{}
    return import(path+'.wasm.js'+(k?'?retry='+k:''))
  }
  const [script,wasm]=await Promise.all([
    retry(bindings),retry(binary)
  ])
  return script.default({instantiateWasm(imports,ready){ready(new WebAssembly.Instance(wasm,imports),wasm)}})
}

// Only non-driving bodies live here. Walking the contact graph cannot
// change the outcome of a race or the timing of a meteor warning.
export const GLASS=0, TUMBLE=1, CHIP=2, TYRE=3
export class Physics {
  constructor(J){
    this.J=J
    const settings=new J.JoltSettings()
    const pairs=new J.ObjectLayerPairFilterTable(4)
    pairs.EnableCollision(GLASS,CHIP)
    pairs.EnableCollision(CHIP,CHIP)
    pairs.EnableCollision(CHIP,TUMBLE)
    pairs.EnableCollision(CHIP,TYRE)
    pairs.EnableCollision(TUMBLE,TUMBLE)
    const phases=new J.BroadPhaseLayerInterfaceTable(4,2)
    const fixed=new J.BroadPhaseLayer(0),moving=new J.BroadPhaseLayer(1)
    phases.MapObjectToBroadPhaseLayer(GLASS,fixed)
    for(const layer of [TUMBLE,CHIP,TYRE])phases.MapObjectToBroadPhaseLayer(layer,moving)
    J.destroy(fixed);J.destroy(moving)
    // As in the donor, the interface takes ownership of all three filters.
    settings.mObjectLayerPairFilter=pairs
    settings.mBroadPhaseLayerInterface=phases
    settings.mObjectVsBroadPhaseLayerFilter=new J.ObjectVsBroadPhaseLayerFilterTable(phases,2,pairs,4)
    settings.mMaxBodies=768
    settings.mMaxBodyPairs=4096
    settings.mMaxContactConstraints=2048
    this.engine=new J.JoltInterface(settings)
    J.destroy(settings)
    this.system=this.engine.GetPhysicsSystem()
    this.bi=this.system.GetBodyInterface()
    this.vec=new J.Vec3(0,0,0)
    this.pos=new J.RVec3(0,0,0)
    this.quat=new J.Quat(0,0,0,1)
    this.vec.Set(0,-9.81,0)
    this.system.SetGravity(this.vec)
    this.owned=new Set()
    this.active=0;this.peak=0
    this.collisionSteps=1
  }
  box(x,y,z,bevel=.008){
    this.vec.Set(x,y,z)
    return new this.J.BoxShape(this.vec,Math.min(bevel,.43*Math.min(x,y,z)))
  }
  frame(){
    const J=this.J
    const shape=new J.StaticCompoundShapeSettings()
    const part=(item,x,y,z,qz=0,qw=1)=>{
      this.vec.Set(x,y,z)
      this.quat.Set(0,0,qz,qw)
      shape.AddShapeShape(this.vec,this.quat,item,0)
    }
    part(this.box(.48,.104,.872),0,.217,0)
    part(this.box(.246,.245,.196),0,.634,.03)
    part(new J.SphereShape(.19),0,1.032,-.027)
    for(const sign of [-1,1])for(const front of [false,true]){
      const wheel=new J.CylinderShape(front?.073:.098,front?.138:.151,.014)
      part(wheel,sign*.578,.15,front?-.56:.54,Math.SQRT1_2,Math.SQRT1_2)
    }
    const result=shape.Create()
    if(!result.IsValid()){result.Clear();J.destroy(shape);throw Error('Could not create kart hull')}
    const hull=result.Get()
    hull.AddRef()
    result.Clear();J.destroy(shape)
    return hull
  }
  body(shape,layer,kg=0,fast=false){
    const J=this.J
    this.pos.Set(0,0,0);this.quat.Set(0,0,0,1)
    const kind=layer===GLASS?J.EMotionType_Static:layer===TYRE?J.EMotionType_Kinematic:J.EMotionType_Dynamic
    const spec=new J.BodyCreationSettings(shape,this.pos,this.quat,kind,layer)
    if(kg>0){
      spec.mOverrideMassProperties=J.EOverrideMassProperties_CalculateInertia
      spec.mMassPropertiesOverride.mMass=kg
    }
    spec.mLinearDamping=layer===TUMBLE?0:.04
    spec.mAngularDamping=layer===TUMBLE?.018:.22
    spec.mFriction=layer===GLASS?.36:.57
    spec.mRestitution=layer===CHIP?.51:.14
    if(layer===CHIP)spec.mEnhancedInternalEdgeRemoval=true
    if(fast)spec.mMotionQuality=J.EMotionQuality_LinearCast
    const body=this.bi.CreateBody(spec)
    J.destroy(spec)
    const slot={body,layer,added:false}
    this.owned.add(slot)
    return slot
  }
  set(slot,p,q){
    this.pos.Set(p.x,p.y,p.z)
    this.quat.Set(q.x,q.y,q.z,q.w)
    this.bi.SetPositionAndRotation(slot.body.GetID(),this.pos,this.quat,this.J.EActivation_DontActivate)
  }
  add(slot,p,q,v,w){
    const {body,layer}=slot,J=this.J
    if(slot.added)throw Error('Already active')
    if(layer!==GLASS&&this.active>=199)throw Error('Debris pool exceeded')
    this.set(slot,p,q)
    if(v){this.vec.Set(v.x,v.y,v.z);body.SetLinearVelocity(this.vec)}
    if(w){this.vec.Set(w.x,w.y,w.z);body.SetAngularVelocity(this.vec)}
    this.bi.AddBody(body.GetID(),layer===GLASS?J.EActivation_DontActivate:J.EActivation_Activate)
    slot.added=true
    if(layer!==GLASS)this.active++
    this.peak=Math.max(this.peak,this.active)
  }
  move(slot,p,q,dt){
    this.pos.Set(p.x,p.y,p.z)
    this.quat.Set(q.x,q.y,q.z,q.w)
    this.bi.MoveKinematic(slot.body.GetID(),this.pos,this.quat,dt)
  }
  remove(slot){
    if(!slot.added)return
    this.bi.RemoveBody(slot.body.GetID())
    if(slot.layer!==GLASS)this.active--
    slot.added=false
  }
  free(slot){
    this.remove(slot)
    this.bi.DestroyBody(slot.body.GetID())
    this.owned.delete(slot)
  }
  read(slot,p,q){
    const a=slot.body.GetPosition(),b=slot.body.GetRotation()
    p.set(a.GetX(),a.GetY(),a.GetZ())
    q.set(b.GetX(),b.GetY(),b.GetZ(),b.GetW())
  }
  step(dt){
    if(this.active)this.engine.Step(dt,this.collisionSteps)
  }
  dispose(){
    for(const slot of this.owned)this.free(slot)
    const J=this.J
    J.destroy(this.vec);J.destroy(this.pos);J.destroy(this.quat)
    J.destroy(this.engine)
  }
}

