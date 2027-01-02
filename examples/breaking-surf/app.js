// Breaking Surf — 4-Act Continuous WebGPU Showcase
// Act 1: Underwater Neural Caustics -> Act 2: Surface Breach + Drone Surf (4,920 B Relic INT8)
// Act 3: Procedural PBR+POM Basalt Sea Cliff + Blood 0.0.30 Zero-Import WASM Warrior
// Act 4: DBZ / One-Punch Man Shockwave — Part the Seas & Blow Open the Clouds

const canvas = document.querySelector('canvas');
const output = document.querySelector('output');
const nav = document.querySelector('nav');
const actionButtons = [...document.querySelectorAll('button[data-action]')];

const params = new URLSearchParams(location.search);
const isFixed = params.has('fixed');

const WARRIOR_POS = [-11.0, 9.25, 24.4];
const WARRIOR_YAW = 0.284; // faces (+0.28, 0, +0.96) across the open ocean

const state = {
  mode: params.get('mode') === 'roar' ? 'roar' : 'sequence', // 'sequence' | 'punch' | 'roar'
  curlPhase: Number.isFinite(parseFloat(params.get('curl')))
    ? Math.min(1, Math.max(0, parseFloat(params.get('curl'))))
    : 0.62,
  yaw: 0,
  pitch: 0,
  time: 0,
  seqOrigin: 0,
  dragging: false,
  lastX: 0,
  lastY: 0,
};

function syncButtons() {
  for (const btn of actionButtons) {
    const act = btn.dataset.action;
    const pressed =
      (act === 'replay' && state.mode === 'sequence') ||
      (act === 'punch' && state.mode === 'punch') ||
      (act === 'roar' && state.mode === 'roar');
    btn.setAttribute('aria-pressed', String(pressed));
  }
}
syncButtons();

function showError(msg) {
  output.hidden = false;
  output.textContent = msg;
  nav.hidden = true;
}

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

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

