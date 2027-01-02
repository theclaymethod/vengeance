// Shared rsp-v1 sample-pack writer, inspector, verifier, and deterministic samplers.
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdir, readFile, readdir, stat, writeFile} from 'node:fs/promises'
import os from 'node:os'
import {basename, join, resolve} from 'node:path'

export const RSP_SCHEMA = 'rsp-v1'
export const PROVENANCE_SCHEMA = 'relic-provenance-v1'

const isHex64 = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)

export const SPLIT_NAMES = Object.freeze({
  0: 'train',
  1: 'val',
  2: 'heldout_path',
  3: 'heldout_light',
  4: 'heldout_asset',
})

export const SPLIT_CODES = Object.freeze({
  train: 0,
  val: 1,
  heldout_path: 2,
  heldout_light: 3,
  heldout_asset: 4,
})

export const REQUIRED_BINARY_FILES = Object.freeze([
  'features.f32',
  'base.f32',
  'target.f32',
  'importance.f32',
  'splits.bin',
])

export class AdapterError extends Error {
  constructor(code, adapter, message, details = {}) {
    super(message)
    this.name = 'AdapterError'
    this.code = code
    this.adapter = adapter
    this.details = details
  }
  toJSON() {
    return {
      ok: false,
      error: {
        code: this.code,
        adapter: this.adapter,
        message: this.message,
        details: this.details,
      },
    }
  }
}

export function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

export async function sha256File(filePath) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

export function computeSampleSha256(digests) {
  const hash = createHash('sha256')
  for (const name of REQUIRED_BINARY_FILES) {
    hash.update(`${name}:${digests?.[name] ?? ''}\n`)
  }
  return hash.digest('hex')
}

/**
 * Build a canonical relic-provenance-v1 honesty receipt (modeled on astro-sim's
 * frame.provenance.to_json()) for every rsp-v1 sidecar manifest.
 */
export function buildProvenance({
  teacher,
  version = '1.0.0',
  seed = 42,
  sample_count,
  input_dim,
  output_dim,
  digests,
  analytic_base_sha256,
  provenance = {},
}) {
  const extra = provenance && typeof provenance === 'object' ? {...provenance} : {}
  const inferredRecipe =
    extra.recipe ??
    (extra.source_wgsl ? basename(extra.source_wgsl)
      : extra.source_shader ? basename(extra.source_shader)
      : extra.source_artifact ? basename(extra.source_artifact)
      : 'default')
  const inferredBackend =
    extra.backend ??
    (teacher === 'wgsl' || teacher === 'self-distill' ? 'metal' : 'pack')
  const inferredSourceSha =
    isHex64(extra.source_sha256)
      ? extra.source_sha256
      : (isHex64(analytic_base_sha256) ? analytic_base_sha256 : digests['target.f32'])
  const sampleSha = computeSampleSha256(digests)
  const generatedAt =
    typeof extra.generated_at === 'string' && !Number.isNaN(Date.parse(extra.generated_at))
      ? extra.generated_at
      : new Date().toISOString()

  return {
    ...extra,
    schema: PROVENANCE_SCHEMA,
    teacher: String(teacher),
    teacher_version: String(extra.teacher_version ?? version ?? '1.0.0'),
    recipe: String(inferredRecipe),
    seed,
    host: String(extra.host ?? os.hostname()),
    backend: String(inferredBackend),
    sample_count,
    input_dim,
    output_dim,
    sample_sha256: sampleSha,
    source_sha256: inferredSourceSha,
    generated_at: generatedAt,
  }
}

// Deterministic Halton/radical-inverse low-discrepancy sequence with Cranley-Patterson seed shift.
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53]

function radicalInverse(index, base) {
  let result = 0
  let f = 1 / base
  let i = index
  while (i > 0) {
    result += f * (i % base)
    i = Math.floor(i / base)
    f /= base
  }
  return result
}

