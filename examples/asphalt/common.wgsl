struct Frame {
    size:vec2f,time:f32,rain:f32,
    steer:f32,mode:f32,poke:vec2f,tick:f32,fog:f32,lighting:f32,blur:f32,
    poses:array<vec4f,4>,profiles:array<vec4f,4>,lamps:array<vec4f,4>,motion:array<vec4f,4>,
    cameraZ:f32,optics:f32,mobile:f32,_pad:f32,trim:vec4f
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
// The baked relief repeats every 2.13 m. Blend three copies, each shifted by
// a random offset per triangle-grid vertex. Shifts keep the baked slopes valid.
fn pavement(q:vec2f)->vec4f{
    if(f.mobile>.5){return textureSampleLevel(relief,lin,q*.47,0.);}
    let g=mat2x2f(1.,0.,-.57735,1.1547)*q/1.35;
    let base=floor(g);
    let t=fract(g);
    let upper=step(1.,t.x+t.y);
    let corner=abs(vec2f(upper)-t);
    var w=vec3f(1.-corner.x-corner.y,corner.x,corner.y);
    w=w*w*w;
    w/=w.x+w.y+w.z;
    let side=1.-2.*upper;
    let a=base+upper;
    var sum=vec4f(0.);
    for(var i=0;i<3;i++){
        let v=a+side*vec2f(f32(i==1),f32(i==2));
        let shift=vec2f(hash(v+31.7),hash(v+84.1));
        sum+=w[i]*textureSampleLevel(relief,lin,q*.47+shift,0.);
    }
    return sum;
}
// Vehicle centre (x,z), travel direction and distance. Camera looks along +z.
fn vehiclePose(index:i32)->vec4f{return f.poses[index];}
// Half track, half width, camera-facing overhang and half wheelbase.
fn profile(index:i32)->vec4f{return f.profiles[index];}
fn axle(index:i32)->vec2f{return vec2f(profile(index).x,profile(index).w);}
const amber=vec3f(1.,.354,.083);
const white=vec3f(.49,.77,1.);
const red=vec3f(1.,.026,.006);
const cyan=vec3f(.026,.59,.63);

// Camera-relative lamp centres, in metres. Positive z points down the road.
fn emitter(i:i32,side:f32)->vec3f{
    let pose=vehiclePose(i);
    let local=f.lamps[i].xyz;
    return vec3f(pose.x+side*local.x,local.y-eye,pose.y+local.z-f.cameraZ);
}
fn extinction()->f32{return f.fog*.135;}
fn lightPower(i:i32,z:f32)->vec3f{
    let visible=smoothstep(.2,1.1,z)*(1.-smoothstep(19.,33.,z));
    return select(white*3.4,red*2.34,vehiclePose(i).z>0.)*visible*select(1.,0.,f.lighting==2.);
}

// A staggered rain clock per 16 cm patch. The falling drop samples the
// next impact, and the road samples the same event after it lands.
const rainPitch=.16;
const rainPeriod=.52;
fn rainClock(tile:vec2f)->f32{return f.time/rainPeriod+hash(tile+13.7);}
fn rainEvent(tile:vec2f,cycle:f32)->vec3f{
    let seed=tile+vec2f(17.23,9.71)*(cycle%251.);
    let jitter=vec2f(hash(seed+2.87),hash(seed+43.6));
    return vec3f((tile+.04+.92*jitter)*rainPitch,hash(seed+7.31));
}

fn studioScale()->f32{return min(f.size.x/6.5,f.size.y/3.55);}
fn studioTurn(q:vec3f)->vec3f{
    let a=f.steer;
    return vec3f(q.x*cos(a)+q.z*sin(a),q.y,q.z*cos(a)-q.x*sin(a));
}
