// One immutable snapshot per capture. Never expose the project directory.
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdtemp, readFile, stat} from 'node:fs/promises'
import {createServer} from 'node:http'
import {homedir} from 'node:os'
import {join, resolve} from 'node:path'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'

async function capture(dir) {
  const assets = new Map()
  async function add(url, path, type) {
    const bytes = await readFile(path)
    assets.set(url, {bytes, type})
    return bytes
  }
  const report = JSON.parse(await readFile(join(dir,'autoresearch.json')))
  const meta = JSON.parse(await add('/bundle/relic.json',join(dir,'relic.json'),'application/json'))
  const {packed_bytes, width, frequency} = report.winner
  if (meta.version !== 1 || meta.adapter || report.target !== meta.target ||
      packed_bytes !== meta.count || width !== meta.ir.width || frequency !== meta.ir.frequency)
    throw Error('Saved field does not match the search report')
  await add('/',new URL('web/capture.html',import.meta.url),'text/html')
  await add('/relic.js',new URL('web/relic.js',import.meta.url),'text/javascript')
  await add('/clock.wasm',new URL('.relic/runtime.wasm',import.meta.url),'application/wasm')
  for (const name of ['runtime.wasm','shader.wgsl','weights.int8.bin',
      ...(meta.exports?.includes('tally') ? ['tally.wgsl'] : [])])
    await add('/bundle/'+name,join(dir,name),'application/octet-stream')

  const server = createServer((req,res)=>{
    const asset = assets.get(req.url)
    if (!asset || req.method !== 'GET') return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':asset.type,'Cache-Control':'no-store'}).end(asset.bytes)
  })
  const output = await mkdtemp(join(dir,'capture-'))
  const movie = join(output,'relic.mp4')
  const preset = process.env.PULSE_RELIC_CAPTURE || join(homedir(),'dev/pulse/launch/relic/capture.mjs')
  const usePreset = Boolean(process.env.PULSE_RELIC_CAPTURE) || existsSync(preset)
  try {
    await new Promise((ready,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ready))
    const url = 'http://127.0.0.1:'+server.address().port+'/'
    // CLI-only installs have no launch checkout. Never retry a failed preset behind the user's back.
    const [command,...args] = usePreset
      ? [process.execPath,preset,'winner',url,output]
      : [process.env.PULSE_BIN || 'pulse','capture','relic',url,'180','--target','landscape','-o',movie]
    const {stdout} = await promisify(execFile)(command,args,
      {env:{...process.env,PULSE_EVAL_LOG:'off'},timeout:540000})
    if (usePreset) {
      const receipt = JSON.parse(await readFile(join(output,'capture.json'),'utf8'))
      if (receipt.preset !== 'winner' || receipt.movie !== 'relic.mp4' ||
          receipt.sha256 !== createHash('sha256').update(await readFile(movie)).digest('hex'))
        throw Error('Pulse winner receipt does not match the movie')
    }
    if (!stdout.split('\n').includes('ok=1 mp4='+movie+' scene=relic video=1920x1080@60 frames=180 webgl_contexts=0') ||
        !(await stat(movie)).size) throw Error('Incomplete Pulse capture: '+stdout)
    process.stdout.write(stdout)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

if (process.argv.length !== 3) throw Error('Usage: node capture.mjs RUN_DIR')
capture(resolve(process.argv[2])).catch(error=>{
  console.error('Pulse capture failed:',error.message)
  console.error('Retry without training: node %s %s',JSON.stringify(fileURLToPath(import.meta.url)),JSON.stringify(process.argv[2]))
  process.exitCode = 1
})
