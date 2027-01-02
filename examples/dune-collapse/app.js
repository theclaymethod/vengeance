import { openCanvas } from '../../web/gpu.js';
import { quinticSmoothstep } from '../../web/multiscale.js';
import { mobileRenderScale } from '../../web/mobile-perf.js';

const canvas = document.querySelector('canvas');
const outputEl = document.querySelector('output');
const stepBtn = document.querySelector('#step');
const quakeBtn = document.querySelector('#quake');
const harmonicBtn = document.querySelector('#harmonic');
const resetBtn = document.querySelector('#reset');

const params = new URLSearchParams(location.search);
const fixed = params.has('fixed');

const MOBILE_OPTS = {
  maxMobilePixels: 180_000,
  mobileDprMin: 0.62,
  mobileDprMax: 0.68,
  desktopDprMax: 2.0,
};
const initialScaleInfo = mobileRenderScale(window, {
  ...MOBILE_OPTS,
  forceMobile: fixed ? false : null,
});
const isMobile = !fixed && initialScaleInfo.isMobile;

// Desert world extents (meters):
//   Meso FVM basin: [-28, +28]^2, Radial logarithmic terrain mesh: 0 .. 16,146 m (16+ km radius)
const HALF_X = 28.0;
const HALF_Z = 28.0;
const REGIONAL_SCALE = 1800.0;
const FIELD_RES = isMobile ? 64 : 160;
const CHLADNI_RES = isMobile ? 128 : 256;
const MESH_RES = isMobile ? 160 : 320;
const GRAIN_COUNT = isMobile ? 12288 : 49152;
const SPRAY_COUNT = isMobile ? 600 : 2400;
const MSAA_SAMPLES = isMobile ? 1 : 4;
const SHADOW_STEPS = isMobile ? 6 : 10;

// Iconic 2D Chladni plate standing-wave eigenmodes
const HARMONICS = [
  { m: 2, n: 3, sign: 1 },
  { m: 3, n: 5, sign: -1 },
  { m: 4, n: 7, sign: 1 },
  { m: 5, n: 8, sign: -1 },
];

// Perpetual living cycle (seconds):
//   0.0 -  6.0s : Act 1 — Close-up golden dune collapse + 20k individual sand grains
//   6.0 - 10.8s : Act 2 — Smooth fly-up / zoom-out + rolling seismic shockwave
//  10.8 - 16.0s : Act 3a — Grand aerial Chladni Plate resonant megadunes (mode 2,3)
//  16.0 - 20.2s : Act 3b — Monumental 4.2s tectonic harmonic morph (mode 3,5)
//  20.2 - 26.2s : Act 3c — Slow geological Sahara drift (mode 3,5)
//  26.2 - 29.8s : Smooth descent back to close-up hero ridge
const CYCLE_LEN = 30.0;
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

// Analytical terrain mirror of scene.wgsl for strict camera ground-clearance floor (0..16 km)
function fract(x) {
  return x - Math.floor(x);
}

function hash21(px, py) {
  let x = fract(px * 0.1031);
  let y = fract(py * 0.1031);
  let z = x;
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  return fract((x + y) * z);
}

function vnoise(px, py) {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = mix(hash21(ix, iy), hash21(ix + 1, iy), ux);
  const b = mix(hash21(ix, iy + 1), hash21(ix + 1, iy + 1), ux);
  return mix(a, b, uy);
}

function fbm2(px, py) {
  let s = 0;
  let a = 0.5;
  let qx = px;
  let qy = py;
  for (let i = 0; i < 3; i++) {
    s += a * vnoise(qx, qy);
    const nx = 1.6 * qx - 1.2 * qy;
    const ny = 1.2 * qx + 1.6 * qy;
    qx = nx;
    qy = ny;
    a *= 0.5;
  }
  return s;
}

function saharaSeaHeight(x, z) {
  const px = x * 0.0014;
  const pz = z * 0.0014;
  const w1 = Math.sin(px * 2.1 + pz * 1.3 + Math.sin(pz * 1.7) * 0.8);
  const w2 = Math.sin(px * 4.3 - pz * 2.6 + Math.cos(px * 1.9) * 0.7);
  const r1 = 1.0 - Math.sqrt(w1 * w1 + 0.04);
  const r2 = 1.0 - Math.sqrt(w2 * w2 + 0.06);
  const undul = (fbm2(px * 1.6 + 3.1, pz * 1.6 + 7.4) - 0.5) * 28.0;
  return r1 * 42.0 + r2 * 18.0 + undul - 16.0;
}

