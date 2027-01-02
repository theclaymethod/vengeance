// Deterministic Pulse shot hooks for Slop City.
// Every shot replays from a fixed seed and fixed 30 Hz Blood WASM ticks so
// normalized time t in [0, 1] reproduces identical vehicle poses, swap morphs,
// neon atmosphere grading and camera framing across captures.

import { cinema_post } from './shutter.js'
import { dt } from './water.js'

const clamp01 = (v) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0))

export const PULSE_SHOTS = {
  'neon-drive': {
    label: 'Neon avenue drive',
    weather: 5,
    mood: 'neon',
    startFly: false,
    auto: false,
    duration: 6.0,
    shutter: 180,
    dof: ['follow', 2.4],
    bloom: [0.72, 0.2],
    inputAt(sec) {
      const bend = Math.sin(sec * 1.15)
      return {
        throttle: 1,
        brake: 0,
        steer: 0.28 * bend,
        lift: 0,
        boost: sec > 2.2 && sec < 4.2 ? 1 : 0,
        drift: sec > 2.8 && sec < 4.0 ? 1 : 0,
        wantFly: false,
      }
    },
  },
  'swap-takeoff': {
    label: 'Drive-to-fly swap takeoff',
    weather: 5,
    mood: 'neon',
    startFly: false,
    auto: false,
    duration: 5.5,
    shutter: 180,
    dof: ['follow', 2.8],
    bloom: [0.7, 0.28],
    inputAt(sec) {
      const fly = sec >= 1.7
      return {
        throttle: 1,
        brake: 0,
        steer: fly ? 0.22 * Math.sin((sec - 1.7) * 1.1) : 0.1 * Math.sin(sec * 1.4),
        lift: fly ? (sec < 3.4 ? 0.72 : 0.15) : 0,
        boost: sec >= 1.5 && sec < 4.3 ? 1 : 0,
        drift: 0,
        wantFly: fly,
      }
    },
  },
  'skybridge-flight': {
    label: 'Neon storm skybridge flight',
    weather: 5,
    mood: 'neon_storm',
    startFly: true,
    auto: false,
    duration: 6.0,
    shutter: 180,
    dof: ['follow', 2.2],
    bloom: [0.68, 0.3],
    inputAt(sec) {
      return {
        throttle: 1,
        brake: 0,
        steer: 0.36 * Math.sin(sec * 0.95),
        lift: 0.22 * Math.cos(sec * 0.8),
        boost: sec > 1.0 && sec < 4.5 ? 1 : 0,
        drift: 0,
        wantFly: true,
      }
    },
  },
  'dusk-drift': {
    label: 'Neon dusk wet drift',
    weather: 5,
    mood: 'neon_dusk',
    startFly: false,
    auto: false,
    duration: 5.5,
    shutter: 180,
    dof: ['follow', 3.0],
    bloom: [0.66, 0.32],
    inputAt(sec) {
      const drifting = sec > 1.2 && sec < 4.4
      return {
        throttle: 1,
        brake: 0,
        steer: drifting ? 0.62 * Math.sin((sec - 1.2) * 1.35) : 0.12,
        lift: 0,
        boost: sec > 1.0 && sec < 3.2 ? 1 : 0,
        drift: drifting ? 1 : 0,
        wantFly: false,
      }
    },
  },
  'haze-flyover': {
    label: 'Neon haze canyon flyover',
    weather: 5,
    mood: 'neon_haze',
    startFly: true,
    auto: false,
    duration: 6.0,
    shutter: 90,
    dof: [65, 1.5],
    bloom: [0.62, 0.35],
    inputAt(sec) {
      return {
        throttle: 1,
        brake: 0,
        steer: 0.18 * Math.sin(sec * 0.7),
        lift: sec < 1.8 ? 0.65 : 0.05,
        boost: sec > 2.0 && sec < 4.6 ? 1 : 0,
        drift: 0,
        wantFly: true,
      }
    },
  },
}

export function createPulseShotController({ reset, show, getState, done }) {
  let activeShot = null

  function resolveSpec(nameOrSpec) {
    if (typeof nameOrSpec === 'string') {
      const found = PULSE_SHOTS[nameOrSpec]
      if (!found) throw RangeError(`Unknown Pulse shot "${nameOrSpec}". Available: ${Object.keys(PULSE_SHOTS).join(', ')}`)
      return { name: nameOrSpec, ...found }
    }
    if (nameOrSpec && typeof nameOrSpec === 'object') {
      const base = nameOrSpec.name && PULSE_SHOTS[nameOrSpec.name] ? PULSE_SHOTS[nameOrSpec.name] : PULSE_SHOTS['neon-drive']
      return { name: nameOrSpec.name || 'custom', ...base, ...nameOrSpec }
    }
    return { name: 'neon-drive', ...PULSE_SHOTS['neon-drive'] }
  }

  function applyOptics(spec, t) {
    window.shutterAngle = spec.shutter ?? 180
    cinema_post.reset()
    cinema_post.shot(t)
    if (spec.dof) cinema_post.dof(spec.dof[0], spec.dof[1])
    else cinema_post.dof(8, 0)
    if (spec.bloom) cinema_post.bloom(spec.bloom[0], spec.bloom[1])
    else cinema_post.bloom(0.72, 0)
    cinema_post.grade(spec.grade || {})
  }

  function apply(nameOrSpec, t = 0) {
    const spec = resolveSpec(nameOrSpec)
    const normT = clamp01(t)
    activeShot = spec
    reset(spec.weather ?? 5, !!spec.auto, null, {
      fly: !!spec.startFly,
      mood: spec.mood || 'neon',
    })
    const state = getState()
    const totalTicks = Math.max(0, Math.round((normT * (spec.duration || 6.0)) / dt))
    for (let k = 0; k < totalTicks; k++) {
      const sec = k * dt
      const inp = spec.inputAt ? spec.inputAt(sec, state) : null
      if (inp && typeof inp.wantFly === 'boolean' && inp.wantFly !== state.flying) {
        state.swapFly(inp.wantFly)
      }
      state.step(inp)
    }
    state.cameraOverride = spec.cameraOverride || null
    applyOptics(spec, normT)
    show(1)
    return {
      shot: spec.name,
      t: normT,
      ticks: totalTicks,
      weather: state.weather,
      mood: state.mood,
      flying: state.flying,
      morph: state.morph,
      position: [state.x, state.y, state.z],
      speedKmh: Math.round(state.speed * 3.6),
    }
  }

  async function render(nameOrSpec, t = 0) {
    const summary = apply(nameOrSpec, t)
    await done()
    return summary
  }

  const api = {
    list: () => Object.entries(PULSE_SHOTS).map(([name, s]) => ({
      name,
      label: s.label,
      weather: s.weather,
      mood: s.mood,
      startFly: s.startFly,
      duration: s.duration,
    })),
    apply,
    render,
    seek: (t) => apply(activeShot || 'neon-drive', t),
    step(frames = 1, input = null) {
      const state = getState()
      for (let i = 0; i < frames; i++) state.step(input)
      show(1)
      return state
    },
    state: () => {
      const s = getState()
      return {
        shot: activeShot?.name || null,
        weather: s.weather,
        mood: s.mood,
        flying: s.flying,
        morph: s.morph,
        x: s.x,
        y: s.y,
        z: s.z,
        yaw: s.yaw,
        pitch: s.pitch,
        roll: s.roll,
        speed: s.speed,
        boostEnergy: s.boostEnergy,
        drift: s.drift,
        time: s.time,
      }
    },
  }

  window.pulseShots = api
  window.slopCityShot = render
  return api
}
