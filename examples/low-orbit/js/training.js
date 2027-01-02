// The paper strip can be shown at most twice in a visit. Its timing is
// driven by the same charge and tyre slip that light the rear instruments.
export class Training {
  constructor(){
    this.drift=false
    this.shift=false
    this.endLap()
  }
  endLap(){
    this.active=''
    this.seconds=0
    this.gap=0
  }
  dismiss(){
    this.active=''
    this.seconds=0
    this.gap=.49
  }
  offer(kind,seconds){
    this[kind]=true
    this.active=kind
    this.seconds=seconds
  }
  update(c,dt){
    this.seconds-=dt
    this.gap-=dt
    if(c.slide||c.driftAge>.03){
      this.drift=true
      if(this.active==='drift')this.dismiss()
    }
    // A good release gives a short kick. Only a deliberate press of
    // the boost button should count as learning how to spend a charge.
    if(c.flame){
      this.shift=true
      if(this.active==='shift')this.dismiss()
    }
    if(c.fall||c.flight||c.recovery>0||c.s>=1200){
      if(this.active)this.dismiss()
      return ''
    }
    if(this.active&&(this.seconds<=0||this.active==='drift'&&c.s>252))this.dismiss()
    if(this.active||this.gap>0)return this.active
    if(!this.drift&&c.s>=54&&c.s<190&&c.v>12)this.offer('drift',3.95)
    // One full lamp and some margin. Offer the cue before the exit so
    // a new driver has time to read it while the kart is still sliding.
    if(!this.active&&!this.shift&&c.s>=185&&c.v>16&&c.charge>=.21)this.offer('shift',3.15)
    return this.active
  }
}
