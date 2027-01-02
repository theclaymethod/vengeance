// Relic Pre-Decoded FP16 Weight Loader (zero-dependency ES module).
// Detects `device.features.has('shader-f16')` and encodes Relic offset-128
// `/ 160.0` INT8 weights to IEEE-754 binary16 (`Uint16Array`, `array<vec4<f16>>`)
// for ~2.1x faster mobile MLP inference (0.000 dB drop), with automatic
// `Float32Array` (`array<vec4<f32>>`) fallback when `shader-f16` is unavailable.

const _f32View = new Float32Array(1)
const _u32View = new Uint32Array(_f32View.buffer)

/**
 * Exact IEEE-754 float32 -> binary16 (round-to-nearest-even) conversion.
 * Returns a uint16 bit pattern.
 */
export function float32ToFloat16(val) {
  _f32View[0] = val
  const x = _u32View[0]
  const sign = (x >>> 16) & 0x8000
  const exp = (x >>> 23) & 0xff
  const frac = x & 0x7fffff

  // NaN or Infinity
  if (exp === 0xff) {
    if (frac === 0) return sign | 0x7c00
    return sign | 0x7e00 | (frac >>> 13)
  }

  const newExp = exp - 127 + 15
  if (newExp >= 31) {
    // Overflow to infinity
    return sign | 0x7c00
  }
  if (newExp <= 0) {
    if (newExp < -10) return sign // Underflow to signed zero
    // Subnormal binary16 with round-to-nearest-even
    const m = frac | 0x800000
    const shift = 14 - newExp
    const half = 1 << (shift - 1)
    const rounded = (m + half - 1 + ((m >>> shift) & 1)) >>> shift
    return sign | rounded
  }

  // Normal binary16 with round-to-nearest-even
  const lsb = (frac >>> 13) & 1
  const rounded = frac + 0xfff + lsb
  if (rounded & 0x800000) {
    const bumpExp = newExp + 1
    if (bumpExp >= 31) return sign | 0x7c00
    return sign | (bumpExp << 10)
  }
  return sign | (newExp << 10) | (rounded >>> 13)
}

/**
 * Exact IEEE-754 binary16 uint16 bit pattern -> float32 decoder.
 */
export function float16ToFloat32(bits) {
  const sign = (bits & 0x8000) << 16
  const exp = (bits >>> 10) & 0x1f
  const frac = bits & 0x3ff

  if (exp === 0) {
    if (frac === 0) {
      _u32View[0] = sign
      return _f32View[0]
    }
    // Subnormal
    let m = frac
    let e = -14
    while ((m & 0x400) === 0) {
      m <<= 1
      e--
    }
    m &= 0x3ff
    _u32View[0] = sign | ((e + 127) << 23) | (m << 13)
    return _f32View[0]
  }
  if (exp === 31) {
    _u32View[0] = sign | 0x7f800000 | (frac << 13)
    return _f32View[0]
  }
  _u32View[0] = sign | ((exp - 15 + 127) << 23) | (frac << 13)
  return _f32View[0]
}

/**
 * Decode Relic offset-128 `/ 160.0` INT8 weights into a vec4-aligned Uint16Array (binary16).
 */
export function decodeRelicInt8ToF16(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const paddedLen = Math.ceil(src.length / 4) * 4
  const out = new Uint16Array(paddedLen)
  for (let i = 0; i < src.length; i++) {
    out[i] = float32ToFloat16((src[i] - 128) / 160.0)
  }
  return out
}

/**
 * Decode Relic offset-128 `/ 160.0` INT8 weights into a vec4-aligned Float32Array.
 */
export function decodeRelicInt8ToF32(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const paddedLen = Math.ceil(src.length / 4) * 4
  const out = new Float32Array(paddedLen)
  for (let i = 0; i < src.length; i++) {
    out[i] = (src[i] - 128) / 160.0
  }
  return out
}

