// A 170 kg kart in a moving Darboux frame. Velocities are resolved in the
// orthonormal local frame, and only converted to ribbon coordinates on write.
import * as K from './track.js';
import {rival,drive,blocked,landing} from './pilot.js';

const {abs,min,max,sin,cos,sign,atan2}=Math;
const clamp=(v,a,b)=>max(a,min(b,v));
const STEP=1/240, MASS=170, G=19.6, JUMP=2.65, VAULT=4.12;
const CUT_LIFT=2.25, LOWER_PULL=25.5;
const FRONT=.59,REAR=.59,TYRE=.152;
const gridS=[0,4.6,4.6,11.4,11.4,11.4];
const gridT=[0,-2.55,2.55,-7.45,0,7.45];
// A rolling start on an already split road cannot use grid offsets.
const forkT=[0,9.15,-2.55,-7.45,9.45,-.55];
const COLD={gas:0,steer:0,brake:0};
const foot={},road={},rail={},priorRail={},lower={};

function car(id,s,t,v){
  return {
    id,s,t,v,h:0,lat:0,vh:0,steer:0,yaw:0,pitch:0,roll:0,spin:0,touchdown:null,
    drift:0,charge:0,boost:0,air:0,fall:0,hit:0,jet:0,land:0,
    place:6-id,draft:0,edge:0,gas:0,brake:0,impactSide:0,impactLong:0,
    pitchV:0,rollV:0,yawV:0,driftAge:0,trackSlip:0,slide:0,slideGrace:0,
    buffer:0,jetCD:0,launch:0,afterburn:0,fallSide:0,fallStart:0,fallLane:0,
    wasHop:false,chainHop:false,wasJet:0,wasReset:false,flame:false,dry:false,rimLoad:0,
    armed:false,gasHeld:false,
    distance:0,finished:0,lineFraction:0,penalties:0,seed:s,oldS:s,
    wheels:[0,0,0,0],patches:[0,0,0,0,0,0,0,0],
    suspension:[0,0,0,0],wheelLoad:[0,0,0,0],lastTravel:[0,0,0,0],
    touchMask:15,heave:0,heaveV:0,normalLoad:1,springReady:false,
    flight:'',fallKind:'',oldT:t,ramp:0,airStart:0,recovery:0,
    steerFrame:{},contactFrame:{},freeFrame:{active:false},input:{},brain:{}
  };
}

// Four normal rays, one at each axle end. Correct for bank rate and turn
// radius before projection so the inside rear wheel lands on its own tile.
export function suspension(c,holes,integrate=false){
  const q=K.at(c.s,c.t,c.contactFrame);
  const sn=sin(c.yaw),cs=cos(c.yaw);
  const a=sin(c.pitch),b=sin(c.roll),cp=cos(c.pitch),cr=cos(c.roll);
  const ground=!c.air&&!c.fall&&c.h<.05;
  const inner=c.drift>0?3:2;
  let mask=0,total=0;
  for(let i=0;i<4;++i){
    const x=(i%2?1:-1)*(i<2?.55:.58),z=i<2?-FRONT:REAR,radius=i<2?.139:TYRE;
    // Drawing can sample the strut between ticks. Physics always begins
    // at the compression committed by the previous 240 Hz tick.
    const hub=radius+(integrate?(c.springReady?c.lastTravel[i]:0):c.wheels[i]);
    // Same YXZ transform as the visible hub, projected onto the tangent
    // plane. The first pass is already sub-millimetric on broad turns.
    const ax=x*cr+hub*b,az=z*cp+(hub*cr-x*b)*a;
    const along=-az*cs-ax*sn,across=ax*cs-az*sn;
    let s=c.s+along/max(.42,q.scale),t=c.t+across;
    const p=K.at(s,t,foot);
    if(abs(q.bend)+abs(q.twist)>.007){
      const dx=p.x-q.x,dy=p.y-q.y,dz=p.z-q.z;
      s+=(along-(dx*q.fx+dy*q.fy+dz*q.fz))/max(.42,q.scale);
      t+=across-(dx*q.rx+dy*q.ry+dz*q.rz);
      K.at(s,t,p);
    }
    c.patches[2*i]=s;c.patches[2*i+1]=t;
    const y=(p.x-q.x)*q.ux+(p.y-q.y)*q.uy+(p.z-q.z)*q.uz;
    const supported=!c.fall&&K.supports(s,t,holes);
    const travel=supported?((y+radius+z*a-c.h-c.heave)/cp+x*b)/cr-radius:-.057;
    // The loaded front corner needs 90 mm of bump travel on the lower
    // helix landing. Leave the last millimetre before the stop.
    const w=clamp(travel,-.057,.091);
    c.wheels[i]=w;
    c.suspension[i]=travel;
    const touching=supported&&ground&&travel>-.057;
    if(touching)mask|=1<<i;
    const speed=integrate&&c.springReady?(w-c.lastTravel[i])/STEP:0;
    const transfer=i<2?1:1+(i===inner?-1:1)*.28*abs(c.drift);
    const force=MASS*G*.25*transfer+12800*w+1080*speed;
    if(integrate||!c.springReady)c.wheelLoad[i]=touching?clamp(force,0,2050):0;
    if(integrate)c.lastTravel[i]=w;
    total+=c.wheelLoad[i];
  }
  c.touchMask=mask;
  if(integrate){
    c.normalLoad=total/(MASS*G);
    if(ground){
      const acceleration=G*(c.normalLoad-1)-5*c.heaveV;
      c.heaveV=clamp(c.heaveV+acceleration*STEP,-.37,.37);
      c.heave=clamp(c.heave+c.heaveV*STEP,-.023,.026);
    }else{
      c.heave*=.928;c.heaveV=0;
    }
    c.springReady=true;
  }
}

