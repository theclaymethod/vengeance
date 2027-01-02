import {loadShader, bindGroup} from '../../web/gpu.js'

const maxSteps = 6

export async function createTouchLayer(device, tide, isMobile = false, {f16Header = 'alias TideScalar=f32;\nalias TideVec4=vec4<f32>;\n', netWeights = null} = {}) {
  const size = isMobile ? [256,160] : [512,320]
  const hz = isMobile ? 60 : 120
  const module = await loadShader(device,'touch.wgsl',f16Header+tide.common)
  const pipeline = await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'step'}})
  const texture = () => device.createTexture({size,format:'rgba16float',
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING}).createView()
  const waves = [texture(),texture()], lights = [texture(),texture()]
  const steps = Array.from({length:maxSteps},()=>{
    const uniform = device.createBuffer({size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST})
    const groups = [0,1].map(i=>bindGroup(device,pipeline,[tide.lattice,tide.repeat,tide.bed,tide.sampler,
      uniform,waves[i],lights[i],waves[1-i],lights[1-i],netWeights]))
    return {uniform,groups}
  })
  const fingers = [0,1].map(()=>({stroke:null,x:0,z:0,depth:0,hold:0}))
  const data = new Float32Array(20)
  let layer=0, ticks=0, fraction=0, idleSteps=999

  // Call before tide.advance, which drops released contacts once it has seen them.
  function encode(encoder, dt, contacts) {
    let active=false
    for(let j=0;j<2;j++) {
      const c=contacts[j], f=fingers[j]
      if(c?.point || f.hold>0 || f.depth>0) active=true
      if(!c?.point || c.stroke===f.stroke) continue
      f.stroke=c.stroke
      ;[f.x,f.z]=c.start
      f.depth=0
      f.hold=5
      active=true
    }
    if(active) idleSteps=0
    else if(isMobile && idleSteps>90) return
    fraction+=Math.min(maxSteps,dt*hz)
    const count=Math.floor(fraction)
    if(!count) return
    fraction-=count
    if(!active) idleSteps+=count
    const pass=encoder.beginComputePass()
    pass.setPipeline(pipeline)
    for(let i=0;i<count;i++) {
      data.fill(0)
      for(let j=0;j<2;j++) {
        const c=contacts[j], f=fingers[j]
        const down=f.hold>0 || (c?.point && !c.released)
        const before=f.depth, x=f.x, z=f.z
        if(c?.point && c.stroke===f.stroke) {
          f.x+=(c.point[0]-f.x)/(count-i)
          f.z+=(c.point[1]-f.z)/(count-i)
        }
        f.depth=down ? Math.min(1,f.depth+.25) : Math.max(0,f.depth-.2)
        const speed=Math.hypot(f.x-x,f.z-z)*hz
        const excite=f.hold>0 ? 4.5 : down && speed>.02 ? Math.min(5,.9+speed*2.6) : 0
        if(f.hold>0) f.hold--
        data.set([x,z,f.x,f.z,before,f.depth,.035+.022*f.z,excite],8*j)
      }
      data[16]=1/hz
      data[17]=++ticks/hz
      const {uniform,groups}=steps[i]
      device.queue.writeBuffer(uniform,0,data)
      pass.setBindGroup(0,groups[layer])
      pass.dispatchWorkgroups(size[0]/8,size[1]/8)
      layer=1-layer
    }
    pass.end()
  }
  return {encode,waves,lights,get layer(){return layer}}
}