function evalChladniMode(u, v, m, n, sign) {
  return Math.cos(m * Math.PI * u) * Math.cos(n * Math.PI * v)
       + sign * Math.cos(n * Math.PI * u) * Math.cos(m * Math.PI * v);
}

function evalContinuousHarmonic(phase) {
  const len = HARMONICS.length;
  const wrapped = ((phase % len) + len) % len;
  const i0 = Math.floor(wrapped);
  const i1 = (i0 + 1) % len;
  const frac = wrapped - i0;
  // Blend linear + smootherstep so frequencies glide organically without stalling
  const s = mix(frac, smootherstep(0.0, 1.0, frac), 0.52);
  const h0 = HARMONICS[i0];
  const h1 = HARMONICS[i1];
  return {
    m: mix(h0.m, h1.m, s),
    n: mix(h0.n, h1.n, s),
    sign: mix(h0.sign, h1.sign, s),
  };
}

function estTerrainY(x, z, fly, quakeAmp, hm, geoPhaseVal, regShockRadius, shockAmp) {
  const r = Math.hypot(x, z);
  const regSpatial = smoothstep(24.0, 155.0, r);
  const regAlt = smoothstep(0.36, 0.84, fly);
  const regW = Math.max(regSpatial, regAlt);

  let hRegional = 0.0;
  if (regW > 0.001) {
    const hSea = saharaSeaHeight(x, z);
    if (quakeAmp < 0.005) {
      hRegional = hSea;
    } else {
      const uvx = x / REGIONAL_SCALE;
      const uvz = z / REGIONAL_SCALE;
      const gp = geoPhaseVal;
      const px = uvx + Math.sin(uvz * 1.15 + 0.4 + gp * 0.14) * 0.045 + Math.cos(uvx * 0.65 - uvz * 0.75 - gp * 0.10) * 0.022 + gp * 0.042;
      const pz = uvz + Math.cos(uvx * 1.05 - 0.3 - gp * 0.12) * 0.045 + Math.sin(uvx * 0.75 + uvz * 0.60 + gp * 0.09) * 0.022 + gp * 0.024;
      const zVal = evalChladniMode(px, pz, hm.m, hm.n, hm.sign);
      const asym = 1.0 + 0.26 * (zVal / Math.sqrt(zVal * zVal + 0.06));
      const az = Math.sqrt(zVal * zVal + 0.016) * asym;
      const breath = 1.0 + 0.065 * Math.sin(gp * 0.55 + zVal * 1.4);
      const ridgeSharp = Math.exp(-az * 2.10);
      const ridgeBroad = 1.0 - clamp(Math.sqrt(az * az + 0.03) * 0.72, 0.0, 1.0);
      const primaryH = (ridgeSharp * 82.0 + ridgeBroad * 48.0) * breath;
      const secX = x * 0.0034 + gp * 0.018;
      const secZ = z * 0.0034 + gp * 0.010;
      const secWave = Math.sin(secX * 2.6 + secZ * 1.8 + zVal * 2.0 + Math.sin(secZ * 1.4) * 0.85);
      const secRidge = (1.0 - Math.sqrt(secWave * secWave + 0.09)) * 12.0 * (0.30 + 0.70 * ridgeBroad);
      const swellWave = Math.sin(x * 0.00072 + z * 0.00048 - gp * 0.42) * 10.5
                      + Math.cos(x * 0.00042 - z * 0.00065 - gp * 0.28) * 7.5;
      const macroUndul = Math.sin(x * 0.00050 + 0.6) * Math.cos(z * 0.00045 - 0.3) * 20.0
                       + swellWave * (0.35 + 0.65 * quakeAmp);
      let shockH = 0.0;
      if (shockAmp > 0.01 && regShockRadius > 1.0) {
        const dr = r - regShockRadius;
        shockH = shockAmp * Math.exp(-(dr * dr) / (460.0 * 460.0)) * Math.sin(dr * 0.012) * 22.0;
      }
      const hMega = primaryH + secRidge + macroUndul + shockH - 34.0;
      hRegional = mix(hSea, hMega, smoothstep(0.0, 1.0, quakeAmp));
    }
  }

  let hMeso = -2.5;
  if (regW < 0.999) {
    // Include conservative +1.2 m headroom for Chladni meso ridges inside the 28m basin
    hMeso = baseDuneHeight(x, z) + (r < 26.0 ? quakeAmp * 1.2 : 0.0);
  }
  return mix(hMeso, hRegional, regW);
}

