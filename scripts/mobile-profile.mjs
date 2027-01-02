#!/usr/bin/env node
// Relic Zero-Intrusion Mobile GPU Profiler (390x844 @ deviceScaleFactor=3).
// Launches headless Chrome WebGPU, serves the repo over loopback HTTP, profiles
// showcases without modifying any showcase source, and outputs JSON + Markdown.
//
// Usage:
//   node scripts/mobile-profile.mjs --all --out .scratch/mobile-baseline.json
//   node scripts/mobile-profile.mjs asphalt pool wet-dog --frames 25

import { createServer } from 'node:http'
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cpus } from 'node:os'
import { withGpuReservation } from './gpu-queue.mjs'
import {
  auditBenchmarkReport,
  classifyCandidate,
  computeBaselineVariance,
} from '../eval.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.hdr': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
}

async function exists(p) {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

async function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    'playwright',
    '/Users/claytonkim/dev/node_modules/playwright/index.mjs',
    join(process.env.HOME || '', '.artifacture/node_modules/playwright/index.mjs'),
  ].filter(Boolean)

  for (const spec of candidates) {
    try {
      const target = spec.startsWith('/') ? pathToFileURL(spec).href : spec
      const mod = await import(target)
      if (mod?.chromium || mod?.default?.chromium) {
        return mod.chromium ? mod : mod.default
      }
    } catch {
      // Try next candidate
    }
  }
  throw new Error(
    'Could not load playwright. Install playwright or set PLAYWRIGHT_PATH=/path/to/playwright/index.mjs',
  )
}

function parseCandidateSpec(spec) {
  const eq = spec.indexOf('=')
  if (eq === -1) return { label: spec, query: spec }
  const label = spec.slice(0, eq).trim()
  const query = spec.slice(eq + 1).trim()
  if (!label) throw new Error(`Invalid --candidate spec (empty label): ${spec}`)
  return { label, query }
}

function parseArgs(argv) {
  const opts = {
    all: false,
    ids: [],
    out: null,
    warmup: 10,
    frames: 25,
    timeout: 15000,
    width: 390,
    height: 844,
    dpr: 3,
    query: '',
    baselineRuns: 2,
    candidates: [],
    useGpuQueue: true,
    gpuQueueDir: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--all') opts.all = true
    else if (a === '--out') opts.out = argv[++i]
    else if (a === '--warmup') opts.warmup = Number(argv[++i]) || 10
    else if (a === '--frames') opts.frames = Number(argv[++i]) || 25
    else if (a === '--timeout') opts.timeout = Number(argv[++i]) || 15000
    else if (a === '--width') opts.width = Number(argv[++i]) || 390
    else if (a === '--height') opts.height = Number(argv[++i]) || 844
    else if (a === '--dpr') opts.dpr = Number(argv[++i]) || 3
    else if (a === '--query') opts.query = argv[++i] || ''
    else if (a === '--baseline-runs') opts.baselineRuns = Number(argv[++i])
    else if (a === '--candidate') opts.candidates.push(parseCandidateSpec(argv[++i] || ''))
    else if (a === '--no-gpu-queue') opts.useGpuQueue = false
    else if (a === '--gpu-queue-dir') opts.gpuQueueDir = resolve(argv[++i])
    else if (!a.startsWith('-')) opts.ids.push(a)
  }
  if (!Number.isInteger(opts.baselineRuns) || opts.baselineRuns < 1) {
    throw new Error('--baseline-runs must be an integer >= 1')
  }
  if (opts.candidates.length > 0 && opts.baselineRuns < 2) {
    throw new Error(
      `Repeated unchanged baseline (--baseline-runs >= 2) is required before evaluating candidates (got --baseline-runs ${opts.baselineRuns})`,
    )
  }
  if (!opts.all && opts.ids.length === 0) {
    opts.all = true
  }
  return opts
}

function startStaticServer(rootDir) {
  const server = createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      let relPath = decodeURIComponent(reqUrl.pathname)
      if (relPath.endsWith('/')) relPath += 'index.html'
      const absPath = resolve(rootDir, '.' + relPath)
      if (!absPath.startsWith(rootDir)) {
        res.writeHead(403).end('Forbidden')
        return
      }
      let filePath = absPath
      const st = await stat(filePath).catch(() => null)
      if (!st) {
        res.writeHead(404).end('Not found')
        return
      }
      if (st.isDirectory()) {
        filePath = join(filePath, 'index.html')
      }
      const data = await readFile(filePath)
      const mime = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream'
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-store',
      })
      res.end(data)
    } catch (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500).end(String(err.message || err))
    }
  })
  return new Promise((resolvePromise, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolvePromise({ server, port: addr.port, origin: `http://127.0.0.1:${addr.port}` })
    })
  })
}

