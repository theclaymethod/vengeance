// The impact has two sources. First a short, nearly white flash as the
// surface vaporizes. Then droplets of hot metal peel radially off the
// torn frame. The glass flying between them belongs to the rigid solver.
const vert=`
attribute vec4 source,bank,axis,gravity;
attribute vec2 mote;
uniform vec2 screenSize;
varying vec4 power;
varying vec3 pos;
float rand(float x){return fract(sin(37.12*x+.71)*1511.62);}
void main(){
  float age=source.w,r=axis.w;
  float u=position.y,id=mote.y,k=mote.x;
  vec3 F=axis.xyz,U=bank.xyz,R=cross(F,U);
  float a=rand(id+3.55),b=rand(id+71.629),c=rand(id+19.49);
  float angle=id*2.3999632+bank.w;
  vec3 outward=R*cos(angle)+F*sin(angle);
  vec3 p=source.xyz;
  float alpha=1.;
  float size=1.;
  vec3 v=vec3(0.);
  if(k>.5){
    float ageLocal=age-.113*b*b;
    float t=max(.0,ageLocal-(.006+.024*c*c)*u);
    float plume=pow(b,1.91);
    float speed=(6.+a*21.)*sqrt(r);
    v=(outward*(1.-plume*.59)+U*(.056+plume*.77))*speed;
    p+=outward*r*(.26+1.27*c)+U*.09;
    p+=v*t;
    p+=gravity.xyz*(.5*t*t);
    v+=gravity.xyz*t;
    alpha=smoothstep(-.007,.02,ageLocal)*(1.-smoothstep(.08,.19+c*.44,ageLocal));
    alpha*=.71+1.5*pow(1.-a,1.78);
    size=(.006+.022*b*b)*sqrt(r);
  }else p+=U*.38;
  vec4 mv=viewMatrix*vec4(p,1.);
  float px=2.*max(-mv.z,.1)/(projectionMatrix[1][1]*screenSize.y);
  if(k<.5){
    size=r*(6.3+min(1.,age/.17)*3.7)+1.8;
    float hot=exp2(-max(0.,age)*24.);
    alpha=(.21*exp2(-max(0.,age)*10.)+hot*1.1)*smoothstep(-.024,.015,age);
    alpha*=1.-smoothstep(.231,.536,age);
    mv.xy+=vec2(position.x,2.*u-1.)*size;
    mv.z+=.34;
  }else{
    vec3 vel=mat3(viewMatrix)*v;
    vec2 d=vel.xy*max(-mv.z,.1)+mv.xy*vel.z;
    vec2 normal=normalize(vec2(-d.y,d.x)+vec2(.0001));
    mv.xy+=normal*position.x*max(.89*px,size);
    alpha*=min(1.,size/max(.0001,px))*(1.-smoothstep(.52,.7,age));
  }
  power=vec4(k,age,alpha,b);
  pos=vec3(position.x,u,c);
  gl_Position=projectionMatrix*mv;
}`
const frag=`
varying vec4 power;
varying vec3 pos;
void main(){
  vec3 colour;
  float age=power.y;
  if(power.x<.5){
    vec2 p=vec2(pos.x,2.*pos.y-1.)*5.5;
    float d=length(p);
    float t=max(0.,age);
    float disk=exp2(-d*d*6.19);
    float ghost=exp2(-1.76*d);
    float axial=atan(p.y,p.x);
    float phase=.073*sin(8.*axial+2.)+.034*cos(23.*axial+5.);
    float rim=exp2(-28.*abs(d-.41-4.*t-phase))*(.5+.5*sin(axial*11.));
    float spikes=pow(abs(sin(axial*3.+.92)),161.)*exp2(-d*1.8);
    float line=exp2(-47.*abs(p.y+.126*p.x)-.86*abs(p.x));
    vec3 smoke=vec3(1.,.205,.034);
    vec3 arc=mix(vec3(.67,.84,1.),vec3(1.,.37,.071),smoothstep(.01,.143,t));
    colour=(arc*(12.*disk+1.69*line+.86*spikes)+smoke*(1.76*ghost+.63*rim));
    colour*=1.-smoothstep(3.7,5.5,d);
  }else{
    vec3 hot=mix(vec3(1.,.108,.006),vec3(1.,.76,.42),power.w*power.w);
    colour=hot*(1.-abs(pos.x))*sin(pos.y*3.14159)*(1.49+3.5*pos.z)*(1.8-1.58*pos.y);
  }
  gl_FragColor=vec4(colour*power.z,1.);
}`
export function shower(T,U){
  const g=new T.InstancedBufferGeometry()
  const data=[],kind=[],indices=[]
  for(let i=0;i<=383;i++){
    const j=data.length/3
    data.push(-1,0,0,1,0,0,-1,1,0,1,1,0)
    const k=i?1:0
    kind.push(k,i,k,i,k,i,k,i)
    indices.push(j,j+1,j+2,j+1,j+3,j+2)
  }
  g.setAttribute('position',new T.Float32BufferAttribute(data,3))
  g.setAttribute('mote',new T.Float32BufferAttribute(kind,2))
  g.setIndex(indices)
  function vector(name){
    const a=new T.InstancedBufferAttribute(new Float32Array(16),4)
    a.setUsage(T.DynamicDrawUsage);g.setAttribute(name,a);return a
  }
  const source=vector('source'),bank=vector('bank'),axis=vector('axis'),gravity=vector('gravity')
  const root=new T.Mesh(g,new T.ShaderMaterial({
    uniforms:{screenSize:U.screenSize},vertexShader:vert,fragmentShader:frag,transparent:true,
    side:T.DoubleSide,forceSinglePass:true,blending:T.AdditiveBlending,depthWrite:false
  }))
  root.frustumCulled=false;root.renderOrder=1
  root.name='Impact arc'
  function put(i,{pivot,up,forward,m,gravity:down},age){
    source.setXYZW(i,pivot.x,pivot.y,pivot.z,age)
    bank.setXYZW(i,up.x,up.y,up.z,m.index)
    axis.setXYZW(i,forward.x,forward.y,forward.z,m.r)
    gravity.setXYZW(i,down.x,down.y,down.z,0)
  }
  function draw(n){
    root.visible=n>0;g.instanceCount=n
    if(n)source.needsUpdate=bank.needsUpdate=axis.needsUpdate=gravity.needsUpdate=true
  }
  return {root,put,draw}
}
