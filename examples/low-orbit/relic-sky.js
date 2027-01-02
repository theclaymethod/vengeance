export const MOODS = {
  night: { key: [0, 0, 0], direct: [0.046, 0.067, 0.100], ambient: [0.0027, 0.0041, 0.0084] },
  grazing: { key: [-0.35, 0, 0.55], direct: [0.066, 0.064, 0.078], ambient: [0.0024, 0.0036, 0.0078] },
  zenith: { key: [0.40, 0, 0.30], direct: [0.040, 0.070, 0.112], ambient: [0.0031, 0.0048, 0.0096] },
  terminator: { key: [-0.28, 2.3, 0.70], direct: [0.104, 0.058, 0.044], ambient: [0.0040, 0.0040, 0.0090] },
};
export const HELD_OUT = 'terminator';
export const TILE = 2;

const KEEP = ['sq', 'geodetic', 'travel', 'distanceUp', 'mapSpace', 'clearing', 'squall', 'forecast', 'wool', 'plume'];

const COMMON = `
precision highp float;
uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform vec4 relicFrame;
uniform vec3 relicKey;
uniform vec2 relicGain;

struct Site { vec2 ll; vec3 N; vec3 d; float dist; bool hit; };
struct Deck { vec2 eye; vec2 key; float inc; float anvil; float clearPatch; float illumination; vec4 eddy; float ceiling; float shear; float baseLod; float cirrus; vec3 upper; vec3 L; };

Site siteAt(vec2 pixel){
  vec2 ndc=pixel/relicFrame.xy*2.-1.;
  vec3 ray=vec3(ndc.x/projectionMatrix[0][0],ndc.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
  vec3 d=orbital*normalize(ray);
  float q=-6791.*d.y;
  float disc=q*q-420.*13162.;
  float t=q-sqrt(max(disc,0.));
  vec3 loc=d*t;
  return Site(geodetic(loc),normalize(loc+vec3(0.,6791.,0.)),d,t,disc>0.&&q>0.);
}
vec3 keyAt(vec3 N){
  float e=dot(groundMoon,N);
  if(relicKey.x==0.&&relicKey.y==0.)return groundMoon;
  vec3 t=normalize(groundMoon-N*e+vec3(1.e-5,0.,0.));
  t=t*cos(relicKey.y)+cross(N,t)*sin(relicKey.y);
  float raised=clamp(e+relicKey.x,.07,.97);
  return normalize(t*sqrt(1.-raised*raised)+N*raised);
}
Deck deckAt(Site s,vec2 pixel){
  Deck k;
  k.L=keyAt(s.N);
  k.eye=travel(-s.d,s.ll);
  k.key=travel(k.L,s.ll)/max(.18,dot(s.N,k.L));
  k.inc=max(0.,-dot(s.d,s.N));
  vec2 mid=s.ll+k.eye*distanceUp(k.inc,5.);
  vec2 storm=squall(mid);
  k.anvil=storm.x;
  k.clearPatch=clearing(mid);
  k.illumination=storm.y;
  vec2 top=s.ll+k.eye*distanceUp(k.inc,12.);
  vec2 km=mapSpace(mid);
  Site right=siteAt(pixel+vec2(1.,0.));
  Site up=siteAt(pixel+vec2(0.,1.));
  vec2 dx=mapSpace(right.ll+travel(-right.d,right.ll)*distanceUp(max(0.,-dot(right.d,right.N)),5.))-km;
  vec2 dy=mapSpace(up.ll+travel(-up.d,up.ll)*distanceUp(max(0.,-dot(up.d,up.N)),5.))-km;
  k.baseLod=max(0.,.5*log2(max(.01,max(dot(dx,dx),dot(dy,dy)))));
  k.upper=forecast(top,12.,k.anvil,k.clearPatch,k.baseLod);
  k.cirrus=plume(k.upper.g,k.upper.b,k.clearPatch);
  k.eddy=textureLod(front,km*.001073+.135,k.baseLod);
  k.anvil*=1.+.56*(smoothstep(.28,.78,k.eddy.r)-.5);
  k.ceiling=10.42+3.48*(k.eddy.g-.48);
  k.shear=k.eddy.b-.5;
  return k;
}
vec3 layerAt(Site s,Deck k,vec2 p,float z,float lod){
  vec3 layer=forecast(p,z,k.anvil,k.clearPatch,lod);
  layer.x+=.132*(k.eddy.b-.47)*(smoothstep(1.5,7.8,z)-.12);
  layer.x+=.27*(layer.z-.49)*smoothstep(5.5,10.,z);
  return layer;
}
float capAt(Deck k,float z){return 1.-smoothstep(k.ceiling-2.34,k.ceiling+1.22,z);}

vec4 original(Site s,Deck k,int samples){
  float transit=1.;
  vec3 sum=vec3(0.);
  float dz=12./float(samples);
  float airMass=1./max(.36,k.inc);
  float lod=max(k.baseLod,log2(max(1.,.44*dz/max(.08,k.inc))));
  for(int j=0;j<samples;j++){
    float z=12.83-dz*(float(j)+.54+.39*k.shear);
    vec2 p=s.ll+k.eye*distanceUp(k.inc,z);
    vec3 layer=layerAt(s,k,p,z,lod);
    float fog=wool(layer,z)*capAt(k,z);
    float density=1.-exp2(-.44*fog*dz*airMass);
    vec3 cover=forecast(p+k.key*2.,z+2.,k.anvil,k.clearPatch,lod+.37);
    float shade=wool(cover,z+2.)*capAt(k,z+2.);
    float lightToCloud=clamp(.93+1.32*(layer.y+layer.z-1.),.42,1.56);
    float gradient=clamp(.73+(fog-shade)*1.16,0.,1.42);
    float direct=exp(-3.15*shade)*gradient*lightToCloud;
    float light=(.49+.89*layer.b)*exp(-.043*sq(z-6.));
    sum+=vec3(direct,light,exp(-z*.165))*(transit*density);
    transit*=1.-density;
  }
  return vec4(transit,sum);
}

float henyey(float c,float g){return (1.-g*g)/pow(1.+g*g-2.*g*c,1.5);}

vec4 teacher(Site s,Deck k){
  const int N=96;
  float transit=1.;
  vec3 sum=vec3(0.);
  float dz=12./float(N);
  float airMass=1./max(.36,k.inc);
  float lod=max(k.baseLod,log2(max(1.,.44*dz/max(.08,k.inc))));
  float g=relicKey.z;
  float c=dot(s.d,k.L);
  float phase=mix(1.,.72*henyey(c,g)+.28*henyey(c,-.35),.6);
  float jitter=fract(52.9829189*fract(dot(s.ll*4096.,vec2(.06711056,.00583715))));
  float lift[9]=float[](0.,.25,.6,1.1,1.8,2.7,3.9,5.5,7.6);
  for(int j=0;j<N;j++){
    float z=12.83-dz*(float(j)+.15+.7*jitter+.39*k.shear);
    vec2 p=s.ll+k.eye*distanceUp(k.inc,z);
    vec3 layer=layerAt(s,k,p,z,lod);
    float fog=wool(layer,z)*capAt(k,z);
    float density=1.-exp2(-.44*fog*dz*airMass);
    if(density<=0.)continue;
    float tau=0.;
    float first=0.;
    for(int i=0;i<8;i++){
      float h=.5*(lift[i]+lift[i+1]);
      vec3 above=layerAt(s,k,p+k.key*h,z+h,lod+.25);
      float w=wool(above,z+h)*capAt(k,z+h);
      if(i==3)first=w;
      tau+=w*(lift[i+1]-lift[i]);
    }
    float multi=(exp(-1.35*tau)+.5*exp(-.47*tau)+.25*exp(-.165*tau))/1.75;
    float lightToCloud=clamp(.93+1.32*(layer.y+layer.z-1.),.42,1.56);
    float rim=clamp(.80+(fog-first)*1.05,0.,1.45);
    float direct=multi*rim*phase*lightToCloud;
    float below=0.;
    for(int i=0;i<4;i++){
      float zz=z*(float(i)+.5)/4.;
      vec3 under=layerAt(s,k,s.ll+k.eye*distanceUp(k.inc,zz),zz,lod+1.);
      below+=wool(under,zz)*capAt(k,zz)*z/4.;
    }
    float glow=exp(-z*.075)*exp(-.42*below);
    float light=(.49+.89*layer.b)*exp(-.043*sq(z-6.));
    sum+=vec3(direct,light,glow)*(transit*density);
    transit*=1.-density;
  }
  return vec4(transit,sum.x*relicGain.x,sum.y,sum.z*relicGain.y);
}

vec4 auxiliary(Site s,Deck k){
  float dz=12./18.;
  float lod=max(k.baseLod,log2(max(1.,.44*dz/max(.08,k.inc))));
  float umbra=forecast(s.ll+k.key*5.,5.,k.anvil,k.clearPatch,lod).x;
  return vec4(k.illumination,k.cirrus,.85*smoothstep(.55,1.01,umbra),1.);
}
void features(Site s,Deck k,out vec4 f[4]){
  float transit=1.;
  vec3 sum=vec3(0.);
  vec4 bands=vec4(0.);
  float above=0.;
  float dz=1.5;
  float airMass=1./max(.36,k.inc);
  float lod=max(k.baseLod,log2(max(1.,.44*(12./18.)/max(.08,k.inc))));
  for(int j=0;j<8;j++){
    float z=12.83-dz*(float(j)+.54+.39*k.shear);
    vec3 layer=layerAt(s,k,s.ll+k.eye*distanceUp(k.inc,z),z,lod);
    float fog=wool(layer,z)*capAt(k,z);
    bands[j/2]+=.5*fog;
    float density=1.-exp2(-.44*fog*dz*airMass);
    float lightToCloud=clamp(.93+1.32*(layer.y+layer.z-1.),.42,1.56);
    float gradient=clamp(.73+(fog-above)*1.16,0.,1.42);
    float direct=exp(-3.15*above)*gradient*lightToCloud;
    float light=(.49+.89*layer.b)*exp(-.043*sq(z-6.));
    sum+=vec3(direct,light,exp(-z*.165))*(transit*density);
    transit*=1.-density;
    above=fog;
  }
  vec2 shade;
  for(int i=0;i<2;i++){
    float z=i==0?4.:7.5;
    vec2 p=s.ll+k.eye*distanceUp(k.inc,z)+k.key*2.;
    shade[i]=wool(forecast(p,z+2.,k.anvil,k.clearPatch,lod+.37),z+2.)*capAt(k,z+2.);
  }
  f[0]=vec4(transit,sum);
  f[1]=bands;
  f[2]=vec4(shade,k.inc,k.anvil);
  f[3]=vec4(dot(s.N,k.L),dot(s.d,k.L),k.clearPatch,1.);
}
`;

