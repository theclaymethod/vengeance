// Kerr Photon Ring + Lensed Volumetric Aurora (WebGPU + Relic Mode 2 INT8 Neural Field)
// Kerr-Schild metric, camera tetrad, Page-Thorne disk profile, and Planck LUT adapted from
// https://github.com/bcjordan/astro-sim (MIT License).

const WEIGHT_BYTES = 3848;
const LUT_X = 64;
const LUT_Y = 32;
const LUT_Z = 32;
const DISC_W = 512;
const DISC_H = 1024;
const HEAT_N = 512;
const BB_N = 256;

const query = new URLSearchParams(location.search);
const FIXED_MODE = query.has('fixed');

// ---------------------------------------------------------------------------
// Analytical Kerr formulas & Page-Thorne / Planck tables (G = c = M = 1)
// ---------------------------------------------------------------------------
function kerrHorizon(a) {
  return 1.0 + Math.sqrt(Math.max(1.0 - a * a, 0.0));
}

function kerrIsco(a) {
  if (Math.abs(a) >= 1.0) return a > 0 ? 1.0 : 9.0;
  const c1 = Math.cbrt(1.0 - a * a);
  const z1 = 1.0 + c1 * (Math.cbrt(1.0 + a) + Math.cbrt(1.0 - a));
  const z2 = Math.sqrt(3.0 * a * a + z1 * z1);
  const sign = a >= 0 ? 1.0 : -1.0;
  return 3.0 + z2 - sign * Math.sqrt(Math.max((3.0 - z1) * (3.0 + z1 + 2.0 * z2), 0.0));
}

function pageThorneHeatTable(a, rOut = 15.0, n = HEAT_N) {
  const rIn = kerrIsco(a);
  const x0 = Math.sqrt(rIn);
  const t = Math.acos(Math.max(-1.0, Math.min(1.0, a)));
  const x1 = 2.0 * Math.cos((t - Math.PI) / 3.0);
  const x2 = 2.0 * Math.cos((t + Math.PI) / 3.0);
  const x3 = -2.0 * Math.cos(t / 3.0);
  const roots = [
    [x1, x2, x3],
    [x2, x1, x3],
    [x3, x1, x2],
  ];
  const logSpan = Math.log(rOut / rIn);
  const flux = new Float64Array(n);
  let peak = 1e-30;
  for (let i = 0; i < n; i++) {
    const r = rIn * Math.exp((i / (n - 1)) * logSpan);
    if (r <= rIn) {
      flux[i] = 0.0;
      continue;
    }
    const x = Math.sqrt(r);
    let s = x - x0 - 1.5 * a * Math.log(Math.max(x / x0, 1e-12));
    for (const [p, q, w] of roots) {
      if (Math.abs(p) > 1e-9) {
        const num = Math.max(Math.abs(x - p), 1e-15);
        const den = Math.max(Math.abs(x0 - p), 1e-15);
        s -= (3.0 * (p - a) * (p - a) / (p * (p - q) * (p - w))) * Math.log(num / den);
      }
    }
    const denom = x * x * Math.max(x * x * x - 3.0 * x + 2.0 * a, 1e-12);
    const f = Math.max((1.5 / denom) * s / (4.0 * Math.PI * r), 0.0);
    flux[i] = f;
    if (f > peak) peak = f;
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Math.pow(flux[i] / peak, 0.25);
  }
  return out;
}

