struct Wheel { hub:vec3f, spin:f32, ahead:vec2f, speed:f32, plunge:f32 }
struct Frame {
  eye:vec3f, time:f32,
  right:vec3f, aspect:f32,
  up:vec3f, focal:f32,
  forward:vec3f, dt:f32,
  sun:vec3f, reset:f32,
  eye0:vec3f, tick:f32,
  right0:vec3f, focus:f32,
  up0:vec3f, bokeh:f32,
  forward0:vec3f, center:f32,
  jitter:vec2f, size:vec2f,
  spawn:vec2f, focal0:f32, beam:f32,
  truck:mat4x4f,
  truck0:mat4x4f,
  wheels:array<Wheel,4>,
  sunColor:vec4f,
  skyTop:vec4f,
  horizon:vec4f,
  haze:vec4f,
  fillUp:vec4f,
  fillDown:vec4f,
  grade:vec4f,
  clay:vec4f,
  load:vec4f,
  scale:vec4f,
}
struct Spring { root:vec2f, bend:vec2f, speed:vec2f, pad:vec2f }
struct Drop { pos:vec3f, life:f32, vel:vec3f, size:f32 }

@group(0) @binding(1) var<uniform> f:Frame;
@group(0) @binding(2) var grain:texture_2d<f32>;
@group(0) @binding(3) var tile:sampler;
@group(0) @binding(4) var sprays:texture_2d<f32>;
@group(0) @binding(5) var leaves:texture_2d<f32>;
@group(0) @binding(6) var litter:texture_2d<f32>;
@group(0) @binding(7) var fronds:texture_2d<f32>;
@group(0) @binding(8) var mudOld:texture_2d<f32>;
@group(0) @binding(9) var mudNew:texture_storage_2d<rgba16float,write>;
@group(0) @binding(10) var<storage,read_write> springs:array<Spring>;
@group(0) @binding(11) var<storage,read> bends:array<Spring>;
@group(0) @binding(12) var<storage,read_write> drops:array<Drop>;
@group(0) @binding(13) var<storage,read> spray:array<Drop>;
@group(0) @binding(14) var shadowMap:texture_depth_2d;
@group(0) @binding(15) var nearer:sampler_comparison;
@group(0) @binding(16) var albedoMap:texture_2d<f32>;
@group(0) @binding(17) var normalMap:texture_2d<f32>;
@group(0) @binding(18) var depthMap:texture_depth_2d;
@group(0) @binding(19) var grid:texture_storage_2d<rgba16float,write>;
@group(0) @binding(20) var lightMap:texture_2d<f32>;
@group(0) @binding(21) var smoothly:sampler;
@group(0) @binding(22) var litMap:texture_2d<f32>;
@group(0) @binding(23) var wetMap:texture_2d<f32>;
@group(0) @binding(24) var historyMap:texture_2d<f32>;
@group(0) @binding(25) var sharpMap:texture_2d<f32>;
@group(0) @binding(26) var halfMap:texture_2d<f32>;
@group(0) @binding(27) var bokehMap:texture_2d<f32>;
@group(0) @binding(28) var glowMap:texture_2d<f32>;
@group(0) @binding(29) var glowSoft:texture_2d<f32>;
@group(0) @binding(30) var mudMap:texture_2d<f32>;
@group(0) @binding(31) var loam:texture_2d<f32>;
@group(0) @binding(32) var ridges:texture_2d<f32>;

const TAU=6.2831853;
const LOOP=64.;
const K=TAU/LOOP;
const NEAR=.08;
const MUD=vec2i(256,2560);
const CELL=.025;
const TIRE=.25;

const SOIL=1.; const WATER=2.; const SOLID=3.; const LEAF=4.;
const TRUCK=5.; const GLASS=6.; const LAMP=7.; const DROP=8.;

fn sat(x:f32)->f32{return clamp(x,0.,1.);}
fn noise(p:vec2f)->f32{return textureSampleLevel(grain,tile,p/256.,0).r;}
fn luma(c:vec3f)->f32{return dot(c,vec3f(.2126,.7152,.0722));}

