let cut = 0
const lens = {
  exposure: 0,
  vignette: 0,
  grain: 0,
  focus: 8,
  aperture: 0,
  threshold: 0.72,
  bloom: 0,
  rack: null,
  progress: null,
}
function bounded(value, min, max) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw RangeError(`Expected a number from ${min} to ${max}`)
  return value
}

export const cinema_post = {
  dof(focus, aperture) {
    if (Array.isArray(focus) && focus.length === 3) {
      lens.focus = focus.map((value) => bounded(value, -1e5, 1e5))
    } else lens.focus = focus === 'follow' ? focus : bounded(focus, 0.3, 1e5)
    lens.aperture = bounded(aperture, 0, 16)
    lens.rack = null
  },
  rack_focus(from, to, start, end) {
    if (end <= start) throw RangeError('Focus pull must end after it starts')
    lens.rack = [
      bounded(from, 0.3, 1e5),
      bounded(to, 0.3, 1e5),
      bounded(start, 0, 1),
      bounded(end, 0, 1),
    ]
    if (!lens.aperture) lens.aperture = 4
  },
  bloom(threshold, intensity) {
    lens.threshold = bounded(threshold, 0, 1)
    lens.bloom = bounded(intensity, 0, 2)
  },
  grade({ exposure = 0, vignette = 0, grain = 0 } = {}) {
    const settings = {
      exposure: bounded(exposure, -3, 3),
      vignette: bounded(vignette, 0, 1),
      grain: bounded(grain, 0, 1),
    }
    Object.assign(lens, settings)
  },
  reset() {
    cut++
  },
  shot(progress) {
    lens.progress = progress == null ? null : bounded(progress, 0, 1)
  },
}

// The angle is the fraction of one rendered simulation interval exposed.
// Unset keeps the original camera effect. Zero explicitly disables both.
export function shutterControls() {
  window.cinema_post = cinema_post
  document.querySelector('#focus').onchange = ({ target }) => {
    const mode = target.value
    cinema_post.dof(mode === 'follow' ? 'follow' : mode === 'far' ? 90 : 25, mode === 'off' ? 0 : 5)
    if (mode === 'rack') cinema_post.rack_focus(6, 90, 0.2, 0.8)
  }
  document.querySelector('#bloom').oninput = ({ target }) => {
    const amount = target.valueAsNumber
    const text = amount ? Math.round(amount * 100) + '%' : 'Off'
    document.querySelector('#bloom-value').textContent = text
    target.setAttribute('aria-valuetext', text)
    cinema_post.bloom(0.72, amount)
  }
  const menu = document.querySelector('#shutter')
  const custom = document.querySelector('#degrees')
  const query = new URLSearchParams(location.search).get('shutter')
  let angle
  function set(value) {
    if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 360))
      throw RangeError('Shutter angle must be between 0 and 360 degrees')
    angle = value
    const key = value === undefined ? '' : String(value)
    menu.value = [...menu.options].some((o) => o.value === key) ? key : 'custom'
    custom.hidden = menu.value !== 'custom'
    custom.value = key || '180'
  }
  Object.defineProperty(window, 'shutterAngle', { configurable: true, get: () => angle, set })
  const initial = Number(query)
  set(query?.trim() && initial >= 0 && initial <= 360 ? initial : undefined)
  menu.onchange = () => {
    if (menu.value === 'custom') {
      custom.hidden = false
      angle = custom.valueAsNumber
      custom.focus()
    } else set(menu.value === '' ? undefined : Number(menu.value))
  }
  custom.oninput = () => {
    if (custom.validity.valid && Number.isFinite(custom.valueAsNumber)) angle = custom.valueAsNumber
  }
  custom.onchange = () => {
    custom.value = String(angle)
  }
}

