// Relic Multi-Scale Neural Layering — razor-thin WebGPU shim over Blood `web/relic-core.wasm`.
const _W = await (globalThis.__relicCore ??= fetch(new URL('./relic-core.wasm', import.meta.url))
  .then(r => r.arrayBuffer()).then(b => WebAssembly.instantiate(b)).then(({ instance: { exports: e } }) => (e.__wasm_call_ctors?.(), e)))
const _S64 = _W.blood_alloc(128, 16) >>> 0 // 16 f64 scratch
const _S32 = _W.blood_alloc(64, 16) >>> 0  // 16 f32 scratch

export const MULTISCALE_UNIFORM_BYTES = 64
export const MULTISCALE_UNIFORM_FLOATS = 16
export const DEFAULT_REBASE_THRESHOLD_M = 64
export const CANONICAL_TRANSITIONS = Object.freeze([-0.5, 0.5, 2.5, 3.5])
export const CANONICAL_BANDS = Object.freeze([
  Object.freeze({ name: 'micro', minM: 1e-3, maxM: 1 }),
  Object.freeze({ name: 'meso', minM: 1, maxM: 1e3 }),
  Object.freeze({ name: 'regional', minM: 1e3, maxM: 1.5e5 }),
])

export function splitFloat64(v) {
  _W.split_f64(v, _S32, 2)
  const o = new Float32Array(_W.memory.buffer, _S32, 2)
  return [o[0], o[1]]
}

export function quinticSmoothstep(edge0, edge1, x) { return _W.quintic_smoothstep(edge0, edge1, x) }
export function msFootprintGateFromSize(footprintM, featureFreq) { return _W.ms_footprint_gate(footprintM, featureFreq) }
export function msFootprintRoughness(baseRough, normalVar, footprintM, featureFreq) {
  return _W.ms_footprint_roughness(baseRough, normalVar, footprintM, featureFreq)
}

export class FloatingOrigin {
  constructor({ threshold = DEFAULT_REBASE_THRESHOLD_M, origin = [0, 0, 0], camera = [0, 0, 0] } = {}) {
    if (!Number.isFinite(threshold) || threshold <= 0) throw new RangeError('FloatingOrigin threshold must be a positive finite number')
    this.threshold = threshold
    this._origin = new Float64Array([origin[0] || 0, origin[1] || 0, origin[2] || 0])
    this._camera = new Float64Array([camera[0] || 0, camera[1] || 0, camera[2] || 0])
    this._originHi = new Float32Array(3)
    this._originLo = new Float32Array(3)
    this._localPos = new Float32Array(3)
    this._rebaseCount = 0
    this._sync()
  }

  get origin() { return this._origin }
  get camera() { return this._camera }
  get originHi() { return this._originHi }
  get originLo() { return this._originLo }
  get localPos() { return this._localPos }
  get rebaseCount() { return this._rebaseCount }

  _copyOut9() {
    const o = new Float32Array(_W.memory.buffer, _S32, 9)
    this._originHi.set(o.subarray(0, 3))
    this._originLo.set(o.subarray(3, 6))
    this._localPos.set(o.subarray(6, 9))
  }

  _sync() {
    _W.origin_sync(this._origin[0], this._origin[1], this._origin[2], this._camera[0], this._camera[1], this._camera[2], _S32, 9)
    this._copyOut9()
  }

  rebase(x = this._camera[0], y = this._camera[1], z = this._camera[2]) {
    this._origin[0] = x; this._origin[1] = y; this._origin[2] = z
    this._rebaseCount += 1
    this._sync()
    return this.snapshot()
  }

  update(x, y, z) {
    this._camera[0] = x; this._camera[1] = y; this._camera[2] = z
    const st = new Float64Array(_W.memory.buffer, _S64, 6)
    st.set(this._origin, 0); st.set(this._camera, 3)
    const rebased = _W.origin_update(_S64, 6, this.threshold, _S32, 9) !== 0
    if (rebased) {
      this._origin.set(new Float64Array(_W.memory.buffer, _S64, 3))
      this._rebaseCount += 1
    }
    this._copyOut9()
    return {
      rebased, rebaseCount: this._rebaseCount, origin: this._origin,
      originHi: this._originHi, originLo: this._originLo, localPos: this._localPos, worldPos: this._camera,
    }
  }

  worldToLocal(x, y, z, out = new Float32Array(3)) {
    _W.origin_world_to_local(this._origin[0], this._origin[1], this._origin[2], x, y, z, _S32, 3)
    out.set(new Float32Array(_W.memory.buffer, _S32, 3))
    return out
  }

