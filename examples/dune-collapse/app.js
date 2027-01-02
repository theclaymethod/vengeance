import { openCanvas } from '../../web/gpu.js';
import {
  FloatingOrigin,
  packMultiscaleUniforms,
  quinticSmoothstep,
} from '../../web/multiscale.js';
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
  maxMobilePixels: 165_000,
  mobileDprMin: 0.58,
  mobileDprMax: 0.65,
  desktopDprMax: 2.0,
};
const initialScaleInfo = mobileRenderScale(window, {
  ...MOBILE_OPTS,
  forceMobile: fixed ? false : null,
});
const isMobile = !fixed && initialScaleInfo.isMobile;

// Desert world extents (meters):
//   Continuous 5-octave logarithmic Powers-of-Ten range: 0.3 m -> 30,000 m (30 km)
const HALF_X = 28.0;
const HALF_Z = 28.0;
const DIST_MIN = 0.3;
const DIST_MAX = 30000.0;
const LOG_DIST_MIN = Math.log(DIST_MIN);
const LOG_DIST_MAX = Math.log(DIST_MAX);
const FIELD_RES = isMobile ? 64 : 160;
const CHLADNI_RES = isMobile ? 128 : 256;
const MESH_RES = isMobile ? 144 : 280;
const GRAIN_COUNT = isMobile ? 8192 : 32768;
const SPRAY_COUNT = isMobile ? 480 : 1600;
const MSAA_SAMPLES = isMobile ? 1 : 4;
const SHADOW_STEPS = isMobile ? 4 : 6;

// 2D Chladni standing-wave eigenmodes (continuous harmonic drift)
const HARMONICS = [
  { m: 2, n: 3, sign: 1 },
  { m: 3, n: 5, sign: -1 },
  { m: 4, n: 7, sign: 1 },
  { m: 5, n: 8, sign: -1 },
];

// Perpetual living cycle (seconds):
// Continuous logarithmic Powers-of-Ten sweep: 0.3 m -> 14 m -> 200 m -> 3 km -> 24 km -> 0.3 m
const CYCLE_LEN = 32.0;
const AVALANCHE_DUR = 5.6;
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

// ---------------------------------------------------------------------------
// Analytical Terrain Mirror of scene.wgsl (exact origin anchor + 0-clip floor)
// ---------------------------------------------------------------------------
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
  const sp = 0.5 * (d + Math.sqrt(d * d + 0.0012));
  const sn = 0.5 * (-d + Math.sqrt(d * d + 0.0012));
  const lee = 0.662 * sp - (0.0155 * sp * sp) / (1 + 0.065 * sp);
  const wind = 0.265 * sn + (0.011 * sn * sn) / (1 + 0.045 * sn);
  const ad = Math.abs(d);
  const sm = smoothstep(2, 10, ad);
  const wave = 0.14 * Math.sin(x * 0.27 + z * 0.19) * sm;
  return Math.max(h0 - lee - wind + wave, -2.5);
}

function tectonicCurlJS(px, py, phase) {
  const d1x = 0.9511, d1y = 0.3090;
  const d2x = -0.4150, d2y = 0.9098;
  const d3x = -0.7660, d3y = -0.6428;
  const a1 = px * d1x + py * d1y + phase * 0.12;
  const a2 = (px * d2x + py * d2y) * 1.43 - phase * 0.09 + 1.7;
  const a3 = (px * d3x + py * d3y) * 2.17 + phase * 0.07 - 2.3;
  const c1 = Math.cos(a1);
  const c2 = 0.55 * 1.43 * Math.cos(a2);
  const s3 = -0.28 * 2.17 * Math.sin(a3);
  const dSdx = c1 * d1x + c2 * d2x + s3 * d3x;
  const dSdy = c1 * d1y + c2 * d2y + s3 * d3y;
  return [dSdy, -dSdx];
}

function evalChladniRosetteJS(x, z, scaleM, m, n, sgn, warpAmt, gp) {
  const normScale = scaleM * Math.max((m + n) * 0.20, 0.8);
  const ux = x / normScale;
  const uz = z / normScale;
  const [w1x, w1y] = tectonicCurlJS(ux * 0.95, uz * 0.95, gp);
  const pwx = ux + w1x * warpAmt + gp * 0.014;
  const pwz = uz + w1y * warpAmt + gp * 0.008;

  const r = Math.hypot(pwx, pwz);
  const theta = Math.atan2(pwz, pwx);
  const kr = r * 1.35;
  const twist = 0.30 * Math.sin(kr * 0.65 + gp * 0.05);
  const ang = theta + twist;
  const radialFade = smoothstep(0.06, 0.50, r);
  const psiRad = (
    Math.cos(m * kr * 0.52 - 0.30) * Math.cos(n * ang)
    + sgn * Math.cos(n * kr * 0.38 + 0.45) * Math.cos(m * ang + 0.6)
  ) * 0.52;

  const p1 = (pwx * 0.9659 + pwz * 0.2588) * Math.PI * 0.42;
  const p2 = (pwx * 0.2588 + pwz * 0.9659) * Math.PI * 0.42;
  const p3 = (pwx * -0.7071 + pwz * 0.7071) * Math.PI * 0.42;
  const psiTri = (
    Math.cos(m * p1) * Math.cos(n * p2)
    + sgn * Math.cos(n * p2) * Math.cos(m * p3)
    + 0.40 * Math.cos((n - m) * p3 + 0.5) * Math.cos(m * p1 - 0.4)
  ) * 0.44;

  const rosetteW = radialFade * (0.52 + 0.32 * Math.exp(-r * 0.18));
  return clamp(mix(psiTri, psiRad, rosetteW), -1.0, 1.0);
}