function impact(r,c,type,amount=1){
  const event={type,id:c.id,s:c.s,t:c.t,power:amount,at:r.time+STEP};
  if(type==='land'||type==='respawn')c.touchdown=event;
  r.events.push(event);
}

const NOTICE=1.2,NEAR=22;
function seekStorm(r,s,v){
  const speed=clamp(v,36,60);
  r.nextMeteor=0;
  for(const m of K.METEORS){
    const age=(s+NEAR-m.s)/speed;
    if(age< -NOTICE)break;
    r.nextMeteor++;
    if(age>=0)r.holes.push(m);
    if(age<=2.5)r.strikes.push({m,age});
  }
}
function storm(r){
  if(!r.strikes.length&&r.nextMeteor===K.METEORS.length)return;
  // Time each strike to the racing group within sight of the player.
  // A lone leader may slip through early, but every driver sees the same
  // physical opening and gets the same full 1.2 seconds of warning.
  const player=r.cars[0];
  let front=player;
  for(const c of r.cars)if(!c.fall&&c.s>front.s&&c.s<=player.s+15)front=c;
  if(front.s<2020&&!r.strikes.length)return;
  for(let i=r.strikes.length-1;i>=0;i--){
    const strike=r.strikes[i],m=strike.m;
    const before=strike.age;
    strike.age=before+STEP;
    if(before<0&&strike.age>=-1e-9){
      strike.age=0;
      r.holes.push(m);
      r.events.push({type:'meteor',id:front.id,s:m.s,t:m.t,power:m.r,meteor:m});
    }
    if(strike.age>2.5)r.strikes.splice(i,1);
  }
  if(player.fall)return;
  const warningRange=NEAR+NOTICE*clamp(front.v,36,60);
  while(r.nextMeteor<K.METEORS.length){
    const m=K.METEORS[r.nextMeteor];
    if(m.s-front.s>warningRange)break;
    r.strikes.push({m,age:-NOTICE});
    r.events.push({type:'warning',id:front.id,s:m.s,t:m.t,power:m.r,meteor:m});
    r.nextMeteor++;
  }
}

