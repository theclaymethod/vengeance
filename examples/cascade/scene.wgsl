struct Camera {
  eye:vec4f, right:vec4f, up:vec4f, forward:vec4f,
  sun:vec4f, sunRight:vec4f, sunUp:vec4f, focus:vec4f
}
struct Body { p:vec3f, size:f32, rot:vec2u, paint:u32, stretch:f32 }
@group(0) @binding(1) var<uniform> cam:Camera;
@group(0) @binding(2) var<storage,read_write> bodies:array<Body>;
@group(0) @binding(3) var<storage,read_write> counts:array<atomic<u32>>;
@group(0) @binding(4) var<storage,read_write> cells:array<atomic<u32>>;
@group(0) @binding(5) var light:texture_storage_3d<rgba16float,write>;
@group(0) @binding(6) var grid:texture_3d<f32>;
@group(0) @binding(7) var linearFilter:sampler;
@group(0) @binding(8) var shadowMap:texture_depth_2d;
@group(0) @binding(9) var shadowFilter:sampler_comparison;
const population=393216u;
fn dimsOf()->vec3u{return select(vec3u(120,60,40),vec3u(60,30,20),cam.focus.w>.5);}
fn voxel(p:vec3f)->vec3f {return select(p*3.+vec3f(60,30,20),p*1.5+vec3f(30,15,10),cam.focus.w>.5);}
fn indexOf(v:vec3u)->u32{let d=dimsOf();return v.x+d.x*(v.y+d.y*v.z);}
fn rand(x:u32)->f32 {
  var v=x*747796405u+2891336453u;
  v=((v>>((v>>28u)+4u))^v)*277803737u;
  return f32((v>>22u)^v)*2.3283064e-10;
}

const CUBE=0u; const PRISM=1u; const SPHERE=2u;
struct Ribbon { share:f32, kind:u32, swatch:u32, wave:vec4f, depth:vec2f, radius:f32, speed:f32 }
// share is cumulative. wave holds height, amplitude, frequency and phase.
const ribbons=array<Ribbon,6>(
  Ribbon(.31,CUBE,0u,vec4f(.6,3.7,.42,1.73),vec2f(-.5,1.1),1.7,.062),
  Ribbon(.56,PRISM,1u,vec4f(-.5,1.9,.34,-.91),vec2f(1.3,.8),1.45,.055),
  Ribbon(.76,SPHERE,2u,vec4f(-2.9,1.7,.38,-1.33),vec2f(-.2,1.2),1.4,.066),
  Ribbon(.84,SPHERE,0u,vec4f(.3,3.5,.26,5.69),vec2f(1.3,1.),.5,.085),
  Ribbon(.96,CUBE,1u,vec4f(-.5,1.3,.36,5.81),vec2f(-2.5,.7),1.2,.05),
  Ribbon(1.01,PRISM,2u,vec4f(1.1,1.2,.31,1.),vec2f(-2.8,.9),.42,.078));
const span=38.;
fn centerline(r:Ribbon,s:f32,t:f32)->vec3f{
  let q=r.wave.z*s+r.wave.w-.2*t;
  return vec3f(s+.85*sin(2.*q+1.2),
    r.wave.x+r.wave.y*(sin(q)+.24*sin(2.3*q+.31*t)),
    r.depth.x+r.depth.y*cos(.8*q+r.wave.w));
}

