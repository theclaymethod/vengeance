// Original Relic shared mobile touch-control component (PAD1).
// Scoped gesture isolation, independent pointer ownership, safe-area layout,
// accessible controls, mode transitions, and sim-time-independent sampling.

const CAPTURE_PARAMS = [
  'capture',
  'cinema',
  'replay',
  'measure',
  'film',
  'fixed',
  'man',
  'bot',
  'scene',
  'studio',
]

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

export function isCaptureEnvironment(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false
  try {
    if (win.navigator?.webdriver || win.__offlineTest) return true
    const params = new URLSearchParams(win.location?.search || '')
    for (const key of CAPTURE_PARAMS) {
      if (params.has(key)) return true
    }
  } catch {}
  return false
}

export function applyResponseCurve(v, curve = 'quadratic') {
  const n = clamp(v, 0, 1)
  if (typeof curve === 'function') return clamp(curve(n), 0, 1)
  if (curve === 'linear') return n
  if (curve === 'cubic') return n * n * n
  // Default quadratic blend matching Maverick's tactile center precision.
  return n * (0.4 + 0.6 * n)
}

/**
 * Pure stick kinematics helper (usable on CPU without DOM).
 * Evaluates normalized stick output and trailing-center update from pointer delta.
 */
export function evaluateStick(dx, dy, options = {}) {
  const deadzonePx = options.deadzonePx ?? 7
  const radiusPx = Math.max(1, options.radiusPx ?? 52)
  const sensitivity = options.sensitivity ?? 1
  const invertY = Boolean(options.invertY)
  const trailing = options.trailing !== false
  const curve = options.curve ?? 'quadratic'

  const reach = Math.hypot(dx, dy)
  if (reach <= 1e-6) {
    return {
      x: 0,
      y: 0,
      rawX: 0,
      rawY: 0,
      magnitude: 0,
      angle: 0,
      knobX: 0,
      knobY: 0,
      trailDx: 0,
      trailDy: 0,
    }
  }

  const unitX = dx / reach
  const unitY = dy / reach
  const limit = radiusPx + deadzonePx
  let trailDx = 0
  let trailDy = 0
  if (trailing && reach > limit) {
    trailDx = dx - unitX * limit
    trailDy = dy - unitY * limit
  }

  const linear = clamp((reach - deadzonePx) / radiusPx, 0, 1)
  const curved = clamp(applyResponseCurve(linear, curve) * sensitivity, 0, 1)
  const rawX = unitX * linear || 0
  const rawY = -unitY * linear * (invertY ? -1 : 1) || 0
  const x = unitX * curved || 0
  const y = -unitY * curved * (invertY ? -1 : 1) || 0
  const knobReach = Math.min(reach, radiusPx)
  return {
    x,
    y,
    rawX,
    rawY,
    magnitude: curved,
    angle: Math.atan2(y, x),
    knobX: unitX * knobReach,
    knobY: unitY * knobReach,
    trailDx,
    trailDy,
  }
}

/**
 * Pure multi-owner ledger for actions and mapped keys.
 * Keeps an action/key active until its LAST owner (pointer or keyboard) releases.
 */
