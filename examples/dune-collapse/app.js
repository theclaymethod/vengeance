import { openCanvas } from '../../web/gpu.js';
import { quinticSmoothstep } from '../../web/multiscale.js';

const canvas = document.querySelector('canvas');
const outputEl = document.querySelector('output');
const stepBtn = document.querySelector('#step');
const quakeBtn = document.querySelector('#quake');
const harmonicBtn = document.querySelector('#harmonic');
const resetBtn = document.querySelector('#reset');

const params = new URLSearchParams(location.search);
const fixed = params.has('fixed');

// Desert world extents (meters):
//   Meso FVM basin: [-28, +28]^2, Radial logarithmic terrain mesh: 0 .. 16,146 m (16+ km radius)
const HALF_X = 28.0;
const HALF_Z = 28.0;
const REGIONAL_SCALE = 1800.0;
const FIELD_RES = 160;
const CHLADNI_RES = 256;
const MESH_RES = 320;
const GRAIN_COUNT = 49152;
const SPRAY_COUNT = 2400;
const MSAA_SAMPLES = 4;

// Iconic 2D Chladni plate standing-wave eigenmodes
const HARMONICS = [
  { m: 2, n: 3, sign: 1 },
  { m: 3, n: 5, sign: -1 },
  { m: 4, n: 7, sign: 1 },
  { m: 5, n: 8, sign: -1 },
];

// Perpetual living cycle (seconds):
//   0.0 -  6.5s : Act 1 — Close-up golden dune collapse + 20k individual sand grains
//   6.5 - 10.0s : Act 2 — Smooth fly-up / zoom-out + seismic earthquake shockwave
//  10.0 - 16.5s : Act 3a — Aerial Chladni Plate resonant dunes (mode 2,3)
//  16.5 - 23.0s : Act 3b — Live harmonic shift (mode 3,5) reforming dunes
//  23.0 - 26.0s : Smooth descent back to close-up hero ridge
const CYCLE_LEN = 26.0;
const AVALANCHE_DUR = 5.4;
const HEAL_DUR = 1.6;

let stopped = false;

function fail(error) {
  stopped = true;
  outputEl.textContent = error?.message || String(error);
  outputEl.hidden = false;
  console.error(error);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function smootherstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

// Analytic ridge helper (matches scene.wgsl for click raycasting)
function ridgeX(z) {
  return -0.22 * z + 1.45 * Math.sin(0.19 * z + 0.15) + 0.35 * Math.sin(0.41 * z - 0.5);
}

function ridgeDxDz(z) {
  return -0.22 + 1.45 * 0.19 * Math.cos(0.19 * z + 0.15) + 0.35 * 0.41 * Math.cos(0.41 * z - 0.5);
}

function crestHeight(z) {
  return 6.0 - 0.08 * z + 0.72 * Math.cos(0.14 * z + 0.6) + 0.22 * Math.sin(0.32 * z);
}

function baseDuneHeight(x, z) {
  const rx = ridgeX(z);
  const dx = x - rx;
  const sl = ridgeDxDz(z);
  const d = dx / Math.sqrt(1 + sl * sl);
  const h0 = crestHeight(z);
  const sp = 0.5 * (d + Math.sqrt(d * d + 0.0014));
  const sn = 0.5 * (-d + Math.sqrt(d * d + 0.0014));
  const lee = 0.662 * sp - (0.0155 * sp * sp) / (1 + 0.065 * sp);
  const wind = 0.265 * sn + (0.011 * sn * sn) / (1 + 0.045 * sn);
  const ad = Math.abs(d);
  const sm = smoothstep(2, 10, ad);
  const wave = 0.14 * Math.sin(x * 0.27 + z * 0.19) * sm;
  return Math.max(h0 - lee - wind + wave, -2.5);
}

// Column-major 4x4 perspective * lookAt matrix for WebGPU clip space (z in [0, w])
function mat4ViewProj(eye, target, up, fovY, aspect, near, far) {
  const fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const fwd = [fx / fl, fy / fl, fz / fl];

  let rx = fwd[1] * up[2] - fwd[2] * up[1];
  let ry = fwd[2] * up[0] - fwd[0] * up[2];
  let rz = fwd[0] * up[1] - fwd[1] * up[0];
  const rl = Math.hypot(rx, ry, rz) || 1;
  const right = [rx / rl, ry / rl, rz / rl];

  const ux = right[1] * fwd[2] - right[2] * fwd[1];
  const uy = right[2] * fwd[0] - right[0] * fwd[2];
  const uz = right[0] * fwd[1] - right[1] * fwd[0];
  const camUp = [ux, uy, uz];

  const f = 1 / Math.tan(fovY * 0.5);
  const fn = far / (far - near);

  const tx = -(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2]);
  const ty = -(camUp[0] * eye[0] + camUp[1] * eye[1] + camUp[2] * eye[2]);
  const tz = -(fwd[0] * eye[0] + fwd[1] * eye[1] + fwd[2] * eye[2]);

  const a = f / aspect;
  const d = -near * fn;

  const m = new Float32Array([
    right[0] * a, camUp[0] * f, fwd[0] * fn, fwd[0],
    right[1] * a, camUp[1] * f, fwd[1] * fn, fwd[1],
    right[2] * a, camUp[2] * f, fwd[2] * fn, fwd[2],
    tx * a,       ty * f,       tz * fn + d, tz,
  ]);
  return { m, right, up: camUp, fwd };
}