struct Mood { zenith:vec3f, horizon:vec3f, inks:array<vec3f,12> }
// Cohesive 2-tone matte ceramic (slate obsidian + warm alabaster) with brushed metallic bronze/champagne accent.
const moods=array<Mood,4>(
  Mood(vec3f(.31,.32,.345),vec3f(.028,.032,.042),array<vec3f,12>(
    vec3f(.20,.22,.26),vec3f(.11,.125,.155),vec3f(.062,.072,.092),vec3f(.032,.038,.050),
    vec3f(.82,.79,.74),vec3f(.66,.63,.58),vec3f(.44,.42,.39),vec3f(.24,.23,.21),
    vec3f(.86,.74,.54),vec3f(.72,.58,.38),vec3f(.50,.38,.24),vec3f(.28,.20,.12))),
  Mood(vec3f(.32,.32,.335),vec3f(.032,.034,.040),array<vec3f,12>(
    vec3f(.22,.23,.25),vec3f(.12,.13,.15),vec3f(.068,.074,.086),vec3f(.036,.040,.048),
    vec3f(.84,.80,.73),vec3f(.68,.64,.57),vec3f(.46,.43,.38),vec3f(.26,.24,.21),
    vec3f(.88,.72,.52),vec3f(.74,.56,.36),vec3f(.52,.37,.22),vec3f(.30,.19,.11))),
  Mood(vec3f(.315,.31,.32),vec3f(.034,.032,.038),array<vec3f,12>(
    vec3f(.21,.215,.235),vec3f(.115,.12,.138),vec3f(.065,.068,.080),vec3f(.034,.036,.044),
    vec3f(.83,.79,.74),vec3f(.67,.63,.58),vec3f(.45,.42,.38),vec3f(.25,.23,.21),
    vec3f(.84,.72,.56),vec3f(.70,.56,.40),vec3f(.48,.36,.25),vec3f(.27,.19,.13))),
  Mood(vec3f(.305,.318,.340),vec3f(.026,.031,.040),array<vec3f,12>(
    vec3f(.195,.215,.25),vec3f(.108,.122,.148),vec3f(.060,.070,.088),vec3f(.030,.036,.048),
    vec3f(.81,.79,.74),vec3f(.65,.63,.58),vec3f(.43,.42,.39),vec3f(.24,.23,.21),
    vec3f(.85,.74,.56),vec3f(.71,.58,.40),vec3f(.49,.38,.25),vec3f(.28,.20,.13))));
fn ink(mood:Mood,swatch:u32,h:f32)->vec3f{
  let i=swatch*4u;
  let shaded=mix(mood.inks[i+3u],mood.inks[i+2u],smoothstep(-.9,-.3,h));
  return mix(mix(shaded,mood.inks[i+1u],smoothstep(-.3,.3,h)),mood.inks[i],smoothstep(.35,.9,h));
}
fn turnover(along:f32)->f32{return smoothstep(0.,1.,fract(cam.sun.w)*9.-7.-along);}

struct Flight {
  ribbon:Ribbon, p:vec3f, offset:vec3f, rot:vec4f,
  seed:u32, lap:f32, along:f32, girth:f32, grain:f32, ends:f32, stretch:f32
}
fn fly(i:u32,t:f32)->Flight{
  let pick=rand(i+9241u);
  var k=0u;
  while(pick>ribbons[k].share){k++;}
  let r=ribbons[k];
  let travel=rand(i)+t*r.speed;
  let along=fract(travel);
  let lap=floor(travel);
  let seed=i+u32(lap)*population;
  let s=(along-.5)*span;
  let c=centerline(r,s,t);
  let tangent=normalize(centerline(r,s+.05,t)-c);
  let normal=normalize(cross(vec3f(0,0,1),tangent));
  let side=cross(tangent,normal);
  let girth=r.radius*(.72+.28*sin(.55*s+r.wave.w*2.-.35*t));

  // A Pareto tail turns one population into dust, gravel and hero blocks.
  let draw=max(rand(seed+8u),1e-6);
  let ends=smoothstep(0.,.05,along)*smoothstep(1.,.95,along);
  let native=select(.0215,.038,cam.focus.w>.5)*pow(draw,-.455);
  let grain=min(native,.55*girth);
  let big=smoothstep(.12,.45,grain);
  let u=rand(seed+17u);
  let loose=smoothstep(.72,1.,rand(seed+41u))*(1.-big);
  let reach=girth*(mix(pow(u,.42),.62+.3*u,big)+1.1*loose*loose*rand(seed+43u));
  // Blocks swirl together so that neighbours are not driven through each other.
  let swirl=mix(rand(seed+33u)-.3,.2,smoothstep(.1,.16,native));
  let a=6.283185*rand(seed+31u)+.5*t*swirl;
  let offset=(normal*cos(a)+side*sin(a))*reach;
  let p=c+offset+vec3f(0,-.55*loose*loose*girth*rand(seed+47u),0);
  let axis=normalize(vec3f(rand(seed+51u),rand(seed+53u),rand(seed+57u))-.5);
  let angle=3.1416*rand(seed+71u)+t*(.15+.7*rand(seed+99u))*(1.-.7*smoothstep(.12,.45,native));
  let rot=vec4f(axis*sin(angle),cos(angle));
  let stretch=select(.72+.6*rand(seed+73u),1.,r.kind==SPHERE);
  return Flight(r,p,offset,rot,seed,lap,along,girth,grain,ends,stretch);
}

