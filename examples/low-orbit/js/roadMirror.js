// Geometry reflection for the vehicles on the local tangent planes of the
// track. A compact rigid-pose palette draws each entire car in one call,
// including the mechanical instruments. No changes to the visible materials.
const vertexShader=`
attribute vec3 tint;
attribute vec4 finish;
attribute float joint;
attribute float visibility;
uniform mat4 pose[24];
uniform vec4 plane;
uniform vec3 pivot;
varying vec3 vNormal,vView,vTint,vOriginal;
varying vec4 vFinish;
varying float vOcc;
void main(){
  mat4 m=pose[int(joint+.5)];
  vec3 world=(m*vec4(position,1.)).xyz;
  vOriginal=world;
  vec3 n=plane.xyz;
  vec3 mirror=world-2.*n*dot(n,world-pivot);
  vNormal=normalize(mat3(m)*normal);
  vView=reflect(cameraPosition-mirror,n);
  vTint=tint;
  vFinish=finish;
  vOcc=visibility;
  gl_Position=projectionMatrix*viewMatrix*vec4(mirror,1.);
}
`;
const fragmentShader=`
uniform vec4 gauges,plane;
uniform vec3 paint,refill;
uniform vec3 moonDir,sunDir;
uniform float sunPower,detailLevel,shadowAmount;
uniform sampler2D shadowMap;
uniform mat4 shadowMatrix;
uniform vec4 stationEmitters[4];
uniform samplerCube envMap;
varying vec3 vNormal,vView,vTint,vOriginal;
varying vec4 vFinish;
varying float vOcc;
void main(){
  vec3 N=normalize(vNormal),V=normalize(vView);
  vec3 H=normalize(V+moonDir);
  float edge=pow(1.-clamp(dot(N,V),.0,1.),4.);
  float lit=1.;
  vec3 q=(shadowMatrix*vec4(vOriginal,1.)).xyz;
  if(shadowAmount>.0&&all(lessThan(abs(q-.5),vec3(.499)))){
    float v=texture2D(shadowMap,q.xy).r;
    float edge=1.-smoothstep(.455,.498,max(abs(q.x-.5),abs(q.y-.5)));
    lit=1.-shadowAmount*edge*step(v+.0004,q.z);
  }
  float ml=max(.0,dot(N,moonDir));
  float sl=max(.0,dot(N,sunDir));
  float through=max(.0,-dot(N,plane.xyz));
  vec3 key=vec3(.83,.89,1.)*ml*lit+vec3(1.,.75,.44)*sl*sunPower*1.63;
  key+=refill*(.059+through*.28)+vec3(.029,.036,.054);
  for(int j=0;j<4;j++){
    if(stationEmitters[j].w>.0){
      vec3 dx=stationEmitters[j].xyz-vOriginal;
      float d2=max(.001,dot(dx,dx));
      vec3 lamp=j==0||j==2?vec3(1.,.86,.65):vec3(.59,.77,1.);
      key+=lamp*max(0.,dot(dx*inversesqrt(d2),N))*(stationEmitters[j].w*47./(27.+d2));
    }
  }
  int job=int(vFinish.z+.5);
  vec3 albedo=job==3?vTint*paint*1.18:vTint;
  vec3 light=albedo*key;
  float gloss=max(.0,dot(N,H));
  float rough=vFinish.x;
  float spec=exp2((gloss-1.)*(64.+338.*(1.-rough)));
  light+=vec3(.80,.91,1.)*spec*(.15+.69*vFinish.y)*(1.-rough*.68)*lit;
  light+=edge*vec3(.043,.065,.094);
  if(job==4){
    vec3 visor=detailLevel>.1?textureCube(envMap,reflect(-V,N)).rgb:refill*.16;
    light=vec3(.068,.042,.009)+visor*vec3(1.,.72,.38);
  }else if(job==5){
    light+=albedo*vFinish.w;
  }else if(job==6||job==7){
    float activeLamp=job==6?clamp(6.*gauges.y-vFinish.w+1.,0.,1.):mod(floor(gauges.x/vFinish.w),2.);
    light=vec3(.006)+activeLamp*albedo*4.5;
  }
  light*=mix(.5,1.,vOcc);
  gl_FragColor=vec4(light,plane.w);
}
`;

