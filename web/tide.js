// Tide from neural-physics-lab 22e5127. See tide/LICENSE.
export const tideSize = [576,384]
export const tideHz = 90

export async function createTide(device) {
  const [common,coast,weights,step,noise] = await Promise.all(
    ['common','coast','weights','step','noise'].map(async name => {
      const response=await fetch(new URL('./tide/'+name+'.wgsl',import.meta.url))
      if(!response.ok) throw Error('Missing Tide shader: '+name)
      return response.text()
    }))
  const resources=[]
  function allocate(texture){
    const t=device.createTexture(texture)
    resources.push(t)
    return t
  }
  const size=tideSize
  const lattice=allocate({size:[128,128,128],format:'rgba8unorm',dimension:'3d',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING}).createView()
  const sampler=device.createSampler({minFilter:'linear',magFilter:'linear'})
  const repeat=device.createSampler({minFilter:'linear',magFilter:'linear',
    addressModeU:'repeat',addressModeV:'repeat',addressModeW:'repeat'})
  const bind=(pipeline,...items)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:items.map((resource,binding)=>({binding,resource}))})
  const shader=code=>device.createShaderModule({code})
  const solve=shader(common+weights+step)
  const compute=(module,entryPoint)=>device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})
  const [seed,bake,momentum,transport]=await Promise.all([
    compute(shader(noise),'seed'),compute(shader(common+coast),'bake'),
    compute(solve,'momentum'),compute(solve,'transport')
  ])
  const noiseGroup=bind(seed,lattice)
  const hz=tideHz
  const bufferUsage=GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST
  const texture = size => allocate({size,format:'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC})
  const bed = texture(size.map(x=>x*3)).createView()
  const state = texture(size)
  const surface = state.createView()
  const faces = texture(size).createView()
  const coastGroup = bind(bake,lattice,repeat,bed)
  // Foam has a much shorter lifetime than the luminous tracer. Alternate
  // its textures on simulation ticks, including frames with multiple ticks.
  const foam = [texture(size).createView(),texture(size).createView()]
  // Separate parameters per substep keep all writes ahead of a single submission.
  const steps = Array.from({length:5},()=>{
    const params = {buffer:device.createBuffer({size:64,usage:bufferUsage})}
    resources.push(params.buffer)
    const pressure = device.createBindGroup({layout:momentum.getBindGroupLayout(0),
      entries:[bed,sampler,params,surface,faces].map((resource,i)=>({resource,binding:i+2}))})
    const flow = foam.map((layer,i)=>bind(transport,lattice,repeat,bed,sampler,params,faces,surface,
      layer,foam[1-i]))
    return {params,pressure,flow}
  })
  let ready=false, ticks=0, fraction=0
  const previous = [null,null]
  const paramData = new Float32Array(16)
  const dispatch = (pass,pipeline,group,factor=1)=>{
    pass.setPipeline(pipeline)
    pass.setBindGroup(0,group)
    pass.dispatchWorkgroups(size[0]*factor/8,size[1]*factor/8)
  }
  function advance(encoder,dt,{point=null,drive=.7,learned=true,timestamps,stroke,strokes}={}) {
    if (!Number.isFinite(dt) || dt<0 || !(drive>=0 && drive<=1)) throw RangeError("Use nonnegative seconds and drive in [0,1]")
    const inputs=strokes ?? [{point,stroke}]
    if(inputs.length>2)throw RangeError("Use at most two Tide strokes")
    for(let j=0;j<2;j++){
      if(!inputs[j]?.point || previous[j]?.stroke!==inputs[j].stroke) previous[j]=null
    }
    fraction+=Math.min(steps.length,dt*hz)
    const count=Math.min(steps.length,Math.floor(fraction))
    fraction-=count
    if (ready && !count && !timestamps) return ticks/hz
    const pass=encoder.beginComputePass({timestampWrites:timestamps})
    if (!ready) {
      pass.setPipeline(seed)
      pass.setBindGroup(0,noiseGroup)
      pass.dispatchWorkgroups(32,32,32)
      dispatch(pass,bake,coastGroup,3)
      ready=true
    }
    // Keep each finger in its own slot, even after the other finger lifts.
    for(let i=0;i<count;i++) {
      const {params,pressure,flow}=steps[i]
      for(let j=0;j<2;j++){
        const input=inputs[j]
        const end=input?.point
        if(!end){paramData[8+j]=0; continue}
        const start=previous[j]?.point ?? input.start ?? end
        const x=start[0]+(end[0]-start[0])/(count-i)
        const z=start[1]+(end[1]-start[1])/(count-i)
        paramData.set([start[0],start[1],x,z],4*j)
        paramData[8+j]=previous[j]?Math.min(1.4,.26+Math.hypot(x-start[0],z-start[1])*19):2
        previous[j]={stroke:input.stroke,point:[x,z]}
      }
      paramData.set([++ticks/hz,drive,+learned],10)
      device.queue.writeBuffer(params.buffer,0,paramData)
      dispatch(pass,momentum,pressure)
      dispatch(pass,transport,flow[(ticks-1)%2])
    }
    pass.end()
    return ticks/hz
  }
  return {advance,state,common,lattice,repeat,bed,sampler,foam,
    get layer(){return ticks%2},
    destroy(){for(const resource of resources)resource.destroy()}}
}
