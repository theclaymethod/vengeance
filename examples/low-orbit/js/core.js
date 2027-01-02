// HDR pipeline. The background, solid objects and refractive pass share one
// depth buffer. A single copy preserves the unoccluded image under the glass.
import * as T from 'three'
import {dawn} from './sunrise.js'
const val=value=>({value})
const v=(...a)=>new T.Vector3(...a)
const vertical=v(0,1,0),horizontal=v(),tangent=v()
const rimDay=new T.Color(0xffd997)
const dockKey=v(-7.35,5.3,-.41).normalize()
const lunar=v()
export const smooth=(a,b,x)=>{x=Math.min(1,Math.max(0,(x-a)/(b-a)));return x*x*(3-2*x)}
export const entryPower=r=>Math.max(smooth(1.806,1.972,r.fall),smooth(.091,.292,r.recovery))
export const U={
  orbitUp:val(v(0,1,0)),
  twilight:val(new T.Vector4()),
  lightning:val(new T.Vector4(0,-1,0,0)),
  strikeLight:val([new T.Vector4(0,0,0,0),new T.Vector4(0,0,0,0)]),
  stationEmitters:val(Array.from({length:4},()=>new T.Vector4(0,0,0,0))),
  keyDirection:val(lunar),
  sunDir:val(v(.04,-.35,-.94).normalize()),moonDir:val(v(-.867,.482,.098).normalize()),
  sunPower:val(0),envMap:val(null),behind:val(null),screenSize:val(new T.Vector2()),
  time:val(0),routeS:val(0),reentry:val(0),shadowMap:val(null),shadowMatrix:val(new T.Matrix4()),shadowAmount:val(0),
  centre:val(v()),across:val(v()),normalUp:val(v()),roadHalf:val(10),exposure:val(1.04)
}

const colourPass=`
precision highp float;
uniform sampler2D image;
uniform float exposure;
uniform float reentry;
varying vec2 vUv;
vec3 film(vec3 x){
  // Keep the toe open for dark sea and cloud structure. The shoulder starts
  // above a middle gray card and rolls bright filaments into a warm white.
  x=max(vec3(0.),x*exposure);
  vec3 h=max(vec3(0.),x-.30);
  vec3 c=min(x,vec3(.30))+.70*h/(h+.70);
  return mix(12.92*c,1.055*pow(max(c,0.),vec3(.41666667))-.055,step(vec3(.0031308),c));
}
void main(){
  vec3 c=texture2D(image,vUv).rgb;
  if(reentry>0.){
    vec2 lens=vec2(vUv.x-.5,(vUv.y-1.19)*.72);
    float gate=reentry*reentry;
    c+=vec3(.41,.7,1.)*(.113+1./(.19+dot(lens,lens)))*gate/(1.01-gate);
  }
  gl_FragColor=vec4(film(c),1.);
}`

