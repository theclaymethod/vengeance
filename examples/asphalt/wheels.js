// One mesh shared by all axles. Coordinates are outward, up and forward
// in metres. The vertex shader spins everything except the brake caliper.
export function wheelMesh(){
  const vertices=[]
  const alloy=0, edge=1, graphite=2, rotor=3, recess=4, caliper=5
  function quad(a,b,c,d,material){
    for(const p of [a,b,c,a,c,d])vertices.push(...p,material)
  }
  function lathe(profile,y=0,z=0,segments=72){
    const ring=(i,[x,r])=>{
      const t=i*2*Math.PI/segments
      return [x,y+r*Math.cos(t),z+r*Math.sin(t)]
    }
    for(let i=0;i<segments;i++){
      for(let j=1;j<profile.length;j++){
        const a=profile[j-1],b=profile[j]
        quad(ring(i,a),ring(i,b),ring(i+1,b),ring(i+1,a),b[2])
      }
    }
  }
  // A dark inner wheelhouse closes the gap behind the tire. End at
  // the sill so the liner can never extend beneath the contact patch.
  for(let i=0;i<48;i++){
    const pt=(j,x,r)=>[x,r*Math.sin(j*Math.PI/48),r*Math.cos(j*Math.PI/48)]
    quad(pt(i,.64,0),pt(i,.64,.409),pt(i+1,.64,.409),pt(i+1,.64,0),6)
    quad(pt(i,.64,.409),pt(i,.928,.409),pt(i+1,.928,.409),pt(i+1,.64,.409),6)
  }
  // Inboard barrel, turned lip and two narrow polished shoulders.
  lathe([[.815,0],[.815,.207,recess],[.938,.207,graphite],
    [.951,.212,alloy],[.956,.216,edge],[.956,.222,graphite],
    [.96,.224,edge],[.96,.23,alloy],[.952,.235,edge],[.94,.236,graphite]])
  lathe([[.88,0],[.88,.177,rotor],[.871,.179,graphite]])
  lathe([[.855,.065],[.909,.065,graphite],[.923,.058,edge],
    [.926,.052,alloy],[.926,.027,graphite],[.929,.024,edge],[.929,0,recess]])
  // Cross sections follow the dish. Chamfers catch the lamps as they turn.
  function beam(angle,sections,brake=false){
    const c=Math.cos(angle),s=Math.sin(angle)
    let prev
    for(const [r,offset,w,x,depth] of sections){
      const point=(d,t)=>[x-d,r*c-(offset+t)*s,r*s+(offset+t)*c]
      const b=Math.min(.0045,w*.32)
      const row=[point(depth,-w),point(b,-w),point(0,-w+b),
        point(0,w-b),point(b,w),point(depth,w)]
      if(prev)for(let i=0;i<5;i++)
        quad(prev[i],row[i],row[i+1],prev[i+1],brake?caliper:[graphite,edge,alloy,edge,graphite][i])
      if(brake)quad(row[0],row[1],row[4],row[5],caliper)
      prev=row
    }
  }
  for(let i=0;i<5;i++){
    const t=i*2*Math.PI/5
    beam(t,[[.046,0,.026,.92,.018],[.078,0,.022,.936,.023],[.103,0,.018,.944,.025]])
    for(const side of [-1,1]){
      beam(t,[[.08,.01*side,.011,.936,.022],[.105,.015*side,.012,.945,.026],
        [.132,.024*side,.0105,.949,.025],[.163,.037*side,.01,.951,.024],
        [.19,.051*side,.011,.95,.023],[.206,.06*side,.015,.946,.023]])
    }
    const a=t+Math.PI/5
    lathe([[.927,0],[.927,.011,recess],[.931,.007,graphite],[.934,.006,edge],
      [.934,0,alloy]],.041*Math.cos(a),.041*Math.sin(a),12)
  }
  beam(-Math.PI/2,[[.111,0,.054,.886,.03],[.13,0,.075,.904,.05],
    [.161,0,.07,.905,.05],[.179,0,.045,.886,.04]],true)
  return new Float32Array(vertices)
}
