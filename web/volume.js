import {loadVengeance} from './vengeance.js'

// Immutable input binding, mutable contents. Encode once per submission.
export async function createVolumeLight(device,density,{size=32}={}){
  if(!Number.isInteger(size)||size<4||size%4||size>device.limits.maxTextureDimension3D)
    throw RangeError('Use a supported 3D grid size divisible by four')
  if(density.dimension!=='3d')throw TypeError('Supply a filterable 3D density texture')
  const url=path=>new URL('./volume/'+path,import.meta.url)
  const response=await fetch(url('scatter.wgsl'))
  if(!response.ok)throw Error('Missing volume/scatter.wgsl')
  const model=await loadVengeance(url('model/vengeance.json'),device)
  if(!model.tally||!model.code.startsWith(model.tally))throw Error('Mismatched scattering shader')
  const module=device.createShaderModule({code:model.tally+'\n'+await response.text()})
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'illuminate'}})
  const cache=device.createTexture({size:[size,size,size],dimension:'3d',format:'rgba16float',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC})
  const params=device.createBuffer({size:48,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'})
  const entries=[{buffer:model.uniform},{buffer:params},sampler,density.createView(),cache.createView()]
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:entries.map((resource,binding)=>({binding,resource}))})
  function encode(encoder,{learned=false,eye=[0,0,-3],lamp=[0,0,0],sun=[-.7,.56,-.5]}={}){
    if([eye,lamp,sun].some(v=>v.length!==3||!v.every(Number.isFinite))||!Math.hypot(...sun))
      throw RangeError('Provide finite xyz triples and a nonzero sun direction')
    device.queue.writeBuffer(params,0,new Float32Array([...eye,+learned,...lamp,0,...sun,0]))
    const pass=encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(size/4,size/4,size/4)
    pass.end()
  }
  return {cache,encode,destroy(){cache.destroy();params.destroy();model.uniform.destroy()}}
}
