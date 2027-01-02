// Field-aligned curtains above the first sequence of sweeping turns.
// Knots are [road station, horizontal offset, foot above road centre, height,
// excitation, optional distance from the faint lower skirt to the crest].
// The curves live in world space and can double back in a fold.
const primary=[
  [
    [270,106,-22,112,0],[341,75,-14,84,.42],[394,67,-15,97,.82],
    [442,36,1,79,.76],[469,48,6,62,.82],[486,30,5,56,.61],
    [511,41,4,69,.52],[531,75,-2,93,.72],[577,54,-4,86,.86],
    [608,64,-17,94,.66],[677,96,-24,100,.28],[704,129,-24,93,0]
  ],[
    [352,-93,-25,125,0],[385,-51,-12,76,.67],[403,-35,-9,58,.79],
    [433,-46,-7,64,.55],[459,-35,-6,57,.38],[507,-36,-8,65,.66],
    [536,-26,-1,61,.76],[558,-38,-4,64,.53],[582,-34,-6,78,.37],
    [594,-46,-7,93,.54],[628,-55,-8,86,.74],[670,-75,-6,82,0]
  ],[
    // The fold actually traversed by the driver. Its brighter, steeper
    // leading edge crosses both rails at an oblique angle.
    [575,112,-24,122,0],[610,67,-9,103,.42],[640,30,-4,73,.73],
    [661,28,2,54,.62],[689,54,6,56,.63],[701,41,8,57,.52],
    [692,32,2,54,.38,2.8],[702,21,-3.8,53,.72,7.1],[718,1,-9.5,65,.60,3.2],
    [730,-25,-6.6,63,.92,.5],[742,-62,-4,66,.95],[758,-88,-7,71,.82],
    [775,-82,-7,66,.54],[789,-55,-4,70,.55],[819,-73,9,105,.21],[861,-136,5,127,0]
  ],[
    [707,78,6,58,0],[742,51,7,55,.49],[763,24,11,58,.53],
    [804,25,17,62,.61],[848,29,7,65,.43],[880,47,5,82,.19],
    [940,68,1,94,.09],[974,84,-4,84,.36],[1023,69,-9,88,0]
  ],[
    [800,-132,-25,112,0],[825,-60,-8,97,.53],[851,-35,-8,74,.75],
    [884,-38,-4,72,.45],[918,-30,-2,69,.16],[944,-44,1,97,.23],
    [998,-50,2,92,.49],[1015,-28,-3,82,.57],[1043,-34,-1,72,.69],
    [1085,-61,4,81,.81],[1133,-40,6,71,.32],[1148,-46,-3,68,.04],[1166,-62,-8,66,.13],
    [1196,-90,-4,86,.29],[1261,-137,-6,75,0]
  ],[
    [991,164,-33,101,0],[1042,107,-19,126,.39],[1091,51,2,81,.63],
    [1124,39,6,61,.75],[1140,46,6,73,.74],[1156,24,-1,66,.44],
    [1198,36,-14,68,.41],[1235,53,-11,71,.46],[1247,86,-13,70,0]
  ]
]
const secondary=[
  [[325,142,-24,104,0],[393,137,-9,95,.25],[436,103,-8,131,.36],
   [474,114,-11,105,.26],[513,78,-10,97,.29],[566,102,-17,130,0]],
  [[384,-113,-23,128,0],[420,-83,-2,90,.28],[467,-78,3,103,.34],
   [533,-62,1,97,.24],[563,-63,4,108,.32],[616,-105,-8,94,0]],
  [[601,126,-20,142,0],[665,72,-22,119,.33],[711,64,8,95,.18],
   [734,48,12,75,.23],[750,38,15,76,.16],[783,43,20,81,.14],[807,73,24,89,0]],
  [[729,-121,-8,144,0],[773,-106,-3,107,.29],[822,-83,-9,124,.35],
   [844,-69,-2,92,.12],[882,-75,6,96,.17],[934,-96,11,134,0]],
  [[949,198,-33,150,0],[1006,138,-13,128,.35],[1052,149,-16,139,.21],
   [1100,77,-6,122,.32],[1144,65,-4,104,.28],[1178,93,-6,123,0]]
]

