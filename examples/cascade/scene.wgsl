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
const dims=vec3u(120,60,40);
fn voxel(p:vec3f)->vec3f {return p*3.+vec3f(60,30,20);}
fn indexOf(v:vec3u)->u32{return v.x+dims.x*(v.y+dims.y*v.z);}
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
// Each swatch runs from sunlit top to shaded underside.
const moods=array<Mood,4>(
  Mood(vec3f(.93,.965,.985),vec3f(.47,.62,.79),array<vec3f,12>(
    vec3f(.58,.62,.95),vec3f(.028,.16,.80),vec3f(.010,.040,.50),vec3f(.006,.010,.16),
    vec3f(.88,.92,.70),vec3f(.34,.76,.42),vec3f(.42,.52,.04),vec3f(.17,.20,.006),
    vec3f(.86,.90,.97),vec3f(.50,.58,.80),vec3f(.20,.27,.50),vec3f(.030,.042,.13))),
  Mood(vec3f(.96,.955,1.),vec3f(.53,.58,.88),array<vec3f,12>(
    vec3f(.78,.76,.97),vec3f(.16,.10,.86),vec3f(.045,.016,.50),vec3f(.010,.004,.11),
    vec3f(.94,.91,.72),vec3f(.90,.68,.10),vec3f(.90,.25,.015),vec3f(.68,.022,.004),
    vec3f(.78,.74,.98),vec3f(.36,.17,.82),vec3f(.13,.032,.46),vec3f(.012,.005,.05))),
  Mood(vec3f(.985,.935,.89),vec3f(.80,.60,.52),array<vec3f,12>(
    vec3f(.95,.74,.68),vec3f(.88,.10,.05),vec3f(.55,.008,.008),vec3f(.08,.003,.009),
    vec3f(.94,.88,.74),vec3f(.92,.46,.05),vec3f(.76,.15,.012),vec3f(.32,.018,.004),
    vec3f(.94,.84,.76),vec3f(.85,.22,.07),vec3f(.36,.02,.02),vec3f(.035,.004,.02))),
  Mood(vec3f(.94,.97,.88),vec3f(.49,.70,.54),array<vec3f,12>(
    vec3f(.74,.88,.70),vec3f(.05,.46,.13),vec3f(.005,.16,.045),vec3f(.002,.034,.011),
    vec3f(.90,.94,.62),vec3f(.55,.78,.05),vec3f(.20,.46,.012),vec3f(.04,.17,.006),
    vec3f(.88,.92,.97),vec3f(.56,.65,.72),vec3f(.26,.33,.39),vec3f(.045,.065,.085))));
fn ink(mood:Mood,swatch:u32,h:f32)->vec3f{
  let i=swatch*4u;
  let shaded=mix(mood.inks[i+3u],mood.inks[i+2u],smoothstep(-.9,-.3,h));
  return mix(mix(shaded,mood.inks[i+1u],smoothstep(-.3,.3,h)),mood.inks[i],smoothstep(.35,.9,h));
}
fn turnover(along:f32)->f32{return smoothstep(0.,1.,fract(cam.sun.w)*9.-7.-along);}

