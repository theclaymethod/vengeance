// Wheel marks are kept in track coordinates. A 384 m repeating window follows
// the player. A stamp stores its own time, so no full image pass is required
// to age old trails. Draw one connected strip segment per tyre (+ wrap).
// The widest inverted fork spans 27.5 m. Use a 30 m window to leave
// 1.25 m on either side and map a rear tread to almost five texels.
const SIZE=384,SPAN=30;
const VS=`
attribute vec4 effects;
varying vec4 tones;
varying float oval;
void main(){
  tones=effects;
  oval=position.z;
  gl_Position=vec4(position.x/15.,position.y/192.-1.,0.,1.);
}
`;
const FS=`
varying vec4 tones;
varying float oval;
uniform float stamp;
void main(){
  // The mark is a strip except for the first patch after a landing.
  // Work in fractions of the loaded width to keep the shoulders distinct.
  float d=length(vec2(tones.z/max(.031,tones.w),oval));
  if(d>=1.17)discard;
  float shoulder=exp2(-38.*(d-.67)*(d-.67));
  float intensity=(exp2(-6.7*d*d)+.10*shoulder)*tones.x;
  float skid=(1.-smoothstep(.68,1.17,d))*(.86+.14*shoulder)*tones.y;
#ifdef PACKED_TIME
  gl_FragColor=vec4(floor(stamp)/255.,fract(stamp),intensity,skid);
#else
  gl_FragColor=vec4(stamp,1.,intensity,skid);
#endif
}
`;
export function makeMemory(T,R,K,sampler,defines){
  const tex=new T.WebGLRenderTarget(640,4096,{
    type:defines.PACKED_TIME?T.UnsignedByteType:T.HalfFloatType,depthBuffer:false,stencilBuffer:false,
    wrapT:T.RepeatWrapping, minFilter:T.LinearFilter, magFilter:T.LinearFilter
  });
  tex.texture.name='Glass contact history';
  sampler.value=tex.texture;
  const scene=new T.Scene(), camera=new T.Camera(), stamp={value:0};
  const material=new T.ShaderMaterial({defines,uniforms:{stamp},vertexShader:VS,fragmentShader:FS,
    depthTest:false,depthWrite:false,blending:T.NoBlending,side:T.DoubleSide});
  const data=new Float32Array(48*4*7), faces=new Uint16Array(48*6);
  for(let i=0;i<48;++i)faces.set([4*i,4*i+1,4*i+2,4*i+2,4*i+1,4*i+3],6*i);
  const buffer=new T.InterleavedBuffer(data,7).setUsage(T.DynamicDrawUsage);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.InterleavedBufferAttribute(buffer,3,0));
  g.setAttribute('effects',new T.InterleavedBufferAttribute(buffer,4,3));
  g.setIndex(new T.BufferAttribute(faces,1));
  const mesh=new T.Mesh(g,material);
  mesh.frustumCulled=false; scene.add(mesh);
  const prior=new Float64Array(48), normal=new Float64Array(48),frame={};
  const pressure=new Float32Array(24*3),awaiting=new Uint8Array(6);
  let clear=true, count=0, previous=-100, first=true;
  const saved=new T.Color();
  function reset(){
    clear=true;prior.fill(Infinity);normal.fill(0);previous=-100;
    awaiting.fill(0);pressure.fill(0);
  }
  function rect(x0,y0,x1,y1,ax,ay,bx,by,base,glow,mark,width,landing){
    let i=count*28;
    for(let n=0;n<4;++n){
      const dist=n&1?-.19:.19;
      const first=!(n&2),join=first&&base>=0;
      data[i++]=first?x0+dist*ax:x1+dist*bx;
      data[i++]=first?y0+dist*ay:y1+dist*by;
      data[i++]=landing?(first?-1.17:1.17):0;
      data[i++]=join?pressure[base]:glow;
      data[i++]=join?pressure[base+1]:mark;
      data[i++]=dist;
      data[i++]=join?pressure[base+2]:width;
    }
    count++;
  }
  function update(time,dt,st){
    if(time<previous)reset();
    if(dt===0&&time===previous&&!clear)return;
    previous=time;
    count=0;
    for(let i=0;i<st.cars.length;++i){
      const c=st.cars[i], patch=c.patches;
      if(c.h>.06||c.air||c.fall>0||Math.abs(c.s-st.s)>138){
        awaiting[i]=c.air&&!c.fall&&Math.abs(c.s-st.s)<138?15:0;
        prior.fill(Infinity,i*8,i*8+8);normal.fill(0,i*8,i*8+8);continue;
      }
      if(c.recovery>0||c.land<.015)awaiting[i]=0;
      const sy=Math.sin(c.yaw||0),cy=Math.cos(c.yaw||0);
      const scale=K.at(c.s,c.t,frame).scale||1;
      const speed=Math.min(1,(Math.abs(c.v)||0)/13);
      const drift=Math.min(1,Math.abs(c.drift||0));
      for(let j=0;j<4;j++){
        const k=i*8+j*2;
        if(c.touchMask!==undefined&&!(c.touchMask&(1<<j))){
          prior[k]=Infinity; prior[k+1]=Infinity;
          normal[k]=normal[k+1]=0;
          continue;
        }
        const x=(j&1?1:-1)*(j<2?.55:.58),z=j<2?-.59:.59;
        const t=patch?patch[j*2+1]:c.t+x*cy-z*sy;
        const s=patch?patch[j*2]:c.s-(z*cy+x*sy)/scale;
        // Nominal corner load in kart.js is one quarter of 170 kg at
        // 19.6 m/s². Use each spring's current force, not the chassis roll.
        const load=c.springReady&&c.wheelLoad?c.wheelLoad[j]/833:1;
        if(load<=.015||Math.abs(t)>SPAN*.5){
          prior[k]=prior[k+1]=Infinity;normal[k]=normal[k+1]=0;
          continue;
        }
        const landing=!!(awaiting[i]&(1<<j))&&c.land>.015;
        awaiting[i]&=~(1<<j);
        let a=prior[k],b=prior[k+1],x1=t,s1=s;
        prior[k]=t; prior[k+1]=s;
        if(landing){
          // First contact leaves a short, rounded print at the ray hit.
          // Never join the landing to the last point before takeoff.
          const half=.113+.077*c.land;
          a=t-half*sy;b=s-half*cy/scale;
          x1=t+half*sy;s1=s+half*cy/scale;
        }
        const length=Math.hypot(x1-a,s1-b);
        if(length>8||(!landing&&speed<.04)){
          normal[k]=normal[k+1]=0; continue;
        }
        if(length<.001)continue;
        const bx=(s1-b)/length,by=(a-x1)/length;
        const last=!landing&&normal[k]*bx+normal[k+1]*by>.78;
        const ax=last?normal[k]:bx,ay=last?normal[k+1]:by;
        normal[k]=bx;normal[k+1]=by;
        const tile=Math.floor(s/SIZE)*SIZE;
        const y0=b-tile,y1=s1-tile;
        const squeeze=Math.sqrt(Math.min(1.95,load));
        const scrub=Math.min(1,Math.abs(sy*bx+cy*by)*1.88);
        const width=(j<2?.0825:.1125)*(.65+.35*squeeze)*(1.-.11*scrub);
        const impact=landing?Math.sqrt(c.land):0;
        const intensity=(speed*(j<2?.062:.157)*(1.+(c.boost||0)*.20)+.18*impact)*squeeze;
        const skid=drift*(j<2?.21:.79)*(.58+.42*scrub)*(.21+.79*squeeze);
        const mark=Math.min(.99,skid+.42*impact);
        const offset=(i*4+j)*3,base=last?offset:-1;
        rect(a,y0,x1,y1,ax,ay,bx,by,base,intensity,mark,width,landing);
        if(Math.min(y0,y1)<.25)rect(a,y0+SIZE,x1,y1+SIZE,ax,ay,bx,by,base,intensity,mark,width,landing);
        if(Math.max(y0,y1)>SIZE-.25)rect(a,y0-SIZE,x1,y1-SIZE,ax,ay,bx,by,base,intensity,mark,width,landing);
        // Interpolate all three values across the next segment. The
        // touchdown pulse ends at the print, even on a missed render frame.
        pressure[offset]=intensity-.18*impact*squeeze;
        pressure[offset+1]=skid;
        pressure[offset+2]=width;
      }
    }
    if(!count&&!clear)return;
    const rt=R.getRenderTarget(),face=R.getActiveCubeFace(),mip=R.getActiveMipmapLevel(),auto=R.autoClear;
    const alpha=R.getClearAlpha(),restore=clear;
    if(clear)R.getClearColor(saved);
    try{
      R.autoClear=false; R.setRenderTarget(tex);
      if(clear){
        R.setClearColor(0,0); R.clear(true,false,false); clear=false;
      }
      if(count||first){
        // The initial zero-area quad warms the material on the starting grid.
        stamp.value=time+4;
        g.setDrawRange(0,Math.max(1,count)*6);buffer.needsUpdate=true;
        R.render(scene,camera);first=false;
      }
    }finally{
      if(restore)R.setClearColor(saved,alpha);
      R.setRenderTarget(rt,face,mip); R.autoClear=auto;
    }
  }
  reset();
  return {scene,update,reset};
}

