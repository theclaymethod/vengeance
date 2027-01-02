// Drivers see the same track as the player and send ordinary controls.
// No path assignment, teleports or speed writes.
import * as K from './track.js';
const {abs,sign,sin,min,max}=Math;
const limit=(v,l)=>max(-l,min(l,v));
const home=[0,-3.7,3.6,-6.9,.2,6.8];
const level=[0,2,1,0,2,1];
const wobble=[0,.2,.5,.35,.25,.64];
const entry=[132,115,165,0,104,147];
const apexExit=[308,318,255,0,292,277];
const secondEntry=[396,379,418,0,366,440];
const leftLane=[-3.4,-2.7,-7.2,-5.4,-9.2,-1.8];
const rightLane=[.1,.8,-.7,.4,-.55,-.1];
export const landing=[-4.2,5.1,-2.3,-8.1,7.3,-5.8];
// Green starts in the central lane through the three turns. Driving the full
// helix along the outside costs nearly 80 metres without gaining charge.
const helixLine=[3.8,5.7,-2.4,-.62,4.8,1.8];
const stormBias=[0,.92,-1.21,1.35,-.64,.47];
const risk=[0,.46,.52,.72,.40,.5];
const clamp=(x,a,b)=>max(a,min(b,x));
const corridor={};

// Slalom gates are derived from the same intact panels as the tyre solver.
// Leave room to approach even when a slower vehicle occupies the next lane.
const gates=[
  [-6.7,-9,-5.65],[-3.2,-8,.1],[2.9,.1,8],[-4.1,-8.6,-2.8],
  [4,2.85,8.8],[.2,-3.2,3.2],[.2,-3.2,3.2],
  [6.7,5.7,8.9],[2.4,-8.8,3.4],[-4.6,-8.6,-2.85]
];
const outerGate=[6.7,5.7,8.8];
const mergeGate=[-6.7,-8.9,1.6];
const leftGate=[-6.7,-8.9,-5.7];
function ease(s,a,b){
  const x=max(0,min(1,(s-a)/(b-a)));
  return x*x*(3-2*x);
}
// Different drivers set up the initial turn on different pieces of glass.
// The red and blue drivers take an early set, yellow cuts in from behind.
function firstLine(s,id){
  switch(id){
    case 1:return -3-1.18*ease(s,0,55)+4.7*ease(s,48,256)-3*ease(s,275,390);
    case 2:return 2.08+2.12*ease(s,20,74)+1.57*ease(s,75,200)-1.85*ease(s,260,324);
    case 3:return -7.45+7.9*ease(s,0,18)-6.55*ease(s,329,400);
    case 4:return -1.4*ease(s,0,62)+4.9*ease(s,65,273)-2.8*ease(s,270,400);
    case 5:return 7.1-1.26*ease(s,42,115)+2.35*ease(s,120,260)-1.73*ease(s,260,390);
  }
}

function traffic(r,c,target,minT,maxT){
  // Anticipate traffic ahead. A side-by-side car owns its lane.
  for(const other of r.cars){
    if(other===c||other.fall)continue;
    const ds=other.s-c.s;
    if(ds<-.4||ds>min(15,4.7+max(0,c.v-other.v)*.62))continue;
    const gap=target-other.t;
    // Entering the left-hander, cross behind the swinging rear wheels.
    const width=1.97+(c.s>380&&c.s<470?.66*abs(other.drift):0);
    if(abs(gap)<width-.02){
      const side=sign(abs(c.t-other.t)>.25?c.t-other.t:gap)||1;
      target=clamp(other.t+width*side,minT,maxT);
    }
  }
  return target;
}

// In the packed first bend there is room on both sides. When a car ahead
// checks our run, lift first and commit to one clear passing lane rather
// than repeatedly accelerating into its bumper.
export function blocked(r,c,other){
  const b=c.brain;
  if(!c.id||c.s>=400||b.liftUntil>r.time)return;
  let best=-Infinity;
  for(const side of [-1,1]){
    const lane=other.t+.22*other.lat+2.48*side;
    const edge=c.contactFrame.half-abs(lane);
    let score=min(2.4,edge)-.56*abs(lane-c.t);
    for(const o of r.cars){
      if(o===c||o===other||o.fall)continue;
      const ds=o.s-c.s+.3*(o.v-c.v);
      if(ds>12||ds< -4)continue;
      score-=max(0,2.7-abs(o.t+.22*o.lat-lane))*max(0,1-abs(ds)*.087);
    }
    if(score>best){best=score;b.side=side}
  }
  // Starting from the lamps, leave a little more time to repass.
  const settingOff=c.v<34;
  b.blocker=other.id;b.liftUntil=r.time+(settingOff?.247:.21);
  b.passUntil=r.time+(settingOff?1.68:1.02);
}

