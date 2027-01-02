@group(0) @binding(1) var billows:texture_3d<f32>;
@group(0) @binding(2) var wrap:sampler;
@group(0) @binding(3) var worldDepth:texture_depth_multisampled_2d;
struct Lobe{
 at:vec4f,   // xyz: centre, w: radius
 mood:vec4f, // x: kelvin, y: seconds since this pocket lit
}
const LOBES=16u;
@group(0) @binding(4) var<storage,read> lobes:array<Lobe>;
@group(0) @binding(5) var currents:texture_3d<f32>;
@group(0) @binding(6) var billowsOut:texture_storage_3d<rgba8unorm,write>;
@group(0) @binding(7) var currentsOut:texture_storage_3d<rgba8snorm,write>;

// Startup bake. Everything tiles, so the march reads one texel where it would sum octaves.
fn scramble(c:vec3i,n:i32)->vec3f{
 var v=vec3u(((c%n)+n)%n)*1664525u+1013904223u+u32(n)*7919u;
 v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;
 v^=v>>vec3u(16u);
 v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;
 return vec3f(v)/4294967295.;
}
// Round bulges that meet in sharp creases.
fn bulge(uv:vec3f,n:i32)->f32{
 let p=uv*f32(n);let cell=vec3i(floor(p));
 var best=9.;
 for(var x=-1;x<2;x++){for(var y=-1;y<2;y++){for(var z=-1;z<2;z++){
  let c=cell+vec3i(x,y,z);
  let v=vec3f(c)+scramble(c,n)-p;
  best=min(best,dot(v,v));
 }}}
 return 1.-min(sqrt(best),1.);
}
fn potential(uv:vec3f,n:i32)->vec3f{
 let p=uv*f32(n);let c=vec3i(floor(p));let f=fract(p);
 let t=f*f*f*(f*(f*6.-15.)+10.);
 var sum=vec3f(0);
 for(var k=0;k<8;k++){
  let o=vec3i(k&1,(k>>1)&1,k>>2);
  let w=mix(1.-t,t,vec3f(o));
  sum+=(scramble(c+o,n)*2.-1.)*w.x*w.y*w.z;
 }
 return sum;
}
fn curl(uv:vec3f,n:i32)->vec3f{
 let e=.08/f32(n);
 let x=potential(uv+vec3f(e,0.,0.),n)-potential(uv-vec3f(e,0.,0.),n);
 let y=potential(uv+vec3f(0.,e,0.),n)-potential(uv-vec3f(0.,e,0.),n);
 let z=potential(uv+vec3f(0.,0.,e),n)-potential(uv-vec3f(0.,0.,e),n);
 return vec3f(y.z-z.y,z.x-x.z,x.y-y.x)/.16;
}
@compute @workgroup_size(4,4,4) fn boil(@builtin(global_invocation_id) id:vec3u){
 let uv=(vec3f(id)+.5)/vec3f(textureDimensions(billowsOut));
 let coarse=bulge(uv,4)*.68+bulge(uv,8)*.32;
 let fine=bulge(uv,8)*.5+bulge(uv,16)*.32+bulge(uv,32)*.18;
 let pocket=potential(uv,4).x*.62+potential(uv,8).x*.38;
 textureStore(billowsOut,id,vec4f(coarse,fine,pocket*.5+.5,1.));
}
@compute @workgroup_size(4,4,4) fn stir(@builtin(global_invocation_id) id:vec3u){
 let uv=(vec3f(id)+.5)/vec3f(textureDimensions(currentsOut));
 textureStore(currentsOut,id,vec4f((curl(uv,4)*.66+curl(uv,8)*.34)*.5,0.));
}

