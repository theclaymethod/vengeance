const sub=(a,b)=>a.map((v,i)=>v-b[i])
const add=(a,b,k=1)=>a.map((v,i)=>v+b[i]*k)
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const unit=a=>a.map(v=>v/Math.hypot(...a))

export function meshes(){
  const vertices=[],indices=[],ranges=[]
  const triangle=(points,normals)=>{
    const facing=dot(cross(sub(points[1],points[0]),sub(points[2],points[0])),add(add(normals[0],normals[1]),normals[2]))
    for(const i of facing<0?[0,2,1]:[0,1,2]){
      indices.push(vertices.length/6)
      vertices.push(...points[i],...normals[i])
    }
  }
  const range=build=>{
    const first=indices.length
    build()
    ranges.push([indices.length-first,0,first,0,0])
  }
  // Sweep a sphere of the given radius over a convex prism: flat faces stay
  // flat, while edges and corners carry continuous normals into the highlight.
  function prism(outline,half,radius){
    const n=outline.length,at=i=>(i+n)%n
    const corners=[-half,half].map(y=>outline.map(([x,z])=>[x,y,z]))
    const side=outline.map(([x,z],i)=>{
      const [u,w]=outline[at(i+1)]
      return unit([w-z,0,x-u])
    }).map((v,i)=>dot(v,[outline[i][0],0,outline[i][1]])<0?v.map(k=>-k):v)
    const cap=[[0,-1,0],[0,1,0]]
    const patch=(p,normals)=>triangle(p.map((v,i)=>add(v,normals[i],radius)),normals)
    const arc=(a,b)=>radius?[a,unit(add(a,b)),b]:[a,b]
    const strip=(p,q,a,b)=>{
      const turn=arc(a,b)
      for(let i=1;i<turn.length;i++){
        patch([p,q,p],[turn[i-1],turn[i-1],turn[i]])
        patch([q,q,p],[turn[i-1],turn[i],turn[i]])
      }
    }
    for(const level of [0,1])for(let i=1;i<n-1;i++){
      patch([0,i,i+1].map(j=>corners[level][j]),Array(3).fill(cap[level]))
    }
    for(let i=0;i<n;i++){
      const j=at(i+1),[bottom,top]=corners
      patch([bottom[i],bottom[j],top[i]],Array(3).fill(side[i]))
      patch([bottom[j],top[j],top[i]],Array(3).fill(side[i]))
      if(!radius)continue
      strip(bottom[i],top[i],side[at(i-1)],side[i])
      for(const level of [0,1]){
        strip(corners[level][i],corners[level][j],cap[level],side[i])
        const around=[cap[level],side[at(i-1)],side[i]]
        const middle=unit(add(add(around[0],around[1]),around[2]))
        for(let k=0;k<3;k++){
          const turn=arc(around[k],around[(k+1)%3])
          for(let m=1;m<turn.length;m++)patch(Array(3).fill(corners[level][i]),[middle,turn[m-1],turn[m]])
        }
      }
    }
  }
  function sphere(levels){
    const g=(1+Math.sqrt(5))/2
    const seeds=[-1,1].flatMap(a=>[-g,g].flatMap(b=>[[0,a,b],[a,b,0],[b,0,a]])).map(unit)
    const edge=1.06
    let faces=[]
    for(let a=0;a<12;a++)for(let b=a+1;b<12;b++)for(let c=b+1;c<12;c++){
      const f=[seeds[a],seeds[b],seeds[c]]
      if(f.every((p,i)=>Math.hypot(...sub(p,f[(i+1)%3]))<edge))faces.push(f)
    }
    for(let i=0;i<levels;i++)faces=faces.flatMap(([a,b,c])=>{
      const [d,e,f]=[[a,b],[b,c],[c,a]].map(([p,q])=>unit(add(p,q)))
      return [[a,d,f],[d,b,e],[f,e,c],[d,e,f]]
    })
    for(const f of faces)triangle(f,f)
  }
  const polygon=(n,r)=>Array.from({length:n},(_,i)=>{
    const a=2*Math.PI*(i+.5)/n
    return [r*Math.cos(a),r*Math.sin(a)]
  })
  range(()=>prism(polygon(4,.77),.545,.075))
  range(()=>prism(polygon(3,.9),.36,.06))
  range(()=>sphere(3))
  range(()=>prism(polygon(4,.87),.62,0))
  range(()=>prism(polygon(3,1),.42,0))
  range(()=>sphere(0))
  range(()=>sphere(1))
  for(const i of [3,4,6])ranges.push([...ranges[i]])
  return {vertices:new Float32Array(vertices),indices:new Uint16Array(indices),ranges}
}
