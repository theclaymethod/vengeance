import { lookAt, mul, orthographic, perspective } from './math.js';
import { mobileRenderScale } from '../../web/mobile-perf.js';

const canvas = document.querySelector('canvas');
const statusEl = document.querySelector('output');
const navEl = document.querySelector('nav');
const shakeBtn = document.querySelector('#shake');
const soakBtn = document.querySelector('#soak');
const query = new URLSearchParams(location.search);
const fixedMode = query.has('fixed');
const PHONE_SCALE = { maxMobilePixels: 550000, mobileDprMin: 1.3, mobileDprMax: 1.3 };
const mobile = !fixedMode && mobileRenderScale(window, PHONE_SCALE).isMobile;

const WEIGHT_BYTES = 3848;
const CYCLE = 9.0;
const SHAKE_AT = 1.5;
const SHAKE_SPAN = 1.5;
const SHAKES = 4.6;
const SPINE_WAVE = 0.82;
const HEAD_ROLL = 0.78;
const BODY_TWIST = 0.60;
const EAR_SAMPLES = 256;
const EAR_SPAN = SHAKE_SPAN + 1.3;
const EAR_LENGTH = 0.165;
const EMITTERS = 2048;
const TIP_SAMPLES = 128;
const TIP_STEPS = 6;
const STEP = 1 / 240;
const WARM_UP = 0.75;
const SOAK_AT = 7.5;
const CHILDREN = 24;
const SHADOW_CHILDREN = 6;
const MIRROR_CHILDREN = 4;
const POINTS = 11;
const COARSE_POINTS = 6;
const FIELD_U = 48;
const FIELD_A = 24;
const SHADOW_SIZE = 1024;
const SHADOW_SPAN = 1.5;
const SHADOW_RANGE = 3.0;
const DROPS = 64000;
const RAIN_DROPS = 5200;
const DRIPS = 260;
const MIST_DROPS = 900;
const LIGAMENTS = 8000;
const SHEETS = 3200;
const LIGAMENT_POINTS = 14;
const SHELLS = 5;

const Q = mobile
  ? {
      points: 7, coarsePoints: 4, shells: 3, children: 8, shadowChildren: 4, mirrorChildren: 2, samples: 1, shadowSize: 512, strandFloor: 0.5, strandWidth: 1.15,
      drops: 32000, rain: 2600, mist: 450, ligaments: 4000, sheets: 1600, step: 1 / 120, alternate: true,
    }
  : {
      points: POINTS, coarsePoints: COARSE_POINTS, shells: SHELLS, children: CHILDREN, shadowChildren: SHADOW_CHILDREN, mirrorChildren: MIRROR_CHILDREN, samples: 4, shadowSize: SHADOW_SIZE,
      strandFloor: 0.27, strandWidth: 1, drops: DROPS, rain: RAIN_DROPS, mist: MIST_DROPS, ligaments: LIGAMENTS, sheets: SHEETS,
      step: STEP, alternate: false,
    };

const MESH_LO = [-0.195, -0.012, -0.66];
const MESH_HI = [0.195, 0.96, 0.6];
const HEAD_SCALE = 1.17;
const headPoint = ([x, y, z]) => {
  const k = z > 0.465 ? 0.465 + (z - 0.465) * 0.84 : z;
  return [x * HEAD_SCALE, (y - 0.7) * HEAD_SCALE + 0.72, (k - 0.33) * HEAD_SCALE + 0.28];
};
const EYE_POS = headPoint([0.0415, 0.75, 0.4745]);
const EYE_SIZE = 0.0126 * HEAD_SCALE;
const NOSE_POS = headPoint([0, 0.714, 0.581]);
const EAR_HINGE = headPoint([0.07, 0.786, 0.384]);
const TAIL_BASE = [0, 0.586, -0.401];
const FRONT_PAW = [0.086, 0.17, 0.034];
const HIND_PAW = [0.094, -0.366, 0.012];

const SUN_DIR = [0.1001, 0.4204, -0.9018];
const KEY_DIR = [0.35, 0.6, 0.7194];

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function showError(message) {
  navEl.hidden = true;
  statusEl.hidden = false;
  statusEl.textContent = message;
}