function percentile(sorted, p) {
  if (!sorted.length) return null
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))
  return sorted[idx]
}

function stats(samples) {
  if (!samples.length) return { count: 0, p50: null, p95: null, mean: null, min: null, max: null }
  const sorted = [...samples].sort((a, b) => a - b)
  const sum = sorted.reduce((acc, v) => acc + v, 0)
  return {
    count: sorted.length,
    p50: Number(percentile(sorted, 0.5).toFixed(3)),
    p95: Number(percentile(sorted, 0.95).toFixed(3)),
    mean: Number((sum / sorted.length).toFixed(3)),
    min: Number(sorted[0].toFixed(3)),
    max: Number(sorted[sorted.length - 1].toFixed(3)),
  }
}

// Injected before any showcase script runs: zero-intrusion WebGPU + canvas instrumentation.
const PROFILER_INIT_SCRIPT = () => {
  const state = {
    contexts: [],
    webglContexts: 0,
    webgpuContexts: 0,
    devices: [],
    gpuErrors: [],
    totalSubmits: 0,
    frameSubmits: 0,
    frameSubmitStart: null,
  }
  window.__relicMobileProfile = state

  for (const Ctor of [window.HTMLCanvasElement, window.OffscreenCanvas]) {
    if (!Ctor?.prototype?.getContext) continue
    const orig = Ctor.prototype.getContext
    Ctor.prototype.getContext = function (type, ...args) {
      const kind = String(type || '').toLowerCase()
      state.contexts.push(kind)
      if (kind === 'webgpu') state.webgpuContexts++
      if (kind.includes('webgl')) state.webglContexts++
      return orig.call(this, type, ...args)
    }
  }

  if (window.GPUAdapter?.prototype?.requestDevice) {
    const origRequestDevice = window.GPUAdapter.prototype.requestDevice
    window.GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await origRequestDevice.apply(this, args)
      if (device && !state.devices.includes(device)) {
        state.devices.push(device)
        device.addEventListener?.('uncapturederror', ev => {
          state.gpuErrors.push(ev?.error?.message || String(ev?.error || 'WebGPU uncapturederror'))
        })
        const queue = device.queue
        if (queue && !queue.__relicHooked) {
          queue.__relicHooked = true
          const origSubmit = queue.submit.bind(queue)
          queue.submit = function (commandBuffers) {
            const now = performance.now()
            if (state.frameSubmitStart === null) {
              state.frameSubmitStart = now
            }
            state.totalSubmits++
            state.frameSubmits++
            return origSubmit(commandBuffers)
          }
        }
      }
      return device
    }
  }
}