function planckTableVec4(richness = 1.85, n = BB_N) {
  const tMin = 1000.0;
  const tMax = 40000.0;
  const logSpan = Math.log(tMax / tMin);
  const lamNm = [];
  for (let l = 380; l <= 780; l += 5) lamNm.push(l);
  const gauss = (l, mu, s1, s2) => {
    const s = l < mu ? s1 : s2;
    const d = (l - mu) / s;
    return Math.exp(-0.5 * d * d);
  };
  const X = lamNm.map(l => 1.056 * gauss(l, 599.8, 37.9, 31.0) + 0.362 * gauss(l, 442.0, 16.0, 26.7) - 0.065 * gauss(l, 501.1, 20.4, 26.2));
  const Y = lamNm.map(l => 0.821 * gauss(l, 568.8, 46.9, 40.5) + 0.286 * gauss(l, 530.9, 16.3, 31.1));
  const Z = lamNm.map(l => 1.217 * gauss(l, 437.0, 11.8, 36.0) + 0.681 * gauss(l, 459.0, 26.0, 13.8));

  const out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const T = tMin * Math.exp((i / (n - 1)) * logSpan);
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < lamNm.length; k++) {
      const lm = lamNm[k] * 1e-9;
      const rad = (1.0 / Math.pow(lm, 5)) / Math.expm1(1.4388e-2 / (lm * T));
      cx += rad * X[k];
      cy += rad * Y[k];
      cz += rad * Z[k];
    }
    const r = Math.max(3.2406 * cx - 1.5372 * cy - 0.4986 * cz, 0.0);
    const g = Math.max(-0.9689 * cx + 1.8758 * cy + 0.0415 * cz, 0.0);
    const b = Math.max(0.0557 * cx - 0.2040 * cy + 1.0570 * cz, 0.0);
    const pk = Math.max(r, g, b, 1e-12);
    out[i * 4 + 0] = Math.pow(r / pk, richness);
    out[i * 4 + 1] = Math.pow(g / pk, richness);
    out[i * 4 + 2] = Math.pow(b / pk, richness);
    out[i * 4 + 3] = 1.0;
  }
  return out;
}

function kerrSchildMetric(x, s) {
  const q = x[0] * x[0] + x[1] * x[1] + x[2] * x[2] - s * s;
  const r = Math.sqrt(0.5 * (q + Math.sqrt(q * q + 4.0 * s * s * x[2] * x[2])));
  const f = (2.0 * r * r * r) / (r * r * r * r + s * s * x[2] * x[2]);
  const invA = 1.0 / (r * r + s * s);
  const l = [1.0, (r * x[0] + s * x[1]) * invA, (r * x[1] - s * x[0]) * invA, x[2] / r];
  const g = [
    [-1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      g[i][j] += f * l[i] * l[j];
    }
  }
  return g;
}

function mat4Vec4(M, v) {
  return [
    M[0][0] * v[0] + M[0][1] * v[1] + M[0][2] * v[2] + M[0][3] * v[3],
    M[1][0] * v[0] + M[1][1] * v[1] + M[1][2] * v[2] + M[1][3] * v[3],
    M[2][0] * v[0] + M[2][1] * v[1] + M[2][2] * v[2] + M[2][3] * v[3],
    M[3][0] * v[0] + M[3][1] * v[1] + M[3][2] * v[2] + M[3][3] * v[3],
  ];
}

function dot4(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}

function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1e-12;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cameraTetrad(pos, lookAt, a, rollRad = 0.0) {
  const g = kerrSchildMetric(pos, -a);
  const fwd = norm3([lookAt[0] - pos[0], lookAt[1] - pos[1], lookAt[2] - pos[2]]);
  let upRef = [0, 0, 1];
  if (Math.abs(fwd[2]) > 0.999) upRef = [0, 1, 0];
  let right = norm3(cross3(fwd, upRef));
  let up = cross3(right, fwd);
  const cr = Math.cos(rollRad);
  const sr = Math.sin(rollRad);
  const rRot = [cr * right[0] + sr * up[0], cr * right[1] + sr * up[1], cr * right[2] + sr * up[2]];
  const uRot = [cr * up[0] - sr * right[0], cr * up[1] - sr * right[1], cr * up[2] - sr * right[2]];
  right = rRot;
  up = uRot;

  const basis = [[1.0 / Math.sqrt(-g[0][0]), 0.0, 0.0, 0.0]];
  for (const v of [fwd, right, up]) {
    let w = [0.0, v[0], v[1], v[2]];
    for (let i = 0; i < basis.length; i++) {
      const sign = i > 0 ? 1.0 : -1.0;
      const gk = mat4Vec4(g, basis[i]);
      const proj = sign * dot4(w, gk);
      w = [w[0] - proj * basis[i][0], w[1] - proj * basis[i][1], w[2] - proj * basis[i][2], w[3] - proj * basis[i][3]];
    }
    const gw = mat4Vec4(g, w);
    const inv = 1.0 / Math.sqrt(Math.max(dot4(w, gw), 1e-12));
    basis.push([w[0] * inv, w[1] * inv, w[2] * inv, w[3] * inv]);
  }
  return {
    t: mat4Vec4(g, basis[0]),
    r: mat4Vec4(g, basis[2]),
    u: mat4Vec4(g, basis[3]),
    f: mat4Vec4(g, basis[1]),
  };
}

