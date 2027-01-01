// Paper and water resolve their circle of confusion into spare MSAA alpha.
// The RGB buffer is display encoded. Average in approximately linear light.
export async function macroLens(device, format) {
  const module = device.createShaderModule({code: `
    @group(0) @binding(0) var frame: texture_2d<f32>;
    @group(0) @binding(1) var linear: sampler;
    @vertex fn screen(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
      return vec4f(f32((i<<1)&2)*2.-1., f32(i&2)*2.-1., 0., 1.);
    }
    @fragment fn develop(@builtin(position) p:vec4f)->@location(0) vec4f {
      let size=vec2f(textureDimensions(frame));
      let src=textureLoad(frame,vec2i(p.xy),0);
      let radius=src.a*clamp(size.y*.005,1.,7.);
      if(radius<.45){return vec4f(src.rgb,1.);}
      var sum=src.rgb*src.rgb;
      var weight=1.;
      var dir=vec2f(1.,0.);
      for(var i=0;i<12;i++){
        dir=vec2f(-.73737*dir.x-.67549*dir.y,.67549*dir.x-.73737*dir.y);
        let d=dir*radius*sqrt((f32(i)+.5)/12.);
        let tap=textureSampleLevel(frame,linear,(p.xy+d)/size,0.);
        // Keep fine, in-focus silhouettes out of the background blur.
        let w=smoothstep(.0,.24,tap.a-src.a+.27);
        sum+=tap.rgb*tap.rgb*w;
        weight+=w;
      }
      return vec4f(sqrt(sum/weight),1.);
    }`})
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto', vertex: {module, entryPoint: 'screen'},
    fragment: {module, entryPoint: 'develop', targets: [{format}]},
  })
  const sampler = device.createSampler({minFilter:'linear',magFilter:'linear'})
  let image, view, group
  return {
    target(width, height) {
      if (image?.width === width && image.height === height) return view
      image?.destroy()
      image = device.createTexture({size:[width,height], format,
        usage:GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING})
      view = image.createView()
      group = device.createBindGroup({layout:pipeline.getBindGroupLayout(0), entries:[
        {binding:0,resource:view}, {binding:1,resource:sampler},
      ]})
      return view
    },
    develop(encoder, output) {
      const pass = encoder.beginRenderPass({colorAttachments:[{view:output,loadOp:'clear',storeOp:'store'}]})
      pass.setPipeline(pipeline)
      pass.setBindGroup(0,group)
      pass.draw(3)
      pass.end()
    },
  }
}
