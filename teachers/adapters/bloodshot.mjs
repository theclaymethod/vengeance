// Bloodshot (MetalRT offline path tracer) teacher adapter.
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {basename, extname, resolve} from 'node:path'
import {
  AdapterError,
  assignDisjointSplits,
  computeResidualImportance,
  encodePPM,
  sha256Buffer,
  writeRspPack,
} from './rspv1.mjs'

function probeBloodshot() {
  try {
    const bin = execFileSync('which', ['bloodshot'], {encoding: 'utf8'}).trim()
    let version = 'installed'
    try {
      version = execFileSync(bin, ['--version'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim().split('\n')[0] || 'installed'
    } catch {
      // bloodshot may not support --version
    }
    return {installed: true, path: bin, version}
  } catch {
    return {installed: false, path: null, version: null}
  }
}

export const bloodshotAdapter = {
  name: 'bloodshot',
  label: 'Bloodshot (MetalRT Path Tracer)',
  host: 'smarty-m5-pro',
  capabilities: ['bake', 'pack', 'ref_hi', 'metal-rt'],

  async probe() {
    const cli = probeBloodshot()
    return {
      name: this.name,
      label: this.label,
      available: cli.installed && process.platform === 'darwin',
      pack_available: true,
      host: this.host,
      capabilities: this.capabilities,
      details: cli.installed
        ? {path: cli.path, version: cli.version, metal: process.platform === 'darwin'}
        : {reason: 'bloodshot binary not found on PATH'},
    }
  },

  async renderRefHi(width, height, rgbF32) {
    return [{name: 'plate_000.ppm', data: encodePPM(width, height, rgbF32)}]
  },

  async bake(spec, outDir) {
    const status = await this.probe()
    if (!status.available) {
      throw new AdapterError('ADAPTER_NOT_INSTALLED', 'bloodshot',
        'bloodshot is not installed on this host. Dispatch to Smarty via `relic teacher dispatch <spec.json> --host smarty`.',
        {host_hint: this.host})
    }
    const scenePath = resolve(spec.scene ?? '')
    if (!spec.scene || !existsSync(scenePath)) {
      throw new AdapterError('SPEC_INVALID', 'bloodshot', 'spec.scene must point to an existing Bloodshot scene file')
    }
    const rawOut = resolve(outDir, '.bloodshot_ref.rgba')
    const width = spec.width ?? 256
    const height = spec.height ?? 144
    const spp = spec.spp ?? 128
    try {
      execFileSync(status.details.path, [
        'render', scenePath, '--width', String(width), '--height', String(height), '--spp', String(spp), '--out', rawOut,
      ], {stdio: 'inherit'})
    } catch (err) {
      throw new AdapterError('BLOODSHOT_BAKE_FAILED', 'bloodshot', `Bloodshot render failed: ${err.message}`)
    }
    return this.pack(rawOut, outDir, {width, height, seed: spec.seed, base: spec.base, byte_budget_hint: spec.byte_budget_hint})
  },

  async pack(artifactPath, outDir, opts = {}) {
    const absPath = resolve(artifactPath)
    if (!existsSync(absPath)) {
      throw new AdapterError('ARTIFACT_NOT_FOUND', 'bloodshot', `Artifact not found: ${absPath}`)
    }
    const ext = extname(absPath).toLowerCase()
    if (!['.rgba', '.f32', '.exr'].includes(ext)) {
      throw new AdapterError('UNSUPPORTED_ARTIFACT', 'bloodshot', `Expected .rgba, .f32, or .exr artifact; got ${ext}`)
    }
    if (ext === '.exr') {
      throw new AdapterError('EXR_DECODER_REQUIRED', 'bloodshot',
        'OpenEXR decoding requires an EXR tool (oiiotool/OpenEXR Python); export linear .rgba float32 or run on Smarty.',
        {artifact: absPath})
    }
    const buf = await readFile(absPath)
    if (buf.length === 0 || buf.length % 16 !== 0) {
      throw new AdapterError('INVALID_RGBA', 'bloodshot', `Expected float32 RGBA buffer (multiple of 16 bytes), got ${buf.length} bytes`)
    }
    const rgba = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
    const totalPixels = rgba.length / 4
    const width = opts.width ?? Math.round(Math.sqrt(totalPixels * (16 / 9)))
    const height = opts.height ?? Math.max(1, Math.floor(totalPixels / width))
    const N = width * height

    const features = new Float32Array(N * 4)
    const target = new Float32Array(N * 3)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        features[i * 4 + 0] = (x + 0.5) / width
        features[i * 4 + 1] = (y + 0.5) / height
        features[i * 4 + 2] = opts.z ?? 0.5
        features[i * 4 + 3] = opts.w ?? 0.5
        target[i * 3 + 0] = rgba[i * 4 + 0]
        target[i * 3 + 1] = rgba[i * 4 + 1]
        target[i * 3 + 2] = rgba[i * 4 + 2]
      }
    }

    let base = new Float32Array(N * 3)
    let baseId = 'zero'
    let baseSha = sha256Buffer(Buffer.from(base.buffer))
    if (opts.base) {
      const baseBuf = await readFile(resolve(opts.base))
      if (baseBuf.length !== N * 3 * 4) {
        throw new AdapterError('BASE_SIZE_MISMATCH', 'bloodshot', `--base size ${baseBuf.length} != ${N * 3 * 4}`)
      }
      base = new Float32Array(baseBuf.buffer, baseBuf.byteOffset, baseBuf.byteLength / 4)
      baseId = basename(opts.base)
      baseSha = sha256Buffer(baseBuf)
    }

    const importance = computeResidualImportance(base, target, 3)
    const {splits, counts, keys} = assignDisjointSplits(N, opts.splits)
    const plates = await this.renderRefHi(width, height, target)

    return writeRspPack(outDir, {
      teacher: opts.teacher_name ?? 'bloodshot',
      version: '1.0.0',
      seed: opts.seed ?? 42,
      units: {length: 'm', radiance: 'linear_hdr_rgb'},
      coord_frame: 'right-handed-z-up',
      feature_spec: {dim: 4, names: ['u', 'v', 'z', 'w']},
      target_spec: {dim: 3, names: ['r', 'g', 'b'], hdr: true},
      analytic_base_id: baseId,
      analytic_base_sha256: baseSha,
      byte_budget_hint: opts.byte_budget_hint ?? 3848,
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
        width,
        height,
      },
    })
  },
}
