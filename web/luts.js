// Linear-HDR 3D Film-Print LUTs & Adobe/Resolve .cube parser for Relic.
// All built-in stocks share a 16.5-stop AgX/ACEScct-style log shaper so both
// 17^3 and 33^3 3D textures preserve deep shadow toe and specular roll-off.

export const LUT_SHAPER_MIN_EV = -10.0
export const LUT_SHAPER_MAX_EV = 6.5
export const LUT_SHAPER_RANGE_EV = LUT_SHAPER_MAX_EV - LUT_SHAPER_MIN_EV
export const LUT_SHAPER_MID_GREY = 0.18

export const STOCK_IDS = Object.freeze([
  'agx',
  'kodak2383',
  'vision3_500t',
  'fuji3513',
  'ektachrome',
  'bleach_bypass',
])

export const STOCK_META = Object.freeze({
  agx: {
    name: 'AgX Neutral Cinema',
    short: 'AgX',
    type: 'Digital Cinema Reference',
    character: 'Hue-preserving inset transform with clean highlight desaturation and neutral skin tones.',
  },
  kodak2383: {
    name: 'Kodak 2383 Print',
    short: 'Kodak 2383',
    type: '35mm Motion Picture Print',
    character: 'Warm golden-amber highlights, subtle teal-cyan shadow split, classic S-curve density.',
  },
  vision3_500t: {
    name: 'Kodak Vision3 500T',
    short: 'Vision3 500T',
    type: '500 ASA Tungsten Negative',
    character: 'Cool steel-blue shadows, warm practical incandescent highlights, wide night latitude.',
  },
  fuji3513: {
    name: 'Fujifilm 3513DI Print',
    short: 'Fuji 3513',
    type: '35mm Eterna Print',
    character: 'Lush emerald-jade greens, pastel-cyan skies, creamy highlight shoulder, gentle midtones.',
  },
  ektachrome: {
    name: 'Kodak Ektachrome E100',
    short: 'Ektachrome',
    type: 'Color Reversal Slide',
    character: 'Punchy reversal micro-contrast, sapphire blues, luminous crisp whites, vivid chroma.',
  },
  bleach_bypass: {
    name: 'Silver-Retention Bleach Bypass',
    short: 'Bleach Bypass',
    type: 'ENR / CCE Print Process',
    character: 'Desaturated steely shadows, steep metallic midtone contrast, bright specular punch.',
  },
})

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x)
const lerp = (a, b, t) => a + (b - a) * t
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1)
  return t * t * (3 - 2 * t)
}

export function encodeLogShaper(linear) {
  const ev = Math.log2(Math.max(linear, 1e-6) / LUT_SHAPER_MID_GREY)
  return clamp((ev - LUT_SHAPER_MIN_EV) / LUT_SHAPER_RANGE_EV, 0, 1)
}

export function decodeLogShaper(u) {
  return LUT_SHAPER_MID_GREY * Math.pow(2, u * LUT_SHAPER_RANGE_EV + LUT_SHAPER_MIN_EV)
}

// Multiply 3x3 row-major matrix by RGB triplet.
function mul3(m, r, g, b) {
  return [
    m[0] * r + m[1] * g + m[2] * b,
    m[3] * r + m[4] * g + m[5] * b,
    m[6] * r + m[7] * g + m[8] * b,
  ]
}

// AgX inset / outset matrices (Troy Sobotka / Blender 4.x / Filament reference).
const AGX_INSET = [
  0.842479062253094, 0.0784335999999992, 0.0792237451477643,
  0.0423282422610123, 0.878468636469772, 0.0791661274605434,
  0.0423756549057051, 0.0784336, 0.879142973793104,
]

const AGX_OUTSET = [
  1.19687900512017, -0.0980208811401368, -0.0990297440797205,
  -0.0528968517574562, 1.15190312990417, -0.0989611768448433,
  -0.0529716355144438, -0.0980434501171241, 1.15107367264116,
]

function agxDefaultContrastApprox(x) {
  const x2 = x * x
  const x4 = x2 * x2
  return (
    15.5 * x4 * x2 -
    40.14 * x4 * x +
    31.96 * x4 -
    6.868 * x2 * x +
    0.4298 * x2 +
    0.1191 * x -
    0.00232
  )
}

