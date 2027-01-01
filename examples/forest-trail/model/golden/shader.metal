#include <metal_stdlib>
using namespace metal;
// golden: outputs ambient fill, leaf transmission and air scattering.
float3 originalBase(float4 p){
    return float3(0.35,0.3,0.25);
}

float3 base(float4 p){
return originalBase(p)*float(1.0);
}
float3 neural(float4 p,constant float4 *W){
float4 x[4];
const auto r=p*2.0-1.0;
x[0]=r;x[1]=sin(r*2.0);x[2]=cos(r*2.0);x[3]=float4(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
float4 a[13];
for(auto j=0u;j<13u;j++){
auto z=float4(0.0);
for(auto i=0u;i<4u;i++){
const auto v=x[i];
const auto k=0u+i*52u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+13u];
z+=v[2]*W[k+26u];
z+=v[3]*W[k+39u];
}
a[j]=max(z,float4(0.0));
}
float4 b[13];
for(auto j=0u;j<13u;j++){
auto z=float4(0.0);
for(auto i=0u;i<13u;i++){
const auto v=a[i];
const auto k=208u+i*52u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+13u];
z+=v[2]*W[k+26u];
z+=v[3]*W[k+39u];
}
const auto t=r.w;z=z*(1.0+t*W[884u+j])+t*W[897u+j];
b[j]=max(z,float4(0.0));
}
float4 c[13];
for(auto j=0u;j<13u;j++){
auto z=float4(0.0);
for(auto i=0u;i<13u;i++){
const auto v=b[i];
const auto k=208u+i*52u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+13u];
z+=v[2]*W[k+26u];
z+=v[3]*W[k+39u];
}
const auto t=-r.w;z=z*(1.0+t*W[884u+j])+t*W[897u+j];
c[j]=max(z,float4(0.0));
}
const auto j=0u;
auto z=float4(0.0);
for(auto i=0u;i<13u;i++){
const auto v=c[i];
const auto k=910u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
return clamp(z.xyz+base(p),float3(0.0),float3(1.0));
}
kernel void evaluate(constant float4* inputs [[buffer(0)]],device float4* pixels [[buffer(1)]],uint i [[thread_position_in_grid]]){float4 p=float4((float2(i%1920,i/1920)+0.5)/float2(1920,1080),0.43,0.57);pixels[i]=float4(neural(p,inputs),1);}
kernel void tiled(constant float4* inputs [[buffer(0)]],device float4* pixels [[buffer(1)]],uint group [[threadgroup_position_in_grid]],uint lane [[thread_index_in_threadgroup]]){threadgroup float3 tile[64];
const auto x=(group%46u*7u+lane%8u)*6u;
const auto y=(group/46u*7u+lane/8u)*6u;
const auto q=min(float2(1.0),(float2(float(x),float(y))+0.5)/float2(1920.0,1080.0));
tile[lane]=neural(float4(q,0.43,0.57),inputs);
threadgroup_barrier(mem_flags::mem_threadgroup);
if(lane%8u==7u || lane/8u==7u || x>=1920u || y>=1080u){return;}
for(auto j=0u;j<6u && y+j<1080u;j++){
    const auto v=float(j)/6.0;
    const auto a=mix(tile[lane],tile[lane+8u],v);
    const auto b=mix(tile[lane+1u],tile[lane+9u],v);
    for(auto k=0u;k<6u && x+k<1920u;k++){
        pixels[(y+j)*1920u+x+k]=float4(mix(a,b,float(k)/6.0),1.0);
    }
}
}