// ---------------------------------------------------------------------------
// Main Application
// ---------------------------------------------------------------------------
const canvas = document.querySelector('canvas');
const statusEl = document.querySelector('output');
const navEl = document.querySelector('nav');
const btnSpin = document.getElementById('spin');
const btnView = document.getElementById('view');

const state = {
  spin: 0.99,
  targetSpin: 0.99,
  rOut: 15.0,
  diskThickness: 0.024,
  opacity: 0.27,
  gain: 3.15,
  peakKelvin: 8400.0,
  clump: 4.2,
  time: 14.0,
  period: 120.0,
  farRadius: 140.0,
  rAsymp: 24.0,
  maxSteps: 84,
  auroraGain: 1.42,
  diskGain: 1.0,
  // Camera spherical coordinates
  distance: 35.5,
  targetDistance: 35.5,
  inclinationDeg: 81.0,
  targetInclinationDeg: 81.0,
  azimuthDeg: 14.0,
  targetAzimuthDeg: 14.0,
  rollDeg: -5.5,
  fovDeg: 42.0,
  lookAt: [0.0, 0.0, -0.2],
  exposure: 1.05,
  bloomStrength: 0.26,
  bloomThreshold: 0.90,
  viewMode: 'aurora', // 'aurora' | 'horizon'
};

if (query.has('spin')) {
  const s = Math.max(0.0, Math.min(0.998, parseFloat(query.get('spin')) || 0.99));
  state.spin = s;
  state.targetSpin = s;
}
if (query.get('view') === 'horizon') {
  state.viewMode = 'horizon';
  state.distance = 17.5;
  state.targetDistance = 17.5;
  state.inclinationDeg = 83.5;
  state.targetInclinationDeg = 83.5;
  state.azimuthDeg = -18.0;
  state.targetAzimuthDeg = -18.0;
  state.auroraGain = 1.25;
}

function showStatus(msg) {
  statusEl.textContent = msg;
  statusEl.hidden = false;
}

function hideStatus() {
  statusEl.hidden = true;
}