function evalAgXCore(r, g, b, slope = 1.0, power = 1.08, sat = 1.06) {
  let [ir, ig, ib] = mul3(AGX_INSET, Math.max(r, 0), Math.max(g, 0), Math.max(b, 0))
  ir = encodeLogShaper(ir)
  ig = encodeLogShaper(ig)
  ib = encodeLogShaper(ib)

  ir = clamp(agxDefaultContrastApprox(ir), 0, 1)
  ig = clamp(agxDefaultContrastApprox(ig), 0, 1)
  ib = clamp(agxDefaultContrastApprox(ib), 0, 1)

  let [or, og, ob] = mul3(AGX_OUTSET, ir, ig, ib)
  or = clamp(or, 0, 1)
  og = clamp(og, 0, 1)
  ob = clamp(ob, 0, 1)

  // CDL-style slope / power / saturation in display-encoded space
  or = Math.pow(clamp(or * slope, 0, 1), power)
  og = Math.pow(clamp(og * slope, 0, 1), power)
  ob = Math.pow(clamp(ob * slope, 0, 1), power)

  const luma = 0.2126 * or + 0.7152 * og + 0.0722 * ob
  return [
    clamp(lerp(luma, or, sat), 0, 1),
    clamp(lerp(luma, og, sat), 0, 1),
    clamp(lerp(luma, ob, sat), 0, 1),
  ]
}

// Split-toning helper: lifts shadows toward shadowTint, warms/tints highlights,
// applies gentle S-curve and toe floor so blacks never crush to dead 0.
function applyPrintGrade(rgb, opts) {
  let [r, g, b] = rgb
  const {
    contrast = 0.0,
    saturation = 1.0,
    shadowTint = [0, 0, 0],
    midTint = [1, 1, 1],
    highlightTint = [0, 0, 0],
    toeLift = 0.008,
    shoulderSoft = 0.0,
    matrix = null,
  } = opts

  if (matrix) {
    ;[r, g, b] = mul3(matrix, r, g, b)
    r = clamp(r, 0, 1)
    g = clamp(g, 0, 1)
    b = clamp(b, 0, 1)
  }

  // Gentle S-curve contrast around pivot 0.45
  if (contrast !== 0) {
    const sc = (v) => {
      const s = v * v * (3 - 2 * v)
      return clamp(lerp(v, s, contrast), 0, 1)
    }
    r = sc(r)
    g = sc(g)
    b = sc(b)
  }

  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const shadowW = Math.pow(clamp(1 - luma * 1.65, 0, 1), 1.6)
  const highW = smoothstep(0.45, 0.98, luma)
  const midW = clamp(1 - shadowW - highW, 0, 1)

  r = r * lerp(1, midTint[0], midW) + shadowTint[0] * shadowW + highlightTint[0] * highW
  g = g * lerp(1, midTint[1], midW) + shadowTint[1] * shadowW + highlightTint[1] * highW
  b = b * lerp(1, midTint[2], midW) + shadowTint[2] * shadowW + highlightTint[2] * highW

  // Saturation
  const l2 = 0.2126 * r + 0.7152 * g + 0.0722 * b
  r = lerp(l2, r, saturation)
  g = lerp(l2, g, saturation)
  b = lerp(l2, b, saturation)

  // Soft shoulder compression so highlights stay sculpted and never flat-clip
  if (shoulderSoft > 0) {
    const roll = (v) => v / (1 + shoulderSoft * Math.max(v - 0.78, 0))
    r = roll(r)
    g = roll(g)
    b = roll(b)
  }

  // Print D-max toe lift prevents crushed blacks on dark displays
  r = clamp(toeLift + r * (1 - toeLift), 0, 1)
  g = clamp(toeLift + g * (1 - toeLift), 0, 1)
  b = clamp(toeLift + b * (1 - toeLift), 0, 1)

  return [r, g, b]
}

/**
 * Analytic reference evaluation for any built-in print stock.
 * Input: linear scene-referred HDR RGB (non-negative).
 * Output: display-referred sRGB [0, 1]^3.
 */