// Blocks above blockFloor keep a persistent drift from their trajectory, and a
// spatial hash finds the neighbours that push it. Weight hides the size cutoff.
const blockFloor=.16;
const blockLimit=8192u;
const buckets=4096u;
const hashCell=2.5;
const contactStride=128u;
struct Block {
  anchor:vec3f, radius:f32, rot:vec4f,
  stretch:f32, kind:u32, id:u32, lap:f32
}
@group(0) @binding(10) var<storage,read_write> blocks:array<Block>;
@group(0) @binding(11) var<storage,read_write> census:atomic<u32>;
@group(0) @binding(12) var<storage,read_write> heads:array<atomic<u32>>;
@group(0) @binding(13) var<storage,read_write> links:array<u32>;
@group(0) @binding(14) var<storage,read_write> contacts:array<u32>;
@group(0) @binding(15) var<storage,read_write> centres:array<vec4f>;
@group(0) @binding(16) var<storage,read_write> relaxed:array<vec4f>;
@group(0) @binding(17) var<storage,read_write> drift:array<vec4f>;

fn blockWeight(grain:f32)->f32{return smoothstep(blockFloor,.2,grain);}
fn settled(i:u32,lap:f32)->vec3f{
  let d=drift[i];
  return select(vec3f(0),d.xyz,d.w==lap+1.);
}
// cam.sunUp.w is the time step. A negative step restarts the packing.
fn restarting()->bool{return cam.sunUp.w<0.;}
fn blockTotal()->u32{return min(atomicLoad(&census),select(blockLimit,512u,cam.focus.w>.5));}
fn hashOf(c:vec3i)->u32{
  let h=bitcast<vec3u>(c)*vec3u(73856093u,19349663u,83492791u);
  return (h.x^h.y^h.z)%buckets;
}
fn hashCellOf(p:vec3f)->vec3i{return vec3i(floor(p/hashCell));}

// Farthest extent of a unit block along n, matching the rounded meshes.
fn support(b:Block,n:vec3f)->f32{
  let m=rotate(n,vec4f(-b.rot.xyz,b.rot.w))*vec3f(1,b.stretch,1);
  let a=abs(m);
  if(b.kind==CUBE){return .5445*(a.x+a.y+a.z)+.075*length(m);}
  if(b.kind==PRISM){return max(-.9*m.x,.45*m.x+.7794*a.z)+.36*a.y+.06*length(m);}
  return 1.;
}
fn bound(b:Block)->f32{return 1.16*b.radius;}

