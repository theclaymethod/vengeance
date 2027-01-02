#!/usr/bin/env node
// Unified `relic teacher` (rsp-v1) CLI entrypoint.
import {execFileSync} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {
  AdapterError,
  getAdapter,
  inspectRspPack,
  probeAll,
  verifyRspPack,
} from './teachers/adapters/index.mjs'

const SMARTY_ENV_ID = '78eeee5d-d941-4f0d-9d1c-8c43f8fef4e3'

const HELP = `Usage:
  relic teacher list [--json]
  relic teacher bake [<spec.json>] [--teacher <name>] [--shader <path>] [--recipe <name>] --out <pack_dir>
  relic teacher pack <native_artifact> --adapter <name> --out <pack_dir> [--base <base.f32|wgsl>] [--recipe <name>]
  relic teacher inspect <pack_dir> [--json]
  relic teacher verify <pack_dir> [--json]
  relic teacher dispatch <spec.json> --host smarty [--out <pack_dir>]

Subcommands:
  list      Probe installed teacher adapters and host capabilities (Metal, Self-Distill, Bloodshot, Physika, Cycles, astro-sim, Warp/Taichi/Genesis, MatDuet, WGSL).
  bake      Run the adapter specified in <spec.json> or --teacher and emit an immutable rsp-v1 sample-pack directory with a relic-provenance-v1 receipt.
  pack      Ingest an existing .vsim, .exr/.rgba, .npy/.f32, .json, .wgsl, or Blender .py artifact into rsp-v1.
  inspect   Zero-load inspection of manifest headers, provenance receipt, digests, split counts, and file sizes.
  verify    Enforce all rsp-v1 invariants (schema, digests, byte sizes, finite values, non-negative importance, disjoint splits, ref_hi hashes, provenance receipt).
  dispatch  Emit a T3 Smarty dispatch manifest (git branch sync + environmentId) without attempting ssh.
`

function parseArgs(argv) {
  const positionals = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]
    if (tok === '--json' || tok === '--help' || tok === '-h' || tok === '--use-residual-base') {
      flags[tok.replace(/^-+/, '')] = true
    } else if (tok.startsWith('--')) {
      const key = tok.slice(2)
      const val = argv[i + 1]
      if (val === undefined || val.startsWith('--')) {
        throw new AdapterError('BAD_ARGS', 'cli', `Missing value for --${key}`)
      }
      flags[key] = val
      i++
    } else {
      positionals.push(tok)
    }
  }
  return {positionals, flags}
}

function formatTable(rows, columns) {
  const widths = columns.map(c => Math.max(c.label.length, ...rows.map(r => String(r[c.key] ?? '').length)))
  const line = (cells) => cells.map((v, i) => String(v ?? '').padEnd(widths[i])).join('  ')
  const header = line(columns.map(c => c.label))
  const sep = widths.map(w => '-'.repeat(w)).join('  ')
  return [header, sep, ...rows.map(r => line(columns.map(c => r[c.key])))].join('\n')
}

