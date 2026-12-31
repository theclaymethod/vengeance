// Transport and GPU bindings only. Blood owns decoding and the generated kernels.
export async function loadVengeance(path, device) {
  if (!device) {
    const adapter = await navigator.gpu?.requestAdapter()
    if (!adapter) throw Error('WebGPU required')
    device = await adapter.requestDevice()
  }
  const url = new URL(path, document.baseURI)
  async function fetchBytes(file) {
    const res = await fetch(new URL(file, url), {cache:'no-store'})
    if (!res.ok) throw Error('Missing '+file)
    return new Uint8Array(await res.arrayBuffer())
  }
  const text = new TextDecoder('utf-8', {fatal:true})
  const meta = JSON.parse(text.decode(await fetchBytes(url)))
  const {ir, count, coarse_grid:pitch} = meta
  if (meta.version !== 1 || !['light','sim','material'].includes(meta.target) ||
      ir.arch !== 0 || ir.quant !== 0 || ir.split !== true ||
      ir.frequency !== (meta.target === 'material' ? 5 : 2) ||
      !Number.isInteger(ir.width) || ir.width < 4 || ir.width % 4 ||
      count !== ir.width*(ir.width+22) || count > 8192 ||
      !Number.isInteger(meta.budget) || count > meta.budget || meta.budget > 8192 ||
      !Number.isInteger(pitch) || pitch < 1 || pitch > 32 ||
      typeof meta.adapter !== 'boolean' || meta.adapter_bytes !== (meta.adapter ? 6*ir.width : 0))
    throw Error('Invalid Vengeance manifest')
  const [wasm,shader,trunk,room] = await Promise.all([
    fetchBytes('runtime.wasm'),fetchBytes('shader.wgsl'),fetchBytes('weights.int8.bin'),
    meta.adapter ? fetchBytes('adapter.int8.bin') : new Uint8Array()
  ])
  if (wasm.length > 12288 || room.length !== meta.adapter_bytes ||
      room.length > 3584 || trunk.length + room.length !== count) throw Error('Invalid bundle size')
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
  const decodedCRC = e.checksum(dst,size)>>>0
  const uniform = device.createBuffer({size,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  device.queue.writeBuffer(uniform,0,e.memory.buffer,dst,size)
  e.blood_free(dst,size)
  e.blood_free(src,capacity)
  const code = text.decode(shader)
  const groups = Math.ceil(1920/(7*pitch))*Math.ceil(1080/(7*pitch))
  async function render(canvas) {
    canvas.width = 1920
    canvas.height = 1080
    const ctx = canvas.getContext('webgpu')
    if (!ctx) throw Error('WebGPU required')
    const format = navigator.gpu.getPreferredCanvasFormat()
    ctx.configure({device,format})
    const buffer = device.createBuffer({size:1920*1080*16,usage:GPUBufferUsage.STORAGE})
    try {
      const compute = await device.createComputePipelineAsync({layout:'auto',
        compute:{module:device.createShaderModule({code}),entryPoint:'tiled'}})
      const screen = device.createShaderModule({code:`
        @group(0) @binding(0) var<storage,read> pixels:array<vec4f>;
        @vertex fn vertex(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
          return vec4f(array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i],0,1);
        }
        @fragment fn fragment(@builtin(position) p:vec4f)->@location(0) vec4f {
          return pixels[u32(p.y)*1920u+u32(p.x)];
        }`})
      const display = await device.createRenderPipelineAsync({layout:'auto',
        vertex:{module:screen},fragment:{module:screen,targets:[{format}]}})
      const bind = (pipeline,...buffers) => device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))})
      const enc = device.createCommandEncoder()
      const pass = enc.beginComputePass()
      pass.setPipeline(compute)
      pass.setBindGroup(0,bind(compute,uniform,buffer))
      pass.dispatchWorkgroups(groups)
      pass.end()
      const draw = enc.beginRenderPass({colorAttachments:[{
        view:ctx.getCurrentTexture().createView(),loadOp:'clear',storeOp:'store'}]})
      draw.setPipeline(display)
      draw.setBindGroup(0,bind(display,buffer))
      draw.draw(3)
      draw.end()
      device.queue.submit([enc.finish()])
      await device.queue.onSubmittedWorkDone()
    } finally { buffer.destroy() }
  }
  return {device,uniform,meta,code,groups,render,decodedCRC,bytes:count}
}
