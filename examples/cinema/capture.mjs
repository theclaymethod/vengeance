#!/usr/bin/env node
import {isolated, verifyClimb} from '../../climb.mjs'
import {digest} from '../../eval.mjs'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {copyFile, readFile, readdir, mkdir, realpath, writeFile, stat} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {resolve, extname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {cpus} from 'node:os'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = p => readFile(root + p, 'utf8')
const [shots, catalog, director] = await Promise.all([
  read('examples/cinema/shots.json').then(JSON.parse),
  read('examples/catalog.json').then(s => JSON.parse(s).pieces),
  read('examples/cinema/director.js')
])
const [name, directory, flag, receiptFile, ...extra] = process.argv.slice(2)
const check = name === '--check', climb = flag === '--climb'
const ids = check || name === 'all' ? Object.keys(shots) : [name]
if (!directory || extra.length || (flag && (!climb || !receiptFile || check || name==='all')) || !ids.every(id => Object.hasOwn(shots,id)))
  throw Error('Usage: node examples/cinema/capture.mjs <all|--check|'+Object.keys(shots).join('|')+'> NEW_OUTPUT_DIR [--climb CLIMB.json]')
const local = new Set()
await Promise.all(catalog.filter(p=>p.embed.startsWith('./examples/')).map(async piece => {
  if (piece.embed !== './examples/'+piece.id+'/' || shots[piece.id]?.[0] !== piece.id) throw Error('Unwired catalog scene '+piece.id)
  await Promise.all([stat(root+piece.embed+'index.html'), stat(root+piece.thumb)])
  local.add(piece.id)
}))
for (const [shot,[scene]] of Object.entries(shots)) if (!local.has(scene)) throw Error('Unlisted scene '+scene+' in shot '+shot)
const pin = climb ? await digest(receiptFile) : null
if (climb) await verifyClimb(receiptFile, shots[name][0])
else if (!check) console.error('Showcase capture only. Use --climb CLIMB.json for a verified field comparison.')
const out = resolve(directory)
await mkdir(out,{recursive:true})
if ((await readdir(out)).length) throw Error('Use a fresh output directory for each climb')

const run = promisify(execFile)
const pulse = (...args) => run(process.env.PULSE_BIN || 'pulse', args, {timeout:540000,env:{...process.env,PULSE_EVAL_LOG:'off'}})
const types = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json',
  '.wasm':'application/wasm','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'}
const extraStyle = {
  relief: 'canvas{visibility:hidden!important} .views figure:nth-child(2) canvas{visibility:visible!important;position:fixed;inset:0;width:100vw;height:100vh;border-radius:0}',
  statue: 'canvas{position:fixed!important;inset:0;width:100vw!important;height:100vh!important;border-radius:0}',
  'the-relay': 'body{display:block}main{height:100%}.frame{position:fixed;inset:0;margin:auto;width:100vw;height:auto}'
}
const activeByUrl = new Map(), activeScenes = new Map()
const server = createServer(async (req,res)=>{
  const url = new URL(req.url,'http://localhost')
  if (url.pathname === '/favicon.ico') return res.writeHead(204).end()
  const exact = activeByUrl.get(url.pathname + url.search)
  if (exact) return res.writeHead(200,{'Content-Type':'text/html'}).end(exact.html)
  const scene = url.pathname.match(/^\/examples\/([^/]+)\//)?.[1]
  try {
    const path = await realpath(root+decodeURIComponent(url.pathname.slice(1)))
    const allowed = ['web/', 'dist/', '.relic/runtime.wasm'].some(p=>path.startsWith(root+p)) ||
      (scene && activeScenes.has(scene) && path.startsWith(root+'examples/'+scene+'/')) ||
      (activeScenes.has('slop-city') && ['cloud-light.wgsl','scatter.wgsl','weights.int8.bin'].some(n => path === root+'examples/maverick/'+n))
    if (!allowed || path.slice(root.length).split('/').includes('.scratch') || !(await stat(path)).isFile()) throw Error('Outside scene')
    res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream'})
    createReadStream(path).on('error',e=>res.destroy(e)).pipe(res)
  } catch {
    const refs = scene ? activeScenes.get(scene) : activeByUrl.size === 1 ? new Set(activeByUrl.values()) : null
    if (refs) for (const ctx of refs) ctx.missing.add(url.pathname)
    res.writeHead(404).end()
  }
})
await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok))
const origin = 'http://127.0.0.1:'+server.address().port

