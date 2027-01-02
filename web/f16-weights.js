// Relic Pre-Decoded FP16 Weight Loader — razor-thin WebGPU shim over Blood `web/relic-core.wasm`.
const _W = await (globalThis.__relicCore ??= fetch(new URL('./relic-core.wasm', import.meta.url))
  .then(r => r.arrayBuffer()).then(b => WebAssembly.instantiate(b)).then(({ instance: { exports: e } }) => (e.__wasm_call_ctors?.(), e)))

export function float32ToFloat16(val) { return _W.f32_to_f16(val) >>> 0 }
export function float16ToFloat32(bits) { return _W.f16_to_f32(bits >>> 0) }

function _decodeInWasm(src, isF16, fn) {
  const paddedLen = Math.ceil(src.length / 4) * 4
  const outBytes = paddedLen * (isF16 ? 2 : 4)
  const inPtr = _W.blood_alloc(Math.max(1, src.length), 16) >>> 0
  const outPtr = _W.blood_alloc(Math.max(16, outBytes), 16) >>> 0
  try {
    new Uint8Array(_W.memory.buffer, inPtr, src.length).set(src)
    if (isF16) _W.decode_int8_to_f16(inPtr, src.length, outPtr, paddedLen)
    else _W.decode_int8_to_f32(inPtr, src.length, outPtr, paddedLen)
    return fn(outPtr, paddedLen, outBytes)
  } finally {
    _W.blood_free(outPtr, Math.max(16, outBytes))
    _W.blood_free(inPtr, Math.max(1, src.length))
  }
}

export function decodeRelicInt8ToF16(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return _decodeInWasm(src, true, (ptr, len) => new Uint16Array(_W.memory.buffer.slice(ptr, ptr + len * 2)))
}

export function decodeRelicInt8ToF32(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return _decodeInWasm(src, false, (ptr, len) => new Float32Array(_W.memory.buffer.slice(ptr, ptr + len * 4)))
}

export function createWeightsWgslHeader({ isF16, vec4Count, usage = 'auto', group = 0, binding = 0, varName = 'W' }) {
  const storage = isF16 || usage === 'storage'
  const lines = isF16
    ? ['enable f16;', 'alias RelicScalar = f16;', 'alias RelicVec4 = vec4<f16>;']
    : ['alias RelicScalar = f32;', 'alias RelicVec4 = vec4<f32>;']
  lines.push(`const RELIC_WEIGHT_VEC4_COUNT: u32 = ${vec4Count}u;`)
  lines.push(storage
    ? `@group(${group}) @binding(${binding}) var<storage, read> ${varName}: array<${isF16 ? 'vec4<f16>' : 'vec4<f32>'}>;`
    : `@group(${group}) @binding(${binding}) var<uniform> ${varName}: array<vec4<f32>, ${vec4Count}>;`)
  return `${lines.join('\n')}\n`
}

export function uploadRelicWeights(
  device, bytes,
  { preferF16 = true, usage = 'auto', group = 0, binding = 0, varName = 'W', label = 'relic-weights' } = {},
) {
  if (!device) throw new TypeError('uploadRelicWeights requires a GPUDevice')
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (src.length === 0) throw new RangeError('uploadRelicWeights requires non-empty INT8 weights')

  const isF16 = Boolean(preferF16 && device.features?.has?.('shader-f16'))
  return _decodeInWasm(src, isF16, (outPtr, paddedLen, byteLength) => {
    const vec4Count = paddedLen / 4
    const alignedByteLength = Math.ceil(byteLength / 16) * 16
    let gpuUsage = GPUBufferUsage.COPY_DST | GPUBufferUsage.STORAGE
    if (!isF16 && alignedByteLength <= 65536) gpuUsage |= GPUBufferUsage.UNIFORM

    const buffer = device.createBuffer({ label: `${label}-${isF16 ? 'f16' : 'f32'}`, size: alignedByteLength, usage: gpuUsage })
    device.queue.writeBuffer(buffer, 0, _W.memory.buffer, outPtr, byteLength)

    return {
      buffer, isF16, dtype: isF16 ? 'f16' : 'f32', count: src.length, vec4Count, byteLength,
      wgslHeader: createWeightsWgslHeader({ isF16, vec4Count, usage, group, binding, varName }),
      destroy() { buffer.destroy() },
    }
  })
}
