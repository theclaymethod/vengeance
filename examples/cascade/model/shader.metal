#include <metal_stdlib>
using namespace metal;
struct Cloud {
  float fill;
  float path;
  float height;
  float sun;
};
struct Flux {
  float ambient;
  float visibility;
  float bounce;
};
Flux neural(Cloud p,device const float4 *W){
float4 x[4];
x[0]=float4(p.fill,p.path,p.height,p.sun)*2.0-1.0;
const auto r=x[0];
x[1]=sin(2.0*x[0]);x[2]=cos(2.0*x[0]);
x[3]=float4(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
float4 a[8];
for(auto j=0u;j<8u;j++){
auto z=float4(0.0);
for(auto i=0u;i<4u;i++){
const auto v=x[i];
const auto k=0u+i*32u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+8u];
z+=v[2]*W[k+16u];
z+=v[3]*W[k+24u];
}
a[j]=max(z,float4(0.0));
}
float4 b[8];
for(auto j=0u;j<8u;j++){
auto z=float4(0.0);
for(auto i=0u;i<8u;i++){
const auto v=a[i];
const auto k=128u+i*32u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+8u];
z+=v[2]*W[k+16u];
z+=v[3]*W[k+24u];
}
const auto t=r.w;z=z*(1.0+t*W[384u+j])+t*W[392u+j];
b[j]=max(z,float4(0.0));
}
float4 c[8];
for(auto j=0u;j<8u;j++){
auto z=float4(0.0);
for(auto i=0u;i<8u;i++){
const auto v=b[i];
const auto k=128u+i*32u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+8u];
z+=v[2]*W[k+16u];
z+=v[3]*W[k+24u];
}
const auto t=-r.w;z=z*(1.0+t*W[384u+j])+t*W[392u+j];
c[j]=max(z,float4(0.0));
}
float4 outv[1];
for(auto j=0u;j<1u;j++){
auto z=float4(0.0);
for(auto i=0u;i<8u;i++){
const auto v=c[i];
const auto k=400u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
outv[j]=clamp(z+float4(0.5),float4(0.0),float4(1.0));
}
return Flux{outv[0][0],outv[0][1],outv[0][2]};
}
kernel void evaluate(device const float *inputs [[buffer(0)]],device float *pixels [[buffer(1)]],uint i [[thread_position_in_grid]]){
device const float *points=inputs+1728;
auto y=neural(Cloud{points[i*4u+0u],points[i*4u+1u],points[i*4u+2u],points[i*4u+3u]},reinterpret_cast<device const float4*>(inputs));
pixels[i*3u+0u]=y.ambient;
pixels[i*3u+1u]=y.visibility;
pixels[i*3u+2u]=y.bounce;
}
