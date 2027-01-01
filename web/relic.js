// Blood owns decoding and the generated kernels. Schedule adjacent vec4
// outputs together on WebGPU so both accumulators reuse each input load.
// Match only the exact non-fused hidden loops from pkg/src/export.blood.
// Leave other generator versions, odd group counts and output heads alone.
function pairHiddenOutputs(source, {inputs, ir}) {
  const groups = ir.width / 4
  if (groups % 2 || ![48, 80].includes(ir.width)) return source
  const film = (inputs + ir.width) * groups
  const lanes = [0, 1, 2, 3]
  for (const [from, to, sign] of [['x','a',''], ['a','b',''], ['b','c','-']]) {
    const first = from === 'x'
    const rows = (first ? inputs : ir.width) / 4
    const loop = step => `for(var j=0u;j<${groups}u;${step}){\n`
    const read = `for(var i=0u;i<${rows}u;i++){
let v=${from}[i];
let k=${first ? 0 : inputs*groups}u+i*${ir.width}u+j;
`
    const sum = (z, offset) => lanes.map(i =>
      `${z}+=v[${i}]*W[k+${i*groups+offset}u];\n`).join('')
    const store = (z, j) => (first ? '' :
      `let t=${sign}r.w;${z}=${z}*(1.0+t*W[${film}u+${j}])+t*W[${film+groups}u+${j}];\n`) +
      `${to}[${j}]=max(${z},vec4f(0.0));\n`
    const single = loop('j++') + 'var z=vec4f(0.0);\n' + read +
      sum('z',0) + '}\n' + store('z','j') + '}\n'
    const pair = loop('j+=2u') + 'var z=vec4f(0.0);\nvar z1=vec4f(0.0);\n' +
      read + sum('z',0) + sum('z1',1) + '}\n{' + store('z','j') +
      '}\n{' + store('z1','j+1u') + '}\n}\n'
    source = source.replace(single, pair)
  }
  return source
}

// Queue completion can resolve even when device loss discarded the draw.
// Share one observer across fields without retaining their render resources.
const deviceLost = new WeakMap()
function checkDevice(device) {
  if (!deviceLost.has(device)) {
    deviceLost.set(device,false)
    device.lost.then(()=>deviceLost.set(device,true))
  }
  if (deviceLost.get(device)) throw Error('WebGPU device lost. Reload the field on a new device.')
}

export async function openDevice({powerPreference, timestamps = false} = {}) {
  const adapter = await navigator.gpu?.requestAdapter({powerPreference})
  if (!adapter) throw Error('WebGPU required')
  const requiredFeatures = timestamps && adapter.features.has('timestamp-query') ? ['timestamp-query'] : []
  return adapter.requestDevice({requiredFeatures})
}

