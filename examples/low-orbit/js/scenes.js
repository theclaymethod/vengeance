// Deterministic staging for look development. The film uses the live pilot.
import {drive} from './pilot.js'
import {shoot} from './contactSheets.js'
import {COUNTDOWN,frame} from './timing.js'
const slate={
  grid:[0,0],menu:[0,0],settings:[0,0],gate:[46,34],reveal:[96,42],
  corner:[196,44,1.9,.84],aurora:[662,46,-1.4,.8],star:[930,45],
  spiral:[1925,50,7.15,1],drop:[1684,47,3,.9,4],meteor:[2224,46],flip:[3182,48,-2],
  gap:[3687,56,-.4,0,18],landing:[3766,57,-1.3],dive:[4351,65,-2],sunrise:[4905,72],
  rider:[34,0],kart:[34,0],glass:[84,0,-4],edge:[93,0,-2],pack:[219,41,0,.35],
  night:[1490,0],limb:[840,0],atlas:[1610,0],storm:[2350,0],pause:[529,43],wide:[218,45],phone:[0,0]
}
export function setScene(name,st,race,K){
  if(shoot(name,st,race))return race.time+race.remainder+COUNTDOWN
  if(['meteor','warning','splinters','entry','impact','crater','crossing','shower','pass','twin'].includes(name)){
    // Every shot replays the actual approach. This keeps each glass body,
    // suspension contact and passing racer in the same simulation.
    race.reset(2052,45)
    const strike={meteor:8,crossing:8,pass:3,shower:3,twin:6}[name]??0
    const when={warning:-.43,entry:-.147,impact:-.004,meteor:.335,splinters:.58,crater:.785,crossing:.499,pass:.499,shower:.127,twin:.012}[name]
    for(let i=0;i<1070;i++){
      race.step(1/60,drive(race,2))
      const shot=race.strikes.find(e=>e.m.index===strike)
      if(shot&&shot.age>=when){
        st.cars=race.cars;st.r=st.cars[0];st.s=st.r.s
        st.mode='play';st.events=[];st.scene=name;st.countdown=0
        return race.time+46.913
      }
    }
  }
  const starAge=({star:.855,overboard:.325,ignition:.589,flare:1.017})[name]
  if(starAge>0){
    // The risk comes from the red driver's late turn-in, including the
    // momentum from the first overtake. Keep the actual approach, Jolt
    // body, other five drivers and camera-relative heading of that moment.
    race.reset()
    race.prime({gas:1},.065)
    const rival=race.cars[1]
    let tick=Math.ceil(COUNTDOWN/frame)*frame-COUNTDOWN
    while(race.time<31&&race.cars[0].s<1090){
      race.step(tick,drive(race,3))
      tick=frame
      if(rival.fall>=starAge){
        st.cars=race.cars;st.r=st.cars[0];st.s=st.r.s
        st.mode='play';st.events=[];st.scene=name;st.countdown=0
        return race.time+race.remainder+COUNTDOWN
      }
    }
  }
  const [s,v,t=0,drift=0,h=0]=slate[name]||[+name||0,43]
  race.reset(s,v,t)
  st.r=race.cars[0];st.cars=race.cars;st.s=s;st.scene=name
  st.mode=({menu:'menu',grid:'grid',settings:'menu',pause:'pause',phone:'menu'})[name]||'play'
  st.countdown=st.mode==='grid'?1:4.4
  const dir=K.at(s).curv>=0?1:-1
  Object.assign(st.r,{place:s>=4900?1:6,drift:dir*drift,yaw:.54*drift*dir,steer:.6*dir*drift,charge:v?.7:0,h,air:h?.6:0,land:name==='landing'?1:0})
  if(name==='spiral')Object.assign(st.r,{yaw:.68,place:3})
  let idx=0
  for(const r of race.cars.slice(1)){
    const i=idx++
    if(v>0){
      const near=name==='pack'||name==='gate'
      const dist=near?[3,5.6,10.6,14,16][i]:[9.5,17,34,56,84][i]
      const off=(name==='flip'?[-5.5,9.4,-.6,-7,11]:name==='landing'?[-4.8,4.6,-1.5,-7,7.8]:[-3.4,3.3,-.6,-5,4.1])[i]
      Object.assign(r,{s:s+dist,t:off,v,place:5-i,yaw:drift*.36*dir,drift:drift*.74*dir,h:h*.76})
      if(name==='spiral'){
        r.s=s+[9.9,15.8,-15,-22,-37][i]
        r.t=[2.9,-1.3,2.2,0,-3.4][i];r.place=[2,1,4,5,6][i];r.yaw=.51
      }
      if(s>=4900){r.s=s-9-i*5;r.place=i+2}
    }
  }
  if(name==='star')Object.assign(race.cars[1],{t:-K.at(s).half-1.4,h:-4.4,fall:1.14,roll:-2.9})
  race.contacts()
  st.events=[]
  return s/45+2.2
}
