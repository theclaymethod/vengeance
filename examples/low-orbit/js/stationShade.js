// The launch tunnel is rigid. Cache its silhouettes as seen from the moon
// once. The probe, the mirrored gantry and the main camera reuse this map.
// Align the wide axis with the rails, not the global ground plane.
export function bakeMoon(T,R,U,at,root,material){
  const target=at(0,3.5,29)
  const normal=U.moonDir.value
  const forward=at(0,3.5,71).sub(at(0,3.5,-13)).normalize()
  // The end posts and the outboard struts project to [-44.2,43.7] by
  // [-8.6,10.0] metres in this frame. Keep a border for biased samples
  // at both exits. Concentrate the same texel budget on the truss.
  const eye=new T.OrthographicCamera(-45.5,45.5,11.5,-11.5,.1,140)
  eye.position.copy(target).addScaledVector(normal,70)
  eye.up.copy(normal).cross(forward).normalize()
  eye.lookAt(target)
  eye.updateMatrixWorld()
  const low=['low','lowest'].includes(new URLSearchParams(location.search).get('q')??window.flightCard?.settings?.quality)
  const w=Math.min(R.capabilities.maxTextureSize,low?1280:3584)
  const h=low?512:1280
  const depth=new T.DepthTexture(w,h,T.UnsignedIntType)
  depth.compareFunction=T.LessEqualCompare
  depth.minFilter=depth.magFilter=T.LinearFilter
  const rt=new T.WebGLRenderTarget(w,h,{depthTexture:depth,format:T.RedFormat})
  const scene=new T.Scene()
  scene.add(root)
  scene.overrideMaterial=new T.MeshBasicMaterial({colorWrite:false,side:T.DoubleSide})
  const old=R.getRenderTarget()
  R.setRenderTarget(rt)
  R.clear()
  R.render(scene,eye)
  R.setRenderTarget(old)
  scene.remove(root)
  scene.overrideMaterial.dispose()
  material.uniforms.trussMap={value:depth}
  material.uniforms.trussLight={value:new T.Matrix4().multiplyMatrices(eye.projectionMatrix,eye.matrixWorldInverse)}
  return rt
}