function splitmix32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x9e3779b9) >>> 0
    let t = a ^ (a >>> 16)
    t = Math.imul(t, 0x21f0aaad)
    t = t ^ (t >>> 15)
    t = Math.imul(t, 0x735a2d97)
    return ((t ^ (t >>> 15)) >>> 0) / 4294967296
  }
}

export function generateLowDiscrepancySamples(count, dim, seed = 42) {
  const rng = splitmix32(seed)
  const shifts = new Float64Array(dim)
  for (let d = 0; d < dim; d++) shifts[d] = rng()
  const out = new Float32Array(count * dim)
  for (let i = 0; i < count; i++) {
    for (let d = 0; d < dim; d++) {
      const base = PRIMES[d % PRIMES.length]
      const v = (radicalInverse(i + 1, base) + shifts[d]) % 1
      out[i * dim + d] = v
    }
  }
  return out
}

/**
 * Partition N samples into disjoint splits with explicit split keys so held-out
 * views/lights/paths never overlap train/val.
 */
export function assignDisjointSplits(count, ratios = {train: 0.7, val: 0.15, heldout_path: 0.1, heldout_light: 0.05}) {
  const splits = new Uint8Array(count)
  const counts = {train: 0, val: 0, heldout_path: 0, heldout_light: 0, heldout_asset: 0}
  const keys = {train: [], val: [], heldout_path: [], heldout_light: [], heldout_asset: []}

  // Partition into 20 deterministic strata (keys s00..s19) with zero overlap across splits.
  const numStrata = Math.min(20, Math.max(4, count))
  const trainCut = Math.max(1, Math.round(numStrata * (ratios.train ?? 0.7)))
  const valCut = Math.max(trainCut + 1, Math.round(numStrata * ((ratios.train ?? 0.7) + (ratios.val ?? 0.15))))
  const pathCut = Math.max(valCut + 1, Math.round(numStrata * ((ratios.train ?? 0.7) + (ratios.val ?? 0.15) + (ratios.heldout_path ?? 0.1))))

  const stratumSplit = new Uint8Array(numStrata)
  for (let s = 0; s < numStrata; s++) {
    let code = SPLIT_CODES.train
    if (s >= pathCut && pathCut < numStrata) code = SPLIT_CODES.heldout_light
    else if (s >= valCut && valCut < numStrata) code = SPLIT_CODES.heldout_path
    else if (s >= trainCut && trainCut < numStrata) code = SPLIT_CODES.val
    // Guarantee at least one heldout stratum if numStrata >= 2
    if (s === numStrata - 1 && code < SPLIT_CODES.heldout_path) code = SPLIT_CODES.heldout_path
    stratumSplit[s] = code
    const name = SPLIT_NAMES[code]
    keys[name].push(`stratum_${String(s).padStart(2, '0')}`)
  }

  for (let i = 0; i < count; i++) {
    const s = Math.min(numStrata - 1, Math.floor((i * numStrata) / count))
    const code = stratumSplit[s]
    splits[i] = code
    counts[SPLIT_NAMES[code]]++
  }

  // Ensure train and at least one heldout split are non-empty when count >= 2
  if (count >= 2 && counts.train === 0) {
    splits[0] = SPLIT_CODES.train
    counts.train++
  }
  const heldoutTotal = counts.heldout_path + counts.heldout_light + counts.heldout_asset
  if (count >= 2 && heldoutTotal === 0) {
    const old = SPLIT_NAMES[splits[count - 1]]
    counts[old]--
    splits[count - 1] = SPLIT_CODES.heldout_path
    counts.heldout_path++
    if (!keys.heldout_path.length) keys.heldout_path.push('stratum_heldout_fallback')
  }

  return {splits, counts, keys}
}

export function computeResidualImportance(baseF32, targetF32, targetDim, floor = 0.05) {
  const n = Math.floor(targetF32.length / targetDim)
  const imp = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) {
    let mse = 0
    for (let d = 0; d < targetDim; d++) {
      const diff = targetF32[i * targetDim + d] - baseF32[i * targetDim + d]
      mse += diff * diff
    }
    const w = Math.sqrt(mse / targetDim) + floor
    imp[i] = w
    sum += w
  }
  const mean = sum > 0 ? sum / n : 1
  for (let i = 0; i < n; i++) imp[i] /= mean
  return imp
}

