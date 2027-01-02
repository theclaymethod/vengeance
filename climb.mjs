// Certified field comparisons are separate from a one-budget exploratory bake.
import {createServer} from 'node:net'
import {execFileSync, spawn} from 'node:child_process'
import {once} from 'node:events'
import {readFile,writeFile,mkdir,realpath} from 'node:fs/promises'
import {dirname,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {crc32} from 'node:zlib'
import {budgets,digest,tree,parity} from './eval.mjs'

const root=dirname(fileURLToPath(import.meta.url))
const sha256=buf=>createHash('sha256').update(buf).digest('hex')
const readJSON=async path=>JSON.parse(await readFile(path,'utf8'))
const check=(ok,message)=>{ if (!ok) throw Error(message) }
const text=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',maxBuffer:32*1024*1024})

export async function reference(file) {
  const spec=await readJSON(file), {scene,lock,teacher,teacher_sha256}=spec
  check(typeof scene==='string' && scene.trim() && /^[a-f0-9]{64}$/.test(lock?.sha256) &&
    /^[a-f0-9]{40}$/.test(lock.revision) && lock.repo && lock.source && lock.copy,
    'Require scene, lock.repo, source, copy, full upstream revision and ref_hi sha256')
  const local=p=>resolve(dirname(file),p), paths=new Set()
  const [a,b]=await Promise.all([realpath(local(lock.source)),realpath(local(lock.copy))])
  const [ha,hb]=await Promise.all([tree(a,paths),tree(b)])
  check(a!==b && ha===lock.sha256 && hb===lock.sha256,'Frozen ref_hi hash mismatch')
  const git=(...args)=>text('git',['-C',local(lock.repo),...args])
  check(git('rev-parse',lock.revision+'^{commit}').trim()===lock.revision,'Invalid upstream commit')
  const entries=git('ls-tree','-r','-z',lock.revision).split('\0').filter(Boolean)
  check(paths.size===entries.length,'Snapshot file count differs from upstream')
  await Promise.all(entries.map(async entry=>{
    const [header,...parts]=entry.split('\t'), path=parts.join('\t'), [mode,type,oid]=header.split(' ')
    check(type==='blob' && (mode==='100644'||mode==='100755'),'Unsupported upstream entry '+path)
    const data=await readFile(resolve(a,path))
    check(createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')===oid,'Upstream blob mismatch '+path)
    check(paths.delete(path),'Untracked or duplicate snapshot entry '+path)
  }))
  check(Array.isArray(lock.depths) && lock.depths.length,'Missing geometry parity captures')
  await Promise.all(lock.depths.map(async frame=>{
    const [x,y]=await Promise.all([realpath(local(frame.original)),realpath(local(frame.port))])
    const [bx,by]=await Promise.all([readFile(x),readFile(y)])
    check(x!==y && sha256(bx)===frame.original_sha256 && sha256(by)===frame.port_sha256 && parity(bx,by).pass,'Invalid depth pair '+frame.port)
  }))
  check(teacher && await digest(local(teacher))===teacher_sha256,'Teacher hash mismatch')
  return {scene,teacher:local(teacher),teacher_sha256,revision:lock.revision,ref_hi:lock.sha256}
}

function competitors() {
  const rows=text('ps',['-axo','pid=,ppid=,command=']).trim().split('\n')
    .map(l=>l.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)).filter(Boolean)
  const parents=new Map(rows.map(([,pid,ppid])=>[pid,ppid])), ours=String(process.pid)
  const related=(pid,t)=>{ while(pid && pid!=='0'){if(pid===t)return true;pid=parents.get(pid)} return false }
  return rows.filter(([,pid,,cmd])=>!related(pid,ours) && !related(ours,pid) &&
    (/^(?:\S*\/)?(?:relic|fit_ladder|ladder|pulse|pulsecapture|bloodshot|blender)(?: |$)/i.test(cmd) ||
    (/^.*\.app\/Contents\/MacOS\/(Google Chrome|Chromium) /.test(cmd) &&
     / --(?:headless|enable-automation|remote-debugging-pipe|enable-unsafe-webgpu)\b/.test(cmd) && !cmd.startsWith('/bin/')))).map(([,pid])=>Number(pid))
}
function utilization(){
  const readings=[...text('ioreg',['-r','-d','1','-c','IOAccelerator']).matchAll(/"Device Utilization %"=(\d+)/g)]
  check(readings.length===1,'Need one observable Metal GPU')
  return Number(readings[0][1])
}
export async function isolated(work) {
  const server=createServer(s=>s.destroy())
  server.listen(47839,'127.0.0.1')
  try { await once(server,'listening') } catch (e) { throw Error('GPU reservation unavailable: '+e.code) }
  const samples=[]
  let failure, timer
  const observe=()=>{ const pids=competitors(); samples.push({ms:Date.now(),pids}); check(!pids.length,'Concurrent GPU worker PID '+pids.join(', ')) }
  try {
    const idle=[]
    for(let i=0;i<3;i++){ observe(); idle.push(utilization()); check(idle[i]<25,'GPU busy before timing: '+idle[i]+'%'); await delay(250) }
    const start=Date.now()
    timer=setInterval(()=>{try{observe()}catch(e){failure=e}},250)
    const result=await work()
    observe()
    if(failure) throw failure
    const isolation={start,end:samples.at(-1).ms,idle,samples}
    verifyIsolation(isolation)
    return {result,isolation}
  } finally { clearInterval(timer); server.close() }
}
export function verifyIsolation({start,end,idle,samples}={}) {
  check(Number.isSafeInteger(start) && Number.isSafeInteger(end) && end>start &&
    idle?.length===3 && idle.every(x=>Number.isInteger(x)&&x>=0&&x<25) &&
    Array.isArray(samples) && samples.length>=4 && samples[0].ms<=start && samples.at(-1).ms>=end-100 &&
    samples.every(({ms,pids},i)=>Number.isSafeInteger(ms)&&Array.isArray(pids)&&!pids.length &&
      (!i || (ms>=samples[i-1].ms && ms-samples[i-1].ms<1000))),'Missing or interrupted GPU isolation trace')
}
function stats(times) {
  check(Array.isArray(times) && times.length===100 && times.every(x=>Number.isFinite(x)&&x>0),'Need 100 valid alternating Metal timings')
  const s=[...times].sort((a,b)=>a-b)
  return {p50_ms:s[49],p95_ms:s[94]}
}
async function ledger(dir,ref) {
  const loaded=await Promise.all(budgets.map(async budget=>{
    const p=name=>resolve(dir,String(budget),name)
    const [rawBuf,certBuf,bytes,frozen]=await Promise.all(['autoresearch.json','certificate.json','weights.int8.bin','search-teacher.wgsl'].map(n=>readFile(p(n))))
    return {budget,rawBuf,certBuf,bytes,frozen,r:JSON.parse(rawBuf),c:JSON.parse(certBuf)}
  }))
  const device=loaded[0]?.r.device, teacher=loaded[0]?.c.teacher_crc32
  return loaded.map(({budget,rawBuf,certBuf,bytes,frozen,r,c})=>{
    check(device && device===r.device && teacher===c.teacher_crc32 && crc32(frozen)===teacher &&
      r.teacher===ref.teacher && r.budget===budget && c.packed_bytes===budget && bytes.length===budget &&
      crc32(bytes)===c.weights_crc32 && r.completed_trials===5 && r.validation.seed!==c.survey.seed &&
      c.survey.seed===r.certification.seed,'Invalid ladder at '+budget+' B')
    const [baseline,selected]=[r.control_holdout,c.held_out].map(({psnr,ssim},i)=>{
      check(Number.isFinite(psnr)&&Number.isFinite(ssim)&&Math.abs(ssim)<=1,'Missing held-out metrics')
      return {psnr,ssim,...stats(i?r.selected_ms:r.control_ms)}
    })
    return {budget,device,strategy:r.winner.strategy,baseline,selected,
      weights_sha256:sha256(bytes),raw_sha256:sha256(rawBuf),certificate_sha256:sha256(certBuf)}
  })
}
export async function verifyClimb(file,scene){
  const r=await readJSON(file)
  check(r.scene===scene && r.spec && r.scope==='field','Wrong scene or missing field receipt')
  verifyIsolation(r.isolation)
  const [ref,specSha]=await Promise.all([reference(r.spec),digest(r.spec)])
  const rows=await ledger(dirname(file),ref)
  check(ref.scene===scene && ref.ref_hi===r.ref_hi && ref.revision===r.revision &&
    ref.teacher_sha256===r.teacher_sha256 && specSha===r.spec_sha256,'Changed climb inputs')
  check(JSON.stringify(rows)===JSON.stringify(r.rows),'Changed five-rung ledger')
  return rows
}
async function climb(spec,out){
  const [ref,spec_sha256]=await Promise.all([reference(spec),digest(spec)])
  const {isolation}=await isolated(async()=>{
    await mkdir(out)
    const child=spawn(resolve(root,'.relic/fit_ladder'),[ref.teacher,resolve(out)],{stdio:'inherit',timeout:180000})
    const [code]=await once(child,'exit')
    check(code===0,'Incomplete fit ladder')
  })
  const [rows,,afterSha]=await Promise.all([ledger(out,ref),reference(spec),digest(spec)])
  check(afterSha===spec_sha256,'Climb input changed during fit')
  const path=resolve(out,'climb.json')
  await writeFile(path,JSON.stringify({scope:'field',spec:resolve(spec),spec_sha256,...ref,isolation,rows},null,2)+'\n',{flag:'wx'})
  console.log('Verified five-budget field ledger:',path)
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    const [mode,spec,flag,out,...extra]=process.argv.slice(2)
    check(mode==='--climb' && spec && flag==='--out' && out && !extra.length,'Use --climb SPEC.json --out NEW_DIR')
    await climb(resolve(spec),resolve(out))
  }catch(e){console.error('Climb rejected:',e.message);process.exitCode=1}
}
