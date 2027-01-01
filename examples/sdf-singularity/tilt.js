const deadzone = 2.5
const lock = 24
const degrees = 180 / Math.PI

export function tilt(onEnable) {
  const toggle = document.querySelector('#tilt')
  const recenter = document.querySelector('#recenter')
  const Orientation = window.DeviceOrientationEvent
  let on = false, neutral = null, value = 0, timeout

  // Roll is gamma in portrait and beta in landscape. Both are rebuilt from
  // gravity so they stay finite and continuous around an upright phone.
  function roll({ beta, gamma }) {
    const b = beta / degrees, g = gamma / degrees
    const angle = screen.orientation?.angle ?? ((window.orientation || 0) + 360) % 360
    if (angle === 90 || angle === 270)
      return Math.asin(Math.sin(b)) * degrees * (angle === 90 ? 1 : -1)
    const x = Math.cos(b) * Math.sin(g), z = Math.abs(Math.cos(b) * Math.cos(g))
    return Math.atan2(x, Math.max(z, .5)) * degrees * (angle === 180 ? -1 : 1)
  }
  function calibrate() {
    neutral = null
    value = 0
  }
  function read(event) {
    if (event.beta == null || event.gamma == null) return
    if (timeout) {
      clearTimeout(timeout)
      timeout = 0
      ready()
    }
    const angle = roll(event)
    neutral ??= angle
    const offset = angle - neutral
    const amount = Math.max(0, Math.min(1, (Math.abs(offset) - deadzone) / (lock - deadzone)))
    value = Math.sign(offset) * amount ** 1.5
  }
  function show(label) {
    toggle.textContent = label
    toggle.setAttribute('aria-pressed', on)
    recenter.hidden = !on
  }
  function stop(label = 'Tilt steer') {
    removeEventListener('deviceorientation', read)
    clearTimeout(timeout)
    timeout = 0
    on = false
    toggle.disabled = false
    calibrate()
    show(label)
  }
  function ready() {
    on = true
    toggle.disabled = false
    show('Tilt steer')
    onEnable()
  }

  toggle.hidden = !Orientation || !matchMedia('(any-pointer: coarse)').matches
  toggle.onclick = async () => {
    if (on) return stop()
    toggle.disabled = true
    try {
      // iOS only grants this from inside the tap itself.
      if (await Orientation.requestPermission?.() === 'denied') return stop('Motion access denied')
    } catch {
      return stop('Motion access denied')
    }
    calibrate()
    addEventListener('deviceorientation', read)
    timeout = setTimeout(() => stop('No tilt sensor'), 1500)
  }
  recenter.onclick = calibrate
  screen.orientation?.addEventListener('change', calibrate)
  addEventListener('orientationchange', calibrate)
  document.addEventListener('visibilitychange', calibrate)
  return () => value
}
