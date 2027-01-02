// Arc length in metres along the centre of the glass. One shared source of
// geometry for the mesh, suspension and camera. No renderer dependencies.
const {sin,cos,max,min,floor}=Math;
const smooth=(s,a,b)=>{const x=max(0,min(1,(s-a)/(b-a)));return x*x*(3-2*x)};
const rad=Math.PI/180;
export const FINISH=4900;
export const GAP=[3582,3762];
// Longitudinal spacing of the glass joints. Lane width stays at 3 m.
export const SEAM_STEP=2;
// Two short panels bridge each odd-metre boundary of the storm and
// landing ribbons. The same phase drives the mesh, sound and vibration.
const shortPairs=[2148,2229,2298,2307,2460,2541,2616,2619,3918,3921];
const pairLength=3, savedPerPair=2*SEAM_STEP-pairLength;
const shortRows=shortPairs.map((s,i)=>(s+i*savedPerPair)/SEAM_STEP);
export function panelPhase(s){
  if(s<shortPairs[0])return s/SEAM_STEP;
  let i=shortPairs.length-1;
  while(shortPairs[i]>s)i--;
  const d=s-shortPairs[i];
  return d<pairLength?shortRows[i]+2*d/pairLength:(s+(i+1)*savedPerPair)/SEAM_STEP;
}
export function panelStart(index){
  if(index<shortRows[0])return index*SEAM_STEP;
  let i=shortRows.length-1;
  while(shortRows[i]>index)i--;
  const d=index-shortRows[i];
  return d<2?shortPairs[i]+d*pairLength/2:index*SEAM_STEP-(i+1)*savedPerPair;
}
// The strike removes full panels, except for pieces held by the corner
// clamps. A single fracture plan drives the suspension, Jolt and render.
function fracture(m){
  let seed=93001+m.index*274007;
  const roll=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const {s0,s1,t0,t1}=m;
  const rim=[],wedges=[];
  Object.defineProperties(m,{rim:{value:rim},wedges:{value:wedges}});
  const corners=[[s0,t0],[s0,t1],[s1,t1],[s1,t0]];
  const along=([s,t],[a,b],l)=>[s+Math.sign(a-s)*l,t+Math.sign(b-t)*l];
  const shelf=(a,b,c)=>{
    const u=b[0]-a[0],v=b[1]-a[1],x=c[0]-b[0],y=c[1]-b[1],z=a[0]-c[0],w=a[1]-c[1];
    wedges.push({a,b,c,l1:Math.hypot(u,v),l2:Math.hypot(x,y),l3:Math.hypot(z,w)});
  };
  const edge=(a,b)=>{
    const length=Math.hypot(b[0]-a[0],b[1]-a[1]);
    if(length>.001)rim.push({a,b,ds:(b[1]-a[1])/length,dt:(a[0]-b[0])/length});
  };
  const bevels=corners.map((pivot,k)=>{
    const [s,t]=pivot;
    if(Math.abs(t)===10.5)return [pivot,pivot];
    const a=along(pivot,corners[(k+3)%4],.62+roll()*1.19);
    const b=along(pivot,corners[(k+1)%4],.55+roll()*1.42);
    const segment=(u,r)=>[(a[0]*(1-u)+b[0]*u-s)*r+s,(a[1]*(1-u)+b[1]*u-t)*r+t];
    const cuts=[a,segment(.21+roll()*.21,.64+.53*roll()),segment(.6+roll()*.22,.71+.5*roll()),b];
    for(let i=1;i<cuts.length;i++){
      shelf(pivot,cuts[i-1],cuts[i]);edge(cuts[i-1],cuts[i]);
    }
    return [a,b];
  });
  for(let i=0;i<4;i++){
    const a=bevels[i][1],b=bevels[(i+1)%4][0];
    if(a[1]===b[1]&&Math.abs(a[1])===10.5)continue;
    const d=Math.hypot(b[0]-a[0],b[1]-a[1]),us=(b[0]-a[0])/d,ut=(b[1]-a[1])/d;
    const at=(x,h=0)=>[a[0]+us*x+ut*h,a[1]+ut*x-us*h];
    let from=a,x=.23+roll()*1.52;
    while(x<d-1.15){
      const span=min(d-x-.25,.37+roll()*1.06);
      const p=at(x),q=at(x+span*(.09+.82*roll()),.18+.54*roll()**1.47),r=at(x+span);
      edge(from,p);edge(p,q);edge(q,r);
      shelf(p,q,r);
      x+=span+.55+roll()*2.68;
      from=r;
    }
    edge(from,b);
  }
  return m;
}
export function retained(m,s,t,r=0){
  for(let i=0;i<m.wedges.length;i++){
    const {a,b,c,l1,l2,l3}=m.wedges[i];
    if((b[0]-a[0])*(t-a[1])-(b[1]-a[1])*(s-a[0]) < -l1*r)continue;
    if((c[0]-b[0])*(t-b[1])-(c[1]-b[1])*(s-b[0]) < -l2*r)continue;
    if((a[0]-c[0])*(t-c[1])-(a[1]-c[1])*(s-c[0]) >= -l3*r)return true;
  }
  return false;
}
// Far and right limits are exclusive. Paired impacts leave a clear lane.
export const METEORS=[
  [2151,2157,2,5,.87],[2229,2238,4,7,1.1],[2301,2307,0,3,.69],
  [2376,2388,3,6,1.37],[2454,2463,1,4,1.16],
  [2535,2541,0,2,.52],[2535,2541,5,7,.68],
  [2610,2619,2,5,1.08],[2682,2688,5,7,.8],[2760,2772,3,7,1.45]
].map(([s0,s1,i0,i1,r],index)=>{
  const t0=-10.5+3*i0,t1=-10.5+3*i1;
  return fracture({s0,s1,t0,t1,i0,i1,r,s:(s0+s1)*.5,t:(t0+t1)*.5,index});
});
export const SPIRAL=[1250,2050],PERIOD=(SPIRAL[1]-SPIRAL[0])/3;
export const SHORTCUT=[1500,1698];
export const FORK=[3000,3330];