const OUTPUT_IMAGES = `//@storage
layout(local_size_x=8,local_size_y=8) in;
layout(set=2,binding=0,rgba16f) uniform writeonly image2D relicOutA;
layout(set=2,binding=1,rgba16f) uniform writeonly image2D relicOutB;
`;

const image = (expression) => `
vec4 sketch(Site s,Deck k){ vec4 f[4]; features(s,k,f); return f[0]; }
void main(){
  ivec2 at=ivec2(gl_GlobalInvocationID.xy);
  vec2 pixel=(vec2(at)+.5)*relicFrame.z;
  Site s=siteAt(pixel);
  Deck k=deckAt(s,pixel);
  imageStore(relicOutA,at,${expression});
  imageStore(relicOutB,at,auxiliary(s,k));
}
`;

const FEATURES = `
layout(local_size_x=8,local_size_y=8) in;
layout(std430,set=2,binding=0) buffer Rows { vec4 rows[]; };
layout(set=2,binding=1,rgba16f) uniform writeonly image2D relicOutB;
`;
const FEATURES_MAIN = `
void main(){
  ivec2 at=ivec2(gl_GlobalInvocationID.xy);
  vec2 pixel=(vec2(at)+.5)*relicFrame.z;
  ivec2 size=imageSize(relicOutB);
  if(at.x>=size.x||at.y>=size.y)return;
  Site s=siteAt(pixel);
  Deck k=deckAt(s,pixel);
  vec4 f[4];
  features(s,k,f);
  int row=(at.y*size.x+at.x)*4;
  for(int i=0;i<4;i++)rows[row+i]=f[i];
  imageStore(relicOutB,at,auxiliary(s,k));
}
`;

