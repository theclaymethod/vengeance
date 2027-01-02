// Solid seams and folds also cast shadows.
import {sides,S,tau,color} from './racerMesh.js';
import {glove,compressGrip} from './racerGlove.js';
const {PI,abs,cos,sin,pow,max,min,round}=Math, P=PI*.5;
const padding=color(0xa7a79a,.78,.025,1,1), web=color(0x31373b,.8,.025,1);
const paper=color(0xfff9e0,.84,.02),thread=color(0xcccabc,.87,.03,1);
const fabric=color(0xd8dbd8,.84,.01,1),amber=color(0xf7a143,.45,.22);
const shield=color(0x182830,.53,.36);
const hoseShade=color(0x727879,.68,.18);
const grille=color(0x4d555b,.68,.25);
const wrap=color(0xf1f1ed,.82,.04,1);
const sleeve=(s)=>s===1?fabric:S.cloth;
const shoulderCloth=[color(0xe5e2d7,.86,.015,1,2),color(0xd8dbd8,.84,.01,1,3)];
const armband=color(0xd6d6cf,.82,.028,3,1);
const liner=color(0x7a8084,.69,.02,1);
export const seatY=.261, seatZ=.128, arm=.272, fore=.254, shoulder=.208, neck=.495;
export const wheelR=.152,wheelY=.62,wheelZ=-.343,wheelTilt=-.405,wristDX=.017,wristDZ=.057;
export function suitGeometry(F){
  const {shape,q,v,slices,mid,near}=F;
  const gauss=x=>Math.exp(-x*x);
  // Warm bounce inside chalk-white folds.
  function warm(g){
    const {color:c,finish:f}=g.attributes;
    for(let i=0;i<c.count;i++)if(f.getZ(i)===1&&f.getX(i)>.83&&f.getX(i)<.87&&!f.getW(i)){
      const t=max(0,.69-c.getX(i));
      c.setY(i,c.getY(i)*(1-.11*t));
      c.setZ(i,c.getZ(i)*(1-.41*t));
    }
    return g;
  }
  const side=q(0,0,P),flat=q(P,0,0);
  function wrinkle(phase,scale=.085) {
    return (point,a,j,u)=>{
      const f=sin(a*3+u*7+phase), f2=cos(a*4-u*4);
      const l=sin(PI*u);
      const d=sin(u*35+2.1*sin(2*a+u*5)+phase);
      const crease=pow(.5+.5*sin(31*u+phase-.98*f2+1.6*sin(a+u*4)),4);
      const t=1+scale*l*(.61*d+.39*f+.28*f2+.12*sin(55*u+f*6)-.92*crease);
      point.x*=t;point.z*=t;point.y+=.004*l*f+.002*l*d;
      return min(1,.98+.09*d*l+.066*f-.26*l*crease);
    };
  }
  function helmet() {
    const G=shape(),{grid,vertex,ball,cyl,ring,box,tube}=G;
    function dome(m,spread,r) {
      const nx=slices(58),ny=slices(22);
      function point(u,w) {
        const v=2*w-1,x=1-2*u;
        const a=x*(2.02-.27*pow(abs(v),3)+spread);
        const bottom=-.508-.093*cos(x*PI)+.143*pow(x,4)-spread;
        const top=.718-.084*x*x-.097*pow(x,4)+spread;
        const b=bottom+(top-bottom)*w;
        vertex(r*.214*sin(a)*cos(b),r*.228*sin(b),-r*.244*cos(a)*cos(b),m,a*.215,b*.228);
      }
      if(m===S.lens)grid(nx,ny,(i,j,u,w)=>point(u,w));
      else {
        // The gasket, edge plating and locking rim are annuli. Avoid
        // drawing three additional complete shells under the gold visor.
        grid(2*(nx+ny),1,(i,j)=>{
          const u=i<nx?i/nx:i<nx+ny?1:i<2*nx+ny?(2*nx+ny-i)/nx:0;
          const w=i<nx?0:i<nx+ny?(i-nx)/ny:i<2*nx+ny?1:(2*nx+2*ny-i)/ny;
          point(u*(1-.10*j)+.05*j,w*(1-.22*j)+.11*j);
        },true);
      }
    }
    dome(S.lens,0,1.024);
    dome(S.shadow,.049,1.017);
    if(mid)dome(S.nickel,.069,1.008);
    dome(S.panel,.102,1);
    ball(S.enamel,0,0,0,.206,.217,.213,48);
    // White thermal shield over a colour-coded flight shell. Keeping the
    // stripe neutral leaves the team colour visible even from profile.
    function trim(m,lo,hi,r){
      grid(!mid&&m!==S.shell?1:slices(8),slices(26),(i,j,u,w)=>{
        const a=lo+(hi-lo)*u,b=-.892+2.43*w;
        vertex(r*.206*sin(a)*cos(b),r*.217*sin(b),r*.213*cos(a)*cos(b),m,a,b);
      });
    }
    trim(S.shell,-.31,.31,1.009);
    for(let s of sides)trim(S.cast,s*.33-.014,s*.33+.014,mid?1.012:1.022);
    trim(S.orange,-.023,.023,mid?1.013:1.022);
    // Locks, hinges and communications transducers. Keep ear pods flush to
    // the shell so turning the head reveals a broad uninterrupted gold visor.
    for(let s of sides){
      const h=(x,y=-.021,z=.046)=>[s*x,y,z];
      cyl(S.panel,h(.178),h(.220),.065,30,.005);
      cyl(S.trim,h(.218),h(.23),.054,28,.004);
      cyl(S.shadow,h(.229),h(.233),.036,24);
      if(!mid)box(S.heat,s*.113,.119,.129,.041,.022,.027,0,q(-.48,s*.73,0));
      if(mid) {
        cyl(S.alloy,h(.232),h(.235),.028,24);
        cyl(S.heat,h(.234),h(.237),.017,8);
        ring(S.nickel,s*.227,-.021,.046,.05,.002,28,6,side);
        for(let j=0;j<4;j++){
          const b=tau*(j+.25)/4,y=-.021+.044*sin(b),z=.046+.044*cos(b);
          cyl(S.cast,h(.229,y,z),h(.232,y,z),.0045,6);
        }
        G.bend(S.cast,[h(.192,-.068,.051),h(.172,-.088,.098),h(.147,-.108,.123),h(.108,-.136,.122),h(.1,-.151,.075)],.009,9);
        G.bend(S.nickel,[h(.181,-.091,.042),h(.168,-.117,.014),h(.134,-.138,-.035)],.006,8);
        box(S.panel,s*.111,.114,.121,.053,.027,.029,.005,q(-.48,s*.73,0));
        box(S.heat,s*.113,.119,.129,.037,.018,.026,.004,q(-.48,s*.73,0));
      }
      if(near){
        cyl(S.alloy,h(.184,-.07,.075),h(.196,-.07,.075),.013,10);
        for(let j=-2;j<=2;j++)box(S.cast,s*.101, j*.006-.058, .18+j*.0019,.057,.0035,.007,.001,q(.3,s*.56,0));
      }
    }
    ring(S.rubber,0,-.174,0,.133,.017,40,8);
    ring(S.nickel,0,-.181,0,.14,.010,40,8);
    box(S.panel,0,-.117,.172,.119,.05,.022,.008,q(.59,0,0));
    box(S.heat,0,-.117,.184,.061,.017,.008,.002,q(.59,0,0));
    if(near)for(let i=-1;i<=1;i++)box(S.shadow,.018*i,-.117,.189,.01,.009,.004,.001,q(.59,0,0));
    // An open ellipsoid has no neighbouring triangles beyond its trimmed
    // edge. The exact gradient keeps the reflected deck continuous all
    // the way to the gasket, even on a rival's simpler visor.
    const cap=G.finish(),{position,normal,finish}=cap.attributes;
    const n=v();
    for(let i=0;i<position.count;i++){
      if(finish.getZ(i)!==4)continue;
      n.set(position.getX(i)/(.214*.214),position.getY(i)/(.228*.228),
        position.getZ(i)/(.244*.244)).normalize();
      normal.setXYZ(i,n.x,n.y,n.z);
    }
    return cap;
  }
  function chest(){
    const G=shape(),{lathe,box,ball,ring,cyl,tube,bend,label}=G;
    const folds=wrinkle(.72,.044);
    const reshape=(p,t,i,h)=>{
      p.z-=.047*h;
      p.x*=1+.095*abs(cos(t));p.z*=1+.104*abs(sin(t));
      const shade=folds(p,t,i,h);
      const tuck=gauss((p.y-.312+.43*p.z-.029*sin(3*t))/.027)
        +.91*gauss((p.y-.344-.24*p.z+.021*cos(4*t))/.023);
      p.x*=1-.037*tuck;p.z*=1-.05*tuck;
      return shade*max(.31,1-.63*tuck);
    };
    lathe(S.cloth,0,0,0,[
      [-.078,.117,.101,.54],[-.035,.18,.114,.74],[.052,.192,.121,.58],[.09,.184,.128,.68],[.129,.167,.119],[.168,.182,.137],[.182,.181,.138],[.205,.188,.136],[.24,.188,.144],[.279,.199,.147],[.331,.208,.148],[.359,.216,.157],[.391,.224,.147],[.427,.23,.139],[.448,.232,.136],[.462,.204,.127],[.47,.175,.119],[.476,.136,.10],[.478,.067,.054]
    ],34,null,reshape);
    lathe(S.belt,0,.086,0,[[-.029,.167,.132],[-.024,.193,.145],[.024,.193,.145],[.031,.175,.131]],24);
    // Soft neck bellows in a hard locking ring.
    cyl(S.rubber,[0,.46,-.046],[0,.55,-.046],.135,32);
    cyl(S.cast,[0,.451,-.046],[0,.49,-.046],.167,44);
    ring(S.nickel,0,.488,-.046,.161,.01,40);
    ring(S.heat,0,.473,-.046,.161,.007,40);
    if(!mid){
      box(S.pipe,0,.345,-.194,.248,.156,.069,0,q(-.08,0,0));
      box(S.panel,0,.366,-.230,.215,.061,.010,0,q(-.08,0,0));
    }
    if(mid){
      ring(S.rubber,0,.454,-.046,.159,.012,38);
      box(S.shadow,0,.343,-.186,.261,.165,.061,.018,q(-.08,0,0));
      box(S.pipe,0,.345,-.194,.248,.156,.069,.014,q(-.08,0,0));
      box(S.cast,0,.366,-.230,.215,.061,.010,.004,q(-.08,0,0));
      label(2,0,.366,-.236,.197,.041,q(-.08,PI,0));
      for(let j=0;j<3;j++)box(j===1?S.stop:S.pipe,.032-j*.032,.305,-.23,.019,.019,.012,.002);
      for(let j of sides) {
        cyl(S.cast,[.076*j,.302,-.215],[.076*j,.302,-.236],.024,12);
        cyl(j<0?S.red:S.alloy,[.076*j,.302,-.235],[.076*j,.302,-.25],.018,10);
        for(const k of sides)cyl(S.cast,[.107*j,.346+.062*k,-.222],[.107*j,.346+.062*k,-.235],.004,6);
      }
    }
    for(const s of sides){
      const p=(x,y,z)=>[s*x,y,z];
      if(mid){
        bend(S.felt,[p(.101,.109,-.093),p(.151,.214,-.136),p(.153,.395,-.153),p(.151,.452,-.125),p(.147,.488,-.05),p(.153,.451,.071)],.018,11);
        G.conduit(S.pipe,hoseShade,[p(.076,.302,-.236),p(.078,.251,-.248),p(.145,.222,-.202),p(.203,.175,-.135),p(.202,.139,-.013),p(.164,.193,.117),p(.117,.255,.157)],.014,11);
        tube(thread,[p(.149,.105,.051),p(.165,.185,.021),p(.19,.33,.016),p(.195,.403,.018)],.0057,8);
        // Cinch straps wrap the ribcage between two sewn rails.
        box(padding,s*.183,.209,-.012,.029,.107,.122,.013,q(.126,0,-s*.061));
        for(let k of sides){
          const z=.045*k-.012;
          tube(S.felt,[p(.187,.156,z-.012),p(.201,.206,z),p(.201,.262,z+.007)],.0069,9);
        }
        for(let j=0;j<3;j++){
          const yy=.182+.026*j,d=.004*(j-1);
          bend(thread,[p(.197,yy,-.056+d),p(.204,yy-.004,-.031+d),p(.203,yy+.002,.008+d),p(.197,yy+.004,.032+d)],.0042,7);
        }
      }
      box(S.felt,s*.139,.174,.104,.036,.255,.083,.016,q(-.17,0,0));
    }
    // Life-support backpack.
    box(S.felt,0,.297,.13,.307,.378,.132,.031);
    box(S.band,0,.32,.181,.321,.328,.11,.025);
    box(S.cloth,0,.326,.216,.294,.298,.094,.021);
    box(S.band,0,.432,.266,.257,.044,.008,.003);
    if(mid)label(0,0,.432,.2704,.219,.032);
    box(S.panel,0,.272,.267,.219,.112,.018,.006);
    if(!mid){
      for(let j=0;j<5;j++)box(grille,0,.236+.018*j,.279,.19,.008,.009);
      box(S.cast,0,.193,.255,.159,.027,.025);
      cyl(shield,[.051,.37,.262],[.051,.37,.268],.039,22);
      tube(S.orange,[[.025,.351,.271],[.076,.391,.271]],.0036,6);
    }
    if(mid){
      for(let j=0;j<7;j++)box(grille,0,.232+.0134*j,.279,.193,.006,.01,.001,q(-.32,0,0));
      box(S.cast,0,.193,.255,.159,.027,.025,.005);
      label(6,0,.193,.268,.145,.021);
      box(S.marker,-.112,.364,.266,.019,.011,.006);
      const patches=6;
      for(let j=0;j<patches;j++)box(j===0?S.orange:S.belt,-.112+j*.010,.349,.265,.006,.007,.004);
      // A locally designed horizon patch with a crossing orbit.
      cyl(shield,[.051,.37,.262],[.051,.37,.268],.039,28);
      ring(amber,.051,.37,.269,.035,.002,28,5,flat);
      tube(S.shell,[[.021,.356,.27],[.036,.364,.27],[.051,.366,.27],[.066,.364,.27],[.08,.356,.27]],.0023,6);
      tube(S.orange,[[.026,.35,.271],[.076,.391,.271]],.0025,6);
      ball(S.shell,.065,.389,.271,.004,.004,.003);
    }
    for(let s of sides){
      const p=(x,y,z)=>[s*x,y,z];
      box(S.cast,s*.141,.314,.245,.021,.274,.024,.004);
      box(S.heat,s*.14,.404,.262,.026,.034,.013,.003);
      const pipe=[p(.106,.457,.143),p(.118,.485,.155),p(.145,.489,.159),p(.17,.47,.169),p(.179,.441,.183),p(.184,.38,.201),p(.184,.327,.215),p(.18,.281,.218),p(.168,.247,.217),p(.145,.229,.217)];
      tube(s===1?S.pipe:padding,pipe,.015,mid?12:8);
      if(mid){
        cyl(S.cast,p(.108,.431,.149),p(.106,.46,.143),.024,15);
        cyl(s>0?S.red:S.heat,p(.106,.459,.143),p(.107,.473,.148),.021,12);
        cyl(S.panel,p(.139,.225,.217),p(.169,.242,.217),.022,12);
        bend(S.cast,[p(.07,.091,.125),p(.105,.13,.197),p(.142,.139,.245),p(.18,.17,.242),p(.182,.218,.226),p(.16,.27,.221)],.009);
        for(let j=0;j<3;j++){
          const y=.251+j*.052;
          box(S.alloy,s*.14,y,.26,.016,.009,.007,.002);
        }
      }
      if(near) {
        for(let j=1;j<pipe.length;j++){
          const A=v(...pipe[j-1]),B=v(...pipe[j]),D=v().subVectors(B,A);
          const n=round(D.length()/.013);
          for(let k=0;k<n;k++){
            const a=A.clone().addScaledVector(D,(k+.42)/n),b=A.clone().addScaledVector(D,(k+.59)/n);
            tube(k%6===0?S.heat:liner,[a.toArray(),b.toArray()],.0158,10);
          }
        }
        for(let j=0;j<9;j++){
          box(thread,s*.116,.225+j*.019,.264,.004,.009,.004,.001);
        }
      }
    }
    return warm(G.finish());
  }
  // Continuous sleeve with slack inside the elbow.
  function pressureSleeve(G,s) {
    const {grid,vertex,tube}=G;
    // Station along arm, angle, width, amplitude, slope and extent.
    const creases=[
      [.174,.43,.01,.014,-.028,.95],
      [.167,2.26,.013,.013,-.029,1.12],
      [.211,.61,.011,.012,.022,.92],
      [.211,1.63,.01,.009,-.044,.85],
      [.243,-.7,.012,.014,-.032,1.1],
      [.274,.39,.011,.011,-.028,.72],
      [.315,1.14,.012,.009,.032,.87],
      [.344,.12,.012,.01,.04,1.12],
      [.352,2.65,.013,.012,-.028,.91],
      [.377,1.68,.011,.014,-.032,1.13],
      [.401,-1.23,.011,.011,.034,1.3],
      [.429,.49,.011,.014,-.024,1.21],
      [.454,2.26,.009,.011,.026,.99],
      [.466,-1,.008,.009,-.015,1.26]
    ];
    function seam(y){return 1.004+.095*sin(16*y+s)}
    let occlusion;
    function point(a,y,lift=0){
      const b=a*s,k=cos(b-2.385),bend=gauss((y-arm)/.085);
      const fullness=.086-.059*(y-.122)+bend*(.003+.020*k);
      const slack=min(1,max(0,min((y-.123)/.023,(.482-y)/.035)))*(1-.55*bend*max(k,0));
      let roll=.003*cos(3*b+23*y+s)+.002*cos(4*b-41*y);
      let oc=.98+.032*sin(7*b+4*y);
      for(let j=0;j<creases.length;j++){
        const [base,centre,w,d,slope,extent]=creases[j];
        if(abs(y-base)>.078)continue;
        const across=b-centre+.19*s;
        const h=base+slope*sin(across)+.004*sin(3*across+s+j)+.004*s*cos(3*j);
        const reach=gauss(2*sin(across*.5)/extent);
        const q=(y-h)/(w*(.79+.31*reach));
        const valley=gauss(q)*reach,lip=gauss(.68*(q+(j%3===1?-1.75:1.6)))*reach;
        roll+=d*(.53*lip-.71*valley);
        oc+=.07*lip-.62*valley;
      }
      const hem=gauss(18*sin((b-seam(y))*.5));
      const r=fullness+slack*roll*(1-.53*hem)-.002*hem+lift;
      occlusion=max(.34,min(1,oc-.23*hem));
      return [r*sin(a),y,.969*r*cos(a)];
    }
    const nx=near?42:24,ny=near?73:35,lo=.124,hi=.487;
    grid(nx,ny,(i,j,u,w)=>{
      const a=u*tau-s*.71, y=lo+(hi-lo)*w;
      const p=point(a,y);
      vertex(...p,sleeve(s),.49*u,y,occlusion);
    },'uv');
    const path=(n,fn)=>Array.from({length:n+1},(_,j)=>fn(j/n));
    for(const k of sides){
      const hem=path(ny,t=>{
        const y=lo+(hi-lo)*t;
        return point(s*seam(y)+k*.036,y,.0021);
      });
      tube(k<0?padding:thread,hem,.0024,6);
    }
    // Keep seams and pad on the pressure surface.
    function patch(u,w,lift=0){
      const y=arm+w*.054+.004*u;
      const b=2.14+.80*u*(1-.22*pow(abs(w),4))+.059*w;
      const crown=(1-pow(abs(u),4))*(1-pow(abs(w),4));
      const pleat=.0013*cos((w-.075*cos(1.69*u))*19.82);
      return point(s*2.14+(b-2.14),y,.004+(.006-pleat)*crown+lift);
    }
    grid(near?16:10,near?20:10,(i,j,u,w)=>{
      vertex(...patch(2*u-1,2*w-1),padding,u*.138,w*.129);
    });
    const edge=near?18:10;
    const outline=[...path(edge,u=>patch(2*u-1,-1)),...path(edge,w=>patch(1,2*w-1)).slice(1),
      ...path(edge,u=>patch(1-2*u,1)).slice(1),...path(edge,w=>patch(-1,1-2*w)).slice(1)];
    tube(liner,outline,.0036,7);
    for(let k=-2;k<=2;k++){
      const quilt=path(edge,u=>patch(1.86*u-.93,.317*k+.075*sin(PI*u),.001));
      tube(thread,quilt,.0019,6);
    }
    if(near) {
      for(let j=0;j<35;j++){
        const y=.138+.0095*j;
        tube(wrap,path(2,t=>point(s*seam(y)-.037,y+.0061*t,.004)),.001,5);
      }
    }
    if(s<0) {
      grid(nx,5,(i,j,u,w)=>{
        const y=arm+.085+w*.026;
        const p=point(tau*u,y,.003+.001*sin(w*PI));
        vertex(...p,web,u*.478,y);
      },true);
    }
  }
  function armPiece(s,upper) {
    const G=shape(),{lathe,ring,cyl,box,ball,tube}=G;
    const r=upper?.091:.079;
    const bands=upper?[
      [-.062,.15],[-.056,.52],[-.04,.79],[-.022,.941],[0,1.03],[.021,1.037],[.028,1.068],[.046,1.046],[.08,1.045],[.091,1.01],[.106,.99],[.119,1],[.14,.98],[.155,.90],[.168,.96],[.179,.91],[.188,.84],[.204,.96],[.214,.83],[.228,.87],[.244,.95],[.253,.91],[.268,.81],[.279,.87],[.294,.82],[.312,.73],[.336,.39],[.347,.02]
    ]:[
      [-.065,.2],[-.051,.68],[-.026,.92],[.0,1],[.02,1.024],[.029,.91],[.039,1.02],[.047,1.04],[.056,.91],[.066,.99],[.072,.94],[.089,1.0],[.108,.96],[.134,.96],[.146,.89],[.161,.95],[.17,.84],[.186,.91],[.197,.91],[.215,.78],[.234,.74],[.249,.65]
    ];
    const filtered=mid?bands.slice(0,12):bands.filter((b,j)=>j%3===0||j===bands.length-1);
    const folds=wrinkle(s*2.16+(upper?0:1),mid?.034:.081);
    if(!mid||upper)lathe(upper?shoulderCloth[s>0?1:0]:sleeve(s),0,0,0,filtered.map(([y,t])=>[y,t*r,t*r*.907,.4+.6*min(1,t)]),36,null,(p,a,j,u)=>{
      let tint=folds(p,a,j,u);
      if(upper&&mid&&p.y<.023){
        // Shoulder gathers taper into the restraint band.
        const x=s*p.x,z=p.z;
        const t=gauss((p.y+.04)/.041)*(gauss((x-.027+.58*z)/.016)+.78*gauss((z+.049-.26*x)/.014));
        p.x*=1-.074*t;p.z*=1-.074*t;p.y+=.008*t;
        tint*=max(.42,1-.51*t);
      }
      if(upper&&p.y>.02&&p.y<.14){
        const d=Math.hypot(p.x,p.z), limit=r*(1.008+.029*abs((p.y-.08)/.06));
        if(d>limit){p.x*=limit/d;p.z*=limit/d}
      }
      return tint;
    });
    if(upper){
      lathe(armband,0,0,0,[[.057,.088],[.061,.1],[.068,.101],[.085,.099],[.112,.1],[.127,.099],[.131,.086]],32);
      if(!mid){
        lathe(S.felt,0,0,0,[[.017,.096],[.023,.103],[.039,.103],[.043,.094]],24);
        ball(padding,s*.048,.262,-.036,.053,.074,.045,16);
      }
      if(mid){
        ring(S.felt,0,.063,0,.101,.0038,36,7);
        ring(S.cast,0,.127,0,.099,.0034,36,7);
        lathe(S.felt,0,0,0,[[.016,.093],[.021,.102],[.034,.102],[.039,.094]],32);
        ring(S.pipe,0,.044,0,.097,.0042,32,7);
        cyl(S.pipe,[s*.078,.095,.0],[s*.104,.095,.0],.031,18);
        cyl(shield,[s*.102,.095,.0],[s*.106,.095,.0],.028,18);
        G.label(7,s*.1063,.095,0,.039,.039,q(0,P*s,0));
        if(near){
          for(const y of [.071,.119])ring(thread,0,y,0,.1011,.0018,36,6);
          for(let j=-4;j<=4;j++){
            const a=.518+j*.148;
            tube(thread,[[s*.102*sin(a),.027,.102*cos(a)],[s*.102*sin(a+.086),.027,.102*cos(a+.086)]],.0015,5);
          }
        }
        pressureSleeve(G,s);
      }
    }else{
      cyl(S.cast,[0,.198,0],[0,.23,0],.069,24);
      cyl(S.nickel,[0,.229,0],[0,.239,0],.07,24);
      cyl(S.rubber,[0,.239,0],[0,.262,0],.057,20);
      if(!mid&&s<0)box(thread,-.081,.124,0,.02,.132,.101);
      if(mid){
        ring(s>0?S.red:S.heat,0,.213,0,.068,.005,24,6);
        ring(S.pipe,0,.246,0,.057,.005,24,6);
        // Spring-bound checklist on the outside of the left sleeve.
        if(s<0){
          box(S.cast,-.077,.124,0,.021,.134,.102,.007);
          box(thread,-.089,.125,.001,.009,.119,.093,.003);
          box(paper,-.094,.128,.002,.003,.114,.092,.001);
          G.label(1,-.0958,.128,.002,.086,.108,q(0,-P,0));
          for(let k=0;k<8;k++) {
            const y=.081+k*.012;
            ring(S.nickel,-.091,y,-.044,.008,.0017,12,5);
          }
        }
      }
    }
    const geom=G.finish();
    if(upper&&mid)warm(geom).userData.elbow=true;
    return geom;
  }
  function legs() {
    const G=shape(), {lathe,cyl,ball,box,ring,tube}=G;
    function simpleLeg(m,A,B,r,phase){
      const D=v(...B).sub(v(...A)),l=D.length();
      const rot=new (q().constructor)().setFromUnitVectors(v(0,1,0),D.normalize());
      const sections=[];
      for(let i=0;i<=7;i++){
        let t=i/7,b=r*(1-.147*t+.093*sin(PI*t)+.046*sin(30*t+phase));
        sections.push([l*t,b,b*.964,.8+.17*sin(PI*t)]);
      }
      lathe(m,...A,sections,30,rot,wrinkle(phase,.091));
    }
    function cover(hip,knee,ankle,s) {
      const K=v(...knee),A=K.clone().sub(v(...hip)),B=v(...ankle).sub(K);
      const upperLen=A.length(),lowerLen=B.length(),span=.094;
      A.normalize();B.normalize();
      const rows=near?85:43;
      const calf=[
        [.15,.71,.038,.017,.11,1.64],[.26,1.74,.031,.009,.05,1.15],
        [.33,-.76,.041,.011,-.15,1.33],[.44,1.80,.041,.013,-.09,1.92],
        [.49,-.21,.038,.009,.09,1.33],[.62,.84,.029,.008,.12,1.50],
        [.71,-.50,.036,.012,-.14,1.42],[.87,.83,.045,.011,.08,1.79]
      ],thigh=[
        [.09,1.21,.046,.013,-.08,1.1],[.16,-.71,.047,.019,.14,1.31],
        [.27,.47,.032,.012,.12,1.55],[.34,1.82,.042,.014,.07,1.48],
        [.46,-.53,.041,.021,-.18,1.86],[.55,1.94,.033,.012,.11,1.19],
        [.68,.23,.046,.014,-.11,1.61],[.79,1.58,.037,.009,-.08,1.2],
        [.87,-.76,.042,.012,.057,1.42],[.92,.51,.042,.012,-.06,1.3]
      ];
      const axis=d=>1.174+.112*sin(d*10+s);
      const p=v(),X=v(),Y=v(),Z=v();
      const station=w=>(upperLen+lowerLen)*w-upperLen;
      let occ;
      function surface(a,d,lift=0) {
        // Round the knee along a tangent-matched quadratic, so a single
        // unbroken seam and weave continue from hip to ankle.
        if(abs(d)<span) {
          const w=.5+.5*d/span;
          p.copy(K).addScaledVector(A,-span*(1-w)**2).addScaledVector(B,span*w*w);
          Y.copy(A).lerp(B,w).normalize();
        }else{
          Y.copy(d<0?A:B);
          p.copy(K).addScaledVector(Y,d);
        }
        X.set(1,0,0).addScaledVector(Y,-Y.x).normalize();
        Z.crossVectors(X,Y);
        const lower=d>0,phase=lower?s+1.5:s;
        const folds=lower?calf:thigh,t=lower?d/lowerLen:1+d/upperLen;
        const b=a*s;
        const fullness=lower?.097-.016*t+.003*sin(PI*t):.114-.017*t+.006*sin(PI*t);
        let offset=.004*sin(3*b+6*t+s)+.003*cos(4*b-13*t+phase),oc=.987;
        for(let j=0;j<folds.length;j++){
          const [center,angle,w,d,skew,range]=folds[j];
          if(abs(t-center)>.31)continue;
          const ap=b-angle+.28*phase-.015*j;
          const dd=(t-center-skew*sin(ap)+.018*cos(2*ap+s+j))/w;
          const power=gauss(2*sin(.5*ap)/range);
          const valley=power*gauss(dd),lip=power*gauss(.81*(dd+(j%2?-1.51:1.38)));
          offset+=d*(.38*lip-.82*valley);oc+=.057*lip-.232*valley;
        }
        const dart=gauss((b-axis(d))/.091),bend=gauss(d/.039);
        const rad=fullness+offset*(1-bend)+.008*cos(a)*bend-.004*dart+lift;
        occ=min(1,oc+(1-oc)*bend-.142*dart);
        p.addScaledVector(X,rad*sin(a)).addScaledVector(Z,rad*.981*cos(a));
        // Press the thigh against the lateral seat bolster instead of
        // letting its looser folds protrude through the fibreglass.
        const dx=s*p.x-.161;
        if(dx>0){
          const limit=max(0,min(1,(p.z+.162)/.066))*max(0,min(1,(.397-p.y)/.078));
          p.x-=s*limit*(dx-.016*(1-Math.exp(-dx/.016)));
        }
        return p.toArray();
      }
      G.grid(near?32:18,rows,(i,j,u,w)=>{
        const a=(u-.5)*tau,d=station(w);
        const pt=surface(a,d);
        G.vertex(...pt,S.cloth,a*.1,d,occ);
      },'uv');
      const seamPts=Array.from({length:rows+1},(_,j)=>{
        const d=station(j/rows);
        return surface(s*axis(d),d,.0049);
      });
      tube(thread,seamPts,.0034,6);
    }
    for(let s of sides){
      const hip=[s*.10,.251,.106],knee=[s*.166,.357,-.265],ankle=[s*.156,.192,-.61];
      if(mid)cover(hip,knee,ankle,s);
      else{
        simpleLeg(S.cloth,hip,knee,.11,s);
        simpleLeg(fabric,knee,ankle,.094,s+1.5);
        ball(S.cloth,...knee,.098,.096,.106,22);
        cyl(S.felt,[s*.166,.312,-.363],[s*.165,.291,-.401],.102,22);
      }
      ball(padding,s*.168,.396,-.302,.09,.062,.081,mid?34:16,q(.88,0,0));
      box(S.rubber,s*.156,.168,-.674,.142,.063,.208,.029,q(-.337,0,0));
      ball(S.boot,s*.156,.202,-.677,.073,.079,.111,18,q(-.332,0,0));
      if(mid) {
        cyl(S.felt,[s*.166,.312,-.363],[s*.165,.291,-.401],.102,26);
        box(S.cast,s*.265,.307,-.377,.016,.064,.048,.006,q(.51,0,0));
        box(S.alloy,s*.274,.306,-.378,.006,.032,.026,.002,q(.51,0,0));
        const count=near?38:21;
        const border=Array.from({length:count+1},(_,j)=>{
          const a=tau*j/count,x=.081*cos(a),d=.0558*sin(a),l=.0351;
          return [s*(.168+x),.396+cos(.88)*d+sin(.88)*l,-.302+sin(.88)*d-cos(.88)*l];
        });
        tube(liner,border,.0036,8);
        for(let j=-2;j<=2;j++){
          const d=j*.018, span=.079*Math.sqrt(1-(d/.062)**2), rib=[];
          for(let k=-4;k<=4;k++){
            const x=span*k/4,l=.0805*Math.sqrt(1-(d/.062)**2-(x/.09)**2);
            rib.push([s*(.168+x),.396+cos(.88)*d+sin(.88)*l,-.302+sin(.88)*d-cos(.88)*l]);
          }
          tube(liner,rib,.0032,8);
        }
        cyl(S.cast,[s*.156,.224,-.567],[s*.156,.2,-.603],.084,20);
        for(let j=0;j<3;j++)tube(thread,[[s*.104,.212+j*.019,-.596-j*.018],[s*.149,.249+j*.015,-.587-j*.018],[s*.207,.212+j*.019,-.596-j*.018]],.004,6);
      }
    }
    return G.finish();
  }
  function controls() {
    const G=shape(), {lathe,cyl,box,ring,tube,ball}=G;
    ring(S.rubber,0,0,0,wheelR,.0185,46,12,flat);
    cyl(S.cast,[0,0,-.06],[0,0,.021],.047,24);
    cyl(S.shadow,[0,0,-.082],[0,0,-.059],.031,24);
    cyl(S.nickel,[0,0,-.085],[0,0,-.081],.018,8);
    cyl(S.shadow,[0,0,.021],[0,0,.032],.031,24);
    tube(S.cast,[[0,-wheelR,0],[0,0,0]],.022);
    for(let s of sides) {
      // The spokes meet the rim below the four-finger grips.
      const angle=.58,axis=q(0,0,-s*angle);
      const p=(x,y,z)=>[s*(x*cos(angle)+y*sin(angle)),y*cos(angle)-x*sin(angle),z];
      box(S.cast,...p(.076,0,0),.15,.034,.022,.005,axis);
      if(mid){
        box(S.orange,...p(.081,.013,.012),.018,.013,.008,.003,axis);
        for(let j=0;j<3;j++)cyl(S.nickel,p(.036,.026-.026*j,.011),p(.036,.026-.026*j,.022),.004,6);
      }
      glove(F,G,s,wheelR);
    }
    box(S.orange,0,wheelR,0,.022,.038,.038,.006);
    return G.finish(mid?(P,kind)=>compressGrip(P,kind,wheelR):null);
  }
  return {helmet:helmet(),chest:chest(),legs:legs(),controls:controls(),
    upperL:armPiece(-1,true),upperR:armPiece(1,true),foreL:armPiece(-1,false),foreR:armPiece(1,false)};
}

