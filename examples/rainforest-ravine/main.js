// Pure-WebGPU Relic Rainforest Ravine
// 0 WebGL, 0 external requests, zero-import Blood runtime.wasm INT8 decode.

import { buildWorld } from './world.js';
import { createRenderer } from './renderer.js';

async function fetchBytes(path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to fetch ${path}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function fetchText(path) {
  const res = await fetch(path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to fetch ${path}: ${res.status}`);
  return res.text();
}

async function fetchOptionalJson(path) {
  try {
    const res = await fetch(path, { cache: 'no-store' });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

// Decode Relic/Vengeance INT8 bundle via zero-import Blood runtime.wasm
async function loadNeuralBundle(device, dir) {
  const [metaText, certText, research, wasmBytes, shaderBytes, weightBytes] = await Promise.all([
    fetchText(`${dir}/vengeance.json`),
    fetchText(`${dir}/certificate.json`),
    fetchOptionalJson(`${dir}/autoresearch.json`),
    fetchBytes(`${dir}/runtime.wasm`),
    fetchBytes(`${dir}/shader.wgsl`),
    fetchBytes(`${dir}/weights.int8.bin`),
  ]);

  const meta = JSON.parse(metaText);
  const cert = JSON.parse(certText);
  const count = meta.count;
  if (weightBytes.length !== count || count > 8192) {
    throw new Error(`Unexpected weight size: ${weightBytes.length} (count=${count})`);
  }

  const mod = await WebAssembly.compile(wasmBytes);
  if (WebAssembly.Module.imports(mod).length !== 0) {
    throw new Error('Unexpected WASM import in Relic runtime');
  }
  const { exports: e } = await WebAssembly.instantiate(mod);
  e.__wasm_call_ctors?.();

  const decodedSize = count * 4;
  const cap = Math.max(wasmBytes.length, shaderBytes.length, count);
  const src = e.blood_alloc(cap, 16);
  const dst = e.blood_alloc(decodedSize, 16);
  if (!src || !dst) throw new Error('WASM allocation failed');

  const input = new Uint8Array(e.memory.buffer, src, cap);
  const check = (bytes, expected, label) => {
    input.set(bytes);
    const got = e.checksum(src, bytes.length) >>> 0;
    if (got !== expected) throw new Error(`CRC32 mismatch for ${label}: ${got} != ${expected}`);
  };
  check(wasmBytes, meta.wasm_crc32, 'runtime.wasm');
  check(shaderBytes, meta.shader_crc32, 'shader.wgsl');

  input.set(weightBytes);
  if ((e.checksum(src, count) >>> 0) !== meta.crc32 || e.decode(src, count, dst, count) !== 1) {
    throw new Error('INT8 weight verification or decode failed');
  }

  const weightBuffer = device.createBuffer({
    size: decodedSize,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(weightBuffer, 0, e.memory.buffer, dst, decodedSize);
  e.blood_free(dst, decodedSize);
  e.blood_free(src, cap);

  const fullShader = new TextDecoder('utf-8', { fatal: true }).decode(shaderBytes);
  const cut = fullShader.indexOf('@group(0) @binding(1)');
  if (cut < 0) throw new Error('Could not locate neural WGSL prefix boundary');
  const neuralWgsl = fullShader.slice(0, cut);

  return {
    meta,
    cert,
    research,
    weightBuffer,
    neuralWgsl,
    packedBytes: weightBytes.length,
    wasmBytes: wasmBytes.length,
  };
}

function normalize3(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

async function main() {
  const params = new URLSearchParams(window.location.search);
  const statusEl = document.getElementById('status');
  const hudEl = document.getElementById('hud');
  const canvas = document.getElementById('viewport');

  const fixedMode = params.has('fixed');
  const hideHud = params.get('hud') === '0' || fixedMode;
  const isMobile = !fixedMode && (window.innerWidth <= 768 || window.matchMedia('(pointer: coarse)').matches);

  if (!navigator.gpu) {
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = 'WebGPU required';
    }
    window.__vengeanceError = 'WebGPU unavailable';
    return;
  }

  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) {
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = 'WebGPU required';
    }
    window.__vengeanceError = 'No WebGPU adapter';
    return;
  }

  const timestamps = adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({ requiredFeatures: timestamps ? ['timestamp-query'] : [] });
  const validationErrors = [];
  device.addEventListener('uncapturederror', (ev) => {
    validationErrors.push(ev.error?.message || String(ev.error));
  });

  const ctx = canvas.getContext('webgpu');
  if (!ctx) {
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = 'WebGPU required';
    }
    window.__vengeanceError = 'No WebGPU context';
    return;
  }

  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const [bundle, bake, scene, post] = await Promise.all([
    loadNeuralBundle(device, './bundle'),
    fetchText('./bake.wgsl'),
    fetchText('./scene.wgsl'),
    fetchText('./post.wgsl'),
  ]);
  const sunDir = normalize3([-0.30, 0.86, 0.42]);
  const renderer = await createRenderer({
    device, format, sunDir, timestamps, isMobile,
    neuralWgsl: bundle.neuralWgsl,
    weightBuffer: bundle.weightBuffer,
    sources: { bake, scene, post },
    world: buildWorld(sunDir),
  });

  const initMode = params.get('mode') || 'hero';
  const state = {
    mode: initMode, // 'hero' | 'tour' | 'dive' | 'basin' | 'free'
    useNeural: params.get('neural') === '0' ? 0 : 1,
    sunIntensity: 1.18,
    mistStrength: 1.05,
    waterfallFlow: 1.0,
    foliageSway: 1.0,
    waterClarity: 1.0,
    exposure: 2.65,
    camPos: [0, 2.6, -6],
    yaw: 0,
    pitch: 0,
  };
  renderer.setNeural(state.useNeural);

  const neuralToggle = document.getElementById('neural-toggle');
  const modeButtons = Array.from(document.querySelectorAll('[data-mode]'));
  const mistSlider = document.getElementById('mist-slider');
  const sunSlider = document.getElementById('sun-slider');
  const flowSlider = document.getElementById('flow-slider');

  function syncModeButtons() {
    for (const btn of modeButtons) {
      const active = btn.dataset.mode === state.mode;
      btn.setAttribute('aria-pressed', String(active));
    }
  }
  function syncNeuralButton() {
    if (!neuralToggle) return;
    neuralToggle.setAttribute('aria-pressed', String(Boolean(state.useNeural)));
    neuralToggle.textContent = state.useNeural ? 'Neural GI: On' : 'Neural GI: Off';
  }
  syncModeButtons();
  syncNeuralButton();

  neuralToggle?.addEventListener('click', () => {
    state.useNeural = state.useNeural ? 0 : 1;
    renderer.setNeural(state.useNeural);
    syncNeuralButton();
  });

  for (const btn of modeButtons) {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      syncModeButtons();
    });
  }

  mistSlider?.addEventListener('input', () => { state.mistStrength = Number(mistSlider.value); });
  sunSlider?.addEventListener('input', () => { state.sunIntensity = Number(sunSlider.value); });
  flowSlider?.addEventListener('input', () => { state.waterfallFlow = Number(flowSlider.value); });

  const keys = new Set();
  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    keys.add(k);
    if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      state.mode = 'free';
      syncModeButtons();
    }
    if (k === 'h' && hudEl) {
      hudEl.hidden = !hudEl.hidden;
    }
  });
  window.addEventListener('keyup', (e) => { keys.delete(e.key.toLowerCase()); });

  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    state.mode = 'free';
    syncModeButtons();
    state.yaw -= dx * 0.004;
    state.pitch = Math.max(-0.85, Math.min(0.85, state.pitch - dy * 0.003));
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('pointercancel', () => { dragging = false; });

  const forcedW = Number(params.get('w')) || 0;
  const forcedH = Number(params.get('h')) || 0;

  function resize() {
    if (forcedW > 0 && forcedH > 0) {
      if (canvas.width !== forcedW || canvas.height !== forcedH) {
        canvas.width = forcedW;
        canvas.height = forcedH;
      }
      return;
    }
    const dpr = isMobile ? Math.min(window.devicePixelRatio || 1, 0.75) : Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.min(1920, Math.max(240, Math.floor(canvas.clientWidth * dpr)));
    const h = Math.min(1080, Math.max(240, Math.floor(canvas.clientHeight * dpr)));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  resize();
  window.addEventListener('resize', resize);

  if (statusEl) statusEl.hidden = true;
  if (hudEl) hudEl.hidden = hideHud;

  let lastT = performance.now();
  let simTime = 0;
  const frozenTime = params.has('t') ? Number(params.get('t')) : null;
  let frameCount = 0;
  let fpsAccum = 0;
  let fpsFrames = 0;
  let currentFps = 60;

  window.__vengeanceStats = {
    name: 'rainforest-ravine',
    width: canvas.width,
    height: canvas.height,
    packedBytes: bundle.packedBytes,
    wasmBytes: bundle.wasmBytes,
    psnr: bundle.cert.held_out.psnr,
    ssim: bundle.cert.held_out.ssim,
    maxError: bundle.cert.held_out.max_error,
    baselinePsnr: bundle.research?.baseline?.psnr ?? null,
    psnrGainDb: bundle.research?.psnr_gain_db ?? null,
    frames: 0,
    fps: 0,
    validationErrors,
  };

  function computeCamera(t, dt) {
    if (state.mode === 'hero') {
      // Perpetual living opening-shot framing with subtle breathing drift
      const pos = [Math.sin(t * 0.35) * 0.035, 2.6 + Math.cos(t * 0.42) * 0.022, -6 + Math.sin(t * 0.22) * 0.05];
      return { pos, target: [0, 2.6, 10], fov: 1.5 };
    }
    if (state.mode === 'dive') {
      const pos = [0.1 + Math.sin(t * 0.45) * 0.2, -1.2 + Math.sin(t * 0.6) * 0.06, -2.4 + Math.cos(t * 0.35) * 0.3];
      return { pos, target: [-0.5, 1.2, 5.2], fov: 1.28 };
    }
    if (state.mode === 'basin') {
      const pos = [0.3 + Math.sin(t * 0.38) * 0.1, 1.15 + Math.cos(t * 0.5) * 0.04, 1.4 + Math.sin(t * 0.25) * 0.15];
      return { pos, target: [-1.35, 1.75, 10], fov: 1.45 };
    }
    if (state.mode === 'tour') {
      // 12 s loop: glide over the pool, dive and look up, resurface facing the falls
      const p = ((t % 12.0) + 12.0) % 12.0 / 12.0;
      let pos;
      let target;
      if (p < 0.30) {
        const u = p / 0.30;
        const s = u * u * (3 - 2 * u);
        pos = [0.15 * s, 2.6 - 1.85 * s, -6 + 3.6 * s];
        target = [-0.3 * s, 2.6 - 1.3 * s, 10];
      } else if (p < 0.72) {
        const u = (p - 0.30) / 0.42;
        const arc = Math.sin(u * Math.PI);
        pos = [0.15 + Math.sin(u * 3.14) * 0.2, 0.75 - 2.0 * arc, -2.4 + 3.8 * u];
        target = [-0.3 - 0.7 * u, 1.3 + 0.9 * arc, 10 - 3 * arc];
      } else {
        const u = (p - 0.72) / 0.28;
        const s = u * u * (3 - 2 * u);
        pos = [0.15 - 0.15 * s, 0.75 + 1.85 * s, 1.4 - 7.4 * s];
        target = [-1.0 + 1.0 * s, 1.3 + 1.3 * s, 10];
      }
      return { pos, target, fov: 1.5 };
    }

    // Free exploration mode (WASD/QE + drag)
    const cy = Math.cos(state.yaw);
    const sy = Math.sin(state.yaw);
    const cp = Math.cos(state.pitch);
    const sp = Math.sin(state.pitch);
    const fwd = [sy * cp, sp, cy * cp];
    const right = normalize3(cross3([0, 1, 0], fwd));

    let moveF = 0;
    let moveR = 0;
    let moveU = 0;
    if (keys.has('w') || keys.has('arrowup')) moveF += 4.5;
    if (keys.has('s') || keys.has('arrowdown')) moveF -= 4.5;
    if (keys.has('d') || keys.has('arrowright')) moveR += 4.0;
    if (keys.has('a') || keys.has('arrowleft')) moveR -= 4.0;
    if (keys.has('e') || keys.has(' ')) moveU += 3.0;
    if (keys.has('q') || keys.has('shift')) moveU -= 3.0;

    state.camPos[0] = Math.max(-2.0, Math.min(3.6, state.camPos[0] + (fwd[0] * moveF + right[0] * moveR) * dt));
    state.camPos[1] = Math.max(-1.6, Math.min(5.2, state.camPos[1] + (fwd[1] * moveF + moveU) * dt));
    state.camPos[2] = Math.max(-6.5, Math.min(8.5, state.camPos[2] + (fwd[2] * moveF + right[2] * moveR) * dt));

    return {
      pos: state.camPos,
      target: [state.camPos[0] + fwd[0], state.camPos[1] + fwd[1], state.camPos[2] + fwd[2]],
      fov: 1.5,
    };
  }

  function renderAt(t, dt = 1 / 60) {
    resize();
    const cam = computeCamera(t, dt);
    // Cross the surface in one step: an eye within a few centimetres of it would clip the water plane
    if (Math.abs(cam.pos[1]) < 0.04) cam.pos[1] = cam.pos[1] < 0 ? -0.04 : 0.04;
    const fwd = normalize3([
      cam.target[0] - cam.pos[0],
      cam.target[1] - cam.pos[1],
      cam.target[2] - cam.pos[2],
    ]);
    // World right = normalize(cross(worldUp, fwd)) -> +X when looking along +Z
    const right = normalize3(cross3([0, 1, 0], fwd));

    const w = canvas.width;
    const h = canvas.height;
    renderer.render(ctx.getCurrentTexture().createView(), w, h, {
      eye: cam.pos, fwd, right, focal: cam.fov, time: t,
      sun: state.sunIntensity * 3.4,
      mist: state.mistStrength,
      flow: state.waterfallFlow,
      params: [state.useNeural, state.exposure, state.foliageSway, state.waterClarity],
    });

    frameCount++;
    window.__vengeanceStats.width = w;
    window.__vengeanceStats.height = h;
    window.__vengeanceStats.frames = frameCount;
    window.__vengeanceStats.fps = currentFps;
    window.__vengeanceStats.gpuMs = renderer.gpuMs;
    if (frameCount >= 8) window.__vengeanceReady = true;
  }

  // Wait for load-time bakes to complete before signaling deterministic readiness
  await device.queue.onSubmittedWorkDone();

  window.rainforestFrame = (t) => {
    renderAt(Number(t) || 0, 1 / 60);
  };

  if (fixedMode) {
    renderAt(frozenTime ?? 0, 1 / 60);
    window.__vengeanceReady = true;
    return;
  }

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0.0001, (now - lastT) * 0.001));
    lastT = now;
    simTime = frozenTime ?? simTime + dt;

    fpsAccum += dt;
    fpsFrames++;
    if (fpsAccum >= 0.4) {
      currentFps = fpsFrames / fpsAccum;
      fpsAccum = 0;
      fpsFrames = 0;
    }

    renderAt(simTime, dt);
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

main().catch((err) => {
  const el = document.getElementById('status');
  if (el) {
    el.hidden = false;
    el.textContent = `Error: ${err.message}`;
  }
  window.__vengeanceError = err.message;
  console.error(err);
});