  localToWorld(lx, ly, lz, out = new Float64Array(3)) {
    _W.origin_local_to_world(this._origin[0], this._origin[1], this._origin[2], lx, ly, lz, _S64, 3)
    out.set(new Float64Array(_W.memory.buffer, _S64, 3))
    return out
  }

  splitWorld(x, y, z) {
    const hi = new Float32Array(3), lo = new Float32Array(3)
    const [hx, lx] = splitFloat64(x), [hy, ly] = splitFloat64(y), [hz, lz] = splitFloat64(z)
    hi[0] = hx; hi[1] = hy; hi[2] = hz; lo[0] = lx; lo[1] = ly; lo[2] = lz
    return { hi, lo }
  }

  snapshot() {
    return {
      rebased: false, rebaseCount: this._rebaseCount, origin: this._origin,
      originHi: this._originHi, originLo: this._originLo, localPos: this._localPos, worldPos: this._camera,
    }
  }
}

const _DOM_NAMES = ['micro', 'meso', 'regional']

export function computeScaleBands(altitudeM, distanceM = altitudeM, config = {}) {
  if (Array.isArray(config.bands) && config.bands.length >= 2) {
    const n = config.bands.length
    const pMax = _W.blood_alloc(n * 8, 16) >>> 0
    const pTr = _W.blood_alloc((n - 1) * 8, 16) >>> 0
    const pOut = _W.blood_alloc(n * 8, 16) >>> 0
    try {
      const mV = new Float64Array(_W.memory.buffer, pMax, n)
      const tV = new Float64Array(_W.memory.buffer, pTr, n - 1)
      for (let i = 0; i < n; i++) mV[i] = config.bands[i].maxM
      for (let i = 0; i < n - 1; i++) tV[i] = config.bands[i].transitionDecades ?? 1.0
      const dom = _W.compute_scale_bands_n(altitudeM, distanceM, pMax, n, pTr, n - 1, pOut, n, _S64, 2)
      const weights = Array.from(new Float64Array(_W.memory.buffer, pOut, n))
      const meta = new Float64Array(_W.memory.buffer, _S64, 2)
      return {
        micro: weights[0] ?? 0, meso: weights[1] ?? 0, regional: weights[2] ?? 0,
        weights, scaleM: meta[0], log10Scale: meta[1],
        dominant: config.bands[dom].name ?? `band_${dom}`, transitions: null,
      }
    } finally {
      _W.blood_free(pOut, n * 8); _W.blood_free(pTr, (n - 1) * 8); _W.blood_free(pMax, n * 8)
    }
  }
  const tr = config.transitions ?? CANONICAL_TRANSITIONS
  const dom = _W.compute_scale_bands_3(altitudeM, distanceM, tr[0], tr[1], tr[2], tr[3], _S64, 5)
  const o = new Float64Array(_W.memory.buffer, _S64, 5)
  return {
    micro: o[0], meso: o[1], regional: o[2], weights: [o[0], o[1], o[2]],
    scaleM: o[3], log10Scale: o[4], dominant: _DOM_NAMES[dom], transitions: [tr[0], tr[1], tr[2], tr[3]],
  }
}

export function packMultiscaleUniforms(outF32 = new Float32Array(MULTISCALE_UNIFORM_FLOATS), offset = 0, state = {}) {
  const originObj = state.origin instanceof FloatingOrigin ? state.origin : null
  const hi = originObj ? originObj.originHi : (state.originHi ?? [0, 0, 0])
  const lo = originObj ? originObj.originLo : (state.originLo ?? [0, 0, 0])
  const rebaseCount = originObj ? originObj.rebaseCount : (state.rebaseCount ?? 0)
  const thresholdM = originObj ? originObj.threshold : (state.thresholdM ?? DEFAULT_REBASE_THRESHOLD_M)
  const altitudeM = state.altitudeM ?? (originObj ? Math.abs(originObj.camera[1]) : 0)
  const distanceM = state.distanceM ?? altitudeM
  const bands = state.bands ?? computeScaleBands(altitudeM, distanceM, state.config)

  _W.pack_multiscale_uniforms(
    _S32, 16, hi[0] || 0, hi[1] || 0, hi[2] || 0, rebaseCount,
    lo[0] || 0, lo[1] || 0, lo[2] || 0, altitudeM,
    bands.micro, bands.meso, bands.regional, bands.log10Scale,
    distanceM, bands.scaleM, thresholdM, state.aux ?? 0,
  )
  outF32.set(new Float32Array(_W.memory.buffer, _S32, 16), offset)
  return outF32
}

