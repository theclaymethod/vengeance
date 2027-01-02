// One palette upload and one indexed draw per vehicle. LODs only change the
// index stream. All meshes, including the depth pass, share vertex storage.
import {elbowRig,vertexJoint,sections} from './racerElbow.js';
const parts=['frame','chest','helmet','controls','legs','upperL','foreL','upperR','foreR','front','front','rear','rear',
  'arm','arm','shaft','shaft'];
const near=new Set(['chest','helmet']);
const order=[2,1,5,7,6,8,11,12,0,9,10,3,4,13,14,15,16];
function tier(lod,name) {
  if(lod===5)return 2;
  if(lod===4)return near.has(name)?2:1;
  if(lod===3)return name==='controls'||name==='legs'?0:1;
  if(lod===2)return 1;
  if(lod===1&&near.has(name))return 1;
  return 0;
}
function geometry(T,levels){
  const arrays={},attributes={};
  const entries=Object.entries(levels[0].frame.attributes);
  let head=0;
  const rows=levels.map(set=>parts.map(name=>{
    const src=set[name],offset=head;
    head+=src.attributes.position.count;
    return {src,offset};
  }));
  for(const [key,attr] of entries){
    const array=arrays[key]=new attr.array.constructor(head*attr.itemSize);
    attributes[key]=new T.BufferAttribute(array,attr.itemSize,attr.normalized);
  }
  const joints=new Uint16Array(head);
  for(const level of rows)level.forEach(({src,offset},j)=>{
    const n=src.attributes.position.count;
    for(const [key,attr] of entries)arrays[key].set(src.attributes[key].array,offset*attr.itemSize);
    if(src.userData.elbow){
      const side=parts[j]==='upperL'?0:1;
      for(let k=0;k<n;k++)joints[offset+k]=256*parts.length+vertexJoint(src.attributes.position.getY(k),side);
    }else joints.fill(256*j,offset,offset+n);
  });
  attributes.rJoint=new T.BufferAttribute(joints,1);
  // Hiding one out-of-view hand should never cull the rest of the vehicle.
  const radius=new T.Sphere(new T.Vector3(0,.49,0),1.37);
  return Array.from({length:6},(_,lod)=>{
    const used=order.map(j=>rows[tier(lod,parts[j])][j]);
    const data=new Uint32Array(used.reduce((n,el)=>n+el.src.index.count,0));
    let i=0;
    for(const {src,offset} of used){
      const ix=src.index.array;
      for(let j=0;j<ix.length;j++)data[i++]=ix[j]+offset;
    }
    const g=new T.BufferGeometry();
    for(const [key,attr] of Object.entries(attributes))g.setAttribute(key,attr);
    g.setIndex(new T.BufferAttribute(data,1));g.boundingSphere=radius;
    return g;
  });
}
function bind(material,pose,depth=false) {
  const prev=material.onBeforeCompile.bind(material),key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+' packed chassis '+parts.length;
  material.onBeforeCompile=(shader,renderer)=>{
    prev(shader,renderer);
    shader.uniforms.rPose=pose;
    const prelude=`attribute float rJoint;
    uniform mat4 rPose[${parts.length+2*(sections+1)}];
    mat4 rTransform() {
      float j=rJoint*(1./256.);
      int k=int(j);
      mat4 m=rPose[k];
      float w=fract(j);
      if(w>0.)m+=w*(rPose[min(k+1,${parts.length+2*(sections+1)-1})]-m);
      return m;
    }
    `;
    shader.vertexShader=prelude+shader.vertexShader
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        ${depth?'mat4 rMatrix=rTransform();':''}
        transformed=(rMatrix*vec4(position,1.)).xyz;`);
    if(!depth)shader.vertexShader=shader.vertexShader
      .replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
        mat4 rMatrix=rTransform();
        objectNormal=mat3(rMatrix)*objectNormal;`);
  };
}
export function batchVehicles(T,levels,rig) {
  const geo=geometry(T,levels);
  for(const r of rig){
    const pose={value:r.list.map((node,j)=>{
      if(node.name!==parts[j])throw new Error('Chassis joint order changed');
      node.visible=false;
      return node.matrix;
    })};
    r.elbows=elbowRig(T,r.sleeves);
    pose.value.push(...r.elbows.matrices);
    const mesh=new T.Mesh(geo[r.id?0:4],r.coat.m);
    mesh.name='Articulated kart';
    const depth=mesh.customDepthMaterial=new T.MeshDepthMaterial();
    bind(mesh.material,pose);
    bind(depth,pose,true);
    mesh.castShadow=mesh.receiveShadow=true;
    r.group.add(mesh);
    r.batch=mesh;
  }
  return geo;
}

