// Integrate the solid angle of the seven long emitters below each vehicle.
// The cross section is re-centred per kart, including during a barrel roll.
import * as T from 'three'
import {smooth} from './core.js'
import {shadowChunk} from './lightShadow.js'
import {prismPass,causticPass} from './prism.js'
import {rigDock,dockDecl,shutters,launchLight,spot} from './lightDock.js'
const vertexDecl='varying vec3 loWorld;\n'
const fragmentDecl=`
varying vec3 loWorld;
uniform vec3 loPivot,loNormal,loAcross;
uniform vec4 loStrip;
uniform float loDawn,loHigh;
uniform vec3 loSun;
uniform vec3 loSky;
uniform vec4 loReturn;
uniform vec4 loChase;
uniform vec4 loFlood[4];
uniform float loDock;
uniform vec3 loPalette[7];
uniform vec4 loGlass[3];
uniform vec4 loOccluder[4],loSpark[2];
uniform float loIce;
uniform vec4 loEntry;
uniform vec4 loStrike[2];
uniform vec4 loFlash;
${prismPass}
// Self-shadow from the extended secondary emitters. For each receiver,
// project the known silhouettes of the helmet, backpack and lower hull
// onto the light ray. The main key uses the complete moving geometry.
float loBlocked(vec3 L){
  float seen=1.;
  for(int j=0;j<4;j++){
    vec3 v=loOccluder[j].xyz-loWorld;
    float r=loOccluder[j].w;
    float ahead=dot(v,L);
    float distSq=max(0.,dot(v,v)-ahead*ahead);
    float umbra=r+max(0.,ahead)*.047;
    float hide=smoothstep(.007,.069,ahead)*(1.-smoothstep(r*r*.55,umbra*umbra,distSq));
    seen*=1.-.93*hide;
  }
  return seen;
}
`
const illuminate=`
  vec3 loN=normalize(inverseTransformDirection(normal,viewMatrix));
  vec3 loV=normalize(cameraPosition-loWorld);
  vec3 loR=reflect(-loV,loN);
  vec3 loD=loWorld-loPivot;
  float loX=dot(loD,loAcross),loY=max(.045,dot(loD,loNormal));
  float loA=dot(loN,loNormal),loB=dot(loN,loAcross);
  float loHeight=loY+.075;
  vec3 loDiff=vec3(0.),loSpec=vec3(0.);
  float left=-loStrip.x-loX;
  float leftLen=inversesqrt(left*left+loHeight*loHeight);
  for(int j=0; j<7; j++){
    float right=left+loStrip.x*(2./7.);
    float rightLen=inversesqrt(right*right+loHeight*loHeight);
    float vertical=left*leftLen-right*rightLen;
    float lateral=loHeight*(leftLen-rightLen);
    float weight=max(0.,loA*vertical+loB*lateral);
    loDiff+=loPalette[j]*(.54*weight+.06*abs(vertical));
    float d=dot(loR,loAcross)*loY+.5*(left+right)*dot(loR,loNormal);
    float spread=loStrip.x/7.*max(.12,-dot(loR,loNormal));
    float spreadR=loHeight*(.045+.65*roughnessFactor);
    loSpec+=loPalette[j]*(1.-smoothstep(spread*.76,spread+spreadR,abs(d)));
    left=right;leftLen=rightLen;
  }
  float loF=.025+.97*pow(1.-max(0.,dot(loV,loN)),5.);
  loSpec*=smoothstep(.0,.35,-dot(loR,loNormal))*(loF+.55*metalnessFactor)*(.87-.65*roughnessFactor);
  if(finishId==4)loSpec=vec3(0.);
  float loGain=loStrip.y;
  #ifdef LO_AO
    loGain*=LO_AO;
  #endif
  bool textile=finishId==1||finishId==3;
  if(textile)loGain*=1.-0.28*loHigh;
  outgoingLight+=loGain*(.48*loDiff*diffuseColor.rgb+loSpec)*(.4+.6*min(1.,loY*6.));
  // TYRE_RETURN
  if(loChase.w>.0005&&finishId!=6&&finishId!=7&&finishId!=4){
    vec3 L=loChase.xyz;
    float incidence=max(0.,dot(loN,L));
    float beam=loBlocked(L);
    float spec=pow(max(.0,dot(loR,L)),56./(.5+roughnessFactor*roughnessFactor));
    vec3 back=diffuseColor.rgb*(1.-metalnessFactor)*incidence+(.31+.89*metalnessFactor)*spec;
    vec3 bounce=vec3(.66,.83,1.)*loChase.w*back*beam;
    #ifdef LO_AO
      bounce*=LO_AO;
    #endif
    outgoingLight+=bounce;
  }
  // The neighbouring span catches the light from below the bank.
  // Its broad return follows the track frame, independent of the camera.
  if(loReturn.w>.001&&finishId!=6&&finishId!=7&&finishId!=4){
    vec3 L=loReturn.xyz;
    float d=max(0.,dot(loN,L)*.98+.02);
    float gate=loBlocked(L);
    // A streak on curved surfaces from the outer rim of the span.
    vec3 axis=cross(L,loAcross);
    float horizon=dot(loR,axis);
    float gloss=pow(max(0.,dot(loR,L)),5./(.65+roughnessFactor));
    float aperture=.018+.37*roughnessFactor*roughnessFactor;
    float soft=gloss*(.055+.58*(1.-smoothstep(.0,aperture,abs(horizon))));
    vec3 cold=mix(vec3(.48,.61,1.),vec3(.79,.87,1.),smoothstep(.42,1.1,loY));
    vec3 back=diffuseColor.rgb*(1.-metalnessFactor)*d+(.80+.93*metalnessFactor)*soft;
    cold=mix(cold,vec3(.83,1.,.956),0.21*loHigh);
    // Rim of the auroral arc. Cloud scattering spreads it over a
    // broad reflection on coated metal and a cooler edge on the yarn.
    float fibre=textile?.78:.22;
    back+=loHigh*loF*fibre*(.13+1.36*d);
    vec3 bounce=cold*loReturn.w*back*(.13+.87*gate);
    #ifdef LO_AO
      bounce*=LO_AO;
    #endif
    outgoingLight+=bounce;
  }
  outgoingLight+=loSky*(diffuseColor.rgb*(.28+.42*max(0.,loN.y)+.3*loF)+.12*loF*(.4+.6*metalnessFactor));
  if(loDock>.0&&finishId!=6&&finishId!=7){
    vec3 reflected=vec3(0.);
    for(int i=0;i<4;i++){
      vec3 delta=loFlood[i].xyz-loWorld;
      float d2=max(.02,dot(delta,delta));
      vec3 light=delta*inversesqrt(d2);
      float incidence=max(0.,dot(loN,light));
      vec3 lamp=(i==0||i==2)?vec3(1.,.86,.65):vec3(.59,.77,1.);
      vec3 h=normalize(light+loV);
      float b=max(.0,dot(loN,h));
      float r=.037+.49*roughnessFactor*roughnessFactor;
      float lobe=min(6.,r*r/(.0002+pow(mix(1.,r*r,b*b),2.)));
      vec3 f=mix(vec3(.027),diffuseColor.rgb,metalnessFactor);
      float irradiance=loFlood[i].w*54./(d2+18.);
      // FLOOD_CUTOFF
      float beam=loBlocked(light);
      reflected+=lamp*beam*irradiance*incidence*(diffuseColor.rgb*(1.-metalnessFactor)+f*lobe*1.74);
    }
    // LAUNCH_SIGNAL
    #ifdef LO_AO
      reflected*=LO_AO;
    #endif
    outgoingLight+=loDock*reflected;
  }
  if(loSpark[0].w+loSpark[1].w>.002&&finishId!=6&&finishId!=7){
    vec3 hue=mix(vec3(1.,.26,.031),vec3(.36,.67,1.),loIce);
    for(int j=0;j<2;j++){
      vec3 ray=loSpark[j].xyz-loWorld;
      float d2=max(.0001,dot(ray,ray));
      vec3 L=ray*inversesqrt(d2);
      float rim=max(.0,dot(loR,L));
      float spec=pow(rim,105./(1.+12.*roughnessFactor));
      float light=max(0.,dot(loN,L));
      vec3 lobe=(diffuseColor.rgb+.014)*light+(.12+.49*metalnessFactor)*spec;
      float spill=1.-smoothstep(.037,.48,d2);
      outgoingLight+=hue*(.46*loSpark[j].w*spill/(d2+.021))*lobe;
    }
  }
  if(loStrike[0].w>.01&&finishId!=6&&finishId!=7){
    for(int i=0;i<2;i++){
      vec3 gap=loStrike[i].xyz-loWorld;
      float d2=dot(gap,gap);
      vec3 L=gap*inversesqrt(max(.01,d2));
      float through=loStrike[i].w/(108.+d2);
      float edge=pow(1.-max(.0,dot(loN,loV)),3.);
      float gloss=pow(max(.0,dot(loR,L)),29./(.23+roughnessFactor));
      float face=.025+.78*max(0.,dot(loN,L))+.19*edge;
      vec3 colour=mix(vec3(1.,.234,.047),vec3(1.,.76,.51),smoothstep(120.,1100.,loStrike[i].w));
      outgoingLight+=colour*through*(diffuseColor.rgb*face+.14*edge+(.46+metalnessFactor)*gloss);
    }
  }
  if(loFlash.w>.004){
    vec3 L=loFlash.xyz;
    float direct=.47*max(0.,dot(loN,L))+.25*loF;
    float spec=pow(max(.0,dot(loR,L)),22.);
    vec3 light=vec3(.34,.51,1.)*loFlash.w;
    outgoingLight+=light*(diffuseColor.rgb*direct+(.33+metalnessFactor)*spec+.041*loF);
  }
  ${causticPass}
  if(loEntry.w>.0){
    float load=smoothstep(.11,.87,loEntry.w);
    float direct=max(0.,dot(loN,loEntry.xyz));
    float rim=1.-max(.0,dot(loV,loN));
    float wall=smoothstep(-.185,.42,dot(loR,loEntry.xyz));
    vec3 plasma=mix(vec3(1.,.164,.018),vec3(.124,.53,1.),smoothstep(1.61,1.86,loEntry.w));
    vec3 flame=plasma*(.07+direct*.52+rim*rim*(.48+1.29*wall));
    float valve=smoothstep(.0,.038,loEntry.w)*(1.-smoothstep(.12,.43,loEntry.w));
    vec3 backlight=vec3(.15,.53,1.)*rim*rim*(.21+.95*wall);
    outgoingLight+=(load*flame+valve*backlight)*(diffuseColor.rgb+.24+metalnessFactor*.36);
  }
`
const u=value=>({value})
const tyreReturn=`
  if(finishId==2){
    // Upward-facing tread is sheltered from the key by the side pod.
    // A small return from the alloy rails reveals the rubber in umbra.
    // Keep the solar shadow edges and the wear map at their native scale.
    float gap=smoothstep(.025,.22,loY);
    float lip=.38+.62*max(0.,loA);
    vec3 alloy=vec3(.49,.61,.79)+min(loDiff,vec3(.47))*.51;
    outgoingLight+=diffuseColor.rgb*alloy*(.39+.46*loDock)*lip*gap;
  }`
