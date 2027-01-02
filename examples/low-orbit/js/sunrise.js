// Orbital sunrise. Distances above the solid limb are in kilometres.
// Keep a moving geocentric direction, shared by the sky, lamps, glass
// and specular captures. At the timing beam the disc straddles the limb.
const horizon=-Math.acos(6371/6791)
const yaw=-.137
export function dawn(s,smooth,U){
  const blue=smooth(3950,4710,s),gold=smooth(4500,4910,s)
  const lift=-.204*(1-smooth(3950,4880,s))+.041*(smooth(4800,5000,s)-.5)+.0014
  const elevation=horizon+lift
  const axis=U.sunDir.value.set(Math.cos(elevation)*Math.sin(yaw),Math.sin(elevation),-Math.cos(elevation)*Math.cos(yaw))
  const direct=smooth(-.0037,.009,lift)
  U.sunPower.value=.092*blue+.094*gold+.814*direct
  U.twilight.value.set(blue,gold,lift,direct)
  const moon=U.moonDir.value
  moon.set(-.867,.482,.098).normalize()
  const turn=smooth(3400,4780,s)
  moon.multiplyScalar(1-turn).addScaledVector(axis,-turn).normalize()
  return blue
}
export const dawnPass=`
uniform vec4 twilight;
uniform vec3 sunDir;
vec3 sunlitLimb(vec3 d,float z,vec3 base){
  float first=twilight.x;
  float gold=twilight.y;
  float flash=twilight.w;
  float ang=length(d-sunDir);
  float point=max(.00003,.5*fwidth(ang));
  vec2 az=normalize(d.xz);
  float lateral=length(az-normalize(sunDir.xz));
  float facing=exp2(-1.77*lateral*lateral);
  float bend=exp2(-6.8*lateral*lateral);
  float amber=gold*gold;
  float sky=first*(.43+.57*facing);
  float blue=sky*(.47+.57*gold);
  // The highest, faint layer is blue. Ozone separates the much denser
  // low path through air and suspended droplets from the upper return.
  vec3 dawn=vec3(0.);
  float cool=.36*exp(-sq((z-59.)/33.))+.133*exp(-sq((z-68.)/67.));
  float azure=.77*exp(-sq((z-35.)/13.5))+.16*exp(-sq((z-45.)/23.));
  float near=.84*exp(-sq((z-19.4)/8.1))+.46*exp(-sq((z-21.)/9.));
  float red=exp(-sq((z-7.)/6.5));
  float ice=exp(-sq((z-83.)/3.8));
  dawn+=blue*(vec3(.001,.083,.54)*cool+vec3(.042,.415,1.22)*azure+ice*vec3(.008,.014,.031));
  dawn+=sky*near*mix(vec3(.048,.17,.39),vec3(.29,.249,.24),gold);
  // Long slant paths scatter warm light along the troposphere.
  float fine=noise(az*87.3)+noise(az*438.4)*.33;
  float belt=smoothstep(-3.,8.,z)*exp(-max(.0,z-5.)*.167);
  float spill=gold*(.19+.66*facing)*(1.35+8.*bend);
  vec3 band=vec3(.74,.043,.001)*red*(.61+.39*fine);
  band+=vec3(1.32,.27,.011)*belt*(.36+.61*bend);
  band+=vec3(.11,.086,.086)*near*(.17+.69*bend);
  dawn+=band*spill;
  float halfArc=smoothstep(-14.,23.,z);
  float side=1./(1.+sq(5.8*lateral));
  float sunline=1./(1.+sq((z-7.)/5.2));
  dawn+=vec3(1.,.401,.071)*sunline*side*side*amber*(1.6+26.*flash)*(.86+.14*fine);
  // Extinction along the tangent through the lower atmosphere. Keep the
  // true half-degree disc and evaluate the aperture with an angular width.
  vec3 extinction=exp(-vec3(.077,.18,.394)*exp(-max(.0,z-25.)*.14)*exp(min(4.,(25.-z)*.141)));
  float disc=1.-smoothstep(.00471-point,.00471+point,ang);
  float daylight=smoothstep(1.,4.5,z);
  vec3 beam=vec3(1.,.969,.873)*extinction*daylight*disc*1030.;
  vec3 colour=base*(1.-.81*sky*halfArc)+dawn+beam;
  // Forward scattering and six sharp diffraction spikes. Analytic and
  // world oriented, including in reflections. No history or image filter.
  if(ang<.96){
    float veil=1./(1.+sq(ang*10.7));
    float disk=1./(1.+sq(ang*199.));
    float bloom=1./(1.+sq(ang*56.));
    float energy=mix(.038,1.,flash);
    float scale=side*amber*energy*(1.-smoothstep(.59,.96,ang));
    float light=.17*veil+1.4*bloom+56.*disk;
    vec3 aureole=mix(vec3(1.,.28,.042),vec3(1.,.686,.315),flash);
    colour+=aureole*scale*light*(.39+.61*halfArc);
    vec3 across=normalize(cross(sunDir,vec3(0.,1.,0.)));
    vec2 delta=vec2(dot(d,across),dot(d,cross(across,sunDir)));
    float radial=atan(delta.y,delta.x);
    float line=abs(sin(3.*radial+.22))*ang/3.;
    float width=.00064+.004*ang+point;
    float ray=width*width/(width*width+line*line);
    vec3 fringe=mix(vec3(1.,.87,.5),vec3(1.,.375,.18),smoothstep(.02,.127,ang));
    colour+=fringe*ray*(.00127/width)*flash*2.65*exp(-ang*15.5);
  }
  return colour;
}
`
