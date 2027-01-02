// Non-interactive repeatable study frames. Store the controller and
// suspension states together so a frozen shot can also be stepped forward.
// The cut-outs and the tumbling kart have their own Jolt replays in scenes.
import {Race} from './kart.js'
import {drive} from './pilot.js'
import {COUNTDOWN,STILL,frame,coast,coastAge} from './timing.js'
const targets=new Map(Object.entries({
  launch:16,reveal:76,first:180,curve:480,fold:689,inside:731,climb:1120,
  loop:1455,rim:1534,drop:1876,catch:1908,apex:1900,
  barrel:2920,split:3050,flip:3168,return:3400,ramp:3572,gap:3676,flyover:3714,
  dive:4488,left:4145,duel:4696,beam:4875,sunrise:4904,breakaway:4932,out:4992,result:Infinity
}))
const cache=new Map()
function advance(race,i,after){
  const dt=i===0?Math.ceil(COUNTDOWN/frame)*frame-COUNTDOWN:
      after?coast(after+frame)-coast(after):frame
  race.step(dt,drive(race,3))
  return after?after+frame:race.cars[0].finished?coastAge(race):0
}
function collect(){
  const photo=new Race()
  photo.prime({gas:true},.06)
  const player=photo.cars[0]
  let landing=0,after=0,i=0
  const keep=name=>cache.set(name,{photo:structuredClone(photo),i,after})
  for(;i<5000;i++){
    after=advance(photo,i,after)
    const s=player.s
    for(const [name,distance] of targets){
      if(s>=distance&&!cache.has(name))keep(name)
    }
    if(s>3762&&!landing&&player.land>.6)landing=s
    if(landing&&s>landing+5&&!cache.has('landing'))keep('landing')
    if(after>=STILL){
      if(!cache.has('out'))keep('out')
      keep('result')
      break
    }
  }
}
export function shoot(name,st,race){
  if(!targets.has(name)&&name!=='landing')return false
  if(cache.size===0)collect()
  if(!cache.has(name))return false
  race.reset()
  const snap=cache.get(name)
  if(snap.photo.cars[0].s>4914){
    // Recreate glass trajectories by stepping the same physical bodies
    // through the instant the very first wheel touches the exit facet.
    const beam=cache.get('beam')
    Object.assign(race,structuredClone(beam.photo))
    let after=0
    for(let i=beam.i+1;i<=snap.i;i++)after=advance(race,i,after)
  }else Object.assign(race,structuredClone(snap.photo))
  st.after=snap.after
  st.cars=race.cars
  st.r=race.cars[0]
  st.s=st.r.s
  st.countdown=0
  st.scene=name
  st.mode=name==='result'?'end':'play'
  st.events=[]
  return true
}