// Tangent angle changes measured along the centre line. At each shoulder
// the curvature itself eases from zero to its steady value. These matching
// derivatives avoid angular jerks at the transitions to the helix.
const turns=[
  // start, end, shoulder length, heading change
  [ 328, 570, 68,-62],
  [ 515, 722, 51,-70],
  [ 722, 859, 49, 70],
  [ 859,1049, 64,-95],
  [1049,1250, 56, 67],
  [1206,2094, 44,360*844/PERIOD],
  [2050,2295, 54, 57],
  [2240,2460, 60, 75],
  [2460,2645, 55,-60],
  [2590,2800, 57,-49.4],
  [2800,2940, 48, 22],
  [3012,3418,104,-97],
  [3780,4000, 70, 53],
  [4000,4220, 67,-54],
  [4220,4430, 70, 62],
  [4430,4640, 75,-31],
  [4640,4840, 65,  5]
];
const banks=[
  [315,395,669,735,-18],[508,605,656,710,-4],
  [708,770,810,871,25],[850,924,983,1054,-28],
  [1044,1118,2110,2190,22],[1178,1249,2047,2110,13],
  [2110,2190,2390,2475,22],[2440,2516,2730,2810,-20],
  [2830,3030,3290,3490,180],
  [3768,3844,3947,4012,19],[3990,4057,4153,4232,-20],
  [4208,4290,4360,4442,22],[4418,4505,4565,4652,-14],
  [4628,4705,4775,4852,4]
];
function integral(x){return x*x*x*(1-.5*x)}
function arc(x,d,e){
  if(x<=0)return 0;
  if(x>=d)return 1;
  if(x<e)return e*integral(x/e)/(d-e);
  if(x>d-e)return 1-e*integral((d-x)/e)/(d-e);
  return (x-.5*e)/(d-e);
}

