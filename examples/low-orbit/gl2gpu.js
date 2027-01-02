const NativeGL = WebGL2RenderingContext;
const K = {};
for (const name of Object.getOwnPropertyNames(NativeGL)) {
  const d = Object.getOwnPropertyDescriptor(NativeGL, name);
  if (typeof d.value === 'number') K[name] = d.value;
}

export const debug = { skip: new Set(), timing: null, programs: new Map(), context: null, hook: null };
export const stats = { webglRequests: 0, draws: 0, submits: 0, pipelines: 0, programs: 0, errors: [] };
let device, format, shaderBank;

export function hashKey(str) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return (h1 >>> 0).toString(36) + '_' + (h2 >>> 0).toString(36) + '_' + str.length;
}

export function lookupShader(key) {
  return shaderBank?.get(key) ?? null;
}

export const gpu = () => device;
export function timestamps(descriptor = {}) {
  const t = debug.timing;
  if (t && t.count + 2 <= 1024) {
    descriptor.timestampWrites = { querySet: t.set, beginningOfPassWriteIndex: t.count, endOfPassWriteIndex: t.count + 1 };
    t.count += 2;
  }
  return descriptor;
}
export function externalTexture(texture) {
  const t = new Texture();
  Object.assign(t, { gpu: texture, format: texture.format, width: texture.width, height: texture.height, depth: 1, levels: 1, samples: 1, version: serial++ });
  Object.assign(t.params, { min: K.LINEAR, mag: K.LINEAR, s: K.CLAMP_TO_EDGE, t: K.CLAMP_TO_EDGE });
  return t;
}
export function startTiming() {
  debug.timing = { set: device.createQuerySet({ type: 'timestamp', count: 1024 }), count: 0,
    resolve: device.createBuffer({ size: 8192, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }),
    read: device.createBuffer({ size: 8192, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) };
}

export async function batchGpuMs(marks) {
  const t = debug.timing;
  const encoder = device.createCommandEncoder();
  encoder.resolveQuerySet(t.set, 0, t.count, t.resolve, 0);
  encoder.copyBufferToBuffer(t.resolve, 0, t.read, 0, t.count * 8);
  device.queue.submit([encoder.finish()]);
  await t.read.mapAsync(GPUMapMode.READ, 0, t.count * 8);
  const times = new BigInt64Array(t.read.getMappedRange(0, t.count * 8).slice(0));
  t.read.unmap();
  let from = 0;
  const frames = marks.map((to) => {
    const spans = [];
    for (let i = from; i < to; i += 2) if (times[i + 1] > times[i]) spans.push([times[i], times[i + 1]]);
    from = to;
    spans.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    let busy = 0n, end = 0n;
    for (const [a, b] of spans) { if (b > end) { busy += b - (a > end ? a : end); end = b; } }
    return Number(busy) / 1e6;
  });
  t.count = 0;
  return frames;
}

export async function frameGpuMs() {
  const t = debug.timing;
  debug.context.present();
  const encoder = device.createCommandEncoder();
  encoder.resolveQuerySet(t.set, 0, t.count, t.resolve, 0);
  encoder.copyBufferToBuffer(t.resolve, 0, t.read, 0, t.count * 8);
  device.queue.submit([encoder.finish()]);
  await t.read.mapAsync(GPUMapMode.READ, 0, t.count * 8);
  const times = new BigInt64Array(t.read.getMappedRange(0, t.count * 8).slice(0));
  t.read.unmap();
  const spans = [];
  for (let i = 0; i < t.count; i += 2) if (times[i + 1] > times[i]) spans.push([times[i], times[i + 1]]);
  spans.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  let busy = 0n, end = 0n;
  for (const [a, b] of spans) { if (b > end) { busy += b - (a > end ? a : end); end = b; } }
  t.count = 0;
  return Number(busy) / 1e6;
}

export async function install() {
  if (!navigator.gpu) throw new Error('WebGPU required');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('WebGPU required');
  const limits = {};
  for (const name of ['maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage', 'maxInterStageShaderVariables',
    'maxColorAttachmentBytesPerSample', 'maxBufferSize', 'maxStorageBufferBindingSize', 'maxVertexAttributes', 'maxBindGroups']) {
    if (adapter.limits[name] !== undefined) limits[name] = adapter.limits[name];
  }
  const wanted = ['shader-f16', 'float32-filterable', 'timestamp-query', 'rg11b10ufloat-renderable'];
  const [dev, shadersRes] = await Promise.all([
    adapter.requestDevice({ requiredFeatures: wanted.filter((f) => adapter.features.has(f)), requiredLimits: limits }),
    fetch(new URL('./shaders.json', import.meta.url)),
  ]);
  if (!shadersRes.ok) throw new Error('Failed to load WGSL shader bank: HTTP ' + shadersRes.status);
  shaderBank = new Map(Object.entries(await shadersRes.json()));
  device = dev;
  device.addEventListener('uncapturederror', (e) => {
    if (stats.errors.length < 40) { stats.errors.push(e.error.message); console.error('WGPU ' + e.error.message.slice(0, 700)); }
  });
  format = navigator.gpu.getPreferredCanvasFormat();
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    if (/webgl/i.test(type)) {
      stats.webglRequests++;
      if (type !== 'webgl2') return null;
      return (this.__shim ??= debug.context = new Context(this, options));
    }
    return original.call(this, type, options);
  };
  return device;
}

const FORMATS = new Map([
  [K.RGBA8, ['rgba8unorm', 4]], [K.SRGB8_ALPHA8, ['rgba8unorm-srgb', 4]], [K.RGB8, ['rgba8unorm', 4]],
  [K.RGBA, ['rgba8unorm', 4]], [K.RGB, ['rgba8unorm', 4]],
  [K.RGBA16F, ['rgba16float', 8]], [K.RGBA32F, ['rgba32float', 16]], [K.R32F, ['r32float', 4]],
  [K.R8, ['r8unorm', 1]], [K.RG8, ['rg8unorm', 2]], [K.R16F, ['r16float', 2]], [K.RG16F, ['rg16float', 4]], [K.RG32F, ['rg32float', 8]],
  [K.R11F_G11F_B10F, ['rg11b10ufloat', 4]], [K.RGB10_A2, ['rgb10a2unorm', 4]],
  [K.DEPTH_COMPONENT16, ['depth16unorm', 2]], [K.DEPTH_COMPONENT24, ['depth24plus', 4]],
  [K.DEPTH_COMPONENT32F, ['depth32float', 4]], [K.DEPTH24_STENCIL8, ['depth24plus-stencil8', 4]],
  [K.DEPTH32F_STENCIL8, ['depth24plus-stencil8', 4]], [K.STENCIL_INDEX8, ['stencil8', 1]],
]);
const isDepth = (f) => f.startsWith('depth');

let serial = 1;