export async function loadRelic(path, device) {
  const ownedDevice = !device
  if (!device) device = await openDevice()
  let uniform
  try {
  checkDevice(device)
  const url = new URL(path, document.baseURI)
  async function fetchBytes(file) {
    const res = await fetch(new URL(file, url), {cache:'no-store'})
    if (!res.ok) throw Error('Missing '+file)
    return new Uint8Array(await res.arrayBuffer())
  }
  const text = new TextDecoder('utf-8', {fatal:true})
  const meta = JSON.parse(text.decode(await fetchBytes(url)))
  const {ir, count, coarse_grid:pitch} = meta
  const planned = meta.exact_mask !== undefined
  if (planned && (meta.version !== 3 || meta.adapter || !Number.isInteger(meta.exact_mask) ||
      meta.exact_mask < 0 || meta.exact_mask > 65535)) throw Error('Invalid regional schedule')
  // A standalone search tries frequencies 2 through 8 and polishes neighbors.
  const validFrequency = meta.version === 1
    ? Number.isInteger(ir.frequency) && ir.frequency >= 1 && ir.frequency <= 9
    : ir.frequency === (meta.target === 'material' ? 5 : 2)
  const shared = meta.version === 2 && meta.adapter && /^[a-zA-Z0-9_-]+$/.test(meta.room || '')
  const typed = meta.version === 2 && meta.target === 'struct'
  if (!Number.isInteger(ir.width) || ir.width < 4 || ir.width % 4 || ir.quant !== 0 ||
      !Number.isInteger(meta.budget) || meta.budget < 1024 || count > meta.budget || meta.budget > 8192)
    throw Error('Invalid Relic model dimensions')
  if (typed) {
    const {input,output} = meta.schema
    if (![input,output].every(r=>Number.isInteger(r.lanes) && r.lanes>=1 && r.lanes<=32 &&
        r.fields.reduce((n,f)=>n+f.lanes,0)===r.lanes) ||
        ir.arch!==1 || ir.frequency!==2 || ir.split!==false || meta.adapter || meta.room ||
        meta.inputs!==12*Math.ceil(input.lanes/4)+4 || meta.outputs!==4*Math.ceil(output.lanes/4) ||
        count!==ir.width*(ir.width+meta.inputs+meta.outputs+2)) throw Error('Invalid field schema')
  } else if ((!shared && !planned && meta.version !== 1) || !['light','sim','material'].includes(meta.target) ||
      ir.arch !== 0 || ir.split !== true || !validFrequency ||
      count !== ir.width*(ir.width+22) ||
      !Number.isInteger(pitch) || pitch < 1 || pitch > 32 ||
      typeof meta.adapter !== 'boolean' || meta.adapter_bytes !== (meta.adapter ? 6*ir.width : 0))
    throw Error('Invalid Relic manifest')
  const [wasm,shader,trunk,room,snippet] = await Promise.all([
    fetchBytes('runtime.wasm'),fetchBytes('shader.wgsl'),fetchBytes(shared?'../weights.int8.bin':'weights.int8.bin'),
    meta.adapter ? fetchBytes('adapter.int8.bin') : new Uint8Array(),
    meta.exports?.includes('tally') ? fetchBytes('tally.wgsl') : null
  ])
  if (wasm.length > 12288 || room.length !== (meta.adapter_bytes ?? 0) ||
      room.length > 3584 || trunk.length + room.length !== count) throw Error('Invalid bundle size')
  let tally=snippet ? text.decode(snippet) : undefined
  const module = await WebAssembly.compile(wasm)
  if (WebAssembly.Module.imports(module).length) throw Error('Unexpected Blood import')
  const {exports:e} = await WebAssembly.instantiate(module)
  e.__wasm_call_ctors?.()
  const size = count*4
  const capacity = Math.max(wasm.length,shader.length,count)
  const src = e.blood_alloc(capacity,16), dst = e.blood_alloc(size,16)
  if (!src || !dst) throw Error('Blood allocation failed')
  const input = new Uint8Array(e.memory.buffer,src,capacity)
  function check(bytes,crc) {
    input.set(bytes)
    if ((e.checksum(src,bytes.length)>>>0) !== crc) throw Error('Checksum mismatch')
  }
  check(wasm,meta.wasm_crc32)
  check(shader,meta.shader_crc32)
  input.set(trunk)
  input.set(room,trunk.length)
  if ((e.checksum(src,count)>>>0) !== meta.crc32 || e.decode(src,count,dst,count) !== 1)
    throw Error('Invalid INT8 weights')
  checkDevice(device)
  const decodedCRC = e.checksum(dst,size)>>>0
  uniform = device.createBuffer({size:size+(planned?16:0),usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  device.queue.writeBuffer(uniform,0,e.memory.buffer,dst,size)
  e.blood_free(dst,size)
  e.blood_free(src,capacity)
  let code = text.decode(shader)
  if (typed) {
    // Keep the embeddable shader and evaluator in sync after CRC validation.
    if (tally && code.startsWith(tally)) {
      const tail = code.slice(tally.length)
      tally = pairHiddenOutputs(tally, meta)
      code = tally + tail
    }
    const evaluate = createEvaluator(device,code,uniform,meta.schema)
    function destroy() {
      uniform.destroy()
      if (ownedDevice) device.destroy()
    }
    return {device,uniform,meta,code,tally,evaluate,destroy,decodedCRC,bytes:count}
  }
  const groups = Math.ceil(1920/(7*pitch))*Math.ceil(1080/(7*pitch))
  function setView(z,w) {
    checkDevice(device)
    if (!planned || ![z,w].every(x=>Number.isFinite(x) && x>=0 && x<=1))
      throw Error('Use a planned field and normalized z,w')
    device.queue.writeBuffer(uniform,size,new Float32Array([z,w,0,0]))
  }
  if (planned) setView(0.43,0.57)
  // Share lattice endpoints between adjacent tiles. Reconstruct directly
  // in the display pass instead of round-tripping a full RGBA32F frame.
  const cols = Math.ceil(1920/pitch)+1, rows = Math.ceil(1080/pitch)+1
  const nodes = cols*rows
  let pending, renderState, destroyed = false
  const format = navigator.gpu.getPreferredCanvasFormat()
  async function prepareScreen() {
    const sample = device.createShaderModule({code:code+`
      @compute @workgroup_size(64) fn sampleLattice(@builtin(global_invocation_id) id:vec3u) {
        if(id.x>=${nodes}u){return;}
        let cell=vec2u(id.x%${cols}u,id.x/${cols}u);
        let q=min(vec2f(1),(vec2f(cell*${pitch}u)+0.5)/vec2f(1920,1080));
        pixels[id.x]=vec4f(neural(vec4f(q,${planned?'W['+(count/4)+'].xy':'0.43,0.57'})),1);
      }`})
    const screen = device.createShaderModule({code:`
      @group(0) @binding(0) var<storage,read> pixels:array<vec4f>;
      @vertex fn vertex(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
        return vec4f(array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i],0,1);
      }
      @fragment fn fragment(@builtin(position) p:vec4f)->@location(0) vec4f {
        let xy=vec2u(p.xy);
        let cell=xy/${pitch}u;
        let t=vec2f(xy%${pitch}u)/${pitch}.0;
        let k=cell.y*${cols}u+cell.x;
        let a=mix(pixels[k],pixels[k+${cols}u],t.y);
        let b=mix(pixels[k+1u],pixels[k+${cols+1}u],t.y);
        return mix(a,b,t.x);
      }`})
    const [compute,display] = await Promise.all([
      device.createComputePipelineAsync({layout:'auto',compute:{module:sample,entryPoint:'sampleLattice'}}),
      device.createRenderPipelineAsync({layout:'auto',
        vertex:{module:screen},fragment:{module:screen,targets:[{format}]}})
    ])
    if (destroyed) throw Error('Relic field destroyed')
    checkDevice(device)
    const buffer = device.createBuffer({size:nodes*16,usage:GPUBufferUsage.STORAGE})
    const bind = (pipeline,...buffers) => device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))})
    renderState = {
      buffer, compute, display,
      computeBind: bind(compute,uniform,buffer),
      displayBind: bind(display,buffer)
    }
  }
  function invalidate() {
    if (renderState) renderState.z = undefined
  }
  async function render(canvas,z=0.43,w=0.57) {
    if (destroyed) throw Error('Relic field destroyed')
    checkDevice(device)
    if (!planned && (z!==0.43 || w!==0.57)) throw Error('Variable views require a planned field')
    if (!renderState) {
      pending ??= prepareScreen().finally(()=>{ pending=undefined })
      await pending
      if (destroyed) throw Error('Relic field destroyed')
      checkDevice(device)
    }
    // Write the view after compilation so overlapping first draws cannot
    // overwrite one another's uniforms before either command is submitted.
    if (planned) setView(z,w)
    if (canvas.width !== 1920) canvas.width = 1920
    if (canvas.height !== 1080) canvas.height = 1080
    const ctx = canvas.getContext('webgpu')
    if (!ctx) throw Error('WebGPU required')
    const config = ctx.getConfiguration?.()
    if (config?.device !== device || config.format !== format) ctx.configure({device,format})
    const enc = device.createCommandEncoder()
    const sample = renderState.z !== z || renderState.w !== w
    if (sample) {
      const pass = enc.beginComputePass()
      pass.setPipeline(renderState.compute)
      pass.setBindGroup(0,renderState.computeBind)
      pass.dispatchWorkgroups(Math.ceil(nodes/64))
      pass.end()
    }
    const draw = enc.beginRenderPass({colorAttachments:[{
      view:ctx.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}]})
    draw.setPipeline(renderState.display)
    draw.setBindGroup(0,renderState.displayBind)
    draw.draw(3)
    draw.end()
    device.queue.submit([enc.finish()])
    renderState.z = z
    renderState.w = w
    await device.queue.onSubmittedWorkDone()
    checkDevice(device)
  }
  function destroy() {
    destroyed = true
    renderState?.buffer.destroy()
    renderState = undefined
    uniform.destroy()
    if (ownedDevice) device.destroy()
  }
  return {device,uniform,meta,code,tally,groups,render,setView,invalidate,destroy,decodedCRC,bytes:count}
  } catch (err) {
    uniform?.destroy()
    if (ownedDevice) device.destroy()
    throw err
  }
}

