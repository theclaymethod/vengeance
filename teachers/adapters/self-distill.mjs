// Relic Self-Distillation (`self-distill`) teacher adapter (rsp-v1).
// Uses any heavy/high-SPP or multi-band Relic WGSL/Metal reference shader
// (high-step raymarcher, high-SPP path tracer, or wide reference MLP) via
// Relic's existing WGSL/Metal runner (`teachers/adapters/wgsl.mjs`) to emit
// deterministic ground-truth f32 sample packs for tighter downstream
// 840–4,920 B INT8 Relic budgets on both Dummy and Smarty.
import {existsSync} from 'node:fs'
import {readFile, readdir} from 'node:fs/promises'
import os from 'node:os'
import {basename, dirname, extname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  AdapterError,
  assignDisjointSplits,
  computeResidualImportance,
  sha256Buffer,
  writeRspPack,
} from './rspv1.mjs'
import {wgslAdapter} from './wgsl.mjs'
import {parseNpyFloat32} from './python-sim.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const DEFAULT_BUDGET_LADDER = Object.freeze([840, 1104, 2088, 3848, 4920])

export const selfDistillAdapter = {
  name: 'self-distill',
  label: 'Relic Self-Distillation (WGSL/Metal Reference)',
  host: 'local-metal',
  capabilities: ['bake', 'pack', 'ref_hi', 'analytic_base', 'self-distill'],

  async probe() {
    const wgslStatus = await wgslAdapter.probe()
    return {
      name: this.name,
      label: this.label,
      available: wgslStatus.available,
      pack_available: true,
      host: this.host,
      capabilities: this.capabilities,
      details: wgslStatus.available
        ? {
            backend: 'Metal',
            compiler: wgslStatus.details.compiler,
            runner: 'teachers/adapters/wgsl.mjs',
            target_budgets: [...DEFAULT_BUDGET_LADDER],
          }
        : {
            ...wgslStatus.details,
            runner: 'teachers/adapters/wgsl.mjs',
            target_budgets: [...DEFAULT_BUDGET_LADDER],
          },
    }
  },

  async bake(spec, outDir) {
    const status = await this.probe()
    if (!status.available) {
      throw new AdapterError('ADAPTER_UNAVAILABLE', 'self-distill',
        `Self-distillation Metal backend unavailable: ${status.details.reason}`, status.details)
    }

    const shaderPath = resolve(spec.shader ?? spec.teacher_shader ?? spec.source ?? join(ROOT, 'teachers/light.wgsl'))
    if (!existsSync(shaderPath)) {
      throw new AdapterError('SHADER_NOT_FOUND', 'self-distill', `Reference WGSL shader not found: ${shaderPath}`)
    }
    const wgslCode = await readFile(shaderPath, 'utf8')
    const sourceSha = sha256Buffer(Buffer.from(wgslCode))
    const recipe = spec.recipe ?? basename(shaderPath)
    const budgetHint = spec.byte_budget_hint ?? [...DEFAULT_BUDGET_LADDER]
    const spp = Number.isInteger(spec.spp) && spec.spp > 0 ? spec.spp : 1

    // Evaluate deterministically on Apple Silicon Metal via Relic's WGSL teacher runner.
    const baked = await wgslAdapter.bake({
      ...spec,
      shader: shaderPath,
      num_samples: spec.num_samples ?? 4096,
      seed: spec.seed ?? 42,
      gain: spec.gain ?? 1.0,
      use_residual_base: Boolean(spec.use_residual_base ?? false),
      byte_budget_hint: budgetHint,
    }, outDir)

    const absOut = baked.outDir
    const [featBuf, baseBuf, targBuf, impBuf, splitBuf] = await Promise.all([
      readFile(join(absOut, 'features.f32')),
      readFile(join(absOut, 'base.f32')),
      readFile(join(absOut, 'target.f32')),
      readFile(join(absOut, 'importance.f32')),
      readFile(join(absOut, 'splits.bin')),
    ])

    const refDir = join(absOut, 'ref_hi')
    const plateNames = (await readdir(refDir)).sort()
    const plates = await Promise.all(
      plateNames.map(async name => ({name, data: await readFile(join(refDir, name))})),
    )

    const prev = baked.manifest
    return writeRspPack(absOut, {
      teacher: 'self-distill',
      version: spec.version ?? prev.version ?? '1.0.0',
      seed: prev.seed,
      units: prev.units,
      coord_frame: prev.coord_frame,
      feature_spec: prev.feature_spec,
      target_spec: prev.target_spec,
      analytic_base_id: prev.analytic_base_id,
      analytic_base_sha256: prev.analytic_base_sha256,
      byte_budget_hint: budgetHint,
      features: new Float32Array(featBuf.buffer, featBuf.byteOffset, featBuf.byteLength / 4),
      base: new Float32Array(baseBuf.buffer, baseBuf.byteOffset, baseBuf.byteLength / 4),
      target: new Float32Array(targBuf.buffer, targBuf.byteOffset, targBuf.byteLength / 4),
      importance: new Float32Array(impBuf.buffer, impBuf.byteOffset, impBuf.byteLength / 4),
      splits: new Uint8Array(splitBuf.buffer, splitBuf.byteOffset, splitBuf.byteLength),
      split_counts: prev.splits.counts,
      split_keys: prev.splits.keys,
      plates,
      provenance: {
        recipe,
        teacher_version: spec.version ?? prev.version ?? '1.0.0',
        host: os.hostname(),
        backend: 'metal',
        source_shader: shaderPath,
        source_sha256: sourceSha,
        teacher_kind: spec.teacher_kind ?? 'wgsl-reference',
        teacher_spp: spp,
        gain: spec.gain ?? 1.0,
        use_residual_base: Boolean(spec.use_residual_base ?? false),
        target_budgets: Array.isArray(budgetHint) ? budgetHint : [budgetHint],
      },
    })
  },

  async pack(artifactPath, outDir, opts = {}) {
    const absPath = resolve(artifactPath)
    if (!existsSync(absPath)) {
      throw new AdapterError('ARTIFACT_NOT_FOUND', 'self-distill', `Artifact not found: ${absPath}`)
    }
    const ext = extname(absPath).toLowerCase()
    if (ext === '.wgsl') {
      return this.bake({
        shader: absPath,
        recipe: opts.recipe ?? basename(absPath),
        num_samples: opts.num_samples ?? 4096,
        seed: opts.seed ?? 42,
        gain: opts.gain ?? 1.0,
        use_residual_base: Boolean(opts.use_residual_base ?? false),
        byte_budget_hint: opts.byte_budget_hint ?? [...DEFAULT_BUDGET_LADDER],
      }, outDir)
    }

    const buf = await readFile(absPath)
    let N, D_in, D_out, features, target
    if (ext === '.npy') {
      const {shape, data} = parseNpyFloat32(buf)
      if (shape.length !== 2) {
        throw new AdapterError('INVALID_NPY_SHAPE', 'self-distill', `Expected 2D [N, D_in+D_out] .npy array, got [${shape.join(', ')}]`)
      }
      N = shape[0]
      const totalCols = shape[1]
      D_in = opts.feature_dim ?? Math.max(1, totalCols - (opts.target_dim ?? 3))
      D_out = opts.target_dim ?? (totalCols - D_in)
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
        throw new AdapterError('INVALID_F32', 'self-distill', `Raw .f32 size ${buf.length} is not a multiple of (D_in+D_out)*4 (${stride})`)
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
      throw new AdapterError('UNSUPPORTED_ARTIFACT', 'self-distill',
        `Expected .wgsl, .npy, or .f32 artifact for self-distill; got ${ext}`)
    }

    let base = new Float32Array(N * D_out)
    let baseId = 'zero'
    let baseSha = sha256Buffer(Buffer.from(base.buffer))
    if (opts.base) {
      const baseBuf = await readFile(resolve(opts.base))
      if (baseBuf.length !== N * D_out * 4) {
        throw new AdapterError('BASE_SIZE_MISMATCH', 'self-distill', `--base size ${baseBuf.length} != ${N * D_out * 4}`)
      }
      base = new Float32Array(baseBuf.buffer, baseBuf.byteOffset, baseBuf.byteLength / 4)
      baseId = basename(opts.base)
      baseSha = sha256Buffer(baseBuf)
    }

    const importance = computeResidualImportance(base, target, D_out)
    const {splits, counts, keys} = assignDisjointSplits(N, opts.splits)
    const budgetHint = opts.byte_budget_hint ?? [...DEFAULT_BUDGET_LADDER]

    return writeRspPack(outDir, {
      teacher: 'self-distill',
      version: opts.version ?? '1.0.0',
      seed: opts.seed ?? 42,
      units: {length: 'normalized', radiance: 'linear_rgb'},
      coord_frame: 'normalized-xyzw',
      feature_spec: {dim: D_in, names: Array.from({length: D_in}, (_, i) => `f${i}`)},
      target_spec: {dim: D_out, names: Array.from({length: D_out}, (_, i) => `y${i}`)},
      analytic_base_id: baseId,
      analytic_base_sha256: baseSha,
      byte_budget_hint: budgetHint,
      features,
      base,
      target,
      importance,
      splits,
      split_counts: counts,
      split_keys: keys,
      provenance: {
        recipe: opts.recipe ?? basename(absPath),
        teacher_version: opts.version ?? '1.0.0',
        host: os.hostname(),
        backend: 'pack',
        source_artifact: absPath,
        source_sha256: sha256Buffer(buf),
        teacher_kind: 'prebaked-reference',
        target_budgets: Array.isArray(budgetHint) ? budgetHint : [budgetHint],
      },
    })
  },
}
