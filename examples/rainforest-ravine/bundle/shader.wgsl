// Rainforest Ravine unified multi-bounce radiative transfer field:
//   p.w in [0.0..0.35]: Mossy cliff & backlit tropical fern chlorophyll multi-bounce SSS/GI
//   p.w in [0.35..0.68]: Waterfall mist & sunlit canopy volumetric Mie god-ray scattering
//   p.w in [0.68..1.00]: Emerald lagoon & underwater Petzold caustic volume scattering
// Inputs p in [0,1]^4:
//   p.x = normalized optical depth / foliage thickness / water depth
//   p.y = 0.5 * dot(V, L) + 0.5 (1 = forward scatter / backlit translucency / sunbeam cone)
//   p.z = 0.5 * dot(N, L) + 0.5 (or vertical canyon elevation 0=pool, 1=sunlit canopy crown)
//   p.w = continuous medium regime (drives FiLM +-r.w across foliage -> mist -> emerald water)

fn ravineSunColor(elev:f32)->vec3f {
    let canopyGold=vec3f(1.00,0.92,0.70);
    let zenithWarm=vec3f(1.00,0.98,0.90);
    return mix(canopyGold,zenithWarm,smoothstep(0.0,1.0,elev));
}

fn ravineAmbientTint(h:f32,regime:f32)->vec3f {
    let mossAmb=mix(vec3f(0.04,0.09,0.04),vec3f(0.24,0.40,0.13),h);
    let mistAmb=mix(vec3f(0.12,0.22,0.18),vec3f(0.46,0.58,0.50),h);
    let waterAmb=mix(vec3f(0.015,0.095,0.085),vec3f(0.07,0.27,0.22),h);
    let wMist=smoothstep(0.18,0.52,regime)*(1.0-smoothstep(0.56,0.86,regime));
    let wWater=smoothstep(0.54,0.88,regime);
    let wMoss=max(0.0,1.0-wMist-wWater);
    return mossAmb*wMoss+mistAmb*wMist+waterAmb*wWater;
}

fn originalBase(p:vec4f)->vec3f {
    let tau=4.4*p.x*p.x+0.72*p.x;
    let h=p.z;
    let regime=p.w;
    let sun=ravineSunColor(h);
    let amb=ravineAmbientTint(h,regime);
    let beer=exp(-tau*0.85);
    let wMist=smoothstep(0.18,0.52,regime)*(1.0-smoothstep(0.56,0.86,regime));
    let wWater=smoothstep(0.54,0.88,regime);
    let wMoss=max(0.0,1.0-wMist-wWater);

    let mossBase=vec3f(0.20,0.34,0.08)*sun*beer*(0.24+0.46*h)+amb*0.42;
    let mistBase=sun*beer*0.30+amb*(0.30+0.34*h);
    let waterBase=mix(vec3f(0.012,0.068,0.056),vec3f(0.045,0.22,0.16),exp(-tau*0.55))*(0.42+0.58*h);

    let rad=mossBase*wMoss+mistBase*wMist+waterBase*wWater;
    return clamp(rad/(vec3f(1.0)+0.40*rad),vec3f(0.0),vec3f(1.0));
}

fn base(p:vec4f)->vec3f {
return originalBase(p)*f32(1.0);
}

@group(0) @binding(0) var<uniform> W:array<vec4f,726>;
fn neural(p:vec4f)->vec3f {
var x:array<vec4f,4>;
let r=p*2.0-1.0;
x[0]=r;x[1]=sin(r*5.0);x[2]=cos(r*5.0);x[3]=vec4f(1.0,r.x*r.y,r.z*r.w,r.x*r.w);
var a:array<vec4f,11>;
for(var j=0u;j<11u;j++){
var z=vec4f(0.0);
for(var i=0u;i<4u;i++){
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
let k=176u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
let t=r.w;z=z*(1.0+t*W[660u+j])+t*W[671u+j];
b[j]=max(z,vec4f(0.0));
}
var c:array<vec4f,11>;
for(var j=0u;j<11u;j++){
var z=vec4f(0.0);
for(var i=0u;i<11u;i++){
let v=b[i];
let k=176u+i*44u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+11u];
z+=v[2]*W[k+22u];
z+=v[3]*W[k+33u];
}
let t=-r.w;z=z*(1.0+t*W[660u+j])+t*W[671u+j];
c[j]=max(z,vec4f(0.0));
}
let j=0u;
var z=vec4f(0.0);
for(var i=0u;i<11u;i++){
let v=c[i];
let k=682u+i*4u+j;
z+=v[0]*W[k+0u];
z+=v[1]*W[k+1u];
z+=v[2]*W[k+2u];
z+=v[3]*W[k+3u];
}
return clamp(z.xyz+base(p),vec3f(0.0),vec3f(1.0));
}
@group(0) @binding(1) var<storage,read_write> pixels:array<vec4f>;
@compute @workgroup_size(64) fn evaluate(@builtin(global_invocation_id) idx:vec3u){let i=idx.x;let p=vec4f((vec2f(f32(i%1920u),f32(i/1920u))+0.5)/vec2f(1920,1080),0.43,0.57);pixels[i]=vec4f(neural(p),1.0);}
var<workgroup> tile:array<vec3f,64>;
@compute @workgroup_size(64) fn tiled(@builtin(workgroup_id) gid:vec3u,@builtin(local_invocation_index) lane:u32){let group=gid.x;
let x=(group%46u*7u+lane%8u)*6u;
let y=(group/46u*7u+lane/8u)*6u;
let q=min(vec2f(1.0),(vec2f(f32(x),f32(y))+0.5)/vec2f(1920.0,1080.0));
tile[lane]=neural(vec4f(q,0.43,0.57));
workgroupBarrier();
if(lane%8u==7u || lane/8u==7u || x>=1920u || y>=1080u){return;}
for(var j=0u;j<6u && y+j<1080u;j++){
    let v=f32(j)/6.0;
    let a=mix(tile[lane],tile[lane+8u],v);
    let b=mix(tile[lane+1u],tile[lane+9u],v);
    for(var k=0u;k<6u && x+k<1920u;k++){
        pixels[(y+j)*1920u+x+k]=vec4f(mix(a,b,f32(k)/6.0),1.0);
    }
}
}