// Signed heading to the right, elevation above horizontal, clockwise bank.
function frame(s){
  const turn=smooth(s,102,328);
  let az=48*turn;
  let pitch=-22.5-4.5*smooth(s,5,89)+8*smooth(s,119,225)+5*smooth(s,252,362);
  let bank=13*(smooth(s,90,165)-smooth(s,248,337));
  if(s>315){
    for(let i=0;i<turns.length;i++){
      const t=turns[i],a=t[0],b=t[1],e=t[2];
      if(s<a)break;
      az+=t[3]*arc(s-a,b-a,e);
    }
    for(let i=0;i<banks.length;i++){
      const t=banks[i];
      if(s<t[0])break;
      if(s<t[3])bank+=t[4]*(smooth(s,t[0],t[1])-smooth(s,t[2],t[3]));
    }
    const helix=Math.asin(-12/PERIOD)/rad;
    pitch+=18*smooth(s,375,570)-14*smooth(s,630,810)+17*smooth(s,853,1019)
      +(helix-7)*smooth(s,1076,1230)+(-13-helix)*smooth(s,2060,2190)
      +17*smooth(s,2250,2440)-15*smooth(s,2505,2695)+11*smooth(s,2710,2840)
      -24*smooth(s,2720,3020)+6*smooth(s,3310,3480)+8*smooth(s,3810,3950)-8*smooth(s,3950,4150)
      +4*smooth(s,4220,4410)-4*smooth(s,4480,4630)
      -13*(smooth(s,380,520)-smooth(s,1100,1250))
      -10*(smooth(s,1080,1175)-smooth(s,1195,1250))
      -8*(smooth(s,2050,2108)-smooth(s,2140,2200))
      +6*smooth(s,3510,3582)-12*smooth(s,3582,3650)
      +18*smooth(s,3670,3762)-12*smooth(s,3770,3910);
  }
  // Lift the crossing clear of the near bend when seen from the dock.
  pitch+=22*(smooth(s,2540,2810)-smooth(s,2850,3000));
  pitch+=3*(smooth(s,2800,3090)-smooth(s,3230,3470));
  pitch+=23*(smooth(s,2050,2280)-smooth(s,2450,2720));
  return [az*rad,pitch*rad,bank*rad];
}
function forkGap(s){return 6.5*(smooth(s,3000,3065)-smooth(s,3265,3330))}
function landingGap(s){return 2.5*(1-smooth(s,3858,3921))}
export function width(s){
  if(s<400)return 21-2*smooth(s,75,184);
  if(s<2050)return 19+1.5*smooth(s,421,556)-3.7*smooth(s,1020,1220);
  if(s<2850)return 16.8+4.2*smooth(s,2050,2110);
  if(s<3582)return 21+forkGap(s);
  return 21+(s<3762?0:landingGap(s));
}
export function bands(s){
  if(s>GAP[0]&&s<GAP[1])return [];
  const h=width(s)*.5;
  if(s>=3000&&s<3330){
    const d=forkGap(s)*.5;
    return [[-h,4.5-d],[4.5+d,h]];
  }
  if(s>=3762&&s<3921){
    const d=landingGap(s)*.5;
    return [[-h,1.5-d],[1.5+d,h]];
  }
  return [[-h,h]];
}
// Allocation-free guide for tyre rays and lip collisions, including the
// gradually separating sides of the two splits.
export function bounds(s,t,out={}){
  const h=width(s)*.5;
  let left=-h,right=h;
  if(s>=3000&&s<3330){
    const d=forkGap(s)*.5;
    if(t<4.5)right=4.5-d;else left=4.5+d;
  }else if(s>3582&&s<3762)left=h,right=-h;
  else if(s>=3762&&s<3921){
    const d=landingGap(s)*.5;
    if(t<1.5)right=1.5-d;else left=1.5+d;
  }
  out.left=left;out.right=right;
  return out;
}
const supportSpan={};
export function supports(s,t,holes){
  const span=bounds(s,t,supportSpan);
  if(t<span.left||t>span.right)return false;
  if(holes&&s>=2151&&s<=2772){
    for(let i=holes.length-1;i>=0;i--){
      const m=holes[i];
      if(s>=m.s0&&s<m.s1&&t>=m.t0&&t<m.t1)return retained(m,s,t);
    }
  }
  return true;
}

