// The browser host only serves local files, drives Google Chrome and appends
// observations. Training, certification, native execution and emission are Blood.
import {execFile} from 'node:child_process'
import {promisify,isDeepStrictEqual} from 'node:util'
import {createServer} from 'node:http'
import {readFile,writeFile,rename,mkdtemp,rm} from 'node:fs/promises'
import {extname,join} from 'node:path'
import {cpus} from 'node:os'
// Optional examples replay before the three screen targets in verify --all.
async function proofData(){
  const read=async path=>JSON.parse(await readFile(path))
  const optional=async path=>{
    try{return await read(path)}catch(e){if(e.code!=='ENOENT')throw e}
  }
  const rooms=await optional('dist/rooms/rooms.json')
  const field=await optional('dist/surface/relic.json')
  const extras={}
  if(rooms){
    for(const room of rooms.rooms){
      if(!/^[a-zA-Z0-9_-]+$/.test(room))throw Error('Invalid room name')
      const {browser}=await read('dist/rooms/'+room+'/certificate.json')
      if(!browser?.identical||!browser.dense_identical)throw Error('Replay all rooms before making the sheet')
    }
    extras.rooms=rooms
  }
  if(field){
    const {browser,psnr}=await read('dist/surface/certificate.json')
    if(!browser?.identical)throw Error('Replay the struct teacher before making the sheet')
    extras.field={input:field.schema.input.lanes,output:field.schema.output.lanes,psnr,values:browser.components}
  }
  const targets=await Promise.all(['light','sim','material'].map(t=>read('dist/'+t+'/relic.json')))
  extras.integrations=targets.every(t=>['tally','pulse'].every(n=>t.exports?.includes(n)))
  return extras
}

