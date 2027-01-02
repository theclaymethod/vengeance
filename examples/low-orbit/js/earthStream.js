// Reduced world chart first. Upload R8 subregions only into an unbound,
// not-yet-visible map. Based on the strip queue in the starter tex.js.
const turn=()=>new Promise(resolve=>requestAnimationFrame(resolve))
async function upload(T,R,texture,log){
  const gl=R.getContext(),st=R.state,target=gl.TEXTURE_2D
  const {width,height,data}=texture.image
  const task=(type,work)=>{
    const start=performance.now()
    work()
    if(log)log.push([texture.name,type,performance.now()-start,start])
  }
  await turn()
  if(gl.isContextLost())throw Error('Context unavailable')
  if(!texture.isDataTexture||texture.format!==T.RedFormat||!data){
    task('image',()=>R.initTexture(texture))
    return
  }
  // Let Three allocate immutable storage so parameters, resource ownership,
  // context restore, memory reporting and disposal still follow its normal path.
  texture.source.dataReady=false
  try{task('storage',()=>R.initTexture(texture))}
  finally{texture.source.dataReady=true}
  const handle=R.properties.get(texture).__webglTexture
  if(!handle)throw Error('Texture unavailable')
  const rowCount=Math.max(1,Math.floor(768*1024/width))
  let top=0
  while(top<height){
    await turn()
    if(gl.isContextLost())throw Error('Context unavailable')
    task('rows',()=>{
      st.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false)
      st.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false)
      st.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE)
      st.pixelStorei(gl.UNPACK_ALIGNMENT,1)
      st.bindTexture(target,handle)
      const start=performance.now()
      do{
        const n=Math.min(rowCount,height-top)
        gl.texSubImage2D(target,0,0,top,width,n,gl.RED,gl.UNSIGNED_BYTE,data,top*width)
        top+=n
      }while(top<height&&performance.now()-start<.58)
      st.unbindTexture()
    })
  }
  await turn()
  task('mips',()=>{
    st.bindTexture(target,handle)
    gl.generateMipmap(target)
    st.unbindTexture()
  })
}
export function streamCharts(T,R,maps,uniforms,debug=false){
  const layers=[
    ['north',uniforms.north,1],['ground',uniforms.regional,3],
    ['apennines',uniforms.italia,0],['south',uniforms.south,2]
  ]
  const log=debug?[]:null,slots=[],missed=[]
  const gain=uniforms.chartGain.value
  let pending=null
  function update(){
    const now=performance.now()
    for(const entry of slots)if(!entry.done){
      const t=Math.min(1,Math.max(0,(now-entry.ready)/760))
      gain.setComponent(entry.index,t*t*(3-2*t))
      if(t===1)entry.done=true
    }
  }
  async function run(){
    try{
      // A late or missing detail tile can cost neither a race nor a restart.
      for(const [name,binding,index] of layers){
        let texture
        try{
          texture=(await maps.load(name)).value
          await upload(T,R,texture,log)
          binding.value=texture
          slots.push({index,ready:performance.now(),done:false})
        }catch(e){
          texture?.dispose()
          missed.push([name,String(e)])
        }
      }
    }finally{maps.close()}
    while(slots.some(entry=>!entry.done)){await turn();update()}
    return {missed,log}
  }
  return {log,missed,update,start:()=>pending??=run()}
}
