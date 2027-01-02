// Metre-space surface and cross section. Keep s/t and the optical lane
// coordinate separate: the width of one prism changes at each fork.
// Use the same half-metre samples as the suspension. A 75 cm pitch misses
// the rolled surface by 13 mm on the return from inverted flight.
// The distant mesh has one tessellation step every 3 m, independent of
// the 2 m optical joints. K.panelPhase is linear over each of those steps.
const START=-78, STEP=.5, FAR_STEP=3, ROW_STEPS=FAR_STEP/STEP, CHUNK=84, STRIDE=16, H=.18;
const profile=[
  // lateral offset from the edge, height, section material
  [-.093,-.014,2],[-.092,.081,2],[-.078,.108,3],[-.055,.120,3],
  [-.006,.120,3],[.010,.099,3],[.010,.044,2],[.002,.015,2],
  [.002,-.010,1],[.002,-.163,1],[-.006,-.180,2],[-.067,-.180,2]
];
const EDGE_N=profile.length, ACROSS=8, ROW_N=ACROSS*2+EDGE_N*2;
// The distant silhouette still has an upper and lower skin, an edge
// light-guide and the shadowed section of the kerb under its top facet.
const SILHOUETTE=[0,3,5,7,10], FAR_N=6*(14+2*(SILHOUETTE.length-1));

function put(a,i,p,dx,h,nx,ny,nz,t,s,lane,w,kind,shift){
  a[i++]=p.x+dx*p.rx+h*p.ux;
  a[i++]=p.y+dx*p.ry+h*p.uy;
  a[i++]=p.z+dx*p.rz+h*p.uz;
  a[i++]=nx; a[i++]=ny; a[i++]=nz;
  a[i++]=p.rx; a[i++]=p.ry; a[i++]=p.rz;
  a[i++]=t; a[i++]=s; a[i++]=lane; a[i++]=w;
  a[i++]=h; a[i++]=kind; a[i++]=shift;
  return i;
}

function geometry(T,data,index){
  const g=new T.BufferGeometry(), src=new T.InterleavedBuffer(data,STRIDE);
  const attr=(key,n,start)=>g.setAttribute(key,new T.InterleavedBufferAttribute(src,n,start));
  attr('position',3,0); attr('normal',3,3); attr('aRight',3,6);
  attr('aRoad',4,9); attr('aEdge',3,13);
  g.setIndex(new T.BufferAttribute(index,1));
  g.computeBoundingSphere();
  return g;
}

