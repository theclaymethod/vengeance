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
const readJSON=async path=>JSON.parse(await readFile(path,'utf8'))
const check=(ok,message)=>{ if (!ok) throw Error(message) }
const write=(path,value)=>writeFile(path,JSON.stringify(value,null,2)+'\n',{flag:'wx'})
const text=(cmd,args)=>execFileSync(cmd,args,{encoding:'utf8',maxBuffer:32*1024*1024})

export async function reference(file) {
  const spec=await readJSON(file)
  const {scene,lock,teacher,teacher_sha256}=spec
  check(typeof scene==='string' && scene.trim() && /^[a-f0-9]{64}$/.test(lock?.sha256) &&
    /^[a-f0-9]{40}$/.test(lock.revision) && lock.repo && lock.source && lock.copy,
    'Require scene, lock.repo, source, copy, full upstream revision and ref_hi sha256')
  const local=p=>resolve(dirname(file),p)
  const a=await realpath(local(lock.source)), b=await realpath(local(lock.copy))
  const paths=new Set()
  check(a!==b && await tree(a,paths)===lock.sha256 && await tree(b)===lock.sha256,'Frozen ref_hi hash mismatch')
  // Check the original blobs, including filenames and the exact file count.
  const git=(...args)=>text('git',['-C',local(lock.repo),...args])
  check(git('rev-parse',lock.revision+'^{commit}').trim()===lock.revision,'Invalid upstream commit')
  const entries=git('ls-tree','-r','-z',lock.revision).split('\0').filter(Boolean)
  check(paths.size===entries.length,'Snapshot file count differs from upstream')
  for (const entry of entries) {
    const [header,...parts]=entry.split('\t'), path=parts.join('\t')
    const [mode,type,oid]=header.split(' ')
    check(type==='blob' && ['100644','100755'].includes(mode),'Unsupported upstream entry '+path)
    const data=await readFile(resolve(a,path))
    const blob=createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex')
    check(blob===oid,'Upstream blob mismatch '+path)
    check(paths.delete(path),'Untracked or duplicate snapshot entry '+path)
  }
  check(Array.isArray(lock.depths) && lock.depths.length,'Missing geometry parity captures')
  for (const frame of lock.depths) {
    const x=await realpath(local(frame.original)), y=await realpath(local(frame.port))
    check(x!==y && await digest(x)===frame.original_sha256 && await digest(y)===frame.port_sha256 &&
      parity(await readFile(x),await readFile(y)).pass,'Invalid depth pair '+frame.port)
  }
  check(teacher && await digest(local(teacher))===teacher_sha256,'Teacher hash mismatch')
  return {scene,teacher:local(teacher),teacher_sha256,revision:lock.revision,ref_hi:lock.sha256}
}

