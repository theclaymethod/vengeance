// Maverick's lighting kernel, scattering pack and seeded 128³ vapour texture, vendored byte-identical in ./cloud/.
export async function cloudSources() {
  async function read(path) {
    const response = await fetch(new URL(path, import.meta.url))
    if (!response.ok) throw Error('Cloud asset unavailable: ' + path)
    return path.endsWith('.bin') ? response.arrayBuffer() : response.text()
  }
  const [light, march, scatter, packed] = await Promise.all([
    './cloud/cloud-light.wgsl', './cloud-bank.wgsl', './cloud/scatter.wgsl', './cloud/weights.int8.bin',
  ].map(read))
  if (packed.byteLength !== 4920) throw Error('Invalid Maverick scattering pack')
  return { code: light + '\n' + march, scatter, packed }
}

export function cloudBank(device, sources, module, camera, group, tex, upload) {
  const T = GPUTextureUsage
  const volume = (size, format, usage) => device.createTexture({
    size, format, dimension: '3d', usage: T.TEXTURE_BINDING | usage,
  })
  const noise = volume([128,128,128], 'r8unorm', T.COPY_DST)
  let seed = 187
  const bytes = new Uint8Array(128 ** 3)
  for (let i=0; i<bytes.length; i++) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0
    bytes[i] = seed >>> 24
  }
  device.queue.writeTexture({texture:noise},bytes,{bytesPerRow:128,rowsPerImage:128},[128,128,128])
  const lut = volume([32,16,64], 'rgba16float', T.STORAGE_BINDING)
  const weights = upload(Float32Array.from(new Uint8Array(sources.packed), x=>(x-128)/160), GPUBufferUsage.UNIFORM)
  const bake = device.createComputePipeline({layout:'auto', compute:{
    module:device.createShaderModule({code:sources.scatter}),entryPoint:'bakeCloudLut',
  }})
  const encoder = device.createCommandEncoder()
  const pass = encoder.beginComputePass()
  pass.setPipeline(bake)
  pass.setBindGroup(0,group(bake,{0:{buffer:weights},1:lut.createView()}))
  pass.dispatchWorkgroups(8,4,16)
  pass.end()
  device.queue.submit([encoder.finish()])
  weights.destroy()
  const linear = {minFilter:'linear',magFilter:'linear'}
  const edge = device.createSampler(linear)
  const wind = device.createSampler({...linear,addressModeU:'repeat',addressModeV:'repeat',addressModeW:'repeat'})
  const pipeline = (entryPoint,blend) => device.createRenderPipeline({
    layout:'auto',vertex:{module,entryPoint:'sky'},
    fragment:{module,entryPoint,targets:[{format:'rgba16float',blend}]},
  })
  const march = pipeline('bankMarch')
  const over = pipeline('bankOver',{color:{srcFactor:'one',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'zero',dstFactor:'one'}})
  const inputs = group(march,{0:camera,41:noise.createView(),42:wind,43:lut.createView(),44:edge})
  let mist, composite, previous
  return (encoder,depth,frame) => {
    if (depth!==previous) {
      mist?.destroy()
      mist=tex([Math.ceil(depth.width/4),Math.ceil(depth.height/4)],'rgba16float')
      composite=group(over,{0:camera,44:edge,45:mist.createView(),23:depth.createView()})
      previous=depth
    }
    function draw(target,pipeline,bindings,loadOp){
      const pass=encoder.beginRenderPass({colorAttachments:[{view:target.createView(),loadOp,storeOp:'store'}]})
      pass.setPipeline(pipeline)
      pass.setBindGroup(0,bindings)
      pass.draw(3)
      pass.end()
    }
    draw(mist,march,inputs,'clear')
    draw(frame,over,composite,'load')
  }
}
