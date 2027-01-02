override BOKEH_TAPS: i32 = 41;
override GLOW_RAD: i32 = 9;

@vertex fn screen(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return vec4f(select(-1.,3.,i==1u),select(-1.,3.,i==2u),0,1);
}
fn tame(c:vec4f)->vec4f{return vec4f(c.rgb/(1.+luma(c.rgb)),c.a);}
fn untame(c:vec4f)->vec4f{return vec4f(c.rgb/max(.02,1.-luma(c.rgb)),c.a);}

// Reprojects the previous frame. Truck pixels follow the truck instead of the ground.
@fragment fn settle(@builtin(position) at:vec4f)->@location(0) vec4f{
  let id=vec2i(at.xy);
  let now=tame(textureLoad(wetMap,id,0));
  if(f.reset>0.){return untame(now);}
  var low=now; var high=now; var mean=now; var square=now*now;
  var best=textureLoad(depthMap,id,0);
  var spot=vec2i(0);
  for(var i=0;i<8;i++){
    let k=array<vec2i,8>(vec2i(-1,-1),vec2i(0,-1),vec2i(1,-1),vec2i(-1,0),vec2i(1,0),vec2i(-1,1),vec2i(0,1),vec2i(1,1))[i];
    let q=clamp(id+k,vec2i(0),vec2i(f.size)-1);
    let c=tame(textureLoad(wetMap,q,0));
    mean+=c;square+=c*c;
    let d=textureLoad(depthMap,q,0);
    if(d>best){best=d;spot=k;}
  }
  mean/=9.;
  let spread=sqrt(max(vec4f(0),square/9.-mean*mean))*1.4;
  low=mean-spread;high=mean+spread;
  let pixel=at.xy+vec2f(spot);
  var p=f.eye+ray(pixel)*(NEAR/max(best,.0004));
  let kind=round(textureLoad(albedoMap,clamp(id+spot,vec2i(0),vec2i(f.size)-1),0).a*16.);
  if(kind>=TRUCK&&kind<=LAMP){
    let v=p-f.truck[3].xyz;
    p=(f.truck0*vec4f(dot(v,f.truck[0].xyz),dot(v,f.truck[1].xyz),dot(v,f.truck[2].xyz),1)).xyz;
  }
  let v=p-f.eye0;
  let w=dot(v,f.forward0);
  let uv=vec2f(dot(v,f.right0)/f.aspect,dot(v,f.up0))*f.focal0/max(w,.01)*vec2f(.5,-.5)+.5-vec2f(spot)/f.size;
  if(w<NEAR||any(uv<vec2f(0))||any(uv>vec2f(1))){return untame(now);}
  let old=clamp(tame(textureSampleLevel(historyMap,smoothly,uv,0)),low,high);
  return untame(mix(old,now,.1));
}

