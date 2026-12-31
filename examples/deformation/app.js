import {createDeformer, createPicker} from '../../web/deform.js'

const canvas = document.querySelector('canvas')
const output = document.querySelector('output')
const light = document.querySelector('input')
const materials = [...document.querySelectorAll('nav button')]
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
let stopped = false
function fail(error) {
  stopped = true
  document.body.classList.add('failed')
  output.hidden = false
  output.textContent = error.message
}

async function start() {
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) throw Error('WebGPU required')
  const device = await adapter.requestDevice()
  device.lost.then(()=>fail(Error('GPU connection lost. Reload to resume.')))
  device.onuncapturederror = e => fail(e.error)
  const context = canvas.getContext('webgpu')
  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({device,format})

  const data = new Float32Array(40)
  const uniform = device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const layout = device.createBindGroupLayout({entries:[{
    binding:0,visibility:GPUShaderStage.VERTEX|GPUShaderStage.FRAGMENT,buffer:{type:'uniform'}
  }]})
  const pipelineLayout = device.createPipelineLayout({bindGroupLayouts:[layout]})
  const group = device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:uniform}}]})
  const indices = []
  for (let y=0;y<64;y++) for (let x=0;x<128;x++) {
    const i=y*129+x
    indices.push(i,i+1,i+129,i+1,i+130,i+129)
  }
  const grid = device.createBuffer({size:indices.length*2,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST})
  device.queue.writeBuffer(grid,0,new Uint16Array(indices))

  async function material(file, options) {
    const res = await fetch(file)
    if (!res.ok) throw Error('Could not load '+file)
    const module = device.createShaderModule({code:await res.text()})
    function pipeline(vertex,fragment,pick=false) {
      return device.createRenderPipelineAsync({
        layout:pipelineLayout,
        vertex:{module,entryPoint:vertex},
        fragment:{module,entryPoint:fragment,targets:[{format:pick?'rgba8uint':format}]},
        depthStencil:{format:'depth24plus',depthWriteEnabled:vertex!=='vs',depthCompare:vertex==='vs'?'always':'less'},
        multisample:{count:pick?1:4}
      })
    }
    const [floor,sheet,selector] = await Promise.all([
      pipeline('vs','fs'),pipeline('sheetVS','sheetFS'),pipeline('pickVS','pickFS',true)
    ])
    return {floor,sheet,selector,motion:createDeformer(32,options)}
  }
  const models = await Promise.all([
    material('metal.wgsl',{stiffness:440,damping:10,spread:680,profile:[.87,.58,.29,.10,.02]}), material('paper.wgsl')
  ])
  let current=models[0], drag, color, depth, last, raf=0, selected=16
  function draw(pass,pipeline) {
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group)
    pass.setIndexBuffer(grid,'uint16')
    pass.drawIndexed(indices.length)
  }
  const pick = createPicker(device,(pass,x,y)=>{
    device.queue.writeBuffer(uniform,16,new Float32Array([2*x-1,1-2*y]))
    draw(pass,current.selector)
  })
  function wake() {
    if (!raf && !stopped && !document.hidden) raf=requestAnimationFrame(frame)
  }
  function frame(now) {
    raf=0
    if (stopped || document.hidden) return
    const {clientWidth:w,clientHeight:h}=canvas
    if (!w || !h) return
    const ratio=Math.min(2,devicePixelRatio,device.limits.maxTextureDimension2D/Math.max(w,h))
    const size=[Math.round(w*ratio),Math.round(h*ratio)]
    if (!color || canvas.width!==size[0] || canvas.height!==size[1]) {
      color?.destroy()
      depth?.destroy()
      canvas.width=size[0]
      canvas.height=size[1]
      const desc={size,sampleCount:4,usage:GPUTextureUsage.RENDER_ATTACHMENT}
      color=device.createTexture({...desc,format})
      depth=device.createTexture({...desc,format:'depth24plus'})
    }
    const {motion}=current
    motion.step((now-(last??now))/1000)
    data.set([...size,0,light.valueAsNumber/100])
    data.set(motion.offset,8)
    device.queue.writeBuffer(uniform,0,data)
    const encoder=device.createCommandEncoder()
    const pass=encoder.beginRenderPass({
      colorAttachments:[{view:color.createView(),resolveTarget:context.getCurrentTexture().createView(),loadOp:'clear',storeOp:'discard'}],
      depthStencilAttachment:{view:depth.createView(),depthLoadOp:'clear',depthClearValue:1,depthStoreOp:'discard'}
    })
    pass.setPipeline(current.floor)
    pass.setBindGroup(0,group)
    pass.draw(3)
    draw(pass,current.sheet)
    pass.end()
    device.queue.submit([encoder.finish()])
    last=undefined
    if (motion.moving && !motion.held) {last=now;wake()}
  }
  function release() {
    drag=null
    if (reduced.matches) current.motion.reset()
    else current.motion.release()
    wake()
  }
  function reset() {
    drag=null
    selected=16
    last=undefined
    current.motion.reset()
    light.value='0'
    wake()
  }
  function pull() {
    if (drag.index>=0) {
      selected=drag.index
      current.motion.hold(selected,Math.max(-.48,Math.min(.48,drag.delta)))
      wake()
    }
  }
  canvas.onpointerdown=async e=>{
    if (!e.isPrimary || e.button!==0) return
    canvas.setPointerCapture(e.pointerId)
    const gesture={id:e.pointerId,start:e.clientY,delta:0}
    drag=gesture
    try {
      const index=await pick(e.clientX/canvas.clientWidth,e.clientY/canvas.clientHeight)
      if (drag!==gesture) return
      gesture.index=index
      if (gesture.delta) pull()
    } catch(error) {fail(error)}
  }
  canvas.onpointermove=e=>{
    if (drag?.id!==e.pointerId) return
    drag.delta=(drag.start-e.clientY)*3/Math.min(canvas.clientHeight,canvas.clientWidth)
    pull()
  }
  canvas.onlostpointercapture=e=>{if(drag?.id===e.pointerId) release()}
  canvas.onkeydown=e=>{
    if (!e.key.startsWith('Arrow') || drag) return
    e.preventDefault()
    if (e.key==='ArrowLeft') selected=Math.max(0,selected-1)
    if (e.key==='ArrowRight') selected=Math.min(31,selected+1)
    current.motion.hold(selected,e.key==='ArrowDown'?-.31:.31)
    wake()
  }
  canvas.onkeyup=e=>{if (e.key.startsWith('Arrow') && !drag) release()}
  canvas.onblur=()=>{if(current.motion.held)release()}
  window.onkeydown=e=>{if(e.key==='Escape')reset()}
  document.querySelector('#reset').onclick=reset
  materials.forEach((button,index)=>button.onclick=()=>{
    reset()
    current=models[index]
    document.querySelector('h1').textContent=index?'Folded paper':'Brushed titanium'
    materials.forEach(b=>b.setAttribute('aria-pressed',b===button))
  })
  light.oninput=wake
  reduced.onchange=release
  document.onvisibilitychange=()=>{
    cancelAnimationFrame(raf)
    raf=0
    last=undefined
    release()
  }
  window.onresize=wake
  new ResizeObserver(wake).observe(canvas)
  output.hidden=true
  wake()
}
start().catch(fail)
