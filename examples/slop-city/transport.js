// Aircraft coordinates in metres. The origin is the jumper's centre at the ramp lip.
export function transport() {
  const data = []
  const white = [.63,.71,.76], orange = [.99,.21,.035], steel = [.19,.24,.28]
  const rubber = [.026,.036,.048], glass = [.035,.115,.15], lamp = [4,2.1,.76]
  const cross = (a,b,c) => {
    const [x,y,z] = b.map((v,i)=>v-a[i]), [u,v,w] = c.map((v,i)=>v-a[i])
    const n = [y*w-z*v,z*u-x*w,x*v-y*u]
    return n.map(x=>x/(Math.hypot(...n)||1))
  }
  function quad(a,b,c,d,color,n0,n1) {
    const n = n0 || cross(a,b,c), m = n1 || n
    for (const [p,k] of [[a,n],[b,m],[c,m],[a,n],[c,m],[d,n]]) data.push(...p,...k,...color)
  }
  function box(x,y,z,w,h,l,color) {
    const v=Array.from({length:8},(_,i)=>[x+((i&1)-.5)*w,y+((i>>1&1)-.5)*h,z+((i>>2)-.5)*l])
    for(const [a,b,c,d] of [[0,1,3,2],[4,5,7,6],[0,1,5,4],[2,3,7,6],[0,2,6,4],[1,3,7,5]])
      quad(v[a],v[b],v[c],v[d],color)
  }
  // Revolve a longitudinal profile. Open ends form the hatch and exhaust ducts.
  function shell(x,y,profile,color,steps=36) {
    for(let j=1;j<profile.length;j++){
      const [z,r]=profile[j-1], [end,t]=profile[j]
      const normal=a=>[Math.cos(a),Math.sin(a),(r-t)/(end-z)]
      const point=(a,z,r)=>[x+r*Math.cos(a),y+r*Math.sin(a),z]
      for(let i=0;i<steps;i++){
        const a=i*2*Math.PI/steps, b=(i+1)*2*Math.PI/steps
        quad(point(a,z,r),point(b,z,r),point(b,end,t),point(a,end,t),color,normal(a),normal(b))
      }
    }
  }
  shell(0,.25,[[2.9,1.79],[3.1,1.92],[4,2],[11.5,2],[13,1.92],[14,1.62],[15,1.1],[15.6,.5],[15.72,0]],white)
  shell(0,.25,[[2.82,1.72],[2.93,1.81],[3.17,1.94]],orange)
  shell(0,.25,[[2.81,1.72],[3,1.61],[10,1.61],[10.1,0]],steel)
  shell(0,.25,[[2.78,1.69],[2.82,1.78],[2.89,1.82]],rubber)
  for(let j=0;j<32;j++) {
    const angle=j*Math.PI/16
    box(1.746*Math.cos(angle),.25+1.746*Math.sin(angle),2.79,.037,.037,.04,white)
  }
  for(let j=0;j<7;j++){
    const z=3+j
    shell(0,.25,[[z,1.61],[z+.04,1.54],[z+.11,1.54],[z+.15,1.61]],rubber)
    box(0,1.77,z+.4,.65,.08,.39,lamp)
    box(0,-.74,z,2.46,.05,.06,steel)
  }
  box(0,-.84,5,2.62,.16,10,steel)
  box(0,-.78,.06,2.68,.09,.12,orange)
  box(0,.25,9.7,1.5,1.93,.15,rubber)
  box(0,.91,9.6,.56,.12,.05,[.15,3,.73])
  for(const s of [-1,1]){
    for(const x of [.76,1.22]) box(x*s,-.75,4.6,.075,.05,9.2,orange)
    for(let i=0;i<12;i++) box(s*1.32,-.75,.13+i*.23,.08,.07,.13,rubber)
    for(let i=0;i<5;i++){
      box(s*1.35,-.38,3.7+i*1.16,.46,.23,.97,orange)
      box(s*1.47,.36,3.7+i*1.16,.085,.79,.065,lamp)
    }
    box(s*1.93,-.27,7.68,.12,.23,7.34,orange)
    for(let i=0;i<7;i++)box(s*1.97,.49,4.5+i*1.08,.1,.49,.58,glass)
    quad([0,1.65,14.06],[s*1.49,1.17,13.41],[s*1.65,.55,13.83],[0,.78,15.25],glass)
    // Tapered airfoils with a rounded leading edge and a thin trailing edge.
    function wing(y,z,span,chord,sweep,paint){
      const point=(u,a)=>[s*u*span,y+u*.55+chord*(1-.6*u)*.069*Math.sin(a),
        z-sweep*u+chord*(1-.6*u)*.5*Math.cos(a)]
      for(const [a,b] of [[0,.79],[.79,.84],[.84,.95],[.95,1]]){
        for(let i=0;i<20;i++){
          const t=i*Math.PI/10, f=t+Math.PI/10
          quad(point(a,t),point(b,t),point(b,f),point(a,f),a===.79||a===.95?orange:paint)
        }
      }
    }
    wing(1.69,8.6,14,4.4,3.4,white)
    // Twin booms leave the rear ramp completely clear.
    const x=s*4.52
    shell(x,1.57,[[-3.1,.08],[-2.4,.32],[5,.53],[7,.85],[9.6,.91],[10,.77]],white)
    shell(x,1.57,[[-2.65,.31],[-2.43,.34]],orange)
    shell(x,1.57,[[3.6,.505],[3.9,.51]],orange)
    shell(x,1.57,[[5.8,.7],[6.12,.81],[6.32,.8]],steel)
    shell(x,1.57,[[6,.58],[6.38,.67],[6.6,.1]],rubber)
    shell(x,1.57,[[9.95,.78],[10.24,.83],[10.38,.7]],orange)
    shell(x,1.57,[[10.37,.7],[10.4,.04]],rubber)
    shell(x,1.57,[[10.4,.27],[10.91,0]],steel)
    for(let i=0;i<6;i++){
      const blade=(r,a)=>[x+r*Math.cos(a+i*Math.PI/3),1.57+r*Math.sin(a+i*Math.PI/3),10.55]
      quad(blade(.2,-.22),blade(1.81,.07),blade(1.77,.18),blade(.2,.25),rubber)
      quad(blade(1.81,.07),blade(1.95,.1),blade(1.91,.21),blade(1.77,.18),orange)
    }
    box(x,3.28,-2.36,.14,3.37,1.06,steel)
    box(x,5.04,-2.7,.16,.1,1.19,orange)
    box(x,5.13,-2.9,.12,.11,.23,[4,.05,.02])
    for(const dx of [-.08,.08]){
      quad([x+dx,1.5,-2.9],[x+dx,1.5,.56],[x+dx,4.61,-1.85],[x+dx,4.61,-3.21],white)
      quad([x+dx,4.61,-3.21],[x+dx,4.61,-1.85],[x+dx,5,-2.12],[x+dx,5,-3.24],orange)
    }
    box(s*13.97,2.24,5.27,.13,.12,.32,s<0?[5,.03,.02]:[.04,4,.46])
  }
  box(0,3.88,-2.24,9.18,.16,1.34,white)
  return new Float32Array(data)
}