export function decodeRelicInt8(bytes, zeroPoint = 128, scale = 1 / 160) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const inPtr = _W.blood_alloc(Math.max(1, src.length), 16) >>> 0
  const outPtr = _W.blood_alloc(Math.max(4, src.length * 4), 16) >>> 0
  try {
    new Uint8Array(_W.memory.buffer, inPtr, src.length).set(src)
    _W.decode_int8_scaled(inPtr, src.length, zeroPoint, scale, outPtr, src.length)
    return new Float32Array(_W.memory.buffer.slice(outPtr, outPtr + src.length * 4))
  } finally {
    _W.blood_free(outPtr, Math.max(4, src.length * 4)); _W.blood_free(inPtr, Math.max(1, src.length))
  }
}

function normalizeLayerEntries(layers) {
  if (Array.isArray(layers)) {
    return layers.map((e, i) => typeof e === 'string' ? { band: _DOM_NAMES[i] ?? `band_${i}`, url: e } : e)
  }
  if (layers && typeof layers === 'object') {
    return Object.entries(layers).filter(([, s]) => s != null).map(([band, s]) =>
      typeof s === 'string' ? { band, url: s } : (s instanceof Uint8Array || s instanceof ArrayBuffer) ? { band, bytes: s } : { band, ...s })
  }
  throw new TypeError('loadMultiscaleStack expects an array or { micro, meso, regional } map')
}

async function resolveLayerBytes(entry) {
  if (entry.bytes) return entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes)
  if (!entry.url) throw new Error(`Layer "${entry.band}" must specify either url or bytes`)
  const res = await fetch(entry.url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`Failed to fetch multiscale layer "${entry.band}" (${entry.url}): ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}

export async function loadMultiscaleStack(device, layers, options = {}) {
  if (!device || typeof device.createBuffer !== 'function') throw new TypeError('loadMultiscaleStack requires a valid WebGPU GPUDevice')
  const entries = normalizeLayerEntries(layers)
  if (entries.length < 1 || entries.length > 8) throw new RangeError('loadMultiscaleStack expects between 1 and 8 layers (typically 2-3)')

  const decode = options.decode ?? true
  const alignment = Math.max(16, options.alignment ?? device.limits?.minStorageBufferOffsetAlignment ?? 256)
  const usage = options.usage ?? (GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST)
  const rawList = await Promise.all(entries.map(resolveLayerBytes))

  let cursor = 0
  const layerMeta = {}, offsets = {}, vec4Offsets = {}, order = []
  for (let i = 0; i < entries.length; i++) {
    const raw = rawList[i], band = entries[i].band
    const byteLength = decode ? raw.byteLength * 4 : raw.byteLength
    const alignedBytes = Math.max(16, Math.ceil(byteLength / alignment) * alignment)
    layerMeta[band] = { band, byteOffset: cursor, byteLength, alignedBytes, vec4Offset: cursor / 16, floatCount: raw.byteLength, rawBytes: raw.byteLength }
    offsets[band] = cursor; vec4Offsets[band] = cursor / 16; order.push(band)
    cursor += alignedBytes
  }

  const totalBytes = Math.max(16, cursor)
  const buffer = device.createBuffer({ label: options.label ?? 'relic-multiscale-stack', size: totalBytes, usage })
  const stagePtr = _W.blood_alloc(totalBytes, 16) >>> 0
  try {
    new Uint8Array(_W.memory.buffer, stagePtr, totalBytes).fill(0)
    for (let i = 0; i < entries.length; i++) {
      const raw = rawList[i], off = offsets[entries[i].band]
      if (decode) {
        const inPtr = _W.blood_alloc(Math.max(1, raw.byteLength), 16) >>> 0
        try {
          new Uint8Array(_W.memory.buffer, inPtr, raw.byteLength).set(raw)
          _W.decode_int8_scaled(inPtr, raw.byteLength, entries[i].zeroPoint ?? 128, entries[i].scale ?? (1 / 160), stagePtr + off, raw.byteLength)
        } finally { _W.blood_free(inPtr, Math.max(1, raw.byteLength)) }
      } else {
        new Uint8Array(_W.memory.buffer, stagePtr + off, raw.byteLength).set(raw)
      }
    }
    device.queue.writeBuffer(buffer, 0, _W.memory.buffer, stagePtr, totalBytes)
  } finally {
    _W.blood_free(stagePtr, totalBytes)
  }

  return { buffer, totalBytes, decoded: decode, alignment, layers: layerMeta, offsets, vec4Offsets, order, destroy() { buffer.destroy() } }
}