const num = (x) => (Number.isInteger(x) ? `${x}.0` : String(x));
const vec = (v) => `vec${v.length}f(${v.map(num).join(', ')})`;
function shaderConstants(locks) {
  return `
const LOCKS = ${locks}u;
const POINTS = ${Q.points}u;
const CHILDREN = ${num(CHILDREN)};
const FIELD_U = ${FIELD_U}u;
const FIELD_A = ${FIELD_A}u;
const DROPS = ${Q.drops}u;
const RAIN_DROPS = ${Q.rain}u;
const MIST_DROPS = ${Q.mist}u;
const DRIPS = ${DRIPS}u;
const SHEETS = ${Q.sheets}u;
const LIGAMENT_POINTS = ${LIGAMENT_POINTS}u;
const EMITTERS = ${EMITTERS}u;
const TIP_SAMPLES = ${TIP_SAMPLES}u;
const TIP_STEPS = ${TIP_STEPS}u;
const EAR_SAMPLES = ${EAR_SAMPLES}u;
const EAR_SPAN = ${num(EAR_SPAN)};
const SHAKES = ${num(SHAKES)};
const SPINE_WAVE = ${num(SPINE_WAVE)};
const HEAD_ROLL = ${num(HEAD_ROLL)};
const BODY_TWIST = ${num(BODY_TWIST)};
const SHUTTER = 0.0105;
const LID_HALF = 0.76;
const SHADOW_SIZE = ${num(Q.shadowSize)};
const STRAND_FLOOR = ${num(Q.strandFloor)};
const STRAND_WIDTH = ${num(Q.strandWidth)};
const SHADOW_SPAN = ${num(SHADOW_SPAN)};
const SHADOW_RANGE = ${num(SHADOW_RANGE)};
const TONE_RANGE = 8.0;
const GARDEN_RANGE = 12.0;
const MESH_LO = ${vec(MESH_LO)};
const MESH_HI = ${vec(MESH_HI)};
const EYE_POS = ${vec(EYE_POS)};
const EYE_FWD = vec3f(0.24, 0.02, 0.971);
const EYE_SIZE = ${num(EYE_SIZE)};
const NOSE_POS = ${vec(NOSE_POS)};
const NOSE_SIZE = 1.4;
const EAR_HINGE = ${vec(EAR_HINGE.slice(0, 2))};
const TAIL_BASE = ${vec(TAIL_BASE)};
const FRONT_PAW = ${vec(FRONT_PAW)};
const HIND_PAW = ${vec(HIND_PAW)};
`;
}

function decodeLocks(buffer) {
  const head = new DataView(buffer);
  const count = head.getUint32(4, true);
  const guidePoints = head.getUint32(8, true);
  const offsets = guidePoints - 1;
  const root = new Uint16Array(buffer, 16, count * 3);
  const guide = new Int16Array(buffer, 16 + count * 6, count * offsets * 3);
  const meta = new Uint8Array(buffer, 16 + count * (6 + offsets * 6), count * 16);
  const stride = 24 + offsets * 4;
  const out = new Float32Array(count * stride);
  let seed = 9;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  // Weighted shuffle: the first locks shed the water, and most of it leaves the ears, tail and long fringe.
  const key = Float64Array.from({ length: count }, (_, i) => {
    const m = i * 16;
    const ear = Math.abs(meta[m + 13] / 127.5 - 1);
    const fringe = 0.35 + 5 * ear + 3 * (meta[m + 14] / 255) + 0.8 * (meta[m + 12] / 255) + 6 * (meta[m + 15] / 255);
    return -Math.log(random() + 1e-9) / fringe;
  });
  const order = Uint32Array.from({ length: count }, (_, i) => i).sort((a, b) => key[a] - key[b]);
  for (let k = 0; k < count; k++) {
    const i = order[k];
    const o = k * stride;
    const m = meta.subarray(i * 16, i * 16 + 16);
    for (let c = 0; c < 3; c++) {
      out[o + c] = MESH_LO[c] + (root[i * 3 + c] / 65535) * (MESH_HI[c] - MESH_LO[c]);
      out[o + 8 + c] = (m[2 + c] / 255) ** 2;
    }
    let nx = (m[0] / 255) * 2 - 1;
    let nz = (m[1] / 255) * 2 - 1;
    const ny = 1 - Math.abs(nx) - Math.abs(nz);
    if (ny < 0) [nx, nz] = [(1 - Math.abs(nz)) * Math.sign(nx), (1 - Math.abs(nx)) * Math.sign(nz)];
    const nl = Math.hypot(nx, ny, nz);
    out.set([nx / nl, ny / nl, nz / nl, (m[15] / 255) * 0.2], o + 4);
    out[o + 3] = (m[8] / 255) * 0.016;
    out[o + 11] = m[5] / 255;
    const ear = (m[13] / 255) * 2 - 1;
    out.set([
      (m[6] / 255) * 0.01, (m[7] / 255) * 0.1, random() * Math.PI * 2, m[9] / 255,
      m[10] / 255, m[11] / 255, m[12] / 255, Math.abs(ear) < 0.006 ? 0 : ear,
      m[14] / 255, random(), 0, random(),
    ], o + 12);
    for (let g = 0; g < offsets; g++) {
      for (let c = 0; c < 3; c++) out[o + 24 + g * 4 + c] = (guide[(i * offsets + g) * 3 + c] / 32767) * 0.2;
    }
  }
  clumpLeaders(out, count, stride);
  return { count, data: out };
}

