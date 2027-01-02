#!/usr/bin/env node
// Serialized FIFO GPU reservation queue in front of Dummy's legacy lock paths
// plus active-GPU vs idle-helper process classification.
//
// Usage:
//   node scripts/gpu-queue.mjs status [--json]
//   node scripts/gpu-queue.mjs check [--json]
//   node scripts/gpu-queue.mjs run [--label NAME] [--timeout MS] [--json] [--receipt PATH] -- <cmd...>
//   node scripts/gpu-queue.mjs --self-check [--json]

import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { watch } from 'node:fs'
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const DEFAULT_LOCK_PATHS = [
  '/Users/claytonkim/dev/moonshots/vengeance/.scratch/handstand-metal.lock',
  '/Users/claytonkim/os/hq/.scratch/night-shift-2027-01-01/site-gpu.lock',
]

export const DEFAULT_QUEUE_DIR =
  process.env.RELIC_GPU_QUEUE_DIR ||
  '/Users/claytonkim/dev/moonshots/vengeance/.scratch/gpu-queue'

const ACTIVE_HELPER_CPU_THRESHOLD = Number(
  process.env.RELIC_GPU_HELPER_CPU_PCT || 5.0,
)

const DEDICATED_GPU_BIN_RE =
  /(?:^|\/)(?:relic|fit_ladder|ladder|bloodshot|pulsecapture|blender)(?:\s|$)/i

const PULSE_GPU_SUBCMD_RE =
  /(?:^|\/)pulse\s+(?:capture|render|film|qa|verify|bake)\b/i

const FFMPEG_HW_RE =
  /(?:^|\/)ffmpeg\b.*(?:videotoolbox|hwaccel|metal)/i

const AUTOMATED_BROWSER_RE =
  /(?:Google Chrome|Chromium|Google Chrome for Testing|chrome-headless-shell).*(?:--headless|--enable-automation|--remote-debugging-pipe|--enable-unsafe-webgpu)\b/i

const IDLE_HELPER_RE =
  /(?:MTLCompilerService|Helper\s*\((?:GPU|Renderer|Plugin)\)|--type=(?:gpu-process|utility|zygote|crashpad-handler)|playwright-mcp|@playwright\/mcp|T3 Code.*Helper|Electron Helper|Code Helper|Slack Helper|Cursor Helper|WindowServer)/i

const GPU_PROCESS_RE =
  /(?:--type=gpu-process|Helper\s*\(GPU\))/i

const SIMULATED_ACTIVE_GPU_RE = /\brelic-gpu-active-worker\b/i
const SIMULATED_IDLE_HELPER_RE = /\brelic-gpu-idle-helper\b/i

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

export function listProcessTable() {
  const raw = execFileSync('ps', ['-axo', 'pid=,ppid=,pcpu=,command='], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  const rows = []
  for (const line of raw.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+([0-9.]+)\s+(.+)$/)
    if (!m) continue
    rows.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      pcpu: Number(m[3]),
      command: m[4],
    })
  }
  return rows
}

function buildRelationChecker(rows, selfPid) {
  const parentByPid = new Map(rows.map(r => [r.pid, r.ppid]))
  const isAncestor = (candidatePid, targetPid) => {
    let cur = targetPid
    let hops = 0
    while (cur && cur > 0 && hops < 128) {
      if (cur === candidatePid) return true
      cur = parentByPid.get(cur)
      hops++
    }
    return false
  }
  return pid =>
    pid === selfPid || isAncestor(pid, selfPid) || isAncestor(selfPid, pid)
}

/**
 * Classify a process table into active GPU work vs idle helpers vs self/ignored.
 * Pure function so it can be called on live `ps` rows or synthetic verification fixtures.
 */