function piece(T,K,s0,s1,b,nearMat,farMat,proxyMat){
  const divisions=Math.round((s1-s0)/STEP), p={}, n=divisions+1;
  const data=new Float32Array(n*ROW_N*STRIDE);
  const count=6*(14+2*(EDGE_N-1));
  const close=new Uint16Array(divisions*count), far=new Uint16Array(divisions/ROW_STEPS*FAR_N);
  const stride=ROW_STEPS*ROW_N;
  // Surface and shoulder use disjoint ranges of the same index buffer.
  // The cross section can compile in parallel with the polished faces.
  const faceCount=14*6,edgeCount=count-faceCount,split=divisions*faceCount;
  let i=0, k=0, f=0, e=split;
  function face(dest,at,l,r,step){
    dest[at++]=l;dest[at++]=r;dest[at++]=l+step;
    dest[at++]=r;dest[at++]=r+step;dest[at++]=l+step;
    return at;
  }
  for(let j=0;j<n;++j){
    const s=s0+STEP*j;
    const shift=K.panelPhase(s)*K.SEAM_STEP-s;
    const span=K.bands(s+(j===0?.0001:j===divisions?-.0001:0))[b] || K.bands((s0+s1)*.5)[b];
    const left=span[0], w=(span[1]-left)/7;
    for(let side=1;side>=-1;side-=2){
      for(let l=0;l<=7;++l){
        const t=left+w*l;
        K.at(s,t,p);
        i=put(data,i,p,0,side>0?0:-H,p.ux*side,p.uy*side,p.uz*side,t,s,l,w,0,shift);
      }
    }
    for(let side=-1;side<=1;side+=2){
      const l=side>0?7:0, t=left+w*l;
      K.at(s,t,p);
      for(let a=0;a<EDGE_N;++a){
        const e=profile[a], prev=profile[Math.max(0,a-1)], next=profile[Math.min(a+1,EDGE_N-1)];
        const x=side*(prev[1]-next[1]), y=next[0]-prev[0], z=1/Math.hypot(x,y);
        i=put(data,i,p,e[0]*side,e[1],(p.rx*x+p.ux*y)*z,(p.ry*x+p.uy*y)*z,(p.rz*x+p.uz*y)*z,t,s,l,w,e[2],shift);
      }
    }
    if(j===divisions)continue;
    let base=j*ROW_N;
    for(let l=0;l<7;++l){
      k=face(close,k,base+l,base+l+1,ROW_N);
      k=face(close,k,base+ACROSS+l+1,base+ACROSS+l,ROW_N);
      if(!(j%ROW_STEPS)){
        f=face(far,f,base+l,base+l+1,stride);
        f=face(far,f,base+ACROSS+l+1,base+ACROSS+l,stride);
      }
    }
    base+=ACROSS*2;
    for(let a=0;a<EDGE_N-1;++a){
      e=face(close,e,base+a+1,base+a,ROW_N);
      e=face(close,e,base+EDGE_N+a,base+EDGE_N+a+1,ROW_N);
    }
    if(!(j%ROW_STEPS))for(let j=1;j<SILHOUETTE.length;++j){
      const x=base+SILHOUETTE[j-1],y=base+SILHOUETTE[j];
      f=face(far,f,y,x,stride);
      f=face(far,f,EDGE_N+x,EDGE_N+y,stride);
    }
  }
  const skin=geometry(T,data,close);
  skin.addGroup(0,split,0);
  skin.addGroup(split,close.length-split,1);
  // A shared vertex buffer avoids a second set of GPU positions at distance.
  const strip=new T.BufferGeometry();
  for(const key in skin.attributes)strip.setAttribute(key,skin.attributes[key]);
  strip.setIndex(new T.BufferAttribute(far,1));
  strip.boundingSphere=skin.boundingSphere;
  const mesh=new T.Mesh(skin,nearMat), proxy=new T.Mesh(strip,proxyMat);
  proxy.userData.s0=s0;proxy.userData.s1=s1;
  mesh.matrixAutoUpdate=proxy.matrixAutoUpdate=false;
  const holes=[];
  for(const m of K.METEORS){
    if(m.s0>=s1||m.s1<=s0||m.i0===undefined)continue;
    const a=Math.max(0,Math.round((m.s0-s0)/STEP)), end=Math.min(divisions,Math.round((m.s1-s0)/STEP));
    holes.push({m,a,end,hidden:false});
  }
  let applied=-1;
  function damage(active,revision){
    if(!holes.length||revision===applied)return;
    applied=revision;
    let changed=false;
    for(const hole of holes){
      const {m,a,end}=hole;
      const hide=active.has(m);
      if(hole.hidden===hide)continue;
      hole.hidden=hide;
      changed=true;
      if(m.i0===0||m.i1===7){
        const right=m.i1===7;
        for(let j=a;j<end;++j)for(let n=0;n<EDGE_N-1;++n){
          const row=j*ROW_N+2*ACROSS+(right?EDGE_N:0)+n;
          const offset=split+j*edgeCount+n*12+(right?6:0);
          if(hide)close.fill(0,offset,offset+6);
          else face(close,offset,row+(right?0:1),row+(right?1:0),ROW_N);
        }
        for(let j=a;j<end;j+=ROW_STEPS)for(let n=1;n<SILHOUETTE.length;++n){
          const row=j*ROW_N+2*ACROSS+(right?EDGE_N:0);
          const x=row+SILHOUETTE[n-1],y=row+SILHOUETTE[n];
          const q=j/ROW_STEPS*FAR_N+14*6+(n-1)*12+(right?6:0);
          if(hide)far.fill(0,q,q+6);
          else face(far,q,right?x:y,right?y:x,stride);
        }
      }
      for(let j=a;j<end;j++)for(let l=m.i0;l<m.i1;++l){
        const led=j*ROW_N+l, offset=faceCount*j+l*12;
        if(hide)close.fill(0,offset,offset+12);
        else{
          face(close,offset,led,led+1,ROW_N);
          face(close,offset+6,led+ACROSS+1,led+ACROSS,ROW_N);
        }
        if(j%ROW_STEPS===0){
          const q=j/ROW_STEPS*FAR_N+l*12;
          if(hide)far.fill(0,q,q+12);
          else{
            face(far,q,led,led+1,stride);
            face(far,q+6,led+ACROSS+1,led+ACROSS,stride);
          }
        }
      }
    }
    if(changed)skin.index.needsUpdate=strip.index.needsUpdate=true;
  }
  function detail(cam,range){
    const sphere=skin.boundingSphere;
    const d=cam.distanceToSquared(sphere.center);
    const near=d<(sphere.radius+range)**2;
    mesh.geometry=near?skin:strip; mesh.material=near?nearMat:farMat;
    // The lower two turns can occupy much of the screen, entirely covered
    // by the upper one. The nearby helix reads its own underlay. Write it
    // first if the whole span falls within the 97 m optical cutoff.
    mesh.renderOrder=s0>=1000&&s1<=2230&&d<(97-sphere.radius)**2?Math.sqrt(d)-98:0;
    proxy.visible=d<(sphere.radius+245)**2;
  }
  return {mesh,proxy,damage,detail};
}

