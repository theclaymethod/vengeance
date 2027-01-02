// Clear parts are opaque mirrors, driven by a live HDR capture at the driver's
// head. One shader covers all rigid bodies, including the two rear instruments.
import {labelAtlas,sidewall} from './racerPaint.js';
import {emitterShader} from './racerJets.js';
const paints=[0xecf0ef,0xf42130,0xffdf22,0x31d35c,0x226cff,0xff8310];
const segments=[0,6,91,79,102,109,125];
// The six sides of the live reflection arrive on different frames. Store
// the real local track basis and lateral position of each exposure. A ray
// across the deck can then be read in that frame's road coordinates. The
// glass is stationary in this frame across all three turns of the spiral.
const rollingProbe=`
  uniform vec4 rExposures[12];
  uniform vec4 rAcross;
  uniform float rHalf,rStation;
  int dominantFace(vec3 v){
    vec3 a=abs(v);
    if(a.x>max(a.y,a.z))return v.x<0.?1:0;
    if(a.y>a.z)return v.y<0.?3:2;
    return v.z<0.?5:4;
  }
  vec3 projectFace(int i,vec3 ray,vec3 local,float fade,float ground){
    vec4 side=rExposures[2*i],up=rExposures[2*i+1];
    if(up.w<.1)return ray;
    vec3 axis=cross(up.xyz,side.xyz);
    float lateral=clamp(rAcross.w-side.w,-1.3,1.3)*ground;
    vec3 mapped=side.xyz*(local.x-lateral*local.y/rProbe.w)
      +up.xyz*local.y+axis*local.z;
    return mix(ray,mapped,fade);
  }
  vec3 compensateTurn(vec3 ray){
    float down=-dot(ray,rDeckNormal);
    float coil=smoothstep(1230.,1270.,rStation)*(1.-smoothstep(2018.,2069.,rStation));
    if(down<.043&&coil<.01)return ray;
    vec3 local=vec3(dot(ray,rAcross.xyz),-down,dot(ray,cross(rDeckNormal,rAcross.xyz)));
    float across=rAcross.w+local.x*rProbe.w/max(.043,down);
    float fade=smoothstep(.043,.14,down)*(1.-smoothstep(rHalf+.32,rHalf+2.1,abs(across)));
    float ground=mix(1.,fade,coil);
    fade=mix(fade,1.,coil);
    int i=dominantFace(ray);
    vec3 result=projectFace(i,ray,local,fade,ground);
    int j=dominantFace(result);
    if(j!=i){
      vec3 second=projectFace(j,ray,local,fade,ground);
      if(dominantFace(second)==j)return second;
      // A ray between two exposures may fall outside both faces. On
      // the deck, intersect the edge with the same longitudinal stripe.
      int d=i/2,k=j/2;
      vec3 along=cross(rExposures[2*i+1].xyz,rExposures[2*i].xyz);
      float rate=sign(result[d])*along[d]-sign(result[k])*along[k];
      float missing=abs(result[k])-abs(result[d])+.006;
      if(down>.05&&missing<.44*abs(rate)){
        vec3 edgeRay=result+along*(missing/rate);
        if(dominantFace(edgeRay)==i)return edgeRay;
      }
      // Read half a texel inside the last covered direction.
      float edge=max(max(abs(result.x),abs(result.y)),abs(result.z));
      result[d]=sign(result[d])*(edge+.006);
    }
    return result;
  }
`;
// The sky probe has no kart in it. Intersect the reflected visor rays with
// the physical steering plane and the two gloves in steering-local metres.
const nearField=`
  uniform mat4 rControl;
  uniform vec3 rJoints[7];
  vec4 closestApproach(vec3 p,vec3 d,vec3 a,vec3 b){
    vec3 u=p-a,v=b-a;
    u-=d*dot(u,d);v-=d*dot(v,d);
    float along=clamp(dot(u,v)/max(dot(v,v),.0001),0.,1.);
    if(dot(a+along*(b-a)-p,d)<.0)return vec4(1.);
    return vec4(u-v*along,along);
  }
  vec3 steeringReflection(vec3 origin,vec3 direction,vec3 scene){
    vec3 p=(rControl*vec4(origin,1.)).xyz;
    vec3 d=mat3(rControl)*direction;
    if(d.z>-.12||p.z<0.)return scene;
    vec2 q=p.xy-d.xy*(p.z/d.z);
    float radial=length(q);
    float dish=radial-.152;
    // Project the 18.5 mm rim cross-section at the reflected viewing
    // angle. The spokes, hub cap, index tape and thumb move with it.
    vec2 outward=q/max(.0001,radial);
    float slope=dot(outward,d.xy)/d.z;
    float section=dish*inversesqrt(1.+slope*slope);
    vec2 spoke=vec2(.83646*abs(q.x)-.54802*q.y,.83646*q.y+.54802*abs(q.x));
    float spokes=min(max(abs(q.x)-.021,q.y),abs(spoke.y)-.017);
    float distanceToRim=min(abs(section)-.0185,max(dish,min(radial-.047,spokes)));
    float line=1.-smoothstep(-.0025,.0025,distanceToRim);
    float rim=section/.0185;
    float bevel=sqrt(max(0.,1.-rim*rim));
    vec3 rubber=vec3(.009,.012,.018)+vec3(.032,.042,.05)*(1.-bevel)+.016*bevel;
    if(section<-.0185){
      rubber=vec3(.072,.092,.107)*(.48+.73*smoothstep(.006,.018,abs(spoke.y)));
      if(abs(spoke.x-.081)<.009&&spoke.y>.007)rubber=vec3(.49,.069,.019);
      if(radial<.047){
        rubber=vec3(.035,.048,.067)*(.6+1.1*smoothstep(.029,.042,radial));
        rubber=mix(rubber,vec3(.25,.29,.34),1.-smoothstep(.001,.004,abs(radial-.034)));
      }
    }
    if(abs(section)<.019&&q.y>.09&&abs(q.x)<.011)rubber=vec3(.56,.095,.016);
    vec3 column=closestApproach(p,d,vec3(0.),rJoints[4]).xyz;
    scene=mix(scene,vec3(.025,.036,.051),1.-smoothstep(.017,.023,length(column)));
    for(int i=0;i<2;i++){
      vec3 k=p-rJoints[i+2];
      float seat=length(k-d*dot(k,d));
      scene=mix(scene,vec3(.052,.075,.058),1.-smoothstep(.096,.106,seat));
    }
    scene=mix(scene,rubber,line);
    float side=q.x<0.?-1.:1.;
    vec3 scale=vec3(.049,.058,.066);
    vec3 e=(p-vec3(side*.167,.0,.023))/scale;
    vec3 v=normalize(d/scale);
    vec3 closest=e-v*dot(e,v);
    float r2=dot(closest,closest);
    vec3 n=closest-v*sqrt(max(.0,1.-r2));
    vec3 lightDir=vec3(-.53,.81,.25);
    float diffuse=.067+.43*max(.0,dot(n,lightDir));
    float seams=smoothstep(.28,.49,abs(fract(2.*n.y+.12*side*n.x)-.5));
    vec3 cloth=vec3(.77,.79,.82)*diffuse*(1.-.43*seams);
    scene=mix(scene,cloth,1.-smoothstep(.91,1.08,r2));
    vec4 thumb=closestApproach(p,d,vec3(.164*side,.024,.056),vec3(.12*side,.048,.023));
    vec3 tip=thumb.xyz/(.025-.006*thumb.w);
    float thumbR=dot(tip,tip);
    vec3 tipN=tip-d*sqrt(max(0.,1.-thumbR));
    vec3 facing=mix(vec3(.76,.77,.78),vec3(.32,.35,.36),smoothstep(.83,.92,thumb.w));
    vec3 thumbShade=facing*(.077+.4*max(0.,dot(tipN,lightDir)));
    scene=mix(scene,thumbShade,1.-smoothstep(.82,1.17,thumbR));
    for(int i=0;i<2;i++){
      vec3 wrist=vec3(i==0?-.169:.169,0.,.057);
      vec4 upper=closestApproach(p,d,rJoints[i],rJoints[i+5]);
      float fabricLight=.19+.072*sin(upper.w*22.+5.*upper.y);
      float shoulder=1.-smoothstep(.078,.087,length(upper.xyz));
      scene=mix(scene,vec3(.68,.69,.73)*fabricLight,shoulder);
      // Leave room for the rounded end of the sleeve proxy. Extending
      // that hemisphere to the wrist itself would cover the knuckles.
      vec4 arm=closestApproach(p,d,mix(wrist,rJoints[i],.103),rJoints[i]);
      float along=arm.w;
      float width=.041+.027*smoothstep(0.,.09,along)+.009*smoothstep(.18,.27,along)+.003*sin(along*34.);
      vec3 hit=arm.xyz/width;
      float radius=dot(hit,hit);
      vec3 n=hit-d*sqrt(max(.0,1.-radius));
      float diffuse=.078+.33*max(.0,dot(n,lightDir));
      float rib=along*37.+n.y*1.74+.89*sin(along*17.-n.x*2.);
      vec3 fabric=vec3(.71,.74,.77)*diffuse*(.91+.14*sin(rib)+.05*sin(1.72*rib));
      if(along<.178){
        fabric=vec3(.057,.071,.093)*(.36+2.2*diffuse);
        vec3 trim=i==0?vec3(.34,.21,.1):vec3(.3,.054,.016);
        fabric=mix(fabric,trim,1.-smoothstep(.012,.029,abs(along-.117)));
        float edge=min(abs(along-.058)-.019,abs(along-.019)-.012);
        fabric=mix(fabric,vec3(.36,.43,.52)*(.13+1.97*diffuse),1.-smoothstep(-.009,.009,edge));
      }
      scene=mix(scene,fabric,1.-smoothstep(.91,1.08,radius));
    }
    return scene;
  }
`;
export function finishLibrary(T,U) {
  const size=256, pixels=new Uint8Array(size*size*4);
  let seed=21523426;
  const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
  for(let y=0;y<size;y++)for(let x=0;x<size;x++) {
    const i=(y*size+x)*4;
    pixels[i]=rnd()*256; pixels[i+1]=rnd()*256;
    // Alternate an over-under thread every four samples. The irregular
    // twill is entirely local and so follows a folding or rotating limb.
    const warp=Math.cos((x+.5)*1.5707963),weft=Math.cos((y+.5)*1.5707963);
    const crossing=((x>>2)+2*(y>>2))%4;
    const yarn=crossing<2?warp:weft, under=crossing<2?weft:warp;
    pixels[i+2]=122+86*yarn+27*under+31*(rnd()-.5);
    pixels[i+3]=rnd()*256;
  }
  const surface=new T.DataTexture(pixels,size,size),labels=labelAtlas(T),tyreDie=sidewall(T);
  surface.wrapS=surface.wrapT=T.RepeatWrapping;surface.generateMipmaps=true;
  surface.minFilter=T.LinearMipmapLinearFilter;surface.magFilter=T.LinearFilter;surface.needsUpdate=true;
  const exposures=Array.from({length:12},()=>new T.Vector4(0,0,0,0));
  function material(id,jets) {
    const jersey=new T.Color(paints[id]);
    const eye=new T.Vector4();
    const across=new T.Vector4();
    if(!id&&U.envMap)U.envMap.capture=i=>{
      exposures[2*i].copy(across);
      const n=U.normalUp.value;
      exposures[2*i+1].set(n.x,n.y,n.z,eye.w);
    };
    const toControl=new T.Matrix4();
    const points=Array.from({length:7},()=>new T.Vector3());
    const gauges=new T.Vector4(segments[6-id],0,0,0);
    const m=new T.MeshStandardMaterial({vertexColors:true,metalness:1,roughness:1});
    m.name='Pressure suit and chassis';
    m.customProgramCacheKey=()=> 'raceCoating2';
    m.onBeforeCompile=shader=>{
      shader.uniforms.rCube=U.envMap;
      shader.uniforms.rDawn=U.sunPower;
      shader.uniforms.rMoon=U.moonDir;
      shader.uniforms.rAcross={value:across};
      shader.uniforms.rStation=U.routeS;
      shader.uniforms.rExposures={value:exposures};
      shader.uniforms.rHalf=U.roadHalf;
      shader.uniforms.rProbe={value:eye};
      shader.uniforms.rDeckNormal=U.normalUp;
      shader.uniforms.rControl={value:toControl};
      shader.uniforms.rJoints={value:points};
      shader.uniforms.rCoat={value:jersey};
      shader.uniforms.rGauge={value:gauges};
      shader.uniforms.rSurface={value:surface};
      shader.uniforms.rLabels={value:labels};
      shader.uniforms.rDie={value:tyreDie};
      Object.assign(shader.uniforms,jets);
      const vars='varying vec4 rFinish; varying vec2 rUV; varying vec3 rLocal; varying float rAO; varying vec3 rWorld;\n';
      shader.vertexShader='attribute float rOcclusion; attribute vec4 finish; '+vars+shader.vertexShader
        .replace('#include <begin_vertex>',`#include <begin_vertex>
        rWorld=(modelMatrix*vec4(transformed,1.)).xyz;
        rFinish=finish; rUV=uv; rLocal=position; rAO=rOcclusion;`);
      shader.fragmentShader=vars+emitterShader+nearField+`
        #define LO_AO ((finishId==6||finishId==7)?.02:rAO*rAO)
        uniform vec3 rCoat;
        uniform vec4 rProbe;
        uniform vec3 rDeckNormal;
        uniform float rDawn;
        uniform vec3 rMoon;
        uniform samplerCube rCube;
        uniform vec4 rGauge;
        uniform sampler2D rSurface;
        uniform sampler2D rLabels;
        uniform sampler2D rDie;
        ${rollingProbe}
        // Analytic integral of the atmosphere and the lunar return from
        // the white upper shell. Angular width follows the microfacet
        // lobe, brightest 20 degrees below the local orbital horizon.
        vec3 broadReflection(vec3 ray,float rough){
          float edge=(ray.y+.346)/(.086+.58*rough*rough);
          float limb=1./(1.+edge*edge);
          float earth=smoothstep(-.3,.46,-ray.y);
          float forward=max(.0,dot(ray,rMoon));
          float zenith=max(.0,dot(rDeckNormal,ray));
          vec3 horizon=mix(vec3(.128,.192,.30),vec3(.52,.321,.173),rDawn)*limb;
          vec3 shell=vec3(.035,.047,.073)*earth+vec3(.149,.174,.221)*zenith*(.42+.58*forward);
          return horizon+shell;
        }
      `+shader.fragmentShader
        .replace('#include <color_fragment>',`#include <color_fragment>
          int finishId=int(rFinish.z+.5);
          vec2 rP=finishId==2?rUV:rUV+rLocal.xy*.054;
          vec4 rGrain=texture2D(rSurface,rP*(finishId==1?7.3:4.0))-.5;
          vec4 rRub=texture2D(rSurface,rP*vec2(finishId==2?1.:.61,.61))-.5;
          vec4 rWear=texture2D(rSurface,(finishId==2?rLocal.zy:rP)*.093)-.5;
          float rScuff=0.;
          float rContact=0.,rPolish=0.,rScrape=0.;
          float rThread=0.;
          float rFold=0.;
          vec2 rRidged=vec2(0.),rStamp=vec2(0.);
          if(finishId==1){
            // The outside cover has a reinforcing thread every 9.8 mm.
            // The paired ridge and groove fade at the pixel footprint.
            vec2 stitchUV=vec2(rP.x+rP.y*.154,rP.y-rP.x*.154)*102.+.031*rWear.rg;
            vec2 f=max(vec2(.003),fwidth(stitchUV));
            vec2 seam=fract(stitchUV+.5)-.5;
            vec2 fade=1.-smoothstep(.073,.36,f);
            vec2 groove=(1.-smoothstep(vec2(.012),.068+.43*f,abs(seam)))*fade;
            vec2 roll=(1.-smoothstep(vec2(.016),.042+.38*f,abs(abs(seam)-.073)))*fade;
            rThread=max(groove.x,groove.y)-.44*max(roll.x,roll.y);
            rRidged=sign(seam)*roll;
            rScuff=smoothstep(.11,.44,.27*rGrain.g+.47*rRub.g+.67*rWear.g)*(.89-.65*rAO);
            if(rFinish.w>1.5){
              // The shoulder cover gathers into the graphite retaining
              // strap. Compression grows along the seam and tapers out
              // on each side. Offset the two arms at the cutting stage.
              float side=rFinish.w>2.5?1.:-1.;
              float x=side*rLocal.x,z=rLocal.z;
              float phase=22.*x+12.*z+side*.7;
              vec3 axis=vec3(-.028+.013*sin(phase)+.19*z,
                              -.003+.011*cos(phase+.48)-.13*x,
                               .049+.008*sin(24.*z+side)-.078*x);
              vec3 u=(rLocal.y-axis)/vec3(.0067,.0053,.0046);
              vec3 weight=vec3(.64+.29*cos(phase+.32),.71-.19*sin(37.*z),.60);
              weight*=1.-smoothstep(vec3(.57),vec3(3.55),fwidth(u));
              vec3 shadow=exp2(-u*u);
              vec3 lip=u+vec3(1.42,-1.72,1.20);
              vec3 crest=exp2(-.79*lip*lip);
              rFold=dot(weight,.52*crest-shadow)*.00355;
              diffuseColor.rgb*=1.+dot(weight,.094*crest-.34*shadow);
            }else if(rFinish.w>.5){
              float rDust=.25*rGrain.g+.37*rRub.g+.72*rWear.g+.17*sin(rP.x*51.);
              rScuff=max(rScuff,.68*smoothstep(-.13,.31,rDust));
              diffuseColor.rgb*=1.-vec3(.22,.27,.30)*rScuff;
            }
            diffuseColor.rgb*=.972+.42*rGrain.b+.128*rRub.g+.058*rWear.r-.143*rThread;
            diffuseColor.rgb*=1.-vec3(.35,.41,.48)*rScuff;
          }
          if(finishId==2){
            float tyreAngle=rUV.x*6.2831853;
            float shoulder=rFinish.w-abs(rLocal.x);
            float wear=shoulder+.0021*rWear.r+.0013*rRub.r;
            float rSlick=texture2D(rSurface,vec2(.128*cos(tyreAngle),rUV.y*2.37+.0019*sin(tyreAngle*7.))).g-.5;
            float rScars=texture2D(rSurface,vec2(.057*sin(tyreAngle),rUV.y*.84+.009*cos(tyreAngle))).r-.5;
            float core=smoothstep(.013,.038,wear);
            rContact=smoothstep(.001,.009,wear);
            // Shoulder rubber carries lateral scrub. The strip beyond it
            // is buffed against the deck, with fine circumferential cuts.
            rPolish=rContact*(1.-core);
            float track=wear-.032;
            float fw=max(.0005,fwidth(track));
            rScrape=(1.-smoothstep(.0006,fw+.0014,abs(track)))*min(1.,.00286/fw);
            float shear=texture2D(rSurface,vec2(3.*rUV.x-rUV.y*.77,rUV.y*.81+.072*cos(tyreAngle))).a-.5;
            rScuff=smoothstep(-.02,.32,rSlick*.73+rScars*.37+rWear.a*.32+.45*shear);
            diffuseColor.rgb*=.73+.46*rGrain.r+.17*rSlick+.24*rRub.a+
               (.35+.48*rContact)*rScuff+.33*rPolish+.42*rScrape+.16*core;
            // 26 mm between the sidewall beads. The tooling is on the
            // tyre itself, so the code moves at the physical axle speed.
            float radius=length(rLocal.yz);
            vec2 dieUV=vec2(-sign(rLocal.x)*rUV.x,(radius-(rFinish.w<.10?.096:.1095))*32.+.5);
            vec2 du=dFdx(dieUV),dv=dFdy(dieUV);
            float dieWeight=1.-smoothstep(.066,.235,abs(du.y)+abs(dv.y));
            if(shoulder<.001&&rFinish.w>.001&&abs(dieUV.y-.5)<.5&&dieWeight>0.){
              vec3 stamp=textureGrad(rDie,dieUV,du,dv).rgb*dieWeight;
              float relief=stamp.r-.81*stamp.b;
              vec2 h=vec2(1.,-.81)*dieWeight;
              vec2 slope=vec2(dot(textureGrad(rDie,dieUV+vec2(.001,0.),du,dv).rb,h),
                dot(textureGrad(rDie,dieUV+vec2(0.,.015625),du,dv).rb,h))-relief;
              slope*=vec2(1024.,64.)*.00042;
              rStamp=vec2(dot(du,slope),dot(dv,slope));
              diffuseColor.rgb*=1.+.88*relief;
              diffuseColor.rgb+=vec3(.34,.158,.071)*stamp.g;
              rPolish+=.44*stamp.r;
            }
          }
          if(finishId==3){
            diffuseColor.rgb*=rCoat*(1.25+.066*rWear.g);
            if(rFinish.w>.5){
              // The shoulder band is woven rather than painted. Two
              // recessed stitch rows surround its raised crew patch.
              float edge=abs(rLocal.y-.095);
              float footprint=fwidth(rLocal.y);
              float stitch=1.-smoothstep(.0007,.0017+footprint,abs(edge-.022));
              float pile=1.-smoothstep(.0,.004+footprint,abs(edge-.027));
              float seam=stitch*.44-pile*.28;
              float fade=1.-smoothstep(.002,.012,footprint);
              diffuseColor.rgb*=1.-fade*seam+.49*rGrain.b+.142*rRub.g;
              rScuff=fade*(.29*stitch-.49*pile);
            }
          }
          if(finishId==0&&rFinish.y>.36){
            rScuff=smoothstep(.24,.48,rRub.g+.26*rWear.r);
            float brush=texture2D(rSurface,rP*vec2(.13,5.2)).r-.5;
            diffuseColor.rgb*=1.+.21*rRub.r+.123*rWear.a-.24*rScuff+.19*brush;
            rScuff+=brush*.39;
          }
          if(finishId==9){
            float ri=floor(.5+rFinish.w);
            vec2 cell=vec2(mod(ri,4.),1.-floor(ri*.25));
            vec2 rLabelUV=(cell+.015+rUV*.97)*vec2(.25,.50);
            diffuseColor.rgb*=texture2D(rLabels,rLabelUV).rgb;
          }
        `)
        .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
          roughnessFactor*=clamp(rFinish.x+.058*rRub.a+.08*rGrain.g+.13*rScuff,.07,1.);
          if(finishId==2)roughnessFactor=clamp(roughnessFactor-.066*rContact-.094*rPolish+.085*rScrape,.36,.75);
          if(finishId==4)roughnessFactor=.112+.011*rRub.r+.021*rGrain.a;
        `)
        .replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
          metalnessFactor*=rFinish.y;
        `)
        .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
          if(finishId==1){
            vec2 rDx=dFdx(rP),rDy=dFdy(rP);
            vec3 px=cross(normal,dFdx(-vViewPosition)),py=cross(dFdy(-vViewPosition),normal);
            vec3 T=py*rDx.x+px*rDy.x,B=py*rDx.y+px*rDy.y;
            float s=inversesqrt(max(1.e-25,max(dot(T,T),dot(B,B))));
            vec2 slope=.149*rGrain.rg+.087*rRub.rg-.128*rRidged;
            if(rFinish.w>1.5){
              float det=dot(dFdx(-vViewPosition),py);
              vec3 grad=(py*dFdx(rFold)+px*dFdy(rFold))*sign(det)/max(abs(det),1.e-13);
              normal=normalize(normal-grad*min(1.,.43/max(length(grad),.001)));
            }
            normal=normalize(normal+(T*slope.x+B*slope.y)*s);
          }else{
            if(finishId==2){
              vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
              vec3 tx=cross(dy,normal),ty=cross(normal,dx);
              float area=dot(dx,tx);
              vec3 grad=(tx*rStamp.x+ty*rStamp.y)*sign(area)/max(abs(area),1.e-13);
              normal=normalize(normal-grad*min(1.,.48/max(.001,length(grad))));
            }
            float relief=finishId==2?.163:finishId==4?.0038:.035;
            normal=normalize(normal+relief*(rGrain.rgb*.53+rRub.rgb*.47));
          }
        `)
        .replace('#include <aomap_fragment>',`#include <aomap_fragment>
          reflectedLight.indirectDiffuse*=rAO*rAO;
          reflectedLight.indirectSpecular*=rAO;
          if(finishId==1||finishId==3&&rFinish.w>.5){
            // Fibre tips become visible under oblique viewing. Direct
            // light already has the key shadow. Keep the return small
            // and let the occlusion and actual Earth direction drive it.
            float grazing=1.-clamp(dot(normal,normalize(vViewPosition)),.0,1.);
            vec3 n=inverseTransformDirection(normal,viewMatrix);
            float wideEarth=.5-.5*n.y;
            float gather=.58+.42*max(0.,dot(n,rDeckNormal));
            vec3 white=vec3(.82,.91,1.0);
            vec3 fill=white*(.019+.034*wideEarth);
            float sheen=grazing*grazing*(.183+.138*wideEarth);
            reflectedLight.indirectDiffuse+=diffuseColor.rgb*rAO*gather*(fill+white*sheen);
          }
          if(finishId==2){
            float grazing=1.-max(.0,dot(normal,normalize(vViewPosition)));
            reflectedLight.indirectDiffuse*=1.74+2.14*grazing;
            // The black tread reflects an extended source. Integrate
            // the orbital limb over the rubber lobe instead of sampling
            // bright stars at a single direction on a spinning wheel.
            vec3 rRay=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
            float fresnel=.042+.21*grazing*grazing*grazing;
            reflectedLight.indirectSpecular+=rAO*broadReflection(rRay,roughnessFactor)*fresnel*(1.31+.75*rPolish+.67*rScrape);
          }
          reflectedLight.directDiffuse*=.71+.29*rAO;
          reflectedLight.directSpecular*=.6+.4*rAO;
        `)
        .replace('#include <opaque_fragment>',`if(finishId==6||finishId==7){
            outgoingLight=vec3(.008,.008,.008)+totalEmissiveRadiance;
          }
          #include <opaque_fragment>`)
        .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
          if(finishId==4||metalnessFactor>.36||finishId==3){
            vec3 rRay=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
            float rF=pow(1.-clamp(dot(normal,normalize(vViewPosition)),.0,1.),4.);
            vec3 probeRay=rRay;
            vec3 rSky;
            if(finishId==4&&rProbe.w>.0){
              // The capture is near the neck. Reproject nearby road rays
              // from the actual visor surface onto the local tangent plane.
              // Use rotation alone at the distant turns.
              vec3 offset=rWorld-rProbe.xyz;
              float down=-dot(rDeckNormal,rRay);
              float dist=(rProbe.w+dot(offset,rDeckNormal))/max(.01,down);
              float prox=1.-smoothstep(3.2,7.5,dist);
              probeRay=rRay+offset*(prox/max(.25,dist));
              vec4 turn=textureCube(rCube,compensateTurn(probeRay));
              vec4 fixedSky=textureCube(rCube,probeRay);
              // Probe alpha stores road range. The inertial sky stays
              // fixed unless the turn has moved out of the original ray.
              rSky=min(turn.a,fixedSky.a)>.965?fixedSky.rgb:turn.rgb;
            }else rSky=textureCube(rCube,probeRay).rgb;
            if(finishId==4){
              // Gold under a neutral clear outer shield. At a grazing
              // angle the shield reflects more of the blue and violet.
              vec3 rGold=mix(vec3(1.,.749,.323),vec3(1.,.946,.807),sqrt(rF));
              rSky=steeringReflection(rWorld,rRay,rSky);
              // The thin gold film reflects the limb even on a dark
              // ground track. Preserve the brighter, neutral clear coat.
              vec3 broad=broadReflection(rRay,.73);
              float field=dot(broad,vec3(.234,.61,.156));
              vec3 film=vec3(1.,.562,.082)*(.026+.24*field);
              totalEmissiveRadiance+=rGold*rSky*(2.13+.38*rF)+film/(1.+rSky*4.);
            }else{
              vec3 rSpec=mix(vec3(.075),diffuseColor.rgb,metalnessFactor);
              vec3 rBroad=broadReflection(rRay,roughnessFactor);
              vec3 area=rBroad*mix(rSpec,vec3(.62),rF)*(.59+.34*roughnessFactor);
              vec3 mirror=rSky*mix(rSpec,vec3(.83),rF)*(1.-roughnessFactor)*.61;
              totalEmissiveRadiance+=rAO*(area+mirror);
            }
          }
          if(finishId==5) totalEmissiveRadiance+=diffuseColor.rgb*rFinish.w;
          if(finishId==6||finishId==7){
            float activeLamp;
            if(finishId==6)activeLamp=clamp(6.*rGauge.y-rFinish.w+1.,0.,1.);
            else activeLamp=mod(floor(rGauge.x/rFinish.w),2.);
            totalEmissiveRadiance+=activeLamp*diffuseColor.rgb*(finishId==7?3.85:2.98);
            diffuseColor.rgb*=.034;
          }
          if(finishId==8){
            int rSlot=int(rFinish.w+.5)%5;
            float rThrottle=rFire[rSlot];
            float rRadius=rUV.x/(rSlot==0?1.29:1.03);
            float streak=.91+.09*sin(rWave*1.08+rRadius*767.);
            if(rFinish.w>4.5){
              float throat=1.-smoothstep(.014,.047,rRadius);
              float lip=1.-smoothstep(.0002,.0025,abs(rRadius-.044));
              float arc=.5+.5*cos(1086.*rRadius-rWave);
              float ribs=0.;
              if(rSlot==0&&rRadius>.003){
                vec2 radial=rLocal.xy-vec2(.35)-vec2(-.083,.024)*(rLocal.z-.673);
                ribs=pow(abs(cos(7.*atan(radial.y,radial.x))),12.);
              }
              totalEmissiveRadiance+=(vec3(.11,.45,1.23)*(.026+.31*throat+.049*arc+.066*lip+.161*ribs)
                +vec3(.24,.36,.51)*throat*throat)*rThrottle*streak;
            }else{
              float inner=1.-smoothstep(.001,.016,rRadius);
              totalEmissiveRadiance+=rThrottle*streak*(vec3(.04,.17,.49)+vec3(.18,.44,.51)*inner);
              diffuseColor.rgb*=.016;
            }
          }
          if(finishId!=6&&finishId!=7)
            totalEmissiveRadiance+=jetLight(rWorld,inverseTransformDirection(normal,viewMatrix),diffuseColor.rgb,roughnessFactor,metalnessFactor,rAO);
        `);
    };
    const centre=new T.Vector3();
    return {m,jersey,gauges,toControl,points,exposures,update(car){
      gauges.set(segments[car.place]??6,car.charge||0,car.boost||0,car.jet||0);
      if(!id&&U.centre&&U.normalUp&&U.across&&!car.tumble&&!car.air){
        const h=1.04+(car.h||0);
        const side=U.across.value;
        across.set(side.x,side.y,side.z,car.t);
        centre.copy(U.centre.value).addScaledVector(U.across.value,car.t).addScaledVector(U.normalUp.value,h);
        eye.set(centre.x,centre.y,centre.z,h);
      }else eye.w=0;
    }};
  }
  return {material,surface};
}

