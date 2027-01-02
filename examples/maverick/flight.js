import { BLASTS, POCKETS, alarm, explode, fight, fireballs, patrol, relocate, settle, trigger, geometry } from './combat.js'
import { createCover } from './cover.js'
import { sight } from './hud.js'
import { createEngine } from './audio.js'
import { hornet } from './hornet.js'
import { felon, formation } from './bandit.js'
import { createTouchPad } from '../../web/touch-pad.js'
import { MAVERICK_PAD_CONFIG, mapMaverickSample } from '../../web/touch-pad-maverick.js'

const canvas = document.querySelector('canvas'),
  hud = document.querySelector('output')
const _qs = new URLSearchParams(location.search)
const isMobile =
  !_qs.has('measure') &&
  !_qs.has('replay') &&
  !_qs.has('cinema') &&
  _qs.get('capture') !== '1' &&
  (innerWidth <= 768 || matchMedia('(pointer: coarse)').matches)
const LOOP = 2000 * Math.PI,
  MISSION = LOOP / 3,
  BANK_START = 980,
  ROWS = isMobile ? 95 : 431,
  COLUMNS = isMobile ? 109 : 481,
  MAP = [2048, 3072],
  HIGH = 500,
  LOW = 42
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const mod = (x, n) => x - Math.floor(x / n) * n
const path = (z) => 92 * Math.sin(z * 0.004) + 49 * Math.sin(z * 0.007 + 1)
const slope = (z) =>
  0.368 * Math.cos(z * 0.004) + 0.343 * Math.cos(z * 0.007 + 1)
const smooth = (x) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}
const ramp = (x) => {
  const t = clamp(x, 0, 1)
  return t * t * t * (t * (t * 6 - 15) + 10)
}
// World-aligned terrain rings. At each doubling of the sample interval,
// collapse odd vertices onto their inner neighbour before dropping them.
// Crossing a cell boundary only renumbers the surviving ridge samples.
function terrainAxis(out, offset, count, eye, base) {
  const middle = (count - 1) / 2
  const origin = Math.floor(eye / base) * base
  out[offset + middle] = origin
  for (const side of [-1, 1]) {
    let x = origin, step = base
    for (let i = 1; i <= middle; i++) {
      const edge = 80 * base + 16 * step
      x += side * step
      let sample = x
      if (step < 128 && x % (2 * step) !== 0) {
        const distance = Math.abs(x - eye)
        if (distance >= edge) {
          x += side * step
          sample = x
          step *= 2
        } else {
          sample -= side * step * ramp(1 + (distance - edge) / (12 * step))
        }
      }
      out[offset + middle + side * i] = sample
    }
  }
}

