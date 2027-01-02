// Draw an ablation column in 3-D, using the velocity of the parent
// at each release point. Bright clumps keep travelling with the head,
// losing energy faster than the thin copper-coloured outer filaments.
const vs=`
attribute vec2 strip;
attribute vec4 head,flow,gravity;
uniform vec2 screenSize;
varying vec4 plasmaCoord;
varying vec4 flux;
varying vec2 bowFlow;
float random(float a){return fract(512.291*sin(a));}
void main(){
  float k=strip.x,seed=strip.y,age=flow.w,r=head.w;
  float phase=age*21.+seed*11.7;
  float g=random(seed*2.714),h=random(seed*7.32+26.),l=random(seed*.413+4.);
  float a=position.y;
  float life=.59;
  float t=a*life;
  float power=1.;
  float w=4.62*r;
  float size=length(flow.xyz);
  vec3 f=normalize(flow.xyz);
  vec3 x=normalize(cross(f,vec3(.0,1.,.0))),y=cross(x,f);
  vec3 shift=vec3(0.);
  float heat=smoothstep(-1.2,-.89,age)*(1.-smoothstep(.08,.56,age));
  if(k>.5&&k<1.5){
    t*=.72+.28*h;
    float spin=seed*5.48+1.11*sin(phase-12.*t)+t*1.3;
    float offset=(.43+.42*g+.49*a+.17*sin(2.*phase-29.*t))*r;
    shift=offset*(x*sin(spin)+y*cos(spin));
    w=r*(.41-.23*a)*(.24+.77*l);
    power=.59*(.72+.28*cos(phase+31.*t));
  }else if(k>=1.5&&k<2.5){
    float period=fract(2.53*age+g);
    float s=period*life;
    t=max(.0,s-position.y*(.014+.047*h));
    float spin=seed*4.91;
    shift=(x*sin(spin)+y*cos(spin))*r*(.53+t*(1.+5.*l));
    w=r*(.011+.032*g);
    power=(1.-period)*(1.-period)*smoothstep(.0,.09,period)*2.81;
  }else if(k>=2.5)t=0.;
  // The part of the wake still above a shattered pane continues to
  // radiate on its own after the incandescent core punches through.
  float born=age-t;
  vec3 P=head.xyz-t*flow.xyz+shift+.5*gravity.xyz*t*t;
  vec4 mv=viewMatrix*vec4(P,1.);
  float px=2.*max(.1,-mv.z)/(projectionMatrix[1][1]*screenSize.y);
  vec3 v=mat3(viewMatrix)*(flow.xyz-gravity.xyz*t);
  vec2 d=v.xy*max(-mv.z,.1)+mv.xy*v.z;
  bowFlow=normalize(d+vec2(.0001));
  if(k>=2.5){
    float radius=r*5.81+px*5.4;
    mv.xy+=vec2(position.x,2.*a-1.)*radius;
    mv.z-=r*.08;
    heat*=1.-smoothstep(.008,.115,age);
  }else{
    vec2 tangent=vec2(-bowFlow.y,bowFlow.x);
    if(k<.5)w*=.93-.68*a+.10*sin(28.*born+.7*sin(39.*born));
    mv.xy+=tangent*position.x*max(w,px);
    power*=min(1.,w/max(px,.0001));
    heat*=smoothstep(-1.4,-.97,born)*(1.-smoothstep(.0,.125,born));
  }
  plasmaCoord=vec4(position.xy,seed,k);
  flux=vec4(heat*power,born,t/life,age);
  gl_Position=projectionMatrix*mv;
}`
const fs=`
varying vec4 plasmaCoord;
varying vec4 flux;
varying vec2 bowFlow;
void main(){
  float k=plasmaCoord.w,h=flux.z,p=flux.x,t=flux.y;
  float u=abs(plasmaCoord.x);
  float z=1.-h;
  vec3 outer=vec3(1.,.106,.013);
  vec3 inner=vec3(1.,.53,.168);
  vec3 c;
  if(k<.5){
    float b=u+.027*sin(48.*t+8.*u)+.012*sin(125.*t-22.*u);
    float veil=exp2(-6.27*u)*(1.-smoothstep(.56,1.,u));
    float fire=exp2(-33.*b*b)*(.68+.24*sin(68.*t)+.08*sin(136.*t+2.));
    float rim=exp2(-93.*abs(b-.223+.078*h));
    float stem=exp2(-19.*u);
    // Only the core is luminous where the wake meets the rock. The
    // turbulent outer cone flares up over its first few metres.
    float start=smoothstep(0.,.028+.154*u,h);
    c=(outer*(1.73*veil+1.29*rim)+inner*(2.42*fire+1.44*stem))*z*z*start;
  }else if(k<1.5){
    c=mix(inner,outer,plasmaCoord.z*.08)*(1.-u)*z*z;
    c*=(.66+.33*cos(67.*t+.97*plasmaCoord.z))*smoothstep(.0,.033,h);
  }else if(k<2.5){
    c=(inner+vec3(.9,.39,.025))*sin(3.14159*plasmaCoord.y)*(1.-u);
  }else{
    vec2 q=vec2(plasmaCoord.x,plasmaCoord.y*2.-1.)*6.;
    float d=length(q);
    vec2 dir=normalize(bowFlow);
    float axial=dot(q,dir);
    float transverse=dot(q,vec2(-dir.y,dir.x));
    float flare=sin(37.*t+4.8*transverse)+.54*sin(6.4*transverse-51.*t);
    float head=axial+.425*transverse*transverse-.031*flare;
    float bow=exp2(-8.5*abs(head-1.12))*(1.-smoothstep(.56,1.94,abs(transverse)));
    float corona=length(vec2(transverse,axial*.79+.45));
    float glare=exp2(-2.36*corona)*(.85+.078*flare)+.15*exp2(-1.42*d);
    float streak=exp2(-26.*abs(q.y+.082*q.x)-1.24*abs(q.x));
    c=(outer*1.56*glare+inner*(1.37*bow+.41*streak))*(1.-smoothstep(3.8,6.,d));
  }
  gl_FragColor=vec4(c*p,1.);
}`
export function plasma(T,U){
  const coords=[],attributes=[],indices=[]
  function ribbon(k,id,segments){
    let a=coords.length/3
    for(let j=0;j<=segments;j++){
      coords.push(-1,j/segments,0,1,j/segments,0)
      attributes.push(k,id,k,id)
      if(j<segments)indices.push(a,a+1,a+2,a+1,a+3,a+2)
      a+=2
    }
  }
  ribbon(0,0,40)
  for(let i=1;i<=12;i++)ribbon(1,i,32)
  for(let i=1;i<=81;i++)ribbon(2,i,1)
  ribbon(3,0,1)
  const g=new T.InstancedBufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(coords,3))
  g.setAttribute('strip',new T.Float32BufferAttribute(attributes,2))
  g.setIndex(indices)
  function vector(name){
    const a=new T.InstancedBufferAttribute(new Float32Array(16),4)
    a.setUsage(T.DynamicDrawUsage);g.setAttribute(name,a);return a
  }
  const head=vector('head'),flow=vector('flow'),gravity=vector('gravity')
  const mat=new T.ShaderMaterial({uniforms:{screenSize:U.screenSize},vertexShader:vs,fragmentShader:fs,
    side:T.DoubleSide,transparent:true,blending:T.AdditiveBlending,forceSinglePass:true,depthWrite:false})
  const root=new T.Mesh(g,mat)
  root.name='Molten wake'
  root.renderOrder=3;root.frustumCulled=false
  function put(i,p,v,r,age,down){
    head.setXYZW(i,p.x,p.y,p.z,r)
    flow.setXYZW(i,v.x,v.y,v.z,age)
    gravity.setXYZW(i,down.x,down.y,down.z,0)
  }
  function draw(count){
    g.instanceCount=count
    root.visible=count>0
    if(count)head.needsUpdate=flow.needsUpdate=gravity.needsUpdate=true
  }
  return {root,put,draw}
}
