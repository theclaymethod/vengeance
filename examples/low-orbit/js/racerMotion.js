// Pre-launch poses in kart space. The free shoulder moves through the
// elbow pole. The hand itself stays on the wheel throughout the gesture.
const {sin,cos,min,max,sqrt,exp}=Math;
function ease(x){x=min(1,max(0,x));return x*x*(3-2*x)}
function glance(t,inTime,peak,release,outTime){
  return ease((t-inTime)/(peak-inTime))*(1-ease((t-release)/(outTime-release)));
}
// The six pilots carry their elbows and shoulders differently at speed.
const curl=[0,.29,-.16,-.23,.18,.14],spread=[0,.25,-.31,.42,.12,-.15];
const release=[.96,.68,1.14,1.28,.87,1.08];
export function prepare(id,Spring,K){
  return {
    // Separate shoulder and helmet inertia give the neck time to catch up.
    side:new Spring(),long:new Spring(),sideBack:new Spring(),longBack:new Spring(),
    roll:new Spring(),pitch:new Spring(),launch:new Spring(),kick:0,
    look:0,bow:0,sway:0,elbow:0,heave:0,
    rise:new Spring(),lift:0,sink:0,nod:0,support:0,
    fromMenu:false,entry:new Float32Array(5),
    x:0,z:0,neckRoll:0,neckPitch:0,
    previousX:0,previousZ:0,tailX:0,tailZ:0,
    preload:new Spring(),horizon:new Spring(),follow:new Spring(),down:new Spring(),fold:new Spring(),
    dropCheck:new Spring(),lip:new Spring(),edgeGuide:{},focus:new Spring(),hold:new Spring(),
    update(t,dt,st,car,reset,brace,flank,inhale){
      if(!reset&&dt===0)return;
      let scan=0,dip=0,lean=0,elbow=0,push=0;
      const menu=st.mode==='menu';
      const grid=st.mode==='grid';
      const launch=st.race?.grid&&(!st.scene||st.scene==='grid')&&st.race.time<.68;
      if(menu||grid||launch){
        // A glance at the neighbouring kart precedes a weight shift.
        // The countdown shares its initial pose with the menu's first frame.
        const u=menu?0:grid?4.4-st.countdown:4.4;
        const gate=menu||grid?1:1-ease(st.race.time/.68);
        const idle=menu?t:0;
        const glanceA=sin(1.34*idle+id*1.87),glanceB=sin(2.07*idle+id*2.36);
        const settle=ease((u-3.34-.08*cos(id*4.2))/.81);
        switch(id){
          case 0:{ // check the inside lane, then re-centre and set the grip
            const left=glance(u,.23,.65,.84,1.29),right=glance(u,1.72,2.1,2.3,2.69);
            const pull=glance(u,2.8,3.24,3.47,3.96);
            scan=-.49*left+.39*right+.034*glanceA;
            dip=.22*left+.61*pull+.78*settle;
            lean=-.46*left+.34*right+.08*glanceB;
            elbow=.87*pull+.24*settle;
            break;
          }
          case 1:{ // red: an early challenge to the right and a deep crouch
            const look=glance(u,.05,.48,.89,1.37);
            const align=glance(u,2.72,3.13,3.43,3.84);
            scan=.59*look+.37*align+.16*glanceA;
            dip=.20+.31*align+.72*settle;
            lean=.65*look+.44*align+.19*glanceB;
            elbow=.42+.52*look+.44*settle;
            break;
          }
          case 2:{ // yellow: a quiet glance at the cuff checklist
            const page=glance(u,.51,1.09,1.66,2.22);
            scan=-.38*page-.22*glance(u,2.46,2.87,3.06,3.59)+.12*glanceA;
            dip=.13+.84*page+.42*settle;
            lean=-.41*page-.17+.09*glanceB;
            elbow=-.28+.47*page;
            break;
          }
          case 3:{ // green: outside row, watches the centre of the pack
            const check=glance(u,1.04,1.59,2.22,2.76);
            scan=.16+.57*check+.16*glanceB;
            dip=.32*glance(u,.0,.31,.47,1.1)+.58*settle;
            lean=.34+.59*check+.17*glanceA;
            elbow=.23+.51*glance(u,2.9,3.22,3.56,3.91);
            break;
          }
          case 4:{ // blue: scans both sides, then squares up at the lights
            const a=glance(u,.18,.63,.89,1.33),b=glance(u,1.68,2.14,2.63,3.2);
            scan=-.49*a+.54*b+.14*glanceA;
            lean=.56*(b-a)+.20*glanceB;
            dip=.18*(a+b)+.26*settle;
            elbow=.5-.45*settle;
            break;
          }
          default:{ // orange: watches the inner rows over the left shoulder
            const look=glance(u,1.98,2.64,3.27,3.96);
            scan=-.12-.62*look+.17*glanceA;
            dip=.24+.34*glance(u,.45,.89,1.22,1.78)+.53*settle;
            lean=-.33-.58*look+.13*glanceB;
            elbow=.14+.68*look;
          }
        }
        scan*=gate*(1-settle*.92);
        lean*=gate;dip*=gate;elbow*=gate;
        push=gate*sin((2.28+.17*id)*t+1.63*id);
        // Start the countdown exactly where the idling menu left the crew.
        const entry=this.entry;
        if(menu){
          entry[0]=scan;entry[1]=dip;entry[2]=lean;entry[3]=elbow;entry[4]=push;
          this.fromMenu=true;
        }else if(this.fromMenu&&grid&&!st.scene&&u<.34){
          const w=1.-ease(u/.34);
          scan+=(entry[0]-scan)*w;dip+=(entry[1]-dip)*w;
          lean+=(entry[2]-lean)*w;elbow+=(entry[3]-elbow)*w;push+=(entry[4]-push)*w;
        }else this.fromMenu=false;
      }else this.fromMenu=false;

      // At full lock the kart can hold the same steering angle for a
      // whole turn. The outside elbow carries the load. Check a kart as
      // it comes alongside and relax the shoulders on each exhalation.
      const drift=car.drift||0,pace=ease((car.v-8)/30);
      const hold=this.hold.to(drift*ease(((car.driftAge||0)-.24)/.72),12,dt,reset);
      const pressure=this.focus.to(flank*drift*drift*pace,13,dt,reset);
      const shift=pressure*(pressure*drift>0?.36:1);
      const releaseWeight=release[id]*(.18-.135*inhale);
      scan+=.198*pressure-.042*hold*(1-inhale);
      lean+=.37*shift-hold*releaseWeight;
      elbow+=spread[id]*pace+.26*Math.abs(hold)*inhale-.32*Math.abs(pressure);
      dip+=curl[id]*pace+Math.abs(hold)*(.14-.19*inhale);

      // Pull on the wheel at the lip. Let the arms open as the seat
      // unloads, then look past a lower neighbour for the landing panel.
      const height=car.h||0,air=car.air||0;
      const takeoff=car.ramp&&!air?ease(1-(K.GAP[0]-car.s)/max(4,.42*car.v)):0;
      const flight=car.flight==='gap'||(air&&car.s>=K.GAP[0]&&car.s<K.GAP[1]+45);
      const sky=flight?ease(air/.65)*ease(height/9):0;
      let sideLook=0,below=0;
      if(sky)for(const other of st.cars){
        if(!other||other===car||other.fall)continue;
        const ahead=other.s-car.s,across=other.t-car.t;
        if(ahead<-3||ahead>12||across*across>49)continue;
        const closer=ease(1-Math.abs(across)/7)*ease((ahead+3)/4)*ease((12-ahead)/7);
        const track=closer*ease(.47+(height-(other.h||0))*.23);
        if(track>below){
          below=track;
          // The gaze leads the passing rival as its kart crosses below.
          const projected=across+.21*((other.lat||0)-(car.lat||0));
          sideLook=track*min(1,max(-1,projected*1.5));
        }
      }
      const ready=this.preload.to(takeoff,32,dt,reset);
      const float=this.horizon.to(sky,13,dt,reset);
      const check=this.follow.to(sideLook*sky,14,dt,reset);
      const watch=this.down.to(below*sky,14,dt,reset);
      const tuck=this.fold.to(brace,30,dt,reset);
      const path=min(1,max(-1,(car.lat||0)*.25))*float;
      scan+=.53*check+.16*path;
      lean+=.54*check+.23*path;
      dip+=.62*ready+.48*float+.58*watch+.64*tuck;
      elbow+=.69*ready-.27*float+.86*tuck;
      // Draw the elbows in until contact. Short hops and panel joints
      // never reach this closing speed.
      const extension=this.rise.to(brace*ease((-(car.vh||0)-6)/9),28,dt,reset);
      this.lift=extension>.0001?extension:0;
      // Two damped responses from the same physics contact. The seat
      // takes the load first. The helmet follows 33 ms later.
      const hit=car.touchdown;
      let squash=0,nod=0,support=this.lift;
      if(hit?.type==='land'&&hit.power>.32&&!car.fall){
        const age=st.race.time+st.race.remainder-hit.at;
        if(age>0&&age<.64){
          const strength=ease((hit.power-.32)/.62)*(1-ease((age-.41)/.23));
          support=max(support,strength*(1-ease((age-.23)/.32)));
          const delayed=max(0,age-.033);
          squash=2.20*strength*sin(10.7*age)*exp(-6.6*age);
          nod=2.08*strength*sin(10.4*delayed)*exp(-5.8*delayed);
        }
      }else if(hit?.type==='land'&&!car.fall){
        const age=st.race.time+st.race.remainder-hit.at;
        if(age>0&&age<.4){
          const strength=hit.power*(1-ease((age-.25)/.15));
          const delay=max(0,age-.025);
          squash=4.5*strength*sin(17*age)*exp(-10*age);
          nod=4*strength*sin(15*delay)*exp(-9*delay);
        }
      }else if(!hit)squash=nod=car.land||0;
      this.sink=squash;this.nod=nod;this.support=support;
      elbow+=2.07*squash-1.2*this.lift;
      dip-=.37*this.lift;
      // Pull away from a struck guide, shoulders first. The helmet
      // follows the escape line until both axles are clear.
      let rub=0;
      if(car.edge>.001&&!car.fall){
        const guide=K.bounds(car.s,car.t,this.edgeGuide);
        rub=(car.t>(guide.left+guide.right)*.5?-1:1)*car.edge;
      }
      const recoil=this.lip.to(rub,18,dt,reset)*1.03;
      lean+=1.13*recoil;
      scan+=0.55*recoil;
      elbow+=.82*Math.abs(recoil);
      dip+=.6*Math.abs(recoil);
      // From the inside rail, sight the landing on the lower deck.
      // Only load the free arm when there is a clear view past the rim.
      const shade=car.fall||car.flight?0:glance(car.s,K.SHORTCUT[0]-58,K.SHORTCUT[0]-9,
        K.SHORTCUT[0]+28,K.SHORTCUT[0]+83)*ease((car.t-4.5)*.41)*pace;
      const dropCheck=this.dropCheck.to(shade,12,dt,reset);
      scan+=0.51*dropCheck;
      dip+=0.71*dropCheck;
      lean+=0.86*dropCheck;
      elbow+=.72*dropCheck;
      this.look=scan;this.bow=dip;this.sway=lean;this.elbow=elbow;this.heave=push;
      // A correctly timed start pushes the shoulders back into the seat.
      // A late throttle leaves the pilot in the launch crouch for longer.
      const thrust=car.launch||0;
      this.kick=this.launch.to(thrust*thrust,32,dt,reset);

      // Physics reports the direction in ribbon coordinates. Resolve the
      // impulse into the driver's frame even when crossing a lane sideways.
      // The body lags the struck chassis, rebounds and settles into the seat.
      const strength=max(0,min(1,car.hit||0));
      const signal=strength*(2.85-1.85*sqrt(strength));
      const across=car.impactSide||0,forward=car.impactLong||0;
      const cy=cos(car.yaw||0),sy=sin(car.yaw||0);
      const lateral=(across*cy-forward*sy)*signal;
      const axial=(forward*cy+across*sy)*signal;
      // car.hit is replaced by the newest contact, even when the new
      // contact is weaker. Let a short residual of the first response
      // overlap the next hit so a double tap gives two distinct nods.
      if(reset){
        this.tailX=this.tailZ=0;
      }else if(strength>.01||this.tailX||this.tailZ){
        const events=st.events||st.race?.events;
        if(events)for(const event of events)if(event.type==='hit'&&event.id===id){
          this.tailX=this.previousX;
          this.tailZ=this.previousZ;
          break;
        }
        const decay=exp(-7.3*dt);
        this.tailX*=decay;this.tailZ*=decay;
        if(this.tailX*this.tailX+this.tailZ*this.tailZ<1e-7)this.tailX=this.tailZ=0;
      }
      this.previousX=lateral;this.previousZ=axial;
      const a=this.side.to(min(1.14,max(-1.14,lateral+this.tailX)),62,dt,reset);
      const b=this.long.to(min(1.14,max(-1.14,axial+this.tailZ)),62,dt,reset);
      const lagA=this.sideBack.to(reset?0:a,14,dt,reset),lagB=this.longBack.to(reset?0:b,14,dt,reset);
      this.x=reset?lateral:1.39*(a-.89*lagA);
      this.z=reset?axial:1.39*(b-.89*lagB);
      this.neckRoll=this.roll.to(this.x,39,dt,reset);
      this.neckPitch=this.pitch.to(this.z,39,dt,reset);
    }
  };
}

