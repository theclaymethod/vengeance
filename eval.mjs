// Audit local scene evidence. Field certificates alone cannot establish scene parity.
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {readFile, readdir, realpath as real, stat, writeFile} from 'node:fs/promises'
import {dirname, extname, resolve} from 'node:path'
import {execFile, execFileSync} from 'node:child_process'
import {createServer} from 'node:http'
import {promisify} from 'node:util'

export const budgets = [840,1104,2088,3848,4920]
export const digest = async file => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
export async function tree(root, paths) {
  const hash = createHash('sha256')
  let files = 0
  async function visit(prefix) {
    const entries = (await readdir(resolve(root,prefix),{withFileTypes:true}))
      .filter(i => i.name !== '.git')
      .sort((a,b)=>Buffer.compare(Buffer.from(a.name),Buffer.from(b.name)))
    const hashes = await Promise.all(entries.map(i => i.isFile() ? digest(resolve(root,prefix+i.name)) : null))
    for (let idx = 0; idx < entries.length; idx++) {
      const item = entries[idx], path = prefix + item.name
      if (item.isDirectory()) await visit(path+'/')
      else if (item.isFile()) {
        hash.update(JSON.stringify([path,hashes[idx]]))
        paths?.add(path)
        files++
      } else throw Error('Expected regular source file or directory at '+path)
    }
  }
  await visit('')
  if (!files) throw Error('Empty source tree')
  return hash.digest('hex')
}
// Positive, linear camera-space depth (0 = background). Separate silhouette IoU from depth drift.
export function parity(a,b) {
  if (!a.length || a.length!==b.length || a.length%4) throw Error('Expected matching float32 depth buffers')
  let union=0, overlap=0
  const errors=new Float64Array(a.length/4)
  for(let i=0;i<a.length;i+=4) {
    const x=a.readFloatLE(i), y=b.readFloatLE(i)
    if(!Number.isFinite(x+y) || x<0 || y<0) throw Error('Invalid depth at pixel '+i/4)
    if(x || y) union++
    if(x && y) errors[overlap++]=Math.abs(x-y)/x
  }
  if(!overlap) throw Error('No overlapping foreground')
  const depth_p99=errors.subarray(0,overlap).sort()[Math.ceil(overlap*.99)-1], iou=overlap/union
  return {depth_p99,iou,pass:depth_p99<=0.005 && iou>=0.995}
}
async function depths(a,b) {
  const [ra,rb] = await Promise.all([real(a),real(b)])
  if(ra===rb) throw Error('Use two independent depth captures')
  const [ba,bb] = await Promise.all([readFile(a),readFile(b)])
  return parity(ba,bb)
}
const metric = m => Number.isFinite(m?.psnr) && Number.isFinite(m.ssim) && Math.abs(m.ssim)<=1
const limits = {flip_p99:0.15,patch_lpips:0.12,highlight_rel_mse:0.05,edge_flip:0.12,motion_residual:0.025}
export const worstDefect = scores => Math.max(...Object.entries(limits).map(([k,lim])=>{
  const x=scores?.[k]; return Number.isFinite(x) && x>=0 ? x/lim : NaN
}))
const byteCount = n => Number.isSafeInteger(n) && n>=0
const timed = v => v?.webgl===0 && Number.isInteger(v.timed_frames) && v.timed_frames>=600 &&
  Number.isFinite(v.p50_ms) && v.p50_ms>0 && Number.isFinite(v.p95_ms) && v.p95_ms>=v.p50_ms
