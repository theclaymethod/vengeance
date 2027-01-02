// astro-sim (bcjordan/astro-sim, MIT) teacher adapter for Relic (rsp-v1).
// Probes astro_sim across ASTRO_SIM_PYTHON, Smarty's teachers venv, and python3,
// detects GPU/CPU backends (cuda, metal, webgpu, cpu), and supports bake & pack
// across the core astro-sim recipes with canonical relic-provenance-v1 receipts.
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises'
import os from 'node:os'
import {basename, dirname, extname, join, resolve} from 'node:path'
import {
  AdapterError,
  assignDisjointSplits,
  computeResidualImportance,
  encodePPM,
  sha256Buffer,
  writeRspPack,
} from './rspv1.mjs'
import {parseNpyFloat32} from './python-sim.mjs'

const SMARTY_ENV_ID = '78eeee5d-d941-4f0d-9d1c-8c43f8fef4e3'
const SMARTY_TEACHERS_PYTHON = '/Users/clayton/dev/teachers/.venv/bin/python'

export const ASTRO_SIM_RECIPES = Object.freeze({
  EarthOrbitRecipe: {
    name: 'EarthOrbitRecipe',
    summary: 'Planetary orbital radiometry, limb scattering, and terminator phase illumination',
    coord_frame: 'astro-spherical-eci',
    units: {length: 'km', angle: 'rad', radiance: 'linear_bt2020_rgb', time: 's'},
    feature_spec: {dim: 4, names: ['lat_n', 'lon_n', 'sun_phase', 'alt_n']},
    target_spec: {dim: 3, names: ['r', 'g', 'b'], hdr: true},
    byte_budget_hint: 3848,
  },
  KerrWavefrontTracer: {
    name: 'KerrWavefrontTracer',
    summary: 'Relativistic Kerr metric null geodesic & accretion-disk wavefront raytracing',
    coord_frame: 'boyer-lindquist',
    units: {length: 'rg', angle: 'rad', radiance: 'linear_hdr_rgb', spin: 'dimensionless'},
    feature_spec: {dim: 4, names: ['b_x', 'b_y', 'inclination', 'spin_a']},
    target_spec: {dim: 3, names: ['r', 'g', 'b'], hdr: true},
    byte_budget_hint: 4920,
  },
  HLLCSolver: {
    name: 'HLLCSolver',
    summary: 'Compressible astrophysical shock hydrodynamics (HLLC Riemann solver)',
    coord_frame: 'cartesian-mhd',
    units: {length: 'pc', density: 'kg/m3', velocity: 'km/s', pressure: 'Pa'},
    feature_spec: {dim: 4, names: ['x', 'y', 'mach', 't']},
    target_spec: {dim: 3, names: ['rho', 'vx', 'pressure']},
    byte_budget_hint: 4920,
  },
  ISMTurbulenceRecipe: {
    name: 'ISMTurbulenceRecipe',
    aliases: ['adding_doubling_slab'],
    summary: 'Interstellar medium dust turbulence & adding-doubling radiative transfer slab',
    coord_frame: 'slab-optical-depth',
    units: {optical_depth: 'dimensionless', angle: 'rad', radiance: 'linear_hdr_rgb'},
    feature_spec: {dim: 4, names: ['u', 'v', 'mu_view', 'tau']},
    target_spec: {dim: 3, names: ['r', 'g', 'b'], hdr: true},
    byte_budget_hint: 3848,
  },
  blackbody_bt2020: {
    name: 'blackbody_bt2020',
    summary: 'Planck blackbody spectral integration into linear Rec.2020 (BT.2020) RGB',
    coord_frame: 'spectral-planck',
    units: {temperature: 'K', redshift: 'z', radiance: 'linear_bt2020_rgb'},
    feature_spec: {dim: 4, names: ['log_temp', 'doppler_g', 'optical_depth', 'exposure']},
    target_spec: {dim: 3, names: ['r', 'g', 'b'], hdr: true},
    byte_budget_hint: 1104,
  },
  FourierPSFPass: {
    name: 'FourierPSFPass',
    summary: 'Diffraction-limited aperture Fourier PSF & polychromatic spike convolution',
    coord_frame: 'pupil-focal-plane',
    units: {angle: 'arcsec', wavelength: 'nm', intensity: 'linear_hdr_rgb'},
    feature_spec: {dim: 4, names: ['dx', 'dy', 'temp_n', 'aperture_n']},
    target_spec: {dim: 3, names: ['r', 'g', 'b'], hdr: true},
    byte_budget_hint: 2088,
  },
})