export function createOwnerLedger() {
  const pointerOwners = new Map() // pointerId -> { controlId, action, key }
  const keyboardOwners = new Map() // ownerId -> { controlId, action, key }

  function acquirePointer(pointerId, entry) {
    pointerOwners.set(pointerId, { ...entry })
  }

  function releasePointer(pointerId) {
    return pointerOwners.delete(pointerId)
  }

  function releasePointersByControl(controlId) {
    let changed = false
    for (const [pid, entry] of pointerOwners) {
      if (entry.controlId === controlId) {
        pointerOwners.delete(pid)
        changed = true
      }
    }
    return changed
  }

  function acquireKeyboard(ownerId, entry) {
    keyboardOwners.set(ownerId, { ...entry })
  }

  function releaseKeyboard(ownerId) {
    return keyboardOwners.delete(ownerId)
  }

  function releaseKeyboardByControl(controlId) {
    let changed = false
    for (const [oid, entry] of keyboardOwners) {
      if (entry.controlId === controlId) {
        keyboardOwners.delete(oid)
        changed = true
      }
    }
    return changed
  }

  function clear() {
    const hadAny = pointerOwners.size > 0 || keyboardOwners.size > 0
    pointerOwners.clear()
    keyboardOwners.clear()
    return hadAny
  }

  function isControlHeld(controlId) {
    for (const entry of pointerOwners.values()) {
      if (entry.controlId === controlId) return true
    }
    for (const entry of keyboardOwners.values()) {
      if (entry.controlId === controlId) return true
    }
    return false
  }

  function snapshot(knownActions = []) {
    const actions = Object.create(null)
    for (const name of knownActions) actions[name] = false
    const heldKeys = new Set()
    for (const entry of pointerOwners.values()) {
      if (entry.action) actions[entry.action] = true
      if (entry.key) heldKeys.add(entry.key)
    }
    for (const entry of keyboardOwners.values()) {
      if (entry.action) actions[entry.action] = true
      if (entry.key) heldKeys.add(entry.key)
    }
    return {
      actions,
      heldKeys,
      pointerCount: pointerOwners.size,
      keyboardCount: keyboardOwners.size,
    }
  }

  return {
    acquirePointer,
    releasePointer,
    releasePointersByControl,
    acquireKeyboard,
    releaseKeyboard,
    releaseKeyboardByControl,
    clear,
    isControlHeld,
    snapshot,
  }
}