class Texture {
  constructor() { this.id = serial++; this.params = { min: K.NEAREST_MIPMAP_LINEAR, mag: K.LINEAR, s: K.REPEAT, t: K.REPEAT, aniso: 1, compare: 0 }; this.views = new Map(); this.used = -1; }
  allocate(ctx, internal, width, height, depth, levels, samples = 1, cube = false) {
    const info = FORMATS.get(internal);
    if (!info) throw new Error('Unsupported texture format 0x' + internal.toString(16));
    [width, height, depth, levels] = [width, height, depth, levels].map(Math.trunc);
    this.gpu?.destroy();
    this.views.clear();
    this.version = serial++;
    const usage = samples > 1
      ? GPUTextureUsage.RENDER_ATTACHMENT
      : GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT;
    Object.assign(this, { format: info[0], bpp: info[1], width, height, depth, levels, samples, internal, cube });
    this.gpu = device.createTexture({ size: [width, height, depth], mipLevelCount: levels, sampleCount: samples, format: info[0], usage });
  }
  view(dimension, level, layer) {
    const key = dimension + ':' + level + ':' + layer;
    let v = this.views.get(key);
    if (!v) {
      v = level === undefined
        ? this.gpu.createView({ dimension, ...(isDepth(this.format) ? { aspect: 'depth-only' } : {}) })
        : this.gpu.createView({ dimension: '2d', baseMipLevel: level, mipLevelCount: 1, baseArrayLayer: layer, arrayLayerCount: 1 });
      this.views.set(key, v);
    }
    return v;
  }
}

