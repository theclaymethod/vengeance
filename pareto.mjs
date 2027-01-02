#!/usr/bin/env node
// Exact Pareto analysis of the matched architecture ablations. Reached as
// `relic h2h arch --pareto ...`. Pure read-and-compare: it never trains, renders or touches a GPU.
//
// Objectives: maximize PSNR and SSIM; minimize LPIPS, weight bytes, mobile p95 and desktop p95.
// Comparison is exact IEEE-754 on the values as serialized. There is no tolerance and no scalarization.
// A missing or invalid timing is never a number. It keeps the architecture out of every tier that needs it.
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs'
import {dirname, isAbsolute, join, relative, resolve} from 'node:path'

const ROOT = resolve(import.meta.dirname)
const SCHEMA = 'relic-arch-pareto-v1'
const TIMINGS_SCHEMA = 'relic-arch-timings-v1'
const DEFAULT_BUDGET_MS = 16.67
const DEFAULT_REPORTS = 'results/architectures/cpu'
const DEFAULT_OUT = 'dist/arch'
const MAX_CV = 0.1

const HELP = `relic h2h arch --pareto [--reports DIR] [--timings FILE] [--budget-ms N] [--pick MODE] [--dataset SHA256] [--out DIR]
  Compute exact Pareto nondominance over the matched CPU reports, one DIR/<id>.json per architecture.
  --reports DIR    Reports to read (default ${DEFAULT_REPORTS}). DIR/<id>.json for every registered id.
  --timings FILE   ${TIMINGS_SCHEMA} measured mobile/desktop p95 records. Without it no timing is known.
  --budget-ms N    Mobile p95 budget, inclusive (default ${DEFAULT_BUDGET_MS}).
  --pick MODE      auto (default) | smallest | desktop-max | an architecture id.
  --dataset HASH   Required dataset hash when reports disagree and no hash holds a strict plurality.
  --out DIR        Directory for pareto.json (default ${DEFAULT_OUT}).
  Exit: 0 complete, 2 bad arguments, 3 a registered architecture has no valid CPU report, 1 I/O failure.`

const DIMENSIONS = {
  psnr: {label: 'PSNR', dir: 'max'},
  ssim: {label: 'SSIM', dir: 'max'},
  lpips: {label: 'LPIPS', dir: 'min'},
  bytes: {label: 'bytes', dir: 'min'},
  mobileP95: {label: 'mobile p95', dir: 'min'},
  desktopP95: {label: 'desktop p95', dir: 'min'},
}

const TIERS = [
  {name: 'quality-size', dims: ['psnr', 'ssim', 'lpips', 'bytes'], needs: [], proof: 'provisional',
    note: 'CPU still-image quality and weight bytes only. Timing is not in this tier, so a frontier member may be slow.'},
  {name: 'mobile', dims: ['psnr', 'ssim', 'lpips', 'bytes', 'mobileP95'], needs: ['mobile'], proof: 'verified mobile p95',
    note: 'Only architectures with a verified mobile p95.'},
  {name: 'desktop', dims: ['psnr', 'ssim', 'lpips', 'bytes', 'desktopP95'], needs: ['desktop'], proof: 'verified desktop p95',
    note: 'Only architectures with a verified desktop p95.'},
  {name: 'mobile+desktop', dims: ['psnr', 'ssim', 'lpips', 'bytes', 'mobileP95', 'desktopP95'], needs: ['mobile', 'desktop'],
    proof: 'verified mobile and desktop p95', note: 'Only architectures with both verified p95 values.'},
]

class UsageError extends Error {}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const isHex64 = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const show = (p) => { const r = relative(ROOT, p); return r && !r.startsWith('..') && !isAbsolute(r) ? r : p }

function registryIds() {
  const file = join(ROOT, 'pkg/src/architectures.blood')
  const ids = [...readFileSync(file, 'utf8').matchAll(/^\s*id:\s*"([a-z][a-z0-9_-]*)"/gm)].map((m) => m[1])
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error(`Cannot read the architecture registry at ${file}`)
  return ids
}

