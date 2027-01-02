// Maverick density profile in a lower, broken bank above the approach.
@group(0) @binding(41) var vapour:texture_3d<f32>;
@group(0) @binding(42) var wind:sampler;
@group(0) @binding(43) var scatterLut:texture_3d<f32>;
@group(0) @binding(44) var clampEdge:sampler;
@group(0) @binding(45) var mist:texture_2d<f32>;
const lowDeck=143.;
const highDeck=224.;
fn cloudNoise(p:vec3f)->f32{return textureSampleLevel(vapour,wind,p/128.,0.).r;}
fn cloudDensity(p:vec3f,fine:bool)->f32{
 let h=(p.y-lowDeck)/(highDeck-lowDeck);
 if(h<=0.||h>=1.){return 0.;}
 let q=p*.03+vec3f(c.clock.x*.06,0.,0.);
 var field=cloudNoise(q)*.55+cloudNoise(q*2.17+7.)*.28;
 if(fine){field+=cloudNoise(q*5.3)*.12+cloudNoise(q*12.7)*.07;}else{field+=.095;}
 let profile=smoothstep(0.,.18,h)*(1.-smoothstep(.45,1.,h));
 let clump=cloudNoise(vec3f(p.x,0.,p.z)*.0085+vec3f(17.,9.,3.));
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
 var t=start;
 for(var i=0;i<46;i++){
  if(t>=end || trans<.025){break;}
  let step=min(end-t,3.6+t*.062);
  let p=eye+r*(t+.5*step);
  let d=cloudDensity(p,t<430.);
  if(d>.002){
   let shade=cloudDensity(p+sun*13.,false)*1.5+cloudDensity(p+sun*34.,false);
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
 let layer=textureSampleLevel(mist,clampEdge,uv,0.);
 return layer*coverage*smoothstep(4.,28.,dist)*smoothstep(42.,98.,c.eye.y);
}