function guide(r,c,p,target,skill,sharp=false){
  c.brain.target=target;
  const desire=limit((target-c.t)*(sharp?3.65:skill===0?1.5:2.1),sharp?9.15:7.9);
  const load=r.load(c,p);
  const slip=abs(c.drift);
  const damping=4.75-1.55*slip;
  const force=load+damping*c.lat+(desire-c.lat)*7;
  return limit(force/max(1,r.traction(c,p,force,load)),1);
}

function burn(r,c,skill){
  const id=c.id,s=c.s;
  const lead=id?c.s-r.cars[0].s:0;
  if(!id&&skill===0)return false;
  if(!id&&skill===3&&s>=4657)return c.charge>.008;
  if(s>=4650)return c.charge>.008&&(id&&id!==4||c.flame||s>=4892-c.charge*219);
  if(s>4250&&lead>-20)return false;
  if(s<400&&id===2)return s>245&&c.charge>(c.flame?.014:.21);
  if(s<400&&id===1)return s>244&&c.charge>(c.flame?.014:.3);
  if(!id&&skill>=2&&s>3010&&s<4250){
    // Close on the leader in the roll. A second, shorter burst after
    // the merge leaves room to pass overhead before the landing.
    if(skill===3&&(s>=3072&&s<3114||s>=3392&&s<3408))return c.charge>.015;
    if(s>4015&&s<(skill===3?4039:4115))return c.charge>.015;
    return c.flight==='gap'&&c.air<(skill===3?.36:.48)&&c.charge>.015;
  }
  // Let the release kick and the rear-axle realignment finish first.
  if(s<(id?312:325)||s>3410&&s<3850)return false;
  // Stay on the inside and bank enough charge to slingshot out of the
  // falling left-hander. Outside attackers may pass on the approach.
  if(!id&&skill>0&&s>555&&s<928)return false;
  if(id===5&&c.brain.attack){
    if(s>1250&&s<1390)return c.charge>(c.flame?.014:.34);
    if(c.brain.cut&&s>=1850&&s<1875)return c.charge>.1;
    if(c.brain.cut&&s>=2950&&s<3230)return c.charge>(c.flame?.014:.20);
  }
  // Defend with the available battery. Yellow protects a gap before a
  // pass. Orange saves the counterattack until the karts are alongside.
  // Separate thresholds keep the throttle steady near the decision point.
  if(id===2&&s>550||id===5&&s>1250){
    if(lead>(id===2?10:3))c.brain.saving=true;
    else if(lead<(id===2?3:1))c.brain.saving=false;
    if(c.brain.saving)return false;
  }
  if(id&&lead>55)return false;
  const threshold=id?clamp(risk[id]+lead*.002,.3,.75):(skill===1?.73:.43);
  return c.charge>(c.flame?.014:threshold);
}

function stormLine(r,c,p,u,skill){
  const s=c.s;
  let index=0;
  while(index<K.METEORS.length&&s>K.METEORS[index].s1+1.4)index++;
  const m=K.METEORS[index];
  if(!m)return false;
  // On the late-cut line take the open left route around the two last
  // right-hand approaches. Blue and orange can fight on the other side.
  const leftRoute=!c.id&&c.brain.cut&&(index===7||index===8);
  const jump=skill>=2&&(index===2||index===8)&&!leftRoute;
  // Leave room for two attacking lines past the first hole.
  const outside=c.id===5&&c.brain.cut&&index===0;
  const [aim,lo,hi]=leftRoute&&index===8?mergeGate:leftRoute?leftGate:outside?outerGate:gates[jump?index-1:index];
  let target=clamp(aim+stormBias[c.id],lo,hi);
  // Close toward the pack as soon as the left tyres clear the broken
  // panels. Leave the inside open for the driver coming off the jump.
  if(leftRoute&&index===8)target+=8.25*ease(s,2622,2643);
  if(c.id===4&&c.brain.cut&&index===0)target+=.85*(1-ease(s,2080,2115));
  if(c.id===4&&c.brain.cut&&index===7)target=clamp(target+1.3,lo,hi);
  // Keep a wide line over the short hop, then turn across the final opening.
  if(c.id===4&&c.brain.cut&&index===8&&s>2650)target=clamp(target+0.202,lo,hi);
  target=traffic(r,c,target,lo,hi);
  const delta=target-c.t;
  const dist=m.s0-s;
  u.steer=guide(r,c,p,target,skill,true);
  u.hop=false;
  if(jump&&dist<5.8&&dist>-.5){u.hop=true;u.steer=0}
  if(abs(delta)>4.7&&dist<54&&dist>12&&abs(c.lat)<6&&c.jetCD===0){
    u.left=delta<0;u.right=delta>0;
  }
  if(abs(delta)>2.8||s>2740)u.boost=false;
  // Green eases off while crossing several lanes to clear a strike.
  if(c.id===3&&dist<56)u.gas=1-0.62*ease(abs(delta),2.8,6);
  return true;
}