export const TOUCH_PAD_STYLES = `
.relic-pad {
  position: fixed;
  inset: 0;
  z-index: 40;
  pointer-events: none;
  --rp-safe-left: max(16px, env(safe-area-inset-left, 0px));
  --rp-safe-right: max(16px, env(safe-area-inset-right, 0px));
  --rp-safe-top: max(16px, env(safe-area-inset-top, 0px));
  --rp-safe-bottom: max(18px, env(safe-area-inset-bottom, 0px));
  --rp-stick-size: 116px;
  --rp-knob-size: 46px;
  --rp-btn-primary: 72px;
  --rp-btn-secondary: 58px;
  --rp-btn-aux: 50px;
  --rp-bg: rgba(9, 18, 28, 0.72);
  --rp-bg-held: rgba(255, 206, 108, 0.92);
  --rp-border: rgba(255, 255, 255, 0.24);
  --rp-ink: #f4f7fa;
  --rp-ink-held: #101822;
  --rp-accent: #7bf0d2;
  --rp-hot: #ff6b4a;
  font: 600 13px/1 -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
}
.relic-pad[hidden] {
  display: none !important;
}
.relic-pad-control,
.relic-pad-control *,
.relic-pad-control svg,
.relic-pad-control svg * {
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
}
.relic-pad-control {
  pointer-events: auto;
  touch-action: none;
  box-sizing: border-box;
}
.relic-pad-control * {
  pointer-events: none;
}
.relic-pad-look {
  position: absolute;
  top: calc(var(--rp-safe-top) + 56px);
  right: 0;
  bottom: 0;
  left: 42%;
  z-index: 1;
}
.relic-pad-stick {
  position: absolute;
  left: var(--rp-safe-left);
  bottom: calc(var(--rp-safe-bottom) + 12px);
  width: var(--rp-stick-size);
  height: var(--rp-stick-size);
  border-radius: 50%;
  background: var(--rp-bg);
  border: 1px solid var(--rp-border);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06), 0 6px 20px rgba(0, 0, 0, 0.35);
  z-index: 3;
}
.relic-pad-stick::before,
.relic-pad-stick::after {
  content: '';
  position: absolute;
  background: rgba(255, 255, 255, 0.16);
}
.relic-pad-stick::before {
  left: 50%;
  top: 18%;
  bottom: 18%;
  width: 1px;
  transform: translateX(-0.5px);
}
.relic-pad-stick::after {
  top: 50%;
  left: 18%;
  right: 18%;
  height: 1px;
  transform: translateY(-0.5px);
}
.relic-pad-knob {
  position: absolute;
  left: 50%;
  top: 50%;
  width: var(--rp-knob-size);
  height: var(--rp-knob-size);
  margin: calc(var(--rp-knob-size) * -0.5) 0 0 calc(var(--rp-knob-size) * -0.5);
  border-radius: 50%;
  background: rgba(244, 247, 250, 0.88);
  box-shadow: 0 3px 12px rgba(0, 0, 0, 0.45);
  transition: transform 140ms cubic-bezier(0.22, 1, 0.36, 1), background 120ms ease;
  will-change: transform;
}
.relic-pad-stick[data-held='true'] .relic-pad-knob {
  transition: none;
  background: var(--rp-bg-held);
}
.relic-pad-throttle {
  position: absolute;
  left: calc(var(--rp-safe-left) + var(--rp-stick-size) + 14px);
  bottom: calc(var(--rp-safe-bottom) + 14px);
  width: 44px;
  height: 112px;
  border-radius: 22px;
  background: var(--rp-bg);
  border: 1px solid var(--rp-border);
  z-index: 3;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 5px;
}
.relic-pad-throttle-fill {
  width: 100%;
  border-radius: 17px;
  background: linear-gradient(180deg, var(--rp-bg-held), var(--rp-accent));
  height: calc(var(--rp-throttle, 0.78) * 100%);
  min-height: 8px;
}
.relic-pad-btn {
  position: absolute;
  z-index: 4;
  min-width: 44px;
  min-height: 44px;
  padding: 0 8px;
  border-radius: 50%;
  border: 1px solid var(--rp-border);
  background: var(--rp-bg);
  color: var(--rp-ink);
  font: inherit;
  display: grid;
  place-items: center;
  text-align: center;
  cursor: pointer;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.32);
  transition: transform 90ms ease-out, background 90ms ease-out, color 90ms ease-out;
}
.relic-pad-btn:focus-visible {
  outline: 2px solid var(--rp-accent);
  outline-offset: 2px;
}
.relic-pad-btn[disabled] {
  opacity: 0.45;
  cursor: default;
}
.relic-pad-btn[data-pressed='true'],
.relic-pad-btn[aria-pressed='true'] {
  background: var(--rp-bg-held);
  color: var(--rp-ink-held);
  border-color: transparent;
  transform: scale(0.92);
}
.relic-pad-btn[data-armed='true'] {
  box-shadow: 0 0 0 2px var(--rp-accent), 0 6px 18px rgba(0, 0, 0, 0.32);
}
.relic-pad-btn[data-hot='true'] {
  border-color: var(--rp-hot);
}
.relic-pad-btn[data-slot='primary'] {
  right: var(--rp-safe-right);
  bottom: calc(var(--rp-safe-bottom) + 12px);
  width: var(--rp-btn-primary);
  height: var(--rp-btn-primary);
}
.relic-pad-btn[data-slot='secondary'] {
  right: calc(var(--rp-safe-right) + var(--rp-btn-primary) + 12px);
  bottom: calc(var(--rp-safe-bottom) + 16px);
  width: var(--rp-btn-secondary);
  height: var(--rp-btn-secondary);
}
.relic-pad-btn[data-slot='upper'] {
  right: calc(var(--rp-safe-right) + 4px);
  bottom: calc(var(--rp-safe-bottom) + var(--rp-btn-primary) + 24px);
  width: var(--rp-btn-secondary);
  height: var(--rp-btn-secondary);
}
.relic-pad-btn[data-slot='upper-inboard'] {
  right: calc(var(--rp-safe-right) + var(--rp-btn-primary) + 14px);
  bottom: calc(var(--rp-safe-bottom) + var(--rp-btn-secondary) + 28px);
  width: var(--rp-btn-aux);
  height: var(--rp-btn-aux);
}
.relic-pad-btn[data-slot='top-right'] {
  right: calc(var(--rp-safe-right) + 6px);
  bottom: calc(var(--rp-safe-bottom) + var(--rp-btn-primary) + var(--rp-btn-secondary) + 34px);
  width: var(--rp-btn-aux);
  height: var(--rp-btn-aux);
}
.relic-pad-btn[data-slot='left-adjacent'] {
  left: calc(var(--rp-safe-left) + var(--rp-stick-size) + 14px);
  bottom: calc(var(--rp-safe-bottom) + 16px);
  width: var(--rp-btn-aux);
  height: var(--rp-btn-aux);
}
@media (orientation: landscape) and (max-height: 500px) {
  .relic-pad {
    --rp-stick-size: 96px;
    --rp-knob-size: 40px;
    --rp-btn-primary: 62px;
    --rp-btn-secondary: 50px;
    --rp-btn-aux: 44px;
    font-size: 12px;
  }
  .relic-pad-throttle {
    height: 94px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .relic-pad-knob,
  .relic-pad-btn {
    transition: none;
  }
  .relic-pad-btn[data-pressed='true'],
  .relic-pad-btn[aria-pressed='true'] {
    transform: none;
  }
}
`

