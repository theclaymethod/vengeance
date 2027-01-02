import {configureCanvas, loadShader, bindGroup} from '../../web/gpu.js'
import {createTide} from '../../web/tide.js'
import {float32ToFloat16} from '../../web/f16-weights.js'
import {createTouchLayer} from './touch.js'

async function openCanvasF16(canvas, fail){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter)throw Error('WebGPU required')
  const hasF16=adapter.features.has('shader-f16')
  const device=await adapter.requestDevice({requiredFeatures:hasF16?['shader-f16']:[]})
  device.onuncapturederror=e=>fail(e.error)
  device.lost.then(()=>fail(Error('WebGPU device lost. Reload to resume.')))
  const format=navigator.gpu.getPreferredCanvasFormat()
  return {device, format, context:configureCanvas(canvas, device, format), hasF16}
}

// Compact neural coastal vortex & bioluminescent emission residual weights (8 vec4s = 32 floats).
const TIDE_NET_WEIGHTS=new Float32Array([
  0.86, 0.34, -0.22, 0.45,
  0.42, 0.78, 0.31, -0.18,
  -0.15, 0.62, 0.88, 0.24,
  0.28, -0.19, 0.54, 0.91,
  0.14, 0.52, 0.96, 0.18,
  0.06, 0.38, 0.84, 0.12,
  0.55, 0.82, 1.00, 0.14,
  0.18, 0.44, 0.32, 0.22,
])

function createNetBuffer(device, hasF16){
  const data=hasF16?Uint16Array.from(TIDE_NET_WEIGHTS, float32ToFloat16):TIDE_NET_WEIGHTS
  const buffer=device.createBuffer({size:Math.ceil(data.byteLength/16)*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST})
  device.queue.writeBuffer(buffer,0,data)
  return buffer
}

