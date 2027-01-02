// Replaceable titanium keepers and edge saddles. These parts are drawn once
// per kind by instancing. Flats, sloped faces and the socket are geometry.
const VS=`
attribute vec4 tone;
uniform float trimReach;
varying vec3 vPos,vN,vLocal,vTone,vRadial,vAxis,vLong;
varying float vSurface,vIndex;
void main(){
  mat4 xf=modelMatrix*instanceMatrix;
  vec3 local=position;
  // Horizontal expansion stop at the distance where the shader's
  // embedded keeper has the same silhouette as the geometric one.
  float distanceToEye=length(xf[3].xyz-cameraPosition);
  vSurface=tone.a;
  // Short and long saddles use the same circular bolt heads. Leave
  // their shanks and sockets round when compressing the metal strap.
  float depth=length(xf[2].xyz);
  bool screw=vSurface>.5&&vSurface<1.5&&abs(local.z)<.022;
  if(screw)local.z/=depth;
  if(vSurface<.5)local.xz*=1.-smoothstep(trimReach*.67,trimReach,distanceToEye);
  vec3 p=(xf*vec4(local,1.)).xyz;
  vPos=p-cameraPosition;
  vN=mat3(xf)*vec3(normal.xy,normal.z/(screw?depth:depth*depth));
  vTone=tone.rgb;
  vAxis=xf[1].xyz;
  vLong=normalize(xf[2].xyz);
  vIndex=fract(dot(xf[3].xyz,vec3(.317,.43,.014)));
  vLocal=position*vec3(1.,1.,screw?1.:depth);
  vRadial=mat3(xf)*vec3(position.x,.0,local.z);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}
`;
const FS=`
varying vec3 vPos,vN,vLocal,vTone,vRadial,vAxis,vLong;
varying float vSurface,vIndex;
uniform vec3 moonDir,sunDir;
uniform vec4 stationEmitters[4];
uniform float sunPower,detailLevel;
uniform samplerCube envMap;
uniform sampler2D wear,milled;
vec3 machining(vec3 local){
  if(vSurface<.5){
    // Turned stock. The angular coordinate wraps three times. Explicit
    // derivatives keep the tool marks continuous through the atan seam.
    vec2 p=local.xz+vec2(.00001);
    float radius=max(.012,length(p));
    vec2 dir=p/radius;
    vec2 arc=vec2(-dir.y,dir.x)*(.477465/radius);
    mat2 jacobian=mat2(dir*10.,arc);
    vec2 lathe=vec2(radius*10.,atan(p.y,p.x)*.477465)+vIndex;
    return textureGrad(milled,lathe,dFdx(p)*jacobian,dFdy(p)*jacobian).rgb*2.-1.;
  }
  vec2 strip=vec2(local.x+local.y,local.z);
  return texture2D(milled,strip*10.+vIndex).rgb*2.-1.;
}
void main(){
  // Outside a macro view the millimetre grooves are much narrower than a
  // pixel. The analytically integrated version in the glass shader takes over.
  if(vSurface>1.5&&dot(vPos,vPos)>9.)discard;
  float near=1.-smoothstep(.93,2.8,length(vPos));
  bool strap=vSurface>.5&&vSurface<1.5;
  if(strap)near=1.-smoothstep(1.47,5.12,length(vPos));
  vec3 N=normalize(vN);
  vec3 V=normalize(-vPos);
  float dist=length(vLocal.xz);
  vec3 radial=normalize(vRadial+vec3(.000001));
  vec3 tangent=vSurface<.5?normalize(cross(vAxis,radial)+vec3(.000001)):vLong;
  vec3 across=normalize(cross(tangent,N)+vec3(.000001));
  vec3 grain=machining(vLocal)*near;
  float seat=smoothstep(.73,.998,dot(vAxis,N));
  // The flanks are rolled by fractions of a millimetre at the edges.
  // Preserve a dark sealing channel between the two rails.
  float crown=0.;
  if(vSurface>1.5){
    float side=abs(vLocal.x);
    crown=(smoothstep(.0098,.0118,side)+smoothstep(.0042,.0056,side)-1.)*.58*sign(vLocal.x)*seat;
  }
  float milledEdge=grain.x*.11+grain.y*.038+grain.z*.27;
  N=normalize(N+across*(milledEdge-crown)+tangent*(grain.z*.21+grain.y*.023));
  vec3 refl=reflect(-V,N);
  vec3 env=detailLevel>.1?textureCube(envMap,refl).rgb:vec3(0.);
  env=mix(env,vec3(dot(env,vec3(.21,.72,.07))),.43);
  float xi=max(0.,dot(moonDir,N));
  float si=max(0.,dot(sunDir,N));
  float mf=max(dot(moonDir,refl),0.);
  float sf=max(dot(sunDir,refl),0.);
  float edge=pow(max(1.-dot(N,V),0.),4.);
  vec2 uv=vLocal.xz+vLocal.yy+vIndex*.97;
  vec3 fault=texture2D(wear,uv*2.52).rgb;
  float score=.36*cos(dist*3970.)+.21*cos(dist*2401.);
  score*=1.-smoothstep(.00031,.0015,fwidth(dist));
  vec3 halfRay=normalize(moonDir+V);
  float crossGrain=dot(halfRay,across);
  float along=dot(halfRay,tangent);
  float aniso=exp2(-along*along*66.-crossGrain*crossGrain*1.28);
  float elongated=exp2(-along*along*14.-crossGrain*crossGrain*2.78);
  float polish=clamp(1.+.31*score+.59*grain.x+.28*grain.y+.71*grain.z+.61*fault.r-.39*fault.g,.14,1.84);
  vec3 lamp=vec3(0.);
  for(int i=0;i<4;i++){
    if(stationEmitters[i].w>.0){
      vec3 delta=stationEmitters[i].xyz-cameraPosition-vPos;
      float d=length(delta);
      float size=stationEmitters[i].w/max(.1,d);
      float lobe=exp2((dot(refl,delta/d)-1.)/(.003+size*size));
      lamp+=vec3(.85,.91,1.)*lobe*(.13+size*6.);
    }
  }
  vec3 light=vec3(.56,.68,.92)*(.22+.91*xi)+sunPower*si*vec3(2.15,1.53,.74);
  vec3 metal=light*vTone*polish;
  float moonSpec=exp2((mf-1.)*82.)+1.4*exp2((mf-1.)*1250.);
  float sunSpec=exp2((sf-1.)*74.)+1.9*exp2((sf-1.)*974.);
  vec3 bright=moonSpec*vec3(.67,.76,1.)+sunSpec*sunPower*vec3(1.,.82,.65);
  float conduct=smoothstep(.006,.098,vTone.r);
  float brightFinish=smoothstep(.105,.275,vTone.r);
  float reflected=conduct*mix(.17,.72,brightFinish);
  float grazing=1.-clamp(dot(N,V),0.,1.);
  // A highly polished part at grazing incidence picks up the thin
  // atmosphere and the warm city light adjacent to its cool rim.
  float horizon=refl.y+.34;
  vec3 earth=vec3(.085,.109,.165)*smoothstep(.15,.45,-horizon)
             +vec3(.47,.53,.71)*exp2(-horizon*horizon*86.);
  metal+=reflected*(env*(.31+edge*.45)+earth)*(.52+.49*polish)+conduct*(bright+lamp);
  metal+=conduct*vec3(.37,.45,.63)*(aniso*.47+elongated*.13)*polish;
  metal+=reflected*vec3(.12,.15,.21)*grazing*(.54+.46*polish);
  metal+=conduct*vec3(.57,.62,.73)*(max(.0,grain.z)*.37+fault.r*.25);
  metal*=1.-.69*max(.0,-grain.z);
  if(vSurface<.5){
    float recess=(1.-smoothstep(.037,.043,dist))*smoothstep(.004,.007,vLocal.y);
    float occlusion=.49+.51*max(smoothstep(.026,.041,dist),recess);
    float tool=exp2(-2500.*abs(dist-.043))+exp2(-2100.*abs(dist-.064));
    metal*=1.-.63*tool;
    metal*=occlusion;
    metal+=conduct*fault.b*vec3(.22,.19,.11);
    // A narrow dab of torque lacquer spans the nut and its captive seat.
    // Its broken edge exposes the grain where wrenches have touched it.
    float turn=.49+vIndex*1.4;
    vec2 direction=vec2(cos(turn),sin(turn));
    float arc=abs(dot(vLocal.xz,vec2(direction.y,-direction.x)))+.00059*grain.g;
    float r=dot(vLocal.xz,direction);
    float limit=max(.00014,fwidth(arc));
    float lacquer=(1.-smoothstep(.0014,.0014+limit,arc))*smoothstep(.021,.023,r)
                  *(1.-smoothstep(.052,.054,r))*seat*near*conduct;
    metal=mix(metal,vec3(.92,.34,.038)*(.36+xi*.69+.18*grain.r),lacquer*.82);
  }else if(vSurface>1.5){
    float wall=abs(vLocal.x);
    float lip=smoothstep(.010,.012,wall)*(1.-smoothstep(.012,.014,wall));
    float squeeze=1.-smoothstep(.0027,.0064,wall);
    metal*=.76-.43*squeeze;
    metal+=conduct*vec3(.18,.22,.29)*lip*polish;
  }else{
    // Pressed seat, then the conical outer edge of the screw. Polished
    // strips are confined to the flanks so the two straps stay legible.
    float side=min(abs(vLocal.y-.070),abs(vLocal.y+.113));
    float boltDist=length(vec2(side,vLocal.z));
    float cut=1.-smoothstep(.021,.032,boltDist);
    float lip=exp2(-490.*abs(.025-boltDist));
    float roll=exp2(-118.*abs(vLocal.y+.006));
    float stroke=exp2(-400.*abs(.019-boltDist));
    float cooling=exp2(-85.*abs(vLocal.y-.098));
    vec3 glass=vec3(.12,.078,.20)*cooling+vec3(.076,.087,.119)*roll;
    metal*=.59+.36*brightFinish;
    metal*=1.-.64*cut*(1.-smoothstep(.023,.025,vLocal.x));
    metal+=(glass+.045*stroke+vec3(.065,.075,.093)*lip)*conduct*polish;
    metal+=vec3(.11,.15,.21)*brightFinish*(.67+.35*grain.g);
  }
  metal+=edge*(.008+vTone*.28);
  if(vSurface>1.5){
    float fade=smoothstep(1.13,2.93,length(vPos));
    vec3 line=vec3(.019,.025,.035)*(.48+.52*conduct);
    metal=mix(metal,line,fade);
  }
  gl_FragColor=vec4(metal,1.);
}
`;

