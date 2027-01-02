// Relic Shared Mobile Speedup Core (zero-dependency ES module).
// Caps internal 3D canvas pixel fill on high-DPR phones (e.g. 390x844 @ dpr=3,
// 2.96M uncapped pixels -> <= 420k pixels, a 6-8x pixel-fill reduction) while
// keeping HTML/HUD overlays at crisp native 3x Retina.

export const DEFAULT_MAX_MOBILE_PIXELS = 420_000
export const DEFAULT_MOBILE_DPR_MIN = 0.85
export const DEFAULT_MOBILE_DPR_MAX = 1.0
export const DEFAULT_DESKTOP_DPR_MAX = 2.0

function parseMobileQueryOverride(win) {
  try {
    const search = win?.location?.search
    if (!search) return null
    const params = new URLSearchParams(search)
    if (params.has('desktop')) {
      const v = params.get('desktop')
      if (v === '' || v === '1' || v === 'true') return false
    }
    if (params.has('mobile')) {
      const v = (params.get('mobile') ?? '').toLowerCase()
      if (v === '0' || v === 'false' || v === 'off') return false
      return true
    }
  } catch {
    // Ignore restricted location access.
  }
  return null
}

/**
 * Detect touch / narrow / mobile viewports, with `?mobile` / `?mobile=0`
 * query-string override for deterministic testing.
 */
export function isMobileDevice(win = globalThis.window) {
  if (!win) return false
  const override = parseMobileQueryOverride(win)
  if (override !== null) return override

  const innerWidth = Number(win.innerWidth) || 0
  const innerHeight = Number(win.innerHeight) || 0
  if (innerWidth > 0 && innerWidth <= 768) return true

  try {
    if (win.matchMedia?.('(pointer: coarse)')?.matches) return true
  } catch {
    // Ignore environments without matchMedia.
  }

  const maxTouchPoints = Number(win.navigator?.maxTouchPoints) || 0
  if (maxTouchPoints > 0 && Math.min(innerWidth || 9999, innerHeight || 9999) <= 900) {
    return true
  }

  return false
}

/**
 * Compute internal WebGPU canvas dimensions and quality scales for mobile vs desktop.
 *
 * On mobile (e.g. 390x844 @ dpr=3):
 * - Caps internal 3D canvas DPR to `[mobileDprMin, mobileDprMax]` (default `0.85..1.0`)
 *   and enforces `width * height <= maxMobilePixels` (default `420,000` vs `2.96M` native).
 * - Leaves CSS layout and HTML/HUD elements at full native Retina DPR.
 * - Returns `{ isMobile, nativeDpr, dpr, width, height, pixels, pixelRatioReduction, sampleCount, stepScale }`.
 */
export function mobileRenderScale(win = globalThis.window, opts = {}) {
  const {
    canvas = null,
    cssWidth: optCssW = null,
    cssHeight: optCssH = null,
    maxMobilePixels = DEFAULT_MAX_MOBILE_PIXELS,
    mobileDprMin = DEFAULT_MOBILE_DPR_MIN,
    mobileDprMax = DEFAULT_MOBILE_DPR_MAX,
    desktopDprMax = DEFAULT_DESKTOP_DPR_MAX,
    scale = 1.0,
    forceMobile = null,
    alignEven = true,
  } = opts

  const isMobile = forceMobile !== null ? Boolean(forceMobile) : isMobileDevice(win)
  const nativeDpr = Math.max(1, Number(win?.devicePixelRatio) || 1)
  const cssWidth = Math.max(
    1,
    Math.round(Number(optCssW) || Number(canvas?.clientWidth) || Number(win?.innerWidth) || 390),
  )
  const cssHeight = Math.max(
    1,
    Math.round(Number(optCssH) || Number(canvas?.clientHeight) || Number(win?.innerHeight) || 844),
  )

  const dynScale = Math.min(1.0, Math.max(0.25, Number.isFinite(scale) ? scale : 1.0))

  let dpr
  if (isMobile) {
    const baseMobileDpr = Math.min(nativeDpr, Math.max(mobileDprMin, Math.min(mobileDprMax, nativeDpr)))
    dpr = baseMobileDpr * dynScale
    const rawPixels = cssWidth * dpr * cssHeight * dpr
    if (maxMobilePixels > 0 && rawPixels > maxMobilePixels) {
      dpr *= Math.sqrt(maxMobilePixels / rawPixels)
    }
    dpr = Math.max(0.35, Math.min(mobileDprMax, dpr))
  } else {
    dpr = Math.min(nativeDpr, desktopDprMax) * dynScale
  }

  let width = Math.max(1, Math.floor(cssWidth * dpr))
  let height = Math.max(1, Math.floor(cssHeight * dpr))
  if (alignEven) {
    width = Math.max(2, width & ~1)
    height = Math.max(2, height & ~1)
  }

  const pixels = width * height
  const nativePixels = cssWidth * nativeDpr * cssHeight * nativeDpr

  return {
    isMobile,
    nativeDpr,
    dpr,
    width,
    height,
    pixels,
    pixelRatioReduction: nativePixels / Math.max(1, pixels),
    sampleCount: isMobile ? 1 : 4,
    stepScale: isMobile ? 0.55 : 1.0,
  }
}

