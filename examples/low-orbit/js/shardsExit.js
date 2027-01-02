// Frangible edge of the launch plates. Orientation is the local plate
// basis. Each piece inherits the wheel impulse and is then left to Jolt.
export function edgeCrystals(T,K,car,low,cars=[],flying=[]){
  let seed=250648+83647*car.id
  const draw=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  const chips=[]
  const s=K.FINISH+14
  const surface=K.at(s)
  const V=(a,b,c)=>new T.Vector3(a,b,c)
  const right=V(surface.rx,surface.ry,surface.rz)
  const up=V(surface.ux,surface.uy,surface.uz)
  const forward=V(surface.fx,surface.fy,surface.fz)
  const rot=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(right,up,forward.clone().negate()))
  // One final transverse seam. A crushed lip disintegrates from each
  // contact towards the outside of the panel. A fast impulse carries
  // the smaller facets along with the cars for the first few metres.
  const r=car.id?4:low?10:18
  // Delay in 240 Hz steps for each pair along the seam. Both wheels
  // free the inner lip at once. The outer layers tear off in short bursts.
  const ticks=car.id?[0,0,0,2]:[0,0,3,4,5,6,1,2,0,1,6,3,3,6,1,4,5,2]
  const series=[11,10,9,8,7,11,8,10,9]
  const centres=[.745,.958,1.216,1.56,2,2.316,2.623,2.946,3.183]
  const radii=[.221,.211,.125,.105,.088]
  for(let i=0;i<r;i++){
    const sign=i%2?1:-1
    const j=Math.floor(i*.5)
    const id=series[j],size=radii[id-7]
    const t=car.t+sign*centres[j]
    const a=K.at(s+.095,t)
    const p=V(a.x,a.y,a.z).addScaledVector(up,.061)
    let side=sign*(1.74+draw()*5.13+.34*j)+car.lat*.87
    let lift=10.45+6.9*draw()
    let lineSpeed=car.v-.9+6.43*draw()
    // Larger facets at the rail have more inertia and a shallower fan.
    // Two planes open on either side of the main stream. Keep their
    // initial conditions in wheel space for any finishing position.
    if(j===4||j===3){
      const outer=j===4
      const shear=outer?7.88:5.54
      side=sign*shear+car.lat*.87
      lift=outer?13.985:13.63
      lineSpeed=car.v-(outer?1.63:1.68)
    }
    // The medium chip beside the shoulder is kicked clear of the kart
    // before the steering jets can sweep the cabin through its path.
    if(j===2){
      side+=4.3*sign
      lineSpeed+=.46
      lift+=.24
    }
    const v=forward.clone().multiplyScalar(lineSpeed)
      .addScaledVector(up,lift).addScaledVector(right,side)
    const w=V(draw()-.5,draw()-.5,draw()-.5).normalize().multiplyScalar(3+draw()*12)
    const lane=Math.min(6,Math.max(0,Math.floor((t+10.5)/3)))
    if(Math.abs(t)+size>a.half)continue
    // Two simultaneous impacts must not both release the same seam.
    if(cars.some(o=>o!==car&&!o.fall&&Math.abs(o.s-s)<1.68&&
        (Math.abs(o.t-t)<.85+size||Math.abs(o.t-t)<centres[j]+size)))continue
    const wait=ticks[i]
    // Faster fragments that break loose last catch the early splinters.
    // Allow for linear and angular drag and their shorter fall under gravity.
    const dt=wait/240,boost=dt/(1.28-dt)
    v.multiplyScalar(1+.975*boost)
    v.y-=9.81*dt
    w.multiplyScalar(1+.866*boost)
    // Some slivers tumble as they tear away. Keep the first rotation
    // outside the cut, then let the rigid body carry the angular momentum.
    let pose=rot
    if(j>0&&j!==3&&j!==4){
      const wind=.012+.04*(i*7%11)/10
      const lead=size-.08
      p.addScaledVector(forward,lead)
      pose=new T.Quaternion().setFromAxisAngle(w.clone().normalize(),w.length()*wind).multiply(rot)
      w.multiplyScalar(1-wind/1.11)
      v.addScaledVector(forward,-lead/(1.28-dt))
    }
    if(flying.some(e=>e.p.distanceToSquared(p)<(size+e.event.size+.006)**2))continue
    chips.push({p,rot:pose,id,s,t,w,v,wait,exit:true,size,lane,slot:i,driver:car.id})
  }
  return chips
}