function clearSlot(r,c,t){
  for(const other of r.cars){
    if(other===c||other.fall||other.h>1||other.finished)continue;
    if(abs(other.s-c.s)<3.2&&abs(other.t-t)<2.42)return false;
  }
  for(const m of r.holes){
    if(m.s1>=c.s-1&&m.s0<=c.s+24&&t>m.t0-1&&t<m.t1+1)return false;
  }
  return true;
}
function spawn(r,c,manual=false){
  c.s=max(-35,(c.fall?c.fallStart:c.s)-(manual?2:7));
  if(c.s>K.GAP[0]-80&&c.s<K.GAP[1]+4)c.s=K.GAP[0]-115;
  // Return to the ribbon the driver chose. During a tumble the lateral
  // coordinate continues to move, so remember the lane at loss of contact.
  const bands=K.bands(c.s),entry=c.fall?c.fallLane:c.t;
  const lane=bands.length===2&&entry>(bands[0][1]+bands[1][0])*.5?bands[1]:bands[0];
  c.t=(lane[0]+lane[1])*.5;
  // Pick an intact lane on the approach. A double tap of reset must never
  // drop the driver into the same hole with no time to react.
  for(const m of r.holes){
    if(m.s1<c.s||m.s0>c.s+24||c.t<m.t0-1||c.t>m.t1+1)continue;
    const left=m.t0-lane[0],right=lane[1]-m.t1;
    c.t=left>right?m.t0-2.1:m.t1+2.1;
  }
  if(!clearSlot(r,c,c.t)){
    for(let d=.5;d<lane[1]-lane[0];d+=.5){
      if(c.t+d<lane[1]-1&&clearSlot(r,c,c.t+d)){c.t+=d;break}
      if(c.t-d>lane[0]+1&&clearSlot(r,c,c.t-d)){c.t-=d;break}
    }
  }
  c.v=manual?max(9,c.v*.67):max(25,c.v*.85);
  c.lat=c.vh=c.h=c.pitch=c.roll=c.yaw=0;
  c.pitchV=c.rollV=c.yawV=c.slide=c.slideGrace=c.driftAge=0;
  c.fall=c.air=c.boost=c.jet=c.edge=c.drift=c.afterburn=0;
  c.freeFrame.active=false;c.rimLoad=c.heave=c.heaveV=0;c.springReady=false;
  c.flight=c.fallKind='';c.ramp=0;
  c.buffer=0;c.oldS=c.s;c.oldT=c.t;c.land=.52;
  c.recovery=manual?.165:.32;
  c.penalties++;impact(r,c,'respawn',c.land);
}
function falling(r,c){
  c.fall+=STEP;
  c.s+=c.v*STEP;
  c.t+=c.lat*STEP;c.lat*=.998;
  c.vh-=9.81*STEP;c.h+=c.vh*STEP;
  c.spin=(c.spin+c.v*STEP/TYRE)%(Math.PI*2);
  c.hit*=.98;c.land*=.98;
  c.pitch-=.42*STEP;c.roll+=STEP*c.fallSide*2.45;
  c.yaw+=STEP*.86*c.fallSide;
  if(c.fall>=2)spawn(r,c);
}
function drop(r,c,side,kind='edge'){
  c.fallSide=side||1;c.fallStart=c.s;c.fallLane=c.t;c.fall=STEP;
  c.fallKind=kind;c.flight='';
  c.lat+=side*(kind==='edge'?3:.5);
  c.vh=kind==='edge'?min(1.6,c.vh+1):min(-2,c.vh);
  c.h=max(.02,c.h);c.boost=c.slide=c.jet=0;
  const p=K.at(c.s,c.t,c.freeFrame);
  p.active=true;p.height=c.h;
  p.viewYaw=.20*c.yaw+.035*c.steer;
  p.vx=p.fx*c.v+p.rx*c.lat+p.ux*c.vh;
  p.vy=p.fy*c.v+p.ry*c.lat+p.uy*c.vh;
  p.vz=p.fz*c.v+p.rz*c.lat+p.uz*c.vh;
  impact(r,c,'fall');
}