export function evalStockAnalytic(stockId, r, g, b) {
  switch (stockId) {
    case 'agx': {
      const base = evalAgXCore(r, g, b, 1.02, 1.04, 1.06)
      return applyPrintGrade(base, {
        contrast: 0.06,
        saturation: 1.02,
        toeLift: 0.006,
        shoulderSoft: 0.05,
      })
    }
    case 'kodak2383': {
      // Classic 2383 print: warm golden highlights, teal-cyan shadows, rich reds
      const base = evalAgXCore(r * 1.03, g * 1.0, b * 0.96, 1.04, 1.08, 1.12)
      return applyPrintGrade(base, {
        matrix: [
          1.05, -0.02, -0.03,
          -0.01, 1.01, 0.0,
          -0.03, 0.04, 0.99,
        ],
        contrast: 0.22,
        saturation: 1.06,
        shadowTint: [-0.018, 0.014, 0.028],
        midTint: [1.02, 1.0, 0.97],
        highlightTint: [0.036, 0.016, -0.024],
        toeLift: 0.012,
        shoulderSoft: 0.1,
      })
    }
    case 'vision3_500t': {
      // Tungsten 500T: cool indigo-steel shadows, warm practical highlights, wide latitude
      const base = evalAgXCore(r * 0.97, g * 1.0, b * 1.07, 1.02, 0.98, 1.04)
      return applyPrintGrade(base, {
        matrix: [
          1.01, -0.01, 0.0,
          -0.02, 1.01, 0.01,
          -0.02, 0.02, 1.02,
        ],
        contrast: 0.12,
        saturation: 0.98,
        shadowTint: [-0.014, 0.006, 0.038],
        midTint: [0.98, 1.0, 1.03],
        highlightTint: [0.034, 0.018, -0.012],
        toeLift: 0.016,
        shoulderSoft: 0.14,
      })
    }
    case 'fuji3513': {
      // Fujifilm Eterna 3513DI: lush emerald greens, pastel cyan skies, soft creamy roll-off
      const base = evalAgXCore(r * 0.98, g * 1.04, b * 1.01, 1.01, 1.02, 1.05)
      return applyPrintGrade(base, {
        matrix: [
          0.98, 0.03, -0.01,
          -0.02, 1.04, -0.02,
          -0.01, 0.04, 0.97,
        ],
        contrast: 0.14,
        saturation: 1.04,
        shadowTint: [-0.014, 0.018, 0.014],
        midTint: [0.98, 1.02, 0.99],
        highlightTint: [0.016, 0.022, 0.004],
        toeLift: 0.014,
        shoulderSoft: 0.12,
      })
    }
    case 'ektachrome': {
      // Ektachrome E100 reversal: vivid chroma, sapphire blues, crisp luminous whites
      const base = evalAgXCore(r * 1.02, g * 1.01, b * 1.06, 1.06, 1.08, 1.24)
      return applyPrintGrade(base, {
        matrix: [
          1.06, -0.04, -0.02,
          -0.02, 1.04, -0.02,
          -0.02, -0.02, 1.06,
        ],
        contrast: 0.28,
        saturation: 1.16,
        shadowTint: [-0.01, 0.004, 0.026],
        midTint: [1.0, 1.01, 1.03],
        highlightTint: [0.014, 0.012, 0.016],
        toeLift: 0.01,
        shoulderSoft: 0.06,
      })
    }
    case 'bleach_bypass': {
      // Silver retention: desaturated, steely shadows, steep midtone contrast, bright highlights
      const base = evalAgXCore(r * 1.02, g * 1.02, b * 1.02, 1.05, 1.14, 0.62)
      return applyPrintGrade(base, {
        contrast: 0.36,
        saturation: 0.66,
        shadowTint: [-0.006, 0.002, 0.014],
        midTint: [0.99, 1.0, 1.01],
        highlightTint: [0.018, 0.018, 0.012],
        toeLift: 0.015,
        shoulderSoft: 0.08,
      })
    }
    default:
      throw new Error(`Unknown film stock "${stockId}". Expected one of: ${STOCK_IDS.join(', ')}`)
  }
}

/**
 * Generate a 3D LUT (17^3 or 33^3) for a built-in linear-HDR print stock.
 * Data layout is RGBA Float32Array in R-fastest, G-middle, B-slowest order.
 */
