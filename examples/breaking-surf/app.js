import { createRenderer, loadAssets, bufferSize, MAX_CAPSULES } from './render.js';
import { mobileRenderScale } from '../../web/mobile-perf.js';

const canvas = document.querySelector('canvas');
const output = document.querySelector('output');
const nav = document.querySelector('nav');
const actionButtons = [...document.querySelectorAll('button[data-action]')];

const params = new URLSearchParams(location.search);
const isFixed = params.has('fixed');
const PHONE_SCALE = { maxMobilePixels: 220000, mobileDprMin: 0.75, mobileDprMax: 0.75 };
const phone = !isFixed && mobileRenderScale(window, PHONE_SCALE).isMobile;

const HERO = [-36, 26, 66];
const YAW = 0.284;
const AHEAD = [Math.sin(YAW), Math.cos(YAW)];
const ASIDE = [AHEAD[1], -AHEAD[0]];
const SUN = (() => { const y = 0.215, r = Math.sqrt(1 - y * y), a = 0.262; return [Math.sin(a) * r, y, Math.cos(a) * r]; })();
const SPRAY = phone ? 2600 : 5200;
// Metres ahead of, beside (positive is screen left) and above the warrior's boots.
const fromHero = (ahead, aside, up) => [HERO[0] + AHEAD[0] * ahead + ASIDE[0] * aside, HERO[1] + up, HERO[2] + AHEAD[1] * ahead + ASIDE[1] * aside];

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

// `?fixed` runs the four acts over 0..6 s for deterministic capture; live mode loops them over 16 s,
// and Punch / Roar jump straight to the wind-up.
const acts = () => isFixed ? [1.35, 2.75, 3.85, 6.0] : state.mode === 'sequence' ? [3.5, 7.6, 10.6, 18.0] : [0, 0, 0.95, 8.5];
const loopTime = (tSec, loopDur) => isFixed ? clamp(tSec, 0, loopDur) : (((tSec - state.seqOrigin) % loopDur) + loopDur) % loopDur;

// The water always gets the same seconds to respond, however briskly the camera runs through the acts.
const LEAD_IN = 6, AFTERMATH = 8;
function basinClock(tSec) {
  const [, , impact, end] = acts(), t = loopTime(tSec, end);
  return t < impact ? t * (isFixed ? LEAD_IN / impact : 1) : (isFixed ? LEAD_IN : impact) + ((t - impact) / (end - impact)) * AFTERMATH;
}
const basinAge = (clock) => clock - (isFixed ? LEAD_IN : acts()[2]);

function evaluateTimeline(tSec) {
  const [act1End, act2End, act3End, loopDur] = acts(), localT = loopTime(tSec, loopDur);

  let pos, target, fovDeg, roll = 0, act, breach = 0, punch = 0, roar = 0, charge = 0;
  let exposure = 1, front = 0, open = 0, age = 0, gust = 0.55, peel = 9;
  const roaring = state.mode === 'roar';
  const sway = Math.sin(tSec * 0.9), bob = Math.sin(tSec * 1.4);

  if (localT < act1End) {
    const u = localT / act1End, rise = smoothstep(0.55, 1, u);
    act = u; exposure = 1.15;
    pos = [0.6 + Math.sin(u * 3.2) * 0.35, mix(mix(-4.9, -4.1, u), -0.15, rise * rise), mix(-2.5, 4.2, u)];
    target = [1.3, mix(mix(-4.3, -3.0, u), 1.6, rise), mix(9, 17, u)];
    fovDeg = mix(72, 66, rise);
    breach = smoothstep(0.88, 1, u);
  } else if (localT < act2End) {
    const u = (localT - act1End) / (act2End - act1End);
    act = 1 + u;
    exposure = mix(1.75, 1, smoothstep(0.58, 0.85, u));
    breach = 1 - smoothstep(0, 0.13, u);
    const k = Math.min(1, u / 0.66), leave = smoothstep(0.60, 1, u);
    const ride = [mix(0.5, 0.9, k) + sway * 0.1, mix(1.15, 1.95, smoothstep(0, 0.35, k)) + bob * 0.06, mix(4.2, 25, k)];
    peel = mix(4.2, 25, k) + 4;
    const away = fromHero(-15, -9, 6.5);
    pos = mix3(ride, away, leave * leave * (3 - 2 * leave));
    pos[1] += Math.sin(leave * Math.PI) * 5;
    target = mix3([mix(1.5, 1.9, k), mix(2.7, 3.0, k), mix(19, 46, k)], fromHero(3, 0, 1.2), smoothstep(0.58, 0.9, u));
    fovDeg = mix(74, 52, leave);
    roll = mix(0.05 + Math.sin(k * Math.PI) * 0.06, -0.10 * Math.sin(leave * Math.PI), leave);
  } else if (localT < act3End) {
    const u = (localT - act2End) / (act3End - act2End), arrive = smoothstep(0, 0.42, u);
    act = 2 + u; peel = 29;
    const from = state.mode === 'sequence' ? fromHero(-15, -9, 6.5) : fromHero(-5.4, -2.2, 1.5);
    pos = mix3(from, fromHero(-4.7 + u * 0.5, -2.0 + Math.sin(u * 2.2) * 0.12, 1.05 + Math.cos(u * 1.8) * 0.08), arrive);
    target = mix3(fromHero(3, 0, 1.2), fromHero(8, 0.5, 2.15), arrive);
    fovDeg = mix(52, 47, arrive);
    const windup = smoothstep(0.32, 0.98, u);
    if (roaring) roar = windup * 0.38; else punch = windup * 0.46;
    charge = smoothstep(0.5, 0.98, u);
    gust = 0.65 + 0.75 * windup;
  } else {
    const u = (localT - act3End) / (loopDur - act3End);
    act = 3 + u; age = localT - act3End;
    if (roaring) roar = 0.38 + smoothstep(0, 0.18, u) * 0.62; else punch = 0.46 + smoothstep(0, 0.14, u) * 0.54;
    open = smoothstep(0, 0.16, u);
    front = roaring ? 26 + 300 * Math.pow(u, 0.75) : 30 + 3400 * Math.pow(u, 1.3);
    charge = Math.max(0, 1 - smoothstep(0.02, 0.22, u));
    gust = 1.65 - 0.65 * smoothstep(0.25, 1, u);
    const pull = Math.log1p(u * 7.5) / Math.log1p(7.5);
    pos = mix3(fromHero(-4.2, -2.0, 1.1), fromHero(-12.5, -2.4, roaring ? 5.6 : 5.1), pull);
    target = mix3(fromHero(8, 0.5, 2.15), fromHero(110, roaring ? 0 : 2, roaring ? 5 : 9), smoothstep(0, 0.7, pull));
    fovDeg = mix(47, 64, pull);
    pos[1] += Math.exp(-u * 18) * Math.sin(u * 55) * 0.07;
  }

  let fwd = normalize3(target.map((x, i) => x - pos[i]));
  if (state.yaw !== 0 || state.pitch !== 0) {
    const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
    const rx = fwd[0] * cy + fwd[2] * sy, rz = -fwd[0] * sy + fwd[2] * cy;
    const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    fwd = normalize3([rx * cp, fwd[1] * cp + sp, rz * cp]);
  }
  const right = normalize3(cross3(fwd, [Math.sin(roll), Math.cos(roll), 0]));
  return { pos, fwd, right, up: cross3(right, fwd), tan: Math.tan((fovDeg * Math.PI) / 360), act, breach, punch, roar, charge, front, open, age, gust, peel, exposure, roaring, submerged: act < 1 };
}

