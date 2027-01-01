const K=2*Math.PI/64,{sin,cos,abs,exp,PI}=Math
const ease=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
const mix=(a,b,t)=>a+(b-a)*t

// Mirrors common.wgsl so the tires ride the terrain the GPU draws.
export const path=z=>1.9*sin(2*K*z)+.55*sin(5*K*z+1)
const rise=z=>.15*sin(3*K*z)+.04*sin(7*K*z+2)
const pond=z=>{const a=5*K*z+1.2;return [sin(a),(Math.round(a/(2*PI)-.25)*2*PI+PI/2-1.2)/(5*K)]}
export function ground(x,z){
  const o=x-path(z),a=abs(o),[wet,middle]=pond(z),b=Math.max(0,a-1.45),bank=b*b/(b+.55)
  return mix(rise(z),rise(middle),ease(.1,.75,wet))
    +.8*(1-exp(-.5*bank))*(1+.3*sin(x*.53+4*K*z))+.035*bank
    -.036*exp(-((abs(a-.47+.022*sin(41*K*z)+.012*sin(97*K*z+x))/.145)**2.8))
    +(.008+.007*sin(67*K*z+2*x))*exp(-(((a-.69)/.09)**2))+.009*exp(-(((a-.24)/.09)**2))+.014*ease(.78,1.08,a)
    +.016*sin(3.1*x+19*K*z)+.012*sin(5.3*x-31*K*z)+.007*sin(8.7*x+57*K*z)
}
export const waterline=z=>{const [wet,middle]=pond(z);return mix(rise(z),rise(middle),ease(.1,.75,wet))+mix(-.026,-.008,ease(0,.4,wet))+.008*sin(23*K*z+1)}
const clump=(x,z)=>{const a=abs(x-path(z));return exp(-(((a-.69)/.13)**2))+.6*exp(-(((a-.22)/.1)**2))}

