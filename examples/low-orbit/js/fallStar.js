// Material from the sacrificial floor blooms around the tumbling chassis.
// Generate the trail in world space from the Jolt centre and velocity,
// including gravitational sag. No accumulation buffer and no recursive images.
import {smooth} from './core.js'
const vs=`
attribute vec4 sourceAge,velocityFlux;
attribute vec2 stripId;
uniform vec2 screenSize;
varying vec3 plume;
varying vec3 lamp;
varying float nature;
float pick(float seed){return fract(sin(seed*.1345)*16731.76);}
void main(){
  float age=sourceAge.w,heat=velocityFlux.w;
  // Beyond the chase rig the hot exhaust becomes subpixel before the
  // fireball crosses the glass. Integrate the light of those filaments.
  float reach=smoothstep(9.,16.,distance(cameraPosition,sourceAge.xyz));
  float tailAge=min(.67,max(.05,age-.46+.357*reach));
  float spread=mix(smoothstep(.51,1.22,age),smoothstep(.12,.51,age),reach);
  vec3 velocity=velocityFlux.xyz;
  vec3 v=normalize(velocity+.01);
  vec3 x=normalize(cross(vec3(.038,1.,.014),v)),y=cross(x,v);
  float k=stripId.x,id=stripId.y;
  nature=k;
  float fade=1.;
  float sec=position.y*tailAge;
  vec3 core=sourceAge.xyz;
  float width=.6;
  float gain=1.;
  if(k>=2.){
    float phase=pick(32.32+id);
    float a=fract(age*1.81+phase);
    float speed=pick(id+2.7);
    float t=(.5+.5*speed)*.55;
    sec=max(0.,a*t-position.y*(.004+.032*pow(pick(2.56*id),1.7)));
    float angle=6.283*pick(id*3.17+.83);
    float cooler=pick(id+5.92);
    vec3 away=(x*cos(angle)+y*sin(angle));
    core+=away*(.48+sec*(6.+10.*cooler))*(.28+speed);
    // Small incandescent scales. Slow pieces shed less heat. The core
    // remains narrow, even when the driver looks along its velocity.
    width=.004+.021*pick(id*.57);
    fade=(2.95+5.145*reach)*(1.-a)*(1.-a)*smoothstep(0.,.07,a)*smoothstep(sec+.2,sec+.36,age);
    sec*=.21+.61*cooler;
  }else if(k>.5){
    float u=position.y;
    if(id>.5){
      float p=age-sec;
      float phi=id*2.4+p*3.6;
      core+=(x*cos(phi)+y*sin(phi))*(.44+.14*sin(id*2.4+15.*p))*(1.+u*.24);
      gain=1.69+1.12*sin(24.*p+id*18.1);
      width=(.032+.074*u)*(.4+.6*pick(id+.61));
    }else width=(1.83-1.35*u+.23*sin(50.*(age-sec)))*(.54+.46*spread)*(1.+0.14*reach);
  }else sec=0.;
  core-=velocity*sec;
  core.y-=4.905*sec*sec;
  // The first sparks stream off the axle. The cooler ions behind
  // them brighten while the undercarriage is still visible.
  if(k>.5&&k<1.5)core-=v*.58*reach*(1.-smoothstep(.4,.63,age));
  vec4 mid=viewMatrix*vec4(core,1.);
  float d=-mid.z;
  float px=2.*max(d,.02)/(projectionMatrix[1][1]*screenSize.y);
  if(k<.5){
    float size=1.14+2.11*spread+px*9.;
    float flare=exp2(-28.*(age-0.65)*(age-0.65))*reach;
    size*=1.+.36*flare+.063*reach;
    float ignite=smoothstep(0.292,0.452,age);
    size*=1.-reach*(1.-ignite)*.48;
    mid.xy+=vec2(position.x,position.y*2.-1.)*size;
    // The diffraction lobe is centred on the projected shock front.
    // Keep its entire projected footprint fixed while clearing the body
    // in depth. A turning tyre must never punch a hole in a lens glint.
    mid.xyz*=1.-clamp(1.23/max(.01,d),0.,.86);
    // Sparks break loose first. The shock front wraps around
    // the front axle only once the driver has cleared the lip.
    fade*=(.043+.957*spread)*(1.-reach*(1.-ignite)*.965);
    plume=vec3(position.x*4.2,(position.y*2.-1.)*4.2,flare);
  }else{
    vec3 dir=mat3(viewMatrix)*(velocity+vec3(0.,sec*9.81,0.));
    vec2 delta=dir.xy*max(.1,d)+mid.xy*dir.z;
    vec2 side=normalize(vec2(-delta.y,delta.x)+vec2(.0001));
    mid.xy+=side*position.x*max(width,(k>1.5?1.51:.85)*px);
    fade*=smoothstep(1.2,3.9,d);
    if(k<1.5){
      float hot=smoothstep(0.15,0.377,age);
      fade*=(.13+.87*spread)*(1.-reach*(1.-hot)*0.830);
    }
    if(k>1.5)fade*=min(1.,width/max(.001,px));
    plume=vec3(position.x,position.y,id);
  }
  lamp=vec3(heat*gain*fade,age,sec);
  gl_Position=projectionMatrix*mid;
}`
const fs=`
varying vec3 plume;
varying vec3 lamp;
varying float nature;
void main(){
  float power=lamp.x,age=lamp.y;
  float cold=max(smoothstep(1.57,1.88,age),0.81*exp2(-13.*(age-.54)*(age-.54)));
  vec3 hot=mix(vec3(1.,.42,.117),vec3(.146,.56,1.),cold);
  vec3 c;
  if(nature<.5){
    vec2 p=plume.xy;
    float d=length(p);
    vec2 b=abs(mat2(.9928,.1197,-.1197,.9928)*p);
    float core=exp2(-6.3*d*d);
    float halo=exp2(-2.41*d);
    float six=abs(cos(3.*atan(p.y,p.x)+.33));
    float spike=pow(six,77.)*exp2(-1.69*d);
    float glint=exp2(-67.*b.y-.93*b.x);
    float shock=exp2(-20.*abs(d-.82-.057*cos(32.*age+d*3.)));
    vec3 ion=mix(hot,vec3(.18,.52,1.36),plume.z);
    c=hot*(1.75*halo+.14*shock)+vec3(1.,.91,.68)*(9.8*core+1.21*spike);
    c+=ion*(3.15*glint+.4*halo+.24*shock*plume.z);
    c*=1.-smoothstep(2.4,4.2,d);
  }else{
    float x=abs(plume.x),u=plume.y;
    float w=(1.-u)*(1.-u);
    if(nature>1.5){
      float pommel=exp2(-113.*(u-.87)*(u-.87));
      float needle=exp2(-6.4*x*x);
      float intensity=(u*u+.12)*needle+.09*(1.-x);
      c=(hot*6.+vec3(.75,.37,.18))*intensity*sin(3.14159*u);
      c+=vec3(1.,.81,.47)*needle*pommel*1.4;
    }else if(plume.z>.5){
      float ribbon=exp2(-5.3*x*x);
      vec3 glow=mix(vec3(.14,.51,1.42),hot,step(.54,fract(plume.z*.38)));
      c=glow*(.04*(1.-x)+.7*ribbon)*w;
    }else{
      float t=age-lamp.z;
      float band=.835+.1*cos(29.*t)+.065*sin(86.*t+x*4.);
      float en=exp2(-18.*x*x);
      float stem=exp2(-11.*x);
      float rim=.068*exp2(-22.*abs(x-.31-.055*cos(38.*t)));
      vec3 exhaust=mix(vec3(.042,.54,2.2),hot,1.-smoothstep(.018,.138,lamp.z));
      c=exhaust*(.79*en+1.88*stem+rim)*band+vec3(.62,.72,.94)*stem*band*band;
      c*=w*(1.-smoothstep(.6,1.,x));
    }
  }
  gl_FragColor=vec4(c*power,1.);
}`
export function build({T,U,K,mods}){
  const data=[],info=[],indices=[]
  function strip(mode,id,n){
    let base=data.length/3
    for(let j=0;j<=n;j++){
      for(let side=-1;side<=1;side+=2){data.push(side,j/n,0);info.push(mode,id)}
      if(j<n)indices.push(base,base+1,base+2,base+1,base+3,base+2)
      base+=2
    }
  }
  strip(0,0,1)
  strip(1,0,44)
  for(let i=1;i<=11;i++)strip(1,i,33)
  for(let i=1;i<=89;i++)strip(2,i,2)
  const geo=new T.InstancedBufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(data,3))
  geo.setAttribute('stripId',new T.Float32BufferAttribute(info,2))
  geo.setIndex(indices)
  const dyn=name=>{
    const attr=new T.InstancedBufferAttribute(new Float32Array(6*4),4)
    attr.setUsage(T.DynamicDrawUsage)
    geo.setAttribute(name,attr);return attr
  }
  const src=dyn('sourceAge'),flow=dyn('velocityFlux')
  const mat=new T.ShaderMaterial({uniforms:{screenSize:U.screenSize},vertexShader:vs,fragmentShader:fs,
    side:T.DoubleSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending,forceSinglePass:true})
  const root=new T.Mesh(geo,mat)
  root.name='Falling star'
  root.renderOrder=5
  root.frustumCulled=false
  const p=new T.Vector3(),v=new T.Vector3(),source=new T.Vector4(0,0,0,0)
  function update(t,dt,st){
    source.w=0
    const warm=st.scene==='gate'&&dt>0
    let n=0
    for(const r of st.cars){
      if(!(r.fall>.1))continue
      const g=mods.racer?.groups[r.id]
      if(!g?.visible)continue
      p.set(0,.42,0).applyQuaternion(g.quaternion).add(g.position)
      if(r.tumble){
        const speed=r.tumble.slot.body.GetLinearVelocity()
        v.set(speed.GetX(),speed.GetY(),speed.GetZ())
      }else{
        const f=r.freeFrame.active?r.freeFrame:K.at(r.s,r.t)
        v.set(f.fx,f.fy,f.fz).multiplyScalar(r.v)
        v.y-=9.81*r.fall
      }
      const reach=smooth(9,16,p.distanceTo(st.cam))
      const power=(1-reach)*smooth(.36,1.12,r.fall)+reach*smooth(.12,.413,r.fall)*1.18*(1+0.48*(1-smooth(.4,.68,r.fall)))
      const energy=(.62+.38*smooth(.7,1.23,r.fall))*(.975+.025*Math.sin(t*46+r.id))
      const pulse=smooth(.23,.71-.17*reach,r.fall)*(1-smooth(1.06,1.56,r.fall))
      const heat=pulse*energy*(212+218*Math.exp(-32*(r.fall-.81+.17*reach)**2))
      if(heat>source.w)source.set(p.x,p.y,p.z,heat)
      src.setXYZW(n,p.x,p.y,p.z,r.fall)
      flow.setXYZW(n,v.x,v.y,v.z,power*energy)
      n++
    }
    if(!n&&warm){
      src.setXYZW(0,0,0,26,1.2)
      flow.setXYZW(0,0,-4,-40,0)
      n=1
    }
    root.visible=n>0
    geo.instanceCount=n
    if(n)src.needsUpdate=flow.needsUpdate=true
  }
  return {root,update,source}
}