function steer(r,c,skill){
  const u=c.input,b=c.brain,s=c.s,id=c.id,v=c.v;
  const p=K.at(s+.11*v,c.t,c.steerFrame);
  const edge=p.half-1.6;
  const turn=limit(p.bend*180,1);
  const curve=abs(turn);
  const player=r.cars[0];
  const lead=s-player.s;
  // If the player is defending the left line near the curtain, orange
  // can charge along the other edge without crossing through traffic.
  if(id===5&&s>720&&b.attack===undefined)b.attack=s<780&&lead<7&&player.t< -1;
  u.gas=1;u.brake=0;u.left=u.right=u.hop=false;
  u.boost=burn(r,c,skill);
  if(c.flight==='out'){
    if(!b.exitSide){
      // Fan out from the nearest finisher while both rear axles clear
      // the last panel. Commit to a side before firing the jets.
      b.exitSide=id?sign(home[id]):1;
      let nearest=7;
      for(const other of r.cars){
        if(other===c||other.fall)continue;
        const gap=abs(other.s-s)+.5*abs(other.t-c.t);
        if(gap<nearest){
          nearest=gap;
          b.exitSide=sign(c.t-other.t)||b.exitSide;
        }
      }
    }
    const side=b.exitSide;
    u.steer=side*(.9-.43*ease(c.air,.58,1.16));
    if(c.air>.42&&c.air<.56){u.left=side<0;u.right=side>0}
    u.boost=false;
    return u;
  }
  let target=turn*(skill<1?.25:skill<2?1.65:3.6);
  if(id)target=home[id]*.54+turn*(id===3?.5:2.42)+sin(s*.029+id)*wobble[id];
  let avoid=true,sharp=false;
  let drift=skill>0&&curve>(c.slide?.24:.43)&&v>20&&s>100;
  if(s<400){
    if(id){
      target=firstLine(s,id)+sin(s*.031+id)*wobble[id]*.4;
      sharp=id===3&&s<74;
    }else if(skill>=2){
      // Open the steering as the outside pair takes the weight, then
      // turn in for a late apex and unwind before the left-hander.
      target=2.9*ease(s,19,129)+.55*ease(s,135,182)-.58*ease(s,177,211)
        +1.38*ease(s,216,271)-.31*ease(s,232,249)+.29*ease(s,249,277)
        -4.45*ease(s,270,393);
      // Yellow is about to light the jets on the inside. Allow for its
      // rear swing and take a shallower line while the two cars overlap.
      const yellow=r.cars[2];
      if(s>224&&s<305&&yellow&&!yellow.fall&&yellow.t>c.t){
        const pressure=1-ease(abs(yellow.s-s),4,22);
        const room=yellow.t+min(.2*yellow.lat,0)-2.7-.51*pressure;
        const overlap=ease(s,224,246)-ease(s,276,305);
        target+=clamp(room-target,-1.46,0)*overlap;
      }
      if(s<105)avoid=false;
    }
    drift=skill>0&&s>=entry[id]&&s<apexExit[id]&&v>20;
  }else if(s<1049){
    if(id===1&&s<505)target=-2.58-1.85*ease(s,420,505);
    if(id===2&&s<485)target=3.9-4.55*ease(s,383,485);
    if(id===5&&s<492)target=2.0-.85*ease(s,404,492);
    if(id===1&&!c.penalties&&s>716){
      // A very late pass on the inside of the curtain. A driver who has
      // already had to recover here will leave more margin next time.
      // Delay the inward push while defending against a close chase.
      const dart=lead>24?881:890;
      if(s<798)target=2+7.3*ease(s,716,874);
      else target=-3.5-5.8*ease(s,798,dart);
        if(s>=825&&s<864&&v>25){u.gas=0;u.brake=.5;u.boost=false}
        if(s>=dart&&s<946){u.left=true;target=-13;avoid=false;sharp=true}
    }
  }else if(s<2031){
    if(!b.lineChosen){
      b.lineChosen=true;
      b.cut=(!id&&skill===3)||id===1&&lead< -52;
    }
    if(id===4&&s<1540&&player.t>5.2&&player.s>1405)b.cut=true;
    if(id===5&&b.attack&&s>=1350&&s<1450&&player.t>6.25&&player.s>1360)b.cut=true;
    const apex=b.cut?7.17:id?helixLine[id]:skill===0?.26:skill===1?1.88:4.1;
    target=apex;
    // Green leaves more room at the inside drop with a clear lead.
    // When chasing, trade that margin for a shorter path up the bank.
    if(id===3&&s>1230&&s<2010)target+=4.2*ease(-lead,17,36)-3.8*ease(lead,17,36);
    if(s<1180)target=turn*(id?2.6:skill*1.52);
    drift=skill>0&&((s<1165&&curve>.27)||s>1232);
    if(id===5&&b.attack&&s>=1180&&s<1370)target=6.8;
    if(b.cut&&s>=1390&&s<1698){
      u.boost=false;avoid=false;
      if(c.t<6.25&&s>=1406&&s<1440&&c.jetCD===0)u.right=true;
      // Stagger takeoffs so the next driver can see both the lip and
      // the landing. Open the steering before firing the right jet.
      const launch=!id?1580:id===4?1550:1528;
      if(s>=launch-38&&s<launch)drift=false;
      if(s>=launch&&s<launch+20){
        u.hop=u.right=true;u.steer=1;b.target=9;return u;
      }
    }
    if(c.flight==='drop'){
      u.steer=limit((7.25-c.t)*.61-c.lat*.12+.63,1);
      u.hop=true;u.boost=false;b.target=7.25;return u;
    }
    if((!id&&skill>=2||b.cut)&&s>=1725){
      avoid=false;
      const lane=id===5?4.6:7.08;
      target=lane-(lane-1.18)*ease(s,1950,2031);
      // Look around the driver's right shoulder before turning left
      // through the first impact. Leave the battery lamps in sight.
      if(id===4&&b.cut&&s>1950)target+=ease(s,1950,2020);
      if(c.t<5.65&&s>=1765&&s<1800&&c.jetCD===0)u.right=true;
    }
  }else if(s<2774&&stormLine(r,c,p,u,skill))return u;
  else if(s<3420){
    if(b.narrow===undefined)b.narrow=id?id===1||id===4:skill>=2;
    if(s>2990&&s<3240&&c.t<4.3)b.narrow=false;
    const narrow=b.narrow;
    const dist=clamp(s+20,3000,3329.999);
    const bounds=K.bounds(dist,narrow?9:-4,corridor);
    const lo=bounds.left+1.3,hi=bounds.right-1.3;
    target=narrow?(lo+hi)*.5+rightLane[id]:clamp(leftLane[id],lo,hi);
    // The blue driver will hug the rim under the inverted city lights.
    // This is a short, dangerous line that charges the exit boost.
    if(id===4&&narrow&&s>3010&&s<3205&&lead<3)target=hi-.04;
    if(!id&&narrow&&s>3080&&s<3260)target=lo+.16;
    // Charge on the inside edge and use a lateral jet to leave it.
    if(!id&&skill===3&&narrow&&s>=3150&&s<3240){
      if(s<3174)target=lo-1.2;
      else{
        target=hi-.14;
        if(s<3177)u.right=true;
      }
    }
    // Orange recharges on the inner lip of the broad ribbon. Open up
    // before the merge, leaving the other two drivers room on the right.
    if(id===5&&b.cut&&!narrow&&s>=2890&&s<3210)target=hi-.05;
    if(id===5&&b.cut&&!narrow&&s>=3210)target=-4.2;
      // Green commits to the left landing line early. Leaving a full
      // passing lane here prevents a three-kart queue at the ramp.
      else if(s>3290){
        const end=ease(s,3290,3410);
        target*=1-end;
        if(id===3)target-=3.3*end;
      }
    else target=traffic(r,c,target,lo,hi);
    // The practice drivers on the broad branch set up for an outside
    // entry and open their steering again before the two routes merge.
    if(!id&&skill<2&&s>=2890&&s<3260){
      if(s<3050)target=clamp(skill===0?.8:-7,lo,hi);
      else if(s<3175)target=clamp(-8.4,lo,hi);
      else target=hi-1.5;
      target=traffic(r,c,target,lo,hi);
    }
    if(!id&&skill===0&&s>=2990&&s<3046)u.boost=c.charge>.05;
    if(s<2840)target=-4.5+(target+4.5)*ease(s,2773,2840);
    if(id===4&&b.cut&&s<2800)target+=2.28*(1-ease(s,2786,2800));
    sharp=true;avoid=false;drift=false;
  }else if(s<3921){
    // Move to the outside of the landing ribbon after crossing above blue.
    const land=id?landing[id]:skill===3?8.8+1.4*ease(s,3655,3800):skill>=2?5.3:-3.5;
    target=land;
    if(s<3582)target=(id?landing[id]*.72:skill===3?-.62:-1.65)*ease(s,3420,3530);
      if(id===3&&s<3530)target-=3.3*(1-ease(s,3420,3530));
    if(id===5&&b.cut&&s<3582)target=-4.2;
    if(c.flight==='gap'){
      u.steer=limit((land-c.t)*.37-.28*c.lat,1);
      b.target=land;return u;
    }
    drift=false;avoid=false;
  }else if(s>4660){
    target=id?home[id]*.45:skill===3?-2.25:.5*sin((s-4660)*.021);
    drift=false;
  }
  if(s>351&&s<451)drift=skill>0&&s>=secondEntry[id]&&v>20;
  if(id&&b.passUntil>r.time){
    const leader=r.cars[b.blocker];
    if(leader&&!leader.fall){
      const lane=leader.t+.14*leader.lat+2.48*b.side;
      const weight=ease(b.passUntil-r.time,0,.26);
      target+=(lane-target)*weight;
      sharp=true;
      if(b.liftUntil>r.time)u.gas=0;
      if(!u.gas||abs(c.t-leader.t)<1.94)u.boost=false;
    }
  }
  // If the pack reaches the curtain together, orange charges on the
  // outer edge and cuts across for the first turn of the spiral.
  if(id===5&&b.attack&&s>720&&s<1240){
    target=p.half-1.3;sharp=true;avoid=false;
  }
  // The least experienced demonstration driver follows the nearest
  // kart to earn charge, pulling out for one pass on the second turn.
  if(!id&&skill===0&&s>400&&s<2031){
    let closest=20;
    for(const other of r.cars){
      if(!other.id||other.fall)continue;
      const d=other.s-s;
      if(d>1&&d<closest&&abs(other.t-c.t)<5.2){
        closest=d;
        target=clamp(other.t+other.lat*.18,-4.3,4.3);
      }
    }
    const passing=s>1640&&c.charge>(c.flame?.08:.42)&&closest<20;
    if(closest<(passing?13:5))target+=3.7*sign(c.t-target||1);
    if(passing&&s<1990)u.boost=true;
  }
  if(avoid)target=traffic(r,c,limit(target,edge),-edge,edge);
  // Look between the two leaders before committing to an inside pass.
  if(id===5&&!b.attack&&s>1160&&s<1230&&lead<0&&lead> -9){
    const blue=r.cars[4];
    if(abs(blue.s-player.s)<4&&blue.t-player.t>1.6&&!blue.fall&&!player.fall)
      target=max(target,player.t+min(1.15,.5*(blue.t-player.t)));
  }
  u.steer=guide(r,c,p,target,skill,sharp);
  u.hop=drift;
  if(!id&&skill===3&&s>=3579&&s<3582)u.hop=true;
  if(drift&&!c.slide&&u.steer*turn<.025)u.steer=.2*sign(turn);
  if(drift&&sign(u.steer)===sign(turn)&&abs(u.steer)<.079)u.steer=.079*sign(turn);
  return u;
}

export function rival(race,c){return steer(race,c,level[c.id])}
// Read controls at a fixed rate even if a capture frame spans several
// input samples. The simulator only asks for another sample if the caller
// supplied this exact object. Human and replay inputs pass through as-is.
export function drive(race,skill=1){
  const c=race.cars[0],u=c.input;
  if(race.tick<u.next&&u.skill===skill)return u;
  u.skill=skill;u.next=race.tick+4;
  return steer(race,c,skill);
}