export const kernel = (width, useF16 = true) => {
  const Q = width / 4;
  const f16Header = useF16
    ? 'enable f16;\nalias H = f16;\nalias V4 = vec4h;\nalias M4 = mat4x4h;\n'
    : 'alias H = f32;\nalias V4 = vec4f;\nalias M4 = mat4x4f;\n';
  return `
${f16Header}struct Model { scales: vec4f, mean: array<vec4f, 4>, spread: array<vec4f, 4>, gain: vec4f, words: array<vec4u, ${Math.ceil((width * (width + 22)) / 16)}> };
@group(0) @binding(0) var<uniform> model: Model;
@group(0) @binding(1) var<storage, read> features: array<vec4f>;
@group(0) @binding(2) var target_: texture_storage_2d<rgba16float, write>;
const Q = ${Q}u;
const MIX = ${width * 4}u;
const GAIN = ${width * 4 + (width * width) / 4}u;
const SHIFT = ${width * 4 + (width * width) / 4 + Q}u;
const HEAD = ${width * 4 + (width * width) / 4 + 2 * Q}u;
fn d(i: u32) -> V4 { return V4(unpack4x8unorm(model.words[i >> 2u][i & 3u]) * 255.0 - 128.0); }
fn block(i: u32) -> M4 { return M4(d(i), d(i + Q), d(i + 2u * Q), d(i + 3u * Q)); }
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(target_);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let row = (id.y * size.x + id.x) * 4u;
  let cheap = features[row];
  if (cheap.x > 0.9995 && cheap.z < 0.0005) {
    textureStore(target_, id.xy, cheap);
    return;
  }
  let x0 = V4((cheap - model.mean[0]) / model.spread[0]);
  let x1 = V4((features[row + 1u] - model.mean[1]) / model.spread[1]);
  let x2 = V4((features[row + 2u] - model.mean[2]) / model.spread[2]);
  let x3 = V4((features[row + 3u] - model.mean[3]) / model.spread[3]);
  var h: array<V4, ${Q}>;
  for (var r = 0u; r < Q; r++) {
    var v = V4(H(0.0));
    for (var n = 0u; n < 4u; n++) {
      let i = (r * 4u + n) * 4u;
      v[n] = dot(d(i), x0) + dot(d(i + 1u), x1) + dot(d(i + 2u), x2) + dot(d(i + 3u), x3);
    }
    v *= H(model.scales.x);
    h[r] = max(v, v * H(0.1));
  }
  for (var step = 0u; step < 2u; step++) {
    var next: array<V4, ${Q}>;
    for (var r = 0u; r < Q; r++) {
      var v = V4(H(0.0));
      let first = MIX + r * 4u * Q;
      for (var c = 0u; c < Q; c++) { v += h[c] * block(first + c); }
      v = v * H(model.scales.y) * (H(1.0) + d(GAIN + r) * H(model.scales.z)) + d(SHIFT + r) * H(model.scales.z);
      next[r] = max(v, v * H(0.1));
    }
    h = next;
  }
  var o = V4(H(0.0));
  for (var c = 0u; c < Q; c++) { o += h[c] * block(HEAD + c); }
  let y = cheap + vec4f(o) * model.scales.w * model.gain;
  textureStore(target_, id.xy, vec4f(clamp(y.x, 0.0, 1.0), max(y.yzw, vec3f(0.0))));
}`;
};