function ridgedCrestJS(psi, pExp, asymAmt) {
  const absP = Math.sqrt(psi * psi + 0.0020);
  const side = psi / Math.sqrt(psi * psi + 0.022);
  const shaped = clamp(absP * (1.0 + asymAmt * side), 0.0, 1.0);
  const ridge = Math.pow(1.0 - shaped, pExp);
  const pan = smoothstep(0.24, 0.03, ridge);
  return [ridge, pan];
}

function macroTerrainRawJS(x, z, camDist, hm, quakeAmp, gp, regShockRadius, shockAmp) {
  const rWorld = Math.hypot(x, z);
  const oct5W = quinticSmoothstep(80.0, 800.0, Math.max(camDist, rWorld * 0.4));
  let r5 = 0.0;
  let h5 = 0.0;
  if (oct5W > 0.001) {
    const psi5 = evalChladniRosetteJS(x, z, 16500.0, 2.0, 3.0, 1.0, 0.42, gp * 0.20);
    [r5] = ridgedCrestJS(psi5, 3.10, 0.34);
    h5 = r5 * 310.0 * oct5W;
  }

  const psi4 = evalChladniRosetteJS(x, z, 2400.0, hm.m, hm.n, hm.sign, 0.34, gp);
  const [r4] = ridgedCrestJS(psi4, 2.85, 0.38);
  const qBoost = 0.72 + 0.28 * smoothstep(0.0, 1.0, quakeAmp);
  const h4 = r4 * (165.0 + 70.0 * r5) * qBoost;

  const oct3AltFade = 1.0 - quinticSmoothstep(650.0, 2800.0, camDist);
  let h3 = 0.0;
  if (oct3AltFade > 0.005) {
    const psi3 = evalChladniRosetteJS(x, z, 130.0, hm.m + 1.0, hm.n + 1.0, -hm.sign, 0.28, gp * 1.15);
    const [r3] = ridgedCrestJS(psi3, 2.60, 0.40);
    const panCalm = mix(1.0, 0.12 + 0.88 * smoothstep(0.05, 0.45, r4), quinticSmoothstep(220.0, 1200.0, camDist));
    h3 = r3 * (24.0 + 12.0 * r4) * oct3AltFade * panCalm;
  }

  let shockH = 0.0;
  if (shockAmp > 0.01 && regShockRadius > 1.0) {
    const dr = rWorld - regShockRadius;
    shockH = shockAmp * Math.exp(-(dr * dr) / (580.0 * 580.0)) * Math.sin(dr * 0.010) * 22.0;
  }
  return h5 + h4 + h3 + shockH;
}

function evalContinuousHarmonic(phase) {
  const len = HARMONICS.length;
  const wrapped = ((phase % len) + len) % len;
  const i0 = Math.floor(wrapped);
  const i1 = (i0 + 1) % len;
  const frac = wrapped - i0;
  const s = mix(frac, smootherstep(0.0, 1.0, frac), 0.52);
  const h0 = HARMONICS[i0];
  const h1 = HARMONICS[i1];
  return {
    m: mix(h0.m, h1.m, s),
    n: mix(h0.n, h1.n, s),
    sign: mix(h0.sign, h1.sign, s),
  };
}

