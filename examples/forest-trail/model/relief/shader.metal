#include <metal_stdlib>
using namespace metal;
struct Patch {
  float2 uv;
};
struct Relief {
  float2 tilt;
  float height;
  float roughness;
};
Relief neural(Patch p,device const float4 *W){
float4 x[4];
x[0]=float4(p.uv[0],p.uv[1],0.5,0.5)*2.0-1.0;
const auto r=x[0];
x[1]=sin(2.0*x[0]);x[2]=cos(2.0*x[0]);
x[3]=float4(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
float4 a[7];
for(auto j=0u;j<7u;j++){
auto z=float4(0.0);
for(auto i=0u;i<4u;i++){
const auto v=x[i];
const auto k=0u+i*28u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+7u];
z+=v[2]*W[k+14u];
z+=v[3]*W[k+21u];
}
a[j]=max(z,float4(0.0));
}
float4 b[7];
for(auto j=0u;j<7u;j++){
auto z=float4(0.0);
for(auto i=0u;i<7u;i++){
const auto v=a[i];
const auto k=112u+i*28u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+7u];
z+=v[2]*W[k+14u];
z+=v[3]*W[k+21u];
}
const auto t=r.w;z=z*(1.0+t*W[308u+j])+t*W[315u+j];
b[j]=max(z,float4(0.0));
}
float4 c[7];
for(auto j=0u;j<7u;j++){
auto z=float4(0.0);
for(auto i=0u;i<7u;i++){
const auto v=b[i];
const auto k=112u+i*28u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+7u];
z+=v[2]*W[k+14u];
z+=v[3]*W[k+21u];
}
const auto t=-r.w;z=z*(1.0+t*W[308u+j])+t*W[315u+j];
c[j]=max(z,float4(0.0));
}
float4 outv[1];
for(auto j=0u;j<1u;j++){
auto z=float4(0.0);
for(auto i=0u;i<7u;i++){
const auto v=c[i];
const auto k=322u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
outv[j]=clamp(z+float4(0.5),float4(0.0),float4(1.0));
}
return Relief{float2(outv[0][0],outv[0][1]),outv[0][2],outv[0][3]};
}
kernel void evaluate(device const float *inputs [[buffer(0)]],device float *pixels [[buffer(1)]],uint i [[thread_position_in_grid]]){
device const float *points=inputs+1400;
auto y=neural(Patch{float2(points[i*2u+0u],points[i*2u+1u])},reinterpret_cast<device const float4*>(inputs));
pixels[i*4u+0u]=y.tilt[0];
pixels[i*4u+1u]=y.tilt[1];
pixels[i*4u+2u]=y.height;
pixels[i*4u+3u]=y.roughness;
}
