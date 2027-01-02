// Maverick-first control mapping adapter for web/touch-pad.js (PAD1).
// Preserves Maverick's angle-hold flight model (TOUCH_BANK, S.rest recovery),
// independent right free-look, throttle/afterburner/speed-brake, and weapons.
// Pure mapping helpers only — zero edits to examples/maverick/ until MAV1 handoff.

export const MAVERICK_PAD_CONFIG = Object.freeze({
  id: 'maverick-pad',
  ariaLabel: 'Maverick flight controls',
  initialMode: 'flight',
  stick: {
    ariaLabel: 'Bank and pitch stick',
    deadzonePx: 7,
    radiusPx: 52,
    trailing: true,
    curve: 'quadratic',
    invertY: false,
    sensitivity: 1,
  },
  look: {
    sensitivity: 0.0055,
    invertY: false,
  },
  throttle: {
    ariaLabel: 'Engine throttle',
    initial: 0.78,
    min: 0,
    max: 1,
  },
  modes: {
    flight: {
      stick: true,
      look: true,
      throttle: true,
      actions: [
        { id: 'cannon', action: 'cannon', key: 'Space', label: 'Gun', ariaLabel: 'Hold to fire cannon', slot: 'primary', kind: 'hold' },
        { id: 'missile', action: 'missile', key: 'KeyM', label: 'Missile', ariaLabel: 'Launch missile', slot: 'upper', kind: 'tap' },
        { id: 'boost', action: 'boost', key: 'ShiftLeft', label: 'Burn', ariaLabel: 'Hold for afterburner', slot: 'secondary', kind: 'hold' },
        { id: 'brake', action: 'brake', key: 'KeyB', label: 'Brake', ariaLabel: 'Hold for speed brake', slot: 'upper-inboard', kind: 'hold' },
        { id: 'flares', action: 'flares', key: 'KeyX', label: 'Flares', ariaLabel: 'Release flares', slot: 'top-right', kind: 'tap' },
      ],
    },
    tour: {
      stick: true,
      look: true,
      throttle: true,
      actions: [
        { id: 'boost', action: 'boost', key: 'ShiftLeft', label: 'Burn', ariaLabel: 'Hold for afterburner', slot: 'primary', kind: 'hold' },
      ],
    },
  },
})

/**
 * Pure adapter from a sim-time-independent TouchPad sample into Maverick's
 * angle-hold flight model inputs without mutating simulation clocks.
 *
 * Usage in Maverick (after MAV1 handoff):
 *   const frameInput = mapMaverickSample(pad.sample())
 *   // stick: [rollTarget, pitchTarget] fed directly into Maverick's TOUCH_BANK angle-hold
 *   // engaged: true whenever stick/throttle/boost/brake/cannon is active (exits tour/auto)
 *   // look: { yawDelta, pitchDelta, active } for free-look offset without disturbing S.boom spring
 *   // throttle: number | null (0..1) when user is dragging throttle
 *   // boost / brake / cannon: booleans merged with keyboard keys
 */
export function mapMaverickSample(sample) {
  const stickActive = Boolean(sample?.stick?.active)
  const stick = stickActive ? [sample.stick.x, sample.stick.y] : [0, 0]
  const boost = Boolean(sample?.actions?.boost)
  const brake = Boolean(sample?.actions?.brake) && !boost
  const cannon = Boolean(sample?.actions?.cannon)
  const throttle = sample?.throttle?.active ? sample.throttle.value : null
  const look = {
    yawDelta: sample?.look?.yaw || 0,
    pitchDelta: sample?.look?.pitch || 0,
    active: Boolean(sample?.look?.active),
  }
  const engaged =
    (stickActive && (stick[0] !== 0 || stick[1] !== 0)) ||
    throttle !== null ||
    boost ||
    brake ||
    cannon

  return {
    stick,
    stickActive,
    throttle,
    boost,
    brake,
    cannon,
    look,
    engaged,
    heldKeys: sample?.heldKeys || new Set(),
  }
}
