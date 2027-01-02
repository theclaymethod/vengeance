// Relic Homogeneous Data-Indexed MoE Expert Bank — razor-thin WebGPU shim over Blood `web/relic-core.wasm`.
const _W = await (globalThis.__relicCore ??= fetch(new URL('./relic-core.wasm', import.meta.url))
  .then(r => r.arrayBuffer()).then(b => WebAssembly.instantiate(b)).then(({ instance: { exports: e } }) => (e.__wasm_call_ctors?.(), e)))
const _S = _W.blood_alloc(64, 16) >>> 0 // scratch for layout u32[7] / eval f32[3]

export const BANK_SCHEMA = 'relic-bank-v1'
export const MIN_EXPERTS = 2
export const MAX_EXPERTS = 8
export const MAX_UNIFORM_FP32_BYTES = 27648

export const EXPERT_LAYOUTS = Object.freeze({
  840: Object.freeze({ expertBytes: 840, width: 20, groups: 5, strideVec4: 210, decodedBytesPerExpert: 3360, maxUniformK: 8 }),
  1104: Object.freeze({ expertBytes: 1104, width: 24, groups: 6, strideVec4: 276, decodedBytesPerExpert: 4416, maxUniformK: 6 }),
})

export function decodeInt8Bank(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const inPtr = _W.blood_alloc(Math.max(1, src.length), 16) >>> 0
  const outPtr = _W.blood_alloc(Math.max(4, src.length * 4), 16) >>> 0
  try {
    new Uint8Array(_W.memory.buffer, inPtr, src.length).set(src)
    _W.decode_int8_to_f32(inPtr, src.length, outPtr, src.length)
    return new Float32Array(_W.memory.buffer.slice(outPtr, outPtr + src.length * 4))
  } finally {
    _W.blood_free(outPtr, Math.max(4, src.length * 4))
    _W.blood_free(inPtr, Math.max(1, src.length))
  }
}

export function resolveBankLayout(byteLength, { expertBytes = null, k = null } = {}) {
  if (!Number.isInteger(byteLength) || byteLength <= 0) throw new RangeError(`Invalid expert bank byte length: ${byteLength}`)
  const rc = _W.resolve_bank_layout(byteLength, expertBytes ?? 0, k ?? 0, _S, 7)
  if (rc !== 0) {
    const msgs = {
      [-2]: `Unsupported expertBytes ${expertBytes}; expected 840 or 1104`,
      [-3]: `Bank size ${byteLength} B is not a multiple of ${expertBytes} B`,
      [-4]: `Expert count outside supported range [${MIN_EXPERTS}..${MAX_EXPERTS}]`,
      [-5]: `Manifest k=${k} does not match binary count`,
      [-6]: `Ambiguous bank byte length ${byteLength} B; pass opts.expertBytes or a sidecar manifest`,
    }
    throw new RangeError(msgs[rc] ?? `Bank size ${byteLength} B does not match K x 840 B or K x 1,104 B`)
  }
  const o = new Uint32Array(_W.memory.buffer, _S, 7)
  return { k: o[0], layout: EXPERT_LAYOUTS[o[1]] }
}

export function createBankWgslHeader({ k, expertBytes, usage = 'uniform', group = 0, binding = 0, varName = 'EXPERT_BANK' }) {
  const layout = EXPERT_LAYOUTS[expertBytes]
  if (!layout) throw new RangeError(`Unsupported expertBytes ${expertBytes}`)
  const totalVec4 = k * layout.strideVec4
  const decl = usage === 'storage'
    ? `@group(${group}) @binding(${binding}) var<storage, read> ${varName}: array<vec4f>;`
    : `@group(${group}) @binding(${binding}) var<uniform> ${varName}: array<vec4f, ${totalVec4}>;`
  return `const EXPERT_BANK_K: u32 = ${k}u;\nconst EXPERT_BANK_WIDTH: u32 = ${layout.width}u;\nconst EXPERT_BANK_STRIDE_VEC4: u32 = ${layout.strideVec4}u;\nconst EXPERT_BANK_TOTAL_VEC4: u32 = ${totalVec4}u;\n${decl}\n`
}

