import {dawn} from './sunrise.js'
import {smooth} from './core.js'
// The final straight lies directly along the light. Bake the silhouette of
// the hinges, shades and antennas once, at the recorded lunar elevation.
export function bridgeShadow(T,R,centre,zenith,root,shader){
  const vector=()=>({value:new T.Vector3()})
  const slot={moonDir:vector(),sunDir:vector(),twilight:{value:new T.Vector4()},sunPower:{value:0}}
  dawn(4900,smooth,slot)
  const eye=new T.OrthographicCamera(-24,24,9,-9,.1,48)
  eye.up.copy(zenith)
  eye.position.copy(centre).addScaledVector(slot.moonDir.value,24)
  eye.lookAt(centre)
  eye.updateMatrixWorld()
  const low=['low','lowest'].includes(new URLSearchParams(location.search).get('q')??window.flightCard?.settings?.quality)
  const w=Math.min(R.capabilities.maxTextureSize,low?768:2048)
  const h=Math.round(w*3/8)
  const depth=new T.DepthTexture(w,h,T.UnsignedIntType)
  depth.compareFunction=T.LessEqualCompare
  depth.minFilter=depth.magFilter=T.LinearFilter
  const rt=new T.WebGLRenderTarget(w,h,{depthTexture:depth,format:T.RedFormat})
  const old=R.getRenderTarget()
  const stage=new T.Scene()
  stage.add(root)
  stage.overrideMaterial=new T.MeshBasicMaterial({colorWrite:false,side:T.DoubleSide})
  R.setRenderTarget(rt)
  R.clear()
  R.render(stage,eye)
  R.setRenderTarget(old)
  stage.remove(root)
  stage.overrideMaterial.dispose()
  shader.uniforms.beamMap={value:depth}
  shader.uniforms.beamTransform={value:new T.Matrix4().multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse)}
  return rt
}
