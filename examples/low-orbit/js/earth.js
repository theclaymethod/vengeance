import {field,galaxyPass} from './space.js'
import {weatherPass,makeFront,discharge} from './earthWeather.js'
import {seaPass} from './earthSea.js'
import {dawnPass} from './sunrise.js'
import {terrainPass} from './earthGround.js'
import {charts} from './earthMaps.js'
import {streamCharts} from './earthStream.js'
// Directions are computed from the active camera so the visor sees the
// same horizon as the chase camera. Distances in this pass are kilometres.
const vertexShader=`
varying vec3 ray;
void main(){
  ray = vec3(position.x/projectionMatrix[0][0],position.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
  gl_Position=vec4(position.xy,1.,1.);
}`
const fragmentShader=`
uniform float time;
uniform vec3 moonDir;
uniform vec3 orbitUp,groundMoon;
uniform mat3 orbital;
uniform vec3 galactic,heart;
uniform float starsVisible;
uniform sampler2D galaxy;
uniform vec4 subpoint;
uniform vec2 heading;
uniform sampler2D regional,regionalLo,coast,italia,north,south,weather,columns;
uniform vec4 chartGain;
varying vec3 ray;
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);
}
float cloud(vec2 p){
  mat2 m=mat2(1.6,1.2,-1.2,1.6);
  return noise(p)*.50+noise(m*p)*.26+noise(m*m*p)*.14+noise(m*m*m*p)*.1;
}
float sq(float x){return x*x;}
vec2 geodetic(vec3 p){
  vec2 v=vec2(p.x,-p.z);
  vec2 eastNorth=vec2(dot(v,heading),dot(v,vec2(-heading.y,heading.x)));
  float a=p.y+6791.;
  float lat=asin(clamp((a*subpoint.z+eastNorth.y*subpoint.w)/6371.,-1.,1.));
  float lon=atan(eastNorth.x,a*subpoint.w-eastNorth.y*subpoint.z);
  return vec2(subpoint.x+degrees(lon),degrees(lat));
}
// Optical footprint of a lit street, its neighbourhood and the surrounding
// layer of air. An explicit gradient keeps the local charts seamless at sea.
vec3 chart(sampler2D tile,vec2 uv,vec2 dx,vec2 dy){
  return vec3(textureGrad(tile,uv,dx,dy).r,
              textureGrad(tile,uv,dx*4.59,dy*4.59).r,
              textureGrad(tile,uv,dx*19.7,dy*19.7).r);
}
float windowAt(vec2 uv){
  vec2 a=abs(uv-.5);return 1.-smoothstep(.37,.498,max(a.x,a.y));
}
vec3 settlement(vec2 ll,float dist,out float land){
  vec2 regionalUV=(ll-vec2(18.,48.))/64.+.5;
  vec2 localUV=(ll-vec2(14.,42.))/16.+.5;
  vec2 northUV=(ll-vec2(12.,56.9))/16.+.5;
  vec2 southUV=(ll-vec2(28.,33.))/16.+.5;
  vec2 dx=dFdx(localUV),dy=dFdy(localUV);
  vec3 k=vec3(windowAt(localUV),windowAt(northUV),windowAt(southUV))*chartGain.xyz;
  float fade=1.-smoothstep(.465,.50,max(abs(regionalUV.x-.5),abs(regionalUV.y-.5)));
  land=texture2D(coast,regionalUV).x*fade;
  vec3 radiance=vec3(texture2D(regional,regionalUV).r,
                     texture2D(regional,regionalUV,1.75).r,
                     texture2D(regional,regionalUV,3.5).r);
  if(chartGain.w<1.){
    vec3 low=vec3(texture2D(regionalLo,regionalUV).r,
                  texture2D(regionalLo,regionalUV,1.75).r,
                  texture2D(regionalLo,regionalUV,3.5).r);
    radiance=mix(low,radiance,chartGain.w);
  }
  if(k.y>0.)radiance=mix(radiance,chart(north,northUV,dx,dy),k.y);
  if(k.z>0.)radiance=mix(radiance,chart(south,southUV,dx,dy),k.z);
  if(k.x>0.)radiance=mix(radiance,chart(italia,localUV,dx,dy),k.x);
  float m=radiance.r,l=radiance.g,h=radiance.b;
  float seed=noise(ll*57.);
  float district=noise(ll*8.5);
  float shimmer=.96+.04*sin(seed*73.+time*.92);
  // Each community has a dominant generation of lighting. Sodium streets,
  // mercury yards and white floodlights can share a single interchange.
  float borough=noise(mat2(1.57,2.66,-2.3,1.4)*ll);
  vec3 flame=mix(vec3(1.,.187,.031),vec3(1.,.605,.243),district);
  vec3 halide=mix(vec3(.321,.806,1.),vec3(.47,1.,.768),borough);
  float neighbourhood=noise(mat2(125.,-70.,69.,134.)*ll);
  float white=smoothstep(.553,.702,seed*.317+borough*.39+neighbourhood*.293);
  vec3 gas=mix(flame,halide,white);
  gas=mix(gas,vec3(1.,.844,.733),smoothstep(.43,.94,m)*.39);
  vec3 lights=gas*m*m*(3.36+seed*3.39)*shimmer;
  lights+=mix(vec3(1.,.367,.103),gas,.63)*(.59*l*l+.33*h*h+.043*h);
  return lights*fade*mix(1.,.4,smoothstep(1200.,2250.,dist));
}
${seaPass}
${weatherPass}
${terrainPass}
${dawnPass}
void main(){
  vec3 d=orbital*normalize(ray);
  // The stars keep their inertial direction while the planet tilts over
  // the storm. Evaluate both sides of the airglow in the planetary frame.
  vec2 radial=d.xz;
  float q=-6791.*d.y;
  float tangent=sqrt(max(0.,6791.*6791.-q*q))-6371.;
  float disc=q*q-420.*13162.;
  vec3 c=vec3(.00019,.00028,.00049);
  if(disc>0.&&q>0.){
    float t=q-sqrt(disc);
    vec3 loc=d*t;
    vec2 ll=geodetic(loc);
    float land;
    vec3 emission=settlement(ll,t,land);
    vec2 xy=ll*vec2(78.,111.)+vec2(220.,.15*time);
    float coverage=texture2D(weather,xy*.00097).x;
    vec3 N=normalize(loc+vec3(0.,6791.,0.));
    vec3 sea=seaAt(xy,N,d,groundMoon,coverage);
    vec3 ground=groundAt(ll,N,d,coverage,emission);
    c=composite(ll,N,d,t,mix(sea,ground,land),emission);
  }else{
    d=normalize(ray);
    ${galaxyPass}
    float moon=length(d-moonDir);
    float aa=max(.00008,fwidth(moon)*.51);
    float phase=1.-smoothstep(.00456-aa,.00456+aa,moon);
    if(phase>.0){
      vec3 right=normalize(cross(moonDir,vec3(0.,1.,0.)));
      vec2 xy=vec2(dot(d,right),dot(d,cross(right,moonDir)))/.00456;
      float dent=noise(xy*5.)-.5;
      float mare=exp(-9.*dot(xy+vec2(.38,-.22),xy+vec2(.38,-.22)))+
                 exp(-25.*dot(xy-vec2(.42,.13),xy-vec2(.42,.13)))+
                 exp(-27.*dot(xy-vec2(.13,.46),xy-vec2(.13,.46)));
      float albedo=clamp(.94+.4*dent-.7*mare,.19,1.);
      c+=vec3(1.,.98,.91)*phase*(.7+2.7*albedo);
    }
    c+=vec3(.76,.84,1.)*(.047/(1.+sq(moon*58.))+.31/(1.+sq(moon*184.)));
  }
  if(q>0.&&tangent<384.){
    vec2 coord=normalize(radial);
    float x=noise(coord*6.3+time*.008);
    float y=noise(coord*19.4-time*.011);
    float ripple=noise(coord*74.+time*.016);
    float delta=(y-.5)*3.+(ripple-.5)*1.52+5.*(x-.5);
    float lower=(tangent+384.)/768.;
    vec3 group=texture2D(columns,vec2(lower-delta/768.,.25)).rgb;
    group*=group*smoothstep(-384.,-110.,tangent);
    group.xy*=.1+.9*pow(group.xy,vec2(1.84));
    float pressure=sq(texture2D(columns,vec2(lower,.75)).r);
    c+=vec3(.049,.152,.059)*group.x*(.26+1.22*x+.21*y+.11*ripple);
    c+=vec3(.065,.034,.008)*group.y*(1.49-.62*x-.24*ripple);
    c+=vec3(.00078,.00018,.00006)*group.z*(.61+.53*y);
    c+=vec3(.004,.010,.022)*sq(pressure)*smoothstep(-321.,-41.,tangent);
    c+=vec3(.0048,.0092,.016)*exp(-sq((tangent-4.)/9.));
  }
  if(twilight.x>0.)c=sunlitLimb(d,q>0.?tangent:420.,c);
  gl_FragColor=vec4(c,1.);
}`
export async function build({T,U,R,K,compileSky}){
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
  const uniforms={}
  const root=new T.Mesh(geo,new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,depthTest:false,depthWrite:false}))
  compileSky?.(root)
  const loader=new T.TextureLoader()
  const starsReady=field(T,U)
  const table=loader.loadAsync(new URL('../assets/air.png',import.meta.url).href)
  const options=new URLSearchParams(location.search)
  const light=options.has('stream')?options.get('stream')==='1':
    !options.has('man')&&!options.has('film')&&!options.has('scene')
  const names=light?['ground-small','coast',null,'weather','divides']:
    ['ground','coast','apennines','weather','divides','north','south']
  const maps=charts(T,R)
  const loaded=await Promise.all(names.map(name=>name&&maps.load(name))).finally(()=>{if(!light)maps.close()})
  const [regional,coast,,weather,divides]=loaded
  const extra=index=>loaded[index]||{value:regional.value}
  const italia=extra(2),north=extra(5),south=extra(6),regionalLo=extra(0)
  const chartGain={value:new T.Vector4().setScalar(light?0:1)}
  weather.value.wrapS=weather.value.wrapT=T.RepeatWrapping
  weather.value.anisotropy=1
  const columns={value:await table}
  columns.value.generateMipmaps=false;columns.value.minFilter=T.LinearFilter
  columns.value.flipY=false
  const subpoint={value:new T.Vector4()},heading={value:new T.Vector2()}
  const electrical=discharge(T),detailMode={value:1}
  const firmament=await starsReady
  const front=makeFront(T,R,weather,geo)
  Object.assign(uniforms,{...U,...firmament.uniforms,regional,regionalLo:{value:regionalLo.value},chartGain,coast,italia,north,south,weather,front,subpoint,heading,...electrical.uniforms,detailMode,columns,divides})
  const incline=options.has('incline')?Number(options.get('incline')):undefined
  const vertical={}
  const orbital=new T.Matrix3(),rotation=new T.Matrix4(),axis=new T.Vector3()
  const groundMoon=new T.Vector3(),dischargeDir=new T.Vector3()
  uniforms.orbital={value:orbital};uniforms.groundMoon={value:groundMoon}
  const stream=light?streamCharts(T,R,maps,uniforms,options.has('man')):null
  let detailed=true
  root.onBeforeRender=r=>{detailMode.value=detailed&&r.getRenderTarget()?.height>240?1:0}
  root.add(firmament.stars)
  root.frustumCulled=false
  root.renderOrder=-10000
  const path=[
    [-60,12,64,160],[420,10,60,159],[930,10,51,143],[1250,16.5,36.9,169],
    [1374,16.17,35.17,172],[1590,20.79,35.33,158.07],[1750,20.79,35.33,158.07],
    [1900,18.29,34.7,164.5],[2610,18.9,38.3,122],[3166,25.79,43.93,155],[3590,28.6,36.2,177],
    [3880,30.1,35.5,195],[4900,31.4,29.2,130],[5300,32,28,129]
  ]
  let previous=0,offset=0,turnOffset=0,geoOffset=0
  function reset(){previous=0;offset=0;turnOffset=0;geoOffset=0}
  function slope(a,b,x){
    const t=Math.max(0,Math.min(1,(x-a)/(b-a)))
    return t*t*(3-2*t)
  }
  function look(s){
    return slope(1862,1909,s)*(1-slope(1971,2131,s))
  }
  function sweep(s){
    // Continue to follow the turn through touchdown. The angular velocity
    // eases out before the course climbs away from the Mediterranean.
    const w=Math.max(0,s-1910)
    const x=w<=56?w:56+26*Math.tanh((w-56)/26)
    // The first pass frames Sicily between the lower two turns.
    const entry=26*slope(1195,1313,s)-49*slope(1313,1415,s)+23*slope(1415,1555,s)
    const depart=43.41*slope(1959,2021,s)*(1-slope(2021,2187,s))
    return entry+9.1*look(s)-1.26*x*x/(x+35)*(1-slope(1990,2185,s))-depart
  }
  function winding(s){
    const t=Math.max(0,Math.min(1,(s-1250)/84,(2050-s)/86))
    // Let the heel clear the right edge before matching the exit turn.
    // The two ramps meet at zero angular velocity and overlap the landing.
    const exit=Math.max(0,Math.min(1,(s-1877)/59,(2085-s)/137))
    return -23*t*t*(3-2*t)*Math.sin(2*Math.PI*(s-1900)/K.PERIOD)-23*exit*exit*(3-2*exit)+sweep(s)
  }
  function update(time,dt,st){
    stream?.update()
    firmament.update(time,dt,st)
    detailed=st.q==='high'||st.q==='medium'
    // The offsets below have already decayed for the next moving frame.
    // Keep the actual last exposure, including its active storm strokes.
    if(st.repaint)return
    if(!dt){
      // A staged photograph can begin in mid-air with the spatial change
      // of branch already made. Resume the offset of the numbered turn.
      offset=st.r.flight==='drop'?-K.PERIOD*Math.exp(-1.12*Math.max(0,st.r.air-1/40)):0
      turnOffset=geoOffset=0
    }
    else if(previous>0&&(Math.abs(st.s-previous)>85||st.s-previous<-2&&st.r.recovery>0)){
      // The local pose stays continuous when a jump lands on another
      // turn of the helix. Compensate the route coordinate discontinuity.
      const travel=Math.max(0,st.r.v)*dt
      offset+=previous+travel-st.s
      turnOffset+=winding(previous+travel)-winding(st.s)
      geoOffset+=look(previous+travel)-look(st.s)
    }
    previous=st.s
    const s=st.s+offset
    offset*=Math.exp(-1.12*dt)
    let i=1
    while(i+1<path.length&&s>path[i][0])i++
    const a=path[i-1],b=path[i]
    let k=Math.max(0,Math.min(1,(s-a[0])/(b[0]-a[0])))
    k=k*k*(3-2*k)
    const coord=j=>a[j]+(b[j]-a[j])*k
    const still=['night','storm','atlas'].includes(st.scene)
    const inclineView=look(st.s)+geoOffset
    geoOffset*=Math.exp(-3.17*dt)
    const latitude=st.scene==='night'?35.65:coord(2)-inclineView*0.75,lat=latitude*Math.PI/180
    // The orbit turns with the helix for part of each turn. This holds the
    // Mediterranean in the opening of the spiral while the kart slides.
    const bearing=(still?(st.scene==='storm'?76:st.scene==='night'?88:0):coord(3)+winding(st.s)+turnOffset)*Math.PI/180
    turnOffset*=Math.exp(-3.17*dt)
    subpoint.value.set((st.scene==='night'?13.7:coord(1)-inclineView*0.18)+time*.0007,latitude,Math.sin(lat),Math.cos(lat))
    heading.value.set(Math.cos(bearing),Math.sin(bearing))
    const level=U.orbitUp.value.set(0,1,0)
    orbital.identity()
    if(s>2030&&s<3000&&!still){
      const {angle,azimuth:theta}=K.orbit(s,vertical,incline)
      axis.set(Math.cos(theta),0,Math.sin(theta))
      rotation.makeRotationAxis(axis,angle)
      orbital.setFromMatrix4(rotation).transpose()
      level.applyMatrix4(rotation)
    }
    groundMoon.copy(U.moonDir.value).applyMatrix3(orbital)
    electrical.thunder(time,dt,st,subpoint.value,heading.value,U.lightning.value)
    if(level.y<1&&U.lightning.value.w){
      const lamp=U.lightning.value
      dischargeDir.copy(lamp).transformDirection(rotation)
      lamp.set(dischargeDir.x,dischargeDir.y,dischargeDir.z,lamp.w)
    }
  }
  return {root,update,reset,stream}
}
