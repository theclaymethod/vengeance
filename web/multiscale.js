// Relic Multi-Scale Neural Layering core (zero-dependency ES module).
// Bridges 8 orders of magnitude (1 mm -> 100+ km) with Float64->Float32
// split floating origin, C2 logarithmic octave band weights, 64-byte GPU
// uniform packing, and concatenated INT8 neural weight stack loading.

export const MULTISCALE_UNIFORM_BYTES = 64
export const MULTISCALE_UNIFORM_FLOATS = 16
export const DEFAULT_REBASE_THRESHOLD_M = 64

// Canonical log10(meters) quintic transition windows:
//   micro    : 1e-3 m .. 1 m       (transitions out over [-0.5, +0.5], i.e. 0.316 m .. 3.16 m)
//   meso     : 1 m    .. 1e3 m     (transitions out over [ 2.5,  3.5], i.e. 316 m   .. 3.16 km)
//   regional : 1e3 m  .. 1.5e5 m+
export const CANONICAL_TRANSITIONS = Object.freeze([-0.5, 0.5, 2.5, 3.5])

export const CANONICAL_BANDS = Object.freeze([
  Object.freeze({ name: 'micro', minM: 1e-3, maxM: 1 }),
  Object.freeze({ name: 'meso', minM: 1, maxM: 1e3 }),
  Object.freeze({ name: 'regional', minM: 1e3, maxM: 1.5e5 }),
])

/**
 * Split a Float64 scalar into an exact hi + lo Float32 pair (48-bit mantissa).
 * Matches WGSL `msWorldToLocal` compensated subtraction.
 */
export function splitFloat64(v) {
  const hi = Math.fround(v)
  const lo = Math.fround(v - hi)
  return [hi, lo]
}

/**
 * C2-continuous quintic smoothstep on [edge0, edge1].
 * First and second derivatives vanish at both endpoints.
 */
export function quinticSmoothstep(edge0, edge1, x) {
  const span = Math.max(edge1 - edge0, 1e-6)
  const t = Math.min(1, Math.max(0, (x - edge0) / span))
  return t * t * t * (t * (t * 6 - 15) + 10)
}

/**
 * Cubic smoothstep on [edge0, edge1], matching WGSL `smoothstep(edge0, edge1, x)`.
 */
function cubicSmoothstep(edge0, edge1, x) {
  const span = Math.max(edge1 - edge0, 1e-6)
  const t = Math.min(1, Math.max(0, (x - edge0) / span))
  return t * t * (3 - 2 * t)
}

/**
 * Nyquist footprint anti-aliasing gate matching WGSL `msFootprintGateFromSize`.
 * Returns 1 when features are well-resolved and fades smoothly to 0 as
 * `footprintM * featureFreq` crosses `[0.35, 1.2]`.
 */
export function msFootprintGateFromSize(footprintM, featureFreq) {
  const fp = Math.max(Number.isFinite(footprintM) ? footprintM : 0, 0)
  const fq = Math.max(Number.isFinite(featureFreq) ? featureFreq : 0, 0)
  return 1 - cubicSmoothstep(0.35, 1.2, fp * fq)
}

/**
 * LEADR / Toksvig footprint-to-roughness conversion matching WGSL
 * `msFootprintRoughness(base_rough, normal_var, footprint_m, feature_freq)`.
 * Folds sub-pixel normal variance into effective GGX roughness:
 *   r_eff = sqrt(clamp(r^2 + var * (1 - gate), 0, 1))
 */
export function msFootprintRoughness(baseRough, normalVar, footprintM, featureFreq) {
  const gate = msFootprintGateFromSize(footprintM, featureFreq)
  const r = Math.min(1, Math.max(0, Number.isFinite(baseRough) ? baseRough : 0))
  const v = Math.max(Number.isFinite(normalVar) ? normalVar : 0, 0)
  return Math.sqrt(Math.min(1, Math.max(0, r * r + v * (1 - gate))))
}

/**
 * Camera-relative floating origin in Float64 world meters.
 * Rebases whenever camera displacement exceeds `threshold` meters so local
 * GPU coordinates stay bounded in [-threshold, +threshold] even at 100+ km.
 */
export class FloatingOrigin {
  constructor({ threshold = DEFAULT_REBASE_THRESHOLD_M, origin = [0, 0, 0], camera = [0, 0, 0] } = {}) {
    if (!Number.isFinite(threshold) || threshold <= 0) {
      throw new RangeError('FloatingOrigin threshold must be a positive finite number')
    }
    this.threshold = threshold
    this._origin = new Float64Array([origin[0] || 0, origin[1] || 0, origin[2] || 0])
    this._camera = new Float64Array([camera[0] || 0, camera[1] || 0, camera[2] || 0])
    this._originHi = new Float32Array(3)
    this._originLo = new Float32Array(3)
    this._localPos = new Float32Array(3)
    this._rebaseCount = 0
    this._syncOriginSplit()
    this._syncLocalPos()
  }

