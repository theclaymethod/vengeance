import {simulation} from './shardsSim.js'
import {forms} from './shardsHull.js'
import {colours} from './roadGlass.js'
import {prismPass} from './prism.js'

const hull=`
flat varying vec4 lipA,lipB,lipC,orientation;
flat varying float taper;
vec3 rotateQ(vec4 q,vec3 v){
  return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);
}
`
const vs=`
${hull}
attribute vec4 partA,partB,partC;
attribute vec4 placement,rotation,dimensions;
varying vec3 fromEye;
varying vec4 traits;
varying vec2 bevel;
varying vec3 localPoint;
vec2 corner(float i){
  return i<.5||i>4.5?partA.xy:i<1.5?partA.zw:i<2.5?partB.xy:i<3.5?partB.zw:partC.xy;
}
void main(){
  float i=position.x,side=sign(position.y);
  vec2 a=corner(floor(i)),b=corner(ceil(i));
  vec2 base=mix(a,b,fract(i));
  float size=partC.z;
  float scale=mix(dimensions.y,1.,step(0.,side));
  vec2 xz=size*(base*scale*position.z+side*vec2(.039,-.02));
  // Small conchoidal spalls. The support polygon stays within 8 mm of
  // the actual collision hull, including at the thicker fracture lips.
  float cleave=sin(158.7*i+4.1*side+374.9*partC.w);
  float chip=min(.0068,.054*length(b-a)*size)*cleave;
  xz+=chip*vec2(a.y-b.y,b.x-a.x)/max(.01,length(b-a));
  vec3 p=vec3(xz.x,dimensions.x*position.y,xz.y);
  lipA=partA*size;
  lipB=partB*size;
  lipC=vec4(partC.xy*size,size,dimensions.x);
  orientation=rotation;
  taper=dimensions.y;
  localPoint=p;
  vec3 origin=placement.xyz;
  fromEye=(origin-cameraPosition)+rotateQ(rotation,p);
  vec3 ray=mat3(viewMatrix)*fromEye;
  traits=vec4(placement.w,dimensions.z,dimensions.w,partC.w);
  bevel=vec2(position.y,position.z);
  gl_Position=projectionMatrix*vec4(ray,1.);
  #ifdef AIRBORNE
    if(dimensions.w<0.)gl_Position=vec4(2.,2.,2.,1.);
  #else
    if(dimensions.w>0.)gl_Position=vec4(2.,2.,2.,1.);
    traits.z=abs(traits.z);
  #endif
}`
const fs=`
${hull}
${prismPass}
uniform samplerCube envMap;
uniform vec3 moonDir;
uniform vec3 dye[7];
varying vec3 fromEye;
varying vec4 traits;
varying vec2 bevel;
varying vec3 localPoint;
uniform vec4 strikeLight[2];
uniform vec4 lightning;
uniform vec3 sunDir;
uniform float sunPower;
uniform sampler2D behind;
uniform vec2 screenSize;
float pit(vec2 uv){
  vec3 z=fract(vec3(uv.xyx)*.1031);
  z+=dot(z,z.zxy+33.33);
  return fract((z.x+z.y)*z.z);
}
float flute(vec2 p){
  vec2 w=fract(p);
  vec2 a=floor(p);
  w=w*w*(3.-2.*w);
  return mix(mix(pit(a),pit(a+vec2(1.,0.)),w.x),
             mix(pit(a+vec2(0.,1.)),pit(a+1.),w.x),w.y);
}
// Sparse tangential scratches with a fixed physical radius. The end of
// each hairline tapers before reaching the next polished patch.
float scratch(vec2 at,float width){
  vec2 unit=vec2(.073,.018);
  vec2 tile=at/unit;
  vec2 block=floor(tile);
  vec2 w=fract(tile)-.5;
  float k=pit(block+37.);
  float u=pit(block-61.);
  float x=abs(w.x-.2*k+.08);
  float y=abs(w.y+.64*(u-.5)+.65*(k-.5)*w.x);
  float line=1.-smoothstep(.001,.008+width/.018,y);
  return line*(1.-smoothstep(.08,.37,x))*smoothstep(.61,.99,k);
}
// Exit intersection with the five sloping fracture planes and both skins.
// Vertices are ordered CCW in (x,z). The lower outline is smaller, shifted
// to the opposite side of the core, at negative half-thickness.
void cleft(vec2 a,vec2 b,vec3 p,vec3 d,inout vec4 hit){
  vec2 n=vec2(b.y-a.y,a.x-b.x);
  float h=dot(n,a);
  float lean=h*(1.-taper)+dot(n,vec2(.078,-.04))*lipC.z;
  vec3 axis=vec3(n.x,-lean/lipC.w,n.y);
  float across=dot(d,axis);
  if(across>.00001){
    float t=(h*(.5+.5*taper)-dot(p,axis))/across;
    if(t<hit.w)hit=vec4(axis,max(.0,t));
  }
}
vec4 transit(vec3 p,vec3 d){
  vec3 axis=vec3(0.,sign(d.y),0.);
  vec4 hit=vec4(axis,max(.0,.5*lipC.w-dot(p,axis))/max(1.e-6,abs(d.y)));
  cleft(lipA.xy,lipA.zw,p,d,hit);
  cleft(lipA.zw,lipB.xy,p,d,hit);
  cleft(lipB.xy,lipB.zw,p,d,hit);
  cleft(lipB.zw,lipC.xy,p,d,hit);
  cleft(lipC.xy,lipA.xy,p,d,hit);
  return vec4(normalize(hit.xyz),hit.w);
}
void main(){
  vec3 normal=normalize(cross(dFdx(fromEye),dFdy(fromEye)));
  // Fracture ripples travel in arcs from the lip. The broad upper skin
  // remains polished. Only the cleaved edges have a strong slope change.
  float facet=smoothstep(.958,.989,bevel.y);
  vec2 uv=localPoint.xz+localPoint.y*vec2(1.,-.46);
  float pixel=max(.00001,length(fwidth(uv)));
  vec2 fractureAt=localPoint.xz+lipC.z*vec2(.55-traits.w,.24);
  float dist=length(fractureAt)+localPoint.y*.39;
  float rings=dist*184.+sin(123.*dist-uv.x*31.)*1.39+flute(uv*53.)*1.72;
  float resolve=1.-smoothstep(.62,3.,fwidth(rings));
  float stepMark=sin(rings)*resolve;
  float stress=sin(27.*uv.y+dist*49.)*.0014;
  float slope=stress+.038*facet*stepMark+.012*facet*sin(91.*dist);
  vec3 edgeDir=rotateQ(orientation,normalize(vec3(fractureAt.x,.27*lipC.z,fractureAt.y)));
  normal=normalize(normal+slope*edgeDir);
  vec3 view=normalize(-fromEye);
  vec3 colour=dye[int(traits.y+.5)];
  float grazing=1.-abs(dot(view,normal));
  float F=.047+.953*pow(grazing,5.);
  vec3 dir=reflect(-view,normal);
  vec3 inside=refract(-view,normal,.652);
  float atRim=smoothstep(.916,.985,bevel.y)*smoothstep(.399,.46,abs(bevel.x));
  float p=pit(floor(uv*313.));
  float grain=(p-.5)*(1.-smoothstep(.001,.009,pixel));
  float spot=dot(dir,moonDir);
  float spark=exp2(416.*(spot-1.))+.10*exp2(37.*(spot-1.));
  vec3 ref=textureCube(envMap,dir).rgb;
  vec4 inv=vec4(-orientation.xyz,orientation.w);
  vec3 d=rotateQ(inv,inside);
  vec4 hit=transit(localPoint,d);
  vec3 entrance=hit.xyz;
  vec3 end=localPoint+d*hit.w;
  float lengthInGlass=hit.w;
  float bounce=0.;
  vec3 leave=refract(d,-hit.xyz,1./.652);
  if(dot(leave,leave)<.1){
    d=reflect(d,hit.xyz);
    hit=transit(end,d);
    end+=d*hit.w;
    lengthInGlass+=hit.w;
    leave=refract(d,-hit.xyz,1./.652);
    bounce=1.;
    if(dot(leave,leave)<.1)leave=reflect(d,hit.xyz);
  }
  vec3 outDir=rotateQ(orientation,leave);
  vec3 exitPoint=rotateQ(orientation,end-localPoint);
  float bendAmount=1.-smoothstep(.45,.995,dot(outDir,-view));
  vec3 trans=textureCube(envMap,outDir).rgb;
  // Fresnel return and chromatic attenuation increase with the optical
  // path across a taper. A polished face is clear, a flake's edge is not.
  vec2 fibre=vec2(.65*uv.x+uv.y,uv.x-.28*uv.y);
  float bend=length(fibre)+.42*localPoint.y+.03*sin(fibre.y*16.);
  float ridge=flute(vec2(bend*59.,fibre.y*12.));
  float ridges=sin(137.*bend+2.4*sin(fibre.x*31.)+ridge*2.4+grain);
  float shell=(.27+.27*ridges+.46*ridge)*(1.-smoothstep(.004,.021,pixel));
  float fracture=.085*grain+facet*(.16+.49*shell);
  float distanceInGlass=.29+lengthInGlass*8.2+.38*facet+.12*shell;
  vec3 tint=exp2(-(1.-colour)*distanceInGlass);
  vec3 inner=trans*tint*(.21+1.55*bendAmount+.56*bounce);
  float hot=traits.x;
  float edge=(.004+.014*traits.w+.003*grain)+.021*facet+.058*fracture;
  edge+=(.064+.33*shell)*bounce*max(.015,dot(outDir,moonDir));
  float scrape=(scratch(uv,pixel)+.5*scratch(fibre,pixel))*(1.-smoothstep(.0004,.004,pixel));
  float line=atRim*(.39+.21*grain+.46*shell)+scrape*.158;
  float scallop=smoothstep(.85,1.,stepMark)*(.17+.51*ridge);
  line+=scallop*facet*(.18+.19*shell);
  // Internal fissures catch short highlights at the rim of each chip.
  float fissure=abs(sin(dot(uv,vec2(27.,58.))+.82*flute(uv*39.)+traits.w*33.));
  float outline=1.-smoothstep(.0,.013+pixel*35.,fissure);
  line+=outline*(1.-smoothstep(.0018,.006,pixel))*smoothstep(.6,.91,bevel.y)*.26;
  vec3 crystal=inner*(1.-F)+ref*(.19+2.02*F);
  vec2 dispersion=vec2(0.);
  crystal+=vec3(.77,.87,1.)*(spark*6.28+.001+.027*F+.78*line);
  crystal+=colour*(edge+.46*line)*(.4+.86*abs(dot(normal,moonDir)));
  crystal+=mix(colour,vec3(1.,.66,.34),.84*hot)*hot*hot*(.33+.97*facet+1.9*line);
  float exitRim=1.-smoothstep(.0,.006,abs(abs(end.y)-.5*lipC.w));
  float rimLight=exitRim*(1.-abs(hit.y))*(.4+.8*shell)*smoothstep(.1,.91,bendAmount);
  crystal+=rimLight*mix(vec3(.64,.78,1.),colour,.46)*(.48+.78*bounce);
  crystal+=tint*exp2(331.*(dot(outDir,moonDir)-1.))*2.7;
  if(lightning.w>.002){
    float chime=exp2(51.*(dot(outDir,lightning.xyz)-1.))+.84*exp2(82.*(dot(dir,lightning.xyz)-1.));
    crystal+=vec3(.32,.51,1.)*lightning.w*(.11*facet+.6*line+chime*4.7);
  }
  if(sunPower>.5){
    // Fan red and blue rays through the same wedge and internal bounce.
    // At the critical angle individual channels go dark independently.
    vec3 r=rotateQ(inv,refract(-view,normal,.659));
    vec3 b=rotateQ(inv,refract(-view,normal,.642));
    if(bounce>.5){
      r=reflect(r,entrance);
      b=reflect(b,entrance);
    }
    vec3 red=rotateQ(orientation,refract(r,-hit.xyz,1./.659));
    vec3 blue=rotateQ(orientation,refract(b,-hit.xyz,1./.642));
    if(dot(red,red)>.5&&dot(blue,blue)>.5)
      dispersion=(mat3(viewMatrix)*(blue-red)).xy;
    vec3 alignment=vec3(dot(red,sunDir),dot(outDir,sunDir),dot(blue,sunDir));
    vec3 solar=vec3(1.,.79,.56);
    vec3 bands=exp2((alignment-1.)*594.);
    vec3 marginal=exp2((alignment-1.)*68.);
    float peak=exp2((dot(dir,sunDir)-1.)*242.);
    // A chipped rim picks up warm sunlight over a larger solid angle.
    float scatter=pow(clamp(dot(inside,sunDir),.0,1.),11.);
    float fleck=.072+.78*line+.041*shell;
    float branch=exp2(-58.*abs(dot(edgeDir,normal)-.4));
    crystal+=solar*((.003+1.51*line+.027*facet)+peak*24.);
    crystal+=solar*tint*(bands*16.+marginal*.55);
    crystal+=scatter*(.38+colour)*solar*fleck*(.78+4.46*branch);
    crystal+=facet*vec3(.09,.16,.27)*(1.-abs(dot(normal,sunDir)));
    crystal+=tint*colour*(.016+.081*lengthInGlass+.21*fracture+facet*.053);
    float phase=dot(uv,vec2(6.71,3.49))+.56*dot(normal,sunDir)+.19;
    float band=fract(phase);
    vec3 glint=prismBand(band,fwidth(phase));
    float bright=.32+.68*abs(dot(inside,sunDir));
    crystal+=glint*(.018+.73*facet+.78*line+.24*fracture)*bright;
  }
  for(int j=0;j<2;j++){
    vec3 relative=strikeLight[j].xyz-cameraPosition-fromEye;
    float d2=dot(relative,relative);
    vec3 L=relative*inversesqrt(.0001+d2);
    float facing=max(0.,dot(normal,L));
    float hard=exp2((dot(dir,L)-1.)*min(370.,11.+.89*d2));
    float through=exp2((dot(inside,L)-1.)*23.);
    float glow=strikeLight[j].w/(38.+d2);
    crystal+=vec3(1.,.57,.27)*glow*(hard+through*tint*.37+colour*(.002+.023*facet)*facing);
  }
  float opacity=clamp(.33+.37*facet+.19*hot+.57*F+.32*line+.18*spark,.15,1.);
  #ifdef AIRBORNE
    vec2 base=gl_FragCoord.xy/screenSize;
    vec3 shiftRay=exitPoint+view*lengthInGlass+(outDir+view)*.57;
    vec2 shift=(mat3(viewMatrix)*shiftRay).xy*.82/max(1.,length(fromEye));
    shift.x*=screenSize.y/screenSize.x;
    vec2 crack=vec2(.011,-.012)*(.19*grain+.40*shell+.28*stepMark)*facet;
    vec2 offset=base+shift+crack;
    vec3 screen=texture2D(behind,clamp(offset,.002,.998)).rgb;
    vec2 spread=clamp(dispersion,-.034,.034)*vec2(screenSize.y/screenSize.x,1.)*.44;
    screen.r=texture2D(behind,clamp(offset-shift*.036-spread*.43,.002,.998)).r;
    screen.b=texture2D(behind,clamp(offset+shift*.041+spread*.57,.002,.998)).b;
    crystal+=screen*(.09+1.14*tint)*(1.-F)*(.95-.42*facet)*(1.-.87*bendAmount);
    opacity=.94+.06*opacity;
  #endif
  gl_FragColor=vec4(crystal,opacity*traits.z*smoothstep(.23,.79,length(fromEye)));
}`