function shortcut(r,c){
  // Re-express the same world position against the next turn. Searching
  // only near the known period avoids grabbing the wrong deck overhead.
  const release=c.h;
  const p=K.at(c.s,c.t,lower);
  const x=p.x+p.ux*c.h,y=p.y+p.uy*c.h,z=p.z+p.uz*c.h;
  let s=c.s+K.PERIOD,t=c.t-7;
  for(let i=0;i<4;i++){
    K.at(s,t,p);
    const a=x-p.x,b=y-p.y,d=z-p.z;
    s+=(a*p.fx+b*p.fy+d*p.fz)/p.scale;
    t+=a*p.rx+b*p.ry+d*p.rz;
  }
  K.at(s,t,p);
  c.h=(x-p.x)*p.ux+(y-p.y)*p.uy+(z-p.z)*p.uz;
  c.s=s;c.t=t;c.flight='drop';c.air=STEP;c.airStart=s;
  c.lat=clamp(c.lat,3.5,7.7);
  c.vh=clamp(c.vh,-1.7,1.4);
  // A mistimed hop may leave the rear axle resting on the upper kerb.
  // Predict the trailing wheel's clearance after its remaining 83 cm.
  // A strike gives the unsprung mass a small rebound, without moving it.
  const crossing=.83/(c.lat+.55*c.steer-.47);
  const clearance=release+crossing*(c.vh-.5*LOWER_PULL*(crossing+STEP));
  if(clearance<.21)c.vh+=(.21-clearance)/crossing+.57;
  impact(r,c,'drop');
}
function edges(r,c){
  if(c.flight)return;
  const {left,right}=K.bounds(c.s,c.t,rail);
  if(left>right){drop(r,c,sign(c.t),'gap');return}
  const side=c.t>(left+right)*.5?1:-1;
  const edge=side>0?right:left;
  const distance=side*(edge-c.t);
  const extent=.70*abs(cos(c.yaw))+.59*abs(sin(c.yaw));
  if(distance<-.06&&side>0&&c.s>=K.SHORTCUT[0]&&c.s<=K.SHORTCUT[1]&&
    ((c.air&&c.h>.035)||c.jet>.025)){
    shortcut(r,c);return;
  }
  // The rounded inside lip can also kick up a low, jet-assisted launch.
  if(c.s>=K.SHORTCUT[0]&&c.s<=K.SHORTCUT[1]&&side>0&&distance<extent&&
    c.h<.24&&c.jet>.025&&c.vh<.35&&c.lat>0){
    c.vh=3.5;c.air=STEP;
  }
  if(c.h<.11&&distance<extent){
    K.bounds(c.oldS,c.oldT,priorRail);
    const old=side>0?priorRail.right:priorRail.left;
    const wall=clamp((edge-old)/STEP,-8,8);
    const closing=side*(c.lat-wall);
    if(distance>extent-.3&&closing>0&&closing<max(2,abs(c.v)*.145)){
      if(c.edge<.24)impact(r,c,'edge',clamp(closing*.17,.23,1));
      c.t=edge-side*extent;c.lat=wall-side*.18*closing;c.edge=1;
      c.v-=sign(c.v)*STEP*2.4;
      c.rimLoad+=STEP*max(0,c.steer*side-.31);
      if(c.rimLoad>.27){
        c.air=STEP;c.lat=side*5.8;c.vh=2.3;
        c.rimLoad=0;
      }
    }else if(!c.air&&distance>extent-.3&&closing>=max(2,abs(c.v)*.145)){
      c.air=STEP;c.vh=2.12;c.rollV+=side*.48;c.edge=1;
      impact(r,c,'edge',.97);
    }
    if(distance<-.14){drop(r,c,side);return}
  }else c.rimLoad=max(0,c.rimLoad-STEP*.6);
  if(c.h<.025&&c.s>=2151&&c.s<=2772){
    for(const m of r.holes){
      if(c.s>m.s0+.1&&c.s<m.s1-.1&&c.t>m.t0+.22&&c.t<m.t1-.22&&!K.retained(m,c.s,c.t,.16)){
        drop(r,c,sign(c.t-m.t),'hole');return;
      }
    }
  }
}
function airborne(r,c){
  if(c.oldS<K.GAP[0]&&c.s>=K.GAP[0]){
    // A hop exactly at the lip carries part of its vertical impulse into
    // the crossing. The higher arc lets the player pass over a lower kart.
    const lift=clamp(c.vh*.45,0,.78);
    c.flight='gap';c.air=STEP;c.vh=22.9+lift;c.airStart=c.s;
    c.slide=c.driftAge=0;
    impact(r,c,'gap');
  }
  if(c.oldS<K.FINISH+14&&c.s>=K.FINISH+14){
    c.flight='out';c.air=STEP;c.vh=9.1;c.airStart=c.s;
    // Once the back axle clears the last panel there is no road-normal
    // spring. Carry angular momentum from the exact launch pose instead.
    c.pitchV=clamp(c.pitchV+.175+c.v*.001,.06,.34);
    c.rollV=clamp(c.rollV+c.lat*.082+c.steer*.13,-.36,.36);
    c.yawV=clamp((c.yaw-c.trackSlip)*.77+c.lat*.13,-.7,.7);
    impact(r,c,'out');
  }
  if(!c.air)return;
  // The lower deck catches a crossing kart more strongly than the launch
  // deck holds a small hop. Gravity in a free fall remains Earth gravity.
  const gravity=c.flight==='gap'?14:c.flight==='out'?4.5:c.flight==='drop'?LOWER_PULL:G;
  c.air+=STEP;c.vh-=gravity*STEP;c.h+=c.vh*STEP;
  if(c.h>0||c.vh>=0||c.flight==='out')return;
  if(c.flight==='gap'&&!K.supports(c.s,c.t,r.holes)){
    drop(r,c,sign(c.t),'gap');return;
  }
  c.land=clamp(-c.vh/16,.15,1);c.h=c.air=c.vh=0;
  c.pitchV-=.5*c.land;
  c.heaveV=-.23*c.land;c.springReady=false;
  c.flight='';impact(r,c,'land',c.land);
}