@compute @workgroup_size(128)
fn pour(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  let t=cam.eye.w;
  let pick=rand(i+9241u);
  var k=0u;
  while(pick>ribbons[k].share){k++;}
  let r=ribbons[k];
  let travel=rand(i)+t*r.speed;
  let along=fract(travel);
  let seed=i+u32(floor(travel))*population;
  let s=(along-.5)*span;
  let c=centerline(r,s,t);
  let tangent=normalize(centerline(r,s+.05,t)-c);
  let normal=normalize(cross(vec3f(0,0,1),tangent));
  let side=cross(tangent,normal);
  let girth=r.radius*(.72+.28*sin(.55*s+r.wave.w*2.-.35*t));

  // A Pareto tail turns one population into dust, gravel and hero blocks.
  let draw=max(rand(seed+8u),1e-6);
  let ends=smoothstep(0.,.05,along)*smoothstep(1.,.95,along);
  let grain=min(.0215*pow(draw,-.455),.55*girth);
  let big=smoothstep(.12,.45,grain);
  let u=rand(seed+17u);
  let loose=smoothstep(.72,1.,rand(seed+41u))*(1.-big);
  let reach=girth*(mix(pow(u,.42),.62+.3*u,big)+1.1*loose*loose*rand(seed+43u));
  let a=6.283185*rand(seed+31u)+.5*t*(rand(seed+33u)-.3);
  let offset=(normal*cos(a)+side*sin(a))*reach;
  let p=c+offset+vec3f(0,-.55*loose*loose*girth*rand(seed+47u),0);

  let q=p-cam.eye.xyz;
  let z=dot(q,cam.forward.xyz);
  let size=grain*ends*smoothstep(.35,1.5,z+grain*.5);
  let cell=vec3u(max(vec3f(0),voxel(p)));
  if(all(cell<dims)){atomicAdd(&cells[indexOf(cell)],u32(.5+4096.*min(grain*grain,.06)));}

  let h=dot(offset,normalize(vec3f(-.22,.94,.26)))/girth+.5*(rand(seed+61u)-.5);
  let swatch=select(r.swatch,u32(rand(seed+67u)*2.99),rand(seed+66u)<.025);
  let era=u32(floor(cam.sun.w));
  let paint=mix(ink(moods[era%4u],swatch,h),ink(moods[(era+1u)%4u],swatch,h),turnover(along));
  let axis=normalize(vec3f(rand(seed+51u),rand(seed+53u),rand(seed+57u))-.5);
  let angle=3.1416*rand(seed+71u)+t*(.15+.7*rand(seed+99u))*(1.-.7*big);
  let rot=vec4f(axis*sin(angle),cos(angle));
  let body=Body(p,size,vec2u(pack2x16snorm(rot.xy),pack2x16snorm(rot.zw)),
    pack4x8unorm(vec4f(sqrt(paint),rand(seed+7u))),select(.72+.6*rand(seed+73u),1.,r.kind==SPHERE));

  let lit=p-cam.focus.xyz;
  let extent=cam.sunRight.w+size;
  if(grain>.0022*cam.sunRight.w&&all(abs(vec2f(dot(lit,cam.sunRight.xyz),dot(lit,cam.sunUp.xyz)))<vec2f(extent))){
    emit(7u+r.kind,body);
  }
  let xy=abs(vec2f(dot(q,cam.right.xyz),dot(q,cam.up.xyz)));
  if(z<.03||any(xy>z*vec2f(cam.right.w,cam.up.w)+size*1.6)){return;}
  let pixels=size*cam.forward.w/z;
  if(pixels<.3){return;}
  if(pixels<select(9.,3.5,r.kind==SPHERE)){emit(3u+r.kind,body);}
  else if(r.kind==SPHERE&&pixels<26.){emit(6u,body);}
  else{emit(r.kind,body);}
}
fn emit(list:u32,body:Body){
  bodies[atomicAdd(&counts[list*5u+1u],1u)+list*population]=body;
}
fn density(p:vec3f)->f32{
  if(any(p<vec3f(0))||any(p>=vec3f(dims))){return 0.;}
  return f32(atomicLoad(&cells[indexOf(vec3u(p))]))/4096.*22.;
}
@compute @workgroup_size(4,4,4)
fn transport(@builtin(global_invocation_id) id:vec3u){
  let p=vec3f(id)+.5;
  var path=0.;
  for(var j=1;j<=10;j++){path+=density(p+cam.sun.xyz*f32(j));}
  let fill=density(p)*.4+.1*(density(p+vec3f(1,0,0))+density(p-vec3f(1,0,0))+
    density(p+vec3f(0,1,0))+density(p-vec3f(0,1,0))+density(p+vec3f(0,0,1))+density(p-vec3f(0,0,1)));
  let flux=neural(Cloud(saturate(fill*.2),saturate(path*.05),.5+.5*p.y/f32(dims.y),cam.sun.y));
  textureStore(light,id,vec4f(flux.ambient,flux.visibility,flux.bounce,fill));
}

