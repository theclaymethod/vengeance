// A continuous pressure sleeve bends over a finite radius. The IK elbow is
// the intersection of the centreline tangents. Circular sections preserve
// thickness through the inside of the crook and keep the outer seam closed.
import {arm} from './racerSuit.js';
const {acos,sin,cos,max,min,round}=Math;
export const sections=10;
const span=.131;
export function vertexJoint(y,armIndex){
  const row=max(0,min(1,(y-arm+span)/(2*span)));
  return 256*armIndex*(sections+1)+round(256*sections*row);
}
export function elbowRig(T,sleeves){
  const matrices=Array.from({length:2*(sections+1)},()=>new T.Matrix4());
  const v=()=>new T.Vector3();
  const a=v(),b=v(),n=v(),x=v(),y=v(),z=v(),origin=v();
  function align(){
    for(let side=0;side<2;side++){
      const {sh,wr,joint}=sleeves[side];
      a.subVectors(joint,sh).normalize();b.subVectors(wr,joint).normalize();
      const cosine=min(1,max(-1,a.dot(b)));
      const angle=acos(cosine),sn=sin(angle);
      n.copy(b).addScaledVector(a,-cosine).normalize();
      const radius=span*(1+cosine)/max(sn,1e-6);
      for(let row=0;row<=sections;row++){
        const u=row/sections,t=u*angle,c=cos(t),s=sin(t);
        y.copy(a).multiplyScalar(c).addScaledVector(n,s);
        x.set(1,0,0).addScaledVector(y,-y.x).normalize();
        z.crossVectors(x,y);
        origin.copy(joint).addScaledVector(a,-span);
        if(angle<1e-5)origin.addScaledVector(a,u*span*2);
        else origin.addScaledVector(a,s*radius).addScaledVector(n,(1-c)*radius);
        origin.addScaledVector(y,-(arm-span+2*span*u));
        matrices[side*(sections+1)+row].makeBasis(x,y,z).setPosition(origin);
      }
    }
  }
  return {matrices,align};
}
