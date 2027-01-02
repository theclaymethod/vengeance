// Audit local scene evidence. Field certificates alone cannot establish scene parity.
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {readFile, readdir, realpath as real, stat} from 'node:fs/promises'
import {dirname, resolve} from 'node:path'
import {execFileSync} from 'node:child_process'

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
    const entries = await readdir(resolve(root,prefix),{withFileTypes:true})
    for (const item of entries.sort((a,b)=>Buffer.compare(Buffer.from(a.name),Buffer.from(b.name)))) {
      if (item.name === '.git') continue
      const path = prefix + item.name
      if (item.isDirectory()) await visit(path+'/')
      else if (item.isFile()) {
        hash.update(JSON.stringify([path,await digest(resolve(root,path))]))
        paths?.add(path)
        files++
      } else throw Error('Expected regular source file or directory at '+path)
    }
  }
  await visit('')
  if (!files) throw Error('Empty source tree')
  return hash.digest('hex')
}
// Positive, linear camera-space depth. Zero marks background. Score silhouette
// differences separately so a background-heavy frame cannot hide depth drift.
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
  const depth_p99=errors.subarray(0,overlap).sort()[Math.ceil(overlap*.99)-1]
  const iou=overlap/union
  return {depth_p99,iou,pass:depth_p99<=0.005 && iou>=0.995}
}
async function depths(a,b) {
  if(await real(a)===await real(b)) throw Error('Use two independent depth captures')
  return parity(await readFile(a),await readFile(b))
}
const metric = m => Number.isFinite(m?.psnr) && Number.isFinite(m.ssim) && Math.abs(m.ssim)<=1
const limits={flip_p99:0.15,patch_lpips:0.12,highlight_rel_mse:0.05,edge_flip:0.12,motion_residual:0.025}
export function worstDefect(scores) {
  return Math.max(...Object.entries(limits).map(([name,limit])=>{
    const x=scores?.[name]
    return Number.isFinite(x) && x>=0 ? x/limit : NaN
  }))
}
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
  const r=JSON.parse(await readFile(file,'utf8'))
  const local=path=>resolve(dirname(file),path)
  const errors=[]
  const need=(ok,message)=>{if (!ok) errors.push(message)}
  const lock=r.lock, variants=r.variants??{}
  const {verifyClimb,verifyIsolation}=await import('./climb.mjs')
  if (r.field_climb && lock?.sha256) {
    const receipt=local(r.field_climb)
    const rows=await verifyClimb(receipt,r.scene)
    const prefix=r.modes?.[0]==='shared' || (!r.modes && !variants.m1_p840) ? 'p' : 'm1_p'
    for (const row of rows) {
      const id=prefix+row.budget
      need(variants[id]?.weights_sha256===row.weights_sha256,id+' differs from field climb')
    }
    const field=JSON.parse(await readFile(receipt,'utf8'))
    need(field.ref_hi===lock.sha256 && field.revision===lock.revision,'scene and field reference differ')
  } else errors.push('missing verified field climb and frozen reference')
  need(r.preliminary===false,'preliminary or unspecified evidence')
  need(typeof r.scene==='string' && !!r.scene.trim() && !!r.host,'missing scene or device')
  if (lock?.source && lock.copy && lock.revision && lock.sha256) {
    const source=await tree(local(lock.source)), copy=await tree(local(lock.copy))
    need(await real(local(lock.source)) !== await real(local(lock.copy)),'source and copy must be separate')
    need(source===copy && copy===lock.sha256,'source copy differs from pinned source')
  } else errors.push('missing source lock')
  need(Array.isArray(lock?.depths) && lock.depths.length>0,'missing depth captures')
  for(const frame of lock?.depths??[]) {
    const result=await depths(local(frame.original),local(frame.port))
    need(result.pass,'depth or silhouette mismatch at '+frame.port)
  }
  need(Number.isInteger(lock?.seed) && !!lock.rig && !!lock.training && !!lock.validation && !!lock.certification &&
    new Set([lock.training,lock.validation,lock.certification]).size===3,'missing rig or distinct train, validation and certification splits')
  const baseline=r.control??(variants.tiled?'tiled':'lut_teacher')
  const control=variants[baseline]
  need(!['ref_hi','ref_super','excised'].includes(baseline),'control must be a separate variant')
  const modes=r.modes??(variants.m1_p840?['m1','m2']:['shared'])
  if (!Array.isArray(modes) || !['shared','m1,m2'].includes(modes.join(','))) throw Error('Expected modes ["shared"] or ["m1","m2"]')
  need(!!r.offline?.solver && !!r.offline.settings && !!r.offline.alignment,'missing offline teacher provenance')
  if (modes[0]==='shared') need(!!r.offline?.sharedReason,'explain why both targets share a fit')
  const required=['ref_hi','ref_super','excised',baseline]
  const candidates=[]
  const seen=new Set()
  for (const mode of modes) for (const cap of budgets) {
    const id=(mode==='shared'?'':mode+'_')+'p'+cap
    required.push(id)
    const v=variants[id]
    if (!v) continue
    need(baseline!==id,'control cannot be a candidate')
    need(byteCount(v.bytes) && v.bytes>0 && v.bytes<=cap,id+' invalid byte count')
    need(Array.isArray(v.auxiliary),id+' declare auxiliary state files, even if empty')
    if (v.weights) {
      const path=local(v.weights)
      const files=[path,...(v.auxiliary??[]).map(local)]
      const sizes=await Promise.all(files.map(async f=>(await stat(f)).size))
      need(sizes[0]>0 && sizes.reduce((a,b)=>a+b,0)===v.bytes,id+' total state size mismatch')
      const sha=await digest(path)
      need(sha===v.weights_sha256,id+' weight hash mismatch')
      const key=mode+':'+sha
      need(!seen.has(key),id+' duplicates another rung')
      seen.add(key)
    }
    else errors.push(id+' missing weight file')
    const target=mode==='m1'?'vs_ref_hi':'vs_ref_super'
    const dominated=dominates(control,v,target)
    const defect=worstDefect(v.defects)
    const eligible=!dominated && timed(v) && v.p95_ms<=1000/60 && metric(v[target]) &&
      defect<=1 && (mode!=='m1'||v.p95_ms<control?.p95_ms)
    need(Number.isFinite(defect),id+' missing or invalid worst-defect measurements')
    candidates.push({id,dominated,eligible,defect})
  }
  for (const id of required) {
    const v=variants[id]
    if (!v) { errors.push('missing '+id); continue }
    need(timed(v),id+' needs 600 moving frames, valid timings and zero WebGL')
    if (v.timing) {
      const trace=JSON.parse(await readFile(local(v.timing),'utf8'))
      verifyIsolation(trace.isolation)
      const times=trace.result?.[id]?.times
      if (!Array.isArray(times) || times.length!==v.timed_frames || !times.every(t=>Number.isFinite(t)&&t>0)) {
        errors.push(id+' invalid raw timing series')
      } else {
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
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_streams','-of','json',path]))
    const stream=probe.streams[0]
    need(stream?.width===1920 && stream.height>=2160 && stream.avg_frame_rate==='60/1' &&
      +stream.nb_frames===pair.frames && pair.frames>=r.frames?.clip && r.frames.clip>0,'expected paired 1080p60 views')
    need(pair.top==='ref_hi' && candidates.some(c=>c.id===pair.bottom) && pair.rig===lock?.rig &&
      pair.seed===lock?.seed && pair.webgl===0,'pair must match the locked rig and seed')
  } else errors.push('missing paired video and hash')
  const eligible=errors.length?[]:candidates.filter(c=>c.eligible).map(c=>c.id)
  console.log(JSON.stringify({scene:r.scene,complete:errors.length===0,eligible,
    defects:Object.fromEntries(candidates.map(c=>[c.id,c.defect])),
    preferControl:candidates.filter(c=>c.dominated).map(c=>c.id),errors},null,2))
  if (errors.length) process.exitCode=1
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [arg,source,copy,...extra]=process.argv.slice(2)
  try {
    if (arg==='--parity' && source && copy && !extra.length) {
      const metrics=await depths(source,copy)
      console.log(JSON.stringify(metrics))
      if (!metrics.pass) process.exitCode=1
    } else if (arg==='--lock' && source && copy && !extra.length) {
      if (await real(source)===await real(copy)) throw Error('Use separate source and copy directories')
      const sha256=await tree(source)
      if (sha256!==await tree(copy)) throw Error('Source and reference copy differ')
      console.log(JSON.stringify({source:resolve(source),copy:resolve(copy),sha256}))
    } else if (arg && !source && !arg.startsWith('--')) await audit(arg)
    else throw Error('Usage: relic eval RESULTS.json | relic eval --lock SOURCE COPY | relic eval --parity ORIGINAL.f32 PORT.f32')
  } catch (error) {
    console.error(error.message)
    process.exitCode=1
  }
}
