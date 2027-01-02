import './shutter.js'
import { renderer } from './renderer.js'
import { course, sector, worlds, pickups, pickupLane } from './track.js'
import { trial } from './trial.js'
import { turbine } from './sound.js'
import { tilt } from './tilt.js'
import { thumb } from './thumb.js'

const $ = (selector) => document.querySelector(selector)
const options = new URLSearchParams(location.search)
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const studio = options.has('studio')
const state = {
  seed: 6231,
  gi: 1,
  pilot: true,
}
const sun = $('#sun')
sun.oninput = () => {
  state.dusk = sun.valueAsNumber / 100
  sun.setAttribute('aria-valuetext', state.dusk === 1 ? 'Lantern light' :
    state.dusk ? sun.value + '% toward lantern light' : 'Noon')
}
sun.oninput()
const keys = new Set()
const placeText = $('#place')
const power = $('#power')
function showPower() {
  const label = state.hot ? 'Cooling' : state.burn ? 'Boost' : state.carving ? 'Apex' :
    state.draft ? 'Draft' : state.overdrive ? 'Overdrive' : state.surge ? 'Surge' :
    state.magnet ? 'Magnet' : 'Boost'
  if (power.textContent !== label) power.textContent = label
  power.style.setProperty('--remaining', state.energy)
  power.style.setProperty('--heat', state.heat)
  const place = 1 + state.rivals.filter(p => p.travel > state.travel).length
  const rank = place + (['th', 'st', 'nd', 'rd'][place] || 'th') + '/6'
  if (placeText.textContent !== rank) placeText.textContent = rank
  const restart = $('#restart')
  const title = state.finished ? 'Finish · Race again' : 'Restart'
  if (restart.textContent !== title) restart.textContent = title
  $('main').classList.toggle('finished', state.finished)
}
const circuit = sector * worlds.length
const clamp = x => Math.max(-1, Math.min(1, x))
function throttle(distance) {
  const progress = distance % sector
  const x = Math.min(1, Math.min(progress, sector - progress) / 42)
  return .78 + .22 * x * x * (3 - 2 * x)
}
function speed() {
  return state.velocity * throttle(state.travel)
}
// Step a damped spring in short slices so the feel does not follow frame rate.
function spring(key, target, rate, damping, dt) {
  const steps = Math.ceil(dt / .004), h = dt / steps
  for (let i = 0; i < steps; i++) {
    state[key + 'Rate'] += h * rate * (rate * (target - state[key]) - 2 * damping * state[key + 'Rate'])
    state[key] += h * state[key + 'Rate']
  }
}
const pilot = (enabled) => {
  state.pilot = enabled
  $(enabled ? '#pilot' : '#drive').checked = true
}
const tilted = tilt(() => {
  pilot(false)
  $('main').classList.remove('open')
  $('#settings').setAttribute('aria-expanded', false)
})
const drag = thumb(() => { if (state.pilot) pilot(false) })
function button(key, down) {
  if (down) {
    if (key !== 'KeyV') pilot(false)
    keys.add(key)
  } else keys.delete(key)
}
for (const [selector, key] of [
  ['#boost', 'Space'],
  ['#drift', 'ShiftLeft'],
]) {
  const el = $(selector)
  el.onkeydown = (e) => {
    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault()
      button(key, true)
    }
  }
  el.onkeyup = el.onblur = () => button(key, false)
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId)
    el.classList.add('held')
    button(key, true)
  }
  el.onlostpointercapture = () => {
    button(key, false)
    el.classList.remove('held')
  }
}
// Return Space to the race after a pointer action. Keyboard focus keeps
// native Space activation for people tabbing through the controls.
document.addEventListener('click', (e) => {
  if (e.detail > 0) e.target.closest('button, input[type=radio]')?.blur()
})
const action = e => ({ ArrowLeft: 'KeyA', ArrowRight: 'KeyD' })[e.code] || e.code
window.onkeydown = (e) => {
  if (e.defaultPrevented || (e.code.startsWith('Arrow') && e.target.matches?.('input'))) return
  if (e.altKey || e.metaKey || e.ctrlKey) return
  if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
    sun.stepUp(e.code === 'BracketLeft' ? -2 : 2)
    sun.oninput()
    return
  }
  if (e.code === 'KeyR') {
    if (!e.repeat) track(state.seed)
    return
  }
  if (!['KeyA', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'Space', 'KeyV'].includes(action(e))) return
  if (e.code === 'Space' && e.target.matches?.('button:focus-visible,input[type=radio]:focus-visible')) return
  e.preventDefault()
  button(action(e), true)
}
window.onkeyup = (e) => button(action(e), false)
window.onblur = () => keys.clear()
const settings = $('#settings')
settings.onclick = () => settings.setAttribute('aria-expanded',
  $('main').classList.toggle('open'))
