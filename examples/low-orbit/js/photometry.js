// Finite light apertures only. This mesh never samples the displayed scene.
// The housing and the kart itself occlude each glint via the real depth buffer.
const vs=`
attribute vec4 centreWidth;
attribute vec4 energy;
varying vec3 radiance;
varying vec2 pos;
varying float aperture;
uniform vec2 screenSize;
void main(){
  vec4 centre=viewMatrix*vec4(centreWidth.xyz,1.);
  float dist=-centre.z;
  if(dist<.05){
    gl_Position=vec4(-4.,4.,-1.,1.);
    pos=vec2(0.);radiance=vec3(0.);aperture=0.;
    return;
  }
  float px=2.*dist/(projectionMatrix[1][1]*screenSize.y);
  float d=centreWidth.w;
  float size=d+1.5*px;
  centre.xy+=position.xy*size*4.;
  gl_Position=projectionMatrix*centre;
  pos=position.xy*4.;
  radiance=energy.rgb*min(1.,d/(px*2.));
  aperture=energy.a;
}`
const fs=`
varying vec3 radiance;
varying vec2 pos;
varying float aperture;
void main(){
  vec2 p=abs(pos);
  float r=length(p);
  float near=1./(1.+r*r*(2.+r*r*.61));
  float fringe=exp(-abs(r-.94)*7.);
  vec2 slit=exp(-p*p*vec2(134.,88.));
  float crossBlade=slit.y*exp(-p.x*.67)+.33*slit.x*exp(-p.y*1.34);
  float amp=near+.061*fringe+aperture*crossBlade;
  gl_FragColor=vec4(radiance*amp*(1.-smoothstep(2.5,4.,r)),1.);
}`
export async function build({T,mods,U,C}){
  const geo=new T.InstancedBufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3))
  geo.setIndex([0,1,2,0,2,3])
  function attr(name){
    const a=new T.InstancedBufferAttribute(new Float32Array(128*4),4)
    a.setUsage(T.DynamicDrawUsage);geo.setAttribute(name,a);return a
  }
  const centre=attr('centreWidth'),flux=attr('energy')
  const root=new T.Mesh(geo,new T.ShaderMaterial({vertexShader:vs,fragmentShader:fs,
    uniforms:{screenSize:U.screenSize},transparent:true,blending:T.AdditiveBlending,depthWrite:false}))
  root.frustumCulled=false;root.renderOrder=20
  const eye=new T.Vector3(),cam=new T.Vector3(),x=new T.Vector3(),axis=new T.Vector3()
  let n=0
  function place(p,size,r,g,b,diffraction){
    if(r+g+b<.0003)return
    centre.setXYZW(n,p.x,p.y,p.z,size)
    flux.setXYZW(n++,r,g,b,diffraction)
  }
  function update(time,dt,st){
    n=0
    cam.copy(C.position)
    const dock=mods.station
    if(dock&&st.s<96){
      const red=dock.beacons.value
      for(const [i,lens,normal] of dock.signals){
        const fire=red.getComponent(i)
        if(!fire)continue
        const power=Math.max(0,eye.copy(cam).sub(lens).normalize().dot(normal))**5
        place(lens,.37,.94*power,.018*power,.0045*power,.27)
      }
      for(const [s,src,radius,direction] of dock.lamps){
        eye.copy(cam).sub(src)
        const falloff=1/(1+.0017*eye.lengthSq())
        const power=Math.max(0,eye.normalize().dot(direction))**3*falloff
        x.copy(src).addScaledVector(direction,.24)
        const blue=src.x>0
        place(x,.73, power*(blue?.77:1.20), power*1.01, power*(blue?1.28:.78),.50)
      }
    }
    const gantry=mods.stationFinish
    if(gantry?.lenses&&st.s>4610&&st.s<4917){
      const cold=Math.min(1,Math.max(0,(st.s-4895)/9))
      for(const [p,amber] of gantry.lenses){
        eye.copy(cam).sub(p)
        const falloff=1/(1+.00037*eye.lengthSq())
        const power=Math.max(0,eye.normalize().dot(gantry.Z))**2*falloff
        if(amber)place(p,.404,power,(.39+.48*cold)*power,(.086+.91*cold)*power,.51)
        else place(p,.39,.621*power,.825*power,power,.7)
      }
    }
    if(mods.racer)for(let i=0;i<st.cars.length;i++){
      const car=st.cars[i],group=mods.racer.groups[i]
      if(!group.visible||car.fall)continue
      const fire=Math.max(car.launch*.88,car.boost,Math.min(1,car.air*2)*car.gas*.67,Math.min(1,car.recovery*6))
      axis.set(0,0,1).applyQuaternion(group.quaternion)
      const rear=eye.copy(cam).sub(group.position).normalize().dot(axis)
      const throttle=fire*Math.max(0,.34+.66*rear)
      if(throttle>.04){
        x.set(.334,.355,.87).applyQuaternion(group.quaternion).add(group.position)
        const beam=throttle*(i===0?.59:.88)
        place(x,i===0?.064:.097,.17*beam,.59*beam,1.62*beam,.24)
      }
      if(rear<-.2){
        const e=rear*rear
        for(let j=-1;j<=1;j+=2){
          x.set(.296*j,.198,-.956).applyQuaternion(group.quaternion).add(group.position)
          place(x,.093,.77*e,.95*e,1.36*e,.18)
        }
      }
    }
    root.visible=n>0
    geo.instanceCount=n
    if(n)centre.needsUpdate=flux.needsUpdate=true
  }
  return {root,stage:'fx',update}
}