// The woodland repeats every 64 units along z. grove.js holds the same terrain for the wheels.
fn path(z:f32)->f32{return 1.9*sin(2.*K*z)+.55*sin(5.*K*z+1.);}
fn rise(z:f32)->f32{return .15*sin(3.*K*z)+.04*sin(7.*K*z+2.);}
fn pond(z:f32)->vec2f{
  let a=5.*K*z+1.2;
  return vec2f(sin(a),(round(a/TAU-.25)*TAU+TAU*.25-1.2)/(5.*K));
}
fn ground(p:vec2f)->f32{
  let o=p.x-path(p.y);
  let a=abs(o);
  let s=pond(p.y);
  let b=max(0.,a-1.45);
  let bank=b*b/(b+.55);
  var h=mix(rise(p.y),rise(s.y),smoothstep(.1,.75,s.x));
  h+=.8*(1.-exp(-.5*bank))*(1.+.3*sin(p.x*.53+4.*K*p.y))+.035*bank;
  h-=.036*exp(-pow(abs(a-.47+.022*sin(41.*K*p.y)+.012*sin(97.*K*p.y+p.x))/.145,2.8));
  h+=(.008+.007*sin(67.*K*p.y+2.*p.x))*exp(-pow((a-.69)/.09,2.))+.009*exp(-pow((a-.24)/.09,2.))+.014*smoothstep(.78,1.08,a);
  return h+.016*sin(3.1*p.x+19.*K*p.y)+.012*sin(5.3*p.x-31.*K*p.y)+.007*sin(8.7*p.x+57.*K*p.y);
}
fn clump(p:vec2f)->f32{
  let a=abs(p.x-path(p.y));
  let berm=exp(-pow((a-.69)/.13,2.))+.6*exp(-pow((a-.22)/.1,2.));
  return berm*(smoothstep(.42,.68,noise(p*6.5))*.022+smoothstep(.45,.7,noise(p.yx*15.+3.))*.013-.01);
}
fn waterline(z:f32)->f32{
  let s=pond(z);
  return mix(rise(z),rise(s.y),smoothstep(.1,.75,s.x))+mix(-.026,-.008,smoothstep(0.,.4,s.x))+.008*sin(23.*K*z+1.);
}
fn mudUV(p:vec2f)->vec2f{return vec2f((p.x-path(p.y))/6.4+.5,p.y/LOOP);}
fn mudAt(p:vec2f)->vec4f{
  let uv=mudUV(p);
  return textureSampleLevel(mudMap,tile,vec2f(clamp(uv.x,.004,.996),uv.y),0)*step(abs(uv.x-.5),.49);
}

fn nearestCopy(z:f32)->f32{return round((f.center-z)/LOOP)*LOOP;}
fn project(p:vec3f)->vec4f{
  let d=p-f.eye;
  let z=dot(d,f.forward);
  return vec4f(vec2f(dot(d,f.right)/f.aspect,dot(d,f.up))*f.focal+f.jitter*z,NEAR,z);
}
fn ray(pixel:vec2f)->vec3f{
  let q=(pixel/f.size*2.-1.)*vec2f(1,-1)-f.jitter;
  return f.forward+f.right*q.x*f.aspect/f.focal+f.up*q.y/f.focal;
}
fn sunSpace(p:vec3f)->vec3f{
  let x=normalize(cross(vec3f(0,1,0),f.sun));
  let y=cross(f.sun,x);
  let anchor=f.truck[3].xyz+vec3f(f.forward.x,0,f.forward.z)*7.;
  let texel=32./2048.;
  let c=floor(vec2f(dot(anchor,x),dot(anchor,y))/texel)*texel;
  return vec3f((vec2f(dot(p,x),dot(p,y))-c)/16.,.5-dot(p-anchor,f.sun)/90.);
}
fn opening(p:vec3f)->f32{
  let q=p.xz+(8.-p.y)*f.sun.xz/f.sun.y+vec2f(.0625*f.time,0);
  return smoothstep(.33,.7,noise(q*.5)*.62+noise(q*1.75)*.38);
}
fn dither(pixel:vec2f)->f32{
  let q=pixel+5.588238*(f.tick%64.);
  return fract(52.9829189*fract(dot(q,vec2f(.06711056,.00583715))));
}
fn mist(d:vec3f)->vec3f{
  let s=max(0.,dot(d,f.sun));
  let low=mix(f.horizon.rgb,f.skyTop.rgb,smoothstep(-.02,.2,d.y));
  return mix(low,f.haze.rgb,f.haze.w*(.06+.9*pow(s,7.)))+f.haze.rgb*(2.*f.haze.w*pow(s,70.));
}
