// Relic Homogeneous Data-Indexed MoE Expert Bank browser loader (zero-dependency ES module).
// Decodes a contiguous rbnk-v1 INT8 bank (K x 840 B or K x 1,104 B) into a single
// contiguous FP32 GPUBuffer (<= 27 KB for uniform L1 cache residency) for data-indexed
// WGSL evaluation (`EXPERT_BANK[expId * STRIDE + i]`, never branching on expert ID).

export const BANK_SCHEMA = 'relic-bank-v1'
export const MIN_EXPERTS = 2
export const MAX_EXPERTS = 8
export const MAX_UNIFORM_FP32_BYTES = 27648 // 27 KB uniform ceiling

export const EXPERT_LAYOUTS = Object.freeze({
  840: Object.freeze({
    expertBytes: 840,
    width: 20,
    groups: 5,
    strideVec4: 210,
    decodedBytesPerExpert: 3360,
    maxUniformK: 8,
  }),
  1104: Object.freeze({
    expertBytes: 1104,
    width: 24,
    groups: 6,
    strideVec4: 276,
    decodedBytesPerExpert: 4416,
    maxUniformK: 6,
  }),
})

/**
 * Decode offset-128 INT8 bank weights into contiguous Float32Array.
 * Exact parity with Blood `loader/unpack.blood`: `(byte - 128) / 160`.
 */
export function decodeInt8Bank(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const out = new Float32Array(src.length)
  for (let i = 0; i < src.length; i++) {
    out[i] = (src[i] - 128) / 160
  }
  return out
}

/**
 * Infer homogeneous expert layout from raw packed byte length and optional hints.
 */
export function resolveBankLayout(byteLength, { expertBytes = null, k = null } = {}) {
  if (!Number.isInteger(byteLength) || byteLength <= 0) {
    throw new RangeError(`Invalid expert bank byte length: ${byteLength}`)
  }
  if (expertBytes != null) {
    const layout = EXPERT_LAYOUTS[expertBytes]
    if (!layout) throw new RangeError(`Unsupported expertBytes ${expertBytes}; expected 840 or 1104`)
    if (byteLength % layout.expertBytes !== 0) {
      throw new RangeError(`Bank size ${byteLength} B is not a multiple of ${layout.expertBytes} B`)
    }
    const count = byteLength / layout.expertBytes
    if (count < MIN_EXPERTS || count > MAX_EXPERTS) {
      throw new RangeError(`Expert count K=${count} outside supported range [${MIN_EXPERTS}..${MAX_EXPERTS}]`)
    }
    if (k != null && count !== k) {
      throw new RangeError(`Manifest k=${k} does not match binary count ${count}`)
    }
    return { k: count, layout }
  }

  const matches = []
  for (const layout of Object.values(EXPERT_LAYOUTS)) {
    if (byteLength % layout.expertBytes === 0) {
      const count = byteLength / layout.expertBytes
      if (count >= MIN_EXPERTS && count <= MAX_EXPERTS && (k == null || count === k)) {
        matches.push({ k: count, layout })
      }
    }
  }
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) {
    throw new RangeError(`Ambiguous bank byte length ${byteLength} B; pass opts.expertBytes or a sidecar manifest`)
  }
  throw new RangeError(`Bank size ${byteLength} B does not match K x 840 B or K x 1,104 B`)
}

/**
 * Emit the WGSL header declaration for `web/expert-bank.wgsl`.
 */
