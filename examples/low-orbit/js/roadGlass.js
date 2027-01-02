import {section} from './roadSection.js';

// Linear light throughout. aRoad = lateral metres, distance, optical lane,
// metres per lane. Analytic antialiasing tapers all high-frequency details.
export function opticalDeck(T,R){
  const defines=R.extensions.has('EXT_color_buffer_float')?{}:{PACKED_TIME:1};
  return new T.ShaderMaterial({
    uniforms:{},defines:{...defines,DECK:1},vertexShader:vertex,fragmentShader:fragment,
    transparent:true,blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneMinusSrcAlphaFactor
  });
}
export const colours=[
  [.98,.025,.016],[1.,.235,.018],[1.,.735,.02],
  [.035,.81,.215],[.018,.54,1.],[.065,.105,1.],[.59,.05,.96]
];

export const vertex = /* glsl */ `
attribute vec3 aRight;
attribute vec4 aRoad;
attribute vec3 aEdge;
varying vec3 vP,vN,vR;
varying vec4 vRoad;
varying vec3 vEdge;
void main(){
  vP=position-cameraPosition;
  vN=normal;
  vR=aRight;
  vRoad=aRoad;
  vEdge=aEdge;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
}
`;

const common = /* glsl */ `
varying vec3 vP,vN,vR;
varying vec4 vRoad;
varying vec3 vEdge;
uniform vec3 bands[7],moonDir,sunDir;
uniform vec3 orbitUp;
uniform float time,sunPower,routeS,detailLevel;
uniform vec4 warnings[4],alerts;
uniform vec4 strikeLight[2];
uniform highp sampler2DShadow glassDepth;
uniform sampler2D glassDye;
uniform mat4 glassLight;
#ifndef PROBE_PASS
uniform sampler2D behind;
uniform samplerCube envMap;
uniform vec2 screenSize;
#endif
float sat(float x){return clamp(x,0.,1.);}
float h(vec2 p){
  vec3 q=fract(p.xyx*.1031);
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
vec3 spectrum(float t,float f){
  int k=int(clamp(floor(t),0.,6.));
  float e=fract(t)-.5;
  int j=clamp(k+(e>0.?1:-1),0,6);
  float a=1.-smoothstep(0.,max(.0001,f),.5-abs(e));
  return mix(bands[k],bands[j],a*.5);
}
// The seven prisms on each branch widen into five and two on the
// inverted fork, four and three on the landing. The inner edge clips
// partial panes. Carry the bezel and the dye on the same coordinate.
vec3 pane(vec2 lane){
  float shear=0.;
  float w=lane.y,s=vRoad.y;
  if(w<2.3){
    float d=s<3500.?min(s-3000.,3330.-s):3921.-s;
    // The light guide touches the glass at its inner lip.
    if(vEdge.y>.5&&d<36.)lane.x+=sign(3.5-lane.x)*.09/w;
    float u=sat(d/36.),slope=mix(w/3.,1.,u*u*(3.-2.*u));
    float anchor=w<1.5?7.:0.,x=lane.x-anchor;
    lane=vec2(anchor+x*slope,w/slope);
    // Differentiate the cubic panel spacing and the gap in track.bands.
    // The left and right lips move in opposite directions.
    float r=sat(d/(s<3500.?65.:63.));
    float bend=r*(1.-r)*(s<3500.?.3:7.5/63.);
    float fan=x*lane.y*(1.-w/3.)*u*(1.-u)/6.;
    shear=(fan+(w<1.5?-bend:bend))*(s<3165.?1.:-1.);
  }
  return vec3(lane,shear);
}
float line(float d,float center,float radius,float px){
  // Integral of a rectangular line over this pixel. At grazing angles the
  // maximum coverage falls with its apparent width instead of shimmering.
  return min(2.*radius/px,sat((radius+.5*px-abs(d-center))/px));
}
float periodicLine(float d,float radius,float px){
  float sharp=line(d,0.,radius,px);
  return mix(sharp,radius*2.,smoothstep(.28,.93,px));
}
float lobe(float mu,float width){
  return exp2(min(0.,mu-1.)*width);
}
vec3 secondary(){
  if(vRoad.y<1170.||vRoad.y>2190.)return vec3(1.);
  vec3 uvw=(glassLight*vec4(vP+cameraPosition,1.)).xyz*.5+.5;
  if(max(abs(uvw.x-.5),abs(uvw.y-.5))>.495)return vec3(1.);
  float incidence=abs(dot(vN,moonDir));
  float occlusion=(1.-texture(glassDepth,vec3(uvw.xy,uvw.z-.007)))*smoothstep(.11,.35,incidence);
  vec3 light=texture2D(glassDye,uvw.xy).rgb;
  return mix(vec3(1.),.20+.28*light,occlusion);
}
vec3 warningLight(vec2 uv,vec2 px){
  // Illuminate the threatened panes in white with one red diagonal
  // cross spanning the full opening, visible at grazing incidence.
  vec4 w=vec4(0.);
  float power=0.;
  vec2 stepSize=clamp(px,vec2(.0001),vec2(.48,1.3));
  vec2 coverage=vec2(0.);
  for(int i=0;i<4;i++){
    if(alerts[i]<=0.)break;
    w=warnings[i];
    if(uv.y<w.x-.65||uv.y>w.y+.65)continue;
    vec2 bounds=min(uv-w.zx,w.wy-uv);
    coverage=clamp(.5+bounds/stepSize,vec2(0.),vec2(1.));
    if(coverage.x*coverage.y>.0){power=alerts[i];break;}
  }
  if(power<=0.)return vec3(0.);
  vec2 edge=.5-abs(fract(uv)-.5);
  vec2 rim=clamp(px*.65,vec2(.012),vec2(.048,.075));
  float seal=max(periodicLine(edge.x,rim.x,px.x),periodicLine(edge.y,rim.y,px.y));
  float rows=1.-smoothstep(.25,.93,px.y);
  vec2 lens=sin(edge*3.14159);
  float lamp=mix(.5,h(floor(uv)),rows);
  float pane=.37+.67*lens.x*mix(.68,lens.y,rows)+.23*lamp;
  vec2 spot=(2.*uv-w.zx-w.wy)/(w.wy-w.zx);
  float focus=exp2(-dot(spot,spot)*2.55);
  // Cooler outer panels surround the warmer centre of the impact.
  float exposure=(.51+.53*power)*(.48+1.25*focus);
  vec3 white=mix(vec3(.77,.91,1.),vec3(1.17,.99,.78),focus);
  vec2 ext=w.wy-w.zx;
  vec2 a=abs(spot);
  vec2 footprint=clamp(2.*px/ext,vec2(.002),vec2(.77));
  float width=footprint.x+footprint.y;
  float fold=abs(a.x-a.y);
  float frost=coverage.x*coverage.y*(1.-seal*.94);
  vec3 core=white*exposure*pane;
  vec3 hot=vec3(1.,.027,.009)*(.67+.42*power);
  float bar=line(fold,0.,.313,width);
  float trim=line(fold,0.,.18,width);
  return mix(core,hot*trim,bar)*frost;
}

// Recessed markers in the glass, always flush with the polished face.
// The split follows K.bands. Near the takeoff small inlays turn into
// a row of transverse slots so a crest cannot hide the launch point.
vec3 locators(vec3 c,vec2 p,vec2 a){
  if(p.y<2918.0||p.y>3582.6||vEdge.y>.5||vEdge.x<-.09)return c;
  vec3 aluminum=vec3(.41,.48,.56);
  vec3 lamp=vec3(1.,.48,.083);
  if(p.y<3088.){
    float gap=3.25*smoothstep(3000.,3065.,p.y);
    float run=3000.-p.y;
    float flare=smoothstep(0.,70.0,run);
    float nose=abs(p.x-4.5)-gap;
    float shoulder=.255+0.205*flare;
    float u=nose-shoulder;
    float reach=smoothstep(2918.0,2918.0+6.,p.y)*(1.-smoothstep(3059.,3088.,p.y));
    float bar=periodicLine(abs(fract((p.y-3000.)*.25-.25)-.5),0.168,a.y*.25);
    // Shallow bronze channel with a dark centre baffle. Seal the
    // assembly at the steel joint between every two panes.
    float segment=abs(fract(p.y*.5)-.5);
    float keeper=periodicLine(.5-segment,.032,.5*a.y);
    float rib=periodicLine(abs(fract(p.y*6.)-.5),.255,a.y*6.);
    float lip=line(u,.0,.088,a.x);
    float cap=line(u,0.,.099,a.x);
    float louver=line(u,.0,0.049,a.x);
    float flange=line(u,-.09,.007,a.x)+line(u,.09,.007,a.x);
    vec3 cover=vec3(.012,.016,.021);
    float shade=line(u,.0,.012,a.x);
    float fresnel=1.-abs(dot(normalize(vP),normalize(vN)));
    vec3 iron=aluminum*(.092+.31*keeper+.39*flange)+c*.31;
    c=mix(c,mix(iron,cover+c*.16,lip*.77),reach*cap*.87);
    float fres=.89-.17*fresnel;
    float shell=(.04+.085*bar)*exp2(-17.*abs(u));
    vec3 metal=aluminum*(.086+.26*keeper+.089*rib)*fres;
    float led=(1.-.79*shade)*(.47+.78*rib)*(1.-.82*keeper);
    c+=reach*(0.8*lamp*shell+metal*(cap-.71*lip));
    c+=reach*(flange*aluminum*.34+louver*lamp*led*(.027+bar*2.22));
  }else if(p.y>3535.){
    float end=3582.-p.y;
    float row=abs(fract((p.x-.125)*2.)-.5);
    float slat=periodicLine(row,.314,2.*a.x);
    float rail=line(end,.46,.428,a.y);
    float edge=line(end,.853,.035,a.y)+line(end,.079,.031,a.y);
    float board=line(end,.431,.25,a.y);
    float finger=periodicLine(row,.040,2.*a.x);
    float grate=periodicLine(abs(fract(p.x*12.)-.5),.17,12.*a.x);
    float shield=periodicLine(abs(fract((p.y+.045)*3.9)-.5),.073,3.9*a.y);
    c=mix(c,vec3(.015,.019,.023)+aluminum*(.108*grate+.17*shield)+c*.24,rail*.86);
    board*=.24+.44*grate+.50*finger+.21*shield;
    c+=edge*aluminum+lamp*board*slat*3.2;
    float rim=line(abs(p.x),10.036,.215,a.x);
    float side=periodicLine(abs(fract(end*.125)-.5),.18,a.y*.125);
    float gate=smoothstep(3535.,3544.,p.y)*smoothstep(.77,2.,end);
    c=mix(c,vec3(.017,.022,.027),rim*gate*.81);
    float trim=line(abs(p.x),10.036,.108,a.x);
    float central=line(abs(p.x),10.036,.027,a.x);
    c+=gate*side*(trim-.7*central)*(.48+.52*shield)*lamp*2.22;
    // Shorter pairs approaching the end of each outside band.
    float tip=abs(abs(p.x)-8.774);
    float vane=line(tip,0.,1.069,a.x);
    vane*=.39+.37*grate+.27*shield;
    float path=end-0.92*tip;
    float stepY=max(.0001,a.y+0.92*a.x);
    float one=line(path,4.24,.326,stepY);
    float two=line(path,10.24,.278,stepY);
    float three=line(path,18.24,.202,stepY);
    c+=(one+two*.79+three*.62)*vane*lamp*1.33;
  }
  return c;
}
vec3 ribbon(float d,vec3 N,out float transmitted){
  transmitted=0.;
  vec2 uv=vec2(clamp(pane(vRoad.zw).x,0.,6.9999),(vRoad.y+vEdge.z)*.5);
  vec2 px=max(vec2(.0001),fwidth(uv));
  float chroma=uv.x;
  // At a fold a single fragment can straddle every lane of the short
  // branch. Integrate the covered dye, clipping the window at both rims.
  float span=max(fwidth(chroma),.001);
  vec3 tint=spectrum(chroma,clamp(span*.67,.002,.49));
  if(span>.48){
    vec2 limits=clamp(chroma+vec2(-.5,.5)*min(14.,span),0.,7.);
    vec3 integrated=vec3(0.);
    for(int i=0;i<7;i++){
      vec2 bounds=clamp(limits-float(i),0.,1.);
      integrated+=bands[i]*(bounds.y-bounds.x);
    }
    tint=mix(tint,integrated/max(.00001,limits.y-limits.x),smoothstep(.48,.96,span));
  }
  vec2 edge=.5-abs(fract(uv)-.5);
  vec3 ray=vP/d;
  float facing=abs(dot(ray,N)),grazing=1.-facing;
  vec3 reflection=reflect(ray,N);
  float dd=smoothstep(54.,365.,d);
  float f=grazing*grazing;
  float fres=.07+.74*f*f*grazing;
  float lm=dot(moonDir,N);
  vec3 halfVec=normalize(moonDir-ray);
  float aniso=dot(normalize(vR),halfVec);
  float along=dot(normalize(cross(vR,N)+vec3(1.e-5)),halfVec);
  float moon=dot(reflection,moonDir),sun=dot(reflection,sunDir);
  float guide=.68+.31*sin(vRoad.y*.134-time*.74)+.19*cos(vRoad.y*.047+uv.x);
#ifdef PROBE_PASS
  // At short range the guide and the retaining frame project separately.
  // Under another deck their double return must lose energy in the dye.
  guide*=.30+.70*smoothstep(16.,76.,d);
#endif
  float node=periodicLine(abs(fract((vRoad.y+12.)/24.)-.5),.035,max(.00001,fwidth(vRoad.y)/24.));
  float partial=0.;
#ifndef PROBE_PASS
  partial=smoothstep(.052,.147,1./(gl_FragCoord.w*screenSize.y));
#endif
  float zaa=max(.0001,fwidth(vEdge.x));
  float key=clamp(.25+.75*lm,.05,1.);
  #ifndef DECK
  if(vEdge.y>.5){
    float z=vEdge.x;
    // A cold lower jaw under the polished light guide. Integrate each
    // return over its screen footprint, including on the back of a turn.
    float light=line(z,.098,.027,zaa);
    float glass=line(z,-.086,.059,zaa);
    float heel=line(z,-.158,.020,zaa);
    float bevel=line(z,-.021,.013,zaa);
    vec3 edgeTone=vec3(.006,.009,.015)+tint*(.043+.13*glass);
    // The gap is open in the direction of travel. A polished end exposes
    // the septa between the seven prisms, over the black retaining frame.
    if(vEdge.y<1.5&&vRoad.z>.0001&&vRoad.z<6.9998){
      float divider=periodicLine(edge.x,.029,px.x);
      vec3 tip=(.071+glass*.19+.59*bevel)*tint;
      tip+=vec3(.46,.56,.73)*line(z,-.025,.019,zaa);
      edgeTone+=tip*(1.-divider*.86);
    }
    edgeTone+=light*guide*(vec3(.30,.36,.46)+tint*.91)*(1.+1.2*node)
                    *(1.-.77*smoothstep(.048,.22,zaa));
    edgeTone+=bevel*key*(vec3(.08,.12,.19)+tint*.19);
    edgeTone+=vec3(.53,.65,.87)*lobe(moon,49.)*(.22+.55*glass);
    edgeTone=mix(edgeTone,vec3(.006,.008,.013)+tint*.013,heel*.78);
    if(vRoad.z<.001||vRoad.z>6.999){
      // The guide crosses the silhouette at a twist.
      edgeTone=mix(edgeTone,(.052+.19*tint)*(.68+.48*guide),partial);
      transmitted=.78*partial;
    }
    return edgeTone*(1.-transmitted);
  }
  #endif
  // On a distant turn an MSAA sample may be inside the strip while
  // the pixel centre is several lanes outside it. Limit the exponent.
  float belt=max(0.,min(vRoad.z,7.-vRoad.z));
  // Measure width in pixels perpendicular to the projected strip.
  float acrossPixel=max(.0001,length(vec2(dFdx(vRoad.z),dFdy(vRoad.z))));
  float coverage=mix(1.,sat(.10+belt/acrossPixel),partial);
  belt=max(0.,belt-.39*partial*acrossPixel);
  // Viewed from outside a bend, move the reflected strip inward on
  // the upper facet. The edge-on glass beneath it remains visibly dark.
  vec3 outward=normalize(vR)*sign(vRoad.z-3.5);
  float underside=step(vEdge.x,-.09);
  float upper=smoothstep(26.,142.,d);
  float cut=upper*max(.58*underside,smoothstep(.05,.60,-dot(ray,outward)));
  float inset=.066+.104*cut;
  float rim=line(belt,inset,.044+.061*dd,px.x);
  float thin=smoothstep(.087,.30,px.x);
  rim=mix(rim,.36*exp2(-6.9*max(0.,belt-inset)),.85*thin);
  float lamp=(.78-.26*dd)*sat(1.32-abs(belt-inset)/acrossPixel);
  lamp*=1.-.51*smoothstep(.61,2.35,acrossPixel);
  rim=mix(rim,lamp,partial*smoothstep(.04,.20,acrossPixel));
  float shade=line(belt,inset+.094,.095+.066*dd,px.x);
  float lip=line(belt,.021*cut,.042+.076*cut,px.x)*cut;
  float seal=max(periodicLine(edge.x,.015,px.x),periodicLine(edge.y,.012,px.y));
  float prism=sat(.59+.41*sin(uv.x*6.283+4.*facing))*(1.-smoothstep(.25,.85,px.x));
  float tile=mix(.81+.33*h(floor(uv)),.96,smoothstep(.09,.78,px.y));
  float pulse=.76+.18*sin(vRoad.y*.061+uv.x*.72-time*.9)
                 +.21*sin(vRoad.y*.017-uv.x*.53+time*.26)
                 +.15*cos(vRoad.y*.039-time*.71);
  vec3 glass=tint*((.11+.096*f+.098*dd)*pulse*(.47+1.*key)*tile);
  // More light crosses the surface looking into the face of a bank.
  float inner=smoothstep(.31,.88,facing);
  glass*=.84+.21*prism+.11*inner;
  glass*=1.-underside*(.20+.10*dd);
  float stripe=exp2(-edge.x*11.)*(1.-smoothstep(.03,.26,px.x));
  glass+=stripe*(.016+tint*.132);
  // Fresnel reflection of the limb and low clouds. Apparent airglow
  // follows the reflected ray even on the inside face of a banked turn.
  float horizon=dot(reflection,orbitUp)+.34;
  float air=exp2(-horizon*horizon*286.);
  float arc=exp2(-horizon*horizon*1930.);
  vec3 sky=vec3(.016,.025,.046)+vec3(.052,.073,.106)*smoothstep(.0,.4,-horizon);
  // Green oxygen line above the clouds. Avoid reflecting its full energy
  // twice: the live probe also contains the airglow.
  sky+=(air*vec3(.074,.102,.112)+arc*vec3(.115,.186,.092))*smoothstep(32.,81.,d);
  float gleam=exp2(-aniso*aniso*126.)*lobe(moon,11.);
  vec3 spec=vec3(.71,.84,1.)*(.08*lobe(moon,6.)+.36*lobe(moon,54.)+1.23*lobe(moon,359.)+.6*gleam);
  spec+=vec3(1.,.81,.54)*(.35*lobe(sun,29.)+2.5*lobe(sun,193.))*sunPower;
  // The narrow bevels have a much wider normal distribution across each
  // groove than along it. Integrate the subpixel facets in both directions.
  float glintR=exp2(-aniso*aniso*2550.)+.23*exp2(-aniso*aniso*225.);
  float glintF=exp2(-along*along*2980.)+.26*exp2(-along*along*193.);
  float acrossEnds=.037+.18*periodicLine(edge.y,.037,px.y);
  float acrossSides=.093+.69*periodicLine(edge.x,.065,px.x);
  float glints=glintR*acrossEnds*(.48+.55*prism)+glintF*acrossSides*1.12;
  spec+=(vec3(.64,.77,1.)+tint*.36)*glints*(.53+.47*key);
  spec*=mix(vec3(.75),tint,.29)/(1.+.20*spec);
  vec3 through=vec3(0.);
#ifndef PROBE_PASS
  vec3 env=detailLevel>.1?textureCube(envMap,reflection).rgb:vec3(0.);
  sky+=env/(.74+4.1*env);
  vec3 lower=texture2D(behind,gl_FragCoord.xy/screenSize).rgb;
  through=lower/(.78+.97*lower)*(.62+.64*tint)*(1.-dd*.085);
#endif
  vec3 light=secondary();
  vec3 value=(glass*(1.+sunPower*.7)+sky*(.19+.64*fres)+spec)*light+through*(1.-.6*fres);
  // A shallow cold face above the landing cut. Its line is integrated
  // separately from the end face so the slab still reads at one pixel.
  float landing=abs(vRoad.y-3762.);
  float shoulder=line(landing,.52,.21,2.*px.y);
  float border=line(landing,.19,.19,2.*px.y);
  value=mix(value,vec3(.018,.028,.044),max(border*.70,seal*.82*(1.-dd)));
  value+=shoulder*(1.-.83*periodicLine(edge.x,.05,px.x))*(tint*.37+vec3(.17,.22,.28));
  // Integrate both lit edges even when their 12 cm profiles fall between
  // adjacent pixels. The extra term is light travelling inside the slab.
  value*=1.-shade*.69;
  vec3 bevelRay=reflect(ray,normalize(N+.48*outward));
  float moonFlash=lobe(dot(bevelRay,moonDir),91.);
  float sunFlash=lobe(dot(bevelRay,sunDir),117.)*sunPower;
  vec3 facets=vec3(.69,.78,.96)*moonFlash+vec3(1.,.79,.52)*sunFlash;
  // At orbital distances each tile subtends only a fraction of the
  // pixel. Include the secondary return inside the face of the bevel.
  float distant=smoothstep(320.,745.,d);
  float leg=exp2(-2.95*belt);
  value+=distant*(tint*(.090+.055*f)+(.20*leg+.038)*tint*(.82+.18*guide));
  value+=distant*rim*(.068+.32*tint);
  value*=1.-.29*distant*lip;
  vec3 edgeLight=(vec3(.23,.30,.39)+tint*.55)*(1.+mix(1.35,.38,partial)*node+1.1*glintF);
  value+=rim*(guide*edgeLight+dd*.85*facets)*(.48+.52*light);
  value=mix(value,vec3(.007,.010,.016)+tint*.014,lip*.90);
#ifndef PROBE_PASS
  // Replace a fraction of the directly transmitted light with the colour
  // already present at this sample, before the current turn is drawn.
  // With no intervening turn this exactly recovers the original result.
  float clarity=(1.-.6*fres)*(1.-.69*shade)*(1.-.90*lip);
  clarity*=1.-max(border*.70,seal*.82*(1.-dd));
  float peak=max(lower.x,max(lower.y,lower.z));
  // Closely stacked planes share the same silhouette. Absorb the second
  // return at the lip so it cannot read as a second pair of parallel rails.
  float open=smoothstep(.13,.67,belt);
  float coil=smoothstep(907.,1000.,vRoad.y)*(1.-smoothstep(2230.,2323.,vRoad.y));
  // The close helix already has a separate optical image below its top.
  // Let entirely covered sections write depth first (see roadMesh.js).
  float transmission=(.21+.095*open)*(1.-coil*(1.-smoothstep(97.,156.,d)));
  transmitted=transmission*clarity/(.78+.97*peak);
  value=(value-lower*transmitted)*coverage;
  transmitted=1.-(1.-transmitted)*coverage;
#endif
  return value;
}
// The split landing has an open 18 cm end face. Follow the side
// of each prism into its seat below the last polished shoulder.
vec3 landingCut(vec3 c){
  float s=vRoad.y-3762.;
#ifdef PROFILE
  if(abs(s)>.01||vEdge.y>1.5||vRoad.z<.0001||vRoad.z>6.9999)return c;
#else
  if(s<-.01||s>.74||vEdge.x<-.09)return c;
#endif
  float u=clamp(vRoad.z,.0,6.9999),w=vRoad.w;
  float px=max(.0001,fwidth(vRoad.z));
  float x=.5-abs(fract(u)-.5);
  float strap=periodicLine(x,.046/w,px);
  float clip=periodicLine(x,.119/w,px);
  vec3 dye=spectrum(u,min(.5,px));
  vec3 steel=vec3(.007,.012,.021);
  float tilt=dot(normalize(vP),normalize(vR));
  float seed=h(vec2(floor(u),floor(w*6.)));
  float gleam=exp2(-34.*abs(tilt+.074-.17*seed));
  vec3 edge=vec3(.41,.53,.68)+dye*.49;
#ifdef PROFILE
  // Behind the front seal the back gasket shifts across the glass.
  float wall=.5-abs(fract(u-.116*tilt/w)-.5);
  float post=periodicLine(wall,.062/w,px);
  float z=vEdge.x,aa=max(.0001,fwidth(z));
  float lip=line(z,-.028,.012,aa);
  float across=line(z,-.095,.053,aa);
  float foot=line(z,-.158,.022,aa);
  float ledge=line(z,-.127,.009,aa);
  c=c/(1.+2.8*c);
  c=mix(c,steel,.77*post);
  c+=edge*lip*(.83+.52*gleam)+dye*across*(.14+.15*seed);
  c+=ledge*(dye*.21+vec3(.08,.12,.18))*(1.-post);
  c=mix(c,steel,max(.91*strap,foot*(.77+.21*clip)));
  c+=lip*clip*vec3(.11,.15,.23);
#else
  // Dark recessed shoe with a slim angled return of the front facet.
  float aa=max(.0001,fwidth(vRoad.y));
  float seat=line(s,.141,.138,aa);
  float latch=line(s,.187,.181,aa);
  float polish=line(s,.296,.022,aa);
  float prong=line(s,.338,.019,aa);
  c=mix(c,steel,max(.79*seat,.95*clip*latch));
  c+=polish*edge*(.30+.39*gleam)*(1.-clip);
  c+=prong*clip*vec3(.24,.30,.38);
#endif
  return c;
}
// Both meshes carry the same inlaid lights. Evaluate them once after
// resolving the two optical distances, including at their crossover.
vec3 guideLights(vec3 c,float contact){
  if(vEdge.y>.5)return c;
  c=landingCut(c);
  c=locators(c,vRoad.xy,max(vec2(.0002),fwidth(vRoad.xy)));
  if(alerts.x>.0){
    vec2 uv=vec2(clamp(pane(vRoad.zw).x,0.,6.9999),(vRoad.y+vEdge.z)*.5);
    c+=warningLight(uv,max(vec2(.0001),fwidth(uv)))*contact;
  }
  return c;
}
`;