  get origin() { return this._origin }
  get camera() { return this._camera }
  get originHi() { return this._originHi }
  get originLo() { return this._originLo }
  get localPos() { return this._localPos }
  get rebaseCount() { return this._rebaseCount }

  _syncOriginSplit() {
    for (let i = 0; i < 3; i++) {
      const hi = Math.fround(this._origin[i])
      this._originHi[i] = hi
      this._originLo[i] = Math.fround(this._origin[i] - hi)
    }
  }

  _syncLocalPos() {
    this._localPos[0] = Math.fround(this._camera[0] - this._origin[0])
    this._localPos[1] = Math.fround(this._camera[1] - this._origin[1])
    this._localPos[2] = Math.fround(this._camera[2] - this._origin[2])
  }

  /**
   * Explicitly rebase the floating origin to (x, y, z) (defaults to current camera).
   */
  rebase(x = this._camera[0], y = this._camera[1], z = this._camera[2]) {
    this._origin[0] = x
    this._origin[1] = y
    this._origin[2] = z
    this._rebaseCount += 1
    this._syncOriginSplit()
    this._syncLocalPos()
    return this.snapshot()
  }

  /**
   * Update camera Float64 world position in meters. Automatically rebases when
   * Euclidean displacement from `origin` exceeds `threshold`.
   */
  update(x, y, z) {
    this._camera[0] = x
    this._camera[1] = y
    this._camera[2] = z
    const dx = x - this._origin[0]
    const dy = y - this._origin[1]
    const dz = z - this._origin[2]
    const dist = Math.hypot(dx, dy, dz)
    let rebased = false
    if (dist > this.threshold) {
      this._origin[0] = x
      this._origin[1] = y
      this._origin[2] = z
      this._rebaseCount += 1
      this._syncOriginSplit()
      rebased = true
    }
    this._syncLocalPos()
    return {
      rebased,
      rebaseCount: this._rebaseCount,
      origin: this._origin,
      originHi: this._originHi,
      originLo: this._originLo,
      localPos: this._localPos,
      worldPos: this._camera,
    }
  }

  /**
   * Convert a Float64 world coordinate (m) into origin-relative Float32 coordinates.
   */
  worldToLocal(x, y, z, out = new Float32Array(3)) {
    out[0] = Math.fround(x - this._origin[0])
    out[1] = Math.fround(y - this._origin[1])
    out[2] = Math.fround(z - this._origin[2])
    return out
  }

  /**
   * Convert origin-relative local coordinates back to Float64 world meters.
   */
  localToWorld(lx, ly, lz, out = new Float64Array(3)) {
    out[0] = this._origin[0] + lx
    out[1] = this._origin[1] + ly
    out[2] = this._origin[2] + lz
    return out
  }

  /**
   * Split any Float64 world position into (hi, lo) Float32 pairs for GPU upload
   * to `msWorldToLocal(world_hi, world_lo, ms)`.
   */
  splitWorld(x, y, z) {
    const hi = new Float32Array(3)
    const lo = new Float32Array(3)
    const vals = [x, y, z]
    for (let i = 0; i < 3; i++) {
      const h = Math.fround(vals[i])
      hi[i] = h
      lo[i] = Math.fround(vals[i] - h)
    }
    return { hi, lo }
  }

  snapshot() {
    return {
      rebased: false,
      rebaseCount: this._rebaseCount,
      origin: this._origin,
      originHi: this._originHi,
      originLo: this._originLo,
      localPos: this._localPos,
      worldPos: this._camera,
    }
  }
}

/**
 * Logarithmic scale-octave band solver.
 * Computes normalized C2-continuous (quintic smoothstep in log10(scale))
 * partition-of-unity blend weights across the 3 canonical regimes
 * (micro, meso, regional) or custom octave bands.
 *
 * Parity note: uses `log2(scale) * LOG10_2` to match WGSL `msBandWeights`.
 */
const LOG10_2 = 0.3010299956639812