const session='relic-'+process.pid
const run=promisify(execFile)
async function chrome(...args){
  const {stdout}=await run('agent-browser',['--session',session,'--json',...args],{timeout:90000,maxBuffer:32*1024*1024})
  const r=JSON.parse(stdout)
  if(!r.success)throw Error(r.error)
  return r.data
}
const monitor=`<script>
window.contexts=[]
for(const type of [HTMLCanvasElement,OffscreenCanvas]){
  const get=type.prototype.getContext
  type.prototype.getContext=function(kind,...args){contexts.push(kind);return get.call(this,kind,...args)}
}
</script>`
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname
  const artifact=path.match(/^\/dist\/(light|sim|material|struct)\/(relic\.json|certificate\.json|runtime\.wasm|shader\.wgsl|tally\.wgsl|(?:weights|adapter)\.int8\.bin)$/)
  const capture=/^\/\.scratch\/(light|sim|material|struct)(?:\.fast|\.view[0-4])?\.(rgba|wgsl|points)$/.test(path)
  const web=/^\/web\/(index\.html|(?:relic|show|sheet)\.js)$/.test(path)
  const trunk=name && name!=='--serve' && path==='/dist/weights.int8.bin'
  if(!artifact&&!capture&&!web&&!trunk)return res.writeHead(404).end()
  try{
    const file=trunk ? join(folder(name),'../weights.int8.bin') : artifact ? join(folder(artifact[1]),artifact[2]) : web ? new URL('.'+path,import.meta.url) : '.'+path
    let data=await readFile(file)
    if(path.endsWith('.html'))data=data.toString().replace('<script type="module"',monitor+'<script type="module"')
    res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.json':'application/json'})[extname(path)]||'application/octet-stream'}).end(data)
  }catch(e){res.writeHead(e.code==='ENOENT'?404:500).end()}
})
const name=process.argv[2]
const folder=target=>name && name!=='--serve' ? process.argv[3]||'dist' : 'dist/'+target
for(const target of name && name!=='--serve' ? [name] : ['light','sim','material']){
  if(!['light','sim','material','struct'].includes(target))throw Error('Unknown target')
  const {browser,...saved}=JSON.parse(await readFile(join(folder(target),'certificate.json')))
  const replay=JSON.parse(await readFile('.scratch/'+target+'.json'))
  if(!isDeepStrictEqual(saved,replay))throw Error('Held-out certificate does not match native replay')
  if(target==='struct'){
    if(!(saved.samples===8192&&saved.channels>0&&saved.max_error<=1&&Number.isFinite(saved.psnr)))throw Error('Invalid point-field certificate')
    continue
  }
  const h=saved.held_out
  // Linear HDR errors can exceed one and unit-reference PSNR can be negative.
  const rangeOK=Number.isFinite(h.psnr) && Number.isFinite(h.max_error) &&
    (saved.hdr===true || (h.psnr>0 && h.max_error<=1))
  if(!(rangeOK && h.ssim>=-1 && h.ssim<=1 && h.p99>=0 && h.p99<=h.max_error &&
       h.jitter>=0 && h.flat_steps<saved.sweep_tracks*(saved.sweep_steps-1)))
    throw Error('Invalid error certificate or frozen field')
}
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const url='http://127.0.0.1:'+server.address().port+'/web/index.html'
const evaluate=async code=>(await chrome('eval',code)).result
try{
  if(name==='--serve'){
    console.log(url)
    await new Promise(resolve=>process.once('SIGINT',resolve))
  }else{
    await chrome('--webgpu','--executable-path',process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','open','about:blank')
    await chrome('open',url+(name?'?name='+encodeURIComponent(name):''))
    await chrome('wait','--fn','Boolean(window.failure || window.measurements)')
    const {failure,measurements,contexts}=await evaluate('({failure:window.failure,measurements:window.measurements,contexts:window.contexts})')
    const errors=[...(await chrome('errors')).errors,...(await chrome('console')).messages.filter(x=>x.type==='error')]
    if(failure||errors.length||(name!=='struct'&&!contexts.includes('webgpu'))||contexts.some(x=>/webgl/i.test(x)))throw Error(JSON.stringify({failure,errors,contexts}))
    if(measurements.length!==(name?1:3))throw Error('Incomplete Chrome replay')
    for(const m of measurements){
      const file=join(folder(m.name),'certificate.json')
      const cert=JSON.parse(await readFile(file))
      cert.browser={...m,host:cpus()[0].model,webgl_contexts:0,console_errors:0}
      if(m.name==='struct'){
        if(!m.identical || m.components!==cert.samples*cert.channels)throw Error('Point-field parity failed')
        console.log('struct · '+m.components+' values identical on Metal and WebGPU')
      }else{
        if(!m.identical||!m.dense_identical)throw Error('Metal and WebGPU differ. Check both dense and tiled readbacks.')
        console.log(m.name+' · Metal ↔ WebGPU '+m.parity_db+' dB · '+m.teacher_ms.toFixed(3)+' → '+m.shader_ms.toFixed(3)+' ms · '+m.speedup.toFixed(1)+'× dense · '+m.matched_speedup.toFixed(2)+'× same grid')
      }
      const staging=await mkdtemp(file+'.')
      try{
        const temp=join(staging,'certificate.json')
        await writeFile(temp,JSON.stringify(cert,null,2)+'\n')
        await rename(temp,file)
      }finally{
        await rm(staging,{recursive:true,force:true})
      }
    }
    if(name && measurements[0].motion){
      await chrome('screenshot',process.cwd()+'/.scratch/'+name+'-comparison.png')
      await evaluate('window.showWeakest()')
      await chrome('screenshot',process.cwd()+'/.scratch/'+name+'-weakest.png')
    }
    if(!name){
      const png=await evaluate('window.proof('+JSON.stringify(cpus()[0].model)+','+JSON.stringify(await proofData())+')')
      if(!png)throw Error('No proof image')
      const bytes=Buffer.from(png.split(',')[1],'base64')
      await writeFile('.scratch/relic-v2-proof.png',bytes)
      await writeFile('.scratch/relic-proof.png',bytes)
    }
  }
}finally{
  server.close()
  if(name!=='--serve')await chrome('close')
}