async function capture(shot) {
  const [scene,length,query,beat] = shots[shot], frames = check ? 3 : length, route = '/examples/'+scene+'/'
  const rig = {shot,frames:length,seed:221}
  const style = `body *{visibility:hidden!important}canvas{visibility:visible!important}body{overflow:hidden!important}#sight{visibility:hidden!important}${extraStyle[scene]||''}`
  const html = (await read(route.slice(1)+'index.html')).replace(/<script\b/i,
    () => `<style>${style}</style><script data-rig='${JSON.stringify(rig)}'>${director}</script><script`)
  if (!html.includes('data-rig=')) throw Error('No scene script for '+shot)
  const ctx = {html, missing: new Set()}, key = route + query
  activeByUrl.set(key, ctx)
  ;(activeScenes.get(scene) ?? activeScenes.set(scene, new Set()).get(scene)).add(ctx)
  try {
    const movie = out+'/'+shot+'.mp4'
    const {stdout} = await pulse('capture','relic',origin+key,String(frames),'--target','landscape','-o',movie)
    if (!stdout.includes('video=1920x1080@60 frames='+frames+' webgl_contexts=0')) throw Error(stdout)
    const verified = await pulse('verify',movie,'--width','1920','--height','1080','--fps','60','--frames',String(frames))
    if (ctx.missing.size) throw Error('Missing assets')
    const receipt = {...rig,scene,query,beat,movie:shot+'.mp4',...JSON.parse(verified.stdout),webgl_contexts:0}
    if (scene === 'the-relay') {
      receipt.attribution = 'THE RELAY by dereknee, CC BY 4.0 art, MIT code. See CREDITS.md and LICENSE.'
      await Promise.all(['CREDITS.md','LICENSE'].map(f => copyFile(root+route+'src_data/'+f,out+'/'+f)))
    }
    console.log(shot,receipt.sha256)
    return receipt
  } catch (e) { throw Error([e.message,...ctx.missing].join(' ')) }
  finally {
    activeByUrl.delete(key)
    const set = activeScenes.get(scene); set?.delete(ctx); if (!set?.size) activeScenes.delete(scene)
  }
}
const clips = new Map()
async function runShot(shot) {
  try {
    let clip
    if (climb) {
      const {result,isolation} = await isolated(()=>capture(shot))
      await verifyClimb(receiptFile, shots[shot][0])
      if (await digest(receiptFile)!==pin) throw Error('Climb changed during capture')
      clip = {...result, field_climb_sha256:pin, isolation}
    } else clip = await capture(shot)
    await writeFile(out+'/'+shot+'.json',JSON.stringify(clip,null,2)+'\n')
    clips.set(shot, clip)
  } catch (e) { console.error(shot,e.message); process.exitCode=1 }
}
try {
  if (check) {
    const groups = new Map()
    for (const shot of ids) { const k = shots[shot][0]+shots[shot][2]; (groups.get(k) ?? groups.set(k,[]).get(k)).push(shot) }
    const queue = [...groups.values()]
    await Promise.all(Array.from({length:Math.min(6,cpus().length,queue.length)}, async () => {
      while (queue.length) for (const shot of queue.shift()) await runShot(shot)
    }))
  } else for (const shot of ids) await runShot(shot)
  if (!process.exitCode) await writeFile(out+'/clips.json',JSON.stringify(ids.map(s=>clips.get(s)),null,2)+'\n')
} finally { server.close(); server.closeAllConnections() }
