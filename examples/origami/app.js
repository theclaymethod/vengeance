import {macroLens} from '../../web/macro-lens.js'
import {openCanvas, loadShader} from '../../web/gpu.js'
import {fold} from '../../web/origami.js'

const $ = selector => document.querySelector(selector)
const canvas = $('canvas'), range = $('input'), buttons = [...document.querySelectorAll('nav button')]
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const clamp = n => Math.max(0,Math.min(1,n))
function ease(a,b,t) {
  const x=clamp((t-a)/(b-a))
  return x*x*(3-2*x)
}
let failed=false
function fail(error) {
  failed=true
  document.body.classList.add('failed')
  $('output').hidden=false
  $('output').textContent=error.message
}
async function start() {
  const isMobile = innerWidth <= 768 || matchMedia('(pointer: coarse)').matches
  const {device, format, context:ctx} = await openCanvas(canvas, fail)
  const hdr='rgba16float'
  const sampleCount = isMobile ? 1 : 4
  const shadowSize = isMobile ? 512 : 2048
  const sceneFormat = isMobile ? format : hdr
  const module = await loadShader(device, './paper.wgsl')
  const lens=isMobile?null:await macroLens(device,hdr)
  const vertices=device.createBuffer({size:fold(0).byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST})
  const uniform=device.createBuffer({size:48,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const depth='depth32float'
  const shadows=device.createTexture({size:[shadowSize,shadowSize],format:depth,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}).createView()
  const buffers=[{arrayStride:20,attributes:[
    {shaderLocation:0,format:'float32x3',offset:0},{shaderLocation:1,format:'float32x2',offset:12}
  ]}]
  function pipeline(vertex,fragment){
    return device.createRenderPipelineAsync({
      layout:'auto',vertex:{module,entryPoint:vertex,buffers:vertex==='table'?[]:buffers},
      fragment:fragment?{module,entryPoint:fragment,targets:[{format:sceneFormat}]}:undefined,
      multisample:{count:fragment?sampleCount:1},
      depthStencil:{format:depth,depthCompare:'less',depthWriteEnabled:true}
    })
  }
  const presentPipe=isMobile?Promise.resolve(null):device.createRenderPipelineAsync({
    layout:'auto',vertex:{module,entryPoint:'presentVert'},
    fragment:{module,entryPoint:'presentDither',targets:[{format}]}
  })
  const [cast,table,sheet,present]=await Promise.all([pipeline('castShadow'),pipeline('table','ground'),pipeline('sheet','paper'),presentPipe])
  const sampler=device.createSampler({compare:'less-equal',minFilter:'linear',magFilter:'linear'})
  function group(pipeline){
    return device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:uniform}},{binding:1,resource:shadows},{binding:2,resource:sampler}
    ]})
  }
  const background=group(table),paper=group(sheet)
  const shadowGroup=device.createBindGroup({layout:cast.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniform}}]})
  let color,z,developed,presentGroup,w,h,space,offset
  const query=new URLSearchParams(location.search)
  // Preserve the original plane-to-cat capture URLs.
  const cycle=['butterfly','lotus','plane','cat']
  let [left,right]=query.has('fold') ? ['plane','cat'] : ['butterfly','lotus']
  let t=clamp(Number(query.get('fold'))||0)
  const label=id=>document.getElementById(id).textContent
  let animation,drag,raf=0
  let idle=!query.has('fold')&&!reduce.matches,phase=0,stepIndex=0,idleStart=0,legStart=0,drawCount=0
  let cachedMesh=null,cachedKey=''
  const HOLD=1200,MORPH=4200
  function resize(){
    w=canvas.clientWidth
    h=canvas.clientHeight
    if(!w||!h)return
    const ratio=isMobile?Math.min(devicePixelRatio,.75):Math.min(devicePixelRatio,2,device.limits.maxTextureDimension2D/Math.max(w,h))
    const size=[canvas.width=Math.round(w*ratio),canvas.height=Math.round(h*ratio)]
    const target=format=>device.createTexture({size,format,sampleCount,usage:GPUTextureUsage.RENDER_ATTACHMENT})
    color?.destroy()
    z?.destroy()
    developed?.destroy()
    z=target(depth)
    if(isMobile){
      color=null;developed=null;presentGroup=null
    }else{
      color=target(hdr)
      developed=device.createTexture({size,format:hdr,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING})
      presentGroup=device.createBindGroup({layout:present.getBindGroupLayout(0),entries:[{binding:0,resource:developed.createView()}]})
    }
    const top=$('header').getBoundingClientRect().bottom,bottom=$('footer').getBoundingClientRect().top
    space=Math.max(1,bottom-top)
    offset=(top+bottom-h)/2
    wake()
  }
  function draw(){
    const key=t+'|'+left+'|'+right
    const meshChanged=key!==cachedKey
    if(meshChanged){
      const mesh=fold(t,left,right)
      let x=0,y=0,minZ=0
      for(let i=0;i<mesh.length;i+=5){
        x=Math.max(x,Math.abs(mesh[i]))
        y=Math.max(y,Math.abs(mesh[i+1]))
        minZ=Math.min(minZ,mesh[i+2])
      }
      cachedMesh={mesh,x,y,minZ}
      cachedKey=key
      device.queue.writeBuffer(vertices,0,mesh)
    }
    const {mesh,x,y,minZ}=cachedMesh
    // Ease the camera over a whole sequence of hinges. Tracking the exact
    // bounding box alone causes a sudden zoom when the corners tuck in.
    const model=t<.5?left:right
    const progress=Math.abs(2*t-1)
    const [width,height]={plane:[.625,.59],cat:[.64,.56],butterfly:[.59,.63],lotus:[.46,.48]}[model]
    const halfWidth=1-(1-width)*ease(.12,.94,progress)
    const halfHeight=1-(1-height)*ease(.04,.95,progress)
    const breath=idle?1+.012*Math.sin(phase*.9):1
    const scale=Math.min(.42*w/Math.max(x,halfWidth),.423*space/Math.max(y,halfHeight))*breath
    device.queue.writeBuffer(uniform,0,new Float32Array([2*scale/w,2*scale/h,0,offset/scale,minZ-.085,scale,Number(query.has("fold")),idle?phase:0,isMobile?1:0,0,0,0]))
    const encoder=device.createCommandEncoder()
    const attachment=view=>({view,depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'})
    if(!isMobile||meshChanged||drawCount%5===0){
      const light=encoder.beginRenderPass({colorAttachments:[],depthStencilAttachment:attachment(shadows)})
      light.setPipeline(cast)
      light.setBindGroup(0,shadowGroup)
      light.setVertexBuffer(0,vertices)
      light.draw(mesh.length/5)
      light.end()
    }
    drawCount++
    const swapView=ctx.getCurrentTexture().createView()
    const sceneColor=isMobile
      ? {view:swapView,loadOp:'clear',clearValue:[0,0,0,1],storeOp:'store'}
      : {view:color.createView(),resolveTarget:lens.target(canvas.width,canvas.height),loadOp:'clear',clearValue:[0,0,0,1],storeOp:'discard'}
    const scene=encoder.beginRenderPass({colorAttachments:[sceneColor],depthStencilAttachment:attachment(z.createView())})
    scene.setPipeline(table)
    scene.setBindGroup(0,background)
    scene.draw(3)
    scene.setPipeline(sheet)
    scene.setBindGroup(0,paper)
    scene.setVertexBuffer(0,vertices)
    scene.draw(mesh.length/5)
    scene.end()
    if(!isMobile){
      lens.develop(encoder,developed.createView())
      const outPass=encoder.beginRenderPass({colorAttachments:[{view:swapView,loadOp:'clear',clearValue:[0,0,0,1],storeOp:'store'}]})
      outPass.setPipeline(present)
      outPass.setBindGroup(0,presentGroup)
      outPass.draw(3)
      outPass.end()
    }
    device.queue.submit([encoder.finish()])
    range.value=Math.round(t*1000)
    range.setAttribute('aria-label',label(left)+' to '+label(right))
    range.setAttribute('aria-valuetext',t===0?label(left):t===1?label(right):t===.5?'Flat sheet':Math.round(t*100)+'% toward '+label(right))
    for(const button of buttons)button.setAttribute('aria-pressed',button.id===(t===0?left:t===1?right:''))
    canvas.dataset.from=left
    canvas.dataset.to=right
    canvas.dataset.fold=String(t)
  }
  function frame(now){
    raf=0
    if(failed||!w||!h)return
    if(animation){
      const {from,to,start}=animation
      const progress=clamp((now-start)/(5400*Math.abs(to-from)))
      t=from+(to-from)*progress
      if(progress===1||reduce.matches){t=to;animation=null}
      else wake()
    }else if(idle){
      if(reduce.matches){idle=false;phase=0}
      else{
        if(!idleStart){idleStart=now;legStart=now}
        phase=(now-idleStart)/1000
        const elapsed=now-legStart
        if(elapsed>=HOLD+MORPH){
          stepIndex=(stepIndex+1)%cycle.length
          left=cycle[stepIndex]
          right=cycle[(stepIndex+1)%cycle.length]
          t=0
          legStart=now
        }else if(elapsed>HOLD){
          t=ease(0,1,(elapsed-HOLD)/MORPH)
        }else{
          t=0
        }
        wake()
      }
    }
    draw()
  }
  function wake(){if(!raf&&!failed)raf=requestAnimationFrame(frame)}
  function stopIdle(){idle=false;phase=0}
  function scrub(value){stopIdle();animation=null;t=clamp(value);wake()}
  function go(to){
    stopIdle()
    drag=null
    if(reduce.matches||to===t) return scrub(to)
    animation={from:t,to,start:performance.now()}
    wake()
  }
  for(const button of buttons)button.onclick=()=>{
    stopIdle()
    // Only replace the half of the path beyond the flat pose.
    if(button.id!==left&&button.id!==right){
      if(t<.5)right=button.id
      else left=button.id
    }
    go(button.id===left?0:1)
  }
  range.oninput=()=>scrub(range.valueAsNumber/1000)
  range.onpointerdown=()=>{stopIdle();animation=null}
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return
    stopIdle()
    animation=null
    canvas.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX,from:t}
  }
  canvas.onpointermove=e=>{
    if(e.pointerId===drag?.id)scrub(drag.from+(e.clientX-drag.x)/(.72*w))
  }
  canvas.onlostpointercapture=()=>{drag=null}
  canvas.onkeydown=e=>{
    const target={ArrowLeft:t-.025,ArrowRight:t+.025,Home:0,End:1}[e.key]
    if(target!==undefined){e.preventDefault();scrub(target)}
  }
  const observer=new ResizeObserver(resize)
  for(const element of [canvas,$('header'),$('footer')])observer.observe(element)
  resize()
}
start().catch(fail)