// Evaluate continuous 4-act choreography for both deterministic `?fixed` (0..6.0s, peaking at 4.2..5.0s)
// and perpetual live mode (16.0s loop, or direct Punch/Roar trigger).
function evaluateTimeline(tSec) {
  let act1End, act2End, act3End, loopDur;
  let localT;

  if (isFixed) {
    act1End = 1.35;
    act2End = 2.75;
    act3End = 3.85;
    loopDur = 6.0;
    localT = clamp(tSec, 0, loopDur);
  } else if (state.mode === 'punch' || state.mode === 'roar') {
    // Interactive Punch / Roar trigger: start right at cliff warrior wind-up (0.9s) -> explosive shockwave!
    act1End = 0.0;
    act2End = 0.0;
    act3End = 0.95;
    loopDur = 7.5;
    localT = (tSec - state.seqOrigin) % loopDur;
    if (localT < 0) localT += loopDur;
  } else {
    act1End = 3.5;
    act2End = 7.0;
    act3End = 10.0;
    loopDur = 16.0;
    localT = (tSec - state.seqOrigin) % loopDur;
    if (localT < 0) localT += loopDur;
  }

  let pos, target, fovDeg = 58, roll = 0;
  let actIdx = 0;
  let breachAmt = 0;
  let punchPhase = 0;
  let roarPhase = 0;
  let chargeGlow = 0;
  let shockProg = 0;
  const shockMode = state.mode === 'roar' ? 1.0 : 0.0;
  let windGust = 0.55;

  const sway = Math.sin(tSec * 0.9) * 0.06;
  const bob = Math.sin(tSec * 1.4) * 0.04;

  if (localT < act1End) {
    // ACT 1: Underwater Neural Caustics -> rising smoothly to breach the surface
    const u = localT / Math.max(0.001, act1End);
    actIdx = u;
    const rise = smoothstep(0.62, 1.0, u);
    const pSub = [-0.35 + Math.sin(u * 3.2) * 0.25, mix(-2.15, -1.65, u), mix(3.2, 6.2, u)];
    const pBreach = [0.15, 0.02, 4.2];
    pos = mix3(pSub, pBreach, rise * rise);
    const tSub = [0.25, mix(-1.45, -0.35, u), mix(12.0, 15.5, u)];
    const tBreach = [0.35, 1.25, 15.5];
    target = mix3(tSub, tBreach, rise);
    fovDeg = mix(66, 62, rise);
    breachAmt = smoothstep(0.84, 1.0, u);
  } else if (localT < act2End) {
    // ACT 2: Surface Breach -> Low Sweeping FPV Drone Surf inside the 4,920 B FLIP Barrel
    const u = (localT - act1End) / Math.max(0.001, act2End - act1End);
    actIdx = 1.0 + u;
    breachAmt = 1.0 - smoothstep(0.0, 0.16, u);

    if (u < 0.72) {
      const k = u / 0.72;
      pos = [
        mix(0.16, 0.42, k) + sway,
        mix(0.88, 1.28, k) + bob,
        mix(3.2, 12.8, k),
      ];
      target = [
        mix(0.38, 0.55, k),
        mix(1.26, 1.55, k),
        mix(15.5, 22.0, k),
      ];
      fovDeg = 63;
      roll = 0.055 + Math.sin(k * Math.PI) * 0.04;
    } else {
      // Sweep out of the barrel exit & bank upward toward the basalt sea cliff
      const k = smoothstep(0.72, 1.0, u);
      pos = mix3([0.42, 1.28, 12.8], [-6.8, 6.4, 19.4], k);
      target = mix3([0.55, 1.55, 22.0], [-10.6, 10.0, 24.4], k);
      fovDeg = mix(63, 54, k);
      roll = mix(0.055, -0.04, k);
    }
  } else if (localT < act3End) {
    // ACT 3: Procedural PBR+POM Basalt Sea Cliff + Blood 0.0.30 WASM Warrior Hero Reveal & Wind-up
    const u = (localT - act2End) / Math.max(0.001, act3End - act2End);
    actIdx = 2.0 + u;
    const arrive = smoothstep(0.0, 0.35, u);

    // Sweeping dramatic 3/4 hero framing showing the jagged basalt cliff edge AND warrior silhouette
    const pStart = state.mode === 'sequence' ? [-6.8, 6.4, 19.4] : [-14.2, 10.6, 20.6];
    const pHero = [-14.2 + Math.sin(u * 2.2) * 0.35, 10.65 + Math.cos(u * 1.8) * 0.12, 20.5 + u * 0.55];
    pos = mix3(pStart, pHero, arrive);

    const tStart = [-10.6, 10.0, 24.4];
    const tHero = [-8.8, 10.45, 28.8];
    target = mix3(tStart, tHero, smoothstep(0.0, 0.5, u));
    fovDeg = mix(54, 52, smoothstep(0.3, 1.0, u));
    roll = mix(-0.04, 0.0, arrive);

    // Coiled martial arts wind-up & gathering fist energy
    const windup = smoothstep(0.32, 0.98, u);
    if (shockMode > 0.5) {
      roarPhase = windup * 0.38;
    } else {
      punchPhase = windup * 0.46;
    }
    chargeGlow = smoothstep(0.42, 0.98, u);
    windGust = 0.65 + 0.75 * windup;
  } else {
    // ACT 4: DBZ / One-Punch Man Shockwave — Part the Seas & Blow Open the Clouds + Multi-Scale Pullback!
    const u = (localT - act3End) / Math.max(0.001, loopDur - act3End);
    actIdx = 3.0 + u;

    // Explosive strike right at Act 4 onset -> colossal expanding shockwave!
    if (shockMode > 0.5) {
      roarPhase = 0.38 + smoothstep(0.0, 0.18, u) * 0.62;
    } else {
      punchPhase = 0.46 + smoothstep(0.0, 0.14, u) * 0.54;
    }

    // Fast shockwave expansion so by t=4.2..5.0s in ?fixed (u=0.16..0.54) the parted sea & clouds are massive!
    shockProg = Math.pow(u, 0.78) * 1.35 + smoothstep(0.0, 0.06, u) * 0.10;
    chargeGlow = Math.max(0, 1.0 - smoothstep(0.08, 0.42, u));
    windGust = 1.65 - 0.65 * smoothstep(0.25, 1.0, u);

    // Logarithmic multi-scale pullback with zero jitter:
    // Frames BOTH the heroic warrior on the basalt cliff AND the parted ocean trench + parted storm cloud canyon!
    const pull = Math.log1p(u * 6.5) / Math.log1p(6.5);
    const pClose = [-14.2, 10.75, 21.05];
    const pWide = [-26.5, 25.5, 4.0];
    pos = mix3(pClose, pWide, pull);

    const tClose = [-8.4, 10.4, 29.5];
    const tWide = [11.0, 17.5, 108.0];
    target = mix3(tClose, tWide, pull);

    fovDeg = mix(52, 64, pull);
    // Subtle crisp impact camera micro-impulse that settles cleanly (zero sustained jitter)
    const impulse = Math.exp(-u * 18.0) * Math.sin(u * 55.0) * 0.08;
    pos[1] += impulse;
  }

  let fwd = normalize3([target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]]);

  // Interactive drag-to-orbit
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

  return {
    pos,
    fwd,
    right,
    up,
    fov: fovDeg * (Math.PI / 180),
    actIdx,
    breachAmt,
    punchPhase,
    roarPhase,
    chargeGlow,
    shockProg,
    shockMode,
    windGust,
  };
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

  // Load 4,920 B Relic Mode 2 INT8 neural surf weights, WGSL shaders, and Blood 0.0.30 zero-import warrior.wasm
  const [weightsRes, surfWgslRes, sceneWgslRes, wasmRes] = await Promise.all([
    fetch('./surf.int8.bin', { cache: 'no-store' }),
    fetch('./surf.wgsl', { cache: 'no-store' }),
    fetch('./scene.wgsl', { cache: 'no-store' }),
    fetch('./warrior/warrior.wasm', { cache: 'no-store' }),
  ]);
  if (!weightsRes.ok || !surfWgslRes.ok || !sceneWgslRes.ok || !wasmRes.ok) {
    throw Error('Failed to load Breaking Surf assets');
  }

  const [packedBuf, surfWgsl, sceneWgsl, wasmBytes] = await Promise.all([
    weightsRes.arrayBuffer(),
    surfWgslRes.text(),
    sceneWgslRes.text(),
    wasmRes.arrayBuffer(),
  ]);

  const packed = new Uint8Array(packedBuf);
  if (packed.length !== 4920) {
    throw Error(`Invalid surf.int8.bin size: expected 4920, got ${packed.length}`);
  }

  // Instantiate zero-import Blood 0.0.30 WASM Warrior module
  const wasmModule = await WebAssembly.compile(wasmBytes);
  if (WebAssembly.Module.imports(wasmModule).length !== 0) {
    throw Error('warrior.wasm must have zero WebAssembly imports');
  }
  const wasmInstance = await WebAssembly.instantiate(wasmModule);
  const warriorExports = wasmInstance.exports;
  const wasmPagePtr = warriorExports.memory.grow(1) * 65536;
  const MAX_CAPSULES = 44;
  const capsuleOut = new Float32Array(warriorExports.memory.buffer, wasmPagePtr, MAX_CAPSULES * 12);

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

  const uniformData = new Float32Array(28); // 7 * vec4f
  const uniformBuffer = device.createBuffer({
    size: uniformData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });

  const capsuleBuffer = device.createBuffer({
    size: MAX_CAPSULES * 12 * 4,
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
      { binding: 3, resource: { buffer: capsuleBuffer } },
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
    const frame = evaluateTimeline(tSec);

    // Step Blood 0.0.30 WASM Warrior skeleton + billowing cape cloth physics
    const capCount = warriorExports.step_warrior(
      wasmPagePtr,
      capsuleOut.length,
      tSec,
      frame.punchPhase,
      frame.roarPhase,
      frame.windGust,
    );
    if (capCount > 0) {
      device.queue.writeBuffer(capsuleBuffer, 0, capsuleOut);
    }

    uniformData[0] = canvas.width;
    uniformData[1] = canvas.height;
    uniformData[2] = tSec;
    uniformData[3] = state.curlPhase;

    uniformData[4] = frame.pos[0];
    uniformData[5] = frame.pos[1];
    uniformData[6] = frame.pos[2];
    uniformData[7] = frame.fov;

    uniformData[8] = frame.fwd[0];
    uniformData[9] = frame.fwd[1];
    uniformData[10] = frame.fwd[2];
    uniformData[11] = frame.breachAmt;

    uniformData[12] = frame.right[0];
    uniformData[13] = frame.right[1];
    uniformData[14] = frame.right[2];
    uniformData[15] = frame.shockProg;

    uniformData[16] = frame.up[0];
    uniformData[17] = frame.up[1];
    uniformData[18] = frame.up[2];
    uniformData[19] = frame.shockMode;

    uniformData[20] = frame.actIdx;
    uniformData[21] = frame.chargeGlow;
    uniformData[22] = 0.19; // Golden-hour sun elevation
    uniformData[23] = capCount > 0 ? capCount : 0;

    uniformData[24] = WARRIOR_POS[0];
    uniformData[25] = WARRIOR_POS[1];
    uniformData[26] = WARRIOR_POS[2];
    uniformData[27] = WARRIOR_YAW;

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

  // Wire clean 320px-safe bottom pill controls: Punch, Roar, Replay
  for (const btn of actionButtons) {
    btn.addEventListener('click', () => {
      const act = btn.dataset.action;
      state.yaw = 0;
      state.pitch = 0;
      if (act === 'punch') {
        state.mode = 'punch';
        state.seqOrigin = state.time;
      } else if (act === 'roar') {
        state.mode = 'roar';
        state.seqOrigin = state.time;
      } else {
        state.mode = 'sequence';
        state.seqOrigin = state.time;
      }
      syncButtons();
      if (isFixed) renderAt(state.time);
    });
  }

  // Interactive drag-to-orbit on canvas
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
    state.yaw = clamp(state.yaw - dx * 0.0045, -1.25, 1.25);
    state.pitch = clamp(state.pitch - dy * 0.0038, -0.58, 0.58);
    if (isFixed) renderAt(state.time);
  });
  const endDrag = (e) => {
    state.dragging = false;
    try { canvas.releasePointerCapture?.(e.pointerId); } catch {}
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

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
