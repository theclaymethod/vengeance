struct Cloud {
  fill:f32,
  path:f32,
  height:f32,
  sun:f32,
}
struct Flux {
  ambient:f32,
  visibility:f32,
  bounce:f32,
}
@group(0) @binding(0) var<uniform> W:array<vec4f,432>;
fn neural(p:Cloud)->Flux{
var x:array<vec4f,4>;
x[0]=vec4f(p.fill,p.path,p.height,p.sun)*2.0-1.0;
let r=x[0];
x[1]=sin(2.0*x[0]);x[2]=cos(2.0*x[0]);
x[3]=vec4f(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
var a:array<vec4f,8>;
for(var j=0u;j<8u;j++){
var z=vec4f(0.0);
for(var i=0u;i<4u;i++){
let v=x[i];
let k=0u+i*32u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+8u];
z+=v[2]*W[k+16u];
z+=v[3]*W[k+24u];
}
a[j]=max(z,vec4f(0.0));
}
var b:array<vec4f,8>;
for(var j=0u;j<8u;j++){
var z=vec4f(0.0);
for(var i=0u;i<8u;i++){
let v=a[i];
let k=128u+i*32u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+8u];
z+=v[2]*W[k+16u];
z+=v[3]*W[k+24u];
}
let t=r.w;z=z*(1.0+t*W[384u+j])+t*W[392u+j];
b[j]=max(z,vec4f(0.0));
}
var c:array<vec4f,8>;
for(var j=0u;j<8u;j++){
var z=vec4f(0.0);
for(var i=0u;i<8u;i++){
let v=b[i];
let k=128u+i*32u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+8u];
z+=v[2]*W[k+16u];
z+=v[3]*W[k+24u];
}
let t=-r.w;z=z*(1.0+t*W[384u+j])+t*W[392u+j];
c[j]=max(z,vec4f(0.0));
}
var outv:array<vec4f,1>;
for(var j=0u;j<1u;j++){
var z=vec4f(0.0);
for(var i=0u;i<8u;i++){
let v=c[i];
let k=400u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
outv[j]=clamp(z+vec4f(0.5),vec4f(0.0),vec4f(1.0));
}
return Flux(outv[0][0],outv[0][1],outv[0][2]);
}
@group(0) @binding(1) var<storage,read> points:array<f32>;
@group(0) @binding(2) var<storage,read_write> pixels:array<f32>;
@compute @workgroup_size(64) fn evaluate(@builtin(global_invocation_id) id:vec3u){
let i=id.x;if(i>=arrayLength(&points)/4u){return;}
let y=neural(Cloud(points[i*4u+0u],points[i*4u+1u],points[i*4u+2u],points[i*4u+3u]));
pixels[i*3u+0u]=y.ambient;
pixels[i*3u+1u]=y.visibility;
pixels[i*3u+2u]=y.bounce;
}
