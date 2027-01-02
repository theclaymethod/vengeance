import { openCanvas } from '../../web/gpu.js';

const canvas = document.querySelector('canvas');
const outputEl = document.querySelector('output');
const stepBtn = document.querySelector('#step');
const pauseBtn = document.querySelector('#pause');
const resetBtn = document.querySelector('#reset');

const params = new URLSearchParams(location.search);
const fixed = params.has('fixed');

// Dune world extents (meters): X in [-28, +28], Z in [-28, +28]
const HALF_X = 28.0;
const HALF_Z = 28.0;
const FIELD_RES = 160;
const MESH_RES = 256;
const SPRAY_COUNT = 2400;
const MSAA_SAMPLES = 4;

// Perpetual living cycle (seconds):
//   0.0 - 1.5s : pristine razor ridge + windward sand drift
//   1.5 - 9.3s : footstep indent -> Drucker-Prager slip-face avalanche cascade
//   9.3 - 12.0s: wind-healed ripples
const CYCLE_LEN = 12.0;
const AUTO_STEP_START = 1.5;
const AVALANCHE_DUR = 7.8;
const HEAL_DUR = 2.7;

let stopped = false;

function fail(error) {
  stopped = true;
  outputEl.textContent = error?.message || String(error);
  outputEl.hidden = false;
  console.error(error);
}

// Analytic ridge helper (matches scene.wgsl exactly for click raycasting)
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
  const t = Math.max(0, Math.min(1, (ad - 2) / 8));
  const sm = t * t * (3 - 2 * t);
  const wave = 0.14 * Math.sin(x * 0.27 + z * 0.19) * sm;
  return Math.max(h0 - lee - wind + wave, -2.5);
}