function cap(T,K,s,sign,mat,band){
  const data=new Float32Array(16*STRIDE), idx=new Uint16Array(42), p={};
  const w=(band[1]-band[0])/7;
  let i=0,q=0;
  for(let l=0;l<=7;l++){
    const t=band[0]+l*w;
    K.at(s,t,p);
    for(const h of [0,-H])i=put(data,i,p,0,h,sign*p.fx,sign*p.fy,sign*p.fz,t,s,l,w,1,K.panelPhase(s)*K.SEAM_STEP-s);
    if(l<7){
      const k=l*2;
      for(const j of sign>0?[0,2,1,1,2,3]:[1,2,0,3,2,1])idx[q++]=k+j;
    }
  }
  return new T.Mesh(geometry(T,data,idx),mat);
}

export async function makeSurface(T,K,root,cube,near,far,proxy){
  const end=K.FINISH+14;
  let a=START, batch=performance.now();
  const pieces=[];
  while(a<end){
    const n=K.bands(a+FAR_STEP*.5).length;
    let b=a+FAR_STEP;
    while(b<end&&b<a+CHUNK&&K.bands(b+FAR_STEP*.5).length===n)b+=FAR_STEP;
    for(let l=0;l<n;++l){
      const item=piece(T,K,a,b,l,near,far,proxy);
      pieces.push(item); root.add(item.mesh); cube.add(item.proxy);
    }
    a=b;
    if(performance.now()-batch>6){
      if(globalThis.scheduler?.yield)await scheduler.yield();
      else await new Promise(resolve=>setTimeout(resolve,0));
      batch=performance.now();
    }
  }
  for(const [s,sign] of [[START,-1],[K.GAP[0],1],[K.GAP[1],-1],[end,1]]){
    for(const band of K.bands(s-sign*.001))root.add(cap(T,K,s,sign,near[1],band));
  }
  let revision=0;
  return {
    setHoles(holes){
      revision++;
      for(const item of pieces)item.damage(holes,revision);
    },
    update(cam,q){
      const range=q==='lowest'?24:q==='low'?48:91;
      for(let i=0;i<pieces.length;i++)pieces[i].detail(cam,range);
    }
  };
}