$('#pilot').onchange = () => pilot(true)
$('#drive').onchange = () => pilot(false)
$('#neural').onchange = () => state.gi = 1
$('#direct').onchange = () => state.gi = 0

// Only update a host that explicitly opts into sharing its address.
const host = window.frameElement?.hasAttribute('data-track') ? parent : window
let audio, audible = false, updateTrial
function track(seed) {
  keys.clear()
  Object.assign(state, {
    rivals: Array.from({length: 5}, (_, i) => ({ travel: i < 2 ? 1 : 6, lane: [-3,3,0,-5.6,5.6][i], lateral: 0, lean: 0, radius: 1.13, hit: 0, grind: 0 })),
    radius: 1.58, bank: 0, hit: 0, grind: 0, finished: false, velocity: 1070, lateral: 0, energy: .55, heat: 0, hot: false,
    burn: false, empty: false, draft: 0, carving: false, scrape: 0, follow: 0, followRate: 0,
    heave: 0, heaveRate: 0, lead: 0, leadRate: 0, turn: 0, turnRate: 0,
    seed, travel: 0, time: 0, lane: 0, lean: 0, boost: 0, kick: 0, kickRate: 0, pull: 0, pullRate: 0, pad: 0, surge: 0, magnet: 0, overdrive: 0, ghost: null })
  const url = new URL(host.location.href)
  url.searchParams.set('seed', seed)
  host.history.replaceState(host.history.state, '', url)
  syncAudio()
  updateTrial = trial(state, !studio && !options.has('measure'))
}
const seed = new URL(host.location.href).searchParams.get('seed')
track(/^\d{1,10}$/.test(seed) && +seed <= 0xffffffff ? +seed : state.seed)
$('#restart').onclick = () => track(state.seed)
$('#seed').onclick = () => track(crypto.getRandomValues(new Uint32Array(1))[0])


const sound = $('#sound')
function syncAudio() {
  if (!audio) return
  if (audible && !document.hidden && !state.finished) audio.ctx.resume()
  else audio.ctx.suspend()
}
sound.onclick = () => {
  audio ??= turbine()
  audible = !audible
  sound.setAttribute('aria-pressed', audible)
  syncAudio()
}
document.addEventListener('visibilitychange', syncAudio)

