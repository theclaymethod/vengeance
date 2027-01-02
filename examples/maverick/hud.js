import { counter, inbound } from './combat.js'
const ctx = document.querySelector('#sight').getContext('2d')
const dot = (a, b) => a.reduce((n, x, i) => n + x * b[i], 0)
const HALO = '#020e14f5'
// Airframe outlines in aircraft metres (right, up, forward).
const FIN = (side) => [
  [side * 0.9, 0.4, -3.6],
  [side * 2.3, 3.4, -6.3],
  [side * 2.3, 3.4, -7.6],
  [side * 1, 0.4, -7],
]
const AIRFRAME = [
  [
    [0, 0, 9.3],
    [1.4, 0, 2],
    [6.9, 0, -1.6],
    [6.9, 0, -3.4],
    [2, 0, -4],
    [3.8, 0, -7.6],
    [3.8, 0, -8.7],
    [0, -0.5, -8.6],
    [-3.8, 0, -8.7],
    [-3.8, 0, -7.6],
    [-2, 0, -4],
    [-6.9, 0, -3.4],
    [-6.9, 0, -1.6],
    [-1.4, 0, 2],
  ],
  [
    [0, 0.4, 7],
    [0.6, 0.9, 4.4],
    [0, 1.5, 4.2],
    [-0.6, 0.9, 4.4],
    [-0.5, 0.4, 2],
    [0.5, 0.4, 2],
  ],
  FIN(1),
  FIN(-1),
]
// Symbology never covers the aircraft: punch its silhouette out of the sight.
function clearAirframe(g, V, project) {
  g.save()
  g.globalCompositeOperation = 'destination-out'
  g.globalAlpha = 1
  g.fillStyle = g.strokeStyle = '#000'
  g.lineWidth = g.canvas.height / 90
  for (const outline of AIRFRAME) {
    const points = outline.map(([x, y, z]) =>
      project(V.jet.map((v, i) => v + V.jr[i] * x + V.ju[i] * y + V.jf[i] * z)),
    )
    if (points.some((p) => !p)) continue
    g.beginPath()
    for (const p of points) g.lineTo(...p)
    g.closePath()
    g.fill()
    g.stroke()
  }
  g.restore()
}
const DANGER = '#ff7043',
  WATCH = '#ffe795',
  CLOUD = '#dcecff'