// High dive, canyon run, pull-up through the cloud bank, repeat.
function profile(z) {
  const m = mod(z, MISSION)
  return (
    LOW +
    (HIGH - LOW) * (1 - ramp(m / 560) + ramp((m - 850) / 600)) +
    3 * Math.sin((z * Math.PI * 22) / MISSION)
  )
}
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a) => {
  const l = Math.hypot(...a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const heading = (yaw, pitch) => [
  Math.sin(yaw) * Math.cos(pitch),
  Math.sin(pitch),
  Math.cos(yaw) * Math.cos(pitch),
]

const calm = matchMedia('(prefers-reduced-motion: reduce)')
const keyboard = matchMedia('(hover: hover) and (pointer: fine)')
let yoke = null
const keys = new Set(),
  pointers = new Map()
const emitters = [
  { at: [-6.66, 0.06, -2.5], width: [0.07, 1.5], lex: false },
  { at: [6.66, 0.06, -2.5], width: [0.07, 1.5], lex: false },
  { at: [-2.05, 0.42, 1.5], width: [0.16, 1.9], lex: true },
  { at: [2.05, 0.42, 1.5], width: [0.16, 1.9], lex: true },
]
// Past these attitudes the stick runs out of authority instead of rolling over.
const BANK_LIMIT = 1.24,
  CLIMB_LIMIT = 1.05,
  TOUCH_BANK = 1.2,
  TOUCH_DEADZONE = 7
const WRECK = 5
const TRAIL = 34
const SHEET = [10, 12, 4]
const wake = new Float32Array(64 * 4)
const S = {}
let stick = [0, 0],
  shape = 16 / 9,
  ground = () => 0,
  terrainHeight = () => 0,
  cover,
  engine,
  muted = false

const padFlightActions = [
  ...MAVERICK_PAD_CONFIG.modes.flight.actions,
  {
    id: 'chaff',
    action: 'chaff',
    key: 'KeyZ',
    label: 'Chaff',
    ariaLabel: 'Release chaff',
    slot: 'top-right-inboard',
    kind: 'tap',
  },
]
const pad = createTouchPad({
  ...MAVERICK_PAD_CONFIG,
  modes: {
    ...MAVERICK_PAD_CONFIG.modes,
    flight: {
      ...MAVERICK_PAD_CONFIG.modes.flight,
      actions: padFlightActions,
    },
  },
  onEngage() {
    sound()
    if (S.tour) manual()
  },
  onTrigger(action) {
    sound()
    if (action === 'missile') trigger(S, 'KeyM')
    else if (action === 'flares') trigger(S, 'KeyX')
    else if (action === 'chaff') trigger(S, 'KeyZ')
  },
})
window.pad = pad
let lastPadActive = null
function syncPadActive() {
  const active = pad.element.hidden ? 'false' : 'true'
  if (lastPadActive === active) return
  lastPadActive = active
  document.documentElement.dataset.padActive = active
}
syncPadActive()
const padStateCache = new Map()
function syncPadAction(id, patch) {
  const prev = padStateCache.get(id)
  if (
    prev &&
    prev.label === patch.label &&
    prev.disabled === patch.disabled &&
    prev.hot === patch.hot &&
    prev.armed === patch.armed
  )
    return
  padStateCache.set(id, { ...patch })
  pad.setActionState(id, patch)
}

let padInput = mapMaverickSample(null)
const gpPrevButtons = new Map()
let gpInput = {
  stick: [0, 0],
  stickActive: false,
  lookYaw: 0,
  lookPitch: 0,
  lookActive: false,
  boost: false,
  brake: false,
  cannon: false,
  engaged: false,
}

function sampleExternalInputs() {
  padInput = mapMaverickSample(pad.sample({ consumeLook: true }))
  // Standard gamepad polling (left stick bank/pitch, right stick look, RT burn, LT brake, A/RB gun, B/LB missile, X flares, Y chaff)
  let stickX = 0,
    stickY = 0,
    stickActive = false,
    lookYaw = 0,
    lookPitch = 0,
    lookActive = false,
    boost = false,
    brake = false,
    cannon = false
  const pads = navigator.getGamepads?.() || []
  const dead = (v, d = 0.14) => (Math.abs(v) < d ? 0 : Math.sign(v) * ((Math.abs(v) - d) / (1 - d)))
  for (const gp of pads) {
    if (!gp || !gp.connected) continue
    const lx = dead(gp.axes[0] || 0)
    const ly = dead(-(gp.axes[1] || 0))
    if (lx || ly) {
      stickX = lx
      stickY = ly
      stickActive = true
    }
    const rx = dead(gp.axes[2] || 0, 0.16)
    const ry = dead(gp.axes[3] || 0, 0.16)
    if (rx || ry) {
      lookYaw = rx * 0.045
      lookPitch = ry * 0.035
      lookActive = true
    }
    const btn = (i) => Boolean(gp.buttons[i]?.pressed || (gp.buttons[i]?.value ?? 0) > 0.35)
    const edge = (i, key) => {
      const k = `${gp.index}:${i}`
      const down = btn(i)
      const was = gpPrevButtons.get(k) || false
      gpPrevButtons.set(k, down)
      if (down && !was) {
        sound()
        trigger(S, key)
      }
    }
    if (btn(7)) boost = true
    if (btn(6) && !boost) brake = true
    if (btn(0) || btn(5)) cannon = true
    edge(1, 'KeyM')
    edge(4, 'KeyM')
    edge(2, 'KeyX')
    edge(3, 'KeyZ')
  }
  const engaged = stickActive || boost || brake || cannon
  gpInput = { stick: [stickX, stickY], stickActive, lookYaw, lookPitch, lookActive, boost, brake, cannon, engaged }

  // Apply direct 1:1 free-look deltas once per frame (independent of simulation sub-steps).
  const yawDelta = padInput.look.yawDelta + gpInput.lookYaw
  const pitchDelta = padInput.look.pitchDelta + gpInput.lookPitch
  if (padInput.look.active || gpInput.lookActive) {
    S.lookYaw = clamp((S.lookYaw ?? 0) + yawDelta, -1.45, 1.45)
    S.lookPitch = clamp((S.lookPitch ?? 0) + pitchDelta, -0.62, 0.72)
    S.lookHold = 0.5
  }
}

const vertical = [0, 1, 0]
const reject = (v, normal) => unit(add(v, normal, -dot(v, normal)))
const rotate = (v, tangent, angle) =>
  add(
    v.map((x) => x * Math.cos(angle)),
    tangent,
    Math.sin(angle),
  )

// The opening fly-through is also the deterministic replay track.
function route(z) {
  return unit([slope(z), (profile(z + 1) - profile(z - 1)) / 2, 1])
}

function reset(at = 40) {
  const z = at - 200,
    veil = S.veil ?? 0
  Object.assign(S, {
    z,
    distance: 0,
    x: path(z),
    y: profile(z),
    direction: route(z),
    right: unit(cross(vertical, route(z))),
    pitchRate: 0,
    rollRate: 0,
    yawRate: 0,
    aoa: 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    throttle: 0.78,
    spool: 0.78,
    controls: [0, 0, 0],
    held: [0, 0],
    rest: 0,
    speed: 270,
    accel: 0,
    boost: 0,
    brake: 0,
    buffet: 0,
    g: 1,
    gBlood: 1,
    gGrey: 0,
    redout: 0,
    time: 0,
    auto: true,
    tour: true,
    gcas: S.gcas ?? true,
    recovery: 0,
    recovering: false,
    warning: false,
    impact: false,
    cause: null,
    wreck: null,
    shake: 0,
    hitch: 0,
    lift: 0,
    deck: 0,
    wet: 0,
    dew: 0,
    gust: [0, 0],
    surf: [0, 0, 0, 0],
    trails: emitters.map(() => []),
    boom: null,
    boomVelocity: null,
    cameraRight: null,
    pull: [0, 0],
    kick: [0, 0],
    lookYaw: 0,
    lookPitch: 0,
    lookHold: 0,
  })
  S.combat = null
  pad.setThrottle(0.78)
  wake.fill(0)
  while (S.z < at) step(1 / 60)
  S.time = 0
  S.veil = veil
  S.combat = patrol(Math.floor(S.z / MISSION) * MISSION, path)
}

function respawn() {
  const ahead = mod(S.z + 420, LOOP)
  const x = path(ahead)
  const y = Math.max(profile(ahead), ground(x, ahead) + 140)
  const dir = route(ahead)
  const right = unit(cross(vertical, dir))
  const kills = S.combat?.kills ?? 0
  Object.assign(S, {
    z: ahead,
    distance: 0,
    x,
    y,
    direction: dir,
    right,
    pitchRate: 0,
    rollRate: 0,
    yawRate: 0,
    aoa: 0,
    roll: 0,
    pitch: Math.asin(dir[1]),
    yaw: Math.atan2(dir[0], dir[2]),
    throttle: 0.78,
    spool: 0.78,
    controls: [0, 0, 0],
    held: [0, 0],
    rest: 1.2,
    speed: 270,
    accel: 0,
    boost: 0,
    brake: 0,
    buffet: 0,
    g: 1,
    gBlood: 1,
    gGrey: 0,
    redout: 0,
    auto: false,
    tour: false,
    gcas: S.gcas ?? true,
    recovery: 0,
    recovering: false,
    warning: false,
    impact: false,
    cause: null,
    wreck: null,
    shake: 0,
    hitch: 0,
    lift: 0,
    deck: 1,
    wet: 0,
    dew: 0,
    gust: [0, 0],
    surf: [0, 0, 0, 0],
    trails: emitters.map(() => []),
    boom: [...dir],
    boomVelocity: [0, 0, 0],
    cameraRight: [...right],
    pull: [0, 0],
    kick: [0, 0],
    lookYaw: 0,
    lookPitch: 0,
    lookHold: 0,
    veil: 1,
  })
  wake.fill(0)
  pad.setThrottle(0.78)
  S.combat = patrol(Math.floor(ahead / MISSION) * MISSION, path)
  S.combat.kills = kills
}

function rebaseWorld(dx, dz) {
  S.x += dx
  S.z += dz
  S.distance = mod(S.distance, 256)
  for (let k = 0; k < 64; k++) {
    const i = k * 4
    if (wake[i] || wake[i + 1] || wake[i + 2]) {
      wake[i] += dx
      wake[i + 2] += dz
    }
  }
  for (const trail of S.trails)
    for (const pt of trail) {
      pt.p[0] += dx
      pt.p[2] += dz
    }
  const c = S.combat
  if (!c) return
  c.base += dz
  for (const b of c.targets) {
    b.center[0] += dx
    b.center[2] += dz
    b.p[0] += dx
    b.p[2] += dz
  }
  for (const a of c.shots) {
    a.p[0] += dx
    a.p[2] += dz
  }
  for (const a of c.particles) {
    a.p[0] += dx
    a.p[2] += dz
  }
  for (const a of c.chunks) {
    a.p[0] += dx
    a.p[2] += dz
  }
  for (const b of c.blasts) {
    b.p[0] += dx
    b.p[2] += dz
    b.from[0] += dx
    b.from[2] += dz
  }
  if (c.shelter) {
    c.shelter.p[0] += dx
    c.shelter.p[2] += dz
  }
}

function basis() {
  const up = cross(S.direction, S.right)
  const nose = rotate(S.direction, up, S.aoa)
  return [S.right, cross(nose, S.right), nose]
}

function manual() {
  if (S.tour) {
    S.pitchRate = clamp(S.pitchRate, -0.2, 0.3)
    S.rollRate = clamp(S.rollRate, -1, 1)
  }
  S.auto = S.tour = false
}

function togglePilot() {
  if (S.impact) return reset()
  if (S.auto) return manual()
  S.auto = true
  S.hold = S.y
}

function toggleSafety() {
  S.gcas = !S.gcas
}

// Probe the actual velocity vector. Allow for the distance lost while
// arresting a descent, even if the aircraft is inverted.
function terrain(dt) {
  const f = S.direction
  let hit = Infinity, clearance = Infinity
  // A level jet can still meet a rising wall. Compare the terrain with
  // the height the assist can gain after the controls start to respond.
  for (let i = 1; i <= 80; i++) {
    const t = i / 32
    const d = S.speed * t
    const gap = S.y + f[1] * d - ground(S.x + f[0] * d, S.z + f[2] * d)
    if (gap < 9) hit = Math.min(hit, t)
    clearance = Math.min(clearance, gap + 43 * Math.max(0, t - 0.25) ** 2)
  }
  // Stay engaged until the nose clears the hazard. Separate entry and
  // exit thresholds prevent a sustained stick input from pulsing the assist.
  S.recovering =
    S.gcas &&
    (clearance < 9 || (S.recovering && (clearance < 19 || f[1] < 0.015)))
  S.recovery +=
    (Number(S.recovering) - S.recovery) *
    (1 - Math.exp(-dt * (S.recovering ? 19 : 4)))
  S.warning = hit < 1.5 || S.recovery > 0.08
}

// Keys squeeze a virtual stick: a tap nudges, a hold builds to full travel.
function squeeze(i, target, dt) {
  const v = S.held[i],
    rate = target * v > 0 || (v === 0 && target) ? 6.5 : 8
  S.held[i] = v + clamp(target - v, -rate * dt, rate * dt)
  return S.held[i] * (0.6 + 0.4 * Math.abs(S.held[i]))
}

function command(dt, axis, bank, rudder) {
  const climb = Math.asin(clamp(S.direction[1], -1, 1)),
    upright = cross(S.direction, S.right)[1]
  const keyRoll = squeeze(0, clamp(axis('KeyD', 'KeyA') + axis('ArrowRight', 'ArrowLeft'), -1, 1), dt)
  const keyPitch = squeeze(1, clamp(axis('KeyS', 'KeyW') + axis('ArrowUp', 'ArrowDown'), -1, 1), dt)
  const activeStick = padInput.stickActive
    ? padInput.stick
    : gpInput.stickActive
      ? gpInput.stick
      : stick
  const touching = activeStick[0] !== 0 || activeStick[1] !== 0
  const busy = touching || rudder || Math.abs(keyRoll) + Math.abs(keyPitch) > 0.02
  S.rest = busy ? 0 : S.rest + dt
  // A finger sets the bank angle, so holding it still holds the turn.
  let roll = touching && !keyRoll
    ? clamp((activeStick[0] * TOUCH_BANK - bank) * 1.35, -1, 1)
    : keyRoll * smooth((BANK_LIMIT - bank * Math.sign(keyRoll)) / 0.75)
  let pitch = clamp(keyPitch + activeStick[1], -1, 1)
  const toward = Math.sign(pitch * upright),
    spare = smooth((CLIMB_LIMIT - climb * toward) / 0.45)
  pitch *= 1 - (1 - spare) * Math.abs(upright)
  // With the stick centred the jet rolls level, then slowly finds the horizon.
  roll += clamp(-bank, -0.42, 0.42) * smooth((S.rest - 0.25) / 0.7)
  pitch += clamp(-climb * 0.9, -0.15, 0.15) * smooth((S.rest - 0.8) / 1.2) * upright
  return { roll, pitch }
}

function fly(dt, axis, ease) {
  terrain(dt)
  const f = S.direction,
    r = S.right,
    u = cross(f, r)
  const authority = clamp(S.speed / 210, 0.32, 1) * Math.min(1, 300 / S.speed)
  const bank = Math.atan2(-r[1], u[1])
  const rudder = axis('KeyE', 'KeyQ')
  const { roll, pitch } = S.auto
    ? {
        roll: clamp(-bank * 1.7, -1, 1),
        pitch: clamp(((S.hold - S.y) * 0.003 - f[1]) * 3, -1, 1) * u[1],
      }
    : command(dt, axis, bank, rudder)
  // Surfaces lead the airframe. A reversal has to arrest the old rotation
  // before the jet can bank the other way. Recovery bypasses the stick.
  const c = S.controls
  c[0] += (roll - c[0]) * ease(13)
  c[1] += (pitch - c[1]) * ease(11)
  c[2] += (rudder - c[2]) * ease(10)
  const loaded = clamp((Math.abs(S.g) - 1) / 7, 0, 1)
  const rollPower = authority * (1 - 0.32 * loaded)
  const maxPitch = Math.min(0.57 * authority, 68 / S.speed)
  const rate = (current, demand, accel, response) =>
    current + clamp((demand - current) * ease(response), -accel * dt, accel * dt)
  S.rollRate = rate(S.rollRate, c[0] * 1.94 * rollPower, 5.8 * rollPower, 4.8)
  S.pitchRate = rate(S.pitchRate, c[1] * maxPitch * (c[1] < 0 ? 0.61 : 1), maxPitch * 3.4, 4.2)
  S.yawRate = rate(S.yawRate, c[2] * 0.22 * authority, 0.62 * authority, 3.9)
  // Integrate in the aircraft frame, then re-orthogonalize. No Euler
  // angle limits or horizon reference is needed to go over the top.
  // Banking alone carries the nose around, without needing a pull as well.
  const turn = (-r[1] * 9.81 * (1 + 1.5 * smooth(u[1] / 0.35))) / (S.speed * Math.max(0.32, u[1]))
  let delta = add(
    u.map((v) => v * (S.pitchRate + S.gust[1])),
    r,
    S.yawRate,
  )
  delta = add(delta, cross(vertical, f), turn)
  const rescue = S.recovery
  const escape = add(vertical, f, -f[1])
  delta = add(
    delta.map((v) => v * (1 - rescue)),
    Math.hypot(...escape) > 0.01 ? unit(escape) : u,
    (rescue * 102) / S.speed,
  )
  S.direction = unit(add(f, delta, dt))
  S.right = reject(rotate(r, u, -(S.rollRate + S.gust[0]) * dt), S.direction)
  const load = u[1] + (dot(delta, u) * S.speed) / 9.81
  S.g += (load - S.g) * ease(4.6)
  S.aoa +=
    (clamp((load - 1) * 0.011 * (255 / S.speed) ** 2, -0.08, 0.17) - S.aoa) *
    ease(5)
  S.spool += (S.throttle - S.spool) * ease(2.2)
  const mach = S.speed / 340.3
  const dMach = (mach - 1.0) / 0.065
  const transonicDrag = 6.5 * Math.exp(-(dMach * dMach))
  const thrust = 1 + 15 * S.spool + 22 * S.boost
  const drag =
    (0.000166 + 0.00032 * S.brake) * S.speed ** 2 +
    transonicDrag +
    0.23 * S.g ** 2 +
    0.46 * S.rollRate ** 2
  S.speed = Math.max(58, S.speed + dt * (thrust - drag - 9.81 * S.direction[1]))
  ;[S.x, S.y, S.z] = add([S.x, S.y, S.z], S.direction, S.speed * dt)
  S.impact = S.y <= ground(S.x, S.z) + 2
}

// Underdamped spring, so the camera overshoots once when the burners light.
function spring(state, target, stiffness, damping, dt) {
  state[1] += (stiffness * (target - state[0]) - damping * state[1]) * dt
  state[0] += state[1] * dt
}

function step(dt) {
  const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b))
  if (S.wreck) return burnOut(dt)
  // A survivable hit drags time for a moment.
  S.hitch = Math.max(0, S.hitch - dt * 3.2)
  S.veil = Math.max(0, (S.veil ?? 0) - dt * 1.35)
  dt *= 1 - 0.6 * smooth(S.hitch)
  const ease = (k) => 1 - Math.exp(-dt * k)
  S.time += dt
  if (padInput.engaged || gpInput.engaged) {
    if (S.tour) manual()
  }
  const keyThrottle = axis('KeyF', 'KeyC')
  if (padInput.throttle !== null) {
    S.throttle = clamp(padInput.throttle, 0, 1)
  } else if (keyThrottle !== 0) {
    S.throttle = clamp(S.throttle + keyThrottle * dt * 0.48, 0, 1)
    pad.setThrottle(S.throttle)
  }
  const leg = mod(S.z, MISSION)
  const burn =
    keys.has('ShiftLeft') ||
    keys.has('ShiftRight') ||
    padInput.boost ||
    gpInput.boost ||
    pointers.size > 1 ||
    (S.tour && leg > 700 && leg < 1570)
  S.boost += (Number(burn) - S.boost) * ease(S.tour ? (burn ? 10 : 5) : (burn ? 3 : 4))
  S.brake += (Number(!S.tour && (keys.has('KeyB') || padInput.brake || gpInput.brake) && !burn) - S.brake) * ease(5)
  if (!padInput.look.active && !gpInput.lookActive) {
    if ((S.lookHold ?? 0) > 0) {
      S.lookHold = Math.max(0, S.lookHold - dt)
    } else {
      const decay = Math.exp(-dt * (calm.matches ? 20 : 6.5))
      S.lookYaw = Math.abs(S.lookYaw ?? 0) < 1e-4 ? 0 : S.lookYaw * decay
      S.lookPitch = Math.abs(S.lookPitch ?? 0) < 1e-4 ? 0 : S.lookPitch * decay
    }
  }
  const start = [S.x, S.y, S.z]
  S.still = calm.matches
  // The deck closes over the lane once the player has control.
  S.deck += (Number(!S.tour) - S.deck) * ease(0.45)
  S.wet += (cover.immersion(start, S.time, S.deck) - S.wet) * ease(7)
  S.dew += (S.wet - S.dew) * ease(S.wet > S.dew ? 5 : 0.45)
  const rough = S.still || S.tour ? 0 : S.wet
  S.gust = [
    rough * (Math.sin(S.time * 5.3) * 0.13 + Math.sin(S.time * 8.9 + 1) * 0.08),
    rough * (Math.sin(S.time * 6.7 + 2) * 0.011 + Math.sin(S.time * 11.3) * 0.006),
  ]
  const prevSpeed = S.speed
  if (S.tour) {
    S.speed += (125 + 186 * S.throttle + S.boost * 95 - S.speed) * ease(1.8)
    S.z += S.speed * S.direction[2] * dt
    S.x = path(S.z)
    S.y = profile(S.z)
    const next = route(S.z)
    const level = unit(cross(vertical, next))
    const bank = clamp((slope(S.z + 90) - slope(S.z)) * 2.1, -0.72, 0.72)
    S.rollRate = (bank - S.roll) * 4
    S.pitchRate = (Math.asin(next[1]) - S.pitch) / dt
    S.right = rotate(level, cross(next, level), -S.roll - S.rollRate * dt)
    S.direction = next
    S.g += (clamp(1 + (S.pitchRate * S.speed) / 9.81, 0.2, 9) - S.g) * ease(3)
  } else fly(dt, axis, ease)
  const rawAccel = dt > 1e-4 ? (S.speed - prevSpeed) / dt : 0
  S.accel += (clamp(rawAccel, -40, 40) - S.accel) * ease(6)
  const mach = S.speed / 340.3
  const loadBuffet =
    smooth((Math.abs(S.g) - 3.6) / 4.2) * 0.65 +
    smooth((Math.abs(S.aoa) - 0.085) / 0.08) * 0.35
  const transonicBuffet = smooth(1 - Math.abs(mach - 0.99) / 0.055) * 0.55
  const brakeBuffet = S.brake * clamp(S.speed / 220, 0.2, 1.3) * 0.5
  S.buffet += (clamp(loadBuffet + transonicBuffet + brakeBuffet, 0, 1) - S.buffet) * ease(12)
  const gStrain = Math.max(0, S.g - 5.0)
  S.gBlood = clamp(S.gBlood + ((gStrain === 0 ? 0.55 : 0) - gStrain * 0.14) * dt, 0, 1)
  S.gGrey += (smooth((0.88 - S.gBlood) / 0.78) - S.gGrey) * ease(7)
  S.redout += (smooth((-1.4 - S.g) / 2.2) - S.redout) * ease(6)
  S.pitch = Math.asin(S.direction[1])
  S.yaw = Math.atan2(S.direction[0], S.direction[2])
  S.roll = Math.atan2(-S.right[1], cross(S.direction, S.right)[1])

  // Record every four metres along the track, including reverse passes.
  const segment = add([S.x, S.y, S.z], start, -1)
  const length = Math.hypot(...segment)
  const end = S.distance + length
  for (let k = Math.floor(S.distance / 4) + 1; k <= Math.floor(end / 4); k++) {
    wake.set(add(start, segment, (k * 4 - S.distance) / length), (k & 63) * 4)
  }
  S.distance = end
  wake[3] = mod(end / 4, 64)

  // The actuator leads the airframe. Rate feedback unloads the surface
  // once the jet follows the stick and countersteers briefly on release.
  const [aileron, elevator, pedal] = S.controls
  const authority = clamp(270 / S.speed, 0.72, 1.15)
  S.surf = [
    S.tour ? clamp(S.pitchRate * 0.65, -0.3, 0.3)
      : clamp((0.41 * elevator - 0.38 * S.pitchRate) * authority + 0.24 * S.recovery, -0.44, 0.44),
    S.tour ? clamp(S.roll * 0.15, -0.16, 0.16)
      : clamp((0.52 * pedal - 0.65 * S.yawRate) * authority, -0.52, 0.52),
    S.tour ? clamp(S.rollRate * 0.42, -0.4, 0.4)
      : clamp((0.55 * aileron - 0.12 * S.rollRate) * authority, -0.55, 0.55),
    clamp((260 - S.speed) * 0.002 + Math.max(0, S.g - 1) * 0.018, 0, 0.24),
  ].map((v, i) => S.surf[i] + (v - S.surf[i]) * ease(S.tour ? 8 : 24))

  const [right, up, forward] = basis()
  emitters.forEach((e, i) => {
    let p = [S.x, S.y, S.z]
    p = add(add(add(p, right, e.at[0]), up, e.at[1]), forward, e.at[2])
    const strength = e.lex
      ? clamp((S.g - 3 + S.dew * 2.2) * (0.045 + S.dew * 0.07), 0, 0.2 + S.dew * 0.25)
      : clamp(
          0.08 + (S.g - 1) * 0.055 + Math.abs(S.roll) * 0.1 + S.dew * 0.34,
          0,
          0.46 + S.dew * 0.3,
        )
    S.trails[i].unshift({ p, strength })
    S.trails[i].length = Math.min(S.trails[i].length, TRAIL)
  })

  follow(dt, S.direction, 196, 27)
  if (S.combat && !S.impact) {
    const base = Math.floor(S.z / MISSION) * MISSION
    if (base !== S.combat.base) relocate(S, base, path, ground)
    fight(S, dt, keys.has('Space') || padInput.cannon || gpInput.cannon, { ground, cover, path, period: MISSION })
  }
  if (S.impact) crash()
  else if (location.search !== '?replay') {
    if (S.z >= 4 * LOOP) rebaseWorld(0, -2 * LOOP)
    else if (S.z < -2 * LOOP) rebaseWorld(0, 2 * LOOP)
    if (S.x >= 8192) rebaseWorld(-8192, 0)
    else if (S.x <= -8192) rebaseWorld(8192, 0)
  }
  announce()
  engine?.set(
    S.impact
      ? { throttle: 0, speed: 0, boost: 0, buffet: 0, brake: 0 }
      : { ...S, throttle: S.spool },
  )
}