function update(r,c,u,hopPhase){
  c.oldS=c.s;c.oldT=c.t;
  if(c.recovery>0)c.recovery=max(0,c.recovery-STEP);
  if(u.reset&&!c.wasReset&&!c.finished)spawn(r,c,true);
  c.wasReset=!!u.reset;
  if(c.fall){falling(r,c);return}
  suspension(c,r.holes,true);
  const q=K.at(c.s,c.t,road);
  const v=abs(c.v),air=c.air>0;
  const gas=clamp(+u.gas||0,0,1),brake=clamp(+u.brake||0,0,1);
  const steer=clamp(+u.steer||0,-1,1);
  if(r.grid&&r.time<.095&&!c.launch&&gas>.15&&!brake){
    const timed=c.id?(c.id===1||c.id===4):(!c.gasHeld||c.armed);
    if(timed){c.launch=1;impact(r,c,'launch')}
  }
  c.gasHeld=gas>.15;
  c.launch=max(0,c.launch-STEP*1.38);
  c.steer+=(steer-c.steer)*(air?.120:.067);
  c.hit*=.975;c.jet*=.975;c.land*=.972;c.edge*=.98;
  c.gas=gas;c.brake=brake;

  // Include presses exactly 120 ms before contact, even between ticks.
  if(u.hop&&!c.wasHop)c.buffer=.12+hopPhase+1e-10;
  c.wasHop=!!u.hop;
  const cut=c.s>=K.SHORTCUT[0]&&c.s<=K.SHORTCUT[1]&&c.t>4.5;
  if(!air)c.chainHop=false;
  if(c.buffer>0&&!air){
    // Rake the outward burst up over the lip when paired with a hop.
    // The driver can press the two keys in either order.
    // A straight launch clears the long holes. Steering spends the
    // same impulse on breaking rear grip, with a shorter arc.
    const lift=abs(steer)<.075&&!cut?VAULT:JUMP;
    // Count only short landings. A clean drop or a gap crossing
    // must not weaken a subsequent boost.
    c.chainHop=!cut&&c.touchdown?.type==='land'&&c.touchdown.power<.3&&
      r.time-c.touchdown.at<.72;
    c.vh=lift+(cut&&c.jet>0&&c.jetCD>.46?CUT_LIFT:0);c.air=STEP;c.buffer=0;
    impact(r,c,'hop');
  }
  c.buffer=max(0,c.buffer-STEP);
  const jet=(u.right?1:0)-(u.left?1:0);
  c.jetCD=max(0,c.jetCD-STEP);
  if(jet&&jet!==c.wasJet&&c.jetCD<=0){
    if(cut&&jet>0&&c.air>0&&c.air<=.12&&!c.flight)c.vh+=CUT_LIFT;
    c.lat=clamp(c.lat+jet*8,-16,16);
    c.jet=jet;c.jetCD=.58;c.rollV+=jet*.36;
    impact(r,c,'jet',jet);
  }
  c.wasJet=jet;
  if(!c.flight&&u.hop&&c.v>7&&abs(steer)>.075){
    if(!c.slide){
      c.slide=sign(steer);c.driftAge=0;
      impact(r,c,'drift',c.slide);
    }
    c.slideGrace=.45;
  }else c.slideGrace=max(0,c.slideGrace-STEP);
  if(c.slide&&(!u.hop||!c.slideGrace||v<5)){
    const kick=clamp((c.driftAge-.32)*.6,0,1);
    if(kick){c.v+=3.8*kick;c.afterburn=.19*kick;impact(r,c,'release',kick)}
    c.slide=c.driftAge=0;
  }
  if(c.slide)c.driftAge+=STEP;
  c.drift+=(c.slide-c.drift)*(c.slide?.046:.058);
  if(!u.boost||c.charge>1/6)c.dry=false;
  if(u.boost&&c.charge<=0)c.dry=true;
  const burning=!!(u.boost&&c.charge>0&&!c.dry);
  if(burning&&!c.flame)impact(r,c,'boost');
  c.flame=burning;
  c.boost+=((burning||c.afterburn>0?1:0)-c.boost)*.104;
  c.afterburn=max(0,c.afterburn-STEP);
  const limits=K.bounds(c.s,c.t,rail);
  const edgeRisk=min(c.t-limits.left,limits.right-c.t)<1.65;
  const earn=(c.slide?.165:0)+c.draft*.115+(edgeRisk?.215:0);
  c.charge=clamp(c.charge+STEP*(burning?-.29:!air&&v>9?earn:0),0,1);

  // Speed-limited motor torque, fixed magnetic grip. The throttle continues
  // to add torque even at terminal speed and never engages automatically.
  const boost=burning?1:0;
  const drag=(.7+.0017*v*v)*sign(c.v);
  const ramp=c.s>=3483&&c.s<K.GAP[0];
  if(ramp&&!c.ramp)impact(r,c,'ramp');
  c.ramp=ramp?1:0;
  const dive=clamp((c.s-3950)/260,0,1);
  const terminal=42+15.9*(ramp?1:boost)+13.3*dive;
  const power=20*clamp(1-(c.v/terminal)**4,0,1)+3.70+3*dive+(ramp&&!burning?2.7:0);
  const slope=-9.3*q.fy;
  const resistance=max(0,c.v-terminal)*1.87;
  let acc=gas*(power+c.launch*18)-drag+slope+boost*2.72-resistance;
  if(!burning)acc-=clamp(c.v*.33,-1,1)*(1-gas)*3.12;
  if(brake)acc=-brake*(c.v>.04?26:c.v>-8?8:0)-drag+slope;
  if(air){
    acc=(gas-brake)*4.8+boost*4-drag*.54;
    // Rapid hops keep the road's resistance after boost ends. Both
    // thruster directions still change acceleration by 4.8 m/s².
    if(c.chainHop&&!c.flight&&!burning&&c.v>0)
      acc=min(acc,power-drag+slope-resistance+(gas-brake-1)*4.8);
  }
  if(c.v<0&&gas&&!brake)acc+=8;
  c.v=clamp(c.v+acc*STEP,-8,72.22);
  if(!gas&&!brake&&v<.04&&!air)c.v=0;

  // Track-relative lateral acceleration consists of centrifugal loading,
  // a bank reaction and a bounded tyre force with less damping in a drift.
  const slip=abs(c.drift);
  const damping=4.75-1.55*slip;
  const load=r.load(c,q);
  const grip=r.traction(c,q,c.steer,load);
  const force=clamp(grip*c.steer*sign(c.v)-damping*c.lat,-70,70);
  let sideAcc=force-load;
  if(air){
    if(c.flight==='gap')sideAcc=9.8*c.steer-1.5*c.lat;
    else if(c.flight==='drop')sideAcc=11*c.steer-1.75*c.lat-min(5,load*.08);
    else sideAcc=12*c.steer-c.lat*.95-load*.7;
  }
  c.lat=clamp(c.lat+sideAcc*STEP,-18,18);
  c.s+=STEP*c.v/max(.42,q.scale);c.t+=STEP*c.lat;
  c.s=min(5280,c.s);
  c.distance+=v*STEP;
  c.spin=(c.spin+c.v*STEP/TYRE)%(Math.PI*2);

  // A visible rear slip angle is separate from lateral vehicle velocity.
  c.trackSlip=atan2(c.lat,max(10,v));
  const slideYaw=c.drift*(.4+.186*abs(c.steer));
  const heading=c.trackSlip*(1-.53*slip)+c.steer*(.09-.05*slip)+slideYaw;
  let pitchGoal=c.flight?clamp(c.vh*.006,-.12,.12):clamp(acc*.0014,-.032,.036);
  if(c.vh<0&&(c.flight==='drop'||c.flight==='gap')){
    // Flare before contact. Otherwise the front axle can absorb the
    // impact but the overhanging nose hits the deck before the tyres.
    const g=c.flight==='gap'?14:LOWER_PULL;
    const left=2*c.h/(Math.sqrt(c.vh*c.vh+2*g*c.h)-c.vh);
    const u=clamp((left-.065)/.27,0,1);
    pitchGoal*=.115+.885*u*u*(3-2*u);
  }
  // When the rear steps out, steering scrub transfers load between
  // diagonally opposite corners. Unwinding the wheel lets the kart settle.
  const scrub=c.drift*(.004+.017*abs(c.steer));
  const rollGoal=clamp(-force*.00118-scrub,-.041,.041);
  if(c.flight==='out'){
    // Thruster torque and angular damping keep each driver's pose tied
    // to the last turn, steering and jets for the whole slow-motion exit.
    c.yawV+=STEP*(1.14*c.steer+.44*c.jet-.52*c.yawV);
    c.yaw+=STEP*c.yawV;
    c.pitchV+=STEP*(.026*(gas-brake)-1.18*c.pitchV);
    c.rollV+=STEP*(.18*c.steer-1.2*c.rollV-1.54*c.roll);
  }else{
    c.yaw+=(heading-c.yaw)*.051;
    c.pitchV+=STEP*((pitchGoal-c.pitch)*260-25*c.pitchV);
    c.rollV+=STEP*((rollGoal-c.roll)*215-21*c.rollV);
  }
  c.pitch+=c.pitchV*STEP;c.roll+=c.rollV*STEP;
  airborne(r,c);
  if(c.s>=K.FINISH&&!c.finished){
    // Two chassis can cross the timing beam within the same 240 Hz tick.
    // Keep the public tick timestamp and resolve close finishes at the line.
    c.lineFraction=clamp((K.FINISH-c.oldS)/max(1e-9,c.s-c.oldS),0,1);
    c.finished=r.time+STEP;impact(r,c,'finish');
  }
  if(c.fall)return;
  if(c.s< -78)drop(r,c,sign(c.t));
  else if(!c.finished)edges(r,c);
}

