// Front rack, chain drive, ventilated discs and injection-moulded fairings.
// Coordinates in chassis space. The tread is an actual radial cross section.
import {sides,tau,color,S} from './racerMesh.js';
import {mainNozzle} from './racerJets.js';
const {sin,cos,PI}=Math;
const darkGold=color(0x917d62,.47,.72),magnesium=color(0x9b5135,.39,.6);
const barrel=color(0x696f77,.438,.62);
const P=PI/2;
const amber=(j)=>color(0xff8522,.36,.15,7,1<<j);
const charge=(j)=>color(0x6cd9ff,.28,.11,6,j);
const nozzle=(j)=>color(0x51e6ff,.25,.33,8,j);
const liner=(j)=>color(0x16191d,.72,.17,8,j+5);
export function kartGeometry(F) {
  const {shape,near,mid,q,v}=F;
  const rear=q(0,0,-P),flat=q(P,0,0);
  function wheel(front) {
    const G=shape(), {lathe,cyl,ring,box}=G, r=front?.139:.152,w=front?.0825:.1125;
    const cross=mid?[
      [-w+.01,.062],[-w,.071],[-w-.001,r-.039],[-w,r-.02],[-w+.003,r-.009],[-w+.010,r-.002],[-w+.020,r], [w-.020,r],[w-.010,r-.002],[w-.003,r-.009],[w,r-.02],[w+.001,r-.039],[w,.071],[w-.010,.062]
    ]:[[-w,.06],[-w,r-.015],[-w+.012,r],[w-.012,r],[w,r-.015],[w,.06]];
    lathe(color(0x232425,.55,.01,2,w),0,0,0,cross,52,rear);
    lathe(barrel,0,0,0,[[-w,.071],[-w+.012,.074],[w-.012,.074],[w,.071],[w,.067],[0,.066],[-w,.067],[-w,.071]],32,rear,
      p=>.27+.73*(p.y/w)**2);
    for(const s of sides){
      const x=w*s;
      if(mid) {
        ring(S.tyre,x,0,0,r-.029,.0015,38,5,rear);
        ring(S.tyre,x,0,0,r-.056,.0012,38,5,rear);
        ring(S.nickel,x,0,0,.070,.0034,36,6,rear);
        for(let j=0;j<5;j++){
          const a=j*tau/5;
          box(S.alloy,x*.39,.039*cos(a),.039*sin(a),.028,.063,.015,.002,q(a,0,0));
          if(near)cyl(S.heat,[x*.53,.024*cos(a),.024*sin(a)],[x*.62,.024*cos(a),.024*sin(a)],.004,6);
        }
        cyl(S.cast,[0,0,0],[x*.55,0,0],.03,18);
        cyl(S.heat,[x*.55,0,0],[x*.76,0,0],.016,6);
        cyl(S.shadow,[x*.76,0,0],[x*.78,0,0],.0095,10);
        if(near){
          // Witness marks in the sidewall and counterbalance tab.
          box(S.heat,s*(w+.001),front?.076:.084,.008,.001,.006,.009,0);
          box(S.alloy,s*(w+.001),-.069,0,.005,.005,.017,0);
        }
      }else cyl(S.cast,[0,0,0],[x*.9,0,0],.031,16);
    }
    if(!mid)for(let j=0;j<5;j++) {
      const a=j*tau/5;
      box(S.alloy,0,.042*cos(a),.042*sin(a),w*1.24,.063,.013,0,q(a,0,0));
    }
    const wheel=G.finish();
    // Tread is almost flat, with the last few millimetres rolling off
    // onto the shoulder. Area-weighted mesh normals otherwise flatten
    // the contact band at low tessellation and skew at the UV seam.
    const {position,normal}=wheel.attributes;
    const angles=mid?[136,99,92,80,61,31,5]:[113,79,6];
    const segments=F.slices(52);
    for(let row=0;row<cross.length;row++){
      const ang=angles[Math.min(row,cross.length-1-row)]*PI/180;
      const x=(cross[row][0]<0?-1:1)*sin(ang);
      const inverse=cos(ang)/cross[row][1];
      for(let i=0;i<=segments;i++){
        const j=row*(segments+1)+i;
        normal.setXYZ(j,x,position.getY(j)*inverse,position.getZ(j)*inverse);
      }
    }
    return wheel;
  }
  // Mount and hub centres are 250 mm apart at ride height. Y points
  // outward in the link's own space. Differential and brakes stay on
  // the sprung frame while each outboard joint follows its wheel.
  function linkage(front) {
    const G=shape(),{lathe,tube,cyl}=G;
    const p=(out=0,z=0)=>[0,out,z];
    if(front){
      for(const s of sides){
        tube(S.cast,[p(-.033,s*.112),p(.029,s*.102),p(.224,s*.011),p(.25)],.012,10);
        if(mid)cyl(S.alloy,p(.002,s*.106),p(.033,s*.100),.016,10,.0015);
      }
      if(mid){
        tube(S.alloy,[p(.0,.051),p(.176,.046),p(.233,.029),p(.25)],.0065,9);
        cyl(S.heat,p(.108,.047),p(.151,.046),.009,8);
        cyl(S.panel,p(.197),p(.241),.031,12,.003);
        cyl(S.alloy,p(.209),p(.215),.032,12);
      }
    }else{
      cyl(S.alloy,p(),p(.25),.018,14);
      if(mid){
        for(let s of sides){
          const start=s<0?.015:.193;
          const rad=s<0?.030:.023;
          const boot=[[start,rad]];
          for(let i=1;i<8;i++)boot.push([start+i*.006,rad+s*i*.00086+(i%2?.003:-.004)]);
          lathe(S.panel,0,0,0,boot,12);
          cyl(S.nickel,p(start-.003),p(start+.003),rad+.003,12);
          cyl(S.heat,p(start+.039),p(start+.046),rad+s*.006+.004,12);
        }
        cyl(S.cast,p(.076),p(.176),.020,14);
        cyl(S.orange,p(.089),p(.096),.0205,12,0);
      }
    }
    return G.finish();
  }
  function instruments(G){
    const {box,cyl}=G,angle=-.32,tilt=q(angle,0,0);
    const point=(x,y,d)=>[x,.305+cos(angle)*y-sin(angle)*d,.796+sin(angle)*y+cos(angle)*d];
    const panel=(m,x,y,d,w,h,b,r=.001)=>box(m,...point(x,y,d),w,h,b,r,tilt);
    panel(S.cast,0,0,0,.516,.174,.052,.014);
    panel(S.panel,0,.001,.017,.496,.162,.028,.008);
    panel(S.shadow,0,.001,.031,.477,.149,.006,.003);
    // Segment dimensions are physical. Angled reflector framing keeps the
    // display legible looking down at it from the chase camera.
    for(let j=0;j<7;j++){
      const x=[0,1,1,0,-1,-1,0][j],y=[2,1,-1,-2,-1,1,0][j];
      const lamp=amber(j);
      if(!mid)panel(lamp,x*.042,y*.030,.035,x?.019:.064,x?.041:.018,.003);
      else {
        // The tip of each 19 mm lens stops just shy of the intersection.
        // At speed the upright of a 1 still covers three pixels in 720p.
        const h=(x?.030:.042)-.00145;
        G.grid(1,3,(i,k)=>{
          const a=(i*2-1)*(k===0||k===3?.0008:.0095);
          const b=[-h,-h+.009,h-.009,h][k];
          G.vertex(...point(.042*x+(x?a:-b),.030*y+(x?b:a),.036),lamp);
        });
      }
    }
    for(const s of sides){
      for(let j=1;j<=3;j++){
        const x=s*(.044+j*.052),y=(2-j)*.006;
        panel(S.cast,x,y,.035,.04,.094,.005,.002);
        panel(charge(s===1?j+3:j),x,y,.039,.031,.080,.004,.002);
        if(near)for(const t of sides)panel(S.panel,x,y+.045*t,.038,.026,.004,.004);
      }
      if(mid)for(let t of sides){
        cyl(S.alloy,point(.242*s,.069*t,.026),point(.242*s,.069*t,.033),.004,6);
        if(near)cyl(S.panel,point(.242*s,.069*t,.033),point(.242*s,.069*t,.034),.0022,6,0);
      }
    }
  }
  function cowl(G){
    // Tapered crush shell. The leading edge curves away at the uprights.
    const shoulder=[
      [0,0,1],[.115,0,1],[.197,0,.98],[.23,.001,1],[.3,.001,1],
      [.356,.001,1],[.41,.003,.965],[.49,.016,.88],[.54,.044,.8],
      [.567,.071,.63],[.575,.083,.47],[.577,.084,.01]
    ];
    const rows=shoulder.slice(1).reverse().map(([x,z,r])=>[-x,z,r]).concat(shoulder);
    const edge=x=>Math.sign(x)*Math.pow(Math.abs(x),.48);
    G.grid(F.slices(26),rows.length-1,(i,j,u)=>{
      const [x,z,r]=rows[j],a=tau*u,h=-edge(sin(a));
      G.vertex(x,.173+.069*r*h,-.864+z+.077*edge(cos(a))*r+.007*h,S.trim,x,u*.46);
    },true);
    G.box(S.cast,0,.105,-.868,1.04,.031,.167,.009);
    for(const s of sides){
      G.bend(S.cast,[[s*.31,.108,-.931],[s*.456,.11,-.927],[s*.523,.115,-.889],[s*.562,.119,-.827],[s*.558,.122,-.764]],.018);
      if(mid){
        const l=G.cyl;
        l(S.panel,[s*.13,.179,-.923],[s*.13,.179,-.951],.019,20,.003);
        l(S.alloy,[s*.13,.179,-.948],[s*.13,.179,-.954],.011,6);
        for(let j=0;j<3;j++){
          G.box(S.cast,s*.454,.154+.02*j,-.932,.084,.01,.017,.003,q(-.14,-s*.16,0));
        }
      }
    }
  }
  function bell(G,origin,direction,size,command) {
    const {lathe,cyl,ring,tube,bend}=G;
    const ax=v(...direction).normalize(),rot=q().setFromUnitVectors(v(0,1,0),ax);
    function pt(z,r=0,a=0){
      return v(size*r*cos(a),size*z,size*r*sin(a)).applyQuaternion(rot).add(v(...origin)).toArray();
    }
    function turn(m,profile,sides=22){
      lathe(m,...origin,profile.map(([z,r])=>[z*size,r*size]),sides,rot);
    }
    turn(S.cast,[[0,.039],[.004,.042],[.029,.039],[.033,.026],[.058,.021]]);
    turn(darkGold,[[.048,.024],[.06,.027],[.077,.039],[.092,.046],[.112,.05],[.113,.049]]);
    turn(liner(command),[[.113,.049],[.112,.045],[.093,.041],[.078,.031],[.064,.019],[.061,0]]);
    cyl(nozzle(command),pt(.059),pt(.067),size*.016,14);
    if(mid){
      ring(S.nickel,...pt(.11),.049*size,.0029*size,24,6,rot);
      ring(S.heat,...pt(.04),.026*size,.004*size,24,6,rot);
      ring(S.panel,...pt(.012),.041*size,.005*size,24,6,rot);
      for(let j=0;j<6;j++){
        const a=j*tau/6+.42;
        tube(S.alloy,[pt(.014,.043,a),pt(.036,.034,a),pt(.047,.029,a),pt(.071,.035,a),pt(.099,.048,a)],.0024*size,6);
      }
      if(near){
        ring(S.cast,...pt(.099),.0475*size,.002*size,24,6,rot);
        ring(S.heat,...pt(.088),.044*size,.002*size,24,6,rot);
        ring(S.heat,...pt(.068),.034*size,.002*size,24,6,rot);
      }
    }
  }
  function frame(){
    const G=shape(), {box,cyl,tube,ring,ball,label,bend}=G;
    box(S.panel,0,.089,-.105,.503,.026,1.19,.008);
    box(S.belt,0,.132,.036,.371,.089,.535,.04);
    box(S.shadow,0,.245,.303,.391,.331,.061,.026,q(.16,0,0));
    box(S.panel,0,.264,.311,.369,.28,.069,.023,q(.16,0,0));
    cowl(G);
    box(S.shell,0,.233,-.808,.316,.141,.235,.034,q(.27,0,0));
    box(S.cast,0,.315,-.66,.189,.065,.363,.026,q(-.664,0,0));
    box(S.trim,0,.34,-.674,.181,.065,.36,.024,q(-.664,0,0));
    if(mid){
      box(S.panel,0,.411,-.635,.151,.019,.154,.006,q(-.664,0,0));
      label(5,0,.425,-.636,.143,.046,q(.907,PI,0));
      for(let k=0;k<4;k++)box(S.cast,0,.264+k*.014,-.878+k*.017,.203,.014,.018,.003,q(-.45,0,0));
    }
    // Through axle, foot-box, crash guards and low outriggers.
    cyl(S.cast,[-.336,.152,.59],[.336,.152,.59],.022,18);
    for(const s of sides){
      const p=(x,y,z)=>[s*x,y,z];
      bend(S.trim,[p(.42,.141,-.865),p(.306,.126,-.729),p(.243,.111,-.55),p(.267,.103,-.24),p(.274,.115,.22),p(.261,.139,.6),p(.277,.102,.75),p(.381,.106,.821),p(.343,.111,.885),p(.26,.111,.892),p(0,.111,.892)],.018,14);
      tube(S.alloy,[p(.292,.157,.586),p(.195,.237,.396),p(.185,.339,.277)],.016,10);
      box(S.enamel,s*.487,.197,-.011,.131,.159,.737,.034);
      box(S.panel,s*.489,.113,-.017,.155,.039,.760,.014);
      box(S.panel,s*.499,.207,.351,.149,.150,.059,.013);
      box(S.stop,s*.499,.225,.382,.102,.032,.007,.002);
      if(mid) {
        box(S.cast,s*.194,.211,.114,.049,.158,.356,.022,q(-.31,0,s*.12));
        box(S.felt,s*.177,.259,.08,.052,.16,.304,.022,q(-.35,0,s*.21));
        tube(S.cast,[p(.184,.231,.045),p(.201,.326,.188),p(.18,.394,.341),p(.152,.407,.371),p(.124,.399,.361),p(.111,.374,.328)],.014);
        cyl(S.alloy,p(.112,.374,.318),p(.121,.395,.349),.021,12,.002);
        box(S.panel,s*.55,.2,-.022,.026,.089,.198,.01);
        label(4,s*.564,.206,-.021,.166,.051,q(0,P*s,0));
        box(S.cast,s*.511,.278,-.006,.051,.008,.43,.003);
        for(let k=0;k<5;k++)box(S.shadow,s*.48,.278,.056-.029*k,.089,.009,.011,.003,q(.16,s*.16,0));
        for(let t of sides)cyl(S.heat,p(.513,.272,.164*t),p(.513,.285,.164*t),.006,6);
        bend(S.panel,[p(.293,.158,-.72),p(.365,.18,-.574),p(.383,.19,-.391),p(.435,.186,-.34)],.015);
        tube(S.alloy,[p(.295,.108,-.406),p(.49,.11,-.34),p(.511,.123,.318),p(.292,.125,.388)],.013);
        tube(S.panel,[p(.223,.19,.397),p(.224,.29,.34),p(.201,.318,.259)],.019);
        tube(S.cast,[p(.188,.162,.599),p(.177,.229,.764),p(.178,.321,.785)],.015);
        bend(S.trim,[p(.257,.122,.713),p(.289,.173,.754),p(.274,.208,.823),p(.224,.215,.836),p(0,.213,.836)],.015);
        tube(S.cast,[p(.191,.112,.89),p(.156,.205,.836),p(.144,.232,.804)],.011,10);
        tube(S.alloy,[p(.266,.129,.731),p(.284,.179,.708),p(.272,.212,.693)],.01,9);
        cyl(S.cast,p(.189,.11,.871),p(.189,.11,.909),.021,14,.003);
        cyl(S.heat,p(.189,.11,.907),p(.189,.11,.915),.011,6);
        if(near){
          cyl(S.panel,p(.189,.11,.914),p(.189,.11,.916),.006,6,0);
          cyl(S.panel,p(.267,.132,.731),p(.287,.18,.708),.013,10,.002);
          ring(S.nickel,s*.285,.178,.707,.013,.002,10,6,q(-.464,0,-s*.294));
        }
        box(S.cast,s*.309,.150,.59,.05,.104,.107,.009);
        cyl(S.alloy,p(.333,.152,.59),p(.343,.152,.59),.038,22);
        cyl(S.cast,p(.343,.152,.59),p(.348,.152,.59),.032,20);
        // Bearing carrier with a split line, pinch bolts and two seat
        // attachment lugs. Its inboard plate closes on the curved rail.
        box(S.panel,.31*s,.163,.59,.051,.004,.108);
        box(S.alloy,.31*s,.170,.644,.039,.008,.004);
        for(let j of sides){
          const z=.59+.033*j;
          cyl(S.heat,p(.31,.198,z),p(.31,.211,z),.007,6);
          if(near){
            cyl(S.nickel,p(.31,.203,z),p(.31,.205,z),.009,10);
            cyl(S.shadow,p(.31,.211,z),p(.31,.212,z),.003,6,0);
          }
        }
        tube(S.cast,[p(.30,.11,.60),p(.272,.112,.637),p(.217,.124,.663)],.011,9);
        tube(S.alloy,[p(.075,.171,-.538),p(.30,.139,-.539)],.0065,9);
        cyl(S.cast,p(.294,.139,-.719),p(.294,.139,-.464),.011,10);
        cyl(S.panel,p(.046,.124,-.618),p(.063,.342,-.48),.021);
        box(S.felt,s*.142,.196,-.705,.119,.043,.114,.009,q(-.3,0,0));
        box(S.panel,s*.296,.19,-.934,.173,.077,.023,.007);
        box(S.lamp,s*.296,.198,-.946,.142,.029,.009,.003);
        box(S.marker,s*.296,.168,-.945,.106,.008,.005);
        bend(S.cast,[p(.13,.237,-.827),p(.096,.362,-.668),p(.073,.401,-.545),p(.045,.393,-.501),p(.0,.38,-.426)],.011);
        box(S.trim,s*.201,.280,.074,.044,.132,.384,.019,q(-.31,0,0));
      }else{
        box(S.lamp,s*.296,.191,-.946,.149,.039,.01);
        box(S.trim,s*.201,.280,.074,.044,.132,.384,0,q(-.31,0,0));
        box(S.panel,s*.55,.2,-.022,.026,.089,.198);
        box(S.cast,s*.511,.278,-.006,.051,.008,.43);
        box(S.panel,s*.296,.19,-.934,.173,.077,.023);
        tube(S.cast,[p(.191,.112,.89),p(.156,.205,.836),p(.144,.232,.804)],.011,9);
        tube(S.trim,[p(.257,.122,.713),p(.289,.173,.754),p(.274,.208,.823),p(.224,.215,.836),p(0,.213,.836)],.015,10);
      }
      for(let j of sides){
        const z=.219*j-.024;
        cyl(S.panel,p(.509,.194,z),p(.563,.194,z),.069,20,.003,.062);
        bell(G,p(.561,.194,z),[s,.014,.08*j],1.03,(s<0?1:3)+(j>0?1:0));
        if(near){
          for(let k=0;k<4;k++){
            let a=tau*(k+.5)/4;
            const A=p(.556,.194+.052*cos(a),z+.052*sin(a));
            cyl(S.heat,A,p(.568,A[1],A[2]),.005,6);
          }
        }
      }
    }
    // Rack ends at the same centre as the steering wheel.
    cyl(S.cast,[0,.113,-.512],[0,.623,-.343],.021);
    tube(S.nickel,[[-.191,.134,-.545],[.191,.134,-.545]],.01);
    for(const z of [-.534,-.24,.26,.72])tube(S.trim,[[-.266,.119,z],[.266,.119,z]],.016);
    // Clutch, magnesium block and finned air jacket.
    box(S.cast,.361,.219,.332,.17,.19,.217,.026);
    box(S.red,.35,.327,.282,.15,.121,.148,.017);
    cyl(S.cast,[.274,.246,.313],[.462,.246,.313],.079,24);
    cyl(S.heat,[.463,.246,.313],[.473,.246,.313],.061,20);
    cyl(S.panel,[.351,.305,.341],[.369,.41,.359],.073,18);
    if(mid) {
      for(let k=0;k<8;k++){
        box(k%3===2?S.alloy:S.cast,.366,.311+k*.013,.35,.157,.0065,.15,.002);
      }
      box(magnesium,.366,.414,.35,.158,.016,.152,.006);
      cyl(S.alloy,[.366,.417,.35],[.366,.445,.35],.024,12);
      bend(S.rubber,[[.366,.432,.35],[.37,.46,.357],[.408,.463,.320],[.43,.404,.256],[.403,.327,.198]],.009);
      bend(darkGold,[[.368,.296,.410],[.392,.316,.485],[.388,.353,.532],[.355,.367,.6],[.35,.35,.694]], [.026,.025,.033,.026,.026],14);
      bend(S.cast,[[.25,.284,.414],[.263,.246,.625],[.306,.315,.68],[.35,.316,.691]],.011);
      label(3,.366,.423,.393,.092,.023,q(-P,0,0));
      for(const t of sides){
        bend(S.panel,[[.153*t,.263,.296],[.158*t,.39,.382],[.147*t,.37,.476],[.128*t,.26,.492],[.153*t,.193,.499]],.014);
        bend(t<0?S.red:S.orange,[[.192*t,.32,.302],[.178*t,.357,.413],[.174*t,.322,.491],[.174*t,.191,.52]],.006);
        cyl(S.heat,[.132*t,.254,.488],[.133*t,.283,.485],.018,12);
        box(S.panel,.147*t,.159,.489,.064,.085,.075,.011);
        cyl(S.alloy,[.151*t,.194,.495],[.151*t,.214,.495],.022,12,.003);
        cyl(S.cast,[.172*t,.189,.508],[.172*t,.207,.508],.011,8);
        if(near){
          cyl(S.heat,[.178*t,.191,.487],[.178*t,.194,.516],.005,6);
          cyl(S.heat,[.129*t,.154,.516],[.129*t,.154,.53],.006,6);
        }
      }
    }
    if(!mid){
      tube(darkGold,[[.368,.296,.387],[.392,.322,.491],[.377,.363,.564],[.35,.35,.693]],.031,12);
      for(let j=0;j<4;j++)box(j%2?S.alloy:S.cast,.366,.316+j*.026,.35,.157,.014,.15);
      box(magnesium,.366,.414,.35,.158,.016,.152);
      box(S.cast,.366,.427,.35,.038,.039,.038);
    }
    bell(G,[.35,.35,.673],mainNozzle,1.29,0);
    // Radiator, side tank, brake rotor on the other side.
    box(S.cast,-.351,.258,.242,.176,.227,.153,.021,q(-.09,0,0));
    box(S.panel,-.347,.245,.334,.136,.151,.024,.007);
    cyl(S.cast,[-.351,.356,.242],[-.351,.385,.242],.039,16);
    cyl(S.red,[-.351,.379,.242],[-.351,.395,.242],.031,12);
    if(mid){
      for(let k=0;k<8;k++)box(S.alloy,-.348,.187+.016*k,.348,.127,.006,.008);
      bend(S.rubber,[[-.325,.324,.25],[-.279,.374,.319],[-.27,.376,.415],[-.243,.194,.584]],.014);
      bend(S.red,[[-.324,.23,.298],[-.343,.215,.355],[-.327,.185,.487],[-.285,.175,.536]],.005);
      cyl(S.alloy,[-.27,.152,.59],[-.259,.152,.59],.101,32,.001);
      cyl(S.panel,[-.272,.152,.59],[-.248,.152,.59],.058,24);
      box(S.red,-.262,.21,.659,.071,.082,.058,.01,q(.48,0,0));
      cyl(S.cast,[.208,.152,.59],[.221,.152,.59],.087,36);
      cyl(S.heat,[.221,.152,.59],[.226,.152,.59],.068,32);
      cyl(S.cast,[.203,.246,.313],[.282,.246,.313],.035,18);
      tube(S.shadow,[[.216,.241,.276],[.216,.281,.307],[.216,.242,.596],[.216,.228,.642],[.216,.184,.676],[.216,.111,.672],[.216,.064,.613],[.216,.066,.562],[.216,.222,.285],[.216,.241,.276]],.011,7);
    }
    if(near) {
      for(let k=0;k<18;k++){
        let a=tau*k/18;
        const y=.152+cos(a)*.084,z=.59+sin(a)*.084;
        cyl(S.panel,[-.27,y,z],[-.271,y,z],.005,6,.0002);
        cyl(S.heat,[.203,y,z],[.227,y,z],.009,8,.0005);
      }
      for(let k=0;k<17;k++){
        const z=.319+k*.0165;
        cyl(S.heat,[.203,.279-k*.0022,z],[.227,.279-k*.0022,z],.006,6);
        cyl(S.alloy,[.203,.201-k*.008,z],[.227,.201-k*.008,z],.006,6);
      }
      for(let s of sides)for(let t of sides){
        cyl(S.alloy,[.366+s*.065,.407,.35+t*.061],[.366+s*.065,.424,.35+t*.061],.006,6);
        cyl(S.heat,[s*.323,.082,.891+t*.004],[s*.323,.105,.893+t*.004],.006,6);
      }
      for(let j=0;j<4;j++){
        tube([S.red,S.cast,S.shadow,S.orange][j],[[.304,.315,.304+j*.016],[.281,.29+.015*j,.401],[.276,.25+.012*j,.548],[.226,.245+.015*j,.686],[.218,.277,.78]],.004);
      }
      for(let k=0;k<2;k++)box(S.rubber,.278,.285-.01*k,.529+k*.025,.021,.066,.006,.002,q(0,0,.12));
    }
    instruments(G);
    // Stamped sump shield, seen from below on a big jump or a roll.
    // Replaceable runners project 12 mm under the main pan.
    box(S.shadow,0,.075,-.088,.379,.007,.957,.003);
    for(const s of sides){
      box(S.cast,s*.206,.072,-.107,.047,.013,1.082,.005);
      box(S.heat,s*.208,.066,-.068,.032,.004,.91,.002);
      box(S.panel,s*.09,.071,-.102,.148,.009,.826,.003);
      for(let j=0;j<3;j++){
        const z=-.365+.28*j;
        box(S.cast,s*.09,.064,z,.136,.009,.145,.004);
        if(mid)for(let k=-2;k<=2;k++)
          box(k===2?S.heat:S.shadow,s*.09,.058,z+.025*k,.103,.005,.016,.002,q(.29,0,0));
      }
      if(mid){
        for(let k=0;k<6;k++){
          const z=-.50+.162*k;
          cyl(S.alloy,[s*.206,.059,z],[s*.206,.066,z],.010,6);
          if(near)box(S.shadow,s*.206,.058,z,.012,.003,.003);
        }
        box(S.trim,s*.07,.069,.358,.094,.006,.037);
        box(S.heat,s*.135,.069,.358,.013,.006,.037);
      }
    }
    box(S.alloy,0,.069,.398,.384,.012,.026,.003);
    box(S.cast,0,.070,-.57,.332,.014,.037,.005);
    return G.finish();
  }
  return {frame:frame(),front:wheel(true),rear:wheel(false),arm:linkage(true),shaft:linkage(false)};
}