export function classifyGpuProcesses(
  rows,
  { selfPid = process.pid, helperCpuThreshold = ACTIVE_HELPER_CPU_THRESHOLD } = {},
) {
  const isSelfRelated = buildRelationChecker(rows, selfPid)
  const byPid = new Map(rows.map(r => [r.pid, r]))

  // Identify automated browser roots (Chrome/Chromium launched for WebGPU/automation)
  const automatedBrowserPids = new Set()
  for (const r of rows) {
    if (isSelfRelated(r.pid)) continue
    if (
      AUTOMATED_BROWSER_RE.test(r.command) &&
      !/--type=(?:gpu-process|renderer|utility|crashpad-handler)/.test(r.command)
    ) {
      automatedBrowserPids.add(r.pid)
    }
  }

  const active = []
  const idleHelpers = []
  const ignoredSelf = []

  for (const r of rows) {
    if (isSelfRelated(r.pid)) {
      ignoredSelf.push({ ...r, classification: 'self' })
      continue
    }

    const cmd = r.command
    // Skip shell wrappers / grep / ps themselves unless they are explicit active workers
    if (/^(?:\/bin\/)?(?:sh|zsh|bash)\s+-c\b/.test(cmd) && !SIMULATED_ACTIVE_GPU_RE.test(cmd)) {
      continue
    }

    // Explicit simulated markers (for deterministic live proof / self-check)
    if (SIMULATED_ACTIVE_GPU_RE.test(cmd)) {
      active.push({ ...r, classification: 'active_gpu', reason: 'active GPU worker marker' })
      continue
    }
    if (SIMULATED_IDLE_HELPER_RE.test(cmd)) {
      idleHelpers.push({ ...r, classification: 'idle_helper', reason: 'idle helper marker' })
      continue
    }

    // Dedicated GPU binaries are always active GPU work
    if (DEDICATED_GPU_BIN_RE.test(cmd)) {
      // Exclude non-GPU CLI subcommands like `relic --help` or `relic techniques`
      if (/(?:^|\/)relic\s+(?:--help|-h|techniques|init)\b/.test(cmd)) {
        continue
      }
      active.push({ ...r, classification: 'active_gpu', reason: 'dedicated GPU binary' })
      continue
    }

    if (PULSE_GPU_SUBCMD_RE.test(cmd)) {
      active.push({ ...r, classification: 'active_gpu', reason: 'active Pulse GPU command' })
      continue
    }

    if (FFMPEG_HW_RE.test(cmd)) {
      active.push({ ...r, classification: 'active_gpu', reason: 'hardware-accelerated ffmpeg' })
      continue
    }

    // Check if this is a child of an automated WebGPU browser
    const parent = byPid.get(r.ppid)
    const underAutomatedBrowser =
      automatedBrowserPids.has(r.pid) ||
      automatedBrowserPids.has(r.ppid) ||
      (parent && automatedBrowserPids.has(parent.ppid))

    if (underAutomatedBrowser) {
      if (GPU_PROCESS_RE.test(cmd) || AUTOMATED_BROWSER_RE.test(cmd)) {
        // Automated WebGPU Chrome/Chromium GPU process or browser root:
        // If CPU is above threshold OR it's the active automated browser root with live GPU child
        if (r.pcpu >= helperCpuThreshold || automatedBrowserPids.has(r.pid)) {
          active.push({
            ...r,
            classification: 'active_gpu',
            reason: 'automated WebGPU browser session',
          })
        } else {
          idleHelpers.push({
            ...r,
            classification: 'idle_helper',
            reason: `idle browser helper (${r.pcpu}% CPU < ${helperCpuThreshold}%)`,
          })
        }
        continue
      }
    }

    // General macOS / Electron / Chrome / MCP helpers:
    // Idle when CPU < threshold; only flag as active if a GPU helper is genuinely pegging CPU.
    if (IDLE_HELPER_RE.test(cmd)) {
      if (GPU_PROCESS_RE.test(cmd) && r.pcpu >= helperCpuThreshold * 3) {
        active.push({
          ...r,
          classification: 'active_gpu',
          reason: `busy GPU helper (${r.pcpu}% CPU >= ${helperCpuThreshold * 3}%)`,
        })
      } else {
        idleHelpers.push({
          ...r,
          classification: 'idle_helper',
          reason: `idle helper (${r.pcpu}% CPU)`,
        })
      }
      continue
    }
  }

  return {
    active,
    idleHelpers,
    ignoredSelfCount: ignoredSelf.length,
    clear: active.length === 0,
  }
}