// A sideways kart has a significantly wider silhouette than a straight
// one. Project both bumpers on each axle and length axis and keep the
// shallowest overlap. Projected axes are in metres, not path parameters.
const contact={depth:0,nx:0,ny:0};
function overlap(x,y,ux,uy,extent){
  const separation=x*ux+y*uy;
  const penetration=extent-abs(separation);
  if(penetration<=0)return false;
  if(penetration<contact.depth){
    const side=separation<0?-1:1;
    contact.nx=ux*side;contact.ny=uy*side;
    contact.depth=penetration;
  }
  return true;
}
function bump(c,b,ds,dt){
  const a=cos(c.yaw),h=sin(c.yaw),d=cos(b.yaw),k=sin(b.yaw);
  const cosine=abs(a*d+h*k),sine=abs(a*k-h*d);
  const length=.85*(1+cosine)+.60*sine+.18;
  const width=.60*(1+cosine)+.85*sine+.18;
  contact.depth=Infinity;
  return overlap(ds,dt,a,h,length)&&overlap(ds,dt,-h,a,width)
      && overlap(ds,dt,d,k,length)&&overlap(ds,dt,-k,d,width);
}
function collisions(r){
  const cars=r.cars;
  for(const c of cars)c.draft=0;
  for(let i=0;i<cars.length;i++){
    const c=cars[i];if(c.fall||c.finished)continue;
    for(let j=i+1;j<cars.length;j++){
      const b=cars[j];if(b.fall||b.finished||abs(b.h-c.h)>.89)continue;
      const ds=b.s-c.s,dt=b.t-c.t;
      if(abs(ds)>18||abs(dt)>2.4)continue;
      if(abs(ds)>2&&abs(dt)<1.5){
        const tail=ds>0?c:b;
        tail.draft=max(tail.draft,(1-abs(dt)*.47)*min(1,(18-abs(ds))*.1));
      }
      if(abs(ds)>3.2)continue;
      const m=c.contactFrame.scale,n=b.contactFrame.scale;
      if(!bump(c,b,ds*(m+n)*.5,dt))continue;
      const {nx,ny,depth}=contact;
      const pushOut=.501*depth;
      c.s-=nx*pushOut/m;b.s+=nx*pushOut/n;
      c.t-=ny*pushOut;b.t+=ny*pushOut;
      const closing=(c.v-b.v)*nx+(c.lat-b.lat)*ny;
      if(closing<=0)continue;
      const push=closing*.63;
      c.v-=push*nx;c.lat-=push*ny;
      b.v+=push*nx;b.lat+=push*ny;
      if(closing>1.7){
        c.hit=b.hit=clamp(closing*.13,.25,1);
        c.impactSide=-ny;b.impactSide=ny;
        c.impactLong=-nx;b.impactLong=nx;
        impact(r,c,'hit',c.hit);impact(r,b,'hit',b.hit);
        c.rollV-=ny*.44*c.hit;b.rollV+=ny*.44*b.hit;
        if(abs(ds)>1.35&&abs(dt)<1.35)blocked(r,ds>0?c:b,ds>0?b:c);
      }
    }
  }
}

