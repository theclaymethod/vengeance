import {atLine} from './timing.js'

const key='low-orbit.fastest'
export function result(r,save){
  const seconds=atLine(r)
  let best=0
  if(save){
    try{
      const previous=Number(localStorage.getItem(key))
      if(Number.isFinite(previous)&&previous>0)best=previous
    }catch{}
  }
  const record=best===0||seconds<best
  if(record){
    best=seconds
    if(save)try{localStorage.setItem(key,String(best))}catch{}
  }
  return {place:r.place,seconds,best,record}
}

// The emblem is engraved into the lower corner of a photo only. The
// game canvas and the film always remain free of cards and captions.
function sign(ctx){
  ctx.save()
  ctx.translate(ctx.canvas.width-46,ctx.canvas.height-42)
  ctx.textAlign='right'
  ctx.font='bold 25px Arial, sans-serif'
  ctx.letterSpacing='4px'
  ctx.lineJoin='round'
  ctx.strokeStyle='rgba(0,0,0,.55)'
  ctx.lineWidth=3
  ctx.strokeText('LOW ORBIT',0,0)
  ctx.fillStyle='#fffdf6'
  ctx.fillText('LOW ORBIT',0,0)
  ctx.translate(-ctx.measureText('LOW ORBIT').width-29,-9)
  ctx.rotate(-.51)
  ctx.beginPath()
  ctx.arc(0,0,13.5,0,Math.PI*2)
  ctx.moveTo(-21,0)
  ctx.lineTo(20,0)
  ctx.lineWidth=4
  ctx.stroke()
  ctx.lineWidth=2
  ctx.strokeStyle='#fffdf6'
  ctx.stroke()
  ctx.fillStyle='#ffac55'
  ctx.beginPath()
  ctx.arc(13.5,0,3.6,0,Math.PI*2)
  ctx.fill()
  ctx.restore()
}

export async function photo(G,download){
  if(G.st.mode!=='end')throw Error('Finish the race to save a photo.')
  const {P,R}=G,frame=R.domElement
  const w=frame.width,h=frame.height,scale=P.hdr.width/w
  const paper=document.createElement('canvas')
  paper.width=2560
  paper.height=1440
  const copy=paper.getContext('2d',{alpha:false})
  if(!copy)throw Error('Photo unavailable')
  // Repaint from the held pose. Restore the exact screen exposure in
  // this task, before the compositor gets another animation frame.
  try{
    P.size(paper.width,paper.height)
    G.draw(0)
    copy.drawImage(frame,0,0)
  }finally{
    P.size(w,h,scale)
    G.draw(0)
  }
  sign(copy)
  const blob=await new Promise(resolve=>paper.toBlob(resolve,'image/png'))
  if(!blob)throw Error('Photo unavailable')
  if(download){
    const link=document.createElement('a')
    link.href=URL.createObjectURL(blob)
    link.download='LOW ORBIT.png'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  return blob
}
