// The three stacked turns need a second piece of road both above and below.
// A fixed light-space capture provides the true overlap and transmitted dye.
// A small colour pass is the next visible turn underneath the driving lane.
const stampVS=`
attribute vec4 aRoad;
varying float lane;
void main(){
  lane=aRoad.z;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}
`;
const stampFS=`
uniform vec3 bands[7];
varying float lane;
void main(){
  vec3 dye=bands[int(clamp(lane,0.,6.999))];
  gl_FragColor=vec4(dye,1.);
}
`;
const value=value=>({value});
export function makeLayers(T,R,C,K,U,proxies){
  const shadowScene=new T.Scene(),underScene=new T.Scene();
  const map=new T.WebGLRenderTarget(1024,1024,{depthTexture:new T.DepthTexture(1024,1024)});
  const image=new T.WebGLRenderTarget(1024,576);
  map.depthTexture.compareFunction=T.LessEqualCompare;
  map.depthTexture.minFilter=map.depthTexture.magFilter=T.LinearFilter;
  map.texture.name='Optical shadow colour';
  map.depthTexture.name='Optical shadow depth';
  image.texture.name='Lower spiral turns';
  Object.assign(U,{
    glassDepth:value(map.depthTexture),glassDye:value(map.texture),glassLight:value(new T.Matrix4()),
    underTurns:value(image.texture),underAmount:value(0)
  });
  const sunCamera=new T.OrthographicCamera(-91,91,91,-91,10,440);
  const stamp=new T.ShaderMaterial({vertexShader:stampVS,fragmentShader:stampFS,uniforms:{bands:U.bands}});
  const [start,end]=K.SPIRAL;
  const middle=K.at((start+end)*.5);
  const period=K.PERIOD;
  const centre=new T.Vector3(middle.x-middle.fz*period/(2*Math.PI),middle.y,middle.z+middle.fx*period/(2*Math.PI));
  const last=new T.Vector3(0,-10,0),saved=new T.Color();
  for(const proxy of proxies.children){
    const {s0,s1}=proxy.userData;
    if(s0>end+170||s1<start-200)continue;
    const m=new T.Mesh(proxy.geometry,stamp),u=new T.Mesh(proxy.geometry,proxy.material);
    m.matrixAutoUpdate=u.matrixAutoUpdate=false;
    u.userData=proxy.userData;
    shadowScene.add(m);
    underScene.add(u);
  }
  return function capture(st){
    const dir=U.moonDir.value;
    // During the final descent the lunar direction moves. The whole
    // helix is already behind the player and uses its night light.
    const bake=st.s<2320&&dir.distanceToSquared(last)>1.e-7;
    const under=st.q==='high'||st.q==='medium';
    const s=U.opticalS.value;
    const fade=under?Math.min(U.deckWeight.value,(s-start+235)/62,(end+38-s)/78):0;
    U.underAmount.value=Math.max(0,fade);
    if(!bake&&fade<=0)return;
    const target=R.getRenderTarget(),face=R.getActiveCubeFace(),mip=R.getActiveMipmapLevel();
    const alpha=R.getClearAlpha(),auto=R.autoClear;
    R.getClearColor(saved);
    try{
      R.autoClear=false;
      R.setClearColor(0,0);
      if(bake){
        sunCamera.position.copy(centre).addScaledVector(dir,220);
        sunCamera.lookAt(centre);
        sunCamera.updateMatrixWorld(true);
        U.glassLight.value.multiplyMatrices(sunCamera.projectionMatrix,sunCamera.matrixWorldInverse);
        R.setRenderTarget(map);
        R.clear(true,true,false);
        R.render(shadowScene,sunCamera);
        if(under)R.initRenderTarget(image);
        last.copy(dir);
      }
      if(fade>0){
        for(const span of underScene.children){
          const {s0,s1}=span.userData;
          span.visible=s1>s+131&&s0<s+590;
        }
        R.setRenderTarget(image);
        R.clear(true,true,false);
        R.render(underScene,C);
      }
    }finally{
      R.setRenderTarget(target,face,mip);
      R.setClearColor(saved,alpha);
      R.autoClear=auto;
    }
  };
}