const DATA = `
uniform vec4 relicSample;
//@storage
layout(local_size_x=8,local_size_y=8) in;
layout(std430,set=2,binding=0) buffer Rows { vec4 rows[]; };
`;
const DATA_MAIN = `
void main(){
  vec2 grid=relicSample.xy;
  vec2 at=vec2(gl_GlobalInvocationID.xy);
  vec2 jitter=fract(sin(vec2(dot(at+relicSample.z,vec2(12.9898,78.233)),dot(at+relicSample.z,vec2(39.346,11.135))))*43758.5453);
  vec2 tile=floor((at+jitter)/grid*floor(relicFrame.xy/2.));
  vec2 pixel=(tile+.5)*2.;
  Site s=siteAt(pixel);
  Deck k=deckAt(s,pixel);
  vec4 f[4];
  features(s,k,f);
  int row=int(gl_GlobalInvocationID.y*uint(grid.x)+gl_GlobalInvocationID.x)*7;
  for(int i=0;i<4;i++)rows[row+i]=f[i];
  rows[row+4]=teacher(s,k);
  rows[row+5]=original(s,k,18);
  rows[row+6]=vec4(s.hit?1.:0.,tile,0.);
}
`;

const FRAGMENT = `
uniform sampler2D relicA;
uniform sampler2D relicB;
uniform vec3 relicDirect;
uniform vec3 relicAmbient;
uniform vec2 relicScale;
vec3 relicComposite(vec3 d,float dist,vec3 ground,vec3 emission){
  vec2 uv=gl_FragCoord.xy*relicScale;
  vec4 net=textureLod(relicA,uv,0.);
  vec4 aux=textureLod(relicB,uv,0.);
  vec3 value=relicAmbient*(1.-net.x)+relicDirect*net.y;
  vec3 arc=mix(vec3(.26,.295,1.),vec3(.55,.727,1.),smoothstep(.04,1.15,aux.x));
  value+=arc*aux.x*net.z*6.1+sqrt(emission)*vec3(.252,.166,.094)*net.w;
  value+=net.x*(ground*(1.-aux.z)+emission);
  value=mix(value,vec3(.019,.037,.061)+aux.x*vec3(.15,.26,.4),.32*aux.y);
  return mix(value,vec3(.013,.024,.039),.51*smoothstep(1270.,2420.,dist));
}
`;

