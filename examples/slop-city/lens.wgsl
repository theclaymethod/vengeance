// One camera for any scene that renders linear light into an rgba16float
// texture: lens bloom, film halation and grain, then the print curve.
// Settings come from shot_profiles.blood. lens.js packs them in this order.
struct Shot {
 frame:vec4f,    // width, height, seconds, 1 when the input is already display colour
 curve:vec4f,    // exposure gain, film speed, contrast, saturation
 fog:vec4f,      // base density, vignette
 bloom:vec4f,    // gain, threshold, knee, spread
 halation:vec4f, // gain, threshold, spread, fringe
 tint:vec4f,     // halation colour, horizontal bloom stretch
 grain:vec4f,    // stops, size in pixels, chroma
}
@group(0) @binding(0) var<uniform> shot:Shot;
@group(0) @binding(1) var source:texture_2d<f32>;
@group(0) @binding(2) var smooth_:sampler;
@group(0) @binding(3) var halo:texture_2d<f32>;

@vertex fn screen(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
 return vec4f(f32((i<<1)&2)*2.-1.,f32(i&2)*2.-1.,0.,1.);
}
fn peak(c:vec3f)->f32 {return max(c.r,max(c.g,c.b));}
// Light above a threshold, entering through a soft knee.
fn excess(value:f32,threshold:f32,knee:f32)->f32 {
 let soft=clamp(value-threshold+knee,0.,2.*knee);
 return max(value-threshold,soft*soft/(4.*knee+1e-4));
}
// Quarter-size gather. Bloom travels in rgb and halation in alpha, so both share
// one pyramid. The inverse-peak weight stops a lone hot pixel from flickering.
@fragment fn gather(@builtin(position) pixel:vec4f)->@location(0) vec4f {
 let size=vec2f(textureDimensions(source));
 let uv=pixel.xy*4./size;
 var sum=vec4f(0.);
 var total=0.;
 for(var i=0;i<4;i++){
  let corner=vec2f(f32(i&1),f32(i>>1))*2.-1.;
  let light=clamp(textureSampleLevel(source,smooth_,uv+corner/size,0.).rgb,vec3f(0.),vec3f(32.));
  let high=peak(light);
  let w=1./(1.+high);
  let over=excess(high,shot.bloom.y,shot.bloom.z)/max(high,1e-4);
  let through=excess(dot(light,vec3f(.55,.35,.1)),shot.halation.y,shot.bloom.z);
  sum+=w*vec4f(light*over,through);
  total+=w;
 }
 return sum/total;
}
@fragment fn narrow(@builtin(position) pixel:vec4f)->@location(0) vec4f {
 let size=vec2f(textureDimensions(source));
 let uv=pixel.xy*2./size;
 var sum=textureSampleLevel(source,smooth_,uv,0.)*.5;
 for(var i=0;i<4;i++){
  let corner=vec2f(f32(i&1),f32(i>>1))*2.-1.;
  sum+=textureSampleLevel(source,smooth_,uv+corner*1.5/size,0.)*.125;
 }
 return sum;
}
fn tent(map:texture_2d<f32>,uv:vec2f)->vec4f {
 let d=.75*vec2f(shot.tint.w,1.)/vec2f(textureDimensions(map));
 return .25*(textureSampleLevel(map,smooth_,uv+d,0.)+textureSampleLevel(map,smooth_,uv-d,0.)+
  textureSampleLevel(map,smooth_,uv+d*vec2f(1.,-1.),0.)+textureSampleLevel(map,smooth_,uv+d*vec2f(-1.,1.),0.));
}
// Adds onto the next finer level. Halation falls off faster than bloom.
@fragment fn widen(@builtin(position) pixel:vec4f)->@location(0) vec4f {
 let size=vec2f(textureDimensions(source));
 return tent(source,pixel.xy*.5/size)*vec4f(vec3f(shot.bloom.w),shot.halation.z);
}
fn pcg(v:vec3u)->vec3f {
 var q=v*1664525u+1013904223u;
 q.x+=q.y*q.z;q.y+=q.z*q.x;q.z+=q.x*q.y;
 q^=q>>vec3u(16u);
 q.x+=q.y*q.z;q.y+=q.z*q.x;q.z+=q.x*q.y;
 return vec3f(q)/4294967296.;
}
fn silver(xy:vec2f,frame:u32)->vec3f {
 let i=floor(xy);
 let f=smoothstep(vec2f(0.),vec2f(1.),xy-i);
 let k=vec3u(vec2u(i),frame);
 return mix(mix(pcg(k),pcg(k+vec3u(1u,0u,0u)),f.x),mix(pcg(k+vec3u(0u,1u,0u)),pcg(k+vec3u(1u,1u,0u)),f.x),f.y)-.5;
}
@fragment fn develop(@builtin(position) pixel:vec4f)->@location(0) vec4f {
 let at=vec2i(pixel.xy);
 let size=shot.frame.xy;
 let uv=pixel.xy/size;
 var light=max(textureLoad(source,at,0).rgb,vec3f(0.));
 if(shot.frame.w>0.){return vec4f(light,1.);}
 let arm=(uv-.5)*vec2f(size.x/size.y,1.);
 if(shot.halation.w>0.){
  let shift=(uv-.5)*shot.halation.w*dot(arm,arm)*2.;
  light.r=max(0.,textureSampleLevel(source,smooth_,uv+shift,0.).r);
  light.b=max(0.,textureSampleLevel(source,smooth_,uv-shift,0.).b);
 }
 if(shot.bloom.x+shot.halation.x>0.){
  let glow=tent(halo,uv);
  // A saturated core is already white. The red return shows around it.
  let core=saturate(excess(dot(light,vec3f(.55,.35,.1)),shot.halation.y,shot.bloom.z));
  light+=glow.rgb*shot.bloom.x+shot.tint.rgb*glow.a*shot.halation.x*(1.-.8*core);
 }
 light*=shot.curve.x*(1.-shot.fog.w*smoothstep(.1,1.05,dot(arm,arm)));
 if(shot.grain.x>0.){
  let noise=silver(pixel.xy/shot.grain.y,u32(shot.frame.z*24.)&1023u);
  let clump=mix(vec3f(noise.x),noise,shot.grain.z)*2.*shot.grain.x;
  light=light*exp2(clump)+max(vec3f(0.),clump)*.012;
 }
 var print=1.-exp(-light*shot.curve.y);
 print=mix(print,print*print*(3.-2.*print),shot.curve.z);
 print=mix(vec3f(dot(print,vec3f(.2126,.7152,.0722))),print,shot.curve.w);
 print+=shot.fog.rgb*(1.-print);
 // Hide the eight-bit steps in dark sky.
 return vec4f(print+(pcg(vec3u(vec2u(at),7u))-.5)/255.,1.);
}