async function profileShowcaseOnce(context, origin, piece, opts, queryOverride = null) {
  const startedAt = new Date().toISOString()
  const embed = piece.embed || `./examples/${piece.id}/`
  if (/^https?:\/\//i.test(embed)) {
    return {
      id: piece.id,
      title: piece.title || piece.id,
      status: 'skipped',
      reason: 'external embed URL',
      target_key: embed,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      canvas: null,
      gpu_ms: null,
      webgl_contexts: 0,
      errors: [],
    }
  }

  if (piece.requires) {
    const reqAbs = resolve(ROOT, piece.requires)
    if (!(await exists(reqAbs))) {
      return {
        id: piece.id,
        title: piece.title || piece.id,
        status: 'skipped',
        reason: `missing required asset ${piece.requires}`,
        target_key: embed,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        canvas: null,
        gpu_ms: null,
        webgl_contexts: 0,
        errors: [],
      }
    }
  }

  const relUrl = embed.replace(/^\.\//, '/')
  const rawQuery = queryOverride !== null ? queryOverride : opts.query
  const qs = rawQuery ? (rawQuery.startsWith('?') ? rawQuery : `?${rawQuery}`) : ''
  const targetKey = `${relUrl}${qs}`
  const url = `${origin}${targetKey}`

  const page = await context.newPage()
  const errors = []
  page.on('pageerror', err => errors.push(`pageerror: ${err.message}`))
  page.on('console', msg => {
    if (msg.type() === 'error') {
      errors.push(`console.error: ${msg.text()}`)
    }
  })

  try {
    await page.addInitScript(PROFILER_INIT_SCRIPT)
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: opts.timeout })

    // Wait for WebGPU device + initial submit (or timeout gracefully).
    const ready = await page
      .waitForFunction(
        () => {
          const s = window.__relicMobileProfile
          return Boolean(s && s.devices.length > 0 && s.totalSubmits > 0)
        },
        { timeout: opts.timeout },
      )
      .then(() => true)
      .catch(() => false)

    if (!ready) {
      // Give static/deferred scenes a brief nudge before declaring failure.
      await page.waitForTimeout(500)
    }

    const measurement = await page.evaluate(
      async ({ warmup, frames }) => {
        const s = window.__relicMobileProfile
        const nextFrame = () => new Promise(r => requestAnimationFrame(r))
        const drain = async () => {
          if (!s?.devices?.length) return
          await Promise.all(s.devices.map(d => d.queue.onSubmittedWorkDone()))
        }

        // Helper to pick the largest visible WebGPU canvas on the page.
        const getPrimaryCanvas = () => {
          const list = Array.from(document.querySelectorAll('canvas'))
          if (!list.length) return null
          list.sort((a, b) => b.width * b.height - a.width * a.height)
          const c = list[0]
          const rect = c.getBoundingClientRect()
          return {
            width: c.width,
            height: c.height,
            pixels: c.width * c.height,
            cssWidth: Math.round(rect.width),
            cssHeight: Math.round(rect.height),
            effectiveDpr: rect.width > 0 ? Number((c.width / rect.width).toFixed(2)) : null,
          }
        }

        const nudgeCanvas = () => {
          const c = document.querySelector('canvas')
          if (!c) return
          const r = c.getBoundingClientRect()
          const cx = r.left + r.width * 0.5
          const cy = r.top + r.height * 0.5
          c.dispatchEvent(new PointerEvent('pointermove', { clientX: cx + 8, clientY: cy + 5, bubbles: true }))
        }

        let onDemand = false
        for (let i = 0; i < warmup; i++) {
          s.frameSubmits = 0
          s.frameSubmitStart = null
          await nextFrame()
          if (i >= 2 && s.frameSubmits === 0) {
            onDemand = true
            nudgeCanvas()
            await nextFrame()
          }
          await drain()
        }

        const gpuSamples = []
        const rafSamples = []
        let prevRaf = performance.now()

        for (let i = 0; i < frames; i++) {
          s.frameSubmits = 0
          s.frameSubmitStart = null
          if (onDemand) nudgeCanvas()
          await nextFrame()
          await Promise.resolve()
          const rafNow = performance.now()
          rafSamples.push(rafNow - prevRaf)
          prevRaf = rafNow

          if (s.frameSubmits > 0) {
            const tStart = s.frameSubmitStart ?? rafNow
            await drain()
            const tEnd = performance.now()
            gpuSamples.push(Math.max(0, tEnd - tStart))
          } else {
            await drain()
          }
        }

        return {
          canvas: getPrimaryCanvas(),
          gpuSamples,
          rafSamples,
          totalSubmits: s.totalSubmits,
          devices: s.devices.length,
          webglContexts: s.webglContexts,
          webgpuContexts: s.webgpuContexts,
          gpuErrors: s.gpuErrors,
          onDemand,
        }
      },
      { warmup: opts.warmup, frames: opts.frames },
    )

    const allErrors = [...errors, ...(measurement.gpuErrors || []).map(e => `webgpu: ${e}`)]
    const gpuStats = stats(measurement.gpuSamples)
    const rafStats = stats(measurement.rafSamples)

    return {
      id: piece.id,
      title: piece.title || piece.id,
      status: measurement.devices > 0 ? 'ok' : 'error',
      reason: measurement.devices > 0 ? null : 'no WebGPU device created',
      target_key: targetKey,
      query: rawQuery,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      canvas: measurement.canvas,
      gpu_ms: gpuStats,
      raf_ms: rafStats,
      on_demand: measurement.onDemand,
      total_submits: measurement.totalSubmits,
      webgl_contexts: measurement.webglContexts,
      webgpu_contexts: measurement.webgpuContexts,
      errors: allErrors,
    }
  } catch (err) {
    return {
      id: piece.id,
      title: piece.title || piece.id,
      status: 'error',
      reason: err.message || String(err),
      target_key: targetKey,
      query: rawQuery,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      canvas: null,
      gpu_ms: null,
      raf_ms: null,
      webgl_contexts: 0,
      webgpu_contexts: 0,
      errors: [...errors, `runner: ${err.message || String(err)}`],
    }
  } finally {
    await page.close().catch(() => {})
  }
}

