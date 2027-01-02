// A gently parallax-corrected footprint avoids lighting a ridge at its
// geographical datum while seeing its summit several kilometres away.
export const terrainPass=`
uniform sampler2D divides;
float heightAt(vec2 p){
  return 5.*pow(texture2D(divides,(p-vec2(18.,48.))/64.+.5).r,1.53846);
}
vec3 groundAt(vec2 ll,vec3 N,vec3 d,float cover,inout vec3 lamps){
  float angle=max(.055,-dot(d,N));
  vec2 foot=ll+travel(-d,ll)*min(8.,heightAt(ll)/angle);
  vec2 toward=travel(groundMoon,foot);
  float h=heightAt(foot);
  float plus=heightAt(foot+toward*1.73);
  float minus=heightAt(foot-toward*1.73);
  float grad=(plus-minus)/3.46;
  vec2 uv=foot*vec2(.131,.181);
  float roughness=texture2D(weather,uv*.317).x;
  vec2 dir=toward*vec2(.131,.181);
  float ridge=texture2D(weather,uv).x;
  float weathering=texture2D(weather,uv+dir*.81).x;
  float river=abs(.5-ridge);
  float erosion=abs(.5-weathering)-river;
  float day=clamp(dot(N,groundMoon)-2.91*grad+erosion*3.7,.02,1.4);
  float crag=smoothstep(.14,1.86,h);
  float snowline=max(.38,2.27-.091*(ll.y-45.));
  float snow=smoothstep(snowline-.48,snowline+.74,h+.58*(roughness-.5)-river*1.38);
  float dunes=1.-smoothstep(29.,36.,ll.y+cover*2.1);
  vec3 plain=mix(vec3(.0034,.0053,.0074),vec3(.0096,.0098,.011),dunes);
  if(dunes>.005){
    // The ergs and dry valleys have very different night albedos. Wind
    // organises sand into long ridges, while uplands stay much darker.
    vec2 wind=mat2(.854,-.52,.52,.854)*foot;
    vec2 beach=wind*vec2(.068,.050);
    float sand=texture2D(weather,beach+roughness*.145).r;
    vec2 riverbed=vec2(river,roughness);
    float range=texture2D(weather,beach*vec2(2.9,1.8)+riverbed*.047+vec2(sand*.088,0.)).r;
    float crest=texture2D(weather,wind*vec2(.95,.24)+range*.114+sand*.205).r;
    float striae=.41*sand+.30*range+.14*crest+.15*roughness;
    float tone=clamp(1.83*striae+.09,.66,1.48);
    vec3 chalk=mix(vec3(.004,.005,.008),vec3(.019,.014,.011),smoothstep(.28,.68,striae));
    float exposure=clamp(.88-3.4*grad,.58,1.26);
    vec3 dry=chalk*tone*exposure;
    plain=mix(plain,dry,dunes*.41);
  }
  vec3 soil=mix(plain,vec3(.0075,.0096,.0139),crag);
  vec3 stone=mix(soil,vec3(.036,.047,.065),snow);
  lamps*=1.-smoothstep(.75,3.,h)*.70;
  return stone*(.61+cover*.72)*mix(.96,.09+1.48*day,.31+crag*.69);
}
`