export function dominates(control, candidate, target) {
  const a=control?.[target], b=candidate?.[target]
  return metric(a) && metric(b) && byteCount(control.bytes) && byteCount(candidate.bytes) &&
    Number.isFinite(control.p95_ms) && Number.isFinite(candidate.p95_ms) && control.bytes<=candidate.bytes &&
    control.p95_ms<=candidate.p95_ms && a.psnr>=b.psnr && a.ssim>=b.ssim
}
async function audit(file) {
  const r=JSON.parse(await readFile(file,'utf8')), local=p=>resolve(dirname(file),p), errors=[]
  const need=(ok,msg)=>{ if (!ok) errors.push(msg) }
  const lock=r.lock, variants=r.variants??{}
  const {verifyClimb,verifyIsolation}=await import('./climb.mjs')
  if (r.field_climb && lock?.sha256) {
    const receipt=local(r.field_climb)
    const [rows,field]=await Promise.all([verifyClimb(receipt,r.scene),readFile(receipt,'utf8').then(JSON.parse)])
    const prefix=r.modes?.[0]==='shared' || (!r.modes && !variants.m1_p840) ? 'p' : 'm1_p'
    for (const row of rows) need(variants[prefix+row.budget]?.weights_sha256===row.weights_sha256,prefix+row.budget+' differs from field climb')
    need(field.ref_hi===lock.sha256 && field.revision===lock.revision,'scene and field reference differ')
  } else errors.push('missing verified field climb and frozen reference')
  need(r.preliminary===false,'preliminary or unspecified evidence')
  need(typeof r.scene==='string' && !!r.scene.trim() && !!r.host,'missing scene or device')
  if (lock?.source && lock.copy && lock.revision && lock.sha256) {
    const [rs,rc,source,copy]=await Promise.all([real(local(lock.source)),real(local(lock.copy)),tree(local(lock.source)),tree(local(lock.copy))])
    need(rs!==rc,'source and copy must be separate')
    need(source===copy && copy===lock.sha256,'source copy differs from pinned source')
  } else errors.push('missing source lock')
  need(Array.isArray(lock?.depths) && lock.depths.length>0,'missing depth captures')
  for(const [frame,res] of await Promise.all((lock?.depths??[]).map(async f=>[f,await depths(local(f.original),local(f.port))])))
    need(res.pass,'depth or silhouette mismatch at '+frame.port)
  need(Number.isInteger(lock?.seed) && !!lock.rig && !!lock.training && !!lock.validation && !!lock.certification &&
    new Set([lock.training,lock.validation,lock.certification]).size===3,'missing rig or distinct train, validation and certification splits')
  const baseline=r.control??(variants.tiled?'tiled':'lut_teacher'), control=variants[baseline]
  need(!['ref_hi','ref_super','excised'].includes(baseline),'control must be a separate variant')
  const modes=r.modes??(variants.m1_p840?['m1','m2']:['shared'])
  if (!Array.isArray(modes) || !['shared','m1,m2'].includes(modes.join(','))) throw Error('Expected modes ["shared"] or ["m1","m2"]')
  need(!!r.offline?.solver && !!r.offline.settings && !!r.offline.alignment,'missing offline teacher provenance')
  if (modes[0]==='shared') need(!!r.offline?.sharedReason,'explain why both targets share a fit')
  const required=['ref_hi','ref_super','excised',baseline], candidates=[], seen=new Set()
  for (const mode of modes) for (const cap of budgets) {
    const id=(mode==='shared'?'':mode+'_')+'p'+cap, v=variants[id]
    required.push(id)
    if (!v) continue
    need(baseline!==id,'control cannot be a candidate')
    need(byteCount(v.bytes) && v.bytes>0 && v.bytes<=cap,id+' invalid byte count')
    need(Array.isArray(v.auxiliary),id+' declare auxiliary state files, even if empty')
    if (v.weights) {
      const path=local(v.weights), files=[path,...(v.auxiliary??[]).map(local)]
      const [sizes,sha]=await Promise.all([Promise.all(files.map(async f=>(await stat(f)).size)),digest(path)])
      need(sizes[0]>0 && sizes.reduce((a,b)=>a+b,0)===v.bytes,id+' total state size mismatch')
      need(sha===v.weights_sha256,id+' weight hash mismatch')
      need(!seen.has(mode+':'+sha),id+' duplicates another rung')
      seen.add(mode+':'+sha)
    } else errors.push(id+' missing weight file')
    const target=mode==='m1'?'vs_ref_hi':'vs_ref_super', dominated=dominates(control,v,target), defect=worstDefect(v.defects)
    need(Number.isFinite(defect),id+' missing or invalid worst-defect measurements')
    candidates.push({id,dominated,defect,eligible:!dominated && timed(v) && v.p95_ms<=1000/60 && metric(v[target]) && defect<=1 && (mode!=='m1'||v.p95_ms<control?.p95_ms)})
  }
  for (const id of required) {
    const v=variants[id]
    if (!v) { errors.push('missing '+id); continue }
    need(timed(v),id+' needs 600 moving frames, valid timings and zero WebGL')
    if (v.timing) {
      const trace=JSON.parse(await readFile(local(v.timing),'utf8'))
      verifyIsolation(trace.isolation)
      const times=trace.result?.[id]?.times
      if (!Array.isArray(times) || times.length!==v.timed_frames || !times.every(t=>Number.isFinite(t)&&t>0)) errors.push(id+' invalid raw timing series')
      else {
        times.sort((a,b)=>a-b)
        need(trace.result[id].webgl===0 && times[Math.ceil(times.length*.5)-1]===v.p50_ms &&
          times[Math.ceil(times.length*.95)-1]===v.p95_ms,id+' percentiles or WebGL disagree with raw run')
      }
    } else errors.push(id+' missing isolated timing trace')
    for (const ref of ['ref_hi','ref_super']) if (id!==ref) need(metric(v['vs_'+ref]),id+' missing scores against '+ref)
  }
  need(control && Number.isInteger(control.bytes) && control.bytes>=0,'record control bytes, including zero for analytic')
  const pair=r.pair
  if (pair?.movie && pair.sha256) {
    const path=local(pair.movie)
    need(await digest(path)===pair.sha256,'paired video hash mismatch')
    const stream=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_streams','-of','json',path])).streams[0]
    need(stream?.width===1920 && stream.height>=2160 && stream.avg_frame_rate==='60/1' &&
      +stream.nb_frames===pair.frames && pair.frames>=r.frames?.clip && r.frames.clip>0,'expected paired 1080p60 views')
    need(pair.top==='ref_hi' && candidates.some(c=>c.id===pair.bottom) && pair.rig===lock?.rig && pair.seed===lock?.seed && pair.webgl===0,'pair must match the locked rig and seed')
  } else errors.push('missing paired video and hash')
  const eligible=errors.length?[]:candidates.filter(c=>c.eligible).map(c=>c.id)
  console.log(JSON.stringify({scene:r.scene,complete:errors.length===0,eligible,
    defects:Object.fromEntries(candidates.map(c=>[c.id,c.defect])),
    preferControl:candidates.filter(c=>c.dominated).map(c=>c.id),errors},null,2))
  if (errors.length) process.exitCode=1
}
const execFileAsync = promisify(execFile)

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wgsl': 'text/plain; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
}

