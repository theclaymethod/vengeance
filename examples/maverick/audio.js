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
  const duck = context.createGain()
  duck.gain.value = 1
  const clipper = context.createWaveShaper()
  const curve = new Float32Array(1024)
  const norm = Math.tanh(1.45)
  for (let i = 0; i < curve.length; i++) {
    const x = (i * 2) / (curve.length - 1) - 1
    curve[i] = Math.tanh(x * 1.45) / norm
  }
  clipper.curve = curve
  clipper.oversample = '2x'
  const limiter = context.createDynamicsCompressor()
  duck.connect(master)
  master.connect(clipper).connect(limiter).connect(context.destination)

  // Pre-synthesized double-impulse N-wave sonic boom (nose + tail shock ~48ms apart).
  const boomLen = Math.floor(context.sampleRate * 0.24)
  const nWave = context.createBuffer(1, boomLen, context.sampleRate)
  const nw = nWave.getChannelData(0)
  const impulse = (t, t0, dur, amp) => {
    const u = (t - t0) / dur
    if (u < 0 || u > 1) return 0
    const rise = Math.min(1, u / 0.04)
    const fall = Math.min(1, (1 - u) / 0.08)
    return amp * rise * fall * (1 - 2 * u)
  }
  for (let i = 0; i < boomLen; i++) {
    const t = i / context.sampleRate
    nw[i] =
      impulse(t, 0.002, 0.036, 0.95) +
      impulse(t, 0.05, 0.042, 0.8) +
      Math.exp(-t * 14) * Math.sin(t * 240) * 0.14
  }

  const gain = (value = 0, target = duck) => {
    const node = context.createGain()
    node.gain.value = value
    node.connect(target)
    return node
  }
  const filtered = (type, frequency, q, offset, target = duck) => {
    const source = context.createBufferSource()
    source.buffer = noise
    source.loop = true
    const filter = context.createBiquadFilter()
    filter.type = type
    filter.frequency.value = frequency
    filter.Q.value = q
    const out = gain(0, target)
    source.connect(filter).connect(out)
    source.start(0, offset)
    return { filter, out }
  }
  const tone = (type, level, target = duck) => {
    const source = context.createOscillator()
    source.type = type
    const out = gain(level, target)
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
  const buffetLow = filtered('bandpass', 42, 1.8, 0.9)
  const brakeRumble = filtered('lowpass', 115, 0.9, 1.5)
  const abThump = tone('sine', 0)
  const abWhump = filtered('lowpass', 165, 1.0, 2.5)

  const weapons = filtered('bandpass', 850, 0.75, 0.8, master)
  const release = filtered('bandpass', 1500, 0.7, 1.7, master)
  const clear = tone('sine', 0, master)
  const impact = filtered('lowpass', 410, 1.4, 0.35, master)
  const rumble = filtered('lowpass', 95, 0.9, 1.9, master)
  const thump = tone('sine', 0, master)
  let prevBoost = 0
  let supersonic = false
  const lightOff = (at = context.currentTime) => {
    abThump.source.frequency.cancelScheduledValues(at)
    abThump.source.frequency.setValueAtTime(76, at)
    abThump.source.frequency.exponentialRampToValueAtTime(28, at + 0.28)
    abThump.out.gain.cancelScheduledValues(at)
    abThump.out.gain.setValueAtTime(0.45, at)
    abThump.out.gain.exponentialRampToValueAtTime(0.001, at + 0.3)
    abWhump.out.gain.cancelScheduledValues(at)
    abWhump.out.gain.setValueAtTime(0.85, at)
    abWhump.out.gain.exponentialRampToValueAtTime(0.001, at + 0.34)
  }
  const sonicBoom = (at = context.currentTime) => {
    const src = context.createBufferSource()
    src.buffer = nWave
    const g = gain(1.15, master)
    src.connect(g)
    src.start(at)
    rumble.out.gain.cancelScheduledValues(at)
    rumble.out.gain.setValueAtTime(1.4, at + 0.02)
    rumble.out.gain.exponentialRampToValueAtTime(0.001, at + 0.95)
    // Brief engine gain ducking as the shockwave passes.
    duck.gain.cancelScheduledValues(at)
    duck.gain.setValueAtTime(1, at)
    duck.gain.linearRampToValueAtTime(0.32, at + 0.025)
    duck.gain.exponentialRampToValueAtTime(1, at + 0.65)
  }
  return {
    master,
    sonicBoom,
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
      { speed, boost, throttle, combat, wet = 0, buffet = 0, brake = 0 },
      at = context.currentTime,
    ) {
      if (boost >= 0.05 && prevBoost < 0.05) lightOff(at)
      prevBoost = boost
      if (speed > 340 && !supersonic) {
        supersonic = true
        sonicBoom(at)
      } else if (speed < 332) {
        supersonic = false
      }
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
      const eddy =
        0.55 +
        0.25 * Math.sin(at * 19.3) * Math.sin(at * 7.1 + 1.2) +
        0.2 * Math.max(0, Math.sin(at * 43.7 + Math.sin(at * 11.3) * 2.4))
      to(crackle.filter.frequency, 1500 + eddy * 950 + boost * 400)
      to(crackle.out.gain, boost * (0.08 + 0.14 * eddy))
      to(wind.filter.frequency, 450 + speed * 2.6)
      to(wind.out.gain, (speed / 400) ** 2 * 0.22 + wet * 0.12)
      const shakeMod = 0.78 + 0.22 * Math.sin(at * 23.5 + Math.sin(at * 9.7))
      to(buffetLow.filter.frequency, 34 + buffet * 36)
      to(buffetLow.out.gain, buffet * 0.55 * shakeMod)
      to(brakeRumble.filter.frequency, 90 + brake * 110 + buffet * 60)
      to(brakeRumble.out.gain, (brake * 0.36 + buffet * 0.22) * shakeMod)
    },
  }
}
