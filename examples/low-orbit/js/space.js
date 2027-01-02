// Bright anchor stars in approximate equatorial coordinates. Hours, degrees,
// visual magnitude, and a coarse colour index. The fainter field is synthetic.
const anchors=[
  // Northern summer triangle, Lyra, Cygnus, Aquila, Cassiopeia
  [18.62,38.78,.03,0],[20.69,45.28,1.25,.09],[19.85,8.87,.77,.2],
  [18.83,33.36,3.5,0],[18.98,32.69,3.2,.02],[18.74,39.67,4.6,.1],
  [20.37,40.26,2.22,.64],[19.51,27.96,3.1,1.1],[20.77,33.97,2.5,1.03],
  [19.75,45.13,2.9,.1],[21.22,30.23,3.2,.8],[21.08,43.93,3.7,1.6],
  [19.77,10.61,2.7,1.5],[19.92,6.4,3.7,.7],[19.42,3.1,3.4,.3],[19.09,13.86,2.99,.01],
  [18.92,43.95,4.3,1.5],[18.75,37.61,4.3,.17],[18.75,18.18,4.35,.22],
  [20.23,46.74,4.03,.02],[20.26,47.71,3.97,1.53],[20.79,36.5,4.53,-.12],
  [21.22,38.05,3.74,.38],[21.56,45.59,4.02,.93],[21.12,47.65,4.55,1.55],
  [20.05,40.26,4.0,1.65],[19.50,51.72,3.77,.15],[19.94,35.08,3.9,1.02],
  [20.59,14.67,3.62,.42],[20.66,15.91,3.77,-.05],[20.78,16.12,4.25,1.27],
  [20.72,15.07,4.44,.32],[20.55,11.3,4.03,-.1],[19.98,19.49,3.46,1.57],
  [19.79,18.53,3.83,1.41],[19.68,18.01,4.38,.81],[19.69,17.48,4.37,1.07],
  [21.78,49.31,4.24,-.1],[22.52,50.28,3.77,.01],[22.39,52.22,4.44,1.04],
  // Cepheus, Draco and the cap of the Northern Crown
  [21.31,62.59,2.45,.22],[21.48,70.56,3.23,-.2],[23.66,77.63,3.23,1.03],
  [22.18,58.20,3.35,1.56],[22.49,58.41,4.02,.66],[21.72,58.78,4.08,2.1],
  [18.35,72.73,3.57,.43],[19.21,67.66,3.07,1.0],[18.35,65.56,4.22,.58],
  [17.89,56.87,3.74,1.18],[17.15,65.71,3.17,-.1],[16.40,61.51,2.74,1.0],
  [15.42,58.97,3.29,1.16],[12.56,69.79,3.85,-.1],[17.54,55.18,4.88,.27],
  [15.58,26.71,2.22,.04],[15.46,29.11,3.68,.31],[15.71,26.30,3.8,.08],
  [15.82,26.07,4.65,.72],[15.96,26.88,4.14,1.2],[16.02,29.85,4.98,-.14],
  // Hercules, Serpens, Ophiuchus and Sagittarius
  [17.25,14.39,3.4,1.41],[16.5,21.49,2.78,.95],[16.37,19.15,3.74,.28],
  [17.25,24.84,3.1,.08],[17.,30.93,3.92,-.02],[16.69,31.60,2.81,.65],
  [16.71,38.92,3.48,.95],[17.25,36.81,3.16,1.45],[17.78,27.72,3.42,.73],
  [15.74,6.43,2.62,1.17],[15.77,15.42,3.68,.07],[15.58,10.54,3.79,.38],
  [17.58,12.56,2.08,.15],[17.72,4.57,2.77,1.17],[17.17,-15.72,2.43,.06],
  [16.24,-3.69,2.74,1.56],[16.31,-4.69,3.24,.97],[16.62,-10.57,2.56,.1],
  [18.40,-34.39,1.79,-.03],[18.35,-29.82,2.70,1.4],[18.47,-25.42,2.82,1.02],
  [18.92,-26.3,2.06,-.12],[19.04,-29.88,2.59,.06],[18.10,-30.42,2.99,1.01],
  [19.12,-27.68,3.32,1.1],[18.76,-26.99,3.17,-.11],[19.05,-21.74,2.88,.33],
  [.15,59.15,2.28,.3],[.67,56.53,2.24,1.15],[.94,60.72,2.15,-.1],[1.43,60.24,2.68,.1],[1.91,63.67,3.4,-.1],
  // Pegasus, Andromeda, Perseus, Auriga
  [23.08,15.21,2.49,.01],[23.06,28.08,2.4,1.6],[.22,15.18,2.84,-.19],
  [.14,29.09,2.07,-.11],[21.74,9.88,2.39,1.45],[22.69,10.83,3.4,-.09],[22.72,30.22,3,1.15],
  [.66,30.86,3.3,1.2],[1.16,35.62,2.06,1.59],[2.07,42.33,2.1,1.35],[1.16,47.24,3.6,.03],
  [3.41,49.86,1.8,.48],[3.14,40.95,2.14,-.08],[3.96,40.01,2.9,-.2],[3.08,53.51,2.93,1.03],
  [5.28,46,0.08,.79],[5.99,44.95,1.9,.1],[5.99,37.21,2.6,-.08],[4.95,33.17,2.7,1.51],
  // Orion and the winter hexagon
  [5.92,7.41,.51,1.84],[5.24,-8.2,.14,-.03],[5.42,6.35,1.64,-.22],[5.79,-9.67,2.06,-.2],
  [5.68,-1.94,1.75,-.16],[5.60,-1.2,1.69,-.18],[5.53,-.30,2.24,-.2],[5.59,-5.91,2.75,-.19],
  [5.59,-5.4,4.3,.04],[5.59,9.93,3.5,-.14],[4.83,6.96,3.2,.32],
  [6.75,-16.72,-1.46,.0],[6.98,-28.97,1.50,-.2],[6.38,-17.95,1.98,-.24],
  [7.14,-26.39,1.84,.67],[7.4,-29.3,2.5,-.08],[7.66,5.22,.34,.42],
  [7.76,28.03,1.14,1],[7.58,31.89,1.58,.04],[6.63,16.4,1.93,.0],
  [6.38,22.5,2.9,1.56],[7.33,21.98,3.5,.36],[4.60,16.51,.87,1.53],
  [5.44,28.61,1.65,-.13],[5.63,21.14,3,-.1],[4.48,19.18,3.53,1.01],
  [3.79,24.11,2.9,-.12],[3.75,24.47,3.9,-.12],[3.77,23.95,4.1,0],
  [3.82,24.05,3.63,0],[3.74,24.12,3.7,0],[3.75,24.37,4.2,.04],[3.76,24.65,4.4,-.1],
  // Bears and Draco
  [11.06,61.75,1.79,1.04],[11.03,56.38,2.4,.03],[11.90,53.69,2.44,.04],
  [12.26,57.03,3.31,.06],[12.90,55.95,1.76,.01],[13.4,54.92,2.2,.0],
  [13.42,54.99,4,.14],[13.79,49.31,1.86,-.17],[10.29,42.9,3,.04],
  [2.53,89.26,1.98,.6],[14.85,74.16,2.08,1.46],[15.35,71.83,3.04,.06],
  [17.94,51.49,2.23,1.52],[17.51,52.3,2.8,.98],[14.07,64.38,3.66,.0],
  // Leo, Boötes, Virgo, Scorpio, Crux, Centaurus
  [10.14,11.97,1.35,-.1],[11.82,14.57,2.14,.09],[10.33,19.84,2,1.12],
  [11.24,20.52,2.56,.17],[9.76,23.77,2.98,.81],[9.88,26.01,3.9,1.2],
  [14.26,19.18,-.05,1.23],[14.75,27.07,2.37,.97],[14.53,38.31,3.04,.19],
  [13.42,-11.16,.98,-.21],[13.04,10.96,2.83,.96],[12.69,-1.45,2.74,.38],
  [16.49,-26.43,1.04,1.8],[16.00,-22.62,2.3,-.11],[16.09,-19.8,2.56,-.13],
  [16.84,-34.29,2.29,1.12],[16.87,-38.05,3,-.19],[17.56,-37.1,1.62,-.24],
  [12.44,-63.1,.77,-.25],[12.80,-59.7,1.3,-.24],[12.52,-57.1,1.6,1.58],[12.25,-58.73,2.77,-.2],
  [14.66,-60.83,-.27,.7],[14.06,-60.37,.61,-.23],[12.14,-50.72,2.53,-.1],
  [6.4,-52.7,-.72,.16],[1.63,-57.24,.46,-.15],[22.96,-29.63,1.16,.09]
]
const {sin,cos,PI,sqrt}=Math
const rad=PI/180
// This branch lives inside the sky shader. Equatorial stars and dust lanes
// use the same pole and centre with no cube seams or drift against one another.
export const galaxyPass=`
    float b=dot(d,galactic);
    if(abs(b)<.441){
      vec2 uv=vec2(dot(d,heart),dot(d,cross(galactic,heart)));
      vec2 disk=vec2(atan(uv.y,uv.x)*.15915494,asin(b)*1.101842)+.5;
      float width=max(length(dFdx(d)),length(dFdy(d)));
      float brightness=textureLod(galaxy,disk,max(.0,log2(width*631.))).r;
      float glow=brightness*brightness;
      float light=smoothstep(-.345,-.286,dot(d,orbitUp));
      vec3 stellar=mix(vec3(.72,.84,1.),vec3(1.,.89,.73),smoothstep(.64,.995,uv.x));
      float glare=1.-.94*pow(max(0.,dot(moonDir,d)),69.);
      c+=stellar*(.074*glow/(1.+1.8*glow))*starsVisible*light*glare;
    }`
