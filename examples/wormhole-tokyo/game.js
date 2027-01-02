import { engine } from './renderer.js'
import { names, beacons, sub, add, mul, unit, cross, dot } from './worlds.js'
const $ = (q) => document.querySelector(q)
const canvas = $('canvas'),
  hud = $('main')
const touchLayout = matchMedia('(pointer: coarse), (max-width: 680px)')
const mode = new URLSearchParams(location.search).get('mode') || 'game'
function resize() {
  const isMobile = mode === 'game' && (innerWidth <= 768 || matchMedia('(pointer: coarse)').matches)
  const scale =
    mode === 'game'
      ? (isMobile ? Math.min(devicePixelRatio, 0.65) : Math.min(devicePixelRatio, 1920 / innerWidth, 1200 / innerHeight))
      : 1
  canvas.width = mode === 'game' ? Math.round(innerWidth * scale) : 1920
  canvas.height = mode === 'game' ? Math.round(innerHeight * scale) : 1080
}
resize()
window.onresize = resize
function basis(yaw, pitch) {
  const forward = [
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch),
  ]
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)]
  return [right, cross(forward, right), forward]
}
const radius = 2.13
const gate = (dir) => [0, 2.27, 7 * dir]
// Claims the keydown slot before load, so this runs ahead of the Relic gallery's
// arrow-key listener even though play() assigns the real handler later.
window.onkeydown = () => {}
function smooth(x) {
  x = Math.min(1, Math.max(0, x))
  return x * x * (3 - 2 * x)
}
// Identify antipodal points on the two mouths. Reverse the signed
// radial distance while keeping the direction of travel in world space.
function through(eye, dir, r, distance) {
  const axis = unit(sub(gate(dir), eye))
  const exit = add(gate(-dir), mul(axis, 2 * r - distance))
  const fit = smooth((distance - r) / (4.87 - r))
  return add(mul(exit, 1 - fit), mul([0, 2.27, -4.8 * dir], fit))
}
function frame(world, eye, yaw, pitch, time, lit = [0, 0], dir = 1, r = radius) {
  const next = (world + dir + 4) % 4
  const distance = Math.hypot(...sub(gate(dir), eye))
  return {
    world,
    time,
    eye,
    basis: basis(yaw, pitch),
    zoom: 1.62,
    state: [...lit, 7 * dir, dir < 0 || lit.every(Boolean) ? 1 : 0],
    destinationEye: through(eye, dir, r, distance),
    fx: [r, distance, dir < 0 ? 1 : smooth((7 - distance) / 2.4), next],
  }
}
function showError(msg) {
  hud.hidden = true
  const el = $('#error')
  el.setAttribute('role', 'alert')
  el.hidden = false
  el.textContent =
    msg === 'WebGPU required'
      ? 'WebGPU required\nOpen Singularity in a WebGPU-enabled browser.'
      : msg
}
async function start() {
  const gpu = await engine(canvas, mode, showError)
  window.gpu = gpu
  if (mode !== 'game') {
    $('#error').hidden = true
    window.pose = (w, t = 0, x = 0, z = -3.7, yaw = 0, measure = false) =>
      gpu.render(frame(w, [x, 2.04, z], yaw, 0.028, t), measure)
    window.bake = async (i) => {
      pose((i + 3) % 4)
      const data = await gpu.exportCube()
      let parts = []
      for (let a = 0; a < data.length; a += 32768)
        parts.push(String.fromCharCode(...data.subarray(a, a + 32768)))
      return btoa(parts.join(''))
    }
    pose(0)
    return
  }
  play(gpu)
}
start().catch((e) => {
  showError(e.message)
  console.error(e)
})