// In reduced quality the gantry keeps its true silhouette, colours, lamps,
// and contact angles, using one light and a simpler finish.
const gantryLite=`
uniform vec3 moonDir,beacons;
varying vec3 world,axis;
varying vec4 paint;
varying vec2 unit,panel;
void main(){
  int kind=int(paint.a+.5);
  vec3 n=normalize(axis),v=normalize(cameraPosition-world);
  float sun=max(0.,dot(n,moonDir));
  float glint=exp2((dot(reflect(-v,n),moonDir)-1.)*52.);
  float grazing=pow(1.-clamp(dot(v,n),0.,1.),3.);
  vec3 col=paint.rgb*(.092+.54*sun+.17*max(0.,-n.y));
  col+=vec3(.75,.83,1.)*(glint*.49+grazing*.10);
  if(kind==2||kind==3)col+=paint.rgb*.41;
  if(kind==3){
    // Match the two by three cell packs facing the deck. Integrate thin
    // conductors over their pixel footprint in the reflection.
    vec2 pack=unit*max(vec2(3.,4.),floor(panel*vec2(1.48,1.05)+.5));
    vec2 stepSize=clamp(fwidth(pack),.001,1.);
    vec2 gap=abs(fract(pack+.5)-.5);
    vec2 band=clamp((vec2(.025,.034)-gap)/stepSize+.5,0.,1.);
    band*=min(vec2(1.),vec2(.05,.068)/stepSize);
    col*=.93-.74*max(band.x,band.y);
    col+=vec3(.36,.22,.077)*band.y;
  }
  if(kind==4)col=paint.rgb*2.;
  if(kind>=5&&kind<=7)col=vec3(.091,0.,0.)+vec3(2.,.013,.003)*beacons[kind-5];
  gl_FragColor=vec4(col,1.);
}
`;

