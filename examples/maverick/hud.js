const ctx = document.querySelector('#sight').getContext('2d')
const dot = (a, b) => a.reduce((n, x, i) => n + x * b[i], 0)
export function sight(s, V, w, h, path, profile, ground) {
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
  g.lineWidth = Math.max(1.5, h / 510)
  g.lineJoin = 'round'
  g.shadowColor = '#002320'
  g.shadowBlur = 0
  const line = (...pts) => {
    if (pts.some((p) => !p)) return
    g.beginPath()
    for (const p of pts) g.lineTo(...p)
    const color = g.strokeStyle,
      width = g.lineWidth
    g.strokeStyle = '#052b34aa'
    g.lineWidth = width + 2
    g.stroke()
    g.strokeStyle = color
    g.lineWidth = width
    g.stroke()
  }
  for (let z = Math.ceil((s.z + 45) / 82) * 82; z < s.z + 670; z += 82) {
    if (profile(z) > 465) continue
    const point = (x, d) =>
      project([path(z + d) + x, profile(z + d) - 12, z + d])
    g.globalAlpha =
      0.88 * Math.min(1, (s.z + 670 - z) / 220, (z - s.z - 45) / 65)
    for (const side of [-1, 1])
      line(point(side * 27, -4), point(side * 18, 8), point(side * 27, 18))
  }
  const x = w * V.vanishing[0],
    y = h * V.vanishing[1],
    scale = Math.max(0.65, h / 1080)
  g.save()
  g.translate(x, y)
  g.scale(scale, scale)
  g.globalAlpha = 0.92
  g.beginPath()
  g.arc(0, 0, 10, 0, Math.PI * 2)
  g.stroke()
  line([-32, 0], [-10, 0])
  line([10, 0], [32, 0])
  line([0, -10], [0, -20])
  g.rotate(Math.atan2(-V.right[1], V.up[1]))
  g.font = '16px ui-monospace, monospace'
  const angle = (s.pitch * 180) / Math.PI
  for (let a = Math.ceil((angle - 13) / 5) * 5; a <= angle + 13; a += 5) {
    const dy = (focal * Math.tan(((angle - a) * Math.PI) / 180)) / scale
    g.globalAlpha = 0.7
    for (const side of [-1, 1]) {
      const edge = (a === 0 ? 153 : 113) * side
      line([side * 68, dy], [edge, dy], [edge, dy + Math.sign(a) * 7])
      if (a % 10 === 0) {
        g.textAlign = side > 0 ? 'left' : 'right'
        g.fillText(a, edge + side * 8, dy + 5)
      }
    }
  }
  g.restore()
  // Radar altitude and the local route ceiling share a moving scale.
  g.save()
  g.translate(w * 0.79, h * 0.47)
  g.scale(scale, scale)
  const floor = ground(s.x, s.z),
    ceiling = profile(s.z) + 55
  const offset = Math.max(-150, Math.min(150, (s.y - ceiling) * 1.6))
  g.globalAlpha = 0.88
  g.font = '17px ui-monospace, monospace'
  g.strokeStyle = g.fillStyle = s.y > ceiling ? '#ffba60' : ink
  line([0, -160], [0, 160])
  line([-12, offset], [58, offset])
  if (Math.abs(offset) > 26)
    g.fillText(Math.round(ceiling * 3.281) + ' FT', 8, offset - 8)
  line([-18, -6], [-5, 0], [-18, 6])
  g.fillText(Math.round((s.y - floor) * 3.281) + ' AGL', 9, 6)
  g.restore()
  const c = s.combat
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
    g.fillText(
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