let seed=171
const random=()=>(seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
const between=(a,b)=>a+random()*(b-a)
const pick=list=>list[Math.floor(random()*list.length)]

function halfWidth(kind,t){
  if(kind===0)return .46*sin(PI*t**.85)**.8*(1+.035*sin(t*70))
  if(kind===1)return .40*sin(PI*t**.8)**.65*(1+.3*sin(t*25-1))
  return .52*sin(PI*t**.62)*(1+.05*sin(t*90))
}
// Draws a leaf from its stem at x=-1 to its tip at x=1.
function leafPath(c,kind){
  c.beginPath()
  if(kind===2){
    const tips=[[0,1],[.33,.5],[.62,.6],[.95,.98],[1.3,.5],[1.62,.58],[2.0,.74],[2.55,.36],[PI,.30]]
    const at=(a,r)=>[cos(a)*r*.98-.05,sin(a)*r*.98]
    const all=[...tips,...tips.slice(1,-1).reverse().map(([a,r])=>[-a,r])]
    all.forEach(([a,r],i)=>{
      const [x,y]=at(a,r)
      if(i)c.lineTo(x,y);else c.moveTo(x,y)
    })
    c.closePath()
    return
  }
  const k=kind===3?2:kind
  c.moveTo(-.86,0)
  for(let i=1;i<=30;i++)c.lineTo(-.86+1.84*i/30,halfWidth(k,i/30))
  for(let i=29;i>=0;i--)c.lineTo(-.86+1.84*i/30,-halfWidth(k,i/30))
  c.closePath()
}
function leaf(c,x,y,size,turn,kind,fill,vein,squash=1){
  c.save();c.translate(x,y);c.rotate(turn);c.scale(size,size*squash)
  c.lineWidth=.045;c.strokeStyle=vein;c.beginPath();c.moveTo(-1.12,.03);c.lineTo(-.8,0);c.stroke()
  leafPath(c,kind);c.fillStyle=fill;c.fill()
  c.save();c.clip()
  const shade=c.createLinearGradient(0,-.6,0,.6)
  shade.addColorStop(0,'#fff3');shade.addColorStop(.49,'#fff0');shade.addColorStop(.51,'#0003');shade.addColorStop(1,'#0001')
  c.fillStyle=shade;c.fillRect(-1,-1,2,2)
  c.lineWidth=.03;c.beginPath();c.moveTo(-1,0);c.lineTo(.95,0);c.stroke()
  c.lineWidth=.016;c.beginPath()
  if(kind===2)for(const a of [.95,2,-.95,-2]){c.moveTo(-.15,0);c.lineTo(cos(a)*.9,sin(a)*.9)}
  else for(let t=-.7;t<.75;t+=.2){c.moveTo(t,0);c.lineTo(t+.3,.42);c.moveTo(t,0);c.lineTo(t+.3,-.42)}
  c.stroke();c.restore();c.restore()
}
function sheet(w,h){
  const canvas=document.createElement('canvas')
  canvas.width=w;canvas.height=h
  return [canvas,canvas.getContext('2d')]
}
// Red stores brightness and green stores a hue offset.
const code=(light,hue)=>`rgb(${Math.round(light*255)},${Math.round(hue*255)},0)`

function paintSprays(){
  const [canvas,c]=sheet(2048,1024)
  for(let n=0;n<2;n++){
    c.save();c.beginPath();c.rect(n*1024,0,1024,1024);c.clip();c.translate(n*1024+512,512)
    const twigs=[]
    for(let i=0;i<9;i++){
      const a=i/9*2*PI+between(-.3,.3),l=between(290,430)
      twigs.push([a,l]);c.strokeStyle=code(.16,.3);c.lineWidth=5
      c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(cos(a+.2)*l*.5,sin(a+.2)*l*.5,cos(a)*l,sin(a)*l);c.stroke()
    }
    for(let layer=0;layer<4;layer++)for(const [a,l] of twigs)for(let r=.12;r<1.04;r+=.095){
      if(random()<.1)continue
      const side=random()<.5?-1:1,x=cos(a)*l*r+between(-92,92),y=sin(a)*l*r+between(-92,92)
      leaf(c,x,y,between(24,40),a+side*between(.35,1.2),n?0:pick([0,3,0,2]),
        code(.38+.15*layer+random()*.17,random()),code(.27+.12*layer,.4),between(.55,1))
    }
    c.restore()
  }
  return canvas
}
function paintLeaves(){
  const [canvas,c]=sheet(1024,256)
  for(let i=0;i<4;i++){
    leaf(c,i*256+132,128,112,0,i,code(.82,.5),code(.5,.3))
    c.globalCompositeOperation='source-atop'
    for(let k=0;k<26;k++){
      c.fillStyle=code(random()*.35,random()).replace('rgb','rgba').replace(')',',.3)')
      c.beginPath();c.arc(i*256+random()*256,random()*256,random()**3*26+1,0,7);c.fill()
    }
    c.globalCompositeOperation='source-over'
  }
  return canvas
}
const autumn=[[110,76,48],[134,96,60],[156,116,72],[180,142,92],[152,118,80],[106,82,60],[82,62,46],[194,164,112],[118,74,46]]
function paintLitter(){
  const [canvas,c]=sheet(2048,2048)
  c.fillStyle='#241b14';c.fillRect(0,0,2048,2048)
  const total=8400
  for(let i=0;i<total;i++){
    const t=i/total,x=random()*2048,y=random()*2048,size=between(25,46),turn=random()*7,kind=pick([0,0,1,3,0,1])
    const tint=pick(autumn),glow=(.42+.5*t)*between(.78,1.12),squash=between(.5,1)
    const fill=`rgb(${tint.map(v=>Math.min(255,v*glow)).join()})`,vein=`rgb(${tint.map(v=>v*glow*.66).join()})`
    for(const dx of [-2048,0,2048])for(const dy of [-2048,0,2048]){
      const X=x+dx,Y=y+dy
      if(X<-80||X>2128||Y<-80||Y>2128)continue
      c.globalAlpha=.3;leaf(c,X+5,Y+8,size*1.05,turn,kind,'#0a0502','#0a0502',squash)
      c.globalAlpha=1;leaf(c,X,Y,size,turn,kind,fill,vein,squash)
    }
  }
  return canvas
}
// The left half is a fern frond and the right half is a blade of grass.
function paintFronds(){
  const [canvas,c]=sheet(512,1024)
  c.strokeStyle=code(.45,.5);c.lineWidth=6
  c.beginPath();c.moveTo(128,1024);c.lineTo(128,20);c.stroke()
  for(let i=0;i<27;i++){
    const t=i/27,y=985-t*960,l=118*sin(PI*Math.min(1,.16+t*.86))**.75
    for(const side of [-1,1]){
      c.save();c.translate(128,y);c.scale(side,1);c.rotate(-.34)
      for(let k=0;k<9;k++){
        const u=k/9
        c.fillStyle=code(.55+random()*.35,random())
        c.beginPath();c.ellipse(l*(u+.06),0,l*.06,11.5*(1-u*.8),.3,0,7);c.fill()
      }
      c.restore()
    }
  }
  const blade=c.createLinearGradient(256,0,512,0)
  blade.addColorStop(.3,code(.55,.4));blade.addColorStop(.5,code(.95,.6));blade.addColorStop(.7,code(.6,.4))
  c.fillStyle=blade;c.beginPath();c.moveTo(310,1024)
  c.quadraticCurveTo(330,350,384,0);c.quadraticCurveTo(438,350,458,1024);c.fill()
  return canvas
}

// A tileable patch of crumbly loam. Red and green hold the surface normal and blue holds height.
function paintLoam(){
  const N=512,height=new Float32Array(N*N),wrap=v=>(v+N)%N
  for(const [cells,gain] of [[12,.5],[40,.3],[128,.2]]){
    const knots=Float32Array.from({length:cells*cells},random),at=(x,y)=>knots[(y%cells)*cells+x%cells]
    for(let y=0;y<N;y++)for(let x=0;x<N;x++){
      const u=x/N*cells,v=y/N*cells,i=u|0,j=v|0,s=ease(0,1,u-i),t=ease(0,1,v-j)
      height[y*N+x]+=gain*mix(mix(at(i,j),at(i+1,j),s),mix(at(i,j+1),at(i+1,j+1),s),t)
    }
  }
  for(let n=0;n<2400;n++){
    const cx=random()*N|0,cy=random()*N|0,r=2+random()**3*10,lift=r*between(.012,.03),long=between(.7,1.4)
    for(let y=-15;y<=15;y++)for(let x=-15;x<=15;x++){
      const q=(x*x/long+y*y*long)/(r*r)
      if(q<1)height[wrap(cy+y)*N+wrap(cx+x)]+=lift*Math.sqrt(1-q)
    }
  }
  const [low,high]=height.reduce(([a,b],h)=>[Math.min(a,h),Math.max(b,h)],[Infinity,-Infinity])
  const [canvas,c]=sheet(N,N),image=c.createImageData(N,N)
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const dx=(height[y*N+wrap(x+1)]-height[y*N+wrap(x-1)])*5.5,dy=(height[wrap(y+1)*N+x]-height[wrap(y-1)*N+x])*5.5
    const l=Math.hypot(dx,dy,1)
    image.data.set([127.5-dx/l*127.5,127.5-dy/l*127.5,(height[y*N+x]-low)/(high-low)*255,255],(y*N+x)*4)
  }
  c.putImageData(image,0,0)
  return canvas
}

