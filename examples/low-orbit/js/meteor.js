import {smooth} from './core.js'
import {path} from './meteorPath.js'
import {bodies} from './meteorBody.js'
import {plasma} from './meteorPlasma.js'
import {shower} from './meteorBurst.js'
export function build({T,K,U,mods}){
  const root=new T.Group(),hot=bodies(T,U),wake=plasma(T,U)
  const entries=K.METEORS.map(m=>path(T,K,m)),burst=shower(T,U)
  const overGlass=new T.Group(),sources=U.strikeLight.value
  const p=new T.Vector3(),v=new T.Vector3()
  root.name='Perseids'
  root.add(hot.root)
  overGlass.add(wake.root,burst.root)
  function update(time,dt,st){
    let n=0,b=0,s=0
    sources[0].w=sources[1].w=0
    const warm=st.scene==='gate'&&dt>0
    for(const {m,age} of st.race.strikes){
      const orbit=entries[m.index]
      if(age>=-.024&&age<.7)burst.put(b++,orbit,age)
      if(age>.56)continue
      orbit.at(age,p)
      v.copy(orbit.v).addScaledVector(orbit.gravity,age)
      const scale=smooth(-1.2,-1.07,age)*(1-smooth(.21,.56,age))
      const r=m.r*scale
      if(s<2){
        const flare=age<0?smooth(-.052,.009,age):Math.exp(-11*age)
        const light=sources[s++]
        const energy=(103+850*flare)*scale*(.36+.64*m.r)
        if(age<0)light.set(p.x,p.y,p.z,energy)
        else{
          const point=orbit.pivot,normal=orbit.up
          light.set(point.x+normal.x*.86,point.y+normal.y*.86,point.z+normal.z*.86,energy*Math.exp(-3.4*age))
        }
      }
      wake.put(n,p,v,r,age,orbit.gravity)
      // Windward crust breaks apart as it crosses the broken deck.
      // The wake keeps the incident radius. Only the core loses mass.
      const remnant=1-.81*smooth(.13,.39,age)
      const crust=Math.exp(-19.4*Math.max(0,age-.036))
      hot.put(n,p,v.normalize(),r*remnant,age,m.index,scale*crust)
      n++
    }
    if(!n&&warm){
      p.set(0,0,25);v.set(1,-1,1)
      hot.put(0,p,v,.2,-1,0,1)
      wake.put(0,p,v,.2,-1,entries[0].gravity)
      burst.put(b++,entries[0],.058)
      n++
    }
    // The incandescent underbody can light the nearest glass and driver.
    // Reserve both light slots for meteor impacts when they overlap.
    const pilot=mods?.fallStar?.source
    if(s<2&&pilot?.w>0)sources[s].copy(pilot)
    hot.draw(n);wake.draw(n);burst.draw(b)
    overGlass.visible=!!(n+b)
    root.visible=!!n
  }
  return {root,overGlass,update,entries}
}
