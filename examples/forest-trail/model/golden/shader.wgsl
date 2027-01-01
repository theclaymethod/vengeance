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
@group(0) @binding(1) var<storage,read_write> pixels:array<vec4f>;
@compute @workgroup_size(64) fn evaluate(@builtin(global_invocation_id) idx:vec3u){let i=idx.x;let p=vec4f((vec2f(f32(i%1920u),f32(i/1920u))+0.5)/vec2f(1920,1080),0.43,0.57);pixels[i]=vec4f(neural(p),1.0);}
var<workgroup> tile:array<vec3f,64>;
@compute @workgroup_size(64) fn tiled(@builtin(workgroup_id) gid:vec3u,@builtin(local_invocation_index) lane:u32){let group=gid.x;
let x=(group%46u*7u+lane%8u)*6u;
let y=(group/46u*7u+lane/8u)*6u;
let q=min(vec2f(1.0),(vec2f(f32(x),f32(y))+0.5)/vec2f(1920.0,1080.0));
tile[lane]=neural(vec4f(q,0.43,0.57));
workgroupBarrier();
if(lane%8u==7u || lane/8u==7u || x>=1920u || y>=1080u){return;}
for(var j=0u;j<6u && y+j<1080u;j++){
    let v=f32(j)/6.0;
    let a=mix(tile[lane],tile[lane+8u],v);
    let b=mix(tile[lane+1u],tile[lane+9u],v);
    for(var k=0u;k<6u && x+k<1920u;k++){
        pixels[(y+j)*1920u+x+k]=vec4f(mix(a,b,f32(k)/6.0),1.0);
    }
}
}