function direction(ra,dec){
  const a=ra*PI/12,d=dec*rad
  return [cos(a)*cos(d),sin(d),cos(d)*sin(a)]
}
const vertexShader=`
uniform mat3 skyBasis;
uniform vec3 orbitUp;
uniform vec3 moonDir;
uniform float starsVisible,pixels,aperture;
attribute vec4 flux;
varying vec3 energy;
varying vec2 imageSize;
void main(){
  vec3 world=skyBasis*position;
  vec3 eye=mat3(viewMatrix)*world;
  float haze=smoothstep(-.345,-.285,dot(world,orbitUp));
  float shade=1.-.95*pow(max(0.,dot(moonDir,world)),80.);
  float bright=sqrt(min(1.,flux.w));
  float wing=clamp((pixels-1.)*.35+.16*bright+.78*smoothstep(.095,.82,flux.w*pixels),.0,.945);
  energy=flux.rgb*(starsVisible*shade*haze*aperture)*pixels*(1.70+.86*bright);
  gl_PointSize=flux.w>.67?15.:7.;
  imageSize=vec2(gl_PointSize,wing);
  gl_Position=projectionMatrix*vec4(eye,1.);
  if(eye.z>=-.01||haze==0.||dot(world,moonDir)>.999988)gl_Position=vec4(-4.,-4.,-1.,1.);
}`
const fragmentShader=`
varying vec3 energy;
varying vec2 imageSize;
// Quadratic cardinal splines integrate to unity at *any* subpixel offset.
// Preserve flux and centroid through a slow pan, without writing history.
float footprint(vec2 p){
  vec2 k=max(vec2(0.),1.5-abs(p));
  vec2 weights=mix(k*k*.5,.75-p*p,step(vec2(1.),k));
  return weights.x*weights.y;
}
void main(){
  vec2 p=(gl_PointCoord-.5)*imageSize.x;
  float light=mix(footprint(p),.25*footprint(.5*p),imageSize.y);
  // The most luminous stars bleed a small fraction into diffraction wings.
  // Six diaphragm edges, stationary in camera space. The core remains sharp.
  if(imageSize.x>8.){
    float r2=dot(p,p);
    float h=min(abs(p.y),abs(.866025*abs(p.x)-.5*abs(p.y)));
    float wing=exp2(-r2*.14)*(.14+.86*exp2(-h*h*9.));
    float cut=1.-smoothstep(2.,6.95,sqrt(r2));
    light+=.0064*wing*cut;
  }
  gl_FragColor=vec4(energy*light,1.);
}`

