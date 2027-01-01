// Distances in metres. Reference dimensions exclude mirrors. The last
// four values control tire radius, belt, crown rake and rear glass sweep.
export const bodies = [
  // key, label, source, length, width, height, wheelbase, front overhang, tire, belt, rake, sweep
  ['aero','Aero sedan',0,4.720,1.850,1.440,2.875,.868,.334,.955,.09,.09],
  ['cross','Aero crossover',0,4.790,1.920,1.624,2.890,.889,.356,1.045,-.04,-.16],
  ['executive','Executive',1,5.304,1.920,1.504,3.216,.950,.352,.992,-.14,-.042],
  ['utility','Utility',3,4.653,1.902,1.667,2.730,.942,.369,1.11,.055,-.165],
  ['sport','Sport SUV',3,4.717,1.900,1.644,2.825,.915,.365,1.063,-.135,.43],
].map(([key,label,source,length,width,height,base,overhang,tire,belt,rake,sweep])=>
  ({key,label,source,length,width,height,base,overhang,tire,belt,rake,sweep}))

// Measure the actual packed envelope, including bumper trim and excluding
// the mirror assemblies. Keep the source coordinates for material cutouts.
export function envelope(v,stride=7){
  let width=0,height=0,nose=0,tail=0
  for(let j=0;j<v.length;j+=stride){
    const x=Math.abs(v[j]),y=v[j+1],z=v[j+2],m=v[j+6]
    if(m===100)width=Math.max(width,x)
    height=Math.max(height,y)
    nose=Math.max(nose,z)
    tail=Math.max(tail,-z)
  }
  return {width,height,nose,tail}
}

export function shapeBody(model,spec,seed){
  const {vertices:v,profile:p,count}=model
  const out=new Float32Array(count*10)
  const vary=k=>{const t=Math.fround((seed&65535)*Math.fround(k));return t-Math.floor(t)-.5}
  const a=vary(.618034),b=vary(.414214),d=vary(.732051),r=vary(.236068)
  const src=envelope(v)
  const wheel=spec?spec.tire/.344:1
  const half=spec?spec.base/2:1.43
  const width=spec?spec.width/(2*src.width):1+a*.092
  // Seed changes the tumblehome and the crown's fore/aft placement
  // without moving the hard points or changing the overall height.
  const belt=spec?spec.belt+.036*b:p[3]
  const rake=spec?spec.rake+.095*r:0
  const front=spec?half+spec.overhang:0
  const rear=spec?spec.length-front:0
  // Preserve a circular 0.40 m zone either side of each axle. Stretch
  // the floor between the arches and the two bumpers independently.
  function longitudinal(z){
    const t=Math.abs(z)
    const scale=t<1.03?(half-.4*wheel)/1.03:t<=1.83?wheel:
      ((z>0?front:rear)-half-.4*wheel)/((z>0?src.nose:src.tail)-1.83)
    return [Math.sign(z)*(t<1.03?t*scale:half+(Math.min(t,1.83)-1.43)*wheel+Math.max(0,t-1.83)*scale),scale]
  }
  // Ease the rear glass toward the crown while keeping the deck and
  // front windscreen anchored. Include the gradient in the normal warp.
  const rearWeight=z=>Math.max(0,Math.min(1,(-z-.35)/1.45))
  const sweep=z=>{
    const t=rearWeight(z)
    return spec.sweep*t*t*(3-2*t)
  }
  for(let j=0,k=0;j<v.length;j+=7,k+=10){
    const x=v[j],y=v[j+1],z=v[j+2],m=v[j+6]
    let sx=width,sy=1,sz=1,dx=0,dz=0,Y=y,Z=z
    if(spec){
      const along=longitudinal(z)
      Z=along[0];sz=along[1]
      const roof=Math.max(0,y-p[3])
      if(y<=.74){sy=wheel;Y=y*wheel}
      else if(y<p[3]){
        sy=(belt-.74*wheel)/(p[3]-.74)
        Y=.74*wheel+(y-.74)*sy
      }else{
        sy=(spec.height-belt)/(src.height-p[3])
        Y=belt+roof*sy
        dx=x*.055*a/(src.height-p[3])
        sx+=.055*a*roof/(src.height-p[3])
        dz=(rake+sweep(z))/(src.height-p[3])
        const t=rearWeight(z)
        sz-=roof/(src.height-p[3])*spec.sweep*6*t*(1-t)/1.45
        Z+=roof*dz
      }
    }else{
      const roof=Math.max(0,y-.97)
      sx-=roof*r*.16
      if(y>=.97){sy+=b*.32;dx=-x*r*.16;dz=r*.66}
      Y+=roof*(sy-1)
      if(Math.abs(z)>=1.83)sz+=d*.55
      Z+=Math.sign(z)*Math.max(0,Math.abs(z)-1.83)*(sz-1)+roof*dz
    }
    const nx=v[j+3]/sx,nz=v[j+5]/sz
    out.set([x*sx,Y,Z,nx,(v[j+4]-nx*dx-nz*dz)/sy,nz,m,x,y,z],k)
  }
  const profile=spec?[p[0]*width,front,rear,belt,spec.height-.068,
    longitudinal(p[5])[0],longitudinal(p[6])[0]+rake+sweep(p[6]),longitudinal(p[7])[0]+rake]:p
  // The probe shader applies the legacy seed warp internally. Undo it
  // on fitted proxies so surrounding cars reflect the intended envelope.
  const proxy=Array.from(profile)
  if(spec){
    proxy[0]/=1+a*.092
    for(const i of [1,2])proxy[i]=1.83+(proxy[i]-1.83)/(1+d*.55)
    proxy[4]=.97+(proxy[4]-.97)/(1+b*.32)
    for(const i of [6,7])proxy[i]-=r*.66*(profile[4]-.97)
  }
  return {vertices:out,count,profile,proxy,half,width,wheel}
}