function announce() {
  for (const b of S.combat?.blasts ?? []) {
    if (b.heard) continue
    b.heard = true
    const range = Math.hypot(b.p[0] - S.x, b.p[1] - S.y, b.p[2] - S.z)
    engine?.boom(clamp((b.r / 24) * (1.1 - range / 1600), 0.12, 1))
  }
}

// What is left of the jet's momentum after it meets a slope.
const skid = (v, normal) => add(v, normal, -dot(v, normal))

// The jet is gone. Park the camera's subject where it ended and light it up.
function crash() {
  const c = S.combat,
    grounded = !S.cause
  let p = [S.x, S.y, S.z],
    normal
  if (grounded) {
    for (let i = 0; i < 24 && p[1] < ground(p[0], p[2]) + 2; i++) p = add(p, S.direction, -1)
    const [x, , z] = p
    normal = unit([ground(x - 6, z) - ground(x + 6, z), 12, ground(x, z - 6) - ground(x, z + 6)])
    ;[S.x, S.y, S.z] = p
  }
  S.cause ??= 'Impact'
  const drift = S.direction.map((v) => v * (grounded ? 0 : S.speed * 0.5))
  S.wreck = { age: 0, v: drift, back: 0 }
  c.shots = []
  c.target = c.threat = c.shelter = c.notice = null
  c.lock = c.burst = 0
  explode(S, p, {
    r: 20,
    wreck: true,
    v: drift,
    life: 11,
    chunks: 46,
    sparks: 320,
    normal,
    push: grounded ? skid(S.direction, normal).map((v) => v * S.speed * 0.17) : undefined,
    lift: grounded ? 7 : 0,
  })
}

