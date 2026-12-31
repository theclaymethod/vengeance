struct SmokeSample {
  sun_depth:f32,
  flare_dist:f32,
  flare_depth:f32,
  cos_sun:f32,
  density:f32,
  height:f32,
}
struct SmokeLight {
  scatter:vec3f,
  shadow:f32,
}
@group(0) @binding(0) var<uniform> W:array<vec4f,984>;
fn neural(p:SmokeSample)->SmokeLight{
var x:array<vec4f,7>;
x[0]=vec4f(p.sun_depth,p.flare_dist,p.flare_depth,p.cos_sun)*2.0-1.0;
x[1]=vec4f(p.density,p.height,0.5,0.5)*2.0-1.0;
let r=x[0];
x[2]=sin(2.0*x[0]);x[4]=cos(2.0*x[0]);
x[3]=sin(2.0*x[1]);x[5]=cos(2.0*x[1]);
x[6]=vec4f(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
var a:array<vec4f,12>;
for(var j=0u;j<12u;j++){
var z=vec4f(0.0);
for(var i=0u;i<7u;i++){
let v=x[i];
let k=0u+i*48u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+12u];
z+=v[2]*W[k+24u];
z+=v[3]*W[k+36u];
}
a[j]=max(z,vec4f(0.0));
}
var b:array<vec4f,12>;
for(var j=0u;j<12u;j++){
var z=vec4f(0.0);
for(var i=0u;i<12u;i++){
let v=a[i];
let k=336u+i*48u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+12u];
z+=v[2]*W[k+24u];
z+=v[3]*W[k+36u];
}
let t=r.w;z=z*(1.0+t*W[912u+j])+t*W[924u+j];
b[j]=max(z,vec4f(0.0));
}
var c:array<vec4f,12>;
for(var j=0u;j<12u;j++){
var z=vec4f(0.0);
for(var i=0u;i<12u;i++){
let v=b[i];
let k=336u+i*48u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+12u];
z+=v[2]*W[k+24u];
z+=v[3]*W[k+36u];
}
let t=-r.w;z=z*(1.0+t*W[912u+j])+t*W[924u+j];
c[j]=max(z,vec4f(0.0));
}
var outv:array<vec4f,1>;
for(var j=0u;j<1u;j++){
var z=vec4f(0.0);
for(var i=0u;i<12u;i++){
let v=c[i];
let k=936u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
outv[j]=clamp(z+vec4f(0.5),vec4f(0.0),vec4f(1.0));
}
return SmokeLight(vec3f(outv[0][0],outv[0][1],outv[0][2]),outv[0][3]);
}
@group(0) @binding(1) var<storage,read> points:array<f32>;
@group(0) @binding(2) var<storage,read_write> pixels:array<f32>;
@compute @workgroup_size(64) fn evaluate(@builtin(global_invocation_id) id:vec3u){
let i=id.x;if(i>=arrayLength(&points)/6u){return;}
let y=neural(SmokeSample(points[i*6u+0u],points[i*6u+1u],points[i*6u+2u],points[i*6u+3u],points[i*6u+4u],points[i*6u+5u]));
pixels[i*4u+0u]=y.scatter[0];
pixels[i*4u+1u]=y.scatter[1];
pixels[i*4u+2u]=y.scatter[2];
pixels[i*4u+3u]=y.shadow;
}