function estTerrainY(x, z, camDist, quakeAmp, hm, geoPhaseVal, regShockRadius, shockAmp, originAnchor) {
  const r = Math.hypot(x, z);
  const macroW = quinticSmoothstep(14.0, 58.0, r);
  const altMacro = quinticSmoothstep(85.0, 420.0, camDist);
  const wMacro = Math.max(macroW, altMacro);

  let h = 0.0;
  const heroCradle = mix(0.28, 1.0, quinticSmoothstep(24.0, 110.0, r));
  if (wMacro > 0.999) {
    const rawM = macroTerrainRawJS(x, z, camDist, hm, quakeAmp, geoPhaseVal, regShockRadius, shockAmp) - originAnchor;
    h = rawM * heroCradle + 6.5 - (1.0 - heroCradle) * 5.2;
  } else if (wMacro < 0.001) {
    h = baseDuneHeight(x, z);
  } else {
    const rawM = macroTerrainRawJS(x, z, camDist, hm, quakeAmp, geoPhaseVal, regShockRadius, shockAmp) - originAnchor;
    const hmVal = rawM * heroCradle + 6.5 - (1.0 - heroCradle) * 5.2;
    h = mix(baseDuneHeight(x, z), hmVal, wMacro);
  }
  // Conservative basalt clearance margin far from epicenter
  if (r > 550.0) {
    h += 32.0;
  }
  return h;
}