const WEBGL_MONITOR = `<script>(function(){window.__relicContexts=window.__relicContexts||[];for(const T of[globalThis.HTMLCanvasElement,globalThis.OffscreenCanvas]){if(!T?.prototype?.getContext)continue;const orig=T.prototype.getContext;T.prototype.getContext=function(k,...a){window.__relicContexts.push(String(k));return orig.call(this,k,...a)}}})();</script>`

export function computeZoomSweepMetrics({lumas, grids, times, webglContexts = 0}) {
  if (!Array.isArray(lumas) || lumas.length < 3) {
    throw Error('Zoom sweep requires at least 3 luminance samples')
  }
  let maxDeltaL = 0
  let maxDeltaLFrame = 0
  for (let i = 1; i < lumas.length; i++) {
    const d = Math.abs(lumas[i] - lumas[i - 1])
    if (d > maxDeltaL) {
      maxDeltaL = d
      maxDeltaLFrame = i
    }
  }

  let shimmerSum = 0
  let shimmerCount = 0
  if (Array.isArray(grids) && grids.length === lumas.length && grids[0]?.length > 0) {
    const cells = grids[0].length
    for (let i = 1; i < grids.length - 1; i++) {
      const prev = grids[i - 1]
      const curr = grids[i]
      const next = grids[i + 1]
      for (let c = 0; c < cells; c++) {
        const d2 = 0.5 * (next[c] - 2 * curr[c] + prev[c])
        shimmerSum += d2 * d2
        shimmerCount++
      }
    }
  } else {
    for (let i = 1; i < lumas.length - 1; i++) {
      const d2 = 0.5 * (lumas[i + 1] - 2 * lumas[i] + lumas[i - 1])
      shimmerSum += d2 * d2
      shimmerCount++
    }
  }
  const shimmerEnergy = shimmerCount > 0 ? shimmerSum / shimmerCount : 0

  const validTimes = (times ?? []).filter(t => Number.isFinite(t) && t > 0).sort((a, b) => a - b)
  if (!validTimes.length) throw Error('Zoom sweep recorded no valid frame timings')
  const p50Ms = validTimes[Math.ceil(validTimes.length * 0.5) - 1]
  const p95Ms = validTimes[Math.ceil(validTimes.length * 0.95) - 1]

  const gates = {
    max_delta_L_ok: maxDeltaL < 0.015,
    p95_ms_ok: p95Ms <= 16.67,
    webgl_zero_ok: webglContexts === 0,
  }
  return {
    max_delta_L: maxDeltaL,
    max_delta_L_frame: maxDeltaLFrame,
    shimmer_energy: shimmerEnergy,
    p50_ms: p50Ms,
    p95_ms: p95Ms,
    webgl_contexts: webglContexts,
    gates,
    pass: gates.max_delta_L_ok && gates.p95_ms_ok && gates.webgl_zero_ok,
  }
}

