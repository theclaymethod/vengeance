// Serves local files, drives Chrome WebGPU and appends browser parity metrics.
import {execFile} from 'node:child_process'
import {promisify,isDeepStrictEqual} from 'node:util'
import {createServer} from 'node:http'
import {readFile,writeFile,rename} from 'node:fs/promises'
import {extname,join} from 'node:path'
import {cpus} from 'node:os'

const readJSON=async p=>JSON.parse(await readFile(p))
const optional=async p=>{ try{return await readJSON(p)}catch(e){if(e.code!=='ENOENT')throw e} }
async function proofData(){
  const [rooms,field,targets]=await Promise.all([
    optional('dist/rooms/rooms.json'), optional('dist/surface/relic.json'),
    Promise.all(['light','sim','material'].map(t=>readJSON('dist/'+t+'/relic.json')))
  ])
  const extras={integrations:targets.every(t=>['tally','pulse'].every(n=>t.exports?.includes(n)))}
  if(rooms){
    await Promise.all(rooms.rooms.map(async room=>{
      if(!/^[a-zA-Z0-9_-]+$/.test(room))throw Error('Invalid room name')
      const {browser}=await readJSON('dist/rooms/'+room+'/certificate.json')
      if(!browser?.identical||!browser.dense_identical)throw Error('Replay all rooms before making the sheet')
    }))
    extras.rooms=rooms
  }
  if(field){
    const {browser,psnr}=await readJSON('dist/surface/certificate.json')
    if(!browser?.identical)throw Error('Replay the struct teacher before making the sheet')
    extras.field={input:field.schema.input.lanes,output:field.schema.output.lanes,psnr,values:browser.components}
  }
  return extras
}
const session='relic-'+process.pid, run=promisify(execFile)
const chrome=async(...args)=>{
  const {stdout}=await run('agent-browser',['--session',session,'--json',...args],{timeout:90000,maxBuffer:32*1024*1024})
  const r=JSON.parse(stdout)
  if(!r.success)throw Error(r.error)
  return r.data
}
const monitor=`<script>window.contexts=[];for(const T of[HTMLCanvasElement,OffscreenCanvas]){const g=T.prototype.getContext;T.prototype.getContext=function(k,...a){contexts.push(k);return g.call(this,k,...a)}}</script>`
const name=process.argv[2]
const folder=t=>name && name!=='--serve' ? process.argv[3]||'dist' : 'dist/'+t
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
const targetList=name && name!=='--serve' ? [name] : ['light','sim','material']
await Promise.all(targetList.map(async target=>{
  if(!['light','sim','material','struct'].includes(target))throw Error('Unknown target')
  const [{browser,...saved},replay]=await Promise.all([readJSON(join(folder(target),'certificate.json')),readJSON('.scratch/'+target+'.json')])
  if(!isDeepStrictEqual(saved,replay))throw Error('Held-out certificate does not match native replay')
  if(target==='struct'){
    if(!(saved.samples===8192&&saved.channels>0&&saved.max_error<=1&&Number.isFinite(saved.psnr)))throw Error('Invalid point-field certificate')
    return
  }
  const h=saved.held_out
  const rangeOK=Number.isFinite(h.psnr) && Number.isFinite(h.max_error) && (saved.hdr===true || (h.psnr>0 && h.max_error<=1))
  if(!(rangeOK && h.ssim>=-1 && h.ssim<=1 && h.p99>=0 && h.p99<=h.max_error && h.jitter>=0 && h.flat_steps<saved.sweep_tracks*(saved.sweep_steps-1)))
    throw Error('Invalid error certificate or frozen field')
}))
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const url='http://127.0.0.1:'+server.address().port+'/web/index.html'
const evaluate=async code=>(await chrome('eval',code)).result
try{
  if(name==='--serve'){
    console.log(url)
    await new Promise(r=>process.once('SIGINT',r))
  }else{
    const openUrl=url+(name?'?name='+encodeURIComponent(name):'')
    await chrome('--webgpu','--executable-path',process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','open',openUrl)
    await chrome('wait','--fn','Boolean(window.failure || window.measurements)')
    const [{failure,measurements,contexts},errData,conData]=await Promise.all([
      evaluate('({failure:window.failure,measurements:window.measurements,contexts:window.contexts})'),
      chrome('errors'), chrome('console')
    ])
    const errors=[...errData.errors,...conData.messages.filter(x=>x.type==='error')]
    if(failure||errors.length||(name!=='struct'&&!contexts.includes('webgpu'))||contexts.some(x=>/webgl/i.test(x)))throw Error(JSON.stringify({failure,errors,contexts}))
    if(measurements.length!==(name?1:3))throw Error('Incomplete Chrome replay')
    const host=cpus()[0].model
    await Promise.all(measurements.map(async m=>{
      const file=join(folder(m.name),'certificate.json'), cert=await readJSON(file)
      cert.browser={...m,host,webgl_contexts:0,console_errors:0}
      if(m.name==='struct'){
        if(!m.identical || m.components!==cert.samples*cert.channels)throw Error('Point-field parity failed')
        console.log('struct · '+m.components+' values identical on Metal and WebGPU')
      }else{
        if(!m.identical||!m.dense_identical)throw Error('Metal and WebGPU differ. Check both dense and tiled readbacks.')
        console.log(m.name+' · Metal ↔ WebGPU '+m.parity_db+' dB · '+m.teacher_ms.toFixed(3)+' → '+m.shader_ms.toFixed(3)+' ms · '+m.speedup.toFixed(1)+'× dense · '+m.matched_speedup.toFixed(2)+'× same grid')
      }
      const tmp=file+'.'+process.pid+'.tmp'
      await writeFile(tmp,JSON.stringify(cert,null,2)+'\n')
      await rename(tmp,file)
    }))
    if(name && measurements[0].motion){
      await chrome('screenshot',process.cwd()+'/.scratch/'+name+'-comparison.png')
      await evaluate('window.showWeakest()')
      await chrome('screenshot',process.cwd()+'/.scratch/'+name+'-weakest.png')
    }
    if(!name){
      const png=await evaluate('window.proof('+JSON.stringify(host)+','+JSON.stringify(await proofData())+')')
      if(!png)throw Error('No proof image')
      const bytes=Buffer.from(png.split(',')[1],'base64')
      await Promise.all([writeFile('.scratch/relic-v2-proof.png',bytes),writeFile('.scratch/relic-proof.png',bytes)])
    }
  }
}finally{
  server.close()
  if(name!=='--serve')await chrome('close').catch(()=>{})
}