function maxTerrainAround(x, z, camDist, choreo, geoPhaseVal, originAnchor) {
  let maxY = estTerrainY(
    x, z, camDist, choreo.quakeAmp, choreo.harmonic,
    geoPhaseVal, choreo.regShockRadius, choreo.shockAmp, originAnchor,
  );
  const pad = clamp(camDist * 0.08, 0.15, 160.0);
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const ty = estTerrainY(
      x + Math.cos(ang) * pad,
      z + Math.sin(ang) * pad,
      camDist,
      choreo.quakeAmp,
      choreo.harmonic,
      geoPhaseVal,
      choreo.regShockRadius,
      choreo.shockAmp,
      originAnchor,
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
  const [binResp, metaResp, msWgslResp, duneWgslResp, sceneWgslResp] = await Promise.all([
    fetch('dune.int8.bin'),
    fetch('dune.json'),
    fetch('../../web/multiscale.wgsl'),
    fetch('dune.wgsl'),
    fetch('scene.wgsl'),
  ]);
  if (!binResp.ok || !metaResp.ok || !msWgslResp.ok || !duneWgslResp.ok || !sceneWgslResp.ok) {
    throw Error('Failed to load neural dune assets');
  }
  const [binBuf, meta, msWgsl, duneWgsl, sceneWgsl] = await Promise.all([
    binResp.arrayBuffer(),
    metaResp.json(),
    msWgslResp.text(),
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

  return { unpacked, meta, code: msWgsl + '\n' + duneWgsl + '\n' + sceneWgsl };
}

async function start() {
  if (!navigator.gpu) {
    throw Error('WebGPU required');
  }

  const [{ device, format, context }, assets] = await Promise.all([
    openCanvas(canvas, fail, { powerPreference: 'high-performance' }),
    loadNeuralWeights(),
  ]);

  const module = device.createShaderModule({ code: assets.code, label: 'dune-5oct-chladni' });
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

  // Uniform Params buffer: 88 floats = 352 bytes (72 core + 16 Blood MultiscaleUniforms)
  const uniformBuf = device.createBuffer({
    size: 352,
    usage: U.UNIFORM | U.COPY_DST,
  });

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

  // Blood-backed FloatingOrigin (jitter-free Float64 rebasing across 0.3 m -> 30 km)
  const floatingOrigin = new FloatingOrigin({ threshold: 64.0 });

  // Hero close-up anchor on sunlit dune crest / slip-face (z = 2.8)
  const heroZ = 2.8;
  const heroX = ridgeX(heroZ) + 0.35;
  const heroY = baseDuneHeight(heroX, heroZ) + 0.06;

  let cam = { yaw: 0.16, pitch: 0.165, dist: 14.0, focus: [heroX, heroY, heroZ] };
  let userOffset = { yaw: 0, pitch: 0, distScale: 1.0 };
  let pinnedDist = null; // Optional exact distance override via window.duneSetDist()

  let simTime = 0;
  let geoPhase = 0;
  let lastSimTime = -1;
  let lastWall = performance.now();
  let lastVP = null;
  let readIdx = 0;
  let simInitialized = false;

  // Scale-coupled geological time dilation ("Bigger => slower, grander Sahara inertia"):
  //   0.3-14 m close-up -> geoRate = 1.000
  //   3,000 m           -> geoRate ≈ 0.030
  //  30,000 m           -> geoRate ≈ 0.015
  function computeGeoRate(camDist) {
    const scaleRatio = Math.max(camDist / 14.0, 1.0);
    return clamp(Math.pow(scaleRatio, -0.65), 0.015, 1.0);
  }

  function distForZoomU(zoomU) {
    if (pinnedDist !== null) {
      return clamp(pinnedDist, DIST_MIN, DIST_MAX);
    }
    const baseDist = Math.exp(mix(LOG_DIST_MIN, LOG_DIST_MAX, clamp(zoomU, 0, 1)));
    return clamp(baseDist * userOffset.distScale, DIST_MIN, DIST_MAX);
  }

  function zoomUForDist(d) {
    return clamp((Math.log(clamp(d, DIST_MIN, DIST_MAX)) - LOG_DIST_MIN) / (LOG_DIST_MAX - LOG_DIST_MIN), 0, 1);
  }

  function fixedZoomUAt(s) {
    // Smooth continuous logarithmic Powers-of-Ten curve (0.3 m -> 14 m -> 200 m -> 3 km -> 24 km)
    // Zero snaps, zero two-stage jump!
    const u = clamp(s / 5.0, 0, 1);
    return mix(0.0, 0.98, quinticSmoothstep(0.0, 1.0, u) * 0.55 + u * 0.45);
  }

  function computeFixedGeoPhase(t) {
    if (t <= 0) return 0;
    const steps = 48;
    const h = t / steps;
    let sum = 0;
    for (let i = 0; i <= steps; i++) {
      const s = i * h;
      let zu = fixedZoomUAt(s);
      if (manualMode === 'closeup') zu = zoomUForDist(14.0);
      else if (manualMode === 'quake') zu = zoomUForDist(3200.0);
      const r = computeGeoRate(distForZoomU(zu));
      const w = (i === 0 || i === steps) ? 0.5 : 1.0;
      sum += w * r;
    }
    return sum * h;
  }

  // manualMode: 'auto' | 'closeup' | 'quake'
  let manualMode = 'auto';
  let manualQuakeStart = -100;
  let modeShockTime = -100;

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
  const presetZ = [3.2, 0.8, 5.4, -1.6];

  function updateQuakeButton(active) {
    quakeBtn?.setAttribute('aria-pressed', String(active));
  }

  function triggerStep(zCenter, strength = 0.96) {
    const zClamped = clamp(zCenter, -10.5, 10.5);
    manualSteps.unshift({ z: zClamped, t0: simTime, strength });
    if (manualSteps.length > 3) manualSteps.pop();
  }

  stepBtn?.addEventListener('click', () => {
    pinnedDist = null;
    manualMode = 'closeup';
    updateQuakeButton(false);
    const z = presetZ[stepCycleIndex++ % presetZ.length];
    triggerStep(z, 0.96);
  });

  quakeBtn?.addEventListener('click', () => {
    pinnedDist = null;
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
      pinnedDist = null;
      manualMode = 'quake';
      manualQuakeStart = simTime;
      updateQuakeButton(true);
    }
  });

  resetBtn?.addEventListener('click', () => {
    pinnedDist = null;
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
    userOffset.pitch = clamp(userOffset.pitch + dy * 0.0040, -0.10, 0.75);
  });

  canvas.addEventListener('pointerup', e => {
    if (!dragging) return;
    dragging = false;
    if (!moved && lastVP && cam.dist < 60.0) {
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
      for (let dist = 0.2; dist < 44.0; dist += 0.25) {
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
      triggerStep(hitZ !== null ? hitZ : 2.6, 0.96);
    }
  });

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    if (pinnedDist !== null) {
      pinnedDist = clamp(pinnedDist * Math.exp(e.deltaY * 0.0014), DIST_MIN, DIST_MAX);
    } else {
      userOffset.distScale = clamp(userOffset.distScale * Math.exp(e.deltaY * 0.0014), 0.02, 200.0);
    }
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

  function evalChoreography(t) {
    let zoomU = 0;
    let quakeAmp = 0;
    let shockRadius = -10;
    let regShockRadius = 0;
    let shockAmp = 0;
    let modeShock = 0;
    let tremor = 0;
    let orbitYaw = 0;
    let harmonicPhase = 0;

    if (fixed) {
      zoomU = fixedZoomUAt(t);
      quakeAmp = smoothstep(0.90, 2.40, t);
      if (t >= 1.10 && t <= 3.60) {
        const qt = (t - 1.10) / 2.50;
        shockRadius = qt * 30.0;
        regShockRadius = quinticSmoothstep(0.0, 1.0, qt) * 6200.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * mix(0.14, 0.06, zoomU);
      }
      if (manualMode === 'closeup') {
        zoomU = zoomUForDist(14.0);
        quakeAmp = 0;
        shockAmp = 0;
        tremor = 0;
      } else if (manualMode === 'quake') {
        zoomU = zoomUForDist(3200.0);
        quakeAmp = 1;
      }
      orbitYaw = quinticSmoothstep(2.4, 5.0, t) * 0.012;
      harmonicPhase = smoothstep(1.20, 5.00, t) * 1.15 + currentHarmonicOffset(t);
    } else if (manualMode === 'closeup') {
      zoomU = zoomUForDist(14.0);
      quakeAmp = 0;
      harmonicPhase = harmonicAutoPhase + currentHarmonicOffset(t);
    } else if (manualMode === 'quake') {
      const qAge = Math.max(0, t - manualQuakeStart);
      zoomU = mix(zoomUForDist(14.0), zoomUForDist(3200.0), quinticSmoothstep(0.0, 3.2, qAge));
      quakeAmp = smoothstep(0.0, 1.2, qAge);
      const shockDur = mix(2.6, 5.2, zoomU);
      if (qAge < shockDur) {
        const qt = qAge / shockDur;
        shockRadius = qt * 32.0;
        regShockRadius = quinticSmoothstep(0.0, 1.0, qt) * 6400.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * mix(0.14, 0.06, zoomU);
      }
      const mAge = Math.max(0, t - modeShockTime);
      const waveDur = HARMONIC_NUDGE_DUR * 1.08;
      if (mAge < waveDur) {
        const mt = mAge / waveDur;
        modeShock = 1.0 - quinticSmoothstep(0.0, 1.0, mt);
        regShockRadius = Math.max(regShockRadius, quinticSmoothstep(0.0, 1.0, mt) * 6800.0);
        shockAmp = Math.max(shockAmp, Math.sin(mt * Math.PI) * 0.65);
        tremor = Math.max(tremor, modeShock * mix(0.10, 0.05, zoomU));
      }
      orbitYaw = geoPhase * 0.024;
      harmonicPhase = harmonicAutoPhase + currentHarmonicOffset(t);
    } else {
      // Perpetual living 32s logarithmic Powers-of-Ten sweep (0.3 m -> 24 km -> 0.3 m)
      const cyc = ((t % CYCLE_LEN) + CYCLE_LEN) % CYCLE_LEN;
      const pullOut = quinticSmoothstep(2.5, 21.0, cyc);
      const returnIn = 1.0 - quinticSmoothstep(26.5, 31.6, cyc);
      zoomU = pullOut * returnIn * 0.96;

      const qUp = smoothstep(4.0, 10.0, cyc);
      const qDown = 1.0 - smoothstep(26.0, 29.0, cyc);
      quakeAmp = qUp * qDown;

      if (cyc >= 5.5 && cyc <= 11.5) {
        const qt = (cyc - 5.5) / 6.0;
        shockRadius = qt * 34.0;
        regShockRadius = quinticSmoothstep(0.0, 1.0, qt) * 6400.0;
        shockAmp = Math.sin(qt * Math.PI);
        tremor = Math.sin(qt * Math.PI) * mix(0.14, 0.06, zoomU);
      }

      orbitYaw = smoothstep(10.0, 26.5, cyc) * 0.032;
      harmonicPhase = harmonicAutoPhase + currentHarmonicOffset(t);
      updateQuakeButton(quakeAmp > 0.35);
    }

    if (pinnedDist !== null) {
      zoomU = zoomUForDist(pinnedDist);
      quakeAmp = smoothstep(35.0, 600.0, pinnedDist);
    }

    const harmonic = evalContinuousHarmonic(harmonicPhase);
    return {
      zoomU,
      quakeAmp,
      shockRadius,
      regShockRadius,
      shockAmp,
      modeShock,
      tremor,
      harmonic,
      harmonicPhase,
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
      const tau = clamp(0.24 + t * 0.34, 0.0, 1.0);
      const heal = t > 2.8 ? Math.max(0, 1.0 - (t - 2.8) / 0.8) : 1.0;
      out[slot++] = [3.2, tau, 0.96, heal];
    } else {
      const cyc = ((t % CYCLE_LEN) + CYCLE_LEN) % CYCLE_LEN;
      const age = cyc - 0.5;
      if (age > 0 && age < AVALANCHE_DUR + HEAL_DUR) {
        const tau = Math.min(age / AVALANCHE_DUR, 1.0);
        const heal = age > AVALANCHE_DUR ? Math.max(0, 1.0 - (age - AVALANCHE_DUR) / HEAL_DUR) : 1.0;
        out[slot++] = [3.2, tau, 0.96, heal];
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

  // Low raking golden-hour Sahara sun: exact 10 deg elevation for architectural shadow valleys
  const SUN_ELEV = (10.0 * Math.PI) / 180.0;
  const SUN_AZIM = -2.76; // rakes cleanly across crest & nodal walls from left-rear
  const SUN_DIR = [
    Math.cos(SUN_ELEV) * Math.cos(SUN_AZIM),
    Math.sin(SUN_ELEV),
    Math.cos(SUN_ELEV) * Math.sin(SUN_AZIM),
  ];

  const uData = new Float32Array(88); // 352 bytes (72 core + 16 Blood MultiscaleUniforms)

  function writeUniforms(
    t, dtSim, dpr, choreo, vp, eye, tanHalfY, aspect, steps, resetFlag,
    geoRateVal, geoPhaseVal, camDist, meshMaxR, originAnchor,
  ) {
    const hm = choreo.harmonic;
    const altM = Math.max(0, eye[1]);

    uData.set([eye[0], eye[1], eye[2], t], 0);
    uData.set([vp.right[0], vp.right[1], vp.right[2], tanHalfY * aspect], 4);
    uData.set([vp.up[0], vp.up[1], vp.up[2], tanHalfY], 8);
    uData.set([vp.fwd[0], vp.fwd[1], vp.fwd[2], aspect], 12);
    uData.set([SUN_DIR[0], SUN_DIR[1], SUN_DIR[2], geoPhaseVal * 1.15], 16);
    uData.set(vp.m, 20);
    uData.set(steps[0], 36);
    uData.set(steps[1], 40);
    uData.set(steps[2], 44);
    uData.set([HALF_X, HALF_Z, dpr, dtSim], 48);
    uData.set([hm.m, hm.n, hm.sign, choreo.quakeAmp], 52);
    uData.set([choreo.shockRadius, choreo.shockAmp, choreo.modeShock, resetFlag ? 1.0 : 0.0], 56);
    uData.set([choreo.zoomU, altM, camDist, meshMaxR], 60);
    uData.set([originAnchor, geoPhaseVal * 0.25, 1.0, choreo.regShockRadius], 64);
    uData.set([geoRateVal, geoPhaseVal, geoPhaseVal * 0.42, SHADOW_STEPS], 68);

    // Pack Blood MultiscaleUniforms at float offset 72 (bytes 288..352)
    packMultiscaleUniforms(uData, 72, {
      origin: floatingOrigin,
      altitudeM: altM,
      distanceM: camDist,
      aux: choreo.zoomU,
    });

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

  function computeCamera(t, choreo, snap, geoPhaseVal, originAnchor) {
    const goalDist = distForZoomU(choreo.zoomU);
    const distU = zoomUForDist(goalDist);

    // Continuous logarithmic yaw & focus transition (zero 00:02 snap!)
    // Pitch stays in 0.155..0.185 rad (~9-10.6 deg) so 25-30% deep-gradient sky frames the upper third!
    const yawT = quinticSmoothstep(0.18, 0.88, distU);
    const focusT = quinticSmoothstep(0.28, 0.72, distU);

    const goalYaw = mix(0.06, 0.56 + choreo.orbitYaw, yawT) + userOffset.yaw;
    const goalPitch = clamp(
      mix(0.115, 0.175, smoothstep(0.0, 0.85, distU)) + userOffset.pitch,
      0.08,
      1.15,
    );

    const goalFocus = [
      mix(heroX + 0.15, 0.0, focusT),
      mix(heroY + 0.35, 6.5, focusT),
      mix(heroZ, 0.0, focusT),
    ];

    const alpha = snap ? 1.0 : 0.14;
    cam.yaw += (goalYaw - cam.yaw) * alpha;
    cam.pitch += (goalPitch - cam.pitch) * alpha;
    cam.dist = Math.exp(
      Math.log(Math.max(cam.dist, DIST_MIN))
      + (Math.log(goalDist) - Math.log(Math.max(cam.dist, DIST_MIN))) * alpha,
    );
    cam.focus[0] += (goalFocus[0] - cam.focus[0]) * alpha;
    cam.focus[1] += (goalFocus[1] - cam.focus[1]) * alpha;
    cam.focus[2] += (goalFocus[2] - cam.focus[2]) * alpha;

    // Scale-coupled ambient drift (serene monumental steadiness at km altitude)
    const driftAmp = mix(1.0, 0.10, distU);
    const driftYaw = fixed ? 0 : 0.018 * driftAmp * Math.sin(geoPhaseVal * 0.20);
    const driftPitch = fixed ? 0 : 0.006 * driftAmp * Math.sin(geoPhaseVal * 0.16 + 0.8);

    const shakeScale = mix(0.04, 1.8, distU);
    const shakeX = choreo.tremor * shakeScale * (Math.sin(geoPhaseVal * 40.0) * 0.65 + Math.cos(geoPhaseVal * 70.0) * 0.35);
    const shakeY = choreo.tremor * shakeScale * (Math.cos(geoPhaseVal * 44.0) * 0.55 + Math.sin(geoPhaseVal * 78.0) * 0.45);

    const yaw = cam.yaw + driftYaw;
    const pitch = cam.pitch + driftPitch;
    const focus = [cam.focus[0] + shakeX * 0.3, cam.focus[1] + shakeY * 0.2, cam.focus[2]];
    const eye = [
      focus[0] + cam.dist * Math.sin(yaw) * Math.cos(pitch) + shakeX,
      focus[1] + cam.dist * Math.sin(pitch) + shakeY,
      focus[2] + cam.dist * Math.cos(yaw) * Math.cos(pitch),
    ];

    // Strict analytical ground-clearance floor (0 clipping across 0.3 m -> 30 km)
    // Preserves 25-30% sky horizon framing by lifting focus proportionally when needed!
    const terrainY = maxTerrainAround(eye[0], eye[2], cam.dist, choreo, geoPhaseVal, originAnchor);
    const clearanceFloor = clamp(cam.dist * 0.16, 0.14, 140.0);
    if (eye[1] < terrainY + clearanceFloor) {
      const lift = (terrainY + clearanceFloor) - eye[1];
      eye[1] += lift;
      focus[1] += lift * 0.85;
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
      const initDist = distForZoomU(initChoreo.zoomU);
      const initAnchor = macroTerrainRawJS(0, 0, initDist, initChoreo.harmonic, initChoreo.quakeAmp, 0, 0, 0);
      const initFovY = 0.72;
      const initTanHalfY = Math.tan(initFovY * 0.5);
      const initCam = computeCamera(0, initChoreo, true, 0, initAnchor);
      const initGeoRate = computeGeoRate(initCam.dist);
      floatingOrigin.update(initCam.eye[0], initCam.eye[1], initCam.eye[2]);
      const eyeLocal = Array.from(floatingOrigin.localPos);
      const focusLocal = Array.from(floatingOrigin.worldToLocal(initCam.focus[0], initCam.focus[1], initCam.focus[2]));
      const initMeshR = clamp(initCam.dist * 3.8 + 8500.0, 8500.0, 98000.0);
      const initNear = clamp(initCam.dist * 0.008, 0.02, 40.0);
      const initFar = Math.max(initMeshR * 1.4, 42000.0);
      const initVP = mat4ViewProj(eyeLocal, focusLocal, [0, 1, 0], initFovY, aspect, initNear, initFar);
      writeUniforms(
        0, 1 / 60, dpr, initChoreo, initVP, initCam.eye, initTanHalfY, aspect,
        computeActiveSteps(0), true, initGeoRate, 0, initCam.dist, initMeshR, initAnchor,
      );
      const initEnc = device.createCommandEncoder();
      encodeSimStep(initEnc, true, 1);
      device.queue.submit([initEnc.finish()]);
    }

    const deltaT = explicitDt !== null ? explicitDt : Math.max(0, t - lastSimTime);
    if (fixed && deltaT > 0.045) {
      const nSteps = Math.min(40, Math.max(1, Math.round(deltaT * 30)));
      const stepDt = deltaT / nSteps;
      for (let s = 1; s < nSteps; s++) {
        const ts = lastSimTime + stepDt * s;
        const ch = evalChoreography(ts);
        if (distForZoomU(ch.zoomU) > 45.0) continue;
        const gpS = computeFixedGeoPhase(ts);
        const dS = distForZoomU(ch.zoomU);
        const ancS = macroTerrainRawJS(0, 0, dS, ch.harmonic, ch.quakeAmp, gpS, ch.regShockRadius, ch.shockAmp);
        const fovS = 0.72;
        const tanS = Math.tan(fovS * 0.5);
        const cPos = computeCamera(ts, ch, true, gpS, ancS);
        const grS = computeGeoRate(cPos.dist);
        floatingOrigin.update(cPos.eye[0], cPos.eye[1], cPos.eye[2]);
        const eLoc = Array.from(floatingOrigin.localPos);
        const fLoc = Array.from(floatingOrigin.worldToLocal(cPos.focus[0], cPos.focus[1], cPos.focus[2]));
        const mRS = clamp(cPos.dist * 3.8 + 8500.0, 8500.0, 98000.0);
        const nearS = clamp(cPos.dist * 0.008, 0.02, 40.0);
        const vpS = mat4ViewProj(eLoc, fLoc, [0, 1, 0], fovS, aspect, nearS, Math.max(mRS * 1.4, 42000.0));
        writeUniforms(
          ts, Math.min(stepDt, 1 / 45), dpr, ch, vpS, cPos.eye, tanS, aspect,
          computeActiveSteps(ts), false, grS, gpS, cPos.dist, mRS, ancS,
        );
        const subEnc = device.createCommandEncoder();
        encodeSimStep(subEnc, true, 1);
        device.queue.submit([subEnc.finish()]);
      }
    }

    const dtSim = clamp(deltaT > 0 ? deltaT : 1 / 60, 0.002, 0.033);
    lastSimTime = t;

    if (!fixed && deltaT > 0) {
      harmonicAutoPhase += Math.min(deltaT, 0.05) * 0.068;
    }

    const choreo = evalChoreography(t);
    const geoRateNow = computeGeoRate(fixed || snapCam ? distForZoomU(choreo.zoomU) : cam.dist);
    if (fixed) {
      geoPhase = computeFixedGeoPhase(t);
    } else if (deltaT > 0) {
      geoPhase += Math.min(deltaT, 0.05) * geoRateNow;
    }

    const estDist = fixed || snapCam ? distForZoomU(choreo.zoomU) : cam.dist;
    const originAnchor = macroTerrainRawJS(
      0, 0, estDist, choreo.harmonic, choreo.quakeAmp, geoPhase, choreo.regShockRadius, choreo.shockAmp,
    );

    const fovY = 0.72;
    const tanHalfY = Math.tan(fovY * 0.5);
    const { eye, focus, dist, terrainY } = computeCamera(t, choreo, snapCam || fixed, geoPhase, originAnchor);
    const geoRate = computeGeoRate(dist);

    // Blood FloatingOrigin rebase -> camera-relative local ViewProj (zero Float32 jitter at 30 km!)
    floatingOrigin.update(eye[0], eye[1], eye[2]);
    const eyeLocal = Array.from(floatingOrigin.localPos);
    const focusLocal = Array.from(floatingOrigin.worldToLocal(focus[0], focus[1], focus[2]));
    const meshMaxR = clamp(dist * 3.8 + 8500.0, 8500.0, 98000.0);
    const nearPlane = clamp(dist * 0.008, 0.02, 40.0);
    const farPlane = Math.max(meshMaxR * 1.4, 42000.0);
    const vp = mat4ViewProj(eyeLocal, focusLocal, [0, 1, 0], fovY, aspect, nearPlane, farPlane);
    lastVP = { eye, right: vp.right, up: vp.up, fwd: vp.fwd, tanHalfY, aspect };

    window.duneMotionState = {
      simTime: t,
      zoomU: choreo.zoomU,
      altM: Math.max(0, eye[1]),
      camY: eye[1],
      terrainY,
      clearanceM: eye[1] - terrainY,
      camDist: dist,
      meshMaxR,
      rebaseCount: floatingOrigin.rebaseCount,
      geoRate,
      geoPhase,
      harmonicPhase: choreo.harmonicPhase,
      harmonicM: choreo.harmonic.m,
      harmonicN: choreo.harmonic.n,
      harmonicSign: choreo.harmonic.sign,
      isMobile,
      meshRes: MESH_RES,
      grainCount: GRAIN_COUNT,
      msaaSamples: MSAA_SAMPLES,
      shadowSteps: SHADOW_STEPS,
    };

    const steps = computeActiveSteps(t);
    writeUniforms(
      t, dtSim, dpr, choreo, vp, eye, tanHalfY, aspect,
      steps, false, geoRate, geoPhase, dist, meshMaxR, originAnchor,
    );

    const enc = device.createCommandEncoder();

    // 1. Close-range compute passes (skip cleanly once camera climbs past 45 m)
    const activeGrains = (isMobile && choreo.quakeAmp < 0.02)
      ? Math.floor((GRAIN_COUNT * 7) / 10)
      : GRAIN_COUNT;
    if (dist <= 45.0) {
      const hasActiveSteps = steps[0][2] > 0.01 || steps[1][2] > 0.01 || steps[2][2] > 0.01;
      const chladniSubsteps = choreo.quakeAmp < 0.02 ? 0 : (isMobile ? 1 : 2);
      encodeSimStep(enc, hasActiveSteps || !isMobile, chladniSubsteps, activeGrains);
    }

    // 2. Render Deep-Gradient Desert Sky + 5-Octave Ridged Chladni Sahara + Octave 1 Micro-Grains
    const view = context.getCurrentTexture().createView();
    const colorAttachment = msaaColor
      ? {
          view: msaaColor.createView(),
          resolveTarget: view,
          loadOp: 'clear',
          storeOp: 'discard',
          clearValue: { r: 0.06, g: 0.05, b: 0.11, a: 1 },
        }
      : {
          view,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0.06, g: 0.05, b: 0.11, a: 1 },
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

    if (dist < 36.0) {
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

  // Deterministic cinema & octave verification hooks
  window.duneFrame = (t) => {
    simTime = t;
    renderFrame(t, null, true);
  };
  window.duneSetDist = (distM, opts = {}) => {
    pinnedDist = distM === null ? null : clamp(Number(distM), DIST_MIN, DIST_MAX);
    if (typeof opts.yaw === 'number') userOffset.yaw = opts.yaw;
    if (typeof opts.pitch === 'number') userOffset.pitch = opts.pitch;
    if (opts.step) triggerStep(opts.stepZ ?? 3.2, 0.98);
    if (typeof opts.time === 'number') simTime = opts.time;
    renderFrame(simTime, 1 / 60, true);
  };
  window.duneSync = () => device.queue.onSubmittedWorkDone();
  window.duneTriggerStep = (z = 3.2) => triggerStep(z, 0.96);
  window.duneSetQuake = (active, hIdx = null) => {
    pinnedDist = null;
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
