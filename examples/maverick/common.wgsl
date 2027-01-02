diagnostic(off,derivative_uniformity);
struct Blast {
 body:vec4f,  // xyz: centre, w: nominal radius
 look:vec4f,  // x: growth of the billows, y: opacity, z: seed, w: cloud transmission to the camera
 wave:vec4f,  // x: shock radius, y: shock strength, z: shimmer, w: age
 glow:vec4f,  // rgb: light thrown on the scene, w: optical density
 core:vec4f,  // xyz: centre of the burning pockets, w: metres eroded from the surface
}
struct Gate { center:vec4f, axis:vec4f, right:vec4f }
struct Frame {
 camPos:vec4f,   // w: time
 camRight:vec4f, // w: tan(vertical fov / 2)
 camUp:vec4f,    // w: aspect
 camFwd:vec4f,   // w: speed
 jetPos:vec4f,   // w: afterburner
 jetRight:vec4f, // w: load factor
 jetUp:vec4f,    // w: speed-streak strength
 jetFwd:vec4f,   // w: throttle
 size:vec4f,
 surf:vec4f,     // stabilator, rudder, aileron, flap (radians)
 flow:vec4f,     // xy: flight vanishing point (uv), z: mission period, w: cloud bank start
 wake:array<vec4f,64>,
 gates:array<Gate,3>,
 air:vec4f,      // x: moisture on the wings, y: cloud deck closure, z: recent hit, w: speed brake
 blasts:array<Blast,6>,
 wreck:vec4f,    // x: jet destroyed, y: live blasts, z: fireball in front of the jet, w: fade
}
@group(0) @binding(0) var<uniform> u:Frame;
const LOOP=6283.18531;
const NEAR=.5;
const SUN=vec3f(-.838,.531,-.123);
const SUN_RIGHT=vec3f(-.145,0.,.989);
const SUN_UP=vec3f(.525,.847,.077);
const SUN_LIGHT=vec3f(4.3,3.35,2.35);

fn center(z:f32)->f32{return 92.*sin(z*.004)+49.*sin(z*.007+1.);}
fn project(p:vec3f)->vec4f{
 let v=p-u.camPos.xyz;
 return vec4f(dot(v,u.camRight.xyz)/(u.camRight.w*u.camUp.w),dot(v,u.camUp.xyz)/u.camRight.w,NEAR,dot(v,u.camFwd.xyz));
}
fn ray(uv:vec2f)->vec3f{
 let p=vec2f(uv.x*2.-1.,1.-uv.y*2.)*u.camRight.w;
 return normalize(u.camFwd.xyz+u.camRight.xyz*p.x*u.camUp.w+u.camUp.xyz*p.y);
}
fn sky(d:vec3f)->vec3f{
 let y=max(d.y,0.);let s=max(dot(d,SUN),0.);
 var c=mix(vec3f(.46,.58,.74),vec3f(.028,.105,.34),pow(y,.46));
 c=mix(c,vec3f(.86,.63,.43),pow(1.-y,7.)*(.2+.65*s*s));
 c+=vec3f(1.,.64,.32)*(.2*pow(s,6.)+.9*pow(s,120.));
 return mix(c,vec3f(.34,.38,.45),smoothstep(0.,-.35,d.y));
}
// Exponential height falloff integrated along the view ray, for haze and ground mist.
fn column(height:f32,rise:f32,dist:f32,density:f32,falloff:f32)->f32{
 let k=max(falloff*rise*dist,-50.);
 let shape=select((1.-exp(-k))/k,1.,abs(k)<.001);
 return density*exp(-falloff*max(height,0.))*dist*shape;
}
fn aerial(color:vec3f,p:vec3f)->vec3f{
 let v=p-u.camPos.xyz;let dist=max(length(v),.01);let d=v/dist;
 let haze=column(u.camPos.y,d.y,dist,.0004,.0036)+dist*.000085;
 let mist=column(u.camPos.y,d.y,dist,.0024,.055)*smoothstep(40.,340.,dist);
 let scatter=sky(normalize(vec3f(d.x,max(d.y,0.)*.35+.045,d.z)))*.92;
 let clear=color*exp(-haze)+scatter*(1.-exp(-haze));
 let pale=mix(vec3f(.5,.56,.66),vec3f(.9,.74,.56),pow(max(dot(d,SUN),0.),3.));
 return mix(pale,clear,exp(-min(mist,1.4)));
}
// Planck's law at 610, 550 and 465 nm. Radiance is compressed to fit the display range.
fn incandescence(kelvin:f32)->vec3f{
 let c=vec3f(23587.,26160.,30942.);
 let warm=1./max(kelvin,400.);
 let hue=pow(vec3f(1.,1.678,3.885)*exp((c.r-c)*warm),vec3f(1.,1.6,1.3));
 return hue*2.5*exp(c.r*.42*(1./1800.-warm));
}
// Every live fireball is a point light with a soft radius.
fn blastLight(p:vec3f,n:vec3f)->vec3f{
 var sum=vec3f(0);
 for(var k=0;k<i32(u.wreck.y);k++){
  let b=u.blasts[k];let R=b.body.w*.8;
  let l=b.core.xyz-p;let d2=dot(l,l);
  sum+=b.glow.rgb*(R*R/(R*R*.5+d2))*saturate(dot(n,l)*inverseSqrt(d2+.01)*.85+.15);
 }
 return sum;
}
struct Screen{@builtin(position) p:vec4f,@location(0) uv:vec2f}
@vertex fn quad(@builtin(vertex_index)i:u32)->Screen{
 let a=vec2f(f32((i<<1u)&2u),f32(i&2u));
 return Screen(vec4f(a*2.-1.,0,1),vec2f(a.x,1.-a.y));
}