const carbon=[.013,.016,.022],steel=[.095,.103,.126],silver=[.27,.29,.313],
       black=[.0035,.004,.005],bronze=[.204,.149,.083],bright=[.63,.66,.68];

function template(T,edge){
  const xyz=[],nrm=[],rgb=[],ix=[];
  function quad(a,b,c,d,col,flip=false){
    const i=xyz.length/3;
    xyz.push(...a,...b,...c,...d);
    const l=new T.Vector3().fromArray(b).sub(new T.Vector3().fromArray(a));
    const r=new T.Vector3().fromArray(d).sub(new T.Vector3().fromArray(a));
    const n=r.cross(l).normalize();
    if(flip)n.negate();
    for(let k=0;k<4;++k){rgb.push(...col,edge?1:0);nrm.push(n.x,n.y,n.z)}
    ix.push(i,i+1,i+2,i,i+2,i+3);
  }
  function ring(profile,segments=24,ox=0,oy=0,oz=0,axis=0,rot=0){
    function point(j,m){
      const theta=rot+Math.PI*2*j/segments;
      const u=m[0]*Math.cos(theta),v=m[0]*Math.sin(theta),y=m[1];
      return axis===0?[ox+u,oy+y,oz+v]:[ox+y,oy-u,oz+v];
    }
    for(let i=1;i<profile.length;i++){
      const a=profile[i-1],b=profile[i];
      for(let j=0;j<segments;++j)
        quad(point(j,a),point(j+1,a),point(j+1,b),point(j,b),b[2]);
    }
  }
  function bolt(x,y,z,axis){
    ring([[.0214,0],[.0195,.002,black],[.018,.003,silver],[.013,.003,steel],[.0115,.002,carbon],[.0001,.002,black]],12,x,y,z,axis);
    ring([[.011,.002],[.0103,.004,silver],[.006,.004,steel],[.004,.002,carbon]],6,x,y,z,axis,.2);
  }
  if(!edge){
    // Elastomer lip and octagonal locking plate, just proud of the surface.
    ring([[.091,-.002],[.087,.0024,carbon],[.081,.0025,black],
          [.078,.0057,silver],[.072,.0057,steel],[.070,.0043,carbon],
          [.068,.0043,steel],[.066,.0064,silver],[.064,.0064,steel],
          [.063,.0057,carbon],[.062,.0064,silver],[.049,.0064,steel],
          [.045,.004,carbon]],8,0,0,0,0,Math.PI/8);
    ring([[.051,.004],[.049,.0065,silver],[.045,.0071,steel],
          [.041,.0067,bronze],[.039,.002,carbon],[.026,.002,black],
          [.023,.006,steel],[.018,.006,silver],[.0001,.006,black]],24);
    ring([[.036,.003],[.035,.006,carbon],[.032,.009,silver],[.031,.0094,bright],
          [.018,.0094,steel],[.015,.008,bright],[.015,.003,carbon]],6,0,0,0,0,.28);
    for(let i=0;i<4;i++){
      const ang=Math.PI*(.25+i*.5);
      ring([[.0041,.0065],[.0026,.0071,bright],[.0001,.0071,black]],6,.055*Math.sin(ang),0,.055*Math.cos(ang));
    }
  }else{
    const profile=[
      [-.119,.003],[-.118,.082],[-.083,.119],[-.061,.126],[.012,.126],
      [.024,.114],[.024,-.165],[.009,-.186],[-.104,-.186],[-.104,-.174]
    ];
    // Thin ferrule wraps every joint and carries two side screws.
    function pressed(p,z){
      // Chamfered sides and a shallow rolled groove in each wing.
      const recess=Math.abs(z)>.067?.004:(Math.abs(z)>.043&&Math.abs(z)<.049)?.0019:.0;
      return [p[0]-(p[0]>=.024?recess:0),p[1],z];
    }
    for(let i=1;i<profile.length;++i){
      const a=profile[i-1],b=profile[i];
      for(const [z0,z1,col] of [[-.068,-.062,silver],[-.062,-.048,steel],[-.048,-.044,black],[-.044,-.040,steel],
                               [-.040,.040,steel],[.040,.044,steel],[.044,.048,black],[.048,.062,steel],[.062,.068,silver]]){
        quad(pressed(a,z0),pressed(a,z1),pressed(b,z1),pressed(b,z0),col,true);
      }
    }
    // Recessed end plates close the paired light guides at each fork.
    for(const side of [-1,1]){
      const p=(x,h)=>[x,h,side*.054];
      quad(p(-.119,-.006),p(.024,-.006),p(.024,.082),p(-.118,.082),steel,side>0);
      quad(p(-.118,.082),p(.024,.082),p(.024,.114),p(-.083,.119),steel,side>0);
      quad(p(-.083,.119),p(.024,.114),p(.012,.126),p(-.061,.126),silver,side>0);
    }
    bolt(.024,.070,0,1); bolt(.024,-.113,0,1);
    bolt(-.029,.126,0,0);
  }
  const g=new T.BufferGeometry();
  for(const [key,data] of [['position',xyz],['normal',nrm],['tone',rgb]])
    g.setAttribute(key,new T.Float32BufferAttribute(data,key==='tone'?4:3));
  g.setIndex(ix);
  return g;
}