export function buildStockLUT(stockId, size = 17) {
  if (!STOCK_IDS.includes(stockId)) {
    throw new Error(`Unknown film stock "${stockId}"`)
  }
  if (!Number.isInteger(size) || size < 2 || size > 65) {
    throw new Error(`Invalid LUT size ${size}; expected integer in [2, 65]`)
  }
  const count = size * size * size
  const data = new Float32Array(count * 4)
  const inv = 1 / (size - 1)
  let offset = 0
  for (let b = 0; b < size; b++) {
    const lb = decodeLogShaper(b * inv)
    for (let g = 0; g < size; g++) {
      const lg = decodeLogShaper(g * inv)
      for (let r = 0; r < size; r++) {
        const lr = decodeLogShaper(r * inv)
        const [or, og, ob] = evalStockAnalytic(stockId, lr, lg, lb)
        data[offset] = or
        data[offset + 1] = og
        data[offset + 2] = ob
        data[offset + 3] = 1.0
        offset += 4
      }
    }
  }
  return {
    title: STOCK_META[stockId].name,
    stockId,
    size,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    shaper: 'agx-log-16.5ev',
    data,
  }
}

/**
 * Parse an Adobe / DaVinci Resolve .cube 3D LUT file into RGBA Float32Array data.
 */
export function parseCubeLUT(text) {
  const lines = text.split(/\r?\n/)
  let title = 'Untitled .cube LUT'
  let size = 0
  let domainMin = [0, 0, 0]
  let domainMax = [1, 1, 1]
  const triplets = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('TITLE')) {
      const m = line.match(/^TITLE\s+"?([^"]*)"?/)
      if (m) title = m[1]
      continue
    }
    if (line.startsWith('LUT_3D_SIZE')) {
      size = Number.parseInt(line.split(/\s+/)[1], 10)
      continue
    }
    if (line.startsWith('LUT_1D_SIZE')) {
      throw new Error('1D .cube LUTs are not supported; expected LUT_3D_SIZE')
    }
    if (line.startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/).slice(1).map(Number)
      if (parts.length === 3 && parts.every(Number.isFinite)) domainMin = parts
      continue
    }
    if (line.startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/).slice(1).map(Number)
      if (parts.length === 3 && parts.every(Number.isFinite)) domainMax = parts
      continue
    }
    const parts = line.split(/\s+/)
    if (parts.length >= 3) {
      const r = Number(parts[0])
      const g = Number(parts[1])
      const b = Number(parts[2])
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        triplets.push(r, g, b)
      }
    }
  }

  if (!Number.isInteger(size) || size < 2 || size > 65) {
    throw new Error(`Invalid or missing LUT_3D_SIZE (${size}) in .cube file`)
  }
  const expected = size * size * size
  if (triplets.length !== expected * 3) {
    throw new Error(`Expected ${expected} RGB triplets for ${size}^3 .cube LUT, found ${triplets.length / 3}`)
  }

  const data = new Float32Array(expected * 4)
  for (let i = 0, j = 0; i < expected; i++, j += 3) {
    data[i * 4] = triplets[j]
    data[i * 4 + 1] = triplets[j + 1]
    data[i * 4 + 2] = triplets[j + 2]
    data[i * 4 + 3] = 1.0
  }

  return { title, stockId: 'custom', size, domainMin, domainMax, shaper: 'agx-log-16.5ev', data }
}

/**
 * Serialize a 3D LUT object to standard Adobe/Resolve .cube text format.
 */
export function serializeCubeLUT(lut) {
  const { title = 'Relic LUT', size, domainMin = [0, 0, 0], domainMax = [1, 1, 1], data } = lut
  const lines = [
    `TITLE "${title}"`,
    `LUT_3D_SIZE ${size}`,
    `DOMAIN_MIN ${domainMin.map((v) => v.toFixed(6)).join(' ')}`,
    `DOMAIN_MAX ${domainMax.map((v) => v.toFixed(6)).join(' ')}`,
  ]
  const count = size * size * size
  for (let i = 0; i < count; i++) {
    const o = i * 4
    lines.push(`${data[o].toFixed(6)} ${data[o + 1].toFixed(6)} ${data[o + 2].toFixed(6)}`)
  }
  return lines.join('\n') + '\n'
}

// IEEE-754 float32 -> float16 bit-packer for rgba16float 3D LUT uploads.
const _f32 = new Float32Array(1)
const _u32 = new Uint32Array(_f32.buffer)
function f32ToF16(val) {
  _f32[0] = val
  const x = _u32[0]
  const sign = (x >> 16) & 0x8000
  let exp = ((x >> 23) & 0xff) - 112
  let mant = x & 0x7fffff
  if (exp <= 0) {
    if (exp < -10) return sign
    mant = (mant | 0x800000) >> (1 - exp)
    return sign | ((mant + 0x1000) >> 13)
  }
  if (exp === 143) {
    return sign | 0x7c00 | (mant ? 0x0200 : 0)
  }
  if (exp > 30) return sign | 0x7bff
  return sign | (exp << 10) | ((mant + 0x1000) >> 13)
}