/** Wet locks gather onto a nearby leader. Ears, tail, face and body never share a clump. */
function clumpLeaders(out, count, stride) {
  const CELL = 0.02;
  const cells = new Map();
  const cellOf = (x) => Math.floor(x / CELL) + 64;
  const radius = (o) => out[o + 19] !== 0 || out[o + 20] > 0 ? 0.0135 : mix(0.0165, 0.0115, smooth(0.8, 1, out[o + 18]));
  for (let k = 0; k < count; k++) {
    const o = k * stride;
    const [cx, cy, cz] = [cellOf(out[o]), cellOf(out[o + 1]), cellOf(out[o + 2])];
    let best = -1;
    let near = radius(o) ** 2;
    for (let n = 0; n < 27; n++) {
      const list = cells.get((cx + (n % 3) - 1) * 65536 + (cy + (Math.floor(n / 3) % 3) - 1) * 256 + cz + Math.floor(n / 9) - 1);
      for (const j of list ?? []) {
        const q = j * stride;
        const d = (out[o] - out[q]) ** 2 + (out[o + 1] - out[q + 1]) ** 2 + (out[o + 2] - out[q + 2]) ** 2;
        const facing = out[o + 4] * out[q + 4] + out[o + 5] * out[q + 5] + out[o + 6] * out[q + 6];
        const part = Math.sign(out[o + 19]) === Math.sign(out[q + 19]) && (out[o + 20] > 0) === (out[q + 20] > 0);
        if (d < near && facing > 0.45 && part) [near, best] = [d, j];
      }
    }
    if (best < 0) {
      best = k;
      const at = cx * 65536 + cy * 256 + cz;
      cells.set(at, [...(cells.get(at) ?? []), k]);
    }
    out[o + 22] = best;
  }
}

/**
 * Each ear is a damped pendulum on a hinge the rolling head throws around, with a flexible tip.
 * Integrated once for the whole shake: (left swing, left flex, right swing, right flex) per sample.
 */
function swingEars() {
  const steps = 8;
  const h = EAR_SPAN / (EAR_SAMPLES - 1) / steps;
  const roll = (t) => {
    const phase = clamp(t / SHAKE_SPAN, 0, 1);
    const env = smooth(0, 0.12, phase) * (1 - smooth(0.62, 1, phase));
    return HEAD_ROLL * env * Math.sin(2 * Math.PI * (SHAKES * phase - SPINE_WAVE * 0.1));
  };
  const out = new Float32Array(EAR_SAMPLES * 4);
  [1, -1].forEach((side, e) => {
    const arm = [side * EAR_HINGE[0], EAR_HINGE[1] - 0.715];
    const hinge = (t) => {
      const [s, c] = [Math.sin(roll(t)), Math.cos(roll(t))];
      return [c * arm[0] - s * arm[1], s * arm[0] + c * arm[1]];
    };
    const reach = EAR_LENGTH * 0.67;
    let angle = 0;
    let spin = 0;
    let flex = 0;
    let flexSpin = 0;
    for (let i = 0; i < EAR_SAMPLES * steps; i++) {
      const t = i * h;
      if (i % steps === 0) {
        const fade = 1 - smooth(EAR_SPAN - 0.3, EAR_SPAN, t);
        out.set([(angle - roll(t)) * fade, flex * fade], (i / steps) * 4 + e * 2);
      }
      const [a, b, c] = [hinge(t - h), hinge(t), hinge(t + h)];
      const push = [(a[0] - 2 * b[0] + c[0]) / h ** 2, (a[1] - 2 * b[1] + c[1]) / h ** 2 + 9.81];
      const headSpin = (roll(t + h) - roll(t - h)) / (2 * h);
      const torque = -(push[0] * Math.cos(angle) + push[1] * Math.sin(angle)) / reach - 62 * (angle - roll(t)) - 5.5 * (spin - headSpin);
      spin += torque * h;
      angle += spin * h;
      const open = side * (angle - roll(t + h));
      if (open < -0.05) {
        angle = roll(t + h) - side * 0.05;
        if (side * (spin - headSpin) < 0) spin = headSpin - 0.3 * (spin - headSpin);
      } else if (open > 1.9) {
        angle = roll(t + h) + side * 1.9;
        spin = headSpin;
      }
      flexSpin += (-torque * 0.55 - 420 * flex - 9 * flexSpin) * h;
      flex = clamp(flex + flexSpin * h, -0.9, 0.9);
    }
  });
  return out;
}

function decodeMesh(buffer) {
  const head = new DataView(buffer);
  const parts = head.getUint32(4, true);
  const vertices = head.getUint32(8, true);
  const indices = head.getUint32(12, true);
  const names = ['body', 'nose', 'cloth', 'eyeR', 'eyeL', 'lidR', 'lidL'];
  const ranges = {};
  for (let i = 0; i < parts; i++) {
    const at = 16 + i * 12;
    ranges[names[i]] = [head.getUint32(at, true), head.getUint32(at + 4, true), head.getUint32(at + 8, true)];
  }
  const start = 16 + parts * 12;
  return {
    ranges,
    vertices: new Uint8Array(buffer, start, vertices * 24),
    indices: new Uint8Array(buffer, start + vertices * 24, indices * 2),
  };
}