export function readMetalUtilization() {
  try {
    const out = execFileSync('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator'], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    })
    const readings = [...out.matchAll(/"Device Utilization %"=(\d+)/g)].map(m =>
      Number(m[1]),
    )
    const renderer = [...out.matchAll(/"Renderer Utilization %"=(\d+)/g)].map(m =>
      Number(m[1]),
    )
    return {
      available: readings.length > 0,
      device_pct: readings.length ? readings[0] : null,
      renderer_pct: renderer.length ? renderer[0] : null,
    }
  } catch {
    return { available: false, device_pct: null, renderer_pct: null }
  }
}

export function detectGpuState(opts = {}) {
  const rows = listProcessTable()
  const classified = classifyGpuProcesses(rows, opts)
  const metal = readMetalUtilization()
  return {
    host: hostname(),
    checked_at: new Date().toISOString(),
    ...classified,
    metal,
  }
}

async function readJsonSafe(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch {
    return null
  }
}

async function appendEvent(queueDir, event) {
  const line = JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n'
  await appendFile(join(queueDir, 'events.jsonl'), line, 'utf8').catch(() => {})
}

async function inspectLockPath(lockPath) {
  const st = await stat(lockPath).catch(() => null)
  if (!st) return { path: lockPath, held: false, kind: null, owner: null, stale: false }
  const kind = st.isDirectory() ? 'dir' : 'file'
  let owner = null
  if (kind === 'dir') {
    owner =
      (await readJsonSafe(join(lockPath, 'owner.json'))) ||
      (await readJsonSafe(join(lockPath, 'holder.json')))
    if (!owner) {
      const pidText = await readFile(join(lockPath, 'pid'), 'utf8').catch(() => null)
      if (pidText && /^\d+$/.test(pidText.trim())) {
        owner = { pid: Number(pidText.trim()), managed: false }
      }
    }
  } else {
    owner = await readJsonSafe(lockPath)
    if (!owner) {
      const txt = await readFile(lockPath, 'utf8').catch(() => '')
      const m = txt.match(/\bpid[=:\s]+(\d+)\b/i) || txt.trim().match(/^(\d+)$/)
      if (m) owner = { pid: Number(m[1]), managed: false }
    }
  }

  // Only treat a lock as stale if we explicitly know it was created by our queue (managed: true)
  // and its PID is dead. Never force-reap an unknown external owner's lock!
  const stale = Boolean(
    owner && owner.managed === true && Number.isInteger(owner.pid) && !isPidAlive(owner.pid),
  )

  return {
    path: lockPath,
    held: true,
    kind,
    owner,
    stale,
    mtime: st.mtime.toISOString(),
  }
}

async function acquireSeqLock(ticketsDir) {
  const seqLockDir = join(ticketsDir, '.seq.lock')
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    try {
      await mkdir(seqLockDir)
      return seqLockDir
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      const st = await stat(seqLockDir).catch(() => null)
      if (st && Date.now() - st.mtimeMs > 5000) {
        await rm(seqLockDir, { recursive: true, force: true }).catch(() => {})
      }
      await delay(10)
    }
  }
  throw new Error('Timed out acquiring GPU queue sequence lock')
}

async function enqueueTicket(queueDir, { label, command }) {
  const ticketsDir = join(queueDir, 'tickets')
  await mkdir(ticketsDir, { recursive: true })

  const seqLockDir = await acquireSeqLock(ticketsDir)
  let seq = 1
  try {
    const seqFile = join(ticketsDir, '.seq')
    const prev = await readFile(seqFile, 'utf8').catch(() => '0')
    seq = (Number.parseInt(prev.trim(), 10) || 0) + 1
    await writeFile(seqFile, `${seq}\n`, 'utf8')
  } finally {
    await rm(seqLockDir, { recursive: true, force: true }).catch(() => {})
  }

  const nonce = randomBytes(4).toString('hex')
  const seqPad = String(seq).padStart(10, '0')
  const id = `${seqPad}-${process.pid}-${nonce}`
  const ticketPath = join(ticketsDir, `${id}.json`)
  const ticket = {
    id,
    seq,
    pid: process.pid,
    ppid: process.ppid,
    host: hostname(),
    label: label || 'gpu-job',
    command: command || null,
    enqueued_at: new Date().toISOString(),
  }
  await writeFile(ticketPath, JSON.stringify(ticket, null, 2) + '\n', { flag: 'wx' })
  await appendEvent(queueDir, { type: 'enqueue', ticket_id: id, seq, pid: process.pid, label: ticket.label })
  return { ticket, ticketPath }
}