function burnOut(real) {
  const w = S.wreck
  w.age += real
  if (w.age >= WRECK) return respawn()
  S.veil = smooth((w.age - (WRECK - 0.85)) / 0.72)
  // Full speed for the flash, then slow motion while the fireball opens.
  const slow = S.still ? 0 : smooth((w.age - 0.07) / 0.1) * (1 - smooth((w.age - 0.6) / 0.9))
  const dt = real * (1 - 0.8 * slow)
  S.time += dt
  S.speed *= Math.exp(-real * 5)
  w.v = w.v.map((v) => v * Math.exp(-dt * 1.1))
  ;[S.x, S.y, S.z] = add([S.x, S.y, S.z], w.v, dt)
  S.y = Math.max(S.y, ground(S.x, S.z) + 2)
  S.boost *= Math.exp(-real * 4)
  w.back += (60 - w.back) * (1 - Math.exp(-real * 2.9))
  const level = Math.hypot(S.boom[0], S.boom[2]) > 0.1 ? S.boom : S.direction
  follow(real, unit([level[0], -0.26 * Math.hypot(level[0], level[2]), level[2]]), 9, 6)
  const c = S.combat
  c.struck = Math.max(0, (c.struck ?? 0) - real * 1.8)
  for (const b of c.targets) if (b.hp) b.p = add(b.p, b.v, dt)
  settle(c, dt, ground)
  engine?.set({ throttle: 0, speed: 0, boost: 0, buffet: 0, brake: 0 })
}

function follow(dt, heading, stiffness, damping) {
  const right = S.right
  const still = calm.matches
  S.shake *= Math.exp(-dt * 3.4)
  // A dive or longitudinal acceleration surge widens the chase, even with burners off.
  const pace = clamp((S.speed - 230) / 125, 0, 1)
  const surge = clamp((S.accel ?? 0) / 28, -0.55, 0.75)
  const retreat = still
    ? S.boost * .5
    : .36 * pace + .84 * S.boost + surge * .55 + (S.combat?.punched ?? 0) * .5
  spring(S.pull, retreat, 60, still ? 15.5 : 8.4, dt)
  spring(S.kick, S.boost, 80, still ? 18 : 9.6, dt)
  // Transport the camera frame through vertical flight. A weak horizon
  // spring levels it afterwards, without flipping at the poles.
  S.boom ??= [...S.direction]
  S.boomVelocity ??= [0, 0, 0]
  S.boom = unit(
    S.boom.map((value, i) => {
      const state = [value, S.boomVelocity[i]]
      spring(state, heading[i], stiffness, damping, dt)
      S.boomVelocity[i] = state[1]
      return state[0]
    }),
  )
  const side = reject(S.cameraRight ?? right, S.boom)
  const top = cross(S.boom, side)
  const levelRate = -side[1] * 2.2 - (S.wreck ? 0 : S.rollRate * 0.23)
  S.cameraRight = rotate(side, top, levelRate * dt)
  // Ride up over ground that reaches the camera instead of popping onto it.
  const eye = chase(shape),
    ahead = add(eye, S.direction, S.wreck ? 0 : S.speed * 0.12)
  const need = Math.max(terrainHeight(eye[0], eye[2]), terrainHeight(ahead[0], ahead[2])) + 4.5
  S.lift += (Math.max(0, need - eye[1]) - S.lift) * (1 - Math.exp(-dt * (need > eye[1] + S.lift ? 16 : 3)))
}

function chase(aspect) {
  const narrow = clamp(0.7 / aspect, 1, 1.6),
    back = S.wreck?.back ?? 0,
    up = cross(S.boom, S.cameraRight)
  const behind = add([S.x, S.y, S.z], S.boom, -(20 + 4.8 * S.pull[0] + back) * narrow)
  return add(
    add(behind, up, 4.5 * narrow + back * 0.1),
    S.cameraRight,
    aspect < 1 ? 0 : -2.4,
  )
}

function view(aspect) {
  const jet = [S.x, S.y, S.z]
  const [jr, ju, jf] = basis()
  let position, forward, right, up, tan
  const orbit = window.view
  if (orbit) {
    const local = heading(orbit.azimuth, orbit.elevation)
    const out = add(
      add(add([0, 0, 0], jr, local[0]), ju, local[1]),
      jf,
      local[2],
    )
    position = add(jet, out, orbit.distance)
    const aim = add(add(jet, jf, orbit.aim ?? 0), ju, 0.3)
    forward = unit(add(aim, position, -1))
    right = unit(cross([0, 1, 0], forward))
    up = cross(forward, right)
    tan = Math.tan((orbit.fov * Math.PI) / 360)
  } else {
    right = S.cameraRight
    up = cross(S.boom, right)
    position = chase(aspect)
    position[1] = Math.max(position[1] + S.lift, terrainHeight(position[0], position[2]) + 1.5, 5)
    const lead = add(S.direction, S.boom, -1)
    const aim = add(add(jet, lead, 5), up, 3 + (S.wreck?.back ?? 0) * 0.14)
    const lookYaw = S.lookYaw ?? 0
    const lookPitch = S.lookPitch ?? 0
    if (Math.abs(lookYaw) > 1e-4 || Math.abs(lookPitch) > 1e-4) {
      let rel = add(position, jet, -1)
      const relR = dot(rel, right),
        relU = dot(rel, up),
        relF = dot(rel, S.boom)
      const cy = Math.cos(lookYaw),
        sy = Math.sin(lookYaw)
      const rx = relR * cy - relF * sy
      const rf = relR * sy + relF * cy
      const cp = Math.cos(lookPitch),
        sp = Math.sin(lookPitch)
      const ru = relU * cp - rf * sp
      const rf2 = relU * sp + rf * cp
      rel = add(add(right.map((v) => v * rx), up, ru), S.boom, rf2)
      position = add(jet, rel)
      position[1] = Math.max(position[1], terrainHeight(position[0], position[2]) + 1.5, 5)
    }
    forward = unit(add(aim, position, -1))
    right = reject(right, forward)
    up = cross(forward, right)
    const shake = calm.matches
      ? 0
      : clamp((S.speed - 260) / 130, 0, 1) * 0.012 +
        S.boost * 0.026 +
        clamp(S.g - 2.5, 0, 6) * 0.004 +
        S.shake * S.shake * 0.55
    const wobble = (a, b) =>
      Math.sin(S.time * a) * 0.6 + Math.sin(S.time * b + 1.7) * 0.4
    // Distinct 18-31 Hz structural buffet shudder (zero under prefers-reduced-motion).
    const buffet = calm.matches ? 0 : (S.buffet ?? 0) * (S.buffet ?? 0) * 0.085
    const shudder = (f1, f2) =>
      Math.sin(S.time * Math.PI * 2 * f1) * 0.58 +
      Math.sin(S.time * Math.PI * 2 * f2 + 1.3) * 0.42
    position = add(position, right, wobble(71, 113) * shake + shudder(18.7, 29.3) * buffet)
    position = add(position, up, wobble(89, 137) * shake + shudder(21.4, 30.7) * buffet * 1.15)
    forward = unit(
      add(
        forward,
        up,
        wobble(97, 61) * shake * 0.012 + shudder(19.5, 27.1) * buffet * 0.018,
      ),
    )
    right = unit(add(right, forward, -dot(right, forward)))
    up = cross(forward, right)
    tan = Math.tan(((54 + 9.5 * S.kick[0]) * Math.PI) / 360)
  }
  const travel = S.direction
  const depth = Math.max(dot(travel, forward), 0.2)
  const vanishing = [
    clamp(
      0.5 + (dot(travel, right) / depth / (tan * aspect)) * 0.5,
      0.25,
      0.75,
    ),
    clamp(0.5 - (dot(travel, up) / depth / tan) * 0.5, 0.2, 0.8),
  ]
  const rush =
    calm.matches || orbit
      ? 0
      : clamp((S.speed - 215) / 150, 0, 1) * 0.55 + S.boost * 0.45
  return { position, forward, right, up, tan, vanishing, rush, jet, jr, ju, jf }
}