function join(T,list,level){
  let vertices=0,indices=0;
  for(const part of list){
    const src=level[part.name];
    if(!src?.attributes?.finish||!src.index)return null;
    vertices+=src.attributes.position.count;
    indices+=src.index.count;
  }
  if(list.length>24)return null;
  const g=new T.BufferGeometry();
  const pos=new Float32Array(vertices*3), normals=new Float32Array(vertices*3);
  const tint=new Float32Array(vertices*3),finish=new Float32Array(vertices*4);
  const joint=new Uint8Array(vertices),ao=new Uint8Array(vertices);
  const ix=vertices<65536?new Uint16Array(indices):new Uint32Array(indices);
  let head=0,offset=0;
  for(let j=0;j<list.length;++j){
    const src=level[list[j].name],a=src.attributes;
    const n=a.position.count;
    pos.set(a.position.array,3*head);
    normals.set(a.normal.array,3*head);
    tint.set(a.color.array,3*head);
    finish.set(a.finish.array,4*head);
    joint.fill(j,head,head+n);
    if(a.rOcclusion)ao.set(a.rOcclusion.array,head);else ao.fill(255,head,head+n);
    const ia=src.index.array;
    for(let i=0;i<ia.length;++i)ix[offset++]=ia[i]+head;
    head+=n;
  }
  g.setAttribute('position',new T.BufferAttribute(pos,3));
  g.setAttribute('normal',new T.BufferAttribute(normals,3));
  g.setAttribute('tint',new T.BufferAttribute(tint,3));
  g.setAttribute('finish',new T.BufferAttribute(finish,4));
  g.setAttribute('joint',new T.BufferAttribute(joint,1));
  g.setAttribute('visibility',new T.BufferAttribute(ao,1,true));
  g.setIndex(new T.BufferAttribute(ix,1));
  return g;
}
const val=value=>({value});
export function makeMirrors({T,R,C,K,U,mods},uniforms,colourAt){
  const scene=new T.Scene(), saved=new T.Color();
  const items=[], point={};
  let rt=null,disabled=false,dock=null,bridge=null;
  const pivot=()=>new T.Vector3();
  function initialize(racer){
    const body=join(T,racer.rig[0].list,racer.levels[0]);
    if(!body){disabled=true;return}
    for(const source of racer.rig){
      const pose=Array.from({length:24},(_,i)=>source.list[i]?.matrixWorld||new T.Matrix4());
      const parameters={
        moonDir:U.keyDirection||U.moonDir,sunDir:U.sunDir,sunPower:U.sunPower,envMap:U.envMap,detailLevel:uniforms.detailLevel,
        shadowAmount:U.shadowAmount,shadowMap:U.shadowMap,shadowMatrix:U.shadowMatrix,stationEmitters:uniforms.stationEmitters,
        pose:val(pose),plane:val(new T.Vector4()),pivot:val(pivot()),
        gauges:val(source.coat.gauges||new T.Vector4()),paint:val(source.coat.jersey||new T.Color(1,1,1)),
        refill:val(new T.Color())
      };
      const mat=new T.ShaderMaterial({vertexShader,fragmentShader,uniforms:parameters,side:T.BackSide});
      const mesh=new T.Mesh(body,mat);
      mesh.matrixAutoUpdate=false;
      mesh.frustumCulled=false;
      scene.add(mesh);
      items.push({source,mesh,parameters});
    }
  }
  function gantry(station,final=false,queue,small){
    // A second eye below the tangent plane. Reverse culling, but retain
    // the original lighting, material parameters and beacon timing.
    const reflected=new T.Scene(),eye=new T.PerspectiveCamera();
    const reflect=new T.Matrix4(),pose={};
    const copy=station.root.clone(true),materials=new Map(),pieces=[];
    copy.visible=true;
    copy.traverse(o=>{
      if(!o.material)return;
      const src=o.material;
      if(!materials.has(src)){
        const mat=new T.ShaderMaterial({
          vertexShader:src.vertexShader,fragmentShader:src.fragmentShader,
          uniforms:src.uniforms,defines:{...src.defines,MIRROR_GANTRY:1},side:T.BackSide
        });
        const lite=final?mat:new T.ShaderMaterial({
          vertexShader:src.vertexShader,fragmentShader:gantryLite,
          uniforms:src.uniforms,side:T.BackSide
        });
        materials.set(src,[mat,lite]);
      }
      pieces.push([o,...materials.get(src)]);
      o.castShadow=false;
    });
    eye.matrixAutoUpdate=eye.matrixWorldAutoUpdate=false;
    reflected.add(copy);
    if(queue){
      for(const [o,mat,lite] of pieces)o.material=small?lite:mat;
      queue(reflected);
    }
    return function draw(st){
      for(const [o,mat,lite] of pieces)o.material=st.initial==='lowest'||st.initial==='low'?lite:mat;
      const p=K.at(st.s,st.r.t,pose),x=p.ux,y=p.uy,z=p.uz;
      const w=2*(x*p.x+y*p.y+z*p.z);
      reflect.set(1-2*x*x,-2*x*y,-2*x*z,x*w,
                  -2*y*x,1-2*y*y,-2*y*z,y*w,
                  -2*z*x,-2*z*y,1-2*z*z,z*w,
                  0,0,0,1);
      eye.matrixWorld.multiplyMatrices(reflect,C.matrixWorld);
      eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
      eye.projectionMatrix.copy(C.projectionMatrix);
      eye.projectionMatrixInverse.copy(C.projectionMatrixInverse);
      R.render(reflected,eye);
    };
  }
  let warmed;
  capture.prepare=(queue,initial,layers=mods)=>{
    const small=initial==='low'||initial==='lowest';
    if(layers.station&&!dock)dock=gantry(layers.station,false,queue,small);
    if(layers.stationFinish&&!bridge&&!warmed)warmed=gantry(layers.stationFinish,true,queue);
    if(!items.length&&!disabled&&layers.racer?.rig&&layers.racer?.levels){
      initialize(layers.racer);
      if(items.length)queue(scene);
    }
  };
  const mobileMirror=!new URLSearchParams(location.search).has('cinema')&&(innerWidth<=768||matchMedia('(pointer: coarse)').matches);
  return capture;
  function capture(st){
    const racer=mods?.racer;
    uniforms.planar.value=0;
    uniforms.dockMirror.value=0;
    if(mobileMirror)return;
    if(!items.length&&!disabled&&racer?.rig&&racer?.levels)initialize(racer);
    const station=mods?.station;
    const active=station?.root?.visible&&st.s<96;
    if(active&&!dock)dock=gantry(station);
    const timing=mods?.stationFinish;
    const nearFinish=(st.auto||st.q==='high')&&timing?.root?.visible&&st.s>K.FINISH-82&&st.s<K.FINISH+16;
    // The same gate exposure brings both programs and their instance
    // buffers to the GPU before the very first countdown.
    const preparing=timing?.root?.visible&&st.scene==='gate'&&active&&!bridge;
    if((nearFinish||preparing)&&!bridge)bridge=warmed||gantry(timing,true);
    if(!items.length&&!active&&!nearFinish)return;
    const full=st.q==='high',width=st.initial==='high'?1920:1280;
    if(!rt||rt.width!==width){
      rt?.dispose();
      rt=new T.WebGLRenderTarget(width,width*9/16,{type:st.initial==='high'&&R.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType});
      rt.texture.name='Glass reflected gantry and vehicles';
      uniforms.mirrorCars.value=rt.texture;
    }
    let count=0;
    for(let i=0;i<items.length;++i){
      const c=st.cars[i],{source,mesh,parameters:p}=items[i];
      const reach=full?32:st.q==='medium'?20:st.q==='low'?14:10;
      const upper=c?.flight==='drop'&&c.air<.38;
      const s=c?.s-(upper?K.PERIOD:0);
      const distance=Math.abs(uniforms.opticalS.value-s);
      mesh.visible=!!c&&!c.fall&&(upper||c.h<3.5)&&source.group.visible&&distance<reach;
      if(!mesh.visible)continue;
      count++;
      const lateral=upper?K.at(s,0,point).half:c.t;
      const t=K.at(s,lateral,point);
      source.group.updateWorldMatrix(true,true);
      p.pivot.value.set(t.x,t.y,t.z);
      const fade=Math.min(1,(reach-distance)*.23,upper?1.-c.air/.38:3.5-c.h);
      p.plane.value.set(t.ux,t.uy,t.uz,fade);
      colourAt(s,lateral,p.refill.value);
    }
    if(!count&&!active&&!nearFinish)return;
    const target=R.getRenderTarget(),face=R.getActiveCubeFace(),mip=R.getActiveMipmapLevel();
    const alpha=R.getClearAlpha(),auto=R.autoClear;
    R.getClearColor(saved);
    try{
      R.setRenderTarget(rt);
      R.autoClear=false;
      if(preparing)bridge(st);
      R.setClearColor(0,0); R.clear(true,true,false);
      if(active){
        dock(st);
        uniforms.dockMirror.value=Math.min(1,(96-st.s)/13);
      }
      if(nearFinish){
        bridge(st);
        uniforms.dockMirror.value=Math.min(1,(st.s-K.FINISH+82)/21,(K.FINISH+16-st.s)/8);
      }
      if(count)R.render(scene,C);
      uniforms.planar.value=1;
    }finally{
      R.setRenderTarget(target,face,mip);
      R.setClearColor(saved,alpha);
      R.autoClear=auto;
    }
  };
}