async function listLiveTickets(queueDir) {
  const ticketsDir = join(queueDir, 'tickets')
  const entries = (await readdir(ticketsDir).catch(() => []))
    .filter(name => name.endsWith('.json'))
    .sort()

  const live = []
  for (const name of entries) {
    const full = join(ticketsDir, name)
    const data = await readJsonSafe(full)
    if (!data) continue
    if (!isPidAlive(data.pid)) {
      await rm(full, { force: true }).catch(() => {})
      await appendEvent(queueDir, {
        type: 'stale_reap',
        target: 'ticket',
        ticket_id: data.id,
        pid: data.pid,
      })
      continue
    }
    live.push({ ...data, path: full })
  }
  live.sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id))
  return live
}

async function tryAcquireBackingLocks(lockPaths, ownerPayload, queueDir) {
  const acquired = []
  for (const lockPath of lockPaths) {
    await mkdir(dirname(lockPath), { recursive: true })
    try {
      await mkdir(lockPath)
      await writeFile(
        join(lockPath, 'owner.json'),
        JSON.stringify({ ...ownerPayload, managed: true }, null, 2) + '\n',
        'utf8',
      )
      acquired.push(lockPath)
    } catch (err) {
      if (err.code === 'EEXIST') {
        const info = await inspectLockPath(lockPath)
        if (info.stale) {
          await rm(lockPath, { recursive: true, force: true }).catch(() => {})
          await appendEvent(queueDir, {
            type: 'stale_reap',
            target: 'lock',
            lock_path: lockPath,
            stale_pid: info.owner?.pid ?? null,
          })
          // Release any locks acquired so far and let caller retry cleanly
        }
        // Roll back already-acquired locks in reverse order to prevent deadlock
        for (const held of acquired.reverse()) {
          await rm(held, { recursive: true, force: true }).catch(() => {})
        }
        return { ok: false, blockedBy: info }
      }
      for (const held of acquired.reverse()) {
        await rm(held, { recursive: true, force: true }).catch(() => {})
      }
      throw err
    }
  }
  return { ok: true, acquired }
}

async function releaseBackingLocks(acquiredPaths, ticketId) {
  for (const lockPath of [...acquiredPaths].reverse()) {
    const owner = await readJsonSafe(join(lockPath, 'owner.json'))
    // Only remove locks that belong to this ticket
    if (!owner || owner.ticket_id === ticketId) {
      await rm(lockPath, { recursive: true, force: true }).catch(() => {})
    }
  }
}

function waitForChangeOrTimeout(dirs, ms) {
  return new Promise(resolveWait => {
    let settled = false
    const watchers = []
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      for (const w of watchers) {
        try {
          w.close()
        } catch {
          // ignore
        }
      }
      resolveWait()
    }
    const timer = setTimeout(done, ms)
    const uniqueDirs = [...new Set(dirs)]
    for (const d of uniqueDirs) {
      try {
        const w = watch(d, { persistent: false }, done)
        w.on('error', () => {})
        watchers.push(w)
      } catch {
        // directory may not exist yet; timer handles wakeup
      }
    }
  })
}

