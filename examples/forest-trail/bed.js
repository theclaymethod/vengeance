class Forest extends AudioWorkletProcessor {
  delay = new Float32Array(Math.round(sampleRate*.147))
  wind = 0
  low = 0
  phase = 0
  motor = 0
  speed = 0
  goal = 0
  squelch = 0
  constructor(){super();this.port.onmessage=e=>{this.goal=e.data}}
  process(_,outputs) {
    const [l,r] = outputs[0]
    for(let i=0;i<l.length;i++){
      const t=(currentFrame+i)/sampleRate
      const white=Math.random()*2-1
      this.wind+=.055*(white-this.wind)
      this.low+=.009*(this.wind-this.low)
      const phrase=t%9.7, chirp=phrase%.37
      this.phase+=2*Math.PI*(2100+800*Math.sin(chirp*13)+160*Math.sin(t*39))/sampleRate
      const bird=phrase<1.45 ? .026*Math.sin(this.phase)*Math.sin(chirp*Math.PI/.37)**4 : 0
      const k=(currentFrame+i)%this.delay.length, echo=this.delay[k]
      const air=(this.wind-this.low)*(.21+.08*Math.sin(t*.76)+.05*Math.sin(t*1.24))
      this.speed+=(this.goal-this.speed)*.00006
      this.motor+=2*Math.PI*(31+19*this.speed)/sampleRate
      const engine=.016*Math.tanh(2.2*Math.sin(this.motor)+1.3*Math.sin(this.motor*2+.6)+.7*Math.sin(this.motor*3.02))*(.6+.4*this.speed)
      this.squelch+=.16*(white-this.squelch)
      const mud=(this.squelch-this.wind)*.075*this.speed*Math.max(0,Math.sin(t*23+2*Math.sin(t*7.3)))**3
      this.delay[k]=air*.3+bird+.37*echo
      l[i]=air+bird+echo*.42+engine+mud
      r[i]=air*.86+bird*.5+echo*.72+engine+mud*.8
    }
    return true
  }
}
registerProcessor('forest',Forest)
