// Blender Cycles / Mitsuba offline path-tracing teacher adapter.
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {extname, resolve} from 'node:path'
import {AdapterError} from './rspv1.mjs'
import {bloodshotAdapter} from './bloodshot.mjs'

function probeBlender() {
  const candidates = ['blender', '/Applications/Blender.app/Contents/MacOS/Blender']
  for (const bin of candidates) {
    try {
      const resolved = bin.startsWith('/') ? (existsSync(bin) ? bin : null) : execFileSync('which', [bin], {encoding: 'utf8'}).trim()
      if (!resolved) continue
      const out = execFileSync(resolved, ['--version'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim().split('\n')[0]
      return {installed: true, path: resolved, version: out}
    } catch {
      // try next candidate
    }
  }
  return {installed: false, path: null, version: null}
}

export const cyclesAdapter = {
  name: 'cycles',
  label: 'Blender Cycles (Path Tracer)',
  host: 'smarty-m5-pro',
  capabilities: ['bake', 'pack', 'ref_hi', 'aov-exr'],

  async probe() {
    const cli = probeBlender()
    return {
      name: this.name,
      label: this.label,
      available: cli.installed,
      pack_available: true,
      host: this.host,
      capabilities: this.capabilities,
      details: cli.installed
        ? {path: cli.path, version: cli.version, device: process.platform === 'darwin' ? 'METAL' : 'CUDA/CPU'}
        : {reason: 'blender binary not found on PATH or /Applications/Blender.app'},
    }
  },

  async renderRefHi() {
    throw new AdapterError('ADAPTER_NOT_INSTALLED', 'cycles', 'renderRefHi requires Blender Cycles installed')
  },

  async bake(spec, outDir) {
    const status = await this.probe()
    if (!status.available) {
      throw new AdapterError('ADAPTER_NOT_INSTALLED', 'cycles',
        'Blender Cycles is not installed on this host. Dispatch to Smarty via `relic teacher dispatch <spec.json> --host smarty`.',
        {host_hint: this.host})
    }
    const blendOrPy = resolve(spec.scene ?? spec.script ?? '')
    if ((!spec.scene && !spec.script) || !existsSync(blendOrPy)) {
      throw new AdapterError('SPEC_INVALID', 'cycles', 'spec.scene (.blend) or spec.script (.py) must exist')
    }
    const args = ['--background']
    if (spec.scene) args.push(resolve(spec.scene))
    if (spec.script) args.push('--python', resolve(spec.script))
    args.push('--', '--out', resolve(outDir))
    execFileSync(status.details.path, args, {stdio: 'inherit'})
    return {outDir: resolve(outDir)}
  },

  async pack(artifactPath, outDir, opts = {}) {
    const absPath = resolve(artifactPath)
    if (!existsSync(absPath)) {
      throw new AdapterError('ARTIFACT_NOT_FOUND', 'cycles', `Artifact not found: ${absPath}`)
    }
    const ext = extname(absPath).toLowerCase()
    if (ext === '.rgba' || ext === '.f32') {
      return bloodshotAdapter.pack(absPath, outDir, {...opts, teacher_name: 'cycles'})
    }
    if (ext === '.py') {
      const status = await this.probe()
      if (!status.available) {
        throw new AdapterError('ADAPTER_NOT_INSTALLED', 'cycles',
          'Packing a Blender .py script directly requires Blender installed to evaluate Cycles AOVs.',
          {artifact: absPath, host_hint: this.host})
      }
      return this.bake({script: absPath, ...opts}, outDir)
    }
    if (ext === '.exr') {
      throw new AdapterError('EXR_DECODER_REQUIRED', 'cycles',
        'OpenEXR packing requires OpenEXR/oiiotool on the host; convert to linear .rgba float32 or run on Smarty.',
        {artifact: absPath})
    }
    const raw = await readFile(absPath)
    throw new AdapterError('UNSUPPORTED_ARTIFACT', 'cycles',
      `Unsupported Cycles artifact ${ext} (${raw.length} bytes). Expected .rgba, .f32, .exr, or .py.`)
  },
}