export async function getQueueStatus({
  queueDir = DEFAULT_QUEUE_DIR,
  lockPaths = DEFAULT_LOCK_PATHS,
} = {}) {
  const [locks, tickets, holder] = await Promise.all([
    Promise.all(lockPaths.map(inspectLockPath)),
    listLiveTickets(queueDir),
    readJsonSafe(join(queueDir, 'holder.json')),
  ])
  const gpu = detectGpuState()
  const holderAlive = holder ? isPidAlive(holder.pid) : false
  return {
    host: hostname(),
    checked_at: new Date().toISOString(),
    queue_dir: queueDir,
    holder: holder && holderAlive ? holder : null,
    waiting_tickets: tickets.map(({ path: _p, ...rest }) => rest),
    locks,
    gpu,
  }
}

/**
 * Acquire the serialized FIFO GPU reservation queue and both Dummy backing locks,
 * run `work(lease)`, and release cleanly.
 */
export async function withGpuReservation(options, work) {
  if (typeof options === 'function') {
    work = options
    options = {}
  }
  const {
    label = 'gpu-job',
    command = null,
    queueDir = DEFAULT_QUEUE_DIR,
    lockPaths = DEFAULT_LOCK_PATHS,
    timeoutMs = 180000,
    maxGpuUtilPct = null,
    checkForeignGpu = true,
  } = options || {}

  // Re-entrant pass-through if already running inside a parent reservation we own
  if (
    process.env.RELIC_GPU_QUEUE_HELD === '1' &&
    process.env.RELIC_GPU_QUEUE_DIR === queueDir &&
    process.env.RELIC_GPU_QUEUE_HOLDER_PID &&
    isPidAlive(Number(process.env.RELIC_GPU_QUEUE_HOLDER_PID))
  ) {
    const lease = {
      reentrant: true,
      ticket_id: process.env.RELIC_GPU_QUEUE_TICKET_ID || 'reentrant',
      holder_pid: Number(process.env.RELIC_GPU_QUEUE_HOLDER_PID),
      queue_dir: queueDir,
      lock_paths: lockPaths,
      wait_ms: 0,
      acquired_at: new Date().toISOString(),
    }
    return await work(lease)
  }

  await mkdir(queueDir, { recursive: true })
  const { ticket, ticketPath } = await enqueueTicket(queueDir, { label, command })
  const enqueueMs = Date.now()
  const deadline = enqueueMs + timeoutMs
  let acquiredLocks = []
  let holderWritten = false
  let waitCount = 0
  let lastWaitReason = null
  const waitReasons = []

  const cleanup = async () => {
    if (holderWritten) {
      const h = await readJsonSafe(join(queueDir, 'holder.json'))
      if (h?.ticket_id === ticket.id) {
        await rm(join(queueDir, 'holder.json'), { force: true }).catch(() => {})
      }
      holderWritten = false
    }
    if (acquiredLocks.length) {
      await releaseBackingLocks(acquiredLocks, ticket.id)
      acquiredLocks = []
    }
    await rm(ticketPath, { force: true }).catch(() => {})
  }

  const onSignal = sig => {
    cleanup().finally(() => process.exit(128 + (sig === 'SIGINT' ? 2 : 15)))
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    const watchDirs = [join(queueDir, 'tickets'), queueDir, ...lockPaths.map(dirname)]
    while (true) {
      const liveTickets = await listLiveTickets(queueDir)
      const head = liveTickets[0]
      if (!head || head.id !== ticket.id) {
        const reason = `queued_behind:${head?.id || 'unknown'}(pid=${head?.pid || '?'})`
        if (reason !== lastWaitReason) {
          lastWaitReason = reason
          waitReasons.push(reason)
          await appendEvent(queueDir, { type: 'wait', ticket_id: ticket.id, reason })
        }
        if (Date.now() >= deadline) {
          throw new Error(`Timed out after ${timeoutMs}ms waiting in GPU queue (${reason})`)
        }
        waitCount++
        await waitForChangeOrTimeout(watchDirs, 200)
        continue
      }

      // We are at the head of the FIFO queue. Check foreign active GPU processes (idle helpers pass!).
      if (checkForeignGpu) {
        const gpu = detectGpuState()
        if (!gpu.clear) {
          const pids = gpu.active.map(p => `${p.pid}:${p.reason}`).join(',')
          const reason = `active_gpu_work:${pids}`
          if (reason !== lastWaitReason) {
            lastWaitReason = reason
            waitReasons.push(reason)
            await appendEvent(queueDir, {
              type: 'guard_block',
              ticket_id: ticket.id,
              active: gpu.active.map(p => ({ pid: p.pid, pcpu: p.pcpu, reason: p.reason })),
              idle_helpers_passed: gpu.idleHelpers.length,
            })
          }
          if (Date.now() >= deadline) {
            throw new Error(`Timed out after ${timeoutMs}ms waiting for active GPU work (${pids})`)
          }
          waitCount++
          await waitForChangeOrTimeout(watchDirs, 250)
          continue
        }
        if (
          maxGpuUtilPct != null &&
          gpu.metal.available &&
          gpu.metal.device_pct > maxGpuUtilPct
        ) {
          const reason = `metal_util_high:${gpu.metal.device_pct}%>${maxGpuUtilPct}%`
          if (reason !== lastWaitReason) {
            lastWaitReason = reason
            waitReasons.push(reason)
            await appendEvent(queueDir, { type: 'wait', ticket_id: ticket.id, reason })
          }
          if (Date.now() >= deadline) {
            throw new Error(`Timed out after ${timeoutMs}ms waiting for Metal utilization <= ${maxGpuUtilPct}%`)
          }
          waitCount++
          await waitForChangeOrTimeout(watchDirs, 250)
          continue
        }
      }

      // Attempt atomic acquisition of both Dummy backing locks
      const ownerPayload = {
        ticket_id: ticket.id,
        seq: ticket.seq,
        pid: process.pid,
        host: hostname(),
        label: ticket.label,
        acquired_at: new Date().toISOString(),
      }
      const res = await tryAcquireBackingLocks(lockPaths, ownerPayload, queueDir)
      if (!res.ok) {
        const b = res.blockedBy
        const reason = `backing_lock_held:${b.path}(pid=${b.owner?.pid ?? 'external'})`
        if (reason !== lastWaitReason) {
          lastWaitReason = reason
          waitReasons.push(reason)
          await appendEvent(queueDir, { type: 'wait', ticket_id: ticket.id, reason })
        }
        if (Date.now() >= deadline) {
          throw new Error(`Timed out after ${timeoutMs}ms waiting for backing lock ${b.path}`)
        }
        waitCount++
        await waitForChangeOrTimeout(watchDirs, 200)
        continue
      }

      acquiredLocks = res.acquired
      const acquiredAt = new Date().toISOString()
      const waitMs = Date.now() - enqueueMs
      const holder = {
        ...ownerPayload,
        acquired_at: acquiredAt,
        wait_ms: waitMs,
        lock_paths: lockPaths,
      }
      await writeFile(join(queueDir, 'holder.json'), JSON.stringify(holder, null, 2) + '\n', 'utf8')
      holderWritten = true
      await appendEvent(queueDir, {
        type: 'acquire',
        ticket_id: ticket.id,
        seq: ticket.seq,
        pid: process.pid,
        label: ticket.label,
        wait_ms: waitMs,
        wait_cycles: waitCount,
        wait_reasons: waitReasons,
      })

      const gpuSnapshot = detectGpuState()
      const lease = {
        reentrant: false,
        ticket_id: ticket.id,
        seq: ticket.seq,
        pid: process.pid,
        label: ticket.label,
        queue_dir: queueDir,
        lock_paths: lockPaths,
        enqueued_at: ticket.enqueued_at,
        acquired_at: acquiredAt,
        wait_ms: waitMs,
        wait_cycles: waitCount,
        wait_reasons: waitReasons,
        idle_helpers_passed: gpuSnapshot.idleHelpers.length,
        metal_util_at_acquire: gpuSnapshot.metal,
      }

      const result = await work(lease)
      const releasedAt = new Date().toISOString()
      await appendEvent(queueDir, {
        type: 'release',
        ticket_id: ticket.id,
        seq: ticket.seq,
        pid: process.pid,
        label: ticket.label,
        held_ms: Date.now() - new Date(acquiredAt).getTime(),
      })
      lease.released_at = releasedAt
      return result
    }
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
    await cleanup()
  }
}