// Keep only transforms, never image history. The current resolved color and
// its matching depth buffer provide all taps, including on disocclusion.
export function createShutter(device, module, format, total) {
  const U = GPUBufferUsage
  const history = new Float32Array(28)
  const poses = new Float32Array(total * 4)
  const camera = device.createBuffer({ size: history.byteLength, usage: U.UNIFORM | U.COPY_DST })
  const previous = device.createBuffer({ size: poses.byteLength, usage: U.STORAGE | U.COPY_DST })
  let pipeline, group, last, route, angle, wall, previousTime, x, z, priorCut, yaw
  function reset() {
    last = null
  }
  document.addEventListener('visibilitychange', reset)
  window.addEventListener('pageshow', reset)
  return {
    reset,
    resize() {
      reset()
      group = null
    },
    begin(state, degrees, probe) {
      const now = performance.now()
      const delta = state.time - previousTime
      const px = state.swing?.p[0] ?? state.x
      const pz = state.swing?.p[2] ?? state.z
      const valid =
        degrees > 0 &&
        degrees === angle &&
        priorCut === cut &&
        Math.abs(yaw - state.yaw) < 0.36 &&
        state === last &&
        route === state.swing &&
        Math.hypot(px - x, pz - z) <= 0.5 + 60 * delta &&
        delta > 0 &&
        delta <= 0.101 &&
        now - wall < 250 &&
        !state.finished
      const optics =
        !probe &&
        (lens.aperture > 0 || lens.bloom > 0 || lens.exposure || lens.vignette || lens.grain)
      priorCut = cut
      yaw = state.yaw
      last = degrees > 0 || optics ? state : null
      angle = degrees
      route = state.swing
      previousTime = state.time
      x = px
      z = pz
      wall = now
      state.focusDistance = null
      state.shutterHistoryValid = valid
      state.shutterSeconds = valid ? (delta * degrees) / 360 : 0
      return valid || optics
    },
    finish(pass, targets, uniform, traffic, player, state, view) {
      pipeline ??= device.createRenderPipeline({
        layout: 'auto',
        vertex: { module, entryPoint: 'sky' },
        fragment: { module, entryPoint: 'expose', targets: [{ format }] },
      })
      group ??= device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: uniform } },
          { binding: 9, resource: { buffer: traffic } },
          { binding: 13, resource: targets[4].createView() },
          { binding: 23, resource: targets[1].createView() },
          { binding: 24, resource: { buffer: camera } },
          { binding: 25, resource: { buffer: previous } },
        ],
      })
      let focus = lens.focus
      const point = focus === 'follow' ? (state.swing?.p ?? [state.x, 1, state.z]) : focus
      const tracking = Array.isArray(point) && !lens.rack
      if (lens.rack) {
        const [from, to, start, end] = lens.rack
        const progress = lens.progress ?? ((state.swing?.p[2] ?? state.z) + 468) / 182
        const t = Math.min(1, Math.max(0, (progress - start) / (end - start)))
        // Interpolate optical power for a continuous pull into the distance.
        focus = 1 / (1 / from + (1 / to - 1 / from) * t * t * (3 - 2 * t))
      }
      const followCar = tracking && focus === 'follow' && !state.swing
      if (tracking) {
        const [x, y, z] = point
        const forward = (x - view[0]) * Math.sin(view[4]) + (z - view[2]) * Math.cos(view[4])
        const pitch = view[14]
        focus = Math.max(
          0.3,
          forward * (pitch ? Math.cos(pitch) : 0.996) -
            (y - view[1]) * (pitch ? Math.sin(pitch) : 0.089),
        )
      }
      state.focusDistance = focus
      history.set([state.shutterHistoryValid ? angle / 360 : 0, player, focus, lens.aperture], 16)
      history.set([lens.threshold, lens.bloom, +followCar], 20)
      history.set([2 ** lens.exposure, lens.vignette, lens.grain, 0], 24)
      device.queue.writeBuffer(camera, 0, history)
      device.queue.writeBuffer(previous, 0, poses)
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.draw(3)
    },
    remember(view, proxies) {
      if (!last) return
      history.set(view.subarray(0, 16))
      for (let i = 0; i < total; i++) poses.set(proxies.subarray(i * 16, i * 16 + 4), i * 4)
    },
  }
}
