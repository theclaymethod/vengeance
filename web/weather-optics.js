export const dof=(focus,aperture)=>({focus,aperture})
export const bloom=(threshold,intensity)=>({threshold,intensity})

// Resolve one pre-grade street render into the display target. Store positive
// camera-space depth in alpha, in the same units as the focus distance.
export async function createOptics(device,format){
  const response=await fetch(new URL('./weather-optics.wgsl',import.meta.url))
  if(!response.ok)throw Error('Cannot load weather-optics.wgsl: '+response.status)
  const module=device.createShaderModule({code:await response.text()})
  const pipeline=(entryPoint,format)=>device.createRenderPipelineAsync({
    layout:'auto',vertex:{module,entryPoint:'fullscreen'},
    fragment:{module,entryPoint,targets:[{format}]}
  })
  const [extract,resolve]=await Promise.all([
    pipeline('highlights','rgba16float'),pipeline('photograph',format)
  ])
  const sampler=device.createSampler({magFilter:'linear',minFilter:'linear'})
  const params=device.createBuffer({size:16,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
  const settings=new Float32Array(4)
  let scene,glow,target,bright,extractGroup,resolveGroup
  const image=(w,h)=>device.createTexture({size:[w,h],format:'rgba16float',
    usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING})
  const bind=(pipe,resources)=>device.createBindGroup({layout:pipe.getBindGroupLayout(0),
    entries:resources.map((resource,binding)=>({resource,binding}))})
  function resize(w,h){
    if(scene?.width===w&&scene.height===h)return
    scene?.destroy()
    glow?.destroy()
    scene=image(w,h)
    glow=image(Math.ceil(w/4),Math.ceil(h/4))
    target=scene.createView()
    bright=glow.createView()
    const inputs=[target,sampler,{buffer:params}]
    extractGroup=bind(extract,inputs)
    resolveGroup=bind(resolve,[...inputs,bright])
  }
  function draw(encoder,view,pipe,group){
    const pass=encoder.beginRenderPass({colorAttachments:[{view,loadOp:'clear',storeOp:'store'}]})
    pass.setPipeline(pipe)
    pass.setBindGroup(0,group)
    pass.draw(3)
    pass.end()
  }
  function encode(encoder,outputView,{focus=8,aperture=0,threshold=1,intensity=0}={}){
    settings.set([focus,aperture,threshold,intensity])
    device.queue.writeBuffer(params,0,settings)
    if(intensity>0)draw(encoder,bright,extract,extractGroup)
    draw(encoder,outputView,resolve,resolveGroup)
  }
  function destroy(){
    scene?.destroy()
    glow?.destroy()
    params.destroy()
  }
  return {resize,get target(){return target},encode,destroy}
}
