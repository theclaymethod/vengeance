// A fractured silicate with an iron-rich leading face. The craters are
// made on the unit sphere. Every sample of a shared edge uses the same
// displacement, including the seam on the back of the icosahedron.
const vs=`
attribute vec4 tumble,centre,wind;
varying vec3 viewRay,through,local;
varying vec4 air;
vec3 rot(vec4 q,vec3 v){return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
void main(){
  vec3 u=rot(tumble,position);
  local=position;
  viewRay=(centre.xyz-cameraPosition)+u*centre.w;
  through=normalize(u);
  air=wind;
  gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*viewRay,1.);
}`
const fs=`
uniform vec3 moonDir;
varying vec3 viewRay,through,local;
varying vec4 air;
float rock(vec3 p){
  vec3 f=fract(p);
  f=f*f*(3.-2.*f);
  float a=dot(mod(floor(p),101.),vec3(1.,47.,113.));
  vec4 q=a+vec4(0.,1.,47.,48.);
  vec4 w=mix(fract(591.45*sin(q)),fract(591.45*sin(q+113.)),f.z);
  return mix(mix(w.x,w.y,f.x),mix(w.z,w.w,f.x),f.y);
}
void main(){
  vec3 n=normalize(cross(dFdx(viewRay),dFdy(viewRay)));
  vec3 V=normalize(-viewRay);
  float a=rock(local*7.);
  float b=rock(local*19.);
  float c=rock(local*45.);
  float scale=rock(local*2.9-4.5);
  float vein=abs(scale+.19*a+.12*b+.043*c-.716);
  float trace=1.-smoothstep(.0,.021,vein);
  float entry=clamp(.53+.47*dot(normalize(through),air.xyz),0.,1.);
  float angle=dot(n,air.xyz);
  float lit=max(.07,dot(moonDir,n))*(.31+a);
  float grazing=1.-abs(dot(V,n));
  float scorch=clamp((entry*.55+.35*angle+.14*b+.23*a+.165*c-.39)*1.24,0.,1.);
  vec3 cold=vec3(.038,.029,.025)*lit*(.6+.7*c);
  cold+=vec3(.063,.091,.116)*pow(max(0.,dot(n,normalize(moonDir+V))),18.);
  float iron=smoothstep(.376,.69,scale+.14*a);
  float melt=smoothstep(.36,.96,scorch)*iron;
  // Hot melt in cracks and on the outer rim, separated by a cooler crust.
  vec3 fusion=vec3(1.,.058,.006)*melt*(.09+.62*b);
  fusion+=vec3(1.,.222,.016)*trace*(.04+1.64*scorch);
  fusion+=vec3(.73,.56,.26)*pow(melt,7.)*.718;
  float bow=pow(grazing,2.47)*(.19+2.83*entry);
  fusion+=vec3(1.,.41,.067)*bow;
  fusion+=vec3(1.,.67,.29)*pow(grazing,6.)*entry*3.1;
  gl_FragColor=vec4(cold+fusion*air.w,1.);
}`
export function bodies(T,U){
  const proto=new T.IcosahedronGeometry(1,9)
  const g=new T.InstancedBufferGeometry(),source=proto.getAttribute('position')
  const x=new T.Vector3()
  const pits=[
    [.24,.91,.22,.34],[-.6,-.48,.71,.28],[.53,.24,-.74,.23],
    [.71,-.49,.41,.32],[-.16,-.74,-.63,.27],[-.82,.58,-.21,.48]
  ]
  for(let i=0;i<source.count;i++){
    x.fromBufferAttribute(source,i)
    const {sin,cos}=Math
    let r=.964+.132*sin(5*x.y+3*x.z)*cos(x.x*4)
    r+=.052*cos(11*x.x+8*x.y+7*x.z)*sin(x.y*9.)
    r+=.038*sin(x.z*17+x.x*11)*cos(16*x.y-8*x.z)
    for(const [a,b,c,w] of pits){
      const d=Math.hypot(x.x-a,x.y-b,x.z-c)/w
      r+=w*(.12*Math.exp(-((d-1)**2)*15)-.46*Math.max(0,1-d*d))
    }
    source.setXYZ(i,x.x*r*1.205,x.y*r*.873,x.z*r*.965)
  }
  proto.dispose()
  g.setAttribute('position',source)
  function vector(name){
    const a=new T.InstancedBufferAttribute(new Float32Array(16),4)
    a.setUsage(T.DynamicDrawUsage);g.setAttribute(name,a);return a
  }
  const centre=vector('centre'),tumble=vector('tumble'),wind=vector('wind')
  const mat=new T.ShaderMaterial({uniforms:{moonDir:U.moonDir},vertexShader:vs,fragmentShader:fs})
  const root=new T.Mesh(g,mat)
  root.name='Entry cores'
  root.frustumCulled=false
  const axis=new T.Vector3(),q=new T.Quaternion()
  function put(i,p,v,r,age,k,heat){
    axis.set(.71*Math.cos(k),.24,.82*Math.sin(k+.54)).normalize()
    q.setFromAxisAngle(axis,7.8*k+age*(4.18+1.8*Math.cos(k)))
    tumble.setXYZW(i,q.x,q.y,q.z,q.w)
    centre.setXYZW(i,p.x,p.y,p.z,r)
    wind.setXYZW(i,v.x,v.y,v.z,heat)
  }
  function draw(count){
    g.instanceCount=count
    root.visible=count>0
    if(count)tumble.needsUpdate=centre.needsUpdate=wind.needsUpdate=true
  }
  return {root,put,draw}
}
