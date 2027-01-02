// Rigid articulated vehicle and suit. The palms are part of the steering
// assembly; a two-link solve constrains the pressure sleeves to both cuffs.
import {factory,sides} from './racerMesh.js';
import {kartGeometry} from './racerKart.js';
import {suitGeometry,seatY,seatZ,arm,fore,shoulder,neck,wheelR,wheelY,wheelZ,wheelTilt,wristDX,wristDZ} from './racerSuit.js';
import {finishLibrary} from './racerFinish.js';
import {jetGeometry} from './racerJets.js';
import {batchVehicles} from './racerBatch.js';
import {prepare} from './racerMotion.js';
const {sin,cos,max,min,sqrt,abs,exp}=Math;
const sat=x=>max(0,min(1,x));
const smooth=x=>{x=sat(x);return x*x*(3-2*x)};
const clamp=x=>max(-1,min(1,x));
// Exact damped spring step adapted from the donor rider. No interpolation
// on steering inputs, only on follow-through of the driver's mass.
class Motion {
  constructor(){this.p=0;this.v=0}
  to(t,f,dt,reset) {
    if(reset){this.p=t;this.v=0;return t}
    const u=this.p-t,d=u*f+this.v,e=exp(-f*dt);
    this.v=(this.v-d*f*dt)*e;return this.p=t+(u+d*dt)*e;
  }
}
async function occlusion() {
  if(typeof document==='undefined')return null;
  try{
    const data=await fetch(new URL('../assets/racerAO.bin',import.meta.url));
    if(data.ok)return new DataView(await data.arrayBuffer());
  }catch{}
  return null;
}
const occlusionBytes=occlusion();
export async function build({T,K,U}) {
  const root=new T.Group();root.name='Grid';
  const levels=[0,1,2].map(level=>{
    const F=factory(T,level);
    return {...kartGeometry(F),...suitGeometry(F)};
  });
  const coats=finishLibrary(T,U),plumes=jetGeometry(T);
  const ao=await occlusionBytes;
  let byte=0;
  for(const set of levels)for(const g of Object.values(set)){
    const size=g.attributes.position.count;
    const recorded=ao&&ao.byteLength>=byte+4?ao.getUint32(byte,true):0;
    const bytes=recorded===size&&byte+4+size<=ao.byteLength?
      new Uint8Array(ao.buffer,byte+4,size):new Uint8Array(size).fill(255);
    byte+=recorded+4;
    g.setAttribute('rOcclusion',new T.BufferAttribute(bytes,1,true));
  }
  const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
  const A=v(),D=v(),L=v(),X=v(),Z=v();
  const M=new T.Matrix4(),Q=new T.Quaternion(),angles=new T.Euler();
  const rig=Array.from({length:6},(_,id)=>{
    const group=new T.Group();
    group.name=id?'Racer '+id:'Driver';
    root.add(group);
    const jets=plumes.create(id);
    group.add(jets.mesh);
    const coat=coats.material(id,jets.uniforms);
    const list=[];
    function mesh(name) {
      const g=new T.Mesh(levels[id?1:2][name],coat.m);
      g.castShadow=g.receiveShadow=true;
      g.name=name;group.add(g);list.push(g);
      return g;
    }
    const frame=mesh('frame'),chest=mesh('chest'),head=mesh('helmet');
    const controls=mesh('controls'),legs=mesh('legs');
    const sleeves=['L','R'].map(side=>({
      upper:mesh('upper'+side),fore:mesh('fore'+side),reach:0,wr:v(),sh:v(),joint:v()
    }));
    const wheels=['front','front','rear','rear'].map(mesh);
    const links=['arm','arm','shaft','shaft'].map(mesh);
    return {id,group,coat,jets,frame,chest,head,legs,controls,sleeves,wheels,links,list,
      turn:new Motion,ballast:new Motion,breath:new Motion,brace:new Motion,thrust:new Motion,
      shock:new Motion,bump:new Motion,scan:new Motion,inertia:new Motion,driver:prepare(id,Motion,K),
      level:-1,reset:true,track:{},lookAhead:{},
      frontSpin:0,lastRear:0};
  });
  const groups=rig.map(r=>r.group);
  const palette=batchVehicles(T,levels,rig);
  function sleeveAxis(node,start,end,len) {
    D.subVectors(end,start);
    node.position.copy(start);
    node.scale.y=D.length()/len;
    D.normalize();
    // Explicit transverse axis keeps the page facing outward, even when a
    // sleeve swings past vertical and a shortest-arc rotation would flip.
    X.set(1,0,0).addScaledVector(D,-D.x).normalize();
    Z.crossVectors(X,D);
    node.quaternion.setFromRotationMatrix(M.makeBasis(X,D,Z));
  }
  function armSolve(r,load) {
    const {chest,controls}=r;
    for(let k=0;k<2;k++){
      const side=sides[k],part=r.sleeves[k];
      const {sh,wr,joint}=part;
      sh.set(side*shoulder,.43,-.045).applyQuaternion(chest.quaternion).add(chest.position);
      wr.set(side*(wheelR+wristDX),0,wristDZ).applyQuaternion(controls.quaternion).add(controls.position);
      A.subVectors(wr,sh);
      const span=part.reach=A.length(),reach=max(.05,min(arm+fore-.0005,span));
      A.normalize();
      // Pole offset prepares the outside elbow to straighten under load.
      const pilot=r.driver;
      const lift=.30*pilot.elbow+.18*side*pilot.sway+.15*side*pilot.x-.19*pilot.z;
      L.set(side*(.78-.11*load*side+lift),-.79+.47*lift,.21+.08*pilot.bow);
      L.addScaledVector(A,-L.dot(A)).normalize();
      const along=(arm*arm-fore*fore+reach*reach)/(2*reach);
      const bend=sqrt(max(0,arm*arm-along*along));
      joint.copy(sh).addScaledVector(A,along*span/reach).addScaledVector(L,bend);
      sleeveAxis(part.upper,sh,joint,arm);
      sleeveAxis(part.fore,joint,wr,fore);
    }
  }
  function update(t,dt,st) {
    const cheap=st.q==='lowest',low=cheap||st.q==='low';
    for(let id=0;id<6;id++) {
      const car=st.cars[id],r=rig[id],g=r.group;
      g.visible=!!car;
      if(!car)continue;
      const a=K.pose?K.pose(car,r.track):K.at(car.s,car.t,r.track),h=car.h||0;
      g.position.set(a.x+h*a.ux,a.y+h*a.uy,a.z+h*a.uz);
      const d2=g.position.distanceToSquared(st.cam);
      if(id&&d2>145*145){g.visible=false;r.reset=true;continue}
      // Keep labels and the outer shell on the camera kart. Hidden parts
      // like the front chain case need fewer triangles past arm's length.
      const lod=id?(low&&(!st.auto||d2>=6*6)?0:d2<6*6?2:d2<10*10?1:0):
        (d2<3.6*3.6?5:low?3:4);
      r.batch.geometry=palette[lod];r.level=lod;
      r.batch.castShadow=!id||d2<11*11;
      M.set(a.rx,a.ux,-a.fx,0,a.ry,a.uy,-a.fy,0,a.rz,a.uz,-a.fz,0,0,0,0,1);
      g.quaternion.setFromRotationMatrix(M).normalize().multiply(Q.setFromEuler(angles.set(car.pitch||0,-(car.yaw||0),-(car.roll||0),'YXZ')));
      if(car.fall&&car.tumble)g.quaternion.copy(car.tumble.q)
      const {controls,chest,head,wheels}=r;
      const drift=car.drift||0,steer=car.steer||0,air=car.air||0,land=car.land||0;
      const speed=sat(abs(car.v)/42),jet=car.jet||0;
      const reset=r.reset||dt>.2;
      // Eyes track the bend before the torso loads the inside of the kart.
      // Slip is continuous while the drift button is held. Keeping the actual
      // steering and roll terms separate lets the pilot unwind with the rack.
      const bend=K.at(car.s+max(0,car.v)*.52,car.t,r.lookAhead).curv||0;
      const ahead=clamp(47*bend)*speed*(car.fall?0:1);
      const slip=clamp(1.62*((car.yaw||0)-(car.trackSlip||0)));
      const loaded=clamp(-30*(car.roll||0));
      const turning=.37*steer+.27*drift+.26*slip+.25*ahead;
      const turn=r.turn.to(turning,17,dt,reset);
      const weight=.59*steer+.22*drift+.21*slip+.20*loaded+.13*ahead-.32*jet;
      const lean=r.ballast.to(weight*speed,15,dt,reset);
      const inertia=r.inertia.to(clamp((car.rollV||0)*6),24,dt,reset);
      let threat=0,flank=0;
      for(let j=0;j<st.cars.length;j++){
        const opponent=st.cars[j];
        if(!opponent||j===id||opponent.fall)continue;
        const ds=opponent.s-car.s,across=opponent.t-car.t;
        const share=clamp(across*.74)*smooth(1-abs(across)/5.8)*smooth(1-abs(ds-.84)/6.2);
        if(abs(share)>abs(threat))threat=share;
        // Keep the outside grip loaded as a nearby kart draws alongside.
        if(abs(ds)<5.5&&abs(across)<6.5){
          const passing=clamp(across*.78)*smooth((6.5-abs(across))/5.1)*smooth(1-abs(ds-.52)/4.85);
          if(abs(passing)>abs(flank))flank=passing;
        }
      }
      const glance=r.scan.to(threat*(1-.66*abs(drift)),10,dt,reset);
      const brake=r.brace.to(car.brake||0,29,dt,reset);
      const boost=r.thrust.to(car.boost||0,26,dt,reset);
      const compression=r.shock.to(land,44,dt,reset);
      const airborne=smooth(air/.17)*smooth((max(0,h)+.07)/.39);
      // At the main crossing the deck closes at 23 m/s. Fold the elbows
      // before contact using closing time, not just the last four metres.
      const closing=max(0,-(car.vh||0));
      const brace=smooth(closing/2)*smooth(1-h/max(4,.55*closing))*smooth(air/.41);
      const jumpLoad=r.breath.to(airborne-.68*brace-.93*land,24,dt,reset);
      const counter=clamp(steer-.83*drift);
      const grounded=air||car.fall?0:speed;
      const load=clamp((1-(car.normalLoad??1))*3-2*(car.heaveV||0))*grounded;
      const ripple=r.bump.to(load,31,dt,reset);
      // Each tyre feels the actual panel joints including the short rows
      // at the impact sites. The seat is closer to the live rear axle.
      const patches=car.patches;
      let seam=0,twist=0;
      if(grounded&&patches){
        for(let j=0;j<4;j++)if(car.touchMask&(1<<j)){
          const d=K.panelPhase(patches[j*2])*(Math.PI*2);
          const shock=cos(d-.57)*(.68+.32*sin(d*.18+.7))*(j<2?.72:1.21);
          seam+=shock;
          twist+=j%2?shock:-shock;
        }
      }
      const tireResponse=grounded/sqrt(1+(car.v/55)**4);
      const vibration=.00115*sin(t*59+id*3.2)+.00052*sin(t*49.3+id*.7)+.00124*seam*tireResponse;
      const inhale=sin(t*2.98+.28*sin(t*1.35)+id*1.95);
      const pilot=r.driver;
      pilot.update(t,dt,st,car,reset,brace,flank,inhale);
      // An off-centre nose contact loads the nearer grip first. A square
      // impact leaves both wrists pulling evenly, with no lateral bias.
      const oneHand=glance*abs(pilot.z);
      // Four unsprung axes. Independent travel is supplied by ray contacts.
      const spin=car.spin||0,spinDelta=spin-r.lastRear,tau=2*Math.PI;
      const rotations=Math.round((dt*car.v/.152-spinDelta)/tau);
      r.frontSpin=reset?spin*.152/.139:(r.frontSpin+(spinDelta+rotations*tau)*.152/.139)%tau;
      r.lastRear=spin;
      for(let j=0;j<4;j++){
        const front=j<2,side=j%2?1:-1,node=wheels[j];
        const h=car.wheels?.[j]||0;
        node.position.set((front?.55:.58)*side,(front?.139:.152)+h,front?-.59:.59);
        node.rotation.set(front?-r.frontSpin:-spin,front?-.34*counter:0,0,'YXZ');
        // The inner bearing is sprung, the outboard joint follows the
        // hub through the full travel. Steer and rim spin are independent.
        const link=r.links[j],rise=h-vibration;
        link.position.set(side*(front?.30:.33),(front?.139:.152)+vibration,node.position.z);
        link.rotation.z=Math.atan2(-side*.25,rise);
        link.scale.y=sqrt(1.+16.*rise*rise);
      }
      r.frame.position.y=vibration;
      r.legs.position.y=.012*jumpLoad;
      controls.position.set(0,wheelY+vibration,wheelZ);
      controls.rotation.set(wheelTilt,0,-.68*counter,'XYZ');
      const tuck=lean*lean;
      // Under braking or a nose impact the arms brace the torso against
      // the steering wheel. Leave room for the raised cuff in a turn.
      const guard=smooth(2.4*tuck+3*brake-1.4*pilot.z);
      const restraint=pilot.support*max(0,.138*brake-.168*pilot.z+.034*boost);
      const sink=pilot.sink;
      chest.position.set(.013*lean-.014*pilot.x+.006*inertia+.025*pilot.sway,
        seatY+.053*jumpLoad+.0031*inhale+.021*ripple-.009*tuck+vibration+.005*pilot.heave-.013*pilot.bow-.046*sink+.019*pilot.lift,
        seatZ-.032*brake+.019*boost+.007*tuck+.012*pilot.z-.017*pilot.bow+.012*pilot.kick+.017*sink);
      chest.rotation.set(-.025-.055*boost-.122*brake+.036*jumpLoad-.06*compression-.046*tuck+.022*ripple
          +.132*pilot.z-.083*pilot.bow+.081*pilot.kick+(.074*guard-.045)*sink+restraint,
        -.096*turn-.016*counter-.15*pilot.look+.057*pilot.x-.104*oneHand,
        -.205*lean+.026*inertia+.00039*twist*tireResponse+.144*pilot.x-.132*pilot.sway-.093*oneHand+.021*lean*sink,'ZXY');
      head.position.set(0,neck,-.046).applyQuaternion(chest.quaternion).add(chest.position);
      head.quaternion.copy(chest.quaternion).multiply(Q.setFromEuler(angles.set(
        .049+.016*inhale+.054*jumpLoad-.08*compression+.025*tuck-.026*ripple
          +.162*pilot.neckPitch-.116*pilot.bow+.017*pilot.heave+.066*pilot.kick-.205*pilot.nod,
        -.312*turn-.153*drift-.034*jet-.205*glance+.016*sin(t*1.47+id)
          -1.044*pilot.look+.069*pilot.neckRoll-.119*glance*abs(pilot.neckPitch),
        .079*lean-.036*inertia+.148*pilot.neckRoll+.037*pilot.sway,'YXZ')));
      A.set(0,.205,0).applyQuaternion(head.quaternion);
      head.position.add(A);
      armSolve(r,lean);
      if(lod>=2)r.elbows.align();
      r.jets.update(g,car,t);
      g.updateMatrix();controls.updateMatrix();
      M.copy(controls.matrix).invert();
      const {toControl,points}=r.coat;
      for(let k=0;k<2;k++){
        points[k].copy(r.sleeves[k].joint).applyMatrix4(M);
        points[2+k].set(sides[k]*.166,.357+r.legs.position.y,-.265).applyMatrix4(M);
        points[5+k].copy(r.sleeves[k].sh).applyMatrix4(M);
      }
      points[4].set(0,.113+vibration,-.512).applyMatrix4(M);
      toControl.multiplyMatrices(g.matrix,controls.matrix).invert();
      r.coat.update(car);
      r.reset=false;
    }
  }
  function reset(){for(const r of rig)r.reset=true}
  return {root,groups,rig,update,reset,levels,palette};
}

