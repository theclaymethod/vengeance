// One diamond-shaped sheet. Subdivide it once by all crease patterns so the
// triangles and material coordinates stay identical even through the flat pose.
const rad = Math.PI / 180
const spine = Math.tan(9 * rad), wing = Math.tan(28 * rad)
const chin = .105, slope = 1.52, brow = .51
const creases = [[1, 0, 0], [0, 1, 0]]
for (const s of [-1, 1]) {
  for (const k of [spine, wing]) creases.push([s, k, -k])
  for (const h of [-1, 1]) creases.push([s, -h * slope, -chin])
  creases.push([0, s, -brow])
}

// Thirty-two radial panels. Each butterfly facet spans two panels.
const sector = Math.PI/8
const root = Math.SQRT1_2
for(let i=0;i<16;i++) {
  const a=i*sector/2
  creases.push([Math.cos(a),Math.sin(a),0])
}
function triangulate() {
  let faces = [[[0, 1], [-1, 0], [0, -1], [1, 0]]]
  for (const [a, b, c] of creases) {
    faces = faces.flatMap(face => {
      const sides = [[], []]
      const distance = ([x, y]) => {
        const d = a*x + b*y + c
        return Math.abs(d) < 1e-10 ? 0 : d
      }
      face.forEach((p, i) => {
        const q = face[(i + 1) % face.length]
        const d = distance(p), e = distance(q)
        if (d >= 0) sides[0].push(p)
        if (d <= 0) sides[1].push(p)
        if (d*e < 0) {
          const r = p.map((x, j) => x + (q[j] - x)*d/(d-e))
          sides[0].push(r)
          sides[1].push(r)
        }
      })
      return sides.filter(side => side.length >= 3)
    })
  }
  const points = [], indices = []
  for (const face of faces) {
    const ids = face.map(([x, y]) => {
      const i = points.findIndex(([u, v]) => Math.hypot(x-u, y-v) < 1e-9)
      return i < 0 ? points.push([x, y]) - 1 : i
    })
    for (let i = 2; i < ids.length; ++i) indices.push(ids[0], ids[i-1], ids[i])
  }
  return {points, indices}
}
const {points, indices} = triangulate()

// Rodrigues rotation about a line through the local origin.
function hinge(a, b, c, angle) {
  const n = Math.hypot(a, b, c)
  a /= n
  b /= n
  c /= n
  const C = Math.cos(angle), S = Math.sin(angle)
  return ([x, y, z]) => {
    const d = (a*x + b*y + c*z)*(1-C)
    return [C*x + d*a + S*(b*z-c*y), C*y + d*b + S*(c*x-a*z), C*z + d*c + S*(a*y-b*x)]
  }
}
function phase(t, start, end) {
  const u = Math.max(0, Math.min(1, (t-start)/(end-start)))
  return u*u*(3-2*u)
}

function airplane(t) {
  // Work in the right half, with the nose at the origin. Tuck the edges,
  // raise the keel and open the wings about the two long diagonal creases.
  const tuck = hinge(-wing, 1, 0, 175*rad*phase(t, 0, .43))
  const open = hinge(-spine, 1, 0, 84*rad*phase(t, .62, 1))
  const keel = hinge(0, 1, 0, -76*rad*phase(t, .32, .74))
  const pitch = hinge(1, 0, 0, -32*rad*phase(t, 0, 1))
  const turn = hinge(0, 0, 1, -47*rad*phase(t, 0, 1))
  return (x, y) => {
    let p = [Math.abs(x), y-1, 0]
    if (Math.abs(x) > wing*(1-y)) p = tuck(p)
    if (Math.abs(x) > spine*(1-y)) p = open(p)
    p = keel(p)
    return turn(pitch([Math.sign(x)*p[0], p[1]+1, p[2]]))
  }
}

function cat(t) {
  // Both ears share the horizontal fold. In the bisector frame their two
  // mirrored axes are (slope, ±sin(d), cos(d)). Reflecting the outer seam
  // about their in-plane projection keeps its dot product with BOTH axes
  // fixed. This closes the four-crease joint without tearing the seam.
  const d = (90 - 88*phase(t, .18, 1))*rad
  const c = Math.cos(d), s = Math.sin(d)
  const half = hinge(1, 0, 0, Math.PI/2 - d)
  const ear = hinge(slope, s, c, -2*Math.atan2(c*Math.hypot(slope, 1), slope*s))
  const tip = hinge(1, 0, 0, -173*rad*phase(t, 0, .31))
  const pose = hinge(1, 0, 0, d - Math.PI/2)
  return (x, y) => {
    const u = Math.abs(x), v = Math.abs(y)
    let p = [u, v, 0]
    if (v > brow) {
      p = tip([u, v-brow, 0])
      p[1] += brow
    }
    p = half(p)
    if (u > chin + slope*v) {
      p = ear([p[0]-chin, p[1], p[2]])
      p[0] += chin
    }
    // Local frame uses Y for layer depth and Z for the head's vertical axis.
    return pose([Math.sign(x)*p[0], Math.sign(y)*p[1], p[2]])
  }
}