async function profileShowcase(context, origin, piece, opts) {
  // Always execute repeated unchanged baseline runs BEFORE any candidate runs.
  const baselineRuns = []
  for (let runIdx = 0; runIdx < opts.baselineRuns; runIdx++) {
    const run = await profileShowcaseOnce(context, origin, piece, opts, opts.query)
    if (run.status === 'skipped') return run
    baselineRuns.push({ run_index: runIdx + 1, ...run })
  }

  const allBaselineOk = baselineRuns.every(r => r.status === 'ok' && r.gpu_ms?.p50 != null)
  const baselineVariance =
    allBaselineOk && baselineRuns.length >= 2
      ? computeBaselineVariance(baselineRuns)
      : null

  const candidateResults = []
  for (const cand of opts.candidates) {
    const candRun = await profileShowcaseOnce(context, origin, piece, opts, cand.query)
    const comparison =
      baselineVariance && candRun.status === 'ok'
        ? classifyCandidate(baselineVariance, candRun)
        : {
            verdict: 'INVALID',
            gain_ms: null,
            gain_pct: null,
            variance_floor_ms: baselineVariance?.variance_floor_ms ?? null,
            exceeds_variance: false,
            reason: baselineVariance
              ? `candidate run status=${candRun.status}`
              : 'baseline variance unavailable',
          }
    candidateResults.push({
      label: cand.label,
      ...candRun,
      comparison,
    })
  }

  const primary = baselineRuns[0]
  return {
    id: piece.id,
    title: piece.title || piece.id,
    status: allBaselineOk ? 'ok' : primary.status,
    reason: allBaselineOk ? null : baselineRuns.find(r => r.reason)?.reason || null,
    canvas: primary.canvas,
    gpu_ms: baselineVariance
      ? {
          ...primary.gpu_ms,
          p50: baselineVariance.p50_mean_ms,
          p95: baselineVariance.p95_mean_ms,
        }
      : primary.gpu_ms,
    raf_ms: primary.raf_ms,
    on_demand: primary.on_demand,
    total_submits: primary.total_submits,
    webgl_contexts: baselineRuns.reduce((sum, r) => sum + (r.webgl_contexts || 0), 0),
    webgpu_contexts: primary.webgpu_contexts,
    errors: baselineRuns.flatMap(r => r.errors || []),
    baseline_runs: baselineRuns,
    baseline_variance: baselineVariance,
    candidates: candidateResults,
  }
}