function geometry(T,capacity){
  const g=new T.InstancedBufferGeometry(),positions=[],index=[]
  positions.push(0,.5,0,0,-.5,0)
  function band(i){
    // Each outer lip gets its own locally varying cleavage angle.
    for(const [y,k] of [[.5,.955],[.424,1.],[-.399,1.],[-.5,.954]])
      positions.push(i,y,k)
  }
  const count=20
  for(let i=0;i<count;i++){
    band(i*.25)
    const start=2+i*4,end=2+((i+1)%count)*4
    for(let j=0;j<3;j++){
      const a=start+j,b=end+j
      index.push(a,b,a+1,b,b+1,a+1)
    }
    index.push(0,end,start,1,start+3,end+3)
  }
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  g.setIndex(index)
  const data=new T.InstancedInterleavedBuffer(new Float32Array(capacity*24),24)
  data.setUsage(T.DynamicDrawUsage)
  const attributes=['partA','partB','partC','placement','rotation','dimensions']
  attributes.forEach((name,i)=>g.setAttribute(name,new T.InterleavedBufferAttribute(data,4,i*4)))
  return {g,data}
}

export const makePrisms=T=>Array.from({length:6},()=>Array.from({length:3},()=>new T.Vector4(0,0,0,0)))
export async function build({T,U,K,impacts,glints}){
  if(!impacts)return {}
  const arg=new URLSearchParams(location.search)
  const sim=await simulation(T,K,impacts,(arg.get('q')??globalThis.flightCard?.settings?.quality)==='lowest')
  const optical=arg.get('cleave')!=='0'
  const {g,data}=geometry(T,sim.pools.reduce((n,pool)=>n+pool.length,0))
  const mat=new T.ShaderMaterial({
    uniforms:{envMap:U.envMap,moonDir:U.moonDir,sunDir:U.sunDir,sunPower:U.sunPower,strikeLight:U.strikeLight,lightning:U.lightning,dye:{value:colours.map(rgb=>new T.Color(...rgb))}},
    side:T.FrontSide,vertexShader:vs,fragmentShader:fs,transparent:true,depthWrite:true,forceSinglePass:true
  })
  const root=new T.Mesh(g,mat)
  const overGlass=new T.Mesh(g,new T.ShaderMaterial({
    uniforms:{...mat.uniforms,screenSize:U.screenSize,behind:U.behind},defines:{AIRBORNE:1},
    side:T.FrontSide,vertexShader:vs,fragmentShader:fs,transparent:true,depthWrite:true,forceSinglePass:true
  }))
  overGlass.frustumCulled=false;overGlass.renderOrder=-5
  overGlass.name='Airborne prisms'
  root.frustumCulled=false;root.renderOrder=4
  root.name='Cleaved glass'
  const sampleP=new T.Vector3(),sampleQ=new T.Quaternion()
  const prisms=glints||makePrisms(T)
  function update(t,dt,st){
    const warm=st.scene==='gate'&&dt>0
    const list=sim.active,n=list.length
    if(st.s>4600)for(const set of prisms)set[0].w=set[1].w=set[2].w=0
    root.visible=warm||n>0
    overGlass.visible=root.visible&&optical&&(st.q==='high'||st.q==='medium')
    if(!root.visible)return
    const out=data.array
    g.instanceCount=n||1
    for(let k=0;k<n;k++){
      const e=list[k],{event}=e
      // In free flight match the pilot's fraction of a physics step.
      // Close to contact keep the solver's exact position and orientation.
      const clearance=Math.abs(e.height+.09)-.09-event.size
      const phase=(st.fraction||0)*(event.exit?1:Math.max(0,Math.min(1,(clearance-.12)*5)))
      const age=e.age+phase/240
      const p=phase?sampleP.copy(e.p).lerp(e.oldP,-phase):e.p
      const q=phase?sampleQ.copy(e.q).slerp(e.oldQ,-phase):e.q
      if(event.exit){
        const k=event.slot
        const target=event.driver?(k===0?0:k===1?1:k===2?2:-1):(k===8?0:k===6?1:k===2?2:-1)
        if(target>=0){
          // Keep the displacement and angular response of the glass used
          // by the returning sunlight in the same sample as its silhouette.
          const cosine=1-2*(q.x*q.x+q.z*q.z)
          prisms[event.driver][target].set(p.x,p.y,p.z,.85+.15*cosine)
        }
      }
      const [size,height,taper,outline]=forms[e.id],base=k*24
      for(let i=0;i<5;i++){
        const a=outline[Math.min(i,outline.length-1)]
        out[base+2*i]=a[0];out[base+2*i+1]=a[1]
      }
      out[base+10]=size;out[base+11]=event.s%1
      p.toArray(out,base+12)
      // The hottest spalls shear directly off the wheel contact.
      // Larger pieces at the uncrushed edge primarily reflect the sun.
      const heat=event.exit?.061/event.size:1
      out[base+15]=heat*Math.exp(-5.1*age)+.20*Math.max(0,e.cool/.18)
      q.toArray(out,base+16)
      out[base+20]=height;out[base+21]=taper
      out[base+22]=event.lane
      // Chips seen through the deck are part of its source image. Airborne
      // chips refract the already lit, mirrored and shadowed front surface.
      const above=event.exit||e.height>-.15
      out[base+23]=Math.min(1,Math.max(0,(2.4-age)*4))*(overGlass.visible&&above?1:-1)
    }
    if(!n){out.fill(0,0,24);out[14]=32}
    data.needsUpdate=true
  }
  return {root,overGlass,sim,update,prisms}
}
