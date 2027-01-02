import {ground,path,waterline} from './grove.js'
const {sin,cos,PI,abs,hypot,sign,sqrt,max}=Math
const clamp=(a,b,c)=>Math.min(c,Math.max(a,b))
const mix=(a,b,t)=>a+(b-a)*t
const R=.25,TRACK=.47,FRONT=.66,REAR=-.64,BASE=FRONT-REAR

const TEAL=[.076,.138,.128],CREAM=[.55,.535,.47],STEEL=[.042,.04,.037],RUBBER=[.052,.045,.037],DARK=[.018,.018,.019]
const FLARE=[.07,.062,.05],BUMPER=[.085,.062,.043],RIM=[.075,.066,.055],CHROME=[.34,.34,.33],LENS=[1,.86,.6]
const RED=[.22,.018,.012],AMBER=[.5,.17,.022],KHAKI=[.27,.25,.115],LEATHER=[.13,.055,.028],BOX=[.032,.062,.2]
const WOOD=[.30,.215,.115],ROPE=[.36,.28,.16],CANVAS=[.14,.135,.075]
const TRUCK=5,GLASS=6,LAMP=7

// Parts 0 is the body, 1-4 are wheels, 5-8 are suspension links that stretch toward a wheel.
export function buildTruck(){
  const out=[]
  let color=TEAL,id=TRUCK,gloss=.3,part=0,shape=p=>p
  const paint=(c,g=.3,i=TRUCK)=>{color=c;gloss=g;id=i}
  const vert=(p,n,w=0)=>out.push(...shape(p),w,...n,part,...color,id+gloss*.98)
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
  const sub=(a,b)=>a.map((v,i)=>v-b[i])
  const unit=v=>{const l=hypot(...v)||1;return v.map(x=>x/l)}
  const quad=(p,n)=>{for(const i of [0,1,2,0,2,3])vert(p[i],Array.isArray(n[0])?n[i]:n)}
  const face=(p,inside)=>{
    let n=unit(cross(sub(p[1],p[0]),sub(p[2],p[0])))
    const middle=p[0].map((_,i)=>p.reduce((s,q)=>s+q[i],0)/p.length)
    if(n.reduce((s,v,i)=>s+v*(middle[i]-inside[i]),0)<0)n=n.map(v=>-v)
    for(let i=1;i<p.length-1;i++)for(const q of [p[0],p[i],p[i+1]])vert(q,n)
  }
  function box(center,size,r=.02,turn=p=>p,fine=r>.02){
    const h=size.map(v=>v/2)
    r=Math.min(r,...h)
    const steps=i=>fine?[-h[i],-h[i]+r*.45,-h[i]+r,h[i]-r,h[i]-r*.45,h[i]]:[-h[i],-h[i]+r,h[i]-r,h[i]]
    for(let axis=0;axis<3;axis++)for(const s of [-1,1]){
      const u=(axis+1)%3,v=(axis+2)%3,U=steps(u),V=steps(v)
      const at=(i,j)=>{
        const p=[0,0,0];p[axis]=s*h[axis];p[u]=U[i];p[v]=V[j]
        const core=p.map((x,k)=>clamp(-h[k]+r,x,h[k]-r)),n=unit(sub(p,core))
        return [turn(core.map((x,k)=>x+r*n[k])).map((x,k)=>x+center[k]),turn(n)]
      }
      const n=U.length-1
      for(let i=0;i<n;i++)for(let j=0;j<n;j++){
        const q=[at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1)]
        quad(q.map(x=>x[0]),q.map(x=>x[1]))
      }
    }
  }
  function tube(a,b,r,w=[0,0],segs=10,r2=r){
    const d=unit(sub(b,a)),x=unit(cross(d,abs(d[1])>.9?[1,0,0]:[0,1,0])),y=cross(d,x)
    for(let i=0;i<segs;i++){
      const at=(k,p,r)=>{const t=k/segs*2*PI,n=x.map((v,j)=>v*cos(t)+y[j]*sin(t));return [p.map((v,j)=>v+n[j]*r),n]}
      const q=[at(i,a,r),at(i+1,a,r),at(i+1,b,r2),at(i,b,r2)]
      ;[0,1,2,0,2,3].forEach(k=>vert(...q[k],w[k<2?0:1]))
      for(const [p,n,k] of [[a,d.map(v=>-v),0],[b,d,1]]){
        const e=q.slice(k*2,k*2+2)
        vert(p,n,w[k]);vert(e[0][0],n,w[k]);vert(e[1][0],n,w[k])
      }
    }
  }
  function lathe(profile,center,segs=40,ribs,axis=0){
    const at=(k,[r,x],n)=>{
      const t=k/segs*2*PI,s=r*(ribs?.(t)??1)
      const p=axis?[s*cos(t),x,s*sin(t)]:[x,s*cos(t),s*sin(t)]
      const m=axis?[n[0]*cos(t),n[1],n[0]*sin(t)]:[n[1],n[0]*cos(t),n[0]*sin(t)]
      return [p.map((v,i)=>v+center[i]),m]
    }
    for(let i=0;i<profile.length-1;i++){
      const [a,b]=[profile[i],profile[i+1]]
      const normal=(a,b)=>unit([b[1]-a[1],-(b[0]-a[0]),0]),n=normal(a,b)
      const first=ribs?normal(profile[Math.max(0,i-1)],b):n,last=ribs?normal(a,profile[Math.min(profile.length-1,i+2)]):n
      for(let k=0;k<segs;k++){
        const q=[at(k,a,first),at(k+1,a,first),at(k+1,b,last),at(k,b,last)]
        if(ribs)q.forEach(([p,m],j)=>{
          const t=(k+(j===1||j===2))/segs*2*PI,slope=(ribs(t+.03)-ribs(t-.03))/.06*first[0]
          m[0]+=sin(t)*slope;m[2]-=cos(t)*slope
        })
        quad(q.map(x=>x[0]),q.map(x=>x[1]))
      }
    }
  }
  const tilt=a=>([x,y,z])=>[x,y*cos(a)-z*sin(a),y*sin(a)+z*cos(a)]

  const frame=()=>{
    paint(STEEL,.2)
    for(const s of [-1,1])box([s*.2,.37,.04],[.06,.08,1.96],.01)
    for(const z of [-.9,-.25,.3,.95])box([0,.37,z],[.44,.05,.06],.01)
    box([0,.35,.55],[.26,.18,.4],.05)
    box([0,.43,-.28],[.5,.1,.34],.03)
    tube([0,.3,.35],[0,.27,-.62],.022)
    tube([.3,.31,-.12],[.3,.31,-.5],.055,[0,0],14)
    tube([.3,.31,-.5],[.33,.31,-1.06],.019)
    for(const s of [-1,1]){
      tube([s*.52,.3,-.3],[s*.52,.3,.34],.024)
      for(const z of [-.26,.3])tube([s*.52,.3,z],[s*.44,.39,z],.014)
    }
  }
  frame()

  const BELT=.70,ARCH=.32
  const sill=z=>[FRONT,REAR].reduce((y,c)=>abs(z-c)<ARCH?max(y,.27+sqrt(ARCH*ARCH-(z-c)**2)):y,.40)
  const panel=(s,x,from,to,c,g)=>{
    paint(c,g)
    const n=Math.ceil((to-from)/.025)
    for(let i=0;i<n;i++){
      const a=mix(from,to,i/n),b=mix(from,to,(i+1)/n)
      quad([[s*x,sill(a),a],[s*x,sill(b),b],[s*x,BELT,b],[s*x,BELT,a]],[s,0,0])
    }
  }
  for(const s of [-1,1]){
    panel(s,.50,-.98,1.08,TEAL,.34)
    panel(s,.462,-.94,.52,DARK,.1)
    paint(TEAL,.4)
    tube([s*.492,BELT,-.975],[s*.49,BELT,1.07],.015,[0,0],8)
    tube([s*.488,.395,-.24],[s*.488,.395,.28],.013,[0,0],8)
    paint(DARK,.3)
    for(const z of [-.5,-.08,.38])box([s*.502,.55,z],[.005,z===-.5?.14:.29,.008],.001)
    for(const z of [-.13,.31])box([s*.509,.64,z],[.012,.018,.065],.004)
    paint(STEEL,.15)
    for(const z of [FRONT,REAR])box([s*.35,.47,z],[.03,.16,.6],.01)
    for(const z0 of [FRONT,REAR]){
      const n=18,from=.22,to=PI-.22,r=.355,inner=.31,x0=.47,x1=.585
      paint(FLARE,.22)
      for(let i=0;i<n;i++){
        const a=mix(from,to,i/n),b=mix(from,to,(i+1)/n)
        const at=(t,r,x)=>[s*x,.27+sin(t)*r,z0+cos(t)*r],N=t=>[0,sin(t),cos(t)]
        quad([at(a,r,x0),at(a,r-.012,x1),at(b,r-.012,x1),at(b,r,x0)],[N(a),N(a),N(b),N(b)])
        quad([at(a,r-.012,x1),at(a,inner,x1),at(b,inner,x1),at(b,r-.012,x1)],[s,0,0])
        quad([at(a,inner,x0),at(a,inner,x1),at(b,inner,x1),at(b,inner,x0)],[N(a),N(a),N(b),N(b)].map(v=>v.map(x=>-x)))
      }
    }
  }

  paint(TEAL,.34)
  box([0,.552,-.968],[.998,.318,.028],.012)
  box([0,.665,.815],[.975,.075,.53],.026)
  box([0,.69,.545],[.975,.05,.07],.02)
  box([0,.55,1.062],[.97,.3,.05],.018)
  box([0,.705,.80],[.42,.02,.42],.009)
  box([0,.425,-.968],[.94,.06,.03],.008)
  paint(DARK,.25)
  for(const x of [-.375,0,.375])box([x,.56,-.985],[.007,.27,.006],.001)
  for(const x of [-.062,.062])box([x,.635,-.993],[.058,.017,.016],.005)
  for(const s of [-1,1])for(const y of [.47,.65])box([s*.366,y,-.992],[.03,.022,.014],.004)
  paint(BUMPER,.2)
  box([0,.418,-1.035],[1.045,.07,.075],.018)
  box([0,.385,-1.02],[.52,.04,.05],.012)
  box([0,.41,1.14],[1.0,.09,.08],.025)
  box([0,.34,-1.07],[.09,.05,.08],.01)
  paint(DARK,.3);box([0,.565,1.092],[.42,.17,.02],.008)
  paint(STEEL,.4);for(let i=-4;i<=4;i++)box([i*.045,.565,1.105],[.012,.15,.012],.004)
  for(const s of [-1,1]){
    paint(CHROME,.8);tube([s*.33,.585,1.07],[s*.33,.585,1.105],.072,[0,0],24)
    paint(LENS,.9,LAMP);tube([s*.33,.585,1.10],[s*.33,.585,1.114],.057,[0,0],24)
    paint(STEEL,.4);box([s*.435,.525,-.988],[.066,.168,.012],.006)
    paint(RED,.75,LAMP);box([s*.435,.566,-.998],[.046,.062,.014],.006)
    paint(AMBER,.7,LAMP);box([s*.435,.49,-.998],[.046,.044,.014],.006)
  }

  shape=([x,y,z])=>[x*(1-max(0,y-BELT)*.26),y,z]
  paint(TEAL,.36)
  for(const s of [-1,1]){
    box([s*.475,.845,-.947],[.046,.3,.066],.012)
    for(const z of [-.513,-.09])box([s*.485,.845,z],[.03,.29,.052],.009)
    box([s*.485,.845,.362],[.03,.29,.046],.009)
    box([s*.484,.974,-.255],[.032,.044,1.45],.01)
    box([s*.486,.716,-.23],[.03,.032,1.5],.008)
    tube([s*.48,.70,.565],[s*.48,.99,.455],.022,[0,0],8)
  }
  box([0,.977,-.965],[.95,.046,.032],.01)
  box([0,.718,-.965],[.97,.04,.032],.01)
  box([0,.845,-.965],[.064,.25,.032],.009)
  tube([-.47,.975,.462],[.47,.975,.462],.022,[0,0],8)
  const fillet=(points)=>face(points,[0,.85,0])
  for(const [a,b] of [[-.452,-.032],[.032,.452]])for(const [x,dx] of [[a,1],[b,-1]])for(const [y,dy] of [[.738,1],[.954,-1]])
    fillet([[x,y,-.982],[x+dx*.03,y,-.982],[x+dx*.009,y+dy*.009,-.982],[x,y+dy*.03,-.982]])
  paint(DARK,.6)
  for(const [a,b] of [[-.452,-.032],[.032,.452]]){
    for(const y of [.74,.953])box([(a+b)/2,y,-.981],[b-a-.06,.009,.008],.002)
    for(const x of [a+.002,b-.002])box([x,.846,-.981],[.009,.15,.008],.002)
  }
  paint([.03,.032,.034],.95,GLASS)
  for(const [a,b] of [[-.452,-.032],[.032,.452]])face([[a,.73,-.955],[b,.73,-.955],[b,.96,-.955],[a,.96,-.955]],[0,.85,0])
  for(const s of [-1,1])for(const [a,b] of [[-.91,-.54],[-.49,-.115],[-.065,.34]])
    face([[s*.47,.73,a],[s*.47,.73,b],[s*.47,.955,b],[s*.47,.955,a]],[0,.85,(a+b)/2])

  paint(CREAM,.42)
  box([0,1.018,-.262],[1.035,.052,1.48],.024)
  box([0,1.048,-.262],[.9,.012,1.34],.006)
  shape=p=>p

  paint(DARK,.12)
  box([0,.53,-.2],[.9,.03,1.5],.008)
  box([0,.69,.47],[.9,.09,.09],.02)
  for(const s of [-1,1]){
    paint(DARK,.2)
    box([s*.21,.69,.02],[.27,.3,.09],.035)
    box([s*.21,.875,0],[.15,.09,.07],.03)
  }
  paint([.035,.028,.022],.1)
  box([-.21,.75,.12],[.22,.24,.13],.05)
  box([-.21,.9,.12],[.115,.12,.115],.05)

  paint(STEEL,.4)
  for(const x of [-.43,.43]){
    for(const z of [-.9,-.46,0,.24])tube([x,1.05,z],[x,1.108,z],.012,[0,0],6)
    tube([x,1.105,-.92],[x,1.105,.26],.015,[0,0],8)
    tube([x*1.01,1.146,-.9],[x*1.01,1.146,.24],.011,[0,0],8)
    for(const z of [-.9,.24])tube([x,1.105,z],[x*1.01,1.146,z],.01,[0,0],6)
  }
  for(const z of [-.92,-.65,-.36,-.06,.26])tube([-.43,1.105,z],[.43,1.105,z],.013,[0,0],8)
  for(const z of [-.9,.24])tube([-.434,1.146,z],[.434,1.146,z],.011,[0,0],8)
  paint(BOX,.42)
  box([0,1.182,-.66],[.38,.124,.23],.022)
  box([0,1.234,-.66],[.39,.01,.24],.004)
  paint(CHROME,.6);for(const x of [-.1,.1])box([x,1.19,-.778],[.028,.038,.012],.004)
  paint(KHAKI,.1)
  tube([-.29,1.312,-.66],[.29,1.312,-.66],.07,[0,0],20)
  tube([.17,1.18,-.57],[.29,1.18,-.57],.05,[0,0],14)
  paint(LEATHER,.25)
  for(const x of [-.17,.17])tube([x-.018,1.312,-.66],[x+.018,1.312,-.66],.074,[0,0],20)
  paint(CANVAS,.08);box([0,1.26,-.42],[.3,.25,.2],.06)
  for(const [y,w] of [[1.41,.31],[1.462,.29]]){paint(WOOD,.14);box([0,y,-.42],[w,.046,.19],.006)}
  paint(ROPE,.1)
  for(const s of [-1,1]){
    tube([s*.43,1.146,-.88],[s*.17,1.35,-.76],.0055,[0,0],5)
    tube([s*.17,1.35,-.76],[s*.15,1.49,-.43],.0055,[0,0],5)
    tube([s*.15,1.49,-.43],[s*.43,1.146,.1],.0055,[0,0],5)
  }
  tube([-.17,1.35,-.76],[.17,1.35,-.76],.0055,[0,0],5)
  tube([-.15,1.49,-.43],[.15,1.49,-.43],.0055,[0,0],5)

  paint(STEEL,.35)
  tube([-.45,1.04,-.955],[-.452,1.1,-.958],.015,[0,0],8)
  part=9
  for(let k=0;k<8;k++){
    const t0=k/8,t1=(k+1)/8
    const at=t=>[mix(-.452,-.48,t),mix(1.1,2.04,t),mix(-.958,-1.0,t)]
    tube(at(t0),at(t1),mix(.0068,.0034,t0),[t0,t1],6,mix(.0068,.0034,t1))
  }
  paint(AMBER,.65);tube([-.478,2.02,-.998],[-.482,2.075,-1.002],.009,[1,1],8,.008)
  part=0
  paint(STEEL,.35)
  for(const s of [-1,1]){
    tube([s*.49,.72,.56],[s*.61,.82,.55],.011,[0,0],6)
    tube([s*.61,.82,.55],[s*.61,.88,.55],.011,[0,0],6)
    box([s*.625,.91,.55],[.07,.11,.032],.016)
  }

  for(const [i,z] of [FRONT,REAR].entries()){
    for(const s of [-1,1]){
      part=5+i*2+(s>0?1:0);paint(STEEL,.28)
      tube([0,.25,z],[s*.39,.25,z],.036,[.5,1],10)
    }
    part=5+i*2;paint(STEEL,.3);box([-.06,.255,z],[.16,.13,.13],.06)
  }

  for(let i=0;i<4;i++){
    const s=i%2?1:-1,z=i<2?FRONT:REAR
    part=5+i;paint(STEEL,.3)
    for(const dz of [-.12,.12]){tube([s*.16,.33,z+dz],[s*.40,.25,z+dz*.2],.018,[0,1]);tube([s*.18,.40,z+dz*.7],[s*.38,.33,z],.013,[0,1])}
    paint(STEEL,.3)
    let last
    for(let k=0;k<=54;k++){
      const t=k/54,a=t*6*2*PI,p=[s*(mix(.33,.27,t)+.04*cos(a)),mix(.29,.5,t),z+.04*sin(a)]
      if(last)tube(last,p,.0085,[1-(k-1)/54,1-t],5)
      last=p
    }
    paint(STEEL,.5);tube([s*.34,.28,z],[s*.27,.52,z],.016,[1,0])

    part=1+i;shape=([x,y,z])=>[x,y*1.09,z*1.09]
    paint(RUBBER,.16)
    lathe([[.145,-.104],[.19,-.125],[.222,-.122],[.234,-.1],[.234,.1],[.222,.122],[.19,.125],[.145,.104]],[0,0,0],44)
    for(let k=0;k<17;k++)for(const row of [-1,1]){
      const a=(k+(row>0?.5:0))/17*2*PI
      const roll=([x,y,z])=>[x,y*cos(a)-z*sin(a),y*sin(a)+z*cos(a)]
      paint(FLARE,.14)
      box([row*.062,cos(a)*.241,sin(a)*.241],[.108,.046,.052],.008,([x,y,z])=>roll([x+z*.4*row,y,z]))
      box([row*.125,cos(a)*.214,sin(a)*.214],[.024,.052,.046],.006,roll)
    }
    paint(RIM,.45)
    for(const q of [-1,1])lathe([[.148,q*.078],[.136,q*.082],[.126,q*.06],[.06,q*.045],[.05,q*.062],[.0,q*.064]],[0,0,0],30)
    paint(DARK,.2)
    for(let k=0;k<8;k++){const a=k/8*2*PI;for(const q of [-1,1])tube([q*.05,cos(a)*.093,sin(a)*.093],[q*.0565,cos(a)*.093,sin(a)*.093],.015,[0,0],10)}
    paint(STEEL,.5);for(const q of [-1,1])tube([q*.05,0,0],[q*.108,0,0],.034,[0,0],14)
    shape=p=>p
  }
  return new Float32Array(out)
}