/** Soaking rain -> shake -> dry fluff -> rain returns. */
function score(t) {
  const c = ((t % CYCLE) + CYCLE) % CYCLE;
  const phase = clamp((c - SHAKE_AT) / SHAKE_SPAN, 0, 1);
  const shaking = c >= SHAKE_AT && c < SHAKE_AT + SHAKE_SPAN;
  const env = shaking ? smooth(0, 0.12, phase) * (1 - smooth(0.62, 1, phase)) : 0;
  const soaking = smooth(SOAK_AT, CYCLE, c);
  const rainOut = 1 - smooth(SHAKE_AT - 0.5, SHAKE_AT + 0.5, c);
  const dry = c < SOAK_AT ? 1 : 0;
  const blinkAt = [0.55, 4.35, 6.3, 6.62, 8.3];
  const blink = blinkAt.reduce((b, s) => Math.max(b, 1 - smooth(0, 0.11, Math.abs(c - s))), 0);
  const calmIn = smooth(SHAKE_AT + SHAKE_SPAN - 0.5, SHAKE_AT + SHAKE_SPAN + 0.7, c);
  return {
    cycle: c,
    shake: c < SHAKE_AT + SHAKE_SPAN ? phase : c > SOAK_AT ? 0 : 1,
    env,
    wet: dry ? 1 : soaking,
    front: dry ? mix(-0.35, 1.35, smooth(0.10, 1.12, (c - SHAKE_AT) / SHAKE_SPAN)) : -0.35,
    rain: Math.max(rainOut, smooth(SOAK_AT - 0.2, SOAK_AT + 0.8, c)),
    blink: Math.max(blink, smooth(0.02, 0.14, phase) * (1 - smooth(0.80, 0.96, phase)) * (shaking ? 1 : 0)),
    calm: calmIn * (1 - smooth(SOAK_AT, SOAK_AT + 0.8, c)),
    bow: mix(0.10, 0.0, calmIn) + 0.10 * smooth(SOAK_AT, SOAK_AT + 1, c) * (c > SOAK_AT ? 1 : 0),
  };
}

async function load(name, as = 'arrayBuffer') {
  const res = await fetch(name);
  if (!res.ok) throw new Error(`Failed to load ${name}`);
  return res[as]();
}