var<private> near:array<u32,16>;
var<private> count:u32;
fn dither(p:vec2f)->f32{return fract(52.9829189*fract(dot(p,vec2f(.06711056,.00583715))));}
struct Mass{depth:f32,kelvin:f32}
// Smooth union of the pockets near this ray. Each keeps its own temperature.
fn gather(p:vec3f,R:f32)->Mass{
 let blend=R*.1;
 var sum=1e-20;var heat=0.;
 for(var i=0u;i<count;i++){
  let l=lobes[near[i]];
  let w=exp(clamp((l.at.w-length(p-l.at.xyz))/blend,-40.,40.));
  sum+=w;heat+=w*l.mood.x;
 }
 return Mass(blend*log(sum),heat/sum);
}
struct Fold{rise:f32,crease:f32,pocket:f32}
fn domain(p:vec3f,b:Blast)->vec3f{
 return (p-b.body.xyz)/(b.body.w*b.look.x);
}
// Two octaves of curl carry the billows, so folds roll over instead of scrolling.
fn fold(p:vec3f,b:Blast,fine:bool)->Fold{
 let t=b.wave.w;let s=vec3f(b.look.z*.137,b.look.z*.071,b.look.z*.193);
 let dis=saturate(b.core.w/(b.body.w*1.35));
 // Rising buoyancy + curl expansion tear aging smoke into drifting wisps.
 var q=domain(p,b)-vec3f(0.,dis*dis*.38,0.);
 let drift=vec3f(0.,t*(.03+.045*dis),0.);
 q+=textureSampleLevel(currents,wrap,q*.19+s-drift,0.).xyz*(.1+.05*(1.-exp(-t*.9))+.22*dis*dis);
 let body=textureSampleLevel(billows,wrap,q*.29+s-vec3f(0.,t*(.022+.032*dis),0.),0.);
 if(!fine){return Fold((body.r-.44)*1.02,.5,body.b);}
 q+=textureSampleLevel(currents,wrap,q*.61+s.zxy-vec3f(0.,t*(.09+.07*dis),0.),0.).xyz*(.028+.085*dis);
 let skin=textureSampleLevel(billows,wrap,q*.83+s.yzx-vec3f(0.,t*(.05+.05*dis),0.),0.);
 let grit=textureSampleLevel(billows,wrap,q*2.7+s-vec3f(0.,t*(.12+.06*dis),0.),0.);
 let crease=1.-saturate((body.r-.2)*.95+(skin.g-.3)*.75+(grit.g-.4)*.3);
 return Fold((body.r-.44)*1.02+(skin.g-.42)*.44+(grit.g-.42)*.11,crease,body.b*.6+skin.b*.4);
}
fn thickness(p:vec3f,b:Blast,amp:f32)->f32{
 let f=fold(p,b,false);
 let erode=b.core.w*(.72+.68*(1.-saturate(f.pocket)));
 return gather(p,b.body.w).depth+f.rise*amp-erode;
}
fn lobe(mu:f32,g:f32)->f32{return (1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);}