function maxTerrainAround(x, z, fly, choreo, geoPhaseVal) {
  let maxY = estTerrainY(x, z, fly, choreo.quakeAmp, choreo.harmonic, geoPhaseVal, choreo.regShockRadius, choreo.shockAmp);
  const pad = mix(2.2, 42.0, smoothstep(0.12, 0.85, fly));
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const ty = estTerrainY(
      x + Math.cos(ang) * pad,
      z + Math.sin(ang) * pad,
      fly,
      choreo.quakeAmp,
      choreo.harmonic,
      geoPhaseVal,
      choreo.regShockRadius,
      choreo.shockAmp,
    );
    if (ty > maxY) maxY = ty;
  }
  return maxY;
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

  // Uniform Params buffer: 72 floats = 288 bytes (includes geo_fx time-dilation vec4f)
  const uniformBuf = device.createBuffer({
    size: 288,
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
  //   aerialCam: sweeping ~1,200m altitude oblique vista over 12+ km of Chladni megadunes
  const closeCam = { yaw: 0.06, pitch: 0.21, dist: 14.0, focus: [0.6, 5.2, 0.2] };
  const aerialCam = { yaw: 0.48, pitch: 0.36, dist: 3450.0, focus: [0.0, -10.0, 0.0] };

  let cam = { yaw: closeCam.yaw, pitch: closeCam.pitch, dist: closeCam.dist, focus: [...closeCam.focus] };
  let userOffset = { yaw: 0, pitch: 0, distScale: 1.0 };

  // Interactive & Choreography State
  let simTime = 0;
  let geoPhase = 0;
  let lastSimTime = -1;
  let lastWall = performance.now();
  let lastVP = null;
  let readIdx = 0;
  let simInitialized = false;

  // Scale-coupled geological time dilation ("Bigger => slower, grander movement"):
  //   14 m close-up  -> geoRate = 1.000 (crisp, lively grain cascade & saltation)
  //  3450 m (~1,200 m alt) -> geoRate ≈ 0.029 (~35x slower monumental Sahara inertia)
  function computeGeoRate(camDist) {
    const scaleRatio = Math.max(camDist / closeCam.dist, 1.0);
    return clamp(Math.pow(scaleRatio, -0.645), 0.022, 1.0);
  }

  function goalCamDistForFly(fly) {
    const logDist = mix(Math.log(closeCam.dist), Math.log(aerialCam.dist), fly);
    return clamp(Math.exp(logDist) * userOffset.distScale, 8.5, 7800.0);
  }

  // Deterministic integrated geological phase for ?fixed / window.duneFrame(t) seeks
  function computeFixedGeoPhase(t) {
    if (t <= 0) return 0;
    const steps = 48;
    const h = t / steps;
    let sum = 0;
    for (let i = 0; i <= steps; i++) {
      const s = i * h;
      let flyS = quinticSmoothstep(1.35, 3.35, s);
      if (manualMode === 'closeup') flyS = 0;
      else if (manualMode === 'quake') flyS = 1;
      const r = computeGeoRate(goalCamDistForFly(flyS));
      const w = (i === 0 || i === steps) ? 0.5 : 1.0;
      sum += w * r;
    }
    return sum * h;
  }

  // manualMode: 'auto' | 'closeup' | 'quake'
  let manualMode = 'auto';
  let manualQuakeStart = -100;
  let modeShockTime = -100;

  // Continuous Chladni harmonic frequency evolution state:
  // Glides organically through (2,3) -> (3,5) -> (4,7) -> (5,8) -> (2,3)
  let harmonicAutoPhase = 0;
  let harmonicOffsetFrom = 0;
  let harmonicOffsetTo = 0;
  let harmonicNudgeStart = -100;
  const HARMONIC_NUDGE_DUR = 4.5;

  function currentHarmonicOffset(t) {
    const age = Math.max(0, t - harmonicNudgeStart);
    const blend = quinticSmoothstep(0.0, HARMONIC_NUDGE_DUR, age);
    return mix(harmonicOffsetFrom, harmonicOffsetTo, blend);
  }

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
    const curOffset = currentHarmonicOffset(simTime);
    const curPhase = harmonicAutoPhase + curOffset;
    const nextIntegerMode = Math.floor(curPhase + 1e-4) + 1;
    harmonicOffsetFrom = curOffset;
    harmonicOffsetTo = nextIntegerMode - harmonicAutoPhase;
    harmonicNudgeStart = simTime;
    modeShockTime = simTime;
    if (manualMode !== 'quake') {
      manualMode = 'quake';
      manualQuakeStart = simTime;
      updateQuakeButton(true);
    }
  });

  resetBtn?.addEventListener('click', () => {
    manualMode = 'auto';
    harmonicAutoPhase = 0;
    harmonicOffsetFrom = 0;
    harmonicOffsetTo = 0;
    harmonicNudgeStart = -100;
    userOffset = { yaw: 0, pitch: 0, distScale: 1.0 };
    manualSteps.length = 0;
    simTime = 0;
    geoPhase = 0;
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
    let w, h, dpr;
    if (isMobile) {
      const info = mobileRenderScale(window, { ...MOBILE_OPTS, forceMobile: true });
      w = info.width;
      h = info.height;
      dpr = info.dpr;
    } else {
      const rawDpr = Math.min(window.devicePixelRatio || 1, 2);
      const maxDim = 1920;
      const scale = Math.min(rawDpr, maxDim / Math.max(1, innerWidth), maxDim / Math.max(1, innerHeight));
      w = Math.max(1, Math.round(innerWidth * scale));
      h = Math.max(1, Math.round(innerHeight * scale));
      dpr = scale;
    }
    const needsMsaa = MSAA_SAMPLES > 1;
    if (w !== curW || h !== curH || (needsMsaa && !msaaColor) || !depthTex) {
      curW = w;
      curH = h;
      canvas.width = w;
      canvas.height = h;
      msaaColor?.destroy();
      depthTex?.destroy();
      msaaColor = needsMsaa
        ? device.createTexture({
            size: [w, h],
            format,
            sampleCount: MSAA_SAMPLES,
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
          })
        : null;
      depthTex = device.createTexture({
        size: [w, h],
        format: 'depth24plus',
        sampleCount: MSAA_SAMPLES,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
    return { w, h, dpr };
  }

  // Evaluate choreography state at time t (handles both ?fixed 0..5.0s cinema and 30s living loop)
  function evalChoreography(t) {
    let fly = 0;
    let quakeAmp = 0;
    let shockRadius = -10;
    let regShockRadius = 0;
    let shockAmp = 0;
    let modeShock = 0;
    let tremor = 0;
    let modeBlend = 1.0;
    let morphDur = HARMONIC_NUDGE_DUR;
    let orbitYaw = 0;
    let harmonicPhase = 0;

    if (fixed) {
      // Deterministic 5.0s cinema arc:
      // 0.00 - 1.35s: Close-up individual sand grains & 2,400 B INT8 neural avalanche collapse
      // 1.35 - 3.35s: Smooth non-clipping logarithmic fly-up (14m -> 3,450m) + kilometer seismic shockwave
      // 3.35 - 5.00s: Grand multi-kilometer Sahara vista with continuously evolving Chladni frequencies
      fly = quinticSmoothstep(1.35, 3.35, t);
      quakeAmp = smoothstep(1.30, 2.45, t);
      if (t >= 1.30 && t <= 3.60) {
        const qt = (t - 1.30) / 2.30;
        shockRadius = qt * 34.0;
        regShockRadius = quinticSmoothstep(0.0, 1.0, qt) * 5200.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * mix(0.22, 0.10, fly);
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
      // Ultra-slow IMAX helicopter aerial drift (3x slower than before)
      orbitYaw = quinticSmoothstep(3.2, 5.0, t) * 0.0033;
      // Continuously sweep Chladni frequencies from (2,3) toward (3,5) across the aerial vista
      harmonicPhase = smoothstep(1.80, 5.00, t) * 1.15 + currentHarmonicOffset(t);
    } else if (manualMode === 'closeup') {
      fly = 0;
      quakeAmp = 0;
      harmonicPhase = harmonicAutoPhase + currentHarmonicOffset(t);
    } else if (manualMode === 'quake') {
      const qAge = Math.max(0, t - manualQuakeStart);
      fly = quinticSmoothstep(0.0, 2.6, qAge);
      quakeAmp = smoothstep(0.0, 1.2, qAge);
      const shockDur = mix(2.6, 5.2, smoothstep(0.15, 0.85, fly));
      if (qAge < shockDur) {
        const qt = qAge / shockDur;
        shockRadius = qt * 36.0;
        regShockRadius = quinticSmoothstep(0.0, 1.0, qt) * 5600.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * mix(0.22, 0.09, fly);
      }
      const mAge = Math.max(0, t - modeShockTime);
      const waveDur = HARMONIC_NUDGE_DUR * 1.08;
      if (mAge < waveDur) {
        const mt = mAge / waveDur;
        modeShock = 1.0 - quinticSmoothstep(0.0, 1.0, mt);
        regShockRadius = Math.max(regShockRadius, quinticSmoothstep(0.0, 1.0, mt) * 5800.0);
        shockAmp = Math.max(shockAmp, Math.sin(mt * Math.PI) * 0.72);
        tremor = Math.max(tremor, modeShock * mix(0.14, 0.08, fly));
      }
      // Glacial IMAX helicopter aerial orbit (~3x slower angular velocity on top of 35x slower geoPhase)
      orbitYaw = geoPhase * 0.030;
      harmonicPhase = harmonicAutoPhase + currentHarmonicOffset(t);
    } else {
      // Perpetual living loop (30s) with continuously evolving Chladni harmonic frequencies
      const cyc = ((t % CYCLE_LEN) + CYCLE_LEN) % CYCLE_LEN;
      const flyUp = quinticSmoothstep(6.0, 10.8, cyc);
      const flyDown = 1.0 - quinticSmoothstep(26.2, 29.8, cyc);
      fly = flyUp * flyDown;

      const qUp = smoothstep(5.9, 8.4, cyc);
      const qDown = 1.0 - smoothstep(26.0, 28.0, cyc);
      quakeAmp = qUp * qDown;

      if (cyc >= 5.9 && cyc <= 11.2) {
        const qt = (cyc - 5.9) / 5.3;
        shockRadius = qt * 36.0;
        regShockRadius = quinticSmoothstep(0.0, 1.0, qt) * 5800.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * mix(0.22, 0.09, fly);
      }

      // Glacial IMAX helicopter aerial orbit (~3x slower than before)
      orbitYaw = smoothstep(10.8, 26.2, cyc) * 0.030;
      harmonicPhase = harmonicAutoPhase + currentHarmonicOffset(t);
      updateQuakeButton(quakeAmp > 0.35);
    }

    const harmonic = evalContinuousHarmonic(harmonicPhase);
    return {
      fly,
      quakeAmp,
      shockRadius,
      regShockRadius,
      shockAmp,
      modeShock,
      tremor,
      harmonic,
      harmonicPhase,
      modeBlend,
      morphDur,
      orbitYaw,
    };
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

  const uData = new Float32Array(72); // 288 bytes

  function writeUniforms(t, dtSim, w, h, dpr, choreo, vp, eye, tanHalfY, aspect, steps, resetFlag, geoRateVal, geoPhaseVal) {
    // Low golden-hour Sahara sun raking across the dune & kilometer Chladni nodal ridges
    const sunRaw = [-0.92, 0.22, -0.30];
    const sunLen = Math.hypot(sunRaw[0], sunRaw[1], sunRaw[2]);
    const sun = [sunRaw[0] / sunLen, sunRaw[1] / sunLen, sunRaw[2] / sunLen];

    const hm = choreo.harmonic;

    uData.set([eye[0], eye[1], eye[2], t], 0);
    uData.set([vp.right[0], vp.right[1], vp.right[2], tanHalfY * aspect], 4);
    uData.set([vp.up[0], vp.up[1], vp.up[2], tanHalfY], 8);
    uData.set([vp.fwd[0], vp.fwd[1], vp.fwd[2], aspect], 12);
    uData.set([sun[0], sun[1], sun[2], geoPhaseVal * 1.15], 16);
    uData.set(vp.m, 20);
    uData.set(steps[0], 36);
    uData.set(steps[1], 40);
    uData.set(steps[2], 44);
    uData.set([HALF_X, HALF_Z, dpr, dtSim], 48);
    uData.set([hm.m, hm.n, hm.sign, choreo.quakeAmp], 52);
    uData.set([choreo.shockRadius, choreo.shockAmp, choreo.modeShock, resetFlag ? 1.0 : 0.0], 56);
    uData.set([choreo.fly, Math.max(0, eye[1]), REGIONAL_SCALE, choreo.modeBlend], 60);
    uData.set([hm.m, hm.n, hm.sign, choreo.regShockRadius], 64);
    uData.set([geoRateVal, geoPhaseVal, geoPhaseVal * 0.42, SHADOW_STEPS], 68);

    device.queue.writeBuffer(uniformBuf, 0, uData);
  }

  function encodeSimStep(enc, includeFieldUpdate, chladniSubsteps, activeGrains = GRAIN_COUNT) {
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
    gpass.dispatchWorkgroups(Math.ceil(activeGrains / 64), 1, 1);
    gpass.end();
  }

  function computeCamera(t, choreo, snap, geoPhaseVal) {
    // Lift pitch smoothly upward BEFORE pulling sideways/back so the camera clears
    // the close-up side dune ridge and rises high above surrounding megadunes.
    const fly = choreo.fly;
    const yawT = smootherstep(0.18, 0.92, fly);
    const focusT = smootherstep(0.28, 0.94, fly);
    const liftBell = Math.sin(Math.PI * smoothstep(0.02, 0.88, fly));

    const goalYaw = mix(closeCam.yaw, aerialCam.yaw + choreo.orbitYaw, yawT) + userOffset.yaw;
    const goalPitch = clamp(
      mix(closeCam.pitch, aerialCam.pitch, smoothstep(0.0, 0.65, fly)) + 0.28 * liftBell + userOffset.pitch,
      0.08,
      1.35,
    );
    // Logarithmic distance interpolation for silky constant-apparent-speed zoom from 14m to 3,450m!
    const goalDist = goalCamDistForFly(fly);
    const goalFocus = [
      mix(closeCam.focus[0], aerialCam.focus[0], focusT),
      mix(closeCam.focus[1], aerialCam.focus[1], focusT),
      mix(closeCam.focus[2], aerialCam.focus[2], focusT),
    ];

    const alpha = snap ? 1.0 : 0.14;
    cam.yaw += (goalYaw - cam.yaw) * alpha;
    cam.pitch += (goalPitch - cam.pitch) * alpha;
    cam.dist = Math.exp(Math.log(Math.max(cam.dist, 1.0)) + (Math.log(goalDist) - Math.log(Math.max(cam.dist, 1.0))) * alpha);
    cam.focus[0] += (goalFocus[0] - cam.focus[0]) * alpha;
    cam.focus[1] += (goalFocus[1] - cam.focus[1]) * alpha;
    cam.focus[2] += (goalFocus[2] - cam.focus[2]) * alpha;

    // Scale-coupled ambient drift: gentle breathing close-up, serene monumental IMAX steadiness at km altitude (~3x calmer)
    const driftAmp = mix(1.0, 0.12, fly);
    const driftYaw = fixed ? 0 : 0.024 * driftAmp * Math.sin(geoPhaseVal * 0.22);
    const driftPitch = fixed ? 0 : 0.009 * driftAmp * Math.sin(geoPhaseVal * 0.17 + 0.8);

    // Scale-coupled seismic camera tremor: crisp vibration close-up, heavy low-frequency tectonic rumble at km altitude
    const shakeScale = mix(0.65, 2.4, fly);
    const shakeX = choreo.tremor * shakeScale * (Math.sin(geoPhaseVal * 42.0) * 0.65 + Math.cos(geoPhaseVal * 74.0) * 0.35);
    const shakeY = choreo.tremor * shakeScale * (Math.cos(geoPhaseVal * 48.0) * 0.55 + Math.sin(geoPhaseVal * 82.0) * 0.45);

    const yaw = cam.yaw + driftYaw;
    const pitch = cam.pitch + driftPitch;
    const focus = [cam.focus[0] + shakeX * 0.4, cam.focus[1] + shakeY * 0.3, cam.focus[2]];
    const eye = [
      focus[0] + cam.dist * Math.sin(yaw) * Math.cos(pitch) + shakeX,
      focus[1] + cam.dist * Math.sin(pitch) + shakeY,
      focus[2] + cam.dist * Math.cos(yaw) * Math.cos(pitch),
    ];

    // Strict analytical ground-clearance floor: never clip the side dune ridge or any megadune crest
    const terrainY = maxTerrainAround(eye[0], eye[2], fly, choreo, geoPhaseVal);
    const clearanceFloor = mix(4.2, 85.0, smoothstep(0.10, 0.80, fly));
    if (eye[1] < terrainY + clearanceFloor) {
      eye[1] = terrainY + clearanceFloor;
    }

    return { eye, focus, dist: cam.dist, terrainY };
  }

  function renderFrame(t, explicitDt = null, snapCam = false) {
    if (stopped) return;
    const { w, h, dpr } = ensureSize();
    const aspect = w / h;

    // Initialize or rewind simulation if needed
    if (!simInitialized || (fixed && t < lastSimTime - 0.001)) {
      simInitialized = true;
      lastSimTime = 0;
      geoPhase = 0;
      const initChoreo = evalChoreography(0);
      const initFovY = mix(0.72, 0.80, initChoreo.fly);
      const initTanHalfY = Math.tan(initFovY * 0.5);
      const initCam = computeCamera(0, initChoreo, true, 0);
      const initGeoRate = computeGeoRate(initCam.dist);
      const initNear = Math.max(0.2, initCam.eye[1] * 0.004);
      const initVP = mat4ViewProj(initCam.eye, initCam.focus, [0, 1, 0], initFovY, aspect, initNear, 24000.0);
      writeUniforms(0, 1 / 60, w, h, dpr, initChoreo, initVP, initCam.eye, initTanHalfY, aspect, computeActiveSteps(0), true, initGeoRate, 0);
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
        const gpS = computeFixedGeoPhase(ts);
        const fovS = mix(0.72, 0.80, ch.fly);
        const tanS = Math.tan(fovS * 0.5);
        const cPos = computeCamera(ts, ch, true, gpS);
        const grS = computeGeoRate(cPos.dist);
        const nearS = Math.max(0.2, cPos.eye[1] * 0.004);
        const vpS = mat4ViewProj(cPos.eye, cPos.focus, [0, 1, 0], fovS, aspect, nearS, 24000.0);
        writeUniforms(ts, Math.min(stepDt, 1 / 45), w, h, dpr, ch, vpS, cPos.eye, tanS, aspect, computeActiveSteps(ts), false, grS, gpS);
        const subEnc = device.createCommandEncoder();
        encodeSimStep(subEnc, false, 2);
        device.queue.submit([subEnc.finish()]);
      }
    }

    const dtSim = clamp(deltaT > 0 ? deltaT : 1 / 60, 0.002, 0.033);
    lastSimTime = t;

    // Advance continuous glacial Chladni harmonic drift during live mode
    if (!fixed && deltaT > 0) {
      const clampedDt = Math.min(deltaT, 0.05);
      // Majestic glacial drift (~15s per harmonic eigenmode)
      harmonicAutoPhase += clampedDt * 0.068;
    }

    const choreo = evalChoreography(t);
    const geoRateNow = computeGeoRate(fixed || snapCam ? goalCamDistForFly(choreo.fly) : cam.dist);
    if (fixed) {
      geoPhase = computeFixedGeoPhase(t);
    } else if (deltaT > 0) {
      geoPhase += Math.min(deltaT, 0.05) * geoRateNow;
    }

    const fovY = mix(0.72, 0.80, choreo.fly);
    const tanHalfY = Math.tan(fovY * 0.5);
    const { eye, focus, dist, terrainY } = computeCamera(t, choreo, snapCam || fixed, geoPhase);
    const geoRate = computeGeoRate(dist);
    const nearPlane = Math.max(0.2, eye[1] * 0.004);
    const vp = mat4ViewProj(eye, focus, [0, 1, 0], fovY, aspect, nearPlane, 24000.0);
    lastVP = { eye, right: vp.right, up: vp.up, fwd: vp.fwd, tanHalfY, aspect };

    window.duneMotionState = {
      simTime: t,
      fly: choreo.fly,
      altM: Math.max(0, eye[1]),
      camY: eye[1],
      terrainY,
      clearanceM: eye[1] - terrainY,
      camDist: dist,
      geoRate,
      geoPhase,
      harmonicPhase: choreo.harmonicPhase,
      harmonicM: choreo.harmonic.m,
      harmonicN: choreo.harmonic.n,
      harmonicSign: choreo.harmonic.sign,
      modeBlend: choreo.modeBlend,
      morphDur: choreo.morphDur,
      isMobile,
      meshRes: MESH_RES,
      grainCount: GRAIN_COUNT,
      msaaSamples: MSAA_SAMPLES,
      shadowSteps: SHADOW_STEPS,
    };

    const steps = computeActiveSteps(t);
    writeUniforms(t, dtSim, w, h, dpr, choreo, vp, eye, tanHalfY, aspect, steps, false, geoRate, geoPhase);

    const enc = device.createCommandEncoder();

    // 1. Neural Avalanche Field + Chladni FVM Substeps + Sand Grains Physics (skipped at high km altitude)
    const activeGrains = (isMobile && choreo.quakeAmp < 0.02 && choreo.fly < 0.15)
      ? Math.floor((GRAIN_COUNT * 5) / 12)
      : GRAIN_COUNT;
    if (choreo.fly <= 0.85) {
      const hasActiveSteps = steps[0][2] > 0.01 || steps[1][2] > 0.01 || steps[2][2] > 0.01;
      const chladniSubsteps = choreo.quakeAmp < 0.015 ? (isMobile ? 0 : 1) : (isMobile ? 1 : 2);
      encodeSimStep(enc, hasActiveSteps || !isMobile, chladniSubsteps, activeGrains);
    }

    // 2. Render Golden-Hour Sky + Multi-Kilometer Chladni Sahara + Close-Up Grains & Spray
    const view = context.getCurrentTexture().createView();
    const colorAttachment = msaaColor
      ? {
          view: msaaColor.createView(),
          resolveTarget: view,
          loadOp: 'clear',
          storeOp: 'discard',
          clearValue: { r: 0.08, g: 0.07, b: 0.12, a: 1 },
        }
      : {
          view,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0.08, g: 0.07, b: 0.12, a: 1 },
        };
    const rpass = enc.beginRenderPass({
      colorAttachments: [colorAttachment],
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
      rpass.draw(6, activeGrains);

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
  window.duneSetQuake = (active, hIdx = null) => {
    if (hIdx !== null) {
      const target = ((hIdx % HARMONICS.length) + HARMONICS.length) % HARMONICS.length;
      harmonicOffsetFrom = target - harmonicAutoPhase;
      harmonicOffsetTo = target - harmonicAutoPhase;
      harmonicNudgeStart = simTime - HARMONIC_NUDGE_DUR;
    }
    manualMode = active ? 'quake' : 'closeup';
    manualQuakeStart = simTime - (active ? 6.0 : 0);
    modeShockTime = simTime - 5.5;
    updateQuakeButton(active);
  };
  window.duneSetHarmonic = (hIdx) => {
    const curOffset = currentHarmonicOffset(simTime);
    const target = ((hIdx % HARMONICS.length) + HARMONICS.length) % HARMONICS.length;
    harmonicOffsetFrom = curOffset;
    harmonicOffsetTo = target - harmonicAutoPhase;
    harmonicNudgeStart = simTime;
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
