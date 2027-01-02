// Keep grayscale source images as R8 on the GPU. Source files can arrive
// out of order. The worker serializes the memory-intensive decode step.
export function charts(T,R){
  const loader=new T.TextureLoader()
  const anisotropy=Math.min(8,R.capabilities.getMaxAnisotropy())
  const pending=new Map()
  let worker,id=0
  function close(){
    worker?.terminate()
    worker=null
    for(const pair of pending.values())pair.reject(new Error('Image worker unavailable'))
    pending.clear()
  }
  const query=new URLSearchParams(location.search)
  if(!query.has('rgba')&&globalThis.Worker&&globalThis.createImageBitmap&&globalThis.OffscreenCanvas){
    try{
      worker=new Worker(new URL('./earthDecode.js',import.meta.url))
      worker.onmessage=({data})=>{
        const slot=pending.get(data.id)
        pending.delete(data.id)
        if(!slot)return
        if(data.error)slot.reject(new Error(data.error))
        else slot.resolve(data)
      }
      worker.onerror=e=>{e.preventDefault();close()}
    }catch{ close() }
  }
  async function decode(url){
    const response=await fetch(url)
    if(!response.ok)throw Error('Unavailable image')
    const blob=await response.blob()
    const {pixels,width,height}=await new Promise((resolve,reject)=>{
      pending.set(++id,{resolve,reject})
      worker.postMessage({id,blob})
    })
    const map=new T.DataTexture(pixels,width,height,T.RedFormat,T.UnsignedByteType)
    map.generateMipmaps=true
    map.minFilter=T.LinearMipmapLinearFilter
    map.magFilter=T.LinearFilter
    map.needsUpdate=true
    return map
  }
  async function load(name){
    const url=new URL('../assets/'+name+'.webp',import.meta.url).href
    let map
    if(worker){
      try{map=await decode(url)}catch{map=null}
    }
    if(!map)map=await loader.loadAsync(url)
    map.name=name;map.anisotropy=anisotropy
    return {value:map}
  }
  return {load,close}
}