@compute @workgroup_size(128)
fn survey(@builtin(global_invocation_id) id:vec3u){
  let f=fly(id.x,cam.eye.w);
  if(f.grain<=blockFloor){return;}
  let k=atomicAdd(&census,1u);
  if(k>=blockLimit){return;}
  blocks[k]=Block(f.p,f.grain*f.ends*blockWeight(f.grain),f.rot,f.stretch,f.ribbon.kind,id.x,f.lap);
  let held=settled(id.x,f.lap)*exp(-.1*max(cam.sunUp.w,0.));
  centres[k]=vec4f(f.p+select(held,vec3f(0),restarting()),0);
}
@compute @workgroup_size(64)
fn link(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=blockTotal()){return;}
  links[id.x]=atomicExchange(&heads[hashOf(hashCellOf(centres[id.x].xyz))],id.x+1u);
}
@compute @workgroup_size(64)
fn gather(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=blockTotal()){return;}
  let p=centres[i].xyz;
  let reach=bound(blocks[i])+.1;
  let home=hashCellOf(p);
  var found=0u;
  for(var n=0;n<27;n++){
    let c=home+vec3i(n%3,(n/3)%3,n/9)-1;
    var j=atomicLoad(&heads[hashOf(c)]);
    while(j!=0u&&found<contactStride-1u){
      let other=j-1u;
      let q=centres[other].xyz;
      if(other!=i&&all(hashCellOf(q)==c)&&distance(p,q)<reach+bound(blocks[other])){
        found++;
        contacts[i*contactStride+found]=other;
      }
      j=links[other];
    }
  }
  contacts[i*contactStride]=found;
}
@compute @workgroup_size(64)
fn relax(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=blockTotal()){return;}
  let b=blocks[i];
  let p=centres[i].xyz;
  var push=vec3f(0);
  var crowd=0.;
  for(var n=1u;n<=contacts[i*contactStride];n++){
    let j=contacts[i*contactStride+n];
    let other=blocks[j];
    let d=p-centres[j].xyz;
    let gap=length(d);
    if(gap>=bound(b)+bound(other)){continue;}
    let axis=d/max(gap,.0001);
    let overlap=support(b,-axis)*b.radius+support(other,axis)*other.radius-gap;
    if(overlap<=0.){continue;}
    push+=axis*overlap*other.radius/(other.radius+b.radius+1e-6);
    crowd+=overlap/(overlap+.05*b.radius+1e-6);
  }
  let moved=p+push*1.3/max(1.,.5*crowd)-b.anchor;
  relaxed[i]=vec4f(b.anchor+moved*min(1.,1.5/max(length(moved),1e-6)),0);
}
@compute @workgroup_size(64)
fn settle(@builtin(global_invocation_id) id:vec3u){
  if(id.x>=blockTotal()){return;}
  let b=blocks[id.x];
  let goal=centres[id.x].xyz-b.anchor;
  var next=goal;
  if(!restarting()){
    let held=settled(b.id,b.lap);
    let change=(goal-held)*(1.-exp(-30.*cam.sunUp.w));
    next=held+change*min(1.,5.*cam.sunUp.w/max(length(change),1e-6));
  }
  drift[b.id]=vec4f(next,b.lap+1.);
}

