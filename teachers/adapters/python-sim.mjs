// Python simulation teacher adapters: NVIDIA Warp, Taichi, and Genesis.
// Includes a pure-Node NumPy `.npy` (v1/v2 float32) and raw `.f32` reader for `pack`.
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {basename, extname, resolve} from 'node:path'
import {
  AdapterError,
  assignDisjointSplits,
  computeResidualImportance,
  sha256Buffer,
  writeRspPack,
} from './rspv1.mjs'

function probePythonModule(modName) {
  try {
    const out = execFileSync('python3', [
      '-c',
      `import importlib.util, json, sys; spec = importlib.util.find_spec(${JSON.stringify(modName)}); print(json.dumps({"python": sys.version.split()[0], "found": spec is not None}))`,
    ], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
    return JSON.parse(out)
  } catch {
    return {python: null, found: false}
  }
}

/**
 * Pure-Node NumPy `.npy` (v1.0/v2.0) parser for C-contiguous float32 (`<f4`) 2D arrays.
 */
export function parseNpyFloat32(buf) {
  if (buf.length < 10 || buf[0] !== 0x93 || buf.subarray(1, 6).toString('ascii') !== 'NUMPY') {
    throw new AdapterError('INVALID_NPY', 'python-sim', 'File does not have a valid NumPy .npy magic header')
  }
  const major = buf[6]
  let headerLen, offset
  if (major === 1) {
    headerLen = buf.readUInt16LE(8)
    offset = 10 + headerLen
  } else if (major === 2 || major === 3) {
    headerLen = buf.readUInt32LE(8)
    offset = 12 + headerLen
  } else {
    throw new AdapterError('INVALID_NPY', 'python-sim', `Unsupported .npy version ${major}`)
  }
  const header = buf.subarray(major === 1 ? 10 : 12, offset).toString('latin1')
  const descrMatch = header.match(/'descr'\s*:\s*'([^']+)'/)
  const shapeMatch = header.match(/'shape'\s*:\s*\(([^)]*)\)/)
  const fortranMatch = header.match(/'fortran_order'\s*:\s*(True|False)/)
  if (!descrMatch || !shapeMatch) {
    throw new AdapterError('INVALID_NPY', 'python-sim', 'Malformed .npy header dictionary')
  }
  if (descrMatch[1] !== '<f4' && descrMatch[1] !== '|f4') {
    throw new AdapterError('UNSUPPORTED_DTYPE', 'python-sim', `Expected float32 (<f4) .npy array, got ${descrMatch[1]}`)
  }
  if (fortranMatch && fortranMatch[1] === 'True') {
    throw new AdapterError('UNSUPPORTED_LAYOUT', 'python-sim', 'Fortran-order .npy arrays are not supported; save C-contiguous')
  }
  const shape = shapeMatch[1].split(',').map(s => s.trim()).filter(Boolean).map(Number)
  const total = shape.reduce((a, b) => a * b, 1)
  if (offset + total * 4 > buf.length) {
    throw new AdapterError('INVALID_NPY', 'python-sim', 'Truncated .npy data payload')
  }
  const data = new Float32Array(total)
  for (let i = 0; i < total; i++) data[i] = buf.readFloatLE(offset + i * 4)
  return {shape, data}
}

