@group(0) @binding(1) var noise:texture_3d<f32>;
@group(0) @binding(2) var wrap:sampler;
@group(0) @binding(3) var worldDepth:texture_depth_multisampled_2d;

fn grain(p:vec3f)->f32{return textureSampleLevel(noise,wrap,p/128.,0.).r;}
fn dither(p:vec2f)->f32{return fract(52.9829189*fract(dot(p,vec2f(.06711056,.00583715))));}
struct Puff{depth:f32,rough:f32}
// Distance below the billowing surface, in units of the fireball radius.
fn billow(q:vec3f,b:Blast,fine:bool)->Puff{
 let s=b.look.z;let roll=b.wave.w*.55;
 let lump=grain(q*2.3+vec3f(s,-roll,s*.7));
 let fold=abs(grain(q*5.4+vec3f(s*1.3,-roll*2.2,s))*2.-1.);
 var rough=fold*.62;
 if(fine){
  rough+=abs(grain(q*12.3+vec3f(s,-roll*3.6,-s))*2.-1.)*.27+grain(q*27.+vec3f(0.,-roll*6.,s))*.14;
 }else{rough+=.2;}
 return Puff(.82-length(q*vec3f(1.,.94,1.))+(lump-.5)*.95-(rough-.42)*.5,rough);
}
fn ember(t:f32)->vec3f{
 return vec3f(.95,.11,.008)*smoothstep(.12,.4,t)+vec3f(1.9,.66,.05)*smoothstep(.36,.72,t)+vec3f(2.6,1.9,.62)*smoothstep(.7,1.2,t);
}
// One bounded march per fireball, at half resolution and clipped by scene depth.
@fragment fn burn(i:Screen)->@location(0) vec4f{
 let d=ray(i.uv);
 let full=vec2f(textureDimensions(worldDepth));
 let raw=textureLoad(worldDepth,vec2i(min(i.uv,vec2f(.9999))*full),0);
 let scene=min(NEAR/max(raw,1e-6)/max(dot(d,u.camFwd.xyz),.05),6000.);
 let jitter=dither(i.p.xy);
 var out=vec4f(0);
 for(var k=0;k<i32(u.wreck.y);k++){
  let b=u.blasts[k];let R=b.body.w;
  let o=(u.camPos.xyz-b.body.xyz)/R;
  let mid=-dot(o,d);let chord=1.72-dot(o,o)+mid*mid;
  if(chord<=0.){continue;}
  let enter=max(mid-sqrt(chord),0.);
  let leave=min(mid+sqrt(chord),scene/R);
  if(leave<=enter){continue;}
  let stride=(leave-enter)/30.;
  var light=vec3f(0);var clear=1.;
  for(var j=0;j<30;j++){
   let t=enter+(f32(j)+jitter)*stride;
   let q=o+d*t;
   let puff=billow(q,b,true);
   if(puff.depth<=0.){continue;}
   let body=saturate(puff.depth*7.)*saturate((scene/R-t)*9.)*saturate((t*R-1.)*.25);
   let a=1.-exp(-body*stride*13.);
   // The skin cools to soot first. Folds keep showing the fire beneath it.
   let heat=b.look.x*(.5+puff.depth*.85)+(.43-puff.rough)*2.1*min(b.look.x*1.8,1.)-.05;
   let shade=exp(-max(billow(q+SUN*.24,b,false).depth,0.)*5.);
   let soot=mix(vec3f(.018,.016,.016),vec3f(.062,.054,.049),puff.rough)*(SUN_LIGHT*.62*shade+vec3f(.3,.36,.46)*(.7+.3*q.y));
   light+=(soot+ember(heat))*a*clear;
   clear*=1.-a;
   if(clear<.02){break;}
  }
  let cover=b.look.y*b.look.w;
  out=vec4f(out.rgb*(1.-(1.-clear)*cover)+light*cover,1.-(1.-out.a)*(1.-(1.-clear)*cover));
 }
 return out;
}