async function main() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  const ctx = adapter && canvas.getContext('webgpu');
  if (!ctx) return showError('WebGPU required');
  const device = await adapter.requestDevice({
    requiredLimits: {
      maxStorageBufferBindingSize: Math.min(adapter.limits.maxStorageBufferBindingSize, 134217728),
    },
  });
  device.onuncapturederror = (e) => { console.error(e.error.message); showError(`WebGPU error: ${e.error.message}`); };
  device.lost.then((info) => info.reason !== 'destroyed' && showError('WebGPU device lost. Reload to resume.'));
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const images = Promise.all(['garden.webp', 'coat.webp', 'flow_ao.webp', 'slate.webp'].map(async (name) =>
    createImageBitmap(await load(name, 'blob'), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })));
  const [weights, meshBytes, lockBytes, dogWgsl, sceneWgsl, postWgsl, bitmaps] = await Promise.all([
    load('dog.int8.bin'), load('dog_mesh.bin'), load('dog_locks.bin'),
    load('dog.wgsl', 'text'), load('scene.wgsl', 'text'), load('post.wgsl', 'text'), images,
  ]);
  if (weights.byteLength !== WEIGHT_BYTES) throw new Error(`Expected ${WEIGHT_BYTES} B dog.int8.bin, got ${weights.byteLength}`);

  const mesh = decodeMesh(meshBytes);
  const locks = decodeLocks(lockBytes);
  const strands = locks.count * Q.children;

  const compile = async (label, code) => {
    const module = device.createShaderModule({ label, code });
    const info = await module.getCompilationInfo();
    const errors = info.messages.filter((m) => m.type === 'error');
    if (errors.length) throw new Error(errors.map((m) => `${label}:${m.lineNum}: ${m.message}`).join('\n'));
    return module;
  };
  const [scene, post] = await Promise.all([
    compile('scene', shaderConstants(locks.count) + dogWgsl + sceneWgsl),
    compile('post', postWgsl),
  ]);

  const B = GPUBufferUsage;
  const make = (size, usage, data) => {
    const buffer = device.createBuffer({ size: (size + 3) & ~3, usage: usage | B.COPY_DST });
    if (data) {
      const bytes = new Uint8Array(buffer.size);
      bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      device.queue.writeBuffer(buffer, 0, bytes);
    }
    return buffer;
  };
  const weightData = Float32Array.from(new Uint8Array(weights), (b) => (b - 128) / 160);
  const weightBuf = make(weightData.byteLength, B.UNIFORM, weightData);
  const frameBuf = make(416, B.UNIFORM);
  const lockBuf = make(locks.data.byteLength, B.STORAGE, locks.data);
  const guideBuf = make(locks.count * 160, B.STORAGE);
  const pointBuf = make(strands * Q.points * 16, B.STORAGE);
  const fieldBuf = make(FIELD_U * FIELD_A * 16, B.STORAGE);
  const dropBuf = make(Q.drops * 32, B.STORAGE);
  const chainBuf = make(locks.count * 256, B.STORAGE);
  const tipBuf = make(EMITTERS * TIP_SAMPLES * 32, B.STORAGE);
  const earBuf = make(EAR_SAMPLES * 16, B.UNIFORM, swingEars());
  const vertexBuf = make(mesh.vertices.byteLength, B.VERTEX, mesh.vertices);
  const indexBuf = make(mesh.indices.byteLength, B.INDEX, mesh.indices);

  const clampSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
  const tileSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });

  const T = GPUTextureUsage;
  const fullscreen = (fragment, target, blend) => device.createRenderPipelineAsync({
    layout: 'auto',
    vertex: { module: post, entryPoint: 'vert' },
    fragment: { module: post, entryPoint: fragment, targets: [{ format: target, blend }] },
  });
  const HDR = 'rgba16float';
  const additive = { color: { srcFactor: 'constant', dstFactor: 'one-minus-constant' }, alpha: { srcFactor: 'one', dstFactor: 'zero' } };
  const [mipPipe, downPipe, upPipe, finishPipe] = await Promise.all([
    fullscreen('copyFrag', 'rgba8unorm'), fullscreen('downFrag', HDR), fullscreen('upFrag', HDR, additive), fullscreen('finishFrag', format),
  ]);

  const texture = (bitmap) => {
    const levels = Math.floor(Math.log2(Math.max(bitmap.width, bitmap.height))) + 1;
    const tex = device.createTexture({
      size: [bitmap.width, bitmap.height], format: 'rgba8unorm', mipLevelCount: levels,
      usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT,
    });
    device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: tex }, [bitmap.width, bitmap.height]);
    const enc = device.createCommandEncoder();
    for (let level = 1; level < levels; level++) {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: tex.createView({ baseMipLevel: level, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(mipPipe);
      pass.setBindGroup(0, device.createBindGroup({
        layout: mipPipe.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: tex.createView({ baseMipLevel: level - 1, mipLevelCount: 1 }) }, { binding: 1, resource: clampSampler }],
      }));
      pass.draw(3);
      pass.end();
    }
    device.queue.submit([enc.finish()]);
    return tex.createView();
  };
  const [gardenView, coatView, flowView, slateView] = bitmaps.map(texture);

  const shadowTarget = () => device.createTexture({ size: [Q.shadowSize, Q.shadowSize], format: 'depth32float', usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING }).createView();
  const sunView = shadowTarget();
  const keyView = shadowTarget();

  const resources = {
    0: { buffer: weightBuf }, 1: { buffer: frameBuf }, 2: { buffer: lockBuf }, 3: { buffer: guideBuf }, 4: { buffer: guideBuf },
    5: { buffer: pointBuf }, 6: { buffer: pointBuf }, 7: { buffer: fieldBuf }, 8: { buffer: fieldBuf }, 9: { buffer: dropBuf }, 10: { buffer: dropBuf },
    11: clampSampler, 12: gardenView, 13: sunView, 14: keyView, 15: coatView, 16: flowView, 17: slateView, 19: tileSampler,
    20: { buffer: earBuf }, 21: { buffer: chainBuf }, 22: { buffer: tipBuf }, 23: { buffer: tipBuf },
  };
  const bind = (pipeline, slots) => device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: slots.map((binding) => ({ binding, resource: resources[binding] })),
  });
  const compute = async (entryPoint, slots) => {
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: scene, entryPoint } });
    return { pipeline, group: bind(pipeline, slots) };
  };
  const vertexLayout = [{
    arrayStride: 24,
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'unorm16x4' },
      { shaderLocation: 1, offset: 8, format: 'snorm8x4' },
      { shaderLocation: 2, offset: 12, format: 'float16x2' },
      { shaderLocation: 3, offset: 16, format: 'unorm8x4' },
      { shaderLocation: 4, offset: 20, format: 'unorm8x4' },
    ],
  }];
  const draw = async (vertex, fragment, slots, o = {}) => {
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: scene, entryPoint: vertex, buffers: o.mesh ? vertexLayout : [] },
      fragment: fragment ? { module: scene, entryPoint: fragment, targets: [{ format: HDR, blend: o.blend }] } : undefined,
      primitive: { topology: o.topology ?? 'triangle-list', cullMode: o.cull ?? 'none' },
      depthStencil: {
        format: 'depth32float', depthWriteEnabled: o.write ?? true, depthCompare: o.compare ?? 'less',
        depthBias: o.bias ?? 0, depthBiasSlopeScale: o.bias ? 1.5 : 0,
      },
      multisample: { count: o.samples ?? Q.samples, alphaToCoverageEnabled: o.coverage ?? false },
    });
    return { pipeline, group: slots && bind(pipeline, slots), slots };
  };
  const strip = 'triangle-strip';
  const over = { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
  const lit = [1, 11, 13, 14, 15, 16, 20];
  const cloth = [1, 12, 13, 14, 19, 20];
  const jobs = {
    evalField: compute('evalField', [0, 1, 7]),
    recordTips: compute('recordTips', [0, 1, 2, 20, 22]),
    swingLocks: compute('swingLocks', [1, 2, 8, 20, 21]),
    clumpLocks: compute('clumpLocks', [1, 2, 3, 8, 20, 21]),
    growStrands: compute('growStrands', [1, 2, 4, 5]),
    shadeStrands: compute('shadeStrands', [1, 2, 4, 5, 13, 14]),
    flingWater: compute('flingWater', [1, 9, 23]),
    hairSun: draw('hairSunVert', null, [1, 6], { topology: strip, samples: 1 }),
    hairKey: draw('hairKeyVert', null, [1, 6], { topology: strip, samples: 1 }),
    meshSun: draw('meshSunVert', null, [1, 20], { mesh: true, samples: 1 }),
    meshKey: draw('meshKeyVert', null, [1, 20], { mesh: true, samples: 1 }),
    hairMirror: draw('hairMirrorVert', 'hairMirrorFrag', [1, 4, 6], { topology: strip, samples: 1 }),
    skinMirror: draw('meshMirrorVert', 'skinMirrorFrag', lit, { mesh: true, samples: 1 }),
    clothMirror: draw('meshMirrorVert', 'clothFrag', cloth, { mesh: true, samples: 1 }),
    terrace: draw('screenVert', 'terraceFrag', null, { write: false, compare: 'always' }),
    skin: draw('meshVert', 'skinFrag', lit, { mesh: true }),
    shell: draw('shellVert', 'shellFrag', lit, { mesh: true }),
    nose: draw('meshVert', 'noseFrag', cloth, { mesh: true }),
    cloth: draw('meshVert', 'clothFrag', cloth, { mesh: true }),
    eye: draw('meshVert', 'eyeFrag', [1, 12, 14, 19, 20], { mesh: true }),
    lid: draw('lidVert', 'lidFrag', [1, 14, 20], { mesh: true }),
    hair: draw('hairVert', 'hairFrag', [1, 4, 6], { topology: strip }),
    ligaments: draw('ligamentVert', 'ligamentFrag', [1, 12, 19, 23], { topology: strip, blend: over, write: false }),
    drops: draw('dropVert', 'dropFrag', [1, 10, 12, 19], { topology: strip, blend: over, write: false }),
  };
  const P = Object.fromEntries(await Promise.all(Object.entries(jobs).map(async ([k, v]) => [k, await v])));

  let size = null;
  function resize() {
    let w;
    let h;
    if (mobile) {
      ({ width: w, height: h } = mobileRenderScale(window, { ...PHONE_SCALE, canvas }));
    } else {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const scale = Math.min(1, Math.sqrt(2400000 / (canvas.clientWidth * canvas.clientHeight * dpr * dpr)));
      w = Math.max(2, Math.round(canvas.clientWidth * dpr * scale));
      h = Math.max(2, Math.round(canvas.clientHeight * dpr * scale));
    }
    if (size?.w === w && size.h === h) return;
    size?.textures.forEach((t) => t.destroy());
    canvas.width = w;
    canvas.height = h;
    const textures = [];
    const target = (tw, th, fmt, samples, extra = 0) => {
      const t = device.createTexture({ size: [tw, th], format: fmt, sampleCount: samples, usage: T.RENDER_ATTACHMENT | extra });
      textures.push(t);
      return t.createView();
    };
    const mw = Math.ceil(w / 2);
    const mh = Math.ceil(h / 2);
    const mirror = target(mw, mh, HDR, 1, T.TEXTURE_BINDING);
    const color = target(w, h, HDR, 1, T.TEXTURE_BINDING);
    const chain = [1, 2, 3, 4, 5].map((k) => target(Math.max(1, w >> k), Math.max(1, h >> k), HDR, 1, T.TEXTURE_BINDING));
    resources[18] = mirror;
    const postBind = (pipe, view, more = []) => device.createBindGroup({
      layout: pipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: view }, { binding: 1, resource: clampSampler }, ...more],
    });
    size = {
      w, h, textures, mirror, color, chain, mirrorStale: true,
      ms: Q.samples > 1 ? target(w, h, HDR, Q.samples) : null, depth: target(w, h, 'depth32float', Q.samples), mirrorDepth: target(mw, mh, 'depth32float', 1),
      terrace: bind(P.terrace.pipeline, [1, 11, 12, 13, 14, 17, 18, 19]),
      down: chain.map((_, k) => postBind(downPipe, k ? chain[k - 1] : color)),
      up: chain.slice(1).map((v) => postBind(upPipe, v)),
      finish: postBind(finishPipe, color, [{ binding: 2, resource: chain[0] }, { binding: 3, resource: { buffer: postBuf } }]),
    };
  }
  const postBuf = make(16, B.UNIFORM);

  const cam = { az: 0.80, el: 0.17, dist: 2.75 };
  const pointers = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    const before = pointers.size === 2 ? spread() : 0;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      cam.dist = clamp(cam.dist * before / Math.max(spread(), 1), 0.95, 4.2);
    } else {
      cam.az -= (e.clientX - last[0]) * 0.006;
      cam.el = clamp(cam.el + (e.clientY - last[1]) * 0.005, -0.10, 1.1);
    }
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, (e) => pointers.delete(e.pointerId));
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0011), 0.95, 4.2);
  }, { passive: false });

  let clock = 0.3;
  const held = { front: null, wet: 1, rain: 1, yaw: null, pitch: 0, calm: 0 };
  shakeBtn.addEventListener('click', () => { clock = SHAKE_AT; });
  soakBtn.addEventListener('click', () => {
    const c = clock % CYCLE;
    clock = c > SHAKE_AT && c < SOAK_AT ? SOAK_AT : 0.2;
  });

  const lightView = (dir) => {
    const center = [0, 0.46, -0.03];
    const eye = center.map((c, i) => c + dir[i] * SHADOW_RANGE * 0.5);
    return mul(orthographic(SHADOW_SPAN * 0.5, 0, SHADOW_RANGE), lookAt(eye, center, [0, 1, 0]).matrix);
  };
  const sunProj = lightView(SUN_DIR);
  const keyProj = lightView(KEY_DIR);
  const mirrorY = new Float32Array([1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  const frame = new Float32Array(104);
  let recorded = false;
  let frames = 0;
  function render(t, dt) {
    resize();
    const { w, h } = size;
    const aspect = w / h;
    const s = score(t);
    if (dt > 0 && held.front !== null) {
      const k = 1 - Math.exp(-dt * 9);
      held.front += (s.front - held.front) * (s.front > held.front ? 1 : k);
      held.wet += (s.wet - held.wet) * (s.wet < held.wet ? 1 : k);
      held.rain += (s.rain - held.rain) * k;
    } else Object.assign(held, { front: s.front, wet: s.wet, rain: s.rain });

    const fov = 0.44;
    const dist = cam.dist * Math.max(1, 1.02 / Math.max(aspect, 0.3) ** 0.94);
    const az = cam.az + 0.035 * Math.sin(t * 0.31);
    const el = cam.el;
    const close = smooth(2.3, 1.1, cam.dist);
    const target = [0, mix(0.462, 0.715, close), mix(-0.02, 0.31, close)];
    const eye = [target[0] + dist * Math.cos(el) * Math.sin(az), Math.max(target[1] + dist * Math.sin(el), 0.05), target[2] + dist * Math.cos(el) * Math.cos(az)];
    const view = lookAt(eye, target, [0, 1, 0]);
    const viewProj = mul(perspective(fov, aspect, 0.1, 30), view.matrix);
    const wrapped = Math.atan2(Math.sin(az), Math.cos(az));
    const gaze = clamp(wrapped * (1 - smooth(1.5, 2.9, Math.abs(wrapped))), -0.62, 0.62) * (1 - 0.55 * s.env) + 0.05 * Math.sin(t * 0.63) * s.calm;
    const live = dt > 0 && held.yaw !== null;
    const before = live ? [held.yaw, held.pitch, held.calm] : null;
    held.yaw = dt > 0 && held.yaw !== null ? held.yaw + (gaze - held.yaw) * (1 - Math.exp(-dt * 3.5)) : gaze;
    const pitch = -s.bow - 0.05 * s.env + 0.035 * Math.sin(t * 0.47 + 1) * s.calm + clamp(el - 0.05, 0, 0.5) * 0.4;

    Object.assign(held, { pitch, calm: s.calm });
    const simSpan = live ? dt : WARM_UP;
    const simSteps = Math.ceil(simSpan / Q.step - 1e-6);

    const pixels = h;
    const detail = Math.sqrt((w * h) / 1500000 / Math.max(dist / 2.35, 0.3));
    const children = mobile ? Q.children : clamp(Math.round(19 * detail), 9, CHILDREN);

    frame.set(viewProj, 0);
    frame.set(mul(viewProj, mirrorY), 16);
    frame.set(sunProj, 32);
    frame.set(keyProj, 48);
    const tanHalf = Math.tan(fov / 2);
    frame.set([...eye, t, ...view.right, aspect, ...view.up, tanHalf, ...view.forward, (2 * tanHalf) / pixels], 64);
    frame.set([s.shake, s.env, held.wet, held.front, held.rain, held.yaw, pitch, s.blink], 80);
    frame.set([SHAKE_AT, SHAKE_SPAN, children, h, s.cycle, s.calm, Q.shells, simSpan, simSteps, live ? 0 : 1, ...(before ?? [held.yaw, pitch, s.calm])], 88);
    device.queue.writeBuffer(frameBuf, 0, frame);
    device.queue.writeBuffer(postBuf, 0, new Float32Array([1 / w, 1 / h, t % 10, 0.085]));

    const enc = device.createCommandEncoder();
    const run = (pass, job, count) => {
      pass.setPipeline(job.pipeline);
      pass.setBindGroup(0, job.group);
      pass.dispatchWorkgroups(Math.ceil(count / 64));
    };
    const grown = locks.count * children;
    const sim = enc.beginComputePass();
    run(sim, P.evalField, FIELD_U * FIELD_A);
    if (!recorded) run(sim, P.recordTips, EMITTERS);
    recorded = true;
    run(sim, P.swingLocks, locks.count);
    run(sim, P.clumpLocks, locks.count);
    run(sim, P.growStrands, grown);
    run(sim, P.flingWater, Q.drops);
    sim.end();

    const part = (pass, job, names, instances = 1, first = 0) => {
      pass.setPipeline(job.pipeline);
      pass.setBindGroup(0, job.group);
      pass.setVertexBuffer(0, vertexBuf);
      pass.setIndexBuffer(indexBuf, 'uint16');
      for (const n of names) {
        const [from, count, base] = mesh.ranges[n];
        pass.drawIndexed(count, instances, from, base, first);
      }
    };
    const hair = (pass, job, n, points = Q.coarsePoints) => {
      pass.setPipeline(job.pipeline);
      pass.setBindGroup(0, job.group);
      pass.draw(points * 2, locks.count * n);
    };
    const turn = frames++;
    const drawShadows = !Q.alternate || turn === 0 || turn % 2 === 0;
    const drawMirror = !Q.alternate || size.mirrorStale || turn % 2 === 1;
    size.mirrorStale = false;
    const shadowPasses = drawShadows ? [[sunView, P.meshSun, P.hairSun], [keyView, P.meshKey, P.hairKey]] : [];
    for (const [viewTo, solid, fur] of shadowPasses) {
      const pass = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: viewTo, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
      part(pass, solid, ['body', 'nose', 'cloth']);
      hair(pass, fur, Math.min(Q.shadowChildren, children));
      pass.end();
    }
    const light = enc.beginComputePass();
    run(light, P.shadeStrands, grown);
    light.end();

    if (drawMirror) {
      const reflect = enc.beginRenderPass({
        colorAttachments: [{ view: size.mirror, clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store' }],
        depthStencilAttachment: { view: size.mirrorDepth, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
      });
      part(reflect, P.skinMirror, ['body']);
      part(reflect, P.clothMirror, ['cloth']);
      hair(reflect, P.hairMirror, Q.mirrorChildren);
      reflect.end();
    }

    const main = enc.beginRenderPass({
      colorAttachments: [{
        view: size.ms ?? size.color, resolveTarget: size.ms ? size.color : undefined,
        clearValue: [0, 0, 0, 1], loadOp: 'clear', storeOp: size.ms ? 'discard' : 'store',
      }],
      depthStencilAttachment: { view: size.depth, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
    });
    main.setPipeline(P.terrace.pipeline);
    main.setBindGroup(0, size.terrace);
    main.draw(3);
    part(main, P.skin, ['body']);
    part(main, P.nose, ['nose']);
    part(main, P.eye, ['eyeR', 'eyeL']);
    part(main, P.lid, ['lidR', 'lidL']);
    part(main, P.cloth, ['cloth']);
    hair(main, P.hair, children, Q.points);
    part(main, P.shell, ['body'], Q.shells);
    main.setPipeline(P.ligaments.pipeline);
    main.setBindGroup(0, P.ligaments.group);
    main.draw(LIGAMENT_POINTS * 2, Q.ligaments);
    main.setPipeline(P.drops.pipeline);
    main.setBindGroup(0, P.drops.group);
    main.draw(4, Q.drops);
    main.end();

    const blit = (view, pipe, group, loadOp = 'clear') => {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view, loadOp, storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
      pass.setPipeline(pipe);
      pass.setBlendConstant([0.62, 0.62, 0.62, 1]);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
    };
    size.chain.forEach((v, k) => blit(v, downPipe, size.down[k]));
    for (let k = size.chain.length - 2; k >= 0; k--) blit(size.chain[k], upPipe, size.up[k], 'load');
    blit(ctx.getCurrentTexture().createView(), finishPipe, size.finish);
    device.queue.submit([enc.finish()]);
  }

  window.dogFrame = async (t) => {
    clock = t;
    render(t, 0);
    await device.queue.onSubmittedWorkDone();
  };
  if (fixedMode) {
    window.dogCamera = (view) => Object.assign(cam, view);
  }

  render(clock, 0);
  await device.queue.onSubmittedWorkDone();
  statusEl.hidden = true;
  navEl.hidden = false;
  if (fixedMode) return;

  let raf = 0;
  let last = performance.now();
  const tick = (now) => {
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    clock = (clock + dt) % (CYCLE * 400);
    render(clock, Math.max(dt, 1e-4));
    raf = document.hidden ? 0 : requestAnimationFrame(tick);
  };
  const resume = () => {
    if (document.hidden || raf) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  };
  document.addEventListener('visibilitychange', resume);
  resume();
}

main().catch((err) => {
  console.error(err);
  showError(err?.message || String(err));
});
