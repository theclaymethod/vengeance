// Unified registry for Relic teacher adapters (rsp-v1).
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import {AdapterError} from './rspv1.mjs'
import {wgslAdapter} from './wgsl.mjs'
import {physikaAdapter} from './physika.mjs'
import {bloodshotAdapter} from './bloodshot.mjs'
import {cyclesAdapter} from './cycles.mjs'
import {warpAdapter, taichiAdapter, genesisAdapter} from './python-sim.mjs'
import {matduetAdapter} from './matduet.mjs'
import {astroSimAdapter} from './astro-sim.mjs'
import {selfDistillAdapter} from './self-distill.mjs'

export * from './rspv1.mjs'

export const ADAPTERS = Object.freeze({
  wgsl: wgslAdapter,
  'self-distill': selfDistillAdapter,
  physika: physikaAdapter,
  bloodshot: bloodshotAdapter,
  cycles: cyclesAdapter,
  'astro-sim': astroSimAdapter,
  warp: warpAdapter,
  taichi: taichiAdapter,
  genesis: genesisAdapter,
  matduet: matduetAdapter,
})

export function getAdapter(name) {
  const key = String(name ?? '').toLowerCase()
  const adapter = ADAPTERS[key]
  if (!adapter) {
    throw new AdapterError('UNKNOWN_ADAPTER', key || 'none',
      `Unknown teacher adapter "${name}". Available: ${Object.keys(ADAPTERS).join(', ')}`)
  }
  return adapter
}

export function probeHost() {
  let metalGpu = null
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('system_profiler', ['SPDisplaysDataType'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']})
      const chip = out.match(/Chipset Model:\s*(.+)/)?.[1]?.trim()
      const metal = out.match(/Metal Support:\s*(.+)/)?.[1]?.trim()
      if (chip) metalGpu = metal ? `${chip} (${metal})` : chip
    } catch {
      metalGpu = 'Apple Silicon Metal'
    }
  }
  return {
    hostname: os.hostname(),
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    memory_gb: Math.round(os.totalmem() / (1024 ** 3)),
    metal: Boolean(metalGpu),
    metal_gpu: metalGpu,
    node: process.version,
  }
}

export async function probeAll() {
  const host = probeHost()
  const adapters = await Promise.all(Object.values(ADAPTERS).map(a => a.probe()))
  return {host, adapters}
}