function play(gpu) {
  const keys = new Set(),
    history = names.map(() => [0, 0])
  let world = 0,
    eye = [0, 2.04, -3.7],
    yaw = 0,
    pitch = 0.028,
    trip = '',
    stage = 0,
    wait = 0,
    arrival = null,
    done = false,
    lantern = false,
    brightness = 0,
    marble = true,
    marbleBlend = 1,
    held = null,
    stepUntil = 0
  let audio = null
  let drag = null,
    last = performance.now(),
    time = 0,
    tip = '',
    until = 0
  const intervals = [],
    crossings = []
  const fly = $('#fly button'),
    dive = $('#dive')
  $('#error').hidden = true
  hud.hidden = false
  function sound(hz, seconds) {
    if (!audio || audio.state !== 'running') return
    const osc = audio.createOscillator(),
      gain = audio.createGain(),
      t = audio.currentTime
    osc.frequency.setValueAtTime(hz, t)
    osc.frequency.exponentialRampToValueAtTime(hz * 1.6, t + seconds)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.047, t + 0.028)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds)
    osc.connect(gain).connect(audio.destination)
    osc.start()
    osc.stop(t + seconds)
  }
  function enable() {
    if (!audio) audio = new AudioContext()
    if (audio.state === 'suspended') audio.resume()
  }
  window.addEventListener('pointerdown', enable)
  function notify(msg, seconds = 1.8) {
    tip = msg
    until = time + seconds
  }
  function ignite(i) {
    let lit = history[world]
    if (lit[i]) return
    lit[i] = 1
    sound(420 + 155 * i, 0.42)
    notify(
      lit.every(Boolean)
        ? world === 3
          ? 'Core unlocked'
          : 'Wormhole charged'
        : 'One more beacon',
    )
  }
  function stop() {
    trip = ''
    stage = 0
    wait = 0
  }
  function startTrip(type) {
    if (done) {
      world = 0
      history.forEach((x) => x.fill(0))
      eye = [0, 2.04, -3.7]
      done = false
      arrival = null
      yaw = 0
      pitch = 0.028
    }
    stop()
    held = null
    stepUntil = 0
    trip = type
    until = 0
    window.journey.startIndex = intervals.length
  }
  const path = $('#path')
  path.onclick = () => {
    const paths = { neural: 'dual', dual: 'neural' }
    gpu.selectPath(paths[gpu.path])
    path.textContent = {
      neural: 'Neural Portal',
      dual: 'Dual Geometry',
    }[gpu.path]
  }
  fly.onclick = () => (trip ? stop() : startTrip('auto'))
  dive.onclick = () => startTrip('dive')
  const lamp = $('#lamp'),
    lens = $('#lens'),
    forward = $('#forward')
  lamp.onclick = () => {
    lantern = !lantern
    lamp.setAttribute('aria-pressed', String(lantern))
  }
  lens.onclick = () => {
    marble = !marble
    lens.setAttribute('aria-pressed', String(marble))
    lens.textContent = marble ? 'Pocket Marble' : 'Dive Portal'
  }
  // A quick tap advances one metre. Capture keeps a hold independent
  // of a second finger steering the canvas, even outside the button.
  function stepForward() {
    stop()
    stepUntil = time + 0.24
  }
  forward.onpointerdown = (e) => {
    if (held !== null || e.button !== 0) return
    forward.setPointerCapture(e.pointerId)
    held = e.pointerId
    stepForward()
  }
  forward.onpointerup = (e) => {
    if (held === e.pointerId) held = null
  }
  forward.onlostpointercapture = forward.onpointercancel = (e) => {
    if (held === e.pointerId) {
      held = null
      stepUntil = 0
    }
  }
  forward.onclick = (e) => {
    if (e.detail === 0) stepForward()
  }
  window.onkeydown = (e) => {
    if (e.code.startsWith('Arrow')) e.preventDefault()
    if (e.repeat) return
    enable()
    if (e.code === 'KeyL') lamp.click()
    if (e.code === 'KeyM') lens.click()
    if (e.code === 'KeyH') hud.hidden = !hud.hidden
    if (e.code === 'Escape') stop()
    if (/^(Key[WASDQE]|Arrow(Left|Right|Up|Down))$/.test(e.code)) {
      stop()
      keys.add(e.code)
      e.preventDefault()
    }
  }
  window.onkeyup = (e) => keys.delete(e.code)
  window.onblur = () => {
    keys.clear()
    held = null
    stepUntil = 0
    drag = null
  }
  canvas.onpointerdown = (e) => {
    if (drag || e.button !== 0) return
    stop()
    canvas.setPointerCapture(e.pointerId)
    drag = {
      id: e.pointerId,
      speed: e.pointerType === 'touch' ? 0.006 : 0.004,
      x: e.clientX,
      y: e.clientY,
      yaw,
      pitch,
    }
  }
  canvas.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return
    yaw = drag.yaw + (e.clientX - drag.x) * drag.speed
    pitch = Math.max(-1.3, Math.min(1.3, drag.pitch - (e.clientY - drag.y) * drag.speed))
  }
  canvas.onpointercancel = canvas.onlostpointercapture = (e) => {
    if (drag?.id === e.pointerId) drag = null
  }
  canvas.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return
    const moved = Math.hypot(e.clientX - drag.x, e.clientY - drag.y)
    drag = null
    if (moved > 6) return
    const { basis: [r, u, f], zoom, state, fx } = current()
    const ray = unit(
      add(
        f,
        add(
          mul(r, (2 * e.clientX - innerWidth) / innerHeight / zoom),
          mul(u, (1 - (2 * e.clientY) / innerHeight) / zoom),
        ),
      ),
    )
    for (let j = 0; j < 2; j++) {
      const diff = sub(beacons[j], eye)
      if (dot(diff, ray) > 0 && Math.hypot(...cross(diff, ray)) < 0.52) {
        ignite(j)
        return
      }
    }
    const delta = sub([0, 2.27, state[2]], eye)
    if (dot(delta, ray) > 0 && Math.hypot(...cross(delta, ray)) < fx[0])
      startTrip(state[2] < 0 ? 'back' : 'dive')
  }
  function gateRadius(dir) {
    if (done) return 0
    return dir > 0 || world > 0 ? radius : 0
  }
  let approachSpeed = 0
  function current() {
    // Stay on the approaching sphere even while strafing or looking away.
    const dir =
      Math.abs(eye[2]) > 3.6 && gateRadius(Math.sign(eye[2])) > 0
        ? Math.sign(eye[2])
        : Math.cos(yaw) >= 0
          ? 1
          : -1
    const s = frame(world, eye, yaw, pitch, time, history[world], dir, gateRadius(dir))
    s.destinationLit = history[s.fx[3]]
    s.zoom *= Math.min(1, 0.48 + (0.52 * innerWidth) / innerHeight)
    s.lantern = brightness
    s.marble = marbleBlend
    s.approachSpeed = approachSpeed
    return s
  }
  function update(dt) {
    brightness += (Number(lantern) - brightness) * (1 - Math.exp(-dt * 9))
    marbleBlend += (Number(marble) - marbleBlend) * (1 - Math.exp(-dt * 8))
    const previousEye = eye
    const lit = history[world]
    if (arrival?.velocity) {
      // Carry dive momentum through the seam, then coast to a stop.
      const coast = 1 - smooth((time - arrival.time) / 0.42)
      if (keys.size || held !== null || drag || !coast) arrival.velocity = null
      else eye = add(eye, mul(arrival.velocity, dt * coast))
    }
    if (trip) {
      const back = trip === 'back'
      const j = lit.findIndex((x) => !x)
      const target = back
        ? [0, 2.27, -7]
        : j < 0
          ? [0, 2.27, 7]
          : [beacons[j][0] * 0.72, 1.95, 0.69]
      yaw +=
        Math.atan2(Math.sin((back ? Math.PI : 0) - yaw), Math.cos((back ? Math.PI : 0) - yaw)) *
        Math.min(1, dt * 6)
      if (wait <= 0) pitch += (0.028 - pitch) * Math.min(1, dt * 3.2)
      if (stage === 0) {
        if (trip === 'dive' && j >= 0) {
          ignite(j)
          wait = 0.32
        }
        stage = 1
      } else if (wait > 0) wait -= dt
      else if (trip === 'dive' && j >= 0) {
        ignite(j)
        wait = 0.4
      } else if (Math.abs(Math.sin(yaw)) < 0.55) {
        const diff = sub(target, eye)
        if (j < 0 && !back && eye[2] > 1) eye[0] *= Math.exp(-dt * 1.38)
        const speed = trip === 'auto' ? 3.3 : 4.3
        eye = add(eye, mul(unit(diff), Math.min(Math.hypot(...diff), dt * speed)))
      }
    } else {
      const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b))
      yaw += 1.74 * dt * axis('ArrowRight', 'ArrowLeft')
      pitch = Math.min(1.3, Math.max(-1.3, pitch + 1.3 * dt * axis('ArrowUp', 'ArrowDown')))
      const [r, , f] = basis(yaw, pitch)
      const motion = add(
        mul(r, axis('KeyD', 'KeyA')),
        mul(f, held !== null || time < stepUntil ? 1 : axis('KeyW', 'KeyS')),
      )
      motion[1] += axis('KeyE', 'KeyQ')
      eye = add(eye, mul(unit(motion), dt * 4.2))
    }
    eye[1] = Math.max(0.14, Math.min(4.6, eye[1]))
    eye[0] = Math.min(3.8, Math.max(-3.8, eye[0]))
    eye[2] = Math.min(11.5, Math.max(-11.5, eye[2]))
    beacons.forEach((b, i) => {
      if (Math.hypot(...sub(b, eye)) < 1.16 && !lit[i]) {
        ignite(i)
        if (trip === 'auto') wait = 0.42
      }
    })
    const dir = eye[2] < 0 ? -1 : 1
    const r = gateRadius(dir)
    const v = sub(eye, gate(dir))
    const distance = Math.hypot(...v)
    // Only inward motion excites the throat. Exclude gate growth and teleportation.
    const inward = dt && r ? (Math.hypot(...sub(previousEye, gate(dir))) - distance) / dt : 0
    approachSpeed += (Math.max(0, inward) - approachSpeed) * (1 - Math.exp(-dt * 14))
    if (!r || distance >= r) return
    if (dir > 0 && !lit.every(Boolean)) {
      notify('Ignite both beacons to open the wormhole')
      // Slide on the walking plane without pushing the camera through the floor.
      const normal = Math.hypot(v[0], v[2]) < 0.0001 ? [0, 0, -dir] : unit([v[0], 0, v[2]])
      eye = add([0, eye[1], dir * 7], mul(normal, Math.sqrt((r + 0.01) ** 2 - v[1] ** 2)))
      return
    }
    sound(86, 0.77)
    const velocity = trip && dt ? mul(sub(eye, previousEye), 1 / dt) : null
    approachSpeed = 0
    // Split the step at contact so a grazing crossing retains its
    // tangential displacement and cannot bounce back on the next tick.
    const step = sub(eye, previousEye)
    const speed = Math.hypot(...step)
    const direction = unit(step)
    const projected = dot(v, direction)
    const chord = Math.sqrt(Math.max(0, projected ** 2 + r ** 2 - distance ** 2))
    const remainder = Math.min(speed, projected + chord)
    const contact = sub(eye, mul(direction, remainder))
    eye = add(through(contact, dir, r, r), mul(direction, remainder))
    done = world === 3 && dir > 0
    world = (world + dir + 4) % 4
    arrival = { time, velocity }
    if (done) {
      stop()
      return
    }
    if (location.search.includes('mode=game'))
      crossings.push({ world, index: intervals.length, time: performance.now() })
    if (trip !== 'auto') stop()
    else {
      wait = 1.38
      stage = 1
    }
    until = 0
  }
  let raf = 0
  function draw(now) {
    raf = 0
    if (document.hidden || gpu.lost) return
    const delta = Math.max(0, now - last)
    last = now
    if (location.search.includes('mode=game')) intervals.push(delta)
    const dt = Math.min(0.05, delta * 0.001)
    time += dt
    update(dt)
    const s = current()
    gpu.render(s)
    const label = done ? 'Singularity Core restored' : names[world]
    function set(el, value) {
      if (el.textContent !== value) el.textContent = value
    }
    set($('h1'), label)
    set(
      $('p'),
      'World ' +
        (world + 1) +
        '/4  ·  Beacons ' +
        history[world].filter(Boolean).length +
        (touchLayout.matches ? '/2' : '/2  ·  H to hide'),
    )
    set(
      fly,
      trip ? 'Stop' : done ? 'Play again' : touchLayout.matches ? 'Auto-tour' : 'Auto-Fly',
    )
    dive.hidden = done
    set(dive, world === 3 ? 'Enter Core' : touchLayout.matches ? 'Dive' : 'Dive Wormhole')
    set(
      $('output'),
      done
        ? 'All eight beacons are alight'
        : time < until
          ? tip
          : !trip && time < 8
            ? touchLayout.matches
              ? 'Drag to look · Tap or hold Fly to move'
              : 'WASD to fly · Q/E for height · Drag to look · Click or approach the beacons'
            : '',
    )
    raf = requestAnimationFrame(draw)
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelAnimationFrame(raf)
      raf = 0
    } else if (!gpu.lost && !raf) {
      last = performance.now()
      raf = requestAnimationFrame(draw)
    }
  })
  window.journey = {
    intervals,
    crossings,
    get state() {
      const dir = eye[2] < 0 ? -1 : 1
      const l = dir * (Math.hypot(...sub(eye, gate(dir))) - radius)
      return { world, eye, yaw, pitch, history, trip, done, time, brightness, marble, l }
    },
  }
  raf = requestAnimationFrame(draw)
}
