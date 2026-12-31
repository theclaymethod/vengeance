// Sample once per simulated pose, after all water substeps. Reuse the result
// for the street and mirror. Camera translation affects xyz, never wheel travel.
export function createShutter(){
  const previous=new Float32Array(16)
  const eye=new Float64Array(3)
  let last=NaN
  function reset(){last=NaN}

  function sample({time,angle,frameRate,poses,camera}){
    const motion=new Float32Array(16)
    if(!Number.isFinite(time)||poses.length!==16||camera.length!==3||
       !poses.every(Number.isFinite)||!camera.every(Number.isFinite)){
      reset()
      return motion
    }
    const dt=time-last
    const scale=angle/(360*frameRate*dt)
    // A quarter second without a pose is a discontinuity, not a velocity.
    if(dt>0&&dt<=.25&&angle>0&&angle<=360&&frameRate>0&&scale>0&&Number.isFinite(scale)){
      const dx=camera[0]-eye[0],dy=camera[1]-eye[1],dz=camera[2]-eye[2]
      for(let i=0;i<16;i+=4){
        const z=poses[i+1]-previous[i+1]
        // The avenue wraps every 40 m. Only discard the car crossing the seam.
        if(Math.abs(z)>=20||poses[i+2]!==previous[i+2])continue
        motion[i]=(poses[i]-previous[i]-dx)*scale
        motion[i+1]=-dy*scale
        motion[i+2]=(z-dz)*scale
        motion[i+3]=(poses[i+3]-previous[i+3])*scale
      }
    }
    // Even a closed shutter must keep history current when it reopens.
    previous.set(poses)
    eye.set(camera)
    last=time
    return motion
  }
  return {reset,sample}
}