export function resolveAstroSimRecipe(recipeName = 'EarthOrbitRecipe') {
  const raw = String(recipeName || 'EarthOrbitRecipe').trim()
  if (ASTRO_SIM_RECIPES[raw]) return ASTRO_SIM_RECIPES[raw]
  const lower = raw.toLowerCase()
  for (const entry of Object.values(ASTRO_SIM_RECIPES)) {
    if (entry.name.toLowerCase() === lower) return entry
    if (entry.aliases?.some(a => a.toLowerCase() === lower)) return entry
  }
  throw new AdapterError('UNKNOWN_RECIPE', 'astro-sim',
    `Unknown astro-sim recipe "${recipeName}". Supported: ${Object.keys(ASTRO_SIM_RECIPES).join(', ')} (alias: adding_doubling_slab)`,
    {recipes: Object.keys(ASTRO_SIM_RECIPES)})
}

const PROBE_PY = `
import importlib.util, json, platform, sys

def has(mod):
    try:
        return importlib.util.find_spec(mod) is not None
    except Exception:
        return False

found = has("astro_sim")
version = None
if found:
    try:
        import astro_sim
        version = getattr(astro_sim, "__version__", "installed")
    except Exception:
        version = "installed"

backends = []
cuda_ok = False
if has("torch"):
    try:
        import torch
        if torch.cuda.is_available():
            cuda_ok = True
    except Exception:
        pass
if not cuda_ok and has("cupy"):
    cuda_ok = True
if cuda_ok:
    backends.append("cuda")

metal_ok = False
if platform.system() == "Darwin":
    if has("torch"):
        try:
            import torch
            metal_ok = bool(getattr(torch.backends, "mps", None) and torch.backends.mps.is_available())
        except Exception:
            pass
    if not metal_ok and platform.machine() == "arm64":
        metal_ok = True
if metal_ok:
    backends.append("metal")

if has("wgpu"):
    backends.append("webgpu")

backends.append("cpu")
print(json.dumps({
    "python": sys.version.split()[0],
    "executable": sys.executable,
    "found": found,
    "version": version,
    "backends": backends,
    "preferred_backend": backends[0],
}))
`

function getPythonCandidates() {
  const list = []
  if (process.env.ASTRO_SIM_PYTHON) list.push(process.env.ASTRO_SIM_PYTHON)
  if (existsSync(SMARTY_TEACHERS_PYTHON)) list.push(SMARTY_TEACHERS_PYTHON)
  list.push('python3')
  return [...new Set(list)]
}