export function createPythonSimAdapter({name, label, pythonModule, host, defaultBudget}) {
  return {
    name,
    label,
    host,
    capabilities: ['bake', 'pack', 'npy-reader'],

    async probe() {
      const info = probePythonModule(pythonModule)
      return {
        name: this.name,
        label: this.label,
        available: info.found,
        pack_available: true,
        host: this.host,
        capabilities: this.capabilities,
        details: info.found
          ? {python: info.python, module: pythonModule}
          : {
              python: info.python,
              module: pythonModule,
              reason: info.python
                ? `Python module "${pythonModule}" not installed (pure-Node .npy/.f32 pack still available)`
                : 'python3 not found on PATH',
            },
      }
    },

    async renderRefHi(artifactPath, meta = {}) {
      return [{
        name: 'plate_000.json',
        data: Buffer.from(JSON.stringify({
          schema: 'rsp-v1-plate',
          teacher: name,
          source: basename(artifactPath),
          summary: meta,
        }, null, 2) + '\n'),
      }]
    },

    async bake(spec, outDir) {
      const status = await this.probe()
      if (!status.available) {
        throw new AdapterError('ADAPTER_NOT_INSTALLED', name,
          `${label} (${pythonModule}) is not installed on this host. Dispatch to ${host} or install ${pythonModule}.`,
          {host_hint: host, module: pythonModule})
      }
      const scriptPath = resolve(spec.script ?? '')
      if (!spec.script || !existsSync(scriptPath)) {
        throw new AdapterError('SPEC_INVALID', name, `spec.script must point to an existing Python script for ${name}`)
      }
      execFileSync('python3', [scriptPath, '--out', resolve(outDir)], {stdio: 'inherit'})
      return {outDir: resolve(outDir)}
    },

    async pack(artifactPath, outDir, opts = {}) {
      const absPath = resolve(artifactPath)
      if (!existsSync(absPath)) {
        throw new AdapterError('ARTIFACT_NOT_FOUND', name, `Artifact not found: ${absPath}`)
      }
      const ext = extname(absPath).toLowerCase()
      const buf = await readFile(absPath)

      let N, D_in, D_out, features, target
      if (ext === '.npy') {
        const {shape, data} = parseNpyFloat32(buf)
        if (shape.length !== 2) {
          throw new AdapterError('INVALID_NPY_SHAPE', name, `Expected 2D [N, D_in+D_out] .npy array, got shape [${shape.join(', ')}]`)
        }
        N = shape[0]
        const totalCols = shape[1]
        D_in = opts.feature_dim ?? Math.max(1, totalCols - (opts.target_dim ?? 3))
        D_out = opts.target_dim ?? (totalCols - D_in)
        if (D_in + D_out !== totalCols || D_out <= 0) {
          throw new AdapterError('INVALID_DIMS', name, `Columns (${totalCols}) != feature_dim (${D_in}) + target_dim (${D_out})`)
        }
        features = new Float32Array(N * D_in)
        target = new Float32Array(N * D_out)
        for (let i = 0; i < N; i++) {
          for (let d = 0; d < D_in; d++) features[i * D_in + d] = data[i * totalCols + d]
          for (let d = 0; d < D_out; d++) target[i * D_out + d] = data[i * totalCols + D_in + d]
        }
      } else if (ext === '.f32') {
        D_in = opts.feature_dim ?? 4
        D_out = opts.target_dim ?? 3
        const stride = (D_in + D_out) * 4
        if (buf.length === 0 || buf.length % stride !== 0) {
          throw new AdapterError('INVALID_F32', name, `Raw .f32 size ${buf.length} is not a multiple of (D_in+D_out)*4 (${stride})`)
        }
        N = buf.length / stride
        features = new Float32Array(N * D_in)
        target = new Float32Array(N * D_out)
        for (let i = 0; i < N; i++) {
          const rowOff = i * stride
          for (let d = 0; d < D_in; d++) features[i * D_in + d] = buf.readFloatLE(rowOff + d * 4)
          for (let d = 0; d < D_out; d++) target[i * D_out + d] = buf.readFloatLE(rowOff + (D_in + d) * 4)
        }
      } else {
        throw new AdapterError('UNSUPPORTED_ARTIFACT', name, `Expected .npy or .f32 artifact for ${name}, got ${ext}`)
      }

      let base = new Float32Array(N * D_out)
      let baseId = 'zero'
      let baseSha = sha256Buffer(Buffer.from(base.buffer))
      if (opts.base) {
        const baseBuf = await readFile(resolve(opts.base))
        if (baseBuf.length !== N * D_out * 4) {
          throw new AdapterError('BASE_SIZE_MISMATCH', name, `--base size ${baseBuf.length} != ${N * D_out * 4}`)
        }
        base = new Float32Array(baseBuf.buffer, baseBuf.byteOffset, baseBuf.byteLength / 4)
        baseId = basename(opts.base)
        baseSha = sha256Buffer(baseBuf)
      }

      const importance = computeResidualImportance(base, target, D_out)
      const {splits, counts, keys} = assignDisjointSplits(N, opts.splits)
      const plates = await this.renderRefHi(absPath, {num_samples: N, feature_dim: D_in, target_dim: D_out})

      return writeRspPack(outDir, {
        teacher: name,
        version: '1.0.0',
        seed: opts.seed ?? 42,
        units: {length: 'm', time: 's'},
        coord_frame: 'right-handed-y-up',
        feature_spec: {dim: D_in, names: Array.from({length: D_in}, (_, i) => `f${i}`)},
        target_spec: {dim: D_out, names: Array.from({length: D_out}, (_, i) => `y${i}`)},
        analytic_base_id: baseId,
        analytic_base_sha256: baseSha,
        byte_budget_hint: opts.byte_budget_hint ?? defaultBudget,
        features,
        base,
        target,
        importance,
        splits,
        split_counts: counts,
        split_keys: keys,
        plates,
        provenance: {
          source_artifact: absPath,
          source_sha256: sha256Buffer(buf),
          python_module: pythonModule,
        },
      })
    },
  }
}

export const warpAdapter = createPythonSimAdapter({
  name: 'warp',
  label: 'NVIDIA Warp (Differentiable Physics)',
  pythonModule: 'warp',
  host: 'linux-cuda-or-smarty-cpu',
  defaultBudget: 1400,
})

export const taichiAdapter = createPythonSimAdapter({
  name: 'taichi',
  label: 'Taichi Lang (GPU/Metal Simulation)',
  pythonModule: 'taichi',
  host: 'smarty-m5-pro',
  defaultBudget: 2400,
})

export const genesisAdapter = createPythonSimAdapter({
  name: 'genesis',
  label: 'Genesis (Multi-Physics Engine)',
  pythonModule: 'genesis',
  host: 'linux-cuda-or-smarty-cpu',
  defaultBudget: 3200,
})
