export const seaPass=`
// Reflection from a field of waves. Scales in kilometres, slopes given in
// a basis aligned to the specular plane. Wind gusts change both the size
// distribution of facets and the direction of the shorter swell.
vec3 seaAt(vec2 xy,vec3 N,vec3 d,vec3 L,float weathering){
  vec3 H=normalize(L-d);
  vec3 axis=normalize(L-N*dot(N,L));
  vec3 sideways=cross(axis,N);
  float facing=max(.00001,dot(N,H));
  vec2 slopes=vec2(dot(H,axis),dot(H,sideways))/facing;
  // The broad ocean state is correlated with the pressure field.
  vec2 centre=xy+vec2(.014,-.06)*time;
  vec2 eddies=mat2(.695,.719,-.719,.695)*centre;
  float windField=texture2D(weather,eddies*.00288).r;
  float lull=texture2D(weather,centre*.00091+.37).r;
  float wind=.26+.58*weathering+.52*windField;
  vec2 variance=vec2(.0145,.00120)*wind;
  // Smooth fields contract into narrow wind lanes. An independent fetch
  // describes the oblique capillary wavelets breaking across the swell.
  vec2 fetch=vec2(centre.x+.28*centre.y,centre.y-.28*centre.x);
  vec2 bend=vec2(windField-.5,lull-.5)*vec2(1.3,1.86);
  vec2 curl=mat2(.87,-.493,.493,.87)*(fetch+bend);
  float trough=texture2D(weather,curl*vec2(.00266,.0097)+time*.00013).r;
  float crest=texture2D(weather,(eddies+bend.yx)*vec2(.0093,.0035)).r;
  float cap=texture2D(weather,(centre+.385*bend)*vec2(.014,.027)).r;
  vec2 lean=vec2(trough-.485,crest-.475);
  slopes+=lean*vec2(.013,.008)+vec2(.015,-.014)*(windField-.5);
  // Change the specular cone inside each patch of water. Small
  // wavelets align with the local wind and the two systems cross.
  vec2 pack=vec2(texture2D(weather,centre*.00041+.24).r-.5,lull-.5);
  vec2 yaw=1.29*(vec2(trough,crest)-.5+pack*1.6);
  slopes.y+=yaw.x*slopes.x*.28+.019*yaw.y;
  slopes.x+=.022*yaw.x;
  variance.y*=1.4*clamp(1.+1.29*(1.63*(lull-.5)+1.21*(trough-.5)),.36,2.38);
  float u=dot(slopes*slopes,1./variance);
  // Wind streaks run across the long path of the reflected moon. Trilinear
  // sampling keeps the reflections stable when the kart sweeps past them.
  vec2 swell=vec2(centre.x+centre.y*.094,centre.y-.094*centre.x);
  float chop=texture2D(weather,(swell+.96*bend)*vec2(.0038,.028)).r;
  float riffle=texture2D(weather,(swell+.75*lean)*vec2(.0104,.053)).r;
  float second=texture2D(weather,(curl+2.24*lean)*vec2(.0067,.041)).r;
  float reach=smoothstep(.27,.69,lull+.31*(crest-.5));
  float grain=mix(chop*.58+riffle*.42,mix(chop,second,reach)*.38+cap*.40+crest*.22,0.76);
  float streak=smoothstep(.185,.71,grain);
  float scatter=exp(-u)+.072*exp(-.29*u);
  float sparkle=0.96*(.118+1.11*streak*streak+1.47*crest*cap+2.91*sq(streak*cap));
  float strength=scatter*mix(.43,1.36,smoothstep(.13,.84,windField+.13*trough))*sparkle;
  float silver=.46+.54*pow(1.-max(.0,-dot(d,N)),3.);
  return vec3(.00042,.00089,.00197)+strength*vec3(.27,.346,.437)*silver;
}
`
