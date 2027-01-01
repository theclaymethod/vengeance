// A periodic height field with correlated normal slopes and pore noise.
// Built just once. The shader mixes octaves in metres, including on the wet film.
export function relief(size) {
  let seed = 1297
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const h = new Float32Array(size * size)
  for (let n = 4; n <= size; n *= 2) {
    const samples = Float32Array.from({ length: n * n }, () => random() - 0.5)
    const at = (x, y) => samples[(y % n) * n + (x % n)]
    const fade = (t) => t * t * (3 - 2 * t)
    const gain = 0.69 * (4 / n) ** 0.46
    for (let j = 0; j < size; j++) {
      const y = (j * n) / size,
        b = Math.floor(y),
        v = fade(y - b)
      for (let i = 0; i < size; i++) {
        const x = (i * n) / size,
          a = Math.floor(x),
          u = fade(x - a)
        h[j * size + i] +=
          gain *
          ((1 - v) * ((1 - u) * at(a, b) + u * at(a + 1, b)) +
            v * ((1 - u) * at(a, b + 1) + u * at(a + 1, b + 1)))
      }
    }
  }
  const data = new Uint8ClampedArray(size * size * 4)
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const k = j * size + i
      data[k * 4] = 127 + 255 * h[k]
      data[k * 4 + 1] = 127 + 1550 * (h[j * size + ((i + 1) % size)] - h[k])
      data[k * 4 + 2] = 127 + 1550 * (h[((j + 1) % size) * size + i] - h[k])
      data[k * 4 + 3] = random() * 255
    }
  return data
}

export function shopSigns() {
  const canvas = new OffscreenCanvas(7 * 160, 512)
  const g = canvas.getContext('2d')
  g.font = 'bold 114px "Hiragino Sans", sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const [i, label] of ['居酒屋', '深夜食堂', '珈琲', '焼き鳥', 'ラーメン', '酒場'].entries()) {
    const x = i * 160
    g.fillStyle = i % 3 === 0 ? '#ffbb53' : i < 3 ? '#23daff' : '#ff1646'
    g.strokeStyle = g.fillStyle
    g.lineWidth = 5
    g.strokeRect(x + 6, 6, 148, 500)
    if (i % 3 !== 2) g.fillRect(x + 11, 11, 138, 490)
    if (i % 3 !== 2) g.fillStyle = '#110c0c'
    for (const [j, char] of [...label].entries())
      g.fillText(char === 'ー' ? '丨' : char, x + 80, 260 + 117 * (j - (label.length - 1) / 2))
  }
  g.translate(6 * 160, 512)
  g.rotate(-Math.PI / 2)
  g.fillStyle = '#ffe9c4'
  g.fillRect(0, 0, 512, 160)
  g.fillStyle = '#c3141c'
  g.fillRect(0, 0, 512, 14)
  g.fillRect(0, 146, 512, 14)
  g.font = 'bold 80px "Hiragino Sans", sans-serif'
  g.fillText('まちかど商店', 256, 84)
  return g.getImageData(0, 0, canvas.width, canvas.height)
}