function trimTemplate(T){
  const section=[
    [-.0168,-.0009],[-.0163,.0017,black],[-.013,.0017,carbon],
    [-.0117,.0041,silver],[-.0044,.0041,steel],[-.0029,.0025,carbon],
    [.0029,.0025,black],[.0044,.0041,silver],[.0117,.0041,steel],
    [.013,.0017,silver],[.0163,.0017,carbon],[.0168,-.0009,black]
  ];
  const p=[],n=[],tone=[],ix=[];
  for(let i=1;i<section.length;++i){
    const a=section[i-1],b=section[i],j=p.length/3;
    const dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
    for(const side of [a,b])for(const z of [-.5,.5]){
      p.push(side[0],side[1],z);
      n.push(-dy/length,dx/length,0);
      tone.push(...b[2],2);
    }
    ix.push(j,j+1,j+2,j+1,j+3,j+2);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.setAttribute('normal',new T.Float32BufferAttribute(n,3));
  g.setAttribute('tone',new T.Float32BufferAttribute(tone,4));
  g.setIndex(ix);
  return g;
}

// Optical spacing from pane() in roadGlass. Use the outside lip as the
// anchor, leaving the partial-width panel against the central opening.
function joint(a,b,s,l){
  const w=(b-a)/7;
  if(w>=2.3)return a+w*l;
  const d=s<3500?Math.min(s-3000,3330-s):3921-s;
  const t=Math.max(0,Math.min(1,d/36));
  const spacing=w/(w/3+(1-w/3)*t*t*(3-2*t));
  return w<1.5?b+(l-7)*spacing:a+l*spacing;
}

export function makeHardware(T,K,root,uniforms){
  const mat=new T.ShaderMaterial({vertexShader:VS,fragmentShader:FS,uniforms,side:T.DoubleSide});
  const keepers=new T.InstancedMesh(template(T,false),mat,256);
  const saddles=new T.InstancedMesh(template(T,true),mat,96);
  const rails=new T.InstancedMesh(trimTemplate(T),mat,640);
  for(const mesh of [keepers,saddles,rails]){
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.frustumCulled=false;
    root.add(mesh);
  }
  const frame={},basis=new T.Matrix4();
  const pointA={},pointB={},up=new T.Vector3(),along=new T.Vector3(),cross=new T.Vector3();
  let prev=-1e3,prevQ='',prevMacro=false;
  function add(mesh,s,t,side,depth=1){
    const p=K.at(s,t,frame);
    basis.set(p.rx*side,p.ux,-p.fx*side*depth,p.x,
              p.ry*side,p.uy,-p.fy*side*depth,p.y,
              p.rz*side,p.uz,-p.fz*side*depth,p.z,
              0,0,0,1);
    mesh.setMatrixAt(mesh.count++,basis);
  }
  function rail(s0,t0,s1,t1){
    K.at(s0,t0,pointA);
    K.at(s1,t1,pointB);
    const a=pointA,b=pointB;
    along.set(a.x-b.x,a.y-b.y,a.z-b.z);
    up.set(a.ux+b.ux,a.uy+b.uy,a.uz+b.uz).normalize();
    cross.crossVectors(up,along).normalize();
    basis.makeBasis(cross,up,along);
    basis.setPosition((a.x+b.x)*.5,(a.y+b.y)*.5,(a.z+b.z)*.5);
    rails.setMatrixAt(rails.count++,basis);
  }
  function update(st,active){
    const s=uniforms.opticalS.value;
    const g=Math.round(K.panelPhase(s)),q=st.q;
    const center=K.at(s,st.r.t,frame);
    const cameraHeight=(st.cam.x-center.x)*center.ux+(st.cam.y-center.y)*center.uy+(st.cam.z-center.z)*center.uz;
    const macro=Math.abs(cameraHeight)<1.7;
    if(g===prev&&q===prevQ&&macro===prevMacro)return;
    prev=g; prevQ=q; prevMacro=macro;
    const range=q==='lowest'?3:q==='low'?4:10;
    uniforms.trimReach.value=range*K.SEAM_STEP;
    keepers.count=saddles.count=rails.count=0;
    for(let j=g-range;j<=g+range;++j){
      const s=K.panelStart(j);
      if(s<-78||s>K.FINISH+14)continue;
      const ends=K.bands(s===3330||s===3921?s-.0001:s);
      const overlap=ends.length===2?Math.max(0,.025-(ends[1][0]-ends[0][1])*.5):0;
      for(let i=0;i<ends.length;i++){
        const [a,b]=ends[i];
        for(let l=1;l<=6;++l){
          let hidden=false;
          for(const m of active)if(s>m.s0&&s<m.s1&&l>m.i0&&l<m.i1)hidden=true;
          const at=joint(a,b,s,l);
          if(!hidden&&at>a+.21&&at<b-.21)add(keepers,s,at,1);
        }
        let left=true,right=true;
        for(const m of active)if(s>m.s0&&s<m.s1){
          if(m.i0===0)left=false;
          if(m.i1===7)right=false;
        }
        const sleeve=j%3?.73:1;
        if(left)add(saddles,s,a+(i?overlap:0),-1,sleeve);
        if(right)add(saddles,s,b-(i?0:overlap),1,sleeve);
      }
      if(range<5||Math.abs(j-g)>4||!macro)continue;
      const spans=K.bands(s+.0001);
      if(s>=K.FINISH+14)continue;
      const hits=(l,offset)=>{
        for(const m of active){
          if(s+offset>m.s0&&s+offset<m.s1&&l>m.i0&&l<m.i1)return true;
        }
        return false;
      };
      for(const [a,b] of spans){
        let x=a;
        for(let l=0;l<7;++l){
          const y=Math.min(b,Math.max(a,joint(a,b,s,l+1)));
          if(y-x>.002&&!hits(l+.5,0))rail(s,x,s,y);
          x=y;
        }
      }
      let from=spans;
      const steps=(K.panelStart(j+1)-s)*2;
      for(let k=0;k<steps;k++){
        const u=s+k*.5,to=K.bands(u+.5-.0001);
        for(let i=0;i<Math.min(from.length,to.length);++i){
          const [a,b]=from[i],[c,d]=to[i];
          for(let l=1;l<7;++l)if(!hits(l,k*.5+.25)){
            const x=joint(a,b,u,l),y=joint(c,d,u+.5,l);
            // Terminate the mitred rail under the inner lip. Both ends
            // may lie outside a band near the tip of its partial pane.
            const p=Math.min(x-a,b-x),q=Math.min(y-c,d-y);
            if(Math.max(p,q)<.046)continue;
            if(Math.min(p,q)>.024)rail(u,x,u+.5,y);
            else{
              const z=(p-.024)/(p-q),s0=u+.5*z,t0=x+(y-x)*z;
              if(p>q)rail(u,x,s0,t0);else rail(s0,t0,u+.5,y);
            }
          }
        }
        from=to;
      }
    }
    keepers.instanceMatrix.needsUpdate=saddles.instanceMatrix.needsUpdate=rails.instanceMatrix.needsUpdate=true;
  }
  return {update,invalidate(){prev=-1e3}};
}