function parseZoomSweepArgs(args) {
  const opts = {
    target: null,
    frames: 120,
    minAlt: 0.05,
    maxAlt: 50000,
    width: 1920,
    height: 1080,
    warmup: 12,
    out: null,
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--frames') opts.frames = Number(args[++i])
    else if (a === '--min-alt') opts.minAlt = Number(args[++i])
    else if (a === '--max-alt') opts.maxAlt = Number(args[++i])
    else if (a === '--width') opts.width = Number(args[++i])
    else if (a === '--height') opts.height = Number(args[++i])
    else if (a === '--warmup') opts.warmup = Number(args[++i])
    else if (a === '--out') opts.out = args[++i]
    else if (!a.startsWith('--') && !opts.target) opts.target = a
    else throw Error('Unknown --zoom-sweep option: ' + a)
  }
  if (!opts.target) {
    throw Error('Usage: relic verify --zoom-sweep <url-or-file> [--frames N] [--min-alt M] [--max-alt M] [--width W] [--height H] [--out FILE]')
  }
  if (!Number.isInteger(opts.frames) || opts.frames < 3) throw Error('--frames must be an integer >= 3')
  if (!(opts.minAlt > 0 && opts.maxAlt > opts.minAlt)) throw Error('Expected 0 < --min-alt < --max-alt')
  return opts
}

