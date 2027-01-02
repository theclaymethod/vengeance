// Polished 18 cm section, seen from outside the edge of the road.
// The clear compression strip in front of the coloured core is 104 mm
// deep. Refraction through it reveals the far saddle and the tie-bolt.
export const section=/* glsl */ `
vec3 cutFace(vec3 V,vec3 N,vec3 R,vec3 dye,vec3 reflection,
             vec2 coord,vec2 scale,vec2 footprint,float zaa,float fres,float seed,float d){
  bool capFace=vRoad.z>.0001&&vRoad.z<6.9999;
  float z=vEdge.x;
  float s=capFace?vRoad.x:vRoad.y;
  float spacing=capFace?scale.x:scale.y;
  float phase=capFace?coord.x:coord.y;
  float seam=(phase-floor(phase+.5))*spacing;
  float fs=capFace?footprint.x:footprint.y;
  float closeView=(1.-smoothstep(5.,14.,d))*smoothstep(.13,.6,detailLevel);
  // The side wall's vertical comes from its surface Jacobian. This works
  // with the roll and twist of both ribbons, including the inverted fork.
  vec3 vertical=dFdx(vP)*dFdy(s)-dFdy(vP)*dFdx(s);
  vertical*=sign(dFdx(z)*dFdy(s)-dFdy(z)*dFdx(s));
  vec3 up=normalize(vertical+vec3(0.,1.e-13,0.));
  vec3 axis=capFace?R:normalize(cross(up,N)+vec3(.000001))*sign(vRoad.z-3.5);
  vec2 mark=vec2(s,z);
  vec2 dx=dFdx(mark),dy=dFdy(mark);
  vec3 wearFront=textureGrad(wear,mark*1.47+seed,dx*1.47,dy*1.47).rgb;
  vec3 chip=(textureGrad(milled,mark.yx*4.3+seed,dx.yx*4.3,dy.yx*4.3).rgb-.5)*closeView;
  float abraded=1.-smoothstep(.05,.26,abs(seam));
  float chipScale=.17+.68*abraded+.49*exp2(-abs(z+.157)*55.);
  float roll=smoothstep(-.04,-.012,z)-1.36*(1.-smoothstep(-.165,-.147,z));
  vec3 outer=normalize(N+up*(roll*.29+chip.x*chipScale*.058)
                    +axis*(chip.z*chipScale*.12+chip.y*.009));
  vec3 ray=refract(-V,outer,.668);
  float path=.104/max(.56,-dot(ray,N));
  vec2 parallax=path*vec2(dot(axis,ray),dot(up,ray));
  vec2 inside=vec2(seam,z)+parallax;
  // The reflected section of the laminated glass appears upside down
  // when the ray has hit the top or bottom before reaching the inner face.
  float folded=-.18+abs(.18-abs(inside.y));
  float trapped=1.-smoothstep(-.18-zaa,-.18+zaa,inside.y)+smoothstep(-zaa,zaa,inside.y);
  vec2 screen=gl_FragCoord.xy/screenSize;
  vec2 bend=project(vP+ray*path)-screen;
  vec2 exitUV=clamp(screen+bend*(.74-.33*trapped),.001,.999);
  vec3 through=texture2D(behind,exitUV).rgb;
  vec3 marks=textureGrad(wear,(mark+parallax)*1.16+seed*7.,dx*1.16,dy*1.16).rgb;
  float clear=1.-smoothstep(.0,.13,abs(folded+.095));
  float light=exp2(-abs(folded+.158)*61.);
  float occlusion=.39+.61*smoothstep(.002,.081,abs(folded));
  vec3 core=dye*vec3(1.06,.91,1.16);
  vec3 tint=exp2((dye-1.)*(path*6.8+.64*trapped));
  vec3 panel=through*(.35+.93*tint)*(.73+.28*clear);
  panel+=core*(.043+.026*seed+.071*light)*occlusion;
  // Gaskets on the far side, plus the deeper, coloured interlayer. The
  // two millimetre bright returns separate when the camera rotates.
  float inPx=max(zaa,.0001);
  float backSeal=line(folded,-.022,.009,inPx)+line(folded,-.161,.006,inPx);
  float impinging=line(folded,-.034,.0024,inPx)+.66*line(folded,-.148,.0014,inPx);
  float interfaceAt=line(folded,-.108,.0012,inPx);
  panel*=1.-.61*backSeal;
  panel+=impinging*(vec3(.12,.18,.31)+core*.31);
  panel+=interfaceAt*core*.23;
  panel+=vec3(.15,.33,.58)*light*(.13+.44*trapped);
  panel+=vec3(.32,.42,.67)*marks.b*(.61+impinging);
  if(!capFace){
    // Far ferrule and the cylindrical bolt through the inner corner.
    float x=inside.x;
    float support=line(x,0.,.057,fs);
    float edge=line(abs(x),.054,.003,fs);
    vec3 steel=(vec3(.016,.021,.037)+core*.035)*(.62+.33*chip.g);
    panel=mix(panel,steel,.90*support)+edge*vec3(.13,.19,.29);
    vec2 p=vec2(seam,z+.113);
    float t=sat(-dot(p,parallax)/max(.00001,dot(parallax,parallax)));
    vec2 radial=p+parallax*t;
    float radius=length(radial);
    float axial=dot(radial,vec2(parallax.y,-parallax.x))/max(.0001,length(parallax));
    float diameterPx=max(zaa,fs*.43);
    float reflectionLine=line(axial,.006,.0018,diameterPx);
    float pitch=.72+.28*cos(t*161.)*(1.-smoothstep(.001,.003,diameterPx));
    vec3 steelPin=vec3(.041,.057,.083)*pitch+reflectionLine*vec3(.39,.41,.54);
    panel=mix(panel,steelPin,line(radius,.0,.012,diameterPx)*.95);
    float innerNut=line(length(inside+vec2(.0,.113)),.016,.006,diameterPx);
    panel+=innerNut*vec3(.13,.19,.28);
  }
  float lips=line(z,-.017,.0021,zaa)+line(z,-.159,.0017,zaa);
  float facet=exp2(-72.*abs(z+.163))+.33*exp2(-84.*abs(z+.011));
  float glint=exp2(-66.*abs(z+.154+chipScale*chip.y*.007));
  vec3 faceLight=reflectedSky(reflect(-V,outer),1.);
  panel+=reflection*(.065+.63*fres)+faceLight*(.073+.45*facet);
  panel+=lips*(core*.26+vec3(.068,.087,.14));
  panel+=glint*(vec3(.066,.092,.18)+dye*.079)*(.34+.66*seed);
  panel+=vec3(.85,.88,1.)*(wearFront.r*(.11+.46*glint+.17*abraded)
                           +.13*wearFront.g+.33*wearFront.b);
  panel+=max(.0,abs(chip.z)+.55*chip.y+.44*chip.x-.215)*chipScale*vec3(.33,.41,.67);
  // Compression gasket just inside the lower folded edge.
  panel*=.31+.69*smoothstep(-.172,-.160,z);
  if(!capFace){
    // The top jaw covers the far-face highlight. Carry its gasket
    // beyond the join so the highlight never breaks into isolated dots.
    vec3 jaw=vec3(.013,.018,.027)+reflection*.14+dye*.009;
    panel=mix(panel,jaw,smoothstep(-.013,-.005,z));
    panel*=1.-.36*exp2(-27.*abs(seam));
  }
  return panel;
}
`;