const $=s=>document.querySelector(s)
const canvas=$('canvas'),solver=$('#solver'),button=$('button')
let failed=false
function fail(error){
  failed=true
  $('main').hidden=true
  $('output').textContent=error.message
  $('output').hidden=false
}
async function main(){
  const isMobile=innerWidth<=768||matchMedia('(pointer: coarse)').matches
  const {device, format, context, hasF16} = await openCanvasF16(canvas, fail)
  const f16Header=hasF16
    ?'enable f16;\nalias TideScalar=f16;\nalias TideVec4=vec4<f16>;\n'
    :'alias TideScalar=f32;\nalias TideVec4=vec4<f32>;\n'
  const netWeights=createNetBuffer(device,hasF16)
  const tide=await createTide(device)
  const coast=await loadShader(device,'shade.wgsl',f16Header+tide.common+'\nstruct Frame {size:vec2f,time:f32,drive:f32,mobile:f32,_p0:f32,_p1:f32,_p2:f32}\n')
  const shore=await device.createRenderPipelineAsync({layout:'auto',
    vertex:{module:coast,entryPoint:'quad'},fragment:{module:coast,entryPoint:'shade',targets:[{format}]}})
  const finger=await createTouchLayer(device,tide,isMobile,{f16Header,netWeights})
  const bind = (pipeline,start,...resources) => bindGroup(device,pipeline,resources,start)
  const frame={buffer:device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})}
  const layers=tide.foam.map(foam=>[0,1].map(i=>bind(shore,0,tide.lattice,tide.repeat,tide.bed,tide.sampler,
    tide.state.createView(),frame,foam,finger.waves[i],finger.lights[i],netWeights)))
  let paused=matchMedia('(prefers-reduced-motion: reduce)').matches
  const contacts=[null,null]
  let stroke=0,last=0,time=0,raf=0,frameTick=0,tideAccum=0
  const tidalDrive=t=>.76+.14*Math.sin(t*.22)+.05*Math.sin(t*.53+1.1)
  // Establish a moving shore before the first presentation.
  for(let i=0;i<36;i++){
    const encoder=device.createCommandEncoder()
    time=tide.advance(encoder,5/90,{drive:tidalDrive(time)})
    device.queue.submit([encoder.finish()])
  }
  function schedule(){
    if(!raf&&!document.hidden&&!failed)raf=requestAnimationFrame(render)
  }
  function render(now){
    raf=0
    if(failed||document.hidden)return
    const dt=paused||!last?0:Math.min((now-last)/1000,.05)
    last=now
    const learned=solver.selectedIndex===0
    const scale=isMobile?Math.min(devicePixelRatio,.6):Math.min(devicePixelRatio,1.5,1650/Math.max(innerWidth,innerHeight))
    const w=Math.max(1,Math.round(innerWidth*scale)),h=Math.max(1,Math.round(innerHeight*scale))
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    const encoder=device.createCommandEncoder()
    const drive=tidalDrive(time)
    finger.encode(encoder,dt,contacts)
    let simDt=dt
    if(isMobile){
      tideAccum+=dt
      const activeTouch=contacts[0]||contacts[1]
      if((++frameTick%4===0)||activeTouch){simDt=Math.min(tideAccum,1/90);tideAccum=0}
      else simDt=0
    }
    const next=simDt>0?tide.advance(encoder,simDt,{strokes:contacts,drive,learned}):time
    // Even a swipe completed between frames gets one simulation tick.
    if(next!==time)for(let i=0;i<contacts.length;i++){
      if(contacts[i]?.released)contacts[i]=null
    }
    time=next
    device.queue.writeBuffer(frame.buffer,0,new Float32Array([w,h,time,drive,isMobile?1:0,0,0,0]))
    const pass=encoder.beginRenderPass({colorAttachments:[{view:context.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}]})
    pass.setPipeline(shore)
    pass.setBindGroup(0,layers[tide.layer][finger.layer])
    pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
    if(!paused)schedule()
  }
  function move(e){
    const touch=contacts.find(c=>c?.id===e.pointerId)
    if(!touch)return
    const x=e.clientX/innerWidth,y=e.clientY/innerHeight
    const z=1/Math.max(.14,y-.238)
    const lateral=(x-.5)*Math.max(.84,innerWidth/innerHeight)*z
    if(y<=.38||y>1||x<0||x>1||Math.abs(lateral)>6){
      touch.point=touch.start=null
      return
    }
    canvas.classList.add('stirred')
    touch.point=[lateral,z]
    if(!touch.start){
      touch.start=touch.point
      touch.stroke=++stroke
    }
  }
  canvas.onpointerdown=e=>{
    if(e.button!==0||paused)return
    let i=contacts.indexOf(null)
    if(i<0)i=contacts.findIndex(c=>c.released)
    if(i<0)return
    canvas.setPointerCapture(e.pointerId)
    contacts[i]={id:e.pointerId}
    move(e)
  }
  canvas.onpointermove=move
  canvas.oncontextmenu=e=>e.preventDefault()
  function release(e){
    const i=contacts.findIndex(c=>c?.id===e.pointerId)
    if(i<0)return
    if(e.type==='pointerup')move(e)
    if(e.type==='pointerup'&&contacts[i].point){
      contacts[i].id=null
      contacts[i].released=true
    }else contacts[i]=null
  }
  canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=release
  function clearContacts(){
    for(const c of contacts)if(c?.id!=null&&canvas.hasPointerCapture(c.id))canvas.releasePointerCapture(c.id)
    contacts.fill(null)
  }
  function update(){
    last=0
    clearContacts()
    button.textContent=paused?'Resume':'Pause'
    const touch=matchMedia('(any-pointer: coarse)').matches
    $('p').textContent=paused?'Resume to stir the water.':touch?'Stir the water with one or two fingers.':'Click or drag to stir the water.'
    canvas.setAttribute('aria-label',$('p').textContent)
    schedule()
  }
  button.onclick=()=>{paused=!paused;update()}
  solver.onchange=update
  window.onresize=()=>{clearContacts();schedule()}
  window.onblur=clearContacts
  document.onvisibilitychange=()=>{clearContacts();last=0;schedule()}
  if(failed)return
  $('output').hidden=true
  $('main').hidden=false
  update()
}
main().catch(fail)
