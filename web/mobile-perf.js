// Relic Shared Mobile Speedup Core — razor-thin DOM shim over Blood `web/relic-core.wasm`.
const _W = await (globalThis.__relicCore ??= fetch(new URL('./relic-core.wasm', import.meta.url))
  .then(r => r.arrayBuffer()).then(b => WebAssembly.instantiate(b)).then(({ instance: { exports: e } }) => (e.__wasm_call_ctors?.(), e)))
const _S = _W.blood_alloc(128, 16) >>> 0 // 16 f64 scratch slots

export const DEFAULT_MAX_MOBILE_PIXELS = 420_000
export const DEFAULT_MOBILE_DPR_MIN = 0.85
export const DEFAULT_MOBILE_DPR_MAX = 1.0
export const DEFAULT_DESKTOP_DPR_MAX = 2.0

function parseMobileQueryOverride(win) {
  try {
    const s = win?.location?.search
    if (!s) return null
    const p = new URLSearchParams(s)
    if (p.has('desktop') && ['', '1', 'true'].includes(p.get('desktop'))) return false
    if (p.has('mobile')) return !['0', 'false', 'off'].includes((p.get('mobile') ?? '').toLowerCase())
  } catch {}
  return null
}

export function isMobileDevice(win = globalThis.window) {
  if (!win) return false
  const ov = parseMobileQueryOverride(win)
  if (ov !== null) return ov
  let coarse = 0
  try { coarse = win.matchMedia?.('(pointer: coarse)')?.matches ? 1 : 0 } catch {}
  return _W.is_mobile_viewport(Number(win.innerWidth) || 0, Number(win.innerHeight) || 0, coarse, Number(win.navigator?.maxTouchPoints) || 0) !== 0
}

export function mobileRenderScale(win = globalThis.window, opts = {}) {
  const {
    canvas = null, cssWidth: optW = null, cssHeight: optH = null,
    maxMobilePixels = DEFAULT_MAX_MOBILE_PIXELS, mobileDprMin = DEFAULT_MOBILE_DPR_MIN,
    mobileDprMax = DEFAULT_MOBILE_DPR_MAX, desktopDprMax = DEFAULT_DESKTOP_DPR_MAX,
    scale = 1.0, forceMobile = null, alignEven = true,
  } = opts
  const isMobile = forceMobile !== null ? Boolean(forceMobile) : isMobileDevice(win)
  _W.mobile_render_scale(
    isMobile ? 1 : 0, Number(win?.devicePixelRatio) || 1,
    Number(optW) || Number(canvas?.clientWidth) || Number(win?.innerWidth) || 390,
    Number(optH) || Number(canvas?.clientHeight) || Number(win?.innerHeight) || 844,
    maxMobilePixels, mobileDprMin, mobileDprMax, desktopDprMax, scale, alignEven ? 1 : 0, _S, 8,
  )
  const o = new Float64Array(_W.memory.buffer, _S, 8)
  return {
    isMobile, nativeDpr: o[7], dpr: o[0], width: o[1], height: o[2],
    pixels: o[3], pixelRatioReduction: o[4], sampleCount: o[5], stepScale: o[6],
  }
}

export function sizeMobileCanvas(canvas, win = globalThis.window, opts = {}) {
  const info = mobileRenderScale(win, { ...opts, canvas })
  if (canvas) {
    if (canvas.width !== info.width) canvas.width = info.width
    if (canvas.height !== info.height) canvas.height = info.height
  }
  return info
}

export function createAdaptiveScale({
  targetMs = 2.5, minScale = 0.45, maxScale = 1.0, initialScale = maxScale,
  emaAlpha = 0.18, highRatio = 1.15, lowRatio = 0.78,
  downStep = 0.06, upStep = 0.025, upHoldFrames = 12, cooldownFrames = 6,
} = {}) {
  const st = new Float64Array([
    targetMs, minScale, maxScale, emaAlpha, highRatio, lowRatio,
    downStep, upStep, upHoldFrames, cooldownFrames, initialScale, targetMs, 0, 0, 0,
  ])
  const call = (fn, arg) => {
    const view = new Float64Array(_W.memory.buffer, _S, 15)
    view.set(st)
    const r = fn(_S, 15, arg)
    st.set(new Float64Array(_W.memory.buffer, _S, 15))
    return r
  }
  call(_W.adaptive_reset, initialScale)
  return {
    get scale() { return st[10] },
    get emaMs() { return st[11] },
    reset(nextScale = maxScale) { return call(_W.adaptive_reset, nextScale) },
    update(frameMs) { return call(_W.adaptive_update, frameMs) },
  }
}
