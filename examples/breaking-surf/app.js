// Breaking Surf — Relic Mode 2 4,920 B INT8 Neural Surf Showcase
// WebGPU only. Loads surf.int8.bin (4,920 B) -> bakes 32x16x64 LUT -> renders scene.wgsl.

const canvas = document.querySelector('canvas');
const output = document.querySelector('output');
const nav = document.querySelector('nav');
const curlInput = document.querySelector('#curl');
const viewButtons = [...document.querySelectorAll('button[data-view]')];

const params = new URLSearchParams(location.search);
const isFixed = params.has('fixed');

const state = {
  view: ['barrel', 'lineup', 'lip'].includes(params.get('view')) ? params.get('view') : 'barrel',
  curlPhase: Number.isFinite(parseFloat(params.get('curl')))
    ? Math.min(1, Math.max(0, parseFloat(params.get('curl'))))
    : 0.58,
  yaw: 0,
  pitch: 0,
  time: 0,
  dragging: false,
  lastX: 0,
  lastY: 0,
};

if (curlInput) curlInput.value = String(Math.round(state.curlPhase * 100));

function syncButtons() {
  for (const btn of viewButtons) {
    btn.setAttribute('aria-pressed', String(btn.dataset.view === state.view));
  }
}
syncButtons();

function showError(msg) {
  output.hidden = false;
  output.textContent = msg;
  nav.hidden = true;
}

function normalize3(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function computeCamera(t) {
  const sway = Math.sin(t * 0.72) * 0.08;
  const bob = Math.sin(t * 1.15) * 0.045;

  let pos, target, fov, roll = 0, mode = 0;

  if (state.view === 'lineup') {
    mode = 1;
    fov = 48 * (Math.PI / 180);
    pos = [-4.2 + Math.sin(t * 0.35) * 0.35, 1.65 + bob * 1.4, 21.2 + Math.cos(t * 0.28) * 0.5];
    target = [0.25, 1.25, 7.2];
  } else if (state.view === 'lip') {
    mode = 2;
    fov = 56 * (Math.PI / 180);
    pos = [-0.48 + sway * 0.5, 0.92 + bob, 6.2];
    target = [-0.92, 1.56, 14.8];
    roll = 0.065 + Math.sin(t * 0.8) * 0.02;
  } else {
    // Default: Inside Barrel — tucked deep in the hollow turquoise tube looking toward the golden exit
    mode = 0;
    fov = 64 * (Math.PI / 180);
    pos = [0.18 + sway, 0.94 + bob, 2.2];
    target = [0.42 + sway * 0.35, 1.32 + bob * 0.25, 16.5];
    roll = 0.045 + Math.sin(t * 0.65) * 0.02;
  }

  let fwd = normalize3([target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]]);

  // Apply interactive drag yaw/pitch
  if (state.yaw !== 0 || state.pitch !== 0) {
    const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
    const rx = fwd[0] * cy + fwd[2] * sy;
    const rz = -fwd[0] * sy + fwd[2] * cy;
    const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    fwd = normalize3([rx * cp, fwd[1] * cp + sp, rz * cp]);
  }

  const worldUp = [Math.sin(roll), Math.cos(roll), 0];
  const right = normalize3(cross3(fwd, worldUp));
  const up = normalize3(cross3(right, fwd));
  return { pos, fwd, right, up, fov, mode };
}