export function createBankWgslHeader({
  k,
  expertBytes,
  usage = 'uniform',
  group = 0,
  binding = 0,
  varName = 'EXPERT_BANK',
}) {
  const layout = EXPERT_LAYOUTS[expertBytes]
  if (!layout) throw new RangeError(`Unsupported expertBytes ${expertBytes}`)
  const totalVec4 = k * layout.strideVec4
  const decl =
    usage === 'storage'
      ? `@group(${group}) @binding(${binding}) var<storage, read> ${varName}: array<vec4f>;`
      : `@group(${group}) @binding(${binding}) var<uniform> ${varName}: array<vec4f, ${totalVec4}>;`
  return [
    `const EXPERT_BANK_K: u32 = ${k}u;`,
    `const EXPERT_BANK_WIDTH: u32 = ${layout.width}u;`,
    `const EXPERT_BANK_STRIDE_VEC4: u32 = ${layout.strideVec4}u;`,
    `const EXPERT_BANK_TOTAL_VEC4: u32 = ${totalVec4}u;`,
    decl,
    '',
  ].join('\n')
}

/**
 * Load a contiguous rbnk-v1 INT8 expert bank into a single FP32 GPUBuffer.
 *
 * @param {GPUDevice} device
 * @param {string | URL | Uint8Array | ArrayBuffer} source - Bank URL or preloaded bytes
 * @param {object} [opts]
 * @param {'uniform' | 'storage' | 'both'} [opts.usage] - Default 'uniform' when <= 27 KB
 * @param {string | URL | null} [opts.manifestUrl] - Explicit sidecar manifest URL (defaults to `${url}.json`)
 * @param {boolean} [opts.fetchManifest=true] - Whether to try loading sidecar manifest
 * @param {number} [opts.expertBytes] - Explicit 840 or 1104 if no manifest
 * @param {number} [opts.k] - Explicit expert count if no manifest
 * @param {string[]} [opts.labels] - Optional expert labels
 */
export async function loadExpertBank(device, source, opts = {}) {
  if (!device || typeof device.createBuffer !== 'function') {
    throw new TypeError('loadExpertBank requires a valid WebGPU GPUDevice')
  }

  let packedBytes
  let manifest = null

  if (source instanceof Uint8Array) {
    packedBytes = source
  } else if (source instanceof ArrayBuffer) {
    packedBytes = new Uint8Array(source)
  } else {
    const baseHref = typeof document !== 'undefined' ? document.baseURI : undefined
    const resolvedUrl = source instanceof URL ? source : new URL(String(source), baseHref)
    const res = await fetch(resolvedUrl, { cache: opts.cache ?? 'no-store' })
    if (!res.ok) throw new Error(`Failed to fetch expert bank ${resolvedUrl}: HTTP ${res.status}`)
    packedBytes = new Uint8Array(await res.arrayBuffer())

    if (opts.fetchManifest !== false) {
      const mUrl = opts.manifestUrl
        ? opts.manifestUrl instanceof URL
          ? opts.manifestUrl
          : new URL(String(opts.manifestUrl), baseHref)
        : new URL(`${resolvedUrl.href}.json`)
      try {
        const mRes = await fetch(mUrl, { cache: opts.cache ?? 'no-store' })
        if (mRes.ok) {
          const parsed = await mRes.json()
          if (parsed?.schema === BANK_SCHEMA) manifest = parsed
        }
      } catch {
        // Sidecar manifest is optional at runtime when layout can be inferred.
      }
    }
  }

  const { k, layout } = resolveBankLayout(packedBytes.byteLength, {
    expertBytes: opts.expertBytes ?? manifest?.expert_bytes ?? null,
    k: opts.k ?? manifest?.k ?? null,
  })

  const weights = decodeInt8Bank(packedBytes)
  const decodedBytes = weights.byteLength
  const uniformFit = decodedBytes <= MAX_UNIFORM_FP32_BYTES
  const requestedUsage = opts.usage ?? (uniformFit ? 'uniform' : 'storage')

  if ((requestedUsage === 'uniform' || requestedUsage === 'both') && !uniformFit) {
    throw new RangeError(
      `Decoded FP32 bank (${decodedBytes} B) exceeds ${MAX_UNIFORM_FP32_BYTES} B uniform ceiling; pass { usage: 'storage' }`,
    )
  }

  let gpuUsage = GPUBufferUsage.COPY_DST
  if (requestedUsage === 'uniform') gpuUsage |= GPUBufferUsage.UNIFORM
  else if (requestedUsage === 'storage') gpuUsage |= GPUBufferUsage.STORAGE
  else if (requestedUsage === 'both') gpuUsage |= GPUBufferUsage.UNIFORM | GPUBufferUsage.STORAGE
  else throw new RangeError(`Invalid usage "${requestedUsage}"; expected 'uniform', 'storage', or 'both'`)

  const buffer = device.createBuffer({
    label: opts.label ?? `relic-expert-bank-${k}x${layout.expertBytes}`,
    size: decodedBytes,
    usage: gpuUsage,
  })
  device.queue.writeBuffer(buffer, 0, weights)

  const labels =
    opts.labels ??
    manifest?.labels ??
    Array.from({ length: k }, (_, i) => `expert_${i}`)

  const effectiveWgslUsage = requestedUsage === 'storage' ? 'storage' : 'uniform'

  return {
    buffer,
    weights,
    k,
    expertBytes: layout.expertBytes,
    width: layout.width,
    groups: layout.groups,
    strideVec4: layout.strideVec4,
    totalVec4: k * layout.strideVec4,
    packedBytes: packedBytes.byteLength,
    decodedBytes,
    uniformFit,
    usage: requestedUsage,
    frequency: opts.frequency ?? manifest?.frequency ?? 2,
    labels,
    manifest,
    wgslHeader(overrides = {}) {
      return createBankWgslHeader({
        k,
        expertBytes: layout.expertBytes,
        usage: effectiveWgslUsage,
        ...overrides,
      })
    },
    destroy() {
      buffer.destroy()
    },
  }
}

