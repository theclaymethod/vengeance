// Each part is lofted through octagonal stations. Negative body indices
// select the shoulder, elbow, hip and knee pivots in the vertex shader.
export function mech(vertices){
  const iron=12, enamel=13, rim=14, amber=15, cyan=16, ceramic=17
  let joint=-2
  function shell(x,y,z,w,h,d,paint,tilt=0,taper=.84,segments=8){
    const point=(i,k)=>{
      const a=(i+.5)*Math.PI*2/segments
      const r=[0,.78*taper,taper,1,.8,0][k]
      const u=w*r*Math.cos(a)*.5,v=h*[-.5,-.5,-.33,.32,.5,.5][k]
      return [x+u*Math.cos(tilt)-v*Math.sin(tilt),y+u*Math.sin(tilt)+v*Math.cos(tilt),z+d*r*Math.sin(a)*.5]
    }
    for(let i=0;i<segments;i++)for(let k=0;k<5;k++){
      const a=point(i,k),b=point(i,k+1),c=point(i+1,k+1),e=point(i+1,k)
      const u=b.map((v,j)=>v-a[j]),v=e.map((v,j)=>v-a[j])
      const n=u.map((_,j)=>u[(j+1)%3]*v[(j+2)%3]-u[(j+2)%3]*v[(j+1)%3])
      if(k===0||k===4)n.splice(0,3,-Math.sin(tilt)*(k===0?-1:1),Math.cos(tilt)*(k===0?-1:1),0)
      const normal=n.map(t=>t/Math.hypot(...n))
      for(const p of [a,b,c,a,c,e])vertices.push(...p,joint,...normal,paint)
    }
  }
  shell(0,-.46,0,1.23,1.82,.85,iron)
  for(let i=0;i<5;i++)shell(0,-.42-i*.15,.13,1.17-i*.066,.16,.83,i%2?rim:enamel)
  shell(0,-1.25,0,1.33,.56,.89,enamel)
  shell(0,.07,0,1.99,.98,1.13,enamel)
  for(const s of [-1,1]){
    shell(.49*s,.25,.37,1.04,.48,.55,ceramic,.26*s)
    shell(.57*s,-.06,.42,.72,.18,.42,amber,.32*s)
    shell(.69*s,.52,-.39,.32,1,.32,iron,-.18*s)
    for(let i=0;i<4;i++)shell(.69*s,.7+i*.075,-.39,.35,.038,.35,rim)
  }
  // Concentric turbine housing and radial fins.
  for(const [r,z,m] of [[.81,.58,rim],[.71,.64,iron],[.55,.68,cyan],[.45,.71,iron],[.31,.74,cyan]]){
    const start=vertices.length
    shell(0,0,0,r,.09,r,m,0,1,24)
    for(let i=start;i<vertices.length;i+=8){
      for(const j of [i,i+4])[vertices[j+1],vertices[j+2]]=[-vertices[j+2],vertices[j+1]]
      vertices[i+2]+=z
    }
  }
  for(let i=0;i<16;i++){
    const a=i*Math.PI/8
    shell(.32*Math.sin(a),.32*Math.cos(a),.695,.044,.136,.06,rim,-a+.38)
  }
  joint=-3
  shell(0,.68,.14,.68,.69,.63,iron)
  shell(0,.86,.17,.74,.38,.67,enamel,0,1.1)
  shell(0,.72,.466,.57,.086,.104,cyan)
  shell(0,.55,.41,.38,.23,.23,rim)
  for(const s of [-1,1]){
    shell(.31*s,.73,.14,.14,.45,.41,amber)
    shell(.32*s,1,.08,.058,.39,.09,rim,-.14*s)
    joint=s<0?-4:-6
    shell(1.13*s,.08,0,.86,.89,.85,iron)
    for(let i=0;i<3;i++)shell((1.19+i*.055)*s,.47-i*.17,0,1.08,.37,1.07,i===1?amber:enamel,.17*s,1.15)
    shell(1.32*s,-.45,0,.62,.86,.63,rim,-.2*s)
    for(let i=0;i<5;i++)shell(1.36*s,-.36-i*.09,0,.69,.064,.69,iron)
    joint--
    shell(1.42*s,-.87,0,.68,.59,.67,iron)
    shell(1.44*s,-1.37,.08,.88,1.1,.95,enamel)
    shell(1.44*s,-1.38,.49,.46,.76,.22,ceramic)
    for(let i=0;i<3;i++)shell(1.44*s,-1.22-i*.13,.6,.32,.06,.06,i===0?cyan:iron)
    shell(1.44*s,-1.78,.09,.84,.18,.86,amber)
    shell(1.44*s,-2.06,.13,.71,.59,.78,iron)
    for(let i=0;i<4;i++)shell(1.44*s+(i-1.5)*.143,-2.13,.46,.16,.39,.25,rim)
    joint=s<0?-8:-10
    shell(.56*s,-1.85,0,.81,1.21,.84,enamel,-.19*s)
    shell(.56*s,-1.86,.34,.52,.83,.28,ceramic,-.19*s)
    joint--
    shell(.69*s,-2.46,0,.74,.71,.75,iron)
    shell(.69*s,-2.47,.36,.63,.57,.44,amber)
    shell(.74*s,-3.13,0,.91,1.29,.95,enamel)
    for(let i=0;i<5;i++)shell(.74*s,-2.87-.13*i,.43,.52,.12,.2,i%2?rim:iron)
    shell(.74*s,-3.8,.18,.94,.49,1.47,iron)
    shell(.74*s,-3.73,.49,.86,.32,.95,enamel)
  }
}
