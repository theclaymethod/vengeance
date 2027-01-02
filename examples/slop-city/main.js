import { shutterControls } from './shutter.js'
import { Swing, facades } from './swing.js'
import { Wingsuit } from './wingsuit.js'
import { VehicleSim } from './vehicle.js'
import { createPulseShotController } from './pulse-shots.js'
import { Water, dt } from './water.js'
import { extent } from './fleet.js'
import { replan } from './urban.js'
import { renderer, reflectionBytes, renderScale } from './gpu.js'
import { CANYON_LOT, HERO_LOT, shareSunShadow } from './collapse/collapse.js'
import { surfaceAt, TILE_Z, TRAFFIC_SPAN_Z, cityTileShift } from './surface.js'
const $ = (q) => document.querySelector(q)
const modes = [...document.querySelectorAll('nav button')]
const keys = new Set()
const options = new URLSearchParams(location.search)
const seed = options.get('seed')
let playerSeed = /^\d+$/.test(seed) ? Number(seed) >>> 0 : 777
const startZ = -468
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const ramp = (t) => Math.max(0, Math.min(3, t, 14 - t))
function travel(t) {
  const r = ramp(t)
  const m = t < 3 || t > 11 ? (4 * r * r) / 3 : 8 * Math.min(t, 14 - t) - 12
  return t < 7 ? m : 88 - m
}
const axle = (slot) => Math.max(1.43, extent(slot).reach - 2)
class Drive {
  constructor(data, weather, auto, start, vehicleModule, { fly = false, mood = 'neon' } = {}) {
    this.weather = weather
    this.mood = mood || 'neon'
    const mode = [0, 1, 2, 1, 0, 1, 1][weather]
    this.mode = mode
    this.auto = auto
    this.water = new Water(mode)
    this.vehicle = new VehicleSim(vehicleModule)
    this.vehicle.init(1.65, start, fly, auto)
    this.time = this.tick = 0
    this.start = start
    this.cameraOverride = null
    this.syncFromVehicle()
    this.data = new Float32Array(data)
    this.instances = new Float32Array(this.data.length + 8)
    this.codes = new Uint32Array(this.instances.buffer)
    this.codes.set(new Uint32Array(data))
    this.spray = new Float32Array(16384 * 4)
    this.n = 0
    this.before = { instances: new Float32Array(this.instances.length) }
    this.shown = new Float32Array(this.instances.length)
    for (let i = 0; i < this.data.length; i += 8) {
      if (this.data[i + 5] === 0) this.water.parked(this.data[i], this.data[i + 2], axle(i / 8))
    }
    this.traffic()
    this.remember()
  }
  syncFromVehicle() {
    const snap = this.vehicle.snapshot()
    this.x = snap.x
    this.y = snap.y
    this.z = snap.z
    this.yaw = snap.yaw
    this.pitch = snap.pitch
    this.roll = snap.roll
    this.speed = snap.speed
    this.turn = snap.turn
    this.slip = snap.slip
    this.drift = snap.drift
    this.flying = snap.flying
    this.morph = snap.morph
    this.boostEnergy = snap.boostEnergy
    this.boostLevel = snap.boostLevel
    this.thrusterGlow = snap.thrusterGlow
    this.wheelSpin = snap.wheelSpin
    this.brake = snap.brake
    this.cam = snap.cam
  }
  swapFly(wantFly) {
    this.flying = this.vehicle.swap(wantFly)
    this.syncFromVehicle()
    return this.flying
  }
  tires(x, z, v, cross = false, reach = 1.43) {
    if (!this.mode || !v || Math.abs(x) > 10) return
    const wz = -488 + ((((z + 488) % 224) + 224) % 224)
    for (const side of [-0.88, 0.88])
      for (const along of [-reach, reach])
        this.water.tire(x + (cross ? along : side), wz + (cross ? side : along), v, cross)
  }
  traffic() {
    const a = this.instances,
      src = this.data
    const refZ = this.swing ? this.swing.p[2] : this.z
    for (let i = 0; i < src.length; i += 8) {
      const dir = src[i + 3],
        kind = src[i + 5],
        cross = kind === 2
      const t = (this.time % 28) - (cross ? 14 : 0)
      const distance = travel(t) + 88 * Math.floor(this.time / 28)
      const d = kind ? distance * (cross ? 108 / 88 : 1) : 0
      const x = (a[i] = src[i] + (cross ? dir * d : 0))
      const rawZ = src[i + 2] + (cross ? 0 : dir * d)
      const z = (a[i + 2] = rawZ + Math.round((refZ + 120 - rawZ) / TRAFFIC_SPAN_Z) * TRAFFIC_SPAN_Z)
      a[i + 3] = cross ? (dir * Math.PI) / 2 : dir === 1 ? 0 : Math.PI
      a[i + 4] = src[i + 4]
      a[i + 5] = d / 0.344
      this.codes[i + 6] = kind && (t <= 0.3 || t > 11) ? 1 : 0
      if (kind) this.tires(x, z, ((ramp(t) * 8) / 3) * (cross ? 108 / 88 : 1), cross, axle(i / 8))
    }
    const j = src.length
    a.set([this.x, this.y, this.z, this.yaw, 0.22, this.wheelSpin], j)
    this.codes[j + 6] = +this.brake
    this.codes[j + 7] = playerSeed
  }
  remember() {
    const { before, x, y, z, yaw, pitch, roll, morph, thrusterGlow, boostLevel, time, swing, cam } = this
    before.instances.set(this.instances)
    Object.assign(before, { x, y, z, yaw, pitch, roll, morph, thrusterGlow, boostLevel, time, cam: { ...cam } })
    before.swing = swing && {
      route: swing, p: [...swing.p], follow: [...swing.follow], view: swing.view && [...swing.view], time: swing.time,
    }
  }
  // Draw a pose between the last two steps. Water and collisions keep their own clock.
  present(mix, draw) {
    const { before, instances, x, y, z, yaw, pitch, roll, morph, thrusterGlow, boostLevel, time, swing, cam } = this
    const blend = (a, b) => a + (b - a) * mix
    const now = swing && { p: swing.p, follow: swing.follow, view: swing.view, time: swing.time }
    if (mix < 1) {
      this.shown.set(instances)
      for (let i = 0; i < instances.length; i += 8) {
        // Traffic wraps to the start of its lane. Never slide it back along the street.
        if (Math.hypot(instances[i] - before.instances[i], instances[i + 2] - before.instances[i + 2]) > 4) continue
        for (const k of [0, 1, 2, 3, 5]) this.shown[i + k] = blend(before.instances[i + k], instances[i + k])
      }
      this.instances = this.shown
      this.x = blend(before.x, x)
      this.y = blend(before.y, y)
      this.z = blend(before.z, z)
      this.yaw = blend(before.yaw, yaw)
      this.pitch = blend(before.pitch, pitch)
      this.roll = blend(before.roll, roll)
      this.morph = blend(before.morph, morph)
      this.thrusterGlow = blend(before.thrusterGlow, thrusterGlow)
      this.boostLevel = blend(before.boostLevel, boostLevel)
      this.time = blend(before.time, time)
      this.cam = {
        heading: blend(before.cam.heading, cam.heading),
        jerk: blend(before.cam.jerk, cam.jerk),
        jerkV: cam.jerkV,
        latG: blend(before.cam.latG, cam.latG),
        accel: blend(before.cam.accel, cam.accel),
        fov: blend(before.cam.fov, cam.fov),
        dist: blend(before.cam.dist, cam.dist),
        height: blend(before.cam.height, cam.height),
        pitch: blend(before.cam.pitch, cam.pitch),
        roll: blend(before.cam.roll, cam.roll),
        gear: cam.gear,
      }
      if (swing && before.swing?.route === swing) {
        swing.p = swing.p.map((v, k) => blend(before.swing.p[k], v))
        swing.follow = swing.follow.map((v, k) => blend(before.swing.follow[k], v))
        if (swing.view) swing.view = swing.view.map((v, k) => blend(before.swing.view[k], v))
        swing.time = blend(before.swing.time, swing.time)
      }
    }
    this.codes = new Uint32Array(this.instances.buffer)
    this.rain((1 - mix) * (time - before.time))
    try {
      draw(this)
    } finally {
      Object.assign(this, {
        instances, x, y, z, yaw, pitch, roll, morph, thrusterGlow, boostLevel, time, cam,
        codes: new Uint32Array(instances.buffer),
      })
      if (now) Object.assign(swing, now)
    }
  }
  step(scriptedInput = null) {
    if (this.finished) return
    this.remember()
    const interval = this.swing ? dt / 2 : dt
    this.time = ++this.tick * interval
    if (this.swing) {
      this.syncWalls?.(this.swing.p[2])
      this.swing.step(dt / 2, keys, this.instances)
      const groundY = surfaceAt(this.swing.p[0], this.swing.p[2]) + 1.0
      if (this.swing.p[1] < groundY) {
        this.swing.p[1] = groundY
        if (this.swing.v[1] < 0) {
          this.swing.v[2] += clamp((-this.swing.v[1] - 6) * 0.3, 0, 6)
          this.swing.v[1] = 0
        }
        if ((this.swing.auto || keys.has('Space')) && !keys.has('ArrowDown') && this.swing.phase !== 'flight') {
          this.swing.v[1] = 10
        }
      }
      this.traffic()
      if (this.tick % 2 === 0) this.water.advance()
      this.finished = false
    } else {
      const prevX = this.x
      const prevZ = this.z
      const axis = (pos, neg) => +keys.has(pos) - keys.has(neg)
      const boostKey = keys.has('ShiftLeft') || keys.has('ShiftRight')
      const input = scriptedInput || {
        throttle: (this.auto && !this.held) || keys.has('ArrowUp') ? 1 : 0,
        brake: keys.has('ArrowDown') || !!this.held ? 1 : 0,
        steer: axis('ArrowRight', 'ArrowLeft'),
        lift: this.flying ? axis('KeyE', 'KeyQ') : 0,
        boost: boostKey ? 1 : 0,
        drift: !this.flying && keys.has('KeyE') ? 1 : 0,
      }
      this.vehicle.setAuto(scriptedInput ? false : this.auto)
      const wz = -488 + ((((this.z + 488) % 224) + 224) % 224)
      const depth = this.y < 0.25 ? (this.water.a.h[this.water.index(this.x, wz)] || 0) : 0
      const groundY = surfaceAt(this.x, this.z)
      this.vehicle.step(dt, input, groundY, depth)
      this.syncFromVehicle()
      if (this.y < 2.2) {
        let x = this.x
        let z = this.z
        let speed = this.speed
        const steer = input.steer || 0
        for (let i = 0; i < this.data.length; i += 8) {
          const cross = this.data[i + 5] === 2
          const dx = Math.abs(this.instances[i] - x),
            dz = this.instances[i + 2] - z
          const { half, reach } = extent(i / 8)
          const width = 1.02 + (cross ? reach : half)
          if (dx < width && Math.abs(dz) < 2.45 + (cross ? half : reach)) {
            const beside =
              Math.abs(this.instances[i] - prevX) >= width &&
              Math.abs(this.instances[i + 2] - prevZ) < 2.45 + reach
            if (beside && !cross) {
              x = prevX
              speed *= Math.exp(-1.5 * dt)
            } else if (dz > 0) {
              z = prevZ
              speed = Math.min(speed, this.auto || !steer || steer * prevX > 5.4 ? 0 : 3)
            } else x = prevX
          }
        }
        if (x !== this.x || z !== this.z || speed !== this.speed) {
          this.vehicle.applyGroundContact(x, z, speed)
          this.syncFromVehicle()
        }
      }
      this.traffic()
      if (this.y < 0.25) this.tires(this.x, this.z, this.speed)
      this.water.advance()
      this.finished = false
    }
    this.onStep?.(interval)
  }
  rain(ago) {
    this.n = 0
    const add = (x, y, z, r) => {
      if (this.n < 16384) this.spray.set([x, y, z, r], 4 * this.n++)
    }
    const baseZ = this.swing?.p[2] ?? this.z
    const baseX = this.swing?.p[0] ?? this.x
    const baseY = this.swing?.p[1] ?? (surfaceAt(baseX, baseZ) + (this.y || 0))
    for (const d of this.water.drops) {
      const dz = d.z + Math.round((baseZ - d.z) / 224) * 224
      add(d.x - ago * d.vx, d.y - ago * d.vy, dz - ago * d.vz, 0.016 + 0.009 * d.y)
    }
    if (this.mode === 1)
      for (let i = 0; i < 6200; i++) {
        const h = (i * 0.61803399 + this.time * (.78 + .38 * ((i * .75487766) % 1))) % 1
        add(
          baseX + ((i * 17.732155) % 30) - 15 + 2.3 * h,
          baseY + 19 * (1 - h) - (this.swing ? 6 : 0),
          baseZ - 6 + ((i * 13.758) % 37),
          -1,
        )
      }
  }
}
let stopped = false
function fail(e) {
  stopped = true
  $('main').hidden = true
  $('#msg').hidden = false
  $('#msg').textContent = e.message
  console.error(e)
}
async function run() {
  shutterControls()
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw Error('WebGPU required')
  const device = await adapter.requestDevice()
  device.onuncapturederror = (e) => fail(e.error)
  device.lost.then((e) => fail(Error(e.message || 'GPU disconnected. Reload to resume.')))
  const baking = options.has('measure') && options.has('probe')
  const optional = new Map([
    ['avenue.bin', [0, 1, 2, 4]],
    ['night.bin', [3]],
    ['signs.png', [5, 6]],
    ['neon.bin', [5]],
    ['noir.bin', [6]],
  ])
  const missing = []
  async function load(path) {
    if (baking && path.endsWith('.bin') && path !== 'materials.bin') return null
    const r = await fetch(path, optional.has(path) ? { signal: AbortSignal.timeout(12000) } : {})
    if (!r.ok) throw Error('Could not load ' + path + ' (' + r.status + ')')
    if (path === 'signs.png') return createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' })
    return path === 'drive.wgsl' ? r.text() : r.arrayBuffer()
  }
  const [grid, shader, materials, motion, vehicleBytes, day, night, signs, neon, noir] = await Promise.all(
    ['avenue', 'drive.wgsl', 'materials.bin', 'swing/swing.wasm', 'vehicle/vehicle.wasm', ...optional.keys()].map(async path => {
      try {
        const asset = await load(path)
        if (optional.has(path) && path.endsWith('.bin') && !baking && asset.byteLength !== reflectionBytes)
          throw Error('Invalid reflection field ' + path)
        return asset
      } catch (error) {
        if (baking || !optional.has(path))
          throw Error('Could not load ' + path + '. Reload to retry.', { cause: error })
        console.warn(path, error)
        missing.push(path)
        for (const i of optional.get(path)) modes[i].disabled = true
        return null
      }
    }),
  )
  if (missing.length) {
    if (modes.every(b => b.disabled)) throw Error('No city lighting loaded. Reload to retry.')
    const names = new Intl.ListFormat('en').format(modes.filter(b => b.disabled).map(b => b.textContent))
    $('#unavailable').textContent = names + ' unavailable. Reload to retry ' + missing.join(', ') + '.'
    $('#unavailable').hidden = false
  }
  const fields = [day, night, neon, noir]
  const pack = replan(grid)
  shareSunShadow(device)
  const { draw, carData, nextBody, demolish, stepCollapse, resetCollapse, collapseSim, collapseMeta } = await renderer($('canvas'), device, pack, shader, materials, signs, fields)
  const autoCollapse = options.has('collapse')
  let collapseQueued = false
  const swingModule = await WebAssembly.compile(motion)
  const vehicleModule = await WebAssembly.compile(vehicleBytes)
  const baseWalls = facades(pack)
  const walls = baseWalls.map((w) => ({ ...w }))
  function syncWalls(refZ) {
    for (let i = 0; i < baseWalls.length; i++) {
      const b = baseWalls[i]
      const w = walls[i]
      const midZ = (b.start + b.end) * 0.5
      const shift = cityTileShift(midZ, refZ)
      const lift = surfaceAt(b.x, midZ + shift)
      w.start = b.start + shift
      w.end = b.end + shift
      w.base = b.base + lift
      w.top = b.top + lift
    }
  }
  syncWalls(startZ)
  let s,
    last = 0,
    debt = 0
  const action = $('#action')
  const hint = $('#hint').textContent
  const flare = $('#flare')
  const hints = {
    swing: 'Hold Space to swing · Release to fly · A/D steer · S dive · W pump',
    flight: 'Space jump · A/D bank · S dive · W flare · Space low down to web · R restart',
    fly: 'W/S thrust · A/D bank · E/Q climb & descend · Shift boost · F Drive · R replay',
  }
  const flyBtn = $('#fly')
  const moodSelect = $('#mood')
  const moodParam = { neon: 'neon', storm: 'neon_storm', dusk: 'neon_dusk', haze: 'neon_haze', neon_storm: 'neon_storm', neon_dusk: 'neon_dusk', neon_haze: 'neon_haze' }[options.get('mood')] || 'neon'
  let activeMood = moodParam
  moodSelect.value = activeMood
  // The controls change when the glide hands over to the web line or vehicle swaps mode.
  function controls() {
    const kind = s.swing ? (s.swing.phase === 'flight' ? 'flight' : 'swing') : (s.flying ? 'fly' : 'car')
    if (kind === shownControls) return
    shownControls = kind
    const flying = kind === 'flight'
    const vehicleFly = kind === 'fly'
    flyBtn.textContent = vehicleFly ? 'Drive' : 'Fly'
    flyBtn.setAttribute('aria-pressed', String(vehicleFly))
    $('#swing').textContent = s.swing ? 'Back to car' : 'Swing'
    $('#car').hidden = !!s.swing
    gas.dataset.key = s.swing ? 'Space' : 'ArrowUp'
    flare.hidden = !flying
    brake.textContent = s.swing ? 'Dive' : 'Brake'
    $('#hint').textContent = hints[kind] || hint
  }
  let shownControls
  const gas = $('#gas')
  const brake = $('[data-key="ArrowDown"]')
  function swingMode(active) {
    keys.clear()
    const Rig = active === 'wing' ? Wingsuit : Swing
    if (active) syncWalls(s.z)
    s.swing = active ? new Rig(s, walls, swingModule) : null
    if (active === 'swing') s.swing.p[1] = surfaceAt(s.x, s.z) + 2.8
    s.syncWalls = syncWalls
    s.tick = Math.round(s.time / (active ? dt / 2 : dt))
    if (active) {
      s.speed = 0
      s.brake = true
    }
    s.finished = false
    s.remember()
    shownControls = null
    controls()
  }
  const current = () => s?.swing && (s.swing.phase ? 'wing' : 'swing')
  function reset(mode, auto = true, swinging = current(), opts = {}) {
    if (modes[mode]?.disabled) mode = modes.findIndex(b => !b.disabled)
    const canyon = swinging === 'wing'
    const fly = opts.fly ?? (s?.flying && !swinging) ?? false
    const mood = opts.mood ?? activeMood
    activeMood = mood
    moodSelect.value = mood
    s = new Drive(carData, mode, auto, autoCollapse && !swinging ? HERO_LOT.start : startZ, vehicleModule, { fly, mood })
    s.onStep = (interval) => {
      if (collapseQueued) {
        // Hold the whole tower in frame for a beat, or let the flier drop below the rooftops first. The
        // charges go about 70 m out, so the block is halfway down when they reach it.
        const ready = s.swing?.phase === 'flight' ? s.swing.p[1] < 58 : s.time >= 0.9
        if (ready) triggerDemolish()
      }
      stepCollapse(interval)
      // The replay driver stops for a falling building and waits for the dust to thin.
      const since = collapseSim.active ? collapseSim.uniforms[7] : 0
      s.held = autoCollapse && s.auto && since > 0.3 && since < 8
    }
    swingMode(swinging)
    resetCollapse()
    collapseQueued = autoCollapse
    if (autoCollapse) collapseSim.arm(canyon ? CANYON_LOT : HERO_LOT, s.start)
    $('#demolish').setAttribute('aria-pressed', 'false')
    keys.clear()
    debt = last = 0
    modes.forEach((b, i) => b.setAttribute('aria-pressed', i === mode))
    $('main').classList.toggle('noir', mode === 6)
    const glow = mode >= 5
    $('#bloom-label').textContent = glow ? 'Extra bloom' : 'Bloom'
    $('#bloom-note').textContent = glow ? `Adds to ${modes[mode].textContent}’s built-in glow.` : ''
  }
  function show(mix = 1) {
    s.present(mix, draw)
    controls()
    const flying = s.swing?.phase === 'flight'
    gas.textContent = !s.swing ? 'Gas' : flying && !s.swing.air ? 'Jump' : 'Web'
    const formatDist = (m) => (m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m')
    if (s.swing) {
      const ground = surfaceAt(s.swing.p[0], s.swing.p[2])
      const dist = Math.max(0, s.swing.p[2] - s.start)
      $('output').value = Math.round(Math.hypot(...s.swing.v) * 3.6) + ' km/h'
      $('#distance').textContent = flying
        ? Math.max(0, Math.round(s.swing.p[1] - ground)) + ' m AGL · ' + formatDist(dist)
        : 'Elev +' + Math.round(ground) + ' m · ' + formatDist(dist)
      action.textContent = 'Replay'
      return
    }
    const elev = Math.round(surfaceAt(s.x, s.z))
    const dist = Math.max(0, s.z - s.start)
    $('output').value = Math.round(s.speed * 3.6) + ' km/h'
    $('#distance').textContent = s.flying || s.y > 0.5
      ? `${Math.round(s.y)} m AGL · ${formatDist(dist)}`
      : `Elev ${elev >= 0 ? '+' : ''}${elev} m · ${formatDist(dist)}`
    action.textContent = s.auto ? 'Drive' : 'Replay'
  }
  const manual = () => {
    if (s.finished) reset(s.weather, false)
    s.auto = false
  }
  modes.forEach((b, i) => (b.onclick = () => reset(i)))
  flyBtn.onclick = () => {
    if (s.swing) swingMode(null)
    s.swapFly()
    shownControls = null
    controls()
    show()
    flyBtn.blur()
  }
  moodSelect.onchange = () => {
    activeMood = moodSelect.value
    if (s.weather !== 5) {
      reset(5, s.auto, current(), { fly: s.flying, mood: activeMood })
    } else {
      s.mood = activeMood
    }
    show()
  }
  $('#wing').onclick = () => {
    reset(s.weather, true, 'wing')
    show()
    $('#wing').blur()
  }
  $('#swing').onclick = () => {
    if (s.finished && !s.swing) reset(s.weather)
    swingMode(s.swing ? null : 'swing')
    show()
    $('#swing').blur()
  }
  function triggerDemolish() {
    demolish(s.swing ? s.swing.p[2] : s.z, playerSeed)
    collapseQueued = false
    $('#demolish').setAttribute('aria-pressed', 'true')
  }
  $('#demolish').onclick = () => {
    if (collapseSim.active && collapseSim.uniforms[7] > 4.5) {
      resetCollapse()
      $('#demolish').setAttribute('aria-pressed', 'false')
    } else {
      triggerDemolish()
    }
    show()
    $('#demolish').blur()
  }
  $('#car').onclick = () => {
    const model = nextBody()
    playerSeed = (Math.imul(playerSeed, 1664525) + 1013904223) >>> 0
    s.codes[s.codes.length - 1] = playerSeed
    const url = new URL(location.href)
    url.searchParams.set('car', model)
    url.searchParams.set('seed', playerSeed)
    history.replaceState(null, '', url)
    show()
  }
  action.onclick = () => (!s.swing && s.auto && !s.finished ? manual() : reset(s.weather))
  const key = (e) =>
    ({ KeyW: 'ArrowUp', KeyS: 'ArrowDown', KeyA: 'ArrowLeft', KeyD: 'ArrowRight' })[e.code] ||
    e.code
  onkeydown = (e) => {
    if (e.key === 'Escape' && $('#camera').open) {
      $('#camera').open = false
      document.activeElement.blur()
      return
    }
    if (e.target.closest?.('details') && ($('#camera').open || e.code === 'Space')) return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.code === 'KeyR') reset(s.weather)
    if (e.code === 'KeyF') {
      if (s.swing) swingMode(null)
      s.swapFly()
      shownControls = null
      controls()
    }
    if (e.code === 'KeyX') triggerDemolish()
    if (e.code === 'KeyE' || e.code === 'KeyQ' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      if (!s.swing) manual()
      keys.add(e.code)
    }
    if (e.code === 'Space' && e.target.tagName === 'BUTTON') return
    if (e.code === 'Space') {
      e.preventDefault()
      if (e.repeat) return
      if (!s.swing) $('#swing').click()
      if (s.finished) reset(s.weather)
      if (s.swing.phase === 'flight') s.swing.jump()
      else s.swing.auto = false
      keys.add('Space')
    }
    if (key(e).startsWith('Arrow')) {
      e.preventDefault()
      if (!s.swing) manual()
      keys.add(key(e))
    }
  }
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('details')) $('#camera').open = false
  })
  $('#camera').ontoggle = () => {
    if (!$('#camera').open && $('#camera').contains(document.activeElement)) document.activeElement.blur()
  }
  // Redraw a parked or finished frame when a camera setting changes.
  $('#camera').addEventListener('input', () => (lastFrame = null))
  onkeyup = (e) => keys.delete(key(e))
  onblur = () => keys.clear()
  for (const b of document.querySelectorAll('[data-key]')) {
    b.onpointerdown = (e) => {
      b.setPointerCapture(e.pointerId)
      if (!s.swing) manual()
      if (s.swing && b.dataset.key === 'Space') {
        if (s.finished) reset(s.weather)
        if (s.swing.phase === 'flight') s.swing.jump()
        else s.swing.auto = false
      }
      keys.add(b.dataset.key)
    }
    b.onlostpointercapture = () => keys.delete(b.dataset.key)
  }
  // Keep the playfield ready for Space after a pointer presses a control.
  for (const button of document.querySelectorAll('button')) {
    button.addEventListener('click', (e) => {
      if (e.detail) button.blur()
    })
  }
  const initial = { dry: 0, rain: 1, pool: 2, night: 3, fog: 4, neon: 5, noir: 6 }[options.get('road')]
  reset(
    Number.isInteger(initial) ? initial : 5,
    true,
    options.has('wingsuit') ? 'wing' : options.has('swing') ? 'swing' : null,
    { fly: options.has('fly'), mood: activeMood },
  )
  const pulseShots = createPulseShotController({
    reset,
    show,
    getState: () => s,
    done: () => device.queue.onSubmittedWorkDone(),
  })
  if (options.has('shot')) {
    const tVal = Number(options.get('t'))
    pulseShots.apply(options.get('shot'), Number.isFinite(tVal) ? tVal : 0)
  } else {
    show()
  }
  await device.queue.onSubmittedWorkDone()
  if (stopped) return
  $('#msg').hidden = true
  $('main').hidden = false
  if (options.has('measure')) {
    window.drive = {
      reset,
      show,
      demolish: triggerDemolish,
      stepCollapse,
      collapseSim,
      collapseMeta,
      pulseShots,
      get state() {
        return s
      },
      done: () => device.queue.onSubmittedWorkDone(),
      cold: performance.now(),
    }
    return
  }
  document.addEventListener('visibilitychange', () => {
    last = 0
    keys.clear()
  })
  let lastFrame, lastTick, lastMix, waiting = 0
  function frame(t) {
    if (stopped) return
    requestAnimationFrame(tick)
    // Completion is reported late, so allow three frames before easing off.
    if (waiting > 2) return
    debt += last ? Math.min(0.12, (t - last) / 1000) : 0
    last = t
    const interval = s.swing ? dt / 2 : dt
    while (debt >= interval) {
      s.step()
      debt -= interval
    }
    const mix = s.finished ? 1 : debt / interval
    if (
      lastFrame !== s ||
      lastTick !== s.tick ||
      lastMix !== mix ||
      Math.round(innerWidth * renderScale()) !== $('canvas').width ||
      Math.round(innerHeight * renderScale()) !== $('canvas').height
    ) {
      show(mix)
      lastFrame = s
      lastTick = s.tick
      lastMix = mix
      waiting++
      device.queue.onSubmittedWorkDone().then(() => waiting--, fail)
    }
  }
  function tick(t) {
    try {
      frame(t)
    } catch (error) {
      fail(error)
    }
  }
  requestAnimationFrame(tick)
}
run().catch(fail)