function buildGridMesh(res) {
  const verts = new Float32Array(res * res * 2);
  let vi = 0;
  for (let j = 0; j < res; j++) {
    const v = j / (res - 1);
    for (let i = 0; i < res; i++) {
      verts[vi++] = i / (res - 1);
      verts[vi++] = v;
    }
  }
  const indices = new Uint32Array((res - 1) * (res - 1) * 6);
  let ii = 0;
  for (let j = 0; j < res - 1; j++) {
    for (let i = 0; i < res - 1; i++) {
      const a = j * res + i;
      const b = a + 1;
      const c = a + res;
      const d = c + 1;
      indices[ii++] = a; indices[ii++] = c; indices[ii++] = b;
      indices[ii++] = b; indices[ii++] = c; indices[ii++] = d;
    }
  }
  return { verts, indices };
}

async function loadNeuralWeights() {
  const [binResp, metaResp, duneWgslResp, sceneWgslResp] = await Promise.all([
    fetch('dune.int8.bin'),
    fetch('dune.json'),
    fetch('dune.wgsl'),
    fetch('scene.wgsl'),
  ]);
  if (!binResp.ok || !metaResp.ok || !duneWgslResp.ok || !sceneWgslResp.ok) {
    throw Error('Failed to load neural dune assets');
  }
  const [binBuf, meta, duneWgsl, sceneWgsl] = await Promise.all([
    binResp.arrayBuffer(),
    metaResp.json(),
    duneWgslResp.text(),
    sceneWgslResp.text(),
  ]);

  const raw = new Int8Array(binBuf);
  if (raw.byteLength !== meta.bytes || raw.byteLength > 2400) {
    throw Error(`Unexpected dune.int8.bin size: ${raw.byteLength} B`);
  }

  const unpacked = new Float32Array(2400);
  let offset = 0;
  for (let k = 0; k < meta.counts.length; k++) {
    const scale = meta.scales[k];
    const count = meta.counts[k];
    for (let i = 0; i < count; i++) {
      unpacked[offset + i] = raw[offset + i] * scale;
    }
    offset += count;
  }

  return { unpacked, meta, code: duneWgsl + '\n' + sceneWgsl };
}

