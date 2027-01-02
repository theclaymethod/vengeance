// Assembly dock. Structural coordinates are lateral metres, height, station.
import {smooth} from './core.js'
import {SWITCHES} from './timing.js'
import {rigging} from './structures.js'
import {optics} from './stationOptics.js'
import {bakeMoon} from './stationShade.js'
import {machinery} from './stationDeck.js'
export async function build({T,K,U,R}){
  const V=(...a)=>new T.Vector3(...a)
  const colour=x=>new T.Color(x)
  const alloy=colour(0x8b959f),bright=colour(0xc4c6c2),brushed=colour(0x626d77)
  const carbon=colour(0x272a31),copper=colour(0xb86e37),brass=colour(0xc38940)
  const foil=colour(0xfbba59),ivory=colour(0xe8e4d7),coal=colour(0x151621)
  const orange=colour(0xff9e36),ice=colour(0xcfeaff),warm=colour(0xffedd6),red=colour(0xf33629)
  const {beam,tube,block,finish,random}=rigging(T)
  const {shader,beacons}=optics(T,U)
  const p={}
  function at(x,y,s){
    K.at(s,x,p)
    return V(p.x+p.ux*y,p.y+p.uy*y,p.z+p.uz*y)
  }
  function box(x,y,s,w,h,d,tint=alloy,type=0,value=0,angle=0){
    K.at(s,x,p)
    const X=V(p.rx,p.ry,p.rz),Y=V(p.ux,p.uy,p.uz),Z=V(-p.fx,-p.fy,-p.fz)
    if(angle){X.applyAxisAngle(Z,angle);Y.applyAxisAngle(Z,angle)}
    block(at(x,y,s),X.multiplyScalar(w),Y.multiplyScalar(h),Z.multiplyScalar(d),tint,type,value)
  }
  function pipe(a,b,d,tint=alloy,type=0,shape){tube(at(...a),at(...b),d,tint,type,1,shape)}
  function socket(x,y,s,d,l=.095,tint=carbon){
    pipe([x,y,s-l/2],[x,y,s+l/2],d,tint,0,d<.1?'hardware':d<.53?'rod':'hub')
  }
  function cable(points,d,tint){
    for(let i=1;i<points.length;i++)pipe(points[i-1],points[i],d,tint,8)
  }
  function connector(x,y,s,diameter){
    socket(x,y,s,diameter*1.5,.47,brushed)
    socket(x,y,s-.204,diameter*1.7,.057,bright)
    socket(x,y,s+.204,diameter*1.7,.057,bright)
    socket(x,y,s,diameter*1.55,.16,carbon)
  }
  // Three adjacent banks. Each has two LED dishes and two aluminium shades.
  const launchGate=16.58
  const lenses=[]
  function signals(s){
    box(0,4.34,s+.116,3.85,1.73,.43,brushed)
    box(0,4.34,s-.11,3.73,1.60,.114,coal)
    for(let i=0;i<3;i++){
      const x=(i-1)*1.18
      for(let j=-1;j<=1;j+=2){
        const y=4.34+j*.37
        box(x,y,s-.19,.988,.702,.12,carbon)
        socket(x,y,s-.259,.679,.082,brushed)
        socket(x,y,s-.32,.651,.095,coal)
        pipe([x,y,s-.359],[x,y,s-.413],.595,red,5+i,'hub')
        const lens=at(x,y,s-.487)
        lenses.push([i,lens,lens.clone().sub(at(x,y,s)).normalize()])
        box(x,y+.323,s-.44,.797,.046,.41,brushed)
        for(const side of [-1,1]){
          box(x+side*.39,y+.187,s-.35,.052,.265,.237,coal)
          socket(x+side*.441,y-.25,s-.26,.047,.052,bright)
        }
      }
    }
    for(const sign of [-1,1]){
      box(sign*1.95,4.34,s-.015,.11,1.72,.41,alloy)
      box(sign*2.06,4.34,s,.105,1.48,.27,orange,9)
      box(sign*3.4,4.69,s,2.64,.15,.31,brushed)
      pipe([sign*1.96,4.22,s],[sign*10.9,5.93,s],.127,bright)
      pipe([sign*1.96,5.04,s],[sign*10.9,6.21,s],.165,bright)
      pipe([sign*1.8,4.73,s+.17],[sign*10.88,6.51,s+2.25],.15,alloy)
      for(let j=0;j<7;j++){
        const a=2.08+j*1.25,b=a+1.25
        const lower=x=>4.22+(x-1.96)*.1913
        const high=x=>5.04+(x-1.96)*.1309
        pipe([sign*a,j%2?lower(a):high(a),s],[sign*b,j%2?high(b):lower(b),s],.076,alloy)
      }
      cable([[sign*1.9,4.83,s+.31],[sign*4,4.92,s+.35],[sign*7.9,5.64,s+.25],[sign*10.86,6.11,s+.06]],.066,carbon)
    }
    box(0,5.195,s-.017,3.94,.083,.44,ivory,1)
    box(0,3.464,s-.017,3.94,.077,.44,brushed)
  }
  const lamps=[]
  // Pairs of [longitudinal throw, relative power], warm and cool.
  // Offset alternate banks so a rim remains on the suit as the driver
  // crosses the shadow of a post and passes under the next fixture.
  const beams=[
    [[10.5,.98],[10.5,.98]],
    [[-1.8,.91],[2.8,1.03]],
    [[-4.8,1.16],[-.95,1.05]],
    [[-1.18,1.05],[-3.25,1.05]],
    [[-1.85,.95],[-1.85,.95]],
    [[-5,.72],[-5,.72]]
  ]
  function flood(x,y,s,side,aim,radius=1){
    const pos=at(x,y,s)
    const direction=at(...aim).sub(pos).normalize()
    const X=at(x,y+1,s).sub(pos).cross(direction).normalize()
    const Y=direction.clone().cross(X)
    const tile=(t,w,h,d,tint,k=0)=>block(pos.clone().addScaledVector(direction,t),X.clone().multiplyScalar(w),Y.clone().multiplyScalar(h),direction.clone().multiplyScalar(d),tint,k)
    tile(-.16,1.57,.96,.39,carbon)
    tile(.065,1.42,.835,.101,alloy)
    tile(.14,1.25,.69,.065,side>0?ice:warm,4)
    // The bracket picks up the lamp behind the radiator fins. Route the
    // diagonal bracing below the housing, clear of the optical aperture.
    tile(-.54,1.09,.24,.23,brushed)
    const pivot=pos.clone().addScaledVector(direction,-.58)
    tube(at(side*10.85,6.41,s),pivot,.225,bright,0,1)
    tube(at(side*10.85,4.17,s),pivot,.157,alloy,0,1)
    tube(pivot.clone().addScaledVector(X,-.65),pivot.clone().addScaledVector(X,.65),.32,carbon,0,1)
    for(let j=-2;j<=2;j++){
      const a=pos.clone().addScaledVector(Y,j*.17).addScaledVector(direction,-.42)
      block(a,X.clone().multiplyScalar(1.54),Y.clone().multiplyScalar(.06),direction.clone().multiplyScalar(.14),brushed)
    }
    lamps.push([s,pos,radius,direction])
  }
  function leg(sign,s,h,index){
    const a=sign*10.85,b=sign*12.22
    pipe([a,-.42,s],[a,h,s],.237,ivory,1)
    pipe([b,-.8,s],[b,h,s],.218,alloy)
    for(let j=0;j<4;j++){
      const y=-.19+j*(h*.25)
      pipe([j%2?a:b,y,s],[j%2?b:a,y+h*.25,s],.145,bright)
    }
    box(sign*11.55,-.38,s,2.4,.302,.62,brushed)
    box(sign*11.55,h,s,1.83,.23,.44,brushed)
    for(const y of [.37,2.15,h-.07]){
      connector(a,y,s,.293)
      box(a,y,s,.55,.59,.35,brushed)
      box(a,y,s-.24,.49,.48,.12,bright,1,2)
      for(const d of [-1,1]){
        socket(a+.13*d,y-.13,s-.31,.063,.106,carbon)
        socket(a+.13*d,y+.13,s-.31,.063,.106,carbon)
      }
    }
    if(index===2||index===3||index===10){
      box(a,1.21,s,.46,1.19,.38,index%2?alloy:carbon)
      box(a,1.21,s-.205,.32,.78,.059,orange,9)
    }else{
      socket(a,1.21,s,.58,.51,carbon)
      socket(a,1.21,s-.27,.446,.11,alloy)
      socket(a,1.21,s-.33,.325,.066,brushed)
      pipe([a,1.21,s-.34],[a,1.21,s-.421],.178,index%2?ice:orange,11)
    }
    if(index%2===0){
      const x=sign*8.87
      const [aim,gain]=beams[index/2][sign<0?0:1]
      flood(x,h-1.19,s,sign,[-sign*1.8,.5,s+aim],gain)
    }
  }
  // One gold photovoltaic wing is hinged off each stanchion. Alternate
  // gaps expose the dark planet and give the driver sight of the edge.
  const hinges=[]
  function wing(sign,a,b,index){
    const base=sign*(10.99+random()*.63)
    const L=b-a,f=index%3
    const lower=.31+random()*.54,top=5.05+random()*1.18
    const arm=sign*(1.56+random()*1.02)
    const near=at(base,lower,a),far=at(base,lower,b)
    const rail=far.clone().sub(near).normalize().multiplyScalar(sign)
    const shaft=at(base+arm,top,a).sub(near).projectOnPlane(rail).normalize()
    const face=rail.clone().cross(shaft).normalize()
    const step=(L-.98)/2
    for(let n=0;n<2;n++){
      const mid=a+.49+step*(.5+n)
      const c=at(base+.5*arm,(lower+top)*.5,mid)
      const width=step-.28,height=Math.hypot(arm,top-lower)-.2
      block(c,rail.clone().multiplyScalar(width),shaft.clone().multiplyScalar(height),
            face.clone().multiplyScalar(.092),f===1?copper:brass,3)
      for(const j of [-1,1]){
        const u=c.clone().addScaledVector(rail,width*j*.505)
        const v=c.clone().addScaledVector(shaft,height*j*.508)
        beam(u.clone().addScaledVector(shaft,-height*.51),u.clone().addScaledVector(shaft,height*.51),.14,.17,bright)
        beam(v.clone().addScaledVector(rail,-width*.51),v.clone().addScaledVector(rail,width*.51),.165,.14,alloy)
        const h=c.clone().addScaledVector(shaft,height*j/6).addScaledVector(face,-.068)
        block(h,rail.clone().multiplyScalar(width+.072),shaft.clone().multiplyScalar(.048),
          face.clone().multiplyScalar(.087),brushed)
      }
      connector(base,lower,mid,.21)
    }
    pipe([base,lower,a],[base,lower,b],.178,alloy)
    pipe([base+arm,top,a],[base+arm,top,b],.16,bright)
    // A paired hinge at the inboard rail and two fold-out struts support
    // the tilting outer rail. Stagger the pivots at a shared frame.
    for(const j of [1,-1]){
      const s=j>0?a:b,hub=s+j*.32
      pipe([sign*10.85,lower,s],[base,lower,hub],.206,brushed)
      socket(base,lower,hub,.316,.27,alloy)
      pipe([sign*12.22,6.5,s],[base+arm,top,hub],.149,alloy)
      socket(base+arm,top,hub,.284,.27,brushed)
    }
    box(base,lower+.2,(a+b)*.5,.34,.55,1.07,foil,2)
    const c=at(base+arm*.5,(lower+top)*.5,(a+b)*.5)
    hinges.push({c,rail,shaft,face,length:Math.hypot(arm,top-lower),base,lower,s:(a+b)*.5,insulated:index%3!==1})
  }
  const stops=[-12.8,-6.7,5.4,launchGate,25.6,34.8,43.4,51.2,58,64.2,70.4]
  for(let i=0;i<stops.length;i++){
    const s=stops[i]
    for(const side of [-1,1]){
      leg(side,s,6.51,i)
      if(!i)continue
      const a=stops[i-1]
      if((i+(side<0?1:0))%4!==1)wing(side,a,s,i)
      const x=side*10.88
      pipe([x,-.41,a],[x,-.41,s],.276,brushed)
      pipe([x,6.51,a],[x,6.51,s],.27,ivory,1)
      pipe([x,.24,a],[x,.24,s],.114,carbon,8)
      pipe([side*12.22,5.89,a],[side*12.22,5.89,s],.14,copper)
      pipe([side*12.22,-.61,a],[side*12.22,-.61,s],.41,foil,2)
      cable([[x,6.31,a],[x,5.88,.75*a+.25*s],[x,5.79,.5*(s+a)],[x,5.99,.25*a+.75*s],[x,6.31,s]],.068,carbon)
    }
    if(i===3){signals(s);continue}
    if(i%2===0){
      const roof=6.67
      pipe([-11,roof,s],[11,roof,s],.234,brushed)
      pipe([-11,roof+.94,s],[11,roof+.94,s],.232,brushed)
      for(let n=0;n<16;n++){
        const x=-10.96+n*1.37
        pipe([x,roof+(n%2)*.94,s],[x+1.37,roof+((n+1)%2)*.94,s],.116,alloy)
        if(n%4===0)connector(n?x:x+.69,roof,s,.24)
      }
      for(const side of [-1,1]){
        pipe([side*10.85,roof+.94,s],[side*10.85,roof-.24,s],.17,brushed)
        socket(side*10.85,roof+.94,s,.37,.32,carbon)
        socket(side*10.85,roof+.94,s-.167,.29,.05,alloy)
        pipe([side*10.84,2.12,s],[side*6.,roof,s],.211,bright)
        pipe([side*7.84,4.94,s],[side*6.67,roof,s],.156,brushed)
        if(i===10||i===0){
          box(side*6.8,roof+.54,s,1.49,1.08,.63,foil,2)
          box(side*6.34,roof+.54,s,.12,1.24,.7,brushed)
          box(side*7.29,roof+.54,s,.12,1.24,.7,brushed)
        }
      }
    }
  }
  // The split between the two panels carries the cell wiring in a
  // raceway. Keep the clamps normal to the deployed wing at every angle.
  for(const {c,rail,shaft,face,length,base,lower,s,insulated} of hinges){
    function pad(y,z,w,h,d,metal,kind=0){
      block(c.clone().addScaledVector(shaft,y*length).addScaledVector(face,-z),
        rail.clone().multiplyScalar(w),shaft.clone().multiplyScalar(h),
        face.clone().multiplyScalar(d),metal,kind)
    }
    pad(0,.061,.207,length,.166,brushed)
    pad(0,.152,.164,length-.19,.079,insulated?foil:coal,insulated?2:0)
    for(const f of [-.43,-.17,.17,.43]){
      pad(f,.097,.34,.089,.228,carbon)
      pad(f,.214,.215,.061,.042,bright)
    }
    for(const d of [-1,1]){
      box(base,lower+.2,s+d*.367,.368,.584,.097,brushed)
    }
  }
  for(const [s,pos,,D] of lamps){
    K.at(s,0,p)
    const X=V(p.ux,p.uy,p.uz).cross(D).normalize()
    const Y=D.clone().cross(X)
    function trim(x,y,z,w,h,d,tint){
      block(pos.clone().addScaledVector(X,x).addScaledVector(Y,y).addScaledVector(D,z),
        X.clone().multiplyScalar(w),Y.clone().multiplyScalar(h),D.clone().multiplyScalar(d),tint)
    }
    for(const end of [-1,1]){
      trim(0,.377*end,.121,1.377,.06,.096,coal)
      trim(.66*end,0,.121,.063,.71,.096,coal)
      trim(0,.431*end,.058,1.52,.034,.223,brushed)
      const lug=pos.clone().addScaledVector(X,end*.756)
      tube(lug.clone().addScaledVector(X,-.111),lug.clone().addScaledVector(X,.111),.204,bright,0,1,'hardware')
    }
    const side=Math.sign(pos.x),x=side*10.85
    // Compression fitting and the power lead underneath the pivot.
    // Both ends stay on the rear side of the radiator.
    socket(x,4.17,s,.421,.397,brushed)
    socket(x,4.17,s-.204,.336,.069,carbon)
    socket(x,4.17,s-.263,.139,.093,bright)
    const end=pos.clone().addScaledVector(D,-.59)
    const foot=at(x,4.17,s)
    const along=t=>foot.clone().lerp(end,t)
    tube(foot,along(.24),.231,brushed,0,1)
    tube(along(.19),along(.23),.241,brass,0,1)
    const lead=[foot,along(.1).addScaledVector(Y,-.21),along(.28).addScaledVector(Y,-.29),
      along(.79).addScaledVector(Y,-.24),end]
    for(let i=1;i<lead.length;i++)tube(lead[i-1],lead[i],.057,carbon,8,1)
    // Load enters the diagonal tie through a clevis at the post.
    const heel=t=>[side*(10.84-4.84*t),2.12+4.55*t,s]
    pipe(heel(.018),heel(.123),.308,brushed)
    pipe(heel(.11),heel(.137),.34,carbon)
    pipe(heel(.112),heel(.12),.346,brass)
    const [a,b]=heel(.073)
    socket(a,b,s,.287,.48,brushed)
    socket(a,b,s-.235,.171,.086,carbon)
    socket(a,b,s-.29,.083,.063,bright)
  }
  for(const side of [-1,1]){
    const s=launchGate
    for(const x of [2.32,4.5]){
      socket(x*side,4.69,s,.324,.46,alloy)
      socket(x*side,4.69,s-.242,.221,.071,carbon)
      socket(x*side,4.69,s-.288,.084,.057,bright)
    }
    box(side*3.26,4.69,s-.063,1.51,.223,.292,carbon)
    for(const x of [2.72,3.81])box(side*x,4.69,s-.084,.08,.247,.324,bright)
    cable([[2.33*side,4.68,s-.23],[2.71*side,4.38,s-.2],
      [3.68*side,4.48,s-.23],[4.5*side,4.69,s-.2]],.057,copper)
  }
  machinery({T,box,pipe,socket,cable,stops})
  shader.uniforms.redLens={value:lenses.map(row=>row[1])}
  shader.uniforms.redAxis={value:lenses[0][2]}
  const {root,proxy}=finish(shader)
  const shade=bakeMoon(T,R,U,at,root,shader)
  root.name='Orbital gantry'
  const emitters=U.stationEmitters.value
  const axes=Array.from({length:4},()=>V())
  function update(time,dt,st){
    const s=st.s
    root.visible=s<218
    proxy.visible=s<126
    const remaining=(st.mode==='pause'?st.pausedFrom:st.mode)==='grid'?st.countdown:0
    const red=remaining>0
    beacons.value.set(red&&remaining<=SWITCHES[0]?1:0,red&&remaining<=SWITCHES[1]?1:0,
      red&&remaining<=SWITCHES[2]?1:0)
    let j=0
    while(j+4<lamps.length&&s>lamps[j+2][0])j+=2
    const blend=smooth(lamps[j][0],lamps[j+2][0],s)
    for(let i=0;i<4;i++){
      const l=lamps[j+i]
      const light=l[2]*(i<2?1.-blend:blend)*(1.-smooth(77,92,s))
      emitters[i].set(l[1].x,l[1].y,l[1].z,light)
      axes[i].copy(l[3])
    }
  }
  return {root,cubeRoot:proxy,update,beacons,lamps,signals:lenses,shade,axes,lightSpace:shader.uniforms.trussLight}
}