const feet = (metres) => Math.round((metres * 3.281) / 100) * 100 + ' FT'
// Pursuer, missile and cover bearings ride one ring around the flight path.
function threats(g, c, V, { x, y, w, h, scale, focal, line, text }) {
  g.globalAlpha = 1
  const bearing = (p) => {
    const d = p.map((v, i) => v - V.jet[i])
    return [dot(d, V.right), -dot(d, V.up), dot(d, V.forward)]
  }
  const pointer = (p, color, size) => {
    const [a, b] = bearing(p)
    g.save()
    g.translate(x, y)
    g.scale(scale, scale)
    g.rotate(Math.atan2(b, a))
    g.strokeStyle = color
    g.lineWidth = 3.5
    line([56, -size], [56 + size, 0], [56, size])
    g.restore()
  }
  const missile = inbound(c),
    track = missile ? 1 : (c.threat?.track ?? 0)
  if (track > 0.03) {
    g.save()
    g.translate(x, y)
    g.scale(scale, scale)
    for (const [color, width] of [
      [HALO, 8],
      [missile || track > 0.66 ? DANGER : WATCH, 4],
    ]) {
      g.beginPath()
      g.arc(0, 0, 48, -Math.PI / 2, (track * 2 - 0.5) * Math.PI)
      g.strokeStyle = color
      g.lineWidth = width
      g.stroke()
    }
    g.restore()
  }
  if (missile) {
    // A second ring closes onto the first as the missile arrives.
    g.save()
    g.translate(x, y)
    g.scale(scale, scale)
    for (const [color, width] of [
      [HALO, 7],
      [DANGER, 3],
    ]) {
      g.beginPath()
      g.arc(0, 0, 48 + Math.min(missile.arrival, 5) * 24, 0, Math.PI * 2)
      g.strokeStyle = color
      g.lineWidth = width
      g.stroke()
    }
    g.restore()
    pointer(missile.p, DANGER, 18)
  }
  else if (c.threat && c.ambush <= 0)
    pointer(c.threat.p, track > 0.66 ? DANGER : WATCH, 11)
  // A marker that stays on screen and keeps its bearing when its point leaves it.
  const marker = (p, label, color, draw) => {
    const d = p.map((v, i) => v - V.position[i])
    const depth = dot(d, V.forward),
      k = focal / Math.max(Math.abs(depth), 1)
    let a = k * dot(d, V.right),
      b = -k * dot(d, V.up)
    const reach = Math.max(
      Math.abs(a) / (w * (w > h ? 0.45 : 0.36)),
      Math.abs(b) / (h * 0.27),
      depth < 1 ? 1e-3 : 0,
    )
    if (reach > 1 || depth < 1) {
      a /= reach
      b /= reach
    }
    // Leave the aircraft and the altitude tape clear. The warning line also
    // gives the direction, so nothing is lost when a marker steps aside.
    const span = (focal * 9) / Math.hypot(...V.position.map((v, i) => v - V.jet[i])),
      jet = bearing(V.position).map((v) => -v),
      size = 50 * scale
    const jetX = (focal * jet[0]) / jet[2],
      jetY = (focal * jet[1]) / jet[2]
    if (Math.abs(a - jetX) < span + size && Math.abs(b - jetY) < span * 0.75 + size) return
    if (w / 2 + a > w * 0.79 - size * 1.6 && Math.abs(h / 2 + b - h * 0.47) < 210 * scale) return
    if (w / 2 + a < w * 0.21 + size * 1.6 && Math.abs(h / 2 + b - h * 0.47) < 210 * scale) return
    g.save()
    g.translate(w / 2 + a, h / 2 + b)
    g.scale(scale, scale)
    g.strokeStyle = g.fillStyle = color
    g.lineWidth = 3
    g.font = 'bold 17px ui-monospace, monospace'
    g.textAlign = 'center'
    draw()
    text(label, 0, 46)
    g.restore()
  }
  if (c.shelter && (missile || track > 0.03))
    marker(c.shelter.p, 'CLOUD ' + feet(c.shelter.range), CLOUD, () => {
      for (const side of [-1, 1])
        line([side * 20, -22], [side * 32, -22], [side * 32, 22], [side * 20, 22])
    })
  if (c.ambush > 0 && c.threat && c.threat !== c.target) {
    const d = Math.hypot(...c.threat.p.map((v, i) => v - V.jet[i]))
    marker(c.threat.p, 'BANDIT ' + feet(d), DANGER, () =>
      line([-18, 12], [0, -16], [18, 12]),
    )
  }
}
// Drives the warning colour and lights the one decoy button that works now.
function cue(s) {
  const live = !s.impact && !s.tour,
    root = document.body.dataset,
    alert = live && inbound(s.combat) ? 'missile' : '',
    decoy = (live && counter(s.combat)?.stock) || ''
  if (root.alert !== alert) root.alert = alert
  if (root.decoy !== decoy) root.decoy = decoy
}
export function sight(s, V, w, h, path, profile, ground) {
  cue(s)
  const g = ctx
  if (g.canvas.width !== w || g.canvas.height !== h) {
    g.canvas.width = w
    g.canvas.height = h
  }
  g.clearRect(0, 0, w, h)
  if (window.view || s.impact) return
  const focal = (h * 0.5) / V.tan
  const project = (p) => {
    const d = p.map((v, i) => v - V.position[i]),
      z = dot(d, V.forward)
    return z < 8
      ? null
      : [
          w / 2 + (focal * dot(d, V.right)) / z,
          h / 2 - (focal * dot(d, V.up)) / z,
        ]
  }
  const ink = '#80ffde'
  g.strokeStyle = g.fillStyle = ink
  g.lineWidth = Math.max(1.5, Math.min(w, h) / 510)
  g.lineJoin = 'round'
  g.shadowColor = '#002320'
  g.shadowBlur = 0
  const line = (...pts) => {
    if (pts.some((p) => !p)) return
    g.beginPath()
    for (const p of pts) g.lineTo(...p)
    const color = g.strokeStyle,
      width = g.lineWidth
    g.save()
    g.strokeStyle = HALO
    g.lineWidth = width + 4.5
    g.shadowColor = 'rgba(2, 14, 20, 0.85)'
    g.shadowBlur = 4
    g.stroke()
    g.restore()
    g.strokeStyle = color
    g.lineWidth = width
    g.stroke()
  }
  const text = (value, x, y) => {
    const color = g.strokeStyle,
      width = g.lineWidth
    g.save()
    g.strokeStyle = HALO
    g.lineWidth = 5.5
    g.shadowColor = 'rgba(2, 14, 20, 0.9)'
    g.shadowBlur = 5
    g.strokeText(value, x, y)
    g.restore()
    g.strokeStyle = color
    g.lineWidth = width
    g.fillText(value, x, y)
  }
  for (let z = Math.ceil((s.z + 45) / 82) * 82; z < s.z + 670; z += 82) {
    if (profile(z) > 465) continue
    const point = (x, d) =>
      project([path(z + d) + x, profile(z + d) - 12, z + d])
    g.globalAlpha =
      Math.min(1, (s.z + 670 - z) / 220, (z - s.z - 45) / 65)
    for (const side of [-1, 1])
      line(point(side * 27, -4), point(side * 18, 8), point(side * 27, 18))
  }
  const x = w * V.vanishing[0],
    y = h * V.vanishing[1],
    // Never let symbology fall below about 11 CSS pixels on a dense phone screen.
    scale = Math.max(Math.min(w, h) / 1080, (0.72 * w) / innerWidth)
  // Fixed boresight cross at screen center so AoA offset from the FPM is readable.
  g.save()
  g.translate(w / 2, h / 2)
  g.scale(scale, scale)
  g.globalAlpha = 0.78
  line([-12, 0], [-4, 0])
  line([4, 0], [12, 0])
  line([0, -12], [0, -4])
  line([0, 4], [0, 12])
  g.restore()
  g.save()
  g.translate(x, y)
  g.scale(scale, scale)
  g.globalAlpha = 1
  const ring = g.lineWidth
  g.beginPath()
  g.arc(0, 0, 10, 0, Math.PI * 2)
  g.save()
  g.strokeStyle = HALO
  g.lineWidth = ring + 4.5
  g.shadowColor = 'rgba(2, 14, 20, 0.85)'
  g.shadowBlur = 4
  g.stroke()
  g.restore()
  g.strokeStyle = ink
  g.lineWidth = ring
  g.stroke()
  line([-32, 0], [-10, 0])
  line([10, 0], [32, 0])
  line([0, -10], [0, -20])
  // Clip the pitch ladder cleanly around the flight path marker.
  g.save()
  g.beginPath()
  g.rect(-230, -182, 460, 364)
  g.clip()
  g.rotate(Math.atan2(-V.right[1], V.up[1]))
  g.font = 'bold 16px ui-monospace, monospace'
  const angle = (s.pitch * 180) / Math.PI
  for (let a = Math.ceil((angle - 16) / 5) * 5; a <= angle + 16; a += 5) {
    const dy = (focal * Math.tan(((angle - a) * Math.PI) / 180)) / scale
    g.globalAlpha = 0.9
    g.setLineDash(a < 0 ? [12, 8] : [])
    for (const side of [-1, 1]) {
      const edge = (a === 0 ? 158 : 113) * side
      line([side * 68, dy], [edge, dy], [edge, dy + Math.sign(a) * 8])
      if (a % 10 === 0) {
        g.setLineDash([])
        g.textAlign = side > 0 ? 'left' : 'right'
        text(a, edge + side * 8, dy + 5)
        if (a < 0) g.setLineDash([12, 8])
      }
    }
  }
  g.setLineDash([])
  g.restore()
  g.restore()
  // Left-side rolling IAS (knots) / Mach tape with boxed readout window.
  g.save()
  g.translate(w * 0.21, h * 0.47)
  g.scale(scale, scale)
  const knots = s.speed * 1.94384,
    mach = s.speed / 340.3,
    pxPerKt = 2.4
  g.globalAlpha = 1
  g.strokeStyle = g.fillStyle = ink
  g.font = 'bold 15px ui-monospace, monospace'
  line([0, -155], [0, 155])
  g.save()
  g.beginPath()
  g.rect(-120, -152, 124, 304)
  g.clip()
  const firstKt = Math.max(0, Math.floor((knots - 70) / 10) * 10)
  const lastKt = Math.ceil((knots + 70) / 10) * 10
  for (let kt = firstKt; kt <= lastKt; kt += 10) {
    const ty = (knots - kt) * pxPerKt
    if (Math.abs(ty) < 20) continue
    const major = kt % 50 === 0
    line([major ? -14 : -7, ty], [0, ty])
    if (major) {
      g.textAlign = 'right'
      text(kt, -20, ty + 5)
    }
  }
  g.restore()
  g.beginPath()
  g.moveTo(-94, -17)
  g.lineTo(-12, -17)
  g.lineTo(-1, 0)
  g.lineTo(-12, 17)
  g.lineTo(-94, 17)
  g.closePath()
  g.fillStyle = 'rgba(2, 14, 20, 0.78)'
  g.fill()
  g.fillStyle = ink
  line([-94, -17], [-12, -17], [-1, 0], [-12, 17], [-94, 17], [-94, -17])
  g.font = 'bold 17px ui-monospace, monospace'
  g.textAlign = 'right'
  text(Math.round(knots), -16, 6)
  g.font = 'bold 16px ui-monospace, monospace'
  g.textAlign = 'right'
  text('M ' + mach.toFixed(2), -4, 182)
  g.restore()
  // Compact bank-angle arc (-45..+45 deg) with rotating pointer.
  g.save()
  g.translate(w / 2, h * 0.57)
  g.scale(scale, scale)
  const bankR = 235
  g.globalAlpha = 0.9
  g.strokeStyle = g.fillStyle = ink
  for (const deg of [-45, -30, -20, -10, 0, 10, 20, 30, 45]) {
    const rad = Math.PI / 2 + (deg * Math.PI) / 180
    const inner = bankR - (deg === 0 ? 11 : Math.abs(deg) % 15 === 0 ? 9 : 6)
    line(
      [Math.cos(rad) * inner, Math.sin(rad) * inner],
      [Math.cos(rad) * bankR, Math.sin(rad) * bankR],
    )
  }
  const bankRad = Math.max(-Math.PI / 4, Math.min(Math.PI / 4, s.roll))
  g.save()
  g.rotate(bankRad)
  line([0, bankR + 2], [-7, bankR + 13], [7, bankR + 13], [0, bankR + 2])
  g.restore()
  g.restore()
  // Radar altitude and the local route ceiling share a moving scale.
  g.save()
  g.translate(w * 0.79, h * 0.47)
  g.scale(scale, scale)
  const floor = ground(s.x, s.z),
    ceiling = profile(s.z) + 55
  const offset = Math.max(-150, Math.min(150, (s.y - ceiling) * 1.6))
  g.globalAlpha = 1
  g.font = 'bold 17px ui-monospace, monospace'
  g.strokeStyle = g.fillStyle = s.y > ceiling ? '#ffba60' : ink
  line([0, -160], [0, 160])
  line([-12, offset], [58, offset])
  if (Math.abs(offset) > 26)
    text(Math.round(ceiling * 3.281) + ' FT', 8, offset - 8)
  line([-18, -6], [-5, 0], [-18, 6])
  text(Math.round((s.y - floor) * 3.281) + ' AGL', 9, 6)
  g.restore()
  const c = s.combat
  if (!s.tour) threats(g, c, V, { x, y, w, h, scale, focal, line, text })
  clearAirframe(g, V, project)
  // Break-X + PULL UP flash across center sight on terrain / GCAS warning.
  if (s.warning || s.recovery > 0.08) {
    const flash = s.still || Math.floor(s.time * 8) % 2 === 0
    if (flash) {
      g.save()
      g.translate(w / 2, h / 2)
      g.scale(scale, scale)
      g.globalAlpha = 1
      g.strokeStyle = g.fillStyle = DANGER
      g.lineWidth = 4.5
      line([-88, -88], [88, 88])
      line([88, -88], [-88, 88])
      g.font = 'bold 24px ui-monospace, monospace'
      g.textAlign = 'center'
      text('PULL UP', 0, -104)
      g.restore()
    }
  }
  if (c.target) {
    const p = project(c.target.p)
    if (!p) return
    g.save()
    g.translate(...p)
    g.scale(scale, scale)
    const r = 56 - 31 * c.lock
    g.globalAlpha = 1
    g.strokeStyle = g.fillStyle = c.lock === 1 ? '#ff7043' : '#ffe795'
    g.lineWidth = 3
    line([0, -r], [r, 0], [0, r], [-r, 0], [0, -r])
    g.font = 'bold 17px ui-monospace, monospace'
    g.textAlign = 'center'
    text(
      c.cooldown > 0 && c.shots.some((a) => a.target === c.target)
        ? 'LAUNCH'
        : c.lock === 1
          ? 'LOCK'
          : '',
      0,
      -r - 10,
    )
    g.restore()
  }
}