@fragment fn burn(i:Screen)->@location(0) vec4f{
 let d=ray(i.uv);let eye=u.camPos.xyz;
 let full=vec2f(textureDimensions(worldDepth));
 let raw=textureLoad(worldDepth,vec2i(min(i.uv,vec2f(.9999))*full),0);
 let scene=min(NEAR/max(raw,1e-6)/max(dot(d,u.camFwd.xyz),.05),6000.);
 let jitter=dither(i.p.xy);
 let mu=dot(d,SUN);
 // Soot scatters forward: a silver rim against the sun, near black away from it.
 let phase=.55+.34*lobe(mu,.62)+.1*lobe(mu,-.25);
 var out=vec4f(0);
 for(var k=0;k<i32(u.wreck.y);k++){
  let b=u.blasts[k];let R=b.body.w;
  let cover=b.look.y;
  if(cover<=.003){continue;}
  let amp=R*min(1.,.18+b.wave.w*6.);
  let margin=amp*.6;
  var enter=1e5;var leave=0.;count=0u;
  for(var j=0u;j<LOBES;j++){
   let at=lobes[u32(k)*LOBES+j].at;
   if(at.w<=0.){continue;}
   let v=at.xyz-eye;let along=dot(v,d);
   let reach=at.w+margin+R*.16;
   let h=reach*reach-dot(v,v)+along*along;
   if(h<=0.){continue;}
   let half=sqrt(h);
   if(along+half<0.){continue;}
   enter=min(enter,along-half);leave=max(leave,along+half);
   near[count]=u32(k)*LOBES+j;count++;
  }
  enter=max(enter,.5);leave=min(leave,scene);
  if(count==0u||leave<=enter){continue;}
  let sigma=b.glow.w/R;
  let dis=saturate(b.core.w/(R*1.35));
  let tailThin=1.-smoothstep(.76,1.,dis);
  let fineStep=R*.045;
  var light=vec3f(0);var clear=1.;
  var t=enter+jitter*fineStep;
  for(var j=0;j<84;j++){
   if(t>=leave||clear<.02){break;}
   let p=eye+d*t;
   let mass=gather(p,R);
   let minErode=b.core.w*.72;
   let rough=mass.depth-minErode;
   if(rough<-margin){t+=max(-rough-margin,fineStep);continue;}
   let f=fold(p,b,true);
   // Erode outer wisps and low-pocket regions first so smoke breaks apart organically.
   let erode=b.core.w*(.72+.68*(1.-saturate(f.pocket))+.35*f.crease);
   let depth=mass.depth-erode+f.rise*amp;
   if(depth<=0.){t+=max(-depth*.55,fineStep*.8);continue;}
   let stride=fineStep*(1.+t*.0012);
   let edgeSoft=R*(.05+.22*dis);
   let solid=saturate(depth/edgeSoft)*saturate((scene-t)/(R*.1))*saturate((t-1.)*.2)*tailThin;
   let a=1.-exp(-solid*sigma*stride);
   // Cold air quenches the skin first. Creases and deep pockets stay lit.
   let inside=saturate(depth/(R*.22));
   let quench=saturate(b.wave.w*5.)*(1.-inside)*(1.-f.crease);
   let kelvin=mass.kelvin*(1.02-.62*quench+(f.pocket-.5)*.75*saturate(b.wave.w*9.)+(f.crease-.5)*.22);
   var tau=0.;
   tau+=saturate(thickness(p+SUN*R*.1,b,amp)/(R*.07))*.1;
   tau+=saturate(thickness(p+SUN*R*.28,b,amp)/(R*.07))*.22;
   tau+=saturate(thickness(p+SUN*R*.66,b,amp)/(R*.07))*.45;
   tau*=b.glow.w;
   let sun=exp(-tau)*.88+exp(-tau*.22)*.12;
   let open=exp(-max(thickness(p+vec3f(0.,R*.2,0.),b,amp),0.)/(R*.13))*.75+.25;
   let rim=mix(.8,1.,inside)*mix(1.15,.3,f.crease);
   let albedo=mix(vec3f(.02,.0185,.018),vec3f(.046,.043,.041),saturate(b.wave.w*.25));
   let toFire=(p-b.core.xyz)/R;
   let warmth=b.glow.rgb*.3*exp(-dot(toFire,toFire)*.9);
   let soot=albedo*rim*(SUN_LIGHT*sun*phase+vec3f(.5,.62,.84)*open+warmth);
   light+=(soot+incandescence(kelvin))*a*clear;
   clear*=1.-a;
   t+=stride;
  }
  clear=max(clear-.02,0.)/.98;
  let hide=(1.-clear)*cover;
  // Cloud in front veils the fire. It never makes the smoke itself transparent.
  let veil=(vec3f(.78,.8,.84)+b.glow.rgb*.12)*hide*(1.-b.look.w);
  out=vec4f(out.rgb*(1.-hide)+light*cover*b.look.w+veil,1.-(1.-out.a)*(1.-hide));
 }
 return out;
}