export function computeScaleBands(altitudeM, distanceM = altitudeM, config = {}) {
  const alt = Math.abs(Number.isFinite(altitudeM) ? altitudeM : 0)
  const dist = Math.abs(Number.isFinite(distanceM) ? distanceM : alt)
  const scaleM = Math.max(Math.max(alt, dist), 1e-6)
  const log10Scale = Math.log2(scaleM) * LOG10_2

  // Custom N-band mode when `config.bands` is supplied (array of { name, maxM, transitionDecades? }).
  if (Array.isArray(config.bands) && config.bands.length >= 2) {
    const n = config.bands.length
    const ts = new Array(n - 1)
    for (let i = 0; i < n - 1; i++) {
      const b = config.bands[i]
      const center = Math.log10(Math.max(b.maxM, 1e-6))
      const halfSpan = (b.transitionDecades ?? 1.0) * 0.5
      ts[i] = quinticSmoothstep(center - halfSpan, center + halfSpan, log10Scale)
    }
    const weights = new Array(n)
    let prefix = 1
    for (let i = 0; i < n - 1; i++) {
      weights[i] = prefix * (1 - ts[i])
      prefix *= ts[i]
    }
    weights[n - 1] = prefix
    let dominantIdx = 0
    for (let i = 1; i < n; i++) {
      if (weights[i] > weights[dominantIdx]) dominantIdx = i
    }
    return {
      micro: weights[0] ?? 0,
      meso: weights[1] ?? 0,
      regional: weights[2] ?? 0,
      weights,
      scaleM,
      log10Scale,
      dominant: config.bands[dominantIdx].name ?? `band_${dominantIdx}`,
      transitions: null,
    }
  }

  const tr = config.transitions ?? CANONICAL_TRANSITIONS
  const t1 = quinticSmoothstep(tr[0], tr[1], log10Scale)
  const t2 = quinticSmoothstep(tr[2], tr[3], log10Scale)
  const micro = 1 - t1
  const meso = t1 * (1 - t2)
  const regional = t1 * t2
  const dominant = micro >= meso && micro >= regional
    ? 'micro'
    : (meso >= regional ? 'meso' : 'regional')

  return {
    micro,
    meso,
    regional,
    weights: [micro, meso, regional],
    scaleM,
    log10Scale,
    dominant,
    transitions: [tr[0], tr[1], tr[2], tr[3]],
  }
}

/**
 * Pack a 64-byte (4 x vec4f) MultiscaleUniforms block into `outF32` at float
 * index `offset`. Matches `struct MultiscaleUniforms` in `web/multiscale.wgsl`:
 *
 *   [0..3]   origin_hi    : (ox_hi, oy_hi, oz_hi, rebase_count)
 *   [4..7]   origin_lo    : (ox_lo, oy_lo, oz_lo, altitude_m)
 *   [8..11]  band_weights : (w_micro, w_meso, w_regional, log10_scale)
 *   [12..15] scale_params : (distance_m, scale_m, threshold_m, aux)
 */
export function packMultiscaleUniforms(outF32 = new Float32Array(MULTISCALE_UNIFORM_FLOATS), offset = 0, state = {}) {
  const originObj = state.origin instanceof FloatingOrigin ? state.origin : null
  const hi = originObj ? originObj.originHi : (state.originHi ?? [0, 0, 0])
  const lo = originObj ? originObj.originLo : (state.originLo ?? [0, 0, 0])
  const rebaseCount = originObj ? originObj.rebaseCount : (state.rebaseCount ?? 0)
  const thresholdM = originObj ? originObj.threshold : (state.thresholdM ?? DEFAULT_REBASE_THRESHOLD_M)

  const altitudeM = state.altitudeM ?? (originObj ? Math.abs(originObj.camera[1]) : 0)
  const distanceM = state.distanceM ?? altitudeM
  const bands = state.bands ?? computeScaleBands(altitudeM, distanceM, state.config)

  // vec4f 0: origin_hi
  outF32[offset + 0] = hi[0] || 0
  outF32[offset + 1] = hi[1] || 0
  outF32[offset + 2] = hi[2] || 0
  outF32[offset + 3] = rebaseCount

  // vec4f 1: origin_lo
  outF32[offset + 4] = lo[0] || 0
  outF32[offset + 5] = lo[1] || 0
  outF32[offset + 6] = lo[2] || 0
  outF32[offset + 7] = altitudeM

  // vec4f 2: band_weights
  outF32[offset + 8] = bands.micro
  outF32[offset + 9] = bands.meso
  outF32[offset + 10] = bands.regional
  outF32[offset + 11] = bands.log10Scale

  // vec4f 3: scale_params
  outF32[offset + 12] = distanceM
  outF32[offset + 13] = bands.scaleM
  outF32[offset + 14] = thresholdM
  outF32[offset + 15] = state.aux ?? 0

  return outF32
}

