// Maverick density profile in a lower, broken bank above the approach.
@group(0) @binding(41) var vapour:texture_3d<f32>;
@group(0) @binding(42) var wind:sampler;
@group(0) @binding(43) var scatterLut:texture_3d<f32>;
@group(0) @binding(44) var clampEdge:sampler;
@group(0) @binding(45) var mist:texture_2d<f32>;
const lowDeck=143.;
const highDeck=224.;
const cloudTilt=mat3x3f(.36,.48,-.8,-.8,.6,0.,.48,.64,.6);
fn cloudNoiseS(p:vec3f,smoothNear:bool)->f32{
 let tp=cloudTilt*p;
 if(!smoothNear){return textureSampleLevel(vapour,wind,tp/128.,0.).r;}
 let q=tp-.5;
 let i=floor(q);
 let f=q-i;
 let s=f*f*(3.-2.*f);
 return textureSampleLevel(vapour,wind,(i+s+.5)/128.,0.).r;
}
fn cloudDensity(p:vec3f,fineW:f32,smoothNear:bool)->f32{
 let h=(p.y-lowDeck)/(highDeck-lowDeck);
 if(h<=0.||h>=1.){return 0.;}
 let q=p*.03+vec3f(c.clock.x*.06,0.,0.);
 var field=cloudNoiseS(q,smoothNear)*.55+cloudNoiseS(q*2.17+7.,smoothNear)*.28;
 if(fineW>0.){
  let hi=cloudNoiseS(q*5.3,smoothNear)*.12+cloudNoiseS(q*12.7,smoothNear)*.07;
  field+=mix(.095,hi,fineW);
 }else{field+=.095;}
 let profile=smoothstep(0.,.18,h)*(1.-smoothstep(.45,1.,h));
 let clump=cloudNoiseS(vec3f(p.x,0.,p.z)*.0085+vec3f(17.,9.,3.),smoothNear);
 let core=1.-smoothstep(30.,88.,length(p.xz-vec2f(28.,-690.)));
 return saturate((field-.736+profile*.2+(clump-.5)*.98+.31*core)*5.)*profile;
}
@fragment fn bankMarch(@builtin(position) pix:vec4f)->@location(0) vec4f{
 let uv=pix.xy/ceil(c.screen.xy/4.);
 let r=pixelRay(uv*vec2f(2,-2)+vec2f(-1,1));
 let eye=c.eye.xyz;
 let span=(vec2f(lowDeck,highDeck)-eye.y)/select(r.y,.0001,abs(r.y)<.0001);
 let start=max(0.,min(span.x,span.y));
 let end=min(1120.,max(span.x,span.y));
 let sun=sunDir();
 let night=c.params.z>=5.;
 var col=vec3f(0);
 var trans=1.;
 // 2x2 ordered step offset cancelled exactly by bankOver's 4-tap tent filter.
 let cell=vec2u(pix.xy)&vec2u(1u);
 let dither=(f32((2u*cell.x+3u*cell.y)&3u)+.5)*.25;
 var t=start+dither*(2.6+start*.036);
 for(var i=0;i<64;i++){
  if(t>=end || trans<.02){break;}
  let step=min(end-t,2.6+t*.036);
  let p=eye+r*t;
  let fineW=smoothstep(460.,280.,t);
  let smoothNear=t<280.;
  let d=cloudDensity(p,fineW,smoothNear);
  if(d>.002){
   let shade=cloudDensity(p+sun*13.,0.,false)*1.5+cloudDensity(p+sun*34.,0.,false);
   let h=saturate((p.y-lowDeck)/(highDeck-lowDeck));
   let light=evalCloudLabLighting(scatterLut,clampEdge,shade,dot(r,sun),h,saturate(1.-shade*.3),
     vec3f(1.95,1.63,1.31),vec3f(.65,.95,1.7),vec3f(.36,.29,.25),1.);
   let lit=light*exp(-shade*.29)*select(vec3f(1.),vec3f(.105,.146,.224),night);
   let a=1.-exp(-d*step*.039);
   // Daylight geometry has already been developed. Keep the moonlit path
   // linear for the Neon/Noir film pass, but roll off sunlit cloud peaks here.
   var radiance=mix(lit,airlight(r),smoothstep(230.,1050.,t));
   if(!night){radiance=radiance/(radiance+vec3f(.54));}
   col+=trans*a*radiance;
   trans*=1.-a;
  }
  t+=step;
 }
 return vec4f(col,1.-trans);
}
@fragment fn bankOver(@builtin(position) pix:vec4f)->@location(0) vec4f{
 let uv=pix.xy/c.screen.xy;
 let ray=pixelRay(uv*vec2f(2,-2)+vec2f(-1,1));
 let raw=textureLoad(sceneDepth,vec2i(pix.xy),0);
 let dist=.12/max(.000001,(1.-raw)*dot(ray,pixelRay(vec2f(0))));
 let at=c.eye.y+ray.y*dist;
 let through=min(highDeck,max(at,c.eye.y))-max(lowDeck,min(at,c.eye.y));
 let inside=c.eye.y>lowDeck && c.eye.y<highDeck;
 let coverage=select(saturate(through/max(.001,abs(ray.y)*42.)),1.,inside && abs(ray.y)<.0001);
 // One-texel tent reconstruction over the quarter-res cloud buffer removes 2x2 jitter.
 let size=vec2f(textureDimensions(mist));
 let q=uv*size-.5;
 let base=floor(q);
 let f=q-base;
 var wx=array<f32,4>((1.-f.x)*.25,.5-f.x*.25,.25+f.x*.25,f.x*.25);
 var wy=array<f32,4>((1.-f.y)*.25,.5-f.y*.25,.25+f.y*.25,f.y*.25);
 let low=vec2f(wx[0]+wx[1],wy[0]+wy[1]);
 let a=base-1.+vec2f(wx[1],wy[1])/low;
 let b=base+1.+vec2f(wx[3],wy[3])/(1.-low);
 var layer=vec4f(0);
 for(var k=0;k<4;k++){
  let right=(k&1)==1;let down=k>1;
  let tap=(vec2f(select(a.x,b.x,right),select(a.y,b.y,down))+.5)/size;
  let w=select(low.x,1.-low.x,right)*select(low.y,1.-low.y,down);
  layer+=textureSampleLevel(mist,clampEdge,tap,0.)*w;
 }
 return layer*coverage*smoothstep(4.,28.,dist)*smoothstep(42.,98.,c.eye.y);
}