// Column-major 4x4 perspective * lookAt matrix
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

  // Camera-space translation (vz = dot(fwd, p - eye) > 0 in front of camera)
  const tx = -(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2]);
  const ty = -(camUp[0] * eye[0] + camUp[1] * eye[1] + camUp[2] * eye[2]);
  const tz = -(fwd[0] * eye[0] + fwd[1] * eye[1] + fwd[2] * eye[2]);

  const a = f / aspect;
  const d = -near * fn;

  // Column-major mat4x4f for WebGPU clip space (z in [0, w], w = +vz)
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

  // Unpack exact 2,400 INT8 weights into 600 vec4f floats using per-tensor scales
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

  const module = device.createShaderModule({ code: assets.code, label: 'dune-collapse' });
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

  // Uniform Params buffer: 5*vec4 (80) + mat4 (64) + 3*vec4 (48) + vec4 (16) = 208 bytes
  const uniformBuf = device.createBuffer({
    size: 208,
    usage: U.UNIFORM | U.COPY_DST,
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
  const fieldSampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });

  const [computePipe, skyPipe, dunePipe, sprayPipe] = await Promise.all([
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'update_field' },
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
      vertex: { module, entryPoint: 'spray_vs' },
      fragment: {
        module,
        entryPoint: 'spray_fs',
        targets: [{
          format,
          blend: {
            color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'triangle-list' },
      multisample: { count: MSAA_SAMPLES },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less' },
    }),
  ]);

  const computeBG = device.createBindGroup({
    layout: computePipe.getBindGroupLayout(0),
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

  const duneBG = device.createBindGroup({
    layout: dunePipe.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 3, resource: fieldView },
      { binding: 4, resource: fieldSampler },
    ],
  });

  const sprayBG = device.createBindGroup({
    layout: sprayPipe.getBindGroupLayout(0),
    entries: [
      { binding: 1, resource: { buffer: uniformBuf } },
      { binding: 3, resource: fieldView },
      { binding: 4, resource: fieldSampler },
    ],
  });

  // Camera & interactive avalanche state:
  // Iconic Sossusvlei 50/50 split-light hero framing:
  // sunlit windward POM ripples on left, sweeping S-curve razor crest through center,
  // deep indigo-violet shadowed slip face + unobstructed footstep avalanche on right,
  // deep cobalt-to-apricot golden-hour Sahara sky above.
  const defaultCam = { yaw: 0.06, pitch: 0.21, dist: 14.2 };
  let cam = { ...defaultCam };
  let targetCam = { ...defaultCam };
  let paused = false;
  let simTime = 0;
  let lastWall = performance.now();
  let lastVP = null;

  // User-triggered footsteps: { z, t0, strength }
  const manualSteps = [];
  let stepCycleIndex = 0;
  const presetZ = [3.6, 0.8, 5.8, -1.8];

  function triggerStep(zCenter, strength = 0.94) {
    const zClamped = Math.max(-10.5, Math.min(10.5, zCenter));
    manualSteps.unshift({ z: zClamped, t0: simTime, strength });
    if (manualSteps.length > 3) manualSteps.pop();
  }

  stepBtn?.addEventListener('click', () => {
    const z = presetZ[stepCycleIndex++ % presetZ.length];
    triggerStep(z, 0.95);
    if (paused) {
      paused = false;
      pauseBtn.textContent = 'Pause';
      pauseBtn.setAttribute('aria-pressed', 'false');
    }
  });

  pauseBtn?.addEventListener('click', () => {
    paused = !paused;
    pauseBtn.textContent = paused ? 'Play' : 'Pause';
    pauseBtn.setAttribute('aria-pressed', String(paused));
  });

  resetBtn?.addEventListener('click', () => {
    targetCam = { ...defaultCam };
  });

  // Pointer orbit + click-to-step on the dune ridge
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
    targetCam.yaw = Math.max(-0.45, Math.min(1.25, targetCam.yaw - dx * 0.0045));
    targetCam.pitch = Math.max(0.10, Math.min(0.68, targetCam.pitch + dy * 0.0038));
  });

  canvas.addEventListener('pointerup', e => {
    if (!dragging) return;
    dragging = false;
    if (!moved && lastVP) {
      // Raycast click onto dune heightfield to place a footstep on the ridge!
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
      for (let t = 1.0; t < 42.0; t += 0.25) {
        const px = eye[0] + dir[0] * t;
        const py = eye[1] + dir[1] * t;
        const pz = eye[2] + dir[2] * t;
        if (Math.abs(px) <= HALF_X && Math.abs(pz) <= HALF_Z) {
          if (py <= baseDuneHeight(px, pz) + 0.15) {
            hitZ = pz;
            break;
          }
        }
      }
      triggerStep(hitZ !== null ? hitZ : -0.6, 0.96);
    }
  });

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    targetCam.dist = Math.max(8.5, Math.min(23.0, targetCam.dist * Math.exp(e.deltaY * 0.0012)));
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

  function computeActiveSteps(t) {
    const out = [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ];
    let slot = 0;

    // 1. Perpetual living cycle auto-footstep (always active unless user has 3 manual steps)
    const cyc = ((t % CYCLE_LEN) + CYCLE_LEN) % CYCLE_LEN;
    const age = cyc - AUTO_STEP_START;
    if (age > 0) {
      const tau = Math.min(age / AVALANCHE_DUR, 1.0);
      const heal = age > AVALANCHE_DUR
        ? Math.max(0, 1.0 - (age - AVALANCHE_DUR) / HEAL_DUR)
        : 1.0;
        const zAuto = 3.6;
      out[slot++] = [zAuto, tau, 0.95, heal];
    }

    // 2. Interactive manual footsteps
    for (let i = 0; i < manualSteps.length && slot < 3; i++) {
      const ms = manualSteps[i];
      const mAge = t - ms.t0;
      if (mAge >= 0 && mAge < AVALANCHE_DUR + HEAL_DUR) {
        const tau = Math.min(mAge / AVALANCHE_DUR, 1.0);
        const heal = mAge > AVALANCHE_DUR
          ? Math.max(0, 1.0 - (mAge - AVALANCHE_DUR) / HEAL_DUR)
          : 1.0;
        out[slot++] = [ms.z, tau, ms.strength, heal];
      }
    }
    return out;
  }

  const uData = new Float32Array(52); // 208 bytes

  function renderFrame(t) {
    if (stopped) return;
    const { w, h, dpr } = ensureSize();
    const aspect = w / h;

    // Smooth camera damping + subtle golden-hour breathing (disabled in ?fixed)
    cam.yaw += (targetCam.yaw - cam.yaw) * 0.12;
    cam.pitch += (targetCam.pitch - cam.pitch) * 0.12;
    cam.dist += (targetCam.dist - cam.dist) * 0.12;

    const driftYaw = fixed ? 0 : 0.045 * Math.sin(t * 0.22);
    const driftPitch = fixed ? 0 : 0.015 * Math.sin(t * 0.17 + 0.8);

    const yaw = cam.yaw + driftYaw;
    const pitch = cam.pitch + driftPitch;
    const focus = [0.6, 5.2, 0.2];
    const eye = [
      focus[0] + cam.dist * Math.sin(yaw) * Math.cos(pitch),
      focus[1] + cam.dist * Math.sin(pitch),
      focus[2] + cam.dist * Math.cos(yaw) * Math.cos(pitch),
    ];

    const fovY = 0.72; // ~41 deg cinematic telephoto-normal lens
    const tanHalfY = Math.tan(fovY * 0.5);
    const vp = mat4ViewProj(eye, focus, [0, 1, 0], fovY, aspect, 0.2, 160.0);
    lastVP = { eye, right: vp.right, up: vp.up, fwd: vp.fwd, tanHalfY, aspect };

    // Low golden-hour Sahara sun raking across the windward flank (-X) onto the knife-edge crest!
    // Elevation ~ 11.8 deg -> razor-sharp shadow plunges down the +X slip face!
    const sunRaw = [-0.94, 0.21, -0.26];
    const sunLen = Math.hypot(sunRaw[0], sunRaw[1], sunRaw[2]);
    const sun = [sunRaw[0] / sunLen, sunRaw[1] / sunLen, sunRaw[2] / sunLen];

    const steps = computeActiveSteps(t);

    // Pack Params uniform buffer
    uData.set([eye[0], eye[1], eye[2], t], 0);
    uData.set([vp.right[0], vp.right[1], vp.right[2], tanHalfY * aspect], 4);
    uData.set([vp.up[0], vp.up[1], vp.up[2], tanHalfY], 8);
    uData.set([vp.fwd[0], vp.fwd[1], vp.fwd[2], aspect], 12);
    uData.set([sun[0], sun[1], sun[2], t * 1.15], 16);
    uData.set(vp.m, 20);
    uData.set(steps[0], 36);
    uData.set(steps[1], 40);
    uData.set(steps[2], 44);
    uData.set([HALF_X, HALF_Z, dpr, 1 / h], 48);

    device.queue.writeBuffer(uniformBuf, 0, uData);

    const enc = device.createCommandEncoder();

    // 1. Evaluate 2,400 B INT8 Neural Avalanche Field into 160x160 RGBA16F grid
    const cpass = enc.beginComputePass();
    cpass.setPipeline(computePipe);
    cpass.setBindGroup(0, computeBG);
    cpass.dispatchWorkgroups(Math.ceil(FIELD_RES / 8), Math.ceil(FIELD_RES / 8), 1);
    cpass.end();

    // 2. Render Golden-Hour Sky + Displaced Hero Dune + Backlit Saltation Spray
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
    rpass.setBindGroup(0, duneBG);
    rpass.setVertexBuffer(0, vertBuf);
    rpass.setIndexBuffer(idxBuf, 'uint32');
    rpass.drawIndexed(indices.length);

    rpass.setPipeline(sprayPipe);
    rpass.setBindGroup(0, sprayBG);
    rpass.draw(6, SPRAY_COUNT);

    rpass.end();
    device.queue.submit([enc.finish()]);
  }

  // Deterministic cinema / verification hook
  window.duneFrame = (t) => {
    simTime = t;
    renderFrame(t);
  };
  window.duneSync = () => device.queue.onSubmittedWorkDone();
  window.duneTriggerStep = (z = -0.6) => triggerStep(z, 0.96);
  window.duneMeta = assets.meta;
  window.duneReady = true;

  outputEl.hidden = true;
  document.querySelector('nav')?.removeAttribute('hidden');

  if (fixed) {
    renderFrame(0.8);
    return;
  }

  function loop(now) {
    if (stopped) return;
    const dt = Math.min(0.05, Math.max(0, (now - lastWall) * 0.001));
    lastWall = now;
    if (!document.hidden) {
      if (!paused) simTime += dt;
      renderFrame(simTime);
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

start().catch(fail);