/**
 * Decode Relic offset-INT8 weights `(byte - 128) / 160` into a Float32Array.
 */
export function decodeRelicInt8(bytes, zeroPoint = 128, scale = 1 / 160) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const out = new Float32Array(src.length)
  for (let i = 0; i < src.length; i++) {
    out[i] = (src[i] - zeroPoint) * scale
  }
  return out
}

function alignUp(n, align) {
  return Math.ceil(n / align) * align
}

function normalizeLayerEntries(layers) {
  if (Array.isArray(layers)) {
    return layers.map((entry, idx) => {
      if (typeof entry === 'string') {
        const names = ['micro', 'meso', 'regional']
        return { band: names[idx] ?? `band_${idx}`, url: entry }
      }
      return entry
    })
  }
  if (layers && typeof layers === 'object') {
    const entries = []
    for (const [band, spec] of Object.entries(layers)) {
      if (spec == null) continue
      if (typeof spec === 'string') entries.push({ band, url: spec })
      else if (spec instanceof Uint8Array || spec instanceof ArrayBuffer) entries.push({ band, bytes: spec })
      else entries.push({ band, ...spec })
    }
    return entries
  }
  throw new TypeError('loadMultiscaleStack expects an array or { micro, meso, regional } map')
}

async function resolveLayerBytes(entry) {
  if (entry.bytes) {
    return entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes)
  }
  if (!entry.url) throw new Error(`Layer "${entry.band}" must specify either url or bytes`)
  const res = await fetch(entry.url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to fetch multiscale layer "${entry.band}" (${entry.url}): ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}

/**
 * Load 2-3 Relic `.int8.bin` residual fields (`micro`, `meso`, `regional`) into
 * a single concatenated `GPUBuffer` with aligned byte offsets for multi-band
 * WGSL binding.
 *
 * By default, decodes Relic offset-INT8 bytes via `(byte - 128) / 160` into
 * Float32 values and aligns each layer to `minStorageBufferOffsetAlignment`
 * (256 bytes) so callers can either bind the whole stack once and index via
 * `vec4Offsets[band]`, or bind sub-ranges directly via `offsets[band]`.
 */
export async function loadMultiscaleStack(device, layers, options = {}) {
  if (!device || typeof device.createBuffer !== 'function') {
    throw new TypeError('loadMultiscaleStack requires a valid WebGPU GPUDevice')
  }
  const entries = normalizeLayerEntries(layers)
  if (entries.length < 1 || entries.length > 8) {
    throw new RangeError('loadMultiscaleStack expects between 1 and 8 layers (typically 2-3)')
  }

  const decode = options.decode ?? true
  const minAlign = device.limits?.minStorageBufferOffsetAlignment ?? 256
  const alignment = Math.max(16, options.alignment ?? minAlign)
  const usage = options.usage ?? (GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)

  const rawList = await Promise.all(entries.map(resolveLayerBytes))
  const payloads = rawList.map((raw, i) => {
    const entry = entries[i]
    if (decode) {
      const f32 = decodeRelicInt8(raw, entry.zeroPoint ?? 128, entry.scale ?? (1 / 160))
      return {
        band: entry.band,
        rawBytes: raw.byteLength,
        floatCount: f32.length,
        data: new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength),
      }
    }
    return {
      band: entry.band,
      rawBytes: raw.byteLength,
      floatCount: raw.byteLength,
      data: raw,
    }
  })

  let cursor = 0
  const layerMeta = {}
  const offsets = {}
  const vec4Offsets = {}
  const order = []

  for (const p of payloads) {
    const alignedBytes = Math.max(16, alignUp(p.data.byteLength, alignment))
    layerMeta[p.band] = {
      band: p.band,
      byteOffset: cursor,
      byteLength: p.data.byteLength,
      alignedBytes,
      vec4Offset: cursor / 16,
      floatCount: p.floatCount,
      rawBytes: p.rawBytes,
    }
    offsets[p.band] = cursor
    vec4Offsets[p.band] = cursor / 16
    order.push(p.band)
    cursor += alignedBytes
  }

  const totalBytes = Math.max(16, cursor)
  const staged = new Uint8Array(totalBytes)
  for (const p of payloads) {
    staged.set(p.data, offsets[p.band])
  }

  const buffer = device.createBuffer({
    label: options.label ?? 'relic-multiscale-stack',
    size: totalBytes,
    usage,
  })
  device.queue.writeBuffer(buffer, 0, staged)

  return {
    buffer,
    totalBytes,
    decoded: decode,
    alignment,
    layers: layerMeta,
    offsets,
    vec4Offsets,
    order,
    destroy() { buffer.destroy() },
  }
}
