import {Vector3} from 'three'
import {smooth} from './core.js'
const {sin,cos,atan,tan,PI}=Math
const rad=PI/180
const V=()=>new Vector3()
const position=V(),forward=V(),right=V(),up=V(),gaze=V(),cross=V(),target=V(),eye=V(),extra=V()
const launch={}
function basis(p){
  position.set(p.x,p.y,p.z);forward.set(p.fx,p.fy,p.fz).normalize()
  right.set(p.rx,p.ry,p.rz).normalize();up.set(p.ux,p.uy,p.uz).normalize()
}
function place(out,x,y,z){
  return out.copy(position).addScaledVector(right,x).addScaledVector(up,y).addScaledVector(forward,-z)
}
function transferDeck(K,r){
  // The next deck is 12 m lower in world Y, on a 35-degree bank.
  // Its foot point is offset in both s and t. Project the world point
  // back to the takeoff deck so the local axes meet without an angle step.
  const a=launch
  let s=r.s-K.PERIOD,t=r.t+7
  for(let i=0;i<3;i++){
    K.at(s,t,a)
    const dx=position.x-a.x,dy=position.y-a.y,dz=position.z-a.z
    s+=(dx*a.fx+dy*a.fy+dz*a.fz)/a.scale
    t+=dx*a.rx+dy*a.ry+dz*a.rz
  }
  const amount=1-smooth(0,.58,r.air)
  forward.lerp(extra.set(a.fx,a.fy,a.fz),amount).normalize()
  right.lerp(extra.set(a.rx,a.ry,a.rz),amount)
  up.crossVectors(right,forward).normalize()
  right.crossVectors(forward,up).normalize()
}
export class Rig {
  constructor(C,K,look,settings){Object.assign(this,{C,K,look,settings});this.reset()}
  reset(){this.snap=true;this.sway=0;this.lensV=0}
  tick(t,dt,st){
    const {C,K,look,settings}=this,{r,s,scene}=st
    const p=K.pose?K.pose(r):K.at(s,r.t)
    basis(p)
    // Let the helmet rise within the frame for short unloaded hops.
    // Follow the body in world space for sustained flight.
    const hop=r.air&&!r.flight&&!r.fall&&!(s>=K.SHORTCUT[0]-30&&s<=K.SHORTCUT[1]+20)
    const ramp=smooth(K.GAP[0]-27,K.GAP[0]-3,s)*(1-smooth(K.GAP[1],K.GAP[1]+12,s))
    const liftRatio=hop?.07+.93*Math.max(smooth(.24,1.2,r.h),ramp):1
    position.addScaledVector(up,r.h*liftRatio)
    if(r.flight==='drop'&&r.air<.58)transferDeck(K,r)
    const fall=r.fall,release=fall&&r.freeFrame?.active
    if(release&&r.tumble){
      // Aim at the mass centre of the tumbling assembly. Its body origin
      // moves in a small circle below the seat on every revolution.
      extra.set(0,.415,0).applyQuaternion(r.tumble.q)
      position.add(extra).addScaledVector(up,-.415)
    }
    C.up.copy(up)
    let fov=settings.fov
    // The release impulse is instantaneous. Give only the zoom and boom
    // time to travel, keeping steering, gaze and translation at this tick.
    this.lensV=this.snap?r.v:this.lensV+(r.v-this.lensV)*(-Math.expm1(-dt/.055))
    const speed=smooth(0,66,this.lensV)
    fov+=speed*22
    let near=.048
    if(['night','storm','limb','atlas'].includes(scene)){
      C.position.set(0,0,0)
      const angle={night:-46,storm:-55,limb:-19,atlas:-88}[scene]*rad
      const heading=(scene==='night'?-88:0)*rad
      target.set(sin(heading)*cos(angle),sin(angle),-cos(heading)*cos(angle))
      C.up.set(0,1,0)
      fov=scene==='limb'?84:101
    }else if(scene==='glass'){
      basis(K.at(84,K.at(84).half*5/7))
      place(eye,-.34,.304,.43);place(target,.18,0,-.19)
      fov=73;near=.02
    }else if(scene==='edge'){
      basis(K.at(93,K.at(93).half))
      place(eye,1.37,.38,2.45);place(target,-.63,-.14,-.4)
      fov=78
    }else if(scene==='rider'||scene==='kart'){
      const kart=scene==='kart'
      if(kart){place(eye,.94,.54,1.64);place(target,.22,.37,.45);fov=68}
      else{place(eye,-1.1,1.19,-1.32);place(target,0,.8,-.03);fov=50}
    }else{
      const k=this.snap?1:1-Math.exp(-12*dt)
      const aim=release?p.viewYaw:.20*r.yaw+.035*r.steer
      this.sway+=(aim-this.sway)*k
      const loop=smooth(1160,1250,s)*(1-smooth(2050,2140,s))
      const opening=release?smooth(.06,1.56,fall):0
      const yaw=this.sway+look.yaw-.08*loop+r.fallSide*opening*.55
      gaze.copy(forward).multiplyScalar(cos(yaw)).addScaledVector(right,sin(yaw))
      cross.crossVectors(gaze,up).normalize()
      const d=4.2+.49*speed-.54*loop
      const inverted=smooth(2880,3060,s)*(1-smooth(3275,3465,s))
      const outside=smooth(18,81,s)*(1-smooth(143,248,s))
      const bank=smooth(88,136,s)*(1-smooth(149,213,s))
      const h=1.81+.38*speed+.13*Math.abs(r.drift)+.32*loop-.324*inverted-.342*outside-.158*bank
      const tilt=atan((h-.60)/d)-look.pitch+opening*.615
      const radius=Math.hypot(d,h-.6)+(release?9.8*fall*fall*smooth(.08,.9,fall):0)
      // The camera and its target rise together at the lowest eye height.
      // This keeps the requested viewing angle over the twisted decks.
      const lift=smooth(.24,.356,look.pitch)*(.20-.102*speed+.311*inverted+
        outside*(.221+.115*speed)+bank*(.045+.113*speed))
      const shake=settings.shake?(.00325*speed*(r.air||r.fall?0:1)*sin(2*PI*K.panelPhase(s))+.036*r.hit*sin(100*t)+.039*r.land*cos(t*85)):0
      eye.copy(position).addScaledVector(up,.60+lift+radius*sin(tilt)+shake).addScaledVector(gaze,-radius*cos(tilt))
      target.copy(position).addScaledVector(up,.60+lift)
      // At a steep overhead angle the bumper occupies more vertical space.
      // Use the camera's own orthogonal up so yaw stays stable near nadir.
      extra.copy(target).sub(eye).normalize()
      extra.crossVectors(cross,extra).normalize()
      C.up.copy(extra)
      const overhead=smooth(.54,1.,-look.pitch)
      const y=radius*(.090+.05*speed)*(1-.89*opening)
      const x=Math.max(-.84,Math.min(.84,p.curv*(19+13*loop)))*(1-opening)
      // Reframe by translation. The orientation still rotates exactly
      // one input angle around each local axis, even at a steep pitch.
      eye.addScaledVector(extra,-.89*overhead*y).addScaledVector(cross,-overhead*x)
      target.addScaledVector(extra,(1-.89*overhead)*y).addScaledVector(cross,(1-overhead)*x)
    }
    if(!['night','storm','limb','atlas'].includes(scene))C.position.copy(eye)
    C.near=near
    C.fov=2*atan(tan(fov*rad*.5)/Math.min(C.aspect,16/9))/rad
    C.lookAt(target)
    C.updateProjectionMatrix()
    C.updateMatrixWorld(true)
    this.snap=false
  }
}