function parseArguments(argv, ids) {
  const opts = {reports: DEFAULT_REPORTS, timings: null, budgetText: String(DEFAULT_BUDGET_MS), pick: 'auto', dataset: null, out: DEFAULT_OUT}
  const seen = new Set()
  const flags = {'--reports': 'reports', '--timings': 'timings', '--budget-ms': 'budgetText', '--pick': 'pick', '--dataset': 'dataset', '--out': 'out'}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') return {help: true}
    const key = flags[arg]
    if (!key) throw new UsageError(`unknown argument ${arg}`)
    if (seen.has(arg)) throw new UsageError(`remove duplicate ${arg}`)
    seen.add(arg)
    const value = argv[i + 1]
    if (value === undefined || value === '' || value.startsWith('--')) throw new UsageError(`supply a value after ${arg}`)
    opts[key] = value
    i++
  }
  if (!/^(0|[1-9]\d*)(\.\d+)?$/.test(opts.budgetText)) throw new UsageError(`--budget-ms must be a plain positive decimal, got '${opts.budgetText}'`)
  opts.budgetMs = Number(opts.budgetText)
  if (!Number.isFinite(opts.budgetMs) || opts.budgetMs <= 0) throw new UsageError(`--budget-ms must be finite and above zero, got '${opts.budgetText}'`)
  if (opts.dataset !== null && !isHex64(opts.dataset)) throw new UsageError('--dataset must be 64 lowercase hex digits')
  if (!['auto', 'smallest', 'desktop-max', ...ids].includes(opts.pick)) {
    throw new UsageError(`unknown --pick '${opts.pick}'. Choose auto, smallest, desktop-max or one of ${ids.join(', ')}`)
  }
  return opts
}

// ---- report validation -------------------------------------------------------------------------

function metricValue(key, v, problems, where) {
  if (key === 'psnr' && v === 'Infinity') return Infinity
  if (typeof v !== 'number' || !Number.isFinite(v)) { problems.push(`${where}.${key} must be a finite number${key === 'psnr' ? ' or "Infinity"' : ''}, got ${JSON.stringify(v)}`); return null }
  if (key === 'ssim' && (v < -1 || v > 1)) { problems.push(`${where}.ssim ${v} is outside [-1,1]`); return null }
  if (key === 'lpips' && v < 0) { problems.push(`${where}.lpips ${v} is negative`); return null }
  return v
}