// Tabulate the integral once. Interpolate whole frames, with positions
// integrated at midpoints so the ribbon has no joint or derivative jumps.
const step=.5, origin=-100, end=5300, stride=16;
const count=1+(end-origin)/step;
const path=new Float64Array(count*stride);
{
  let x=0,y=0,z=-origin;
  for(let i=0;i<count;i++){
    const s=origin+i*step,j=i*stride;
    const [a,p,b]=frame(s),[m,d]=frame(s-step*.5);
    if(i){x+=step*sin(m)*cos(d);y+=step*sin(d);z-=step*cos(m)*cos(d)}
    const sa=sin(a),ca=cos(a),sp=sin(p),cp=cos(p),sb=sin(b),cb=cos(b);
    path[j]=x; path[j+1]=y; path[j+2]=z;
    path[j+3]=sa*cp; path[j+4]=sp; path[j+5]=-ca*cp;
    path[j+6]=ca*cb+sa*sp*sb; path[j+7]=-cp*sb; path[j+8]=sa*cb-ca*sp*sb;
    path[j+9]=ca*sb-sa*sp*cb; path[j+10]=cp*cb; path[j+11]=sa*sb+ca*sp*cb;
    path[j+12]=b;
    path[j+13]=a;
  }
  const home=-origin/step*stride,dx=path[home],dy=path[home+1],dz=path[home+2];
  let previous=path[13];
  for(let j=0;j<path.length;j+=stride){
    path[j]-=dx;path[j+1]-=dy;path[j+2]-=dz;
    const a=max(0,j-stride),b=min(path.length-stride,j+stride);
    const fwd=path[j+13];
    path[j+13]=(path[b+13]-previous)/(2*step);
    previous=fwd;
    // Differentiate the basis itself so loaded tyres use the same chord
    // and normal as the render mesh, even across a banking transition.
    for(let k=0;k<3;k++){
      path[j+14]+=(path[b+3+k]-path[a+3+k])*path[j+6+k]/(2*step);
      path[j+15]+=(path[b+6+k]-path[a+6+k])*path[j+9+k]/(2*step);
    }
  }
}
function mix(i,k){return path[i]+k*(path[i+stride]-path[i])}
export function at(s,t=0,out={}){
  const q=max(0,min(count-1,(s-origin)/step)),i=min(count-2,floor(q)),k=q-i,j=i*stride;
  out.fx=mix(j+3,k);out.fy=mix(j+4,k);out.fz=mix(j+5,k);
  out.rx=mix(j+6,k);out.ry=mix(j+7,k);out.rz=mix(j+8,k);
  // One Newton normalization step removes the chord's tiny length error
  // without a square root on each of the 24 wheel queries per substep.
  if(k>0&&k<1){
    const fv=1.5-.5*(out.fx*out.fx+out.fy*out.fy+out.fz*out.fz);
    out.fx*=fv;out.fy*=fv;out.fz*=fv;
    const d=out.fx*out.rx+out.fy*out.ry+out.fz*out.rz;
    out.rx-=out.fx*d;out.ry-=out.fy*d;out.rz-=out.fz*d;
    const rv=1.5-.5*(out.rx*out.rx+out.ry*out.ry+out.rz*out.rz);
    out.rx*=rv;out.ry*=rv;out.rz*=rv;
  }
  out.ux=out.ry*out.fz-out.rz*out.fy;
  out.uy=out.rz*out.fx-out.rx*out.fz;
  out.uz=out.rx*out.fy-out.ry*out.fx;
  out.x=mix(j,k)+t*out.rx;out.y=mix(j+1,k)+t*out.ry;out.z=mix(j+2,k)+t*out.rz;
  out.half=width(s)*.5; out.bank=mix(j+12,k);out.curv=mix(j+13,k);
  // Offset ribbons change length and slope. Projecting F+tR' into the
  // centreline's forward/up plane gives their exact differential frame.
  out.bend=mix(j+14,k);
  out.twist=mix(j+15,k);
  const l=1-out.bend*t,h=out.twist*t;
  out.scale=Math.sqrt(l*l+h*h);
  if(h){
    const c=l/out.scale,d=h/out.scale,x=out.fx,y=out.fy,z=out.fz;
    out.fx=x*c+d*out.ux;out.fy=y*c+d*out.uy;out.fz=z*c+d*out.uz;
    out.ux=out.ux*c-d*x;out.uy=out.uy*c-d*y;out.uz=out.uz*c-d*z;
  }
  return out;
}

// A kart that has passed over the kerb is no longer constrained to the
// ribbon. Carry the release basis along its ballistic path. Callers use the
// usual position + h*up expression for both supported and free-flight karts.
export function pose(c,out={},body=true){
  const p=c.freeFrame;
  if(!c.fall||!p?.active){
    at(c.s,c.t,out);
    if(body&&c.heave){
      out.x+=out.ux*c.heave;out.y+=out.uy*c.heave;out.z+=out.uz*c.heave;
    }
    return out;
  }
  Object.assign(out,p);
  if(c.tumble){
    const o=c.tumble.p;
    out.x=o.x-p.ux*c.h;out.y=o.y-p.uy*c.h;out.z=o.z-p.uz*c.h;
    return out;
  }
  const t=c.fall,dy=p.height-c.h,drop=4.905*t*t;
  const g=orbit(c.fallStart+c.v*t/3,freeFallNormal);
  out.x=p.x+p.vx*t+p.ux*dy-g.x*drop;
  out.y=p.y+p.vy*t+p.uy*dy-g.y*drop;
  out.z=p.z+p.vz*t+p.uz*dy-g.z*drop;
  return out;
}
const freeFallNormal={};
// Orientation of local vertical over the climb from the last turn of
// the helix to the inverted deck. Landing and fall use the same moving
// observer as the ground map. The acceleration from the deck is separate.
export function orbit(s,out={},amplitude=38){
  if(s<=2030||s>=3000){
    out.x=out.z=out.angle=out.azimuth=0;out.y=1;
    return out;
  }
  const tilt=rad*amplitude*(smooth(s,2030,2360)-smooth(s,2800,3000));
  const az=rad*(42+95*smooth(s,2125,2430)-87*smooth(s,2460,2780));
  out.x=-sin(az)*sin(tilt);out.y=cos(tilt);out.z=cos(az)*sin(tilt);
  out.angle=tilt;out.azimuth=az;
  return out;
}