// The half-resolution input weights four taps by focus and brightness.
@fragment fn gatherDown(@builtin(position) at:vec4f)->@location(0) vec4f{
  let id=vec2i(at.xy)*2;
  var tap:array<vec4f,4>;
  var near=99.;
  for(var i=0;i<4;i++){
    tap[i]=textureLoad(sharpMap,min(id+vec2i(i&1,i>>1),vec2i(f.size)-1),0);
    near=min(near,tap[i].a);
  }
  var sum=vec4f(0); var total=0.;
  for(var i=0;i<4;i++){
    let w=1./(1.+.3*luma(tap[i].rgb))/(1.+abs(tap[i].a-near));
    sum+=tap[i]*w;total+=w;
  }
  return vec4f(sum.rgb/total,near*.5);
}
// A disc gather. Each tap counts when its own blur circle reaches this pixel.
@fragment fn bokeh(@builtin(position) at:vec4f)->@location(0) vec4f{
  let size=vec2f(textureDimensions(halfMap));
  let here=textureLoad(halfMap,vec2i(at.xy),0);
  let widest=f.bokeh*.58;
  let turn=dither(at.xy)*TAU;
  var sum=here.rgb; var total=1.; var front=0.;
  let taps=BOKEH_TAPS;
  for(var i=1;i<=taps;i++){
    let r=widest*sqrt(f32(i)/f32(taps));
    let a=f32(i)*2.3999632+turn*.35;
    let q=textureSampleLevel(halfMap,smoothly,(at.xy+vec2f(cos(a),sin(a))*r)/size,0);
    var reach=abs(q.a);
    if(q.a>here.a){reach=min(reach,abs(here.a)*1.6);}
    let m=smoothstep(r-.8,r+.8,reach);
    sum+=mix(sum/total,q.rgb,m);
    total+=1.;
    front+=m*smoothstep(-.8,-2.5,q.a);
  }
  return vec4f(sum/total,sat(front/f32(taps)*2.1));
}
@fragment fn glowDown(@builtin(position) at:vec4f)->@location(0) vec4f{
  let size=vec2f(textureDimensions(halfMap));
  var sum=vec3f(0);
  for(var i=0;i<16;i++){
    let q=(at.xy-.5+(vec2f(f32(i%4),f32(i/4))+.5)/4.)*4./size;
    let c=textureSampleLevel(halfMap,smoothly,q,0).rgb;
    sum+=c*smoothstep(.8,2.2,luma(c));
  }
  return vec4f(sum/16.,1);
}
fn smear(source:texture_2d<f32>,at:vec2f,step:vec2f)->vec4f{
  var sum=vec3f(0); var total=0.;
  for(var i=-GLOW_RAD;i<=GLOW_RAD;i++){
    let w=exp(-f32(i*i)/28.);
    sum+=w*textureSampleLevel(source,smoothly,(at+step*f32(i)*1.5)/vec2f(textureDimensions(source)),0).rgb;total+=w;
  }
  return vec4f(sum/total,1);
}
@fragment fn glowAcross(@builtin(position) at:vec4f)->@location(0) vec4f{return smear(glowMap,at.xy,vec2f(1,0));}
@fragment fn glowUp(@builtin(position) at:vec4f)->@location(0) vec4f{return smear(glowSoft,at.xy,vec2f(0,1));}

fn film(x:vec3f)->vec3f{
  return clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),vec3f(0),vec3f(1));
}
@fragment fn develop(@builtin(position) at:vec4f)->@location(0) vec4f{
  let uv=at.xy/f.size;
  let id=vec2i(at.xy);
  let sharp=textureLoad(sharpMap,id,0);
  let px=1./f.size;
  var soft=vec4f(0);
  for(var i=0;i<4;i++){
    let a=f32(i)*TAU*.25+.5;
    soft+=textureSampleLevel(bokehMap,smoothly,uv+vec2f(cos(a),sin(a))*px*1.5,0)*.25;
  }
  var around=vec3f(0);
  for(var i=0;i<4;i++){
    let k=array<vec2i,4>(vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1))[i];
    around+=textureLoad(sharpMap,clamp(id+k,vec2i(0),vec2i(f.size)-1),0).rgb*.25;
  }
  let crisp=clamp(sharp.rgb+(sharp.rgb-around)*.32,sharp.rgb*.6,sharp.rgb*1.5);
  let blur=max(smoothstep(mix(.5,.28,f.scale.x),mix(2.6,1.65,f.scale.x),abs(sharp.a)),soft.a);
  var c=mix(crisp,soft.rgb,blur);
  c+=textureSampleLevel(glowMap,smoothly,uv,0).rgb*f.horizon.w;
  let q=(uv-.5)*vec2f(min(f.aspect,1.6)/1.6,1.);
  c*=1.06-.85*dot(q,q);
  c=film(c*f.fillUp.w);
  c=mix(c,c*c*(3.-2.*c),.3);
  c=mix(vec3f(luma(c)),c,f.fillDown.w);
  c=mix(c,c*f.grade.rgb+vec3f(.004,.003,.004),.7);
  c=pow(c,vec3f(1./2.2));
  let grit=fract(sin(dot(at.xy+f.tick%64.*3.7,vec2f(12.9898,78.233)))*43758.5453);
  return vec4f(c+(grit-.5)*.012,1);
}