export async function field(T,U){
  const assets=Promise.all([
    new T.TextureLoader().loadAsync(new URL('../assets/space-disk.webp',import.meta.url).href),
    new T.FileLoader().setResponseType('arraybuffer').loadAsync(new URL('../assets/space-density.bin',import.meta.url).href)
  ])
  // Orientation at mean track latitude, sidereal angle chosen for the winter sky.
  const p=34*rad,h=8.47*PI/12
  const skyBasis=new T.Matrix3().set(
    -sin(h),0,cos(h),
    cos(p)*cos(h),sin(p),cos(p)*sin(h),
    sin(p)*cos(h),-cos(p),sin(p)*sin(h))
  const pole=new T.Vector3(...direction(12.857,27.13))
  const centre=new T.Vector3(...direction(17.76,-29))
  centre.addScaledVector(pole,-centre.dot(pole)).normalize()
  const east=centre.clone().cross(pole).normalize()
  const ny=skyBasis.elements
  const uniforms={orbitUp:U.orbitUp,skyBasis:{value:skyBasis},galactic:{value:pole.clone().applyMatrix3(skyBasis)},
    heart:{value:centre.clone().applyMatrix3(skyBasis)},starsVisible:{value:1},pixels:{value:1.12},aperture:{value:1},moonDir:U.moonDir}
  const position=[],flux=[]
  function star(x,y,z,mag,bv){
    // The orbital camera never sees through the planet, even when inverted.
    if(ny[1]*x+ny[4]*y+ny[7]*z<-.842)return
    const cold=Math.min(1,Math.max(0,.23-bv*1.3))
    const warm=Math.min(1,Math.max(0,(bv-.2)*.72))
    const f=1.72*10**(-.299*(mag-1.5))
    const r=(1.-.57*cold)*f
    const g=(.97-.17*cold-.39*warm)*f
    const b=(1.-.73*warm)*f
    position.push(x,y,z)
    flux.push(r,g,b,f)
  }
  for(const [a,d,m,c] of anchors)star(...direction(a,d),m,c)
  let seed=782846
  function rnd(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  for(let i=0;i<16400;i++){
    const a=rnd()*2*PI,y=rnd()*2-1,r=sqrt(1-y*y)
    const x=cos(a)*r,z=sin(a)*r
    const u=rnd()
    const mag=3.50+4.7*u**.31
    star(x,y,z,mag,rnd()**2*1.4-.05)
  }
  // Sample the same luminosity chart used by the fragment shader. A higher
  // fraction of nearby sources remain visible in front of the dust lanes.
  const [disk,chart]=await assets
  disk.wrapS=T.RepeatWrapping
  uniforms.galaxy={value:disk}
  const density=new Uint8Array(chart)
  const width=384,height=54
  for(let i=0;i<35800;i++){
    const u=rnd(),v=rnd()
    const probability=density[(u*width|0)+(v*height|0)*width]
    if(rnd()*255>probability)continue
    const a=(u-.5)*PI*2,b=(.5-v)*52*rad
    const nx=cos(a)*cos(b),ny=sin(a)*cos(b),nz=sin(b)
    const mag=4.49+4.2*rnd()**.27
    star(nx*centre.x+ny*east.x+nz*pole.x,
         nx*centre.y+ny*east.y+nz*pole.y,
         nx*centre.z+ny*east.z+nz*pole.z,mag,rnd()**2*1.17-.11)
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(position,3))
  geo.setAttribute('flux',new T.Float32BufferAttribute(flux,4))
  const stars=new T.Points(geo,new T.ShaderMaterial({uniforms,vertexShader,fragmentShader,
    depthWrite:false,depthTest:false,transparent:true,blending:T.AdditiveBlending}))
  stars.frustumCulled=false;stars.renderOrder=-9700
  stars.onBeforeRender=r=>{
    const w=r.getRenderTarget()?.height||U.screenSize.value.y
    uniforms.pixels.value=w<240?.44:Math.max(1.,Math.min(3.15,(w/720)**1.54))
    uniforms.aperture.value=w<240?.125:1.
  }
  function update(t,dt,st){
    const t1=Math.min(1,Math.max(0,(st.s-46)/41))
    const night=1.-Math.min(1.,Math.max(0.,U.sunPower.value))
    uniforms.starsVisible.value=night*night*(.46+.54*t1*t1*(3-2*t1))
  }
  return {stars,uniforms,update}
}