export function encodePPM(width, height, rgbFloat) {
  const header = Buffer.from(`P6\n${width} ${height}\n255\n`, 'ascii')
  const pixels = Buffer.alloc(width * height * 3)
  for (let i = 0; i < width * height * 3; i++) {
    const v = Math.max(0, Math.min(1, rgbFloat[i]))
    pixels[i] = Math.round(v * 255)
  }
  return Buffer.concat([header, pixels])
}

export async function writeRspPack(outDir, payload) {
  const absOut = resolve(outDir)
  const refDir = join(absOut, 'ref_hi')
  await mkdir(refDir, {recursive: true})

  const {
    teacher,
    version = '1.0.0',
    seed = 42,
    units = {length: 'm', angle: 'rad', radiance: 'linear_rgb', time: 's'},
    coord_frame = 'normalized-xyzw',
    feature_spec,
    target_spec,
    analytic_base_id = 'zero',
    analytic_base_sha256,
    byte_budget_hint = 3848,
    features,
    base,
    target,
    importance,
    splits,
    split_counts,
    split_keys,
    plates = [],
    provenance = {},
  } = payload

  const featBuf = Buffer.from(features.buffer, features.byteOffset, features.byteLength)
  const baseBuf = Buffer.from(base.buffer, base.byteOffset, base.byteLength)
  const targetBuf = Buffer.from(target.buffer, target.byteOffset, target.byteLength)
  const impBuf = Buffer.from(importance.buffer, importance.byteOffset, importance.byteLength)
  const splitBuf = Buffer.from(splits.buffer, splits.byteOffset, splits.byteLength)

  await Promise.all([
    writeFile(join(absOut, 'features.f32'), featBuf),
    writeFile(join(absOut, 'base.f32'), baseBuf),
    writeFile(join(absOut, 'target.f32'), targetBuf),
    writeFile(join(absOut, 'importance.f32'), impBuf),
    writeFile(join(absOut, 'splits.bin'), splitBuf),
  ])

  const refPlates = {}
  if (plates.length === 0) {
    // Emit a minimal deterministic summary plate if the caller didn't supply visual plates
    const fallback = Buffer.from(JSON.stringify({
      schema: 'rsp-v1-plate',
      teacher,
      seed,
      num_samples: splits.length,
    }, null, 2) + '\n')
    await writeFile(join(refDir, 'plate_000.json'), fallback)
    refPlates['plate_000.json'] = sha256Buffer(fallback)
  } else {
    for (const plate of plates) {
      const name = basename(plate.name)
      const buf = Buffer.isBuffer(plate.data) ? plate.data : Buffer.from(plate.data)
      await writeFile(join(refDir, name), buf)
      refPlates[name] = sha256Buffer(buf)
    }
  }

  const digests = {
    'features.f32': sha256Buffer(featBuf),
    'base.f32': sha256Buffer(baseBuf),
    'target.f32': sha256Buffer(targetBuf),
    'importance.f32': sha256Buffer(impBuf),
    'splits.bin': sha256Buffer(splitBuf),
  }

  const resolvedBaseSha = analytic_base_sha256 ?? digests['base.f32']
  const canonicalProvenance = buildProvenance({
    teacher,
    version,
    seed,
    sample_count: splits.length,
    input_dim: feature_spec?.dim,
    output_dim: target_spec?.dim,
    digests,
    analytic_base_sha256: resolvedBaseSha,
    provenance,
  })

  const manifest = {
    schema: RSP_SCHEMA,
    teacher,
    version,
    seed,
    units,
    coord_frame,
    num_samples: splits.length,
    feature_spec: {
      dtype: 'f32',
      ...feature_spec,
    },
    target_spec: {
      dtype: 'f32',
      residual_space: 'target_minus_base',
      ...target_spec,
    },
    analytic_base_id,
    analytic_base_sha256: resolvedBaseSha,
    byte_budget_hint,
    splits: {
      codes: SPLIT_NAMES,
      counts: split_counts,
      keys: split_keys,
    },
    ref_hi: {
      dir: 'ref_hi',
      plates: refPlates,
    },
    digests,
    provenance: canonicalProvenance,
  }

  await writeFile(join(absOut, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  return {outDir: absOut, manifest}
}

/**
 * Zero-load header/digest/split/stats inspection of an rsp-v1 pack.
 */
export async function inspectRspPack(packDir) {
  const absDir = resolve(packDir)
  const manifestPath = join(absDir, 'manifest.json')
  const raw = await readFile(manifestPath, 'utf8')
  const manifest = JSON.parse(raw)

  const fileStats = {}
  for (const name of REQUIRED_BINARY_FILES) {
    const p = join(absDir, name)
    try {
      const s = await stat(p)
      fileStats[name] = {exists: true, bytes: s.size, expected_sha256: manifest.digests?.[name] ?? null}
    } catch {
      fileStats[name] = {exists: false, bytes: 0, expected_sha256: manifest.digests?.[name] ?? null}
    }
  }

  let refHiFiles = []
  try {
    refHiFiles = (await readdir(join(absDir, 'ref_hi'))).sort()
  } catch {
    refHiFiles = []
  }

  return {
    pack_dir: absDir,
    schema: manifest.schema,
    teacher: manifest.teacher,
    version: manifest.version,
    seed: manifest.seed,
    units: manifest.units,
    coord_frame: manifest.coord_frame,
    num_samples: manifest.num_samples,
    feature_spec: manifest.feature_spec,
    target_spec: manifest.target_spec,
    analytic_base_id: manifest.analytic_base_id,
    analytic_base_sha256: manifest.analytic_base_sha256,
    byte_budget_hint: manifest.byte_budget_hint,
    splits: manifest.splits?.counts ?? null,
    ref_hi_plates: refHiFiles,
    files: fileStats,
    provenance: manifest.provenance ?? null,
  }
}

/**
 * Strict rsp-v1 invariant verifier. Returns { ok, errors, summary }.
 */
export async function verifyRspPack(packDir) {
  const absDir = resolve(packDir)
  const errors = []
  const need = (ok, msg) => { if (!ok) errors.push(msg) }

  let manifest
  try {
    manifest = JSON.parse(await readFile(join(absDir, 'manifest.json'), 'utf8'))
  } catch (err) {
    return {ok: false, errors: [`manifest.json unreadable or invalid JSON: ${err.message}`], summary: null}
  }

  // 1. Required manifest fields
  need(manifest.schema === RSP_SCHEMA, `manifest.schema must be "${RSP_SCHEMA}", got ${JSON.stringify(manifest.schema)}`)
  need(typeof manifest.teacher === 'string' && manifest.teacher.trim().length > 0, 'manifest.teacher must be a non-empty string')
  need(typeof manifest.version === 'string' && manifest.version.trim().length > 0, 'manifest.version must be a non-empty string')
  need(Number.isInteger(manifest.seed), 'manifest.seed must be an integer')
  need(manifest.units !== undefined && manifest.units !== null &&
    ((typeof manifest.units === 'string' && manifest.units.trim().length > 0) ||
     (typeof manifest.units === 'object' && Object.keys(manifest.units).length > 0)),
    'manifest.units must be a non-empty string or object')
  need(typeof manifest.coord_frame === 'string' && manifest.coord_frame.trim().length > 0, 'manifest.coord_frame must be a non-empty string')
  need(Number.isInteger(manifest.feature_spec?.dim) && manifest.feature_spec.dim > 0, 'manifest.feature_spec.dim must be a positive integer')
  need(Number.isInteger(manifest.target_spec?.dim) && manifest.target_spec.dim > 0, 'manifest.target_spec.dim must be a positive integer')
  need(typeof manifest.analytic_base_id === 'string' && manifest.analytic_base_id.trim().length > 0, 'manifest.analytic_base_id must be a non-empty string')
  need(isHex64(manifest.analytic_base_sha256), 'manifest.analytic_base_sha256 must be a 64-char lowercase hex SHA-256')
  const budgetValid = (Number.isInteger(manifest.byte_budget_hint) && manifest.byte_budget_hint > 0) ||
    (Array.isArray(manifest.byte_budget_hint) && manifest.byte_budget_hint.length > 0 && manifest.byte_budget_hint.every(b => Number.isInteger(b) && b > 0))
  need(budgetValid, 'manifest.byte_budget_hint must be a positive integer or array of positive integers')
  need(manifest.digests && typeof manifest.digests === 'object', 'manifest.digests must be an object')

  const featDim = manifest.feature_spec?.dim ?? 0
  const targetDim = manifest.target_spec?.dim ?? 0

  // 2. Binary file presence, byte sizes, and SHA-256 digests
  const buffers = {}
  const actualDigests = {}
  for (const name of REQUIRED_BINARY_FILES) {
    const p = join(absDir, name)
    let buf
    try {
      buf = await readFile(p)
    } catch {
      errors.push(`Missing required file: ${name}`)
      continue
    }
    buffers[name] = buf
    const actual = sha256Buffer(buf)
    actualDigests[name] = actual
    const expected = manifest.digests?.[name]
    need(isHex64(expected), `manifest.digests["${name}"] must be a 64-char hex SHA-256`)
    if (isHex64(expected)) {
      need(actual === expected, `SHA-256 mismatch for ${name}: expected ${expected}, got ${actual}`)
    }
  }

  let N = 0
  if (buffers['splits.bin']) {
    N = buffers['splits.bin'].length
    need(N > 0, 'splits.bin must be non-empty (N > 0)')
    if (manifest.num_samples !== undefined) {
      need(manifest.num_samples === N, `manifest.num_samples (${manifest.num_samples}) != splits.bin length (${N})`)
    }
  }

  if (N > 0 && featDim > 0 && buffers['features.f32']) {
    const expectedBytes = N * featDim * 4
    need(buffers['features.f32'].length === expectedBytes,
      `features.f32 byte size ${buffers['features.f32'].length} != N*D_in*4 (${expectedBytes})`)
  }
  if (N > 0 && targetDim > 0 && buffers['base.f32']) {
    const expectedBytes = N * targetDim * 4
    need(buffers['base.f32'].length === expectedBytes,
      `base.f32 byte size ${buffers['base.f32'].length} != N*D_out*4 (${expectedBytes})`)
  }
  if (N > 0 && targetDim > 0 && buffers['target.f32']) {
    const expectedBytes = N * targetDim * 4
    need(buffers['target.f32'].length === expectedBytes,
      `target.f32 byte size ${buffers['target.f32'].length} != N*D_out*4 (${expectedBytes})`)
  }
  if (N > 0 && buffers['importance.f32']) {
    const expectedBytes = N * 4
    need(buffers['importance.f32'].length === expectedBytes,
      `importance.f32 byte size ${buffers['importance.f32'].length} != N*4 (${expectedBytes})`)
  }

  // 3. Numerical invariants: zero NaN/Inf, finite target-base, non-negative importance
  const asF32 = buf => new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4))
  let residualRms = 0
  if (buffers['features.f32'] && buffers['features.f32'].length % 4 === 0) {
    const arr = asF32(buffers['features.f32'])
    let bad = 0
    for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) bad++
    need(bad === 0, `features.f32 contains ${bad} NaN/Inf value(s)`)
  }
  if (buffers['base.f32'] && buffers['base.f32'].length % 4 === 0 &&
      buffers['target.f32'] && buffers['target.f32'].length % 4 === 0) {
    const baseArr = asF32(buffers['base.f32'])
    const targetArr = asF32(buffers['target.f32'])
    let badBase = 0, badTarget = 0, badRes = 0
    let sumSq = 0
    const len = Math.min(baseArr.length, targetArr.length)
    for (let i = 0; i < baseArr.length; i++) if (!Number.isFinite(baseArr[i])) badBase++
    for (let i = 0; i < targetArr.length; i++) if (!Number.isFinite(targetArr[i])) badTarget++
    for (let i = 0; i < len; i++) {
      const diff = targetArr[i] - baseArr[i]
      if (!Number.isFinite(diff)) badRes++
      else sumSq += diff * diff
    }
    need(badBase === 0, `base.f32 contains ${badBase} NaN/Inf value(s)`)
    need(badTarget === 0, `target.f32 contains ${badTarget} NaN/Inf value(s)`)
    need(badRes === 0, `target - base contains ${badRes} non-finite value(s)`)
    if (len > 0) residualRms = Math.sqrt(sumSq / len)
  }
  if (buffers['importance.f32'] && buffers['importance.f32'].length % 4 === 0) {
    const imp = asF32(buffers['importance.f32'])
    let bad = 0, neg = 0
    for (let i = 0; i < imp.length; i++) {
      if (!Number.isFinite(imp[i])) bad++
      else if (imp[i] < 0) neg++
    }
    need(bad === 0, `importance.f32 contains ${bad} NaN/Inf value(s)`)
    need(neg === 0, `importance.f32 contains ${neg} negative value(s)`)
  }

  // 4. Split invariants: valid codes 0..4, non-empty train + at least one heldout_*, zero split-key overlap
  const observedCounts = {train: 0, val: 0, heldout_path: 0, heldout_light: 0, heldout_asset: 0}
  if (buffers['splits.bin']) {
    const sp = buffers['splits.bin']
    let invalidCode = 0
    for (let i = 0; i < sp.length; i++) {
      const c = sp[i]
      if (c > 4) invalidCode++
      else observedCounts[SPLIT_NAMES[c]]++
    }
    need(invalidCode === 0, `splits.bin contains ${invalidCode} invalid split code(s) outside 0..4`)
    need(observedCounts.train > 0, 'splits.bin must have at least one train (0) sample')
    const heldoutCount = observedCounts.heldout_path + observedCounts.heldout_light + observedCounts.heldout_asset
    need(heldoutCount > 0, 'splits.bin must have at least one heldout_* (2, 3, or 4) sample')

    if (manifest.splits?.counts) {
      for (const name of Object.values(SPLIT_NAMES)) {
        if (manifest.splits.counts[name] !== undefined) {
          need(manifest.splits.counts[name] === observedCounts[name],
            `manifest.splits.counts.${name} (${manifest.splits.counts[name]}) != observed (${observedCounts[name]})`)
        }
      }
    }
  }

  const splitKeys = manifest.splits?.keys
  need(splitKeys && typeof splitKeys === 'object', 'manifest.splits.keys must record split keys for overlap checking')
  if (splitKeys && typeof splitKeys === 'object') {
    const seenKeys = new Map()
    for (const [splitName, list] of Object.entries(splitKeys)) {
      if (!Array.isArray(list)) {
        errors.push(`manifest.splits.keys.${splitName} must be an array`)
        continue
      }
      for (const k of list) {
        const keyStr = String(k)
        if (seenKeys.has(keyStr)) {
          errors.push(`Split-key overlap detected: "${keyStr}" appears in both "${seenKeys.get(keyStr)}" and "${splitName}"`)
        } else {
          seenKeys.set(keyStr, splitName)
        }
      }
    }
  }

  // 5. ref_hi/ directory & frozen plate hashes
  const refDir = join(absDir, 'ref_hi')
  let refDirOk = false
  try {
    refDirOk = (await stat(refDir)).isDirectory()
  } catch {
    refDirOk = false
  }
  need(refDirOk, 'ref_hi/ directory is missing')

  const plates = manifest.ref_hi?.plates
  need(plates && typeof plates === 'object' && Object.keys(plates).length > 0,
    'manifest.ref_hi.plates must record at least one frozen plate hash')
  if (refDirOk && plates && typeof plates === 'object') {
    for (const [plateName, expectedHash] of Object.entries(plates)) {
      need(isHex64(expectedHash), `manifest.ref_hi.plates["${plateName}"] must be a 64-char hex SHA-256`)
      const platePath = join(refDir, plateName)
      try {
        const actual = await sha256File(platePath)
        need(actual === expectedHash, `ref_hi/${plateName} SHA-256 mismatch: expected ${expectedHash}, got ${actual}`)
      } catch {
        errors.push(`Missing frozen plate file: ref_hi/${plateName}`)
      }
    }
  }

  // 6. Canonical provenance honesty receipt (relic-provenance-v1)
  const prov = manifest.provenance
  need(prov && typeof prov === 'object', 'manifest.provenance must be an object (relic-provenance-v1)')
  if (prov && typeof prov === 'object') {
    need(prov.schema === PROVENANCE_SCHEMA,
      `manifest.provenance.schema must be "${PROVENANCE_SCHEMA}", got ${JSON.stringify(prov.schema)}`)
    need(typeof prov.teacher === 'string' && prov.teacher === manifest.teacher,
      `manifest.provenance.teacher (${JSON.stringify(prov.teacher)}) must match manifest.teacher (${JSON.stringify(manifest.teacher)})`)
    need(typeof prov.teacher_version === 'string' && prov.teacher_version.trim().length > 0,
      'manifest.provenance.teacher_version must be a non-empty string')
    need(typeof prov.recipe === 'string' && prov.recipe.trim().length > 0,
      'manifest.provenance.recipe must be a non-empty string')
    need(Number.isInteger(prov.seed) && prov.seed === manifest.seed,
      `manifest.provenance.seed (${prov.seed}) must match manifest.seed (${manifest.seed})`)
    need(typeof prov.host === 'string' && prov.host.trim().length > 0,
      'manifest.provenance.host must be a non-empty string')
    need(typeof prov.backend === 'string' && prov.backend.trim().length > 0,
      'manifest.provenance.backend must be a non-empty string')
    need(Number.isInteger(prov.sample_count) && prov.sample_count === N,
      `manifest.provenance.sample_count (${prov.sample_count}) must match N (${N})`)
    need(Number.isInteger(prov.input_dim) && prov.input_dim === featDim,
      `manifest.provenance.input_dim (${prov.input_dim}) must match feature_spec.dim (${featDim})`)
    need(Number.isInteger(prov.output_dim) && prov.output_dim === targetDim,
      `manifest.provenance.output_dim (${prov.output_dim}) must match target_spec.dim (${targetDim})`)
    need(isHex64(prov.sample_sha256), 'manifest.provenance.sample_sha256 must be a 64-char lowercase hex SHA-256')
    if (isHex64(prov.sample_sha256) && Object.keys(actualDigests).length === REQUIRED_BINARY_FILES.length) {
      const expectedSampleSha = computeSampleSha256(actualDigests)
      need(prov.sample_sha256 === expectedSampleSha,
        `manifest.provenance.sample_sha256 mismatch: expected ${expectedSampleSha}, got ${prov.sample_sha256}`)
    }
    need(isHex64(prov.source_sha256), 'manifest.provenance.source_sha256 must be a 64-char lowercase hex SHA-256')
    need(typeof prov.generated_at === 'string' && !Number.isNaN(Date.parse(prov.generated_at)),
      'manifest.provenance.generated_at must be a valid ISO-8601 timestamp')
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      pack_dir: absDir,
      teacher: manifest.teacher,
      num_samples: N,
      feature_dim: featDim,
      target_dim: targetDim,
      splits: observedCounts,
      residual_rms: Number(residualRms.toFixed(6)),
      ref_hi_plates: plates ? Object.keys(plates).length : 0,
      provenance: prov && typeof prov === 'object' ? {
        schema: prov.schema ?? null,
        recipe: prov.recipe ?? null,
        backend: prov.backend ?? null,
        host: prov.host ?? null,
        sample_sha256: prov.sample_sha256 ?? null,
        source_sha256: prov.source_sha256 ?? null,
        generated_at: prov.generated_at ?? null,
      } : null,
    },
  }
}
