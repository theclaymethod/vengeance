struct Frame {
    size:vec2f,time:f32,rain:f32,
    steer:f32,mode:f32,poke:vec2f,tick:f32,
    poses:array<vec4f,4>,profiles:array<vec4f,4>
}
@group(0) @binding(2) var relief:texture_2d<f32>;
@group(0) @binding(3) var lin:sampler;
@group(0) @binding(4) var<uniform> f:Frame;
const eye=.46;
const horizon=.281;
fn focal()->f32{return min(1.,.54+.34*f.size.x/f.size.y);}
fn sq(x:f32)->f32{return x*x;}
fn hash(p:vec2f)->f32{
    var a=fract(p.xyx*vec3f(.1031,.103,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
}
fn noise(p:vec2f)->f32{
    let i=floor(p);
    let b=fract(p);
    let s=b*b*(3.-2.*b);
    return mix(mix(hash(i),hash(i+vec2f(1,0)),s.x),
               mix(hash(i+vec2f(0,1)),hash(i+1.),s.x),s.y);
}
// Vehicle centre (x,z), travel direction and distance. Camera looks along +z.
fn vehiclePose(index:i32)->vec4f{return f.poses[index];}
// Half track, half width, camera-facing overhang and belt height.
fn profile(index:i32)->vec4f{return f.profiles[index];}
fn axle(index:i32)->vec2f{return vec2f(profile(index).x,1.43);}
const amber=vec3f(1.,.354,.083);
const white=vec3f(.49,.77,1.);
const red=vec3f(1.,.026,.006);
const cyan=vec3f(.026,.59,.63);
