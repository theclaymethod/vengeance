// Timing bridge. A pair of cantilevered sensors frame the sun. The
// graphite radiators fold back above the outer lanes, well outside the
// clearance envelope at the timing line.
import {rigging} from './structures.js'
import {prismPass} from './prism.js'
import {bridgeShadow} from './stationBeam.js'
const vs=`
attribute vec4 coat;
attribute vec2 features;
varying vec4 panel;
varying vec3 N,P;
varying vec3 obj;
varying vec2 info;
varying vec4 skin;
void main(){
  panel=coat;info=features;
  mat3 frame=mat3(instanceMatrix);
  mat3 f=mat3(normalize(frame[0]),normalize(frame[1]),normalize(frame[2]));
  N=f*normal; obj=position;
  vec3 size=vec3(length(frame[0]),length(frame[1]),length(frame[2]));
  vec2 ext=abs(normal.z)>.5?size.xy:(abs(normal.y)>.5?size.xz:size.zy);
  if(info.y>.5){
    ext=size.xy;
    if(abs(normal.y)<.5)ext.x*=3.141593;
    else{ext.y=ext.x;info.y=-1.;}
  }
  skin=vec4(uv,ext);
  P=(instanceMatrix*vec4(position,1.)).xyz;
  gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*(P-cameraPosition),1.);
}`
const fs=`
uniform float time,routeS,sunPower;
uniform vec3 moonDir,sunDir,pivot,axis,zenith;
uniform highp sampler2DShadow beamMap;
uniform mat4 beamTransform;
varying vec4 panel;
varying vec3 N,P;
varying vec3 obj;
varying vec2 info;
varying vec4 skin;
${prismPass}
float bar(float n,float w){
  float b=max(.00001,.5*fwidth(n));
  return clamp(w+b-abs(n),0.,2.*min(w,b))/(2.*b);
}
float strip(float n,float w){
  float b=max(.00001,.5*fwidth(n));
  float d=abs(fract(n+.5)-.5);
  return mix(clamp(w+b-d,0.,2.*min(w,b))/(2.*b),2.*w,smoothstep(.23,.5,b));
}
float randomTile(vec2 id){
  vec3 a=fract(id.xyx*vec3(.0973,.1031,.1073));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
vec3 habitat(vec3 ray,vec3 p){
  float up=dot(ray,zenith);
  float along=dot(ray,cross(zenith,axis));
  float deck=-dot(p,zenith)/min(-.023,up);
  float x=dot(p+deck*ray,axis);
  vec3 lane=mix(vec3(.47,.022,.012),vec3(.32,.14,.02),smoothstep(-9.,-4.,x));
  lane=mix(lane,vec3(.027,.38,.214),smoothstep(-5.,-.5,x));
  lane=mix(lane,vec3(.017,.136,.48),smoothstep(.73,4.,x));
  lane=mix(lane,vec3(.19,.047,.27),smoothstep(5.,11.,x));
  vec3 air=vec3(.011,.016,.029);
  float curve=up+.035-.315*(along-1.);
  air+=vec3(.104,.27,.74)/ (1.+1860.*curve*curve);
  float above=up-.34;
  air+=vec3(.36,.44,.59)/(1.+91.*above*above);
  return mix(air,lane,(1.-smoothstep(9.,11.,abs(x)))*smoothstep(.04,.16,-up));
}
float highlight(vec3 H,vec3 n,float r){
  float t=max(0.,dot(n,H));
  float den=mix(1.,r*r,t*t);
  return min(9.,.25*r*r/(.0008+den*den));
}
void main(){
  vec3 eye=cameraPosition-P;
  float m=length(eye);
  vec3 n=normalize(N),v=eye/m;
  vec3 p=P-pivot;
  vec3 smp=(beamTransform*vec4(P+n*.015,1.)).xyz*.5+.5;
  float open=texture(beamMap,vec3(smp.xy,smp.z-.00011));
  vec2 edges=min(skin.xy,1.-skin.xy)*skin.zw;
  float rim=info.y<-.5?(.5-length(skin.xy-.5))*skin.z:(info.y>.5?edges.y:min(edges.x,edges.y));
  float polish=bar(rim,.0095);
  float socket=info.y>.5?.43+.57*smoothstep(.0,min(.22,skin.w*.31),rim):1.;
  float stop=bar(rim-.063,.008);
  if(info.y>.5&&skin.w>.38)polish+=stop;
  float detail=1.-smoothstep(33.,143.,m);
  vec3 colour=panel.rgb*(.87+.23*info.x);
  float metal=.8-.65*smoothstep(.52,.78,colour.b);
  float rough=.228+.086*info.x;
  int kind=int(panel.a+.5);
  vec3 power=vec3(.0);
  if(kind==2){
    vec2 panelPitch=vec2(ceil(1.7*skin.z)*2.,6.);
    vec2 cell=skin.xy*panelPitch;
    float show=1.-smoothstep(.32,1.,length(fwidth(cell)));
    float drift=(randomTile(floor(cell*.5)+info.x)-.5)*detail;
    float foil=(randomTile(floor(cell)+info.x)-.5)*show;
    float rib=max(strip(cell.y,.027),strip(cell.x,.025));
    float contact=strip(cell.y*.5-.01,.012);
    float tab=strip(cell.y,.079)*strip(cell.x+.5,.081);
    float grid=strip(cell.x*5.,.066);
    float bow=sin(2.8*obj.y+info.x*3.)*.071+drift*.116;
    n=normalize(n+axis*(foil*.135+bow)+zenith*(drift*.17+.05*foil));
    colour*=(.74+.44*drift+.47*foil)*vec3(1.,.93+.27*foil,.84+foil);
    colour=mix(colour,vec3(.023,.018,.01),rib);
    colour=mix(colour,vec3(.82,.53,.18),min(1.,contact+tab+grid*.18));
    colour*=.28+.72*smoothstep(.024,.051,rim);
    rough=.215+.09*drift;
    metal=.94;
    power+=colour*(.059+.092*contact)*open;
  }
  vec3 refl=reflect(-v,n);
  float back=1.-max(0.,dot(v,n));
  float key=max(0.,dot(n,moonDir))*open;
  vec3 base=mix(vec3(.041),colour,metal);
  vec3 diffuse=colour*(1.-.69*metal);
  vec3 moon=vec3(.74,.84,1.14)*key;
  vec3 sun=vec3(1.,.54,.174)*max(0.,dot(n,sunDir))*sunPower;
  vec3 horizon=habitat(refl,p);
  float gloss=highlight(normalize(moonDir+v),n,rough);
  float blaze=highlight(normalize(sunDir+v),n,rough);
  vec3 result=diffuse*(vec3(.018,.026,.047)+moon*.73+sun*1.6);
  result+=base*(moon*.48*gloss+sun*blaze*1.1);
  result+=mix(base,vec3(.9),back*back*back)*horizon;
  result+=polish*(.074+key*.39)*vec3(.6,.74,.88);
  result=result*socket+power;
  if(kind==1){
    // A chamfered, ceramic retroreflector in a dark socket. Integrate the
    // checks over a pixel so the pattern survives the fast approach.
    vec2 mark=skin.xy*floor(skin.zw/.402+.5);
    float fading=1.-smoothstep(.32,1.6,max(fwidth(mark.x),fwidth(mark.y)));
    float x=2.*strip(.5*mark.x-.25,.25)-1.;
    float y=2.*strip(.5*mark.y-.25,.25)-1.;
    float ink=.5+.5*x*y*fading;
    float split=max(strip(mark.x,.019),strip(mark.y,.019));
    vec3 field=mix(vec3(.011,.016,.018),vec3(.707,.75,.784),ink);
    field*=.91+.09*strip(mark.y*8.,.23);
    result=field*(.12+key*.84)*(1.-.83*split)+.073*result+vec3(.19,.26,.32)*polish;
  }
  if(kind==3){
    float hit=smoothstep(4830.,4896.,routeS);
    float warm=1.-smoothstep(4896.,4910.,routeS);
    vec3 emitter=mix(vec3(.63,.85,1.),panel.rgb,warm);
    vec2 diodes=skin.xy*max(vec2(1.),floor(skin.zw*11.));
    vec2 q=fract(diodes)-.5;
    float cup=1.-smoothstep(.07,.46,length(q));
    float grille=max(strip(diodes.x,.048),strip(diodes.y,.048));
    float resolve=1.-smoothstep(.52,1.6,length(fwidth(diodes)));
    float diode=mix(.69,(.33+1.81*cup)*(1.-.81*grille),resolve);
    result+=emitter*(1.6+hit*5.9)*diode;
  }
  if(kind==4)result+=panel.rgb*(.19+1.38*smoothstep(.22,.77,sin(time*6.+info.y)));
  if(kind==5&&info.y<-.5){
    vec2 uv=skin.xy*2.-1.;
    float lens=length(uv);
    vec3 cap=normalize(n+.61*uv.x*axis+.61*uv.y*zenith);
    vec3 ray=reflect(-v,cap);
    float focus=highlight(normalize(v+moonDir),cap,.29);
    float ring=bar(lens-.816,.065);
    result=mix(vec3(.004,.011,.018),vec3(.066,.097,.119),ring);
    result+=vec3(.091,.24,.4)*bar(lens-.592,.028);
    result+=habitat(ray,p)*.47+vec3(.051,.121,.135)*focus;
  }
  if(kind!=3){
    vec3 toLamp=vec3(0.,4.64,0.);
    toLamp=sign(dot(p,axis))*11.23*axis+toLamp.y*zenith+cross(axis,zenith)*1.31-p;
    float dist2=dot(toLamp,toLamp);
    vec3 L=normalize(toLamp);
    float energy=1.33/(.31+dist2)*(1.-smoothstep(18.,39.,dist2));
    float fill=.077+max(.0,dot(L,n));
    vec3 bounce=mix(vec3(1.,.59,.28),vec3(.68,.86,1.),smoothstep(4895.,4904.,routeS));
    result+=energy*bounce*(diffuse*fill+.041+base*highlight(normalize(L+v),n,.32)*fill);
  }
  if(sunPower>.2){
    vec3 spectrum=prismCast(zenith,axis,sunDir,p,0.);
    result+=spectrum*sunPower*(.17+2.7*colour);
  }
  #ifdef MIRROR_GANTRY
    // Transfer visibility from the orbital probe to the tangent mirror
    // as the bridge enters the near part of the road.
    float coverage=smoothstep(4818.,4839.,routeS)*(1.-smoothstep(4908.,4916.,routeS));
    gl_FragColor=vec4(result*.78,coverage);
  #else
    gl_FragColor=vec4(result,1.);
  #endif
}`
export async function build({T,K,U,R}){
  const V=(...a)=>new T.Vector3(...a)
  const c=K.at(K.FINISH)
  const origin=V(c.x,c.y,c.z),X=V(c.rx,c.ry,c.rz),Y=V(c.ux,c.uy,c.uz),Z=V(-c.fx,-c.fy,-c.fz)
  const P=(x,y,z)=>origin.clone().addScaledVector(X,x).addScaledVector(Y,y).addScaledVector(Z,z)
  const {block,tube,finish}=rigging(T)
  const mat=new T.ShaderMaterial({vertexShader:vs,fragmentShader:fs,uniforms:{
    ...U,axis:{value:X},zenith:{value:Y},pivot:{value:origin}
  }})
  const [porcelain,titanium,black,copper,brass,safety,hot,ice]=
    [0xe8e5dc,0x818e9e,0x171824,0x995b2b,0xc68736,0xefa314,0xff6329,0xe5f4ff].map(k=>new T.Color(k))
  function plate(x,y,z,w,h,d,col=titanium,i=0,a=0,dip=0){
    const hinge=Y.clone().applyAxisAngle(Z,a)
    block(P(x,y,z),X.clone().applyAxisAngle(Z,a).applyAxisAngle(hinge,dip).multiplyScalar(w),
      hinge.clone().multiplyScalar(h),Z.clone().applyAxisAngle(hinge,dip).multiplyScalar(d),col,i)
  }
  function tie(a,b,w,col=titanium,k=0,type){
    tube(P(...a),P(...b),w,col,k,1,type)
  }
  function pin(x,y,z,diam,length,pigment=black,i=0){
    tie([x,y,z-length*.5],[x,y,z+length*.5],diam,pigment,i,'hub')
  }
  const lenses=[]
  for(const sign of [-1,1]){
    const x=sign*11.23
    const bend=sign*10.3
    // Triangular bases bolted to the girder below the optical edge.
    plate(x,-.64,0,1.68,1.06,3.2,black)
    for(const z of [-1.37,1.37]){
      plate(x,-.72,z,1.8,.71,.21,porcelain)
      plate(x,-.23,z,1.48,.17,.27,safety)
      tie([x,-.87,z],[sign*9.27,-.22,z],.21)
    }
    plate(x,2.03,0,1.24,5.23,1.06,titanium)
    plate(x,2.2,.59,1.03,4.56,.28,black)
    plate(x,2.16,.772,.8,4.43,.094,porcelain,1)
    plate(x-.595*sign,2.11,.67,.074,4.1,.086,ice,3)
    for(const z of [-.38,.38]){
      tie([x,3.31,z],[bend,6.58,z],.36,porcelain)
      tie([bend,6.44,z],[sign*8.23,8.22,z],.29,titanium)
      tie([x+1.36*sign,.47,z],[x+1.23*sign,6.46,z],.18)
      tie([x+1.23*sign,6.46,z],[sign*7.92,9.18,z],.23,porcelain)
      for(let j=0;j<6;j++){
        const a=x+1.27*sign,b=x+.26*sign
        const lean=k=>b-sign*1.1*Math.min(1,Math.max(0,(k-4)/2))
        tie([j%2?a:lean(j),j+.24,z],[j%2?lean(j+1):a,j+1.24,z],.126)
      }
      tie([bend,6.44,z],[sign*12.46,6.48,z],.24,copper)
      tie([bend,6.44,z],[sign*10.39,7.7,z],.16,black)
      tie([sign*9.37,7.22,z],[sign*10.33,7.72,z],.165,titanium)
      tie([sign*9.37,7.22,z],[sign*8.93,8.51,z],.11,copper)
    }
    // Timing optics face inwards across the line.
    plate(x,.73,.8,.79,.75,.48,black)
    pin(x,.73,1.091,.66,.11,titanium)
    pin(x,.73,1.172,.485,.073,black)
    pin(x,.73,1.216,.314,.024,black,5)
    for(const j of [-1,1]){
      const q=x-.601*sign
      tie([q,1.34,j*.326],[q,4.12,j*.326],.136,copper)
      tie([q,.27,j*.325],[q,1.41,j*.325],.188,porcelain)
      for(const y of [1.36,1.53,2.72,4.08])tie([q,y-.041,j*.326],[q,y+.041,j*.326],.224,black)
      for(const y of [.62,.8,1.06,3.56])plate(x-.692*sign,y,j*.325,.163,.113,.194,titanium)
    }
    for(let j=0;j<6;j++){
      plate(x-.647*sign,1.71+j*.168,0,.083,.081,.441,black)
      plate(x-.677*sign,1.71+j*.168,0,.094,.029,.382,copper)
    }
    plate(x,4.64,.21,1.81,.92,1.34,titanium)
    plate(x,4.64,.88,1.68,.786,.1,black)
    for(const y of [4.202,5.078])plate(x,y,1.01,1.85,.069,.45,porcelain)
    for(const side of [-1,1]){
      plate(x+side*.893,4.64,.99,.037,.866,.48,black)
      for(const y of [4.3,4.98])pin(x+side*.81,y,.95,.062,.167,brass)
    }
    for(let k=0;k<2;k++){
      const y=6.49+1.71*k,ax=k?sign*8.2:bend
      pin(ax,y,0,.63,1.11,black)
      pin(ax,y,.58,.51,.18,copper)
      pin(ax,y,.72,.25,.15,porcelain)
      plate(x+sign*.64,.83+2.29*k,.41,.54,1.1,.62,black)
      for(let g=-3;g<=3;g++)plate(x+sign*.64,.83+2.29*k+.132*g,.74,.51,.052,.079,titanium)
    }
    for(let k=-1;k<2;k++){
      plate(x+.50*k,4.64,.945,.437,.632,.067,copper)
      plate(x+.50*k,4.64,.98,.387,.58,.04,k?hot:ice,3)
      lenses.push([P(x+.50*k,4.64,1.11),k])
    }
    // The radiators repeat the gold foils of the launch cradle.
    const wheel=sign*13.08
    pin(wheel,3.18,.0,2.29,1.15,titanium)
    pin(wheel,3.18,.64,1.92,.3,black)
    pin(wheel,3.18,.844,1.35,.12,titanium)
    pin(wheel,3.18,.932,.92,.18,black)
    pin(wheel,3.18,1.01,.85,.05,titanium)
    pin(wheel,3.18,1.06,.68,.095,black)
    pin(wheel,3.18,1.12,.45,.12,copper)
    pin(wheel,3.18,1.19,.32,.047,black)
    pin(wheel,3.18,1.216,.29,.044,black,5)
    for(let j=0;j<18;j++){
      const a=j*Math.PI/9
      plate(wheel+.57*Math.sin(a),3.18+.57*Math.cos(a),.921,.073,.193,.078,j%3?black:copper,0,-a)
    }
    for(let j=0;j<8;j++){
      const a=j*Math.PI/4
      pin(wheel+.78*Math.sin(a),3.18+.78*Math.cos(a),.793,.127,.167,porcelain)
    }
    for(let j=0;j<5;j++){
      const a=-sign*(.109+.274*j)
      const p=(w,h)=>[wheel+w*Math.cos(a)-h*Math.sin(a),3.18+h*Math.cos(a)+w*Math.sin(a)]
      const mast=(d,z=.0)=>[...p(0,d),z]
      tie(mast(.81),mast(9.47),.149,copper)
      const tilt=sign*(.081+j*.091)
      const point=(y,depth)=>[...p(Math.sin(tilt)*depth,y),Math.cos(tilt)*depth]
      for(let i=0;i<3;i++){
        const y=5.2+i*1.54,b=.24+y*.192
        plate(...point(y,.0),b,1.41,.18,black,0,a,tilt)
        plate(...point(y,.101),b-.1,1.32,.086,brass,2,a,tilt)
        plate(...point(y+.61,.153),b-.046,.067,.058,titanium,0,a,tilt)
        for(const h of [-1,1]){
          plate(...point(y+h*.72,.067),.31,.147,.18,titanium,0,a,tilt)
          const loc=h*(b*.5-.023)
          plate(...p(loc*Math.cos(tilt),y),-loc*Math.sin(tilt),.052,1.46,.235,porcelain,0,a,tilt)
        }
      }
      tie(mast(1.16,.07),mast(1.64,.07),.29,black)
      tie(mast(1.64,.07),mast(1.71,.07),.337,porcelain)
      tie(mast(3.41,.07),mast(4.53,.07),.276,titanium)
      tie(mast(4.19,.07),mast(4.34,.07),.322,black)
      tie(mast(1.66,-.06),mast(4.16,-.36),.088,porcelain)
      tie(mast(3.43,.06),mast(4.37,-.36),.112,copper)
      if(j<4){
        for(const y of [2.31,4.27,8.95]){
          const b=a-sign*.274
          tie(mast(y,-.12),[wheel-y*Math.sin(b),3.18+y*Math.cos(b),-.12],.055,black)
        }
      }
      pin(...p(0,9.26),.043,.23,.28,ice,4)
      tie(mast(1.28,.16),mast(4.43,.16),.064,porcelain)
    }
  }
  for(const z of [-.38,.38]){
    for(const y of [8.14,9.16])tie([-8.55,y,z],[8.55,y,z],.209,porcelain)
    for(let j=0;j<18;j++){
      const x=(j-9)*.922
      tie([x,j%2?8.16:9.16,z],[x+.922,j%2?9.16:8.16,z],.1,titanium)
      if(j%3===0)tie([x,8.16,z],[x,9.16,-z],.15)
    }
  }
  // A fine uninterrupted strip is legible before the truss resolves.
  plate(0,8.04,.17,16.87,.279,.74,black)
  plate(0,8.046,.58,16.23,.116,.12,ice,3)
  plate(0,8.63,.61,7.16,1.39,.585,black)
  plate(0,8.68,.919,6.84,1.21,.105,porcelain,1)
  for(const sign of [-1,1]){
    const at=x=>x*sign
    plate(at(3.5),8.66,.968,.114,1.52,.073,titanium)
    for(const y of [8.16,9.13]){
      pin(at(3.5),y,1.019,.076,.061,porcelain)
      for(let k=0;k<6;k++){
        const x=at(3.79+.827*k)
        tie([x-.105,y,.38],[x+.105,y,.38],.321,black)
        tie([x-.067,y,.38],[x+.067,y,.38],.332,titanium)
        tie([x,y,.38],[x,y,-.38],.132,copper)
      }
    }
    for(let k=0;k<3;k++){
      const x=at(4.42+1.591*k)
      plate(x,8.12,.64,.844,.62,.82,titanium)
      plate(x,8.1,1.08,.73,.5,.176,black)
      plate(x,8.125,1.16,.586,.312,.072,ice,3)
      lenses.push([P(x,8.13,1.28),0])
      plate(x,8.43,.876,.97,.071,.936,porcelain)
      plate(x,8.12,.672,1.39,.19,.156,copper)
    }
  }
  const {root,proxy:cubeRoot}=finish(mat,true)
  const shade=bridgeShadow(T,R,P(0,5,0),Y,root,mat)
  root.name='Timing beam'
  function update(t,dt,st){
    root.visible=st.s>3430||st.scene==='gate'&&dt>0
    cubeRoot.visible=st.s>4600
  }
  return {root,cubeRoot,update,shade,lenses,Z}
}