// Azimuth range the polar ocean grid must cover to fill the frustum.
function groundSpan(f, aspect) {
  const centre = Math.atan2(f.fwd[0], f.fwd[2]);
  if (Math.abs(f.fwd[1]) > 0.72) return [centre, Math.PI];
  let half = 0;
  for (const x of [-1, 1]) for (const y of [-1, 0, 1]) {
    const d = f.fwd.map((v, i) => v + f.right[i] * x * f.tan * aspect + f.up[i] * y * f.tan);
    const a = Math.atan2(d[0], d[2]) - centre;
    half = Math.max(half, Math.abs(Math.atan2(Math.sin(a), Math.cos(a))));
  }
  return [centre, Math.min(Math.PI, half * 1.06 + 0.06)];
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

  const assets = await loadAssets();
  const module = await WebAssembly.compile(assets.wasm);
  if (WebAssembly.Module.imports(module).length) throw Error('warrior.wasm must have zero WebAssembly imports');
  const { exports: warrior } = await WebAssembly.instantiate(module);
  const page = warrior.memory.grow(1) * 65536;
  const capsules = new Float32Array(warrior.memory.buffer, page, MAX_CAPSULES * 12);
  const renderer = await createRenderer(device, ctx, format, assets, HERO, YAW, phone);
  const uniforms = new Float32Array(15 * 4);
  let basinStep = -1;
  renderer.restartBasin();

  // Seeking replays the solve from rest, so a fixed frame is always the same water. Live play never resets it.
  function stepBasin(tSec, roaring) {
    const target = Math.floor(basinClock(tSec) / renderer.basinStep);
    if (isFixed && target < basinStep) { renderer.restartBasin(); basinStep = -1; }
    if (!isFixed && (target < basinStep || target > basinStep + 8)) basinStep = target - 2;
    const ages = [];
    for (let i = basinStep + 1; i <= target; i++) ages.push(basinAge(i * renderer.basinStep));
    if (ages.length) renderer.advanceBasin(ages, roaring);
    basinStep = target;
  }

  function resize() {
    let w, h;
    if (phone) ({ width: w, height: h } = mobileRenderScale(window, { ...PHONE_SCALE, canvas }));
    else [w, h] = bufferSize(canvas.clientWidth, canvas.clientHeight, isFixed ? 1 : window.devicePixelRatio || 1);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    renderer.resize(w, h);
  }

  function renderAt(tSec) {
    if (lost) return;
    resize();
    state.time = tSec;
    const f = evaluateTimeline(tSec), aspect = canvas.width / canvas.height;
    warrior.step_warrior(page, capsules.length, tSec, f.punch, f.roar, f.gust);
    const shutter = 1 / 190;
    const last = evaluateTimeline(Math.max(0, tSec - shutter));
    const cut = Math.floor(last.act) !== Math.floor(f.act);
    const barrel = f.act < 2.35;
    const [azimuth, half] = groundSpan(f, aspect);
    stepBasin(tSec, f.roaring);
    const presence = smoothstep(1.55, 1.98, f.act);
    uniforms.set([
      canvas.width, canvas.height, tSec, state.curlPhase,
      ...f.pos, f.tan, ...f.right, aspect, ...f.up, +f.submerged, ...f.fwd, f.breach, ...SUN, f.charge,
      f.front, +f.roaring, f.open, f.age, ...HERO, YAW, azimuth, half, MAX_CAPSULES, f.act,
      +barrel, f.peel, f.gust, renderer.cloudDivisor,
      ...last.pos, cut ? 0 : 1, ...last.right, f.exposure, ...last.up, 0, ...last.fwd, 0,
      presence, renderer.driftBlend(), basinClock(tSec), 0,
    ]);
    renderer.render(uniforms, capsules, { time: tSec, submerged: f.submerged, barrel, basin: presence > 0, hero: f.act > 1.5, spray: SPRAY });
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
