// The browser host only serves local files, drives Google Chrome and appends
// observations. Training, certification, native execution and emission are Blood.
import {execFile} from 'node:child_process'
import {promisify,isDeepStrictEqual} from 'node:util'
import {createServer} from 'node:http'
import {readFile,writeFile,rename} from 'node:fs/promises'
import {extname,join} from 'node:path'
import {cpus} from 'node:os'
const session='vengeance-'+process.pid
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
  const artifact=path.match(/^\/dist\/(light|sim|material)\/(vengeance\.json|certificate\.json|runtime\.wasm|shader\.wgsl|(?:weights|adapter)\.int8\.bin)$/)
  const capture=/^\/\.scratch\/(light|sim|material)(?:\.fast)?\.(rgba|wgsl)$/.test(path)
  const web=/^\/web\/(index\.html|(?:vengeance|show|sheet)\.js)$/.test(path)
  if(!artifact&&!capture&&!web)return res.writeHead(404).end()
  try{
    const file=artifact ? join(folder(artifact[1]),artifact[2]) : web ? new URL('.'+path,import.meta.url) : '.'+path
    let data=await readFile(file)
    if(path.endsWith('.html'))data=data.toString().replace('<script type="module"',monitor+'<script type="module"')
    res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.json':'application/json'})[extname(path)]||'application/octet-stream'}).end(data)
  }catch(e){res.writeHead(e.code==='ENOENT'?404:500).end()}
})
const name=process.argv[2]
const folder=target=>name && name!=='--serve' ? process.argv[3]||'dist' : 'dist/'+target
for(const target of name && name!=='--serve' ? [name] : ['light','sim','material']){
  if(!['light','sim','material'].includes(target))throw Error('Unknown target')
  const {browser,...saved}=JSON.parse(await readFile(join(folder(target),'certificate.json')))
  const replay=JSON.parse(await readFile('.scratch/'+target+'.json'))
  if(!isDeepStrictEqual(saved,replay))throw Error('Held-out certificate does not match native replay')
  const h=saved.held_out
  if(!(h.psnr>0 && h.ssim>=-1 && h.ssim<=1 && h.p99>=0 && h.p99<=h.max_error &&
       h.max_error<=1 && h.jitter>=0 && h.flat_steps<saved.sweep_tracks*(saved.sweep_steps-1)))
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
    if(failure||errors.length||!contexts.includes('webgpu')||contexts.some(x=>/webgl/i.test(x)))throw Error(JSON.stringify({failure,errors,contexts}))
    const lines=[]
    if(measurements.length!==(name?1:3))throw Error('Incomplete Chrome replay')
    for(const m of measurements){
      const file=join(folder(m.name),'certificate.json')
      const cert=JSON.parse(await readFile(file))
      cert.browser={...m,host:cpus()[0].model,webgl_contexts:0,console_errors:0}
      lines.push(m.name+' · Metal ↔ WebGPU '+m.parity_db+' dB · '+m.teacher_ms.toFixed(3)+' → '+m.shader_ms.toFixed(3)+' ms · '+m.speedup.toFixed(1)+'×')
      console.log(lines.at(-1))
      if(!(Number(m.parity_db)>=40&&Number(m.dense_parity_db)>=40))throw Error('Parity below 40 dB')
      await writeFile(file+'.new',JSON.stringify(cert,null,2)+'\n')
      await rename(file+'.new',file)
    }
    if(!name){
      const png=await evaluate('window.proof('+JSON.stringify(cpus()[0].model)+','+JSON.stringify(lines)+')')
      if(png)await writeFile('.scratch/vengeance-proof.png',Buffer.from(png.split(',')[1],'base64'))
    }
  }
}finally{
  server.close()
  if(name!=='--serve')await chrome('close')
}
