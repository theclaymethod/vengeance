// The four meshes, body profiles and avenue probes come from Slop City.
import {bodies,envelope,shapeBody} from './bodies.js'
import {float32ToFloat16} from '../../web/f16-weights.js'
export async function slopCity(device,hasF16=false){
  async function asset(name){
    const response=await fetch('./metro/'+name)
    if(!response.ok)throw Error('Missing '+name+'. Run python3 examples/asphalt/prepare.py.')
    return response
  }
  const [pack,field,shader]=await Promise.all([
    asset('fleet.bin').then(r=>r.arrayBuffer()),asset('night.bin').then(r=>r.arrayBuffer()),
    asset('metro.wgsl').then(r=>r.text())])
  const {queue}=device
  const U=GPUBufferUsage
  function upload(data,usage){
    const buffer=device.createBuffer({size:data.byteLength,usage:usage|U.COPY_DST})
    queue.writeBuffer(buffer,0,data)
    return buffer
  }
  let offset=0
  const models=Array.from({length:4},()=>{
    const count=new Uint32Array(pack,offset,1)[0]
    const profile=new Float32Array(pack,offset+4,8)
    offset+=36
    const vertices=new Float32Array(pack,offset,count*7)
    offset+=count*28
    return {profile,count,vertices}
  })
  const size=[192,80,24],bytes=192*80*24*4
  if(offset!==pack.byteLength||field.byteLength!==bytes+560)throw Error('Invalid Slop City assets')
  const probes=device.createTexture({size,dimension:'3d',format:'rgba8unorm',
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST})
  queue.writeTexture({texture:probes},new Uint8Array(field,0,bytes),{bytesPerRow:768,rowsPerImage:80},size)
  const rawWeights=new Float32Array(field,bytes)
  const weightData=hasF16?Uint16Array.from(rawWeights,float32ToFloat16):rawWeights
  const weights=upload(weightData,U.STORAGE)
  const wrap=device.createSampler({addressModeU:'repeat',minFilter:'linear',magFilter:'linear'})
  const stream=new Float32Array(4*8),codes=new Uint32Array(stream.buffer)
  const proxies=new Float32Array(4*16),meta=new Uint32Array(proxies.buffer)
  const instances=upload(stream,U.VERTEX),vehicles=upload(proxies,U.STORAGE)
  // Four vehicles. Each sees the other three, with the shader's original 13 m cutoff.
  const neighbors=upload(new Uint32Array([1,2,3,0,2,3,0,1,3,0,1,2]),U.STORAGE)
  const route=-400
  const cameras=[1,-1].map(sign=>({buffer:upload(new Float32Array([0,.46*sign,route,0,0,0,1,sign]),U.UNIFORM)}))
  const url=new URLSearchParams(location.search)
  const picker=document.querySelector('#car')
  for(const {key,label} of bodies)picker.add(new Option(label,key))
  picker.value='aero'
  if([...picker.options].some(o=>o.value===url.get('car')))picker.value=url.get('car')
  const seed=/^\d+$/.test(url.get('seed'))?Number(url.get('seed'))>>>0:221
  const active=[]
  const profiles=new Float32Array(16),trim=new Float32Array(4)
  const lamps=new Float32Array(16)
  const capacity=Math.max(...models.map(m=>m.count))*40
  const meshes=Array.from({length:4},()=>device.createBuffer({size:capacity,usage:U.VERTEX|U.COPY_DST}))
  function select(){
    const modern=bodies.findIndex(({key})=>key===picker.value)
    for(let i=0;i<4;i++){
      const spec=modern<0?null:bodies[(modern+i)%bodies.length]
      trim[i]=spec?bodies.indexOf(spec)+1:0
      const id=[seed,3103,1275,1324][i]
      const dir=i%2?1:-1
      const model=shapeBody(models[spec?spec.source:(picker.selectedIndex+i)%4],spec,id)
      const {profile,vertices:v,width,half,wheel}=model
      active[i]={mesh:meshes[i],count:model.count}
      queue.writeBuffer(meshes[i],0,v)
      codes[8*i+7]=id
      stream[8*i+3]=dir>0?0:Math.PI
      proxies.set([dir,0,...model.proxy],16*i+2)
      meta.set([id,0,3*i,3*i+3],16*i+12)
      let x=0,y=0,z=0,n=0
      for(let j=0;j<v.length;j+=10){
        if(v[j]<=0||v[j+6]!== (dir>0?104:105))continue
        x+=v[j];y+=v[j+1];z+=dir*v[j+2];n++
      }
      if(!n)throw Error('Car mesh is missing its lamp material')
      lamps.set([x/n,y/n,z/n,wheel],i*4)
      const bounds=envelope(v,10)
      const end=dir>0?bounds.tail:bounds.nose
      profiles.set([.807*width,bounds.width,end,half],4*i)
    }
  }
  select()
  // The simulation, lights and render passes use one snapshot of each pose.
  function pose(values,time,steer){
    for(let i=0;i<4;i++){
      const rear=i%2===1,dir=rear?1:-1
      const distance=time*(rear?4.65:5.2)
      const z=(rear?8.2:11.7)+dir*distance+Math.floor(i/2)*20
      values.set([rear?-1.87:1.39+steer,z-40*Math.floor((z+4)/40),dir,distance],12+i*4)
    }
    values.set(profiles,28)
    values.set(lamps,44)
    values.set(trim,80)
  }
  const eye=[0,.46,route]
  function update(values){
    if(eye[2]!==route+values[76]){
      eye[2]=route+values[76]
      const z=new Float32Array([eye[2]])
      for(const {buffer} of cameras)queue.writeBuffer(buffer,8,z)
    }
    for(let i=0;i<4;i++){
      stream[i*8]=proxies[i*16]=values[12+i*4]
      stream[i*8+2]=proxies[i*16+1]=route+values[13+i*4]
      stream[i*8+5]=(values[15+i*4]/(.344*lamps[4*i+3]))%(Math.PI*2)
    }
    queue.writeBuffer(instances,0,stream)
    queue.writeBuffer(vehicles,0,proxies)
  }
  function draw(pass,studio){
    pass.setVertexBuffer(0,instances)
    active.forEach(({mesh,count},i)=>{
      if(studio&&i)return
      pass.setVertexBuffer(1,mesh)
      pass.draw(count,1,0,i)
    })
  }
  return {shader,select,pose,update,draw,cameras,route,
    resources:[probes.createView(),{buffer:weights},wrap,{buffer:vehicles},{buffer:neighbors}]}
}