// Resolve each point in the basis of the two creases that bound its
// panel. Keeping the included angle fixed gives a rigid rotation.
function radial(rays,x,y) {
  const count=rays.length, step=2*Math.PI/count
  const i=(Math.floor(Math.atan2(y,x)/step)+count)%count
  const a=i*step, b=a+step
  const u=(x*Math.sin(b)-y*Math.cos(b))/Math.sin(step)
  const v=(y*Math.cos(a)-x*Math.sin(a))/Math.sin(step)
  return rays[i].map((d,j)=>u*d+v*rays[(i+1)%count][j])
}

// Unit direction making the same angle with two adjacent creases.
// The sign chooses which side of the bisector plane the pleat occupies.
function between(a,b,angle,sign) {
  const dot=a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
  const c=Math.cos(angle)
  const factor=c/(1+dot)
  const normal=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
  const height=Math.sqrt(Math.max(0,(1-2*c*factor)/(1-dot*dot)))
  return a.map((v,i)=>factor*(v+b[i])+sign*height*normal[i])
}

function lotus(t) {
  const rise=phase(t,0,.92)
  const pinch=phase(t,.45,1)
  const corner=62*rad*rise, side=56*rad*rise
  const a=[Math.cos(corner),0,Math.sin(corner)]
  const b=[root*Math.cos(side),root*Math.cos(side),Math.sin(side)]
  // First lift the bowl, then pinch the two halves of each petal.
  const tip=between(a,b,sector*(1-.036*pinch*pinch),-1)
  const octant=[a,between(a,tip,sector/2,-1),tip,between(tip,b,sector/2,-1),b]
  const rays=[]
  for(let i=0;i<4;i++){
    const rotate=hinge(0,0,1,i*Math.PI/2)
    for(const p of octant)rays.push(rotate(p))
    for(let j=3;j>0;j--){
      const [x,y,z]=octant[j]
      rays.push(rotate([y,x,z]))
    }
  }
  const tilt=hinge(1,0,0,-5*rad*rise)
  const turn=hinge(0,0,1,22.5*rad*rise)
  return (x,y)=>tilt(turn(radial(rays,x,y)))
}

function butterfly(t) {
  const f=phase(t,0,1)
  // Solve the spherical linkage from the waist out toward the spine.
  // Mirrored quadrants close on the same two axes.
  function wingRays(elevations) {
    const angles=elevations.map(a=>a*rad*f)
    const c=Math.cos(sector)
    let azimuth=0
    const quadrant=angles.map((a,i)=>{
      const b=angles[i-1]
      if(i)azimuth+=Math.acos((c-Math.sin(a)*Math.sin(b))/(Math.cos(a)*Math.cos(b)))
      return [Math.cos(a)*Math.cos(azimuth),Math.cos(a)*Math.sin(azimuth),-Math.sin(a)]
    })
    const [,y,z]=quadrant[3]
    const end=Math.atan2(-z,y)+Math.acos(Math.min(1,c/Math.hypot(y,z)))
    quadrant.push([0,Math.cos(end),-Math.sin(end)])
    return quadrant
  }
  const upper=wingRays([70,51,31,44])
  const lower=wingRays([70,53,38,51])
  const rays=Array.from({length:16},(_,i)=>{
    const [u,v,w]=(i<8?upper:lower)[Math.min(i%8,8-i%8)]
    return [i>4&&i<12?-u:u,i>8?-v:v,w]
  })
  const pitch=hinge(1,0,0,4*rad*f)
  const turn=hinge(0,0,1,45*rad*(1-f))
  return (x,y)=>turn(pitch(radial(rays,(x+y)*root,(y-x)*root)))
}

export const shapes = {plane:airplane,cat,butterfly,lotus}

/** Fold from one named model through a flat square into another. */
export function fold(t, from='plane', to='cat') {
  const transform = t < .5 ? shapes[from](1-2*t) : shapes[to](2*t-1)
  const vertices = points.map(([x,y]) => {
    const [a,b,c] = transform(x,y)
    return [a,b,c,(1+x-y)/2,(1+x+y)/2]
  })
  const out = new Float32Array(indices.length*5)
  const center = [0,1,2].map(j => {
    const axis = vertices.map(p => p[j])
    return (Math.max(...axis) + Math.min(...axis))/2
  })
  for (let i = 0; i < indices.length; ++i) {
    const p = vertices[indices[i]]
    out.set([p[0]-center[0], p[1]-center[1], p[2]-center[2], p[3], p[4]], 5*i)
  }
  return out
}
