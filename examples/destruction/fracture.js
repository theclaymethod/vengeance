import {mech} from './mech.js'
// Intersect a box with each seed's Voronoi half spaces, keeping the cut faces.
const add=(a,b,s=1)=>a.map((v,i)=>v+b[i]*s)
const sub=(a,b)=>add(a,b,-1)
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0)
const unit=a=>a.map(v=>v/Math.hypot(...a))
const cross=(a,b)=>a.map((_,i)=>a[(i+1)%3]*b[(i+2)%3]-a[(i+2)%3]*b[(i+1)%3])
const axes=[[1,0,0],[0,1,0],[0,0,1]]
function box(){
  const faces=[]
  for(const [i,axis] of axes.entries())for(const sign of [-1,1]){
    const points=[]
    for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
      const p=[]
      p[i]=sign;p[(i+1)%3]=a;p[(i+2)%3]=b
      points.push([p[0]*1.02,5.0*(p[1]+1),p[2]*.82])
    }
    faces.push({points,n:axis.map(v=>v*sign),skin:1})
  }
  return faces
}
function clip(faces,p,n){
  const cut=[],keep=[]
  for(const face of faces){
    const points=[]
    let a=face.points.at(-1),da=dot(sub(a,p),n)
    for(const b of face.points){
      const db=dot(sub(b,p),n)
      if((da<0)!==(db<0)){
        const v=add(a,sub(b,a),da/(da-db))
        points.push(v)
        if(!cut.some(q=>dot(sub(q,v),sub(q,v))<1e-12))cut.push(v)
      }
      if(db<0)points.push(b)
      a=b;da=db
    }
    if(points.length>=3)keep.push({...face,points})
  }
  if(cut.length>=3){
    const c=cut.reduce((a,b)=>add(a,b,1/cut.length),[0,0,0])
    const x=unit(sub(cut[0],c)),y=cross(n,x)
    const angle=v=>Math.atan2(dot(sub(v,c),y),dot(sub(v,c),x))
    keep.push({points:cut.sort((a,b)=>angle(a)-angle(b)),n,skin:0})
  }
  return keep
}
export function fracture(){
  let state=898
  function random(){state=Math.imul(state,1664525)+1013904223|0;return (state>>>0)/4294967296}
  const seeds=[],vertices=[],bodies=[]
  for(let i=0;i<5;i++)for(let j=0;j<10;j++)for(let k=0;k<4;k++)
    seeds.push([(i+random()-2.5)*.408,(j+random())*1.0,(k+random()-2)*.41])
  for(const [id,s] of seeds.entries()){
    let faces=box()
    for(const other of seeds){
      const d=sub(other,s)
      if(other!==s&&dot(d,d)<4)faces=clip(faces,add(s,d,.5),unit(d))
    }
    const points=faces.flatMap(f=>f.points)
    const c=points.reduce((a,b)=>add(a,b,1/points.length),[0,0,0])
    const size=Math.max(...points.map(p=>Math.hypot(...sub(p,c))))
    const axis=unit([random()-.5,random()-.5,random()-.5])
    const hit=Math.abs(c[1]-5.1+.48*c[0])<.64+random()*.43
    const delay=.21+.16*c[0]+random()*.17
    bodies.push(...c,size*.55,...axis,random()*.84-.42,
      .09+.21*random(),-.09*random(),Math.sign(c[2])*(.06+.19*random()),hit?delay:-1)
    for(const {points,n,skin} of faces)if(skin)for(let i=2;i<points.length;i++)
      for(const p of [points[0],points[i-1],points[i]])vertices.push(...p,id,...n,skin)
  }
  const count=bodies.length/12
  function nearest(p){
    let best=Infinity,id=0
    for(let i=0;i<count;i++){
      const d=(p[0]-bodies[12*i])**2+(p[1]-bodies[12*i+1])**2+(p[2]-bodies[12*i+2])**2
      if(d<best){best=d;id=i}
    }
    return id
  }
  function block(c,d,skin,id=-1){
    for(let i=0;i<3;i++)for(const sign of [-1,1]){
      const n=axes[i].map(x=>x*sign)
      for(const [a,b] of [[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]]){
        const p=c.slice()
        for(const [j,k] of [sign,a,b].entries()){
          const l=(i+j)%3
          p[l]+=k*d[l]*.5
        }
        vertices.push(...p,id,...n,skin)
      }
    }
  }
  // Break the slab into strips. The elevator shaft holds on after the outer bays let go.
  function assembly(c,core=false){
    const [x,y,z]=c, distance=Math.abs(y-5.1+.48*x)
    const id=bodies.length/12
    const torn=distance<(core ? .42 : .78)+random()*.18
    const delay=.26+.18*x+distance*.28+random()*.12+(core ? .41 : 0)
    bodies.push(...c,core ? .26 : .16,...unit([random()-.5,random()-.5,1]),(random()-.63)*.74,
      .045+random()*(core?.05:.19),-.08*random(),(random()-.5)*.13+.23*z,torn?delay:-1)
    return id
  }
  function rod(a,b,id){
    const dir=unit(sub(b,a)),u=unit(cross(dir,[0,0,1])),v=cross(dir,u)
    for(const [axis,side] of [[u,v],[v,u]])for(const sign of [-1,1]){
      const n=axis.map(k=>sign*k)
      for(const [point,k] of [[a,-1],[a,1],[b,1],[a,-1],[b,1],[b,-1]]){
        vertices.push(...add(add(point,n,.005),side,.005*k),id,...n,10)
      }
    }
  }
  function steel(c,d,id,axis){
    const segments=Math.abs(c[1]-5.1+.48*c[0])<2 ? 7 : 1
    const size=d.slice()
    size[axis]/=segments
    for(let k=0;k<segments;k++){
      const center=c.slice()
      center[axis]+=(k+.5-segments/2)*size[axis]
      block(center,size,9,id)
    }
  }
  for(let j=0;j<50;j++){
    const y=j*.2
    const core=assembly([0,y+.1,0],true)
    for(const side of [-1,1]){
      block([side*.244,y+.1,0],[.032,.2,.44],8,core)
      block([0,y+.1,side*.21],[.46,.2,.024],8,core)
      block([0,y+.09,side*.226],[.14,.18,.012],9,core)
    }
    for(let i=-2;i<=2;i++)for(const side of [-1,1]){
      const x=i*.424,z=side*.43,id=assembly([x,y+.1,z])
      block([x,y+.015,z],[.424,.03,.86],2,id)
      block([x,y+.107,side*.47],[.014,.162,.48],11,id)
      if(i!==0)block([x+.106,y+.107,side*.42],[.212,.162,.013],11,id)
      const post=side*.735
      steel([x,y+.113,post],[.019,.174,.074],id,1)
      steel([x,y-.009,z],[.424,.018,.86],id,0)
      for(const k of [-1,1])steel([x,y+.113,post+.036*k],[.068,.174,.011],id,1)
      if(j>=17&&j<=33)for(let k=0;k<3;k++){
        const a=[x+.21,y+.015,side*(.23+.23*k)]
        const end=add(a,[.16+random()*.09,(random()-.5)*.18,side*.055])
        for(let m=0;m<6;m++)rod(add(a,sub(end,a),m/6),add(a,sub(end,a),(m+1)/6),id)
      }
    }
  }
  for(let j=0;j<10;j++)for(let i=-4;i<=4;i++)for(const side of [-1,1]){
    const c=[i*.26,j+.5,.87*side]
    const id=nearest(c)
    if(Math.abs(i)===4 && j>=3 && j<=6){
      // Continuous perimeter I-sections span five floors between splices.
      for(let k=0;k<16;k++){
        const y=j+(k+.5)/16
        block([c[0],y,c[2]],[.034,1/16,.11],18,id)
        for(const f of [-1,1])block([c[0],y,c[2]+f*.05],[.094,1/16,.016],18,id)
      }
    }else block(c,[i%4===0?.048:.012,1,.065],2,id)
  }
  for(const [y,w,h] of [[10.04,2.13,.09],[10.21,1.65,.27],[10.39,1.21,.09],[10.84,.035,.91]]){
    block([0,y,0],[w,h,w*.8],2,nearest([0,10,0]))
  }
  // Preserve the original skyline seed independently of interior detail.
  state=-80810142
  for(let i=0;i<100;i++){
    const x=(random()-.5)*45,z=-4-random()*19,h=1+random()*7
    block([x,h/2,z],[1+random()*2,h,1+random()],4)
    block([x,h+.16,z],[.75,.32,.65],4)
  }
  for(const s of [-1,1])for(let i=0;i<6;i++){
    const h=2+random()*4
    block([s*(5.8+random()*2),h/2,3-i*2.4],[2,h,2.25],4)
  }
  block([0,0,0],[120,120,120],7)
  block([0,-.1,0],[100,.2,100],5)
  mech(vertices)
  return {mesh:new Float32Array(vertices),bodies:new Float32Array(bodies),count:bodies.length/12}
}
