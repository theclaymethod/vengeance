// Parametric tubing, cast parts, membranes and stamped sheets. One indexed
// surface per moving part, with finish and paint embedded in the vertices.
const {PI, sin, cos, hypot, max, min, abs, round}=Math;
export const sides=[-1,1], tau=PI*2;
export const color=(hex,rough=.58,metal=.08,kind=0,power=0)=>[hex,rough,metal,kind,power];
export const S={
  alloy:color(0xabb6c4,.34,.84), nickel:color(0xd9dde3,.21,.91),
  cast:color(0x515963,.46,.64), shadow:color(0x15181e,.76,.16),
  panel:color(0x252c33,.47,.4), rubber:color(0x1c1d20,.88,.01),
  belt:color(0x22242b,.76,.03,1), tyre:color(0x24252a,.61,.01,2),
  felt:color(0x434851,.84,.01,1), cloth:color(0xe5e2d7,.86,.015,1),
  boot:color(0xaeb4b7,.85,.02,1), pipe:color(0xc4c7bb,.61,.14),
  shell:color(0xecece4,.36,.16), trim:color(0xe1e3de,.3,.39,3), band:color(0xcecbc3,.72,.06,3),
  enamel:color(0xe0e1db,.355,.152,3),
  orange:color(0xed5c1f,.46,.17), red:color(0xb73721,.52,.19),
  heat:color(0xb0916b,.36,.8), gold:color(0xe3a939,.27,.86), lens:color(0xd19c47,.1,.96,4),
  lamp:color(0xdeeefe,.19,.18,5,3), stop:color(0xff3714,.3,.07,5,1.4),
  marker:color(0x95f4fa,.28,.22,5,1.8), fuel:color(0x8fcdff,.21,.3,6,1),
};
const values=new Map();
function toLinear(n){n/=255; return n>.04045?((n+.055)/1.055)**2.4:n/12.92}
function lookup(m) {
  let v=values.get(m);
  if(!v) {
    const c=m[0];
    v=[toLinear(c>>16),toLinear((c>>8)&255),toLinear(c&255)];values.set(m,v);
  }
  return v;
}
export function factory(T,level) {
  const near=level===2, mid=level>=1;
  const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
  const q=(...a)=>new T.Quaternion().setFromEuler(new T.Euler(...a));
  const axis=v(0,1,0);
  const slices=(n)=>near?n:mid?max(5,round(n*.61)):max(4,round(n*.36));
  const V=v(),N=v(),P=v(),H=v();
  function shape() {
    const p=[],c=[],a=[],uv=[],i=[],normals=[],seams=[],X=v(),Y=v(),Z=v();
    function vertex(x,y,z,m,u=0,w=0,occ=1) {
      const C=lookup(m);
      p.push(x,y,z); c.push(C[0]*occ,C[1]*occ,C[2]*occ);
      a.push(m[1],m[2],m[3],m[4]); uv.push(u,w);
      return p.length/3-1;
    }
    function grid(nx,ny,fn,loop=false) {
      // Duplicate the seam for a continuous UV chart. Weld only its normals.
      const f=p.length/3,w=loop===true?nx:nx+1;
      if(loop==='uv')for(let row=0;row<=ny;row++)seams.push(f+row*w,f+row*w+nx);
      for(let row=0;row<=ny;row++)for(let col=0;col<w;col++)fn(col,row,col/nx,row/ny);
      for(let row=0;row<ny;row++)for(let col=0;col<nx;col++){
        const b=f+row*w+col,e=b+(col+1===w?1-w:1);i.push(b,e,b+w,e,e+w,b+w);
      }
    }
    function box(m,x,y,z,dx,dy,dz,r=0,rot=null) {
      const h=[dx*.5,dy*.5,dz*.5];
      const b=near||(mid&&r>.002&&min(...h)>.004)?min(r,...h):0;
      const width=b?3:1;
      function edge(d,t){return t===0?-d:t===width?d:t===1?-d+b:d-b}
      const J=[0,0,0];
      for(let d=0;d<3;d++)for(let s of sides){
        const a1=(d+1)%3,a2=(d+2)%3;
        grid(width,width,(u,w)=>{
          J[d]=s*h[d]; J[a1]=edge(h[a1],u)*s; J[a2]=edge(h[a2],w);
          V.fromArray(J);
          if(b){
            H.set(...h).addScalar(-b);N.copy(H).negate();
            P.copy(V).clamp(N,H);N.subVectors(V,P).normalize();V.copy(P).addScaledVector(N,b);
          }else {N.set(0,0,0).setComponent(d,s)}
          if(rot){V.applyQuaternion(rot);N.applyQuaternion(rot)}
          const idx=vertex(V.x+x,V.y+y,V.z+z,m,J[a1],J[a2]);
          normals.push(idx,N.x,N.y,N.z);
        });
      }
    }
    // Profile = [along axis, radius X, radius Z?, AO?]. +Y is the axis.
    function lathe(m,x,y,z,profile,n=18,rot=null,wear=null) {
      const seg=slices(n),tyre=m[3]===2,cloth=m[3]===1;
      const mean=cloth?profile.reduce((a,b)=>a+b[1],0)/profile.length:0;
      let length=0;
      grid(seg,profile.length-1,(col,row,u,w)=>{
        const line=profile[row],theta=u*tau;
        let rt=line[1],rz=line[2]??rt,oc=line[3]??1;
        if(tyre&&row&&!col)length+=hypot(line[0]-profile[row-1][0],rt-profile[row-1][1]);
        V.set(rt*sin(theta),line[0],rz*cos(theta));
        if(wear)oc*=wear(V,theta,row,w)??1;
        if(rot)V.applyQuaternion(rot);
        vertex(x+V.x,y+V.y,z+V.z,m,tyre?u:m[3]===8?rt:theta*(cloth?mean:rt),tyre?length:line[0],oc);
      },tyre||cloth?'uv':true);
    }
    function tube(m,points,r,n=10,roundEnds=false) {
      const path=points.map(j=>v(...j)),count=path.length, radii=typeof r==='number'?null:r;
      const dir=v(),last=v(),orient=new T.Quaternion();
      let len=0;
      const seg=slices(n);
      grid(seg,count-1,(col,row,u)=>{
        if(col===0){
          dir.subVectors(path[min(count-1,row+1)],path[max(0,row-1)]).normalize();
          if(!row){
            orient.setFromUnitVectors(axis,dir);
            X.set(1,0,0).applyQuaternion(orient);
          }else{
            X.applyQuaternion(orient.setFromUnitVectors(last,dir));
            len+=path[row].distanceTo(path[row-1]);
          }
          Z.crossVectors(X,dir).normalize();last.copy(dir);
        }
        const t=u*tau,rad=radii?radii[row]:r;
        V.copy(path[row]).addScaledVector(X,sin(t)*rad).addScaledVector(Z,cos(t)*rad);
        const finish=typeof m==='function'?m(row/(count-1),u):m;
        vertex(V.x,V.y,V.z,finish,t*rad,len);
      },true);
      if(roundEnds){
        for(const j of [0,count-1]){const b=radii?radii[j]:r; ball(m,...points[j],b,b,b,max(8,n))}
      }
    }
    function bend(m,points,r,n=9,steps=3) {
      if(!mid)return tube(m,points,r,n);
      const rings=(points.length-1)*(near?steps:2);
      const crv=new T.CatmullRomCurve3(points.map(a=>v(...a)));
      const pts=crv.getPoints(rings).map(a=>a.toArray());
      if(typeof r==='number')return tube(m,pts,r,n);
      const sizes=pts.map((_,j)=>{
        const t=j*(r.length-1)/rings,k=Math.floor(t);
        return r[k]+(t-k)*((r[k+1]??r[k])-r[k]);
      });
      tube(m,pts,sizes,n);
    }
    function conduit(m,groove,points,r,n=11) {
      if(!mid)return tube(m,points,r,n);
      const path=new T.CatmullRomCurve3(points.map(a=>v(...a)));
      const count=round(path.getLength()/(near?.0105:.017));
      const steps=near?4:3;
      const ribs=count*steps;
      const pts=path.getSpacedPoints(ribs).map(a=>a.toArray());
      const width=near?[.938,1.04,1.062,1.026]:[.948,1.04,1.032];
      const rr=pts.map((_,j)=>r*width[j%steps]);
      tube(t=>round(t*ribs)%steps===0?groove:m,pts,rr,n);
      for(const t of [.105,.414,.746,.942]) {
        const L=.009/path.getLength(),pt=a=>path.getPointAt(a).toArray();
        cyl(S.cast,pt(t-L),pt(t+L),r*1.146,16,.0016);
        if(near)cyl(S.heat,pt(t-.42*L),pt(t+.42*L),r*1.19,16,.0007);
      }
    }
    function label(index,x,y,z,w,h,rot=null) {
      const m=color(0xffffff,.67,.045,9,index);
      grid(1,1,(i,j,u,t)=>{
        V.set((u-.5)*w,(t-.5)*h,0);
        if(rot)V.applyQuaternion(rot);
        vertex(x+V.x,y+V.y,z+V.z,m,u,t);
      });
    }
    function cyl(m,A,B,r,n=16,b=.001,r2=r){
      Y.fromArray(B);X.fromArray(A);Z.subVectors(Y,X);const L=Z.length();
      if(L<1e-7)return;
      const rot=new T.Quaternion().setFromUnitVectors(axis,Z.multiplyScalar(1/L));
      const d=near||(mid&&r>.015&&L>.012)?min(b,r*.35,r2*.35,L*.35):0;
      const k=d?[[0,0],[0,r-d],[d,r],[L-d,r2],[L,r2-d],[L,0]]:[[0,0],[0,r],[L,r2],[L,0]];
      lathe(m,...A,k,n,rot);
    }
    function ball(m,x,y,z,rx,ry,rz,n=12,rot=null) {
      const seg=slices(n),rows=max(4,round(seg*.55));
      grid(seg,rows,(col,row,u,w)=>{
        const t=tau*u,h=(w-.5)*PI;
        V.set(sin(t)*rx*cos(h),ry*sin(h),cos(t)*rz*cos(h));
        if(rot)V.applyQuaternion(rot);
        vertex(x+V.x,y+V.y,z+V.z,m,t*rx,h*ry);
      },true);
    }
    function ring(m,x,y,z,radius,r,n=32,k=8,rot=null) {
      const pattern=[];
      for(let j=0;j<=slices(k);j++){
        const t=j*tau/slices(k)-PI;pattern.push([r*sin(t),radius+r*cos(t)]);
      }
      lathe(m,x,y,z,pattern,n,rot);
    }
    function finish(project=null){
      if(project)for(let j=0;j<p.length;j+=3){
        V.fromArray(p,j);
        project(V,a[4*(j/3)+2]);
        V.toArray(p,j);
      }
      const g=new T.BufferGeometry;
      g.setAttribute('position',new T.Float32BufferAttribute(p,3));
      g.setAttribute('color',new T.Float32BufferAttribute(c,3));
      g.setAttribute('finish',new T.Float32BufferAttribute(a,4));
      g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      // A closed lathe cap reduces to a single fan. Remove its zero-area
      // faces, plus coincident triangles at the poles and thin chamfers.
      let head=0;
      for(let k=0;k<i.length;k+=3){
        const x=3*i[k],y=3*i[k+1],z=3*i[k+2];
        const ax=p[y]-p[x],ay=p[y+1]-p[x+1],az=p[y+2]-p[x+2];
        const bx=p[z]-p[x],by=p[z+1]-p[x+1],bz=p[z+2]-p[x+2];
        const area=(ay*bz-az*by)**2+(az*bx-ax*bz)**2+(ax*by-ay*bx)**2;
        if(area>1e-23){i[head++]=i[k];i[head++]=i[k+1];i[head++]=i[k+2]}
      }
      i.length=head;
      g.setIndex(i);g.computeVertexNormals();
      const f=g.attributes.normal;
      for(let j=0;j<seams.length;j+=2){
        const x=seams[j],y=seams[j+1];
        X.fromBufferAttribute(f,x).add(Y.fromBufferAttribute(f,y)).normalize();
        f.setXYZ(x,X.x,X.y,X.z);f.setXYZ(y,X.x,X.y,X.z);
      }
      for(let j=0;j<normals.length;j+=4)f.setXYZ(normals[j],normals[j+1],normals[j+2],normals[j+3]);
      g.computeBoundingSphere();
      return g;
    }
    return {grid,vertex,box,lathe,tube,bend,conduit,label,cyl,ball,ring,finish};
  }
  return {v,q,slices,shape,mid,near};
}

