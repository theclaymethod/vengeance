// MatDuet (iamNCJ/MatDuet + diff-bpy) teacher adapter.
// SECURITY: MatDuet executes untrusted agent-generated Python (bpy node graphs).
// Direct bake is refused unless running inside a credential-free isolated sandbox
// signaled by RELIC_MATDUET_SANDBOX=1.
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {extname, resolve} from 'node:path'
import {AdapterError} from './rspv1.mjs'
import {bloodshotAdapter} from './bloodshot.mjs'

function probeMatDuet() {
  try {
    const out = execFileSync('python3', [
      '-c',
      'import importlib.util, json; print(json.dumps({"diff_bpy": importlib.util.find_spec("diff_bpy") is not None, "matduet": importlib.util.find_spec("matduet") is not None}))',
    ], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
    return JSON.parse(out)
  } catch {
    return {diff_bpy: false, matduet: false}
  }
}

export const matduetAdapter = {
  name: 'matduet',
  label: 'MatDuet + diff-bpy (Sandboxed Material Synthesis)',
  host: 'sandboxed-linux-docker',
  capabilities: ['bake-sandboxed', 'pack', 'brdf-maps'],

  async probe() {
    const mods = probeMatDuet()
    const inSandbox = process.env.RELIC_MATDUET_SANDBOX === '1'
    return {
      name: this.name,
      label: this.label,
      available: mods.matduet && mods.diff_bpy && inSandbox,
      pack_available: true,
      host: this.host,
      capabilities: this.capabilities,
      details: {
        sandbox_required: true,
        untrusted_python: true,
        in_sandbox: inSandbox,
        modules: mods,
        reason: !mods.matduet || !mods.diff_bpy
          ? 'matduet/diff-bpy not installed (requires credential-free Linux/Docker sandbox)'
          : (!inSandbox ? 'Refusing unsandboxed execution: set RELIC_MATDUET_SANDBOX=1 only inside an isolated credential-free container' : undefined),
      },
    }
  },

  async renderRefHi() {
    throw new AdapterError('SANDBOX_REQUIRED', 'matduet', 'MatDuet rendering must execute inside a credential-free isolated sandbox')
  },

  async bake(spec, outDir) {
    if (process.env.RELIC_MATDUET_SANDBOX !== '1') {
      throw new AdapterError('SANDBOX_REQUIRED', 'matduet',
        'MatDuet executes untrusted agent-generated Python and MUST run inside a credential-free isolated Docker/Linux sandbox (RELIC_MATDUET_SANDBOX=1).',
        {host_hint: this.host, policy: 'no-host-credentials'})
    }
    const status = await this.probe()
    if (!status.available) {
      throw new AdapterError('ADAPTER_NOT_INSTALLED', 'matduet',
        'MatDuet / diff-bpy packages are not installed in this sandbox.',
        status.details)
    }
    const promptOrScript = resolve(spec.script ?? '')
    if (!spec.script || !existsSync(promptOrScript)) {
      throw new AdapterError('SPEC_INVALID', 'matduet', 'spec.script must point to a sandboxed MatDuet recipe')
    }
    execFileSync('python3', [promptOrScript, '--out', resolve(outDir)], {stdio: 'inherit'})
    return {outDir: resolve(outDir)}
  },

  async pack(artifactPath, outDir, opts = {}) {
    const absPath = resolve(artifactPath)
    if (!existsSync(absPath)) {
      throw new AdapterError('ARTIFACT_NOT_FOUND', 'matduet', `Artifact not found: ${absPath}`)
    }
    const ext = extname(absPath).toLowerCase()
    if (ext === '.rgba' || ext === '.f32') {
      return bloodshotAdapter.pack(absPath, outDir, {...opts, teacher_name: 'matduet', byte_budget_hint: opts.byte_budget_hint ?? 1600})
    }
    if (ext === '.py') {
      throw new AdapterError('SANDBOX_REQUIRED', 'matduet',
        'Cannot execute untrusted MatDuet Blender .py on host; bake inside credential-free sandbox to linear .rgba/.f32 first.',
        {artifact: absPath, host_hint: this.host})
    }
    throw new AdapterError('UNSUPPORTED_ARTIFACT', 'matduet', `Expected .rgba, .f32, or sandboxed .py artifact; got ${ext}`)
  },
}
