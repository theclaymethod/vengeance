// Luminous metal and hot silicaceous fragments. A filament is a tiny physical
// head with a cooling trail, extruded in projected space to survive at distance.
const vs=`
attribute vec3 aStart,aEnd;
attribute vec3 aTint;
attribute vec2 aPower;
uniform vec2 screenSize;
varying vec2 filament;
varying vec3 flux;
varying float pixels;
void main(){
  vec4 start=projectionMatrix*viewMatrix*vec4(aStart,1.);
  vec4 end=projectionMatrix*viewMatrix*vec4(aEnd,1.);
  if(min(start.w,end.w)<.16){
    gl_Position=vec4(4.,4.,-1.,1.);
    filament=vec2(0.);flux=vec3(0.);pixels=0.;
    return;
  }
  vec2 delta=(end.xy/end.w-start.xy/start.w)*screenSize*.5;
  float l=max(.002,length(delta));
  vec2 f=delta/l;
  float radius=max(.45,min(1.72,screenSize.y*aPower.y/end.w));
  float padding=radius*5.;
  vec4 clip=mix(start,end,position.x);
  vec2 pixelOffset=f*mix(-padding,padding,position.x)+vec2(-f.y,f.x)*position.y*padding;
  clip.xy+=2.*clip.w*pixelOffset/screenSize;
  filament=vec2(mix(-padding,l+padding,position.x),position.y*padding)/radius;
  pixels=l/radius;
  flux=aTint*aPower.x*clamp(18./max(1.,end.w),.15,1.);
  gl_Position=clip;
}`
const fs=`
varying vec2 filament;
varying vec3 flux;
varying float pixels;
void main(){
  vec2 p=filament;
  float t=clamp(p.x/max(.001,pixels),0.,1.);
  p.x-=t*pixels;
  float r=dot(p,p);
  vec3 emission=flux*(exp(-1.60*r)*(.034+1.3*t*t)+.063*exp(-.167*r)*(.22+.78*t));
  gl_FragColor=vec4(emission,1.);
}`
const maxParts=1900
const {min,max,abs,sign,sqrt}=Math
export async function build({T,K,U,mods}){
  const geometry=new T.InstancedBufferGeometry()
  geometry.setIndex([0,1,2,0,2,3])
  geometry.setAttribute('position',new T.Float32BufferAttribute([0,-1,0, 1,-1,0, 1,1,0, 0,1,0],3))
  function attr(name,components){
    const a=new T.InstancedBufferAttribute(new Float32Array(maxParts*2*components),components)
    a.setUsage(T.DynamicDrawUsage)
    geometry.setAttribute(name,a)
    return a
  }
  const start=attr('aStart',3),end=attr('aEnd',3),colour=attr('aTint',3),power=attr('aPower',2)
  const material=new T.ShaderMaterial({uniforms:{screenSize:U.screenSize},vertexShader:vs,fragmentShader:fs,
    transparent:true,depthWrite:false,depthTest:true,blending:T.AdditiveBlending,side:T.DoubleSide,forceSinglePass:true})
  const root=new T.Mesh(geometry,material)
  root.frustumCulled=false;root.name='Tungsten';root.renderOrder=10
  const pool=Array.from({length:maxParts},()=>({s:0,t:0,h:0,ds:0,dt:0,dh:0,age:0,life:0,heat:0,
    size:0,stretch:0,blue:0,bounces:0,slot:-1}))
  // Irradiance centroids of the newest filings, one per tyre. The
  // highlights move with the real fragments, including intermittent slip.
  const lights=Array.from({length:6},()=>[new T.Vector4(0,0,0,0),new T.Vector4(0,0,0,0)])
  // Small hot filings go ballistic with the rigid fragments at the end of
  // the launch rail. Reference the exit velocity at the contact, never the
  // later angle or position of a moving kart.
  const jets=[]
  let gleamSeed=244981
  const pulse=()=>{gleamSeed=(Math.imul(gleamSeed,1664525)+1013904223)>>>0;return gleamSeed/4294967296}
  for(let j=0;j<288;j++){
    const side=j%2?1:-1
    const drag=pulse()
    jets.push({side,x:side*(.46+.31*pulse()),across:side*(.85+pulse()*10.31),
      launch:.945+.155*pulse(),up:8.13+9.*pulse(),edge:.014*pulse(),hot:.29+3.1*pulse()**2,
      trail:.00051+.0021*drag*drag,width:.0037+pulse()*.0108,ice:pulse()**3*.82})
  }
  const marker=K.at(K.FINISH+14)
  function flight(st,n){
    const q=marker
    for(const car of st.cars){
      if(car.flight!=='out')continue
      const exit=mods.shards?.sim?.exits?.[car.id]
      if(!exit)continue
      const limit=(car.id?66:288)*(st.q==='lowest'?.5:1)
      for(let i=0;i<limit;i++){
        const j=jets[i]
        const age=car.air-j.edge
        if(age<.0)continue
        const v=exit.v*j.launch,b=exit.lat+j.across
        const s=v*age,x=exit.t+j.x+b*age,h=j.up*age+.018
        const px=q.x+q.fx*s+q.rx*x+q.ux*h
        const py=q.y+q.fy*s+q.ry*x+q.uy*h-4.905*age*age
        const pz=q.z+q.fz*s+q.rz*x+q.uz*h
        const fire=age<.28?0:Math.min(1,(age-.28)*1.37)
        const filings=fire*Math.max(0,j.hot-1.57)
        const r=j.trail*(1+.85*filings)
        end.setXYZ(n,px,py,pz)
        start.setXYZ(n,px-r*(q.fx*v+q.rx*b+q.ux*j.up),
          py-r*(q.fy*v+q.ry*b+q.uy*j.up-9.81*age),
          pz-r*(q.fz*v+q.rz*b+q.uz*j.up))
        const f=j.ice
        colour.setXYZ(n,1-.62*f,.49+.42*f,.089+f)
        power.setXY(n,j.hot*Math.exp(-age*.25)*(1+.7*filings),j.width*(1+.32*filings))
        n++
      }
    }
    return n
  }
  let cursor=0,seed=0,initial=true
  const carry=new Float32Array(6),previous=Array.from({length:6},()=>new Float64Array(8))
  const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  function fragment(s,t,forward,side,up,heat,blue,age=0,slot=-1,rise=0){
    const f=pool[cursor]
    cursor=(cursor+1)%maxParts
    f.s=s;f.t=t;f.h=.023+rand()*.023+rise
    f.ds=forward;f.dt=side;f.dh=up;f.age=0
    f.life=.055+rand()**2*.32;f.stretch=.0012+.012*rand()**2
    f.heat=heat*(.39+2.36*rand()**2);f.size=.0016+.0041*rand()
    f.blue=blue;f.bounces=0;f.slot=slot
    advance(f,age)
  }
  function advance(f,dt){
    f.s+=f.ds*dt;f.t+=f.dt*dt
    f.h+=f.dh*dt-11*dt*dt
    f.dh-=22*dt
    f.age+=dt
    if(f.h<.018&&K.supports(f.s,f.t,holes)){
      f.h=.018+(.018-f.h)*.43;f.dh=-f.dh*.46
      f.ds*=.72;f.dt*=.87;f.heat*=.67
      if(++f.bounces>2)f.life=0
    }
  }
  const rail={}
  function scrape(event,st){
    // A hard hit kicks the two wheels into the air, leaving no tread
    // contact to emit from. Emit shaving off the rail itself at impact.
    const {s,t,id,power}=event
    const car=st.cars[id],v=car.v
    if(abs(s-st.s)>125||abs(v)<3)return
    const {left,right}=K.bounds(s,t,rail)
    const sign=t-left<right-t?-1:1,lip=sign<0?left:right
    const strength=power*min(1,abs(v)/21)
    const count=(st.q==='lowest'?59:136)*strength
    for(let i=0;i<count;i++){
      const recoil=rand()**1.5,ice=rand()**4
      fragment(s+(rand()-.5)*1.07,lip-.023*sign,
        (.11+.74*recoil)*v,sign*(rand()-.63)*(7+8*strength),(.46+rand()**2*9.45)*strength,
        5.6+6.3*strength,.13+.71*ice,rand()*.019,id*2+(sign>0?1:0),.082)
    }
  }
  function rub(a,b,st){
    if(!b||b.type!=='hit'||abs(a.s-st.s)>72)return
    const first=st.cars[a.id],second=st.cars[b.id]
    const s=(a.s+b.s)*.5,t=(a.t+b.t)*.5
    const rise=.124+max(first.h,second.h),speed=.5*(first.v+second.v)
    const force=a.power
    const previous=seed
    seed=(a.at*71063+101+53*a.id+17*b.id)>>>0
    // One short spray from the pair of touching side rails. Most of
    // the filings tumble back between the wheels, with a cold bright spark
    // at the instant of the impact. Use the event pair only once.
    const count=(st.q==='lowest'?26:52)*(.43+.77*force)
    for(let i=0;i<count;i++){
      const lateral=(rand()-.5)*(1.34+7.04*force)
      const ds=speed*(.27+rand()*.66)
      const dh=(rand()-.27)*(4.1+force*5.73)
      const side=i%2?first:second
      const index=side.id*2+(side.t<t?1:0)
      fragment(s,t,ds,lateral,dh,4.33+force*3.77,.08+.68*rand()**3,
        rand()*.011,index,rise+.055*rand())
    }
    seed=previous
  }
  function emit(car,dt,st,first){
    const {id,patches,v,drift,launch,edge,land}=car
    const before=previous[id]
    if(car.recovery&&st.events.some(e=>e.id===id&&e.type==='respawn'))before.set(patches)
    const grounded=!car.fall&&car.h<.10&&abs(car.s-st.s)<130
    const both=grounded?max(abs(drift)*min(1,v*.065),.87*launch,land*(.88+2.48*(1-land)**3)):0
    const torque=grounded?max(both,edge*1.24):0
    if(torque>.15){
      // A slide or landing loads both tyres. A kerb scrape throws the
      // extra filings only from the wheel brushing the local strip.
      let split=.5,near=4
      if(edge>.15){
        const {left,right}=K.bounds(car.s,car.t,rail)
        near=car.t-left<right-car.t?4:6
        split=both>.15?.5*both/torque:0
      }
      const intensity=torque*(id?340:1040)*(st.q==='lowest'?.39:1)
      const interval=first?.18:dt
      carry[id]+=intensity*interval
      let n=Math.floor(carry[id]);carry[id]-=n
      while(n-->0){
        const j=rand()>split?near:10-near
        if(car.touchMask!==undefined&&!first&&!(car.touchMask&(1<<(j/2))))continue
        const delay=rand()*interval
        const alpha=delay/interval
        const s=patches[j]-(first?v*delay:alpha*(patches[j]-before[j]))
        const t=patches[j+1]-(first?0:alpha*(patches[j+1]-before[j+1]))
        const rub=j===near?edge:0
        const kick=1+land*.78+rub*.68
        const dir=j===4?-1:1
        const side=(dir*(rand()*11.2+1.25)-drift*4.7-dir*rub*10.6+rand()*3.-1.5)*kick
        const velocity=(2+rand()*16)*kick
        const up=(.6+rand()**2*(6.4+3.1*rub))*kick
        const slip=abs(drift)
        fragment(s,t+dir*.074,velocity,side,up,2.7+slip*2.5+rub*2.16,launch>.2||land>.2?.7:0,delay,id*2+(j===4?0:1))
      }
    }
    before.set(patches)
  }
  let holes
  const p={},b={},shade={}
  // Mirror each head about its local tangent, intersect the view ray with
  // the actual curved deck, then place that image just over the surface.
  // Cars and kerbs still occlude the reflection. No floating echoes over holes.
  function echo(write,i,frame,s,t,y,eye){
    const dx=eye.x-frame.x,dy=eye.y-frame.y,dz=eye.z-frame.z
    const height=dx*frame.ux+dy*frame.uy+dz*frame.uz
    if(height<.02)return false
    const a=y/(height+y)
    const x=t+a*(dx*frame.rx+dy*frame.ry+dz*frame.rz)
    const z=s+a*(dx*frame.fx+dy*frame.fy+dz*frame.fz)/frame.scale
    if(!K.supports(z,x,holes))return false
    K.at(z,x,shade)
    write.setXYZ(i,shade.x+.009*shade.ux,shade.y+.009*shade.uy,shade.z+.009*shade.uz)
    return true
  }
  function draw(low,eye,st){
    let n=st.s>K.FINISH-110?flight(st,0):0
    for(const row of lights)for(const l of row)l.set(0,0,0,0)
    for(const f of pool){
      if(f.age>=f.life||f.h<.0||n>=maxParts*2-1)continue
      const cool=1-f.age/f.life
      const l=f.stretch*(.4+.6*cool)
      K.at(f.s,f.t,p);K.at(f.s-f.ds*l,f.t-f.dt*l,b)
      const y=max(.014,f.h-f.dh*l)
      end.setXYZ(n,p.x+p.ux*f.h,p.y+p.uy*f.h,p.z+p.uz*f.h)
      if(f.slot>=0&&f.age<.032){
        const l=lights[f.slot>>1][f.slot&1]
        const w=(1-f.age/.032)**3*cool*f.heat
        l.x+=w*(p.x+p.ux*f.h);l.y+=w*(p.y+p.uy*f.h);l.z+=w*(p.z+p.uz*f.h);l.w+=w
      }
      start.setXYZ(n,b.x+b.ux*y,b.y+b.uy*y,b.z+b.uz*y)
      const ice=f.blue
      const r=1-ice*.48,g=.032+.28*cool+.45*ice,blue=.002+.074*cool**3+ice
      const intensity=cool**1.65*f.heat
      colour.setXYZ(n,r,g,blue)
      power.setXY(n,intensity,f.size)
      n++
      if(!low&&intensity>.44&&f.h<.44&&
        echo(end,n,p,f.s,f.t,f.h,eye)&&echo(start,n,b,f.s-f.ds*l,f.t-f.dt*l,y,eye)){
        colour.setXYZ(n,r,g,blue)
        power.setXY(n,intensity*(.13-.18*f.h),f.size*.87)
        n++
      }
    }
    for(let i=0;i<lights.length;i++)for(const l of lights[i]){
      const mass=l.w
      if(mass<=.00001)continue
      l.multiplyScalar(1/mass)
      l.w=1-Math.exp(-mass*(i?.11:.043)*(low?2.54:1))
    }
    geometry.instanceCount=n
    root.visible=n>0
    if(n)for(const a of [start,end,colour,power]){
      a.clearUpdateRanges();a.addUpdateRange(0,n*a.itemSize);a.needsUpdate=true
    }
  }
  function reset(){
    cursor=0;seed=50851;initial=true;carry.fill(0)
    for(const f of pool)f.life=0
  }
  reset()
  function update(t,dt,st){
    if(!dt&&!initial)return
    holes=st.race?.holes
    for(const f of pool)if(f.age<f.life)advance(f,dt)
    if(dt>0)for(let i=0;i<st.events.length;i++){
      const e=st.events[i]
      if(e.type==='edge')scrape(e,st)
      if(e.type==='hit')rub(e,st.events[++i],st)
    }
    for(const car of st.cars)emit(car,dt,st,initial)
    draw(st.q==='lowest',st.cam,st)
    initial=false
  }
  return {root,update,reset,fragment,lights}
}
