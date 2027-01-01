@group(0) @binding(1) var<uniform> u:vec4f;
@group(0) @binding(2) var atlas:texture_storage_2d<rgba16float,write>;
@group(0) @binding(3) var profile:texture_2d<f32>;
@group(0) @binding(4) var linear:sampler;

@compute @workgroup_size(8,8)
fn focus(@builtin(global_invocation_id) id:vec3u){
  let p=(vec2f(id.xy)+.5)/vec2f(textureDimensions(atlas));
  textureStore(atlas,id.xy,vec4f(neural(Beam(p.x,p.y)).rgb,1));
}
@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return vec4f(f32(i&1u)*4.-1.,f32(i>>1u)*4.-1.,0,1);
}
fn hash(p:vec2f)->f32{
  var a=fract(p.xyx*.1031);
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn bell(d:f32)->f32{return exp(-d*d);}
fn glass(p:vec2f)->f32{
  return max(dot(vec2f(abs(p.x),p.y+335.),vec2f(.8660254,-.5)),p.y-240.);
}
fn table(p:vec2f)->vec3f{
  let q=fract(p/56.)*56.-28.;
  let r=length(q);
  let grain=.76+.32*hash(floor(p))+.14*hash(floor(p*vec2f(.03,1)));
  return vec3f(.009,.011,.015)*(grain*smoothstep(4.,5.,r)+2.*bell((r-5.7)*1.5)*saturate(q.y*.18));
}
fn perp(v:vec2f)->vec2f{return vec2f(-v.y,v.x);}
@fragment fn bench(@builtin(position) f:vec4f)->@location(0) vec4f{
  let p=(f.xy-u.xy*.5)*max(1870./u.x,1080./u.y)+vec2f(130,0);
  let t=u.z*1.5707963;
  let slope=-.41+.105*sin(t)+u.w*.16;
  let a=normalize(vec2f(1,slope));
  let hit=vec2f(-.57735,1.)*(310.+110.*cos(t)+u.w*180.)-vec2f(0,335);
  let lamp=hit-a*425.;
  let n=vec2f(.8660254,-.5);
  let b=refract(a,vec2f(-.8660254,-.5),1./1.52);
  let exit=hit+b*(167.5-dot(hit,n))/dot(b,n);
  let c=refract(b,-n,1.52);
  let d=glass(p);
  let normal=normalize(vec2f(glass(p+vec2f(1,0)),glass(p+vec2f(0,1)))-d+vec2f(.00001));
  let bevel=bell(d/14.);
  let icy=vec3f(.55,.81,1.);
  var rgb=table(p+normal*bevel*14.)*(1.-.7*exp(-max(0.,glass(p-vec2f(14,20)))/23.));
  if(d<0.){
    rgb+=icy*(.015+.042*bell((p.x+.55*p.y+90.)/62.)+.014*bell(d/55.)+.11*bevel);
    rgb+=icy*(.22*bell((d+15.)/1.2)+.06*bell((d+19.)/1.4));
  }
  rgb+=icy*(.85*bell(d/1.4)+.045*bell(d/6.));
  let q=vec2f(dot(p-lamp,a),dot(p-lamp,perp(a)));
  let along=dot(p-exit,c);
  let width=103.+.45*max(0.,along);
  let y=dot(p-exit,perp(c));
  let s=y/width;
  let spread=1.-103./width;
  let spec=textureSampleLevel(profile,linear,vec2f(.5+s,spread),0).rgb;
  let haze=textureSampleLevel(profile,linear,vec2f(.5+s*.55,spread*.53),0).rgb;
  var light=vec3f(0);
  if(dot(p-hit,vec2f(.8660254,.5))<0.){
    light=step(0.,q.x)*vec3f(1,.98,.93)*(3.*bell(q.y/9.)+.32*bell(q.y/19.)+.085*bell(q.y/55.)*smoothstep(-15.,50.,q.x));
  }else if(dot(p-exit,n)<0.){
    let h=dot(p-hit,perp(b));
    light=icy*(2.4*bell(h/11.)+.3*bell(h/25.)+.08*bell(h/73.));
  }else{
    light=(max(spec-.012,vec3f(0))*4.6*(1.-smoothstep(.45,.5,abs(s)))+
      max(haze-.02,vec3f(0))*.22*(1.-smoothstep(.75,1.,abs(s))))*pow(103./width,.55);
  }
  for(var i=0;i<2;i++){
    let r=length(p-select(hit,exit,i==1));
    light+=icy*(2.*bell(r/19.)+.4*bell(r/47.)+.08*bell(r/115.));
  }
  rgb+=light*(.93+.13*hash(floor(p)));
  let box=abs(q+vec2f(55,0))-vec2f(48,25);
  let casing=length(max(box,vec2f(0)))+min(max(box.x,box.y),0.)-7.;
  if(casing<0.){
    let steel=.014+.11*bell((q.y+13.)/8.)+.1*bell((q.x+16.)/2.);
    rgb=icy*steel*(1.-.55*step(q.x,-60.)*abs(sin(q.x*.8)))+vec3f(3.*bell(q.x/3.)*bell(q.y/14.));
  }
  rgb+=icy*.16*bell(casing/1.1);
  return vec4f(pow(1.-exp(-rgb*1.45),vec3f(.4545)),1);
}