/**
 * Resize a canvas backing store to the computed mobile/desktop render scale
 * while preserving CSS layout size for crisp Retina HUD overlays.
 */
export function sizeMobileCanvas(canvas, win = globalThis.window, opts = {}) {
  const info = mobileRenderScale(win, { ...opts, canvas })
  if (canvas) {
    if (canvas.width !== info.width) canvas.width = info.width
    if (canvas.height !== info.height) canvas.height = info.height
  }
  return info
}

/**
 * Smooth hysteresis dynamic resolution controller.
 * Drops scale quickly when GPU frame time exceeds `targetMs * highRatio`, and
 * recovers gently only after sustained headroom below `targetMs * lowRatio`.
 */
export function createAdaptiveScale({
  targetMs = 2.5,
  minScale = 0.45,
  maxScale = 1.0,
  initialScale = maxScale,
  emaAlpha = 0.18,
  highRatio = 1.15,
  lowRatio = 0.78,
  downStep = 0.06,
  upStep = 0.025,
  upHoldFrames = 12,
  cooldownFrames = 6,
} = {}) {
  const clamp = v => Math.min(maxScale, Math.max(minScale, v))
  let currentScale = clamp(initialScale)
  let emaMs = targetMs
  let hasSample = false
  let belowCount = 0
  let cooldown = 0

  return {
    get scale() {
      return currentScale
    },
    get emaMs() {
      return emaMs
    },
    reset(nextScale = maxScale) {
      currentScale = clamp(nextScale)
      emaMs = targetMs
      hasSample = false
      belowCount = 0
      cooldown = 0
      return currentScale
    },
    update(frameMs) {
      if (!Number.isFinite(frameMs) || frameMs < 0) return currentScale
      emaMs = hasSample ? emaMs + (frameMs - emaMs) * emaAlpha : frameMs
      hasSample = true

      if (cooldown > 0) {
        cooldown--
        return currentScale
      }

      const high = targetMs * highRatio
      const low = targetMs * lowRatio

      if (emaMs > high) {
        belowCount = 0
        const overshoot = Math.min(2.0, (emaMs - targetMs) / Math.max(0.25, targetMs))
        const next = clamp(currentScale - downStep * Math.max(1.0, overshoot))
        if (Math.abs(next - currentScale) > 1e-4) {
          currentScale = next
          cooldown = cooldownFrames
        }
      } else if (emaMs < low) {
        belowCount++
        if (belowCount >= upHoldFrames) {
          const next = clamp(currentScale + upStep)
          if (Math.abs(next - currentScale) > 1e-4) {
            currentScale = next
            cooldown = cooldownFrames
          }
          belowCount = 0
        }
      } else {
        belowCount = 0
      }

      return currentScale
    },
  }
}
