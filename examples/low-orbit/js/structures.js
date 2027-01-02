// Small construction kit for orbital trusses. One instanced draw per profile.
// All endpoints are in world metres. Align structural section Y along its span.
export function rigging(T){
  const cube=new T.BoxGeometry(1,1,1)
  const rod=new T.CylinderGeometry(.5,.5,1,9)
  const thin=new T.CylinderGeometry(.5,.5,1,5)
  const hub=new T.CylinderGeometry(.5,.5,1,20)
  const hardware=new T.CylinderGeometry(.5,.5,1,6)
  const profiles={cube,rod,thin,hub,hardware}
  const batches=new Map()
  const x=new T.Vector3(),y=new T.Vector3(),z=new T.Vector3(),c=new T.Vector3()
  const up=new T.Vector3(0,1,0),away=new T.Vector3(0,0,1)
  let seed=786277
  function random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  function push(shape,pigment,kind,info){
    let b=batches.get(shape)
    if(!b){b={matrices:[],colour:[],info:[]};batches.set(shape,b)}
    b.matrices.push(x.x,x.y,x.z,0,y.x,y.y,y.z,0,z.x,z.y,z.z,0,c.x,c.y,c.z,1)
    b.colour.push(pigment.r,pigment.g,pigment.b,kind)
    b.info.push(random(),info)
  }
  function beam(a,b,w,d,pigment,kind=0,info=0,shape='cube',reference=null){
    y.subVectors(b,a)
    if(y.lengthSq()<1e-8)return
    x.crossVectors(y,reference||(Math.abs(y.z)>.94*y.length()?up:away)).normalize()
    z.crossVectors(x,y).normalize().multiplyScalar(d)
    x.multiplyScalar(w)
    c.addVectors(a,b).multiplyScalar(.5)
    push(shape,pigment,kind,info)
  }
  function tube(a,b,d,pigment,kind=0,info=0,detail=d>.11?'rod':'thin'){
    beam(a,b,d,d,pigment,kind,info,detail)
  }
  function block(p,X,Y,Z,pigment,kind=0,info=0){
    c.copy(p);x.copy(X);y.copy(Y);z.copy(Z)
    push('cube',pigment,kind,info)
  }
  function finish(material,simplified=false){
    const root=new T.Group(),proxy=new T.Group()
    for(const [shape,b] of batches){
      const geo=profiles[shape]
      geo.setAttribute('coat',new T.InstancedBufferAttribute(new Float32Array(b.colour),4))
      geo.setAttribute('features',new T.InstancedBufferAttribute(new Float32Array(b.info),2))
      const mesh=new T.InstancedMesh(geo,material,b.colour.length/4)
      mesh.instanceMatrix.array.set(b.matrices)
      mesh.name='Section • '+shape
      mesh.frustumCulled=false
      mesh.castShadow=!simplified&&shape!=='thin'&&shape!=='hardware'
      root.add(mesh)
      if(shape==='cube'||shape==='rod'||shape==='hub')proxy.add(mesh.clone(false))
    }
    batches.clear()
    return {root,proxy}
  }
  return {block,beam,tube,finish,random}
}
