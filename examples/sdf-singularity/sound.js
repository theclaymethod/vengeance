export function turbine() {
  const ctx = new AudioContext()
  function channel(source, filter) {
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(filter || gain)
    if (filter) filter.connect(gain)
    gain.connect(ctx.destination)
    source.start()
    return gain.gain
  }
  const motor = ctx.createOscillator()
  motor.type = 'triangle'
  const hum = channel(motor)
  hum.setTargetAtTime(.054, ctx.currentTime, .07)
  // A slightly sharp second harmonic beats against the motor as it spools up.
  const spool = ctx.createOscillator()
  spool.type = 'sawtooth'
  spool.detune.value = 17
  const resonance = ctx.createBiquadFilter()
  resonance.type = 'bandpass'
  resonance.Q.value = 2.4
  const whine = channel(spool, resonance)
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const samples = noise.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  function wind(hz, q) {
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.value = hz
    filter.Q.value = q
    const air = ctx.createBufferSource()
    air.buffer = noise
    air.loop = true
    return [channel(air, filter), filter.frequency]
  }
  const [jets] = wind(3400, .8)
  const [gate, sweep] = wind(1500, 3)
  const [hiss, rush] = wind(900, .5)
  const [pass, doppler] = wind(1400, 1.6)
  const [metal] = wind(2250, 8)
  const [rasp] = wind(4900, 2)
  const ring = ctx.createOscillator()
  ring.frequency.value = 732
  const bell = channel(ring)
  return {
    ctx,
    clang(level) {
      const t = ctx.currentTime
      for (const g of [metal, bell]) {
        g.cancelScheduledValues(t)
        g.setValueAtTime(level * (g === bell ? .07 : .68), t)
        g.exponentialRampToValueAtTime(.0001, t + .22)
      }
    },
    update(speed, boost, crossed, passed, grind) {
      rasp.setTargetAtTime(grind * (.06 + .09 * Math.random()), ctx.currentTime, .022)
      const t = ctx.currentTime
      const pitch = Math.max(38, 66 + (speed - 1000) * .17)
      motor.frequency.setTargetAtTime(pitch, t, .05)
      const over = Math.max(0, Math.min(1, (speed - 1200) / 700))
      spool.frequency.setTargetAtTime(Math.max(20, pitch * (2 + boost * 1.9)), t, .05)
      resonance.frequency.setTargetAtTime(500 + 2300 * over, t, .07)
      whine.setTargetAtTime(.05 * over * over + .042 * boost ** 3, t, .06)
      const pace = Math.min(1.2, speed / 1565)
      hiss.setTargetAtTime(.034 * pace * pace, t, .08)
      rush.setTargetAtTime(500 + 1100 * pace, t, .08)
      if (passed) {
        doppler.setValueAtTime(1000 + 900 * pace, t)
        doppler.exponentialRampToValueAtTime(420, t + .11)
        pass.setValueAtTime(.0001, t)
        pass.linearRampToValueAtTime(.06 * pace, t + .018)
        pass.exponentialRampToValueAtTime(.0001, t + .14)
      }
      jets.setTargetAtTime(boost * boost * (.012 + Math.random() ** 5 * .09), t, .008)
      if (!crossed) return
      sweep.setValueAtTime(1500, t)
      sweep.exponentialRampToValueAtTime(90, t + .57)
      gate.setValueAtTime(0, t)
      gate.linearRampToValueAtTime(.34, t + .06)
      gate.exponentialRampToValueAtTime(.0001, t + .68)
    },
  }
}