async function init() {
  if (!navigator.gpu) {
    showStatus('WebGPU required');
    return;
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    showStatus('WebGPU required');
    return;
  }
  const device = await adapter.requestDevice();
  device.lost.then(() => showStatus('WebGPU device lost — reload to recover.'));
  device.addEventListener('uncapturederror', (e) => {
    console.error('WebGPU uncapturederror:', e.error?.message || e.error);
  });

  const ctx = canvas.getContext('webgpu');
  if (!ctx) {
    showStatus('WebGPU required');
    return;
  }
  const canvasFormat = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format: canvasFormat, alphaMode: 'opaque' });

  // Fetch shaders and Relic Mode 2 INT8 neural weights in parallel
  const [neuralSrc, geoSrc, optSrc, weightsBuf] = await Promise.all([
    fetch('kerr_aurora.wgsl', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('kerr_aurora.wgsl'); return r.text(); }),
    fetch('kerr_geodesic.wgsl', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('kerr_geodesic.wgsl'); return r.text(); }),
    fetch('optics_hdr.wgsl', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('optics_hdr.wgsl'); return r.text(); }),
    fetch('kerr_aurora.int8.bin', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('kerr_aurora.int8.bin'); return r.arrayBuffer(); }),
  ]);

  const weightsU8 = new Uint8Array(weightsBuf);
  if (weightsU8.byteLength !== WEIGHT_BYTES) {
    throw new Error(`Expected ${WEIGHT_BYTES} B kerr_aurora.int8.bin, got ${weightsU8.byteLength}`);
  }
  // Exact Relic Mode 2 INT8 decode: offset-128, scale 1/160.0
  const weightsF32 = new Float32Array(WEIGHT_BYTES);
  for (let i = 0; i < WEIGHT_BYTES; i++) {
    weightsF32[i] = (weightsU8[i] - 128) / 160.0;
  }

  const neuralMod = device.createShaderModule({ code: neuralSrc, label: 'kerr_aurora_neural' });
  const geoMod = device.createShaderModule({ code: geoSrc, label: 'kerr_geodesic' });
  const optMod = device.createShaderModule({ code: optSrc, label: 'optics_hdr' });

  // Pipelines
  const lutPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: neuralMod, entryPoint: 'bake_neural_lut' },
  });
  const bakeDiscPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: geoMod, entryPoint: 'bake_disc' },
  });
  const tracePipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: geoMod, entryPoint: 'trace_base' },
  });
  const bloomExtractPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: optMod, entryPoint: 'bloom_extract' },
  });
  const bloomBlurPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: optMod, entryPoint: 'bloom_blur' },
  });
  const compositePipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: optMod, entryPoint: 'vs_fullscreen' },
    fragment: {
      module: optMod,
      entryPoint: 'fs_composite',
      targets: [{ format: canvasFormat }],
    },
    primitive: { topology: 'triangle-list' },
  });

  // Static / semi-static GPU resources
  const weightsGpu = device.createBuffer({
    size: weightsF32.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(weightsGpu, 0, weightsF32);

  const lutUniformBuf = device.createBuffer({
    size: 32,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const neuralLutTex = device.createTexture({
    size: [LUT_X, LUT_Y, LUT_Z],
    dimension: '3d',
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const neuralLutView = neuralLutTex.createView();

  const lutBindGroup = device.createBindGroup({
    layout: lutPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: lutUniformBuf } },
      { binding: 1, resource: { buffer: weightsGpu } },
      { binding: 2, resource: neuralLutView },
    ],
  });

  const geoUniformBuf = device.createBuffer({
    size: 192, // 12 * 16 B
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const heatBuf = device.createBuffer({
    size: HEAT_N * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });

  const bbData = planckTableVec4(1.85, BB_N);
  const bbBuf = device.createBuffer({
    size: bbData.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(bbBuf, 0, bbData);

  const discTex = device.createTexture({
    size: [DISC_W, DISC_H],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const discView = discTex.createView();

  const discSamp = device.createSampler({
    addressModeU: 'repeat',
    addressModeV: 'clamp-to-edge',
    magFilter: 'linear',
    minFilter: 'linear',
  });
  const lutSamp = device.createSampler({
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    addressModeW: 'repeat',
    magFilter: 'linear',
    minFilter: 'linear',
  });
  const bloomSamp = device.createSampler({
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    magFilter: 'linear',
    minFilter: 'linear',
  });

  const optUniformExtract = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const optUniformBlurH = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const optUniformBlurV = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const optUniformComp = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

  // Dynamic size-dependent buffers
  let width = 0;
  let height = 0;
  let traceW = 0;
  let traceH = 0;
  let bloomW = 0;
  let bloomH = 0;
  let radTex = null;
  let bloomTexA = null;
  let bloomTexB = null;
  let bakeDiscBG0 = null;
  let traceBG = null;
  let bakeDiscBG1 = null;
  let extractBG0 = null;
  let extractBG1 = null;
  let blurHBG0 = null;
  let blurHBG1 = null;
  let blurVBG0 = null;
  let blurVBG1 = null;
  let compBG0 = null;

  let bakedSpin = -1.0;
  let discBaked = false;

  function resize(forceW = 0, forceH = 0) {
    const dpr = FIXED_MODE ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const w = forceW || Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = forceH || Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (w === width && h === height && radTex) return;
    width = w;
    height = h;
    canvas.width = w;
    canvas.height = h;

    // Render geodesic field at crisp internal resolution capped for locked 60 FPS at 1080p+
    const maxPixels = 896 * 504;
    const scale = w * h > maxPixels ? Math.sqrt(maxPixels / (w * h)) : 1.0;
    traceW = Math.max(160, Math.round(w * scale));
    traceH = Math.max(160, Math.round(h * scale));
    bloomW = Math.max(64, traceW >> 2);
    bloomH = Math.max(64, traceH >> 2);

    if (radTex) radTex.destroy();
    if (bloomTexA) bloomTexA.destroy();
    if (bloomTexB) bloomTexB.destroy();

    radTex = device.createTexture({
      size: [traceW, traceH],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    const radView = radTex.createView();

    bloomTexA = device.createTexture({
      size: [bloomW, bloomH],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    bloomTexB = device.createTexture({
      size: [bloomW, bloomH],
      format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });

    const viewA = bloomTexA.createView();
    const viewB = bloomTexB.createView();

    traceBG = device.createBindGroup({
      layout: tracePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: geoUniformBuf } },
        { binding: 1, resource: { buffer: heatBuf } },
        { binding: 2, resource: { buffer: bbBuf } },
        { binding: 3, resource: discView },
        { binding: 4, resource: discSamp },
        { binding: 5, resource: neuralLutView },
        { binding: 6, resource: lutSamp },
        { binding: 7, resource: radView },
      ],
    });

    bakeDiscBG0 = device.createBindGroup({
      layout: bakeDiscPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: geoUniformBuf } },
      ],
    });

    bakeDiscBG1 = device.createBindGroup({
      layout: bakeDiscPipeline.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: discView }],
    });

    extractBG0 = device.createBindGroup({
      layout: bloomExtractPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: optUniformExtract } },
        { binding: 1, resource: radView },
        { binding: 3, resource: bloomSamp },
      ],
    });
    extractBG1 = device.createBindGroup({
      layout: bloomExtractPipeline.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: viewA }],
    });

    blurHBG0 = device.createBindGroup({
      layout: bloomBlurPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: optUniformBlurH } },
        { binding: 2, resource: viewA },
        { binding: 3, resource: bloomSamp },
      ],
    });
    blurHBG1 = device.createBindGroup({
      layout: bloomBlurPipeline.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: viewB }],
    });

    blurVBG0 = device.createBindGroup({
      layout: bloomBlurPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: optUniformBlurV } },
        { binding: 2, resource: viewB },
        { binding: 3, resource: bloomSamp },
      ],
    });
    blurVBG1 = device.createBindGroup({
      layout: bloomBlurPipeline.getBindGroupLayout(1),
      entries: [{ binding: 0, resource: viewA }],
    });

    compBG0 = device.createBindGroup({
      layout: compositePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: optUniformComp } },
        { binding: 1, resource: radView },
        { binding: 2, resource: viewA },
        { binding: 3, resource: bloomSamp },
      ],
    });
  }

  function writeOpticsUniform(buf, blurDx, blurDy) {
    const ab = new ArrayBuffer(64);
    const f = new Float32Array(ab);
    const u = new Uint32Array(ab);
    f[0] = state.exposure;
    f[1] = state.bloomStrength;
    f[2] = state.bloomThreshold;
    f[3] = 4.0;
    f[4] = blurDx;
    f[5] = blurDy;
    f[6] = 0.0;
    f[7] = 0.65;
    u[8] = traceW;
    u[9] = traceH;
    u[10] = bloomW;
    u[11] = bloomH;
    u[12] = 0; // bgra8unorm/rgba8unorm swapchain uses linear->sRGB or direct sRGB: set 1 for sRGB OETF
    u[12] = canvasFormat.endsWith('srgb') ? 0 : 1;
    device.queue.writeBuffer(buf, 0, ab);
  }

  function renderFrame() {
    resize();

    const a = Math.max(0.0, Math.min(0.998, state.spin));
    const rh = kerrHorizon(a);
    const rin = kerrIsco(a);
    const rout = state.rOut;

    const needSpinRebuild = Math.abs(a - bakedSpin) > 1e-4;
    if (needSpinRebuild) {
      bakedSpin = a;
      const heat = pageThorneHeatTable(a, rout, HEAT_N);
      device.queue.writeBuffer(heatBuf, 0, heat);

      const lutBuf = new ArrayBuffer(32);
      const lf = new Float32Array(lutBuf);
      const lu = new Uint32Array(lutBuf);
      lf[0] = a / 0.998;
      lu[4] = LUT_X;
      lu[5] = LUT_Y;
      lu[6] = LUT_Z;
      device.queue.writeBuffer(lutUniformBuf, 0, lutBuf);
    }

    // Camera position from spherical orbit
    const inc = (state.inclinationDeg * Math.PI) / 180.0;
    const az = (state.azimuthDeg * Math.PI) / 180.0;
    const roll = (state.rollDeg * Math.PI) / 180.0;
    const eye = [
      state.distance * Math.sin(inc) * Math.cos(az),
      state.distance * Math.sin(inc) * Math.sin(az),
      state.distance * Math.cos(inc),
    ];
    const tet = cameraTetrad(eye, state.lookAt, a, roll);

    const sy = Math.tan(((state.fovDeg * 0.5) * Math.PI) / 180.0);
    const sx = sy * (traceW / traceH);

    // Pack Params uniform (192 B = 12 vec4)
    const ab = new ArrayBuffer(192);
    const f = new Float32Array(ab);
    const u = new Uint32Array(ab);
    f.set([eye[0], eye[1], eye[2], sx], 0);
    f.set(tet.t, 4);
    f.set(tet.r, 8);
    f.set(tet.u, 12);
    f.set(tet.f, 16);
    f.set([sy, state.rAsymp, state.auroraGain, state.diskGain], 20);
    f.set([a, rh, rin, rout], 24);
    f.set([state.diskThickness, state.opacity, state.gain, state.peakKelvin], 28);
    f.set([state.clump, state.time, state.period, state.farRadius], 32);

    const lrMin = Math.log(Math.max(rin * 0.85, 1.0)) * 13.0 - 1.2;
    const lrMax = Math.log(rout * 1.15) * 13.0 + 1.2;
    f.set([lrMin, 1.0 / Math.max(lrMax - lrMin, 1.0), 1.0, 2.0], 36);

    u[40] = traceW;
    u[41] = traceH;
    u[42] = state.maxSteps;
    u[43] = 2; // bit1 = starfield enabled
    u[44] = DISC_W;
    u[45] = DISC_H;
    u[46] = HEAT_N;
    u[47] = 0;
    device.queue.writeBuffer(geoUniformBuf, 0, ab);

    writeOpticsUniform(optUniformExtract, 0.0, 0.0);
    writeOpticsUniform(optUniformBlurH, 1.45, 0.0);
    writeOpticsUniform(optUniformBlurV, 0.0, 1.45);
    writeOpticsUniform(optUniformComp, 0.0, 0.0);

    const enc = device.createCommandEncoder();

    if (!discBaked) {
      discBaked = true;
      const pass = enc.beginComputePass();
      pass.setPipeline(bakeDiscPipeline);
      pass.setBindGroup(0, bakeDiscBG0);
      pass.setBindGroup(1, bakeDiscBG1);
      pass.dispatchWorkgroups(Math.ceil(DISC_W / 16), Math.ceil(DISC_H / 16));
      pass.end();
    }

    if (needSpinRebuild) {
      const pass = enc.beginComputePass();
      pass.setPipeline(lutPipeline);
      pass.setBindGroup(0, lutBindGroup);
      pass.dispatchWorkgroups(Math.ceil(LUT_X / 4), Math.ceil(LUT_Y / 4), Math.ceil(LUT_Z / 4));
      pass.end();
    }

    // 1. Kerr geodesic + volumetric aurora trace
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(tracePipeline);
      pass.setBindGroup(0, traceBG);
      pass.dispatchWorkgroups(Math.ceil(traceW / 8), Math.ceil(traceH / 8));
      pass.end();
    }

    // 2. Bloom extract + separable Gaussian H/V blur
    {
      const pass = enc.beginComputePass();
      pass.setPipeline(bloomExtractPipeline);
      pass.setBindGroup(0, extractBG0);
      pass.setBindGroup(1, extractBG1);
      pass.dispatchWorkgroups(Math.ceil(bloomW / 8), Math.ceil(bloomH / 8));

      pass.setPipeline(bloomBlurPipeline);
      pass.setBindGroup(0, blurHBG0);
      pass.setBindGroup(1, blurHBG1);
      pass.dispatchWorkgroups(Math.ceil(bloomW / 8), Math.ceil(bloomH / 8));

      pass.setBindGroup(0, blurVBG0);
      pass.setBindGroup(1, blurVBG1);
      pass.dispatchWorkgroups(Math.ceil(bloomW / 8), Math.ceil(bloomH / 8));
      pass.end();
    }

    // 3. ACES filmic composite to swapchain
    {
      const texView = ctx.getCurrentTexture().createView();
      const pass = enc.beginRenderPass({
        colorAttachments: [{
          view: texView,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
        }],
      });
      pass.setPipeline(compositePipeline);
      pass.setBindGroup(0, compBG0);
      pass.draw(3);
      pass.end();
    }

    device.queue.submit([enc.finish()]);
  }

  // Interactive orbit + scroll zoom
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let userMoved = false;

  canvas.addEventListener('pointerdown', e => {
    dragging = true;
    userMoved = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    state.targetAzimuthDeg -= dx * 0.28;
    state.targetInclinationDeg = Math.max(18.0, Math.min(162.0, state.targetInclinationDeg - dy * 0.24));
  });
  const endDrag = () => { dragging = false; };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    userMoved = true;
    state.targetDistance = Math.max(12.5, Math.min(52.0, state.targetDistance * (1.0 + e.deltaY * 0.001)));
  }, { passive: false });

  // Bottom pill controls
  function syncButtons() {
    btnSpin.textContent = state.targetSpin > 0.5 ? 'a = 0.99' : 'a = 0.0';
    btnSpin.setAttribute('aria-pressed', state.targetSpin > 0.5 ? 'true' : 'false');
    btnView.textContent = state.viewMode === 'aurora' ? 'Aurora' : 'Horizon';
    btnView.setAttribute('aria-pressed', state.viewMode === 'horizon' ? 'true' : 'false');
  }

  btnSpin.addEventListener('click', () => {
    state.targetSpin = state.targetSpin > 0.5 ? 0.0 : 0.99;
    syncButtons();
  });

  btnView.addEventListener('click', () => {
    userMoved = false;
    if (state.viewMode === 'aurora') {
      state.viewMode = 'horizon';
      state.targetDistance = 24.0;
      state.targetInclinationDeg = 84.5;
      state.targetAzimuthDeg = -20.0;
      state.auroraGain = 1.15;
    } else {
      state.viewMode = 'aurora';
      state.targetDistance = 35.5;
      state.targetInclinationDeg = 81.0;
      state.targetAzimuthDeg = 14.0;
      state.auroraGain = 1.35;
    }
    syncButtons();
  });

  syncButtons();
  hideStatus();
  if (!FIXED_MODE) navEl.hidden = false;

  // Deterministic cinema / verification hook
  window.kerrAuroraFrame = (t) => {
    state.time = 14.0 + t * 2.8;
    if (state.viewMode === 'horizon') {
      state.azimuthDeg = -20.0 + t * 8.0;
      state.inclinationDeg = 84.5 - 2.0 * Math.sin(t * 0.45);
      state.distance = 24.0;
    } else {
      state.azimuthDeg = 14.0 + t * 6.5;
      state.inclinationDeg = 81.0 + 2.5 * Math.sin(t * 0.35);
      state.distance = 35.5;
    }
    renderFrame();
  };

  // Expose minimal state setter for automated multi-angle verification
  window.__kerrAurora = {
    setPose({ spin, distance, inclinationDeg, azimuthDeg, auroraGain, time } = {}) {
      if (spin !== undefined) { state.spin = spin; state.targetSpin = spin; }
      if (distance !== undefined) { state.distance = distance; state.targetDistance = distance; }
      if (inclinationDeg !== undefined) { state.inclinationDeg = inclinationDeg; state.targetInclinationDeg = inclinationDeg; }
      if (azimuthDeg !== undefined) { state.azimuthDeg = azimuthDeg; state.targetAzimuthDeg = azimuthDeg; }
      if (auroraGain !== undefined) { state.auroraGain = auroraGain; }
      if (time !== undefined) { state.time = time; }
      syncButtons();
      renderFrame();
    },
    renderFrame,
    device,
    get info() {
      return { width, height, traceW, traceH, weightBytes: WEIGHT_BYTES };
    },
  };

  if (FIXED_MODE) {
    renderFrame();
    return;
  }

  let lastTs = performance.now();
  let rafId = 0;
  function tick(now) {
    rafId = 0;
    if (document.hidden) return;
    const dt = Math.min((now - lastTs) * 0.001, 0.05);
    lastTs = now;

    state.time += dt * 2.6;
    if (!userMoved && !dragging) {
      state.targetAzimuthDeg += dt * 3.2;
    }
    const k = 1.0 - Math.exp(-dt * 6.5);
    state.spin += (state.targetSpin - state.spin) * k;
    state.distance += (state.targetDistance - state.distance) * k;
    state.inclinationDeg += (state.targetInclinationDeg - state.inclinationDeg) * k;
    state.azimuthDeg += (state.targetAzimuthDeg - state.azimuthDeg) * k;

    renderFrame();
    rafId = requestAnimationFrame(tick);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !rafId) {
      lastTs = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  });
  window.addEventListener('resize', () => renderFrame());
  rafId = requestAnimationFrame(tick);
}

init().catch(err => {
  console.error(err);
  showStatus(err?.message || 'WebGPU initialization failed');
});