class Buffer {
  constructor() { this.id = serial++; this.used = -1; this.version = 0; this.converted = new Map(); }
  allocate(size) {
    this.gpu?.destroy();
    this.size = size;
    this.shadow = new Uint8Array((size + 3) & ~3);
    this.gpu = device.createBuffer({ size: Math.max(4, this.shadow.length), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    this.version++;
  }
}

const bytesOf = (data, srcOffset = 0, length = 0) => {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  const unit = data.BYTES_PER_ELEMENT ?? 1;
  const count = length || (data.byteLength / unit - srcOffset);
  return new Uint8Array(data.buffer, data.byteOffset + srcOffset * unit, count * unit);
};

const TYPE_BYTES = { [K.FLOAT]: 4, [K.HALF_FLOAT]: 2, [K.BYTE]: 1, [K.UNSIGNED_BYTE]: 1, [K.SHORT]: 2, [K.UNSIGNED_SHORT]: 2, [K.INT]: 4, [K.UNSIGNED_INT]: 4 };

function vertexFormat(type, size, normalized, integer) {
  const names = { [K.FLOAT]: 'float32', [K.HALF_FLOAT]: 'float16', [K.BYTE]: 'sint8', [K.UNSIGNED_BYTE]: 'uint8', [K.SHORT]: 'sint16', [K.UNSIGNED_SHORT]: 'uint16', [K.INT]: 'sint32', [K.UNSIGNED_INT]: 'uint32' };
  let base = names[type];
  const small = TYPE_BYTES[type] < 4 && type !== K.HALF_FLOAT;
  if (!integer && type !== K.FLOAT && type !== K.HALF_FLOAT) {
    if (!normalized || TYPE_BYTES[type] === 4) return null;
    base = (type === K.UNSIGNED_BYTE || type === K.UNSIGNED_SHORT ? 'unorm' : 'snorm') + TYPE_BYTES[type] * 8;
  }
  if ((small || type === K.HALF_FLOAT) && size !== 2 && size !== 4) return null;
  return size === 1 ? base : base + 'x' + size;
}

function decode(view, at, type, normalized) {
  switch (type) {
    case K.FLOAT: return view.getFloat32(at, true);
    case K.BYTE: return normalized ? Math.max(-1, view.getInt8(at) / 127) : view.getInt8(at);
    case K.UNSIGNED_BYTE: return normalized ? view.getUint8(at) / 255 : view.getUint8(at);
    case K.SHORT: return normalized ? Math.max(-1, view.getInt16(at, true) / 32767) : view.getInt16(at, true);
    case K.UNSIGNED_SHORT: return normalized ? view.getUint16(at, true) / 65535 : view.getUint16(at, true);
    case K.HALF_FLOAT: return view.getFloat16(at, true);
    case K.INT: return view.getInt32(at, true);
    default: return view.getUint32(at, true);
  }
}

const COMPARE = { [K.NEVER]: 'never', [K.LESS]: 'less', [K.EQUAL]: 'equal', [K.LEQUAL]: 'less-equal', [K.GREATER]: 'greater', [K.NOTEQUAL]: 'not-equal', [K.GEQUAL]: 'greater-equal', [K.ALWAYS]: 'always' };
const FACTOR = { [K.ZERO]: 'zero', [K.ONE]: 'one', [K.SRC_COLOR]: 'src', [K.ONE_MINUS_SRC_COLOR]: 'one-minus-src', [K.SRC_ALPHA]: 'src-alpha', [K.ONE_MINUS_SRC_ALPHA]: 'one-minus-src-alpha', [K.DST_ALPHA]: 'dst-alpha', [K.ONE_MINUS_DST_ALPHA]: 'one-minus-dst-alpha', [K.DST_COLOR]: 'dst', [K.ONE_MINUS_DST_COLOR]: 'one-minus-dst', [K.SRC_ALPHA_SATURATE]: 'src-alpha-saturated', [K.CONSTANT_COLOR]: 'constant', [K.ONE_MINUS_CONSTANT_COLOR]: 'one-minus-constant' };
const EQUATION = { [K.FUNC_ADD]: 'add', [K.FUNC_SUBTRACT]: 'subtract', [K.FUNC_REVERSE_SUBTRACT]: 'reverse-subtract', [K.MIN]: 'min', [K.MAX]: 'max' };
const TOPOLOGY = { [K.TRIANGLES]: 'triangle-list', [K.TRIANGLE_STRIP]: 'triangle-strip', [K.LINES]: 'line-list', [K.LINE_STRIP]: 'line-strip', [K.POINTS]: 'triangle-list' };
const ADDRESS = { [K.REPEAT]: 'repeat', [K.CLAMP_TO_EDGE]: 'clamp-to-edge', [K.MIRRORED_REPEAT]: 'mirror-repeat' };

class Context {
  constructor(canvas) {
    this.canvas = canvas;
    this.screen = canvas.getContext('webgpu');
    this.screen.configure({ device, format, alphaMode: 'opaque', usage: GPUTextureUsage.RENDER_ATTACHMENT });
    this.encoderId = 0;
    this.units = Array.from({ length: 48 }, () => ({}));
    this.unit = 0;
    this.caps = new Set();
    this.depth = { func: K.LESS, mask: true, clear: 1 };
    this.blend = { src: K.ONE, dst: K.ZERO, srcA: K.ONE, dstA: K.ZERO, eq: K.FUNC_ADD, eqA: K.FUNC_ADD, color: [0, 0, 0, 0] };
    this.mask = 15;
    this.cull = K.BACK;
    this.front = K.CCW;
    this.offset = [0, 0];
    this.clearValue = [0, 0, 0, 0];
    this.view = [0, 0, canvas.width, canvas.height];
    this.scissorBox = [0, 0, canvas.width, canvas.height];
    this.arrayBuffer = null;
    this.defaultVao = { attributes: [], element: null };
    this.vao = this.defaultVao;
    this.constant = new Map();
    this.readFb = null;
    this.drawFb = null;
    this.unpack = { flipY: false, alignment: 4, rowLength: 0 };
    this.pipelines = new Map();
    this.groups = new Map();
    this.samplers = new Map();
    this.ringSize = 16 << 20;
    this.ring = device.createBuffer({ size: this.ringSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.ringAt = 0;
    this.zero = device.createBuffer({ size: 64, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.zero, 0, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]));
    this.empty = {};
  }

  get drawingBufferWidth() { return this.canvas.width; }
  get drawingBufferHeight() { return this.canvas.height; }

  defaultTargets() {
    const { width, height } = this.canvas;
    if (this.back?.width !== width || this.back?.height !== height) {
      this.flush();
      const color = new Texture(); color.allocate(this, K.RGBA8, width, height, 1, 1);
      const depth = new Texture(); depth.allocate(this, K.DEPTH_COMPONENT24, width, height, 1, 1);
      this.back = { width, height, color, depth };
    }
    return this.back;
  }

  ensureEncoder() {
    if (!this.encoder) {
      this.encoder = device.createCommandEncoder();
      if (!this.queued) { this.queued = true; queueMicrotask(() => { this.queued = false; this.present(); }); }
    }
    return this.encoder;
  }
  endPass() { this.pass?.end(); this.pass = null; this.passFb = undefined; }
  flush() {
    this.endPass();
    if (this.encoder) {
      device.queue.submit([this.encoder.finish()]);
      stats.submits++;
      this.encoder = null;
      this.encoderId++;
      this.ringAt = 0;
    }
  }
  present() {
    if (this.dirtyScreen && this.back && this.back.width === this.canvas.width && this.back.height === this.canvas.height) {
      this.endPass();
      this.ensureEncoder();
      this.blit(this.back.color.view('2d', 0, 0), this.screen.getCurrentTexture().createView(), format, { flip: true });
      this.dirtyScreen = false;
    }
    this.flush();
  }

  blitPipeline(target, sampleType) {
    const key = 'blit:' + target + sampleType;
    let p = this.pipelines.get(key);
    if (!p) {
      const module = device.createShaderModule({ code: `
        struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f };
        struct U { rect: vec4f };
        @group(0) @binding(0) var t: texture_2d<f32>;
        @group(0) @binding(1) var s: sampler;
        @group(0) @binding(2) var<uniform> u: U;
        @vertex fn vs(@builtin(vertex_index) i: u32) -> V {
          let c = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0;
          return V(vec4f(c.x * 2.0 - 1.0, 1.0 - c.y * 2.0, 0.0, 1.0), u.rect.xy + c * u.rect.zw);
        }
        @fragment fn fs(v: V) -> @location(0) vec4f { return textureSampleLevel(t, s, v.uv, 0.0); }` });
      p = device.createRenderPipeline({ layout: 'auto', vertex: { module }, fragment: { module, targets: [{ format: target }] } });
      this.pipelines.set(key, p);
    }
    return p;
  }
  blit(source, destination, targetFormat, { flip = false, rect = [0, 0, 1, 1], linear = false, viewport } = {}) {
    const pipeline = this.blitPipeline(targetFormat, '');
    const uniform = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const r = flip ? [rect[0], rect[1] + rect[3], rect[2], -rect[3]] : rect;
    device.queue.writeBuffer(uniform, 0, new Float32Array(r));
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: source },
      { binding: 1, resource: device.createSampler({ minFilter: linear ? 'linear' : 'nearest', magFilter: linear ? 'linear' : 'nearest' }) },
      { binding: 2, resource: { buffer: uniform } },
    ] });
    const pass = this.ensureEncoder().beginRenderPass({ colorAttachments: [{ view: destination, loadOp: viewport ? 'load' : 'clear', storeOp: 'store' }] });
    if (viewport) pass.setViewport(...viewport, 0, 1);
    pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.draw(3); pass.end();
  }

  attachments(fb) {
    if (!fb) {
      const back = this.defaultTargets();
      return { color: { texture: back.color, level: 0, layer: 0 }, depth: { texture: back.depth, level: 0, layer: 0 } };
    }
    const resolveOne = (a) => a && (a.renderbuffer ? { texture: a.renderbuffer.texture, level: 0, layer: 0 } : a);
    return { color: resolveOne(fb.color), depth: resolveOne(fb.depth) };
  }

  beginPass(fb, clears = {}) {
    this.endPass();
    const a = this.attachments(fb);
    const descriptor = { colorAttachments: [] };
    if (a.color) {
      descriptor.colorAttachments.push({
        view: a.color.texture.view('2d', a.color.level, a.color.layer),
        loadOp: clears.color ? 'clear' : 'load', clearValue: this.clearValue, storeOp: 'store',
      });
      a.color.texture.used = this.encoderId;
    }
    if (a.depth) {
      const stencil = a.depth.texture.format.includes('stencil');
      descriptor.depthStencilAttachment = {
        view: a.depth.texture.view('2d', a.depth.level, a.depth.layer),
        depthLoadOp: clears.depth ? 'clear' : 'load', depthClearValue: this.depth.clear, depthStoreOp: 'store',
        ...(stencil ? { stencilLoadOp: clears.stencil ? 'clear' : 'load', stencilStoreOp: 'store' } : {}),
      };
      a.depth.texture.used = this.encoderId;
    }
    this.pass = this.ensureEncoder().beginRenderPass(timestamps(descriptor));
    this.passFb = fb;
    this.passTargets = a;
    if (!fb) this.dirtyScreen = true;
  }

  clear(bits) {
    let color = Boolean(bits & K.COLOR_BUFFER_BIT) && this.mask !== 0;
    const depth = Boolean(bits & K.DEPTH_BUFFER_BIT) && this.depth.mask;
    const stencil = Boolean(bits & K.STENCIL_BUFFER_BIT);
    if (color || depth || stencil) this.beginPass(this.drawFb, { color, depth, stencil });
  }

  sampler(texture, type, compareType) {
    const p = texture.params;
    const unfilterable = type === 'unfilterable-float';
    const min = p.min;
    const linearMin = !unfilterable && [K.LINEAR, K.LINEAR_MIPMAP_NEAREST, K.LINEAR_MIPMAP_LINEAR].includes(min);
    const linearMag = !unfilterable && p.mag === K.LINEAR;
    const mip = !unfilterable && [K.NEAREST_MIPMAP_LINEAR, K.LINEAR_MIPMAP_LINEAR].includes(min);
    const noMips = min === K.NEAREST || min === K.LINEAR;
    const aniso = linearMin && linearMag && mip ? Math.max(1, Math.min(16, p.aniso)) : 1;
    const descriptor = {
      minFilter: linearMin ? 'linear' : 'nearest', magFilter: linearMag ? 'linear' : 'nearest', mipmapFilter: mip ? 'linear' : 'nearest',
      addressModeU: ADDRESS[p.s], addressModeV: ADDRESS[p.t], maxAnisotropy: aniso,
      lodMinClamp: 0, lodMaxClamp: noMips ? 0 : 32,
      ...(compareType ? { compare: COMPARE[p.compare] ?? 'less-equal' } : {}),
    };
    const key = Object.values(descriptor).join();
    let s = this.samplers.get(key);
    if (!s) { s = device.createSampler(descriptor); s.key = key; this.samplers.set(key, s); }
    return s;
  }

  fallbackTexture(s) {
    const key = s.dim + s.shadow;
    let t = this.empty[key];
    if (!t) {
      t = new Texture();
      t.allocate(this, s.shadow ? K.DEPTH_COMPONENT24 : K.RGBA8, 1, 1, s.dim === 'Cube' ? 6 : 1, 1, 1, s.dim === 'Cube');
      if (s.shadow) t.params.compare = K.LEQUAL;
      t.params.min = t.params.mag = s.shadow ? K.LINEAR : K.NEAREST;
      this.empty[key] = t;
    }
    return t;
  }

  textureBindings(program) {
    const bound = [];
    for (const s of program.info.samplers) {
      const unit = this.units[program.samplerUnits[s.index]];
      const target = s.dim === 'Cube' ? K.TEXTURE_CUBE_MAP : s.dim === '3D' ? K.TEXTURE_3D : s.dim === '2DArray' ? K.TEXTURE_2D_ARRAY : K.TEXTURE_2D;
      let t = unit[target];
      if (!t?.gpu) t = this.fallbackTexture(s);
      const attachments = this.attachments(this.drawFb);
      if (t === attachments.color?.texture || (t === attachments.depth?.texture && this.depth.mask)) t = this.fallbackTexture(s);
      const depth = isDepth(t.format);
      const sampleType = s.shadow ? 'depth' : depth || (t.format.includes('32float') && !device.features.has('float32-filterable')) ? 'unfilterable-float' : 'float';
      bound.push({ s, t, sampleType, sampler: this.sampler(t, sampleType, s.shadow), dimension: s.dim === 'Cube' ? 'cube' : s.dim === '2DArray' ? '2d-array' : s.dim === '3D' ? '3d' : '2d' });
    }
    return bound;
  }

  layoutFor(program, bound) {
    const key = bound.map((b) => b.sampleType + b.dimension).join();
    let layout = program.layouts.get(key);
    if (!layout) {
      const visibility = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
      const uniformEntries = [];
      if (program.info.blockSize) uniformEntries.push({ binding: 0, visibility, buffer: { hasDynamicOffset: true } });
      if (program.info.points) uniformEntries.push({ binding: 1, visibility, buffer: { hasDynamicOffset: true } });
      const uniforms = device.createBindGroupLayout({ entries: uniformEntries });
      const entries = [];
      for (const b of bound) {
        entries.push({ binding: b.s.index * 2, visibility, texture: { sampleType: b.sampleType, viewDimension: b.dimension } });
        entries.push({ binding: b.s.index * 2 + 1, visibility, sampler: { type: b.s.shadow ? 'comparison' : b.sampleType === 'unfilterable-float' ? 'non-filtering' : 'filtering' } });
      }
      const textures = device.createBindGroupLayout({ entries });
      const entriesForUniforms = [];
      if (program.info.blockSize) entriesForUniforms.push({ binding: 0, resource: { buffer: this.ring, size: program.info.blockSize } });
      if (program.info.points) entriesForUniforms.push({ binding: 1, resource: { buffer: this.ring, size: 16 } });
      layout = {
        key, textures,
        pipeline: device.createPipelineLayout({ bindGroupLayouts: [uniforms, textures] }),
        uniformGroup: device.createBindGroup({ layout: uniforms, entries: entriesForUniforms }),
        groups: new Map(),
      };
      program.layouts.set(key, layout);
    }
    return layout;
  }

  attributeBuffers(program, first, count, indexedMax) {
    const result = [];
    for (const attribute of program.info.attributes) {
      const columns = /^mat(\d)/.test(attribute.type) ? Number(attribute.type[3]) : 1;
      for (let c = 0; c < columns; c++) {
        const location = attribute.location + c;
        const a = this.vao.attributes[location];
        const components = columns > 1 ? columns : Number(attribute.type.match(/vec(\d)/)?.[1] ?? 1);
        const scalar = /^(int|ivec)/.test(attribute.type) ? 'sint32' : /^(uint|uvec)/.test(attribute.type) ? 'uint32' : 'float32';
        if (!a?.enabled || !a.buffer?.gpu) {
          const values = this.constant.get(location) ?? [0, 0, 0, 1];
          const buffer = this.constantBuffer(values);
          result.push({ location, buffer, offset: 0, stride: 0, format: components === 1 ? scalar : scalar + 'x' + components, step: 'vertex' });
          continue;
        }
        const natural = a.size * TYPE_BYTES[a.type];
        const stride = a.stride || natural;
        const direct = vertexFormat(a.type, a.size, a.normalized, a.integer);
        const step = program.info.points ? 'instance' : a.divisor ? 'instance' : 'vertex';
        if (direct && stride % 4 === 0 && a.offset % 4 === 0) {
          a.buffer.used = this.encoderId;
          result.push({ location, buffer: a.buffer.gpu, offset: a.offset, stride, format: direct, step });
          continue;
        }
        const key = [a.offset, stride, a.size, a.type, a.normalized].join();
        let converted = a.buffer.converted.get(key);
        if (!converted || converted.version !== a.buffer.version) {
          const total = Math.max(0, Math.floor((a.buffer.size - a.offset - natural) / stride) + 1);
          const data = new Float32Array(total * a.size);
          const view = new DataView(a.buffer.shadow.buffer);
          for (let i = 0; i < total; i++) {
            for (let j = 0; j < a.size; j++) data[i * a.size + j] = decode(view, a.offset + i * stride + j * TYPE_BYTES[a.type], a.type, a.normalized);
          }
          converted?.gpu.destroy();
          const gpu = device.createBuffer({ size: Math.max(4, data.byteLength), usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
          device.queue.writeBuffer(gpu, 0, data);
          converted = { gpu, version: a.buffer.version };
          a.buffer.converted.set(key, converted);
        }
        a.buffer.used = this.encoderId;
        result.push({ location, buffer: converted.gpu, offset: 0, stride: a.size * 4, format: a.size === 1 ? 'float32' : 'float32x' + a.size, step });
      }
    }
    return result;
  }

  constantBuffer(values) {
    const key = values.join();
    this.constants ??= new Map();
    let b = this.constants.get(key);
    if (!b) {
      b = device.createBuffer({ size: 16, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(b, 0, new Float32Array([...values, 0, 0, 0, 1].slice(0, 4)));
      this.constants.set(key, b);
    }
    return b;
  }

  draw(mode, first, count, indexType, indexOffset, instances) {
    const program = this.program;
    if (!program?.info || count <= 0 || instances <= 0 || debug.skip.has(program.info.key)) return;
    if (debug.hook && debug.hook(this, program, mode, first, count)) return;
    const attachments = this.attachments(this.drawFb);
    const bound = this.textureBindings(program);
    for (const b of bound) b.t.used = this.encoderId;
    const uniformSpace = Math.ceil((program.info.blockSize || 0) / 256) * 256 + (program.info.points ? 256 : 0);
    if (this.ringAt + uniformSpace > this.ringSize) this.flush();
    if (!this.pass || this.passFb !== this.drawFb) this.beginPass(this.drawFb);
    const layout = this.layoutFor(program, bound);

    let index, indexFormat, indexCount = count, indexStart = 0;
    const element = this.vao.element;
    if (indexType) {
      if (indexType === K.UNSIGNED_BYTE) {
        const wide = new Uint16Array(element.shadow.subarray(indexOffset, indexOffset + count));
        index = device.createBuffer({ size: (wide.byteLength + 3) & ~3, usage: GPUBufferUsage.INDEX, mappedAtCreation: true });
        new Uint16Array(index.getMappedRange()).set(wide); index.unmap();
        indexFormat = 'uint16';
      } else {
        index = element.gpu;
        indexFormat = indexType === K.UNSIGNED_SHORT ? 'uint16' : 'uint32';
        indexStart = indexOffset / (indexType === K.UNSIGNED_SHORT ? 2 : 4);
        element.used = this.encoderId;
      }
    }

    const buffers = this.attributeBuffers(program);
    const slots = [];
    for (const b of buffers) {
      let slot = slots.find((s) => s.buffer === b.buffer && s.stride === b.stride && s.step === b.step && b.stride && Math.abs(b.offset - s.base) + 16 <= b.stride && b.offset >= s.base);
      if (!slot) { slot = { buffer: b.buffer, stride: b.stride, step: b.step, base: b.offset, attributes: [] }; slots.push(slot); }
      slot.attributes.push({ shaderLocation: b.location, offset: b.offset - slot.base, format: b.format });
    }

    const color = attachments.color?.texture;
    const depth = attachments.depth?.texture;
    const depthTest = this.caps.has(K.DEPTH_TEST);
    const blending = this.caps.has(K.BLEND);
    const topology = TOPOLOGY[mode];
    const strip = topology.endsWith('strip');
    const cull = this.caps.has(K.CULL_FACE) && mode !== K.POINTS ? (this.cull === K.FRONT ? 'front' : this.cull === K.BACK ? 'back' : 'none') : 'none';
    const bias = this.caps.has(K.POLYGON_OFFSET_FILL) && topology.startsWith('triangle') ? this.offset : [0, 0];
    const blend = this.blend;
    const key = [layout.key, topology, strip ? indexFormat : '', cull, this.front, color?.format, color?.samples, depth?.format, depth?.samples,
      depthTest && this.depth.func, depthTest && this.depth.mask, blending && [blend.src, blend.dst, blend.srcA, blend.dstA, blend.eq, blend.eqA].join(),
      this.mask, bias.join(), this.caps.has(K.SAMPLE_ALPHA_TO_COVERAGE), slots.map((s) => s.stride + s.step + s.attributes.map((a) => a.shaderLocation + a.format + '@' + a.offset).join()).join('|')].join('/');
    let pipeline = program.pipelines.get(key);
    if (!pipeline) {
      const component = (b, src, dst, eq) => ({ operation: EQUATION[eq], srcFactor: eq === K.MIN || eq === K.MAX ? 'one' : FACTOR[src], dstFactor: eq === K.MIN || eq === K.MAX ? 'one' : FACTOR[dst] });
      const descriptor = {
        label: program.info.key,
        layout: layout.pipeline,
        vertex: { module: program.vs, buffers: slots.map((s) => ({ arrayStride: s.stride, stepMode: s.step, attributes: s.attributes })) },
        fragment: { module: program.fs, targets: color ? [{ format: color.format, writeMask: program.info.outputs ? this.mask : 0,
          ...(blending ? { blend: { color: component(0, blend.src, blend.dst, blend.eq), alpha: component(1, blend.srcA, blend.dstA, blend.eqA) } } : {}) }] : [] },
        primitive: { topology, cullMode: cull, frontFace: this.front === K.CCW ? 'cw' : 'ccw', ...(strip && indexType ? { stripIndexFormat: indexFormat } : {}) },
        multisample: { count: (color ?? depth).samples, alphaToCoverageEnabled: this.caps.has(K.SAMPLE_ALPHA_TO_COVERAGE) },
        ...(depth ? { depthStencil: { format: depth.format, depthWriteEnabled: depthTest && this.depth.mask, depthCompare: depthTest ? COMPARE[this.depth.func] : 'always', depthBias: Math.round(bias[1]), depthBiasSlopeScale: bias[0] } } : {}),
      };
      pipeline = device.createRenderPipeline(descriptor);
      stats.pipelines++;
      program.pipelines.set(key, pipeline);
    }

    const pass = this.pass;
    pass.setPipeline(pipeline);
    const offsets = [];
    if (program.info.blockSize) {
      device.queue.writeBuffer(this.ring, this.ringAt, program.data);
      offsets.push(this.ringAt);
      this.ringAt += Math.ceil(program.info.blockSize / 256) * 256;
    }
    if (program.info.points) {
      device.queue.writeBuffer(this.ring, this.ringAt, new Float32Array([this.view[2], this.view[3], 0, 0]));
      offsets.push(this.ringAt);
      this.ringAt += 256;
    }
    pass.setBindGroup(0, layout.uniformGroup, offsets);
    const groupKey = bound.map((b) => b.t.id + '.' + b.t.version + '.' + b.sampler.key).join();
    let group = layout.groups.get(groupKey);
    if (!group) {
      const entries = [];
      for (const b of bound) {
        entries.push({ binding: b.s.index * 2, resource: b.t.view(b.dimension) });
        entries.push({ binding: b.s.index * 2 + 1, resource: b.sampler });
      }
      group = device.createBindGroup({ layout: layout.textures, entries });
      if (layout.groups.size > 256) layout.groups.clear();
      layout.groups.set(groupKey, group);
    }
    pass.setBindGroup(1, group);
    slots.forEach((s, i) => pass.setVertexBuffer(i, s.buffer, s.base));
    const [x, y, w, h] = this.view;
    const target = (color ?? depth);
    const level = (attachments.color ?? attachments.depth).level;
    const tw = Math.max(1, target.width >> level), th = Math.max(1, target.height >> level);
    const vx = Math.max(0, x), vy = Math.max(0, y);
    pass.setViewport(vx, vy, Math.max(0, Math.min(w, tw - vx)), Math.max(0, Math.min(h, th - vy)), 0, 1);
    const s = this.caps.has(K.SCISSOR_TEST) ? this.scissorBox : [0, 0, tw, th];
    const sx = Math.max(0, Math.min(tw, s[0])), sy = Math.max(0, Math.min(th, s[1]));
    pass.setScissorRect(sx, sy, Math.max(0, Math.min(tw - sx, s[2])), Math.max(0, Math.min(th - sy, s[3])));
    if (blending) pass.setBlendConstant(blend.color);
    stats.draws++;
    if (program.info.points) pass.draw(6, count, 0, first);
    else if (indexType) { pass.setIndexBuffer(index, indexFormat); pass.drawIndexed(indexCount, instances, indexStart); }
    else pass.draw(count, instances, first);
  }

  drawArrays(mode, first, count) { this.draw(mode, first, count, 0, 0, 1); }
  drawArraysInstanced(mode, first, count, instances) { this.draw(mode, first, count, 0, 0, instances); }
  drawElements(mode, count, type, offset) { this.draw(mode, 0, count, type, offset, 1); }
  drawElementsInstanced(mode, count, type, offset, instances) { this.draw(mode, 0, count, type, offset, instances); }

  enable(c) { this.caps.add(c); }
  disable(c) { this.caps.delete(c); }
  depthFunc(f) { this.depth.func = f; }
  depthMask(m) { this.depth.mask = Boolean(m); }
  clearDepth(d) { this.depth.clear = d; }
  clearColor(r, g, b, a) { this.clearValue = [r, g, b, a]; }
  colorMask(r, g, b, a) { this.mask = (r ? 1 : 0) | (g ? 2 : 0) | (b ? 4 : 0) | (a ? 8 : 0); }
  cullFace(c) { this.cull = c; }
  frontFace(f) { this.front = f; }
  polygonOffset(a, b) { this.offset = [a, b]; }
  blendFunc(s, d) { Object.assign(this.blend, { src: s, dst: d, srcA: s, dstA: d }); }
  blendFuncSeparate(s, d, a, b) { Object.assign(this.blend, { src: s, dst: d, srcA: a, dstA: b }); }
  blendEquation(e) { this.blend.eq = this.blend.eqA = e; }
  blendEquationSeparate(e, a) { this.blend.eq = e; this.blend.eqA = a; }
  blendColor(...c) { this.blend.color = c; }
  viewport(...v) { this.view = v; }
  scissor(...v) { this.scissorBox = v; }
  clearStencil() {} stencilMask() {} stencilFunc() {} stencilOp() {} lineWidth() {} hint() {}
  drawBuffers() {} readBuffer() {} invalidateFramebuffer() {} detachShader() {} deleteShader() {} makeXRCompatible() {}
  finish() { this.flush(); }
  isContextLost() { return false; }
  getError() { return 0; }
  getContextAttributes() { return { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false }; }
  getShaderPrecisionFormat() { return { rangeMin: 127, rangeMax: 127, precision: 23 }; }
  getSupportedExtensions() { return ['EXT_color_buffer_float']; }
  getExtension(name) {
    if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246, UNMASKED_VENDOR_WEBGL: 0x9245 };
    if (name === 'EXT_texture_filter_anisotropic') return { TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff };
    if (['EXT_color_buffer_float', 'OES_texture_float_linear', 'EXT_color_buffer_half_float'].includes(name)) return {};
    return null;
  }
  getParameter(p) {
    const table = {
      [K.MAX_TEXTURE_IMAGE_UNITS]: 16, [K.MAX_VERTEX_TEXTURE_IMAGE_UNITS]: 16, [K.MAX_COMBINED_TEXTURE_IMAGE_UNITS]: 48,
      [K.MAX_TEXTURE_SIZE]: 8192, [K.MAX_CUBE_MAP_TEXTURE_SIZE]: 8192, [K.MAX_VERTEX_ATTRIBS]: 16,
      [K.MAX_VERTEX_UNIFORM_VECTORS]: 4096, [K.MAX_VARYING_VECTORS]: 28, [K.MAX_FRAGMENT_UNIFORM_VECTORS]: 4096,
      [K.MAX_SAMPLES]: 4, [K.SAMPLES]: 4, [0x84ff]: 16, [K.MAX_UNIFORM_BUFFER_BINDINGS]: 12,
      [0x9246]: 'WebGPU (Metal)', [0x9245]: 'WebGPU',
      [K.VERSION]: 'WebGL 2.0', [K.SHADING_LANGUAGE_VERSION]: 'WebGL GLSL ES 3.00', [K.RENDERER]: 'WebGPU',
    };
    if (p === K.VIEWPORT) return Int32Array.from(this.view);
    if (p === K.SCISSOR_BOX) return Int32Array.from(this.scissorBox);
    if (p === K.IMPLEMENTATION_COLOR_READ_FORMAT) return K.RGBA;
    if (p === K.IMPLEMENTATION_COLOR_READ_TYPE) return K.UNSIGNED_BYTE;
    return table[p] ?? 0;
  }

  createBuffer() { return new Buffer(); }
  deleteBuffer(b) { b?.gpu?.destroy(); }
  bindBuffer(target, b) {
    if (target === K.ARRAY_BUFFER) this.arrayBuffer = b;
    else if (target === K.ELEMENT_ARRAY_BUFFER) this.vao.element = b;
  }
  bindBufferBase() {}
  bufferTarget(target) { return target === K.ELEMENT_ARRAY_BUFFER ? this.vao.element : this.arrayBuffer; }
  bufferData(target, data, usage, srcOffset, length) {
    const b = this.bufferTarget(target);
    if (!b) return;
    if (b.used === this.encoderId) this.flush();
    if (typeof data === 'number') { b.allocate(data); return; }
    const bytes = bytesOf(data, srcOffset, length);
    if (!b.gpu || b.size !== bytes.length) b.allocate(bytes.length);
    b.shadow.set(bytes);
    b.version++;
    device.queue.writeBuffer(b.gpu, 0, b.shadow);
  }
  bufferSubData(target, offset, data, srcOffset, length) {
    const b = this.bufferTarget(target);
    if (!b) return;
    if (b.used === this.encoderId) this.flush();
    const bytes = bytesOf(data, srcOffset, length);
    b.shadow.set(bytes, offset);
    b.version++;
    const start = offset & ~3, end = Math.min(b.shadow.length, (offset + bytes.length + 3) & ~3);
    device.queue.writeBuffer(b.gpu, start, b.shadow, start, end - start);
  }

  createVertexArray() { return { attributes: [], element: null }; }
  deleteVertexArray() {}
  bindVertexArray(v) { this.vao = v ?? this.defaultVao; }
  attribute(i) { return (this.vao.attributes[i] ??= { enabled: false, divisor: 0 }); }
  enableVertexAttribArray(i) { this.attribute(i).enabled = true; }
  disableVertexAttribArray(i) { this.attribute(i).enabled = false; }
  vertexAttribPointer(i, size, type, normalized, stride, offset) { Object.assign(this.attribute(i), { buffer: this.arrayBuffer, size, type, normalized, stride, offset, integer: false }); }
  vertexAttribIPointer(i, size, type, stride, offset) { Object.assign(this.attribute(i), { buffer: this.arrayBuffer, size, type, normalized: false, stride, offset, integer: true }); }
  vertexAttribDivisor(i, d) { this.attribute(i).divisor = d; }
  vertexAttrib1fv(i, v) { this.constant.set(i, [v[0], 0, 0, 1]); }
  vertexAttrib2fv(i, v) { this.constant.set(i, [v[0], v[1], 0, 1]); }
  vertexAttrib3fv(i, v) { this.constant.set(i, [v[0], v[1], v[2], 1]); }
  vertexAttrib4fv(i, v) { this.constant.set(i, [v[0], v[1], v[2], v[3]]); }

  createShader(type) { return { type }; }
  shaderSource(s, source) { s.source = source; }
  getShaderSource(s) { return s.source; }
  compileShader() {}
  getShaderParameter() { return true; }
  getShaderInfoLog() { return ''; }
  createProgram() { return { id: serial++, shaders: [], bound: {} }; }
  attachShader(p, s) { p.shaders.push(s); }
  bindAttribLocation() {}
  deleteProgram() {}
  build(vertex, fragment) {
    const p = this.createProgram();
    this.attachShader(p, { type: K.VERTEX_SHADER, source: vertex });
    this.attachShader(p, { type: K.FRAGMENT_SHADER, source: fragment });
    this.linkProgram(p);
    if (!p.info) throw new Error(p.error);
    return p;
  }
  linkProgram(p) {
    const vertex = p.shaders.find((s) => s.type === K.VERTEX_SHADER).source;
    const fragment = p.shaders.find((s) => s.type === K.FRAGMENT_SHADER).source;
    const points = /\bgl_PointSize\s*=\s*flux/.test(vertex);
    const key = hashKey(vertex + '\0' + fragment + '\0' + (points ? '1' : '0'));
    const info = lookupShader(key);
    if (!info) {
      p.error = 'Missing pre-baked WGSL shader for ' + key;
      if (stats.errors.length < 40) stats.errors.push(p.error);
      console.error('SHADER_BANK ' + p.error);
      return;
    }
    p.info = info;
    stats.programs++;
    debug.programs.set(info.key, { info, vertex, fragment, object: p });
    p.vs = device.createShaderModule({ label: info.key + ' vs', code: info.vs });
    p.fs = device.createShaderModule({ label: info.key + ' fs', code: info.fs });
    p.data = new ArrayBuffer(info.blockSize);
    p.floats = new Float32Array(p.data);
    p.ints = new Int32Array(p.data);
    p.uints = new Uint32Array(p.data);
    p.samplerUnits = new Array(info.samplers.length).fill(0);
    p.pipelines = new Map();
    p.layouts = new Map();
    p.locations = new Map();
    for (const u of info.uniforms) {
      p.locations.set(u.name, { program: p, u, element: 0 });
      if (u.name.endsWith('[0]')) {
        const base = u.name.slice(0, -3);
        p.locations.set(base, p.locations.get(u.name));
        for (let i = 1; i < u.size; i++) p.locations.set(`${base}[${i}]`, { program: p, u, element: i });
      }
    }
  }
  getProgramParameter(p, name) {
    if (name === K.LINK_STATUS) return Boolean(p.info);
    if (name === K.ACTIVE_UNIFORMS) return p.info?.uniforms.length ?? 0;
    if (name === K.ACTIVE_ATTRIBUTES) return p.info?.attributes.length ?? 0;
    return true;
  }
  getProgramInfoLog(p) { return p.error ?? ''; }
  getActiveUniform(p, i) {
    const u = p.info.uniforms[i];
    return { name: u.name, size: u.size, type: this.typeEnum(u.type) };
  }
  getActiveAttrib(p, i) {
    const a = p.info.attributes[i];
    return { name: a.name, size: 1, type: this.typeEnum(a.type) };
  }
  typeEnum(type) {
    const map = { float: 'FLOAT', int: 'INT', uint: 'UNSIGNED_INT', bool: 'BOOL', vec2: 'FLOAT_VEC2', vec3: 'FLOAT_VEC3', vec4: 'FLOAT_VEC4',
      ivec2: 'INT_VEC2', ivec3: 'INT_VEC3', ivec4: 'INT_VEC4', uvec2: 'UNSIGNED_INT_VEC2', uvec3: 'UNSIGNED_INT_VEC3', uvec4: 'UNSIGNED_INT_VEC4',
      bvec2: 'BOOL_VEC2', bvec3: 'BOOL_VEC3', bvec4: 'BOOL_VEC4', mat2: 'FLOAT_MAT2', mat3: 'FLOAT_MAT3', mat4: 'FLOAT_MAT4',
      sampler2D: 'SAMPLER_2D', samplerCube: 'SAMPLER_CUBE', sampler3D: 'SAMPLER_3D', sampler2DArray: 'SAMPLER_2D_ARRAY',
      sampler2DShadow: 'SAMPLER_2D_SHADOW', samplerCubeShadow: 'SAMPLER_CUBE_SHADOW', usampler2D: 'UNSIGNED_INT_SAMPLER_2D', isampler2D: 'INT_SAMPLER_2D' };
    return K[map[type]];
  }
  getAttribLocation(p, name) { return p.info.attributes.find((a) => a.name === name)?.location ?? -1; }
  getUniformLocation(p, name) { return p.locations.get(name) ?? null; }
  getUniformBlockIndex() { return 0; }
  uniformBlockBinding() {}
  useProgram(p) { this.program = p; }

  write(location, values, components, integer) {
    if (!location) return;
    const { program, u, element } = location;
    if (u.sampler) {
      for (let i = 0; i < values.length && element + i < u.size; i++) program.samplerUnits[u.sampler[element + i]] = values[i];
      return;
    }
    const view = u.type.startsWith('u') ? program.uints : integer || /^(b|i)/.test(u.type) ? program.ints : program.floats;
    const count = Math.min(u.size - element, values.length / components);
    let at = (u.offset + element * u.stride) / 4;
    for (let i = 0; i < count; i++, at += u.stride / 4) {
      for (let c = 0; c < components; c++) view[at + c] = values[i * components + c];
    }
  }
  matrix(location, transpose, values, n) {
    if (!location) return;
    const { program, u, element } = location;
    const count = Math.min(u.size - element, values.length / (n * n));
    const stride = (u.size > 1 ? u.stride : n * 16) / 4;
    let at = (u.offset + element * u.stride) / 4;
    for (let i = 0; i < count; i++, at += stride) {
      for (let c = 0; c < n; c++) for (let r = 0; r < n; r++) program.floats[at + c * 4 + r] = values[i * n * n + (transpose ? r * n + c : c * n + r)];
    }
  }
  uniformMatrix2fv(l, t, v) { this.matrix(l, t, v, 2); }
  uniformMatrix3fv(l, t, v) { this.matrix(l, t, v, 3); }
  uniformMatrix4fv(l, t, v) { this.matrix(l, t, v, 4); }

  createTexture() { return new Texture(); }
  deleteTexture(t) { t?.gpu?.destroy(); for (const u of this.units) for (const k in u) if (u[k] === t) delete u[k]; }
  activeTexture(u) { this.unit = u - K.TEXTURE0; }
  bindTexture(target, t) { if (t) this.units[this.unit][target] = t; else delete this.units[this.unit][target]; }
  boundTexture(target) {
    const face = target >= K.TEXTURE_CUBE_MAP_POSITIVE_X && target <= K.TEXTURE_CUBE_MAP_NEGATIVE_Z;
    return { texture: this.units[this.unit][face ? K.TEXTURE_CUBE_MAP : target], layer: face ? target - K.TEXTURE_CUBE_MAP_POSITIVE_X : 0 };
  }
  texParameteri(target, name, value) {
    const { texture } = this.boundTexture(target);
    if (!texture) return;
    const key = { [K.TEXTURE_MIN_FILTER]: 'min', [K.TEXTURE_MAG_FILTER]: 'mag', [K.TEXTURE_WRAP_S]: 's', [K.TEXTURE_WRAP_T]: 't', [K.TEXTURE_COMPARE_FUNC]: 'compare', [0x84fe]: 'aniso' }[name];
    if (key) texture.params[key] = value;
  }
  texParameterf(t, n, v) { this.texParameteri(t, n, v); }
  pixelStorei(name, value) {
    if (name === K.UNPACK_FLIP_Y_WEBGL) this.unpack.flipY = Boolean(value);
    else if (name === K.UNPACK_ALIGNMENT) this.unpack.alignment = value;
    else if (name === K.UNPACK_ROW_LENGTH) this.unpack.rowLength = value;
  }
  texStorage2D(target, levels, internal, width, height) {
    const { texture } = this.boundTexture(target);
    if (texture.used === this.encoderId) this.flush();
    const cube = target === K.TEXTURE_CUBE_MAP;
    texture.allocate(this, internal, width, height, cube ? 6 : 1, levels, 1, cube);
  }
  texStorage3D(target, levels, internal, width, height, depth) {
    this.boundTexture(target).texture.allocate(this, internal, width, height, depth, levels);
  }
  texImage2D(target, level, internal, ...rest) {
    const { texture, layer } = this.boundTexture(target);
    let width, height, source, srcOffset = 0, type;
    if (rest.length >= 6) [width, height, , , type, source, srcOffset] = rest;
    else { [, type, source] = rest; width = source.videoWidth ?? source.naturalWidth ?? source.width; height = source.videoHeight ?? source.naturalHeight ?? source.height; }
    const cube = layer !== 0 || target === K.TEXTURE_CUBE_MAP_POSITIVE_X;
    const format = FORMATS.get(internal)?.[0];
    if (texture.used === this.encoderId) this.flush();
    if (!texture.gpu || (level === 0 && (texture.width !== width || texture.height !== height || texture.format !== format))) {
      texture.allocate(this, internal, width, height, cube ? 6 : 1, cube ? 1 : 1 + Math.floor(Math.log2(Math.max(width, height))), 1, cube);
    }
    if (source != null && typeof source !== 'number') this.upload(texture, level, 0, 0, layer, width, height, type, source, srcOffset);
  }
  texImage3D() {}
  texSubImage2D(target, level, x, y, ...rest) {
    const { texture, layer } = this.boundTexture(target);
    let width, height, type, source, srcOffset = 0;
    if (rest.length >= 5) [width, height, , type, source, srcOffset] = rest;
    else { [, type, source] = rest; width = source.videoWidth ?? source.naturalWidth ?? source.width; height = source.videoHeight ?? source.naturalHeight ?? source.height; }
    if (texture.used === this.encoderId) this.flush();
    this.upload(texture, level, x, y, layer, width, height, type, source, srcOffset);
  }
  upload(texture, level, x, y, layer, width, height, type, source, srcOffset = 0) {
    const destination = { texture: texture.gpu, mipLevel: level, origin: [x, y, layer] };
    if (!ArrayBuffer.isView(source)) {
      device.queue.copyExternalImageToTexture({ source, flipY: this.unpack.flipY }, destination, [width, height]);
      return;
    }
    const channels = { [K.R8]: 1, [K.R16F]: 1, [K.R32F]: 1, [K.RG8]: 2, [K.RG16F]: 2, [K.RGB8]: 3, [K.RGB]: 3 }[texture.internal] ?? 4;
    const unit = type === K.FLOAT ? 4 : type === K.HALF_FLOAT ? 2 : 1;
    const row = Math.ceil((this.unpack.rowLength || width) * channels * unit / this.unpack.alignment) * this.unpack.alignment;
    let bytes = bytesOf(source, srcOffset || 0).subarray(0, row * (height - 1) + width * channels * unit);
    let stride = row;
    if (channels === 3 || this.unpack.flipY) {
      const out = new Uint8Array(width * height * texture.bpp);
      for (let j = 0; j < height; j++) {
        const from = (this.unpack.flipY ? height - 1 - j : j) * row;
        for (let i = 0; i < width; i++) {
          const at = (j * width + i) * texture.bpp;
          out.set(bytes.subarray(from + i * channels * unit, from + (i + 1) * channels * unit), at);
          if (channels === 3) out[at + 3] = 255;
        }
      }
      bytes = out;
      stride = width * texture.bpp;
    }
    device.queue.writeTexture(destination, bytes, { bytesPerRow: stride, rowsPerImage: height }, [width, height]);
  }
  generateMipmap(target) {
    const { texture } = this.boundTexture(target);
    if (!texture?.gpu || texture.levels < 2) return;
    this.endPass();
    this.ensureEncoder();
    for (let layer = 0; layer < texture.depth; layer++) {
      for (let level = 1; level < texture.levels; level++) {
        this.blit(texture.view('2d', level - 1, layer), texture.view('2d', level, layer), texture.format, { linear: true });
      }
    }
    texture.used = this.encoderId;
  }
  compressedTexImage2D() {} compressedTexSubImage2D() {} compressedTexImage3D() {} compressedTexSubImage3D() {}
  texSubImage3D() {}

  createFramebuffer() { return {}; }
  deleteFramebuffer() {}
  createRenderbuffer() { return { texture: new Texture() }; }
  deleteRenderbuffer(r) { r?.texture.gpu?.destroy(); }
  bindRenderbuffer(_, r) { this.renderbuffer = r; }
  renderbufferStorage(target, internal, width, height) { this.renderbufferStorageMultisample(target, 1, internal, width, height); }
  renderbufferStorageMultisample(_, samples, internal, width, height) {
    this.flush();
    this.renderbuffer.texture.allocate(this, internal, width, height, 1, 1, samples > 1 ? 4 : 1);
  }
  bindFramebuffer(target, fb) {
    if (target === K.FRAMEBUFFER || target === K.DRAW_FRAMEBUFFER) this.drawFb = fb;
    if (target === K.FRAMEBUFFER || target === K.READ_FRAMEBUFFER) this.readFb = fb;
  }
  attach(target, attachment, value) {
    const fb = target === K.READ_FRAMEBUFFER ? this.readFb : this.drawFb;
    if (!fb) return;
    this.endPass();
    const slot = attachment === K.COLOR_ATTACHMENT0 ? 'color' : 'depth';
    fb[slot] = value;
  }
  framebufferTexture2D(target, attachment, textarget, texture, level) {
    const layer = textarget >= K.TEXTURE_CUBE_MAP_POSITIVE_X && textarget <= K.TEXTURE_CUBE_MAP_NEGATIVE_Z ? textarget - K.TEXTURE_CUBE_MAP_POSITIVE_X : 0;
    this.attach(target, attachment, texture ? { texture, level, layer } : null);
  }
  framebufferTextureLayer(target, attachment, texture, level, layer) { this.attach(target, attachment, texture ? { texture, level, layer } : null); }
  framebufferRenderbuffer(target, attachment, _, renderbuffer) { this.attach(target, attachment, renderbuffer ? { renderbuffer } : null); }
  checkFramebufferStatus() { return K.FRAMEBUFFER_COMPLETE; }

  blitFramebuffer(sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask) {
    if (!(mask & K.COLOR_BUFFER_BIT)) return;
    const from = this.attachments(this.readFb).color, to = this.attachments(this.drawFb).color;
    if (!from || !to) return;
    this.endPass();
    const encoder = this.ensureEncoder();
    from.texture.used = to.texture.used = this.encoderId;
    const target = to.texture.view('2d', to.level, to.layer);
    if (from.texture.samples > 1) {
      encoder.beginRenderPass({ colorAttachments: [{ view: from.texture.view('2d', 0, 0), resolveTarget: target, loadOp: 'load', storeOp: 'store' }] }).end();
    } else if (sx1 - sx0 === dx1 - dx0 && sy1 - sy0 === dy1 - dy0 && from.texture.format === to.texture.format) {
      encoder.copyTextureToTexture({ texture: from.texture.gpu, mipLevel: from.level, origin: [sx0, sy0, from.layer] }, { texture: to.texture.gpu, mipLevel: to.level, origin: [dx0, dy0, to.layer] }, [sx1 - sx0, sy1 - sy0]);
    } else {
      const w = from.texture.width >> from.level, h = from.texture.height >> from.level;
      this.blit(from.texture.view('2d', from.level, from.layer), target, to.texture.format, { rect: [sx0 / w, sy0 / h, (sx1 - sx0) / w, (sy1 - sy0) / h], linear: true, viewport: [dx0, dy0, dx1 - dx0, dy1 - dy0] });
    }
    if (!this.drawFb) this.dirtyScreen = true;
  }
  copyTexSubImage2D(target, level, xoffset, yoffset, x, y, width, height) {
    const { texture, layer } = this.boundTexture(target);
    const from = this.attachments(this.readFb).color;
    this.endPass();
    const encoder = this.ensureEncoder();
    from.texture.used = texture.used = this.encoderId;
    encoder.copyTextureToTexture({ texture: from.texture.gpu, mipLevel: from.level, origin: [x, y, from.layer] }, { texture: texture.gpu, mipLevel: level, origin: [xoffset, yoffset, layer] }, [width, height]);
  }
  copyTexSubImage3D() {}
  readPixels() { throw new Error('Synchronous readPixels is not available on WebGPU'); }

  createQuery() { return {}; } deleteQuery() {} beginQuery() {} endQuery() {} getQuery() { return null; } getQueryParameter() { return 0; }
  fenceSync() { return {}; } deleteSync() {} clientWaitSync() { return K.ALREADY_SIGNALED; }
}

for (const [n, type] of [['f', false], ['i', true], ['ui', true]]) {
  for (let c = 1; c <= 4; c++) {
    Context.prototype[`uniform${c}${n}`] = function (l, ...v) { this.write(l, v, c, type); };
    Context.prototype[`uniform${c}${n}v`] = function (l, v) { this.write(l, v, c, type); };
  }
}
Object.assign(Context.prototype, K);