async function start() {
  if (!navigator.gpu) {
    throw Error('WebGPU required');
  }

  const [{ device, format, context }, assets] = await Promise.all([
    openCanvas(canvas, fail, { powerPreference: 'high-performance' }),
    loadNeuralWeights(),
  ]);

  const module = device.createShaderModule({ code: assets.code, label: 'dune-chladni' });
  const info = await module.getCompilationInfo();
  const errs = info.messages.filter(m => m.type === 'error');
  if (errs.length) {
    throw Error(errs.map(e => `${e.lineNum}:${e.linePos} ${e.message}`).join('\n'));
  }

  const U = GPUBufferUsage;
  const weightBuf = device.createBuffer({
    size: assets.unpacked.byteLength,
    usage: U.UNIFORM | U.COPY_DST,
  });
  device.queue.writeBuffer(weightBuf, 0, assets.unpacked);

  // Uniform Params buffer: 68 floats = 272 bytes
  const uniformBuf = device.createBuffer({
    size: 272,
    usage: U.UNIFORM | U.COPY_DST,
  });

  // 49,152 individual GPU sand grains (32 bytes each = 1.57 MB)
  const grainBuf = device.createBuffer({
    size: GRAIN_COUNT * 32,
    usage: U.STORAGE,
  });

  const { verts, indices } = buildGridMesh(MESH_RES);
  const vertBuf = device.createBuffer({ size: verts.byteLength, usage: U.VERTEX | U.COPY_DST });
  device.queue.writeBuffer(vertBuf, 0, verts);
  const idxBuf = device.createBuffer({ size: indices.byteLength, usage: U.INDEX | U.COPY_DST });
  device.queue.writeBuffer(idxBuf, 0, indices);

  const fieldTex = device.createTexture({
    size: [FIELD_RES, FIELD_RES],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const fieldView = fieldTex.createView();

  // Ping-pong 256x256 Chladni sand heightfield textures
  const chladniTex = [0, 1].map(() => device.createTexture({
    size: [CHLADNI_RES, CHLADNI_RES],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  }));
  const chladniView = chladniTex.map(t => t.createView());

  const fieldSampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });

  const alphaBlend = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  };

  const [
    fieldPipe,
    chladniPipe,
    grainsCompPipe,
    skyPipe,
    dunePipe,
    grainsRenderPipe,
    sprayPipe,
  ] = await Promise.all([
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'update_field' },
    }),
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'step_chladni' },
    }),
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'step_grains' },
    }),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'sky_vs' },
      fragment: { module, entryPoint: 'sky_fs', targets: [{ format }] },
      multisample: { count: MSAA_SAMPLES },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
    }),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'dune_vs',
        buffers: [{
          arrayStride: 8,
          attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
        }],
      },
      fragment: { module, entryPoint: 'dune_fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      multisample: { count: MSAA_SAMPLES },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    }),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'grains_vs' },
      fragment: {
        module,
        entryPoint: 'grains_fs',
        targets: [{ format, blend: alphaBlend }],
      },
      primitive: { topology: 'triangle-list' },
      multisample: { count: MSAA_SAMPLES },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    }),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'spray_vs' },
      fragment: {
        module,
        entryPoint: 'spray_fs',
        targets: [{ format, blend: alphaBlend }],
      },
      primitive: { topology: 'triangle-list' },
      multisample: { count: MSAA_SAMPLES },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    }),
  ]);

  const fieldBG = device.createBindGroup({
    layout: fieldPipe.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: weightBuf } },
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 2, resource: fieldView },
    ],
  });

  const skyBG = device.createBindGroup({
    layout: skyPipe.getBindGroupLayout(0),
    entries: [{ binding: 1, resource: { buffer: uniformBuf } }],
  });

  // Pre-build ping-pong bind groups for readIdx = 0 and readIdx = 1 (zero per-frame allocations)
  const chladniBG = [0, 1].map(r => device.createBindGroup({
    layout: chladniPipe.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 5, resource: chladniView[r] },
      { binding: 6, resource: chladniView[1 - r] },
    ],
  }));

  const grainsCompBG = [0, 1].map(r => device.createBindGroup({
    layout: grainsCompPipe.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 3, resource: fieldView },
      { binding: 4, resource: fieldSampler },
      { binding: 5, resource: chladniView[r] },
      { binding: 7, resource: { buffer: grainBuf } },
    ],
  }));

  const duneBG = [0, 1].map(r => device.createBindGroup({
    layout: dunePipe.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 3, resource: fieldView },
      { binding: 4, resource: fieldSampler },
      { binding: 5, resource: chladniView[r] },
    ],
  }));

  const grainsRenderBG = [0, 1].map(r => device.createBindGroup({
    layout: grainsRenderPipe.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 3, resource: fieldView },
      { binding: 4, resource: fieldSampler },
      { binding: 5, resource: chladniView[r] },
      { binding: 8, resource: { buffer: grainBuf } },
    ],
  }));

  const sprayBG = [0, 1].map(r => device.createBindGroup({
    layout: sprayPipe.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 3, resource: fieldView },
      { binding: 4, resource: fieldSampler },
      { binding: 5, resource: chladniView[r] },
    ],
  }));

  // Camera presets:
  //   closeCam : intimate ~14m close-up over the razor-crested Sahara hero dune
  //   aerialCam: sweeping ~950m altitude oblique vista over 12+ km of Chladni megadunes
  const closeCam = { yaw: 0.06, pitch: 0.21, dist: 14.0, focus: [0.6, 5.2, 0.2] };
  const aerialCam = { yaw: 0.48, pitch: 0.32, dist: 3450.0, focus: [0.0, -10.0, 0.0] };

  let cam = { yaw: closeCam.yaw, pitch: closeCam.pitch, dist: closeCam.dist, focus: [...closeCam.focus] };
  let userOffset = { yaw: 0, pitch: 0, distScale: 1.0 };

  // Interactive & Choreography State
  let simTime = 0;
  let lastSimTime = -1;
  let lastWall = performance.now();
  let lastVP = null;
  let readIdx = 0;
  let simInitialized = false;

  // manualMode: 'auto' | 'closeup' | 'quake'
  let manualMode = 'auto';
  let manualQuakeStart = -100;
  let harmonicIdx = 0;
  let prevHarmonicIdx = 0;
  let modeShockTime = -100;
  let prevAutoHarmonic = 0;

  const manualSteps = [];
  let stepCycleIndex = 0;
  const presetZ = [3.6, 0.8, 5.8, -1.8];

  function updateQuakeButton(active) {
    quakeBtn?.setAttribute('aria-pressed', String(active));
  }

  function triggerStep(zCenter, strength = 0.95) {
    const zClamped = clamp(zCenter, -10.5, 10.5);
    manualSteps.unshift({ z: zClamped, t0: simTime, strength });
    if (manualSteps.length > 3) manualSteps.pop();
  }

  stepBtn?.addEventListener('click', () => {
    manualMode = 'closeup';
    updateQuakeButton(false);
    const z = presetZ[stepCycleIndex++ % presetZ.length];
    triggerStep(z, 0.96);
  });

  quakeBtn?.addEventListener('click', () => {
    if (manualMode === 'quake') {
      manualMode = 'closeup';
      updateQuakeButton(false);
    } else {
      manualMode = 'quake';
      manualQuakeStart = simTime;
      modeShockTime = simTime;
      updateQuakeButton(true);
    }
  });

  harmonicBtn?.addEventListener('click', () => {
    prevHarmonicIdx = harmonicIdx;
    harmonicIdx = (harmonicIdx + 1) % HARMONICS.length;
    modeShockTime = simTime;
    if (manualMode !== 'quake') {
      manualMode = 'quake';
      manualQuakeStart = simTime;
      updateQuakeButton(true);
    }
  });

  resetBtn?.addEventListener('click', () => {
    manualMode = 'auto';
    harmonicIdx = 0;
    prevHarmonicIdx = 0;
    userOffset = { yaw: 0, pitch: 0, distScale: 1.0 };
    manualSteps.length = 0;
    simTime = 0;
    lastSimTime = -1;
    simInitialized = false;
    updateQuakeButton(false);
  });

  // Pointer orbit + click-to-step on close-up dune ridge
  let dragging = false;
  let moved = false;
  let downX = 0, downY = 0;
  let lastX = 0, lastY = 0;

  canvas.addEventListener('pointerdown', e => {
    dragging = true;
    moved = false;
    downX = lastX = e.clientX;
    downY = lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) moved = true;
    userOffset.yaw -= dx * 0.0048;
    userOffset.pitch = clamp(userOffset.pitch + dy * 0.0040, -0.55, 0.85);
  });

  canvas.addEventListener('pointerup', e => {
    if (!dragging) return;
    dragging = false;
    if (!moved && lastVP && manualMode !== 'quake') {
      const rect = canvas.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = 1 - ((e.clientY - rect.top) / rect.height) * 2;
      const { eye, right, up, fwd, tanHalfY, aspect } = lastVP;
      const rx = fwd[0] + right[0] * ndcX * tanHalfY * aspect + up[0] * ndcY * tanHalfY;
      const ry = fwd[1] + right[1] * ndcX * tanHalfY * aspect + up[1] * ndcY * tanHalfY;
      const rz = fwd[2] + right[2] * ndcX * tanHalfY * aspect + up[2] * ndcY * tanHalfY;
      const rl = Math.hypot(rx, ry, rz) || 1;
      const dir = [rx / rl, ry / rl, rz / rl];

      let hitZ = null;
      for (let dist = 1.0; dist < 44.0; dist += 0.25) {
        const px = eye[0] + dir[0] * dist;
        const py = eye[1] + dir[1] * dist;
        const pz = eye[2] + dir[2] * dist;
        if (Math.abs(px) <= HALF_X && Math.abs(pz) <= HALF_Z) {
          if (py <= baseDuneHeight(px, pz) + 0.15) {
            hitZ = pz;
            break;
          }
        }
      }
      triggerStep(hitZ !== null ? hitZ : 2.0, 0.96);
    }
  });

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    userOffset.distScale = clamp(userOffset.distScale * Math.exp(e.deltaY * 0.0012), 0.45, 2.35);
  }, { passive: false });

  // Render target resources
  let msaaColor = null;
  let depthTex = null;
  let curW = 0, curH = 0;

  function ensureSize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxDim = 1920;
    const scale = Math.min(dpr, maxDim / Math.max(1, innerWidth), maxDim / Math.max(1, innerHeight));
    const w = Math.max(1, Math.round(innerWidth * scale));
    const h = Math.max(1, Math.round(innerHeight * scale));
    if (w !== curW || h !== curH || !msaaColor || !depthTex) {
      curW = w;
      curH = h;
      canvas.width = w;
      canvas.height = h;
      msaaColor?.destroy();
      depthTex?.destroy();
      msaaColor = device.createTexture({
        size: [w, h],
        format,
        sampleCount: MSAA_SAMPLES,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      depthTex = device.createTexture({
        size: [w, h],
        format: 'depth24plus',
        sampleCount: MSAA_SAMPLES,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
    return { w, h, dpr: scale };
  }

  // Evaluate choreography state at time t (handles both ?fixed 0..5.0s cinema and 26s living loop)
  function evalChoreography(t) {
    let fly = 0;
    let quakeAmp = 0;
    let shockRadius = -10;
    let regShockRadius = 0;
    let shockAmp = 0;
    let modeShock = 0;
    let tremor = 0;
    let hIdx = harmonicIdx;
    let prevHIdx = prevHarmonicIdx;
    let modeBlend = 1.0;
    let orbitYaw = 0;

    if (fixed) {
      // Deterministic 5.0s cinema arc:
      // 0.00 - 1.35s: Close-up individual sand grains & 2,400 B INT8 neural avalanche collapse
      // 1.35 - 3.35s: Smooth logarithmic fly-up (14m -> 3,350m) + kilometer seismic shockwave
      // 3.35 - 5.00s: Grand multi-kilometer Sahara vista of resonant Chladni megadunes
      fly = quinticSmoothstep(1.35, 3.35, t);
      quakeAmp = smoothstep(1.30, 2.45, t);
      if (t >= 1.30 && t <= 3.40) {
        const qt = (t - 1.30) / 2.10;
        shockRadius = qt * 34.0;
        regShockRadius = qt * 5200.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * 0.22;
      }
      if (manualMode === 'closeup') {
        fly = 0;
        quakeAmp = 0;
        shockAmp = 0;
        tremor = 0;
      } else if (manualMode === 'quake') {
        fly = 1;
        quakeAmp = 1;
      }
      orbitYaw = quinticSmoothstep(3.2, 5.0, t) * 0.22;
      hIdx = harmonicIdx;
      prevHIdx = harmonicIdx;
    } else if (manualMode === 'closeup') {
      fly = 0;
      quakeAmp = 0;
      hIdx = harmonicIdx;
      prevHIdx = harmonicIdx;
    } else if (manualMode === 'quake') {
      const qAge = Math.max(0, t - manualQuakeStart);
      fly = quinticSmoothstep(0.0, 2.2, qAge);
      quakeAmp = smoothstep(0.0, 1.0, qAge);
      if (qAge < 2.6) {
        const qt = qAge / 2.6;
        shockRadius = qt * 36.0;
        regShockRadius = qt * 5600.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * 0.22;
      }
      const mAge = Math.max(0, t - modeShockTime);
      modeBlend = quinticSmoothstep(0.0, 1.35, mAge);
      if (mAge < 1.8) {
        const mt = mAge / 1.8;
        modeShock = 1.0 - mt;
        regShockRadius = Math.max(regShockRadius, mt * 5800.0);
        shockAmp = Math.max(shockAmp, Math.sin(mt * Math.PI) * 0.85);
        tremor = Math.max(tremor, modeShock * 0.16);
      }
      orbitYaw = t * 0.055;
      hIdx = harmonicIdx;
      prevHIdx = prevHarmonicIdx;
    } else {
      // Perpetual living loop (26s)
      const cyc = ((t % CYCLE_LEN) + CYCLE_LEN) % CYCLE_LEN;
      const flyUp = quinticSmoothstep(6.0, 10.5, cyc);
      const flyDown = 1.0 - quinticSmoothstep(22.8, 25.8, cyc);
      fly = flyUp * flyDown;

      const qUp = smoothstep(5.9, 8.0, cyc);
      const qDown = 1.0 - smoothstep(22.6, 24.4, cyc);
      quakeAmp = qUp * qDown;

      if (cyc >= 5.9 && cyc <= 9.8) {
        const qt = (cyc - 5.9) / 3.9;
        shockRadius = qt * 36.0;
        regShockRadius = qt * 5800.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * 0.22;
      }

      // Live harmonic shift at cyc = 16.5s transforming the entire 12+ km Sahara floor!
      const autoH = cyc >= 16.5 && cyc < 23.8 ? 1 : 0;
      if (autoH !== prevAutoHarmonic) {
        prevAutoHarmonic = autoH;
        modeShockTime = t;
      }
      if (cyc >= 16.5 && cyc <= 18.6) {
        const mt = (cyc - 16.5) / 2.1;
        modeBlend = quinticSmoothstep(0.0, 0.72, mt);
        modeShock = 1.0 - mt;
        shockRadius = mt * 34.0;
        regShockRadius = mt * 6000.0;
        shockAmp = Math.max(shockAmp, Math.sin(mt * Math.PI) * 0.85);
        tremor = Math.max(tremor, (1.0 - mt) * 0.18);
      }

      orbitYaw = smoothstep(10.0, 23.0, cyc) * 0.48;
      hIdx = (harmonicIdx + autoH) % HARMONICS.length;
      prevHIdx = (harmonicIdx + (autoH ? 0 : 1)) % HARMONICS.length;
      updateQuakeButton(quakeAmp > 0.35);
    }

    return { fly, quakeAmp, shockRadius, regShockRadius, shockAmp, modeShock, tremor, hIdx, prevHIdx, modeBlend, orbitYaw };
  }

  function computeActiveSteps(t) {
    const out = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    let slot = 0;

    if (fixed) {
      // Active dramatic avalanche right from the start of Act 1 in ?fixed mode!
      const tau = clamp(0.18 + t * 0.42, 0.0, 1.0);
      const heal = t > 2.2 ? Math.max(0, 1.0 - (t - 2.2) / 0.8) : 1.0;
      out[slot++] = [3.6, tau, 0.96, heal];
    } else {
      const cyc = ((t % CYCLE_LEN) + CYCLE_LEN) % CYCLE_LEN;
      const age = cyc - 0.8;
      if (age > 0 && age < AVALANCHE_DUR + HEAL_DUR) {
        const tau = Math.min(age / AVALANCHE_DUR, 1.0);
        const heal = age > AVALANCHE_DUR ? Math.max(0, 1.0 - (age - AVALANCHE_DUR) / HEAL_DUR) : 1.0;
        out[slot++] = [3.6, tau, 0.95, heal];
      }
    }

    for (let i = 0; i < manualSteps.length && slot < 3; i++) {
      const ms = manualSteps[i];
      const mAge = t - ms.t0;
      if (mAge >= 0 && mAge < AVALANCHE_DUR + HEAL_DUR) {
        const tau = Math.min(mAge / AVALANCHE_DUR, 1.0);
        const heal = mAge > AVALANCHE_DUR ? Math.max(0, 1.0 - (mAge - AVALANCHE_DUR) / HEAL_DUR) : 1.0;
        out[slot++] = [ms.z, tau, ms.strength, heal];
      }
    }
    return out;
  }

  const uData = new Float32Array(68); // 272 bytes

  function writeUniforms(t, dtSim, w, h, dpr, choreo, vp, eye, tanHalfY, aspect, steps, resetFlag) {
    // Low golden-hour Sahara sun raking across the dune & kilometer Chladni nodal ridges
    const sunRaw = [-0.92, 0.22, -0.30];
    const sunLen = Math.hypot(sunRaw[0], sunRaw[1], sunRaw[2]);
    const sun = [sunRaw[0] / sunLen, sunRaw[1] / sunLen, sunRaw[2] / sunLen];

    const hm = HARMONICS[choreo.hIdx];
    const hmPrev = HARMONICS[choreo.prevHIdx ?? choreo.hIdx];

    uData.set([eye[0], eye[1], eye[2], t], 0);
    uData.set([vp.right[0], vp.right[1], vp.right[2], tanHalfY * aspect], 4);
    uData.set([vp.up[0], vp.up[1], vp.up[2], tanHalfY], 8);
    uData.set([vp.fwd[0], vp.fwd[1], vp.fwd[2], aspect], 12);
    uData.set([sun[0], sun[1], sun[2], t * 1.15], 16);
    uData.set(vp.m, 20);
    uData.set(steps[0], 36);
    uData.set(steps[1], 40);
    uData.set(steps[2], 44);
    uData.set([HALF_X, HALF_Z, dpr, dtSim], 48);
    uData.set([hm.m, hm.n, hm.sign, choreo.quakeAmp], 52);
    uData.set([choreo.shockRadius, choreo.shockAmp, choreo.modeShock, resetFlag ? 1.0 : 0.0], 56);
    uData.set([choreo.fly, Math.max(0, eye[1]), REGIONAL_SCALE, choreo.modeBlend], 60);
    uData.set([hmPrev.m, hmPrev.n, hmPrev.sign, choreo.regShockRadius], 64);

    device.queue.writeBuffer(uniformBuf, 0, uData);
  }

  function encodeSimStep(enc, includeFieldUpdate, chladniSubsteps) {
    if (includeFieldUpdate) {
      const fpass = enc.beginComputePass();
      fpass.setPipeline(fieldPipe);
      fpass.setBindGroup(0, fieldBG);
      fpass.dispatchWorkgroups(Math.ceil(FIELD_RES / 8), Math.ceil(FIELD_RES / 8), 1);
      fpass.end();
    }

    for (let s = 0; s < chladniSubsteps; s++) {
      const cpass = enc.beginComputePass();
      cpass.setPipeline(chladniPipe);
      cpass.setBindGroup(0, chladniBG[readIdx]);
      cpass.dispatchWorkgroups(Math.ceil(CHLADNI_RES / 8), Math.ceil(CHLADNI_RES / 8), 1);
      cpass.end();
      readIdx = 1 - readIdx;
    }

    const gpass = enc.beginComputePass();
    gpass.setPipeline(grainsCompPipe);
    gpass.setBindGroup(0, grainsCompBG[readIdx]);
    gpass.dispatchWorkgroups(Math.ceil(GRAIN_COUNT / 64), 1, 1);
    gpass.end();
  }

  function computeCamera(t, choreo, snap) {
    const goalYaw = mix(closeCam.yaw, aerialCam.yaw + choreo.orbitYaw, choreo.fly) + userOffset.yaw;
    const goalPitch = clamp(
      mix(closeCam.pitch, aerialCam.pitch, choreo.fly) + userOffset.pitch,
      0.08,
      1.35,
    );
    // Logarithmic distance interpolation for silky constant-apparent-speed zoom from 14m to 3,350m!
    const logDist = mix(Math.log(closeCam.dist), Math.log(aerialCam.dist), choreo.fly);
    const goalDist = clamp(
      Math.exp(logDist) * userOffset.distScale,
      8.5,
      7800.0,
    );
    const goalFocus = [
      mix(closeCam.focus[0], aerialCam.focus[0], choreo.fly),
      mix(closeCam.focus[1], aerialCam.focus[1], choreo.fly),
      mix(closeCam.focus[2], aerialCam.focus[2], choreo.fly),
    ];

    const alpha = snap ? 1.0 : 0.14;
    cam.yaw += (goalYaw - cam.yaw) * alpha;
    cam.pitch += (goalPitch - cam.pitch) * alpha;
    cam.dist = Math.exp(Math.log(Math.max(cam.dist, 1.0)) + (Math.log(goalDist) - Math.log(Math.max(cam.dist, 1.0))) * alpha);
    cam.focus[0] += (goalFocus[0] - cam.focus[0]) * alpha;
    cam.focus[1] += (goalFocus[1] - cam.focus[1]) * alpha;
    cam.focus[2] += (goalFocus[2] - cam.focus[2]) * alpha;

    const driftYaw = fixed ? 0 : 0.026 * Math.sin(t * 0.22);
    const driftPitch = fixed ? 0 : 0.010 * Math.sin(t * 0.17 + 0.8);

    // Subtle seismic camera tremor scaled smoothly with altitude
    const shakeScale = mix(1.0, 4.5, choreo.fly);
    const shakeX = choreo.tremor * shakeScale * (Math.sin(t * 47.0) * 0.65 + Math.cos(t * 83.0) * 0.35);
    const shakeY = choreo.tremor * shakeScale * (Math.cos(t * 53.0) * 0.55 + Math.sin(t * 91.0) * 0.45);

    const yaw = cam.yaw + driftYaw;
    const pitch = cam.pitch + driftPitch;
    const focus = [cam.focus[0] + shakeX * 0.4, cam.focus[1] + shakeY * 0.3, cam.focus[2]];
    const eye = [
      focus[0] + cam.dist * Math.sin(yaw) * Math.cos(pitch) + shakeX,
      focus[1] + cam.dist * Math.sin(pitch) + shakeY,
      focus[2] + cam.dist * Math.cos(yaw) * Math.cos(pitch),
    ];
    return { eye, focus };
  }

  function renderFrame(t, explicitDt = null, snapCam = false) {
    if (stopped) return;
    const { w, h, dpr } = ensureSize();
    const aspect = w / h;

    // Initialize or rewind simulation if needed
    if (!simInitialized || (fixed && t < lastSimTime - 0.001)) {
      simInitialized = true;
      lastSimTime = 0;
      const initChoreo = evalChoreography(0);
      const initFovY = mix(0.72, 0.80, initChoreo.fly);
      const initTanHalfY = Math.tan(initFovY * 0.5);
      const initCam = computeCamera(0, initChoreo, true);
      const initNear = Math.max(0.2, initCam.eye[1] * 0.004);
      const initVP = mat4ViewProj(initCam.eye, initCam.focus, [0, 1, 0], initFovY, aspect, initNear, 24000.0);
      writeUniforms(0, 1 / 60, w, h, dpr, initChoreo, initVP, initCam.eye, initTanHalfY, aspect, computeActiveSteps(0), true);
      const initEnc = device.createCommandEncoder();
      encodeSimStep(initEnc, true, 1);
      device.queue.submit([initEnc.finish()]);
    }

    // If jumping forward in ?fixed mode (e.g. direct seek to t=4.4s), run bounded substeps so PDE + grains converge cleanly
    const deltaT = explicitDt !== null ? explicitDt : Math.max(0, t - lastSimTime);
    if (fixed && deltaT > 0.045) {
      const nSteps = Math.min(80, Math.max(1, Math.round(deltaT * 45)));
      const stepDt = deltaT / nSteps;
      for (let s = 1; s < nSteps; s++) {
        const ts = lastSimTime + stepDt * s;
        const ch = evalChoreography(ts);
        if (ch.fly > 0.85) continue;
        const fovS = mix(0.72, 0.80, ch.fly);
        const tanS = Math.tan(fovS * 0.5);
        const cPos = computeCamera(ts, ch, true);
        const nearS = Math.max(0.2, cPos.eye[1] * 0.004);
        const vpS = mat4ViewProj(cPos.eye, cPos.focus, [0, 1, 0], fovS, aspect, nearS, 24000.0);
        writeUniforms(ts, Math.min(stepDt, 1 / 45), w, h, dpr, ch, vpS, cPos.eye, tanS, aspect, computeActiveSteps(ts), false);
        const subEnc = device.createCommandEncoder();
        encodeSimStep(subEnc, false, 2);
        device.queue.submit([subEnc.finish()]);
      }
    }

    const dtSim = clamp(deltaT > 0 ? deltaT : 1 / 60, 0.002, 0.033);
    lastSimTime = t;

    const choreo = evalChoreography(t);
    const fovY = mix(0.72, 0.80, choreo.fly);
    const tanHalfY = Math.tan(fovY * 0.5);
    const { eye, focus } = computeCamera(t, choreo, snapCam || fixed);
    const nearPlane = Math.max(0.2, eye[1] * 0.004);
    const vp = mat4ViewProj(eye, focus, [0, 1, 0], fovY, aspect, nearPlane, 24000.0);
    lastVP = { eye, right: vp.right, up: vp.up, fwd: vp.fwd, tanHalfY, aspect };

    const steps = computeActiveSteps(t);
    writeUniforms(t, dtSim, w, h, dpr, choreo, vp, eye, tanHalfY, aspect, steps, false);

    const enc = device.createCommandEncoder();

    // 1. Neural Avalanche Field + 2x Chladni FVM Substeps + 49,152 Sand Grains Physics (skipped at high km altitude)
    if (choreo.fly <= 0.85) {
      encodeSimStep(enc, true, 2);
    }

    // 2. Render Golden-Hour Sky + Multi-Kilometer Chladni Sahara + Close-Up Grains & Spray
    const view = context.getCurrentTexture().createView();
    const rpass = enc.beginRenderPass({
      colorAttachments: [{
        view: msaaColor.createView(),
        resolveTarget: view,
        loadOp: 'clear',
        storeOp: 'discard',
        clearValue: { r: 0.08, g: 0.07, b: 0.12, a: 1 },
      }],
      depthStencilAttachment: {
        view: depthTex.createView(),
        depthClearValue: 1.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });

    rpass.setPipeline(skyPipe);
    rpass.setBindGroup(0, skyBG);
    rpass.draw(3);

    rpass.setPipeline(dunePipe);
    rpass.setBindGroup(0, duneBG[readIdx]);
    rpass.setVertexBuffer(0, vertBuf);
    rpass.setIndexBuffer(idxBuf, 'uint32');
    rpass.drawIndexed(indices.length);

    if (choreo.fly < 0.72) {
      rpass.setPipeline(grainsRenderPipe);
      rpass.setBindGroup(0, grainsRenderBG[readIdx]);
      rpass.draw(6, GRAIN_COUNT);

      rpass.setPipeline(sprayPipe);
      rpass.setBindGroup(0, sprayBG[readIdx]);
      rpass.draw(6, SPRAY_COUNT);
    }

    rpass.end();
    device.queue.submit([enc.finish()]);
  }

  // Deterministic cinema & verification hooks
  window.duneFrame = (t) => {
    simTime = t;
    renderFrame(t, null, true);
  };
  window.duneSync = () => device.queue.onSubmittedWorkDone();
  window.duneTriggerStep = (z = 3.6) => triggerStep(z, 0.96);
  window.duneSetQuake = (active, hIdx = harmonicIdx) => {
    prevHarmonicIdx = harmonicIdx;
    harmonicIdx = ((hIdx % HARMONICS.length) + HARMONICS.length) % HARMONICS.length;
    manualMode = active ? 'quake' : 'closeup';
    manualQuakeStart = simTime - (active ? 3.5 : 0);
    modeShockTime = simTime - 2.0;
    updateQuakeButton(active);
  };
  window.duneSetHarmonic = (hIdx) => {
    prevHarmonicIdx = harmonicIdx;
    harmonicIdx = ((hIdx % HARMONICS.length) + HARMONICS.length) % HARMONICS.length;
    modeShockTime = simTime;
  };
  window.duneMeta = assets.meta;
  window.duneReady = true;

  outputEl.hidden = true;
  document.querySelector('nav')?.removeAttribute('hidden');

  if (fixed) {
    renderFrame(0.8, 1 / 60, true);
    return;
  }

  function loop(now) {
    if (stopped) return;
    const dt = Math.min(0.05, Math.max(0, (now - lastWall) * 0.001));
    lastWall = now;
    if (!document.hidden) {
      simTime += dt;
      renderFrame(simTime, dt, false);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

start().catch(fail);