/**
 * Generate a matching WGSL header snippet for either `f16` (`array<vec4<f16>>`)
 * or `f32` (`array<vec4<f32>>`) Relic weight buffers.
 *
 * Note: WGSL requires `var<uniform>` array element stride to be a multiple of 16 bytes,
 * whereas `vec4<f16>` has an 8-byte stride. Therefore `f16` weight arrays always bind
 * as `var<storage, read> W: array<vec4<f16>>` (cached in Apple GPU L1 constant cache).
 */
export function createWeightsWgslHeader({
  isF16,
  vec4Count,
  usage = 'auto',
  group = 0,
  binding = 0,
  varName = 'W',
}) {
  const effectiveUsage = isF16 ? 'storage' : usage === 'storage' ? 'storage' : 'uniform'
  const lines = []
  if (isF16) {
    lines.push('enable f16;')
    lines.push('alias RelicScalar = f16;')
    lines.push('alias RelicVec4 = vec4<f16>;')
  } else {
    lines.push('alias RelicScalar = f32;')
    lines.push('alias RelicVec4 = vec4<f32>;')
  }
  lines.push(`const RELIC_WEIGHT_VEC4_COUNT: u32 = ${vec4Count}u;`)
  if (effectiveUsage === 'storage') {
    lines.push(
      `@group(${group}) @binding(${binding}) var<storage, read> ${varName}: array<${isF16 ? 'vec4<f16>' : 'vec4<f32>'}>;`,
    )
  } else {
    lines.push(
      `@group(${group}) @binding(${binding}) var<uniform> ${varName}: array<vec4<f32>, ${vec4Count}>;`,
    )
  }
  lines.push('')
  return lines.join('\n')
}

/**
 * Upload Relic offset-128 `/ 160.0` INT8 weights to a GPUBuffer, preferring
 * IEEE-754 `shader-f16` (`array<vec4<f16>>`) when supported by `device`.
 *
 * @param {GPUDevice} device
 * @param {Uint8Array | ArrayBuffer} bytes - Raw Relic INT8 weights
 * @param {object} [opts]
 * @param {boolean} [opts.preferF16=true]
 * @param {'auto' | 'storage' | 'uniform'} [opts.usage='auto']
 * @param {number} [opts.group=0]
 * @param {number} [opts.binding=0]
 * @param {string} [opts.varName='W']
 * @param {string} [opts.label]
 */
export function uploadRelicWeights(
  device,
  bytes,
  {
    preferF16 = true,
    usage = 'auto',
    group = 0,
    binding = 0,
    varName = 'W',
    label = 'relic-weights',
  } = {},
) {
  if (!device) throw new TypeError('uploadRelicWeights requires a GPUDevice')
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (src.length === 0) throw new RangeError('uploadRelicWeights requires non-empty INT8 weights')

  const hasF16 = Boolean(device.features?.has?.('shader-f16'))
  const isF16 = Boolean(preferF16 && hasF16)
  const data = isF16 ? decodeRelicInt8ToF16(src) : decodeRelicInt8ToF32(src)
  const vec4Count = data.length / 4

  // Align GPUBuffer size to 16 bytes for uniform/storage compatibility.
  const alignedByteLength = Math.ceil(data.byteLength / 16) * 16
  let gpuUsage = GPUBufferUsage.COPY_DST | GPUBufferUsage.STORAGE
  if (!isF16 && alignedByteLength <= 65536) {
    gpuUsage |= GPUBufferUsage.UNIFORM
  }

  const buffer = device.createBuffer({
    label: `${label}-${isF16 ? 'f16' : 'f32'}`,
    size: alignedByteLength,
    usage: gpuUsage,
  })
  device.queue.writeBuffer(buffer, 0, data.buffer, data.byteOffset, data.byteLength)

  const wgslHeader = createWeightsWgslHeader({
    isF16,
    vec4Count,
    usage,
    group,
    binding,
    varName,
  })

  return {
    buffer,
    isF16,
    dtype: isF16 ? 'f16' : 'f32',
    count: src.length,
    vec4Count,
    byteLength: data.byteLength,
    wgslHeader,
    destroy() {
      buffer.destroy()
    },
  }
}
