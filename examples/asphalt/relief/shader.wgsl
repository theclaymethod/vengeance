struct Patch {
  uv:vec2f,
}
struct Relief {
  tilt:vec2f,
  height:f32,
  roughness:f32,
}
@group(0) @binding(0) var<uniform> W:array<vec4f,2040>;
fn neural(p:Patch)->Relief{
var x:array<vec4f,4>;
x[0]=vec4f(p.uv[0],p.uv[1],0.5,0.5)*2.0-1.0;
let r=x[0];
x[1]=sin(2.0*x[0]);x[2]=cos(2.0*x[0]);
x[3]=vec4f(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
var a:array<vec4f,20>;
for(var j=0u;j<20u;j++){
var z=vec4f(0.0);
for(var i=0u;i<4u;i++){
let v=x[i];
let k=0u+i*80u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+20u];
z+=v[2]*W[k+40u];
z+=v[3]*W[k+60u];
}
a[j]=max(z,vec4f(0.0));
}
var b:array<vec4f,20>;
for(var j=0u;j<20u;j++){
var z=vec4f(0.0);
for(var i=0u;i<20u;i++){
let v=a[i];
let k=320u+i*80u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+20u];
z+=v[2]*W[k+40u];
z+=v[3]*W[k+60u];
}
let t=r.w;z=z*(1.0+t*W[1920u+j])+t*W[1940u+j];
b[j]=max(z,vec4f(0.0));
}
var c:array<vec4f,20>;
for(var j=0u;j<20u;j++){
var z=vec4f(0.0);
for(var i=0u;i<20u;i++){
let v=b[i];
let k=320u+i*80u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+20u];
z+=v[2]*W[k+40u];
z+=v[3]*W[k+60u];
}
let t=-r.w;z=z*(1.0+t*W[1920u+j])+t*W[1940u+j];
c[j]=max(z,vec4f(0.0));
}
var outv:array<vec4f,1>;
for(var j=0u;j<1u;j++){
var z=vec4f(0.0);
for(var i=0u;i<20u;i++){
let v=c[i];
let k=1960u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
outv[j]=clamp(z+vec4f(0.5),vec4f(0.0),vec4f(1.0));
}
return Relief(vec2f(outv[0][0],outv[0][1]),outv[0][2],outv[0][3]);
}
@group(0) @binding(1) var<storage,read> points:array<f32>;
@group(0) @binding(2) var<storage,read_write> pixels:array<f32>;
@compute @workgroup_size(64) fn evaluate(@builtin(global_invocation_id) id:vec3u){
let i=id.x;if(i>=arrayLength(&points)/2u){return;}
let y=neural(Patch(vec2f(points[i*2u+0u],points[i*2u+1u])));
pixels[i*4u+0u]=y.tilt[0];
pixels[i*4u+1u]=y.tilt[1];
pixels[i*4u+2u]=y.height;
pixels[i*4u+3u]=y.roughness;
}
