// golden: outputs ambient fill, leaf transmission and air scattering.
fn originalBase(p:vec4f)->vec3f {
    return vec3f(0.35,0.3,0.25);
}

fn base(p:vec4f)->vec3f {
return originalBase(p)*f32(1.0);
}

@group(0) @binding(0) var<uniform> W:array<vec4f,962>;
fn neural(p:vec4f)->vec3f {
var x:array<vec4f,4>;
let r=p*2.0-1.0;
x[0]=r;x[1]=sin(r*2.0);x[2]=cos(r*2.0);x[3]=vec4f(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
var a:array<vec4f,13>;
for(var j=0u;j<13u;j++){
var z=vec4f(0.0);
for(var i=0u;i<4u;i++){
let v=x[i];
let k=0u+i*52u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+13u];
z+=v[2]*W[k+26u];
z+=v[3]*W[k+39u];
}
a[j]=max(z,vec4f(0.0));
}
var b:array<vec4f,13>;
for(var j=0u;j<13u;j++){
var z=vec4f(0.0);
for(var i=0u;i<13u;i++){
let v=a[i];
let k=208u+i*52u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+13u];
z+=v[2]*W[k+26u];
z+=v[3]*W[k+39u];
}
let t=r.w;z=z*(1.0+t*W[884u+j])+t*W[897u+j];
b[j]=max(z,vec4f(0.0));
}
var c:array<vec4f,13>;
for(var j=0u;j<13u;j++){
var z=vec4f(0.0);
for(var i=0u;i<13u;i++){
let v=b[i];
let k=208u+i*52u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+13u];
z+=v[2]*W[k+26u];
z+=v[3]*W[k+39u];
}
let t=-r.w;z=z*(1.0+t*W[884u+j])+t*W[897u+j];
c[j]=max(z,vec4f(0.0));
}
let j=0u;
var z=vec4f(0.0);
for(var i=0u;i<13u;i++){
let v=c[i];
let k=910u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
return clamp(z.xyz+base(p),vec3f(0.0),vec3f(1.0));
}

fn eval_neural_particle_light(pos:vec3f,density:f32,light_dir:vec3f)->f32 {
    let p=pos*inverseSqrt(max(1.0,dot(pos,pos)));
    let sun=light_dir*inverseSqrt(max(1e-8,dot(light_dir,light_dir)));
    let uv=vec4f(p.xy*0.5+0.5,clamp(density/6.0,0.0,1.0),0.5+0.5*dot(p,sun));
    return dot(neural(uv),vec3f(0.2126,0.7152,0.0722));
}

// Rotate on rings so the velocity stays tangent to the radius.
fn neural_curl(p:vec2f,time:f32)->vec2f {
    let r2=clamp(dot(p,p),0.0,1.0);
    let angle=time*neural(vec4f(r2,0.5,0.43,0.57)).x;
    return p*cos(angle)+vec2f(-p.y,p.x)*sin(angle);
}