function readReport(id, dir) {
  const path = join(dir, `${id}.json`)
  const entry = {id, path, problems: [], metrics: null, raw: null, sha256: null, state: 'valid', ignoredGpu: false}
  if (!existsSync(path)) { entry.state = 'missing'; entry.problems.push(`no report at ${show(path)}`); return entry }
  let text
  try { if (!statSync(path).isFile()) throw new Error('not a file'); text = readFileSync(path) } catch (e) {
    entry.state = 'invalid'; entry.problems.push(`cannot read ${show(path)}: ${e.message}`); return entry
  }
  entry.sha256 = sha256(text)
  let report
  try { report = JSON.parse(text.toString('utf8')) } catch (e) {
    entry.state = 'invalid'; entry.problems.push(`not JSON: ${e.message}`); return entry
  }
  if (!isObject(report)) { entry.state = 'invalid'; entry.problems.push('report is not an object'); return entry }
  const p = entry.problems
  if (report.model !== id) p.push(`model is ${JSON.stringify(report.model)}, expected ${id}`)
  for (const k of ['seed', 'width', 'height']) if (!Number.isSafeInteger(report[k])) p.push(`${k} must be an integer`)
  if (!isHex64(report.dataset)) p.push('dataset must be a 64-digit lowercase SHA-256')
  if (!isHex64(report.weightsSha256)) p.push('weightsSha256 must be a 64-digit lowercase SHA-256')
  if (!Number.isSafeInteger(report.weightBytes) || report.weightBytes <= 0) p.push(`weightBytes must be a positive integer, got ${JSON.stringify(report.weightBytes)}`)

  const frames = Array.isArray(report.frames) ? report.frames : null
  const values = []
  if (!frames || !frames.length) p.push('frames must be a non-empty array')
  else {
    const ids = new Set()
    frames.forEach((f, i) => {
      const where = `frames[${i}]`
      if (!isObject(f) || !Number.isSafeInteger(f.id)) { p.push(`${where}.id must be an integer`); return }
      if (ids.has(f.id)) p.push(`${where}.id ${f.id} repeats`)
      ids.add(f.id)
      const row = {}
      for (const k of ['psnr', 'ssim', 'lpips']) row[k] = metricValue(k, f[k], p, where)
      values.push(row)
    })
  }
  const mean = {}
  if (!isObject(report.mean)) p.push('mean must be an object')
  else for (const k of ['psnr', 'ssim', 'lpips']) mean[k] = metricValue(k, report.mean[k], p, 'mean')
  if (!p.length) {
    for (const k of ['psnr', 'ssim', 'lpips']) {
      const any = values.some((r) => r.psnr === Infinity)
      const recomputed = k === 'psnr' && any ? Infinity : values.reduce((s, r) => s + r[k], 0) / values.length
      const ok = recomputed === mean[k] || Math.abs(recomputed - mean[k]) <= 1e-9 * Math.max(1, Math.abs(recomputed))
      if (!ok) p.push(`mean.${k} ${mean[k]} disagrees with its ${values.length} frames (${recomputed})`)
    }
  }
  entry.ignoredGpu = report.gpu != null
  if (p.length) { entry.state = 'invalid'; return entry }
  entry.raw = {
    seed: report.seed, width: report.width, height: report.height, dataset: report.dataset,
    frames: report.frames, mean: report.mean, weightBytes: report.weightBytes,
    weightsSha256: report.weightsSha256, shaderSha256: report.shaderSha256 ?? null, method: report.method ?? null,
  }
  entry.frameIds = frames.map((f) => f.id)
  entry.trainIds = Array.isArray(report.trainIds) ? report.trainIds : null
  entry.metrics = {psnr: mean.psnr, ssim: mean.ssim, lpips: mean.lpips, bytes: report.weightBytes, mobileP95: null, desktopP95: null}
  return entry
}

function matchReports(entries, requested) {
  const valid = entries.filter((e) => e.state === 'valid')
  const groups = new Map()
  for (const e of valid) groups.set(e.raw.dataset, (groups.get(e.raw.dataset) ?? 0) + 1)
  let dataset = requested
  if (dataset === null && groups.size) {
    const ranked = [...groups].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) {
      throw new UsageError(`reports disagree on the dataset with no strict plurality (${ranked.map(([h, n]) => `${h.slice(0, 12)}×${n}`).join(', ')}). Pass --dataset`)
    }
    dataset = ranked[0][0]
  }
  const ref = valid.find((e) => e.raw.dataset === dataset)
  for (const e of valid) {
    const problems = []
    if (e.raw.dataset !== dataset) problems.push(`dataset ${e.raw.dataset.slice(0, 12)}… differs from matched ${String(dataset).slice(0, 12)}…`)
    else if (ref) {
      for (const k of ['seed', 'width', 'height']) if (e.raw[k] !== ref.raw[k]) problems.push(`${k} ${e.raw[k]} differs from matched ${ref.raw[k]}`)
      if (JSON.stringify(e.frameIds) !== JSON.stringify(ref.frameIds)) problems.push('held-out scene IDs differ from the matched set')
      if (e.trainIds && ref.trainIds && JSON.stringify(e.trainIds) !== JSON.stringify(ref.trainIds)) problems.push('training scene IDs differ from the matched set')
    }
    if (problems.length) { e.state = 'invalid'; e.problems.push(...problems); e.metrics = null }
  }
  return dataset ?? null
}

// ---- timing validation -------------------------------------------------------------------------

const quantile = (xs, q) => xs.toSorted((a, b) => a - b)[Math.ceil(q * xs.length) - 1]

