// Distances in CSS pixels, speeds in pixels per millisecond.
const deadzone = 3
const lock = 72
const flick = .45
const memory = 60

export function thumb(onSteer) {
  const pad = document.querySelector('#steer')
  let pointer, origin, trail = [], value = 0, drift = false

  function show(x = 0) {
    pad.classList.toggle('drift', drift)
    pad.style.setProperty('--drag', Math.max(-lock, Math.min(lock, x)))
  }
  function release() {
    pointer = undefined
    value = 0
    drift = false
    pad.classList.remove('held')
    show()
  }
  pad.onpointerdown = (e) => {
    if (pointer !== undefined || e.button) return
    pointer = e.pointerId
    pad.setPointerCapture(pointer)
    origin = e.clientX
    trail = [[e.timeStamp, origin]]
    pad.style.setProperty('--x', origin + 'px')
    pad.style.setProperty('--y', e.clientY + 'px')
    pad.classList.add('held')
  }
  pad.onpointermove = (e) => {
    if (e.pointerId !== pointer) return
    const offset = e.clientX - origin
    const amount = Math.max(0, Math.min(1, (Math.abs(offset) - deadzone) / (lock - deadzone)))
    value = Math.sign(offset) * amount ** 1.25
    trail.push([e.timeStamp, e.clientX])
    while (trail.length > 2 && e.timeStamp - trail[0][0] > memory) trail.shift()
    const [then, from] = trail[0]
    const pace = (e.clientX - from) / Math.max(16, e.timeStamp - then)
    // A flick past most of the travel latches the airbrake. Easing back frees it.
    if (amount > .65 && pace * Math.sign(offset) > flick) drift = true
    if (amount < .4) drift = false
    show(offset)
    if (!value) return
    pad.classList.add('used')
    onSteer()
  }
  pad.onlostpointercapture = (e) => { if (e.pointerId === pointer) release() }
  // Stops the iOS edge swipe, magnifier and double-tap zoom on the pad.
  pad.ontouchstart = (e) => e.preventDefault()
  window.addEventListener('blur', release)
  return { get value() { return value }, get drift() { return drift } }
}
