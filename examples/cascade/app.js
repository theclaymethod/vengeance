import {openCanvas, loadScene} from '../../web/gpu.js'
import {meshes} from './meshes.js'

const canvas=document.querySelector('canvas')
const fixed=new URLSearchParams(location.search).has('fixed')
const opening=[-2,3,.6],wide=[0,-.2,-.4]
let stopped=false
function fail(error){
  stopped=true
  document.querySelector('output').textContent=error.message
  console.error(error)
}
async function start(){
  const {device, format, context:ctx} = await openCanvas(canvas, fail, {powerPreference:'high-performance'})
  const {net, module, bind, compute} = await loadScene(device, 'model/relic.json', 'scene.wgsl')
  const isMobile=innerWidth<=768||matchMedia('(pointer: coarse)').matches
  const U=GPUBufferUsage,N=393216,activeN=isMobile?16384:N,stride=32,samples=isMobile?1:4
  const grid=isMobile?[60,30,20]:[120,60,40],shadowSize=isMobile?256:2048,drawn=7
  const blockLimit=8192,activeBlockLimit=isMobile?512:blockLimit,buckets=4096,contactStride=128,relaxations=isMobile?1:4
  const buffer=(size,usage,data)=>{
    const b=device.createBuffer({size,usage:usage|U.COPY_DST})
    if(data)device.queue.writeBuffer(b,0,data)
    return b
  }
  const {vertices,indices,ranges}=meshes()
  const vertex=buffer(vertices.byteLength,U.VERTEX,vertices)
  const index=buffer(indices.byteLength,U.INDEX,indices)
  const uniform=buffer(128,U.UNIFORM)
  const bodies=buffer(N*stride*ranges.length,U.STORAGE|U.VERTEX)
  const args=new Uint32Array(ranges.flat())
  const commands=buffer(args.byteLength,U.STORAGE|U.INDIRECT|U.COPY_SRC)
  const cells=buffer(grid[0]*grid[1]*grid[2]*4,U.STORAGE)
  const blocks=buffer(blockLimit*48,U.STORAGE)
  const census=buffer(4,U.STORAGE)
  const heads=buffer(buckets*4,U.STORAGE)
  const links=buffer(blockLimit*4,U.STORAGE)
  const contacts=buffer(blockLimit*contactStride*4,U.STORAGE)
  const centres=[0,1].map(()=>buffer(blockLimit*16,U.STORAGE))
  const drift=buffer(N*16,U.STORAGE)
  const field=device.createTexture({size:grid,dimension:'3d',format:'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING}).createView()
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'})
  const shadow=device.createTexture({size:[shadowSize,shadowSize],format:'depth32float',
    usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING}).createView()
  const comparison=device.createSampler({compare:'less',minFilter:'linear',magFilter:'linear'})
  const buffers=[
    {arrayStride:24,attributes:[0,1].map(i=>({shaderLocation:i,offset:i*12,format:'float32x3'}))},
    {arrayStride:stride,stepMode:'instance',attributes:[[0,'float32x4'],[16,'snorm16x4'],[24,'unorm8x4'],[28,'float32']]
      .map(([offset,format],i)=>({shaderLocation:i+2,offset,format}))}
  ]
  const [survey,link,gather,relax,settle,pour,transport,cast,render,backdrop]=await Promise.all([
    ...['survey','link','gather','relax','settle','pour','transport'].map(compute),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'occlude',buffers},primitive:{cullMode:'front'},
      depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less'}}),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'project',buffers},
      fragment:{module,entryPoint:'shade',targets:[{format}]},primitive:{cullMode:'back'},multisample:{count:samples},
      depthStencil:{format:'depth24plus',depthWriteEnabled:true,depthCompare:'less'}}),
    device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'backdrop'},
      fragment:{module,entryPoint:'studio',targets:[{format}]},multisample:{count:samples},
      depthStencil:{format:'depth24plus',depthWriteEnabled:false,depthCompare:'less'}})])
  const sim=bind(pour,{1:uniform,2:bodies,3:commands,4:cells,17:drift})
  const surveying=bind(survey,{1:uniform,10:blocks,11:census,15:centres[0],17:drift})
  const linking=bind(link,{1:uniform,11:census,12:heads,13:links,15:centres[0]})
  const gathering=bind(gather,{1:uniform,10:blocks,11:census,12:heads,13:links,14:contacts,15:centres[0]})
  const relaxing=centres.map((from,i)=>bind(relax,{1:uniform,10:blocks,11:census,14:contacts,15:from,16:centres[1-i]}))
  const settling=bind(settle,{1:uniform,10:blocks,11:census,15:centres[0],17:drift})
  const lighting=bind(transport,{0:net.uniform,1:uniform,4:cells,5:field})
  const casting=bind(cast,{1:uniform})
  const studio=bind(backdrop,{1:uniform})
  const surface=bind(render,{1:uniform,6:field,7:sampler,8:shadow,9:comparison})
  let depth,color,yaw=0,pitch=0,zoom=1,elapsed=0,last,simulated,tick=0
  function separate(encoder,rounds){
    const run=(pass,pipeline,group,count)=>{
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(count)
    }
    encoder.clearBuffer(census)
    for(let round=0;round<rounds;round++){
      encoder.clearBuffer(heads)
      const pass=encoder.beginComputePass()
      if(!round)run(pass,survey,surveying,activeN/128)
      run(pass,link,linking,activeBlockLimit/64)
      run(pass,gather,gathering,activeBlockLimit/64)
      for(let i=0;i<relaxations;i++)run(pass,relax,relaxing[i%2],activeBlockLimit/64)
      if(round===rounds-1)run(pass,settle,settling,activeBlockLimit/64)
      pass.end()
    }
  }
  function draw(t){
    if(stopped)return
    const scale=isMobile?Math.min(devicePixelRatio,.65):Math.min(devicePixelRatio,1920/innerWidth,1920/innerHeight)
    const w=Math.round(innerWidth*scale),h=Math.round(innerHeight*scale)
    if(!w||!h)return
    if(!depth||canvas.width!==w||canvas.height!==h){
      canvas.width=w; canvas.height=h
      depth?.destroy();color?.destroy()
      const attachment=format=>device.createTexture({size:[w,h],format,sampleCount:samples,usage:GPUTextureUsage.RENDER_ATTACHMENT})
      depth=attachment('depth24plus')
      color=samples>1?attachment(format):null
    }
    const k=Math.min(1,t/4.4),s=k*k*k*(k*(k*6-15)+10)
    const {sin,cos}=Math
    const wave=fixed?0:Math.max(0,t-4.4)
    const orbitDrift=fixed?0:.28*sin(wave*.17)
    const pitchDrift=fixed?0:.08*sin(wave*.13+.7)
    const zoomBreath=fixed?1:Math.pow(.72,.5-.5*cos(wave*.21))
    const angle=yaw-.42*(1-s)+.05*sin(t*.4)+orbitDrift,tilt=Math.max(-1.45,Math.min(1.45,pitch+.16*(1-s)+.03+pitchDrift))
    const back=[sin(angle)*cos(tilt),sin(tilt),cos(angle)*cos(tilt)]
    const focus=opening.map((v,i)=>v+(wide[i]-v)*s)
    const distance=zoom*zoomBreath*3.4*Math.pow(16.4/3.4,s)
    const eye=focus.map((v,i)=>v+distance*back[i])
    const key=fixed?-.42+.2*sin(t*.5):-.42+.32*sin(t*.38)
    const sun=[sin(key)*.62,.785,cos(key)*.62]
    const sunRight=[cos(key),0,-sin(key)]
    const sunUp=[-sin(key)*.785,.62,-cos(key)*.785]
    const extent=Math.min(15,Math.max(4,distance*Math.max(.95,.5*w/h)))
    const step=t-simulated
    const continuing=step>=0&&step<.25
    simulated=t
    device.queue.writeBuffer(uniform,0,new Float32Array([...eye,t,
      cos(angle),0,-sin(angle),.41*w/h,-sin(angle)*sin(tilt),cos(tilt),-cos(angle)*sin(tilt),.41,
      ...back.map(x=>-x),h/.82,...sun,(t+2)/5,...sunRight,extent,...sunUp,continuing?step:-1,...focus,isMobile?1:0]))
    device.queue.writeBuffer(commands,0,args)
    const encoder=device.createCommandEncoder()
    const doTransport=!isMobile||!continuing||tick%6===0
    const doSeparate=!isMobile||!continuing
    const doShadow=!isMobile||!continuing||tick%3===0
    tick++
    if(doTransport)encoder.clearBuffer(cells)
    if(doSeparate)separate(encoder,continuing?1:(isMobile?2:8))
    const pre=encoder.beginComputePass()
    pre.setPipeline(pour);pre.setBindGroup(0,sim);pre.dispatchWorkgroups(activeN/128)
    if(doTransport){pre.setPipeline(transport);pre.setBindGroup(0,lighting);pre.dispatchWorkgroups(...grid.map(n=>n/4))}
    pre.end()
    const drawLists=(pass,from,to)=>{
      pass.setVertexBuffer(0,vertex);pass.setIndexBuffer(index,'uint16')
      for(let i=from;i<to;i++){
        pass.setVertexBuffer(1,bodies,i*N*stride,N*stride)
        pass.drawIndexedIndirect(commands,i*20)
      }
    }
    if(doShadow){
      const shade=encoder.beginRenderPass({colorAttachments:[],depthStencilAttachment:{view:shadow,
        depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'store'}})
      shade.setPipeline(cast);shade.setBindGroup(0,casting);drawLists(shade,drawn,ranges.length);shade.end()
    }
    const swapView=ctx.getCurrentTexture().createView()
    const colorAttachment=samples>1
      ? {view:color.createView(),resolveTarget:swapView,loadOp:'clear',clearValue:[1,1,1,1],storeOp:'discard'}
      : {view:swapView,loadOp:'clear',clearValue:[1,1,1,1],storeOp:'store'}
    const pass=encoder.beginRenderPass({colorAttachments:[colorAttachment],
      depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'}})
    pass.setPipeline(render);pass.setBindGroup(0,surface);drawLists(pass,0,drawn)
    pass.setPipeline(backdrop);pass.setBindGroup(0,studio);pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
  }
  async function visible(){
    const read=device.createBuffer({size:args.byteLength,usage:U.COPY_DST|U.MAP_READ})
    const encoder=device.createCommandEncoder()
    encoder.copyBufferToBuffer(commands,0,read,0,args.byteLength)
    device.queue.submit([encoder.finish()])
    await read.mapAsync(GPUMapMode.READ)
    const counts=Array.from(new Uint32Array(read.getMappedRange())).filter((_,i)=>i%5===1).slice(0,drawn)
    read.destroy()
    return counts
  }
  function frame(now){
    if(stopped)return
    if(!document.hidden){
      if(last)elapsed+=(now-last)/1000
      last=now
      draw(elapsed)
    }
    requestAnimationFrame(frame)
  }
  document.onvisibilitychange=()=>{last=undefined}
  canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId)
  canvas.onpointermove=e=>{
    if(canvas.hasPointerCapture(e.pointerId)){
      yaw-=e.movementX*.006
      pitch=Math.min(1,Math.max(-1,pitch+e.movementY*.006))
    }
  }
  canvas.onwheel=e=>{e.preventDefault();zoom=Math.max(.14,Math.min(4,zoom*Math.exp(e.deltaY*.001)))}
  document.querySelector('button').onclick=()=>{elapsed=yaw=pitch=0;zoom=1;last=undefined;draw(0)}
  window.scene={draw,visible,count:N,done:()=>device.queue.onSubmittedWorkDone()}
  if(fixed)draw(0)
  else requestAnimationFrame(frame)
}
start().catch(fail)
