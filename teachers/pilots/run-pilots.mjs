#!/usr/bin/env node
// Unified isolated benchmark runner for Relic v2 Neural Lighting & Simulation pilots.
// Runs .relic/fit_ladder (or ./relic autoresearch + ./relic verify fallback) across the
// 5-rung INT8 ablation ladder sequentially under climb.mjs's isolated() GPU lock.
//
// Usage:
//   node teachers/pilots/run-pilots.mjs [all | 01 02 ... | 07-highpass-automotive]
//       [--out .scratch/pilots-run]
//       [--budgets 840,1104,2088,3848,4920]
//       [--mode auto|fit_ladder|bake]
//       [--trials 5]
//       [--skip-verify]
//       [--dry-run]
//       [--validate-only]

import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises'
import {cpus, hostname} from 'node:os'
import {dirname, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {isolated} from '../../climb.mjs'
import {budgets as DEFAULT_BUDGETS} from '../../eval.mjs'

const PILOTS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(PILOTS_DIR, '../..')

export const PILOTS = [
  {
    id: '01',
    slug: '01-hybrid-brdf',
    title: 'Hybrid Analytic-Microfacet + Residual BRDF',
    file: '01-hybrid-brdf.wgsl',
    targetRangeBytes: '840-1,600 B',
  },
  {
    id: '02',
    slug: '02-film-gi-radiance',
    title: 'Shared-Trunk + Per-Zone FiLM GI Radiance',
    file: '02-film-gi-radiance.wgsl',
    targetRangeBytes: '2,400-4,200 B',
  },
  {
    id: '03',
    slug: '03-solver-surrogate',
    title: 'Iterative-Solver Surrogate / Residual Step',
    file: '03-solver-surrogate.wgsl',
    targetRangeBytes: '240-1,400 B',
  },
  {
    id: '04',
    slug: '04-caustic-dispersion',
    title: 'Analytic Refractive Envelope + Caustic Dispersion',
    file: '04-caustic-dispersion.wgsl',
    targetRangeBytes: '1,100-2,200 B',
  },
  {
    id: '05',
    slug: '05-glint-pom-grazing',
    title: 'Band-Limited Microfacet Glint & POM Grazing',
    file: '05-glint-pom-grazing.wgsl',
    targetRangeBytes: '1,400-2,800 B',
  },
  {
    id: '06',
    slug: '06-subspace-secondary',
    title: 'Subspace Latent Secondary-Motion / Whitewater',
    file: '06-subspace-secondary.wgsl',
    targetRangeBytes: '1,800-4,600 B',
  },
  {
    id: '07',
    slug: '07-highpass-automotive',
    title: 'High Pass Automotive & Wet-Road Teacher',
    file: '07-highpass-automotive.wgsl',
    targetRangeBytes: '1,100-2,800 B',
  },
]

function parseArgs(argv) {
  const selectors = []
  let outDir = resolve(REPO_ROOT, '.scratch/pilots-run')
  let budgets = [...DEFAULT_BUDGETS]
  let mode = 'auto'
  let trials = 5
  let skipVerify = false
  let dryRun = false
  let validateOnly = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--out') {
      outDir = resolve(REPO_ROOT, argv[++i] ?? '')
    } else if (arg === '--budgets') {
      budgets = (argv[++i] ?? '')
        .split(',')
        .map(s => Number(s.trim()))
        .filter(n => Number.isInteger(n) && n > 0)
      if (!budgets.length) throw Error('Invalid --budgets list')
    } else if (arg === '--mode') {
      mode = argv[++i] ?? ''
      if (!['auto', 'fit_ladder', 'bake'].includes(mode)) {
        throw Error('Expected --mode auto|fit_ladder|bake')
      }
    } else if (arg === '--trials') {
      trials = Number(argv[++i] ?? '')
      if (!Number.isInteger(trials) || trials < 2 || trials > 64) {
        throw Error('Expected --trials 2..64')
      }
    } else if (arg === '--skip-verify') {
      skipVerify = true
    } else if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--validate-only') {
      validateOnly = true
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node teachers/pilots/run-pilots.mjs [all | 01..07 | slug...] ' +
          '[--out DIR] [--budgets 840,1104,2088,3848,4920] [--mode auto|fit_ladder|bake] ' +
          '[--trials 5] [--skip-verify] [--dry-run] [--validate-only]',
      )
      process.exit(0)
    } else if (arg.startsWith('--')) {
      throw Error('Unknown option: ' + arg)
    } else {
      selectors.push(arg)
    }
  }

  let selected
  if (!selectors.length || selectors.includes('all')) {
    selected = [...PILOTS]
  } else {
    selected = []
    for (const raw of selectors) {
      const norm = raw.replace(/\.wgsl$/, '')
      const padded = /^\d+$/.test(norm) ? norm.padStart(2, '0') : norm
      const match = PILOTS.find(p => p.id === padded || p.slug === norm)
      if (!match) {
        throw Error(
          `Unknown pilot "${raw}". Available: ${PILOTS.map(p => p.slug).join(', ')}`,
        )
      }
      if (!selected.includes(match)) selected.push(match)
    }
  }

  return {selected, outDir, budgets, mode, trials, skipVerify, dryRun, validateOnly}
}