function probeAstroSimPython() {
  const candidates = getPythonCandidates()
  const checked = []
  let fallback = null

  for (const bin of candidates) {
    try {
      const out = execFileSync(bin, ['-c', PROBE_PY], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim()
      const info = JSON.parse(out)
      checked.push({bin, python: info.python, found: info.found, backends: info.backends})
      if (info.found) {
        return {...info, bin, checked}
      }
      if (!fallback) fallback = {...info, bin}
    } catch {
      checked.push({bin, python: null, found: false, backends: []})
    }
  }

  return {
    found: false,
    version: null,
    python: fallback?.python ?? null,
    executable: fallback?.executable ?? null,
    bin: fallback?.bin ?? null,
    backends: fallback?.backends ?? ['cpu'],
    preferred_backend: fallback?.preferred_backend ?? 'cpu',
    checked,
  }
}

const BAKE_BRIDGE_PY = `
import inspect, json, os, sys
import numpy as np
import astro_sim

cfg = json.loads(sys.argv[1])
recipe_name = cfg["recipe"]
num_samples = int(cfg["num_samples"])
seed = int(cfg["seed"])
out_dir = cfg["stage_dir"]
os.makedirs(out_dir, exist_ok=True)

# Resolve recipe symbol on astro_sim or its submodules
target_obj = getattr(astro_sim, recipe_name, None)
if target_obj is None:
    for sub in ("recipes", "solvers", "physics", "optics", "color", "radiative"):
        try:
            mod = __import__(f"astro_sim.{sub}", fromlist=[recipe_name])
            target_obj = getattr(mod, recipe_name, None)
            if target_obj is not None:
                break
        except Exception:
            continue

if target_obj is None:
    raise RuntimeError(f"astro_sim does not expose recipe '{recipe_name}'")

rng = np.random.default_rng(seed)
result = target_obj(**cfg.get("recipe_kwargs", {})) if callable(target_obj) else target_obj
frame = result.render() if hasattr(result, "render") else (result.run() if hasattr(result, "run") else result)

prov_json = None
if hasattr(frame, "provenance") and hasattr(frame.provenance, "to_json"):
    raw_prov = frame.provenance.to_json()
    prov_json = json.loads(raw_prov) if isinstance(raw_prov, str) else raw_prov

# Extract float32 image/field arrays
img = None
for attr in ("rgb", "radiance", "data", "image", "field"):
    if hasattr(frame, attr):
        img = np.asarray(getattr(frame, attr), dtype=np.float32)
        break
if img is None:
    img = np.asarray(frame, dtype=np.float32)

if img.ndim == 3 and img.shape[2] >= 3:
    h, w = img.shape[0], img.shape[1]
    ys = (np.arange(h, dtype=np.float32) + 0.5) / h
    xs = (np.arange(w, dtype=np.float32) + 0.5) / w
    gx, gy = np.meshgrid(xs, ys)
    total = h * w
    idx = rng.choice(total, size=min(num_samples, total), replace=False) if total > num_samples else np.arange(total)
    feats = np.stack([
        gx.reshape(-1)[idx],
        gy.reshape(-1)[idx],
        np.full(len(idx), float(cfg.get("z", 0.5)), dtype=np.float32),
        np.full(len(idx), float(cfg.get("w", 0.5)), dtype=np.float32),
    ], axis=1).astype("<f4")
    targ = img.reshape(-1, img.shape[2])[idx, :3].astype("<f4")
    d_in, d_out = 4, 3
elif img.ndim == 2:
    n_avail = img.shape[0]
    idx = rng.choice(n_avail, size=min(num_samples, n_avail), replace=False) if n_avail > num_samples else np.arange(n_avail)
    d_out = min(3, img.shape[1])
    d_in = max(1, img.shape[1] - d_out)
    feats = img[idx, :d_in].astype("<f4")
    targ = img[idx, d_in:d_in + d_out].astype("<f4")
else:
    flat = img.reshape(-1).astype("<f4")
    n = min(num_samples, max(1, len(flat) // 3))
    feats = rng.random((n, 4), dtype=np.float32).astype("<f4")
    targ = flat[:n * 3].reshape(n, 3).astype("<f4")
    d_in, d_out = 4, 3

feats.tofile(os.path.join(out_dir, "features.f32"))
targ.tofile(os.path.join(out_dir, "target.f32"))
with open(os.path.join(out_dir, "meta.json"), "w") as f:
    json.dump({
        "num_samples": int(feats.shape[0]),
        "feature_dim": int(d_in),
        "target_dim": int(d_out),
        "astro_sim_version": getattr(astro_sim, "__version__", "installed"),
        "astro_sim_provenance": prov_json,
    }, f)
`

async function readSiblingProvenance(absPath) {
  const candidates = [
    `${absPath}.provenance.json`,
    join(dirname(absPath), `${basename(absPath, extname(absPath))}.provenance.json`),
    join(dirname(absPath), 'provenance.json'),
  ]
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        return JSON.parse(await readFile(p, 'utf8'))
      } catch {
        // ignore malformed sibling sidecar
      }
    }
  }
  return null
}

