// Bake the front and the smaller rolls into the same repeating texture on
// load. Integer winding counts keep all four edges seamless at every mip.
// The four channels denote moisture, cirrus, small wind shear and eddies.
export function makeFront(T,R,weather,geo){
  const size=(new URLSearchParams(location.search).get('q')??window.flightCard?.settings?.quality)==='lowest'?1024:2048
  const target=new T.WebGLRenderTarget(size,size,{
    generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter,
    wrapS:T.RepeatWrapping,wrapT:T.RepeatWrapping,depthBuffer:false
  })
  const mat=new T.ShaderMaterial({
    uniforms:{weather},depthTest:false,depthWrite:false,
    vertexShader:`varying vec2 at;
    void main(){ at=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.); }`,
    fragmentShader:`
      varying vec2 at; uniform sampler2D weather;
      void main(){
        // Curl the moisture field with a slowly turning wind. The extra
        // sampling is only paid when we synthesise the front on launch.
        vec2 drift=vec2(textureLod(weather,at+vec2(.45,.76),3.8).r,
          textureLod(weather,at+vec2(.32,.16),4.8).r)-.5;
        vec2 jet=mat2(3.,4.,-4.,3.)*at+.097*drift;
        vec2 gust=vec2(textureLod(weather,jet,3.3).r,
          textureLod(weather,jet.yx+.2,2.82).r)-.5;
        vec2 v=at+0.29*(.037*drift+.0075*gust);
        float base=textureLod(weather,mix(at,v,.33)+vec2(.28,.14),0.).r;
        vec2 roll=mat2(3.,-2.,2.,3.)*v+vec2(-.025,.236);
        float cells=textureLod(weather,roll,1.55).r;
        float waves=textureLod(weather,11.*v+vec2(.204,.815),3.10).r;
        float tear=textureLod(weather,mat2(-24.,13.,-13.,-24.)*v,4.65).r;
        float fine=textureLod(weather,mat2(7.,-9.,9.,7.)*at-.072*drift,3.16).r;
        waves=mix(waves,fine,smoothstep(.35,.78,cells)*.85);
        float density=base*.58+cells*.32+waves*.156+.057*(tear-.5);
        gl_FragColor=vec4(density,base,waves,cells);
      }
    `
  })
  const scene=new T.Scene(),mesh=new T.Mesh(geo,mat)
  mesh.frustumCulled=false;scene.add(mesh)
  const prior=R.getRenderTarget()
  R.setRenderTarget(target)
  R.render(scene,new T.Camera())
  R.setRenderTarget(prior)
  mat.dispose()
  return {value:target.texture,target}
}
// Local geodetic derivatives for displacements in km. Cloud samples are
// intersected at altitude, independent of the camera roll or track attitude.
// The moving observer sees a line of convection over the Gulf of Sidra.
// Lightning arrives in multi-stroke bursts. While driving at racing speed,
// a pair of discharges line up with each view through the missing glass.
function stroke(t) {
  return t<-.03 ? 0 : t<0 ? (t+.03)*(t+.03)*1111 : Math.exp(-14*t)
}
export function discharge(T) {
  const echoes={value:new T.Vector3()},west={value:new T.Vector3()}
  const gulf={value:new T.Vector3()},east={value:new T.Vector3()}
  const ion={value:new T.Vector3()},strait={value:new T.Vector3()},sidra={value:new T.Vector3()}
  const uniforms={echoes,gulf,west,east,ion,strait,sidra}
  const age=Array(5).fill(-Infinity)
  // Brake, reverse or miss the hole entirely and the strike still dies away.
  function onset(i,t,dt) {
    if(!dt||t<-.62||t>1.2||age[i]<-.45)return age[i]=t
    return age[i]=Math.max(age[i]+.77*dt,Math.min(t,age[i]+1.33*dt))
  }
  // Use the incidence direction from the brightest storm to illuminate
  // the exposed undersides of the karts. The return decays with distance.
  function beam(p,h,lamp,lon,lat,strikes) {
    const level=strikes.x+strikes.y+strikes.z
    if(level<.014)return
    const dl=(lon-p.x)*Math.PI/180,phi=lat*Math.PI/180
    const x=6377*Math.cos(phi)*Math.cos(dl),z=6377*Math.sin(phi)
    const e=6377*Math.cos(phi)*Math.sin(dl),n=z*p.w-x*p.z
    const y=x*p.w+z*p.z-6791
    if(y< -841)return
    const inv=1/Math.hypot(e,n,y)
    const power=Math.min(1.3,260000*inv*inv*level)
    if(power>lamp.w)lamp.set((e*h.x-n*h.y)*inv,y*inv,-(e*h.y+n*h.x)*inv,power)
  }
  function thunder(time,dt,st,p,h,lamp) {
    const hit=(time+1.654)%4.1
    const s=st.s
    const a=onset(0,(s-2135.2)/43,dt),b=onset(1,(s-2218.8)/42,dt),c=onset(2,(s-2682.7)/43,dt)
    const straitTime=onset(3,(s-2369.3)/41,dt),last=onset(4,(s-2754.4)/43,dt)
    const sea=(time+3.7)%6.3
    const cycle=(time+5.07)%8.2
    const lit=st.scene!=='night'
    if(st.scene==='storm')echoes.value.set(.83,.39,.08)
    else if(!lit)echoes.value.set(0,0,0)
    else echoes.value.set(stroke(hit)+.64*stroke(hit-.113),.67*stroke(hit-.37)+.43*stroke(hit-.59),.75*stroke(hit-2.18))
    west.value.set(stroke(b)+.63*stroke(b-.104),.75*stroke(b-.202),.53*stroke(b+.196)+.91*stroke(sea-1.9))
    gulf.value.set(.89*stroke(a)+.68*stroke(a-.153)+.48*stroke(c+.064),
      1.08*stroke(a-.238)+.77*stroke(c-.05),.69*stroke(a-.09)+.33*stroke(sea-4.48))
    east.value.set(1.35*stroke(c)+.85*stroke(c-.083),.85*stroke(c-.21)+.77*stroke(cycle-3.57),.8*stroke(c+.17))
    east.value.y+=stroke(last)+.62*stroke(last-.113)
    east.value.z+=.65*stroke(last+.09)+.64*stroke(last-.208)
    ion.value.set(.98*stroke(c+.032)+.66*stroke(c-.082),
      .68*stroke(c-.162),.52*stroke(c+.215)+.34*stroke(c+.109))
    strait.value.set(1.06*stroke(straitTime)+.43*stroke(straitTime-.12),
      .82*stroke(straitTime-.21),.65*stroke(straitTime+.135))
    sidra.value.set(.92*stroke(a-.279)+.81*stroke(b-.243),.72*stroke(a-.335),.7*stroke(a-.167))
    lamp.w=0
    if(!lit){
      west.value.setScalar(0);gulf.value.setScalar(0);east.value.setScalar(0)
      ion.value.setScalar(0);strait.value.setScalar(0);sidra.value.setScalar(0)
    }else if(s>2020&&s<2900){
      beam(p,h,lamp,19.45,39.43,echoes.value)
      beam(p,h,lamp,10.78,30.53,west.value)
      beam(p,h,lamp,14.16,29.75,gulf.value)
      beam(p,h,lamp,18.04,32.24,east.value)
      beam(p,h,lamp,20.31,36.35,ion.value)
      beam(p,h,lamp,9.55,37.92,strait.value)
      beam(p,h,lamp,14.51,32.51,sidra.value)
    }
  }
  return {uniforms,thunder}
}
export const weatherPass=`
uniform float detailMode;
uniform vec3 echoes,west,gulf,east,ion,strait,sidra;
uniform sampler2D front;
vec2 travel(vec3 v,vec2 ll){
  vec2 plane=vec2(v.x,-v.z);
  float e=dot(plane,heading),n=dot(plane,vec2(-heading.y,heading.x));
  float rho=n*subpoint.w+v.y*subpoint.z;
  float x=v.y*subpoint.w-n*subpoint.z;
  float dl=radians(ll.x-subpoint.x),lat=radians(ll.y);
  float a=cos(dl),b=sin(dl),f=cos(lat);
  return .0089932*vec2((a*e-b*x)/max(.2,f),rho*f-sin(lat)*(a*x+b*e));
}
float distanceUp(float inc,float z){
  float low=inc*6371.;
  return (12742.+z)*z/(sqrt(low*low+(12742.+z)*z)+low);
}
vec2 mapSpace(vec2 ll){return ll*vec2(82.,111.)+vec2(.043,.016)*time;}
float clearing(vec2 pos){
  vec2 boot=pos-vec2(13.5,41.);
  float ridge=dot(boot,vec2(.717,.697));
  float italian=exp(-.27*ridge*ridge-.018*dot(boot,boot));
  vec2 delta=pos-vec2(30.87,30.12);
  return .258*italian+.317*exp(-.093*dot(delta,delta));
}
vec2 squall(vec2 ll){
  vec2 p=(ll-vec2(19.45,39.43))*vec2(74.,111.);
  vec3 energy=echoes;
  vec2 dir=vec2(.835,.55);
  float trailing=101.;
  if(ll.x<13.1&&ll.y>=34.43){
    p=(ll-vec2(9.55,37.92))*vec2(88.,111.);
    energy=strait;
    dir=vec2(.945,.327);
  }else if(ll.x>=17.23&&ll.y>33.93&&ll.y<37.69){
    p=(ll-vec2(20.31,36.35))*vec2(89.,111.);
    energy=ion;
    dir=vec2(.637,.771);
    trailing=207.;
  }else if(ll.y<35.8){
    vec2 eye=vec2(14.16,29.75);
    energy=gulf;
    dir=vec2(-.342,.94);
    if(ll.x<12.45){
      eye=vec2(10.78,30.53);
      energy=west;
      dir=vec2(.56,.8285);
    }else if(ll.x>16.1){
      eye=vec2(18.04,32.24);
      energy=east;
      dir=vec2(-.892,-.453);
    }else if(ll.y>=31.2){
      eye=vec2(14.51,32.51);
      energy=sidra;
      dir=vec2(.265,.964);
    }
    p=(ll-eye)*vec2(94.,111.);
  }
  if(dot(p,p)>106276.)return vec2(0.);
  // Ambient crosswind turns the anvil, but its lightning cores
  // stay fixed in the denser parts of the three convection cells.
  vec2 km=mapSpace(ll);
  vec4 curl=textureLod(front,km*.00128+.04,3.44);
  vec2 bend=0.84*(curl.ag-.5)*vec2(122.,82.);
  vec2 scud=mat2(.795,-.607,.607,.795)*p;
  vec2 cloud=p+bend;
  if(ll.x<13.1&&ll.y>=34.43){
    cloud.y+=.00158*scud.x*scud.x-17.;
    cloud.x+=.0011*scud.y*scud.x;
  }
  vec2 a=p-dir*85.,b=p+dir*trailing;
  vec3 range=vec3(dot(p,p),dot(a,a),dot(b,b));
  vec2 left=cloud-dir*85.,right=cloud+dir*trailing;
  vec3 dist=vec3(dot(cloud,cloud),dot(left,left),dot(right,right));
  float supply=dot(vec3(.98,.93,.75),exp(-dist/vec3(3310.,2090.,3080.)));
  vec4 cells=textureLod(front,ll*vec2(.066,.084),.34);
  float gusts=clamp((curl.r-.47)*1.26+.21*curl.a,-.42,.56);
  supply*=1.+gusts;
  vec3 spread=1./(1.+.00205*range);
  float billow=.97+1.09*(.74*(cells.a-.5)+.61*(cells.b-.5)+.34*(curl.r-.5));
  float flash=dot(energy,spread*(.54+1.25*spread));
  flash*=1.-smoothstep(7056.,23716.,min(range.x,min(range.y,range.z)));
  return vec2(clamp(supply*billow,0.,1.),flash);
}
// Moisture at scales from large fronts to individual shafts. Vary the
// wind shear with altitude so windward edges break up in parallax.
// Low decks carry hard windward edges. Higher cells have a raised base
// and a sunlit roll. The highest veil is lit in a separate pass.
vec3 forecast(vec2 pos,float z,float anvil,float clearPatch,float lod){
  vec2 km=mapSpace(pos);
  float shear=smoothstep(.85,9.9,z);
  vec2 flow=vec2(-.39,.16)*z+vec2(3.83,1.4)*shear*1.04;
  vec4 humid=textureLod(front,(km+flow)/1998.,lod);
  float edge=humid.g-humid.a;
  float tuck=smoothstep(.17,.82,humid.w);
  float vane=(humid.b-.49)*(.18-.062*tuck);
  float towering=humid.x+(.358+.185*(humid.w-.44))*anvil-clearPatch;
  float head=towering+vane*(.7+shear)+(.5-humid.w)*.048;
  float dew=smoothstep(.7,1.64+.35*edge,z);
  float veil=smoothstep(1.58,3.78,z);
  float base=humid.g*.4+humid.x*.6+vane*.27;
  float sheet=base+.018*edge-.3*veil-clearPatch;
  // Higher, separate cover over the most humid parts of the front.
  float humidity=max(head-.023,sheet);
  humidity-=.062*(1.-dew);
  return vec3(humidity,humid.g,tuck*.36+humid.b*.64);
}
float wool(vec3 q,float z){
  float valley=q.x-.547-0.36*smoothstep(8.8,14.2,z);
  float floorAt=.86+.64*q.y+.57*q.z;
  float edge=.016+sq(z*.083)*.417;
  float cap=smoothstep(edge-.042,edge+.099,valley);
  return cap*clamp(.099+2.73*valley,0.,1.)*smoothstep(floorAt-.75,floorAt+.43,z);
}
float plume(float base,float micro,float clearPatch){
  return smoothstep(.554,.958,base*.89+micro*.127-clearPatch);
}
vec3 composite(vec2 ll,vec3 N,vec3 d,float dist,vec3 ground,vec3 emission){
  vec2 eye=travel(-d,ll),key=travel(groundMoon,ll)/max(.18,dot(N,groundMoon));
  float inc=max(0.,-dot(d,N));
  vec2 mid=ll+eye*distanceUp(inc,5.);
  vec2 storm=squall(mid);
  float anvil=storm.x,clearPatch=clearing(mid);
  float illumination=storm.y;
  vec2 top=ll+eye*distanceUp(inc,12.);
  vec2 km=mapSpace(mid);
  vec2 dx=dFdx(km),dy=dFdy(km);
  float baseLod=max(0.,.5*log2(max(.01,max(dot(dx,dx),dot(dy,dy)))));
  vec3 upper=forecast(top,12.,anvil,clearPatch,baseLod);
  float cirrus=plume(upper.g,upper.b,clearPatch);
  vec4 eddy=textureLod(front,km*.001073+.135,baseLod);
  float lift=smoothstep(.28,.78,eddy.r);
  anvil*=1.+0.56*(lift-.5);
  float ceiling=10.42+3.48*(eddy.g-.48);
  float shear=eddy.b-.5;
  float transit=1.;
  vec3 value=vec3(0.);
  // A small number of deterministic, stratified sight line samples. No
  // temporal reconstruction. Lower settings still receive self-shadow.
  int samples=detailMode>.5?18:3;
  float dz=12./float(samples);
  float airMass=1./max(.36,inc);
  float lod=max(baseLod,log2(max(1.,.44*dz/max(.08,inc))));
  for(int j=0;j<24;j++){
    if(j>=samples)break;
    float z=12.83-dz*(float(j)+.54+.39*shear);
    vec2 p=ll+eye*distanceUp(inc,z);
    vec3 layer=forecast(p,z,anvil,clearPatch,lod);
    layer.x+=0.132*(eddy.b-.47)*(smoothstep(1.5,7.8,z)-.12);
    layer.x+=0.27*(layer.z-.49)*smoothstep(5.5,10.,z);
    float cap=1.-smoothstep(ceiling-2.34,ceiling+1.22,z);
    float fog=wool(layer,z)*cap;
    float density=1.-exp2(-.44*fog*dz*airMass);
    vec3 cover=forecast(p+key*2.,z+2.,anvil,clearPatch,lod+.37);
    float shade=wool(cover,z+2.)*(1.-smoothstep(ceiling-2.34,ceiling+1.22,z+2.));
    float lightToCloud=clamp(0.93+1.32*(layer.y+layer.z-1.),.42,1.56);
    float gradient=clamp(0.73+(fog-shade)*1.16,0.,1.42);
    float direct=exp(-3.15*shade)*gradient*lightToCloud;
    vec3 source=vec3(.0027,.0041,.0084)+vec3(.046,.067,.100)*direct;
    float light=illumination*(.49+.89*layer.b)*exp(-.043*sq(z-6.));
    vec3 arc=mix(vec3(.26,.295,1.),vec3(.55,.727,1.),smoothstep(.04,1.15,illumination));
    source+=arc*light*6.1;
    source+=sqrt(emission)*vec3(.252,.166,.094)*exp(-z*.165);
    value+=source*(transit*density);
    transit*=1.-density;
  }
  float umbra=forecast(ll+key*5.,5.,anvil,clearPatch,lod).x;
  float shadow=.85*smoothstep(.55,1.01,umbra);
  value+=transit*(ground*(1.-shadow)+emission);
  value=mix(value,vec3(.019,.037,.061)+illumination*vec3(.15,.26,.4),.32*cirrus);
  return mix(value,vec3(.013,.024,.039),.51*smoothstep(1270.,2420.,dist));
}
`