export class Truck{
  constructor(z){
    this.x=path(z);this.z=z
    this.yaw=Math.atan2(path(z+.5)-path(z-.5),1)
    Object.assign(this,{speed:0,steer:0,roll:0,pitch:0,vy:0,vp:0,vr:0,spin:0,push:0,loads:[1,1,1,1],whipX:0,whipZ:0,vwx:0,vwz:0,whip:[0,0]})
    this.hubs=[0,1,2,3].map(i=>this.target(i))
    this.y=this.hubs.reduce((a,b)=>a+b)/4-R
    this.before=this.matrix()
  }
  offset(i){return [i%2?TRACK:-TRACK,i<2?FRONT:REAR]}
  place(i){
    const [a,b]=this.offset(i),s=sin(this.yaw),c=cos(this.yaw)
    return [this.x+a*c+b*s,this.z-a*s+b*c]
  }
  target(i){
    const [x,z]=this.place(i)
    return ground(x,z)+R-.022-.007*sin(z*3.3+i*2)
  }
  cruise(){
    const way=cos(this.yaw)<0?-1:1,near=this.z+way*1.7
    const goal=Math.atan2(path(near)+.025*sin(near*.9)-this.x,near-this.z)
    const error=Math.atan2(sin(goal-this.yaw),cos(goal-this.yaw))
    const pace=1.5-.4*abs(this.steer)
    return [clamp(-.3,(pace-this.speed)*1.6,1),clamp(-1,error*2.5,1)]
  }
  step(dt,throttle,steer,slip=0,macro=0){
    this.before=this.matrix()
    if(dt<=0)return
    const limit=.52/(1+.12*this.speed*this.speed)
    const steerRate=mix(2.3,8.5,macro)
    this.steer+=clamp(-steerRate*dt,steer*limit-this.steer,steerRate*dt)
    const braking=throttle*this.speed<0
    this.push=throttle*(braking?4.2:2.5)-this.speed*(.72+4*Math.max(0,waterline(this.z)-this.y))
    this.speed=clamp(-1.3,this.speed+this.push*dt,2.9)
    if(!throttle&&abs(this.speed)<.02)this.speed=0
    const turn=this.speed/BASE*Math.tan(this.steer)
    this.yaw+=turn*dt
    this.x+=sin(this.yaw)*this.speed*dt;this.z+=cos(this.yaw)*this.speed*dt
    const o=this.x-path(this.z),over=abs(o)-1.55
    if(over>0){this.x-=sign(o)*over*Math.min(1,7*dt);this.speed*=Math.exp(-over*4*dt)}
    this.spin=(this.spin+this.speed*(1+slip)*dt/R)%(200*PI)
    const old=this.hubs.slice(),steps=6,h=dt/steps
    const hubRate=mix(34,62,macro),chatter=macro*Math.min(1,abs(this.speed)*1.4)
    for(let i=0;i<4;i++){
      const bump=chatter*.0075*sin(this.z*23+i*1.9)
      this.hubs[i]=mix(old[i],this.target(i)+bump,1-Math.exp(-hubRate*dt))
    }
    const stiff=mix(185,420,macro),cubic=mix(9000,14000,macro),damp=mix(7.2,6.4,macro)
    const pitchKick=mix(.9,1.55,macro),rollKick=mix(3.4,5.2,macro)
    for(let n=1;n<=steps;n++){
      let lift=0,nose=0,lean=0
      for(let i=0;i<4;i++){
        const [a,b]=this.offset(i),hub=mix(old[i],this.hubs[i],n/steps)-R
        const gap=hub-(this.y+b*this.pitch+a*this.roll)
        const rate=(this.hubs[i]-old[i])/dt-(this.vy+b*this.vp+a*this.vr)
        const force=(gap*stiff+gap**3*cubic+rate*damp)/4
        lift+=force;nose+=force*b;lean+=force*a
      }
      this.vy+=lift*h
      this.vp+=(nose/.5+this.push*pitchKick)*h
      this.vr+=(lean/.27+turn*this.speed*rollKick)*h
      this.y+=this.vy*h;this.pitch+=this.vp*h;this.roll+=this.vr*h
    }
    const wf=mix(78,165,macro),wd=mix(5.2,3.4,macro)
    const driveX=-turn*this.speed*2.4-this.vr*1.8-this.roll*2.2
    const driveZ=-this.push*1.35-this.vp*1.6-this.vy*1.2-this.speed*.45
    for(let n=0;n<steps;n++){
      this.vwx+=(driveX-this.whipX*wf-this.vwx*wd)*h
      this.vwz+=(driveZ-this.whipZ*wf-this.vwz*wd)*h
      this.whipX=clamp(-.42,this.whipX+this.vwx*h,.42)
      this.whipZ=clamp(-.42,this.whipZ+this.vwz*h,.42)
    }
    const whipGain=mix(.14,1.,macro)
    this.whip=[this.whipX*whipGain,this.whipZ*whipGain]
    for(let i=0;i<4;i++){
      const [a,b]=this.offset(i),hub=this.hubs[i]-R
      const gap=hub-(this.y+b*this.pitch+a*this.roll)
      const shift=this.push*.06*(i<2?-1:1)
      this.loads[i]=clamp(.35,1+gap*14+shift,1.75)
    }
  }
  matrix(){
    const a=sin(this.yaw),b=cos(this.yaw),p=sin(this.pitch),q=cos(this.pitch),r=sin(this.roll),s=cos(this.roll)
    const x=[b,0,-a],y=[-a*p,q,-b*p],z=[a*q,p,b*q]
    return [...x.map((v,i)=>v*s+y[i]*r),0,...y.map((v,i)=>v*s-x[i]*r),0,...z,0,this.x,this.y,this.z,1]
  }
  wheels(){
    return this.hubs.flatMap((y,i)=>{
      const [x,z]=this.place(i),yaw=this.yaw+(i<2?this.steer:0)
      return [x,y,z,this.spin,sin(yaw),cos(yaw),this.speed,Math.max(0,waterline(z)-(y-R))]
    })
  }
}
