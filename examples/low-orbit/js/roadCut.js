// The fracture lip follows the support triangles shared with Jolt. The
// thin razor edges below it start under the tyre plane.
export async function buildCuts(T,K,root,U,C){
  if(!K.METEORS.length)return;
  let state=71823;
  const rand=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296);
  // A separate sequence keeps the large break outline stable when adding
  // the small pieces trapped along a joint.
  let seed=43511;
  const chip=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  // Write directly to the upload arrays. A perimeter estimate avoids a
  // second multi-megabyte allocation and copying at the end of startup.
  let length=0;
  for(const m of K.METEORS){
    for(const {a,b} of m.rim)length+=Math.hypot(b[0]-a[0],b[1]-a[1]);
  }
  const stream=perMetre=>({data:new Float32Array(33*Math.ceil(length*perMetre)),count:0,ranges:[]});
  const glass=stream(58),crazing=stream(81),p={};
  const bounds=[],view=new T.Frustum(),clip=new T.Matrix4();
  const normals=Array.from({length:16},()=>new T.Vector3());
  // Project the break axis onto each facet rather than the face onto
  // a fixed plane, which stretches wear into long stripes.
  const basisX=new T.Vector3(),basisY=new T.Vector3(),local=new T.Vector3(),faceNormal=new T.Vector3();
  function facetFrame(a,b,c){
    local.fromArray(a,4);
    basisX.fromArray(b,4).sub(local);
    basisY.fromArray(c,4).sub(local);
    faceNormal.crossVectors(basisX,basisY).normalize();
    if(Math.abs(faceNormal.x)<.9)basisX.set(1,0,0);
    else basisX.set(0,1,0);
    basisY.crossVectors(faceNormal,basisX).normalize();
    basisX.crossVectors(basisY,faceNormal);
  }
  let batch=performance.now();
  for(const m of K.METEORS){
    const startGlass=glass.count,startCrazing=crazing.count;
    K.at(m.s,m.t,p);
    normals[m.index].set(p.ux,p.uy,p.uz);
    bounds[m.index]=new T.Sphere(new T.Vector3(p.x,p.y,p.z),Math.hypot(m.s1-m.s0,m.t1-m.t0)*.63+1.4);
    async function side(s0,t0,s1,t1,ds,dt,caps){
      const length=Math.hypot(s1-s0,t1-t0),us=(s1-s0)/length,ut=(t1-t0)/length;
      // x follows the break, z projects into the missing panel and h is
      // height above the road. Top cracks project onto the unbroken panes.
      const clamp=x=>Math.max(0,Math.min(length,x));
      function point(x,z,h,u=0){
        x=clamp(x);
        const t=t0+x*ut+z*dt;
        K.at(s0+x*us+z*ds,t,p);
        const lane=(t-dt*.28+10.5)/3-.5;
        return [p.x+p.ux*h,p.y+p.uy*h,p.z+p.uz*h,lane,x,z,h,u];
      }
      function tri(a,b,c,kind=0,light=rand(),top=false){
        const buffer=kind?crazing:glass;
        let {data,count}=buffer;
        if(count+33>data.length){
          buffer.data=new Float32Array(data.length+Math.max(3300,data.length>>2));
          buffer.data.set(data);
          data=buffer.data;
        }
        if(!kind)facetFrame(a,b,c);
        for(const v of [a,b,c]){
          if(!kind)local.fromArray(v,4);
          data[count++]=v[0];data[count++]=v[1];data[count++]=v[2];
          data[count++]=v[3];data[count++]=light;
          data[count++]=m.index;data[count++]=kind;
          data[count++]=kind?v[4]:local.dot(basisX);
          data[count++]=top?0:v[5];data[count++]=v[6];
          data[count++]=kind?v[7]:local.dot(basisY);
        }
        buffer.count=count;
      }
      if(caps)for(const wedge of m.wedges){
        const tone=.17+.42*chip();
        const lane=Math.floor((wedge.a[1]+wedge.b[1]+wedge.c[1]+31.5)/9);
        function cap([s,t],h){
          K.at(s,t,p);
          return [p.x+p.ux*h,p.y+p.uy*h,p.z+p.uz*h,lane,t-m.t,s-m.s,h,0];
        }
        const {a,b,c}=wedge;
        tri(cap(a,0),cap(c,0),cap(b,0),0,tone,true);
        tri(cap(a,-.18),cap(b,-.18),cap(c,-.18),0,tone*.4,true);
      }
      function crack(x,z,angle,w,len,fork){
        const count=3+Math.floor(rand()*3);
        let a=point(x,z,.0019),w0=w;
        for(let i=0;i<count;++i){
          angle=Math.min(1.28,Math.max(-1.28,angle+rand()*.98-.49));
          const l=len*(.56+rand()*.88)/count;
          x+=Math.sin(angle)*l;z-=Math.cos(angle)*l;
          const s=s0+clamp(x)*us+z*ds,t=t0+clamp(x)*ut+z*dt;
          if(Math.abs(t)>10.5||s>m.s0&&s<m.s1&&t>m.t0&&t<m.t1&&!K.retained(m,s,t))return;
          const r=w*(count-i-.83)/count;
          const b=point(x,z,.0019),light=.3+.7*rand();
          const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
          // For a hairline store the centreline, its tangent and the signed
          // half-width. Subpixel coverage is integrated in screen space.
          const span=(v,width)=>[v[0],v[1],v[2],v[3],dx,dy,dz,width];
          const al=span(a,-w0),ar=span(a,w0),bl=span(b,-r),br=span(b,r);
          tri(al,ar,bl,1,light);tri(ar,br,bl,1,light);
          if(fork&&(i===1||i===2&&rand()<.21))crack(x,z,angle+(rand()>.5?.73:-.73),w*.59,len*.46,false);
          a=b;w0=r;
        }
      }
      function section(x,step,tip){
        const open=x>0&&x<length;
        const strength=.74+.19*Math.sin(x*4.31+t0)+.12*Math.cos(x*1.77+s0);
        const tooth=open?(tip ? .178+.068*rand() : .015+rand()**2*.088)*Math.min(1,strength):0;
        const recess=open&&!tip ? (.37+.62*rand())**2*.157 : 0;
        const skew=open?(rand()-.5)*Math.min(.077,step):0;
        const h=tip ? .119+.059*rand() : .037+.073*rand();
        return [
          point(x,0,-.0001),
          point(x+skew*.28,Math.min(.009,tooth*(.07+.41*rand())),-.010-.014*rand()),
          point(x+skew,tooth-recess*.39,-h),
          point(x-skew*.27,tooth*(.09+.78*rand())-recess,-h-(.18-h)*(.37+.59*rand())),
          point(x,-recess,-.18)
        ];
      }
      function splinters(x,end,a,b){
        // A smaller leaf shears at an angle to the large detached cone.
        // Its root is the edge joining two adjacent facets, below the rail.
        const width=end-x,at=x+(.13+.74*chip())*width;
        const reach=.063+.074*chip();
        const q=point(at,reach,-.071-.032*chip());
        const shade=.23+.77*chip();
        tri(a[1],b[1],q,0,shade);
        tri(a[1],q,a[2],0,shade*.56);
        tri(b[1],b[2],q,0,shade*.71);
        tri(b[2],a[2],q,0,shade*.37);
        // Tiny loose slivers trapped in the retaining groove. Millimetric
        // facets share the frost draw, respecting eyelets and tyre depth.
        const count=2+Math.floor(chip()*5);
        for(let i=0;i<count;i++){
          const u=at+(chip()-.5)*width;
          const z=-.013-chip()**2*.136;
          const h=.0014+chip()*.002;
          const span=.0048+chip()**2*.034;
          const skew=(chip()-.5)*span;
          const neck=.0018+.21*span;
          tri(point(u-skew,z+neck,.0012,.24),
              point(u+skew,z-neck,h,1),
              point(u+span,z-skew*.42,.0012,.06),3,chip());
        }
      }
      let x=0,prev=section(0,0,false),lastTip=-1;
      let ice=point(0,-.05,.0011);
      while(x<length-.0001){
        const end=Math.min(length,x+.043+rand()**1.24*.26);
        const tip=end-lastTip>.215&&rand()<.36;
        if(tip)lastTip=end;
        const next=section(end,end-x,tip);
        // Conchoidal failure: broad sheets alternate with a knife edge.
        // Vary the diagonal; a regular row of triangles reads like teeth.
        const leaf=tip&&end-x>.083&&end<length;
        for(let k=0;k<4;k++){
          const a=prev[k],b=next[k],c=prev[k+1],d=next[k+1];
          const diagonal=rand()<.5,first=rand(),second=rand();
          if(leaf&&k===1)continue; // Replaced by four adjoining facets below.
          if(diagonal){tri(a,b,c,0,first);tri(b,d,c,0,second)}
          else {tri(a,b,d,0,first);tri(a,d,c,0,second)}
        }
        const a=point(x,0,.0011,1),b=point(end,0,.0011,1);
        const c=point(end,-.021-rand()**2*(tip ? .41 : .206),.0011);
        tri(a,b,ice,2);tri(ice,b,c,2);
        if(tip||rand()<.34)crack(x,0,rand()*1.39-.695,.005+rand()**2*.013,.12+rand()**2*.81,true);
        if(leaf)splinters(x,end,prev,next);
        x=end;prev=next;ice=c;
      }
      if(performance.now()-batch>3){
        if(globalThis.scheduler?.yield)await scheduler.yield();
        else await new Promise(resolve=>setTimeout(resolve,0));
        batch=performance.now();
      }
    }
    for(const e of m.rim)await side(...e.a,...e.b,e.ds,e.dt,e===m.rim[0]);
    glass.ranges[m.index]=[startGlass/11,glass.count/11];
    crazing.ranges[m.index]=[startCrazing/11,crazing.count/11];
  }
  const times=new Float32Array(16).fill(-1);
  const uniforms={...U,impactAge:{value:times},breakNormal:{value:normals}};
  function layer(buffer,overlay){
    const {data,ranges}=buffer;
    const geometry=new T.BufferGeometry();
    const vertices=new T.InterleavedBuffer(data.subarray(0,buffer.count),11);
    geometry.boundingSphere=new T.Sphere();
    for(const sphere of bounds)geometry.boundingSphere.union(sphere);
    geometry.setAttribute('position',new T.InterleavedBufferAttribute(vertices,3,0));
    geometry.setAttribute('scar',new T.InterleavedBufferAttribute(vertices,4,3));
    geometry.setAttribute('profile',new T.InterleavedBufferAttribute(vertices,4,7));
    const mat=new T.ShaderMaterial({side:T.DoubleSide,uniforms,vertexShader,
      fragmentShader:overlay?frost:face,depthWrite:!overlay,transparent:overlay,
      polygonOffset:overlay,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
    mat.forceSinglePass=true;
    const mesh=new T.Mesh(geometry,mat);
    mesh.name=overlay?'Fracture frost':'Glass fracture edges';
    mesh.frustumCulled=false;
    mesh.renderOrder=overlay?2:0;
    root.add(mesh);
    return (lo,hi)=>{
      mesh.visible=lo<=hi;
      if(mesh.visible)geometry.setDrawRange(ranges[lo][0],ranges[hi][1]-ranges[lo][0]);
    };
  }
  const body=layer(glass,false),surface=layer(crazing,true);
  let first=true;
  return {update(active,strikes,s){
    // Compile on a degenerate section during warm-up. Range selection
    // keeps breaks on previous turns out of the live cost of a collision.
    let lo=first?0:16,hi=first?0:-1;
    first=false;
    times.fill(-1);
    if(active.size&&C)view.setFromProjectionMatrix(clip.multiplyMatrices(C.projectionMatrix,C.matrixWorldInverse));
    for(const m of active)if(s>m.s0-240&&s<m.s1+240&&(!C||view.intersectsSphere(bounds[m.index]))){
      times[m.index]=3;
      lo=Math.min(lo,m.index);hi=Math.max(hi,m.index);
    }
    if(strikes)for(const {m,age} of strikes)if(age>=0&&times[m.index]>=0)times[m.index]=age;
    body(lo,hi);surface(lo,hi);
  }};
}

const vertexShader=`
attribute vec4 scar,profile;
uniform float impactAge[16];
uniform vec2 screenSize;
uniform vec3 breakNormal[16];
flat varying vec3 above;
varying vec3 vP;
centroid varying vec4 vCut,vLocal;
centroid varying vec3 corner;
void main(){
  float age=impactAge[int(scar.z)];
  above=breakNormal[int(scar.z)];
  vCut=vec4(scar.xy,age,scar.w);
  vLocal=profile;
  int k=gl_VertexID%3;
  corner=k==0?vec3(1.,0.,0.):k==1?vec3(0.,1.,0.):vec3(0.,0.,1.);
  vP=position-cameraPosition;
  if(age<.0){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  vec4 clip=projectionMatrix*modelViewMatrix*vec4(position,1.);
  if(scar.w>.5&&scar.w<1.5&&clip.w>.01){
    vec3 t=mat3(viewMatrix)*profile.xyz;
    vec2 projected=t.xy*vec2(projectionMatrix[0][0],projectionMatrix[1][1])+t.z*clip.xy/clip.w;
    vec2 across=normalize(vec2(-projected.y,projected.x)*screenSize.yx+vec2(1.e-8));
    float width=min(3.5,abs(profile.w)*projectionMatrix[1][1]*.5*screenSize.y/clip.w);
    float reach=sign(profile.w)*(width+.65);
    clip.xy+=across*(2.*reach*clip.w)/screenSize;
    vLocal=vec4(position.xz,width*clip.w,reach*clip.w);
  }
  gl_Position=clip;
}
`;
const common=`
varying vec3 vP;
centroid varying vec4 vCut,vLocal;
centroid varying vec3 corner;
uniform vec3 bands[7],moonDir;
uniform sampler2D milled,wear;
uniform float detailLevel;
float sat(float x){return clamp(x,0.,1.);}
vec2 cell(vec2 id){
  vec3 p=fract(id.xyx*vec3(.1097,.1131,.1031));
  p+=dot(p,p.yzx+33.33);
  return fract((p.xx+p.yz)*p.zy);
}
// Distance to the nearest crazing line in a field of unequal splinters.
float network(vec2 st){
  vec2 tile=floor(st),f=fract(st);
  float a=8.,b=8.;
  for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++){
    vec2 k=vec2(i,j);
    vec2 p=k+.09+.82*cell(tile+k)-f;
    float r=dot(p,p);
    b=min(b,max(r,a));a=min(a,r);
  }
  float d=b-a,w=max(.0001,fwidth(d));
  return min(.056/w,sat((.028+.5*w-d)/w))*(1.-smoothstep(.22,.72,w));
}
`;
const face=common+`
flat varying vec3 above;
uniform vec4 strikeLight[2];
uniform samplerCube envMap;
uniform sampler2D behind;
uniform mat4 projectionMatrix;
void main(){
  vec3 dye=bands[int(clamp(vCut.x+.5,0.,6.))];
  vec3 N=normalize(cross(dFdx(vP),dFdy(vP)));
  vec2 mark=vLocal.xw;
  vec3 grain=texture2D(milled,mark*2.81).rgb;
  vec3 score=texture2D(wear,mark*.63).rgb;
  // A small family of curved fracture marks follows the shattered plane.
  // The fine returns disappear once there are fewer than two samples.
  float arc=length(vec2(fract(mark.x*3.47)-.5,mark.y*2.07-.26))*184.+grain.g*3.;
  float band=sin(arc)*(1.-smoothstep(.8,3.2,fwidth(arc)));
  band*=.28+.62*smoothstep(.21,.68,score.g+.23*grain.r);
  N=normalize(N+.13*(grain-.5)+.036*band*vec3(.8,.32,-.71));
  vec3 I=normalize(vP);
  float cosine=abs(dot(I,N));
  float fresnel=.052+.95*pow(1.-sat(cosine),5.);
  vec3 ray=reflect(I,N);
  float moon=max(.0,dot(ray,moonDir));
  vec3 sky=textureCube(envMap,ray).rgb;
  vec3 inward=refract(I,N,.668);
  // Meet either broad face of the 180 mm laminate. At grazing angles
  // the ray returns to the coloured core instead of leaving the glass.
  float height=sat(1.+vLocal.z/.18);
  float incidence=dot(above,inward);
  float thickness=.18*(incidence>.0?1.-height:height);
  float distanceInGlass=min(.49,thickness/max(.03,abs(incidence)));
  vec3 rebound=reflect(inward,above);
  float trapped=1.-smoothstep(.71,.76,abs(incidence));
  vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*(vP+inward*distanceInGlass),1.);
  vec3 ground=texture2D(behind,clamp(clip.xy/clip.w*.5+.5,.001,.999)).rgb;
  vec3 interior=textureCube(envMap,rebound).rgb;
  vec3 absorption=exp2((dye-1.)*(.46+4.3*distanceInGlass));
  float patchiness=sin(17.*mark.x+11.*mark.y)+.37*sin(42.*mark.x-7.*mark.y);
  float ice=smoothstep(.57,.99,.25*patchiness+.54*vCut.y+.66*grain.g);
  float cleft=1.-smoothstep(.018,.042,abs(vLocal.z+.109));
  float craze=detailLevel>.1?network(mat2(16.,-3.,3.,24.)*mark)*ice:0.;
  vec3 colour=absorption*mix(ground*.91,interior*1.47,trapped*.84)*(1.-.66*fresnel);
  colour+=trapped*absorption*smoothstep(.15,.89,vCut.y)*(.027+.073*height);
  colour+=dye*(.023+.137*height+.071*cleft)*(.24+vCut.y);
  float ridge=1.-smoothstep(.0,.019,abs(vLocal.z+.043));
  colour+=ridge*vec3(.13,.16,.21)*(.24+vCut.y);
  colour+=sky*(.24+.71*fresnel);
  vec3 spark=vec3(.74,.88,1.);
  colour+=spark*(pow(moon,57.)*.83+pow(moon,405.)*1.42);
  colour+=spark*(.024+.33*ice+.26*score.b+.47*craze)*(.17+.83*abs(dot(N,moonDir)));
  vec3 delta=max(fwidth(corner),vec3(.00001));
  vec3 sides=corner/delta;
  float returnEdge=1.-smoothstep(.0,.91,min(sides.x,min(sides.y,sides.z)));
  float thin=1.-smoothstep(.15,1.25,max(delta.x,max(delta.y,delta.z)));
  colour+=spark*returnEdge*thin*(.079+.47*vCut.y*vCut.y)*(.24+.54*ice+fresnel);
  colour*=1.+.084*band;
  float heat=exp2(-vCut.z*6.2);
  colour+=heat*(.26+dye*1.27)*(.024+vCut.y*vCut.y);
  // Use the same source as the fireball, not a uniformly lit perimeter.
  for(int i=0;i<2;i++)if(strikeLight[i].w>.01){
    vec3 d=strikeLight[i].xyz-cameraPosition-vP;
    float len2=dot(d,d);
    vec3 L=d*inversesqrt(max(.001,len2));
    float spot=exp2((dot(ray,L)-1.)*(9.+min(104.,len2*.7)));
    float internal=exp2((dot(inward,L)-1.)*27.);
    float glimmer=strikeLight[i].w/(48.+len2);
    float side=max(.0,dot(N,L));
    vec3 pulse=vec3(1.,.58,.28)*glimmer;
    colour+=pulse*(spot*(.41+fresnel)+.46*internal*absorption+
                   (.008+.031*ice+.047*returnEdge*thin)*side);
  }
  colour+=vec3(.03,.16,.31)*max(.0,vLocal.y)*(.6+2.*vCut.y);
  colour*=.38+.62*smoothstep(-.092,.025,vLocal.y);
  gl_FragColor=vec4(max(vec3(0.),colour),1.);
}
`;
const frost=common+`
void main(){
  vec3 dye=bands[int(clamp(vCut.x+.5,0.,6.))];
  float heat=exp2(-vCut.z*5.);
  // Thin fractures are often narrower than a pixel. Never extrapolate
  // an uncovered sample into a negative blend weight in the HDR pass.
  float u=clamp(vLocal.w,-1.,1.);
  vec2 mark=vLocal.xy;
  vec3 swarf=texture2D(milled,mark*2.41).rgb;
  vec3 grit=texture2D(wear,mark*.82).rgb;
  float ice=sat(.29+1.6*(swarf.g-.5)+.76*grit.b);
  vec3 colour=vec3(.58,.77,.93)+dye*(.39+.41*heat);
  float opacity;
  if(vCut.w<1.5){
    vec2 st=vLocal.zw*gl_FragCoord.w;
    float side=smoothstep(-.37,.25,st.y);
    float coverage=min(2.*st.x,sat(.5+st.x-abs(st.y)));
    colour*=.19+.67*side+.54*ice;
    float cleft=1.-smoothstep(.0,.87,abs(st.y));
    colour*=1.-.79*cleft*smoothstep(.36,1.91,st.x);
    opacity=(.53+.31*vCut.y)*coverage;
  }else if(vCut.w>2.5){
    float glint=smoothstep(.34,.84,u);
    float rim=1.-smoothstep(.0,.16,min(corner.x,min(corner.y,corner.z)));
    colour*=.15+.44*vCut.y+glint*(.31+1.17*vCut.y)+.31*rim;
    opacity=(.61+.25*vCut.y)*smoothstep(.12,.43,gl_FragCoord.w);
  }else{
    float patchiness=sin(19.*mark.x+13.*mark.y)+.48*cos(47.*mark.x);
    float shell=smoothstep(.21,.91,.31+.38*patchiness+.78*ice);
    float vein=network(mat2(17.,-5.,4.,23.)*mark);
    vein*=smoothstep(-.14,.72,patchiness+.82*ice);
    opacity=sat(u*(.055+.79*shell+.24*grit.b+.85*vein));
    colour*=.14+.65*ice+.42*grit.r+.81*vein;
  }
  gl_FragColor=vec4(max(vec3(0.),colour),sat(opacity));
}
`;