function ribbons(out, eye) {
  let n = 0
  S.trails.forEach((trail, k) => {
    const { width } = emitters[k]
    const edges = trail.map(({ p, strength }, i) => {
      const a = trail[Math.max(i - 1, 0)].p,
        b = trail[Math.min(i + 1, trail.length - 1)].p
      const side = unit(cross(add(a, b, -1), add(p, eye, -1)))
      const age = i / (TRAIL - 1)
      const half = width[0] + (width[1] - width[0]) * Math.sqrt(age)
      return {
        left: add(p, side, -half),
        right: add(p, side, half),
        age,
        alpha: strength * (1 - age) ** 1.6 * Math.min(1, i / 3),
      }
    })
    for (let i = 0; i < edges.length - 1; i++) {
      const a = edges[i],
        b = edges[i + 1]
      for (const [e, side] of [
        [a, -1],
        [a, 1],
        [b, -1],
        [b, -1],
        [a, 1],
        [b, 1],
      ]) {
        out.set([...(side < 0 ? e.left : e.right), side, e.age, e.alpha], n * 6)
        n++
      }
    }
  })
  // Condensation over the wings under load.
  const load = clamp(
    (S.g - 3 + S.dew * 1.9) * (0.07 + S.dew * 0.05),
    0,
    0.25 + S.dew * 0.12,
  )
  if (load > 0 && !S.impact) {
    const [right, up, forward] = basis()
    const jet = [S.x, S.y, S.z]
    const [spans, chords, layers] = SHEET
    const point = (side, s, t, layer) => {
      const x = 1.2 + 4.8 * s
      const leading = 1.9 - (x - 1.5) * 0.49
      const z = leading + (-3.4 + (x - 1.5) * 0.055 - leading) * t
      const y = 0.32 - (x - 1.5) * 0.038 + (0.12 + 0.2 * layer) * Math.sin(Math.PI * t ** 0.6) * (1.15 - 0.5 * s)
      return add(add(add(jet, right, x * side), up, y), forward, z)
    }
    for (let layer = 0; layer < layers; layer++)
      for (const side of [-1, 1])
        for (let i = 0; i < spans; i++)
          for (let j = 0; j < chords; j++)
            for (const [a, b] of [
              [0, 0],
              [1, 0],
              [0, 1],
              [0, 1],
              [1, 0],
              [1, 1],
            ]) {
              const span = (i + a) / spans,
                chord = (j + b) / chords
              out.set(
                [
                  ...point(side, span, chord, layer),
                  4 + 2 * layer + chord,
                  span,
                  load,
                ],
                n * 6,
              )
              n++
            }
  }
  return n
}

const launch = document.querySelector('#launch')
launch.onclick = () => {
  sound()
  trigger(S, 'KeyM')
  launch.blur()
}
const flares = document.querySelector('#flares')
if (flares)
  flares.onclick = () => {
    sound()
    trigger(S, 'KeyX')
    flares.blur()
  }
const chaff = document.querySelector('#chaff')
if (chaff)
  chaff.onclick = () => {
    sound()
    trigger(S, 'KeyZ')
    chaff.blur()
  }
const pilot = document.querySelector('#pilot')
const safety = document.querySelector('#safety')
const warning = document.querySelector('strong')
function label(node, value) {
  if (node.textContent !== value) node.textContent = value
}
pilot.onclick = () => {
  togglePilot()
  pilot.blur()
}
safety.onclick = () => {
  toggleSafety()
  safety.blur()
}
onkeydown = (e) => {
  if (!window.ready) return
  if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault()
  sound()
  keys.add(e.code)
  if (e.code === 'KeyP' && !e.repeat) togglePilot()
  if (e.code === 'KeyG' && !e.repeat) toggleSafety()
  if (e.code === 'KeyR' && !e.repeat) reset()
  if (!e.repeat) trigger(S, e.code)
  if (e.code === 'KeyN' && !e.repeat && engine) {
    muted = !muted
    engine.master.gain.value = muted ? 0 : 0.55
  }
  if (
    /Arrow|Key[WASDQE]/.test(e.code) ||
    (S.tour && /Key[FCB]|Shift/.test(e.code))
  )
    manual()
}
onkeyup = (e) => keys.delete(e.code)
onblur = () => {
  keys.clear()
  yoke = null
  pointers.clear()
  stick = [0, 0]
  pad.clear()
}
function sound() {
  if (engine || location.search === '?replay') return
  const context = new AudioContext()
  context.resume()
  engine = createEngine(context)
}
canvas.onpointerdown = (e) => {
  if (!pad.element.hidden) return
  sound()
  canvas.setPointerCapture(e.pointerId)
  if (yoke === null) yoke = e.pointerId
  pointers.set(e.pointerId, [e.clientX, e.clientY])
  if (pointers.size === 2 && S.tour) manual()
}
canvas.onpointermove = (e) => {
  if (!pointers.has(e.pointerId)) return
  if (e.pointerId !== yoke) {
    const [, previous] = pointers.get(e.pointerId)
    S.throttle = clamp(S.throttle + (previous - e.clientY) / 180, 0, 1)
    pointers.set(e.pointerId, [e.clientX, e.clientY])
    return
  }
  const [a, b] = pointers.get(e.pointerId)
  const radius = clamp(Math.min(innerHeight, innerWidth) * 0.24, 70, 120),
    reach = Math.hypot(e.clientX - a, e.clientY - b) || 1
  const unitX = (e.clientX - a) / reach,
    unitY = (e.clientY - b) / reach
  // The centre trails an overlong drag, so reversing answers straight away.
  const limit = radius + TOUCH_DEADZONE
  if (reach > limit)
    pointers.set(e.pointerId, [e.clientX - unitX * limit, e.clientY - unitY * limit, true])
  const v = clamp((reach - TOUCH_DEADZONE) / radius, 0, 1),
    push = v * (0.4 + 0.6 * v)
  if (v) pointers.get(e.pointerId)[2] = true
  stick = [unitX * push, -unitY * push]
  if (stick.some(Boolean)) manual()
}
canvas.onpointerup =
  canvas.onpointercancel =
  canvas.onlostpointercapture =
    (e) => {
      const start = pointers.get(e.pointerId)
      if (
        e.type === 'pointerup' &&
        start &&
        pointers.size === 1 &&
        !start[2] &&
        Math.hypot(start[0] - e.clientX, start[1] - e.clientY) < TOUCH_DEADZONE
      )
        trigger(S, 'KeyM')
      if (e.pointerId === yoke) {
        yoke = null
        stick = [0, 0]
      }
      pointers.delete(e.pointerId)
    }

