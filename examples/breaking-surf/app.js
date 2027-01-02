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
const fromHero = (ahead, aside, up) => [HERO[0] + AHEAD[0] * ahead + ASIDE[0] * aside, HERO[1] + up, HERO[2] + AHEAD[1] * ahead + ASIDE[1] * aside];
const toWorldLocal = (v) => {
  const c = Math.cos(YAW), s = Math.sin(YAW);
  return [HERO[0] + v[0] * c + v[2] * s, HERO[1] + v[1], HERO[2] - v[0] * s + v[2] * c];
};

const MOVE_ID = { stance: 0, left: 1, right: 2, charge: 3, roar: 4, combo: 5 };
const INITIAL_MODE = (() => {
  const m = params.get('mode');
  return ['stance', 'left', 'right', 'charge', 'combo', 'roar'].includes(m) ? m : 'sequence';
})();

const state = {
  mode: INITIAL_MODE, // 'sequence' | 'stance' | 'left' | 'right' | 'charge' | 'combo' | 'roar'
  activeAction: INITIAL_MODE === 'sequence' ? 'replay' : INITIAL_MODE,
  curlPhase: Number.isFinite(parseFloat(params.get('curl')))
    ? Math.min(1, Math.max(0, parseFloat(params.get('curl'))))
    : 0.62,
  yaw: 0,
  pitch: 0,
  time: 0,
  lastTime: 0,
  seqOrigin: 0,
  dragging: false,
  lastX: 0,
  lastY: 0,
};

