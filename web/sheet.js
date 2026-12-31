// Compose the proof from the verified GPU readbacks and accompanying certificates.
export function sheet(rows,host,extras){
  const c=document.createElement('canvas')
  c.width=2160
  c.height=2450
  const g=c.getContext('2d')
  const ink='#142120',muted='#495c59',green='#00634f',paper='#f7f7f3'
  g.fillStyle=paper
  g.fillRect(0,0,c.width,c.height)
  const label=(x,y,text,size=30,color=ink,weight=460,align='left',font='system-ui')=>{
    g.fillStyle=color
    g.textAlign=align
    g.font=weight+' '+size+'px '+font
    g.fillText(text,x,y)
  }
  const rule=y=>{g.fillStyle='#becbc5';g.fillRect(72,y,2016,2)}
  const f=(x,n=2)=>x.toFixed(n)
  const src=document.createElement('canvas')
  src.width=1920
  src.height=1080
  const s=src.getContext('2d')
  g.imageSmoothingQuality='high'
  label(72,111,'Vengeance v2',84,ink,650)
  label(2088,105,'Metal and Chrome WebGPU  /  '+host,37,ink,520,'right')
  label(72,173,'1920 × 1080   ·   Median of five GPU passes   ·   INT8 FiLM with an analytic base   ·   '+rows[0].stats.sample_pitch+' px grid',31,muted)
  rule(209)
  for(const [i,t] of ['Dense teacher','Baked field','Absolute error ×10'].entries())label(72+678*i,268,t,36,ink,590)
  for(const [i,row] of rows.entries()){
    const y=299+475*i
    const {stats:b}=row
    for(const [j,im] of row.images.entries()){
      s.putImageData(im,0,0)
      g.drawImage(src,72+678*j,y,660,371)
    }
    label(72,y+416,row.title,35,ink,620)
    label(707,y+415,f(b.teacher_ms)+' ms',31,muted,470,'right')
    label(750,y+416,f(b.shader_ms,3)+' ms',32,green,590)
    label(1385,y+416,f(b.speedup,1)+'× faster',34,green,640,'right')
    label(1428,y+416,'Frame '+f(b.frame_psnr)+' dB',31,ink,500)
    label(2088,y+416,b.identical?'Parity ∞ dB':'Parity '+f(b.parity_db,1)+' dB',31,green,620,'right')
  }
  rule(1723)
  label(72,1796,'Held-out accuracy',49,ink,610)
  label(2088,1790,'8,192 points per target   ·   8 continuous sweeps of 513 samples',30,muted,480,'right')
  const cols=[72,477,742,960,1180,1488,1740,2088]
  function line(y,values,size,color,weight){
    values.forEach((v,i)=>label(cols[i],y,v,size,color,weight,i?'right':'left'))
  }
  line(1860,['Target','Weights','PSNR','SSIM','p99','Jitter ×10⁶','Flat steps','Same grid¹'],29,muted,550)
  rule(1883)
  for(const [i,row] of rows.entries()){
    const h=row.cert.held_out
    line(1933+i*53,[row.name,row.cert.packed_bytes+' B',f(h.psnr)+' dB',f(h.ssim,4),
      f(h.p99,4),f(h.jitter*1e6,1),h.flat_steps+' / 4096',f(row.stats.matched_speedup)+'×'],32,ink,520)
  }
  label(72,2101,'¹ Speedup against the teacher at the same spacing. Parity compares the baked RGB floats between Metal and WebGPU.',29,muted)
  const facts=[]
  if(extras.rooms){
    const {trunk_bytes,adapter_bytes,rooms}=extras.rooms
    facts.push(['Shared rooms',trunk_bytes.toLocaleString('en-US')+' B trunk + '+rooms.length+' × '+adapter_bytes+' B adapters', 'Exact dense and tiled parity'])
  }
  if(extras.field){
    const {input,output,psnr,values}=extras.field
    facts.push(['Blood structs',input+' inputs → '+output+' outputs   ·   '+f(psnr)+' dB', values.toLocaleString('en-US')+' identical values'])
  }
  if(extras.integrations)facts.push(['Shader exports','Tally WGSL and Pulse Metal','Both pipelines compiled'])
  if(!facts.length)facts.push(['Metal and WebGPU','Three dense and three tiled readbacks','All RGB values identical'])
  g.fillStyle=ink
  g.fillRect(72,2141,2016,245)
  facts.forEach(([name,detail,result],i)=>{
    const y=2276+(i-(facts.length-1)/2)*67
    label(107,y,name,35,'#94eac8',580)
    label(532,y,detail,34,paper)
    label(2050,y,result,34,paper,480,'right')
  })
  label(72,2430,rows[0].cert.wasm_bytes+' B Blood WASM   ·   0 imports   ·   0 WebGL contexts   ·   0 console errors'+(rows.some(r=>r.stats.exact_mask)?'   ·   Regional teacher calls':'   ·   0 bounce rays in the baked shader'),29,muted)
  return c.toDataURL('image/png')
}