export class Engine {
  constructor(canvas,test){
    const R=this.R=new T.WebGLRenderer({canvas,powerPreference:'high-performance',antialias:false,
      preserveDrawingBuffer:test,alpha:false,depth:false,stencil:false})
    const gl=R.getContext(),info=gl.getExtension('WEBGL_debug_renderer_info')
    this.gpu=gl.getParameter(info?info.UNMASKED_RENDERER_WEBGL:gl.RENDERER)
    R.debug.checkShaderErrors=test
    R.autoClear=false; R.info.autoReset=false; R.outputColorSpace=T.LinearSRGBColorSpace
    R.shadowMap.enabled=true; R.shadowMap.type=T.BasicShadowMap
    R.shadowMap.autoUpdate=false
    const type=this.type=R.extensions.has('EXT_color_buffer_float')?T.HalfFloatType:T.UnsignedByteType
    const args=new URLSearchParams(location.search)
    const isMobile=this.isMobile=!args.has('cinema')&&(innerWidth<=768||matchMedia('(pointer: coarse)').matches)
    const initial=args.get('q')??(isMobile?'low':window.flightCard?.settings?.quality)
    const samples=Math.min(4,Math.max(0,Number(args.get('aa')??(isMobile||['low','lowest'].includes(initial)?0:4))))
    const hdr=this.hdr=new T.WebGLRenderTarget(2,2,{type,samples,depthBuffer:true,generateMipmaps:false,resolveDepthBuffer:false})
    const C=this.C=new T.PerspectiveCamera(50,16/9,.045,7300)
    for (const name of ['sky','world','road','fx','probeScene','post'])this[name]=new T.Scene()
    const key=this.key=new T.DirectionalLight(0xe3ecff,3.15)
    key.castShadow=true
    const mapWidth=isMobile?512:initial==='lowest'?1024:['medium','low'].includes(initial)?2048:3072
    key.shadow.mapSize.set(mapWidth,mapWidth)
    Object.assign(key.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:.2,far:48})
    key.shadow.camera.updateProjectionMatrix()
    key.shadow.bias=-.000019
    key.shadow.normalBias=.0015
    const fill=this.fill=new T.HemisphereLight(0x99b9dc,0x7482a8,.48)
    const rim=this.rim=new T.DirectionalLight(0x83dafe,1.15)
    rim.position.set(3,1,-4)
    this.world.add(key,key.target,fill,rim)
    const probe=this.probe=new T.WebGLCubeRenderTarget(isMobile?96:224,{type,generateMipmaps:false,minFilter:T.LinearFilter})
    this.cube=new T.CubeCamera(.07,7200,probe)
    this.cube.coordinateSystem=R.coordinateSystem
    this.cube.updateCoordinateSystem()
    this.probeIndex=0
    this.cooldown=0
    this.shadowTick=0
    U.envMap.value=probe.texture
    const triangle=new T.BufferGeometry()
    triangle.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
    const screen=new T.Mesh(triangle,new T.ShaderMaterial({
      uniforms:{image:val(hdr.texture),exposure:U.exposure,reentry:U.reentry},depthTest:false,depthWrite:false,
      vertexShader:'varying vec2 vUv; void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:colourPass}))
    screen.frustumCulled=false
    this.post.add(screen)
  }
  size(w,h,scale=1){
    const {R,C,hdr}=this
    if(R.domElement.width!==w||R.domElement.height!==h)R.setSize(w,h,false)
    C.aspect=w/h;C.updateProjectionMatrix()
    w=Math.round(w*scale);h=Math.round(h*scale)
    if(hdr.width!==w||hdr.height!==h){
      hdr.setSize(w,h)
      U.behind.value?.dispose()
      const behind=U.behind.value=new T.FramebufferTexture(w,h)
      behind.type=this.type
      behind.minFilter=behind.magFilter=T.LinearFilter
      U.screenSize.value.set(w,h)
    }
  }
  attach(name,mod){
    if(!mod?.root)return
    const stage=mod.stage||({earth:'sky',space:'sky',road:'road',sparks:'fx'}[name]||'world')
    this[stage].add(mod.root)
    if(mod.overGlass)this.fx.add(mod.overGlass)
    if(name==='station'){
      this.dock=true
      this.lunarGantry=new URLSearchParams(location.search).get('lamplight')!=='0'
    }
    if(name==='road')this.deck=mod
    if(name==='shards')this.glassChips=mod
    if(mod.cubeRoot)this.probeScene.add(mod.cubeRoot)
  }
  prepare(t,st,K){
    const p=K.at(st.s),r=st.r
    U.time.value=t;U.routeS.value=st.s
    U.reentry.value=entryPower(r)
    U.centre.value.set(p.x,p.y,p.z)
    U.across.value.set(p.rx,p.ry,p.rz);U.normalUp.value.set(p.ux,p.uy,p.uz)
    U.roadHalf.value=p.half
    const rising=dawn(st.s,smooth,U)
    const glow=U.sunPower.value
    const {key,fill,rim}=this
    const centre=key.target.position
    centre.copy(U.centre.value).addScaledVector(U.across.value,r.t).addScaledVector(U.normalUp.value,r.h+.62)
    if(r.tumble)centre.set(0,.62,0).applyQuaternion(r.tumble.q).add(r.tumble.p)
    this.cube.position.copy(centre).addScaledVector(U.normalUp.value,.42)
    if(r.tumble)this.cube.position.set(0,1.04,0).applyQuaternion(r.tumble.q).add(r.tumble.p)
    this.cube.updateMatrixWorld(true)
    // Fit the shadow frustum to the pressure suit and align its texel grid
    // with the moon plane. No varying sample offsets between video frames.
    const close=st.scene==='rider'||st.scene==='kart'
    const half=close?1.12:2.89
    const camera=key.shadow.camera
    if(camera.right!==half){
      Object.assign(camera,{left:-half,right:half,top:half,bottom:-half})
      camera.updateProjectionMatrix()
      key.shadow.normalBias=close?.00065:.00144
      key.shadow.bias=close?-.000009:-.000018
    }
    const dock=this.dock?1-smooth(54,80,st.s):0
    lunar.copy(U.moonDir.value).lerp(dockKey,this.lunarGantry?0:dock).normalize()
    horizontal.crossVectors(vertical,lunar).normalize()
    tangent.crossVectors(lunar,horizontal)
    const step=half*2/key.shadow.mapSize.x
    const a=centre.dot(horizontal),b=centre.dot(tangent)
    centre.addScaledVector(horizontal,Math.round(a/step)*step-a)
    centre.addScaledVector(tangent,Math.round(b/step)*step-b)
    key.position.copy(key.target.position).addScaledVector(lunar,24)
    key.intensity=4.15-1.4*glow+1.44*dock
    const gap=smooth(3530,3600,st.s)*(1-smooth(3750,3820,st.s))
    fill.intensity=.16+.34*glow+.60*gap
    rim.color.setHex(0x75caff).lerp(rimDay,rising)
    rim.intensity=.84+glow*6.2+gap*1.33
    rim.position.copy(U.sunDir.value)
  }
  reflect(all){
    const {R,cube,probe,sky,probeScene}=this
    for(let i=0,n=all?6:1;i<n;i++){
      let face=this.probeIndex++%6
      U.envMap.capture?.(face)
      R.setRenderTarget(probe,face)
      const cam=cube.children[face]
      R.clear()
      R.render(sky,cam)
      if(probeScene.children.length)R.render(probeScene,cam)
    }
  }
  copyLayer(){
    const {R,hdr}=this
    if(hdr.samples){
      R.copyTextureToTexture(hdr.texture,U.behind.value)
      R.setRenderTarget(hdr)
    }else R.copyFramebufferToTexture(U.behind.value)
  }
  render(st,reset=false){
    const {R,C,sky,world,road,hdr,fx,key,post}=this
    R.info.reset()
    const orbitOnly=['night','limb','storm','atlas'].includes(st.scene)
    // The rolling visor exposure advances with the race, never on a resize.
    if(!orbitOnly&&!st.repaint&&(reset||(!this.isMobile&&st.q!=='lowest')||(this.cooldown++%(this.isMobile?6:3)===0)))this.reflect(reset)
    R.setRenderTarget(hdr)
    R.clear()
    R.render(sky,C)
    if(!orbitOnly){
      // The moon-space projection follows the kart every frame on desktop;
      // on mobile, alternate shadow updates to halve shadow pass cost.
      if(!this.isMobile||reset||(this.shadowTick++&1)===0)R.shadowMap.needsUpdate=true
      R.render(world,C)
      if(key.shadow.map){
        U.shadowMap.value=key.shadow.map.depthTexture
        U.shadowMatrix.value.copy(key.shadow.matrix)
        U.shadowAmount.value=1
      }
      if(road.children.length){
        this.deck?.capture?.(st)
        this.copyLayer()
        R.render(road,C)
        if(this.glassChips?.overGlass?.visible)this.copyLayer()
      }
      if(fx.children.length)R.render(fx,C)
    }
    R.setRenderTarget(null)
    R.render(post,C)
  }
}