async function zoomSweep(rawArgs) {
  const opts = parseZoomSweepArgs(rawArgs)
  const session = 'relic-zoom-' + process.pid + '-' + Date.now().toString(36)
  const chrome = async (...args) => {
    const {stdout} = await execFileAsync(
      'agent-browser',
      ['--session', session, '--json', ...args],
      {timeout: 180000, maxBuffer: 64 * 1024 * 1024}
    )
    const r = JSON.parse(stdout)
    if (!r.success) throw Error(r.error || 'agent-browser failed')
    return r.data
  }

  let server = null
  let openUrl = opts.target
  if (!/^https?:\/\//i.test(opts.target)) {
    const rootDir = process.cwd()
    const [urlPath, urlQuery] = opts.target.split('?')
    const absTarget = resolve(rootDir, urlPath)
    if (!absTarget.startsWith(rootDir)) {
      throw Error('Local target must reside inside the current workspace: ' + opts.target)
    }
    server = createServer(async (req, res) => {
      try {
        const reqPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
        const filePath = resolve(rootDir, '.' + reqPath)
        if (!filePath.startsWith(rootDir)) return res.writeHead(403).end()
        let data = await readFile(filePath)
        const ext = extname(filePath)
        if (ext === '.html') {
          const html = data.toString('utf8')
          data = html.includes('<head>')
            ? html.replace('<head>', '<head>' + WEBGL_MONITOR)
            : WEBGL_MONITOR + html
        }
        res.writeHead(200, {'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store'}).end(data)
      } catch (e) {
        res.writeHead(e.code === 'ENOENT' ? 404 : 500).end()
      }
    })
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const relPath = absTarget.slice(rootDir.length).replace(/\\/g, '/')
    openUrl = `http://127.0.0.1:${server.address().port}${relPath}${urlQuery ? '?' + urlQuery : ''}`
  }

  try {
    const chromePath = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    await chrome('--webgpu', '--executable-path', chromePath, 'open', openUrl)
    await chrome('set', 'viewport', String(opts.width), String(opts.height))
    await chrome('wait', '--fn', 'Boolean(window.__relicZoomReady || window.__relicRunZoomSweep || window.__relicSetAltitude || document.querySelector("canvas"))')

    const sweepScript = `(async () => {
      const cfg = ${JSON.stringify({
        frames: opts.frames,
        minAlt: opts.minAlt,
        maxAlt: opts.maxAlt,
        warmup: opts.warmup,
        width: opts.width,
        height: opts.height,
      })};
      const contexts = (window.__relicContexts || window.contexts || []).slice();
      const webglContexts = contexts.filter(c => /webgl/i.test(String(c))).length;
      const webgpuContexts = contexts.filter(c => /webgpu/i.test(String(c))).length;

      if (typeof window.__relicRunZoomSweep === 'function') {
        const res = await window.__relicRunZoomSweep(cfg);
        return {
          ...res,
          webglContexts: (res.webglContexts ?? 0) + webglContexts,
          webgpuContexts: Math.max(res.webgpuContexts ?? 0, webgpuContexts),
        };
      }

      const canvas = document.querySelector('canvas');
      if (!canvas) throw new Error('No canvas found for zoom-sweep');
      const gw = 32, gh = 18;
      const probe = document.createElement('canvas');
      probe.width = gw;
      probe.height = gh;
      const pctx = probe.getContext('2d', { willReadFrequently: true });
      const sampleFrame = () => {
        pctx.drawImage(canvas, 0, 0, gw, gh);
        const px = pctx.getImageData(0, 0, gw, gh).data;
        const grid = new Array(gw * gh);
        let sum = 0;
        for (let k = 0; k < gw * gh; k++) {
          const y = (0.2126 * px[k * 4] + 0.7152 * px[k * 4 + 1] + 0.0722 * px[k * 4 + 2]) / 255;
          grid[k] = y;
          sum += y;
        }
        return { mean: sum / (gw * gh), grid };
      };
      const nextFrame = () => new Promise(r => requestAnimationFrame(r));
      const logMin = Math.log10(cfg.minAlt);
      const logMax = Math.log10(cfg.maxAlt);

      for (let w = 0; w < cfg.warmup; w++) {
        if (typeof window.__relicSetAltitude === 'function') {
          await window.__relicSetAltitude(cfg.minAlt);
        }
        await nextFrame();
      }

      const times = [];
      const lumas = [];
      const grids = [];
      let prevTs = performance.now();
      for (let i = 0; i < cfg.frames; i++) {
        const u = cfg.frames > 1 ? i / (cfg.frames - 1) : 0;
        const alt = Math.pow(10, logMin + u * (logMax - logMin));
        const t0 = performance.now();
        if (typeof window.__relicSetAltitude === 'function') {
          await window.__relicSetAltitude(alt);
        }
        await nextFrame();
        const t1 = performance.now();
        const dt = typeof window.__relicLastGpuMs === 'number' && window.__relicLastGpuMs > 0
          ? window.__relicLastGpuMs
          : Math.max(t1 - t0, 0.001);
        times.push(dt);
        const s = sampleFrame();
        lumas.push(s.mean);
        grids.push(s.grid);
        prevTs = t1;
      }
      return {
        times,
        lumas,
        grids,
        webglContexts,
        webgpuContexts,
        width: canvas.width,
        height: canvas.height,
      };
    })()`

    const {result} = await chrome('eval', sweepScript)
    if (!result || !Array.isArray(result.lumas)) {
      throw Error('Zoom sweep returned invalid payload: ' + JSON.stringify(result))
    }

    const metrics = computeZoomSweepMetrics({
      lumas: result.lumas,
      grids: result.grids,
      times: result.times,
      webglContexts: result.webglContexts ?? 0,
    })

    const report = {
      mode: 'zoom-sweep',
      target: opts.target,
      frames: result.lumas.length,
      min_alt_m: opts.minAlt,
      max_alt_m: opts.maxAlt,
      width: result.width ?? opts.width,
      height: result.height ?? opts.height,
      ...metrics,
      ...(result.extra ? {extra: result.extra} : {}),
    }

    const outJson = JSON.stringify(report, null, 2)
    if (opts.out) {
      await writeFile(resolve(opts.out), outJson + '\n', 'utf8')
    }
    console.log(outJson)
    if (!report.pass) process.exitCode = 1
  } finally {
    await chrome('close').catch(() => {})
    if (server) server.close()
  }
}