/**
 * Exact Float32 JS reference evaluator matching `evalExpert840Freq` / `evalExpert1104Freq`
 * in `web/expert-bank.wgsl`. Used for CPU/GPU parity verification.
 */
export function evalExpertJS(weightsF32, expertBytes, expId, p, freq = 2.0) {
  const layout = EXPERT_LAYOUTS[expertBytes]
  if (!layout) throw new RangeError(`Unsupported expertBytes ${expertBytes}`)
  const f = Math.fround
  const g = layout.groups
  const n = layout.width
  const baseF = expId * layout.strideVec4 * 4

  const r0 = f(f(p[0]) * 2 - 1)
  const r1 = f(f(p[1]) * 2 - 1)
  const r2 = f(f(p[2]) * 2 - 1)
  const r3 = f(f(p[3]) * 2 - 1)
  const fr = f(freq)

  const x = new Float32Array(16)
  x[0] = r0; x[1] = r1; x[2] = r2; x[3] = r3
  x[4] = f(Math.sin(f(r0 * fr))); x[5] = f(Math.sin(f(r1 * fr)))
  x[6] = f(Math.sin(f(r2 * fr))); x[7] = f(Math.sin(f(r3 * fr)))
  x[8] = f(Math.cos(f(r0 * fr))); x[9] = f(Math.cos(f(r1 * fr)))
  x[10] = f(Math.cos(f(r2 * fr))); x[11] = f(Math.cos(f(r3 * fr)))
  x[12] = 1.0; x[13] = f(r0 * r1); x[14] = f(r2 * r3); x[15] = f(r0 * r3)

  const a = new Float32Array(n)
  for (let j = 0; j < g; j++) {
    let z0 = 0, z1 = 0, z2 = 0, z3 = 0
    for (let i = 0; i < 4; i++) {
      const vi = i * 4
      for (let lane = 0; lane < 4; lane++) {
        const v = x[vi + lane]
        const wOff = baseF + (i * n + lane * g + j) * 4
        z0 = f(z0 + f(v * weightsF32[wOff]))
        z1 = f(z1 + f(v * weightsF32[wOff + 1]))
        z2 = f(z2 + f(v * weightsF32[wOff + 2]))
        z3 = f(z3 + f(v * weightsF32[wOff + 3]))
      }
    }
    const oj = j * 4
    a[oj] = z0 > 0 ? z0 : 0
    a[oj + 1] = z1 > 0 ? z1 : 0
    a[oj + 2] = z2 > 0 ? z2 : 0
    a[oj + 3] = z3 > 0 ? z3 : 0
  }

  const bodyVec4 = 16 * g
  const filmVec4 = (16 + n) * g
  const headVec4 = (16 + n + 2) * g

  const runBodyPass = (src, sign) => {
    const dst = new Float32Array(n)
    const t = f(sign * r3)
    for (let j = 0; j < g; j++) {
      let z0 = 0, z1 = 0, z2 = 0, z3 = 0
      for (let i = 0; i < g; i++) {
        const vi = i * 4
        for (let lane = 0; lane < 4; lane++) {
          const v = src[vi + lane]
          const wOff = baseF + (bodyVec4 + i * n + lane * g + j) * 4
          z0 = f(z0 + f(v * weightsF32[wOff]))
          z1 = f(z1 + f(v * weightsF32[wOff + 1]))
          z2 = f(z2 + f(v * weightsF32[wOff + 2]))
          z3 = f(z3 + f(v * weightsF32[wOff + 3]))
        }
      }
      const gOff = baseF + (filmVec4 + j) * 4
      const bOff = baseF + (filmVec4 + g + j) * 4
      z0 = f(f(z0 * f(1 + f(t * weightsF32[gOff]))) + f(t * weightsF32[bOff]))
      z1 = f(f(z1 * f(1 + f(t * weightsF32[gOff + 1]))) + f(t * weightsF32[bOff + 1]))
      z2 = f(f(z2 * f(1 + f(t * weightsF32[gOff + 2]))) + f(t * weightsF32[bOff + 2]))
      z3 = f(f(z3 * f(1 + f(t * weightsF32[gOff + 3]))) + f(t * weightsF32[bOff + 3]))
      const oj = j * 4
      dst[oj] = z0 > 0 ? z0 : 0
      dst[oj + 1] = z1 > 0 ? z1 : 0
      dst[oj + 2] = z2 > 0 ? z2 : 0
      dst[oj + 3] = z3 > 0 ? z3 : 0
    }
    return dst
  }

  const b = runBodyPass(a, 1)
  const c = runBodyPass(b, -1)

  let o0 = 0, o1 = 0, o2 = 0
  for (let i = 0; i < g; i++) {
    const vi = i * 4
    for (let lane = 0; lane < 4; lane++) {
      const v = c[vi + lane]
      const wOff = baseF + (headVec4 + i * 4 + lane) * 4
      o0 = f(o0 + f(v * weightsF32[wOff]))
      o1 = f(o1 + f(v * weightsF32[wOff + 1]))
      o2 = f(o2 + f(v * weightsF32[wOff + 2]))
    }
  }
  return [o0, o1, o2]
}

/**
 * Exact Float32 JS reference blend evaluator matching `evalExpertBlend840Freq` / `evalExpertBlend1104Freq`.
 */
export function evalExpertBlendJS(weightsF32, expertBytes, expA, expB, blend, p, freq = 2.0) {
  const f = Math.fround
  const t = f(Math.min(1, Math.max(0, blend)))
  if (expA === expB || t <= 0) return evalExpertJS(weightsF32, expertBytes, expA, p, freq)
  if (t >= 1) return evalExpertJS(weightsF32, expertBytes, expB, p, freq)
  const va = evalExpertJS(weightsF32, expertBytes, expA, p, freq)
  const vb = evalExpertJS(weightsF32, expertBytes, expB, p, freq)
  const inv = f(1 - t)
  return [
    f(f(va[0] * inv) + f(vb[0] * t)),
    f(f(va[1] * inv) + f(vb[1] * t)),
    f(f(va[2] * inv) + f(vb[2] * t)),
  ]
}
