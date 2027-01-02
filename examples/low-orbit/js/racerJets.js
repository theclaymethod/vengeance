// Finite cylinders around five physical nozzle exits. March the actual ray
// inside each jet so it is still luminous looking up the bell from behind.
export const mainNozzle=[-.083,.024,1];
const jets=[
  // throat centre, expulsion direction, exit radius, maximum length
  [.35,.35,.673,...mainNozzle,.063,1.19],
  [-.561,.194,-.243,-1,.014,-.08,.05,.42],
  [-.561,.194,.195,-1,.014,.08,.05,.42],
  [.561,.194,-.243,1,.014,-.08,.05,.42],
  [.561,.194,.195,1,.014,.08,.05,.42],
];
const vs=`
attribute vec3 jetOrigin;
attribute vec3 jetNormal;
attribute vec3 jetShape;
uniform float rFire[5];
varying vec3 rayStart,rayEye;
varying vec4 jetInfo;
void main(){
  vec3 w=jetNormal;
  vec3 u=normalize(cross(vec3(0.,1.,0.),w)),v=cross(w,u);
  int slot=int(jetShape.x+.5);
  float fuel=rFire[slot],radius=jetShape.y;
  float extent=jetShape.z*(.23+.77*fuel);
  rayStart=position*vec3(radius*1.74,radius*1.74,extent);
  vec3 delta=cameraPosition-(modelMatrix*vec4(jetOrigin,1.)).xyz;
  vec3 eye=delta*mat3(modelMatrix);
  rayEye=vec3(dot(u,eye),dot(v,eye),dot(w,eye));
  vec3 pos=jetOrigin+mat3(u,v,w)*rayStart;
  jetInfo=vec4(radius,extent,fuel,jetShape.x);
  if(fuel<.015) gl_Position=vec4(2.,2.,2.,1.);
  else gl_Position=projectionMatrix*modelViewMatrix*vec4(pos,1.);
}`;
const fs=`
uniform float rWave;
varying vec3 rayStart,rayEye;
varying vec4 jetInfo;
void main(){
  vec3 D=normalize(rayStart-rayEye);
  float r=jetInfo.x,L=jetInfo.y,fuel=jetInfo.z,mode=jetInfo.w;
  float a=max(dot(D.xy,D.xy),1e-6);
  float b=dot(rayStart.xy,D.xy);
  float c=dot(rayStart.xy,rayStart.xy)-r*r*2.89;
  float disc=b*b-a*c;
  if(disc<0.)discard;
  float entry=max(0.,(-b-sqrt(disc))/a);
  float leaving=(-b+sqrt(disc))/a;
  if(D.z>.00001)leaving=min(leaving,(L-rayStart.z)/D.z);
  if(D.z<-.00001)leaving=min(leaving,-rayStart.z/D.z);
  if(leaving<=entry)discard;
  int steps=mode<.5?28:18;
  float stepLength=(leaving-entry)/float(steps);
  vec3 sum=vec3(0.);
  // Trace a short incandescent column INSIDE the bell. The throat ends
  // about .81 exit radii behind the lip. Only count gas visible through
  // the opening, so a side view cannot see through the heat shield.
  vec3 chamber=vec3(0.);
  if(D.z<-.18){
    vec2 hole=(rayStart.xy-D.xy*(rayStart.z/D.z))/r;
    float gate=1.-smoothstep(.72,.91,length(hole));
    if(gate>.001){
      for(int k=0;k<6;k++){
        float u=(float(k)+.5)/6.;
        vec2 p=hole-D.xy*(.81*u/D.z);
        float rho=length(p),width=.31-.098*u;
        float hot=1.-smoothstep(width*.51,width+.087,rho);
        float veil=1.-smoothstep(.21,.62-.31*u,rho);
        float pulse=.92+.08*sin(rWave+u*4.8);
        chamber+=pulse*(vec3(.67,1.68,2.82)*hot+vec3(.041,.21,.45)*veil);
      }
      chamber*=gate*.135/(-D.z);
    }
  }
  for(int i=0;i<steps;i++){
    vec3 p=rayStart+D*(entry+(float(i)+.5)*stepLength);
    float t=p.z/L;
    float x=p.z/r;
    // Stationary compression cells, with hot parcels moving through them.
    // The shear layer remains cooler and catches blue light at the edge.
    float cell=x*(.31+.008*x)-.017*rWave-.075*sin(.71*rWave+mode)+.07*sin(x*.69+.41*rWave);
    float compression=abs(fract(cell)-.5)*2.;
    float band=mix(compression,smoothstep(.0,1.,compression),.36);
    vec2 uv=p.xy/r;
    float phase=2.67*x-rWave+mode;
    uv+=vec2(sin(phase),cos(phase*1.47))*(.014+.18*t*t);
    float rho=length(uv);
    float braid=sin(5.8*uv.x+3.8*x-rWave)*cos(7.1*uv.y-2.4*x+1.27*rWave);
    float fray=(.05+.155*t)*braid+.043*sin(phase*2.8-uv.y*7.86);
    float radius=.49*(1.-.65*t)+.27*band+.12*exp2(-x*1.8);
    float membrane=1.-smoothstep(.013,.087+.087*t,abs(rho-radius+fray));
    float stream=1.-smoothstep(.08,radius+.08,rho+fray);
    float inner=1.-smoothstep(.04,.12+.29*band,rho-.24*fray);
    // The oblique cone walls are hotter than the gas passing through
    // them. Thin walls keep a side view from turning into a uniform cloud.
    float oblique=.05+.356*(1.-compression)*(.96-.47*t)+.019*braid;
    float streak=.012*sin(x*19.+7.4*uv.y+.89*rWave);
    float shock=1.-smoothstep(.014,.092,abs(rho-oblique+streak+fray*(.1+.67*t)));
    float flash=smoothstep(.43,.98,band)*inner;
    float filament=1.-smoothstep(.018,.16,rho-.17*fray);
    // Short incandescent spine downstream of the exit plane. Its length
    // follows the pressure available, independently of the bell's glow.
    float span=(mode<.5?.355:.45)*(.96+.04*sin(1.12*rWave+mode));
    float taper=clamp(t/span,0.,1.);
    float width=.281-.193*taper+.048*compression;
    float spine=(1.-smoothstep(width*.47,width+.045,rho+.12*fray))*(1.-smoothstep(.55,1.,taper));
    float tail=1.-smoothstep(.29,1.04,t+.25*fray);
    float energy=(.61+.53*fuel)*tail;
    float copper=smoothstep(.27,.66,t+.11*braid);
    vec3 hot=mix(vec3(.11,.49,1.27),vec3(1.75,.34,.037),copper);
    vec3 shell=mix(vec3(.041,.36,1.07),vec3(.95,.22,.042),smoothstep(.39,.76,t));
    float tip=1.-smoothstep(.76,.995,t);
    float pulse=1.+.23*sin(phase*.71)+.41*braid;
    vec3 core=mix(vec3(.77,1.01,1.39),vec3(1.82,.56,.118),copper);
    sum+=(hot*(.33*stream+.19*inner)+shell*(.58*membrane)+
      core*(.96*flash+.34*filament+.61*shock))*energy*tip*pulse;
    vec3 whiteHeat=mix(vec3(3.93,3.04,2.39),vec3(.55,1.62,3.10),taper*taper);
    sum+=whiteHeat*spine*(.41+.84*flash+.14*braid);
  }
  gl_FragColor=vec4((sum*stepLength/r+chamber)*fuel,1.);
}`;
export function jetGeometry(T) {
  const g=new T.BoxGeometry(2,2,1);g.translate(0,0,.5);
  const xyz=[],O=[],N=[],params=[],indices=[];
  const centers=[],axis=[];
  for(let k=0;k<5;k++){
    const [x,y,z,x1,y1,z1,r,length]=jets[k];
    const d=new T.Vector3(x1,y1,z1).normalize();
    const centre=new T.Vector3(x,y,z).addScaledVector(d,k?.111:.138);
    centers.push(centre);axis.push(d);
    const base=xyz.length/3;
    xyz.push(...g.attributes.position.array);
    for(let i=0;i<g.attributes.position.count;i++){
      O.push(...centre.toArray());N.push(...d.toArray());params.push(k,r,length);
    }
    for(let n of g.index.array)indices.push(n+base);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geo.setAttribute('jetOrigin',new T.Float32BufferAttribute(O,3));
  geo.setAttribute('jetNormal',new T.Float32BufferAttribute(N,3));
  geo.setAttribute('jetShape',new T.Float32BufferAttribute(params,3));
  geo.setIndex(indices);
  function create(id){
    const fire=new Float32Array(5);
    const points=centers.map(()=>new T.Vector3());
    const uniforms={rFire:{value:fire},rWave:{value:0},rPlume:{value:points}};
    const material=new T.ShaderMaterial({uniforms,vertexShader:vs,fragmentShader:fs,
      transparent:true,depthWrite:false,blending:T.AdditiveBlending});
    const mesh=new T.Mesh(geo,material);mesh.frustumCulled=false;mesh.name='Nozzle discharge';
    function update(g,car,t) {
      const air=Math.min(1,(car.air||0)*2)*(car.fall?0:1);
      // Separation trips both cold-gas valves briefly. The bright pair
      // follows the chassis as it rolls clear of the kerb.
      const trip=car.fall?Math.min(1,car.fall*39)*Math.max(0,Math.min(1,(.36-car.fall)*5)):0;
      // Balance the chassis during the first impulse of a straight hop.
      const pulse=air&&!car.flight&&!car.fall&&Math.abs(car.drift||0)<.15?
        Math.min(1,car.air*36)*Math.max(0,1-Math.max(0,car.air-.052)*7.5):0;
      const recovery=Math.max(.83*pulse,trip,Math.min(1,((car.fall||0)-1.63)*7),Math.min(1,car.recovery*6));
      const power=Math.max(car.boost||0,(car.launch||0)*.84,air*(car.gas||0)*.67,recovery);
      const bias=Math.max(-1,Math.min(1,(car.jet||0)+air*(car.steer||0)*.77));
      const left=Math.max(recovery,bias),right=Math.max(recovery,-bias);
      const brake=air*(car.brake||0)*.8;
      const wave=t*35.5+id*4.91;
      uniforms.rWave.value=wave;
      fire[0]=power*(.965+.035*Math.sin(wave));
      fire[1]=Math.max(left,brake);fire[2]=left;
      fire[3]=Math.max(right,brake);fire[4]=right;
      mesh.visible=Math.max(fire[0],left,right,brake)>=.015;
      for(let j=0;j<5;j++){
        if(fire[j]<.001)continue;
        points[j].copy(centers[j]).addScaledVector(axis[j],j?.073:.109).applyQuaternion(g.quaternion).add(g.position);
      }
    }
    return {mesh,uniforms,update};
  }
  return {create};
}
export const emitterShader=`
uniform float rFire[5];
uniform float rWave;
uniform vec3 rPlume[5];
vec3 jetLight(vec3 pos,vec3 n,vec3 albedo,float rough,float metal,float ao) {
  vec3 energy=vec3(0.);
  for(int i=0;i<5;i++){
    if(rFire[i]>.001) {
      vec3 d=rPlume[i]-pos;
      float d2=dot(d,d);
      vec3 l=d*inversesqrt(d2+.0001);
      float nDotL=max(0.,dot(n,l));
      float power=rFire[i]*(i==0?1.:.59)/(.008+d2);
      vec3 lamp=vec3(.134,.53,1.);
      vec3 body=(.055+.90*albedo)*(.007+.042*nDotL);
      if(metal>.18&&d2<.27){
        vec3 v=normalize(cameraPosition-pos);
        float glint=max(.0,dot(n,normalize(l+v)));
        float mask=1.-smoothstep(.11,.27,d2);
        body+=vec3(.68,.92,1.)*.105*exp2((glint-1.)*(42.+26.*(1.-rough)))*mask*metal;
      }
      energy+=lamp*body*power;
    }
  }
  return energy*(.22+.78*ao);
}`;