const round3 = n => Number(n.toFixed(3))

export function computeBaselineVariance(runs) {
  if (!Array.isArray(runs) || runs.length < 2) {
    throw Error('Repeated unchanged baseline requires at least 2 runs before candidates')
  }
  const p50s = runs.map(r => r?.gpu_ms?.p50)
  const p95s = runs.map(r => r?.gpu_ms?.p95)
  if (!p50s.every(v => Number.isFinite(v) && v >= 0) || !p95s.every(v => Number.isFinite(v) && v >= 0)) {
    throw Error('All repeated baseline runs must have finite non-negative gpu_ms.p50 and gpu_ms.p95')
  }
  const mean = arr => arr.reduce((a, b) => a + b, 0) / arr.length
  const stddev = (arr, m) => {
    if (arr.length < 2) return 0
    const variance = arr.reduce((acc, x) => acc + (x - m) ** 2, 0) / (arr.length - 1)
    return Math.sqrt(variance)
  }
  const p50Mean = mean(p50s)
  const p50Min = Math.min(...p50s)
  const p50Max = Math.max(...p50s)
  const p50Spread = p50Max - p50Min
  const p50Stddev = stddev(p50s, p50Mean)
  const varianceFloor = Math.max(p50Spread, p50Stddev)

  const p95Mean = mean(p95s)
  const p95Spread = Math.max(...p95s) - Math.min(...p95s)
  const p95Stddev = stddev(p95s, p95Mean)

  return {
    run_count: runs.length,
    p50_runs_ms: p50s.map(round3),
    p50_mean_ms: round3(p50Mean),
    p50_min_ms: round3(p50Min),
    p50_max_ms: round3(p50Max),
    run_to_run_p50_spread_ms: round3(p50Spread),
    run_to_run_p50_stddev_ms: round3(p50Stddev),
    run_to_run_p50_rel_pct: p50Mean > 0 ? round3((p50Spread / p50Mean) * 100) : 0,
    variance_floor_ms: round3(varianceFloor),
    p95_runs_ms: p95s.map(round3),
    p95_mean_ms: round3(p95Mean),
    run_to_run_p95_spread_ms: round3(p95Spread),
    run_to_run_p95_stddev_ms: round3(p95Stddev),
  }
}

export function classifyCandidate(baselineVariance, candidateRun) {
  const cP50 = candidateRun?.gpu_ms?.p50
  if (!Number.isFinite(cP50) || cP50 < 0) {
    return {
      verdict: 'INVALID',
      gain_ms: null,
      gain_pct: null,
      variance_floor_ms: baselineVariance.variance_floor_ms,
      exceeds_variance: false,
      reason: 'candidate missing valid gpu_ms.p50',
    }
  }
  const gainMs = baselineVariance.p50_mean_ms - cP50
  const gainPct = baselineVariance.p50_mean_ms > 0
    ? (gainMs / baselineVariance.p50_mean_ms) * 100
    : 0
  const floor = baselineVariance.variance_floor_ms
  const absDelta = Math.abs(gainMs)

  if (absDelta <= floor) {
    return {
      verdict: 'INCONCLUSIVE',
      gain_ms: round3(gainMs),
      gain_pct: round3(gainPct),
      variance_floor_ms: floor,
      exceeds_variance: false,
      reason: `|delta| (${round3(absDelta)}ms) <= baseline run-to-run variance (${floor}ms)`,
    }
  }
  if (gainMs > floor) {
    return {
      verdict: 'IMPROVED',
      gain_ms: round3(gainMs),
      gain_pct: round3(gainPct),
      variance_floor_ms: floor,
      exceeds_variance: true,
      reason: `gain (${round3(gainMs)}ms) > baseline run-to-run variance (${floor}ms)`,
    }
  }
  return {
    verdict: 'REGRESSED',
    gain_ms: round3(gainMs),
    gain_pct: round3(gainPct),
    variance_floor_ms: floor,
    exceeds_variance: true,
    reason: `regression (${round3(-gainMs)}ms) > baseline run-to-run variance (${floor}ms)`,
  }
}