export function grove(){
  const wood=[],sprays=[],leaves=[],fronds=[],rocks=[],grit=[],clumps=[]
  const spray=(x,y,z,size,root,tint,lift=.5)=>{
    const a=random()*2*PI,u=between(lift-.7,1)
    sprays.push(x,y,z,size,cos(a),u,sin(a),random()*2*PI,Math.floor(random()*2),tint,root,random())
  }
  const limb=(a,b,root,tint)=>wood.push(...a,...b,root,tint,random(),0)

  const planes=[
    {count:96,from:3.1,to:7,girth:[.085,.24],heights:[.022,.06,.2,.34,.48,.64,.86],branches:2,leaves:3},
    {count:250,from:7,to:15,girth:[.09,.27],heights:[.03,.2,.42,.64,.88],branches:1,leaves:2},
    {count:380,from:15,to:31,girth:[.11,.32],heights:[.04,.4,.86],branches:0,leaves:0}
  ]
  for(const plane of planes)for(let i=0;i<plane.count;i++){
    const root=random()*64,side=i%2?1:-1
    const x=path(root)+side*between(plane.from,plane.to),y=ground(x,root)-.1
    const w=mix(plane.girth[0],plane.girth[1],random()**1.6),h=between(11,18),tint=random(),hue=random()
    const leanX=between(-.7,.7),leanZ=between(-.7,.7)
    let last=[x,y,root,w*1.75]
    for(const [j,t] of plane.heights.entries()){
      const next=[x+t*leanX+between(-.07,.07)*t*3,y+t*h,root+t*leanZ,w*(j?1-.62*t:1.22)]
      limb(last,next,root,tint)
      if(j>=2)for(let b=0;b<plane.branches;b++){
        const a=random()*2*PI,d=between(.6,2.1),up=between(.8,2.4)
        const elbow=[next[0]+cos(a)*d*.5,next[1]+up*.45,next[2]+sin(a)*d*.5,w*.13]
        const tip=[next[0]+cos(a+.25)*d,next[1]+up,next[2]+sin(a+.25)*d,.008]
        limb([...next.slice(0,3),w*.24],elbow,root,tint);limb(elbow,tip,root,tint)
        for(let k=0;k<plane.leaves;k++){
          const u=between(.4,1.1)
          spray(mix(next[0],tip[0],u)+between(-.5,.5),mix(next[1],tip[1],u)+between(-.35,.4),
            mix(next[2],tip[2],u)+between(-.5,.5),between(.22,.46),root,hue*.6+random()*.4)
        }
      }
      last=next
    }
    if(plane===planes[0])for(let k=0;k<6;k++){
      const a=k/6*2*PI+between(-.4,.4),reach=w*between(2.2,4.4)
      let from=[x+cos(a)*w*.8,y+w*.75,root+sin(a)*w*.8,w*.42]
      for(const t of [.35,.68,1]){
        const X=x+cos(a+.3*t)*(w+reach*t),Z=root+sin(a+.3*t)*(w+reach*t)
        const to=[X,ground(X,Z)+w*.16*(1-t)-.03*t,Z,w*.3*(1.08-t)]
        limb(from,to,root,tint);from=to
      }
    }
  }
  for(let i=0;i<620;i++){
    const root=random()*64,side=i%2?1:-1,x=path(root)+side*between(3,19),y=ground(x,root),h=between(.6,2.3),tint=random(),hue=random()
    for(let s=0;s<3;s++)limb([x,y-.05,root,.018],[x+between(-.5,.5),y+h*between(.6,1),root+between(-.5,.5),.004],root,tint)
    for(let k=0;k<h*4;k++){
      const t=between(.2,1),r=(1.1-t*.5)*h*.3
      spray(x+between(-r,r),y+h*t,root+between(-r,r),between(.13,.27),root,hue*.6+random()*.4,.9)
    }
  }
  for(let i=0;i<46000;i++){
    const z=random()*64,r=random(),side=random()<.5?-1:1
    const o=side*(r<.16?between(0,1):r<.76?.7+1.9*random()**1.15:between(2.5,11)),x=path(z)+o
    if(abs(abs(o)-.47)<.17&&random()<.93||abs(o)<.76&&random()<.5)continue
    leaves.push(x,ground(x,z)+.022*clump(x,z)+between(.003,.022),z,between(.056,.104),random()*2*PI,between(-.34,.34),between(-.34,.34),between(.15,1),
      pick([0,0,1,3]),random(),0,random())
  }
  for(let i=0;i<70;i++)leaves.push(between(-7,7),random()*6,random()*64,between(.04,.07),random()*6.28,0,0,1,pick([0,1,3]),random(),1,random())
  for(let i=0;i<150;i++){
    const z=random()*64,o=(i%2?1:-1)*(2.1+random()**1.5*8),x=path(z)+o,y=ground(x,z)-.02,size=between(.3,.72)
    const id=clumps.length/8
    clumps.push(x,z,0,0,0,0,0,0)
    for(let k=0,n=6+random()*5;k<n;k++)
      fronds.push(x+between(-.05,.05),y,z+between(-.05,.05),size*between(.7,1.1),k/n*2*PI+between(-.3,.3),between(.75,1.35),id,.11,random()*.5,z,random()<.8?1:0,random())
  }
  for(let i=0;i<110;i++){
    const z=random()*64,o=(i%2?1:-1)*between(1.6,6),x=path(z)+o,y=ground(x,z)-.02
    const id=clumps.length/8
    clumps.push(x,z,0,0,0,0,0,0)
    for(let k=0;k<6;k++)fronds.push(x+between(-.09,.09),y,z+between(-.09,.09),between(.1,.28),random()*2*PI,between(1.5,2.6),id,.022,random()*.4,z,1,random())
  }
  const rock=(list,o,z,size,flat)=>{
    const x=path(z)+o
    list.push(x,ground(x,z)-size*.06,z,size,between(.85,1.45),between(.45,flat),between(.8,1.3),random()*7,random()*40,z,random(),0)
  }
  for(let i=0;i<190;i++){
    const size=.095+random()**2*.3,o=(i%2?1:-1)*(.74+size*1.2+random()**2*3.2),z=random()*64
    rock(rocks,o,z,size,.9)
    for(let k=0;k<3;k++){
      const small=size*between(.22,.5)
      rock(rocks,o+between(-1,1)*size*1.3,z+between(-1,1)*size*1.6,small,.9)
    }
  }
  for(let i=0;i<5200;i++){
    const o=(i%2?1:-1)*random()**.8*1.35
    rock(grit,o,random()*64,.012+random()**3*(abs(abs(o)-.47)<.18?.018:.046),.8)
  }
  const noise=new Uint8Array(65536)
  for(let i=0;i<65536;i++)noise[i]=random()*256
  const pack=list=>new Float32Array(list)
  return {wood:pack(wood),sprays:pack(sprays),leaves:pack(leaves),fronds:pack(fronds),rocks:pack(rocks),grit:pack(grit),clumps:pack(clumps),noise,
    sheets:{sprays:paintSprays(),leaves:paintLeaves(),litter:paintLitter(),fronds:paintFronds(),loam:paintLoam()}}
}

// A sphere made from a subdivided octahedron. The vertex shader chips it into a rock.
export function pebble(detail=3){
  const out=[]
  const unit=v=>{const l=Math.hypot(...v);return v.map(x=>x/l)}
  const half=(a,b)=>unit(a.map((x,i)=>x+b[i]))
  const split=(a,b,c,n)=>{
    if(!n){out.push(...a,...b,...c);return}
    const ab=half(a,b),bc=half(b,c),ca=half(c,a)
    split(a,ab,ca,n-1);split(ab,b,bc,n-1);split(ca,bc,c,n-1);split(ab,bc,ca,n-1)
  }
  for(const x of [-1,1])for(const y of [-1,1])for(const z of [-1,1])split([x,0,0],[0,y,0],[0,0,z],detail)
  return new Float32Array(out)
}