@compute @workgroup_size(128)
fn pour(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  let flight=fly(i,cam.eye.w);
  let r=flight.ribbon;
  let seed=flight.seed;
  let along=flight.along;
  let girth=flight.girth;
  let grain=flight.grain;
  let offset=flight.offset;
  let rot=flight.rot;
  var p=flight.p;
  if(grain>blockFloor){p+=settled(i,flight.lap)*blockWeight(grain);}

  let q=p-cam.eye.xyz;
  let z=dot(q,cam.forward.xyz);
  let size=grain*flight.ends*smoothstep(.35,1.5,z+grain*.5);
  let d=dimsOf();
  let cell=vec3u(max(vec3f(0),voxel(p)));
  if(all(cell<d)){atomicAdd(&cells[indexOf(cell)],u32(.5+4096.*min(grain*grain,.06)));}

  let h=dot(offset,normalize(vec3f(-.22,.94,.26)))/girth+.5*(rand(seed+61u)-.5);
  let swatch=select(r.swatch,u32(rand(seed+67u)*2.99),rand(seed+66u)<.025);
  let era=u32(floor(cam.sun.w));
  let paint=mix(ink(moods[era%4u],swatch,h),ink(moods[(era+1u)%4u],swatch,h),turnover(along));
  // One cell cannot carry a hero block's occlusion, so it fills every voxel it covers.
  if(size>.2){
    let centre=voxel(p);
    let radius=1.8*size;
    let first=max(vec3i(floor(centre-radius)),vec3i(0));
    let last=min(vec3i(floor(centre+radius)),vec3i(d)-1);
    for(var z=first.z;z<=last.z;z++){for(var y=first.y;y<=last.y;y++){for(var x=first.x;x<=last.x;x++){
      let cover=saturate(radius+.5-distance(vec3f(vec3i(x,y,z))+.5,centre));
      if(cover>0.){atomicAdd(&cells[indexOf(vec3u(vec3i(x,y,z)))],u32(cover*192.));}
    }}}
  }
  let mat=select(rand(seed+7u)*.45,.55+rand(seed+7u)*.45,swatch==2u);
  let body=Body(p,size,vec2u(pack2x16snorm(rot.xy),pack2x16snorm(rot.zw)),
    pack4x8unorm(vec4f(sqrt(paint),mat)),flight.stretch);

  let lit=p-cam.focus.xyz;
  let extent=cam.sunRight.w+size;
  if(grain>.0022*cam.sunRight.w&&all(abs(vec2f(dot(lit,cam.sunRight.xyz),dot(lit,cam.sunUp.xyz)))<vec2f(extent))){
    emit(7u+r.kind,body);
  }
  let xy=abs(vec2f(dot(q,cam.right.xyz),dot(q,cam.up.xyz)));
  if(z<.03||any(xy>z*vec2f(cam.right.w,cam.up.w)+size*1.6)){return;}
  let pixels=size*cam.forward.w/z;
  if(pixels<.95){return;}
  if(pixels<select(9.,3.5,r.kind==SPHERE)){emit(3u+r.kind,body);}
  else if(r.kind==SPHERE&&pixels<26.){emit(6u,body);}
  else{emit(r.kind,body);}
}
fn emit(list:u32,body:Body){
  bodies[atomicAdd(&counts[list*5u+1u],1u)+list*population]=body;
}
fn density(p:vec3f)->f32{
  let d=dimsOf();
  if(any(p<vec3f(0))||any(p>=vec3f(d))){return 0.;}
  return f32(atomicLoad(&cells[indexOf(vec3u(p))]))/4096.*22.;
}
@compute @workgroup_size(4,4,4)
fn transport(@builtin(global_invocation_id) id:vec3u){
  let d=dimsOf();
  let p=vec3f(id)+.5;
  var path=0.;
  for(var j=1;j<=10;j++){path+=density(p+cam.sun.xyz*f32(j));}
  let fill=density(p)*.4+.1*(density(p+vec3f(1,0,0))+density(p-vec3f(1,0,0))+
    density(p+vec3f(0,1,0))+density(p-vec3f(0,1,0))+density(p+vec3f(0,0,1))+density(p-vec3f(0,0,1)));
  let flux=neural(Cloud(saturate(fill*.2),saturate(path*.05),.5+.5*p.y/f32(d.y),cam.sun.y));
  textureStore(light,id,vec4f(flux.ambient,flux.visibility,flux.bounce,fill));
}