async function start() {
  const adapter = await navigator.gpu?.requestAdapter({
    powerPreference: 'high-performance',
  })
  if (!adapter) {
    hud.value = 'WebGPU required'
    return
  }
  const timed = adapter.features.has('timestamp-query')
  const device = await adapter.requestDevice({
    requiredFeatures: timed ? ['timestamp-query'] : [],
  })
  const ctx = canvas.getContext('webgpu')
  device.lost.then((info) => {
    hud.value = 'WebGPU device lost. Reload to resume.'
    console.error(info.message)
  })
  device.onuncapturederror = (e) => console.error(e.error.message)
  const format = navigator.gpu.getPreferredCanvasFormat()
  ctx.configure({ device, format, alphaMode: 'opaque' })
  hud.value = 'Building canyon'

  const source = async (name) => {
    const response = await fetch(name)
    if (!response.ok) throw Error(`${name}: ${response.status}`)
    return response.text()
  }
  const compile = async (code, label) => {
    const module = device.createShaderModule({ code, label })
    for (const m of (await module.getCompilationInfo()).messages)
      if (m.type === 'error')
        throw Error(`${label}:${m.lineNum}:${m.linePos} ${m.message}`)
    return module
  }
  const common = await source('common.wgsl')
  const mainSamples = isMobile ? 1 : 4
  const bloomLevels = isMobile ? 1 : 5
  const patchMobileWgsl = (name, code) => {
    if (!isMobile) return code
    let out = code.replaceAll('texture_depth_multisampled_2d', 'texture_depth_2d')
    if (name === 'world') {
      out = out
        .replace('const COLUMNS=481u;', `const COLUMNS=${COLUMNS}u;`)
        .replace('if(wall*facing>0.){', 'if(false && wall*facing>0.){')
    } else if (name === 'clouds') {
      out = out
        .replace('for(var j=0;j<88;j++){', 'for(var j=0;j<36;j++){')
        .replace(
          'return mix(2.,3.2,smoothstep(8.,48.,t))+max(t-60.,0.)*.026;',
          'return mix(3.2,6.8,smoothstep(10.,65.,t))+max(t-70.,0.)*.068;',
        )
    } else if (name === 'post') {
      out = out
        .replace('let stride=(leave-enter)/44.;', 'let stride=(leave-enter)/10.;')
        .replace('for(var j=0;j<44;j++){', 'for(var j=0;j<10;j++){')
        .replace('for(var k=0;k<9;k++){', 'for(var k=0;k<5;k++){')
        .replace('let f=(f32(k)+jitter)/9.-.5;', 'let f=(f32(k)+jitter)/5.-.5;')
        .replace('bg/=9.;', 'bg/=5.;')
        .replace(
          'fn upsample(uv:vec2f)->Vapour{',
          'fn upsample(uv:vec2f)->Vapour{return upsampleTent(uv);} fn upsample_full(uv:vec2f)->Vapour{'
        )
    }
    return out
  }
  const [bake, world, clouds, jet, post, combat, hostile, blast] = await Promise.all(
    ['bake', 'world', 'clouds', 'jet', 'post', 'combat', 'bandit', 'blast'].map(async (name) => {
      const code =
        (name === 'clouds' ? await source('cloud-light.wgsl') : '') +
        (await source(name + '.wgsl'))
      return compile(patchMobileWgsl(name, name === 'bake' ? code : common + code), name)
    }),
  )

  const buffer = (data, usage) => {
    const b = device.createBuffer({
      size: data.byteLength,
      usage: usage | GPUBufferUsage.COPY_DST,
    })
    device.queue.writeBuffer(b, 0, data)
    return b
  }
  const texture = (size, format, usage, extra = {}) =>
    device.createTexture({ size, format, usage, ...extra })
  const SAMPLED = GPUTextureUsage.TEXTURE_BINDING
  const TARGET = GPUTextureUsage.RENDER_ATTACHMENT
  const TRANSIENT = TARGET | (GPUTextureUsage.TRANSIENT_ATTACHMENT ?? 0)
  const BAKED = SAMPLED | GPUTextureUsage.STORAGE_BINDING
  const surfaceMap = texture(MAP, 'rgba16float', BAKED, { mipLevelCount: 6 })
  const lightMap = texture(MAP, 'rgba8unorm', BAKED, { mipLevelCount: 6 })
  const detail = texture([1024, 1024], 'rgba8unorm', BAKED, {
    mipLevelCount: 9,
  })
  const gravel = texture([1024, 1024], 'rgba8unorm', BAKED, {
    mipLevelCount: 9,
  })
  const strata = texture([1024, 1024], 'rgba8unorm', BAKED, {
    mipLevelCount: 9,
  })
  const heights = device.createBuffer({
    size: MAP[0] * MAP[1] * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  })
  const readback = device.createBuffer({
    size: heights.size,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  })

  // One-time compute bake of the canyon, its sun shadows and rock grain.
  {
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    const run = (entryPoint, resources, size) => {
      const pipeline = device.createComputePipeline({
        layout: 'auto',
        compute: { module: bake, entryPoint },
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: Object.entries(resources).map(([binding, resource]) => ({
            binding: Number(binding),
            resource,
          })),
        }),
      )
      pass.dispatchWorkgroups(Math.ceil(size[0] / 8), Math.ceil(size[1] / 8))
    }
    const level = (t, i) => t.createView({ baseMipLevel: i, mipLevelCount: 1 })
    run('elevate', { 0: { buffer: heights } }, MAP)
    run(
      'shade',
      {
        0: { buffer: heights },
        1: level(surfaceMap, 0),
        2: level(lightMap, 0),
      },
      MAP,
    )
    run('grain', { 3: level(detail, 0) }, [1024, 1024])
    run('talus', { 3: level(gravel, 0) }, [1024, 1024])
    run('strata', { 3: level(strata, 0) }, [1024, 1024])
    for (const [t, entry, binding] of [
      [surfaceMap, 'halveFloat', 5],
      [lightMap, 'halveByte', 6],
      [detail, 'halveByte', 6],
      [gravel, 'halveByte', 6],
      [strata, 'halveByte', 6],
    ])
      for (let i = 1; i < t.mipLevelCount; i++)
        run(entry, { 4: level(t, i - 1), [binding]: level(t, i) }, [
          t.width >> i,
          t.height >> i,
        ])
    pass.end()
    encoder.copyBufferToBuffer(heights, 0, readback, 0, heights.size)
    device.queue.submit([encoder.finish()])
    await readback.mapAsync(GPUMapMode.READ)
    const field = new Float32Array(readback.getMappedRange().slice(0))
    readback.destroy()
    heights.destroy()
    ground = (x, z) => {
      const tile = mod(x + 2048, 8192)
      const i = Math.min(2047, Math.floor(Math.min(tile, 8192 - tile) / 2))
      const j = Math.floor((mod(z, LOOP) / LOOP) * MAP[1]) % MAP[1]
      return Math.max(0, field[j * MAP[0] + i])
    }
    terrainHeight = (x, z) => {
      const dz = LOOP / MAP[1],
        a = x / 2 - 0.5,
        b = z / dz - 0.5,
        i = Math.floor(a),
        j = Math.floor(b)
      const at = (m, n) => ground((i + m + 0.5) * 2, (j + n + 0.5) * dz)
      const mix = (p, q, t) => p + (q - p) * t
      return mix(mix(at(0, 0), at(1, 0), a - i), mix(at(0, 1), at(1, 1), a - i), b - j)
    }
  }

  const noise = texture(
    [128, 128, 128],
    'r8unorm',
    SAMPLED | GPUTextureUsage.COPY_DST,
    { dimension: '3d' },
  )
  let seed = 187
  const vapourNoise = Uint8Array.from(
    { length: 128 ** 3 },
    () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24,
  )
  cover = createCover(vapourNoise, { period: MISSION, start: BANK_START, path })
  device.queue.writeTexture(
    { texture: noise },
    vapourNoise,
    { bytesPerRow: 128, rowsPerImage: 128 },
    [128, 128, 128],
  )
  const billows = texture([128, 128, 128], 'rgba8unorm', BAKED, { dimension: '3d' })
  const currents = texture([64, 64, 64], 'rgba8snorm', BAKED, { dimension: '3d' })
  {
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    for (const [entryPoint, binding, target] of [
      ['boil', 6, billows],
      ['stir', 7, currents],
    ]) {
      const pipeline = await device.createComputePipelineAsync({
        layout: 'auto',
        compute: { module: blast, entryPoint },
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(
        0,
        device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ binding, resource: target.createView() }],
        }),
      )
      const groups = target.width / 4
      pass.dispatchWorkgroups(groups, groups, groups)
    }
    pass.end()
    device.queue.submit([encoder.finish()])
  }
  const linear = { magFilter: 'linear', minFilter: 'linear' }
  const repeat = device.createSampler({
    ...linear,
    mipmapFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
    addressModeW: 'repeat',
    maxAnisotropy: 8,
  })
  const terrainSampler = device.createSampler({
    ...linear,
    addressModeU: 'mirror-repeat',
    mipmapFilter: 'linear',
    addressModeV: 'repeat',
    maxAnisotropy: 8,
  })
  const edge = device.createSampler(linear)
  const compare = device.createSampler({ ...linear, compare: 'less-equal' })

  const params = new Float32Array(44 + 64 * 4 + 36 + 4 + BLASTS * 20 + 4)
  const WRECKED = params.length - 4
  const blasts = params.subarray(340, WRECKED)
  const pockets = new Float32Array(BLASTS * POCKETS * 8)
  const uniform = buffer(params, GPUBufferUsage.UNIFORM)
  const pocketBuffer = buffer(pockets, GPUBufferUsage.STORAGE)
  const particles = new Float32Array(8192 * 6 * 9)
  const contacts = buffer(particles, GPUBufferUsage.VERTEX)
  const lut = texture([32, 16, 64], 'rgba16float', BAKED, { dimension: '3d' })
  const packed = new Uint8Array(
    await (await fetch('weights.int8.bin')).arrayBuffer(),
  )
  if (packed.length !== 4920) throw Error('Invalid cloud weights')
  const weights = buffer(
    Float32Array.from(packed, (x) => (x - 128) / 160),
    GPUBufferUsage.UNIFORM,
  )
  const scatter = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: {
      module: await compile(await source('scatter.wgsl'), 'scatter'),
      entryPoint: 'bakeCloudLut',
    },
  })
  const bakeLut = device.createCommandEncoder()
  const compute = bakeLut.beginComputePass()
  compute.setPipeline(scatter)
  compute.setBindGroup(
    0,
    device.createBindGroup({
      layout: scatter.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: weights } },
        { binding: 1, resource: lut.createView() },
      ],
    }),
  )
  compute.dispatchWorkgroups(8, 4, 16)
  compute.end()
  device.queue.submit([bakeLut.finish()])
  weights.destroy()
  const mesh = hornet()
  const plane = buffer(mesh.data, GPUBufferUsage.VERTEX)
  const enemy = felon()
  const enemyMesh = buffer(enemy.data, GPUBufferUsage.VERTEX)
  const poses = new Float32Array(3 * 16)
  const poseBuffer = buffer(poses, GPUBufferUsage.VERTEX)
  const vapour = new Float32Array(
    (emitters.length * (TRAIL - 1) + 2 * SHEET[0] * SHEET[1] * SHEET[2]) * 6 * 6,
  )
  const vapourBuffer = buffer(vapour, GPUBufferUsage.VERTEX)
  const indices = new Uint32Array((ROWS - 1) * (COLUMNS - 1) * 6)
  for (let j = 0, n = 0; j < ROWS - 1; j++)
    for (let i = 0; i < COLUMNS - 1; i++, n += 6) {
      const k = j * COLUMNS + i
      indices.set(
        [k, k + 1, k + COLUMNS, k + COLUMNS, k + 1, k + COLUMNS + 1],
        n,
      )
    }
  const grid = buffer(indices, GPUBufferUsage.INDEX)
  const axes = new Float32Array(COLUMNS + ROWS)
  const terrainGrid = buffer(axes, GPUBufferUsage.STORAGE)
  const shadow = texture(isMobile ? [512, 512] : [2048, 2048], 'depth32float', SAMPLED | TARGET)

  const meshLayout = {
    arrayStride: 40,
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 12, format: 'float32x3' },
      { shaderLocation: 2, offset: 24, format: 'float32x4' },
    ],
  }
  const vapourLayout = {
    arrayStride: 24,
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 12, format: 'float32x3' },
    ],
  }
  const over = {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  }
  const additive = {
    color: { srcFactor: 'one', dstFactor: 'one' },
    alpha: { srcFactor: 'one', dstFactor: 'one' },
  }
  const HDR = 'rgba16float'
  const pipeline = ({
    module,
    vertex = 'quad',
    fragment,
    targets = [HDR],
    buffers = [],
    depth,
    samples = 1,
    blend,
  }) =>
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: vertex, buffers },
      fragment: fragment && {
        module,
        entryPoint: fragment,
        targets: targets.map((format) => ({ format, blend })),
      },
      primitive: { cullMode: 'none' },
      multisample: { count: samples },
      depthStencil: depth && {
        format: 'depth32float',
        depthWriteEnabled: depth.write,
        depthCompare: depth.compare,
      },
    })
  const solid = { write: true, compare: 'greater-equal' }
  const sheer = { write: false, compare: 'greater-equal' }
  const contact = {
    module: combat,
    vertex: 'contact',
    samples: mainSamples,
    buffers: [
      {
        arrayStride: 36,
        attributes: [0, 1, 2].map((i) => ({
          shaderLocation: i,
          offset: i * 12,
          format: 'float32x3',
        })),
      },
    ],
  }
  const poseLayout = {
    arrayStride: 64,
    stepMode: 'instance',
    attributes: [0, 1, 2, 3].map((i) => ({
      shaderLocation: 3 + i,
      offset: i * 16,
      format: 'float32x4',
    })),
  }
  const felonPart = {
    module: hostile,
    vertex: 'airframe',
    fragment: 'lacquer',
    buffers: [meshLayout, poseLayout],
    samples: mainSamples,
  }
  const P = {}
  await Promise.all(
    Object.entries({
      hull: { ...contact, fragment: 'hull', depth: solid },
      plume: { ...contact, fragment: 'plume', depth: sheer, blend: over },
      bandit: { ...felonPart, depth: solid },
      banditGlass: { ...felonPart, depth: sheer, blend: over },
      banditPlume: {
        ...felonPart,
        fragment: 'exhaust',
        depth: sheer,
        blend: over,
      },
      caster: {
        module: jet,
        vertex: 'caster',
        buffers: [meshLayout],
        depth: { write: true, compare: 'less' },
      },
      sky: {
        module: world,
        fragment: 'heavens',
        samples: mainSamples,
        depth: { write: false, compare: 'always' },
      },
      terrain: {
        module: world,
        vertex: 'terrain',
        fragment: 'ground',
        samples: mainSamples,
        depth: solid,
      },
      jet: {
        module: jet,
        vertex: 'skin',
        fragment: 'lacquer',
        buffers: [meshLayout],
        samples: mainSamples,
        depth: solid,
      },
      glass: {
        module: jet,
        vertex: 'skin',
        fragment: 'bubble',
        buffers: [meshLayout],
        samples: mainSamples,
        depth: sheer,
        blend: over,
      },
      vapour: {
        module: jet,
        vertex: 'ribbon',
        fragment: 'vapour',
        buffers: [vapourLayout],
        samples: mainSamples,
        depth: sheer,
        blend: over,
      },
      clouds: { module: clouds, fragment: 'march', targets: [HDR, HDR] },
      burn: { module: blast, fragment: 'burn' },
      composite: { module: post, fragment: 'composite' },
      threshold: { module: post, fragment: 'threshold' },
      shrink: { module: post, fragment: 'shrink' },
      spread: { module: post, fragment: 'spread', blend: additive },
      grade: { module: post, fragment: 'grade', targets: [format] },
    }).map(async ([name, options]) => {
      P[name] = await pipeline(options)
    }),
  )
  const group = (p, resources) =>
    device.createBindGroup({
      layout: p.getBindGroupLayout(0),
      entries: Object.entries(resources).map(([binding, resource]) => ({
        binding: Number(binding),
        resource,
      })),
    })

  let targets = [],
    T,
    G
  function resize() {
    for (const t of targets) t.destroy()
    targets = []
    const scale = isMobile
      ? Math.min(devicePixelRatio, 0.75, Math.sqrt((320 * 1000) / Math.max(1, innerWidth * innerHeight)))
      : Math.min(
          devicePixelRatio,
          Math.sqrt((1920 * 1200) / (innerWidth * innerHeight)),
        )
    const w = (canvas.width = Math.round(innerWidth * scale)),
      h = (canvas.height = Math.round(innerHeight * scale))
    const make = (
      format,
      divide = 1,
      samples = 1,
      usage = SAMPLED | TARGET,
    ) => {
      const t = texture(
        [Math.max(1, w >> (divide - 1)), Math.max(1, h >> (divide - 1))],
        format,
        usage,
        { sampleCount: samples },
      )
      targets.push(t)
      return t.createView()
    }
    T = {
      worldColor: mainSamples > 1 ? make(HDR, 1, mainSamples, TRANSIENT) : null,
      worldDepth: make('depth32float', 1, mainSamples),
      world: make(HDR),
      jetColor: mainSamples > 1 ? make(HDR, 1, mainSamples, TRANSIENT) : null,
      jetDepth: make('depth32float', 1, mainSamples),
      jet: make(HDR),
      blast: make(HDR, 2),
      total: make(HDR, 3),
      near: make(HDR, 3),
      hdr: make(HDR),
      bloom: (isMobile ? [3] : [2, 3, 4, 5, 6]).map((d) => make(HDR, d)),
      shadow: shadow.createView(),
    }
    const frame = { buffer: uniform }
    const maps = {
      1: surfaceMap.createView(),
      3: detail.createView(),
    }
    G = {
      hull: group(P.hull, { 0: frame }),
      plume: group(P.plume, { 0: frame }),
      ...Object.fromEntries(
        ['bandit', 'banditGlass', 'banditPlume'].map((name) => [
          name,
          group(P[name], { 0: frame, 1: maps[3], 2: repeat }),
        ]),
      ),
      caster: group(P.caster, { 0: frame }),
      sky: group(P.sky, { 0: frame, 3: maps[3], 5: repeat }),
      terrain: group(P.terrain, {
        0: frame,
        1: maps[1],
        2: lightMap.createView(),
        3: maps[3],
        4: terrainSampler,
        5: repeat,
        6: T.shadow,
        7: compare,
        8: gravel.createView(),
        9: strata.createView(),
        10: { buffer: terrainGrid },
      }),
      jet: group(P.jet, {
        0: frame,
        1: maps[3],
        2: repeat,
        3: T.shadow,
        4: compare,
      }),
      glass: group(P.glass, { 0: frame, 3: T.shadow, 4: compare }),
      vapour: group(P.vapour, { 0: frame, 1: maps[3], 2: repeat }),
      clouds: group(P.clouds, {
        0: frame,
        1: noise.createView(),
        2: repeat,
        3: lut.createView(),
        5: edge,
        4: T.worldDepth,
      }),
      burn: group(P.burn, {
        0: frame,
        1: billows.createView(),
        2: repeat,
        3: T.worldDepth,
        4: { buffer: pocketBuffer },
        5: currents.createView(),
      }),
      composite: group(P.composite, {
        0: frame,
        1: T.world,
        2: edge,
        3: T.total,
        4: T.near,
        5: T.jet,
        6: T.jetDepth,
        10: T.worldDepth,
        11: T.blast,
        8: maps[3],
        9: repeat,
      }),
      threshold: group(P.threshold, { 1: T.hdr, 2: edge }),
      shrink: T.bloom.map((view) => group(P.shrink, { 1: view, 2: edge })),
      spread: T.bloom.map((view) => group(P.spread, { 1: view, 2: edge })),
      grade: group(P.grade, { 1: T.hdr, 2: edge, 7: T.bloom[0] }),
    }
  }

  const queries =
    timed && device.createQuerySet({ type: 'timestamp', count: 2 })
  const resolve =
    timed &&
    device.createBuffer({
      size: 16,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    })
  const spare =
    timed &&
    Array.from({ length: 4 }, () =>
      device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      }),
    )
  const stats = (window.stats = { frames: [], gpu: [], adapter: adapter.info })

  let drawCount = 0
  function draw() {
    drawCount++
    shape = canvas.width / canvas.height
    const V = view(shape)
    terrainAxis(axes, 0, COLUMNS, V.position[0], isMobile ? 8 : 2)
    terrainAxis(axes, COLUMNS, ROWS, V.position[2], isMobile ? 16 : 4)
    device.queue.writeBuffer(terrainGrid, 0, axes)
    const shaderTime = location.search === '?replay' ? S.time : mod(S.time, 3600)
    params.set([
      ...V.position,
      shaderTime,
      ...V.right,
      V.tan,
      ...V.up,
      canvas.width / canvas.height,
      ...V.forward,
      S.speed,
      ...V.jet,
      S.boost,
      ...V.jr,
      S.g,
      ...V.ju,
      V.rush,
      ...V.jf,
      S.spool,
      canvas.width,
      canvas.height,
      1 / canvas.width,
      1 / canvas.height,
      ...S.surf,
      ...V.vanishing,
      MISSION,
      BANK_START,
    ])
    params.set(wake, 44)
    const gGrey = calm.matches ? 0 : (S.gGrey ?? 0)
    const redout = calm.matches ? 0 : (S.redout ?? 0)
    for (const [i, offset] of [825, 1090, 1400].entries()) {
      const z = S.combat.base + offset,
        f = route(z),
        r = unit(cross(vertical, f))
      params.set(
        [
          path(z),
          profile(z),
          z,
          i,
          ...f,
          i === 0 ? gGrey : 0,
          ...r,
          i === 0 ? redout : 0,
        ],
        300 + i * 12,
      )
    }
    params.set([S.dew, S.deck, S.combat.struck ?? 0, S.brake], 336)
    const live = fireballs(S.combat, V, blasts, pockets, (a, b) =>
      cover.transmission(a, b, S.time, S.deck),
    )
    const gap = (p) => dot(add(p, V.position, -1), V.forward)
    const inFront = S.combat.blasts.some((b) => gap(b.p) < gap(V.jet))
    params.set([Number(!!S.wreck), live, Number(inFront), S.veil ?? 0], WRECKED)
    if (live) device.queue.writeBuffer(pocketBuffer, 0, pockets)
    const [hulls, plumes] = geometry(
      S.combat,
      { ...V, travel: S.wreck ? S.wreck.v : S.direction.map((v) => v * S.speed) },
      particles,
    )
    device.queue.writeBuffer(contacts, 0, particles, 0, (hulls + plumes) * 9)
    const bandits = formation(S.combat.targets, poses)
    device.queue.writeBuffer(poseBuffer, 0, poses)
    sight(S, V, canvas.width, canvas.height, path, profile, ground)
    launch.disabled = S.combat.lock < 1 || S.combat.cooldown > 0 || S.impact
    if (flares)
      flares.disabled = S.combat.flare > 0 || S.combat.flares < 1 || S.impact
    if (chaff) chaff.disabled = S.combat.chaffCooldown > 0 || S.combat.chaff < 1 || S.impact
    syncPadActive()
    if (!pad.element.hidden) {
      const decoy = document.documentElement.dataset.decoy || ''
      syncPadAction('missile', {
        disabled: launch.disabled,
        armed: !launch.disabled,
      })
      syncPadAction('flares', {
        label: 'Flares ' + S.combat.flares,
        disabled: S.combat.flare > 0 || S.combat.flares < 1 || S.impact,
        hot: decoy === 'flares',
        armed: decoy === 'flares',
      })
      syncPadAction('chaff', {
        label: 'Chaff ' + S.combat.chaff,
        disabled: S.combat.chaffCooldown > 0 || S.combat.chaff < 1 || S.impact,
        hot: decoy === 'chaff',
        armed: decoy === 'chaff',
      })
      syncPadAction('cannon', { disabled: Boolean(S.impact) })
      syncPadAction('boost', { disabled: Boolean(S.impact) })
      syncPadAction('brake', { disabled: Boolean(S.impact) })
    }
    device.queue.writeBuffer(uniform, 0, params)
    const count = S.wreck ? 0 : ribbons(vapour, V.position)
    device.queue.writeBuffer(vapourBuffer, 0, vapour)

    const encoder = device.createCommandEncoder()
    const color = (view, extra = {}) => ({
      view,
      loadOp: 'clear',
      storeOp: 'store',
      ...extra,
    })
    const stamp = spare && spare.find((b) => b.mapState === 'unmapped')
    const pass = (colorAttachments, depth, work, timestampWrites) => {
      const p = encoder.beginRenderPass({
        colorAttachments,
        depthStencilAttachment: depth
          ? {
              view: depth[0],
              depthLoadOp: 'clear',
              depthClearValue: depth[1],
              depthStoreOp: 'store',
            }
          : undefined,
        timestampWrites,
      })
      work(p)
      p.end()
    }
    const draw = (p, name, count, bindings = G[name]) => {
      p.setPipeline(P[name])
      p.setBindGroup(0, bindings)
      p.draw(count)
    }
    const doShadow = !isMobile || drawCount <= 2 || drawCount % 2 === 0
    if (doShadow) {
      pass(
        [],
        [T.shadow, 1],
        (p) => {
          p.setVertexBuffer(0, plane)
          if (!S.wreck) draw(p, 'caster', mesh.opaque)
        },
        stamp && { querySet: queries, beginningOfPassWriteIndex: 0 },
      )
    }
    pass(
      [
        mainSamples > 1
          ? color(T.worldColor, {
              resolveTarget: T.world,
              storeOp: 'discard',
            })
          : color(T.world),
      ],
      [T.worldDepth, 0],
      (p) => {
        draw(p, 'sky', 3)
        p.setPipeline(P.terrain)
        p.setBindGroup(0, G.terrain)
        p.setIndexBuffer(grid, 'uint32')
        p.drawIndexed(indices.length)
        if (bandits) {
          p.setVertexBuffer(0, enemyMesh)
          p.setVertexBuffer(1, poseBuffer)
          let first = 0
          for (const [name, count] of [
            ['bandit', enemy.solid],
            ['banditGlass', enemy.glass],
            ['banditPlume', enemy.plume],
          ]) {
            p.setPipeline(P[name])
            p.setBindGroup(0, G[name])
            p.draw(count, bandits, first)
            first += count
          }
        }
        p.setVertexBuffer(0, contacts)
        if (hulls) draw(p, 'hull', hulls)
        p.setPipeline(P.plume)
        p.setBindGroup(0, G.plume)
        if (plumes) p.draw(plumes, 1, hulls)
      },
      !doShadow && stamp ? { querySet: queries, beginningOfPassWriteIndex: 0 } : undefined,
    )
    pass(
      [mainSamples > 1 ? color(T.jetColor, { resolveTarget: T.jet, storeOp: 'discard' }) : color(T.jet)],
      [T.jetDepth, 0],
      (p) => {
        if (S.wreck) return
        p.setVertexBuffer(0, plane)
        draw(p, 'jet', mesh.opaque)
        p.setPipeline(P.glass)
        p.setBindGroup(0, G.glass)
        p.draw(mesh.glass, 1, mesh.opaque)
        p.setVertexBuffer(0, vapourBuffer)
        draw(p, 'vapour', count)
      },
    )
    pass([color(T.total), color(T.near)], null, (p) => draw(p, 'clouds', 3))
    if (live) pass([color(T.blast)], null, (p) => draw(p, 'burn', 3))
    pass([color(T.hdr)], null, (p) => draw(p, 'composite', 3))
    pass([color(T.bloom[0])], null, (p) => draw(p, 'threshold', 3))
    for (let i = 1; i < bloomLevels; i++)
      pass([color(T.bloom[i])], null, (p) =>
        draw(p, 'shrink', 3, G.shrink[i - 1]),
      )
    for (let i = bloomLevels - 2; i >= 0; i--)
      pass([color(T.bloom[i], { loadOp: 'load' })], null, (p) =>
        draw(p, 'spread', 3, G.spread[i + 1]),
      )
    pass(
      [color(ctx.getCurrentTexture().createView())],
      null,
      (p) => draw(p, 'grade', 3),
      stamp && { querySet: queries, endOfPassWriteIndex: 1 },
    )
    if (stamp) {
      encoder.resolveQuerySet(queries, 0, 2, resolve, 0)
      encoder.copyBufferToBuffer(resolve, 0, stamp, 0, 16)
    }
    device.queue.submit([encoder.finish()])
    stamp?.mapAsync(GPUMapMode.READ).then(() => {
      const [a, b] = new BigUint64Array(stamp.getMappedRange())
      stats.gpu.push(Number(b - a) / 1e6)
      if (stats.gpu.length > 600) stats.gpu.shift()
      stamp.unmap()
    })
    hud.value = S.wreck ? '' :
      Math.round(S.speed * 1.944) +
      ' KT     ' +
      S.g.toFixed(1) +
      ' G   ' +
      (S.boost > 0.5 ? 'AB' : Math.round(S.throttle * 100) + '%') +
      (S.brake > 0.1 ? '   BRK' : '') +
      (S.combat.hull < 1 ? '   HULL ' + Math.round(S.combat.hull * 100) + '%' : '')
    const key = (name) => (keyboard.matches ? ` [${name}]` : '')
    label(
      pilot,
      S.impact
        ? 'Restart' + key('R')
        : (S.auto ? 'Autopilot' : 'Free flight') + key('P'),
    )
    label(safety, 'GCAS ' + (S.gcas ? 'on' : 'off') + key('G'))
    label(launch, 'Missile' + key('M'))
    if (chaff) label(chaff, 'Chaff ' + S.combat.chaff + key('Z'))
    if (flares) label(flares, 'Flares ' + S.combat.flares + key('X'))
    label(
      warning,
      S.impact
        ? S.cause
        : S.recovery > 0.08
          ? 'GCAS · Pull up'
          : S.warning
            ? 'Terrain · Pull up'
            : alarm(S, key('X'), key('Z')),
    )
  }

  resize()
  onresize = () => {
    resize()
    syncPadActive()
  }
  reset()
  window.flight = S
  pilot.disabled = safety.disabled = false

  if (location.search === '?replay') {
    window.seek = (z) => {
      reset(z)
      draw()
    }
    window.advance = async (frames = 1) => {
      sampleExternalInputs()
      for (let i = 0; i < frames; i++) step(1 / 60)
      draw()
      await device.queue.onSubmittedWorkDone()
    }
    draw()
    window.ready = true
    return
  }
  let last = 0
  function frame(t) {
    const elapsed = last ? t - last : 1000 / 60
    if (last) stats.frames.push(elapsed)
    if (stats.frames.length > 600) stats.frames.shift()
    last = t
    sampleExternalInputs()
    const dt = clamp(elapsed / 1000, 0.001, 0.1)
    const steps = Math.ceil(dt / 0.018)
    for (let i = 0; i < steps; i++) step(dt / steps)
    draw()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  window.ready = true
}
start().catch((e) => {
  hud.value = e.message
  console.error(e)
})
