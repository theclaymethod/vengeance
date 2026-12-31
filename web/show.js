import {loadVengeance} from './vengeance.js'
import {sheet} from './sheet.js'
const status=document.querySelector('output')
const select=document.querySelector('select')
const opt=new URLSearchParams(location.search)
const names=opt.getAll('name').length?opt.getAll('name'):['light','sim','material']
const N=1920*1080
const titles={light:'Indirect light',sim:'Vortex wake',material:'Travertine'}
const rows=[]
const fail=e=>{status.textContent=window.failure=String(e);console.error(e)}
const fetchOk=async url=>{const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error(`Missing ${url} (HTTP ${r.status}). Run vengeance bake / verify first.`);return r}
window.addEventListener('error',e=>fail(e.message))
window.addEventListener('unhandledrejection',e=>fail(e.reason))

async function run(){
  const adapter=await navigator.gpu?.requestAdapter({powerPreference:'high-performance'})
  if(!adapter) throw Error('WebGPU required')
  if(names.length===1 && names[0]==='struct'){
    const d=await adapter.requestDevice()
    d.onuncapturederror=e=>fail(e.error.message)
    const [field,points,reference,cert]=await Promise.all([
      loadVengeance('/dist/struct/vengeance.json',d),
      fetchOk('/.scratch/struct.points').then(r=>r.arrayBuffer()),
      fetchOk('/.scratch/struct.rgba').then(r=>r.arrayBuffer()),
      fetchOk('/dist/struct/certificate.json').then(r=>r.json())
    ])
    try {
      if(field.decodedCRC!==cert.decoded_crc32)throw Error('Decoded weights differ')
      if(field.meta.exports.includes('tally')){
        const snippet=field.tally
        if(!field.code.startsWith(snippet))throw Error('Tally shader differs')
      }
      const values=await field.evaluate(new Float32Array(points))
      const native=new Float32Array(reference)
      if(native.length!==values.length || !values.every((x,i)=>Number.isFinite(x)&&Object.is(native[i],x)))
        throw Error('Metal and WebGPU point outputs differ')
      status.textContent=values.length+' identical Metal and WebGPU values'
      window.measurements=[{name:'struct',identical:true,components:values.length,parity_db:'Infinity',
        wasm_imports:0,chrome:navigator.userAgent,adapter:adapter.info.vendor+' '+adapter.info.architecture}]
    } finally { field.uniform.destroy() }
    return
  }
  if(!adapter.features.has('timestamp-query')) throw Error('WebGPU timestamp queries required')
  const d=await adapter.requestDevice({requiredFeatures:['timestamp-query']})
  d.lost.then(info=>fail('GPU lost '+info.message))
  d.onuncapturederror=e=>fail(e.error.message)
  const U=GPUBufferUsage
  const buf=(size,usage)=>d.createBuffer({size,usage})
  const output=buf(N*16,U.STORAGE|U.COPY_SRC|U.COPY_DST)
  const read=buf(N*16,U.COPY_DST|U.MAP_READ)
  const qs=d.createQuerySet({type:'timestamp',count:2})
  const timing=buf(256,U.QUERY_RESOLVE|U.COPY_SRC)
  const result=buf(16,U.COPY_DST|U.MAP_READ)
  let groups
  async function prepare(code,uniform,entryPoint="evaluate"){
    const module=d.createShaderModule({code})
    const diagnostics=await module.getCompilationInfo()
    for(const m of diagnostics.messages) if(m.type==='error') throw Error(m.lineNum+' '+m.message)
    const pipeline=await d.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}})
    const entries=[{binding:1,resource:{buffer:output}}]
    if(uniform) entries.push({binding:0,resource:{buffer:uniform}})
    const group=d.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries})
    return {pipeline,group,groups:entryPoint==='tiled'?groups:N/64,times:[],wall:[]}
  }
  async function dispatch(job,record,capture){
    const enc=d.createCommandEncoder()
    // An unwritten pixel must not inherit the previous dispatch.
    if(capture)enc.clearBuffer(output)
    const pass=enc.beginComputePass({timestampWrites:{querySet:qs,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}})
    pass.setPipeline(job.pipeline)
    pass.setBindGroup(0,job.group)
    pass.dispatchWorkgroups(job.groups)
    pass.end()
    enc.resolveQuerySet(qs,0,2,timing,0)
    enc.copyBufferToBuffer(timing,0,result,0,16)
    if(capture)enc.copyBufferToBuffer(output,0,read,0,N*16)
    const command=enc.finish()
    const start=performance.now()
    d.queue.submit([command])
    await d.queue.onSubmittedWorkDone()
    const wall=performance.now()-start
    await result.mapAsync(GPUMapMode.READ)
    const ts=new BigUint64Array(result.getMappedRange())
    const ms=Number(ts[1]-ts[0])/1e6
    result.unmap()
    if(record){
      if(!(ms>0))throw Error('Invalid GPU timestamp')
      job.times.push(ms)
      job.wall.push(wall)
    }
    if(!capture)return
    await read.mapAsync(GPUMapMode.READ)
    job.pixels=new Float32Array(read.getMappedRange().slice(0))
    read.unmap()
    for(let i=3;i<job.pixels.length;i+=4)if(job.pixels[i]!==1)throw Error('Incomplete GPU frame')
  }
  async function measure(jobs){
    for(let i=0;i<=5;i++){
      for(const job of i%2 ? jobs : [...jobs].reverse())await dispatch(job,i>0,false)
    }
    for(const job of jobs){
      job.ms=job.times.slice().sort((a,b)=>a-b)[2]
      await dispatch(job,false,true)
    }
  }

  // Check a moving row on a continuous light/time sweep independently of timing.
  async function sweep(bundle){
    const code=bundle.code+`
      @compute @workgroup_size(64) fn sweep(@builtin(global_invocation_id) id:vec3u) {
        let x=id.x%1920u;
        let t=f32(id.x/1920u)/149.0;
        let w=0.5+radians(mix(-59.0,-19.0,t))/2.6;
        pixels[id.x]=vec4f(neural(vec4f((f32(x)+0.5)/1920.0,0.63,0.43,w)),1.0);
      }`
    const job=await prepare(code,bundle.uniform,'sweep')
    job.groups=150*1920/64
    const enc=d.createCommandEncoder()
    enc.clearBuffer(output)
    const pass=enc.beginComputePass()
    pass.setPipeline(job.pipeline)
    pass.setBindGroup(0,job.group)
    pass.dispatchWorkgroups(job.groups)
    pass.end()
    enc.copyBufferToBuffer(output,0,read,0,150*1920*16)
    d.queue.submit([enc.finish()])
    await read.mapAsync(GPUMapMode.READ)
    const pixels=new Float32Array(read.getMappedRange())
    const seen=new Set()
    for(let y=0;y<150;y++){
      const row=pixels.subarray(y*1920*4,(y+1)*1920*4)
      let sum=0
      for(let i=0;i<row.length;i+=4){
        if(row[i+3]!==1)throw Error('Incomplete sweep')
        sum+=row[i]*0.2126+row[i+1]*0.7152+row[i+2]*0.0722
      }
      if(!Number.isFinite(sum)||sum===0||seen.has(sum))throw Error('Blank or repeated sweep')
      seen.add(sum)
    }
    read.unmap()
    return seen.size
  }

  // Sweep suspension and sun together on full frames outside calibration.
  // Pair like-for-like dispatches. Dense teacher is only the quality reference.
  async function motion(bundle,model,control,truth,views,name){
    const results=[]
    let previous,weakest
    for(const [i,view] of views.entries()){
      bundle.setView(...view)
      const native=new Float32Array(await fetchOk('/.scratch/'+name+'.view'+i+'.rgba').then(r=>r.arrayBuffer()))
      model.times=[];model.wall=[];control.times=[];control.wall=[]
      if(native.length!==N*4)throw Error('Missing native view '+i)
      await measure([model,control])
      await dispatch(truth,false,true)
      let loss=0,baseline=0,delta=0,matched=0
      for(let j=0;j<N*4;j++)if(j%4!==3){
        const value=model.pixels[j]
        if(!Object.is(value,native[j]))throw Error('Metal and WebGPU differ at view '+i+', component '+j+' ('+value+' vs '+native[j]+')')
        const error=value-truth.pixels[j]
        loss+=error*error
        matched+=(value-control.pixels[j])**2
        baseline+=(control.pixels[j]-truth.pixels[j])**2
        if(previous)delta+=(error-previous[j])**2
        native[j]=error
      }
      if(!Number.isFinite(loss+baseline+delta))throw Error('Non-finite motion frame')
      const db=sum=>sum===0?'Infinity':-10*Math.log10(sum/(3*N))
      if(names.length===1 && (!weakest || matched>weakest.loss)){
        weakest={loss:matched,view,db:db(matched),images:[display(control.pixels),display(model.pixels),display(control.pixels,model.pixels)]}
      }
      results.push({zw:view,identical:true,frame_psnr:db(loss),matched_psnr:db(matched),teacher_tiled_psnr:db(baseline),
        delta_rmse:previous?Math.sqrt(delta/(3*N)):null,matched_speedup:control.ms/model.ms,
        teacher_tiled_times:control.times,shader_times:model.times})
      previous=native
    }
    if(weakest)window.showWeakest=async()=>{
      const row=rows[0]
      select.hidden=true
      document.querySelector('#source').textContent='Equal-grid teacher'
      row.titleNode.textContent='Weakest moving view'
      row.details.textContent='z = '+weakest.view[0]+' · w = '+weakest.view[1]+' · '+bundle.meta.coarse_grid+' px grid · '+Number(weakest.db).toFixed(2)+' dB vs equal-grid teacher'
      row.canvases.forEach((canvas,j)=>paint(canvas,weakest.images[j]))
      await d.queue.onSubmittedWorkDone()
    }
    return results
  }

  // Only display conversion runs on the CPU. Preserve source floats for parity.
  function display(a,b){
    const rgba=new Uint8ClampedArray(N*4)
    for(let i=0;i<rgba.length;i+=4){
      if(b){
        const e=Math.min(1,10*Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2])))
        rgba[i]=11+244*Math.min(1,2.2*e)
        rgba[i+1]=15+226*e**1.55
        rgba[i+2]=28+88*Math.sin(3.14*e)
      }else for(let j=0;j<3;j++)rgba[i+j]=255*a[i+j]
      rgba[i+3]=255
    }
    return new ImageData(rgba,1920,1080)
  }
  // Present via a WebGPU swap chain, retaining the exact displayed pixels for export.
  const contexts=new WeakMap()
  function paint(c,img){
    let ctx=contexts.get(c)
    if(!ctx){
      ctx=c.getContext('webgpu')
      if(!ctx)throw Error('WebGPU required')
      ctx.configure({device:d,format:'rgba8unorm',usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT})
      contexts.set(c,ctx)
    }
    d.queue.writeTexture({texture:ctx.getCurrentTexture()},img.data,{bytesPerRow:1920*4},[1920,1080])
  }
  select.onchange=()=>{
    document.querySelector('#source').textContent=select.value
    for(const r of rows)paint(r.canvases[0],select.selectedIndex?r.analytic:r.images[0])
  }
  for(const name of names){
    status.textContent='Measuring '+name+' at 1920 × 1080…'
    const [bundle,teacher,cert,native,nativeFast]=await Promise.all([
      loadVengeance('/dist/'+name+'/vengeance.json',d),fetchOk('/.scratch/'+name+'.wgsl').then(r=>r.text()),
      fetchOk('/dist/'+name+'/certificate.json').then(r=>r.json()),
      fetchOk('/.scratch/'+name+'.rgba').then(r=>r.arrayBuffer()).then(b=>new Float32Array(b)),
      fetchOk('/.scratch/'+name+'.fast.rgba').then(r=>r.arrayBuffer()).then(b=>new Float32Array(b))
    ])
    if(nativeFast.length!==N*4||native.length!==N*4||cert.packed_bytes!==bundle.bytes||cert.decoded_crc32!==bundle.decodedCRC||bundle.meta.target!==name)throw Error('Mismatched native capture')
    const routed=Boolean(bundle.meta.exact_mask)
    const executable=bundle.code.replace(/\/\/[^\n]*/g,'')
    if(routed!==/\bteacher\s*\(/.test(executable))throw Error('Teacher routing differs from the manifest')
    if(bundle.meta.exports?.includes('tally')){
      const code=bundle.tally
      const module=d.createShaderModule({code:code+`
        @group(0) @binding(1) var volume:texture_storage_3d<rgba16float,write>;
        @compute @workgroup_size(4,4,4) fn bake(@builtin(global_invocation_id) id:vec3u){
          let p=(vec3f(id)+0.5)/32.0-1.0;
          textureStore(volume,id,vec4f(eval_neural_particle_light(p,4.8,vec3f(-.76,.78,-.46)),0,0,1));
        }`})
      await d.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'bake'}})
    }
    groups=bundle.groups
    if (!routed && /\b(hit|sphere|bounce|originalTeacher)\b/.test(executable)) throw Error('Ray path leaked into runtime')
    const kernel=bundle.code.slice(bundle.code.indexOf('@group(0) @binding(1)'),bundle.code.indexOf('var<workgroup>'))
    const raw=teacher.includes('// --- teacher ---')?teacher:'fn base(p:vec4f)->vec3f{return vec3f(0.5);}'+'\n'+teacher
    const view='W['+(bundle.bytes/4)+'].xy'
    const viewBinding=cert.views?'@group(0) @binding(0) var<uniform> W:array<vec4f,'+(bundle.bytes/4+1)+'>;':''
    const controlCode=raw+viewBinding+'\n'+bundle.code.slice(bundle.code.indexOf('@group(0) @binding(1)')).replaceAll('neural(', 'teacher(')
    const denseCode=raw+'\n'+kernel.replace('neural(p)','teacher(p)')
    const [control,reference,dense,model,base]=await Promise.all([
      prepare(controlCode,cert.views?bundle.uniform:null,'tiled'),
      prepare(denseCode,null),
      prepare(bundle.code,bundle.uniform),
      prepare(bundle.code,bundle.uniform,'tiled'),
      prepare(raw+'\n'+kernel.replace('neural(p)','base(p)'),null)
    ])
    await measure([reference,model,control,dense])
    await dispatch(base,false,true)
    const distinct=await sweep(bundle)
    let controlLoss=0,denseMSE=0,denseLoss=0,mse=0,loss=0,maximum=0,hot=0
    for(let i=0;i<N*4;i++)if(i%4!==3){
      if(!Object.is(native[i],dense.pixels[i]) || !Object.is(nativeFast[i],model.pixels[i]))
        throw Error('Metal and WebGPU differ at component '+i+' dense '+native[i]+' vs '+dense.pixels[i]+', tiled '+nativeFast[i]+' vs '+model.pixels[i])
      const diff=Math.abs(reference.pixels[i]-model.pixels[i])
      if(diff>maximum){maximum=diff;hot=Math.floor(i/4)}
      controlLoss+=(reference.pixels[i]-control.pixels[i])**2
      denseMSE+=(native[i]-dense.pixels[i])**2
      denseLoss+=(reference.pixels[i]-dense.pixels[i])**2
      mse+=(nativeFast[i]-model.pixels[i])**2
      loss+=diff**2
    }
    if(!Number.isFinite(mse+loss+denseMSE+denseLoss+controlLoss))throw Error('Non-finite pixels')
    const db=sum=>sum===0?"Infinity":-10*Math.log10(sum/(3*N))
    const parity=db(mse)
    const speed=reference.ms/model.ms
    const stats={name,wasm_imports:0,distinct_scanlines:distinct,dpr:devicePixelRatio,
      shader_wall_ms:model.wall,teacher_wall_ms:reference.wall,shader_p95_ms:Math.max(...model.times),
      teacher_p95_ms:Math.max(...reference.times),adapter:adapter.info.vendor+' '+adapter.info.architecture,chrome:navigator.userAgent,
      resolution:[1920,1080],runtime_bounce_rays:routed?null:0,exact_mask:bundle.meta.exact_mask,sample_pitch:bundle.meta.coarse_grid,teacher_tiled_ms:control.ms,teacher_tiled_times:control.times,teacher_tiled_psnr:db(controlLoss),
      matched_speedup:control.ms/model.ms,dense_ms:dense.ms,dense_times:dense.times,dense_parity_db:db(denseMSE),dense_psnr:db(denseLoss),dense_identical:denseMSE===0,parity_db:parity,identical:mse===0,frame_psnr:db(loss),frame_max:maximum,frame_peak:[hot%1920,Math.floor(hot/1920)],
      teacher_ms:reference.ms,shader_ms:model.ms,speedup:speed,teacher_fps:1000/reference.ms,shader_fps:1000/model.ms,
      teacher_times:reference.times,shader_times:model.times}
    if(cert.views){
      const dynamic=kernel.replace('neural(p)','teacher(p)').replace(',0.43,0.57);',','+view+');')
      const truth=await prepare(raw+viewBinding+'\n'+dynamic,bundle.uniform)
      stats.motion=await motion(bundle,{...model},{...control},truth,cert.views,name)
    }
    const root=document.createElement('section')
    const title=document.createElement('h2')
    title.textContent=titles[name]||name
    const details=document.createElement('p')
    details.textContent=bundle.bytes.toLocaleString()+' B · '+reference.ms.toFixed(2)+' → '+model.ms.toFixed(2)+' ms · '+speed.toFixed(1)+'× · '+(mse===0?'Metal pixels identical':'Metal parity '+parity.toFixed(1)+' dB')
    if(cert.views)details.textContent=stats.sample_pitch+' px grid · '+control.ms.toFixed(3)+' → '+model.ms.toFixed(3)+' ms · '+stats.matched_speedup.toFixed(2)+'× · '+cert.held_out.psnr.toFixed(2)+' dB held out · Metal pixels identical'
    const grid=document.createElement('div')
    grid.className='grid'
    root.append(title,details,grid)
    document.querySelector('main').append(root)
    const images=[display(reference.pixels),display(model.pixels),display(reference.pixels,model.pixels)]
    const canvases=images.map((img,i)=>{
      const c=document.createElement('canvas')
      c.width=1920;c.height=1080
      c.setAttribute('aria-label',name+' '+['reference','compiled','error'][i])
      grid.append(c);paint(c,img)
      return c
    })
    rows.push({name,title:title.textContent,titleNode:title,details,cert,stats,images,canvases,analytic:display(base.pixels)})
    bundle.uniform.destroy()
  }
  await d.queue.onSubmittedWorkDone()
  if(window.failure)return
  status.textContent='1920 × 1080 per panel · Median of five GPU passes · '+adapter.info.vendor+' '+adapter.info.architecture
  window.proof=(host,extras)=>sheet(rows,host,extras)
  window.measurements=rows.map(r=>r.stats)
}
run().catch(fail)