export function runSelfCheck() {
  const selfPid = 50000
  const syntheticRows = [
    { pid: 1, ppid: 0, pcpu: 0.0, command: '/sbin/launchd' },
    { pid: 49999, ppid: 1, pcpu: 0.2, command: 'node scripts/gpu-queue.mjs --self-check' },
    { pid: selfPid, ppid: 49999, pcpu: 0.1, command: 'relic bake --target light' }, // self -> MUST be ignored
    { pid: 50001, ppid: selfPid, pcpu: 40.0, command: 'relic bake --target light' }, // child -> MUST be ignored
    { pid: 1102, ppid: 966, pcpu: 0.1, command: '/Applications/T3 Code (Beta).app/Contents/Frameworks/T3 Code (Beta) Helper.app/Contents/MacOS/T3 Code (Beta) Helper --type=gpu-process' },
    { pid: 1592, ppid: 1, pcpu: 0.0, command: '/System/Library/Frameworks/Metal.framework/Versions/A/XPCServices/MTLCompilerService.xpc/Contents/MacOS/MTLCompilerService' },
    { pid: 3446, ppid: 3035, pcpu: 0.0, command: 'node /Users/claytonkim/.npm/_npx/9833c18b2d85bc59/node_modules/.bin/playwright-mcp' },
    { pid: 6100, ppid: 1, pcpu: 0.2, command: '/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (GPU).app/Contents/MacOS/Google Chrome Helper (GPU) --type=gpu-process' },
  ]
  const idleCase = classifyGpuProcesses(syntheticRows, { selfPid })

  const busyRows = [
    ...syntheticRows,
    { pid: 7200, ppid: 1, pcpu: 18.4, command: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless --enable-unsafe-webgpu --use-angle=metal' },
    { pid: 7300, ppid: 1, pcpu: 92.0, command: './relic bake --target light --out dist/light' },
    { pid: 7400, ppid: 1, pcpu: 65.0, command: 'bloodshot render scene.blood' },
  ]
  const activeCase = classifyGpuProcesses(busyRows, { selfPid })

  const checks = {
    self_and_descendant_excluded: idleCase.ignoredSelfCount === 4 && idleCase.clear === true,
    idle_helpers_pass: idleCase.clear === true && idleCase.idleHelpers.length === 4,
    active_gpu_work_detected:
      activeCase.clear === false &&
      activeCase.active.length === 3 &&
      activeCase.active.every(p => [7200, 7300, 7400].includes(p.pid)),
  }
  const pass = Object.values(checks).every(Boolean)
  return { pass, checks, idleCase, activeCase }
}

function parseCliArgs(argv) {
  const cmd = argv[0] || 'status'
  const opts = {
    cmd,
    json: false,
    label: 'gpu-job',
    timeoutMs: 180000,
    queueDir: DEFAULT_QUEUE_DIR,
    lockPaths: [...DEFAULT_LOCK_PATHS],
    receipt: null,
    maxGpuUtilPct: null,
    childCmd: [],
  }

  let i = 1
  if (cmd === '--self-check') {
    opts.cmd = 'self-check'
  }
  while (i < argv.length) {
    const a = argv[i]
    if (a === '--') {
      opts.childCmd = argv.slice(i + 1)
      break
    } else if (a === '--json') opts.json = true
    else if (a === '--label') opts.label = argv[++i]
    else if (a === '--timeout') opts.timeoutMs = Number(argv[++i])
    else if (a === '--queue-dir') opts.queueDir = resolve(argv[++i])
    else if (a === '--lock') {
      if (!opts._customLocks) {
        opts.lockPaths = []
        opts._customLocks = true
      }
      opts.lockPaths.push(resolve(argv[++i]))
    } else if (a === '--receipt') opts.receipt = resolve(argv[++i])
    else if (a === '--max-gpu-util') opts.maxGpuUtilPct = Number(argv[++i])
    else if (a === '--help' || a === '-h') opts.cmd = 'help'
    else throw new Error(`Unknown gpu-queue option: ${a}`)
    i++
  }
  return opts
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.cmd === 'help') {
    console.log(
      [
        'Usage:',
        '  node scripts/gpu-queue.mjs status [--json]',
        '  node scripts/gpu-queue.mjs check [--json]',
        '  node scripts/gpu-queue.mjs --self-check [--json]',
        '  node scripts/gpu-queue.mjs run [--label NAME] [--timeout MS] [--receipt FILE] [--json] -- <cmd...>',
      ].join('\n'),
    )
    return
  }

  if (opts.cmd === 'self-check') {
    const res = runSelfCheck()
    console.log(JSON.stringify(res, null, 2))
    if (!res.pass) process.exitCode = 1
    return
  }

  if (opts.cmd === 'status') {
    const status = await getQueueStatus({
      queueDir: opts.queueDir,
      lockPaths: opts.lockPaths,
    })
    console.log(JSON.stringify(status, null, 2))
    return
  }

  if (opts.cmd === 'check') {
    const gpu = detectGpuState()
    if (opts.json) {
      console.log(JSON.stringify(gpu, null, 2))
    } else {
      console.log(
        `GPU check on ${gpu.host}: clear=${gpu.clear} active=${gpu.active.length} idle_helpers=${gpu.idleHelpers.length} metal_util=${gpu.metal.device_pct ?? 'n/a'}%`,
      )
      for (const p of gpu.active) {
        console.log(`  ACTIVE pid=${p.pid} cpu=${p.pcpu}% (${p.reason}): ${p.command}`)
      }
      for (const p of gpu.idleHelpers) {
        console.log(`  IDLE_HELPER pid=${p.pid} cpu=${p.pcpu}% (${p.reason}): ${p.command.slice(0, 100)}`)
      }
    }
    if (!gpu.clear) process.exitCode = 2
    return
  }

  if (opts.cmd === 'run') {
    if (!opts.childCmd.length) {
      throw new Error('Specify a command after --, e.g. gpu-queue.mjs run -- <cmd...>')
    }
    const [bin, ...args] = opts.childCmd
    let receiptPayload = null
    const exitCode = await withGpuReservation(
      {
        label: opts.label,
        command: opts.childCmd.join(' '),
        queueDir: opts.queueDir,
        lockPaths: opts.lockPaths,
        timeoutMs: opts.timeoutMs,
        maxGpuUtilPct: opts.maxGpuUtilPct,
      },
      async lease => {
        const startedAt = new Date().toISOString()
        const t0 = Date.now()
        const child = spawn(bin, args, {
          stdio: 'inherit',
          env: {
            ...process.env,
            RELIC_GPU_QUEUE_HELD: '1',
            RELIC_GPU_QUEUE_DIR: lease.queue_dir,
            RELIC_GPU_QUEUE_HOLDER_PID: String(process.pid),
            RELIC_GPU_QUEUE_TICKET_ID: lease.ticket_id,
          },
        })
        const code = await new Promise((resolveExit, rejectExit) => {
          child.once('error', rejectExit)
          child.once('exit', (c, sig) => resolveExit(c ?? (sig ? 128 : 1)))
        })
        const finishedAt = new Date().toISOString()
        receiptPayload = {
          ...lease,
          command: opts.childCmd,
          started_at: startedAt,
          finished_at: finishedAt,
          duration_ms: Date.now() - t0,
          exit_code: code,
        }
        return code
      },
    )
    if (opts.receipt && receiptPayload) {
      await mkdir(dirname(opts.receipt), { recursive: true })
      await writeFile(opts.receipt, JSON.stringify(receiptPayload, null, 2) + '\n', 'utf8')
    }
    if (opts.json && receiptPayload) {
      console.log(JSON.stringify(receiptPayload, null, 2))
    }
    process.exitCode = exitCode
    return
  }

  throw new Error(`Unknown command: ${opts.cmd}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error('gpu-queue error:', err.message)
    process.exitCode = 1
  })
}