// Input and output are tightly packed in manifest order, including boolean
// lanes encoded as 0 or 1. The typed shader itself uses native vectors/bools.
function createEvaluator(device,code,uniform,schema) {
  let pipeline
  return async points=>{
    checkDevice(device)
    if(!(points instanceof Float32Array))
      throw Error('Pass complete rows of '+schema.input.lanes+' floats')
    const n=points.length/schema.input.lanes
    if(!Number.isInteger(n) || !n)
      throw Error('Pass complete rows of '+schema.input.lanes+' floats')
    const size=n*schema.output.lanes*4
    if(Math.ceil(n/64)>device.limits.maxComputeWorkgroupsPerDimension ||
       Math.max(points.byteLength,size)>Math.min(device.limits.maxStorageBufferBindingSize,device.limits.maxBufferSize))
      throw Error('Split the field into smaller batches')
    pipeline ??= device.createComputePipelineAsync({layout:'auto',
      compute:{module:device.createShaderModule({code}),entryPoint:'evaluate'}}).catch(error=>{pipeline=undefined;throw error})
    const ready=await pipeline
    checkDevice(device)
    const U=GPUBufferUsage
    let input, output, read
    try {
      input=device.createBuffer({size:points.byteLength,usage:U.STORAGE|U.COPY_DST})
      output=device.createBuffer({size,usage:U.STORAGE|U.COPY_SRC})
      read=device.createBuffer({size,usage:U.COPY_DST|U.MAP_READ})
      device.queue.writeBuffer(input,0,points)
      const bind=device.createBindGroup({layout:ready.getBindGroupLayout(0),
        entries:[uniform,input,output].map((buffer,binding)=>({binding,resource:{buffer}}))})
      const enc=device.createCommandEncoder()
      const pass=enc.beginComputePass()
      pass.setPipeline(ready)
      pass.setBindGroup(0,bind)
      pass.dispatchWorkgroups(Math.ceil(n/64))
      pass.end()
      enc.copyBufferToBuffer(output,0,read,0,size)
      device.queue.submit([enc.finish()])
      await read.mapAsync(GPUMapMode.READ)
      checkDevice(device)
      return new Float32Array(read.getMappedRange().slice(0))
    } finally {
      input?.destroy()
      output?.destroy()
      read?.destroy()
    }
  }
}