fn rotate(v:vec3f,q:vec4f)->vec3f{return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
struct Surface {
  @builtin(position) clip:vec4f,
  @location(0) p:vec3f,
  @location(1) n:vec3f,
  @location(2) paint:vec4f,
  @location(3) size:f32
}
@vertex fn project(@location(0) pos:vec3f,@location(1) normal:vec3f,
 @location(2) body:vec4f,@location(3) rot:vec4f,@location(4) paint:vec4f,@location(5) stretch:f32)->Surface{
  let reach=rotate(pos*vec3f(1,stretch,1),rot);
  let p=body.xyz+reach*body.w;
  let q=p-cam.eye.xyz;
  let z=dot(q,cam.forward.xyz);
  return Surface(vec4f(dot(q,cam.right.xyz)/cam.right.w,dot(q,cam.up.xyz)/cam.up.w,z-.025,z),p,rotate(normal,rot),vec4f(paint.xyz*(1.+.2*reach.y),paint.w),body.w);
}
const shadowDepth=24.;
fn sunSpace(p:vec3f)->vec3f{
  let q=p-cam.focus.xyz;
  return vec3f(vec2f(dot(q,cam.sunRight.xyz),dot(q,cam.sunUp.xyz))/cam.sunRight.w,.5-dot(q,cam.sun.xyz)/shadowDepth);
}
@vertex fn occlude(@location(0) pos:vec3f,@location(2) body:vec4f,@location(3) rot:vec4f,
 @location(5) stretch:f32)->@builtin(position) vec4f{
  return vec4f(sunSpace(body.xyz+rotate(pos*vec3f(1,stretch,1),rot)*body.w),1);
}
// Penumbrae widen with the gap to the blocker: tight at contact, soft under distant hero blocks.
fn sunlight(p:vec3f,n:vec3f,spin:f32,pixels:f32)->f32{
  let s=sunSpace(p+n*.03);
  let uv=s.xy*vec2f(.5,-.5)+.5;
  // A single bilinear comparison covers distant grains and mobile frames.
  if(pixels<5.||cam.focus.w>.5){return textureSampleCompareLevel(shadowMap,shadowFilter,uv,s.z-.0006);}
  let texels=vec2f(textureDimensions(shadowMap));
  var depth=0.;
  var blockers=0.;
  for(var i=0;i<5;i++){
    let a=f32(i)*2.39996+spin;
    let r=sqrt((f32(i)+.5)/5.)*.13/cam.sunRight.w;
    let at=vec2i(clamp((uv+vec2f(cos(a),sin(a))*r)*texels,vec2f(0),texels-1.));
    let d=textureLoad(shadowMap,at,0);
    if(d<s.z-.0008){depth+=d;blockers+=1.;}
  }
  if(blockers==0.){return 1.;}
  let gap=(s.z-depth/blockers)*shadowDepth;
  let spread=clamp(.025+.07*gap,.025,.22)*.5/cam.sunRight.w;
  var sum=0.;
  for(var i=0;i<8;i++){
    let a=f32(i)*2.39996+spin;
    let r=sqrt((f32(i)+.5)/8.)*spread;
    sum+=textureSampleCompareLevel(shadowMap,shadowFilter,uv+vec2f(cos(a),sin(a))*r,s.z-.0006);
  }
  return sum/8.;
}
struct Studio { zenith:vec3f, horizon:vec3f }
fn studioMood()->Studio{
  let era=u32(floor(cam.sun.w));
  let w=turnover(.5);
  return Studio(mix(moods[era%4u].zenith,moods[(era+1u)%4u].zenith,w),
    mix(moods[era%4u].horizon,moods[(era+1u)%4u].horizon,w));
}
fn cyclorama(pixel:vec2f)->vec3f{
  let size=vec2f(cam.right.w,cam.up.w)*cam.forward.w*2.;
  let uv=pixel/size;
  let studio=studioMood();
  // Soft studio cyclorama sweep: luminous center-upper key pool falling off smoothly to a deep studio perimeter.
  let d=(uv-vec2f(.48,.34))*vec2f(1.35,1.55);
  let pool=exp(-dot(d,d)*2.1);
  let vertical=smoothstep(1.08,-.08,uv.y);
  let base=mix(studio.horizon,studio.zenith,pool*.72+vertical*.28);
  let vig=1.-.48*dot(uv-.5,uv-.5);
  return base*vig;
}
fn develop(rgb:vec3f,pixel:vec2f)->vec4f{
  let noise=fract(52.9829*fract(dot(pixel,vec2f(.06711,.00584))))-.5;
  return vec4f(pow(max(rgb,vec3f(0)),vec3f(1./2.2))+noise/255.,1);
}
// A studio sweep with an overhead softbox and a side strip, blurred by roughness.
fn reflection(r:vec3f,rough:f32,studio:Studio,key:f32,tiny:f32)->vec3f{
  let sweep=mix(studio.horizon*.7,studio.zenith*1.85,smoothstep(-.45,.75,r.y));
  let soft=.65*rough+.14*tiny;
  let overhead=smoothstep(.82-soft,.94+soft,dot(r,cam.sun.xyz));
  let side=normalize(cam.up.xyz*.15-cam.right.xyz-cam.forward.xyz*.45);
  let strip=smoothstep(.68-soft,.86+soft,dot(r,side))*
    (1.-smoothstep(.22,.36+soft,abs(dot(r,cam.up.xyz)-.12)));
  return sweep+(overhead*1.15*key+strip*.65)*(1.-.55*tiny);
}
@fragment fn shade(s:Surface)->@location(0) vec4f{
  let n=normalize(s.n);
  let bend=fwidth(n);
  let view=normalize(cam.eye.xyz-s.p);
  let sun=cam.sun.xyz;
  let paint=s.paint.xyz*s.paint.xyz;
  let d=vec3f(dimsOf());
  let flux=textureSampleLevel(grid,linearFilter,voxel(s.p+n*(.2+.3*s.size))/d,0.);
  let crowd=textureSampleLevel(grid,linearFilter,voxel(s.p+n*(.45+.6*s.size))/d,0.).w;
  let ao=1./(1.+.85*crowd);
  let studio=studioMood();
  let spin=6.283185*fract(52.9829*fract(dot(s.clip.xy,vec2f(.06711,.00584))));
  let px=s.size*cam.forward.w*s.clip.w;
  let tiny=1.-smoothstep(1.8,7.5,px);
  let rawOpen=sunlight(s.p,n,spin,px);
  // Blend out noisy 1-tap shadow aliasing on sub-pixel particles in the collision core.
  let open=mix(flux.y,rawOpen,smoothstep(1.4,5.,px));

  let half=normalize(sun+view);
  let nl=saturate(dot(n,sun));
  let nv=max(dot(n,view),.001);
  let nh=saturate(dot(n,half));
  let metallic=smoothstep(.47,.53,s.paint.w);
  let baseRough=select(mix(.48,.68,s.paint.w/.45),mix(.28,.40,(s.paint.w-.55)/.45),s.paint.w>.5);
  // Specular anti-aliasing: widen roughness with screen-space normal curvature and small particle footprint.
  let nvVar=min(dot(bend,bend)*.45,.55);
  let rough=clamp(sqrt(baseRough*baseRough+nvVar+tiny*.42),.26,.92);
  let a2=rough*rough*rough*rough;
  let lobe=nh*nh*(a2-1.)+1.;
  let visible=.5/(nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2)+.0001);
  let f0=mix(vec3f(.035),paint,metallic);
  let schlick=f0+(vec3f(1.)-f0)*pow(1.-saturate(dot(view,half)),5.);
  let lamp=vec3f(1.,.975,.94)*1.55*flux.y*mix(.14,1.,open);
  let rawGlint=min(a2/(lobe*lobe)*visible*nl,1.8)*schlick*lamp*open*(1.-.78*tiny);
  let glint=rawGlint/(vec3f(1.)+.7*rawGlint);

  let wrap=mix(saturate((dot(n,sun)+.10)/1.10),.52,tiny*.55);
  let sky=mix(studio.horizon*.85,studio.zenith*2.0,smoothstep(-.7,1.,n.y)*(.25+.75*open*flux.y))*flux.x*(.52+.20*open)*ao;
  let bounce=paint*flux.z*.45*ao;
  let envF=f0+(max(vec3f(1.-rough),f0)-f0)*pow(1.-nv,5.);
  let gloss=reflection(reflect(-view,n),rough,studio,open*flux.y,tiny)*envF*ao*(.45+.55*open*flux.y);
  let diffuse=paint*(1.-metallic*.88);
  var rgb=diffuse*(lamp*wrap+sky+bounce)*(vec3f(1.)-envF*.5)+gloss+glint;
  rgb=rgb*(2.51*rgb+.03)/(rgb*(2.43*rgb+.59)+.14);
  let haze=1.-exp(-.011*max(0.,dot(s.p-cam.focus.xyz,cam.forward.xyz)+.5));
  return develop(mix(rgb,cyclorama(s.clip.xy),haze),s.clip.xy);
}

@vertex fn backdrop(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
  return vec4f(vec2f(f32(i&1u),f32(i>>1u))*4.-1.,.99999,1.);
}
@fragment fn studio(@builtin(position) pixel:vec4f)->@location(0) vec4f {
  return develop(cyclorama(pixel.xy),pixel.xy);
}