/**
 * Upload a parsed or generated 3D LUT to a WebGPU texture_3d<f32>.
 * Supports 'rgba16float' (8 B/voxel, HDR-clean, default) or 'rgba8unorm' (4 B/voxel).
 */
export function createLUTTexture(device, lut, { format = 'rgba16float' } = {}) {
  const { size, data, title } = lut
  const count = size * size * size
  const texture = device.createTexture({
    label: `relic-lut-${title}-${size}x${size}x${size}`,
    dimension: '3d',
    size: [size, size, size],
    format,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })

  if (format === 'rgba8unorm') {
    const bytesPerVoxel = 4
    const rowBytes = size * bytesPerVoxel
    const bytesPerRow = Math.ceil(rowBytes / 256) * 256
    const packed = new Uint8Array(bytesPerRow * size * size)
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        const dstRow = (z * size + y) * bytesPerRow
        const srcRow = (z * size + y) * size * 4
        for (let x = 0; x < size * 4; x++) {
          packed[dstRow + x] = Math.round(clamp(data[srcRow + x], 0, 1) * 255)
        }
      }
    }
    device.queue.writeTexture(
      { texture },
      packed,
      { bytesPerRow, rowsPerImage: size },
      [size, size, size],
    )
    return { texture, size, format, vramBytes: count * bytesPerVoxel }
  }

  // rgba16float (8 B/voxel)
  const bytesPerVoxel = 8
  const rowBytes = size * bytesPerVoxel
  const bytesPerRow = Math.ceil(rowBytes / 256) * 256
  const packed = new Uint8Array(bytesPerRow * size * size)
  const u16View = new Uint16Array(packed.buffer)
  const u16RowStride = bytesPerRow / 2
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      const dstRow = (z * size + y) * u16RowStride
      const srcRow = (z * size + y) * size * 4
      for (let x = 0; x < size * 4; x++) {
        u16View[dstRow + x] = f32ToF16(data[srcRow + x])
      }
    }
  }
  device.queue.writeTexture(
    { texture },
    packed,
    { bytesPerRow, rowsPerImage: size },
    [size, size, size],
  )
  return { texture, size, format, vramBytes: count * bytesPerVoxel }
}

/**
 * Software trilinear LUT sampler for offline/benchmark PSNR comparison against
 * evalStockAnalytic().
 */
export function sampleLUTTrilinear(lut, lr, lg, lb) {
  const { size, data } = lut
  const n1 = size - 1
  const fx = encodeLogShaper(lr) * n1
  const fy = encodeLogShaper(lg) * n1
  const fz = encodeLogShaper(lb) * n1
  const x0 = Math.min(Math.floor(fx), n1)
  const y0 = Math.min(Math.floor(fy), n1)
  const z0 = Math.min(Math.floor(fz), n1)
  const x1 = Math.min(x0 + 1, n1)
  const y1 = Math.min(y0 + 1, n1)
  const z1 = Math.min(z0 + 1, n1)
  const tx = fx - x0
  const ty = fy - y0
  const tz = fz - z0

  const idx = (x, y, z) => ((z * size + y) * size + x) * 4
  const c000 = idx(x0, y0, z0), c100 = idx(x1, y0, z0)
  const c010 = idx(x0, y1, z0), c110 = idx(x1, y1, z0)
  const c001 = idx(x0, y0, z1), c101 = idx(x1, y0, z1)
  const c011 = idx(x0, y1, z1), c111 = idx(x1, y1, z1)

  const out = [0, 0, 0]
  for (let ch = 0; ch < 3; ch++) {
    const c00 = lerp(data[c000 + ch], data[c100 + ch], tx)
    const c10 = lerp(data[c010 + ch], data[c110 + ch], tx)
    const c01 = lerp(data[c001 + ch], data[c101 + ch], tx)
    const c11 = lerp(data[c011 + ch], data[c111 + ch], tx)
    out[ch] = lerp(lerp(c00, c10, ty), lerp(c01, c11, ty), tz)
  }
  return out
}
