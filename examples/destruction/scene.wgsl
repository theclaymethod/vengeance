struct Frame { size:vec2f, time:f32, clock:f32, lamp:vec4f }
struct Chunk { center:vec4f, spin:vec4f, launch:vec4f }
@group(0) @binding(1) var<uniform> frame:Frame;
@group(0) @binding(2) var<storage,read> chunks:array<Chunk>;
@group(0) @binding(3) var<storage,read_write> centers:array<vec4f>;
@group(0) @binding(4) var field:texture_storage_3d<rgba16float,write>;
@group(0) @binding(5) var lighting:texture_3d<f32>;
@group(0) @binding(6) var linear:sampler;

fn hash(p:vec3f)->f32{
  var a=fract(p*.1031);
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn noise(p:vec3f)->f32{
  let i=floor(p);let f=fract(p);let a=f*f*(3.-2.*f);
  let x=vec3f(1,0,0);let y=x.zxy;let z=x.yzx;
  return mix(mix(mix(hash(i),hash(i+x),a.x),mix(hash(i+y),hash(i+x+y),a.x),a.y),
    mix(mix(hash(i+z),hash(i+x+z),a.x),mix(hash(i+y+z),hash(i+1.),a.x),a.y),a.z);
}
fn rotate(p:vec3f,a:vec3f,t:f32)->vec3f{
  return p*cos(t)+cross(a,p)*sin(t)+a*dot(a,p)*(1.-cos(t));
}
// One scene unit is 15 m. The fourth lamp component carries the first
// failed connection time from the integrated frame history.
const gravity=9.81/15.;
@group(0) @binding(10) var<storage,read> floors:array<vec4f>;
fn beam(h:f32,time:f32)->vec3f{
  let j=clamp(h*5.,0.,50.);
  let k=min(49u,u32(j));
  let t=clamp(time*60.,0.,300.);
  let i=min(299u,u32(t))*51u+k;
  return mix(mix(floors[i],floors[i+1u],j-f32(k)),
             mix(floors[i+51u],floors[i+52u],j-f32(k)),t-f32(min(299u,u32(t)))).xyz;
}
@group(0) @binding(8) var<storage,read_write> yieldOut:array<vec4f>;
@group(0) @binding(9) var<storage,read> yielding:array<vec4f>;
@compute @workgroup_size(64)
fn advance(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  if(i>=arrayLength(&centers)){return;}
  let c=chunks[i];
  let q=c.center.xyz;
  let time=frame.time;
  let age=time-frame.lamp.w;
  let distance=abs(q.y-5.1+.48*q.x);
  let flex=beam(q.y,time);
  let load=(1.-smoothstep(.45,1.75,distance))*smoothstep(.74,1.48,time)*(.57+.43*max(flex.y,flex.z));
  let stress=saturate(neural(Debris(q/10.+vec3f(.5,0,.5),load,vec3f(.5),1.-.75*abs(q.z),1.-abs(q.x)*.8)).stress)*step(.001,load);
  let release=c.launch.w+.17*(1.-stress);
  let loose=c.launch.w>=0.;
  let free=max(0.,age-release);
  var p=q+vec3f(flex.x,0,0);
  var angle=0.;
  var crush=0.;
  // The falling cap drives a descending compaction front. Floor resistance
  // absorbs part of the energy, leaving a packed layer at each collision.
  let t=max(0.,age-.42);
  let fall=.5*gravity*t*t;
  let front=5.1-.65*fall;
  if(loose){
    let height=max(0.,q.y-.65*c.center.w);
    let dt=min(free,(c.launch.y+sqrt(c.launch.y*c.launch.y+2.*gravity*height))/gravity);
    p.x= q.x+beam(q.y,min(time,frame.lamp.w+release)).x;
    p+=c.launch.xyz*dt;
    p.y=max(.65*c.center.w,p.y-.5*gravity*dt*dt);
    angle=c.spin.w*dt;
  }else if(q.y>=5.1){
    let split=max(0.,t-1.46-.23*(q.y-5.1)-.14*q.x);
    let tilt=-.055*t-.037*t*t;
    let hinge=vec3f(0,5.1,0);
    p=hinge+rotate(q-hinge,vec3f(0,0,1),tilt);
    p.x+=flex.x+.12*t;
    p.y-=fall;
    crush=smoothstep(0.,1.12,split);
    p+=split*vec3f(c.launch.x,-.18,c.launch.z);
    // Compact the impacted floors bottom-up against the resisting stack.
    let packed=front-.22+.18*(q.y-5.1);
    let squeeze=max(0.,packed-p.y);
    p.y+=squeeze;
    p.z+=squeeze*.32*sign(q.z);
    crush=max(crush,smoothstep(0.,.54,squeeze));
    angle=tilt+split*c.spin.w;
  }else{
    let penetration=max(0.,q.y-front-.26+.36*q.x);
    crush=smoothstep(0.,.65,penetration);
    p.y-=.87*penetration;
    p.x+=crush*(.18*q.x+c.launch.x);
    p.z+=crush*c.launch.z;
    angle=crush*c.spin.w;
  }
  centers[i]=vec4f(p,c.center.w);
  yieldOut[i]=vec4f(max(stress,crush),select(crush,free,loose),angle,flex.x);
}
const bounds=vec3f(16,12,10);
const origin=vec3f(-6,-.3,-5);
@compute @workgroup_size(4,4,4)
fn light(@builtin(global_invocation_id) id:vec3u){
  let uv=(vec3f(id)+.5)/vec3f(textureDimensions(field));
  let p=origin+uv*bounds;
  let sun=normalize(frame.lamp.xyz);
  var fill=0.;var depth=0.;var powder=0.;
  let t=frame.time;
  for(var i=0u;i<200u;i++){
    let c=centers[i];
    let d=c.xyz-p;
    let dd=dot(d,d);
    let a=dot(d,sun);
    let r=c.w*c.w;
    fill+=max(0.,1.-dd/(r*5.));
    depth+=max(0.,1.-(dd-a*a)/(r*1.7))*saturate(a*4.);
    powder+=max(0.,1.-dd)*max(0.,1.-c.y);
  }
  // One central shaft proxy per floor continues to occlude the room bays
  // as the curtain wall blows away.
  for(var i=200u;i<arrayLength(&centers);i+=11u){
    let d=centers[i].xyz-p;
    let a=dot(d,sun);
    let dd=dot(d,d);
    fill+=max(0.,1.-dd/.44);
    depth+=max(0.,1.-(dd-a*a)/.12)*saturate(4.*a);
  }
  let occluder=p-vec3f(-5.3+4.25*min(t,1.)+.45*smoothstep(.88,2.36,t),7.6-2.11*min(t,1.)*min(t,1.)-2.05*smoothstep(.88,2.36,t),1.4);
  fill+=4.*max(0.,1.-dot(occluder,occluder)*.35);
  let dt=max(0.,t-frame.lamp.w);
  let fall=.5*gravity*pow(max(0.,dt-.42),2.);
  let front=5.1-.65*fall;
  let wind=p-vec3f(.24*dt,.16*dt,0);
  let curl=noise(wind*2.2)+.54*noise(wind*5.1)+.24*noise(wind*10.);
  let cloud=(p-vec3f(.26*dt,front+.14*dt,0))/vec3f(1.12+dt*.64,.38+dt*.41,1.+dt*.52);
  let air=max(0.,1.23-dot(cloud,cloud)+.65*(curl-.9));
  // Dust expelled through street-level bays as the load reaches the base.
  let low=max(0.,dt-1.87);
  let ground=(p-vec3f(.32*low,.08,0))/vec3f(1.+low*2.28,.23+low*.71,1.+low*2.1);
  let base=max(0.,1.16-dot(ground,ground)+.69*(curl-.88))*smoothstep(0.,.83,low);
  let gas=smoothstep(0.,.66,dt)*(.14*powder+(.75+.32*dt)*air+4.3*base)*max(0.,curl-.34);
  let net=neural(Debris(uv,saturate(gas),sun*.5+.5,saturate(fill*.16+.22*gas),saturate(depth*.6+.16*gas)));
  // Geometric series of successive, attenuated diffuse scattering events.
  let albedo=.58*net.ambient*(1.-exp(-gas));
  let scatter=net.scatter/(1.-albedo);
  textureStore(field,id,vec4f(net.ambient,net.visibility,scatter,gas));
}
struct Vertex {
  @builtin(position) clip:vec4f,
  @location(0) world:vec3f,
  @location(1) normal:vec3f,
  @location(2) local:vec3f,
  @location(3) skin:f32,
  @location(4) tint:f32,
}
fn camera()->vec3f{
  return vec3f(-3.5+.83*frame.time+3.7*smoothstep(1.1,4.85,frame.time),2.56,10.45);
}
@group(0) @binding(11) var<storage,read> positions:array<vec4f>;
@vertex fn project(@location(0) v:vec4f,@location(1) face:vec4f)->Vertex{
  var p=v.xyz;var n=face.xyz;var tint=1.;
  if(v.w>=0.){
    var c=chunks[u32(v.w)];let response=yielding[u32(v.w)];let poseNow=vec4f(positions[u32(v.w)].xyz,response.z);
    let axis=select(c.spin.xyz,vec3f(0,0,1),c.launch.w<0.);
    p=poseNow.xyz+rotate(p-c.center.xyz,axis,poseNow.w);
    // Shared vertices follow the same diaphragm until the bay detaches.
    let attached=1.-smoothstep(0.,.28,response.y);
    p.x+=attached*(beam(v.y,frame.time).x-response.w);
    n=rotate(n,axis,poseNow.w);
    if(face.w==18.){
      let h=fract(v.y+.00001);
      let bow=sin(3.14159*h);
      let buckle=vec3f(.42*bow,-.21*bow,.31*sign(v.z)*sin(6.283*h));
      p+=rotate(buckle*response.x,axis,poseNow.w);
    }else if(v.w<200.){
      // Spall the remaining glass cell into the compute-driven spray.
      p=mix(p,poseNow.xyz,.96*smoothstep(.03,.52,response.y));
    }
    tint=.87+.22*hash(c.center.xyz);
    if(v.w>=200. && response.x>0.){
      let local=v.xyz-c.center.xyz;
      let strain=response.x;
      if(face.w==9. || face.w==10.){
        let side=sign(c.center.z);
        let bow=sin(3.14159*saturate((local.y+.074)/.174));
        let fold=sin(7.41*local.x);
        var warp=vec3f(.116*bow,-.125*fold,side*.135*bow);
        if(local.y< -.09){warp=vec3f(0,-.16*fold,.05*fold);}
        if(face.w==10.){warp=vec3f(0,-.17*fold,.11*sin(19.*local.x));}
        p+=rotate(strain*warp,axis,poseNow.w);
      }
      if(c.launch.w>0.){

      // Yield about the edge of the bay before the connections part.

      let bend=strain*.33*sign(c.spin.w)*(v.x-c.center.x);
      p+=rotate(vec3f(0,bend,0),axis,poseNow.w);
      }
    }
  }else if(v.w< -1.5){
    let t=frame.time;
    let strike=smoothstep(.16,1.06,t);
    let crush=smoothstep(.88,2.36,t);
    let recovery=smoothstep(2.24,4.9,t);
    let side=select(-1.,1.,v.w== -6. || v.w== -7. || v.w<= -10.);
    let arm=v.w>= -7. && v.w<= -4.;
    let leg=v.w<= -8.;
    let hinge=select(vec3f(1.42*side,-.87,0),vec3f(.69*side,-2.46,0),leg);
    let axis=vec3f(0,0,1);
    if(v.w== -5. || v.w== -7. || v.w== -9. || v.w== -11.){
      let elbow=select(-.88+.5*strike-.69*crush,.69-.48*strike+.53*crush,side>0.);
      let flex=select(axis,vec3f(1,0,0),leg);
      let a=select(elbow,.58+side*.33+.49*crush-(.54+side*.33)*smoothstep(1.75,2.55,t),leg);
      p=hinge+rotate(p-hinge,flex,a);n=rotate(n,flex,a);
    }
    if(arm || leg){
      let pivot=select(vec3f(1.13*side,.08,0),vec3f(.46*side,-1.28,0),leg);
      let swing=select(-.72+.41*strike+.22*crush,1.32-.7*strike-.41*crush,side>0.);
      let a=select(swing,side*.28-.27*strike+.27*crush,leg);
      p=pivot+rotate(p-pivot,axis,a);n=rotate(n,axis,a);
      let pitch=select(-.34-.32*strike+.32*crush,-.34-side*.43-.37*crush+(.48+side*.43)*smoothstep(1.75,2.55,t),leg);
      p=pivot+rotate(p-pivot,vec3f(1,0,0),pitch);n=rotate(n,vec3f(1,0,0),pitch);
    }
    let yaw=.43-.34*crush+select(0.,.39-.56*crush,v.w== -3.);
    let roll=-.26-.46*strike+.72*crush;
    if(v.w== -3.){p=(p-vec3f(0,.69,0))*1.18+vec3f(0,.81,.07);}
    let root=vec3f(-5.3+4.25*min(t,1.)+.45*crush,7.6-2.11*min(t,1.)*min(t,1.)-1.83*crush+.04*recovery,1.19+.69*crush);
    p=root+rotate(rotate(p,vec3f(0,1,0),yaw),axis,roll);
    n=rotate(rotate(n,vec3f(0,1,0),yaw),axis,roll);
  }
  return Vertex(projectWorld(p),p,n,v.xyz,face.w,tint);
}
fn projectWorld(p:vec3f)->vec4f{
  let eye=camera();
  let dt=max(0.,frame.time-.74);
  let shake=vec3f(sin(39.*dt),sin(47.*dt),0)*.047*exp(-3.3*dt);
  let follow=smoothstep(2.7,5.,frame.time);
  let closeup=smoothstep(.56,1.67,frame.time)*(1.-smoothstep(1.8,3.31,frame.time));
  let forward=normalize(vec3f(-2.4+2.21*smoothstep(0.,1.28,frame.time)+.83*follow,5.42-2.13*follow-.55*closeup,.7)+shake-eye);
  let right=normalize(cross(forward,vec3f(0,1,0)));
  let up=cross(right,forward);
  let d=p-eye;
  let z=dot(d,forward);
  let xy=vec2f(dot(d,right),dot(d,up))*min(vec2f(1),frame.size.yx/frame.size)*(1.76+.36*closeup);
  return vec4f(xy,z-.1,z);
}
fn sampleField(p:vec3f)->vec4f{
  return textureSampleLevel(lighting,linear,(p-origin)/bounds,0);
}
@fragment fn surface(v:Vertex)->@location(0) vec4f{
  let p=v.world;let n=normalize(v.normal);let q=v.local;
  let sun=normalize(frame.lamp.xyz);
  let env=sampleField(p+n*.24);
  let eye=camera();let ray=normalize(eye-p);
  let dist=length(eye-p);
  let diffuse=max(0.,dot(n,sun));
  let lit=vec3f(.24,.32,.41)*env.x*(.76+.24*n.y)+vec3f(1.37,1.08,.76)*diffuse*env.y;
  let uv=select(q.xy,q.zy,abs(v.normal.z)<.5);
  let refl=reflect(-ray,n);
  let glint=pow(saturate(dot(refl,sun)),52.);
  let horizon=vec3f(.65,.61,.57);
  var color=vec3f(.51,.46,.38)*lit*v.tint*(.68+.55*hash(floor(q*130.)));
  if(v.skin>17.5){
    color=vec3f(.33,.25,.19)*lit+vec3f(.54,.64,.82)*glint;
  }else if(v.skin>11.5){
    let edge=pow(1.-abs(dot(n,ray)),3.);
    let wear=hash(floor(q*115.));
    var paint=vec3f(.037,.047,.057);
    if(v.skin==13.){paint=vec3f(.036,.133,.215);}
    if(v.skin==14.){paint=vec3f(.24,.28,.32);}
    if(v.skin==15.){paint=vec3f(.98,.19,.028);}
    if(v.skin==17.){paint=vec3f(.72,.67,.49);}
    color=paint*(.84+.27*wear)*(vec3f(.29,.41,.53)*(.91+.5*n.y)+vec3f(1.52,1.14,.86)*diffuse);
    color+=vec3f(.57,.78,.98)*(.43*edge+1.4*glint+.14*max(0.,refl.y));
    if(v.skin==16.){color=vec3f(.17,4.,7.);}
    color+=vec3f(.01,.4,.72)*exp(-6.*length(q-vec3f(0,0,.82)));
  }else if(v.skin>7.5){
    let recess=smoothstep(.2,.86,max(abs(q.z),abs(q.x)*.8));
    let ambient=env.x*(.08+.82*recess);
    let key=env.y*diffuse*(.48+.52*recess);
    var paint=vec3f(.46,.41,.34);
    if(v.skin>10.5){paint=vec3f(.79,.72,.58);}
    else if(v.skin>9.5){paint=vec3f(1.,.36,.092);}
    else if(v.skin>8.5){paint=vec3f(.3,.39,.47);}
    color=paint*(vec3f(.32,.45,.6)*ambient+vec3f(1.51,1.08,.8)*key)*v.tint;
    color+=vec3f(.68,.79,.96)*glint*env.y;
  }else if(v.skin>6.5){
    let sky=-ray;
    let st=sky/(.16+max(0.,sky.y));
    let cloud=noise(st*3.)+.48*noise(st*8.)+.19*noise(st*18.);
    let halo=saturate(dot(sky,normalize(vec3f(-.82,.69,-.4))));
    color=mix(horizon,vec3f(.014,.067,.155),smoothstep(.02,.9,sky.y));
    color+=vec3f(1,.81,.6)*(.41*smoothstep(.73,1.43,cloud)+2.*pow(halo,18.)+12.*pow(halo,700.));
  }else if(v.skin>4.5){
    let seams=abs(fract(p.xz*.65)-.5);
    let joint=smoothstep(.001,.007,min(seams.x,seams.y));
    let asphalt=vec3f(.12,.112,.105)*(.64+.36*joint)*(.72+.38*hash(floor(p*144.)));
    let stripe=1.-smoothstep(.017,.023,abs(abs(p.z-4.)-.088));
    color=mix(asphalt,vec3f(.68,.46,.16),stripe)*lit;
    color*=.36+.64*smoothstep(.0,1.35,length(max(abs(p.xz)-vec2f(1.05,.86),vec2f(0))));
  }else if(v.skin>3.5){
    let cell=uv*vec2f(5,5);
    let pane=fract(cell);
    let k=hash(vec3f(floor(cell),floor(q.z+q.x)));
    color=vec3f(.055,.074,.096)*(.6+diffuse);
    if(pane.x>.18 && pane.y>.31){color*=.34+k*.51;if(k>.949){color+=vec3f(.82,.44,.13);}}
    color=mix(color,horizon,1.-exp(-.019*max(0.,dist-5.)));
  }else if(v.skin>2.5){
    color=vec3f(.33,.67,.88)*(.29+abs(refl.y))+vec3f(2.8)*pow(abs(dot(n,ray)),9.)+glint*8.;
  }else if(v.skin>.5 && v.skin<1.5){
    let cell=uv*vec2f(7.7,5.);
    let pane=fract(cell);
    let k=hash(vec3f(floor(cell),0));
    let glass=mix(vec3f(.018,.054,.092),vec3f(.22,.49,.66),saturate(.48+refl.y*.8+.28*k));
    color=glass*(.44+.56*env.x)*(.62+.48*k)+glint*3.;
    if(k>.91){color=vec3f(1.45,.69,.19)*(.62+.38*env.x);}
    if(pane.x<.075||pane.y<.11){color=lit*.076;}
  }
  let dt=frame.time-.78;
  if(v.skin==5.){
    let footprint=(p.xz-vec2f(-.65,2.12))/vec2f(2.1,1.1);
    color*=1.-.86*exp(-dot(footprint,footprint))*smoothstep(1.56,2.42,frame.time);
  }
  if(frame.time>frame.lamp.w){
    color*=exp(-.53*env.w);
    // Only march the part of the ray that crosses the evolving dust bank.
    let age=frame.time-frame.lamp.w;
    let radius=max(2.+age*.98,1.7+2.95*max(0.,age-1.87));
    let boxMin=vec3f(-radius,-.3,-min(radius,5.));
    let boxMax=vec3f(radius+.29*age,6.85,min(radius,5.));
    let a=(eye-boxMax)/ray;
    let b=(eye-boxMin)/ray;
    let lo=min(a,b);let hi=max(a,b);
    let entry=max(max(lo.x,lo.y),max(lo.z,0.));
    let exitDistance=min(min(hi.x,hi.y),min(hi.z,dist));
    let steps=clamp(ceil((exitDistance-entry)*2.),0.,15.);
    let stepSize=(exitDistance-entry)/max(1.,steps);
    let jitter=hash(vec3f(v.clip.xy,0));
    for(var j=0;j<i32(steps);j++){
      let s=eye-ray*(exitDistance-(f32(j)+jitter)*stepSize);
      let coord=(s-origin)/bounds;
      if(all(coord>vec3f(0))&&all(coord<vec3f(1))){
        let f=sampleField(s);
        if(f.w>.005){
          let drift=s-vec3f(.33,.19,.11)*frame.time;
          let detail=noise(drift*4.4)+.46*noise(drift*11.);
          let density=f.w*smoothstep(.18,1.1,detail);
          let dust=vec3f(.97,.98,1.)*(.052+1.74*f.z)*(.68+.51*detail);
          color=mix(color,dust,1.-exp(-density*stepSize*1.65));
        }
      }
    }
  }
  let screen=v.clip.xy/frame.size-.5;
  color*=1.18-.88*dot(screen,screen);
  return vec4f(pow(1.-exp(-color*1.37),vec3f(.4545)),1);
}

// Analytic trajectories keep a backward scrub identical to forward playback.
// Each instance has a center and two world-space tangents for its tumbling face.
struct Particle { center:vec4f, u:vec4f, v:vec4f, rgba:vec4f }
@group(0) @binding(7) var<storage,read_write> particles:array<Particle>;
@compute @workgroup_size(128)
fn burst(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;
  let seed=vec3f(f32(i%256u),f32(i/256u),.71);
  let a=vec3f(hash(seed),hash(seed+1.),hash(seed+2.));
  let b=vec3f(hash(seed+3.),hash(seed+4.),hash(seed+5.));
  let c=vec3f(hash(seed+6.),hash(seed+7.),hash(seed+8.));
  let dust=i%2u==0u;
  let glass=!dust && i%4u==1u;
  let birth=frame.lamp.w+.12+2.9*c.x*c.x;
  let t=frame.time-birth;
  if(t<0.){
    particles[i].center=vec4f(0);
    return;
  }
  let fall=.5*gravity*pow(max(0.,birth-frame.lamp.w-.42),2.);
  let start=vec3f(2.*a.x-.86,5.1+.84*(a.y-.5)-.65*fall,select(-.84,.84,a.z>.37));
  let velocity=vec3f(.68*b.x-.24,-.18*b.y,sign(start.z)*(.08+.46*b.z));
  let drag=select(.38,1.1,dust);
  let travel=(1.-exp(-drag*t))/drag;
  var p=start+velocity*travel;
  p.y=max(.008,p.y-.5*gravity*t*t);
  let spin=t*(1.+c.y*3.)+a.z*6.;
  let axis=normalize(b-.5+vec3f(.001));
  let r=.002+.013*c.z*c.z*c.z;
  var u=rotate(vec3f(r,0,0),axis,spin);
  var v=rotate(vec3f(0,r*.63,0),axis,spin);
  var alpha=1.;
  if(dust){
    p.y=start.y+velocity.y*travel+.22*t-.095*t*t;
    p+=.18*vec3f(sin(4.*p.y+t),sin(3.*p.z+t),cos(4.*p.x+t))*travel;
    let radius=(.035+.17*saturate(t))*(.5+c.z);
    u=vec3f(radius,0,0);v=vec3f(0,radius,0);
    alpha=.048*exp(-.65*t);
  }
  let f=sampleField(p);
  let n=normalize(cross(u,v));
  let sun=normalize(frame.lamp.xyz);
  let spec=pow(abs(dot(n,normalize(sun+normalize(camera()-p)))),36.);
  var rgb=vec3f(.47,.41,.36)*(.3*f.x+f.y*abs(dot(n,sun)));
  if(glass){rgb=vec3f(.24,.53,.76)*(.21*f.x+f.y*abs(n.y))+spec*9.*f.y;}
  if(dust){rgb=vec3f(.97,.98,1.)*(.095+1.86*f.z);}
  alpha*=exp(-.86*f.w);
  particles[i]=Particle(vec4f(p,select(1.,2.,dust)),vec4f(u,0),vec4f(v,0),
    vec4f(pow(1.-exp(-rgb*1.37),vec3f(.4545)),alpha));
}
struct Speck {
  @builtin(position) clip:vec4f,
  @location(0) uv:vec2f,
  @location(1) rgba:vec4f,
  @location(2) kind:f32,
}
@vertex fn splinter(@builtin(vertex_index) index:u32,@location(0) center:vec4f,
    @location(1) u:vec4f,@location(2) v:vec4f,@location(3) rgba:vec4f)->Speck{
  if(center.w==0.){return Speck(vec4f(2,2,2,1),vec2f(0),vec4f(0),0.);}
  let tri=array(vec2f(-1,-1),vec2f(1,-.6),vec2f(.1,1.7));
  let quad=array(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));
  let uv=select(tri[index],quad[index],center.w>1.5);
  return Speck(projectWorld(center.xyz+uv.x*u.xyz+uv.y*v.xyz),uv,rgba,center.w);
}
@fragment fn fleck(v:Speck)->@location(0) vec4f{
  let fade=select(1.,saturate(1.-dot(v.uv,v.uv)),v.kind>1.5);
  return vec4f(v.rgba.rgb,v.rgba.a*fade*fade);
}
