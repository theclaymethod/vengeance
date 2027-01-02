// Physika (voyager-so/physika) teacher adapter:
// - Probes `physika` CLI (--json inspect/bake/export-vdb)
// - Pure-Node (with optional Python fallback) `.vsim` binary/JSON column reader
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {basename, resolve} from 'node:path'
import {
  AdapterError,
  assignDisjointSplits,
  computeResidualImportance,
  sha256Buffer,
  writeRspPack,
} from './rspv1.mjs'

function probeCommand(cmd, args = ['--version']) {
  try {
    const path = execFileSync('which', [cmd], {encoding: 'utf8'}).trim()
    let version = null
    try {
      version = execFileSync(cmd, args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim().split('\n')[0]
    } catch {
      version = 'unknown'
    }
    return {installed: true, path, version}
  } catch {
    return {installed: false, path: null, version: null}
  }
}

/**
 * Pure-Node `.vsim` reader supporting:
 * 1) JSON `.vsim` files: { features: [[...]], target: [[...]], base?: [[...]], metadata?: {...} }
 *    or columnar { num_samples, feature_dim, target_dim, columns: { features, target, base } }
 * 2) Binary `.vsim` container:
 *    - Magic: "VSIM" (4 bytes)
 *    - Version: uint32 LE (4 bytes)
 *    - Header JSON length: uint32 LE (4 bytes)
 *    - Header JSON (UTF-8): { num_samples, feature_dim, target_dim, feature_names?, target_names?, units?, coord_frame?, seed?, has_base? }
 *    - Packed float32 payload: features (N*D_in), target (N*D_out), optional base (N*D_out)
 */
export function parseVsimBuffer(buf) {
  if (!buf || buf.length < 4) {
    throw new AdapterError('INVALID_VSIM', 'physika', 'Empty or truncated .vsim artifact')
  }

  // Binary VSIM container
  if (buf.subarray(0, 4).toString('ascii') === 'VSIM') {
    if (buf.length < 12) {
      throw new AdapterError('INVALID_VSIM', 'physika', 'Truncated binary VSIM header')
    }
    const version = buf.readUInt32LE(4)
    const headerLen = buf.readUInt32LE(8)
    if (12 + headerLen > buf.length) {
      throw new AdapterError('INVALID_VSIM', 'physika', `Invalid VSIM header length ${headerLen}`)
    }
    const meta = JSON.parse(buf.subarray(12, 12 + headerLen).toString('utf8'))
    const N = meta.num_samples
    const D_in = meta.feature_dim
    const D_out = meta.target_dim
    if (!Number.isInteger(N) || N <= 0 || !Number.isInteger(D_in) || D_in <= 0 || !Number.isInteger(D_out) || D_out <= 0) {
      throw new AdapterError('INVALID_VSIM', 'physika', 'VSIM header requires positive integer num_samples, feature_dim, target_dim')
    }
    let offset = 12 + headerLen
    const pad = offset % 4
    if (pad !== 0) offset += 4 - pad

    const featBytes = N * D_in * 4
    const targetBytes = N * D_out * 4
    if (offset + featBytes + targetBytes > buf.length) {
      throw new AdapterError('INVALID_VSIM', 'physika', 'Binary VSIM payload shorter than declared dimensions')
    }
    const features = new Float32Array(N * D_in)
    for (let i = 0; i < features.length; i++) features[i] = buf.readFloatLE(offset + i * 4)
    offset += featBytes

    const target = new Float32Array(N * D_out)
    for (let i = 0; i < target.length; i++) target[i] = buf.readFloatLE(offset + i * 4)
    offset += targetBytes

    let base = null
    if (meta.has_base && offset + targetBytes <= buf.length) {
      base = new Float32Array(N * D_out)
      for (let i = 0; i < base.length; i++) base[i] = buf.readFloatLE(offset + i * 4)
    }

    return {format: 'vsim-binary', version: String(version), meta, N, D_in, D_out, features, target, base}
  }

  // JSON .vsim format
  const text = buf.toString('utf8').trim()
  if (text.startsWith('{')) {
    const doc = JSON.parse(text)
    const rowsFeat = doc.features ?? doc.columns?.features
    const rowsTarget = doc.target ?? doc.columns?.target
    const rowsBase = doc.base ?? doc.columns?.base ?? null

    if (!Array.isArray(rowsFeat) || !Array.isArray(rowsTarget) || rowsFeat.length === 0) {
      throw new AdapterError('INVALID_VSIM', 'physika', 'JSON .vsim requires non-empty features and target arrays')
    }

    const isNested = Array.isArray(rowsFeat[0])
    const N = isNested ? rowsFeat.length : (doc.num_samples ?? Math.floor(rowsFeat.length / (doc.feature_dim || 1)))
    const D_in = isNested ? rowsFeat[0].length : (doc.feature_dim ?? Math.floor(rowsFeat.length / N))
    const D_out = Array.isArray(rowsTarget[0]) ? rowsTarget[0].length : (doc.target_dim ?? Math.floor(rowsTarget.length / N))

    const features = Float32Array.from(isNested ? rowsFeat.flat() : rowsFeat)
    const target = Float32Array.from(Array.isArray(rowsTarget[0]) ? rowsTarget.flat() : rowsTarget)
    const base = rowsBase ? Float32Array.from(Array.isArray(rowsBase[0]) ? rowsBase.flat() : rowsBase) : null

    return {
      format: 'vsim-json',
      version: String(doc.version ?? '1.0.0'),
      meta: doc.metadata ?? doc,
      N,
      D_in,
      D_out,
      features,
      target,
      base,
    }
  }

  throw new AdapterError('INVALID_VSIM', 'physika', 'Unrecognized .vsim encoding (expected VSIM binary header or JSON)')
}

export const physikaAdapter = {
  name: 'physika',
  label: 'Physika (voyager-so/physika)',
  host: 'smarty-m5-pro',
  capabilities: ['bake', 'pack', 'vsim-reader', 'export-vdb'],

  async probe() {
    const cli = probeCommand('physika', ['--version'])
    const python = probeCommand('python3', ['--version'])
    const subcommands = {inspect: false, bake: false, 'export-vdb': false}
    if (cli.installed) {
      try {
        const help = execFileSync('physika', ['--help'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']})
        subcommands.inspect = /\binspect\b/.test(help)
        subcommands.bake = /\bbake\b/.test(help)
        subcommands['export-vdb'] = /\bexport-vdb\b/.test(help)
      } catch {
        // ignore help probe errors
      }
    }
    return {
      name: this.name,
      label: this.label,
      available: cli.installed,
      pack_available: true,
      host: this.host,
      capabilities: this.capabilities,
      details: {
        cli: cli.installed ? {path: cli.path, version: cli.version, json_flag: true, subcommands} : null,
        vsim_reader: 'pure-node',
        python_fallback: python.installed ? python.version : null,
        reason: cli.installed ? undefined : 'physika CLI not installed on this host (pure-Node .vsim pack still available)',
      },
    }
  },

  async renderRefHi(vsimPath, meta = {}) {
    return [{
      name: 'plate_000.json',
      data: Buffer.from(JSON.stringify({
        schema: 'rsp-v1-plate',
        teacher: 'physika',
        source: basename(vsimPath),
        summary: meta,
      }, null, 2) + '\n'),
    }]
  },

  async bake(spec, outDir) {
    const status = await this.probe()
    if (!status.available) {
      throw new AdapterError('ADAPTER_NOT_INSTALLED', 'physika',
        'physika CLI is not installed on this host. Install voyager-so/physika or dispatch to Smarty via `relic teacher dispatch <spec.json> --host smarty`.',
        {host_hint: this.host, vsim_pack_supported: true})
    }
    const scenePath = resolve(spec.scene ?? spec.input ?? '')
    if (!scenePath || !existsSync(scenePath)) {
      throw new AdapterError('SPEC_INVALID', 'physika', 'spec.scene must point to an existing Physika scene file')
    }
    const vsimOut = resolve(outDir, '.physika_baked.vsim')
    execFileSync('physika', ['bake', '--json', scenePath, '--out', vsimOut], {stdio: 'inherit'})
    return this.pack(vsimOut, outDir, {base: spec.base, seed: spec.seed, byte_budget_hint: spec.byte_budget_hint})
  },

  async pack(artifactPath, outDir, opts = {}) {
    const absPath = resolve(artifactPath)
    if (!existsSync(absPath)) {
      throw new AdapterError('ARTIFACT_NOT_FOUND', 'physika', `Artifact not found: ${absPath}`)
    }
    const raw = await readFile(absPath)
    const parsed = parseVsimBuffer(raw)

    let base = parsed.base
    let baseId = 'zero'
    let baseSha = null
    if (opts.base) {
      const basePath = resolve(opts.base)
      const baseBuf = await readFile(basePath)
      if (baseBuf.length !== parsed.N * parsed.D_out * 4) {
        throw new AdapterError('BASE_SIZE_MISMATCH', 'physika',
          `--base file byte size ${baseBuf.length} != N*D_out*4 (${parsed.N * parsed.D_out * 4})`)
      }
      base = new Float32Array(baseBuf.buffer, baseBuf.byteOffset, baseBuf.byteLength / 4)
      baseId = basename(basePath)
      baseSha = sha256Buffer(baseBuf)
    } else if (!base) {
      base = new Float32Array(parsed.N * parsed.D_out)
      baseSha = sha256Buffer(Buffer.from(base.buffer))
    } else {
      baseId = `${basename(absPath)}#base`
      baseSha = sha256Buffer(Buffer.from(base.buffer, base.byteOffset, base.byteLength))
    }

    const importance = computeResidualImportance(base, parsed.target, parsed.D_out)
    const {splits, counts, keys} = assignDisjointSplits(parsed.N, opts.splits)
    const plates = await this.renderRefHi(absPath, {
      format: parsed.format,
      num_samples: parsed.N,
      feature_dim: parsed.D_in,
      target_dim: parsed.D_out,
    })

    return writeRspPack(outDir, {
      teacher: 'physika',
      version: parsed.version,
      seed: opts.seed ?? parsed.meta?.seed ?? 42,
      units: parsed.meta?.units ?? {length: 'm', velocity: 'm/s', time: 's'},
      coord_frame: parsed.meta?.coord_frame ?? 'right-handed-y-up',
      feature_spec: {
        dim: parsed.D_in,
        names: parsed.meta?.feature_names ?? Array.from({length: parsed.D_in}, (_, i) => `f${i}`),
      },
      target_spec: {
        dim: parsed.D_out,
        names: parsed.meta?.target_names ?? Array.from({length: parsed.D_out}, (_, i) => `y${i}`),
      },
      analytic_base_id: baseId,
      analytic_base_sha256: baseSha,
      byte_budget_hint: opts.byte_budget_hint ?? 1400,
      features: parsed.features,
      base,
      target: parsed.target,
      importance,
      splits,
      split_counts: counts,
      split_keys: keys,
      plates,
      provenance: {
        source_artifact: absPath,
        source_sha256: sha256Buffer(raw),
        vsim_format: parsed.format,
      },
    })
  },
}