export class Race {
  constructor(){this.reset()}
  contacts(){for(const c of this.cars)suspension(c,this.holes)}
  prime(input,remaining){
    const c=this.cars[0],held=input?.gas>.15;
    if(held&&!c.gasHeld)c.armed=remaining<=.14;
    c.gasHeld=held;
  }
  load(c,q){
    const turn=clamp((abs(q.bank)-.65)/.69,0,1);
    const inversion=1-.9*turn*turn*(3-2*turn);
    const gravity=15.5*q.ry*min(1,abs(c.v)*.2)*inversion;
    return q.bend*c.v*c.v/max(.42,q.scale)+gravity;
  }
  traction(c,q,steer,load=this.load(c,q)){
    // In a slide the rear tyres have broken away. Load on the inside pair
    // now sets the steering limit. Matching the turn steadies the drift,
    // countersteering still has enough bite to catch the kart at the rim.
    const speed=clamp(abs(c.v)*.085,0,1);
    const match=steer*q.bend>0?clamp(abs(q.bend)*475,0,1):0;
    const margin=2.28-1.42*clamp((abs(q.bend)-.007)/.010,0,1);
    const rear=23+match*(min(74,abs(load)+margin)-23);
    return speed*(43+(rear-43)*abs(c.drift))*clamp(.84+.16*c.normalLoad,.68,1.08);
  }
  reset(s=0,v=0,t=0){
    this.impacts?.reset()
    this.tick=this.time=this.remainder=0;
    this.pending=null;
    this.grid=s===0&&v===0;
    this.events=[];this.holes=[];this.strikes=[];this.place=6;
    seekStorm(this,s,v);
    this.cars=gridS.map((d,id)=>{
      const x=s+d;
      const row=x>=K.FORK[0]&&x<K.FORK[1]?forkT:x>=K.GAP[1]&&x<3921?landing:gridT;
      return car(id,x,id?row[id]:t,v);
    });
    this.contacts();
    return this;
  }
  step(dt,input=COLD){
    const phase=max(0,this.remainder);
    this.remainder+=dt;
    this.events.length=0;
    // Even a press shorter than one suspension tick should be heard. Hold
    // discrete edges just until the next step, including a mid-air hop.
    const bot=input===this.cars[0].input;
    if(!bot&&this.remainder<STEP-1e-10){
      if(input.hop)(this.pending??={}).hopPhase??=phase;
      for(const key of ['hop','left','right','reset']){
        if(input[key])(this.pending??={})[key]=true;
      }
    }
    while(this.remainder>=STEP-1e-10){
      const cars=this.cars;
      if(bot&&this.tick>=input.next)drive(this,input.skill);
      for(let i=1;i<cars.length;i++)rival(this,cars[i]);
      const controls=this.pending&&!bot?{...input,...this.pending}:input;
      const hopPhase=this.pending?.hopPhase??phase;
      this.pending=null;
      for(const c of cars)update(this,c,c.id?c.input:controls,c.id||bot?0:hopPhase);
      collisions(this);
      storm(this);
      this.impacts?.tick(this,STEP);
      this.remainder-=STEP;this.time=++this.tick*STEP;
    }
    for(const c of this.cars){
      c.place=1;
      const s=c.fall?c.fallStart:c.s;
      for(const b of this.cars){
        if(c===b)continue;
        const d=b.fall?b.fallStart:b.s;
        if(c.finished){
          if(!b.finished)continue;
          if(b.finished<c.finished||b.finished===c.finished&&
            (b.lineFraction<c.lineFraction||b.lineFraction===c.lineFraction&&b.id<c.id))c.place++;
        }else if(b.finished||d>s||d===s&&b.id<c.id)c.place++;
      }
      suspension(c,this.holes);
    }
    this.place=this.cars[0].place;
    return this;
  }
}