const lookupCompute = (shim, { base, code, keep }) => {
  const key = shim.hashKey(base + '\0' + code + '\0' + keep.join(','));
  const info = shim.lookupShader(key);
  if (!info) throw new Error('Missing pre-baked compute WGSL shader: ' + key);
  return info;
};

export function createSky(shim) {
  const ctx = shim.debug.context;
  const earth = [...shim.debug.programs.values()].find((p) => p.fragment.includes('vec3 settlement('));
  const device = shim.gpu();
  const call = 'c=composite(ll,N,d,t,mix(sea,ground,land),emission);';
  if (!earth.fragment.includes(call)) throw new Error('Earth pass changed');
  const fragment = earth.fragment
    .replace(call, 'c=relicComposite(d,t,mix(sea,ground,land),emission);')
    .replace('void main(){\n  vec3 d=orbital', FRAGMENT + 'void main(){\n  vec3 d=orbital');
  if (!fragment.includes('relicComposite(vec3 d')) throw new Error('Earth main changed');
  const shade = ctx.build(earth.vertex, fragment);

  const compiled = new Map();
  const program = (name) => {
    let entry = compiled.get(name);
    if (entry) return entry;
    const code = name === 'data' ? COMMON + DATA.split('//@storage')[0] + DATA_MAIN + '//@storage' + DATA.split('//@storage')[1]
      : name === 'features' ? COMMON + FEATURES_MAIN + '//@storage' + FEATURES
      : COMMON + (name === 'teacher' ? image('teacher(s,k)') : image(name === 'tiled' ? 'original(s,k,18)' : name === 'base' ? 'sketch(s,k)' : 'original(s,k,3)')) + OUTPUT_IMAGES;
    const info = lookupCompute(shim, { base: earth.fragment, code, keep: KEEP });
    const module = device.createShaderModule({ code: info.cs, label: name });
    const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' }, label: name });
    entry = {
      info, pipeline,
      data: new ArrayBuffer(info.blockSize),
      uniforms: new Map(info.uniforms.map((u) => [u.name, u])),
      buffer: device.createBuffer({ size: info.blockSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
    };
    compiled.set(name, entry);
    return entry;
  };

  const components = (type) => (/^mat(\d)/.test(type) ? Number(type[3]) * 4 : Number(type.match(/vec(\d)/)?.[1] ?? 1));
  const source = new Map(earth.object.info.uniforms.map((u) => [u.name, u]));
  const copy = (entry, data) => {
    const from = new Uint32Array(earth.object.data);
    const to = new Uint32Array(data);
    for (const [name, u] of entry) {
      const s = source.get(name);
      if (!s || s.sampler || u.sampler) continue;
      for (let i = 0; i < u.size; i++) to.set(from.subarray((s.offset + i * s.stride) / 4, (s.offset + i * s.stride) / 4 + components(u.type)), (u.offset + i * u.stride) / 4);
    }
  };
  const set = (entry, data, name, values, integer = false) => {
    const u = entry.get(name);
    if (!u) return;
    const view = integer ? new Uint32Array(data) : new Float32Array(data);
    const n = components(u.type);
    for (let i = 0; i < u.size && i * n < values.length; i++) view.set(values.slice(i * n, i * n + n), (u.offset + i * u.stride) / 4);
  };
  const textureFor = (name) => {
    const s = earth.object.info.samplers.find((x) => x.name === name);
    const unit = ctx.units[earth.object.samplerUnits[s.index]];
    return unit[WebGL2RenderingContext.TEXTURE_2D];
  };

  let targets;
  const ensureTargets = (width, height) => {
    const key = width + 'x' + height;
    if (targets?.key === key) return targets;
    const make = () => shim.externalTexture(device.createTexture({ size: [width, height], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC }));
    ctx.flush();
    targets?.a.gpu.destroy();
    targets?.b.gpu.destroy();
    targets = { key, a: make(), b: make() };
    return targets;
  };

  const state = { mode: 'off', mood: 'night', weights: new Map(), gain: [1, 1], request: null, rows: null };

  const kernels = new Map();
  const useF16 = device.features.has('shader-f16');
  let scratch;
  const model = (name) => {
    const key = state.mood === 'night' ? name : name + ':' + state.mood;
    let entry = kernels.get(name);
    if (!entry) {
      const width = Number(name.slice(3));
      const module = device.createShaderModule({ code: kernel(width, useF16), label: name });
      const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' }, label: name });
      entry = { pipeline, buffers: new Map(), words: Math.ceil((width * (width + 22)) / 16) * 4 };
      kernels.set(name, entry);
    }
    let buffer = entry.buffers.get(key);
    if (!buffer) {
      const w = state.weights.get(key);
      if (!w) throw new Error('Weights not loaded: ' + key);
      const data = new ArrayBuffer(160 + entry.words * 4);
      new Float32Array(data, 0, 40).set([...w.scales, ...w.mean, ...w.std, ...w.out]);
      new Uint32Array(data, 160).set(w.words);
      buffer = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buffer, 0, data);
      entry.buffers.set(key, buffer);
    }
    return { pipeline: entry.pipeline, buffer };
  };

  const dispatch = (mode, width, height, extra) => {
    const net = mode.startsWith('net') ? model(mode) : null;
    const name = net ? 'features' : mode;
    const entry = program(name);
    const mood = MOODS[state.mood];
    copy(entry.uniforms, entry.data);
    const tile = name === 'teacher' ? 1 : TILE;
    set(entry.uniforms, entry.data, 'relicFrame', [width, height, tile, 0]);
    set(entry.uniforms, entry.data, 'relicKey', mood.key);
    set(entry.uniforms, entry.data, 'relicGain', state.gain);
    if (extra?.sample) set(entry.uniforms, entry.data, 'relicSample', extra.sample);
    device.queue.writeBuffer(entry.buffer, 0, entry.data);
    const layout = (i) => entry.pipeline.getBindGroupLayout(i);
    const g0 = device.createBindGroup({ layout: layout(0), entries: [{ binding: 0, resource: { buffer: entry.buffer } }] });
    const g1 = device.createBindGroup({ layout: layout(1), entries: entry.info.samplers.flatMap((s) => {
      const t = textureFor(s.name);
      return [{ binding: s.index * 2, resource: t.view('2d') }, { binding: s.index * 2 + 1, resource: ctx.sampler(t, 'float') }];
    }) });
    let outputs, size;
    if (name === 'data') {
      outputs = [{ binding: 0, resource: { buffer: extra.buffer } }];
      size = extra.grid;
    } else {
      const w2 = Math.ceil(width / tile), h2 = Math.ceil(height / tile);
      const t = ensureTargets(w2, h2);
      if (net && scratch?.size !== w2 * h2 * 64) {
        ctx.flush();
        scratch?.destroy();
        scratch = device.createBuffer({ size: w2 * h2 * 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      }
      outputs = [net ? { binding: 0, resource: { buffer: scratch } } : { binding: 0, resource: t.a.view('2d') }, { binding: 1, resource: t.b.view('2d') }];
      size = [w2, h2];
    }
    const g2 = device.createBindGroup({ layout: layout(2), entries: outputs });
    ctx.endPass();
    const encoder = ctx.ensureEncoder();
    const pass = encoder.beginComputePass(shim.timestamps());
    pass.setPipeline(entry.pipeline);
    [g0, g1, g2].forEach((g, i) => pass.setBindGroup(i, g));
    pass.dispatchWorkgroups(Math.ceil(size[0] / 8), Math.ceil(size[1] / 8));
    if (net) {
      pass.setPipeline(net.pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: net.pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer: net.buffer } }, { binding: 1, resource: { buffer: scratch } }, { binding: 2, resource: targets.a.view('2d') }] }));
      pass.dispatchWorkgroups(Math.ceil(size[0] / 8), Math.ceil(size[1] / 8));
    }
    pass.end();
    for (const s of entry.info.samplers) textureFor(s.name).used = ctx.encoderId;
  };

  shim.debug.hook = (context, active, mode, first, count) => {
    if (active !== earth.object) return false;
    const color = context.attachments(context.drawFb).color?.texture;
    if (!color || color.width !== context.canvas.width || color.height !== context.canvas.height) return false;
    if (state.request) {
      dispatch('data', color.width, color.height, state.request);
      state.request = null;
    }
    if (state.mode === 'off') return false;
    dispatch(state.mode, color.width, color.height);
    const mood = MOODS[state.mood];
    const uniforms = new Map(shade.info.uniforms.map((u) => [u.name, u]));
    copy(uniforms, shade.data);
    set(uniforms, shade.data, 'relicDirect', mood.direct);
    set(uniforms, shade.data, 'relicAmbient', mood.ambient);
    const tile = state.mode === 'teacher' ? 1 : TILE;
    set(uniforms, shade.data, 'relicScale', [1 / (targets.a.width * tile), 1 / (targets.a.height * tile)]);
    for (const s of shade.info.samplers) {
      const own = s.name === 'relicA' ? targets.a : s.name === 'relicB' ? targets.b : null;
      const unit = own ? (s.name === 'relicA' ? 40 : 41) : earth.object.samplerUnits[earth.object.info.samplers.find((x) => x.name === s.name).index];
      if (own) context.units[unit][WebGL2RenderingContext.TEXTURE_2D] = own;
      shade.samplerUnits[s.index] = unit;
    }
    const hook = shim.debug.hook;
    shim.debug.hook = null;
    context.program = shade;
    context.draw(mode, first, count, 0, 0, 1);
    context.program = active;
    shim.debug.hook = hook;
    return true;
  };

  return {
    state,
    targets: () => ({ ...targets, scratch }),
    warm(names) { for (const n of names) if (n.startsWith('net')) { model(n); program('features'); } else program(n); },
    async load(names) {
      for (const name of names) {
        const response = await fetch(new URL(`./weights/${name.replace(':', '-')}.json`, import.meta.url));
        if (!response.ok) throw new Error(`Failed to load weights ${name}: HTTP ${response.status}`);
        state.weights.set(name, await response.json());
      }
    },
  };
}