export const astroSimAdapter = {
  name: 'astro-sim',
  label: 'astro-sim (bcjordan/astro-sim, MIT)',
  host: 'smarty-m5-pro',
  capabilities: ['bake', 'pack', 'npy-reader', 'provenance-v1'],
  recipes: Object.keys(ASTRO_SIM_RECIPES),

  async probe() {
    const info = probeAstroSimPython()
    return {
      name: this.name,
      label: this.label,
      available: info.found,
      pack_available: true,
      host: this.host,
      capabilities: this.capabilities,
      details: info.found
        ? {
            python: info.python,
            executable: info.executable,
            version: info.version,
            backend: info.preferred_backend,
            backends: info.backends,
            recipes: Object.keys(ASTRO_SIM_RECIPES),
          }
        : {
            python: info.python,
            backends: info.backends,
            recipes: Object.keys(ASTRO_SIM_RECIPES),
            checked: info.checked,
            dispatch_host: 'smarty',
            dispatch_command: 'relic teacher dispatch <spec.json> --host smarty',
            environmentId: SMARTY_ENV_ID,
            reason: info.python
              ? `astro_sim not installed locally (pack-only mode ready; dispatch bake to Smarty via \`relic teacher dispatch <spec.json> --host smarty\`)`
              : 'python3 not found (pack-only mode ready for .npy/.f32/.rgba/.json; dispatch bake to Smarty)',
          },
    }
  },

  async renderRefHi(recipeInfo, meta = {}, rgbPreview = null) {
    if (rgbPreview && rgbPreview.width > 0 && rgbPreview.height > 0) {
      return [{name: 'plate_000.ppm', data: encodePPM(rgbPreview.width, rgbPreview.height, rgbPreview.rgb)}]
    }
    return [{
      name: 'plate_000.json',
      data: Buffer.from(JSON.stringify({
        schema: 'rsp-v1-plate',
        teacher: 'astro-sim',
        recipe: recipeInfo.name,
        summary: meta,
      }, null, 2) + '\n'),
    }]
  },

  async bake(spec, outDir) {
    const recipeInfo = resolveAstroSimRecipe(spec.recipe ?? 'EarthOrbitRecipe')
    const status = await this.probe()
    if (!status.available) {
      throw new AdapterError('ADAPTER_NOT_INSTALLED', 'astro-sim',
        `astro_sim is not installed on this host (pack-only mode available). Dispatch "${recipeInfo.name}" bake to Smarty via \`relic teacher dispatch <spec.json> --host smarty\` (environmentId=${SMARTY_ENV_ID}) or install bcjordan/astro-sim.`,
        {
          status: 'pack-only',
          recipe: recipeInfo.name,
          recipes: Object.keys(ASTRO_SIM_RECIPES),
          host_hint: this.host,
          environmentId: SMARTY_ENV_ID,
          dispatch_command: 'relic teacher dispatch <spec.json> --host smarty',
          checked_pythons: status.details.checked,
        })
    }

    const pythonBin = status.details.executable || 'python3'
    if (spec.script) {
      const scriptPath = resolve(spec.script)
      if (!existsSync(scriptPath)) {
        throw new AdapterError('SPEC_INVALID', 'astro-sim', `spec.script not found: ${scriptPath}`)
      }
      execFileSync(pythonBin, [scriptPath, '--recipe', recipeInfo.name, '--out', resolve(outDir)], {stdio: 'inherit'})
      return {outDir: resolve(outDir)}
    }

    const absOut = resolve(outDir)
    const stageDir = join(absOut, '.astro-sim-stage')
    await mkdir(stageDir, {recursive: true})
    try {
      const cfg = {
        recipe: spec.recipe === 'adding_doubling_slab' ? 'adding_doubling_slab' : recipeInfo.name,
        num_samples: spec.num_samples ?? 4096,
        seed: spec.seed ?? 42,
        stage_dir: stageDir,
        recipe_kwargs: spec.recipe_kwargs ?? {},
        z: spec.z ?? 0.5,
        w: spec.w ?? 0.5,
      }
      execFileSync(pythonBin, ['-c', BAKE_BRIDGE_PY, JSON.stringify(cfg)], {stdio: 'pipe'})
      const meta = JSON.parse(await readFile(join(stageDir, 'meta.json'), 'utf8'))
      const featBuf = await readFile(join(stageDir, 'features.f32'))
      const targBuf = await readFile(join(stageDir, 'target.f32'))
      const N = meta.num_samples
      const D_in = meta.feature_dim
      const D_out = meta.target_dim
      const features = new Float32Array(featBuf.buffer, featBuf.byteOffset, featBuf.byteLength / 4)
      const target = new Float32Array(targBuf.buffer, targBuf.byteOffset, targBuf.byteLength / 4)
      const base = new Float32Array(N * D_out)
      const baseSha = sha256Buffer(Buffer.from(base.buffer))
      const importance = computeResidualImportance(base, target, D_out, spec.importance_floor ?? 0.05)
      const {splits, counts, keys} = assignDisjointSplits(N, spec.splits)
      const plates = await this.renderRefHi(recipeInfo, {num_samples: N, feature_dim: D_in, target_dim: D_out})

      return writeRspPack(absOut, {
        teacher: 'astro-sim',
        version: String(meta.astro_sim_version ?? status.details.version ?? '1.0.0'),
        seed: cfg.seed,
        units: spec.units ?? recipeInfo.units,
        coord_frame: spec.coord_frame ?? recipeInfo.coord_frame,
        feature_spec: {dim: D_in, names: recipeInfo.feature_spec.names.slice(0, D_in)},
        target_spec: {dim: D_out, names: recipeInfo.target_spec.names.slice(0, D_out), hdr: Boolean(recipeInfo.target_spec.hdr)},
        analytic_base_id: spec.analytic_base_id ?? `${recipeInfo.name}#zero`,
        analytic_base_sha256: baseSha,
        byte_budget_hint: spec.byte_budget_hint ?? recipeInfo.byte_budget_hint,
        features,
        base,
        target,
        importance,
        splits,
        split_counts: counts,
        split_keys: keys,
        plates,
        provenance: {
          recipe: recipeInfo.name,
          teacher_version: String(meta.astro_sim_version ?? status.details.version ?? '1.0.0'),
          host: os.hostname(),
          backend: spec.backend ?? status.details.backend ?? 'cpu',
          source_sha256: sha256Buffer(Buffer.from(JSON.stringify({recipe: recipeInfo.name, cfg}))),
          astro_sim_provenance: meta.astro_sim_provenance ?? null,
        },
      })
    } finally {
      await rm(stageDir, {recursive: true, force: true})
    }
  },

  async pack(artifactPath, outDir, opts = {}) {
    const absPath = resolve(artifactPath)
    if (!existsSync(absPath)) {
      throw new AdapterError('ARTIFACT_NOT_FOUND', 'astro-sim', `Artifact not found: ${absPath}`)
    }
    const recipeInfo = resolveAstroSimRecipe(opts.recipe ?? 'EarthOrbitRecipe')
    const ext = extname(absPath).toLowerCase()
    const buf = await readFile(absPath)
    const siblingProv = await readSiblingProvenance(absPath)

    let N, D_in, D_out, features, target, base = null, embeddedProv = null, rgbPreview = null

    if (ext === '.json') {
      const doc = JSON.parse(buf.toString('utf8'))
      embeddedProv = doc.provenance ?? doc.frame_provenance ?? null
      const fArr = doc.features
      const tArr = doc.target
      if (!Array.isArray(fArr) || !Array.isArray(tArr) || fArr.length === 0) {
        throw new AdapterError('INVALID_JSON', 'astro-sim', 'JSON artifact must include non-empty features and target arrays')
      }
      const nestedF = Array.isArray(fArr[0])
      const nestedT = Array.isArray(tArr[0])
      N = nestedF ? fArr.length : (doc.num_samples ?? Math.floor(fArr.length / (opts.feature_dim ?? recipeInfo.feature_spec.dim)))
      D_in = nestedF ? fArr[0].length : (opts.feature_dim ?? doc.feature_dim ?? recipeInfo.feature_spec.dim)
      D_out = nestedT ? tArr[0].length : (opts.target_dim ?? doc.target_dim ?? recipeInfo.target_spec.dim)
      features = Float32Array.from(nestedF ? fArr.flat() : fArr)
      target = Float32Array.from(nestedT ? tArr.flat() : tArr)
      if (Array.isArray(doc.base)) {
        base = Float32Array.from(Array.isArray(doc.base[0]) ? doc.base.flat() : doc.base)
      }
    } else if (ext === '.npy') {
      const {shape, data} = parseNpyFloat32(buf)
      if (shape.length !== 2) {
        throw new AdapterError('INVALID_NPY_SHAPE', 'astro-sim', `Expected 2D [N, D_in+D_out] .npy array, got [${shape.join(', ')}]`)
      }
      N = shape[0]
      const totalCols = shape[1]
      D_in = opts.feature_dim ?? Math.max(1, totalCols - (opts.target_dim ?? recipeInfo.target_spec.dim))
      D_out = opts.target_dim ?? (totalCols - D_in)
      features = new Float32Array(N * D_in)
      target = new Float32Array(N * D_out)
      for (let i = 0; i < N; i++) {
        for (let d = 0; d < D_in; d++) features[i * D_in + d] = data[i * totalCols + d]
        for (let d = 0; d < D_out; d++) target[i * D_out + d] = data[i * totalCols + D_in + d]
      }
    } else if (ext === '.f32') {
      D_in = opts.feature_dim ?? recipeInfo.feature_spec.dim
      D_out = opts.target_dim ?? recipeInfo.target_spec.dim
      const stride = (D_in + D_out) * 4
      if (buf.length === 0 || buf.length % stride !== 0) {
        throw new AdapterError('INVALID_F32', 'astro-sim', `Raw .f32 size ${buf.length} is not a multiple of (D_in+D_out)*4 (${stride})`)
      }
      N = buf.length / stride
      features = new Float32Array(N * D_in)
      target = new Float32Array(N * D_out)
      for (let i = 0; i < N; i++) {
        const rowOff = i * stride
        for (let d = 0; d < D_in; d++) features[i * D_in + d] = buf.readFloatLE(rowOff + d * 4)
        for (let d = 0; d < D_out; d++) target[i * D_out + d] = buf.readFloatLE(rowOff + (D_in + d) * 4)
      }
    } else if (ext === '.rgba') {
      if (buf.length === 0 || buf.length % 16 !== 0) {
        throw new AdapterError('INVALID_RGBA', 'astro-sim', `Expected float32 RGBA buffer (multiple of 16 bytes), got ${buf.length} bytes`)
      }
      const rgba = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
      const totalPixels = rgba.length / 4
      const width = opts.width ?? Math.round(Math.sqrt(totalPixels * (16 / 9)))
      const height = opts.height ?? Math.max(1, Math.floor(totalPixels / width))
      N = width * height
      D_in = 4
      D_out = 3
      features = new Float32Array(N * 4)
      target = new Float32Array(N * 3)
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x
          features[i * 4 + 0] = (x + 0.5) / width
          features[i * 4 + 1] = (y + 0.5) / height
          features[i * 4 + 2] = opts.z ?? 0.5
          features[i * 4 + 3] = opts.w ?? 0.5
          target[i * 3 + 0] = rgba[i * 4 + 0]
          target[i * 3 + 1] = rgba[i * 4 + 1]
          target[i * 3 + 2] = rgba[i * 4 + 2]
        }
      }
      rgbPreview = {width, height, rgb: target}
    } else {
      throw new AdapterError('UNSUPPORTED_ARTIFACT', 'astro-sim',
        `Expected .npy, .f32, .rgba, or .json artifact for astro-sim; got ${ext}`)
    }

    let baseId = `${recipeInfo.name}#zero`
    let baseSha = null
    if (opts.base) {
      const baseBuf = await readFile(resolve(opts.base))
      if (baseBuf.length !== N * D_out * 4) {
        throw new AdapterError('BASE_SIZE_MISMATCH', 'astro-sim', `--base size ${baseBuf.length} != ${N * D_out * 4}`)
      }
      base = new Float32Array(baseBuf.buffer, baseBuf.byteOffset, baseBuf.byteLength / 4)
      baseId = basename(opts.base)
      baseSha = sha256Buffer(baseBuf)
    } else if (!base) {
      base = new Float32Array(N * D_out)
      baseSha = sha256Buffer(Buffer.from(base.buffer))
    } else {
      baseId = `${basename(absPath)}#base`
      baseSha = sha256Buffer(Buffer.from(base.buffer, base.byteOffset, base.byteLength))
    }

    const importance = computeResidualImportance(base, target, D_out)
    const {splits, counts, keys} = assignDisjointSplits(N, opts.splits)
    const plates = await this.renderRefHi(recipeInfo, {num_samples: N, feature_dim: D_in, target_dim: D_out}, rgbPreview)
    const mergedAstroProv = embeddedProv ?? siblingProv ?? null

    return writeRspPack(outDir, {
      teacher: 'astro-sim',
      version: String(mergedAstroProv?.astro_sim_version ?? opts.version ?? '1.0.0'),
      seed: opts.seed ?? mergedAstroProv?.seed ?? 42,
      units: opts.units ?? recipeInfo.units,
      coord_frame: opts.coord_frame ?? recipeInfo.coord_frame,
      feature_spec: {dim: D_in, names: recipeInfo.feature_spec.names.slice(0, D_in)},
      target_spec: {dim: D_out, names: recipeInfo.target_spec.names.slice(0, D_out), hdr: Boolean(recipeInfo.target_spec.hdr)},
      analytic_base_id: baseId,
      analytic_base_sha256: baseSha,
      byte_budget_hint: opts.byte_budget_hint ?? recipeInfo.byte_budget_hint,
      features,
      base,
      target,
      importance,
      splits,
      split_counts: counts,
      split_keys: keys,
      plates,
      provenance: {
        recipe: recipeInfo.name,
        teacher_version: String(mergedAstroProv?.astro_sim_version ?? opts.version ?? '1.0.0'),
        host: os.hostname(),
        backend: opts.backend ?? mergedAstroProv?.backend ?? 'pack',
        source_artifact: absPath,
        source_sha256: sha256Buffer(buf),
        astro_sim_provenance: mergedAstroProv,
      },
    })
  },
}