export function linkLights(racer,road,U,K,sparks,station,aurora,shards){
  const options=new URLSearchParams(location.search)
  const dock=station&&options.get('lamplight')!=='0'
  const lamps=dock?rigDock(station):{}
  let light=dock?illuminate.replace('// FLOOD_CUTOFF',spot).replace('// LAUNCH_SIGNAL',launchLight):illuminate
  if(options.get('alloy')!=='0')light=light.replace('// TYRE_RETURN',tyreReturn)
  const palette=new Array(7).fill(null).map((_,i)=>road?.colourAt(0,(i-3)*K.at(0).half*2/7,new T.Color())||new T.Color(.14,.25,.35))
  const states=racer.groups.map((group,id)=>{
    const off=()=>new T.Vector4(0,0,0,0)
    const state={loPalette:u(palette),loGlass:u(shards?.prisms[id]||[off(),off(),off()]),loSun:U.sunDir,loDawn:U.sunPower,loHigh:u(0),loPivot:u(new T.Vector3()),loNormal:u(new T.Vector3()),
      loAcross:u(new T.Vector3()),loStrip:u(new T.Vector4()),loSky:u(new T.Color(0)),loFlood:U.stationEmitters,loDock:u(0),loStrike:U.strikeLight,
      loFlash:U.lightning,loReturn:u(off()),loChase:u(off()),loOccluder:u([off(),off(),off(),off()]),loSpark:u(sparks?.lights[id]||[off(),off()]),loIce:u(0),loEntry:u(off())}
    const seen=new Set()
    group.traverse(m=>{
      const mat=m.material
      if(!mat?.isMeshStandardMaterial||seen.has(mat))return
      seen.add(mat)
      const prev=mat.onBeforeCompile.bind(mat),key=mat.customProgramCacheKey()
      mat.customProgramCacheKey=()=>key+(dock?' optical-gantry':' optical-deck')
      mat.onBeforeCompile=(shader,renderer)=>{
        prev(shader,renderer)
        Object.assign(shader.uniforms,state,lamps)
        shader.vertexShader=vertexDecl+shader.vertexShader.replace('#include <project_vertex>',
          '#include <project_vertex>\nloWorld=(modelMatrix*vec4(transformed,1.)).xyz;')
        shader.fragmentShader=(dock?dockDecl:'')+fragmentDecl+shader.fragmentShader
          .replace('#include <shadowmap_pars_fragment>',shadowChunk)
          .replace('#include <lights_fragment_end>','#include <lights_fragment_end>\n'+(dock?shutters:''))
          .replace('#include <opaque_fragment>',light+'\n#include <opaque_fragment>')
      }
    })
    return state
  })
  const p={},v=new T.Vector3()
  const lampsAt=racer.groups.map(()=>new T.Vector3()),go=lampsAt.map(()=>new T.Vector3())
  const incoming=new T.Vector3(),ray=new T.Vector3(),receiver=new T.Vector3()
  function chase(i,st,out){
    incoming.set(0,0,0)
    receiver.set(0,.69,.26).applyMatrix4(racer.groups[i].matrix)
    for(let j=0;j<racer.groups.length;j++){
      if(i===j||!racer.groups[j].visible||!st.cars[j]||st.cars[j].fall)continue
      ray.copy(lampsAt[j]).sub(receiver)
      const d=ray.lengthSq()
      if(d>225||d<.01)continue
      ray.multiplyScalar(1/Math.sqrt(d))
      const b=-ray.dot(go[j])
      if(b<.58)continue
      // Add the first angular moments of all visible pairs of headlamps.
      const w=3.64*smooth(.58,.94,b)*(1-smooth(81,225,d))/(d+3.9)
      incoming.addScaledVector(ray,w)
    }
    const amount=incoming.length()
    if(amount<.0005){out.w=0;return false}
    incoming.multiplyScalar(1/amount)
    out.set(incoming.x,incoming.y,incoming.z,amount)
    return true
  }
  return (time,st)=>{
    for(let i=0;i<racer.groups.length;i++){
      const group=racer.groups[i]
      lampsAt[i].set(0,.198,-.946).applyMatrix4(group.matrix)
      go[i].set(0,0,-1).applyQuaternion(group.quaternion)
    }
    for(let i=0;i<Math.min(states.length,st.cars.length);i++){
      const {s,t,h,fall,land}=st.cars[i],state=states[i]
      K.at(s,0,p)
      const bands=K.bands(s)
      const lane=bands.length===2&&t>(bands[0][1]+bands[1][0])*.5?bands[1]:bands[0]
      let half=lane?(lane[1]-lane[0])*.5:p.half
      let x=lane?(lane[1]+lane[0])*.5:0
      if(bands.length===2){
        // Each branch grows from a subset of the parent spectrum.
        const z=smooth(0,36,s<3330?Math.min(s-3000,3330-s):3921-s)
        half/=half/10.5+(1-half/10.5)*z
        x=lane===bands[1]?lane[1]-half:lane[0]+half
      }
      state.loNormal.value.set(p.ux,p.uy,p.uz)
      state.loAcross.value.set(p.rx,p.ry,p.rz)
      state.loPivot.value.set(p.x,p.y,p.z).addScaledVector(state.loAcross.value,x)
      if(aurora)aurora.lightAt(s,t,p,state.loSky.value)
      state.loDock.value=1-smooth(70,90,s)
      state.loIce.value=Math.max(st.cars[i].land,st.cars[i].launch)*.86
      state.loEntry.value.w=fall
      if(fall){
        const speed=st.cars[i].tumble?.slot.body.GetLinearVelocity()
        if(speed)v.set(speed.GetX(),speed.GetY(),speed.GetZ()).normalize()
        else v.set(p.fx,p.fy,p.fz)
        state.loEntry.value.set(v.x,v.y,v.z,fall)
      }
      const helix=smooth(1100,1200,s)*(1-smooth(2050,2160,s))
      const roll=smooth(2830,2940,s)*(1-smooth(3430,3510,s))
      const moon=U.moonDir.value
      const raking=state.loNormal.value.dot(moon)
      const depth=moon.x*p.fx+moon.y*p.fy+moon.z*p.fz
      const visible=smooth(-.39,.79,raking-depth)
      // The long pale strip under the auroral rays and the
      // incoming blue horizon put a second highlight on the suit.
      const band=smooth(512,682,s)*(1-smooth(990,1100,s))
      const limb=smooth(3900,4120,s)*(1-smooth(4530,4780,s))
      state.loHigh.value=band+limb
      const broad=band*(.54+.64*Math.min(1,state.loSky.value.g))
      const indirect=0.74*broad+0.47*limb
      const intensity=((helix*.34+roll*.39)*(1-.59*visible)+indirect)*(fall?0:1)
      state.loReturn.value.w=intensity
      if(intensity){
        const a=indirect>0?(band?1.14:1.58):-helix*(.15+.59*state.loAcross.value.dot(moon))-roll*.74
        v.set(p.fx,p.fy,p.fz).multiplyScalar(indirect>0?-0.19:-.72).addScaledVector(state.loNormal.value,indirect>0?0.86:.82)
          .addScaledVector(state.loAcross.value,a).normalize()
        state.loReturn.value.set(v.x,v.y,v.z,intensity)
      }
      const lit=chase(i,st,state.loChase.value)
      if(state.loDock.value>0||intensity||lit){
        const {group,chest,head}=racer.rig[i],bodies=state.loOccluder.value
        v.copy(head.position).applyMatrix4(group.matrix)
        bodies[0].set(v.x,v.y,v.z,.188)
        v.set(0,.317,0).applyQuaternion(chest.quaternion).add(chest.position).applyMatrix4(group.matrix)
        bodies[1].set(v.x,v.y,v.z,.161)
        v.set(0,.346,.207).applyQuaternion(chest.quaternion).add(chest.position).applyMatrix4(group.matrix)
        bodies[2].set(v.x,v.y,v.z,.132)
        v.set(.322,.278,.478).applyMatrix4(group.matrix)
        bodies[3].set(v.x,v.y,v.z,.129)
      }
      const gain=(lane?1.:0.)*(1-smooth(0,10,Math.abs(h)))*(fall?.12:1)
      const wave=road?.echoes?.[i]||0
      state.loStrip.value.set(half,gain*(.63+land*.43+wave*1.28),s-K.FINISH,time)
    }
  }
}
