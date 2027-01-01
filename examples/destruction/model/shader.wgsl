struct Debris {
  pos:vec3f,
  fracture:f32,
  sun:vec3f,
  fill:f32,
  depth:f32,
}
struct Transport {
  ambient:f32,
  visibility:f32,
  scatter:f32,
  stress:f32,
}
@group(0) @binding(0) var<uniform> W:array<vec4f,990>;
fn neural(p:Debris)->Transport{
var x:array<vec4f,10>;
x[0]=vec4f(p.pos[0],p.pos[1],p.pos[2],p.fracture)*2.0-1.0;
x[1]=vec4f(p.sun[0],p.sun[1],p.sun[2],p.fill)*2.0-1.0;
x[2]=vec4f(p.depth,0.5,0.5,0.5)*2.0-1.0;
let r=x[0];
x[3]=sin(2.0*x[0]);x[6]=cos(2.0*x[0]);
x[4]=sin(2.0*x[1]);x[7]=cos(2.0*x[1]);
x[5]=sin(2.0*x[2]);x[8]=cos(2.0*x[2]);
x[9]=vec4f(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
var a:array<vec4f,11>;
for(var j=0u;j<11u;j++){
var z=vec4f(0.0);
for(var i=0u;i<10u;i++){
let v=x[i];
let k=0u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
a[j]=max(z,vec4f(0.0));
}
var b:array<vec4f,11>;
for(var j=0u;j<11u;j++){
var z=vec4f(0.0);
for(var i=0u;i<11u;i++){
let v=a[i];
let k=440u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
let t=r.w;z=z*(1.0+t*W[924u+j])+t*W[935u+j];
b[j]=max(z,vec4f(0.0));
}
var c:array<vec4f,11>;
for(var j=0u;j<11u;j++){
var z=vec4f(0.0);
for(var i=0u;i<11u;i++){
let v=b[i];
let k=440u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
let t=-r.w;z=z*(1.0+t*W[924u+j])+t*W[935u+j];
c[j]=max(z,vec4f(0.0));
}
var outv:array<vec4f,1>;
for(var j=0u;j<1u;j++){
var z=vec4f(0.0);
for(var i=0u;i<11u;i++){
let v=c[i];
let k=946u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
outv[j]=clamp(z+vec4f(0.5),vec4f(0.0),vec4f(1.0));
}
return Transport(outv[0][0],outv[0][1],outv[0][2],outv[0][3]);
}
@group(0) @binding(1) var<storage,read> points:array<f32>;
@group(0) @binding(2) var<storage,read_write> pixels:array<f32>;
@compute @workgroup_size(64) fn evaluate(@builtin(global_invocation_id) id:vec3u){
let i=id.x;if(i>=arrayLength(&points)/9u){return;}
let y=neural(Debris(vec3f(points[i*9u+0u],points[i*9u+1u],points[i*9u+2u]),points[i*9u+3u],vec3f(points[i*9u+4u],points[i*9u+5u],points[i*9u+6u]),points[i*9u+7u],points[i*9u+8u]));
pixels[i*4u+0u]=y.ambient;
pixels[i*4u+1u]=y.visibility;
pixels[i*4u+2u]=y.scatter;
pixels[i*4u+3u]=y.stress;
}