export async function loadExpertBank(device, source, opts = {}) {
  if (!device || typeof device.createBuffer !== 'function') throw new TypeError('loadExpertBank requires a valid WebGPU GPUDevice')
  let packedBytes, manifest = null
  if (source instanceof Uint8Array) packedBytes = source
  else if (source instanceof ArrayBuffer) packedBytes = new Uint8Array(source)
  else {
    const baseHref = typeof document !== 'undefined' ? document.baseURI : undefined
    const resolvedUrl = source instanceof URL ? source : new URL(String(source), baseHref)
    const res = await fetch(resolvedUrl, { cache: opts.cache ?? 'no-store' })
    if (!res.ok) throw new Error(`Failed to fetch expert bank ${resolvedUrl}: HTTP ${res.status}`)
    packedBytes = new Uint8Array(await res.arrayBuffer())
    if (opts.fetchManifest !== false) {
      const mUrl = opts.manifestUrl
        ? (opts.manifestUrl instanceof URL ? opts.manifestUrl : new URL(String(opts.manifestUrl), baseHref))
        : new URL(`${resolvedUrl.href}.json`)
      try {
        const mRes = await fetch(mUrl, { cache: opts.cache ?? 'no-store' })
        if (mRes.ok) { const p = await mRes.json(); if (p?.schema === BANK_SCHEMA) manifest = p }
      } catch {}
    }
  }

  const { k, layout } = resolveBankLayout(packedBytes.byteLength, {
    expertBytes: opts.expertBytes ?? manifest?.expert_bytes ?? null,
    k: opts.k ?? manifest?.k ?? null,
  })
  const decodedBytes = packedBytes.byteLength * 4
  const uniformFit = decodedBytes <= MAX_UNIFORM_FP32_BYTES
  const requestedUsage = opts.usage ?? (uniformFit ? 'uniform' : 'storage')
  if ((requestedUsage === 'uniform' || requestedUsage === 'both') && !uniformFit) {
    throw new RangeError(`Decoded FP32 bank (${decodedBytes} B) exceeds ${MAX_UNIFORM_FP32_BYTES} B uniform ceiling; pass { usage: 'storage' }`)
  }
  const usageMap = { uniform: GPUBufferUsage.UNIFORM, storage: GPUBufferUsage.STORAGE, both: GPUBufferUsage.UNIFORM | GPUBufferUsage.STORAGE }
  if (!usageMap[requestedUsage]) throw new RangeError(`Invalid usage "${requestedUsage}"; expected 'uniform', 'storage', or 'both'`)

  const buffer = device.createBuffer({
    label: opts.label ?? `relic-expert-bank-${k}x${layout.expertBytes}`,
    size: decodedBytes,
    usage: GPUBufferUsage.COPY_DST | usageMap[requestedUsage],
  })
  const inPtr = _W.blood_alloc(packedBytes.byteLength, 16) >>> 0
  const outPtr = _W.blood_alloc(decodedBytes, 16) >>> 0
  let weights
  try {
    new Uint8Array(_W.memory.buffer, inPtr, packedBytes.byteLength).set(packedBytes)
    _W.decode_int8_to_f32(inPtr, packedBytes.byteLength, outPtr, packedBytes.byteLength)
    device.queue.writeBuffer(buffer, 0, _W.memory.buffer, outPtr, decodedBytes)
    weights = new Float32Array(_W.memory.buffer.slice(outPtr, outPtr + decodedBytes))
  } finally {
    _W.blood_free(outPtr, decodedBytes)
    _W.blood_free(inPtr, packedBytes.byteLength)
  }

  const effectiveWgslUsage = requestedUsage === 'storage' ? 'storage' : 'uniform'
  return {
    buffer, weights, k, expertBytes: layout.expertBytes, width: layout.width, groups: layout.groups,
    strideVec4: layout.strideVec4, totalVec4: k * layout.strideVec4, packedBytes: packedBytes.byteLength,
    decodedBytes, uniformFit, usage: requestedUsage, frequency: opts.frequency ?? manifest?.frequency ?? 2,
    labels: opts.labels ?? manifest?.labels ?? Array.from({ length: k }, (_, i) => `expert_${i}`),
    manifest,
    wgslHeader(overrides = {}) { return createBankWgslHeader({ k, expertBytes: layout.expertBytes, usage: effectiveWgslUsage, ...overrides }) },
    destroy() { buffer.destroy() },
  }
}

function _withWeights(weightsF32, fn) {
  const wPtr = _W.blood_alloc(weightsF32.byteLength, 16) >>> 0
  try {
    new Float32Array(_W.memory.buffer, wPtr, weightsF32.length).set(weightsF32)
    if (!fn(wPtr, weightsF32.length)) throw new RangeError('Invalid expertBytes or out-of-range expId')
    const o = new Float32Array(_W.memory.buffer, _S, 3)
    return [o[0], o[1], o[2]]
  } finally {
    _W.blood_free(wPtr, weightsF32.byteLength)
  }
}

export function evalExpertJS(weightsF32, expertBytes, expId, p, freq = 2.0) {
  if (!EXPERT_LAYOUTS[expertBytes]) throw new RangeError(`Unsupported expertBytes ${expertBytes}`)
  return _withWeights(weightsF32, (ptr, len) => _W.eval_expert(ptr, len, expertBytes, expId, p[0], p[1], p[2], p[3], freq, _S, 3))
}

export function evalExpertBlendJS(weightsF32, expertBytes, expA, expB, blend, p, freq = 2.0) {
  if (!EXPERT_LAYOUTS[expertBytes]) throw new RangeError(`Unsupported expertBytes ${expertBytes}`)
  return _withWeights(weightsF32, (ptr, len) => _W.eval_expert_blend(ptr, len, expertBytes, expA, expB, blend, p[0], p[1], p[2], p[3], freq, _S, 3))
}
