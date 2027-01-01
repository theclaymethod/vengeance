import { inbound } from './combat.js'
// Turbine whine, core roar, afterburner thunder and airframe wind, all synthesized.
export function createEngine(context) {
  const seconds = 3
  const noise = context.createBuffer(
    1,
    context.sampleRate * seconds,
    context.sampleRate,
  )
  const samples = noise.getChannelData(0)
  let seed = 9,
    brown = 0
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    brown = brown * 0.965 + (seed / 2 ** 31 - 1) * 0.18
    samples[i] = brown + (seed / 2 ** 31 - 1) * 0.12
  }
  const master = context.createGain()
  master.gain.value = 0.55
  const limiter = context.createDynamicsCompressor()
  master.connect(limiter).connect(context.destination)

  const gain = (value = 0) => {
    const node = context.createGain()
    node.gain.value = value
    node.connect(master)
    return node
  }
  const filtered = (type, frequency, q, offset) => {
    const source = context.createBufferSource()
    source.buffer = noise
    source.loop = true
    const filter = context.createBiquadFilter()
    filter.type = type
    filter.frequency.value = frequency
    filter.Q.value = q
    const out = gain()
    source.connect(filter).connect(out)
    source.start(0, offset)
    return { filter, out }
  }
  const tone = (type, level) => {
    const source = context.createOscillator()
    source.type = type
    const out = gain(level)
    source.connect(out)
    source.start()
    return { source, out }
  }
  const seeker = tone('sine', 0)
  const threat = tone('square', 0)
  const whine = [
    { ...tone('sine', 0), ratio: 1 },
    { ...tone('sine', 0), ratio: 1.507 },
    { ...tone('triangle', 0), ratio: 0.251 },
  ]
  const roar = filtered('lowpass', 520, 0.6, 0)
  const burner = filtered('lowpass', 150, 1.1, 1.1)
  const crackle = filtered('bandpass', 1900, 0.8, 2.2)
  const wind = filtered('bandpass', 900, 0.45, 0.6)

  const weapons = filtered('bandpass', 850, 0.75, 0.8)
  const impact = filtered('lowpass', 410, 1.4, 0.35)
  let kills = 0
  return {
    master,
    set(
      { speed, boost, throttle, combat, wet = 0 },
      at = context.currentTime,
    ) {
      const to = (param, value) => param.setTargetAtTime(value, at, 0.07)
      const lock = combat?.lock ?? 0
      to(seeker.source.frequency, lock === 1 ? 1080 : 460 + lock * 290)
      to(
        seeker.out.gain,
        lock === 1 ? 0.065 : lock && Math.sin(at * 34) > 0 ? 0.05 : 0,
      )
      const missile = combat && inbound(combat)
      const track = combat?.threat?.track ?? 0
      to(threat.source.frequency, missile ? 820 + 240 * Math.sign(Math.sin(at * 38)) : 620)
      to(
        threat.out.gain,
        missile ? 0.035 : track > 0.12 && Math.sin(at * (9 + track * 16)) > 0.2 ? 0.022 : 0,
      )
      to(
        weapons.out.gain,
        (combat?.burst > 0 ? 0.48 * (1 + Math.sin(at * 151)) : 0) +
          (combat?.cooldown > 0.46 ? 0.72 : 0),
      )
      if (combat?.kills > kills) {
        impact.out.gain.setValueAtTime(1.8, at)
        impact.out.gain.exponentialRampToValueAtTime(0.001, at + 0.85)
      }
      kills = combat?.kills ?? 0
      const pitch = 1250 + throttle * 780 + boost * 420 + speed * 0.7
      whine.forEach((w, i) => {
        to(w.source.frequency, pitch * w.ratio)
        to(w.out.gain, [0.022, 0.009, 0.03][i] * (0.6 + throttle * 0.6))
      })
      to(roar.filter.frequency, 330 + speed * 1.1 + boost * 500)
      to(roar.out.gain, 0.16 + throttle * 0.16 + boost * 0.18)
      to(burner.out.gain, boost * 0.95)
      to(crackle.out.gain, boost * 0.1)
      to(wind.filter.frequency, 450 + speed * 2.6)
      to(wind.out.gain, (speed / 400) ** 2 * 0.22 + wet * 0.12)
    },
  }
}
