#include <metal_stdlib>
using namespace metal;
// Rainforest Ravine unified multi-bounce radiative transfer field:
//   p.w in [0.0..0.35]: Mossy cliff & backlit tropical fern chlorophyll multi-bounce SSS/GI
//   p.w in [0.35..0.68]: Waterfall mist & sunlit canopy volumetric Mie god-ray scattering
//   p.w in [0.68..1.00]: Emerald lagoon & underwater Petzold caustic volume scattering
// Inputs p in [0,1]^4:
//   p.x = normalized optical depth / foliage thickness / water depth
//   p.y = 0.5 * dot(V, L) + 0.5 (1 = forward scatter / backlit translucency / sunbeam cone)
//   p.z = 0.5 * dot(N, L) + 0.5 (or vertical canyon elevation 0=pool, 1=sunlit canopy crown)
//   p.w = continuous medium regime (drives FiLM +-r.w across foliage -> mist -> emerald water)

float3 ravineSunColor(float elev){
    const auto canopyGold=float3(1.00,0.92,0.70);
    const auto zenithWarm=float3(1.00,0.98,0.90);
    return mix(canopyGold,zenithWarm,smoothstep(0.0,1.0,elev));
}

float3 ravineAmbientTint(float h,float regime){
    const auto mossAmb=mix(float3(0.04,0.09,0.04),float3(0.24,0.40,0.13),h);
    const auto mistAmb=mix(float3(0.12,0.22,0.18),float3(0.46,0.58,0.50),h);
    const auto waterAmb=mix(float3(0.015,0.095,0.085),float3(0.07,0.27,0.22),h);
    const auto wMist=smoothstep(0.18,0.52,regime)*(1.0-smoothstep(0.56,0.86,regime));
    const auto wWater=smoothstep(0.54,0.88,regime);
    const auto wMoss=max(0.0,1.0-wMist-wWater);
    return mossAmb*wMoss+mistAmb*wMist+waterAmb*wWater;
}

float3 originalBase(float4 p){
    const auto tau=4.4*p.x*p.x+0.72*p.x;
    const auto h=p.z;
    const auto regime=p.w;
    const auto sun=ravineSunColor(h);
    const auto amb=ravineAmbientTint(h,regime);
    const auto beer=exp(-tau*0.85);
    const auto wMist=smoothstep(0.18,0.52,regime)*(1.0-smoothstep(0.56,0.86,regime));
    const auto wWater=smoothstep(0.54,0.88,regime);
    const auto wMoss=max(0.0,1.0-wMist-wWater);

    const auto mossBase=float3(0.20,0.34,0.08)*sun*beer*(0.24+0.46*h)+amb*0.42;
    const auto mistBase=sun*beer*0.30+amb*(0.30+0.34*h);
    const auto waterBase=mix(float3(0.012,0.068,0.056),float3(0.045,0.22,0.16),exp(-tau*0.55))*(0.42+0.58*h);

    const auto rad=mossBase*wMoss+mistBase*wMist+waterBase*wWater;
    return clamp(rad/(float3(1.0)+0.40*rad),float3(0.0),float3(1.0));
}

float3 base(float4 p){
return originalBase(p)*float(1.0);
}
float3 neural(float4 p,constant float4 *W){
float4 x[4];
const auto r=p*2.0-1.0;
x[0]=r;x[1]=sin(r*5.0);x[2]=cos(r*5.0);x[3]=float4(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
float4 a[11];
for(auto j=0u;j<11u;j++){
auto z=float4(0.0);
for(auto i=0u;i<4u;i++){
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
const auto k=176u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
const auto t=r.w;z=z*(1.0+t*W[660u+j])+t*W[671u+j];
b[j]=max(z,float4(0.0));
}
float4 c[11];
for(auto j=0u;j<11u;j++){
auto z=float4(0.0);
for(auto i=0u;i<11u;i++){
const auto v=b[i];
const auto k=176u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
const auto t=-r.w;z=z*(1.0+t*W[660u+j])+t*W[671u+j];
c[j]=max(z,float4(0.0));
}
const auto j=0u;
auto z=float4(0.0);
for(auto i=0u;i<11u;i++){
const auto v=c[i];
const auto k=682u+i*4u+j;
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
