diagnostic(off,derivative_uniformity);
struct Blast {
 body:vec4f,  // xyz: centre, w: fireball radius
 look:vec4f,  // x: heat, y: opacity, z: seed, w: cloud transmission to the camera
 wave:vec4f,  // x: shock radius, y: shock strength, z: light, w: age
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
 blasts:array<Blast,4>,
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
struct Screen{@builtin(position) p:vec4f,@location(0) uv:vec2f}
@vertex fn quad(@builtin(vertex_index)i:u32)->Screen{
 let a=vec2f(f32((i<<1u)&2u),f32(i&2u));
 return Screen(vec4f(a*2.-1.,0,1),vec2f(a.x,1.-a.y));
}
