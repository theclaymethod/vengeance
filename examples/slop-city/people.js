// People on the pavement, built from the same rounded segments as the swinger.
// Each one keeps to a clear stretch between two crossings.
const stretches = [
  [-1, 11.5, -418, -399, 3], [-1, 11.9, -393, -366, 6], [-1, 11.5, -341, -287, 6], [-1, 11.4, -256, -192, 7],
  [1, 11.1, -479, -446, 5], [1, 11.6, -427, -405, 2], [1, 12, -376, -360, 2], [1, 12.3, -326, -272, 4],
]
// Waiting at the shelters, the marquee and the departures board.
const waiting = [[11.3, -401.2, 1.3], [11.5, -331.8, 1.4], [-11.3, -263.2, -1.4], [-12.1, -384.2, -1.2], [-12.5, -383.5, 2.1], [-11, -346.2, 0.1]]
const coats = [[0.16, 0.17, 0.2], [0.34, 0.27, 0.2], [0.42, 0.4, 0.36], [0.2, 0.25, 0.24], [0.36, 0.17, 0.13], [0.24, 0.28, 0.34]]
const skins = [[0.62, 0.44, 0.33], [0.42, 0.28, 0.2], [0.72, 0.54, 0.42], [0.3, 0.2, 0.15]]
const trousers = [0.1, 0.11, 0.13], shoes = [0.07, 0.06, 0.06]
const perPerson = 11

const crowd = []
for (const [side, x, from, to, count] of stretches)
  for (let k = 0; k < count; k++) {
    const i = crowd.length
    crowd.push({ x: side * (x + 0.35 * Math.sin(i * 2.4)), from, span: to - from, start: ((k + 0.5 * Math.sin(i * 1.7) ** 2) / count) * (to - from),
      pace: (i % 2 ? -1 : 1) * (1.15 + 0.3 * Math.abs(Math.sin(i * 3.1))), i })
  }
for (const [x, from, yaw] of waiting) crowd.push({ x, from, span: 1, start: 0, pace: 0, yaw, i: crowd.length })

export const peopleBytes = crowd.length * perPerson * 48

// Writes the segments of everyone near the camera and returns how many to draw.
export function posePeople(out, time, eye) {
  let n = 0
  const segment = (a, r, b, s, colour) => out.set([...a, r, ...b, s, ...colour, 1], n++ * 12)
  for (const { x, from, span, start, pace, yaw, i } of crowd) {
    const z = from + ((((start + time * pace) % span) + span) % span)
    if (z < eye - 6 || z > eye + 95) continue
    const size = 0.94 + 0.1 * Math.abs(Math.sin(i * 5.3))
    const facing = yaw ?? (pace < 0 ? Math.PI : 0)
    const sin = Math.sin(facing), cos = Math.cos(facing)
    const stride = time * Math.abs(pace) * 4.1 + i * 2.1
    const swing = pace ? Math.sin(stride) : 0.12
    const bob = pace ? 0.018 * Math.abs(Math.cos(stride)) : 0.006 * Math.sin(time * 1.3 + i)
    const at = (right, up, ahead) => [x + (right * cos + ahead * sin) * size, 0.17 + up * size + bob, z + (ahead * cos - right * sin) * size]
    const coat = coats[i % coats.length], skin = skins[(i * 3) % skins.length]
    const long = i % 3 !== 0
    for (const s of [-1, 1]) {
      const step = swing * s
      const lift = pace ? Math.max(0, Math.cos(stride) * s) : 0
      const knee = at(s * 0.09, 0.49 + 0.05 * lift, 0.14 * step + 0.1 * lift)
      const foot = at(s * 0.095, 0.07 + 0.1 * lift, 0.3 * step - 0.05 * lift)
      segment(at(s * 0.085, 0.9, 0), 0.088, knee, 0.062, trousers)
      segment(knee, 0.06, foot, 0.046, trousers)
      segment(foot, 0.048, at(s * 0.1, 0.045, 0.3 * step + 0.13 - 0.05 * lift), 0.04, shoes)
      const hand = at(s * 0.25, 0.86, -0.2 * step + 0.05)
      segment(at(s * 0.185, 1.38, 0), 0.058, hand, 0.04, coat)
    }
    segment(at(0, 1.33, 0), 0.165, at(0, long ? 0.74 : 0.95, 0), long ? 0.185 : 0.15, coat)
    segment(at(0, 1.47, 0.01), 0.062, at(0, 1.58, 0.02), 0.095, skin)
    segment(at(0, 1.63, -0.012), 0.1, at(0, 1.665, -0.02), i % 4 === 1 ? 0.112 : 0.092, i % 4 === 1 ? coat : [0.13, 0.09, 0.07])
  }
  return n
}
