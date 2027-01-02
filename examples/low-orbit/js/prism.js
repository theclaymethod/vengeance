// Continuous spectrum for a beam leaving the last row of chamfered slabs.
// Three camera sensitivities overlap in the yellow and cyan intervals.
// Each coordinate is measured in the same local frame as the glass edges.
export const prismPass=`
vec3 prismBand(float x,float width){
  vec3 nm=(vec3(.186,.51,.815)-x)/vec3(.24,.22,.22);
  vec3 spread=vec3(1.)+width*width*42.;
  vec3 peak=exp2(-1.49*nm*nm/spread)*inversesqrt(spread);
  peak.r+=.27*exp2(-61.*(x-.957)*(x-.957));
  return peak*(1.-smoothstep(.39,.57,abs(x-.5)));
}
vec3 prismCast(vec3 normal,vec3 lateral,vec3 sun,vec3 receiver,float s){
  vec3 forward=cross(normal,lateral);
  float path=dot(receiver,forward);
  float height=dot(receiver,normal);
  float x=dot(receiver,lateral);
  float ahead=14.-s-path;
  float projected=x+dot(sun,lateral)*ahead/max(.34,dot(sun,forward));
  // Rays emerging at the long cuts spread sideways. Shoulder rays at a
  // cross-cut taper out as the wheel passes the free end of the slab.
  float row=fract(projected/3.+.5)-.5;
  float aperture=1.-smoothstep(.432,.5,abs(row));
  float slope=-dot(normal,sun);
  float advance=max(.0,ahead);
  float delta=height-.09-advance*(.047+.86*slope)-row*.763;
  float span=.41+advance*.018;
  float zone=.5+delta/span;
  float w=fwidth(zone);
  vec3 terminal=prismBand(zone,w)*aperture*smoothstep(-.28,2.4,ahead);
  // Longitudinal bevels, 3 metres apart. The return is oblique to the
  // direct ray and traces the fabric at a different angle.
  float u=x-dot(sun,lateral)*height*5.+slope*2.+.086;
  float cell=fract(u/3.+.5);
  float v=(cell-.415)*4.65+.5;
  vec3 seam=prismBand(v,fwidth(v))*smoothstep(.02,.19,height);
  float a=smoothstep(-1.4,1.8,ahead);
  // The lip of each plate has a second, shallower cut. It starts to
  // catch the emerging sun a few metres before the full cross section.
  float back=fract((projected+.53)/3.+.5)-.5;
  float h=height-.046-advance*(0.028+.41*slope)+back*.462;
  float rim=.5+h/(.212+advance*.008);
  float seal=1.-smoothstep(.41,.50,abs(back));
  float valid=smoothstep(9.,17.,advance)*(1.-smoothstep(23.,32.,advance));
  vec3 strip=prismBand(rim,fwidth(rim))*seal*valid;
  // The grazing ray reaches the long bevel before the solar disc.
  float early=smoothstep(23.,39.,advance)*(1.-smoothstep(64.,80.,advance));
  float facet=fract((x+.08*dot(sun,lateral)*advance)/3.+.5)-.5;
  float t=.5+(height-.153-advance*.0152+.92*facet)/(.083+.001*advance);
  vec3 arc=prismBand(t,fwidth(t))*(1.-smoothstep(.42,.5,abs(facet)))*early;
  return terminal*1.72+seam*.72*a+strip*2.35+arc*3.6;
}
`
export const causticPass=`
  if(loDawn>.001&&finishId<5){
    float enter=smoothstep(.185,0.58,loDawn);
    enter+=(1.-enter)*smoothstep(-81.,-6.,loStrip.z)*0.33;
    vec3 lamp=prismCast(loNormal,loAcross,loSun,loD,loStrip.z);
    float dotL=dot(loN,loSun);
    float phase=smoothstep(-1.04,.11,dotL);
    // Secondary scattering from the frame reaches the rear weave.
    float cover=.38+.62*phase;
    #ifdef LO_AO
      cover*=LO_AO;
    #endif
    float periphery=pow(1.-clamp(dot(loN,loV),0.,1.),2.);
    vec3 glow=vec3(1.,.54,.179)*(.21+1.13*max(.0,dotL));
    outgoingLight+=(lamp*(diffuseColor.rgb*2.15+.083+loF*.27)+glow*(.091*diffuseColor.rgb+periphery*.75))*enter*cover;
    // After the end of the deck the three dominant cuts of the broken
    // seam still cast narrow bands. Evaluate the dispersed sheets from
    // their instantaneous rigid body positions in the incident solar frame.
    if(loStrip.z>14.){
      vec3 Lx=normalize(cross(loSun,loNormal));
      vec3 Ly=normalize(cross(Lx,loSun));
      vec3 dispersed=vec3(0.);
      for(int i=0;i<3;i++){
        vec3 ray=loWorld-loGlass[i].xyz;
        float l=length(ray);
        vec3 cut=i==0?vec3(.53,.838,.035):i==1?vec3(-.34,.91,-.118):vec3(.67,.65,-.401);
        float dist=dot(ray,cut.x*Lx+cut.y*Ly+cut.z*loSun);
        float width=.29+.11*l;
        float w=.5+(dist-.097*(loGlass[i].w-.85))/width;
        float facing=clamp(.52-.64*dot(normalize(ray),loN),.22,1.);
        vec3 spectrum=prismBand(w,fwidth(w));
        // The recessed face fragments light at a shallower angle than
        // the front. Its fan is visible near the deck, fading quickly as
        // the cut turns away from the observer in free flight.
        vec3 lip=i==0?vec3(-.15,.96,-.23):i==1?vec3(.237,.92,-.219):vec3(.12,.944,.279);
        vec3 direction=lip.x*Lx+lip.y*Ly+lip.z*loSun;
        float d=dot(ray,direction)+.084*(loGlass[i].w-.9);
        float v=.5+d/(0.182+l*0.042);
        vec3 fan=prismBand(v,fwidth(v));
        spectrum+=fan*1.88*(1.-smoothstep(52.,76.0,loStrip.z));
        dispersed+=spectrum*loGlass[i].w*facing*min(1.,10./(4.+l*l));
      }
      float reach=smoothstep(14.,19.,loStrip.z);
      vec3 catchLight=.033+diffuseColor.rgb*1.67+.127*loF;
      #ifdef LO_AO
        catchLight*=LO_AO;
      #endif
      outgoingLight+=dispersed*reach*enter*catchLight;
    }
  }`
