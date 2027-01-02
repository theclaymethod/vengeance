// The station has two distinct sources of light. The moon is occluded
// by the lattice, while the lamp banks move across the driver's shell as
// the kart passes each mast. Only the former uses a fixed shadow map.
export const dockDecl=`
uniform highp sampler2DShadow loLattice;
uniform mat4 loLightSpace;
uniform vec3 loStart[6];
uniform vec3 loSwitch;
uniform vec3 loFloodAxis[4];
`
export const shutters=`
if(loDock>.001){
  vec3 N=inverseTransformDirection(normal,viewMatrix);
  vec3 uv=(loLightSpace*vec4(loWorld+N*.023,1.)).xyz*.5+.5;
  float room=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
  float gap=texture(loLattice,vec3(uv.xy,uv.z-.00019));
  float shade=1.-.707*(1.-gap)*smoothstep(.0,.011,room)*loDock;
  reflectedLight.directDiffuse*=shade;
  reflectedLight.directSpecular*=shade;
}
`
export const launchLight=`
if(loSwitch.x+loSwitch.y+loSwitch.z>0.){
  vec3 signal=vec3(0.);
  vec3 metal=mix(vec3(.031),diffuseColor.rgb,metalnessFactor);
  float rough=roughnessFactor*roughnessFactor;
  // Resolve separate pairs at grazing angles. The physical LED housing
  // subtends a nonzero angle even on a mirror-finished surface.
  for(int n=0;n<6;n++){
    float lit=loSwitch[n/2];
    vec3 delta=loStart[n]-loWorld;
    float invD=inversesqrt(max(dot(delta,delta),.01));
    vec3 D=delta*invD;
    float nl=max(0.,dot(loN,D));
    float aperture=.258*invD;
    float r=aperture+.013+.28*rough;
    vec3 gap=D-loR;
    float a=dot(gap,gap)+r*r;
    float hotspot=min(6.,.9*aperture*aperture*r*r/(a*a));
    float inner=1.-smoothstep(aperture*.54,aperture+r*.91,length(gap));
    float power=lit*min(.384,8.7*invD*invD);
    float sheen=mix(.063,.8,loF);
    vec3 glint=(metal*1.6+sheen)*(hotspot*2.35+inner)*lit;
    vec3 red=power*nl*.94*diffuseColor.rgb+glint;
    signal+=red;
  }
  float raised=smoothstep(.085,.72,loY);
  // A second, much larger source is the real reflected bank in the
  // glass. Its light catches the lower shell, clasps and the steel rail.
  vec3 incident=normalize(loStart[2]-loWorld-loNormal*(8.2+loY));
  float bounce=max(0.,dot(incident,loN));
  float mask=exp(-.034*loX*loX);
  signal+=mask*(loSwitch.x+loSwitch.y+loSwitch.z)*bounce*
    (diffuseColor.rgb*.036+vec3(.012)*pow(max(0.,dot(loR,incident)),9.));
  // The pale overhead beam and the two gold panel wings return some
  // of the start signal into otherwise back-facing parts of the shell.
  vec3 front=normalize(cross(loNormal,loAcross));
  float load=dot(loSwitch,vec3(.36,.36,.28));
  for(int i=0;i<2;i++){
    float side=i==0?-1.:1.;
    float weight=load+.23*(i==0?loSwitch.x:loSwitch.z);
    vec3 wing=normalize(loAcross*(side*12.-loX)+loNormal*5.4-front*5.2);
    float catchLight=pow(max(.0,dot(wing,loR)),46.-23.*rough);
    float edge=max(.0,dot(wing,loN));
    signal+=weight*(diffuseColor.rgb*.143*edge+(.061+metal*.80+loF*.26)*catchLight);
  }
  signal*=.42+.58*raised;
  reflected+=vec3(1.,.019,.005)*signal;
}
`
export const spot=`
  // Narrow optical axes leave the gaps between banks darker while the
  // aperture of each floodlight still spans an entire starting row.
  float cosBeam=dot(-light,loFloodAxis[i]);
  float focus=pow(max(0.,cosBeam),16.);
  irradiance*=.29+1.28*focus;
`
export function rigDock(station){
  const signals=station.signals.map(([,lens])=>lens)
  const uniforms={
    loLattice:{value:station.shade.depthTexture},
    loLightSpace:station.lightSpace,
    loStart:{value:signals},loSwitch:station.beacons,loFloodAxis:{value:station.axes}
  }
  return uniforms
}