function ensureStyles(doc) {
  if (doc.querySelector('style[data-relic-pad-style]')) return
  const style = doc.createElement('style')
  style.setAttribute('data-relic-pad-style', '')
  style.textContent = TOUCH_PAD_STYLES
  doc.head.appendChild(style)
}

function attachGestureGuards(el, cleanup) {
  const prevent = (e) => e.preventDefault()
  el.addEventListener('touchstart', prevent, { passive: false })
  el.addEventListener('contextmenu', prevent)
  el.addEventListener('selectstart', prevent)
  el.addEventListener('dragstart', prevent)
  cleanup.push(() => {
    el.removeEventListener('touchstart', prevent)
    el.removeEventListener('contextmenu', prevent)
    el.removeEventListener('selectstart', prevent)
    el.removeEventListener('dragstart', prevent)
  })
}

export function createTouchPad(options = {}) {
  const doc = options.document || document
  const win = doc.defaultView || window
  const mount = options.mount || doc.body
  const cleanup = []

  ensureStyles(doc)

  const captureSuppressed = !options.ignoreCaptureFlags && isCaptureEnvironment(win)
  const coarseQuery = win.matchMedia ? win.matchMedia('(pointer: coarse)') : { matches: false }

  const root = doc.createElement('div')
  root.className = 'relic-pad'
  root.setAttribute('role', 'region')
  root.setAttribute('aria-label', options.ariaLabel || 'Touch controls')
  if (options.id) root.id = options.id

  // Mode registry: options.modes[name] can override stick, look, throttle, actions.
  const modes = options.modes || {
    default: {
      stick: options.stick ?? true,
      look: options.look ?? false,
      throttle: options.throttle ?? false,
      actions: options.actions || [],
    },
  }
  let currentMode = options.initialMode || Object.keys(modes)[0] || 'default'
  let enabled = options.enabled !== false
  let forceVisible = options.forceVisible ?? null

  const stickCfg = {
    deadzonePx: 7,
    radiusPx: 52,
    trailing: true,
    curve: 'quadratic',
    invertY: false,
    sensitivity: 1,
    ...(typeof options.stick === 'object' ? options.stick : {}),
  }

  const lookCfg = {
    sensitivity: 0.0055,
    invertY: false,
    ...(typeof options.look === 'object' ? options.look : {}),
  }

  const throttleCfg = {
    initial: 0.78,
    min: 0,
    max: 1,
    ...(typeof options.throttle === 'object' ? options.throttle : {}),
  }

  // Independent pointer states
  const stickState = {
    pointerId: null,
    originX: 0,
    originY: 0,
    x: 0,
    y: 0,
    rawX: 0,
    rawY: 0,
    magnitude: 0,
    angle: 0,
    active: false,
  }

  const lookState = {
    pointerId: null,
    lastX: 0,
    lastY: 0,
    dx: 0,
    dy: 0,
    active: false,
  }

  const throttleState = {
    pointerId: null,
    value: clamp(throttleCfg.initial, throttleCfg.min, throttleCfg.max),
    lastSampled: clamp(throttleCfg.initial, throttleCfg.min, throttleCfg.max),
    active: false,
  }

  const ledger = createOwnerLedger()
  const toggleStates = new Map() // actionId -> boolean
  const controlElements = new Map() // id -> { el, def }
  let activeDefs = []

  // --- Build Look Zone ---
  const lookEl = doc.createElement('div')
  lookEl.className = 'relic-pad-control relic-pad-look'
  lookEl.setAttribute('aria-hidden', 'true')
  attachGestureGuards(lookEl, cleanup)
  root.appendChild(lookEl)

  const releaseLook = (pointerId) => {
    if (lookState.pointerId !== pointerId) return
    lookState.pointerId = null
    lookState.active = false
  }
  lookEl.addEventListener('pointerdown', (e) => {
    if (!enabled || lookEl.hidden) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (lookState.pointerId !== null) return
    if (e.pointerType !== 'mouse') e.preventDefault()
    try { lookEl.setPointerCapture(e.pointerId) } catch {}
    lookState.pointerId = e.pointerId
    lookState.lastX = e.clientX
    lookState.lastY = e.clientY
    lookState.active = true
  })
  lookEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookState.pointerId) return
    const dx = e.clientX - lookState.lastX
    const dy = e.clientY - lookState.lastY
    lookState.lastX = e.clientX
    lookState.lastY = e.clientY
    lookState.dx += dx
    lookState.dy += dy
  })
  const onLookEnd = (e) => releaseLook(e.pointerId)
  lookEl.addEventListener('pointerup', onLookEnd)
  lookEl.addEventListener('pointercancel', onLookEnd)
  lookEl.addEventListener('lostpointercapture', onLookEnd)

  // --- Build Left Virtual Stick ---
  const stickEl = doc.createElement('div')
  stickEl.className = 'relic-pad-control relic-pad-stick'
  stickEl.setAttribute('role', 'application')
  stickEl.setAttribute('aria-label', stickCfg.ariaLabel || 'Flight and steering stick')
  const knobEl = doc.createElement('div')
  knobEl.className = 'relic-pad-knob'
  stickEl.appendChild(knobEl)
  attachGestureGuards(stickEl, cleanup)
  root.appendChild(stickEl)

  function renderKnob(kx, ky, held) {
    stickEl.dataset.held = held ? 'true' : 'false'
    knobEl.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0)`
  }

  function resetStick() {
    stickState.pointerId = null
    stickState.x = 0
    stickState.y = 0
    stickState.rawX = 0
    stickState.rawY = 0
    stickState.magnitude = 0
    stickState.angle = 0
    stickState.active = false
    renderKnob(0, 0, false)
  }

  function updateStickFromPoint(clientX, clientY) {
    const out = evaluateStick(clientX - stickState.originX, clientY - stickState.originY, stickCfg)
    if (out.trailDx || out.trailDy) {
      stickState.originX += out.trailDx
      stickState.originY += out.trailDy
    }
    stickState.x = out.x
    stickState.y = out.y
    stickState.rawX = out.rawX
    stickState.rawY = out.rawY
    stickState.magnitude = out.magnitude
    stickState.angle = out.angle
    renderKnob(out.knobX, out.knobY, true)
  }

  stickEl.addEventListener('pointerdown', (e) => {
    if (!enabled || stickEl.hidden) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (stickState.pointerId !== null) return
    if (e.pointerType !== 'mouse') e.preventDefault()
    try { stickEl.setPointerCapture(e.pointerId) } catch {}
    stickState.pointerId = e.pointerId
    stickState.active = true
    const rect = stickEl.getBoundingClientRect()
    stickState.originX = rect.left + rect.width / 2
    stickState.originY = rect.top + rect.height / 2
    updateStickFromPoint(e.clientX, e.clientY)
    options.onEngage?.('stick')
  })
  stickEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickState.pointerId) return
    updateStickFromPoint(e.clientX, e.clientY)
  })
  const onStickEnd = (e) => {
    if (e.pointerId === stickState.pointerId) resetStick()
  }
  stickEl.addEventListener('pointerup', onStickEnd)
  stickEl.addEventListener('pointercancel', onStickEnd)
  stickEl.addEventListener('lostpointercapture', onStickEnd)

  // --- Build Throttle Strip (optional) ---
  const throttleEl = doc.createElement('div')
  throttleEl.className = 'relic-pad-control relic-pad-throttle'
  throttleEl.setAttribute('role', 'slider')
  throttleEl.setAttribute('aria-label', throttleCfg.ariaLabel || 'Throttle')
  throttleEl.setAttribute('aria-orientation', 'vertical')
  throttleEl.setAttribute('aria-valuemin', String(throttleCfg.min))
  throttleEl.setAttribute('aria-valuemax', String(throttleCfg.max))
  throttleEl.setAttribute('aria-valuenow', throttleState.value.toFixed(2))
  throttleEl.tabIndex = 0
  const throttleFill = doc.createElement('div')
  throttleFill.className = 'relic-pad-throttle-fill'
  throttleEl.appendChild(throttleFill)
  attachGestureGuards(throttleEl, cleanup)
  root.appendChild(throttleEl)

  function syncThrottleVisual() {
    const norm = (throttleState.value - throttleCfg.min) / Math.max(1e-6, throttleCfg.max - throttleCfg.min)
    throttleEl.style.setProperty('--rp-throttle', norm.toFixed(3))
    throttleEl.setAttribute('aria-valuenow', throttleState.value.toFixed(2))
  }
  syncThrottleVisual()

  function updateThrottleFromY(clientY) {
    const rect = throttleEl.getBoundingClientRect()
    const frac = clamp(1 - (clientY - rect.top) / Math.max(1, rect.height), 0, 1)
    throttleState.value = throttleCfg.min + frac * (throttleCfg.max - throttleCfg.min)
    syncThrottleVisual()
  }

  throttleEl.addEventListener('pointerdown', (e) => {
    if (!enabled || throttleEl.hidden) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (throttleState.pointerId !== null) return
    if (e.pointerType !== 'mouse') e.preventDefault()
    try { throttleEl.setPointerCapture(e.pointerId) } catch {}
    throttleState.pointerId = e.pointerId
    throttleState.active = true
    updateThrottleFromY(e.clientY)
    options.onEngage?.('throttle')
  })
  throttleEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== throttleState.pointerId) return
    updateThrottleFromY(e.clientY)
  })
  const onThrottleEnd = (e) => {
    if (e.pointerId !== throttleState.pointerId) return
    throttleState.pointerId = null
    throttleState.active = false
  }
  throttleEl.addEventListener('pointerup', onThrottleEnd)
  throttleEl.addEventListener('pointercancel', onThrottleEnd)
  throttleEl.addEventListener('lostpointercapture', onThrottleEnd)
  throttleEl.addEventListener('keydown', (e) => {
    if (!enabled || throttleEl.hidden) return
    const step = (throttleCfg.max - throttleCfg.min) * 0.08
    if (e.code === 'ArrowUp' || e.code === 'ArrowRight') {
      e.preventDefault()
      throttleState.value = clamp(throttleState.value + step, throttleCfg.min, throttleCfg.max)
      syncThrottleVisual()
    } else if (e.code === 'ArrowDown' || e.code === 'ArrowLeft') {
      e.preventDefault()
      throttleState.value = clamp(throttleState.value - step, throttleCfg.min, throttleCfg.max)
      syncThrottleVisual()
    }
  })

  // --- Action Buttons ---
  function syncButtonVisuals() {
    for (const [id, { el, def }] of controlElements) {
      if (def.kind === 'toggle') {
        el.setAttribute('aria-pressed', toggleStates.get(def.action || id) ? 'true' : 'false')
        delete el.dataset.pressed
      } else {
        el.dataset.pressed = ledger.isControlHeld(id) ? 'true' : 'false'
      }
    }
  }

  function ensureButton(def) {
    let record = controlElements.get(def.id)
    if (!record) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'relic-pad-control relic-pad-btn'
      attachGestureGuards(btn, cleanup)

      btn.addEventListener('pointerdown', (e) => {
        const cur = controlElements.get(def.id)?.def
        if (!enabled || btn.hidden || btn.disabled || !cur) return
        if (e.pointerType === 'mouse' && e.button !== 0) return
        if (e.pointerType !== 'mouse') e.preventDefault()
        try { btn.setPointerCapture(e.pointerId) } catch {}
        const actionName = cur.action || cur.id
        options.onEngage?.(actionName)
        if (cur.kind === 'tap') {
          btn.dataset.pressed = 'true'
          ledger.acquirePointer(e.pointerId, { controlId: cur.id, action: null, key: null })
          options.onTrigger?.(actionName, cur, e)
          return
        }
        if (cur.kind === 'toggle') {
          const next = !toggleStates.get(actionName)
          toggleStates.set(actionName, next)
          syncButtonVisuals()
          options.onToggle?.(actionName, next, cur, e)
          return
        }
        ledger.acquirePointer(e.pointerId, { controlId: cur.id, action: actionName, key: cur.key || null })
        syncButtonVisuals()
      })

      const releaseBtnPointer = (e) => {
        if (ledger.releasePointer(e.pointerId)) syncButtonVisuals()
      }
      btn.addEventListener('pointerup', releaseBtnPointer)
      btn.addEventListener('pointercancel', releaseBtnPointer)
      btn.addEventListener('lostpointercapture', releaseBtnPointer)

      btn.addEventListener('keydown', (e) => {
        const cur = controlElements.get(def.id)?.def
        if (!enabled || btn.hidden || btn.disabled || !cur) return
        if (e.code !== 'Space' && e.code !== 'Enter') return
        e.preventDefault()
        if (e.repeat) return
        const actionName = cur.action || cur.id
        if (cur.kind === 'tap') {
          options.onTrigger?.(actionName, cur, e)
          return
        }
        if (cur.kind === 'toggle') {
          const next = !toggleStates.get(actionName)
          toggleStates.set(actionName, next)
          syncButtonVisuals()
          options.onToggle?.(actionName, next, cur, e)
          return
        }
        ledger.acquireKeyboard(`kbd:${cur.id}`, { controlId: cur.id, action: actionName, key: cur.key || null })
        syncButtonVisuals()
      })
      const releaseBtnKey = () => {
        if (ledger.releaseKeyboard(`kbd:${def.id}`)) syncButtonVisuals()
      }
      btn.addEventListener('keyup', releaseBtnKey)
      btn.addEventListener('blur', releaseBtnKey)

      root.appendChild(btn)
      record = { el: btn, def }
      controlElements.set(def.id, record)
    }
    record.def = def
    const { el } = record
    el.dataset.id = def.id
    el.dataset.slot = def.slot || 'primary'
    el.setAttribute('aria-label', def.ariaLabel || def.label || def.id)
    if (el.textContent !== (def.label ?? def.id)) el.textContent = def.label ?? def.id
    el.disabled = Boolean(def.disabled)
    el.hidden = Boolean(def.hidden)
    if (def.kind === 'toggle' && !toggleStates.has(def.action || def.id)) {
      toggleStates.set(def.action || def.id, Boolean(def.pressed))
    }
    return record
  }

  function applyVisibility() {
    const autoShow =
      !captureSuppressed &&
      (coarseQuery.matches || ((win.navigator?.maxTouchPoints || 0) > 0 && win.innerWidth <= 820))
    const visible = enabled && (forceVisible !== null ? Boolean(forceVisible) : autoShow)
    root.hidden = !visible
    if (!visible) clearAll()
  }

  function setMode(modeName) {
    const spec = modes[modeName]
    if (!spec) throw new Error(`Unknown touch-pad mode: ${modeName}`)
    currentMode = modeName

    const showStick = Boolean(spec.stick)
    const showLook = Boolean(spec.look)
    const showThrottle = Boolean(spec.throttle)

    stickEl.hidden = !showStick
    if (!showStick) resetStick()

    lookEl.hidden = !showLook
    if (!showLook) {
      lookState.pointerId = null
      lookState.active = false
      lookState.dx = 0
      lookState.dy = 0
    }

    throttleEl.hidden = !showThrottle
    if (!showThrottle) {
      throttleState.pointerId = null
      throttleState.active = false
    }

    activeDefs = spec.actions || []
    const visibleIds = new Set()
    for (const def of activeDefs) {
      ensureButton(def)
      if (!def.hidden) visibleIds.add(def.id)
    }
    for (const [id, { el }] of controlElements) {
      if (!visibleIds.has(id)) {
        el.hidden = true
        ledger.releasePointersByControl(id)
        ledger.releaseKeyboardByControl(id)
      }
    }
    syncButtonVisuals()
  }

  function setActionState(id, patch = {}) {
    const record = controlElements.get(id)
    if (!record) return
    const { el, def } = record
    if ('label' in patch && el.textContent !== patch.label) el.textContent = patch.label
    if ('ariaLabel' in patch) el.setAttribute('aria-label', patch.ariaLabel)
    if ('disabled' in patch) el.disabled = Boolean(patch.disabled)
    if ('armed' in patch) el.dataset.armed = patch.armed ? 'true' : 'false'
    if ('hot' in patch) el.dataset.hot = patch.hot ? 'true' : 'false'
    if ('pressed' in patch && def.kind === 'toggle') {
      toggleStates.set(def.action || id, Boolean(patch.pressed))
    }
    if ('hidden' in patch) {
      el.hidden = Boolean(patch.hidden)
      if (el.hidden) {
        ledger.releasePointersByControl(id)
        ledger.releaseKeyboardByControl(id)
      }
    }
    syncButtonVisuals()
  }

  function setThrottle(value) {
    throttleState.value = clamp(value, throttleCfg.min, throttleCfg.max)
    throttleState.lastSampled = throttleState.value
    syncThrottleVisual()
  }

  function setStickOptions(patch = {}) {
    Object.assign(stickCfg, patch)
  }

  function clearAll() {
    resetStick()
    lookState.pointerId = null
    lookState.active = false
    lookState.dx = 0
    lookState.dy = 0
    throttleState.pointerId = null
    throttleState.active = false
    ledger.clear()
    syncButtonVisuals()
  }

  // Global safety fallbacks for lost capture, cancel, blur, backgrounding.
  const onGlobalPointerEnd = (e) => {
    if (e.pointerId === stickState.pointerId) resetStick()
    if (e.pointerId === lookState.pointerId) releaseLook(e.pointerId)
    if (e.pointerId === throttleState.pointerId) {
      throttleState.pointerId = null
      throttleState.active = false
    }
    if (ledger.releasePointer(e.pointerId)) syncButtonVisuals()
  }
  const onBlur = () => clearAll()
  const onVisibility = () => {
    if (doc.hidden) clearAll()
  }
  const onMediaChange = () => applyVisibility()

  win.addEventListener('pointerup', onGlobalPointerEnd, true)
  win.addEventListener('pointercancel', onGlobalPointerEnd, true)
  win.addEventListener('blur', onBlur)
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('resize', onMediaChange)
  coarseQuery.addEventListener?.('change', onMediaChange)

  cleanup.push(() => {
    win.removeEventListener('pointerup', onGlobalPointerEnd, true)
    win.removeEventListener('pointercancel', onGlobalPointerEnd, true)
    win.removeEventListener('blur', onBlur)
    doc.removeEventListener('visibilitychange', onVisibility)
    win.removeEventListener('resize', onMediaChange)
    coarseQuery.removeEventListener?.('change', onMediaChange)
  })

  mount.appendChild(root)
  setMode(currentMode)
  applyVisibility()

  function sample({ consumeLook = true } = {}) {
    const dx = lookState.dx
    const dy = lookState.dy
    if (consumeLook) {
      lookState.dx = 0
      lookState.dy = 0
    }
    const knownActions = activeDefs.map((d) => d.action || d.id)
    const snap = ledger.snapshot(knownActions)
    for (const [actionName, val] of toggleStates) {
      snap.actions[actionName] = val
    }
    const throttleDelta = throttleState.value - throttleState.lastSampled
    throttleState.lastSampled = throttleState.value
    const activePointers =
      (stickState.active ? 1 : 0) +
      (lookState.active ? 1 : 0) +
      (throttleState.active ? 1 : 0) +
      snap.pointerCount

    return {
      timestamp: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      mode: currentMode,
      stick: {
        x: stickState.x,
        y: stickState.y,
        rawX: stickState.rawX,
        rawY: stickState.rawY,
        magnitude: stickState.magnitude,
        angle: stickState.angle,
        active: stickState.active,
      },
      look: {
        dx,
        dy,
        yaw: dx * lookCfg.sensitivity,
        pitch: dy * lookCfg.sensitivity * (lookCfg.invertY ? -1 : 1),
        active: lookState.active,
      },
      throttle: throttleEl.hidden
        ? null
        : {
            value: throttleState.value,
            delta: throttleDelta,
            active: throttleState.active,
          },
      actions: snap.actions,
      heldKeys: snap.heldKeys,
      activePointers,
    }
  }

  return {
    element: root,
    sample,
    setMode,
    setActionState,
    setThrottle,
    setStickOptions,
    setEnabled(next) {
      enabled = Boolean(next)
      applyVisibility()
    },
    setVisible(next) {
      forceVisible = next === null ? null : Boolean(next)
      applyVisibility()
    },
    clear: clearAll,
    destroy() {
      clearAll()
      for (const fn of cleanup) fn()
      root.remove()
    },
  }
}