function syncButtons() {
  for (const btn of actionButtons) {
    btn.setAttribute('aria-pressed', String(btn.dataset.action === state.activeAction));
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
const normalize3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// Exact 4-act opening camera arc:
// `?fixed` runs Acts 1..4 over 0..8.0 s for deterministic capture; live `sequence` loops over 20.0 s.
// Direct combat modes ('stance', 'left', 'right', 'charge', 'combo', 'roar') start right on the basalt cliff.
const acts = () => {
  if (state.mode === 'sequence') return isFixed ? [1.35, 2.75, 3.85, 8.0] : [3.5, 7.6, 10.6, 20.0];
  return [0, 0, 0, 10.0];
};
const loopTime = (tSec, loopDur) => isFixed ? clamp(tSec, 0, loopDur) : (((tSec - state.seqOrigin) % loopDur) + loopDur) % loopDur;

// Basin simulation clock: keeps shallow-water solve deterministic on `?fixed` and continuous in live mode.
const LEAD_IN = 6;
function basinClock(tSec) {
  if (!isFixed) return tSec;
  const [, , act3End, end] = acts();
  const t = clamp(tSec, 0, end);
  if (state.mode === 'sequence') {
    return t < act3End ? t * (LEAD_IN / act3End) : LEAD_IN + (t - act3End) * 1.45;
  }
  return LEAD_IN + t;
}

// Deterministic strike schedule for `?fixed` and `sequence` Act 4 (matching warrior.blood exact profiles).
function scheduledImpulses(mode, originClock) {
  if (mode === 'stance') return [];
  if (mode === 'left') {
    return [{ dirX: 0.16, dirZ: 0.987, coneHalf: 0.20, strength: 112, duration: 1.25, frontSpeed: 195, cloudPower: 0.0, modeFlag: 0, startClock: originClock + 0.11 }];
  }
  if (mode === 'right') {
    return [{ dirX: -0.15, dirZ: 0.989, coneHalf: 0.24, strength: 128, duration: 1.40, frontSpeed: 185, cloudPower: 0.14, modeFlag: 0, startClock: originClock + 0.15 }];
  }
  if (mode === 'charge') {
    return [{ dirX: 0.0, dirZ: 1.0, coneHalf: 0.46, strength: 158, duration: 2.90, frontSpeed: 165, cloudPower: 1.0, modeFlag: 0, startClock: originClock + 0.72 }];
  }
  if (mode === 'roar') {
    return [{ dirX: 0.0, dirZ: 1.0, coneHalf: 3.14159, strength: 122, duration: 3.10, frontSpeed: 140, cloudPower: 1.0, modeFlag: 1, startClock: originClock + 0.54 }];
  }
  // 'combo' or 'sequence' Act 4: Left Jab -> Right Cross -> Charged Heavy Punch
  return [
    { dirX: 0.16, dirZ: 0.987, coneHalf: 0.20, strength: 112, duration: 1.25, frontSpeed: 195, cloudPower: 0.0, modeFlag: 0, startClock: originClock + 0.11 },
    { dirX: -0.15, dirZ: 0.989, coneHalf: 0.24, strength: 128, duration: 1.40, frontSpeed: 185, cloudPower: 0.14, modeFlag: 0, startClock: originClock + 0.49 },
    { dirX: 0.0, dirZ: 1.0, coneHalf: 0.46, strength: 158, duration: 2.90, frontSpeed: 165, cloudPower: 1.0, modeFlag: 0, startClock: originClock + 1.44 },
  ];
}

function evaluateCamera(tSec, heavyOpen, heavyAge, roaring) {
  const [act1End, act2End, act3End, loopDur] = acts();
  const localT = loopTime(tSec, loopDur);
  let pos, target, fovDeg, roll = 0, act, breach = 0, exposure = 1, gust = 0.55, peel = 9;
  const sway = Math.sin(tSec * 0.9), bob = Math.sin(tSec * 1.4);

  if (state.mode === 'sequence' && localT < act1End) {
    // Act 1: Underwater abyssal caustics + god-rays -> surface breach
    const u = localT / act1End, rise = smoothstep(0.55, 1, u);
    act = u; exposure = 1.15;
    pos = [0.6 + Math.sin(u * 3.2) * 0.35, mix(mix(-4.9, -4.1, u), -0.15, rise * rise), mix(-2.5, 4.2, u)];
    target = [1.3, mix(mix(-4.3, -3.0, u), 1.6, rise), mix(9, 17, u)];
    fovDeg = mix(72, 66, rise);
    breach = smoothstep(0.88, 1, u);
  } else if (state.mode === 'sequence' && localT < act2End) {
    // Act 2: Low drone shot surfing along the breaking barrel waves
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
  } else if (state.mode === 'sequence' && localT < act3End) {
    // Act 3: Sweeps onto the wet basalt cliff facing the martial artist in living Idle Martial Stance
    const u = (localT - act2End) / (act3End - act2End), arrive = smoothstep(0, 0.45, u);
    act = 2 + u; peel = 29;
    pos = mix3(fromHero(-15, -9, 6.5), fromHero(-4.3 + u * 0.4, -1.9 + Math.sin(u * 2.2) * 0.10, 1.15 + Math.cos(u * 1.8) * 0.06), arrive);
    target = mix3(fromHero(3, 0, 1.2), fromHero(5.5, 0.35, 1.65), arrive);
    fovDeg = mix(52, 46, arrive);
    gust = 0.65 + 0.45 * u;
  } else {
    // Act 4 / Live Combat: Heroic cliff combat framing that pulls back smoothly when Heavy Punch / Roar parts the sea
    const elapsed = state.mode === 'sequence' ? Math.max(0, localT - act3End) : localT;
    act = 3 + clamp(elapsed / Math.max(loopDur - act3End, 1), 0, 1);
    peel = 29;
    const closeup = state.mode === 'stance';
    const pull = closeup ? 0 : (heavyOpen > 0.02 ? clamp(Math.log1p(Math.max(heavyAge, 0) * 2.6) / Math.log1p(7.5), 0, 1) * smoothstep(0.02, 0.25, heavyOpen) : 0);
    const jabView = state.mode === 'left' || state.mode === 'right';
    const basePos = closeup ? fromHero(2.35, -1.55, 1.38) : jabView ? fromHero(-5.6, -2.4, 2.55) : fromHero(-4.4, -2.0, 1.28);
    const baseTgt = closeup ? fromHero(0.0, 0.0, 1.16) : jabView ? fromHero(36.0, 1.8, -2.4) : fromHero(14.0, 0.4, 1.55);
    const widePos = fromHero(-12.2, -2.3, roaring ? 5.6 : 5.0);
    const wideTgt = fromHero(110, roaring ? 0 : 2, roaring ? 5 : 9);
    pos = mix3(basePos, widePos, pull);
    target = mix3(baseTgt, wideTgt, smoothstep(0, 0.72, pull));
    fovDeg = closeup ? 42 : mix(48, 64, pull);
    gust = 0.85 + 0.75 * heavyOpen;
    if (heavyAge > 0 && heavyAge < 0.8) {
      pos[1] += Math.exp(-heavyAge * 8.5) * Math.sin(heavyAge * 52) * 0.075 * heavyOpen;
    }
  }

  let fwd = normalize3(target.map((x, i) => x - pos[i]));
  if (state.yaw !== 0 || state.pitch !== 0) {
    const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
    const rx = fwd[0] * cy + fwd[2] * sy, rz = -fwd[0] * sy + fwd[2] * cy;
    const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    fwd = normalize3([rx * cp, fwd[1] * cp + sp, rz * cp]);
  }
  const right = normalize3(cross3(fwd, [Math.sin(roll), Math.cos(roll), 0]));
  return { pos, fwd, right, up: cross3(right, fwd), tan: Math.tan((fovDeg * Math.PI) / 360), act, breach, gust, peel, exposure, submerged: act < 1, localT };
}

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
  if (!navigator.gpu) { showError('WebGPU required'); return; }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) { showError('WebGPU required'); return; }
  const device = await adapter.requestDevice();
  let lost = false;
  device.lost.then(() => { lost = true; showError('WebGPU device lost. Reload to restore.'); });

  const ctx = canvas.getContext('webgpu');
  if (!ctx) { showError('WebGPU required'); return; }
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const assets = await loadAssets();
  const module = await WebAssembly.compile(assets.wasm);
  if (WebAssembly.Module.imports(module).length) throw Error('warrior.wasm must have zero WebAssembly imports');
  const { exports: warrior } = await WebAssembly.instantiate(module);

  // Allocate linear memory slice for controller state (16 f32), rig output (MAX_CAPSULES*12 f32), impulse (16 f32)
  const page = warrior.memory.grow(1) * 65536;
  const statePtr = page;
  const rigPtr = page + 128;
  const impPtr = rigPtr + MAX_CAPSULES * 48 + 64;
  const rigData = new Float32Array(warrior.memory.buffer, rigPtr, MAX_CAPSULES * 12);
  const impData = new Float32Array(warrior.memory.buffer, impPtr, 16);
  warrior.warrior_reset(statePtr, 16);

  const renderer = await createRenderer(device, ctx, format, assets, HERO, YAW, phone);
  const uniforms = new Float32Array(17 * 4);
  let basinStep = -1;
  let lastStrikeSerial = 0;
  let liveImpulses = []; // ring buffer of up to 3 active strike impulses in live combat
  let liveCloudImpulse = { dirX: 0, dirZ: 1, coneHalf: 0.46, cloudPower: 0, modeFlag: 0, startClock: -99, strength: 0 };
  renderer.restartBasin();

  function activeImpulsesAt(clock, schedule) {
    const out = [];
    for (const im of schedule) {
      const age = clock - im.startClock;
      if (age >= -0.02 && age <= im.duration + 3.5) {
        out.push({ ...im, age: Math.max(age, 0) });
      }
    }
    return out.slice(-3);
  }

  function stepBasin(tSec, schedule) {
    const target = Math.floor(basinClock(tSec) / renderer.basinStep);
    if (isFixed && target < basinStep) { renderer.restartBasin(); basinStep = -1; }
    if (!isFixed && (target < basinStep || target > basinStep + 8)) basinStep = target - 2;
    const steps = [];
    for (let i = basinStep + 1; i <= target; i++) {
      const c = i * renderer.basinStep;
      steps.push({ clock: c, impulses: activeImpulsesAt(c, schedule) });
    }
    if (steps.length) renderer.advanceBasin(steps);
    basinStep = target;
  }

  function resize() {
    let w, h;
    if (phone) ({ width: w, height: h } = mobileRenderScale(window, { ...PHONE_SCALE, canvas }));
    else [w, h] = bufferSize(canvas.clientWidth, canvas.clientHeight, isFixed ? 1 : window.devicePixelRatio || 1);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    renderer.resize(w, h);
  }

  function triggerAction(act) {
    state.yaw = 0;
    state.pitch = 0;
    state.activeAction = act;
    if (act === 'replay') {
      state.mode = 'sequence';
      state.seqOrigin = state.time;
      warrior.warrior_reset(statePtr, 16);
      lastStrikeSerial = 0;
      liveImpulses = [];
      liveCloudImpulse = { dirX: 0, dirZ: 1, coneHalf: 0.46, cloudPower: 0, modeFlag: 0, startClock: -99, strength: 0 };
      renderer.restartBasin();
      basinStep = Math.floor(basinClock(state.time) / renderer.basinStep);
    } else {
      const enteringCombat = state.mode === 'sequence';
      state.mode = act;
      if (enteringCombat) {
        state.seqOrigin = state.time;
        warrior.warrior_reset(statePtr, 16);
        lastStrikeSerial = 0;
      }
      const moveId = MOVE_ID[act] ?? 0;
      warrior.warrior_queue(statePtr, 16, moveId);
    }
    syncButtons();
    if (isFixed) renderAt(state.time);
  }

  function renderAt(tSec) {
    if (lost) return;
    resize();
    const dt = clamp(tSec - state.lastTime, 0, 0.08);
    state.lastTime = tSec;
    state.time = tSec;

    const [, , act3End, loopDur] = acts();
    const localT = loopTime(tSec, loopDur);
    const curBasinClock = basinClock(tSec);

    // Evaluate Blood 0.0.30 martial arts controller
    let schedule;
    if (isFixed || state.mode === 'sequence') {
      const modeId = state.mode === 'sequence'
        ? (localT >= act3End ? 5 : 0)
        : (MOVE_ID[state.mode] ?? 0);
      const moveT = state.mode === 'sequence' ? Math.max(0, localT - act3End) : localT;
      warrior.warrior_eval_fixed(rigPtr, rigData.length, impPtr, 16, tSec, modeId, moveT, 0.85);
      const originClock = state.mode === 'sequence'
        ? (isFixed ? LEAD_IN : curBasinClock - Math.max(0, localT - act3End))
        : (isFixed ? LEAD_IN : state.seqOrigin);
      schedule = state.mode === 'sequence' && localT < act3End ? [] : scheduledImpulses(state.mode === 'sequence' ? 'combo' : state.mode, originClock);
    } else {
      warrior.warrior_step(statePtr, 16, rigPtr, rigData.length, impPtr, 16, dt, tSec, 0.85);
      const serial = impData[15];
      if (serial > lastStrikeSerial) {
        lastStrikeSerial = serial;
        const entry = {
          dirX: impData[0], dirZ: impData[1], coneHalf: impData[2], strength: impData[3],
          duration: impData[4], frontSpeed: impData[5], cloudPower: impData[6], modeFlag: impData[7],
          startClock: curBasinClock,
        };
        liveImpulses.push(entry);
        if (liveImpulses.length > 3) liveImpulses.shift();
        if (entry.cloudPower > 0.05) liveCloudImpulse = entry;
      }
      schedule = liveImpulses;
    }

    // Derive cloud/camera shockwave parameters from the strongest active cloud-parting strike
    let cloudImp = null;
    for (const im of schedule) {
      const age = curBasinClock - im.startClock;
      if (age >= 0 && im.cloudPower > 0.05) cloudImp = { ...im, age };
    }
    if (!cloudImp && liveCloudImpulse.cloudPower > 0.05 && state.mode !== 'sequence' && !isFixed) {
      const age = curBasinClock - liveCloudImpulse.startClock;
      if (age >= 0 && age < 9.0) cloudImp = { ...liveCloudImpulse, age };
    }

    const roaring = (cloudImp ? cloudImp.modeFlag > 0.5 : impData[7] > 0.5);
    const heavyAge = cloudImp ? cloudImp.age : Math.max(0, impData[8]);
    const heavyOpen = cloudImp ? smoothstep(0, 0.22, cloudImp.age) * cloudImp.cloudPower : 0;
    const shockOpen = Math.max(heavyOpen, impData[9] * (impData[3] / 158));
    const shockAge = cloudImp ? cloudImp.age : Math.max(0, impData[8]);
    const shockFront = cloudImp
      ? (roaring ? 26 + 300 * Math.pow(clamp(cloudImp.age / 4.2, 0, 1.4), 0.75) : 30 + 3400 * Math.pow(clamp(cloudImp.age / 4.2, 0, 1.4), 1.3))
      : (impData[8] >= 0 ? 18 + impData[5] * impData[8] : 0);
    const charge = impData[10];
    const cloudPower = cloudImp ? cloudImp.cloudPower : impData[6];
    const impDirX = cloudImp ? cloudImp.dirX : impData[0];
    const impDirZ = cloudImp ? cloudImp.dirZ : impData[1];
    const impCone = cloudImp ? cloudImp.coneHalf : impData[2];
    const strengthNorm = clamp((cloudImp ? cloudImp.strength : impData[3]) / 158, 0, 1);
    const handWorld = toWorldLocal([impData[12], impData[13], impData[14]]);

    const f = evaluateCamera(tSec, heavyOpen, heavyAge, roaring);
    const aspect = canvas.width / canvas.height;
    const shutter = 1 / 190;
    const last = evaluateCamera(Math.max(0, tSec - shutter), heavyOpen, Math.max(0, heavyAge - shutter), roaring);
    const cut = Math.floor(last.act) !== Math.floor(f.act);
    const barrel = f.act < 2.35;
    const [azimuth, half] = groundSpan(f, aspect);
    stepBasin(tSec, schedule);
    const presence = smoothstep(1.55, 1.98, f.act);

    uniforms.set([
      canvas.width, canvas.height, tSec, state.curlPhase,
      ...f.pos, f.tan, ...f.right, aspect, ...f.up, +f.submerged, ...f.fwd, f.breach, ...SUN, charge,
      shockFront, +roaring, shockOpen, shockAge, ...HERO, YAW, azimuth, half, MAX_CAPSULES, f.act,
      +barrel, f.peel, f.gust, renderer.cloudDivisor,
      ...last.pos, cut ? 0 : 1, ...last.right, f.exposure, ...last.up, 0, ...last.fwd, 0,
      presence, renderer.driftBlend(), curBasinClock, 0,
      impDirX, impDirZ, impCone, cloudPower,
      ...handWorld, strengthNorm,
    ]);
    renderer.render(uniforms, rigData, { time: tSec, submerged: f.submerged, barrel, basin: presence > 0, hero: f.act > 1.5, spray: SPRAY });
  }

  // Deterministic frame & action hooks for verification and cinema capture
  window.surfFrame = async (tSec = 0) => {
    renderAt(Number(tSec) || 0);
    await device.queue.onSubmittedWorkDone();
  };
  window.surfAction = (act) => triggerAction(act);
  window.surfState = state;
  window.surfReady = true;

  // Wire bottom pill bar: L, R, Charge, Combo, Roar, Replay
  for (const btn of actionButtons) {
    btn.addEventListener('click', () => triggerAction(btn.dataset.action));
  }

  // Keyboard shortcuts: J (Left Jab), K (Right Cross), Space (Charge), C (Combo), R (Roar)
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const k = e.key.toLowerCase();
    if (k === 'j') triggerAction('left');
    else if (k === 'k') triggerAction('right');
    else if (e.code === 'Space') { e.preventDefault(); triggerAction('charge'); }
    else if (k === 'c') triggerAction('combo');
    else if (k === 'r') triggerAction('roar');
  });

  // Interactive drag-to-orbit on canvas
  canvas.addEventListener('pointerdown', (e) => {
    state.dragging = true; state.lastX = e.clientX; state.lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.dragging) return;
    const dx = e.clientX - state.lastX, dy = e.clientY - state.lastY;
    state.lastX = e.clientX; state.lastY = e.clientY;
    state.yaw = clamp(state.yaw - dx * 0.0045, -1.25, 1.25);
    state.pitch = clamp(state.pitch - dy * 0.0038, -0.58, 0.58);
    if (isFixed) renderAt(state.time);
  });
  const endDrag = (e) => { state.dragging = false; try { canvas.releasePointerCapture?.(e.pointerId); } catch {} };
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
