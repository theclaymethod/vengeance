// Only one colour channel is used for lighting, weather and relief. Copy
// high resolution source images in strips, with no large canvas on the UI
// thread and just one decoded image at a time. Store row zero at the south.
async function unpack(id,blob){
  const source=await createImageBitmap(blob,{colorSpaceConversion:'none',premultiplyAlpha:'none'})
  try{
    const {width,height}=source
    const lines=Math.min(192,height)
    const canvas=new OffscreenCanvas(width,lines)
    const ctx=canvas.getContext('2d',{willReadFrequently:true,alpha:false})
    const pixels=new Uint8Array(width*height)
    for(let y=0;y<height;y+=lines){
      const n=Math.min(lines,height-y)
      ctx.drawImage(source,0,y,width,n,0,0,width,n)
      const raw=ctx.getImageData(0,0,width,n).data
      let i=0
      for(let dy=0;dy<n;dy++){
        const dst=(height-y-dy-1)*width
        for(let x=0;x<width;x++,i+=4)pixels[dst+x]=raw[i]
      }
    }
    postMessage({id,pixels,width,height},[pixels.buffer])
  } finally { source.close() }
}
let previous=Promise.resolve()
onmessage=({data:{id,blob}})=>{
  previous=previous.then(()=>unpack(id,blob)).catch(error=>{
    postMessage({id,error:error.message})
  })
}
