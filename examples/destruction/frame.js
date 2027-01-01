// Equal floor masses, with shear springs and dashpots between diaphragms.
// SI units, stiffness and damping divided by floor mass. Bake once so a
// backwards seek has exactly the same plastic history as forward playback.
export function frameHistory(){
  const x=new Float64Array(51),v=x.slice(),plastic=x.slice(),force=x.slice()
  const history=new Float32Array(301*51*4)
  const dt=1/480, stiffness=40**2
  let failure=Infinity
  for(let step=0;step<=2400;step++){
    const time=step*dt
    const impact=Math.sin(Math.PI*Math.min(1,Math.max(0,(time-.74)/.74)))
    for(let j=1;j<=50;j++){
      const band=Math.exp(-(((j-25)/4)**2))
      const limit=.32-.285*Math.sqrt(Math.sqrt(band))
      const drift=x[j]-x[j-1]-plastic[j]
      const elastic=Math.max(-limit,Math.min(limit,drift))
      plastic[j]+=drift-elastic
      if(Math.abs(plastic[j])>.12)failure=Math.min(time,failure)
      const damage=Math.min(.92,Math.abs(plastic[j])/.55)
      const shear=(stiffness*elastic+36*(v[j]-v[j-1]))*(1-damage)
      force[j]=52*impact*band-shear-.38*v[j]
      force[j-1]+=shear
      if(step%8===0){
        const k=4*(step/8*51+j)
        history[k]=x[j]/15
        history[k+1]=Math.abs(elastic)/limit
        history[k+2]=damage
      }
    }
    for(let j=1;j<=50;j++){
      v[j]+=force[j]*dt
      x[j]+=v[j]*dt
    }
  }
  return {history,failure}
}