async function init() {
  if (!navigator.gpu) {
    showError('WebGPU required');
    return;
  }

  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    showError('WebGPU required');
    return;
  }

  const device = await adapter.requestDevice();
  let lost = false;
  device.lost.then(() => {
    lost = true;
    showError('WebGPU device lost. Reload to restore.');
  });

  const ctx = canvas.getContext('webgpu');
  if (!ctx) {
    showError('WebGPU required');
    return;
  }

  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  // Load 4,920 B Relic Mode 2 INT8 neural surf weights + WGSL shaders in parallel
  const [weightsRes, surfWgslRes, sceneWgslRes] = await Promise.all([
    fetch('./surf.int8.bin', { cache: 'no-store' }),
    fetch('./surf.wgsl', { cache: 'no-store' }),
    fetch('./scene.wgsl', { cache: 'no-store' }),
  ]);
  if (!weightsRes.ok || !surfWgslRes.ok || !sceneWgslRes.ok) {
    throw Error('Failed to load Breaking Surf assets');
  }

  const [packedBuf, surfWgsl, sceneWgsl] = await Promise.all([
    weightsRes.arrayBuffer(),
    surfWgslRes.text(),
    sceneWgslRes.text(),
  ]);

  const packed = new Uint8Array(packedBuf);
  if (packed.length !== 4920) {
    throw Error(`Invalid surf.int8.bin size: expected 4920, got ${packed.length}`);
  }

  // Decode INT8 weights (offset-128, /160.0) into uniform buffer
  const decodedWeights = Float32Array.from(packed, (x) => (x - 128) / 160.0);
  const weightBuffer = device.createBuffer({
    size: decodedWeights.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(weightBuffer, 0, decodedWeights);

  // 32x16x64 rgba16float 3D LUT texture baked once from Relic 4,920 B INT8 field
  const surfLut = device.createTexture({
    size: [32, 16, 64],
    dimension: '3d',
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });

  const [bakeModule, sceneModule] = [
    device.createShaderModule({ label: 'surf.wgsl', code: surfWgsl }),
    device.createShaderModule({ label: 'scene.wgsl', code: sceneWgsl }),
  ];

  // Check shader compilation diagnostics explicitly
  const [bakeInfo, sceneInfo] = await Promise.all([
    bakeModule.getCompilationInfo(),
    sceneModule.getCompilationInfo(),
  ]);
  for (const info of [bakeInfo, sceneInfo]) {
    for (const m of info.messages) {
      if (m.type === 'error') throw Error(`WGSL error (${m.lineNum}:${m.linePos}): ${m.message}`);
    }
  }

  const [bakePipeline, renderPipeline] = await Promise.all([
    device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: bakeModule, entryPoint: 'bakeSurfLut' },
    }),
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module: sceneModule, entryPoint: 'vs' },
      fragment: { module: sceneModule, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    }),
  ]);

  // Dispatch startup compute bake of the 4,920 B neural surf field into surfLut
  {
    const bakeBind = device.createBindGroup({
      layout: bakePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: weightBuffer } },
        { binding: 1, resource: surfLut.createView() },
      ],
    });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(bakePipeline);
    pass.setBindGroup(0, bakeBind);
    pass.dispatchWorkgroups(8, 4, 16);
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  const uniformData = new Float32Array(20);
  const uniformBuffer = device.createBuffer({
    size: uniformData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    addressModeW: 'clamp-to-edge',
  });

  const renderBind = device.createBindGroup({
    layout: renderPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: surfLut.createView() },
      { binding: 2, resource: sampler },
    ],
  });

  function resize() {
    const dpr = isFixed ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  resize();
  window.addEventListener('resize', resize);

  function renderAt(tSec) {
    if (lost) return;
    resize();
    state.time = tSec;
    const cam = computeCamera(tSec);

    uniformData[0] = canvas.width;
    uniformData[1] = canvas.height;
    uniformData[2] = tSec;
    uniformData[3] = state.curlPhase;

    uniformData[4] = cam.pos[0];
    uniformData[5] = cam.pos[1];
    uniformData[6] = cam.pos[2];
    uniformData[7] = cam.fov;

    uniformData[8] = cam.fwd[0];
    uniformData[9] = cam.fwd[1];
    uniformData[10] = cam.fwd[2];
    uniformData[11] = cam.mode;

    uniformData[12] = cam.right[0];
    uniformData[13] = cam.right[1];
    uniformData[14] = cam.right[2];
    uniformData[15] = 1.0;

    uniformData[16] = cam.up[0];
    uniformData[17] = cam.up[1];
    uniformData[18] = cam.up[2];
    uniformData[19] = 0.165; // Golden-hour sun elevation

    device.queue.writeBuffer(uniformBuffer, 0, uniformData);

    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: ctx.getCurrentTexture().createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0.02, g: 0.09, b: 0.12, a: 1 },
        },
      ],
    });
    pass.setPipeline(renderPipeline);
    pass.setBindGroup(0, renderBind);
    pass.draw(3);
    pass.end();
    device.queue.submit([enc.finish()]);
  }

  // Deterministic frame hook for examples/cinema/capture.mjs & verification
  window.surfFrame = async (tSec = 0) => {
    renderAt(Number(tSec) || 0);
    await device.queue.onSubmittedWorkDone();
  };
  window.surfState = state;
  window.surfReady = true;

  // Wire UI controls
  for (const btn of viewButtons) {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      state.yaw = 0;
      state.pitch = 0;
      syncButtons();
      if (isFixed) renderAt(state.time);
    });
  }

  curlInput?.addEventListener('input', () => {
    state.curlPhase = Number(curlInput.value) / 100;
    if (isFixed) renderAt(state.time);
  });

  // Interactive drag-to-look on canvas
  canvas.addEventListener('pointerdown', (e) => {
    state.dragging = true;
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.dragging) return;
    const dx = e.clientX - state.lastX;
    const dy = e.clientY - state.lastY;
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    state.yaw = Math.max(-0.85, Math.min(0.85, state.yaw - dx * 0.0045));
    state.pitch = Math.max(-0.48, Math.min(0.52, state.pitch - dy * 0.0038));
    if (isFixed) renderAt(state.time);
  });
  const endDrag = (e) => {
    state.dragging = false;
    try { canvas.releasePointerCapture?.(e.pointerId); } catch {}
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // Ready: hide loading text and show minimal controls
  output.hidden = true;
  nav.hidden = false;

  if (isFixed) {
    renderAt(0);
    await device.queue.onSubmittedWorkDone();
    return;
  }

  let rafId = 0;
  let t0 = performance.now();
  const loop = (now) => {
    rafId = 0;
    if (document.hidden || lost) return;
    renderAt((now - t0) * 0.001);
    rafId = requestAnimationFrame(loop);
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    } else if (!rafId && !lost) {
      t0 = performance.now() - state.time * 1000;
      rafId = requestAnimationFrame(loop);
    }
  });

  rafId = requestAnimationFrame(loop);
}

init().catch((err) => {
  showError(err?.message || 'WebGPU required');
  console.error(err);
});
