// LOW ORBIT | optical deck
import {colours,vertex,fragment,distant,probe} from './roadGlass.js';
import {makeSurface} from './roadMesh.js';
import {makeMemory} from './roadMemory.js';
import {makeHardware} from './roadHardware.js';
import {makeMirrors} from './roadMirror.js';
import {buildCuts} from './roadCut.js';
import {makeLayers} from './roadLayers.js';

const value=value=>({value});
export async function build({T,R,C,K,U,mods}){
  const root=new T.Group(), cubeRoot=new T.Group();
  root.name='Optical deck';
  cubeRoot.name='Glass reflection proxy';
  const bands=colours.map(v=>new T.Color(...v));
  const wear=new T.TextureLoader().load(new URL('../assets/road-wear.webp',import.meta.url).href);
  const milled=new T.TextureLoader().load(new URL('../assets/road-metal.webp',import.meta.url).href);
  for(const texture of [wear,milled]){
    texture.wrapS=texture.wrapT=T.RepeatWrapping;
    texture.anisotropy=Math.min(8,R.capabilities.getMaxAnisotropy());
  }
  const list=n=>Array.from({length:n},()=>new T.Vector4(0,-1e4,0,0));
  const kart=list(6), dynamics=list(6), pulses=list(6);
  const jetOrigin=list(6),jetAxis=list(6),temp=new T.Vector3();
  const uniforms={...U,bands:value(bands),wear:value(wear),milled:value(milled),kart:value(kart),dynamics:value(dynamics),
    keyDirection:U.keyDirection||U.moonDir,jetOrigin:value(jetOrigin),jetAxis:value(jetAxis),
    trimReach:value(21),stationEmitters:U.stationEmitters||value(list(4)),
    hotTyre:value(list(12)),blueTyre:value(new Float32Array(6)),
    opticalS:value(0),deckWeight:value(1),
    planar:value(0),dockMirror:value(0),mirrorCars:value(null),startLenses:value(list(6)),
    detailLevel:value(1),memory:value(null),pulses:value(pulses),warnings:value(list(4)),alerts:value(new T.Vector4(0,0,0,0))};
  const defines=R.extensions.has('EXT_color_buffer_float')?{}:{PACKED_TIME:1};
  const coat=kind=>new T.ShaderMaterial({
    uniforms,defines:{...defines,[kind]:1},vertexShader:vertex,fragmentShader:fragment
  });
  const mat=coat('DECK'),lip=coat('PROFILE');
  const cheap=new T.ShaderMaterial({uniforms,vertexShader:vertex,fragmentShader:distant});
  const reflected=new T.ShaderMaterial({uniforms,vertexShader:vertex,fragmentShader:probe});
  // The distant glass passes part of a lower turn. A near pane remains
  // opaque here because it already refracts its background in the shader.
  // Keep depth writes so later effects still stop at the top surface.
  for(const m of [mat,lip,cheap])Object.assign(m,{transparent:true,blending:T.CustomBlending,
    blendSrc:T.OneFactor,blendDst:T.OneMinusSrcAlphaFactor});
  const surface=await makeSurface(T,K,root,cubeRoot,[mat,lip],cheap,reflected);
  const cuts=await buildCuts(T,K,root,uniforms,C);
  const memory=makeMemory(T,R,K,uniforms.memory,defines);
  const hardware=makeHardware(T,K,root,uniforms);
  const frame={},active=new Set();
  const echoes=new Float32Array(6);
  function setHoles(meteors){
    let same=active.size===meteors.length;
    if(same)for(const m of meteors)if(!active.has(m))same=false;
    if(same)return;
    active.clear();
    for(const m of meteors)active.add(m);
    surface.setHoles(active);
    hardware.invalidate();
  }
  function setWarning(m,power=0,index=0){
    if(index===0)uniforms.alerts.value.set(0,0,0,0);
    if(m){
      uniforms.warnings.value[index].set(K.panelPhase(m.s0),K.panelPhase(m.s1),m.i0,m.i1);
      uniforms.alerts.value.setComponent(index,power);
    }
  }
  function reset(){
    echoes.fill(0);
    for(const p of pulses)p.w=0;
    setHoles([]); setWarning(null); memory.reset();
  }
  function ripple(t,s,power=1,radius=0,index=0){
    // Keep each kart's front alive through a simultaneous pack landing.
    pulses[index].set(t,s,radius,power);
  }
  function update(time,dt,st){
    // Auto keeps the tyre marks, beveled edges and optical wear at the wheels.
    const close=st.auto&&(st.q==='low'||st.q==='lowest');
    uniforms.detailLevel.value=close?.49:st.q==='lowest'?0:st.q==='low'?.28:st.q==='medium'?.7:1.;
    // Dropping to the lower deck reprojects s instantaneously while the
    // camera is still over the takeoff lip. Hold that plane for the first
    // part of flight, then let the second return pick up the landing deck.
    const dropping=st.r.flight==='drop';
    uniforms.opticalS.value=st.s-(dropping&&st.r.air<.38?K.PERIOD:0);
    uniforms.deckWeight.value=dropping?Math.min(1,Math.abs(st.r.air-.38)*4.5):1;
    if(st.race?.holes)setHoles(st.race.holes);
    if(st.race?.strikes){
      setWarning(null);
      let index=0;
      for(const {m,age} of st.race.strikes)if(age<0&&index<4){
        const a=Math.max(0,1+age/1.2);
        setWarning(m,.69+a*.45+a**3*2.73,index++);
      }
    }
    cuts?.update(active,st.race?.strikes,st.s);
    surface.update(st.cam,close?'low':st.q);
    hardware.update(st,active);
    // A display frame can cover an entire panel. Time the pulse from the
    // first 240 Hz contact, also when restoring the photographic pose.
    const now=st.race.time+st.race.remainder;
    for(let i=0;i<6;++i){
      const car=st.cars[i];
      if(!car){kart[i].y=-1e4;pulses[i].w=0;continue}
      const {t,s,yaw=0,h=0,touchdown:hit}=car;
      kart[i].set(t,s,Math.sin(yaw),Math.cos(yaw));
      dynamics[i].set(car.fall?100:h,K.at(s,t,frame).scale||1,0,car.touchMask??15);
      const age=hit?Math.max(0,now-hit.at):Infinity;
      if(age<2.5)ripple(hit.t,hit.s,hit.power*(1+2.43*(1-hit.power)**3)*(i?.69:1)*Math.exp(-age*1.74),age*38,i);
      else pulses[i].w=0;
    }
    for(let i=0;i<st.cars.length;i++){
      const {s,t}=st.cars[i];
      let echo=0;
      for(const p of pulses){
        if(p.w<.002||p.y<3762||p.y>3890||(p.x-1.5)*(t-1.5)<0)continue;
        const distance=Math.hypot((s-p.y)*.425,(t-p.x)*.74)-p.z;
        echo+=p.w*Math.exp(-.61*distance*distance);
      }
      echoes[i]=Math.min(1,echo);
    }
    memory.update(time,dt,st);
    layers(st);
  }
  function colourAt(s,t,out=new T.Color()){
    const spans=K.bands(s);
    if(!spans.length)return out.setRGB(0,0,0);
    let strip=spans[0];
    for(let i=1;i<spans.length;i++)if(t>(spans[i][0]+strip[1])*.5)strip=spans[i];
    const w=(strip[1]-strip[0])/7;
    let hue=(t-strip[0])/w;
    if(spans.length===2){
      const fork=s<3330;
      const z=Math.max(0,Math.min(1,(fork?Math.min(s-3000,3330-s):3921-s)/36));
      const original=fork?(w<1.4?5+hue*2/7:hue*5/7):(w<1.5?4+hue*3/7:hue*4/7);
      hue=original+(hue-original)*z*z*(3-2*z);
    }
    const x=Math.max(0,Math.min(6,hue-.5));
    const k=Math.floor(x),f=x-k;
    return out.copy(bands[k]).lerp(bands[Math.min(k+1,6)],f*f*(3-2*f));
  }
  const layers=makeLayers(T,R,C,K,uniforms,cubeRoot);
  const mirrors=makeMirrors({T,R,C,K,U,mods},uniforms,colourAt);
  function capture(st){
    const station=mods?.station;
    const lights=mods?.sparks?.lights;
    if(lights)for(let i=0;i<6;i++){
      uniforms.hotTyre.value[i*2]=lights[i][0];
      uniforms.hotTyre.value[i*2+1]=lights[i][1];
      const car=st.cars[i];
      uniforms.blueTyre.value[i]=car?Math.max(car.launch,car.land):0;
    }
    if(st.s<30&&station?.signals?.length>=6){
      const lights=uniforms.startLenses.value;
      for(let j=0;j<6;j++){
        const [i,p]=station.signals[j];
        lights[j].set(p.x,p.y,p.z,station.beacons.value.getComponent(i));
      }
    }
    // The reflected thrust follows the same gimbal, centre and varying
    // power as the actual jet. Read its geometry after the pose update.
    const rigs=mods?.racer?.rig;
    for(let i=0;i<6;++i){
      jetOrigin[i].w=0;
      const rig=rigs?.[i],jets=rig?.jets;
      if(!jets?.mesh.visible||!rig.group.visible||!st.cars[i]||dynamics[i].x>.95)continue;
      const power=jets.uniforms.rFire.value[0];
      if(power<.015)continue;
      const a=jets.mesh.geometry.attributes,p=jets.uniforms.rPlume.value[0];
      temp.fromBufferAttribute(a.jetNormal,0).applyQuaternion(rig.group.quaternion);
      const span=a.jetShape.getZ(0)*(.23+.77*power);
      jetAxis[i].set(temp.x,temp.y,temp.z,span);
      jetOrigin[i].set(p.x-.109*temp.x,p.y-.109*temp.y,p.z-.109*temp.z,power);
      dynamics[i].z=a.jetShape.getY(0);
    }
    mirrors(st);
  }
  let queued=false;
  function prepareMirrors(queue,initial,layers){
    mirrors.prepare(queue,initial,layers);
    if(!queued){queue(memory.scene);queued=true;}
  }
  return {root,cubeRoot,cheap,prepareMirrors,update,reset,setHoles,setWarning,colourAt,ripple,capture,echoes,pulses};
}