function formatMarkdownTable(report) {
  const lines = [
    `### Relic Mobile GPU Profile (\`${report.viewport.width}x${report.viewport.height} @ dpr=${report.viewport.dpr}\`, ${report.frames} frames after ${report.warmup} warmup, ${report.baseline_runs}× unchanged baseline)`,
    '',
    `- **Host:** ${report.host}`,
    `- **Timestamp:** ${report.timestamp}`,
    '',
    '| Showcase | Status | Canvas (px) | Pixels | Eff. DPR | Base p50 (ms) | Run Spread (ms) | Base p95 (ms) | WebGL | Errors |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ]

  for (const r of report.results) {
    const dim = r.canvas ? `${r.canvas.width}×${r.canvas.height}` : '—'
    const px = r.canvas ? r.canvas.pixels.toLocaleString('en-US') : '—'
    const effDpr = r.canvas?.effectiveDpr != null ? `${r.canvas.effectiveDpr}×` : '—'
    const p50 = r.gpu_ms?.p50 != null ? r.gpu_ms.p50.toFixed(3) : '—'
    const spread =
      r.baseline_variance?.variance_floor_ms != null
        ? `±${r.baseline_variance.variance_floor_ms.toFixed(3)}`
        : '—'
    const p95 = r.gpu_ms?.p95 != null ? r.gpu_ms.p95.toFixed(3) : '—'
    const status = r.status === 'skipped' ? `skipped (${r.reason})` : r.status
    lines.push(
      `| \`${r.id}\` | ${status} | ${dim} | ${px} | ${effDpr} | ${p50} | ${spread} | ${p95} | ${r.webgl_contexts ?? 0} | ${(r.errors || []).length} |`,
    )
  }

  const candRows = report.results.flatMap(r =>
    (r.candidates || []).map(c => ({ id: r.id, base: r.baseline_variance, cand: c })),
  )
  if (candRows.length) {
    lines.push(
      '',
      '#### Candidate Comparisons (vs Repeated Unchanged Baseline Variance)',
      '',
      '| Showcase | Candidate | Cand p50 (ms) | Gain (ms) | Variance Floor (ms) | Verdict | Reason |',
      '| --- | --- | ---: | ---: | ---: | --- | --- |',
    )
    for (const { id, cand } of candRows) {
      const cp50 = cand.gpu_ms?.p50 != null ? cand.gpu_ms.p50.toFixed(3) : '—'
      const gain =
        cand.comparison?.gain_ms != null
          ? `${cand.comparison.gain_ms >= 0 ? '+' : ''}${cand.comparison.gain_ms.toFixed(3)}`
          : '—'
      const floor =
        cand.comparison?.variance_floor_ms != null
          ? cand.comparison.variance_floor_ms.toFixed(3)
          : '—'
      lines.push(
        `| \`${id}\` | \`${cand.label}\` | ${cp50} | ${gain} | ${floor} | **${cand.comparison?.verdict || 'INVALID'}** | ${cand.comparison?.reason || ''} |`,
      )
    }
  }
  lines.push('')
  return lines.join('\n')
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const catalogPath = join(ROOT, 'examples/catalog.json')
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8'))

  let targets = []
  if (opts.all) {
    targets = catalog.pieces.filter(p => !/^https?:\/\//i.test(p.embed || ''))
  } else {
    const byId = new Map(catalog.pieces.map(p => [p.id, p]))
    for (const id of opts.ids) {
      if (byId.has(id)) {
        targets.push(byId.get(id))
      } else {
        targets.push({ id, title: id, embed: `./examples/${id}/` })
      }
    }
  }

  const runProfile = async lease => {
    const { chromium } = await loadPlaywright()
    const { server, origin } = await startStaticServer(ROOT)

    const chromePath =
      process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    const launchOpts = {
      headless: true,
      args: [
        '--enable-unsafe-webgpu',
        '--use-angle=metal',
        '--ignore-gpu-blocklist',
        '--disable-gpu-sandbox',
      ],
    }
    if (await exists(chromePath)) {
      launchOpts.executablePath = chromePath
    }

    let browser
    try {
      browser = await chromium.launch(launchOpts)
      const context = await browser.newContext({
        viewport: { width: opts.width, height: opts.height },
        deviceScaleFactor: opts.dpr,
        hasTouch: true,
        isMobile: true,
      })

      const results = []
      for (const piece of targets) {
        process.stderr.write(`Profiling ${piece.id} (${opts.baselineRuns}× baseline${opts.candidates.length ? ` + ${opts.candidates.length} candidate(s)` : ''})... `)
        const res = await profileShowcase(context, origin, piece, opts)
        const candText = (res.candidates || [])
          .map(c => `${c.label}:${c.comparison?.verdict}`)
          .join(',')
        const summary =
          res.status === 'ok'
            ? `${res.canvas?.width || 0}x${res.canvas?.height || 0} | base_p50=${res.gpu_ms?.p50 ?? '—'}ms (spread=${res.baseline_variance?.variance_floor_ms ?? '—'}ms) | webgl=${res.webgl_contexts} err=${res.errors.length}${candText ? ` | ${candText}` : ''}`
            : `${res.status}: ${res.reason || res.errors[0] || ''}`
        process.stderr.write(`${summary}\n`)
        results.push(res)
      }

      await context.close()

      const report = {
        timestamp: new Date().toISOString(),
        host: cpus()[0]?.model || 'unknown',
        viewport: { width: opts.width, height: opts.height, dpr: opts.dpr },
        warmup: opts.warmup,
        frames: opts.frames,
        baseline_runs: opts.baselineRuns,
        gpu_reservation: lease
          ? {
              ticket_id: lease.ticket_id,
              wait_ms: lease.wait_ms,
              idle_helpers_passed: lease.idle_helpers_passed ?? null,
              lock_paths: lease.lock_paths,
            }
          : null,
        results,
      }
      if (opts.baselineRuns >= 2) {
        report.benchmark_gate = auditBenchmarkReport(report)
      }

      const md = formatMarkdownTable(report)
      if (opts.out) {
        const outAbs = resolve(ROOT, opts.out)
        await mkdir(dirname(outAbs), { recursive: true })
        await writeFile(outAbs, JSON.stringify(report, null, 2) + '\n')
        const mdPath = outAbs.endsWith('.json') ? outAbs.replace(/\.json$/, '.md') : `${outAbs}.md`
        await writeFile(mdPath, md)
        process.stderr.write(`Wrote ${outAbs} and ${mdPath}\n`)
      }
      process.stdout.write(md)
    } finally {
      if (browser) await browser.close().catch(() => {})
      server.close()
    }
  }

  if (opts.useGpuQueue) {
    await withGpuReservation(
      {
        label: 'relic-mobile-profile',
        ...(opts.gpuQueueDir ? { queueDir: opts.gpuQueueDir } : {}),
      },
      runProfile,
    )
  } else {
    await runProfile(null)
  }
}

main().catch(err => {
  process.stderr.write(`mobile-profile failed: ${err.stack || err}\n`)
  process.exit(1)
})