const {cos,sin,hypot,max,min}=Math
function smooth(a,b,x){
  const t=min(1,max(0,(x-a)/(b-a)))
  return t*t*(3-2*t)
}
function cubic(a,b,c,d,u){
  return b+.5*u*(c-a+u*(2*a-5*b+4*c-d+u*(3*(b-c)+d-a)))
}

// The temporal motion is slow along the field and faster across it. Use a
// periodic turbulence spectrum with independent seeds for excitation,
// striations, electron energy and motion. Mips integrate unresolved rays.
function spectrum(T){
  const n=2048,data=new Uint8Array(n*4)
  let seed=817271
  function rand(){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    return seed/4294967296
  }
  function band(cycle,axis,weight){
    const noise=Float32Array.from({length:cycle},()=>rand()-.5)
    for(let i=0;i<n;i++){
      const x=i*cycle/n,k=x|0
      axis[i]+=weight*cubic(noise[(k+cycle-1)%cycle],noise[k],noise[(k+1)%cycle],noise[(k+2)%cycle],x-k)
    }
  }
  const channels=[
    [[5,.61],[13,.54],[26,.26],[48,.19]],
    [[53,.47],[141,.42],[327,.32],[731,.26],[1019,.13]],
    [[11,.49],[27,.42],[67,.29],[107,.23]],
    [[4,.37],[19,.52],[49,.26],[83,.21]]
  ]
  for(let j=0;j<4;j++){
    const v=new Float32Array(n)
    for(const [cycle,weight] of channels[j])band(cycle,v,weight)
    for(let i=0;i<n;i++)data[i*4+j]=Math.round(255*min(1,max(0,.5+v[i])))
  }
  const tex=new T.DataTexture(data,n,1)
  tex.wrapS=T.RepeatWrapping
  tex.magFilter=T.LinearFilter
  tex.minFilter=T.LinearMipmapLinearFilter
  tex.generateMipmaps=true
  tex.needsUpdate=true
  return tex
}

