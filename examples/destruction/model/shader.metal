#include <metal_stdlib>
using namespace metal;
struct Debris {
  float3 pos;
  float fracture;
  float3 sun;
  float fill;
  float depth;
};
struct Transport {
  float ambient;
  float visibility;
  float scatter;
  float stress;
};
Transport neural(Debris p,device const float4 *W){
float4 x[10];
x[0]=float4(p.pos[0],p.pos[1],p.pos[2],p.fracture)*2.0-1.0;
x[1]=float4(p.sun[0],p.sun[1],p.sun[2],p.fill)*2.0-1.0;
x[2]=float4(p.depth,0.5,0.5,0.5)*2.0-1.0;
const auto r=x[0];
x[3]=sin(2.0*x[0]);x[6]=cos(2.0*x[0]);
x[4]=sin(2.0*x[1]);x[7]=cos(2.0*x[1]);
x[5]=sin(2.0*x[2]);x[8]=cos(2.0*x[2]);
x[9]=float4(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
float4 a[11];
for(auto j=0u;j<11u;j++){
auto z=float4(0.0);
for(auto i=0u;i<10u;i++){
const auto v=x[i];
const auto k=0u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
a[j]=max(z,float4(0.0));
}
float4 b[11];
for(auto j=0u;j<11u;j++){
auto z=float4(0.0);
for(auto i=0u;i<11u;i++){
const auto v=a[i];
const auto k=440u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
const auto t=r.w;z=z*(1.0+t*W[924u+j])+t*W[935u+j];
b[j]=max(z,float4(0.0));
}
float4 c[11];
for(auto j=0u;j<11u;j++){
auto z=float4(0.0);
for(auto i=0u;i<11u;i++){
const auto v=b[i];
const auto k=440u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
const auto t=-r.w;z=z*(1.0+t*W[924u+j])+t*W[935u+j];
c[j]=max(z,float4(0.0));
}
float4 outv[1];
for(auto j=0u;j<1u;j++){
auto z=float4(0.0);
for(auto i=0u;i<11u;i++){
const auto v=c[i];
const auto k=946u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
outv[j]=clamp(z+float4(0.5),float4(0.0),float4(1.0));
}
return Transport{outv[0][0],outv[0][1],outv[0][2],outv[0][3]};
}
kernel void evaluate(device const float *inputs [[buffer(0)]],device float *pixels [[buffer(1)]],uint i [[thread_position_in_grid]]){
device const float *points=inputs+3960;
auto y=neural(Debris{float3(points[i*9u+0u],points[i*9u+1u],points[i*9u+2u]),points[i*9u+3u],float3(points[i*9u+4u],points[i*9u+5u],points[i*9u+6u]),points[i*9u+7u],points[i*9u+8u]},reinterpret_cast<device const float4*>(inputs));
pixels[i*4u+0u]=y.ambient;
pixels[i*4u+1u]=y.visibility;
pixels[i*4u+2u]=y.scatter;
pixels[i*4u+3u]=y.stress;
}
