import { inbound } from './combat.js'
// Heat missiles trill fast and high. Radar missiles alternate slow and low.
const warble = (seeker, at) =>
  seeker === 'heat'
    ? 820 + 240 * Math.sign(Math.sin(at * 38))
    : 560 + 130 * Math.sign(Math.sin(at * 15))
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
  const release = filtered('bandpass', 1500, 0.7, 1.7)
  const clear = tone('sine', 0)
  const impact = filtered('lowpass', 410, 1.4, 0.35)
  const rumble = filtered('lowpass', 95, 0.9, 1.9)
  const thump = tone('sine', 0)
  return {
    master,
    // A sharp crack, a falling thump and a rumble that outlasts both.
    boom(power, at = context.currentTime) {
      for (const [node, level, tail] of [
        [impact, 1.9, 0.9],
        [rumble, 3.2, 2.6],
        [thump, 0.7, 0.7],
      ]) {
        node.out.gain.cancelScheduledValues(at)
        node.out.gain.setValueAtTime(Math.max(0.001, level * power), at)
        node.out.gain.exponentialRampToValueAtTime(0.001, at + tail * (0.5 + 0.5 * power))
      }
      thump.source.frequency.cancelScheduledValues(at)
      thump.source.frequency.setValueAtTime(92, at)
      thump.source.frequency.exponentialRampToValueAtTime(27, at + 0.6)
    },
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
      to(threat.source.frequency, missile ? warble(missile.seeker, at) : 620)
      to(
        threat.out.gain,
        missile ? 0.035 : track > 0.12 && Math.sin(at * (9 + track * 16)) > 0.2 ? 0.022 : 0,
      )
      to(
        weapons.out.gain,
        (combat?.burst > 0 ? 0.48 * (1 + Math.sin(at * 151)) : 0) +
          (combat?.cooldown > 0.46 ? 0.72 : 0),
      )
      const flare = combat?.flare > 1.2,
        chaff = combat?.chaffCooldown > 1.2
      to(release.filter.frequency, chaff ? 5200 : 1500)
      to(release.out.gain, flare || chaff ? 0.8 : 0)
      const fooled = combat?.fooled ?? 0
      to(clear.source.frequency, fooled > 0.5 ? 660 : 990)
      to(clear.out.gain, fooled > 0 ? 0.06 : 0)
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
