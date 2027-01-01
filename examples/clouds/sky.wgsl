@group(0) @binding(1) var lut:texture_storage_3d<rgba16float,write>;
@group(0) @binding(2) var lattice:texture_3d<f32>;
@group(0) @binding(3) var wrap:sampler;
@group(0) @binding(4) var volume:texture_storage_3d<rgba16float,write>;
@group(0) @binding(5) var<uniform> frame:Camera;
@group(0) @binding(6) var linearSampler:sampler;
@group(0) @binding(7) var clouds:texture_3d<f32>;
@group(0) @binding(8) var lighting:texture_3d<f32>;

// Fold the fixed sky height and distant secondary source into a 3-axis field.
@compute @workgroup_size(4,4,4)
fn phase(@builtin(global_invocation_id) id:vec3u){
  let p=vec3f(id)/vec3f(63,63,15);
  let s=neural(SmokeSample(p.x,1.,1.,p.y,p.z,.72));
  let c=clamp(s.scatter,vec3f(0),vec3f(.98));
  textureStore(lut,id,vec4f(c/(1.-c),s.shadow));
}

fn noise(p:vec3f)->f32{
  let t=fract(p);
  return textureSampleLevel(lattice,wrap,(floor(p)+t*t*(3.-2.*t)+.5)/64.,0).r-.5;
}

struct Camera {
  screen:vec4f,
  eye:vec4f,
  look:vec4f,
  course:vec4f,
}

const extent=vec3f(12,6,12);
const sun=vec3f(.32,.25,.9149);

fn puff(p:vec3f,c:vec3f,r:vec3f)->f32{
  return (1.-length((p-c)/r))*min(r.x,min(r.y,r.z));
}

@compute @workgroup_size(4,4,4)
fn form(@builtin(global_invocation_id) id:vec3u){
  let t=frame.screen.z;
  let world=((vec3f(id)+.5)/vec3f(textureDimensions(volume))-.5)*extent;
  let axis=frame.course.xy;
  let side=vec2f(axis.y,-axis.x);
  let delta=world-frame.eye.xyz;
  let z=dot(delta.xz,axis);
  let x=dot(delta.xz,side);
  let y=delta.y;
  // Expand the bow wave in front of the eye and roll the two displaced
  // banks in opposite directions. Sample the original field by inverse flow.
  let wake=smoothstep(-5.,-.4,z)*(1.-smoothstep(1.6,4.6,z));
  let radius=wake*(1.24+.14*sin(z*2.-t*2.));
  let core=vec2f(abs(x)-radius*1.12,y-.05);
  let swirl=6.5*wake*exp(-dot(core,core)*2.4);
  let curl=mat2x2f(cos(swirl),sin(swirl),-sin(swirl),cos(swirl))*core-core;
  let shift=clamp(x*3.,-1.,1.)*(curl.x-radius*.77*exp(-.35*x*x-.65*y*y));
  var p=world+vec3f(side.x*shift,curl.y,side.y*shift);
  let grow=.23*sin(t*1.4+p.z*.85+p.x*1.4);
  p.y-=grow;
  var d=puff(p,vec3f(-2.,-.45,.15),vec3f(2.6,1.1,2.5));
  d=max(d,puff(p,vec3f(-1.9,.48,.75),vec3f(1.32,1.55,1.6)));
  d=max(d,puff(p,vec3f(-2.9,1.32,1.1),vec3f(1.7,.7,1.3)));
  d=max(d,puff(p,vec3f(2.3,-.55,-.45),vec3f(2.9,1.25,2.15)));
  d=max(d,puff(p,vec3f(1.85,.48,-.1),vec3f(1.19,1.12,1.36)));
  d=max(d,puff(p,vec3f(.05,-.15,-.35),vec3f(1.75,.84,1.1)));
  d=max(d,puff(p,vec3f(-3.4,-.87,-2.9),vec3f(1.8,1.15,1.5)));
  d=max(d,puff(p,vec3f(3.,.38,3.4),vec3f(1.72,1.85,1.32)));
  d=max(d,puff(p,vec3f(-.05,-1.1,3.5),vec3f(3.6,.85,1.12)));
  let q=p*1.72-vec3f(.22,.19,.09)*t;
  let f=noise(q)*1.25+noise(q*2.13)*.63+noise(q*4.35)*.32+noise(q*8.62)*.16;
  let gap=length(vec2f(x,y*1.23))-radius+.18*curl.x;
  let density=min(d+f-.07,mix(2.,gap+.29*f,smoothstep(0.,.22,wake)));
  textureStore(volume,id,vec4f(density,0,0,0));
}