function checkTiming(record, entry) {
  const p = []
  if (!isObject(record)) return {problems: ['timing record is not an object']}
  if (!['mobile', 'desktop'].includes(record.class)) p.push(`class must be "mobile" or "desktop", got ${JSON.stringify(record.class)}`)
  if (typeof record.device !== 'string' || !record.device.trim()) p.push('device must name the measured hardware')
  if (record.synthetic === true || record.estimated === true || record.simulated === true) p.push('synthetic, estimated or simulated timing is not accepted')
  if (!entry || entry.state !== 'valid') p.push('the architecture has no valid CPU report to bind to')
  else if (record.weightsSha256 !== entry.raw.weightsSha256) p.push('weightsSha256 does not match the CPU report weights')
  const gpu = record.gpu
  if (!isObject(gpu)) p.push('gpu must be the harness replay block')
  else {
    if (gpu.accepted !== true) p.push('gpu.accepted is not true')
    if (!(typeof gpu.p95Ms === 'number' && Number.isFinite(gpu.p95Ms) && gpu.p95Ms > 0)) p.push(`gpu.p95Ms must be a finite number above zero, got ${JSON.stringify(gpu.p95Ms)}`)
    if (gpu.webgl !== 0) p.push('gpu.webgl must be 0')
    if (!(typeof gpu.cv === 'number' && Number.isFinite(gpu.cv) && gpu.cv >= 0 && gpu.cv <= MAX_CV)) p.push(`gpu.cv must be within [0,${MAX_CV}]`)
    if (!(typeof gpu.maxAbs === 'number' && typeof gpu.tolerance === 'number' && gpu.maxAbs <= gpu.tolerance)) p.push('gpu.maxAbs must be within gpu.tolerance')
    const runs = gpu.runs
    if (!Array.isArray(runs) || runs.length !== 3 || !runs.every((r) => Array.isArray(r) && r.length === 200 && r.every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0))) {
      p.push('gpu.runs must hold 3 runs of 200 positive finite timestamps')
    } else if (typeof gpu.p95Ms === 'number' && quantile(runs.flat(), 0.95) !== gpu.p95Ms) p.push('gpu.p95Ms is not the 95th percentile of gpu.runs')
  }
  return {problems: p}
}

function loadTimings(file, entries) {
  const out = {records: [], problems: [], file: null, sha256: null}
  if (!file) return out
  const path = resolve(file)
  out.file = show(path)
  if (!existsSync(path)) throw new UsageError(`--timings ${file} does not exist`)
  const text = readFileSync(path)
  out.sha256 = sha256(text)
  let doc
  try { doc = JSON.parse(text.toString('utf8')) } catch (e) { throw new UsageError(`--timings is not JSON: ${e.message}`) }
  if (!isObject(doc) || doc.schema !== TIMINGS_SCHEMA || !Array.isArray(doc.timings)) throw new UsageError(`--timings must be ${TIMINGS_SCHEMA} with a timings array`)
  const byId = new Map(entries.map((e) => [e.id, e]))
  const seen = new Map()
  doc.timings.forEach((r, i) => {
    const key = isObject(r) ? `${r.model}/${r.class}` : `#${i}`
    seen.set(key, (seen.get(key) ?? 0) + 1)
  })
  doc.timings.forEach((r, i) => {
    const model = isObject(r) ? r.model : undefined
    if (!byId.has(model)) { out.problems.push({index: i, model: model ?? null, class: r?.class ?? null, reason: `unknown model ${JSON.stringify(model)}`}); return }
    const {problems} = checkTiming(r, byId.get(model))
    if (seen.get(`${r.model}/${r.class}`) > 1) problems.push('more than one timing for this model and class; none is used')
    if (problems.length) { out.problems.push({index: i, model, class: r.class ?? null, reason: problems.join('; ')}); return }
    out.records.push({model, class: r.class, p95Ms: r.gpu.p95Ms, device: r.device, runP95Ms: r.gpu.runP95Ms ?? null, cv: r.gpu.cv, adapter: r.gpu.adapter ?? null})
  })
  return out
}

// ---- dominance -------------------------------------------------------------------------------------

const cmpNum = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const cmpNullLast = (a, b) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : cmpNum(a, b))

