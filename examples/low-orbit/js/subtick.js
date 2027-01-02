// Present the image at its actual display time. A variable refresh rate,
// the film at 1.4x and the final coast all land between the 240 Hz steps.
// The integrator and every Jolt body stay exactly on the fixed clock.
import {suspension} from './kart.js'
const {max,min,abs}=Math
const derivatives=['wheels','suspension','patches','wheelLoad']

function proxy(c){
  const view=Object.create(c)
  for(const k of derivatives)view[k]=c[k].slice()
  view.contactFrame={}
  return view
}
function sample(r,c,d,holes){
  const f=d*240
  r.s=c.s+d*c.v/max(.42,c.contactFrame.scale)
  r.t=c.t+d*c.lat
  r.air=c.air?c.air+d:0
  r.h=max(0,c.h+c.vh*d)
  r.pitch=c.pitch+d*c.pitchV
  r.roll=c.roll+d*c.rollV
  r.heave=c.heave+d*c.heaveV
  if(c.flight==='out')r.yaw=c.yaw+d*c.yawV
  else{
    const slip=abs(c.drift)
    const target=c.trackSlip*(1-.53*slip)+c.steer*(.09-.05*slip)+c.drift*(.4+.186*abs(c.steer))
    r.yaw=c.yaw+f*.051*(target-c.yaw)
  }
  r.spin=c.spin+c.v*d/.152
  r.distance=c.distance+abs(c.v)*d
  for(let i=0;i<4;i++){
    r.wheels[i]=c.wheels[i]
    r.wheelLoad[i]=c.wheelLoad[i]
  }
  suspension(r,holes)
  return r
}

export function sampler(){
  let source,states
  const view={cars:[]},list=[]
  return function atTime(st){
    const {race,cars}=st
    const dt=min(1/240,max(0,race.remainder))
    if(dt<1e-9)return st
    if(source!==cars){
      source=cars
      states=cars.map(proxy)
    }
    Object.assign(view,st)
    view.cars=list
    view.fraction=dt*240
    for(let i=0;i<cars.length;i++){
      const c=cars[i]
      list[i]=c.fall||c.recovery>.105?c:sample(states[i],c,dt,race.holes)
    }
    view.r=list[0]
    view.s=view.r.s
    return view
  }
}