@vertex fn full(@builtin(vertex_index) i:u32)->@builtin(position) vec4f{
  return vec4f(array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[i],0,1);
}
fn field(p:vec3f)->f32{
  return textureSampleLevel(clouds,linearSampler,p/extent+.5,0).r;
}
@fragment fn march(@builtin(position) pos:vec4f)->@location(0) vec4f{
  let size=frame.screen.xy;
  let uv=(pos.xy-.5*size)/size.y;
  let a=frame.look;
  let right=vec3f(a.y,0,-a.x);
  let forward=vec3f(a.x*a.w,a.z,a.y*a.w);
  let ray=normalize(forward+1.25*(uv.x*right-uv.y*cross(forward,right)));
  let eye=frame.eye.xyz;
  let lo=(-extent*.5-eye)/ray;
  let hi=(extent*.5-eye)/ray;
  let near=min(lo,hi);
  let far=max(lo,hi);
  let end=min(far.x,min(far.y,far.z));
  let jitter=fract(52.982*fract(dot(pos.xy,vec2f(.06711,.005837))));
  var dist=max(0.,max(near.x,max(near.y,near.z)))+.085*jitter;
  let mu=dot(ray,sun);
  let r=length(ray-sun);
  let warm=vec3f(1.,.69,.4);
  var air=mix(vec3f(.48,.66,.88),vec3f(.006,.045,.16),smoothstep(-.1,.48,ray.y));
  air*=.42+.58*smoothstep(-.52,-.04,ray.y);
  air+=warm*(.052/(r+.045)+2.*exp(-r*10.)+8.*(1.-smoothstep(.028,.032,r)));
  var color=vec3f(0);
  var trans=1.;
  for(var i=0;i<92;i++){
    if(dist>end || trans<.012){break;}
    let p=eye+ray*dist;
    let d=field(p);
    if(d<-.16){dist+=clamp(-d*.42,.09,.42);continue;}
    let q=p*13.-frame.screen.z*vec3f(1.66,1.44,.68);
    let rho=smoothstep(-.12,.17,d+.17*noise(q)+.085*noise(q*2.2));
    if(rho>.005){
      let depth=.13*saturate(field(p+sun*.13)*4.+.5)+
        .26*saturate(field(p+sun*.32)*4.+.5)+.43*saturate(field(p+sun*.66)*4.+.5)+
        .67*saturate(field(p+sun*1.15)*4.+.5)+.94*saturate(field(p+sun*1.95)*4.+.5);
      let optical=1.-exp(-depth*1.6);
      let s=textureSampleLevel(lighting,linearSampler,
        (vec3f(optical,.5+.5*mu,rho)*vec3f(63,63,15)+.5)/vec3f(64,64,16),0);
      let shade=vec3f(.018,.039,.093)*clamp(.85+.41*p.y,.25,1.6);
      let lit=shade+warm*(s.rgb*(.045+1.05*s.a)+(.72+2.75*exp(-r*4.))*exp(-depth*2.9));
      let alpha=1.-exp(-rho*.58);
      color+=trans*alpha*lit;
      trans*=1.-alpha;
    }
    dist+=.085;
  }
  let rgb=color+trans*air;
  return vec4f(pow(1.-exp(-rgb*1.28),vec3f(.4545))+(jitter-.5)/255.,1.);
}