// Rasterise the individual crossings of an optically thin folded curtain.
// The slope and curvature at each footpoint allow the shader to differentiate
// its moving surface and taper the tangent before overlapping folds pile up.
function sheets(T,K){
  const positions=[],columns=[],arcs=[],bend=[],indices=[],lights=[]
  const fringe=[]
  let seed=0,coarse=0
  for(const sheet of [...primary,...secondary]){
    if(seed===primary.length)coarse=indices.length
    const knots=sheet.map(([s,t,h,height,energy,skirt=0])=>{
      const p=K.at(s),r=t/hypot(p.fx,p.fz)
      return [p.x-p.fz*r,p.y+h,p.z+p.fx*r,height,energy,s,skirt]
    })
    const curve=[]
    for(let j=1;j<knots.length;j++){
      const b=knots[j-1],c=knots[j],a=knots[j-2]||b,d=knots[j+1]||c
      const steps=max(6,Math.ceil(2.12*hypot(b[0]-c[0],b[2]-c[2])))
      for(let i=0;i<steps;i++)curve.push(b.map((v,k)=>cubic(a[k],v,c[k],d[k],i/steps)))
    }
    curve.push(knots.at(-1))
    const origin=seed*78.21+17.3
    let length=0,last=0
    for(let i=0;i<curve.length;i++){
      const a=curve[i-1]||curve[i],b=curve[i],c=curve[i+1]||curve[i]
      const dx=c[0]-a[0],dz=c[2]-a[2],norm=max(.01,hypot(dx,dz))
      length+=hypot(b[0]-a[0],b[2]-a[2])
      const arc=origin+length
      const rear=curve[max(0,i-9)],front=curve[min(curve.length-1,i+9)]
      const slope0=Math.atan2(b[2]-rear[2],b[0]-rear[0])
      const slope1=Math.atan2(front[2]-b[2],front[0]-b[0])
      const gain=max(0,b[4])*Math.exp(-7.3*(1-cos(slope1-slope0)))
      const j=positions.length/3
      const ax=b[0]-a[0],az=b[2]-a[2],bx=c[0]-b[0],bz=c[2]-b[2]
      const kappa=2*(ax*bz-az*bx)/max(.0001,hypot(ax,az)*hypot(bx,bz)*norm)
      for(let top=0;top<=1;top++){
        positions.push(b[0],b[1],b[2])
        columns.push(-dz/norm,dx/norm,b[3],gain)
        arcs.push(arc,top?.96:.012,seed*1.62,b[5])
        bend.push(kappa,(c[1]-a[1])/norm,max(0,b[6]))
      }
      if(i)indices.push(j-2,j,j-1,j,j+1,j-1)
      if(seed===2&&i%3!==1&&Math.abs(b[5]-718)<14)
        fringe.push({b,arc,nx:-dz/norm,nz:dx/norm,phase:seed*1.62})
      if(length-last>=6){
        lights.push({x:b[0],y:b[1]+b[3]*.096+max(0,b[6])*.77,z:b[2],e:gain*(length-last),u:arc,
          nx:-dz/norm,nz:dx/norm,phase:seed*1.62})
        last=length
      }
    }
    seed++
  }
  // Resolve a small volume around the crossing into individual field lines.
  // A round cross section keeps their location fixed under parallax.
  let state=819277
  function random(){
    state=(Math.imul(1664525,state)+1013904223)>>>0
    return state/4294967296
  }
  for(const {b,arc,nx,nz,phase} of fringe){
    const offset=17*(random()-.5)
    const radius=.069+.162*random()**2
    const height=b[3]*(.38+.24*random())
    const y=b[1]+.1+1.6*random()+max(0,b[6])*.77
    const inclination=-1-random()
    const gain=(.44+.56*random())*(1-smooth(8,14,Math.abs(b[5]-718)))
    const start=positions.length/3
    for(let i=0;i<6;i++){
      const azimuth=i*Math.PI/3
      const dx=cos(azimuth),dz=sin(azimuth)
      for(let top=0;top<=1;top++){
        positions.push(b[0]+offset*nx+radius*dx,y,b[2]+offset*nz+radius*dz)
        columns.push(nx,nz,height,gain)
        arcs.push(arc,top?.92:.045,phase,inclination)
        bend.push(-dz,dx,0)
      }
      const j=start+2*i,k=start+2*((i+1)%6)
      indices.push(j,k,j+1,k,k+1,j+1)
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geo.setAttribute('curtain',new T.Float32BufferAttribute(columns,4))
  geo.setAttribute('arc',new T.Float32BufferAttribute(arcs,4))
  geo.setAttribute('bend',new T.Float32BufferAttribute(bend,3))
  geo.setIndex(indices)
  return {geo,lights,coarse,count:indices.length}
}
const vertexShader=`
uniform float clock;
uniform float intensity;
uniform sampler2D lanes;
attribute vec4 curtain;
attribute vec4 arc;
attribute vec3 bend;
varying vec4 profile;
varying vec4 path;
varying float skirt;
void main(){
  vec3 footprint=position-cameraPosition;
  float range=dot(footprint.xz,footprint.xz);
  if(range>30276.){
    gl_Position=vec4(0.,0.,1.,0.);
    return;
  }
  bool filament=arc.w<0.;
  float s=arc.x;
  vec2 outward=curtain.xy;
  float phase=arc.z;
  vec3 t=vec3(.078*s-.46*clock+phase,.213*s+.62*clock-.7*phase,.42*s-.68*clock+phase);
  vec2 packet=vec2(.029*s+.39*clock+phase,.053*s-.274*clock-.37*phase);
  float gust=dot(sin(packet),vec2(.84,.51));
  float derivative=dot(cos(packet),vec2(.02436,.02703));
  t+=gust*vec3(.49,-.81,1.18);
  vec3 sw=sin(t);
  float breath=sin(.041*s+.53*clock-1.4*phase+.37*gust);
  float turn=sin(.037*s-.24*clock);
  vec3 p=position;
  float sway=dot(sw,vec3(1.9,.61,.23));
  vec2 ripple=sw.yx+vec2(.19*s+.13*clock,.087*s-.32*clock);
  float curl=dot(sin(ripple),vec2(.63,.37));
  vec2 rate=cos(t.yx)*(vec2(.213,.078)+derivative*vec2(-.81,.49))+vec2(.19,.087);
  float differential=dot(cos(ripple)*rate,vec2(.63,.37));
  sway+=1.02*arc.y*curl;
  p.xz+=outward*sway;
  float localHeight=.74*curtain.z*(1.+.11*breath+.053*sw.y);
  float bottom=curtain.z*dot(sw,vec3(.016,.011,.004));
  vec3 fluxLine=vec3(-.158+.036*turn,1.,.083+.026*turn);
  if(filament)fluxLine.xz+=vec2(.06,-.038)*(arc.w+1.5);
  p+=fluxLine*(arc.y*localHeight+bottom);
  fluxLine.xz+=outward*(1.02*curl/localHeight);
  vec3 axis=cross(fluxLine,p-cameraPosition);
  float d2=dot(axis,axis);
  axis*=inversesqrt(max(.001,d2));
  float through=.52*smoothstep(1.,81.,d2)+.48*smoothstep(49.,729.,d2);
  through*=1.-smoothstep(5776.,24964.,d2);
  through*=1.-.79*smoothstep(.04,.23,abs(bend.x));
  if(filament)through=smoothstep(1.,16.,d2)*(1.-smoothstep(289.,1156.,d2));
  if(through*curtain.w<.0006){
    gl_Position=vec4(0.,0.,1.,0.);
    return;
  }
  float twist=.036*.037*cos(.037*s-.24*clock);
  vec2 gradient=vec2(outward.y,-outward.x)*(1.-sway*bend.x)+outward*dot(cos(t),vec3(.1482,.12993,.0966)+derivative*vec3(.931,-.4941,.2714))
        +vec2(1.,.722)*twist*localHeight*arc.y;
  gradient+=outward*(1.02*arc.y*differential);
  float ratio=dot(gradient,axis.xz)+axis.y*bend.y;
  // The projected width to the nearest grazing edge varies with the
  // square of its directional derivative and the inverse curvature.
  float curvature=bend.x*(1.-sway*bend.x)-dot(sw,vec3(.01156,.0277,.04057));
  float projected=ratio*ratio/(.018+sqrt(d2)*(.02+.82*abs(curvature)+.23*abs(bend.x)));
  if(!filament)through*=.047+.953*smoothstep(.002,.123,projected);
  float nearField=1.-smoothstep(64.,625.,d2);

  float along=s+dot(sw,vec3(.86,.25,.075));
  float u=along*.00266+.00054*gust;
  vec4 a=textureLod(lanes,vec2(u+.00264*clock,.5),0.);
  vec4 b=textureLod(lanes,vec2(u*.717-.00417*clock+.0057*(a.a-.5),.5),0.);
  float rays=.62*a.g+.38*b.g;
  float excitation=1.+.115*sw.x+.09*breath+.08*sw.y;
  float flow=smoothstep(.23,.77,a.r*.71+b.a*.29);
  float density=(.021+1.42*flow)*(.16+2.81*rays*rays)*(.36+.91*b.a);
  float greenScale=arc.y*(1.22-.42*b.b)+.012*(a.b-.5)+.004*(rays-.5);
  float power=curtain.w*intensity*through*excitation;
  skirt=.88*bend.z/localHeight;
  density+=.42*nearField;
  greenScale+=.005*nearField;
  profile=vec4(greenScale,.217*power*density,.024+.58*b.r,21.6-12.3*a.b);
  path=vec4(ratio,arc.y,u*1.86+.0021*clock+.0021*b.b,nearField);
  if(filament){
    profile=vec4(greenScale,.051*power*(.64+.55*flow)*(.24+2.66*rays*rays),0.,0.);
    path.x=dot(vec2(bend.y,-bend.x),axis.xz);
    path.w=-1.;
  }
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`
const fragmentShader=`
varying vec4 profile;
varying vec4 path;
varying float skirt;
uniform sampler2D lanes;
void main(){
  float h=profile.x;
  if(path.w<0.){
    // Integrate a Gaussian cylinder across the projected cross section.
    float ray=exp2(-6.53*path.x*path.x-7.9*max(0.,h-.12));
    ray*=smoothstep(.065,.145,h)*(1.-smoothstep(.48,.92,path.y));
    gl_FragColor=vec4(vec3(.085,.83,.42)*(ray*profile.y),1.);
    return;
  }
  // Inclination of neighbouring rays changes across the curtain.
  // Its low border follows excitation on the same field lines.
  float rayPhase=path.z+0.00720*(h-.12)*(.73-.16*profile.w);
  vec4 beam=texture2D(lanes,vec2(rayPhase,.5));
  float thread=beam.g;
  float current=dot(beam.rba-.5,vec3(.82,.49,.69));
  float range=smoothstep(.13,.77,beam.r*.52+beam.a*.48);
  float stream=smoothstep(.14,.65,.27*beam.a+.52*beam.b+.21*beam.r);
  h+=0.063*(current+.14*(beam.g-.5))*(1.-.51*path.w);
  float column=smoothstep(.086,.94,abs(path.x))*(.26+2.71*thread*thread);
  // Narrow rays in parallel magnetic field lines. A second
  // direction lets the curtain unwind above the oxygen band.
  float beamTip=rayPhase*2.71+.017*(h-.10)*beam.a;
  vec4 flank=texture2D(lanes,vec2(beamTip,.5));
  float pencil=smoothstep(.06,.86,flank.g);
  float shaft=.13+.89*smoothstep(.18,.76,flank.r*.38+flank.a*.62);
  float streaks=.41+2.26*pencil*pencil;
  column=mix(column,streaks*column,0.41*(1.-.32*path.w));
  column+=.095*shaft*streaks;
  float dark=1.-smoothstep(.12,.67,profile.y);
  column*=mix(1.,.37+.51*range,path.w)*(.98-.16*dark);
  column/=1.+.215*column*profile.y;
  vec2 across=vec2(path.z*5.7,.5);
  vec2 stepX=dFdx(across),stepY=dFdy(across);
  if(path.w>.001){
    float fibres=textureGrad(lanes,across,stepX,stepY).g;
    column*=1.+1.71*path.w*(fibres-.46);
  }
  // The low-energy skirt meets the outside of the banked deck even when
  // the brightest, narrower oxygen band rises just above the pilot.
  float edge=smoothstep(.093,.118+.82*skirt,h)*(1.-smoothstep(.55,.96,path.y));
  edge*=smoothstep(.012,.048,path.y);
  h-=skirt;
  float green=exp2(-max(0.,h-.12)*profile.w);
  float alpha=h-(.34+.12*profile.z+.059*thread);
  float red=exp2(-57.*alpha*alpha)*profile.z;
  float glow=exp2(-284.*(h-.221)*(h-.221));
  green+=.11*glow*thread;
  // Excitation dies out at different altitudes. Rare violet-pink
  // emissions sit below the main band in rays with deeper penetration.
  float below=h-.12;
  float strength=(.16+1.54*stream)*(.94+.37*range);
  float crest=0.61*(1.-.78*path.w)*strength*exp2(-12000.*(.57+.88*range)*below*below);
  float fold=below-.017-.034*range;
  crest+=0.6100*(1.-.67*path.w)*beam.b*exp2(-8100.*fold*fold);
  float rim=below+.011+.004*beam.a;
  float violet=0.2300*exp2(-12500.*rim*rim)*smoothstep(.19,.67,current+.24);
  green*=(1.62-.42+.77*beam.a)*(1.-0.63*(1.-range)*.65);
  vec3 oxygen=vec3(.045,.84,.43)*green+vec3(.34,1.43,.57)*crest+vec3(.82,.017,.19)*violet;
  float veil=exp2(-20.*(below-.27)*(below-.27));
  float stroke=exp2(-9.*abs(below-.042));
  oxygen+=vec3(.081,.64,.41)*shaft*stroke*.33;
  vec3 upper=vec3(.49,.056,.235)*(red*1.77+veil*.077*shaft);
  upper*=.29+.88*range+.58*beam.a;
  vec3 nitrogen=vec3(.71,.052,.19)*exp2(-12600.*rim*rim);
  oxygen+=nitrogen*pow(1.25*stream,3.)*0.220;
  gl_FragColor=vec4((oxygen+upper)*(profile.y*edge*column),1.);
}`

function envelope(s){
  return smooth(250,424,s)*(1-smooth(1138,1310,s))
}

export function build({T,K}){
  const {geo,lights,coarse,count}=sheets(T,K)
  const uniforms={
    clock:{value:0},
    intensity:{value:1},
    lanes:{value:spectrum(T)}
  }
  const props={
    vertexShader,fragmentShader,
    transparent:true,blending:T.AdditiveBlending,depthWrite:false,depthTest:true,
    side:T.DoubleSide,forceSinglePass:true
  }
  const root=new T.Mesh(geo,new T.ShaderMaterial({...props,uniforms}))
  root.name='Aurora'
  root.renderOrder=2
  root.frustumCulled=false
  root.visible=false
  const mirrored={...uniforms,intensity:{value:1}}
  const cubeRoot=new T.Mesh(geo,new T.ShaderMaterial({...props,uniforms:mirrored}))
  cubeRoot.name='Aurora reflection'
  cubeRoot.renderOrder=2
  cubeRoot.frustumCulled=false
  cubeRoot.visible=false
  function update(time,dt,st){
    const preheat=st.scene==='gate'&&dt>0
    const strength=envelope(st.s)
    root.visible=cubeRoot.visible=strength>0||preheat
    if(!root.visible)return
    const low=st.q==='low'||st.q==='lowest'
    uniforms.clock.value=time
    uniforms.intensity.value=strength*(low?1.12:1)
    // Small grazing highlights lose contrast on the filtered cube faces.
    mirrored.intensity.value=1.76*uniforms.intensity.value
    geo.setDrawRange(0,low?coarse:count)
  }

  // Irradiance follows the same footpoints as the visible emission.
  // Integrate the inverse-square falloff over the sheet's lower band.
  function lightAt(s,t,p,out){
    const visible=envelope(s)
    if(!visible||!root.visible)return out.setRGB(0,0,0)
    const x=p.x+t*p.rx,y=p.y+t*p.ry+.9,z=p.z+t*p.rz
    const time=uniforms.clock.value
    let light=0,contact=0
    for(let i=0;i<lights.length;i++){
      const q=lights[i],dx=x-q.x,dy=y-q.y,dz=z-q.z
      const d2=dx*dx+dy*dy+dz*dz
      if(d2>25600)continue
      const pulse=1+.19*sin(.078*q.u-.46*time)+.07*cos(.131*q.u+.62*time)
      light+=q.e*12*pulse*(1-smooth(4900,25600,d2))/(289+d2)
      if(d2<1024){
        const gust=.84*sin(.029*q.u+.39*time+q.phase)+.51*sin(.053*q.u-.274*time-.37*q.phase)
        const a=sin(.078*q.u-.46*time+q.phase+.49*gust)
        const b=sin(.213*q.u+.62*time-.7*q.phase-.81*gust)
        const c=sin(.42*q.u-.68*time+q.phase+1.18*gust)
        const wind=1.9*a+.61*b+.23*c
        const x0=dx-q.nx*wind,z0=dz-q.nz*wind
        contact+=q.e*Math.exp(-(x0*x0+dy*dy+z0*z0)/54)
      }
    }
    const direct=light/(light+.87)
    const k=direct*visible*(.34+.68*smooth(.39,.71,direct))
    const pulse=visible*(1-Math.exp(-.16*contact))
    return out.setRGB(.155*k+.096*pulse,1.11*k+.203*pulse,.612*k+.049*pulse)
  }
  return {root,cubeRoot,update,lightAt}
}
