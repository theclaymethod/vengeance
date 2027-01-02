// The fingers curl around the *actual* 18.5 mm rim. Each seam is sewn to
// the same surface as its knuckle, even as the cloth flattens on contact.
import {S,sides,tau,color} from './racerMesh.js';
const {sin,cos,sqrt,hypot,max,min,floor,exp,abs}=Math;
const cover=color(0xe9e7de,.84,.012,1);
const seam=color(0xa6a295,.87,.013,1);
const cord=color(0xd4cfba,.82,.012,1);
const suede=color(0x939795,.88,.02,1,1);
const grip=color(0x656c70,.77,.022,1);
const gauss=x=>exp(-x*x);
const arc=(steps,fn)=>Array.from({length:steps+1},(_,i)=>fn(i/steps));
const heights=[.040,.0135,-.0138,-.0393],radii=[.0135,.0141,.0131,.0118];
export function compressGrip(P,kind,wheelR) {
  // Include the thumb, facing and knuckle seams in the same contact solve.
  if(kind!==1)return;
  const len=hypot(P.x,P.y),dx=len-wheelR,d=hypot(dx,P.z);
  if(d<.01843){
    const scale=.01843/max(d,.0001),f=(wheelR+dx*scale)/len;
    P.x*=f;P.y*=f;P.z*=scale;
  }
}
export function glove(F,G,s,wheelR){
  const {near,mid,v}=F,{ball,bend,tube}=G;
  const at=(x,y,z)=>[s*(wheelR+x),y,z];
  if(!mid){
    ball(S.cloth,...at(.018,0,.042),.046,.058,.05,18);
    ball(S.cloth,...at(.017,0,0),.042,.069,.044,14);
    return;
  }
  const C=v(),R=v(),U=v(),T=v(),P=v(),A=v(),B=v();
  // Palm and non-slip facing, joined to an independently flexed thumb.
  ball(cover,...at(.015,.0,.055),.044,.055,.038,20);
  ball(suede,...at(.004,.001,.040),.038,.048,.024,18);
  const thumb=[at(.015,.013,.058),at(-.003,.032,.052),at(-.024,.049,.037),
    at(-.032,.05,.026),at(-.034,.045,.013),at(-.033,.034,.006)];
  bend(t=>t>.68?suede:cover,thumb,[.026,.024,.021,.020,.018,.014],14,3);
  ball(grip,...thumb.at(-1),.014,.015,.014,11);
  if(near) {
    bend(seam,[at(-.011,.038,.034),at(-.032,.053,.032),at(-.045,.048,.024),at(-.05,.04,.012)],.0015,6);
    bend(cord,[at(-.005,.054,.044),at(-.009,.052,.033),at(-.023,.043,.023)],.0012,6);
  }
  for(let j=0;j<4;j++) {
    const r=radii[j],y=heights[j],off=sqrt(wheelR*wheelR-y*y)-wheelR;
    const drift=.0011*(j-1.5),phase=1.7*j+.96*s;
    // The knuckles splay slightly at the back of the hand and converge
    // where the thumb presses on the inside of the wheel.
    const h=(x,z,t=1)=>at(x+off,y+drift*t+.00068*sin(phase+x*93),z);
    const path=[h(.022,.052,1.6),h(.036,.034),h(.036,.012),h(.031,-.009,.8),
      h(.020,-.026,.4),h(.003,-.032,0),h(-.015,-.028,-.18),
      h(-.026,-.016,-.32),h(-.029,-.002,-.4),h(-.026,.009,-.4)];
    function sample(t,out) {
      const w=max(0,min(.999999,t))*(path.length-1),k=floor(w),u=w-k;
      const a=path[max(0,k-1)],b=path[k],c=path[k+1],d=path[min(path.length-1,k+2)];
      for(let i=0;i<3;i++){
        const x=2*a[i]-5*b[i]+4*c[i]-d[i],z=-a[i]+3*b[i]-3*c[i]+d[i];
        out.setComponent(i,b[i]+.5*u*(c[i]-a[i]+u*(x+u*z)));
      }
      return out;
    }
    let ao,material;
    const distal=(a,t)=>t-.542-.019*sin(a+phase)-.008*cos(2*a);
    function point(t,a,lift=0){
      sample(t,C);
      T.subVectors(sample(t+.002,A),sample(t-.002,B)).normalize();
      R.set(-s*T.z,0,s*T.x).normalize();U.crossVectors(T,R);
      const ca=cos(a),sa=sin(a),under=max(0,-ca);
      const cap=distal(a,t),k=t+.013*sin(2*a+phase)+.008*cos(5*t+phase);
      const fold=gauss((k-.196)/.020)+gauss((k-.395)/.019)+gauss((k-.686)/.025);
      const lip=gauss((k-.231)/.026)+gauss((k-.372)/.018)+gauss((k-.651)/.029);
      const crown=1+.127*gauss((t-.126)/.128)+.067*gauss((t-.32)/.071);
      const thread=gauss((abs(a)-.89)/.109);
      const roll=(.093*lip-.165*fold-.059*thread+.028*cos(27*k+3*a+phase))*(1-.43*under);
      const taper=1-.16*gauss((1-t)/.171);
      const dr=r*(crown+roll)*taper+lift;
      const dh=r*(1+roll*.42)*taper+lift;
      P.copy(C).addScaledVector(R,ca*dr).addScaledVector(U,sa*dh);
      const d=hypot(hypot(P.x,P.y)-wheelR,P.z);
      ao=max(.38,min(1,.994+.045*lip-.255*fold-.14*thread-.31*under-.18*sa*sa-.21*gauss((d-.0184)/.0048)));
      material=cap>0?grip:under>.28?suede:cover;
      return P.toArray();
    }
    G.grid(near?14:9,near?42:18,(i,k,u,t)=>{
      const a=tau*(u-.5),position=point(t,a);
      G.vertex(...position,material,a*r,t*.16,ao);
    },'uv');
    ball(grip,...path.at(-1),r*.82,r*.83,r*.81,12);
    if(near){
      for(let k of sides){
        tube(k===s?seam:cord,arc(16,w=>{
          const a=k*(.89+.046*sin(9*w+phase));
          return point(.068*(1-w)-distal(a,0)*w,a,.00033);
        }),.00105,5);
      }
      // Grey reinforcement starts just past the outermost knuckle.
      tube(seam,arc(11,u=>{
        const a=2.48*u-1.24;
        return point(-distal(a,0),a,.00032);
      }),.00129,6);
      for(const station of [.227,.371]){
        tube(cord,arc(7,u=>{
          const a=1.54*u-.77;
          return point(station-.014*sin(2*a+phase),a,.00028);
        }),.00096,5);
      }
    }
  }
  // Soft guard over the back of the metacarpals.
  ball(grip,...at(.041,.0,.049),.012,.046,.031,16);
  ball(cord,...at(.045,.001,.046),.010,.043,.026,16);
  if(near)for(let j=0;j<4;j++){
    const y=heights[j]*.83;
    bend(cover,[at(.047,y,.029),at(.051,y,.041),at(.045,y,.057)],.0041,7,2);
  }
}

