#!/usr/bin/env node
// Two-root shader asset reproducibility gate.
// Copies source inputs into two distinct build roots with different path names,
// builds shader assets independently in each root, and verifies byte-for-byte
// SHA-256 hash parity across both roots.
//
// Usage:
//   node scripts/verify-shader-repro.mjs [--targets relic-core,sdf-singularity] [--out .scratch/shader-repro.json] [--keep]

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { withGpuReservation } from './gpu-queue.mjs'

const execFileAsync = promisify(execFile)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function sha256File(filePath) {
  const buf = await readFile(filePath)
  return {
    bytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  }
}

async function copyEntries(srcRoot, dstRoot, entries) {
  await mkdir(dstRoot, { recursive: true })
  for (const rel of entries) {
    const src = join(srcRoot, rel)
    const dst = join(dstRoot, rel)
    await mkdir(dirname(dst), { recursive: true })
    await cp(src, dst, { recursive: true })
  }
}

async function compareArtifactList(rootA, rootB, relFiles) {
  const comparisons = []
  let allMatch = true
  for (const rel of relFiles) {
    const pathA = join(rootA, rel)
    const pathB = join(rootB, rel)
    const [a, b] = await Promise.all([sha256File(pathA), sha256File(pathB)])
    const match = a.sha256 === b.sha256 && a.bytes === b.bytes
    if (!match) allMatch = false
    comparisons.push({
      file: rel,
      bytes_a: a.bytes,
      bytes_b: b.bytes,
      sha256_a: a.sha256,
      sha256_b: b.sha256,
      match,
    })
  }
  return { match: allMatch, files: comparisons }
}

async function runCmd(cmd, args, cwd, extraEnv = {}) {
  const env = {
    ...process.env,
    PATH: `${process.env.HOME}/.blood/bin:${process.env.HOME}/.bun/bin:${process.env.PATH}`,
    ...extraEnv,
  }
  const { stdout, stderr } = await execFileAsync(cmd, args, {
    cwd,
    env,
    timeout: 300000,
    maxBuffer: 32 * 1024 * 1024,
  })
  return { stdout, stderr }
}

async function verifyRelicCore(rootA, rootB) {
  const sourceEntries = [
    'build.sh',
    'chrome.mjs',
    'workspace.blood',
    'package.blood',
    'scene.json',
    'src',
    'pkg',
    'loader',
    'vgpu-metal',
    'teachers',
    'rooms',
    'web',
  ]
  await Promise.all([
    copyEntries(ROOT, rootA, sourceEntries),
    copyEntries(ROOT, rootB, sourceEntries),
  ])

  const buildOne = async rootDir => {
    await runCmd('/bin/sh', ['build.sh'], rootDir)
    await runCmd('./relic', ['bake', '--target', 'light', '--emit', 'tally,pulse', '--out', 'dist/light'], rootDir)
  }

  // `relic bake` uses Metal GPU, so serialize through the GPU reservation queue.
  await withGpuReservation({ label: 'shader-repro-relic-core-root-a' }, () => buildOne(rootA))
  await withGpuReservation({ label: 'shader-repro-relic-core-root-b' }, () => buildOne(rootB))

  const deterministicOutputs = [
    '.relic/runtime.wasm',
    'dist/light/runtime.wasm',
    'dist/light/shader.wgsl',
    'dist/light/shader.metal',
    'dist/light/tally.wgsl',
    'dist/light/pulse.metal',
    'dist/light/weights.int8.bin',
    'dist/light/relic.json',
  ]

  const result = await compareArtifactList(rootA, rootB, deterministicOutputs)
  return {
    target: 'relic-core',
    commands: [
      '/bin/sh build.sh',
      './relic bake --target light --emit tally,pulse --out dist/light',
    ],
    root_a: await realpath(rootA),
    root_b: await realpath(rootB),
    distinct_roots: (await realpath(rootA)) !== (await realpath(rootB)),
    ...result,
  }
}

async function verifySdfSingularity(rootA, rootB) {
  const relDir = 'examples/sdf-singularity'
  const srcDir = join(ROOT, relDir)
  const entries = (await readdir(srcDir)).filter(name => name !== 'dist' && name !== 'node_modules')
  const relEntries = entries.map(name => join(relDir, name))

  await Promise.all([
    copyEntries(ROOT, rootA, relEntries),
    copyEntries(ROOT, rootB, relEntries),
  ])

  await runCmd('bun', ['build.js'], join(rootA, relDir))
  await runCmd('bun', ['build.js'], join(rootB, relDir))

  const distFiles = (await readdir(join(rootA, relDir, 'dist')))
    .sort()
    .map(name => join(relDir, 'dist', name))

  const result = await compareArtifactList(rootA, rootB, distFiles)
  return {
    target: 'sdf-singularity',
    commands: ['bun build.js'],
    root_a: await realpath(join(rootA, relDir)),
    root_b: await realpath(join(rootB, relDir)),
    distinct_roots: (await realpath(rootA)) !== (await realpath(rootB)),
    ...result,
  }
}

function parseArgs(argv) {
  const opts = {
    targets: ['relic-core', 'sdf-singularity'],
    out: null,
    keep: false,
    workDir: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--targets') opts.targets = argv[++i].split(',').map(s => s.trim()).filter(Boolean)
    else if (a === '--out') opts.out = resolve(ROOT, argv[++i])
    else if (a === '--keep') opts.keep = true
    else if (a === '--work-dir') opts.workDir = resolve(ROOT, argv[++i])
    else throw new Error(`Unknown option: ${a}`)
  }
  return opts
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const runId = `shader-repro-${Date.now().toString(36)}-${process.pid}`
  const baseWorkDir = opts.workDir || join(ROOT, '.scratch', runId)
  // Intentionally use different directory names & path lengths to catch path-dependent hashes.
  const rootA = join(baseWorkDir, 'root-a-alpha')
  const rootB = join(baseWorkDir, 'root-b-omega-distinct-path')
  await mkdir(rootA, { recursive: true })
  await mkdir(rootB, { recursive: true })

  const results = []
  try {
    for (const target of opts.targets) {
      const targetRootA = join(rootA, target)
      const targetRootB = join(rootB, target)
      if (target === 'relic-core') {
        results.push(await verifyRelicCore(targetRootA, targetRootB))
      } else if (target === 'sdf-singularity') {
        results.push(await verifySdfSingularity(targetRootA, targetRootB))
      } else {
        throw new Error(`Unknown shader repro target: ${target}`)
      }
    }

    const pass = results.length > 0 && results.every(r => r.distinct_roots && r.match)
    const report = {
      timestamp: new Date().toISOString(),
      host: hostname(),
      pass,
      work_dir: baseWorkDir,
      kept_roots: opts.keep,
      targets: results,
    }

    const json = JSON.stringify(report, null, 2) + '\n'
    if (opts.out) {
      await mkdir(dirname(opts.out), { recursive: true })
      await writeFile(opts.out, json, 'utf8')
    }
    process.stdout.write(json)
    if (!pass) process.exitCode = 1
  } finally {
    if (!opts.keep) {
      await rm(baseWorkDir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error('verify-shader-repro failed:', err.message)
    process.exitCode = 1
  })
}