fn rotate(v:vec3f,q:vec4f)->vec3f{return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
struct Surface {
  @builtin(position) clip:vec4f,
  @location(0) p:vec3f,
  @location(1) n:vec3f,
  @location(2) paint:vec4f
}
@vertex fn project(@location(0) pos:vec3f,@location(1) normal:vec3f,
 @location(2) body:vec4f,@location(3) rot:vec4f,@location(4) paint:vec4f,@location(5) stretch:f32)->Surface{
  let reach=rotate(pos*vec3f(1,stretch,1),rot);
  let p=body.xyz+reach*body.w;
  let q=p-cam.eye.xyz;
  let z=dot(q,cam.forward.xyz);
  return Surface(vec4f(dot(q,cam.right.xyz)/cam.right.w,dot(q,cam.up.xyz)/cam.up.w,z-.025,z),p,rotate(normal,rot),vec4f(paint.xyz*(1.+.2*reach.y),paint.w));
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
fn sunlight(p:vec3f,n:vec3f)->f32{
  let s=sunSpace(p+n*.03);
  let uv=s.xy*vec2f(.5,-.5)+.5;
  var sum=0.;
  for(var i=0;i<16;i++){
    let a=f32(i)*2.39996;
    let r=sqrt((f32(i)+.5)/16.)*.04/cam.sunRight.w;
    sum+=textureSampleCompareLevel(shadowMap,shadowFilter,uv+vec2f(cos(a),sin(a))*r,s.z-.0006);
  }
  return sum/16.;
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
  let glow=length((uv-vec2f(.42,.2))*vec2f(.8,1.));
  return mix(studio.zenith,studio.horizon,smoothstep(.08,1.02,glow));
}
fn develop(rgb:vec3f,pixel:vec2f)->vec4f{
  let noise=fract(52.9829*fract(dot(pixel,vec2f(.06711,.00584))))-.5;
  return vec4f(pow(max(rgb,vec3f(0)),vec3f(1./2.2))+noise/255.,1);
}
@fragment fn shade(s:Surface)->@location(0) vec4f{
  let n=normalize(s.n);
  let view=normalize(cam.eye.xyz-s.p);
  let sun=cam.sun.xyz;
  let paint=s.paint.xyz*s.paint.xyz;
  let flux=textureSampleLevel(grid,linearFilter,voxel(s.p+n*.2)/vec3f(dims),0.);
  let studio=studioMood();
  let open=sunlight(s.p,n);
  let wrap=saturate((dot(n,sun)+.08)/1.08);
  let key=vec3f(1.,.975,.94)*1.62*wrap*flux.y*mix(.1,1.,open);
  let sky=mix(pow(studio.horizon,vec3f(3))*.9,studio.zenith,smoothstep(-.7,1.,n.y)*(.2+.8*open*flux.y))*flux.x*(.42+.16*open);
  let bounce=paint*flux.z*.5;
  let facing=saturate(dot(n,view));
  let fresnel=.035+.4*pow(1.-facing,4.);
  let gloss=pow(saturate(dot(n,normalize(sun+view))),34.)*(.16+.2*s.paint.w);
  var rgb=paint*(key+sky+bounce)+fresnel*sky+gloss*flux.y*open;
  rgb=rgb*(1.+rgb*.18)/(1.+rgb*.24);
  let haze=1.-exp(-.011*max(0.,dot(s.p-cam.focus.xyz,cam.forward.xyz)+.5));
  return develop(mix(rgb,cyclorama(s.clip.xy),haze),s.clip.xy);
}

@vertex fn backdrop(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
  return vec4f(vec2f(f32(i&1u),f32(i>>1u))*4.-1.,.99999,1.);
}
@fragment fn studio(@builtin(position) pixel:vec4f)->@location(0) vec4f {
  return develop(cyclorama(pixel.xy),pixel.xy);
}