// Mirror pkg/src/teacher.blood's msl() lowering and Relic WGSL ABI checks.
export function validateTeacherSource(code, label) {
  const errors = []
  const marker = '// --- teacher ---'
  const split = code.split(marker)
  if (split.length !== 2) {
    errors.push(`${label}: expected exactly one "${marker}" delimiter (found ${split.length - 1})`)
  }
  const [basePart = '', teacherPart = ''] = split
  if (!/^fn base\(p:\s*vec4f\)\s*->\s*vec3f\s*\{/m.test(basePart)) {
    errors.push(`${label}: missing top-level "fn base(p:vec4f)->vec3f {" before marker`)
  }
  if (!/^fn teacher\(p:\s*vec4f\)\s*->\s*vec3f\s*\{/m.test(teacherPart)) {
    errors.push(`${label}: missing top-level "fn teacher(p:vec4f)->vec3f {" after marker`)
  }
  // Check Relic msl() line-by-line function lowering constraints.
  const lines = code.split('\n')
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    if (line.startsWith('fn ')) {
      const parts = line.split('->')
      if (parts.length !== 2) {
        errors.push(`${label}:${idx + 1}: fn line must contain single "->"`)
        continue
      }
      const sig = parts[0].replace('fn ', '').replace(')', '')
      const pair = sig.split('(')
      if (pair.length !== 2) {
        errors.push(`${label}:${idx + 1}: malformed fn signature`)
        continue
      }
      for (const arg of pair[1].split(',')) {
        if (arg.split(':').length !== 2) {
          errors.push(`${label}:${idx + 1}: fn argument "${arg}" must be "name:type"`)
        }
      }
    }
    if (/\b(?:let|var)\s+[a-zA-Z_]\w*\s*:/.test(line)) {
      errors.push(`${label}:${idx + 1}: explicit WGSL type annotation on let/var breaks MSL lowering`)
    }
    if (/\b(?:inverseSqrt|saturate|mat[234]x[234]f)\b/.test(line)) {
      errors.push(`${label}:${idx + 1}: non-portable WGSL builtin/type not lowered by Relic msl()`)
    }
  }
  // Ensure no helper in teacher section ends with "base(" which Relic rewrites to "originalBase(".
  if (/[a-zA-Z0-9_]base\(/.test(teacherPart)) {
    errors.push(`${label}: helper ending in "base(" in teacher section would be mangled by Relic`)
  }
  return errors
}

async function runProcess(cmd, args, {cwd = REPO_ROOT, timeout = 300000} = {}) {
  const child = spawn(cmd, args, {cwd, stdio: 'inherit', timeout})
  const [code, signal] = await once(child, 'exit')
  if (code !== 0) {
    throw Error(`${cmd} ${args.join(' ')} exited with code ${code ?? signal}`)
  }
}

async function readJsonOptional(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

function percentiles(times) {
  if (!Array.isArray(times) || !times.length) return {p50_ms: null, p95_ms: null}
  const valid = times.filter(x => Number.isFinite(x) && x > 0).sort((a, b) => a - b)
  if (!valid.length) return {p50_ms: null, p95_ms: null}
  const p50 = valid[Math.max(0, Math.ceil(valid.length * 0.5) - 1)]
  const p95 = valid[Math.max(0, Math.ceil(valid.length * 0.95) - 1)]
  return {p50_ms: p50, p95_ms: p95}
}

async function captureComparisonPng(cert, outDir, pilotSlug, budget) {
  const target = cert?.target || 'light'
  const srcComparison = resolve(REPO_ROOT, '.scratch', `${target}-comparison.png`)
  if (!existsSync(srcComparison)) return null
  const compDir = join(outDir, 'comparisons')
  await mkdir(compDir, {recursive: true})
  const dest = join(compDir, `${pilotSlug}-${budget}-comparison.png`)
  await copyFile(srcComparison, dest)
  return relative(outDir, dest)
}

function buildRow(pilot, budget, report, cert, comparisonPng) {
  const metalStats = percentiles(report?.selected_ms)
  const heldOut = cert?.held_out ?? report?.winner ?? null
  const browser = cert?.browser ?? null

  if (browser && browser.webgl_contexts !== 0) {
    throw Error(
      `${pilot.slug}@${budget}: WebGPU violation — observed webgl_contexts=${browser.webgl_contexts}`,
    )
  }

  return {
    pilot: pilot.slug,
    budget: cert?.packed_bytes ?? report?.winner?.packed_bytes ?? budget,
    requested_budget: budget,
    strategy: report?.winner?.strategy ?? 'bake',
    heldout_psnr: heldOut?.psnr ?? null,
    heldout_ssim: heldOut?.ssim ?? null,
    metal_p50_ms: metalStats.p50_ms,
    metal_p95_ms: metalStats.p95_ms,
    webgpu_dense_ms: browser?.teacher_ms ?? null,
    webgpu_neural_ms: browser?.shader_ms ?? null,
    speedup_vs_dense: browser?.speedup ?? null,
    speedup_vs_tiled: browser?.matched_speedup ?? null,
    parity_db: browser?.parity_db ?? null,
    webgl_contexts: browser?.webgl_contexts ?? null,
    comparison_png: comparisonPng,
  }
}

function fmt(val, digits = 2) {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—'
  return val.toFixed(digits)
}

function formatMarkdownTable(rows) {
  const headers = [
    'pilot',
    'budget',
    'strategy',
    'heldout_psnr',
    'heldout_ssim',
    'metal_p50_ms',
    'metal_p95_ms',
    'webgpu_dense_ms',
    'webgpu_neural_ms',
    'speedup_vs_dense',
    'speedup_vs_tiled',
    'parity_db',
    'webgl_contexts',
  ]
  const lines = [
    '| ' + headers.join(' | ') + ' |',
    '| ' + headers.map(() => '---').join(' | ') + ' |',
  ]
  for (const r of rows) {
    lines.push(
      '| ' +
        [
          r.pilot,
          String(r.budget),
          r.strategy ?? '—',
          fmt(r.heldout_psnr, 2),
          fmt(r.heldout_ssim, 4),
          fmt(r.metal_p50_ms, 3),
          fmt(r.metal_p95_ms, 3),
          fmt(r.webgpu_dense_ms, 3),
          fmt(r.webgpu_neural_ms, 3),
          fmt(r.speedup_vs_dense, 2),
          fmt(r.speedup_vs_tiled, 2),
          fmt(r.parity_db, 2),
          r.webgl_contexts === null || r.webgl_contexts === undefined
            ? '—'
            : String(r.webgl_contexts),
        ].join(' | ') +
        ' |',
    )
  }
  return lines.join('\n') + '\n'
}

async function runPilot(pilot, opts) {
  const teacherPath = resolve(PILOTS_DIR, pilot.file)
  const pilotOutDir = join(opts.outDir, pilot.slug)
  await mkdir(pilotOutDir, {recursive: true})

  const fitLadderBin = resolve(REPO_ROOT, '.relic/fit_ladder')
  const relicBin = resolve(REPO_ROOT, 'relic')
  const useFitLadder =
    opts.mode === 'fit_ladder' ||
    (opts.mode === 'auto' && existsSync(fitLadderBin))

  if (useFitLadder && !existsSync(fitLadderBin)) {
    throw Error(`Requested --mode fit_ladder but ${fitLadderBin} does not exist`)
  }
  if (!useFitLadder && !existsSync(relicBin)) {
    throw Error(`Relic binary not found at ${relicBin}. Run ./build.sh first.`)
  }

  const {result: rungs, isolation} = await isolated(async () => {
    if (useFitLadder) {
      await runProcess(fitLadderBin, [teacherPath, pilotOutDir], {timeout: 360000})
    }

    const rungResults = []
    for (const budget of opts.budgets) {
      const rungDir = join(pilotOutDir, String(budget))
      if (!useFitLadder) {
        // ./relic autoresearch enforces --budget 1024..8192; fit_ladder supports 840 natively.
        const cliBudget = Math.max(1024, budget)
        await mkdir(rungDir, {recursive: true})
        await runProcess(
          relicBin,
          [
            'autoresearch',
            '--teacher',
            teacherPath,
            '--budget',
            String(cliBudget),
            '--trials',
            String(opts.trials),
            '--out',
            rungDir,
          ],
          {timeout: 360000},
        )
      }

      if (!opts.skipVerify && existsSync(relicBin) && existsSync(join(rungDir, 'relic.json'))) {
        await runProcess(relicBin, ['verify', '--out', rungDir], {timeout: 180000})
      }

      const report = await readJsonOptional(join(rungDir, 'autoresearch.json'))
      const cert = await readJsonOptional(join(rungDir, 'certificate.json'))
      const comparisonPng = await captureComparisonPng(cert, opts.outDir, pilot.slug, budget)
      rungResults.push(buildRow(pilot, budget, report, cert, comparisonPng))
    }
    return rungResults
  })

  return {
    id: pilot.id,
    slug: pilot.slug,
    title: pilot.title,
    teacher: relative(REPO_ROOT, teacherPath),
    engine: useFitLadder ? 'fit_ladder' : 'relic_autoresearch',
    isolation,
    rungs,
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  // Always validate WGSL + MSL lowering before touching the GPU.
  const validationErrors = []
  for (const pilot of opts.selected) {
    const filePath = resolve(PILOTS_DIR, pilot.file)
    const code = await readFile(filePath, 'utf8')
    validationErrors.push(...validateTeacherSource(code, pilot.file))
  }
  if (validationErrors.length) {
    for (const err of validationErrors) console.error('Validation error:', err)
    process.exitCode = 1
    return
  }

  if (opts.validateOnly) {
    console.log(
      `Validated ${opts.selected.length} pilot WGSL teacher(s): ` +
        opts.selected.map(p => p.file).join(', '),
    )
    return
  }

  const fitLadderAvailable = existsSync(resolve(REPO_ROOT, '.relic/fit_ladder'))
  const relicAvailable = existsSync(resolve(REPO_ROOT, 'relic'))
  const resolvedEngine =
    opts.mode === 'fit_ladder' || (opts.mode === 'auto' && fitLadderAvailable)
      ? '.relic/fit_ladder'
      : './relic autoresearch'

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dry_run: true,
          host: hostname(),
          cpu: cpus()[0]?.model ?? 'unknown',
          engine: resolvedEngine,
          fit_ladder_available: fitLadderAvailable,
          relic_available: relicAvailable,
          out_dir: opts.outDir,
          budgets: opts.budgets,
          verify_webgpu: !opts.skipVerify,
          pilots: opts.selected.map(p => ({
            id: p.id,
            slug: p.slug,
            file: relative(REPO_ROOT, resolve(PILOTS_DIR, p.file)),
            target_range: p.targetRangeBytes,
          })),
        },
        null,
        2,
      ),
    )
    return
  }

  await mkdir(opts.outDir, {recursive: true})
  const pilotReports = []
  const allRows = []

  // Strict sequential execution: one pilot at a time under isolated() GPU lock.
  for (const pilot of opts.selected) {
    console.log(`\n=== Running pilot ${pilot.slug} (${pilot.title}) ===`)
    const report = await runPilot(pilot, opts)
    pilotReports.push(report)
    allRows.push(...report.rungs)
  }

  const summaryMd = formatMarkdownTable(allRows)
  const payload = {
    generated_at: new Date().toISOString(),
    host: hostname(),
    cpu: cpus()[0]?.model ?? 'unknown',
    mode: opts.mode,
    budgets: opts.budgets,
    pilots: pilotReports,
    rows: allRows,
  }

  const jsonPath = join(opts.outDir, 'results.json')
  const mdPath = join(opts.outDir, 'summary.md')
  await writeFile(jsonPath, JSON.stringify(payload, null, 2) + '\n')
  await writeFile(mdPath, summaryMd)

  console.log('\n=== Pilot Ablation Summary ===\n')
  console.log(summaryMd)
  console.log(`Saved ${jsonPath} and ${mdPath}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error('Pilot runner failed:', err.message)
    process.exitCode = 1
  })
}