function gitInfo() {
  const run = (args) => {
    try {
      return execFileSync('git', args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
    } catch {
      return null
    }
  }
  return {
    branch: run(['rev-parse', '--abbrev-ref', 'HEAD']),
    commit: run(['rev-parse', 'HEAD']),
    remote: run(['remote', 'get-url', 'origin']),
  }
}

async function cmdList(flags) {
  const result = await probeAll()
  if (flags.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
    return 0
  }
  const {host, adapters} = result
  process.stdout.write(`Host: ${host.hostname} (${host.platform}/${host.arch}, ${host.cpus} CPUs, ${host.memory_gb} GiB RAM, Metal: ${host.metal_gpu ?? 'none'})\n\n`)
  const rows = adapters.map(a => ({
    name: a.name,
    status: a.available ? 'ready' : (a.pack_available ? 'pack-only' : 'unavailable'),
    host: a.host,
    capabilities: a.capabilities.join(', '),
    note: a.details?.reason ?? a.details?.version ?? a.details?.backend ?? '',
  }))
  process.stdout.write(formatTable(rows, [
    {key: 'name', label: 'ADAPTER'},
    {key: 'status', label: 'STATUS'},
    {key: 'host', label: 'PRIMARY HOST'},
    {key: 'capabilities', label: 'CAPABILITIES'},
    {key: 'note', label: 'DETAILS'},
  ]) + '\n')
  return 0
}

async function cmdBake(positionals, flags) {
  const specPath = positionals[0]
  const outDir = flags.out
  if (!outDir) throw new AdapterError('BAD_ARGS', 'cli', 'Missing required --out <pack_dir> flag')

  let spec = {}
  if (specPath) {
    spec = JSON.parse(await readFile(resolve(specPath), 'utf8'))
  } else if (!flags.teacher && !flags.adapter) {
    throw new AdapterError('BAD_ARGS', 'cli', 'Provide <spec.json> or --teacher <name> for `relic teacher bake`')
  }

  if (flags.shader) spec.shader = flags.shader
  if (flags.recipe) spec.recipe = flags.recipe
  if (flags.samples || flags['num-samples']) spec.num_samples = Number(flags.samples ?? flags['num-samples'])
  if (flags.seed) spec.seed = Number(flags.seed)
  if (flags.budget) spec.byte_budget_hint = Number(flags.budget)
  if (flags.gain) spec.gain = Number(flags.gain)
  if (flags.spp) spec.spp = Number(flags.spp)
  if (flags['use-residual-base']) spec.use_residual_base = true
  if (flags.scene) spec.scene = flags.scene
  if (flags.script) spec.script = flags.script
  if (flags.backend) spec.backend = flags.backend

  const adapterName = flags.teacher ?? flags.adapter ?? spec.adapter ?? spec.teacher
  if (!adapterName) {
    throw new AdapterError('SPEC_INVALID', 'cli', 'Spec must define "adapter" (or "teacher") field, or pass --teacher <name>')
  }
  const adapter = getAdapter(adapterName)
  const res = await adapter.bake(spec, outDir)
  if (flags.json) {
    process.stdout.write(JSON.stringify({ok: true, out_dir: res.outDir, manifest: res.manifest}, null, 2) + '\n')
  } else {
    process.stdout.write(`Baked rsp-v1 pack -> ${res.outDir} (adapter=${adapter.name}, N=${res.manifest?.num_samples ?? '?'}, sample_sha256=${res.manifest?.provenance?.sample_sha256?.slice(0, 16) ?? 'none'}...)\n`)
  }
  return 0
}

async function cmdPack(positionals, flags) {
  const artifactPath = positionals[0]
  if (!artifactPath) throw new AdapterError('BAD_ARGS', 'cli', 'Missing <native_artifact> argument for `relic teacher pack`')
  const adapterName = flags.adapter ?? flags.teacher
  if (!adapterName) throw new AdapterError('BAD_ARGS', 'cli', 'Missing required --adapter <name> flag')
  if (!flags.out) throw new AdapterError('BAD_ARGS', 'cli', 'Missing required --out <pack_dir> flag')

  const adapter = getAdapter(adapterName)
  const opts = {
    base: flags.base,
    recipe: flags.recipe,
    backend: flags.backend,
    seed: flags.seed ? Number(flags.seed) : undefined,
    num_samples: (flags.samples || flags['num-samples']) ? Number(flags.samples ?? flags['num-samples']) : undefined,
    gain: flags.gain ? Number(flags.gain) : undefined,
    use_residual_base: Boolean(flags['use-residual-base']),
    feature_dim: flags['feature-dim'] ? Number(flags['feature-dim']) : undefined,
    target_dim: flags['target-dim'] ? Number(flags['target-dim']) : undefined,
    width: flags.width ? Number(flags.width) : undefined,
    height: flags.height ? Number(flags.height) : undefined,
  }
  const res = await adapter.pack(artifactPath, flags.out, opts)
  if (flags.json) {
    process.stdout.write(JSON.stringify({ok: true, out_dir: res.outDir, manifest: res.manifest}, null, 2) + '\n')
  } else {
    process.stdout.write(`Packed rsp-v1 pack -> ${res.outDir} (adapter=${adapter.name}, N=${res.manifest?.num_samples ?? '?'}, sample_sha256=${res.manifest?.provenance?.sample_sha256?.slice(0, 16) ?? 'none'}...)\n`)
  }
  return 0
}

async function cmdInspect(positionals, flags) {
  const packDir = positionals[0]
  if (!packDir) throw new AdapterError('BAD_ARGS', 'cli', 'Missing <pack_dir> argument for `relic teacher inspect`')
  const info = await inspectRspPack(packDir)
  if (flags.json) {
    process.stdout.write(JSON.stringify(info, null, 2) + '\n')
    return 0
  }
  const p = info.provenance
  const provLines = p
    ? [
        `Provenance: ${p.schema ?? 'missing'} (recipe=${p.recipe ?? '?'}, backend=${p.backend ?? '?'}, host=${p.host ?? '?'})`,
        `            sample_sha256=${p.sample_sha256 ?? 'missing'}`,
        `            source_sha256=${p.source_sha256 ?? 'missing'} | generated_at=${p.generated_at ?? '?'}`,
      ]
    : ['Provenance: (missing)']
  process.stdout.write([
    `Pack:       ${info.pack_dir}`,
    `Schema:     ${info.schema} (teacher=${info.teacher}, version=${info.version}, seed=${info.seed})`,
    `Frame:      ${info.coord_frame} | units=${JSON.stringify(info.units)}`,
    `Samples:    ${info.num_samples} (features=${info.feature_spec?.dim}D, target=${info.target_spec?.dim}D)`,
    `Base:       ${info.analytic_base_id} (${info.analytic_base_sha256?.slice(0, 16)}...)`,
    `Budget:     ${JSON.stringify(info.byte_budget_hint)} B`,
    `Splits:     ${JSON.stringify(info.splits)}`,
    ...provLines,
    `ref_hi/:    ${info.ref_hi_plates.join(', ') || '(none)'}`,
    `Files:`,
    ...Object.entries(info.files).map(([k, v]) => `  - ${k.padEnd(15)} ${v.exists ? `${v.bytes} B` : 'MISSING'}  sha256=${v.expected_sha256?.slice(0, 16) ?? 'none'}...`),
  ].join('\n') + '\n')
  return 0
}

async function cmdVerify(positionals, flags) {
  const packDir = positionals[0]
  if (!packDir) throw new AdapterError('BAD_ARGS', 'cli', 'Missing <pack_dir> argument for `relic teacher verify`')
  const res = await verifyRspPack(packDir)
  if (flags.json) {
    process.stdout.write(JSON.stringify(res, null, 2) + '\n')
  } else if (res.ok) {
    const s = res.summary
    const provTag = s.provenance
      ? `, provenance=${s.provenance.schema}, sample_sha256=${s.provenance.sample_sha256?.slice(0, 16)}...`
      : ''
    process.stdout.write(`PASS rsp-v1: ${s.pack_dir} (teacher=${s.teacher}, N=${s.num_samples}, D=${s.feature_dim}->${s.target_dim}, residual_rms=${s.residual_rms}, plates=${s.ref_hi_plates}${provTag})\n`)
  } else {
    process.stderr.write(`FAIL rsp-v1: ${resolve(packDir)} (${res.errors.length} error(s))\n`)
    for (const err of res.errors) process.stderr.write(`  - ${err}\n`)
  }
  return res.ok ? 0 : 1
}

async function cmdDispatch(positionals, flags) {
  const specPath = positionals[0]
  if (!specPath) throw new AdapterError('BAD_ARGS', 'cli', 'Missing <spec.json> argument for `relic teacher dispatch`')
  const host = (flags.host ?? '').toLowerCase()
  if (host !== 'smarty') {
    throw new AdapterError('UNSUPPORTED_HOST', 'cli', `Unsupported dispatch host "${flags.host ?? ''}". Use --host smarty.`)
  }
  const absSpec = resolve(specPath)
  const spec = JSON.parse(await readFile(absSpec, 'utf8'))
  const adapterName = spec.adapter ?? spec.teacher ?? 'unknown'
  const git = gitInfo()
  const outDir = flags.out ?? spec.out ?? `dist/packs/${adapterName}`

  const manifest = {
    schema: 't3-dispatch-v1',
    target_host: 'smarty',
    environmentId: SMARTY_ENV_ID,
    transport: 't3-mcp-delegate (no ssh)',
    git_sync: {
      remote: git.remote,
      branch: git.branch,
      commit: git.commit,
      sync_steps: [
        `git push origin ${git.branch ?? '<branch>'}`,
        `git fetch origin && git checkout ${git.branch ?? '<branch>'} && git reset --hard ${git.commit ?? 'origin/<branch>'}`,
      ],
    },
    command: `./relic teacher bake ${specPath} --out ${outDir} && ./relic teacher verify ${outDir}`,
    spec_path: absSpec,
    adapter: adapterName,
    out_dir: outDir,
    t3_delegate_payload: {
      role: 'implementation',
      target: {
        environmentId: SMARTY_ENV_ID,
      },
      task: `Sync branch ${git.branch ?? 'main'} (${git.commit ?? 'HEAD'}), then run \`./relic teacher bake ${specPath} --out ${outDir} && ./relic teacher verify ${outDir}\` and report the pack manifest digest.`,
    },
  }

  process.stdout.write(JSON.stringify(manifest, null, 2) + '\n')
  return 0
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h' || args[0] === 'help') {
    process.stdout.write(HELP)
    return 0
  }
  const sub = args[0]
  const {positionals, flags} = parseArgs(args.slice(1))
  if (flags.help || flags.h) {
    process.stdout.write(HELP)
    return 0
  }

  switch (sub) {
    case 'list': return cmdList(flags)
    case 'bake': return cmdBake(positionals, flags)
    case 'pack': return cmdPack(positionals, flags)
    case 'inspect': return cmdInspect(positionals, flags)
    case 'verify': return cmdVerify(positionals, flags)
    case 'dispatch': return cmdDispatch(positionals, flags)
    default:
      throw new AdapterError('UNKNOWN_SUBCOMMAND', 'cli', `Unknown subcommand "${sub}". Run \`relic teacher --help\`.`)
  }
}

main().then(code => {
  process.exitCode = code
}).catch(err => {
  if (err instanceof AdapterError) {
    process.stderr.write(JSON.stringify(err.toJSON(), null, 2) + '\n')
  } else {
    process.stderr.write(`relic teacher error: ${err?.message ?? err}\n`)
  }
  process.exitCode = 1
})
