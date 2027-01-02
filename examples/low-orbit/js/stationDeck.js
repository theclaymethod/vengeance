// Mission hardware occupies alternating bays. Attach every assembly to
// the gantry, leaving the central flight corridor open above the signals.
export function machinery({T,box,pipe,socket,cable,stops}){
  const tint=x=>new T.Color(x)
  const white=tint(0xe0e2de),grey=tint(0xa9aeb3),rail=tint(0x525962),rubber=tint(0x181a20)
  const heat=tint(0xbc7641),tan=tint(0xe8a34a),yellow=tint(0xffc255),red=tint(0xea5537)
  const seal=tint(0x2c3138),blue=tint(0x527498)
  const bright=tint(0xf8ebc4)
  // Swivel with radially spaced bolts and a keyed service cover.
  function bearing(x,y,s,d){
    socket(x,y,s,d,.59,grey)
    socket(x,y,s-.31,d*1.13,.081,rubber)
    socket(x,y,s-.40,d*.987,.138,white)
    socket(x,y,s-.48,d*.75,.089,rail)
    socket(x,y,s-.54,d*.49,.063,seal)
    socket(x,y,s-.57,d*.235,.083,grey)
    for(let i=0;i<6;i++){
      const a=i*1.047
      pipe([x+d*.416*Math.cos(a),y+d*.416*Math.sin(a),s-.516],
           [x+d*.416*Math.cos(a),y+d*.416*Math.sin(a),s-.443],d*.077,rubber,0,'hardware')
    }
  }
  // Folded inspection arm. Load paths, braided lines to the camera block,
  // a linear drive parallel to the outer spar and stops at both pivots.
  function arm(side,s,raised){
    const x=side*10.79,u=side*7.16,w=side*(raised?4.98:8.8)
    const deck=raised?6.12:5.24,tip=raised?5.4:3.43
    box(x,4.3,s,.78,1.83,.92,rail)
    box(x,4.3,s-.526,.53,1.42,.14,tan,9)
    pipe([x,4.58,s],[u,deck,s],.46,white,1)
    pipe([x-.44*side,4.86,s],[x-.84*side,4.91,s],.50,seal)
    pipe([x,5.23,s+.32],[u,deck+.27,s+.32],.146,rubber,8)
    pipe([u,deck,s-.43],[w,tip,s-.43],.34,grey,1)
    pipe([u*.6+w*.4+.22*side,deck*.6+tip*.4+.36,s-.47],[w+.22*side,tip+.36,s-.47],.118,seal)
    pipe([u+.22*side,deck+.36,s-.47],[(u+w)*.5+.22*side,(deck+tip)*.5+.36,s-.47],.20,heat)
    bearing(x,4.58,s,.876)
    bearing(u,deck,s-.34,.83)
    bearing(w,tip,s-.44,.62)
    for(let k=0;k<2;k++){
      cable([[x,4.44+k*.11,s-.29],[x-.65*side,4.07+k*.14,s-.35],
            [u+.8*side,deck-.5+k*.16,s-.35],[u,deck,s-.35-k*.11],
            [u-.18*side,deck-.41,s-.4-k*.11],[w,tip,s-.31-k*.11]],.073,k?rubber:red)
    }
    box(w,tip-.42,s-.46,.85,.51,.65,white,1)
    box(w,tip-.66,s-.46,.65,.092,.57,rubber)
    socket(w,tip-.42,s-.818,.387,.13,rail)
    socket(w,tip-.42,s-.906,.298,.069,rubber)
    pipe([w,tip-.42,s-.93],[w,tip-.42,s-.985],.213,blue,12,'hub')
    for(let k=-1;k<=1;k+=2)box(w+k*.316,tip-.44,s-.792,.045,.18,.048,bright,10)
  }
  function cabinet(x,y,s,width=1.51,height=.89){
    box(x,y,s,width,height,.69,rail)
    box(x,y,s-.39,width*.956,height*.873,.119,white,1)
    box(x,y,s-.48,width*.6,height*.53,.093,rubber)
    for(let j=-2;j<=2;j++)box(x,y+j*height*.094,s-.55,width*.52,height*.036,.082,grey)
    for(let sign=-1;sign<2;sign+=2){
      box(x+sign*width*.393,y,s-.478,.097,height*.58,.077,rail)
      box(x+sign*width*.398,y,s-.54,.044,height*.25,.092,sign>0?red:yellow)
    }
    box(x,y+height*.34,s-.461,width*.48,.04,.053,heat,9)
  }
  // Pressurised reservoir with two straps, return feed and an external
  // hot-side exchanger. Kept below the top chord to silhouette the forms.
  function pack(sign,s,w){
    const x=sign*6.28,half=w*.48,y=6.31
    pipe([x-half,y,s],[x+half,y,s],1.45,grey,1,'hub')
    pipe([x-half*.91,y,s],[x+half*.91,y,s],1.48,tan,2,'hub')
    box(x,y+.18,s+.65,w+.72,1.81,.38,rail)
    for(let d=-1;d<=1;d+=2){
      const end=x+d*half
      pipe([x+half*d*.68,y,s],[x+half*d*.79,y,s],1.54,seal,0,'hub')
      pipe([end,y,s],[end+.20*d,y,s],1.13,white,1,'hub')
      pipe([end+.18*d,y,s],[end+.39*d,y,s],.81,grey,0,'hub')
      pipe([end+.39*d,y,s],[end+.48*d,y,s],.37,rubber)
      cable([[end+.47*d,y,s],[end+.72*d,y,s],[end+.86*d,y+.36,s],[end+.86*d,7.57,s]],.102,heat)
      box(x+d*half*.72,6.82,s+.64,.24,2.24,.76,rubber)
      box(x+d*half*.72,7.81,s+.64,.38,.21,.89,white,1)
      box(x+d*half*.72,5.49,s,.132,.345,.189,rail)
      box(x+d*half*.72,5.366,s-.104,.126,.062,.044,grey)
    }
    for(let k=0;k<2;k++)pipe([x-half,5.4+k*.13,s],[x+half,5.4+k*.13,s],.098,k?heat:rubber,8)
    cabinet(x,y-.33,s-.59,w*.45,.77)
  }
  function bridge(i,side){
    const s=stops[i],a=stops[i-2]
    const height=i===6?5.75:6.35
    const x=side*4.43
    for(let j=0;j<2;j++){
      const t=x+side*j*1.27
      pipe([t,height,s],[t,height,a],.31,grey)
      pipe([t,height+.28,s],[t,height+.28,a],.098,yellow)
      pipe([t,height-.23,s],[t,height-.23,a],.103,seal,8)
      for(const r of [a,s]){
        pipe([t,7.66,r],[t,height,r],.166,white,1)
        box(t,height,r,.51,.53,.49,rubber)
      }
    }
    for(let j=1;j<5;j++){
      const m=a+(s-a)*j/5
      box(x+side*.635,height+.02,m,1.98,.32,.163,rail)
      if(j===1||j===4)continue
      const w=i===6?3.1:2.2
      box(x+side*.635,height-.19,m,w,.57,1.64,white,1)
      for(let k=-1;k<=1;k+=2){
        box(x+side*.635+k*w*.39,height-.37,m,.147,.47,1.83,rubber)
        box(x+side*.635+k*w*.39,height-.62,m,.313,.061,1.53,heat,9)
      }
      box(x+side*.635,height-.49,m,w*.55,.16,1.3,seal)
    }
    cable([[x,6.38,a],[x-.19,5.65,a+(s-a)*.23],[x-.23,5.34,a+(s-a)*.36],[x-.11,height-.11,a+(s-a)*.57],[x,6.38,s]],.076,red)
  }
  // Replaceable accumulator, held in two quick-release saddles. The
  // regulator goes at the upper end. The return line goes down the mast.
  function accumulator(side,index,half,cover){
    const x=side*11.04,mast=side*10.85,y=3.61,s=stops[index]+.97
    const sleeve=(a,b,d,tint,type=0)=>pipe([x,y+a,s],[x,y+b,s],d,tint,type,'hub')
    sleeve(-half,half,.73,white,1)
    sleeve(-half*.75,half*.75,.755,cover,cover===tan?2:1)
    for(const d of [-1,1]){
      const p=half*d
      sleeve(.68*p,.83*p,.793,seal)
      sleeve(.69*p,.74*p,.799,grey)
      sleeve(.98*p,1.084*p,.668,rail)
      sleeve(1.08*p,1.194*p,.526,white,1)
      sleeve(1.18*p,1.26*p,.315,grey)
      pipe([mast,y+.74*p,s-1.02],[x,y+.74*p,s-.28],.207,rail)
      const latch=x-.406*side
      box(latch,y+.74*p,s,.105,.22,.25,rail)
      box(latch-.063*side,y+.74*p,s,.04,.083,.19,yellow)
    }
    const valve=y+half*1.26
    const low=y-half*1.26
    box(x,valve+.082,s,.33,.18,.31,rail)
    socket(x,valve+.082,s-.195,.173,.133,seal)
    socket(x,valve+.082,s-.26,.091,.066,red)
    cable([[x,valve+.084,s],[x,valve+.34,s],[mast,valve+.49,s-.24],
      [mast,valve+.49,s-.65],[mast,valve+.23,s-.98]],.086,heat)
    cable([[x,low,s],[x,low-.22,s],[mast,low-.39,s-.317],[mast,2.15,s-.98]],.074,rubber)
    const handle=side*10.44
    cable([[x-.42*side,y-half*.74,s],[handle,y-half*.66,s],
      [handle,y+half*.66,s],[x-.42*side,y+half*.74,s]],.06,cover===tan?white:yellow)
  }
  arm(1,stops[5],true)
  arm(-1,stops[7],false)
  pack(1,stops[4],3.47)
  pack(-1,stops[8],2.46)
  bridge(6,-1)
  bridge(8,1)
  for(const [i,x] of [[2,-7.4],[4,-4.61],[6,-8],[6,4.54],[8,9.24],[10,-5.42]]){
    cabinet(x,6.95,stops[i],1.57,1.17)
    cable([[x+.36,6.99,stops[i]+.27],[x+1.11,6.12,stops[i]],[x+2.14,6.59,stops[i]]],.112,seal)
  }
  // Conduit runs lead between the actuators of the hinged panels.
  for(const side of [-1,1]){
    for(let i=2;i<=9;i++){
      const s=stops[i],end=stops[i+1]
      if(i%4===(side===1?3:1))continue
      const x=side*10.76
      const y=i%3===0?3.84:.57
      for(let j=0;j<3;j++){
        const d=y+j*.128
        pipe([x,d,s],[x,d,end],.11,[white,seal,j===2&&i%2===0?red:heat][j])
      }
      // Close the three conduits on the post with individual crimp
      // collars. End faces are visible in the back-angled helmet view.
      for(const [stop,t] of [[s,1],[end,-1]]){
        box(x,y+.128,stop+.106*t,.315,.464,.208,rail)
        box(x,y+.128,stop+.223*t,.29,.447,.037,rubber)
        for(let j=0;j<3;j++){
          const d=y+j*.128
          pipe([x,d,stop+.224*t],[x,d,stop+.38*t],.124,j===1?yellow:grey,0,'hardware')
        }
      }
      for(let j=1;j<=3;j++){
        const m=s+(end-s)*(j*.29)
        box(x,y+.122,m,.23,.49,.13,rubber)
        box(x-side*.109,y+.122,m,.054,.31,.115,grey)
      }
      if(i%3===0){
        // Keep the service door and louvres above the cable tray. The
        // cabinet is carried by a cantilever from the adjacent post.
        const m=s+1.42
        cabinet(x,4.92,m,1.01,1.34)
        box(x,4.216,s+.91,.45,.14,1.84,rail)
        box(x,4.146,m,.21,.185,.456,seal)
        pipe([x,5.36,s],[x,5.34,m-.29],.132,white,1)
        cable([[x,5.5,m],[x,5.79,m],[x,5.89,m-.29],
          [x,5.75,s+.28],[x,5.53,s]],.082,heat)
      }
    }
    // Gland and detachable lead on the unlit side of each alignment lamp.
    for(let i=0;i<10;i++){
      if(i===2||i===3)continue
      const s=stops[i],x=10.85*side
      socket(x,1.21,s+.265,.335,.087,rail)
      socket(x,1.21,s+.334,.227,.138,seal)
      cable([[x,1.21,s+.38],[x,1.21,s+.65],[x,1.05,s+.736],
        [x,1.02,s+.75],[x,.573,s+.34],[x,.43,s]],.071,i%2?heat:rubber)
    }
  }
  accumulator(1,3,.74,tan)
  accumulator(-1,5,.65,white)
  accumulator(-1,8,.84,tan)
}
