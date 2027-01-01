#include <metal_stdlib>
using namespace metal;
struct Beam {
  float across;
  float spread;
};
struct Focus {
  float3 rgb;
};
Focus neural(Beam p,device const float4 *W){
float4 x[4];
x[0]=float4(p.across,p.spread,0.5,0.5)*2.0-1.0;
const auto r=x[0];
x[1]=sin(2.0*x[0]);x[2]=cos(2.0*x[0]);
x[3]=float4(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
float4 a[20];
for(auto j=0u;j<20u;j++){
auto z=float4(0.0);
for(auto i=0u;i<4u;i++){
const auto v=x[i];
const auto k=0u+i*80u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+20u];
z+=v[2]*W[k+40u];
z+=v[3]*W[k+60u];
}
a[j]=max(z,float4(0.0));
}
float4 b[20];
for(auto j=0u;j<20u;j++){
auto z=float4(0.0);
for(auto i=0u;i<20u;i++){
const auto v=a[i];
const auto k=320u+i*80u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+20u];
z+=v[2]*W[k+40u];
z+=v[3]*W[k+60u];
}
const auto t=r.w;z=z*(1.0+t*W[1920u+j])+t*W[1940u+j];
b[j]=max(z,float4(0.0));
}
float4 c[20];
for(auto j=0u;j<20u;j++){
auto z=float4(0.0);
for(auto i=0u;i<20u;i++){
const auto v=b[i];
const auto k=320u+i*80u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+20u];
z+=v[2]*W[k+40u];
z+=v[3]*W[k+60u];
}
const auto t=-r.w;z=z*(1.0+t*W[1920u+j])+t*W[1940u+j];
c[j]=max(z,float4(0.0));
}
float4 outv[1];
for(auto j=0u;j<1u;j++){
auto z=float4(0.0);
for(auto i=0u;i<20u;i++){
const auto v=c[i];
const auto k=1960u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
outv[j]=clamp(z+float4(0.5),float4(0.0),float4(1.0));
}
return Focus{float3(outv[0][0],outv[0][1],outv[0][2])};
}
kernel void evaluate(device const float *inputs [[buffer(0)]],device float *pixels [[buffer(1)]],uint i [[thread_position_in_grid]]){
device const float *points=inputs+8160;
auto y=neural(Beam{points[i*2u+0u],points[i*2u+1u]},reinterpret_cast<device const float4*>(inputs));
pixels[i*3u+0u]=y.rgb[0];
pixels[i*3u+1u]=y.rgb[1];
pixels[i*3u+2u]=y.rgb[2];
}
