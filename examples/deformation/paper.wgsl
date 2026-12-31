struct Settings {
  size:vec2f, time:f32, light:f32, cursor:vec2f, pad:vec2f,
  flex:array<vec4f,8>
}
@group(0) @binding(0) var<uniform> u:Settings;
fn hash(p:vec2f)->f32 {
  let q=fract(p.xyx*vec3f(.1031,.103,.0973));
  let a=q+dot(q,q.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn scale()->vec2f {
  let aspect=u.size.x/u.size.y;
  return min(.715,aspect*.45)*vec2f(1./aspect,1.);
}
fn node(i:u32)->f32 {return u.flex[i/4][i%4];}
fn shape(st:vec2f)->vec3f {
  let f=st.x*31.;
  let i=min(30u,u32(f));
  let bend=mix(node(i),node(i+1),f-f32(i));
  let a=(st.x-.5)*2.52;
  let ridge=abs(fract(st.x*16.)*2.-1.);
  let r=.14+st.y*(1.84+.05*cos(5.*a)+.035*ridge);
  let lift=bend*st.y*st.y;
  return vec3f(sin(a)*r,cos(a)*r-1.06+lift,st.y*(.14*ridge+.068*sin(6.*a))-.72*lift);
}
@vertex fn vs(@builtin(vertex_index) id:u32)->@builtin(position) vec4f {
  return vec4f(f32((id<<1u)&2u)*2.-1.,f32(id&2u)*2.-1.,.999,1);
}
@fragment fn fs(@builtin(position) pixel:vec4f)->@location(0) vec4f {
  let uv=pixel.xy/u.size;
  let q=(uv*2.-1.)*vec2f(1,-1)/scale();
  let theta=clamp(atan2(q.x,q.y+1.06)/2.52+.5,0.,1.);
  let edge=shape(vec2f(theta,1.));
  let v=q+vec2f(u.light*.15,.14+.2*edge.z);
  let r=length(v+vec2f(0,1.06));
  let reach=length(edge.xy+vec2f(0,1.06));
  let shadow=smoothstep(.05,.3,r)*(1.-smoothstep(reach-.15,reach+.15,r))*smoothstep(-.05,.38,v.y+1.06-abs(v.x)*.32);
  let glow=exp(-2.*dot(uv-vec2f(.5+.35*u.light,.1),uv-vec2f(.5+.35*u.light,.1)));
  let bg=mix(vec3f(.036,.092,.094),vec3f(.24,.29,.23),glow);
  return vec4f(bg*(1.-.54*shadow)+.019*(hash(pixel.xy)-.5),1.);
}
struct Surface { @builtin(position) clip:vec4f, @location(0) st:vec2f, @location(1) p:vec3f }
fn surface(id:u32)->Surface {
  let st=vec2f(f32(id%129u)/128.,f32(id/129u)/64.);
  let p=shape(st);
  return Surface(vec4f(p.xy*scale(),.5-.3*p.z,1),st,p);
}
@vertex fn sheetVS(@builtin(vertex_index) id:u32)->Surface { return surface(id); }
@fragment fn sheetFS(v:Surface)->@location(0) vec4f {
  let n=normalize(cross(dpdy(v.p),dpdx(v.p)));
  let light=normalize(vec3f(1.6*u.light+.6,.92,1.));
  let diffuse=.44+.49*dot(n,light)+.19*v.st.y;
  let grain=hash(floor(v.st*vec2f(2800,1250)))-.5;
  let rim=smoothstep(.97,1.,v.st.y);
  let tint=mix(vec3f(.76,.28,.08),vec3f(1.12,.96,.7),sqrt(v.st.y));
  return vec4f(tint*diffuse+.085*grain+.085*rim,1);
}
@vertex fn pickVS(@builtin(vertex_index) id:u32)->Surface {
  let v=surface(id);
  return Surface(vec4f((v.clip.xy-u.cursor)*u.size,v.clip.zw),v.st,v.p);
}
@fragment fn pickFS(v:Surface)->@location(0) vec4u {
  return vec4u(u32(round(v.st.x*31.))+1u,0,0,0);
}
