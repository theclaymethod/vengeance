fn bed(id:vec2i)->vec2f{
  let z=(f32(id.y)+.5)*CELL;
  return vec2f(path(z)+(f32(id.x)+.5)*CELL-3.2,z);
}
fn cell(id:vec2i)->vec4f{
  return textureLoad(mudOld,vec2i(clamp(id.x,0,MUD.x-1),(id.y+MUD.y)%MUD.y),0);
}

// Each texel keeps mud displacement, ripple height, ripple speed and freshness.
@compute @workgroup_size(8,8)
fn press(@builtin(global_invocation_id) gid:vec3u){
  let id=vec2i(gid.xy);
  let p=bed(id);
  let base=ground(p);
  var s=cell(id);
  let clod=noise(p*12.);
  // The ripple solver needs 2 * (wave speed * step / cell)^2 below 1.
  let step=min(f.dt,.018);
  if(f.reset>0.){s=vec4f((clod-.5)*.02,0,0,.15*noise(p*4.));}
  let a=cell(id+vec2i(1,0)); let b=cell(id-vec2i(1,0));
  let c=cell(id+vec2i(0,1)); let d=cell(id-vec2i(0,1));
  let around=(a+b+c+d)*.25;

  if(f.reset==0.){
    let slump=around.x-s.x;
    s.x+=sign(slump)*max(0.,abs(slump)-.0045)*min(.5,f.dt*(2.+5.*s.w));
    s.x*=exp(-.0035*f.dt);
    s.w=max(0.,s.w-.022*f.dt);
    let depth=waterline(p.y)-base-s.x;
    if(depth>0.){
      let shore=smoothstep(0.,.035,depth);
      s.z+=(around.y-s.y)*4.*.49/(CELL*CELL)*step*shore;
      s.z*=exp(-1.5*step);
      s.y=clamp(s.y+s.z*step,-.05,.07)*mix(.9,1.,shore);
    }else{s.y=0.;s.z=0.;}
  }
  for(var i=0;i<4;i++){
    let w=f.wheels[i];
    var q=p-w.hub.xz;
    q.y-=round(q.y/LOOP)*LOOP;
    let along=dot(q,w.ahead);
    let side=dot(q,vec2f(w.ahead.y,-w.ahead.x));
    let edge=abs(side);
    if(abs(along)>.4||edge>.34){continue;}
    let travel=w.spin*TIRE+along;
    let lug=smoothstep(.25,.6,abs(fract(travel/.087+edge*3.2+select(0.,.5,side>0.))*2.-1.));
    let foot=w.hub.y-sqrt(max(0.,TIRE*TIRE-along*along));
    if(edge<.105&&abs(along)<.2){
      let level=foot+.018*lug+.03*smoothstep(.08,.105,edge)+.012-base;
      if(level<s.x){s.x=level;s.w=min(1.,s.w+.35);}
    }
    let rolling=min(1.,abs(w.speed));
    let berm=smoothstep(.095,.125,edge)*(1.-smoothstep(.14,.23,edge))*(1.-smoothstep(.05,.2,abs(along)));
    let heap=.008+.022*clod*clod;
    if(s.x<heap){s.x=min(heap,s.x+berm*rolling*f.dt*.42*(.3+clod));}
    s.w=max(s.w,berm*rolling*.8);
    let bow=exp(-pow((along-.13)/.09,2.)-pow(side/.13,2.))-.75*exp(-pow((along+.14)/.1,2.)-pow(side/.12,2.));
    if(waterline(p.y)>base+s.x){s.z+=bow*w.speed*step*11.;}
  }
  textureStore(mudNew,id,s);
}

@compute @workgroup_size(64)
fn sway(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&springs)){return;}
  var s=springs[gid.x];
  var away=s.root-f.truck[3].xz;
  away.y-=round(away.y/LOOP)*LOOP;
  let gap=length(away);
  let speed=abs(f.wheels[0].speed);
  let brush=(1.-smoothstep(.55,1.9,gap))*(.25+.5*speed);
  let gust=noise(s.root*.25+f.time*vec2f(.5,.25))-.5;
  let goal=away/max(gap,.05)*brush+vec2f(gust*.28,sin(f.time*1.3+s.root.y)*.05);
  s.speed+=((goal-s.bend)*85.-s.speed*3.6)*f.dt;
  s.bend+=s.speed*f.dt;
  springs[gid.x]=s;
}

fn hash(n:f32)->vec4f{
  return fract(sin(vec4f(n,n+17.3,n+41.9,n+73.1)*vec4f(12.9898,78.233,39.425,54.53))*43758.5453);
}
@compute @workgroup_size(64)
fn splash(@builtin(global_invocation_id) gid:vec3u){
  let n=arrayLength(&drops);
  if(gid.x>=n){return;}
  var d=drops[gid.x];
  let since=(f32(gid.x)-f.spawn.x+f32(n))%f32(n);
  if(since<f.spawn.y){
    let w=f.wheels[gid.x%4u];
    let r=hash(f32(gid.x)*.37+f.tick%977.);
    let t=hash(f32(gid.x)*.71+f.tick%613.+9.);
    let side=vec3f(w.ahead.y,0,-w.ahead.x)*select(-1.,1.,r.x>.5);
    let ahead=vec3f(w.ahead.x,0,w.ahead.y);
    if(w.plunge>.05&&r.w<.9){
      let force=.22+.32*abs(w.speed);
      d.pos=w.hub+side*(.09+.05*t.x)+ahead*(.3*t.y-.1)-vec3f(0,TIRE-w.plunge-.005,0);
      d.vel=(side*(.35+1.35*r.y)+vec3f(0,.9+2.3*r.z*r.z,0)+ahead*(.9*t.z-.35))*force;
      d.size=.0018+.0028*t.w*t.w;
    }else{
      d.pos=w.hub-ahead*TIRE*(.55+.35*r.y)*sign(w.speed)+side*.09*t.x-vec3f(0,TIRE*(.75-.4*r.y),0);
      d.vel=-ahead*w.speed*(.1+.35*t.y)+vec3f(0,.25+.8*r.z,0)*abs(w.speed)*.6+side*.2*t.z;
      d.size=-(.0022+.0048*t.w*t.w*t.w);
    }
    d.life=select(0.,1.6,abs(w.speed)>.25);
  }
  if(d.life>0.){
    d.vel.y-=6.2*f.dt;
    d.vel*=exp(-.5*f.dt);
    d.pos+=d.vel*f.dt;
    d.life-=f.dt;
    if(d.pos.y<max(ground(d.pos.xz)-.07,waterline(d.pos.z))){d.life=0.;}
  }
  drops[gid.x]=d;
}