// The kernel owns the loopback socket, so a crashed runner cannot strand a lock.
// Refuse known external render workers too, including automated Chrome sessions.
function competitors() {
  const rows=text('ps',['-axo','pid=,ppid=,command=']).trim().split('\n')
    .map(line=>line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)).filter(Boolean)
  const parents=new Map(rows.map(([,pid,parent])=>[pid,parent]))
  const ours=String(process.pid)
  const related=(pid,target)=>{
    while(pid && pid!=='0'){if(pid===target)return true;pid=parents.get(pid)}
    return false
  }
  return rows.filter(([,pid,,cmd])=>!related(pid,ours) && !related(ours,pid) &&
    (/^(?:\S*\/)?(?:relic|fit_ladder|ladder|pulse|pulsecapture|bloodshot|blender)(?: |$)/i.test(cmd) ||
    (/^.*\.app\/Contents\/MacOS\/(Google Chrome|Chromium) /.test(cmd) &&
     / --(?:headless|enable-automation|remote-debugging-pipe|enable-unsafe-webgpu)\b/.test(cmd) &&
     !cmd.startsWith('/bin/')))).map(([,pid])=>Number(pid))
}
function utilization(){
  const readings=[...text('ioreg',['-r','-d','1','-c','IOAccelerator']).matchAll(/"Device Utilization %"=(\d+)/g)]
  check(readings.length===1,'Need one observable Metal GPU')
  return Number(readings[0][1])
}
export async function isolated(work) {
  const server=createServer(socket=>socket.destroy())
  server.listen(47839,'127.0.0.1')
  try { await once(server,'listening') }
  catch (e) { throw Error('GPU reservation unavailable: '+e.code) }
  const samples=[]
  let failure, timer
  const observe=()=>{
    const pids=competitors()
    samples.push({ms:Date.now(),pids})
    check(!pids.length,'Concurrent GPU worker PID '+pids.join(', '))
  }
  try {
    const idle=[]
    for(let i=0;i<3;i++){
      observe()
      idle.push(utilization())
      check(idle[i]<25,'GPU busy before timing: '+idle[i]+'%')
      await delay(250)
    }
    const start=Date.now()
    timer=setInterval(()=>{try{observe()}catch(e){failure=e}},250)
    const result=await work()
    observe()
    if(failure)throw failure
    const end=samples.at(-1).ms
    const isolation={start,end,idle,samples}
    verifyIsolation(isolation)
    return {result,isolation}
  } finally {clearInterval(timer);server.close()}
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
  const sorted=[...times].sort((a,b)=>a-b)
  return {p50_ms:sorted[49],p95_ms:sorted[94]}
}
async function ledger(dir,ref) {
  const rows=[]
  let device,teacher
  for(const budget of budgets) {
    const path=name=>resolve(dir,String(budget),name)
    const r=await readJSON(path('autoresearch.json')), c=await readJSON(path('certificate.json'))
    const bytes=await readFile(path('weights.int8.bin'))
    const frozen=await readFile(path('search-teacher.wgsl'))
    device??=r.device
    teacher??=c.teacher_crc32
    check(device && device===r.device && teacher===c.teacher_crc32 && crc32(frozen)===teacher &&
      r.teacher===ref.teacher && r.budget===budget && c.packed_bytes===budget && bytes.length===budget &&
      crc32(bytes)===c.weights_crc32 && r.completed_trials===5 && r.validation.seed!==c.survey.seed &&
      c.survey.seed===r.certification.seed,'Invalid ladder at '+budget+' B')
    const pair=[r.control_holdout,c.held_out].map(({psnr,ssim},i)=>{
      check(Number.isFinite(psnr)&&Number.isFinite(ssim)&&Math.abs(ssim)<=1,'Missing held-out metrics')
      return {psnr,ssim,...stats(i?r.selected_ms:r.control_ms)}
    })
    rows.push({budget,device,strategy:r.winner.strategy,baseline:pair[0],selected:pair[1],
      weights_sha256:await digest(path('weights.int8.bin')),raw_sha256:await digest(path('autoresearch.json')),
      certificate_sha256:await digest(path('certificate.json'))})
  }
  return rows
}
export async function verifyClimb(file,scene){
  const r=await readJSON(file)
  check(r.scene===scene && r.spec && r.scope==='field','Wrong scene or missing field receipt')
  verifyIsolation(r.isolation)
  const ref=await reference(r.spec)
  check(ref.scene===scene && ref.ref_hi===r.ref_hi && ref.revision===r.revision &&
    ref.teacher_sha256===r.teacher_sha256 && await digest(r.spec)===r.spec_sha256,'Changed climb inputs')
  const rows=await ledger(dirname(file),ref)
  check(JSON.stringify(rows)===JSON.stringify(r.rows),'Changed five-rung ledger')
  return rows
}
async function climb(spec,out){
  const ref=await reference(spec), spec_sha256=await digest(spec)
  const {isolation}=await isolated(async()=>{
    await mkdir(out)
    const child=spawn(resolve(root,'.relic/fit_ladder'),[ref.teacher,resolve(out)],{stdio:'inherit',timeout:180000})
    const [code]=await once(child,'exit')
    check(code===0,'Incomplete fit ladder')
  })
  const rows=await ledger(out,ref)
  await reference(spec)
  check(await digest(spec)===spec_sha256,'Climb input changed during fit')
  const path=resolve(out,'climb.json')
  await write(path,{scope:'field',spec:resolve(spec),spec_sha256,...ref,isolation,rows})
  console.log('Verified five-budget field ledger:',path)
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    const [mode,spec,flag,out,...extra]=process.argv.slice(2)
    check(mode==='--climb' && spec && flag==='--out' && out && !extra.length,'Use --climb SPEC.json --out NEW_DIR')
    await climb(resolve(spec),resolve(out))
  }catch(e){console.error('Climb rejected:',e.message);process.exitCode=1}
}
