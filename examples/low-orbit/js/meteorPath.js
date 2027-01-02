// All distances in metres and time relative to first contact.
// Embedded regolith loses mass but retains its velocity past the deck.
export const approaches=[
  [13,-33,23],[-11,-21,24],[-17,-16,20],[13,-16,16],
  [10,-34,23],[14,-20,18],[-17,-22,24],[16,-32,24],
  [-24,-24,17],[-25,-48,16]
]
export function path(T,K,m,velocity=approaches[m.index]){
  const [across,along,descent]=velocity
  const f=K.at(m.s,m.t)
  const up=new T.Vector3(f.ux,f.uy,f.uz)
  const vertical=K.orbit(m.s)
  const gravity=new T.Vector3(vertical.x,vertical.y,vertical.z).multiplyScalar(-9.81)
  const side=new T.Vector3(f.rx,f.ry,f.rz)
  const forward=new T.Vector3(f.fx,f.fy,f.fz)
  const pivot=new T.Vector3(f.x,f.y,f.z)
  const v=side.clone().multiplyScalar(across).addScaledVector(forward,along).addScaledVector(up,-descent)
  const V0=pivot.clone().addScaledVector(up,m.r*.79)
  function at(t,p){
    p.copy(V0).addScaledVector(v,t).addScaledVector(gravity,.5*t*t)
    return p
  }
  return {pivot,up,side,forward,v,gravity,at,m}
}
