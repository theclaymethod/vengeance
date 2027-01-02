const vertexShader=`
attribute vec4 coat;
attribute vec2 features;
varying vec3 world,axis;
varying vec4 paint;
varying vec2 sheet,unit,serial;
varying vec2 panel;
void main(){
  mat3 m=mat3(instanceMatrix);
  vec3 size=vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]));
  vec4 block=instanceMatrix*vec4(position,1.);
  world=block.xyz;
  axis=normalize(m*(normal/size));
  unit=uv;
  size=sqrt(size);
  panel=abs(normal.z)>.74?size.xy:(abs(normal.y)>.74?size.xz:size.zy);
  if(features.y==1.&&abs(normal.y)<.5)panel.x*=3.14159;
  sheet=uv*panel;
  paint=coat;
  // Only the outward cap is optical. In particular a grazing view or
  // the reflected eye must never see an LED pattern around the barrel.
  if((coat.a==4.&&normal.z<.5)||
     (((coat.a>=5.&&coat.a<=7.)||coat.a>=11.)&&normal.y<.5))
    paint=vec4(.027,.031,.037,0.);
  serial=features;
  if(features.y==1.&&abs(normal.y)>.5)serial.y=-1.;
  gl_Position=projectionMatrix*viewMatrix*block;
}`
const fragmentShader=`
uniform vec3 moonDir;
uniform highp sampler2DShadow trussMap;
uniform sampler2D textureGrain;
uniform mat4 trussLight;
uniform vec4 stationEmitters[4];
uniform vec3 beacons,redLens[6],redAxis;
uniform float routeS,time;
varying vec3 world,axis;
varying vec4 paint;
varying vec2 sheet,unit,serial;
varying vec2 panel;
float hash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float grain(vec2 p){
  return texture2D(textureGrain,(p+.5)/256.).r;
}
float sat(float n){return min(1.,max(0.,n));}
// Integrate the footprint of a thin conductor. Preserve its energy when
// a single pixel spans several conductors along a receding panel.
float seam(float c,float w){
  float h=max(.00001,fwidth(c)*.5);
  float d=abs(fract(c+.5)-.5);
  float coverage=clamp(w+h-d,0.,2.*min(w,h))/(2.*h);
  return mix(coverage,2.*w,smoothstep(.23,.49,h));
}
vec3 glint(vec3 D,vec3 E,vec3 N,float r,vec3 f){
  vec3 H=normalize(D+E);
  float nh=sat(dot(N,H));
  float den=mix(1.,r*r,nh*nh);
  float k=min(18.,r*r/(.0021+3.14159*den*den));
  float f1=1.-sat(dot(E,H)),f2=f1*f1;
  return (f+(1.-f)*(f2*f2*f1))*k;
}
// A local reflection of the warm backplanes, cool horizon and seven
// longitudinal glass lanes. The probe is being written while the station
// renders, so never sample the probe texture here.
vec3 enclosure(vec3 D,float y){
  float e=dot(D,vec3(0.,.918,-.397));
  float distance=y/max(.013,-e);
  float x=world.x+D.x*distance;
  float side=abs(D.x);
  float back=1.-smoothstep(.09,.29,abs(e-.055));
  vec3 sky=vec3(.012,.021,.045);
  sky+=vec3(.31,.16,.038)*back*side*side;
  float horizon=abs(e-.28);
  sky+=vec3(.62,.75,1.)*(.31/(1.+420.*horizon*horizon));
  vec3 lane=vec3(.36,.043,.045);
  lane=mix(lane,vec3(.38,.21,.018),smoothstep(-10.,-5.,x));
  lane=mix(lane,vec3(.038,.39,.18),smoothstep(-5.,0.,x));
  lane=mix(lane,vec3(.022,.08,.39),smoothstep(1.,5.,x));
  lane=mix(lane,vec3(.27,.05,.29),smoothstep(6.,10.,x));
  return mix(sky,lane,smoothstep(.03,.22,-e)*(1.-smoothstep(9.,12.,abs(x))));
}
void main(){
  vec3 N=normalize(axis);
  vec3 V=normalize(cameraPosition-world);
  int kind=int(paint.a+.5);
  vec3 albedo=paint.rgb*(.87+.22*serial.x);
  vec3 source=vec3(0.);
  float rough=.24;
  float metal=.65;
  vec2 q=sheet+serial.x*vec2(48.1,63.3);
  float band=grain(q*vec2(125.,3.));
  float detail=1.-smoothstep(.007,.05,length(fwidth(sheet)));
  float micro=grain(q*143.)-.5;
  float noise=grain(q*8.6)-.5;
  vec3 uvw=(trussLight*vec4(world+N*.023,1.)).xyz*.5+.5;
  float open=texture(trussMap,vec3(uvw.xy,uvw.z-.00019));
  vec2 border=min(sheet,panel-sheet);
  float rimDist=min(border.x,border.y);
  bool barrel=serial.y>.5&&serial.y<1.5;
  if(barrel)rimDist=border.y;
  if(serial.y<0.)rimDist=(.5-length(unit-.5))*panel.x;
  float a=max(.000001,fwidth(rimDist));
  float edge=(1.-smoothstep(.003-a*.55,.009+a*.55,rimDist))*min(1.,.016/a);
  float shade=1.;
  if(barrel){
    // Sleeves, ferrules and the black line beside a weld at the end of
    // long sections. Distance is measured from the nearer socket.
    float weld=abs(rimDist-.093);
    shade=.35+.65*smoothstep(.0,min(.24,panel.y*.3),rimDist);
    float bead=1.-smoothstep(.004,.017+.5*a,weld);
    edge+=bead*(1.-smoothstep(.004,.059,a))*smoothstep(.48,1.1,panel.y);
  }
  if(kind==1){
    metal=.14;
    rough=.38;
    albedo*=1.+noise*.12+micro*.09*detail;
    if(serial.y>1.5){
      float socket=length(abs(sheet-.5*panel)-.13);
      float wear=1.-smoothstep(.027,.061+.38*a,socket);
      shade*=1.-.92*wear;
      edge+=.71*(1.-smoothstep(.002,.009+.32*a,abs(socket-.052)));
    }
  }else if(kind==2){
    // Crimped foil blankets. Long folds along the roll are interrupted by
    // shallow diagonal buckles and a second, finer set of creases.
    vec2 wrinkle=q*vec2(8.1,5.7);
    float face=grain(wrinkle)-.5;
    float fold=grain(wrinkle.yx*vec2(2.2,.68)+.38*face)-.5;
    float line=grain(wrinkle*vec2(2.6,3.4)+vec2(fold,face)*.7)-.5;
    vec2 crimp=vec2(grain(wrinkle*vec2(4.1,2.5)+fold),grain(wrinkle*2.96+face))-.5;
    float crease=face+fold*.61+line*.67+.43*crimp.y;
    float lip=1.-smoothstep(.0,.056+.32*fwidth(crease),abs(crease));
    float join=seam(sheet.y*2.2,.024);
    vec3 slope=vec3(face*1.34+fold,line*.92+noise,fold*1.6-face)+
      vec3(crimp.x,.7*crimp.y,crimp.y-crimp.x)*(.74+.61*detail);
    slope+=vec3(.28,.21,-.47)*(2.*smoothstep(-.04,.04,crease)-1.);
    N=normalize(N+slope*(.7+.21*detail)*(1.-join));
    vec3 ray=reflect(-V,N);
    float catchLight=sat(ray.y*.57+.44);
    float crest=sat(lip-.44*join);
    source=vec3(1.,.47,.081)*(.019+.61*pow(catchLight,8.)+.082*crest)*(.48+.52*open);
    albedo*=.47+.49*line+.53*abs(fold)+.32*crest;
    metal=.98;rough=.16+.12*join;
  }else if(kind==3){
    // Reconstruct a hard shadow edge on the broad film when the camera
    // sees several pixels per shadow texel. Sample only the static depth
    // comparisons; retain a narrow lit/dark transition.
    vec2 texels=vec2(textureSize(trussMap,0));
    float magnified=1.-smoothstep(.47,.98,length(fwidth(uvw.xy)*texels));
    if(magnified>.0&&open>.0&&open<1.){
      vec2 d=.79/texels;
      vec3 p=vec3(uvw.xy,uvw.z-.00019);
      float x=texture(trussMap,p+vec3(d.x,0.,0.))+texture(trussMap,p-vec3(d.x,0.,0.));
      float y=texture(trussMap,p+vec3(0.,d.y,0.))+texture(trussMap,p-vec3(0.,d.y,0.));
      open=mix(open,smoothstep(.238,.762,(x+y+open)*.2),magnified);
    }
    // Keep the cell pitch constant across bays of different lengths.
    // Split the flexible backing into two-column, three-row strings.
    vec2 count=max(vec2(3.,4.),floor(panel*vec2(1.48,1.05)+.5))*vec2(2.,3.);
    vec2 cell=unit*count;
    vec2 pixel=fwidth(cell);
    float visible=1.-smoothstep(.18,.87,max(pixel.x,pixel.y));
    float tile=(hash(floor(cell)+serial.x)-.5)*visible;
    float string=(hash(floor(cell*vec2(.5,.33333))+serial.x)-.5)*(.49+.51*visible);
    vec2 local=fract(cell)-.5;
    float aa=.48*max(.0001,pixel.x+pixel.y);
    float cutCorner=smoothstep(.874-aa,.874+aa,abs(local.x)+abs(local.y))*visible;
    float split=max(seam(cell.x,.03),seam(cell.y,.033));
    float strip=seam(cell.y/3.,.034);
    float bus=seam(cell.y/3.-.013,.008);
    float tab=seam(cell.y,.085)*seam(cell.x-.5,.067);
    float trace=seam(cell.x*6.+.5,.034);
    float ribbon=seam(cell.x*.5,.025);
    float frame=smoothstep(.028,.079,rimDist);
    float bow=grain(q*vec2(1.3,.72))-.5;
    float curl=sin(12.5664*unit.y+serial.x+bow*1.4);
    vec2 slope=local*(.018+.07*tile)*visible;
    N=normalize(N+vec3(0.,.052*curl+.12*string+.084*tile+slope.y,.22*bow+.13*tile+slope.x));
    vec3 ray=reflect(-V,N);
    float wave=dot(ray,vec3(0.,.918,-.397))-.47;
    float glint=.51/(1.+357.*wave*wave);
    vec3 film=albedo*max(.23,.86+.62*tile+.71*string+.59*bow);
    film*=1.+vec3(-.17,.19,.64)*(string*.53+tile);
    float cut=max(strip,max(max(split,ribbon),cutCorner));
    float contact=sat(bus+tab+.23*trace*(1.-split));
    albedo=mix(film,vec3(.047,.026,.016),cut*.91);
    albedo=mix(albedo,vec3(.94,.56,.19),contact);
    albedo=mix(albedo,vec3(.59,.48,.32),tab);
    albedo=mix(vec3(.048,.061,.073),albedo,frame);
    source=((.017+.047*(.5+bow))*film+vec3(1.,.51,.137)*
       (.18*contact+.08*ribbon+glint*(1.-cut)))*frame*(.31+.69*open);
    metal=.92;rough=.154+.16*cut;
  }else if(kind==4){
    // Separate reflector cups, recessed behind a narrow ceramic frame.
    vec2 uv=unit*vec2(6.,3.);
    float distance=length(fract(uv)-.5);
    float resolve=1.-smoothstep(.12,.45,length(fwidth(uv)));
    float grille=max(seam(uv.x,.034),seam(uv.y,.055));
    float cup=1.-smoothstep(.15,.48,distance);
    float power=mix(3.6,.92+cup*7.6,resolve);
    source=paint.rgb*power*(1.-.89*grille)*smoothstep(.0,.04,rimDist);
    albedo=vec3(.044);
    metal=.0;
  }else if(kind>=5&&kind<=7){
    vec2 d=2.*unit-1.;
    float lens=length(d);
    float live=beacons[kind-5];
    vec2 grid=unit*vec2(10.,12.);
    grid.x+=mod(floor(grid.y),2.)*.5;
    float leds=1.-smoothstep(.21,.5,length(fract(grid)-.5));
    float hit=smoothstep(.47,.81,1.-length(d+vec2(.29,-.27)));
    float aperture=1.-smoothstep(.82,.986,lens);
    // A dark reflector is still a curved glass surface when the current
    // is cut. The upper rim catches the cool overhead truss.
    float coat=1.-smoothstep(.0,.065,abs(lens-.804));
    float arc=coat*smoothstep(.08,.7,d.y)*smoothstep(-.85,.25,-d.x);
    albedo=vec3(.075,.001,.002);
    source=aperture*(vec3(.027,.002,.003)*(.51+.49*leds)+
                vec3(4.2,.012,.003)*live*(.52+1.16*leds)+
                vec3(1.3,.33,.053)*live*live*leds*(.23+hit));
    source+=vec3(.11,.13,.16)*(arc+.24*hit)*(.94-.75*live);
    rough=.14;
  }else if(kind==8){
    albedo*=.59+.41*seam(sheet.y*48.,.25);
    rough=.43;
  }else if(kind==9){
    float stripes=seam((sheet.x+sheet.y)*3.6+.25,.25);
    albedo=mix(albedo,vec3(.017,.014,.011),stripes);
    rough=.39;metal=.21;
  }else if(kind==10){
    metal=.1;
    source=paint.rgb*(1.8+.57*sin(time*2.+serial.x));
  }else if(kind==11){
    float d=length(unit*2.-1.);
    albedo=vec3(.066,.072,.082);
    float gate=dot(world,vec3(0.,-.411,-.912))-routeS;
    float check=(1.-smoothstep(2.,13.,abs(gate-5.)));
    source=mix(paint.rgb,vec3(.68,.86,1.),check)*
      (1.-smoothstep(.41,.87,d))*(.46+.18*seam(unit.y*4.,.19)+check*.87);
  }else if(kind==12){
    // Convex inspection-camera objective, with two retaining rings.
    vec2 p=2.*unit-1.;
    float d=length(p);
    vec3 X=normalize(cross(vec3(0.,1.,0.),N));
    N=normalize(N+(p.y*X-p.x*cross(N,X))*.54);
    float stop=smoothstep(.32,.49,d)*(1.-smoothstep(.71,.83,d));
    albedo=vec3(.009,.013,.021)+paint.rgb*.67*stop;
    float ring=1.-smoothstep(.0,.04+fwidth(d),abs(d-.89));
    source=vec3(.043,.12,.16)*ring;
    metal=.37;rough=.135;
  }else{
    albedo*=.83+.21*band+.14*noise+micro*detail*.15;
    rough+=micro*.06*detail;
  }
  vec3 F0=mix(vec3(.037),albedo,metal);
  vec3 diffuse=albedo*(1.-metal*.68);
  float y=dot(world,vec3(0.,.918,-.397));
  float grazing=pow(1.-sat(dot(N,V)),4.);
  vec3 bounced=mix(vec3(.29,.044,.042),vec3(.084,.109,.29),sat(world.x*.23+.5));
  bounced=mix(bounced,vec3(.079,.32,.18),exp(-world.x*world.x*.033));
  vec3 ambient=(.017+sat(N.y)*.023)*vec3(.48,.65,1.);
  ambient+=bounced*(.10+.65*sat(-N.y))*(1.-.61*smoothstep(1.,9.,y));
  vec3 outputLight=ambient*albedo;
  vec3 reflected=enclosure(reflect(-V,N),y);
  outputLight+=reflected*mix(F0,vec3(.75),grazing)*(.32+1.18*metal)*(kind==3?.41:1.);
  float sunlight=sat(dot(N,moonDir));
  vec3 spec=glint(moonDir,V,N,rough,F0);
  outputLight+=vec3(.72,.83,1.04)*(diffuse+spec)*sunlight*1.15*open;
  outputLight+=.018*grazing*vec3(.47,.63,.85);
  outputLight+=edge*(.092+.53*sunlight*open)*mix(vec3(.63,.73,.86),F0,.34);
  for(int i=0;i<4;i++){
    vec3 delta=stationEmitters[i].xyz-world;
    float d2=dot(delta,delta);
    vec3 L=delta*inversesqrt(max(.0001,d2));
    float watt=stationEmitters[i].w*36./(4.+d2);
    vec3 light=(i==0||i==2?vec3(1.,.82,.58):vec3(.57,.76,1.04))*watt;
    outputLight+=light*(diffuse+glint(L,V,N,rough,F0))*sat(dot(N,L));
  }
  // The vanes and the adjacent truss catch each pair of red lamps.
  // Behind the backing plate only a small rim catches the spill.
  if(beacons.x>.5&&(kind<4||kind>7)){
    vec3 off=redLens[2]-world;
    float z=dot(off,redAxis);
    if(z<.46&&dot(off,off)<43.){
      float energy=0.;
      for(int i=0;i<6;i++){
        vec3 delta=redLens[i]-world;
        float d2=max(.001,dot(delta,delta));
        vec3 L=delta*inversesqrt(d2);
        float sheen=pow(sat(dot(L,reflect(-V,N))),15.);
        energy+=beacons[i/2]*(.23+sat(dot(L,N))+.95*sheen)/(.16+d2);
      }
      vec3 response=.033+.28*diffuse+.17*F0;
      outputLight+=vec3(1.,.018,.003)*response*energy*(1.-smoothstep(.05,.46,z))
        *(1.-smoothstep(24.,43.,dot(off,off)));
    }
  }
  float mask=kind==2?.64:kind==3?1.35:kind==1?.55:.47;
  #ifdef MIRROR_GANTRY
    float travel=length(world-cameraPosition);
    float reflection=.79-.38*smoothstep(7.,41.,travel);
    mask*=reflection;
    if(kind<5||kind>7)source*=kind==4?.56:reflection;
  #endif
  gl_FragColor=vec4(outputLight*(mask*shade)+source,1.);
}`
export function optics(T,U){
  // Seeded, tileable microstructure. Mip levels remove shimmer when the
  // brushed grain or creases fall below the pixel sampling rate.
  const bytes=new Uint8Array(256*256)
  let seed=646
  for(let i=0;i<bytes.length;i++){
    seed=Math.imul(1664525,seed)+1013904223|0
    bytes[i]=seed>>>24
  }
  const map=new T.DataTexture(bytes,256,256,T.RedFormat)
  map.wrapS=map.wrapT=T.RepeatWrapping
  map.minFilter=T.LinearMipmapLinearFilter
  map.magFilter=T.LinearFilter
  map.generateMipmaps=map.needsUpdate=true
  const beacons={value:new T.Vector3()}
  const shader=new T.ShaderMaterial({uniforms:{...U,beacons,textureGrain:{value:map}},vertexShader,fragmentShader})
  return {shader,beacons}
}