export const distant = common + /* glsl */ `
void main(){
  float d=max(.001,length(vP));
  float pass=0.;
  vec3 base=ribbon(d,normalize(vN),pass);
  gl_FragColor=vec4(guideLights(base,1.),1.-pass);
#ifdef PROBE_PASS
  // Range for moving visor reflections. Sky alpha remains one.
  gl_FragColor.a=min(.93,d/130.);
#endif
}
`;

export const probe='#define PROBE_PASS\n'+distant;

export const fragment = common + /* glsl */ `
uniform sampler2D wear,milled,shadowMap;
uniform sampler2D underTurns;
uniform float underAmount,opticalS,deckWeight;
uniform sampler2D mirrorCars;
uniform float planar,dockMirror;
uniform mat4 projectionMatrix,shadowMatrix;
uniform float shadowAmount;
uniform vec4 kart[6], dynamics[6], pulses[6];
uniform vec4 jetOrigin[6],jetAxis[6];
uniform vec4 hotTyre[12];
uniform float blueTyre[6];
uniform vec4 stationEmitters[4];
uniform vec4 startLenses[6];
uniform vec3 keyDirection;
uniform sampler2D memory;
float shade(vec3 p){
  vec3 sh=(shadowMatrix*vec4(p,1.)).xyz;
  if(shadowAmount>.0 && all(lessThan(abs(sh-.5),vec3(.495)))){
    float v=texture2D(shadowMap,sh.xy).r;
    float frame=1.-smoothstep(.32,.49,max(abs(sh.x-.5),abs(sh.y-.5)));
    return 1.-shadowAmount*step(v+.001,sh.z)*frame;
  }
  return 1.;
}
vec2 project(vec3 P){
  vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*P,1.);
  return clip.xy/max(.01,clip.w)*.5+.5;
}
vec3 reflectedSky(vec3 ray,float lit){
  vec3 sky=detailLevel>.1?textureCube(envMap,ray).rgb:vec3(0.);
  sky=sky/(.92+max(max(sky.g,sky.b),sky.r)*.66);
  sky*=1.-dockMirror;
  float m=dot(ray,moonDir),s=dot(ray,sunDir);
  vec3 moon=vec3(.81,.88,1.)*(lobe(m,734.)*.52+lobe(m,8418.)*8.);
  vec3 sun=vec3(1.,.71,.33)*(lobe(s,215.)*2.+lobe(s,3550.)*19.);
  return sky+(sun*sunPower+moon)*lit;
}
vec3 stationLight(vec3 origin,vec3 ray,vec3 normal){
  vec3 lit=vec3(0.);
  for(int i=0;i<4;++i){
    float radius=stationEmitters[i].w;
    if(radius>.0){
      vec3 delta=stationEmitters[i].xyz-origin;
      float d=max(.01,length(delta));
      vec3 dir=delta/d;
      float size=radius/d;
      float axis=length(dir-ray);
      float glow=exp2(-axis*axis/(size*size*8.+.0014));
      float surface=sat(dot(normal,dir))*min(.45,14.*size*size);
      lit+=vec3(.83,.91,1.)*(.06*glow+.086*surface);
    }
  }
  return lit;
}
vec3 signalBloom(vec3 pos,vec3 ray,vec3 right){
  // The lamp itself is in the reflected gantry. Its weak red spread in
  // the surface scratches extends beyond the rider's reflected silhouette.
  float glow=0.;
  for(int i=0;i<6;i++){
    if(startLenses[i].w<.001)continue;
    vec3 delta=startLenses[i].xyz-pos;
    float distance=length(delta);
    vec3 error=delta-distance*ray;
    float across=dot(error,right);
    float height2=max(0.,dot(error,error)-across*across);
    float spill=exp2(-across*across*.46-height2*.94);
    float streak=exp2(-across*across*.078-height2*15.);
    glow+=startLenses[i].w*(spill*.52+streak*.77);
  }
  return glow*vec3(1.33,.018,.004);
}
// Sealed reflectors and ties on the descent. The pitch tightens from
// 20.4 to 9.6 metres, staggered independently on the two verges.
vec4 mount(vec2 st,float d,float extent){
  float s=st.y-3946.;
  float p=s*(.049+s*.000030);
  float index=floor(p);
  float b=h(vec2(index,sign(st.x)));
  float along=(fract(p)-.35-.29*b)/(.049+s*.000060);
  float weight=smoothstep(3946.,3990.,st.y)*(1.-smoothstep(4820.,4872.,st.y));
  float reach=min(49.,extent);
  weight*=1.-smoothstep(.63*reach,reach,d);
  return vec4(along,1.66+.79*b,b,weight);
}
${section}
vec4 plate(out float contactLight){
  contactLight=1.;
  float d=max(.001,length(vP));
  vec3 V=-vP/d,N=normalize(vN),R=normalize(vR);
  vec3 F=cross(N,R)*((vEdge.x<-.09&&vEdge.y<.5)?-1.:1.);
  float extent=detailLevel<.1?24.:detailLevel<.5?48.:91.;
  float pass=0.;
  vec3 base=d>.49*extent?ribbon(d,N,pass):vec3(0.);
  if(d>=extent){
    return vec4(base,1.-pass);
  }
  vec2 st=vRoad.xy;
  vec3 glass=pane(vRoad.zw);
  vec2 uv=vec2(clamp(glass.x,0.,6.9999),(st.y+vEdge.z)*.5);
  // Fractional shifts occur only inside the two short panes used to
  // meet an odd-metre fracture boundary or the end of the landing fork.
  float compressed=step(.0001,abs(vEdge.z-floor(vEdge.z+.5)));
  vec2 scale=vec2(glass.y,2.-.5*compressed);
  vec2 coord=fract(uv);
  vec2 frame=min(coord,1.-coord)*scale;
  vec2 footprint=max(vec2(.0002),fwidth(uv)*scale);
  float ed=min(frame.x,frame.y);
  float aa=frame.x<frame.y?footprint.x:footprint.y;
  float px=max(footprint.x,footprint.y);
  vec2 tile=floor(uv);
  float seed=h(tile);
  vec3 dye=spectrum(uv.x,min(.5,footprint.x/scale.x));
  vec2 screen=gl_FragCoord.xy/screenSize;
  vec3 positionW=vP+cameraPosition;
  // Limit the long cast at grazing incidence to its physically small share
  // of the film exposure. In particular, the Earth behind a tile is not in
  // the kart's lunar shadow.
  float lit=1.-(1.-shade(positionW))*smoothstep(.055,.265,dot(N,keyDirection));
  vec3 skew=normalize(N+R*(seed-.5)*.008+F*(h(tile+4.31)-.5)*.007);
  vec3 reflected=reflect(-V,skew);
  vec3 spec=reflectedSky(reflected,lit);
  if(st.y<260.)spec+=stationLight(positionW,reflected,N);
  float nv=sat(dot(N,V));
  float grazing=1.-nv;
  float fres=.044+.95*grazing*grazing*grazing*grazing*grazing;
  vec3 steel=vec3(.039,.049,.065)*(.21+lit*max(.0,dot(N,moonDir)));
  #ifdef PROFILE
  {
    float z=vEdge.x;
    vec3 panel=steel+spec*.035+dye*.020;
    float seam=smoothstep(.0,.022+footprint.y,frame.y);
    float zaa=max(.0001,fwidth(z));
    if(vEdge.y<1.5){
      panel=cutFace(V,N,R,dye,spec,coord,scale,footprint,zaa,fres,seed,d);
    }else{
      vec2 fault=texture2D(wear,vec2(st.y,z)*1.78).rg;
      vec3 swarf=(texture2D(milled,vec2(z*7.1,st.y*1.94)+seed).rgb-.5)
                 *(1.-smoothstep(2.,8.,d));
      float brush=.91+.14*cos(z*1776.)*(1.-smoothstep(.001,.003,zaa))
                 +swarf.g*.47+.79*swarf.r;
      float trench=line(z,.019,.004,zaa)+line(z,.073,.007,zaa);
      float rim=line(z,.013,.0019,zaa)+line(z,.080,.0016,zaa);
      float litSteel=.31+.46*max(0.,dot(moonDir,N))+.19*seed;
      panel=(vec3(.05,.065,.091)+dye*.02)*litSteel*brush;
      panel+=spec*(.13+.38*fres);
      panel+=dye*.046*exp2(-abs(z-.083)*57.);
      panel+=vec3(.12,.14,.18)*(fault.x+.61*fault.y+rim);
      panel+=max(.0,.27*swarf.g+.67*swarf.b)*vec3(.23,.31,.46);
      panel+=vec3(.054,.065,.089)*exp2(-90.*abs(z-.052));
      panel+=dye*.063*exp2(-63.*abs(z-.075));
      panel*=1.-.79*trench;
      panel*=.4+.6*smoothstep(-.18,-.166,z);
      if(vEdge.y>2.5){
        float running=.8+.2*sin(st.y*.28-time*2.);
        float band=smoothstep(.078,.113,z),piping=line(z,.108,.0035,zaa);
        panel+=dye*running*(.043+.34*band+1.12*piping);
        panel+=vec3(.57,.65,.76)*line(z,.109,.0017,zaa)+spec*.15;
      }
      if(st.y>3946.&&st.y<4872.&&d<49.){
        vec4 pin=mount(st,d,extent);
        float seamlet=abs(pin.x)-pin.y;
        float strap=line(pin.x,0.,pin.y,footprint.y);
        float toe=(.115-z)*(.78+.46*pin.z);
        float foil=line(pin.x,.03-toe,pin.y*.78-.22*toe,footprint.y);
        float arc=pin.x/pin.y;
        float groove=1.-.78*line(z,.042,.007,zaa)-.83*line(z,.104,.0037,zaa);
        float polish=(.086+.56*smoothstep(.022,.089,z))*groove;
        float ridge=arc+.11+(pin.z-.5)*.5;
        float glint=exp2(-9.*ridge*ridge);
        vec3 iron=.13*panel+steel*.39+spec*.15;
        vec3 bright=(.185+glint*.345)*vec3(.67,.84,1.)*(.57+litSteel)*polish;
        bright*=brush*(.92+.14*seed);
        bright+=iron+dye*.043+spec*.12+fault.x*.22;
        bright+=.38*line(z,.113,.003,zaa)+.17*line(z,.053,.002,zaa);
        float ring=max(line(seamlet,-.032,.012,footprint.y),line(seamlet,-.084,.003,footprint.y));
        panel=mix(panel,mix(iron,bright,foil)+.28*ring,strap*pin.w);
      }
    }
    if(vRoad.z<.0001||vRoad.z>6.9999){
      panel*=.32+.68*seam;
      float cap=line(frame.y,.0,.063,footprint.y);
      panel=mix(panel,steel*1.72+vec3(.015,.023,.034),cap*.63);
    }
    return vec4(panel,1.);
  }
  #else
  // A 22 mm rolled shoulder between the flat top and the ground bevel.
  // Bend the ray here so the lower washer and its shadow deform with
  // the image of the Earth, including at the corners of each panel.
  // The lower frame follows the tilted seam through the full 18 cm.
  // The pin is circular and tyre marks stay in unskewed road metres.
  float shear=glass.z;
  vec3 sideN=frame.x<frame.y?(R+F*shear)*sign(coord.x-.5):F*sign(coord.y-.5);
  float shoulder=1.-smoothstep(.039,.061,ed);
  shoulder*=smoothstep(.025,.042,ed)*(1.-smoothstep(.0035,.021,aa))
            *(1.-smoothstep(5.,14.,d))*smoothstep(.13,.52,detailLevel);
  vec3 surface=normalize(N+sideN*(shoulder*.39));
  vec3 inner=refract(-V,surface,.668);
  vec3 trans=inner*(.18/max(.58,-dot(inner,N)));
  vec2 lateral=vec2(dot(trans,R),dot(trans,F));
  vec2 offset=vec2(lateral.x+shear*lateral.y,lateral.y);
  vec2 lower=uv+offset/scale;
  vec2 g=min(fract(lower),1.-fract(lower))*scale;
  // Two light cross ties, then one full-width tie with a deep black seal.
  // Match the spacing of the actual edge saddles. The clear intermediate
  // gaskets keep the successive crossbars from flashing at cruise speed.
  float stride=step(.5,mod(floor(uv.y+.5),3.));
  float regular=(.22+.78*stride)*smoothstep(1.22,3.12,d);
  float upperLite=regular*(1.-smoothstep(.047,.19,frame.y))*smoothstep(.02,.084,frame.x);
  float lowerLite=regular*(1.-smoothstep(.047,.19,g.y))*smoothstep(.02,.084,g.x);
  float back=min(g.x,g.y);
  float backAA=g.x<g.y?footprint.x:footprint.y;
  float enters=step(.5,max(abs(floor(lower).x-tile.x),abs(floor(lower).y-tile.y)));
  float innerFrame=line(back,.0,.021-.0055*lowerLite,backAA);
  vec3 damage=vec3(0.);
  float closeEdge=(1.-smoothstep(2.,4.,d))*smoothstep(.26,.74,detailLevel);
  // Local polishing and grit chip individual sections of the millimetre
  // bevel. Derivatives come from metres on the road, never the tile id.
  if(closeEdge>.0&&ed<.19){
    mat2 rot=mat2(3.72,2.37,-2.37,3.72);
    mat2 turn=mat2(2.81,-4.86,4.86,2.81);
    vec2 here=coord*scale+seed*8.42;
    vec3 a=textureGrad(milled,rot*here,rot*dFdx(st),rot*dFdy(st)).rgb;
    vec3 b=textureGrad(milled,turn*here,turn*dFdx(st),turn*dFdy(st)).rgb;
    damage=((a-.5)*1.42+(b-.5)*.98)*closeEdge;
  }
  float nick=.0017*damage.z+.0004*damage.x;
  float facet=line(ed+nick,.030,.009,aa);
  float bright=line(ed+nick,.039,.0015,aa);
  float joint=line(ed,0.,.020-.003*upperLite,aa);
  float frost=exp2(-ed*26.);
  float rim=exp2(-back*21.);
  vec2 shift=(project(vP+trans)-screen)*(.105+.162*shoulder);
  vec2 sampleUv=clamp(screen+shift,.001,.999);
  vec3 earth=texture2D(behind,sampleUv).rgb;
  vec3 caustic=vec3(0.);
  if(shoulder>.0001){
    // The ends of the visible spectrum focus on opposite sides of the
    // return. At normal viewing distance they fall within a single pixel.
    vec2 dispersion=shift*shoulder*.031;
    earth.r=texture2D(behind,clamp(sampleUv-dispersion,.001,.999)).r;
    earth.b=texture2D(behind,clamp(sampleUv+dispersion,.001,.999)).b;
    vec3 polished=reflectedSky(reflect(-V,surface),lit);
    float attenuation=1.-sat(dot(V,surface));
    caustic=shoulder*(polished*(.054+.39*attenuation*attenuation)
             +vec3(.022,.037,.053)*attenuation+dye*.029);
  }
  if(underAmount>.0&&abs(st.y-opticalS)<46.&&vEdge.x>-.1){
    vec4 below=texture2D(underTurns,sampleUv);
    float crossing=underAmount*(1.-smoothstep(29.,46.,abs(st.y-opticalS)));
    earth=earth*(1.-.28*crossing*below.a)+.25*below.rgb*crossing;
  }
  vec3 flaws=vec3(0.),scores=vec3(0.);
  float grit=0.;
  if(d<27. && detailLevel>.15){
    float near=1.-smoothstep(17.,26.,d);
    vec2 local=coord*scale;
    vec2 scratchUV=local*.61+seed*18.;
    vec2 dustUV=local*1.91+seed*3.71;
    flaws=textureGrad(wear,scratchUV,dFdx(st)*.61,dFdy(st)*.61).rgb;
    vec3 dust=textureGrad(wear,dustUV,dFdx(st)*1.91,dFdy(st)*1.91).rgb;
    flaws.r+=dust.r*.58;
    flaws.g+=dust.g*.5;
    flaws.b=textureGrad(wear,scratchUV+lateral*.37,dFdx(st)*.61,dFdy(st)*.61).b;
    // Longer scores left by grit dragged along the lane. They stay put
    // under the reflected wheel and catch its small, moving spark light.
    // Keep the scratches on top, but set the air inclusions deeper.
    float rake=smoothstep(.78,2.3,d)*(1.-smoothstep(7.,15.,d));
    if(rake>.0){
      mat2 axis=mat2(.263,-.056,.038,.18);
      vec2 p=axis*local+seed*11.39;
      vec2 dx=axis*dFdx(st),dy=axis*dFdy(st);
      scores=textureGrad(wear,p,dx,dy).rgb;
      scores.b=textureGrad(wear,p+axis*lateral*.71,dx,dy).b;
      scores=max(vec3(.0),scores-vec3(.008,.001,.0007))*rake;
    }
    flaws*=near;
    grit=h(floor(st*775.))*(1.-smoothstep(.0009,.004,px));
  }
  float body=1.,contact=0.,bounce=0.;
  vec3 plume=vec3(0.),flecks=vec3(0.);
  vec3 mirror=vec3(0.);
  float cover=0.;
  vec2 flatDir=vec2(dot(reflected,R),dot(reflected,F));
  // Tyre contact follows the simulation mask. Each thruster has two
  // contributions: specular reflection of the jet and the light it casts.
  for(int i=0;i<6;i++){
    vec2 delta=kart[i].xy-st;
    delta.y*=dynamics[i].y;
    float r2=dot(delta,delta);
    if(r2<5.){
      float w=max(0.,1.-dynamics[i].x*3.);
      vec2 p=vec2(dot(delta,kart[i].wz*vec2(1.,-1.)),dot(delta,kart[i].zw));
      vec2 tyre=abs(p)-vec2(p.y<0.?.55:.58,.59);
      int index=(p.y>0.?2:0)+(p.x<0.?1:0);
      float loaded=float((int(dynamics[i].w)>>index)&1);
      float occ=exp2(-dot(p*p,vec2(2.6,1.38)));
      float touch=exp2(-dot(tyre*tyre,vec2(40.,33.)))*loaded;
      body*=1.-sat((occ*.91+touch*.89)*w)*.97;
      contact+=exp2(-dot(tyre*tyre,vec2(17.,13.)))*w*loaded;
      float spill=0.;
      for(int j=0;j<2;j++){
        vec4 hot=hotTyre[2*i+j];
        if(hot.w<=.001)continue;
        vec3 ray=hot.xyz-positionW;
        float invD=1./(.012+dot(ray,ray));
        float intensity=hot.w*max(.0,dot(ray,N))*invD*sqrt(invD);
        vec3 error=ray-max(0.,dot(ray,reflected))*reflected;
        spill+=intensity*(.0051+flaws.r*.044+flaws.g*.015+scores.r*.021+scores.b*.019)
             +hot.w*exp2(-dot(error,error)*392.)*.49;
      }
      flecks+=mix(vec3(1.,.24,.027),vec3(.32,.66,1.),blueTyre[i])*spill;
    }
    if(jetOrigin[i].w>.0&&r2<20.&&vEdge.x>-.09){
      vec3 origin=jetOrigin[i].xyz-positionW;
      vec3 axis=jetAxis[i].xyz;
      float span=jetAxis[i].w;
      float power=jetOrigin[i].w;
      vec3 hot=origin+axis*span*.22;
      float d2=dot(hot,hot);
      bounce+=power*max(.0,dot(hot,N))*.068/((d2+.04)*(d2+.04));
      // Closest points on the reflected ray and finite discharge axis.
      float a=dot(reflected,axis);
      float z=(a*dot(origin,reflected)-dot(origin,axis))/max(.0001,1.-a*a);
      z=clamp(z,0.,span);
      vec3 hit=origin+z*axis;
      vec3 error=hit-reflected*max(0.,dot(hit,reflected));
      float radius=dynamics[i].z;
      float x2=dot(error,error)/max(.0001,radius*radius);
      float u=z/span;
      float jet=power*(1.-smoothstep(.04,.84,u))*(1.-smoothstep(14.,20.,r2));
      vec3 heat=mix(vec3(.11,.49,1.17),vec3(1.06,.31,.025),smoothstep(.12,.65,u));
      plume+=(heat*(exp2(-x2*2.26)+.09*exp2(-x2*.29))+vec3(.88,1.,1.05)*exp2(-x2*9.7))*jet;
    }
    // Fallback for a car without the compact rigid-pose reflection mesh.
    if(planar<.5 && r2<132. && detailLevel>.15){
      float hit=dot(delta,flatDir)/max(.02,dot(flatDir,flatDir));
      if(i==0){
        vec2 axes=kart[i].zw;
        float approach=dot(flatDir,axes);
        if(approach>.13){
          float hRear=(dot(delta,axes)-.829)/approach;
          float above=hRear*nv-dynamics[i].x;
          float width=length(delta-flatDir*hRear-axes*.829);
          if(above>.05&&above<.50&&width<.721)hit=hRear;
        }
      }
      float height=hit*nv-dynamics[i].x;
      if(hit>.02 && height>.0 && height<1.32){
        float width=mix(.75,.33,smoothstep(.31,.78,height));
        float across=abs(dot(delta,vec2(flatDir.y,-flatDir.x)))/max(.03,length(flatDir));
        float mask=(1.-smoothstep(width*.70,width,across))*
                   smoothstep(0.,.1,height)*(1.-smoothstep(1.20,1.31,height));
        vec2 pos=project(vP+reflected*hit);
        if(mask>.01&&all(lessThan(abs(pos-.5),vec2(.499)))){
          vec3 image=texture2D(behind,pos).rgb;
          mirror=mix(mirror,image,mask);
          cover=max(cover,mask);
        }
      }
    }
  }
  if(planar>.5&&abs(st.y-opticalS)<46.&&vEdge.x>-.09){
    vec4 planarImage=texture2D(mirrorCars,screen);
    cover=planarImage.a*(1.-smoothstep(36.,46.,abs(st.y-opticalS)))*deckWeight;
    mirror=planarImage.rgb;
  }
  // During inversion the Earth is above us. Look up the reflected
  // portion of the sky at the main camera's pixel density, fading back
  // to the shared cube as the ray leaves the field of view.
  if(N.y<-.58&&reflected.y<-.34){
    vec2 loc=project(reflected);
    float box=max(abs(loc.x-.5),abs(loc.y-.5));
    float field=(1.-smoothstep(.418,.498,box))*smoothstep(.58,.9,-N.y);
    if(field>.0){
      vec3 corona=texture2D(behind,loc).rgb;
      float upright=smoothstep(.57,.83,loc.y);
      float gain=smoothstep(.055,.4,corona.r+.55*corona.g);
      spec+=corona*(field*upright*(.45+2.5*gain));
    }
  }
  spec=mix(spec,mirror,cover);
  if(st.y<26.&&routeS<25.)spec+=signalBloom(positionW,reflected,R);
  spec+=plume*1.62;
  float flowing=sin(st.y*.168-time*1.28+uv.x*.84+sin(st.x*1.23+time*.66));
  float wave=.95+.089*flowing;
  float thickness=length(trans)/.18;
  float density=.945+(.53-.16*smoothstep(1.4,4.2,d))*(seed-.5);
  float glow=(.044+.118*grazing*grazing)*thickness*density*wave;
  float lineLight=.48*exp2(-ed*38.)+.20*rim;
  vec3 tint=exp2((dye-1.)*(thickness*1.12));
  vec3 transmitted=earth*(.32+1.07*tint);
  float side=enters*(1.-smoothstep(.015,.20,aa));
  transmitted*=1.-side*(.66-.24*max(lowerLite,upperLite));
  vec3 colour=transmitted+dye*(glow+.04*side+lineLight*.35);
  // In macro views a ray crosses the prism's side before it reaches the
  // bottom gasket. Reveal the section of the web at its actual depth.
  if(closeEdge>0.&&side>.001){
    vec2 toward=mix(coord,1.-coord,step(vec2(0.),offset))*scale;
    vec2 travel=toward/max(vec2(.00001),abs(offset));
    bool xFirst=travel.x<travel.y;
    float frac=sat(min(travel.x,travel.y)),height=frac*.18;
    float delta=xFirst?abs(offset.x):abs(offset.y);
    float hpx=min(.18,.18*(xFirst?footprint.x:footprint.y)/max(.0001,delta));
    float rail=xFirst?st.y+frac*lateral.y:st.x+frac*lateral.x;
    vec3 metal=textureLod(milled,vec2(height,rail)*5.,max(0.,log2(hpx*1280.))).rgb*2.-1.;
    float tooling=.94+.31*metal.x+.23*metal.y+.58*metal.z;
    float gasket=line(height,.022,.013,hpx)+line(height,.156,.019,hpx);
    float mill=line(height,.044,.0026,hpx)+line(height,.129,.0026,hpx);
    float relief=.67*line(height,.049,.001,hpx)+line(height,.133,.0016,hpx);
    float sectionLight=smoothstep(.0,.068,height)*(1.-smoothstep(.126,.18,height));
    vec3 web=(dye*.19+vec3(.027,.037,.058))*(.38+.62*sectionLight)*tooling;
    web+=((vec3(.19,.24,.32)+dye*.31)*mill+vec3(.045,.052,.084)*relief)*tooling;
    web*=1.-.79*gasket;
    colour=mix(colour,web+transmitted*.35,side*closeEdge*.79);
  }
  // Pressed underplates sit one full slab below the running surface.
  // A dressed rim, two channels and a real opening on the inside.
  if(st.y>3946.&&st.y<4872.&&abs(st.x)>8.76&&d<49.){
    vec2 pos=st+lateral;
    vec4 pin=mount(pos,d,extent);
    float x=10.5-abs(pos.x);
    float r=pin.x/pin.y;
    float w=.92+.39*pin.z;
    float end=pin.y-abs(pin.x);
    float jaw=min(min(w-x,end),w-x+end*(.71+.22*r)-.41);
    float skirt=smoothstep(-.53*px,.53*px,jaw);
    if(skirt>.001){
      float lip=line(jaw,.017,.009,px)+.68*line(jaw,.072,.005,px);
      float channel=line(x,.17,.103,footprint.x)*line(pin.x,.0,pin.y*.82,footprint.y);
      float web=line(jaw,.136,.045,px);
      float glint=exp2(-5.*(r-.31)*(r-.31));
      float openSpan=min(x-.35,w-.29-x);
      float bore=min(openSpan,end*.71-.23);
      bore=min(bore,.69*(end-.43)+openSpan);
      float hole=smoothstep(-.5*px,.5*px,bore);
      float rivet=length(vec2(x-.24,end-.17));
      float hub=line(rivet,.0,.091,px);
      float socket=line(rivet,.045,.019,px);
      vec3 ridges=textureLod(milled,pos*1.4,max(0.,log2(px*446.))).rgb-.5;
      float grain=.99+1.51*ridges.x+.85*ridges.z;
      float roll=smoothstep(.0,.046,jaw)*(1.-smoothstep(.047,.11,jaw));
      float recess=1.-.81*line(jaw,.059,.009,px)-.61*line(bore,-.017,.012,px);
      vec3 support=(steel*.56+dye*.015)*recess;
      support+=grain*(.48*lip+.23*roll+.30*channel+.33*web)*(.57+.65*glint)*tint*(.29+.67*lit);
      support+=hub*(.018+grain*(socket*.36+.32*line(rivet,.075,.005,px)))*tint;
      support+=line(bore,-.042,.003,px)*.39*tint;
      colour=mix(colour,support,skirt*.96*pin.w*(1.-hole));
    }
  }
  // Smaller steel shoes under the two intermediate seams. The toe is
  // crimped and the lip is rolled. Both are behind the refracting pane.
  if(st.y>3946.&&st.y<4872.&&abs(abs(st.x)-4.5)<.55&&d<35.){
    vec2 pos=st+lateral;
    vec4 pin=mount(pos,d,extent);
    float x=abs(abs(pos.x)-4.5);
    float q=pin.x/pin.y;
    float w=.189+.037*pin.z;
    float end=pin.y-abs(pin.x);
    float inset=min(w-x,min(end,w-x+.23*end-.143));
    float width=max(.001,footprint.x+.22*footprint.y*step(end,.64));
    float weight=smoothstep(-.51*width,.51*width,inset)*pin.w*(1.-smoothstep(20.,35.,d));
    if(weight>.001){
      float crown=sat(1.-abs(inset-.078)*17.);
      float lip=line(inset,.024,.005,width);
      float toe=length(vec2(x-.104,end-.53));
      float stud=line(toe,.038,.016,px);
      float key=line(inset,.12,.004,width)*line(pin.x,.04,pin.y*.64,footprint.y);
      float seat=line(inset,.041,.008,width);
      vec2 mill=textureLod(milled,pos*2.4,max(.0,log2(px*691.))).gb;
      float grain=.087+.91*mill.x+.47*mill.y;
      float glint=.62+.47*exp2(-6.*(q+.132)*(q+.132));
      vec3 pad=steel*(.72-.58*seat)+dye*.019;
      pad+=tint*(.35*crown+.34*lip+.21*key)*grain*glint*(.29+.67*lit);
      pad=mix(pad,tint*(.033+.38*stud*grain),line(toe,.0,.061,px));
      colour=mix(colour,pad,weight*.91);
    }
  }
  colour=mix(colour,steel*.47+dye*.024,innerFrame*(.91-.31*lowerLite));
  colour+=dye*line(back,.023-.0055*lowerLite,.003,backAA)*(.42-.17*lowerLite);
  if(d<14.&&dot(frame,frame)<.1){
    // A steel tie passes through each corner and seats on a second washer
    // visible through the full depth of the refracting slab.
    vec2 tie=(coord-floor(coord+.5))*scale;
    tie.x-=shear*tie.y;
    float f=sat(-dot(tie,lateral)/max(.000001,dot(lateral,lateral)));
    vec2 radial=tie+f*lateral;
    float shaft=length(radial);
    float spacer=length(tie+lateral);
    vec2 behindPin=normalize(lateral+vec2(.00001));
    float sv=clamp(dot(radial,vec2(behindPin.y,-behindPin.x))/.017,-1.,1.);
    float cylindrical=sqrt(max(.0,1.-sv*sv));
    float glint=exp2(-66.*(sv-.34)*(sv-.34));
    float phase=f*207.+sv*1.83;
    float thread=.5+.5*sin(phase);
    float vis=1.-smoothstep(.0018,.005,px);
    vec3 stem=vec3(.066,.073,.084)*(.052+.69*cylindrical+.24*thread*vis);
    stem+=(dye*.033+vec3(.15,.17,.22))*glint*(.72+.52*thread*vis);
    stem+=vec3(.69,.78,.96)*exp2(-236.*(sv+.82)*(sv+.82))*.22;
    stem*=.35+.65*smoothstep(.0,.38,f);
    stem*=1.-.82*smoothstep(.9,.99,f);
    vec3 washer=steel*.44+dye*.022;
    washer+=(dye*.086+vec3(.041))*line(spacer,.048,.0017,px);
    washer+=(.012+dye*.038)*line(spacer,.035,.005,px);
    colour=mix(colour,washer,line(spacer,.0,.053,px));
    colour=mix(colour,stem*(.46+.54*f),line(shaft,.0,.017+thread*vis*.0008,px));
  }
  vec2 internal=abs(fract(uv+2.*offset/scale)-.5);
  float second=min((.5-internal.x)*scale.x,(.5-internal.y)*scale.y);
  colour+=dye*(.094*line(second,.024,.007,px)+.051*exp2(-second*24.));
  colour*=.55+.45*lit;
  colour*=.68+.32*secondary();
  colour=mix(colour,spec,fres*.77);
  colour+=mirror*cover*.25;
  // Tyre light propagates inside the slab. A displaced return from the
  // lower face and the dark top mark appear on their own sides of the seal.
  vec2 memoryUv=vec2(st.x/30.+.5,st.y/384.);
  vec4 mark=texture2D(memory,memoryUv);
  vec4 below=texture2D(memory,memoryUv+lateral/vec2(30.,384.));
#ifdef PACKED_TIME
  float age=max(0.,time+4.-dot(mark.rg,vec2(255.,1.)));
  float delay=max(0.,time+4.-dot(below.rg,vec2(255.,1.)));
#else
  float age=max(0.,time+4.-mark.r/max(mark.g,.001));
  float delay=max(0.,time+4.-below.r/max(below.g,.001));
#endif
  float live=1.-smoothstep(.10,4.,age);
  float visible=(1.-smoothstep(110.,168.,abs(opticalS-st.y)))*deckWeight;
  // A short white core survives beneath the dust. A weaker echo comes
  // back through the lower face, both fully extinguished at four seconds.
  float surfaceGlow=(1.-smoothstep(2.72,4.,age))*exp2(-age*.68);
  float lowerGlow=(1.-smoothstep(2.72,4.,delay))*exp2(-delay*.68);
  float excitation=(below.b*lowerGlow*.21+mark.b*surfaceGlow)*visible;
  float deposit=live*mark.a*visible;
  vec3 rubber=vec3(.012,.014,.017)+dye*.006;
  colour=mix(colour,rubber,deposit*(.71-.10*flaws.g-.055*scores.r));
  colour+=(dye*.135+vec3(.103,.108,.113))*excitation*(1.-.38*deposit);
  colour+=contact*(dye*.32+vec3(.043));
  colour+=vec3(.015,.069,.155)*bounce+plume*.31;
  vec3 glints=vec3(.82,.90,1.)*(.25+.75*lit)+min(spec,vec3(1.1));
  float schlick=.04+.55*fres+min(1.,max(spec.g,spec.b))*.73;
  colour+=glints*(flaws.r*.64*schlick+flaws.g*.067+flaws.b*.33+grit*.003);
  float angular=.036+.127*schlick+.063*contact+.098*min(.8,excitation);
  colour+=glints*(scores.r*angular+scores.g*.059+scores.b*.16);
  colour+=vec3(.16,.17,.19)*(flaws.g+flaws.r*.62+scores.r*.44)*contact;
  colour+=frost*(.002+.27*flaws.g+.025*grit)*glints;
  // Milled chamfer followed by the elastomer seat and a polished spine.
  float roll=.45+.55*smoothstep(.021,.039,ed+nick);
  vec3 bevel=normalize(N+sideN*(roll+.19*damage.x+.4*damage.z));
  vec3 facetRay=reflect(-V,bevel);
  vec3 edgeSky=reflectedSky(facetRay,lit);
  float edgeKey=max(0.,dot(bevel,moonDir));
  float edgeFactor=.28+.72*edgeKey;
  float facingLight=.46+.54*smoothstep(.013,.036,ed);
  vec3 cut=(dye*.31+edgeSky*.65+glints*.059)*edgeFactor*facingLight;
  colour=mix(colour,cut*(1.+.19*damage.x+.37*damage.z),facet*.85);
  colour+=caustic*(.91+.26*damage.g+.24*damage.z);
  colour+=glints*bright*edgeFactor*(.35+.26*damage.g+.23*damage.b);
  float frostEdge=smoothstep(.034,.044,ed)*(1.-smoothstep(.039,.071,ed-.019*damage.g));
  float crystal=max(.0,abs(damage.x)*.46+.49*damage.y+.79*abs(damage.z)-.19);
  colour+=frostEdge*crystal*glints*.38;
  colour=mix(colour,steel*.28+spec*.11+dye*.011,joint*(1.-.14*upperLite));
  float metal=line(ed,.0,.013,aa);
  vec3 gasket=steel*(.64+.26*edgeKey+.23*grit)+spec*.19+dye*.017;
  colour=mix(colour,gasket,metal*(1.-.12*upperLite));
  colour+=(.11+edgeSky*.53)*line(ed,.012,.0013,aa)*edgeFactor;
  colour*=1.-line(ed,.0,.0033,aa)*.57;
  colour*=1.-.83*exp2(-dot(frame,frame)*188.);
  float fastener=length(frame);
  colour+=line(fastener,.063,.011,px)*vec3(.038,.045,.056);
  colour*=1.+(.21*scores.r+.095*flaws.g-.016)*deposit;
  colour*=body;
  float waveReturn=0.,wall=0.,wake=0.;
  vec3 radiance=vec3(0.);
  for(int i=0;i<6;i++){
    if(pulses[i].w>.001){
      // The wave travels inside glass. Air between the branches does
      // not carry it onto the other piece of road.
      if((st.y>=3000.&&st.y<3330.)||(st.y>=3762.&&st.y<3921.)){
        float split=st.y<3330.?4.5:1.5;
        if((pulses[i].x-split)*(st.x-split)<0.)continue;
      }
      // Optical guides carry the leading pulse down-track at 89 m/s,
      // faster than the cars. A second front returns from the lower face.
      vec2 delta=(st-pulses[i].xy)*vec2(.74,.425);
      float travelled=length(delta+lateral*vec2(.58,.348));
      float ring=travelled-pulses[i].z-.084*(seed-.5);
      float front=exp2(-ring*ring*12.);
      float crest=exp2(-ring*ring*103.);
      float echo=length(delta+lateral*vec2(1.48,.85))-pulses[i].z+.93;
      float reflectedRing=exp2(-echo*echo*19.6);
      float pressure=pulses[i].w*(.30*front+.43*crest+.123*reflectedRing)*(.53+.67*seed+lineLight*.67);
      waveReturn=max(waveReturn,pressure)+.13*min(waveReturn,pressure);
      if(pulses[i].y>3762.&&pulses[i].y<3890.){
        // The faces of the panel carry different parts of the same
        // pulse. A narrow prismatic return travels at the lower face.
        float px=dot(footprint,vec2(.74,.425));
        float beam=line(ring,.04,.016,px+.011);
        float rim=line(echo,-.02,.011,px+.009);
        float facet=sat(lineLight*2.1+.49*innerFrame+shoulder*.57);
        float release=smoothstep(-.46,.05,-ring);
        float tail=release*exp2(-abs(ring)*.88);
        float hot=pulses[i].w*(.71+.37*seed);
        vec3 spectrum=vec3(line(ring,-.062,.012,px+.014),line(ring,.012,.021,px+.014),
                           line(ring,.102,.014,px+.014));
        radiance+=spectrum*hot*(.25+.56*dye);
        wall=max(wall,hot*(beam*1.63+rim*.68+front*.12));
        wake=max(wake,hot*(.075+facet*1.81+scores.r*1.33+flaws.g*.63)*tail);
      }
    }
  }
  colour+=(vec3(.22)+dye*.78)*(1.-exp2(-waveReturn*1.74))*body*(1.-joint*.82);
  colour+=((vec3(.54,.71,.97)+.35*dye)*wall+(.15+1.04*dye)*wake+radiance)*body*(1.-.86*joint);
  contactLight=body;
  if(st.y>4750.){
    // The timing beam spans a pair of checkered rows bonded into the
    // last full-length plate. Preserve highlights in the polished resin.
    vec2 distanceFromLine=vec2(st.x+.25,st.y-4900.);
    vec2 grid=fract(distanceFromLine);
    vec2 edgeWidth=max(vec2(.0001),footprint);
    vec2 box=clamp((abs(grid-.5)-.25)/edgeWidth,-.5,.5);
    float count=box.x*box.y*4.;
    float resolve=1.-smoothstep(.22,.82,max(edgeWidth.x,edgeWidth.y));
    float finishMask=line(abs(distanceFromLine.y),.0,.50,edgeWidth.y);
    vec3 resin=vec3(.254+.248*count*resolve)+.057*dye+.33*spec;
    colour=mix(colour,resin,finishMask*(.68-.29*joint)*body);
    // Skimming sunlight rides the cut running through the terminal prism.
    float cutDepth=4914.-st.y,front=smoothstep(4750.,4900.,st.y);
    float last=exp2(-max(0.,cutDepth)*.65);
    float source=dot(R,sunDir);
    float projection=st.x+source*cutDepth;
    float optical=abs(fract(projection/3.)-.5);
    float fan=1.-smoothstep(.0,.21,optical);
    float dust=clamp(.38+.34*grit+.22*flaws.r+.38*scores.r,0.,1.);
    float crossSun=dot(reflected,R)-source;
    float path=exp2(-67.*crossSun*crossSun)*fres;
    // The limb is visible down the track before the solar disc.
    // Its specular return narrows into the hard path of direct sunlight.
    float rimLight=smoothstep(4755.,4898.,opticalS);
    float disc=smoothstep(.11,.81,sunPower);
    float through=rimLight*(1.-disc);
    float shot=(disc+through*0.65)*front*body*(1.-joint*.86);
    vec3 gleam=vec3(1.,.63,.24);
    // Narrow internal reflections separate in colour at the exit facet.
    float focal=optical*3.-cutDepth*.012;
    float foot=max(.002,edgeWidth.x+abs(source)*edgeWidth.y);
    float lip=periodicLine(abs(fract(st.y*.5)-.5),.009,edgeWidth.y*.5);
    vec3 split=vec3(line(focal,.116,.021,foot),line(focal,.15,.022,foot),line(focal,.18,.022,foot));
    float along=exp2(-cutDepth*.23);
    float streak=exp2(-1020.*crossSun*crossSun)*fres;
    vec3 sparkle=gleam*(streak*(2.36+6.3*dust)+path*(.7+2.3*dust));
    vec3 radiant=(split*(.018+.28*along)+.09*lip*gleam)*(.42+dye*.93);
    vec3 beams=dye*(.047+.62*last+.247*fan*fan)*(.46+.34*lineLight+.76*dust);
    // A lower facet viewed through 18 cm of glass separates
    // the band of light emerging from the last few metres.
    float slot=floor(projection/3.);
    float cell=fract(projection/3.)-.5;
    float wedge=h(vec2(slot,41.));
    float off=h(vec2(slot,-12.));
    float rate=0.046*(.41+off);
    float alpha=cell*3.-(wedge-.5)*.81;
    float slope=sign(wedge-.44);
    float coord=slope*alpha+.106-cutDepth*rate;
    float span=min(.146,.019+.0046*cutDepth)*(.75+.6*wedge);
    float size=span*span+.136*foot*foot;
    float scale=0.095*(.37+.079*cutDepth);
    vec3 v=vec3(-scale,0.,scale*(1.07+.12*wedge))-coord;
    vec3 beam=exp2(-1.79*v*v/size)*span*inversesqrt(size);
    float chamber=exp2(-cutDepth*(.061+.045*off))*(1.-smoothstep(.42,.5,abs(cell)));
    float aperture=clamp(.48+1.17*path+.36*wedge,.34,1.2);
    float support=.15+.85*smoothstep(.02,.36,frame.x);
    float grain=clamp(.55+2.43*flaws.r+1.55*scores.r+.61*grit,.23,1.6);
    float shadow=1.-.93*finishMask;
    radiant+=beam*chamber*aperture*1.91*support*grain*shadow;
    // The bright limb reaches the upper bevel before the direct sun.
    // Both lobes share the facet projection, edge wear and aperture.
    float limb=smoothstep(4792.,4840.,opticalS)*(1.-smoothstep(4880.,4902.,opticalS));
    float tip=slope*alpha+.106-cutDepth*rate*0.23;
    float area=0.0040960+.136*foot*foot;
    vec3 q=vec3(-0.0806,0.,0.0877)-tip;
    vec3 fringe=exp2(-1.79*q*q/area)*0.064*inversesqrt(area);
    float opening=1.-smoothstep(.42,.5,abs(cell));
    radiant+=fringe*opening*limb*through*1.79*aperture*grain*support*shadow;
    sparkle+=gleam*through*(0.29*path+0.24*exp2(-203.*crossSun*crossSun));
    beams+=vec3(.86,.51,.23)*0.091*lip;
    float contact=1.-.85*joint;
    colour+=shot*(sparkle+last*gleam*.104+radiant+beams*contact);
  }
  // Finite angular size of the falling emitter and its reflected ray.
  if(strikeLight[0].w>.001){
    for(int j=0;j<2;j++){
      vec3 lightDelta=strikeLight[j].xyz-cameraPosition-vP;
      float m2=dot(lightDelta,lightDelta);
      vec3 incoming=lightDelta*inversesqrt(max(.001,m2));
      float angle=dot(incoming,reflect(-V,N));
      float lensWidth=min(5000.,m2*1.09+29.);
      float flash=strikeLight[j].w;
      float peak=flash/(81.+m2);
      float sun=max(0.,dot(N,incoming));
      float facetSpec=lobe(angle,lensWidth)*(.54+fres*1.97);
      float strip=lobe(angle,71.)*(.16+.26*fres);
      vec3 pulse=mix(vec3(1.,.226,.036),vec3(1.,.69,.43),smoothstep(130.,770.,flash));
      vec3 diffuse=(vec3(.022)+dye*.13)*(.19+.81*sun);
      colour+=pulse*body*peak*(diffuse+vec3(facetSpec+strip)*(.81+.19*grit));
    }
  }
  colour+=flecks*(.74+.26*dye)*(1.-.88*joint)*smoothstep(-.09,-.02,vEdge.x);
  // The polished underside returns the edge of the next bend when
  // seen from above through the slot between two converging decks.
  float edgeGap=min(vRoad.z,7.-vRoad.z)*vRoad.w;
  float edgePx=max(.0001,fwidth(edgeGap));
  float borderLight=line(edgeGap,.096,.041,edgePx);
  float bond=line(edgeGap,.217,.064,edgePx);
  float rimFactor=smoothstep(18.,36.,d)*(1.-smoothstep(.68*extent,extent,d));
  colour*=1.-.74*rimFactor*bond;
  colour+=(vec3(.34,.47,.71)+dye*.65)*borderLight*rimFactor*.81;
  colour=mix(colour,base,smoothstep(.525*extent,extent,d));
  return vec4(max(colour,vec3(0.)),1.-pass*smoothstep(.525*extent,extent,d));
  #endif
}
void main(){
  float amount;
  vec4 colour=plate(amount);
  #ifdef PROFILE
    gl_FragColor=vec4(landingCut(colour.rgb),colour.a);
  #else
    gl_FragColor=vec4(guideLights(colour.rgb,amount),colour.a);
  #endif
}
`;