// Deterministic quality order, best first: PSNR high, SSIM high, LPIPS low, then bytes low,
// mobile p95 low, desktop p95 low (unknown last, never zero), then id ascending.
function qualityOrder(a, b) {
  return cmpNum(b.metrics.psnr, a.metrics.psnr) || cmpNum(b.metrics.ssim, a.metrics.ssim) || cmpNum(a.metrics.lpips, b.metrics.lpips) ||
    cmpNum(a.metrics.bytes, b.metrics.bytes) || cmpNullLast(a.metrics.mobileP95, b.metrics.mobileP95) ||
    cmpNullLast(a.metrics.desktopP95, b.metrics.desktopP95) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function dominates(a, b, dims) {
  let strict = false
  for (const d of dims) {
    const x = a.metrics[d], y = b.metrics[d]
    if (x === null || y === null) return false
    const better = DIMENSIONS[d].dir === 'max' ? x > y : x < y
    const worse = DIMENSIONS[d].dir === 'max' ? x < y : x > y
    if (worse) return false
    if (better) strict = true
  }
  return strict
}

function analyseTier(tier, entries) {
  const reasons = (e) => {
    if (e.state !== 'valid') return {kind: 'excluded', reason: `no valid CPU report (${e.state})`}
    const gaps = tier.needs.filter((c) => e.metrics[c === 'mobile' ? 'mobileP95' : 'desktopP95'] === null)
    return gaps.length ? {kind: 'not-comparable', reason: `no verified ${gaps.join(' or ')} p95`} : null
  }
  const members = [], notComparable = [], excluded = []
  for (const e of entries) {
    const why = reasons(e)
    if (!why) members.push(e)
    else (why.kind === 'excluded' ? excluded : notComparable).push({id: e.id, reason: why.reason})
  }
  members.sort(qualityOrder)
  const dominatorsOf = new Map(members.map((m) => [m.id, members.filter((o) => o !== m && dominates(o, m, tier.dims)).map((o) => o.id)]))
  const frontier = members.filter((m) => dominatorsOf.get(m.id).length === 0).map((m) => m.id)
  const dominated = members.filter((m) => dominatorsOf.get(m.id).length).map((m) => {
    const all = dominatorsOf.get(m.id)
    // Dominance is transitive, so a frontier witness always exists. Best quality order picks it.
    return {id: m.id, witness: all.find((id) => frontier.includes(id)), dominatedBy: all}
  })
  const vector = (m) => tier.dims.map((d) => (m.metrics[d] === Infinity ? 'Infinity' : m.metrics[d])).join('|')
  const byVector = new Map()
  for (const m of members) byVector.set(vector(m), [...(byVector.get(vector(m)) ?? []), m.id])
  const ties = [...byVector.values()].filter((g) => g.length > 1)
  return {
    name: tier.name, proof: tier.proof, note: tier.note,
    dimensions: tier.dims.map((d) => ({key: d, direction: DIMENSIONS[d].dir})),
    members: members.map((m) => m.id), frontier, dominated, ties, notComparable, excluded,
  }
}

// ---- picks -----------------------------------------------------------------------------------------

const orderedBy = (entries, ...cmps) => entries.toSorted((a, b) => { for (const c of cmps) { const r = c(a, b); if (r) return r } return 0 })

function mobileDefault(entries, tiers, budgetMs) {
  const tier = tiers.mobile
  const byId = new Map(entries.map((e) => [e.id, e]))
  const result = {proof: 'verified mobile p95', budgetMs, budgetRule: 'mobile p95 <= budgetMs, inclusive', tier: 'mobile', pick: null, reason: null, eligible: [], eligibleFrontier: [], overBudget: [], unmeasuredDominators: []}
  if (!tier.members.length) {
    result.reason = 'no architecture has a verified mobile p95, so there is no verified mobile pick'
    return result
  }
  const members = tier.members.map((id) => byId.get(id))
  result.eligible = members.filter((m) => m.metrics.mobileP95 <= budgetMs).map((m) => m.id)
  result.overBudget = members.filter((m) => !(m.metrics.mobileP95 <= budgetMs)).map((m) => ({id: m.id, mobileP95: m.metrics.mobileP95}))
  result.eligibleFrontier = result.eligible.filter((id) => tier.frontier.includes(id))
  if (!result.eligibleFrontier.length) {
    result.reason = `no nondominated architecture has a verified mobile p95 <= ${budgetMs} ms`
    return result
  }
  const best = orderedBy(result.eligibleFrontier.map((id) => byId.get(id)), qualityOrder)[0]
  result.pick = best.id
  result.reason = `best quality among ${result.eligibleFrontier.length} eligible nondominated mobile-tier architecture(s)`
  const qs = tiers['quality-size']
  result.unmeasuredDominators = qs.dominated.filter((d) => d.id === best.id).flatMap((d) => d.dominatedBy)
    .filter((id) => byId.get(id).metrics.mobileP95 === null)
  return result
}

function warningsFor(entry, budgetMs, tiers) {
  const w = []
  const {mobileP95, desktopP95} = entry.metrics
  if (mobileP95 === null) w.push({code: 'NO_MOBILE_PROOF', message: `${entry.id} has no verified mobile p95. Mobile budget ${budgetMs} ms is unproven.`})
  else if (!(mobileP95 <= budgetMs)) w.push({code: 'OVER_BUDGET', message: `${entry.id} mobile p95 ${mobileP95} ms exceeds the ${budgetMs} ms budget.`})
  if (desktopP95 === null) w.push({code: 'NO_DESKTOP_PROOF', message: `${entry.id} has no verified desktop p95.`})
  for (const tier of TIERS) {
    const t = tiers[tier.name]
    const d = t.dominated.find((x) => x.id === entry.id)
    if (d) w.push({code: 'DOMINATED', message: `${entry.id} is dominated in tier ${tier.name} by ${d.witness}${d.dominatedBy.length > 1 ? ` (all: ${d.dominatedBy.join(', ')})` : ''}.`})
  }
  if (mobileP95 === null) w.push({code: 'PROVISIONAL_ONLY', message: 'Only the provisional CPU quality/size frontier supports this pick.'})
  return w
}

function choose(mode, entries, tiers, budgetMs, auto) {
  const valid = entries.filter((e) => e.state === 'valid')
  const base = {mode, selected: null, basis: null, warnings: [], matchesMobileDefault: false}
  if (mode === 'auto') {
    base.selected = auto.pick
    base.basis = auto.reason
    return base
  }
  let chosen = null
  if (mode === 'smallest') {
    chosen = orderedBy(valid, (a, b) => cmpNum(a.metrics.bytes, b.metrics.bytes), qualityOrder)[0] ?? null
    base.basis = 'fewest weight bytes over every valid CPU report, ties by quality order'
  } else if (mode === 'desktop-max') {
    chosen = orderedBy(valid, qualityOrder)[0] ?? null
    base.basis = 'best quality over every valid CPU report, ignoring the mobile budget'
  } else {
    chosen = valid.find((e) => e.id === mode) ?? null
    base.basis = `explicit architecture ${mode}`
    if (!chosen) {
      base.warnings.push({code: 'NO_VALID_REPORT', message: `${mode} has no valid CPU report, so it cannot be picked.`})
      return base
    }
  }
  if (chosen) {
    base.selected = chosen.id
    base.warnings = warningsFor(chosen, budgetMs, tiers)
    base.matchesMobileDefault = auto.pick === chosen.id
  }
  return base
}

// ---- output ----------------------------------------------------------------------------------------

const fmt = (v) => (v === null ? 'missing' : v === Infinity || v === 'Infinity' ? 'Infinity' : Number(v.toPrecision(9)).toString())

function render(model) {
  const {candidates, tiers, inputs} = model
  const L = []
  const pad = (s, n) => String(s).padEnd(n)
  const padL = (s, n) => String(s).padStart(n)
  const valid = candidates.filter((c) => c.state === 'valid').length
  L.push(`Relic architecture Pareto · matched CPU still-image denoising, ${inputs.heldOutScenes ?? '?'} held-out scenes · dataset ${inputs.dataset ? inputs.dataset.slice(0, 12) + '…' : 'none'}`)
  L.push(`Reports: ${inputs.reports} (${valid}/${candidates.length} valid) · Timings: ${inputs.timings ?? 'none supplied'} · mobile budget ${inputs.budgetMs} ms (inclusive) · pick ${inputs.pick}`)
  L.push('Objectives: max PSNR, max SSIM, min LPIPS, min bytes, min mobile p95, min desktop p95. Exact comparison, no tolerance.')
  L.push('')
  L.push('RAW METRICS (mean over held-out scenes; "missing" timing is unknown, never zero)')
  const w = Math.max(12, ...candidates.map((c) => c.id.length))
  L.push(`${pad('id', w)}  ${padL('PSNR dB', 12)}  ${padL('SSIM', 12)}  ${padL('LPIPS', 12)}  ${padL('bytes', 10)}  ${padL('mobile p95', 12)}  ${padL('desktop p95', 12)}`)
  for (const c of candidates) {
    if (c.state !== 'valid') { L.push(`${pad(c.id, w)}  ${c.state.toUpperCase()}: ${c.problems.join('; ')}`); continue }
    const m = c.metrics
    L.push(`${pad(c.id, w)}  ${padL(fmt(m.psnr), 12)}  ${padL(fmt(m.ssim), 12)}  ${padL(fmt(m.lpips), 12)}  ${padL(m.bytes, 10)}  ${padL(fmt(m.mobileP95), 12)}  ${padL(fmt(m.desktopP95), 12)}`)
  }
  for (const tier of TIERS) {
    const t = tiers[tier.name]
    L.push('')
    L.push(`TIER ${t.name} · proof: ${t.proof} · dimensions: ${t.dimensions.map((d) => `${d.direction === 'max' ? 'max' : 'min'} ${DIMENSIONS[d.key].label}`).join(', ')}`)
    L.push(`  ${t.note}`)
    if (!t.members.length) L.push(`  EMPTY: ${t.name === 'quality-size' ? 'no valid CPU report' : 'no architecture qualifies, so nothing is ranked in this tier'}`)
    for (const c of candidates) {
      const d = t.dominated.find((x) => x.id === c.id)
      const nc = t.notComparable.find((x) => x.id === c.id) ?? t.excluded.find((x) => x.id === c.id)
      let status
      if (d) status = `DOMINATED by ${d.witness}${d.dominatedBy.length > 1 ? ` (also ${d.dominatedBy.filter((x) => x !== d.witness).join(', ')})` : ''}`
      else if (t.frontier.includes(c.id)) {
        const tie = t.ties.find((g) => g.includes(c.id))
        status = `PARETO_OPTIMAL${tie ? ` (exact tie with ${tie.filter((x) => x !== c.id).join(', ')})` : ''}`
      } else status = `NOT_COMPARABLE: ${nc.reason}`
      L.push(`  ${pad(c.id, w)}  ${status}`)
    }
  }
  const md = model.mobileDefault
  L.push('')
  L.push(`MOBILE DEFAULT (independent of --pick): ${md.pick ?? 'null'}`)
  L.push(`  ${md.reason}${md.pick ? ` · mobile p95 ${fmt(candidates.find((c) => c.id === md.pick).metrics.mobileP95)} ms <= ${md.budgetMs} ms` : ''}`)
  if (md.overBudget.length) L.push(`  over budget: ${md.overBudget.map((o) => `${o.id} ${fmt(o.mobileP95)} ms`).join(', ')}`)
  if (md.unmeasuredDominators.length) L.push(`  caution: quality-size-dominated by ${md.unmeasuredDominators.join(', ')}, which have no mobile timing`)
  const lead = model.provisionalLead
  L.push(`PROVISIONAL quality/size lead (not a mobile pick, no timing proof): ${lead ?? 'null'}`)
  const pk = model.pick
  L.push('')
  L.push(`PICK ${pk.mode}: ${pk.selected ?? 'null'} (${pk.basis ?? 'none'})${pk.matchesMobileDefault ? ' · same as mobile default' : ''}`)
  for (const x of pk.warnings) L.push(`  WARNING ${x.code}: ${x.message}`)
  if (model.timingProblems.length) {
    L.push('')
    L.push('TIMINGS REJECTED (treated as missing)')
    for (const t of model.timingProblems) L.push(`  ${t.model ?? '?'}/${t.class ?? '?'}: ${t.reason}`)
  }
  const unclassified = candidates.filter((c) => c.ignoredGpuBlock).map((c) => c.id)
  if (unclassified.length) L.push(`\nNOTE: ${unclassified.join(', ')} carry a report gpu block with no device class. It is not used as mobile or desktop timing.`)
  return L.join('\n')
}

// ---- main ------------------------------------------------------------------------------------------

function main(argv) {
  const ids = registryIds()
  const opts = parseArguments(argv, ids)
  if (opts.help) { console.log(HELP); return 0 }
  const reportsDir = resolve(opts.reports)
  const entries = ids.map((id) => readReport(id, reportsDir))
  const dataset = matchReports(entries, opts.dataset)
  const timings = loadTimings(opts.timings, entries)
  const byId = new Map(entries.map((e) => [e.id, e]))
  for (const r of timings.records) byId.get(r.model).metrics[r.class === 'mobile' ? 'mobileP95' : 'desktopP95'] = r.p95Ms
  for (const e of entries) e.timing = {mobile: null, desktop: null}
  for (const r of timings.records) byId.get(r.model).timing[r.class] = {p95Ms: r.p95Ms, device: r.device, adapter: r.adapter, runP95Ms: r.runP95Ms, cv: r.cv}
  const tiers = Object.fromEntries(TIERS.map((t) => [t.name, analyseTier(t, entries)]))
  const auto = mobileDefault(entries, tiers, opts.budgetMs)
  const pick = choose(opts.pick, entries, tiers, opts.budgetMs, auto)
  const lead = tiers['quality-size'].members.length ? orderedBy(tiers['quality-size'].frontier.map((id) => byId.get(id)), qualityOrder)[0].id : null
  const candidates = entries.map((e) => ({
    id: e.id, state: e.state, problems: e.problems, report: show(e.path), reportSha256: e.sha256,
    raw: e.raw, metrics: e.metrics ? Object.fromEntries(Object.entries(e.metrics).map(([k, v]) => [k, v === Infinity ? 'Infinity' : v])) : null,
    timing: e.timing, ignoredGpuBlock: e.ignoredGpu,
    tiers: Object.fromEntries(TIERS.map((t) => {
      const T = tiers[t.name], d = T.dominated.find((x) => x.id === e.id)
      return [t.name, d ? {status: 'DOMINATED', witness: d.witness, dominatedBy: d.dominatedBy}
        : T.frontier.includes(e.id) ? {status: 'PARETO_OPTIMAL'}
        : {status: 'NOT_COMPARABLE', reason: (T.notComparable.find((x) => x.id === e.id) ?? T.excluded.find((x) => x.id === e.id)).reason}]
    })),
  }))
  const model = {
    schema: SCHEMA,
    inputs: {
      registry: ids, reports: show(reportsDir), dataset, heldOutScenes: entries.find((e) => e.state === 'valid')?.frameIds.length ?? null,
      timings: timings.file, timingsSha256: timings.sha256, budgetMs: opts.budgetMs, pick: opts.pick,
      comparison: 'exact IEEE-754 on serialized values, no tolerance',
      qualityOrder: ['psnr desc', 'ssim desc', 'lpips asc', 'bytes asc', 'mobileP95 asc (unknown last)', 'desktopP95 asc (unknown last)', 'id asc'],
    },
    complete: entries.every((e) => e.state === 'valid'),
    candidates,
    tiers,
    frontier: Object.fromEntries(TIERS.map((t) => [t.name, tiers[t.name].frontier])),
    dominated: Object.fromEntries(TIERS.map((t) => [t.name, tiers[t.name].dominated])),
    provisionalLead: lead,
    mobileDefault: auto,
    pick,
    timingProblems: timings.problems,
  }
  const outDir = resolve(opts.out)
  const outFile = join(outDir, 'pareto.json')
  console.log(render(model))
  try {
    mkdirSync(dirname(outFile), {recursive: true})
    writeFileSync(outFile, JSON.stringify(model, null, 2) + '\n')
  } catch (e) {
    console.error(`relic pareto: cannot write ${outFile}: ${e.message}`)
    return 1
  }
  console.log(`\nWrote ${outFile}`)
  return model.complete ? 0 : 3
}

try { process.exitCode = main(process.argv.slice(2)) } catch (e) {
  if (!(e instanceof UsageError)) throw e
  console.error(`relic h2h arch --pareto: ${e.message}\n${HELP}`)
  process.exitCode = 2
}