function advance(dt) {
  const steps = Math.ceil(dt * 120)
  for (let i = 0; i < steps && !state.finished; i++) step(dt / steps)
}
// Project overlapping pairs onto the available deck. The closing component
// changes hands once, even when another pod pins one of them to a rail.
function collide(dt) {
  const field = [state, ...state.rivals]
  for (const p of field) p.hit = Math.sign(p.hit) * Math.max(0, Math.abs(p.hit) - dt * 4)
  for (let pass = 0; pass < 72; pass++) {
    let moved = false
    for (let i = 0; i < field.length; i++) for (let j = i + 1; j < field.length; j++) {
      let a = field[i], b = field[j]
      const z = Math.abs(a.travel - b.travel)
      if (z >= 4) continue
      if (a.lane > b.lane) [a,b] = [b,a]
      const overlap = (a.radius + b.radius) * Math.min(1, (4 - z) / 2.5) - (b.lane - a.lane)
      if (overlap < .0001) continue
      moved = true
      const shift = Math.min(a.lane + 7.46 - a.radius,
        Math.max(overlap / 2, overlap - (7.46 - b.radius - b.lane)))
      a.lane -= shift
      b.lane += overlap - shift
      const closing = a.lateral - b.lateral
      if (pass || (closing <= 0 && z < 1.5)) continue
      const kick = Math.max(.91 * closing, z > 1.5 && !a.hit && !b.hit ? 2.8 : 0)
      a.lateral -= kick
      b.lateral += kick
      if (kick < 1.3 || a.hit || b.hit) continue
      a.hit = 1
      b.hit = -1
      if (a === state || b === state) {
        state.heaveRate += 2.4
        if (!reducedMotion.matches) state.followRate -= state.hit * 6
      }
      if (audible) audio.clang(1 / (1 + Math.abs(a.travel - state.travel) * .16))
    }
    if (!moved) break
  }
}
function step(dt) {
  const approach = (a, b, k) => a + (b - a) * (1 - Math.exp(-k * dt))
  const { travel, lane, rivals } = state
  const stage = Math.floor(travel / sector)
  const pos = travel % sector
  const path = course(state.seed, stage % worlds.length)
  // Sample at the nose and either side of it. Curvature, unlike slope,
  // vanishes on a straight climb and reverses sign over the summit.
  const a = path(pos + 4), b = path(pos + 14), c = path(pos + 24)
  const bend = clamp((a[0] + c[0] - 2 * b[0]) * .76)
  const pace = speed() / 1200
  const brake = +keys.has('KeyE') - +keys.has('KeyQ')
  // The thumb fades tilt out as it travels, so a full drag always wins and
  // picking it up or letting go never jumps. Keys override both.
  const analog = state.pilot ? 0 : drag.value + tilted() * (1 - Math.abs(drag.value))
  const steer = brake || +keys.has('KeyD') - +keys.has('KeyA') || analog
  const slide = !!brake || drag.drift || (!!steer && keys.has('ShiftLeft'))
  const auto = Math.sin(travel % circuit * .064) * 1.8
  const intent = state.pilot ? clamp((auto - lane) * .82 + bend * .32) : steer
  spring('turn', intent, slide ? 30 : 21, .95, dt)
  const slip = state.lateral
  const grip = slide ? 3.8 : 10 - 3 * Math.abs(steer)
  const thrust = state.turn * (slide ? 59 : 45) - bend * 18 * pace ** 2
  state.lateral += (thrust - slip * (grip + .043 * slip ** 2)) * dt
  state.lane = clamp((lane + state.lateral * dt) / 5.88) * 5.88
  state.scrape = approach(state.scrape, 0, 10)
  const contact = Math.abs(state.lane) >= 5.88
  if (contact) {
    state.scrape = Math.sign(state.lane)
    state.velocity *= 1 - Math.min(.12, Math.abs(state.lateral) * .013)
    state.lateral *= -.12
  }
  state.lean = approach(state.lean, clamp(.6 * state.turn + .05 * state.lateral + .17 * bend), 10)
  spring('follow', state.lane, 15, .92, dt)
  spring('lead', .47 * bend + .34 * state.turn, 9, .98, dt)
  spring('heave', clamp((2 * b[1] - a[1] - c[1]) * pace ** 2) * .24, 12, .79, dt)

  state.time += dt
  state.draft = 0
  for (const [i, pod] of rivals.entries()) {
    const gap = pod.travel - travel
    if (gap > 2 && gap < 32 && Math.abs(lane - pod.lane) < 1.32)
      state.draft = Math.max(state.draft, Math.min(1, (32 - gap) / 16))
    // A limited pace adjustment keeps a nearby fight alive without
    // teleporting the field or erasing a well-earned lead.
    const drive = 1195 + i * 51 - 76 * clamp(gap / 80) + 99 * Math.sin(pod.travel * .033 + i * 2)
    pod.travel += drive * throttle(pod.travel) * dt / 21.6
    const target = Math.sin(pod.travel * .043 + i * 4) * 2.35 + [-2,2,0,-3.65,3.65][i]
    const turn = clamp((target - pod.lane) * .84)
    pod.lateral = approach(pod.lateral, 7 * turn, 5, dt)
    pod.lane = clamp((pod.lane + pod.lateral * dt) / 6.33) * 6.33
    pod.lean = approach(pod.lean, turn, 8, dt)
    pod.grind = Math.abs(turn) > .9 && Math.abs(pod.lean) > .92 ? pod.lean : 0
  }
  for (const k of ['surge', 'magnet', 'overdrive', 'pad']) state[k] = Math.max(0, state[k] - dt)
  state.carving = slide && bend * state.turn > .24 && lane * bend > .18 &&
    Math.abs(state.scrape) < .05 && Math.abs(lane) < 5.5
  if (!keys.has('Space') || state.energy > .12) state.empty = false
  if (state.energy <= 0) state.empty = true
  state.burn = keys.has('Space') && !state.hot && !state.empty
  state.heat = Math.max(0, Math.min(1, state.heat + dt * (state.burn ? .58 : -.32)))
  if (state.heat >= 1) state.hot = true
  if (state.heat < .32) state.hot = false
  const charge = state.draft * .22 + (state.carving ? .82 : 0)
  state.energy = Math.min(1, Math.max(0, state.energy + dt * (state.burn ? -.33 : charge)))
  const boosting = state.burn ? 1 : state.pad || state.surge || state.overdrive ? .55 : 0
  state.boost = approach(state.boost, boosting, boosting ? 10 : 5)
  const drive = 1070 + state.boost * 560 + state.surge * 120 + state.overdrive * 225 +
    state.draft * 125 - (slide ? 32 : 0) - (state.hot ? 205 : 0)
  state.velocity = approach(state.velocity, drive, state.hot ? 5 : 3.6)
  const calm = reducedMotion.matches ? .5 : 1
  spring('kick', calm * boosting, boosting ? 10 : 6, .92, dt)
  // Draft, gate exits and overdrive change the gap even off the boost key.
  const pacePull = Math.max(0, Math.min(1, (speed() - 835) / 880))
  spring('pull', calm * (.61 * boosting + .69 * pacePull), 5.5, .87, dt)
  state.travel += speed() * dt / 21.6
  collide(dt)
  state.bank = approach(state.bank, slide ? state.lean : 0, 16, dt)
  const clearance = 1.04 + state.heave - 1.56 * Math.abs(Math.sin(.32 * state.lean + .36 * state.bank)) - .08
  state.grind = slide && state.turn * state.lean > .72 && clearance < .18 && !contact ? state.lean : 0
  // Award once per stripe, interpolating the lane at the crossing.
  const stripe = 28 + 48 * (1 + Math.floor((travel - 28) / 48))
  const padLane = pickupLane(stage, stripe % sector) * 1.23
  if (travel < stripe && state.travel >= stripe &&
      (state.magnet || Math.abs(lane - padLane + (state.lane - lane) * (stripe - travel) / (state.travel - travel)) < 1.75)) {
    state.pad = .32
    state.energy = Math.min(1, state.energy + .106)
  }
  for (const [i, z] of pickups.entries()) {
    const at = stage * sector + z
    if (travel >= at || state.travel < at) continue
    const f = (at - travel) / (state.travel - travel)
    const x = lane + (state.lane - lane) * f
    if (state.magnet || Math.abs(x - pickupLane(stage, z)) < 1.52) {
      if (i === 0) state.surge = 1.4
      if (i === 1) state.magnet = 2.8
      if (i === 2) state.overdrive = 1.25
    }
  }
  const crossed = updateTrial(travel, lane, dt)
  if (state.finished) syncAudio()
  if (!audible) return
  // Arches stand 24 units apart. The slot canyon has a rib every 12.
  const spacing = stage % worlds.length === 3 ? 12 : 24
  const passed = Math.floor((state.travel + 7) / spacing) > Math.floor((travel + 7) / spacing)
  audio.update(speed(), state.boost, crossed, passed, Math.max(Math.abs(state.grind), ...rivals.map(p => Math.abs(p.grind) / (2 + Math.abs(p.travel - state.travel)))))
}
let stopped = false
function fail(err) {
  if (stopped) return
  stopped = true
  audible = false
  syncAudio()
  $('main').hidden = true
  const msg = $('#message')
  msg.hidden = false
  if (err.message === 'WebGPU required') {
    msg.textContent = err.message
  } else {
    console.error(err)
    msg.textContent = 'The race stopped. Reload to try again.'
  }
}
async function run() {
  const canvas = $('canvas')
  const gpu = await renderer(canvas)
  gpu.device.addEventListener('uncapturederror', (e) => fail(e.error))
  gpu.device.lost.then((info) => fail(Error(info.message || 'GPU device lost')))
  // Render at native density, including when moving between displays without resizing.
  const limits = gpu.device.limits
  const pixels = Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize) / 16
  const isMobile = !studio && !options.has('cinema') && (innerWidth <= 768 || matchMedia('(pointer: coarse)').matches)
  function fit() {
    if (stopped) return
    const dpr = isMobile ? Math.min(devicePixelRatio, 0.70) : devicePixelRatio
    const w = Math.max(1, Math.round(innerWidth * dpr))
    const h = Math.max(1, Math.round(innerHeight * dpr))
    const scale = Math.min(1, limits.maxTextureDimension2D / Math.max(w, h), Math.sqrt(pixels / (w * h)))
    gpu.resize(Math.max(1, Math.floor(w * scale)), Math.max(1, Math.floor(h * scale)))
  }
  function watchDensity() {
    fit()
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener('change', watchDensity, { once: true })
  }
  window.onresize = fit
  watchDensity()
  if (host !== window && host.document.activeElement === host.document.body) canvas.focus({ preventScroll: true })
  let last = 0,
    world = -1
  // Studio focus uses track units and a normalized clip timeline, independent
  // of the race clock. A static focus change cancels the last rack.
  let rack
  function dof(focus = 12, aperture = 0) {
    if (!Number.isFinite(focus) || focus <= 0 || !Number.isFinite(aperture) || aperture < 0)
      throw RangeError('Use dof(focus, aperture) with positive focus and nonnegative aperture')
    rack = undefined
    state.focus = focus
    state.aperture = aperture
  }
  function rack_focus(from, to, start, end) {
    if (![from, to, start, end].every(Number.isFinite) ||
        from <= 0 || to <= 0 || start < 0 || end > 1 || start >= end)
      throw RangeError('Use rack_focus(from, to, start, end) with positive distances and 0 <= start < end <= 1')
    rack = { from, to, start, end }
  }
  function render(t = (state.travel % sector) / sector) {
    if (rack) {
      if (!Number.isFinite(t) || t < 0 || t > 1) throw RangeError('Use render(t) with 0 <= t <= 1')
      const f = Math.max(0, Math.min(1, (t - rack.start) / (rack.end - rack.start)))
      state.focus = rack.from + (rack.to - rack.from) * f * f * (3 - 2 * f)
    }
    state.rear = keys.has('KeyV')
    state.motionSpeed = reducedMotion.matches ? 0 : speed()
    state.shutterAngle = reducedMotion.matches ? 0 : window.shutterAngle
    state.bloomIntensity = window.bloomIntensity ?? 1
    gpu.draw(state, options.has('measure'))
    if (options.has('cinema')) return
    showPower()
    const stage = Math.floor(state.travel / sector) % worlds.length
    if (world !== stage) {
      world = stage
      $('#world').textContent = worlds[world]
    }
    $('#speed').textContent = Math.round(speed())
  }
  function frame(t) {
    if (stopped) return
    if (last && t - last > 100) gpu.resetHistory()
    if (last && !state.finished) advance(Math.min(0.06, (t - last) * 0.001))
    last = t
    render()
    requestAnimationFrame(frame)
  }
  $('#message').hidden = true
  $('main').hidden = options.has('cinema')
  if (studio || options.has('measure')) {
    dof()
    window.race = { gpu, state, render, advance, dof, rack_focus }
  }
  document.addEventListener('visibilitychange', () => {
    last = 0
    gpu.resetHistory()
  })
  if (!studio) requestAnimationFrame(frame)
  else render()
}
run().catch(fail)