export function auditBenchmarkReport(report) {
  const errors = []
  const entries = []
  const results = Array.isArray(report?.results) ? report.results : []
  if (!results.length) errors.push('benchmark report contains no showcase results')

  for (const r of results) {
    if (r.status === 'skipped') continue
    const baseRuns = r.baseline_runs
    const cands = r.candidates || []
    if (!Array.isArray(baseRuns) || baseRuns.length < 2) {
      errors.push(`${r.id}: requires >= 2 repeated unchanged baseline runs before candidates (got ${baseRuns?.length ?? 0})`)
      continue
    }
    const baseUrls = new Set(baseRuns.map(b => b.target_key || b.url || ''))
    if (baseUrls.size !== 1) {
      errors.push(`${r.id}: repeated baseline runs were not unchanged (${baseUrls.size} distinct targets)`)
    }
    let variance
    try {
      variance = computeBaselineVariance(baseRuns)
    } catch (err) {
      errors.push(`${r.id}: ${err.message}`)
      continue
    }
    const lastBaselineEnd = Math.max(...baseRuns.map(b => Date.parse(b.finished_at || 0)))
    const candidateAudits = []
    for (const c of cands) {
      const candStart = Date.parse(c.started_at || 0)
      if (!Number.isFinite(lastBaselineEnd) || !Number.isFinite(candStart) || candStart < lastBaselineEnd) {
        errors.push(`${r.id}/${c.label}: candidate started before repeated unchanged baseline finished`)
      }
      const expected = classifyCandidate(variance, c)
      if (c.comparison?.verdict !== expected.verdict) {
        errors.push(`${r.id}/${c.label}: recorded verdict ${c.comparison?.verdict} disagrees with variance gate ${expected.verdict}`)
      }
      candidateAudits.push({ label: c.label, ...expected })
    }
    entries.push({ id: r.id, baseline_runs: baseRuns.length, variance, candidates: candidateAudits })
  }

  return { pass: errors.length === 0, errors, entries }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [arg,source,copy,...extra]=process.argv.slice(2)
  try {
    if (arg==='--zoom-sweep') {
      await zoomSweep(process.argv.slice(3))
    } else if (arg==='--benchmark-gate' && source && !copy) {
      const report = JSON.parse(await readFile(source, 'utf8'))
      const res = auditBenchmarkReport(report)
      console.log(JSON.stringify(res, null, 2))
      if (!res.pass) process.exitCode = 1
    } else if (arg==='--parity' && source && copy && !extra.length) {
      const m=await depths(source,copy); console.log(JSON.stringify(m)); if (!m.pass) process.exitCode=1
    } else if (arg==='--lock' && source && copy && !extra.length) {
      const [rs,rc,s1,s2]=await Promise.all([real(source),real(copy),tree(source),tree(copy)])
      if (rs===rc) throw Error('Use separate source and copy directories')
      if (s1!==s2) throw Error('Source and reference copy differ')
      console.log(JSON.stringify({source:resolve(source),copy:resolve(copy),sha256:s1}))
    } else if (arg && !source && !arg.startsWith('--')) await audit(arg)
    else throw Error('Usage: relic eval RESULTS.json | relic eval --lock SOURCE COPY | relic eval --parity ORIGINAL.f32 PORT.f32 | relic eval --benchmark-gate REPORT.json | relic verify --zoom-sweep URL')
  } catch (e) { console.error(e.message); process.exitCode=1 }
}
