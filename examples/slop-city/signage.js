// Lease every avenue shop to a business that suits its neighborhood, then hang
// the signs, awnings and street furniture that go with it. Cells come from
// signs.py. Colours live here and reach the shader through the street map.
import cells from './signs.json' with { type: 'json' }

const METAL = 8, SHOP = 10, AWNING = 11, TREE = 15
const HEDGE = 65, TIMBER = 67, PARASOL = 71
export const SIGN = 80, TUBE = 81, CANVAS = 82, HOLOGRAM = 83

// Board paint, and the second paint that goes with it.
const fields = {
  bottle: ['#143a2c', '#d8b25c'], oxblood: ['#5e1a1a', '#eadcbc'], navy: ['#16263f', '#d8b25c'],
  cream: ['#e9dcbd', '#7c2420'], black: ['#15161a', '#d4a64a'], butter: ['#e3b748', '#2a211a'],
  teal: ['#175a5c', '#f0e2c0'], enamel: ['#eef0ea', '#b3302a'], brick: ['#a5382a', '#f3e6cb'],
  bronze: ['#33281c', '#b99252'], mint: ['#1d7a58', '#f2f5ec'], sky: ['#9cc0cb', '#1b2f4d'],
  slate: ['#24292d', '#e08a3c'], news: ['#d9cdb0', '#2a2622'], rust: ['#c05a25', '#f6e6c4'],
  olive: ['#4a5230', '#ecdcb0'],
}
const inks = {
  cream: '#f5e6c5', gold: '#e2b45a', black: '#1a1817', white: '#fbf8ef',
  red: '#e0402c', teal: '#5fc9c4', amber: '#ff9f43', navy: '#1b2c4a',
}
const finishes = ['painted', 'lightbox', 'gilt', 'neon', 'bulbs', 'mural', 'poster', 'flaps', 'chalk']
const fieldNames = Object.keys(fields), inkNames = Object.keys(inks)
const index = (list, name) => {
  const at = list.indexOf(name)
  if (at < 0) throw Error('Unknown sign option ' + name)
  return at
}

// 5 + 6 bits of cell origin, 4 + 4 of size, then field, ink, finish and sleep.
// Sleeping signs stay dark in Noir.
export function sign(name, field, ink, finish, asleep = false) {
  const cell = cells[name]
  if (!cell) throw Error('Unknown sign ' + name)
  const [x, y, w, h] = cell
  return (x | (y << 5) | ((w - 1) << 11) | ((h - 1) << 15) | (index(fieldNames, field) << 19) |
    (index(inkNames, ink) << 23) | (index(finishes, finish) << 26) | (+asleep << 30)) >>> 0
}
export const tube = (ink, field = 'cream', mode = 0, asleep = false) =>
  (index(fieldNames, field) | (index(inkNames, ink) << 4) | (mode << 7) | (+asleep << 30)) >>> 0
export const lantern = (red) => (3 << 4) | index(fieldNames, red ? 'brick' : 'butter')
const BULBS = 1, PAINT = 2

// The shader draws a different room for each trade.
const trades = ['', 'deli', 'bakery', 'noodles', 'books', 'laundry', 'cleaners', 'pharmacy', 'diner', 'cafe',
  'barber', 'wine', 'lobby', 'coffee', 'news', 'tickets', 'florist', 'records', 'steak', 'tailor']
const warm = [1, 0.72, 0.43], white = [0.95, 0.9, 0.78], cool = [0.74, 0.9, 0.9]
const lamplight = { laundry: cool, pharmacy: white, cleaners: white, tickets: white, news: white }

// name: [trade, sign cell, field, ink, finish, awning, awning cloth, hanging sign, asleep in Noir]
const businesses = {
  bakery: ['bakery', 'bakery', 'cream', 'black', 'painted', 'striped', 'oxblood', 'mark-bread', true],
  ramen: ['noodles', 'ramen', 'slate', 'cream', 'neon', 'curtain', 'navy', 'mark-bowl', false],
  cleaners: ['cleaners', 'cleaners', 'sky', 'navy', 'painted', 'plain', 'sky', 'mark-hanger', true],
  laundry: ['laundry', 'laundry', 'teal', 'white', 'lightbox', 'none', '', 'mark-washer', true],
  books: ['books', 'books', 'bottle', 'cream', 'gilt', 'plain', 'bottle', 'mark-book', true],
  deli: ['deli', 'deli', 'brick', 'cream', 'painted', 'striped', 'mint', 'mark-sandwich', false],
  pharmacy: ['pharmacy', 'pharmacy', 'enamel', 'navy', 'lightbox', 'none', '', 'mark-cross', false],
  diner: ['diner', 'diner', 'slate', 'red', 'neon', 'none', '', '', false],
  florist: ['florist', 'florist', 'olive', 'cream', 'painted', 'striped', 'olive', 'mark-flower', true],
  cafe: ['cafe', 'cafe', 'black', 'gold', 'gilt', 'plain', 'black', 'mark-cup', false],
  barber: ['barber', 'barber', 'oxblood', 'cream', 'painted', 'none', '', 'mark-pole', true],
  wine: ['wine', 'wine', 'bronze', 'gold', 'gilt', 'plain', 'oxblood', 'mark-glass', false],
  coffee: ['coffee', 'coffee', 'rust', 'cream', 'lightbox', 'plain', 'rust', 'mark-cup', true],
  news: ['news', 'news', 'butter', 'black', 'lightbox', 'striped', 'bottle', '', false],
  tickets: ['tickets', 'tickets', 'navy', 'white', 'lightbox', 'none', '', 'mark-train', true],
  steak: ['steak', 'steak', 'black', 'red', 'neon', 'plain', 'oxblood', '', false],
  tailor: ['tailor', 'tailor', 'navy', 'gold', 'gilt', 'plain', 'navy', 'mark-needle', true],
  records: ['records', 'music', 'navy', 'teal', 'neon', 'none', '', 'mark-record', true],
  hotel: ['lobby', '', 'bronze', 'gold', 'gilt', 'none', '', '', false],
  cinema: ['lobby', '', 'black', 'gold', 'gilt', 'none', '', '', false],
}
// Tenants by side and distance: the old town, the brick block, the terminal
// kiosks and downtown. Blocks past the finish repeat a short mix.
const leases = {
  '-1': [[-425, 'bakery'], [-417, 'ramen'], [-404, 'cleaners'], [-389, 'pharmacy'], [-384, 'cinema'], [-378, 'cinema'],
    [-372, 'diner'], [-366, 'florist'], [-328, 'coffee'], [-303, 'news'], [-293, 'tickets'], [-246, 'hotel'],
    [-239, 'hotel'], [-232, 'steak'], [-225, 'pharmacy'], [-218, 'cinema'], [-211, 'cinema'], [-204, 'diner'], [-197, 'tailor']],
  1: [[-474, 'laundry'], [-460, 'books'], [-453, 'deli'], [-380, 'cafe'], [-374, 'barber'], [-368, 'wine']],
}
const elsewhere = ['deli', 'records', 'tailor', 'cafe', 'pharmacy', 'books', 'steak', 'laundry', 'wine']

// Straight-stroke capitals for letters that stand against the sky.
const letters = {
  A: 'lrtm', C: 'ltb', D: 'ldfe', E: 'ltmb', G: 'ltbsg', L: 'lb', O: 'lrtb', R: 'ltmuk', S: 'tmbqs', T: 'tc', H: 'lrm',
}
const strokes = {
  l: [0, 0, 0.2, 1], r: [0.8, 0, 1, 1], c: [0.4, 0, 0.6, 0.86], t: [0, 0.86, 1, 1], b: [0, 0, 1, 0.14],
  m: [0.2, 0.44, 0.8, 0.57], q: [0, 0.5, 0.2, 0.9], s: [0.8, 0.1, 1, 0.5], g: [0.5, 0.4, 1, 0.53],
  u: [0.8, 0.5, 1, 0.9], k: [0.64, 0, 0.86, 0.44], d: [0.8, 0.13, 1, 0.87], f: [0, 0.86, 0.82, 1], e: [0, 0, 0.82, 0.14],
}

export function dress({ out, box, stand }) {
  const both = [-1, 1]
  // `toward` is the outward axis: 0 east, 1 west, 2 north along the drive, 3 south.
  function awning(x, z, span, toward, style, cloth) {
    if (style === 'none') return
    const deep = 1.35, side = toward % 2 ? -1 : 1
    const seed = index(fieldNames, cloth) | (['plain', 'striped', 'curtain'].indexOf(style) << 4) | (toward << 24)
    if (style === 'curtain') {
      // A noren hangs in the doorway under a narrow timber hood.
      if (toward > 1) return
      box(x + side * 0.3, 3.2, z, 0.62, 0.12, span, TIMBER, 40)
      box(x + side * 0.24, 2.76, z, 0.05, 0.78, span * 0.62, CANVAS, seed)
      for (const k of [-1.5, -0.5, 0.5, 1.5]) {
        box(x + side * 0.56, 2.84, z + k * span * 0.2, 0.3, 0.46, 0.3, TUBE, tube('amber', 'brick'))
      }
      return
    }
    if (toward > 1) box(x, 2.98, z + side * deep / 2, span, 0.84, deep, CANVAS, seed)
    else box(x + side * deep / 2, 2.98, z, deep, 0.84, span, CANVAS, seed)
  }
  function gooseneck(x, y, z, side) {
    box(x + side * 0.34, y, z, 0.68, 0.045, 0.045, METAL)
    box(x + side * 0.68, y - 0.08, z, 0.26, 0.14, 0.3, METAL)
  }
  function hanging(name, x, y, z, side, size, [, , field, ink, finish], asleep) {
    const glow = finish === 'painted' || finish === 'gilt' ? 'painted' : finish
    box(x + side * (0.16 + size / 2), y, z, size, size, 0.1, SIGN, sign(name, field, ink, glow, asleep))
    box(x + side * (0.1 + size / 2), y + size / 2 + 0.06, z, size + 0.2, 0.06, 0.05, METAL)
  }
  function tall(name, x, base, z, side, width, field, ink, finish, asleep = false) {
    const height = width * 4
    box(x + side * (width / 2 + 0.35), base + height / 2, z, width, height, 0.4, SIGN, sign(name, field, ink, finish, asleep))
    for (const t of [0.12, 0.88]) box(x + side * 0.3, base + height * t, z, 0.7, 0.14, 0.14, METAL)
  }
  function storefront(shop, business) {
    const { face, side, z, span, kiosk } = shop
    const [, cell, field, ink, finish, style, cloth, mark, asleep] = business
    const top = kiosk ? 3.78 : 4.04
    awning(face, z, span - 0.25, side > 0 ? 0 : 1, style, cloth)
    if (cell) {
      box(face + side * (kiosk ? 0.5 : 0.15), top, z, 0.16, kiosk ? 0.6 : 0.8, kiosk ? 4.8 : Math.min(span - 0.3, 6.6), SIGN,
        sign(cell, field, ink, finish, asleep))
      if (!kiosk && (finish === 'painted' || finish === 'gilt'))
        for (const k of [-1, 0, 1]) gooseneck(face, 4.66, z + k * span * 0.28, side)
    }
    if (mark) hanging(mark, face, kiosk ? 4.7 : 5.28, z - span / 2 + 0.4, side, kiosk ? 0.9 : 1.05, business, asleep)
  }
  // A lit canopy over the pavement with changeable letters on three sides.
  function marquee(face, side, z, width, show, title, upright, base) {
    const deep = 3.1, x = face + (side * deep) / 2
    box(x, 4.72, z, deep - 0.1, 1.5, width, METAL)
    box(x, 3.94, z, deep - 0.2, 0.05, width - 0.2, TUBE, tube('amber', 'cream', BULBS))
    for (const y of [3.98, 5.5]) box(x, y, z, deep + 0.12, 0.12, width + 0.24, TUBE, tube('amber', 'brick'))
    box(face + side * (deep + 0.02), 4.74, z, 0.1, 1.4, width - 0.3, SIGN, sign(show, 'cream', 'black', 'bulbs'))
    for (const s of both)
      box(x, 4.74, z + s * (width / 2 + 0.04), deep - 0.2, 1.4, 0.1, SIGN, sign(show + '-side', 'cream', 'black', 'bulbs'))
    box(face + side * (deep - 0.2), 6.1, z, 0.24, 1.05, Math.min(8.2, width - 1), SIGN, sign(title, 'black', 'amber', 'neon'))
    tall(upright, face, base, z - width / 2 + 0.6, side, 2.5, 'oxblood', 'gold', 'bulbs')
  }
  // Letters built from bars keep clean edges against the sky.
  function skyline(words, x, base, z, height, ink, field) {
    const width = height * 0.66, pitch = width * 1.36
    const start = x - ((words.length - 1) * pitch) / 2
    ;[...words].forEach((letter, k) => {
      const at = start + k * pitch
      for (const name of letters[letter]) {
        const [a, b, c, d] = strokes[name]
        box(at + ((a + c) / 2 - 0.5) * width, base + 1.1 + ((b + d) / 2) * height, z, (c - a) * width, (d - b) * height, 0.34, TUBE,
          tube(ink, field))
      }
      for (const s of both) stand(at + s * width * 0.3, base, z + 0.5, 0.12, height + 1, 0.12, METAL)
      stand(at, base, z + 1.7, 0.12, height * 0.6, 0.12, METAL)
    })
    for (const t of [0.05, 0.5, 0.95])
      box(x, base + 1.1 + t * height, z + 0.34, words.length * pitch, 0.1, 0.1, METAL)
  }
  function shelter(side, z, art) {
    const x = side * 11.2
    box(x, 2.66, z, 1.75, 0.1, 4.6, METAL)
    box(x, 2.58, z, 1.3, 0.05, 4.2, TUBE, tube('white', 'enamel'))
    for (const s of both) {
      stand(x + side * 0.75, 0.17, z + s * 2.15, 0.09, 2.5, 0.09, METAL)
      stand(x - side * 0.75, 0.17, z + s * 2.15, 0.07, 2.5, 0.07, METAL)
    }
    box(x + side * 0.75, 1, z, 0.05, 0.06, 4.3, METAL)
    stand(x + side * 0.35, 0.45, z - 0.4, 0.5, 0.07, 2.6, TIMBER, 60)
    for (const k of [-1.5, 0.7]) stand(x + side * 0.35, 0.17, z + k, 0.4, 0.3, 0.07, METAL)
    box(x, 1.45, z + 2.15, 1.46, 2.1, 0.16, SIGN, sign(art[0], art[1], art[2], 'poster'))
    stand(x - side * 0.5, 0.17, z - 2.9, 0.08, 3.1, 0.08, METAL)
    box(x - side * 0.5, 3.1, z - 2.9, 0.74, 0.74, 0.08, SIGN, sign('mark-bus', 'navy', 'white', 'lightbox'))
  }
  function poster(x, z, name, field, ink) {
    stand(x, 0.17, z, 0.9, 0.4, 0.2, METAL)
    box(x, 1.66, z, 1.44, 2.14, 0.22, SIGN, sign(name, field, ink, 'poster'))
  }
  function chalkboard(x, z, name) {
    box(x, 0.72, z, 0.66, 1, 0.08, SIGN, sign(name, 'black', 'cream', 'chalk'))
    stand(x, 0.17, z + 0.3, 0.6, 0.9, 0.05, TIMBER, 40)
  }
  function tables(x, z, count, cloth) {
    for (let k = 0; k < count; k++) {
      const at = z + k * 2.3
      stand(x, 0.17, at, 0.08, 0.74, 0.08, METAL)
      box(x, 0.93, at, 0.74, 0.05, 0.74, TIMBER, 190)
      for (const s of both) {
        stand(x, 0.17, at + s * 0.72, 0.4, 0.44, 0.38, METAL)
        box(x, 0.86, at + s * 0.9, 0.4, 0.5, 0.05, TIMBER, 90)
      }
      if (k % 2) continue
      stand(x, 0.9, at, 0.06, 1.5, 0.06, METAL)
      for (const turn of [0, 3]) stand(x, 2.24, at, 1.9, 0.5, 1.9, PARASOL, (turn << 24) | cloth)
    }
  }
  // Fruit in heaps on raked timber, a bucket of stems, or stacked papers.
  function crates(x, z, count, colours) {
    for (let k = 0; k < count; k++) {
      const at = z + k * 0.82
      stand(x, 0.17, at, 0.95, 0.62, 0.76, TIMBER, 30 + k * 40)
      stand(x, 0.76, at, 0.86, 0.3, 0.68, PARASOL, colours[k % colours.length])
    }
  }
  function buckets(x, z, count) {
    for (let k = 0; k < count; k++) {
      const at = z + k * 0.62
      stand(x + 0.14 * (k % 2), 0.17, at, 0.36, 0.42, 0.36, METAL)
      stand(x + 0.14 * (k % 2), 0.56, at, 0.5, 0.36, 0.5, HEDGE)
      stand(x + 0.14 * (k % 2), 0.88, at, 0.42, 0.22, 0.42, PARASOL, k % 4)
    }
  }
  function paperBoxes(x, z) {
    for (const [k, field] of ['brick', 'sky', 'butter'].entries())
      stand(x, 0.17, z + k * 0.62, 0.46, 1.06, 0.5, TUBE, tube('white', field, PAINT))
  }

  // Each avenue awning marks one shop. Clear it and let the tenant decide.
  const shops = []
  const keep = out.filter(([x, y, z, w, , d, material, seed]) => {
    if (material !== AWNING || Math.abs(x) > 17 || d < 4) return true
    const side = -Math.sign(x)
    shops.push({ side, z, span: d, face: x - (side * w) / 2, kiosk: seed >>> 24 === 1 })
    return false
  })
  out.length = 0
  for (const row of keep) out.push(row)
  const tenancy = shops.map((shop, k) => {
    const near = leases[-shop.side].find(([z]) => Math.abs(z - shop.z) < 3)
    return near ? near[1] : elsewhere[k % elsewhere.length]
  })
  for (const row of out) {
    if (row[6] !== SHOP || Math.abs(row[0]) > 17) continue
    const k = shops.findIndex((shop) => shop.side * row[0] < 0 && Math.abs(shop.z - row[2]) < 1)
    if (k < 0) continue
    row[7] = lease(businesses[tenancy[k]], k)
  }
  function lease(business, k) {
    return ((index(trades, business[0]) << 24) | (+business[8] << 29) | ((k * 37) & 255)) >>> 0
  }
  shops.forEach((shop, k) => storefront(shop, businesses[tenancy[k]]))

  // The bakery turns the corner, so its long side meets oncoming traffic.
  function cornerElevation(x, z, width, business, title) {
    box(x, 1.72, z - 0.1, width, 2.9, 0.14, SHOP, lease(business, 9))
    for (let j = 0; j <= 3; j++) box(x + (j / 3 - 0.5) * width, 1.72, z - 0.2, 0.1, 3, 0.14, METAL)
    awning(x, z, width, 3, business[5], business[6])
    if (title) box(x, 4.04, z - 0.15, 6.6, 0.8, 0.16, SIGN, sign(title, business[2], business[3], business[4], business[8]))
  }
  cornerElevation(-19.2, -428.4, 8.6, businesses.bakery, 'bakery')
  box(-21, 22.4, -421.3, 9, 9, 0.08, SIGN, sign('mural-bread', 'cream', 'red', 'mural'))
  box(-19.6, 25.4, -407.7, 8.6, 8.6, 0.08, SIGN, sign('mural-tea', 'teal', 'cream', 'mural'))
  tall('eat-tall', -13.7, 6.1, -420.8, 1, 1.35, 'slate', 'red', 'neon')
  tall('books-tall', 13.9, 6.4, -463.1, -1, 1.25, 'bottle', 'cream', 'painted', true)
  chalkboard(-10.9, -427.2, 'board-soup')
  chalkboard(-10.8, -415.2, 'board-noodle')
  chalkboard(10.6, -384.4, 'board-coffee')
  crates(12.2, -456.1, 6, [1, 3, 0, 3, 1, 2])
  buckets(-12.2, -368.6, 8)
  tables(11.5, -382.3, 3, 0)
  tables(-11.4, -423.6, 2, 1)
  paperBoxes(-10.2, -395.6)
  paperBoxes(10.3, -446.6)

  // The brick block is the small high street between the houses and the terminal.
  marquee(-14.35, 1, -380.7, 10.8, 'feature', 'cinema', 'cinema-tall', 7.2)
  tall('pharmacy-tall', -14.35, 6.2, -391.4, 1, 1.35, 'mint', 'white', 'neon')
  tall('diner-tall', -14.35, 6, -369.6, 1, 1.6, 'slate', 'teal', 'neon')
  skyline('ALCOTT', 29, 25.5, -381.6, 3.5, 'amber', 'oxblood')

  // The terminal: bronze and gold, a flap board and signed entrances.
  box(-22, 7, -342.75, 10.6, 1.36, 0.24, SIGN, sign('terminal', 'bronze', 'gold', 'gilt'))
  for (const at of [-337.9, -313.5]) {
    box(-14.2, 4.9, at, 3.2, 0.34, 6.6, METAL)
    box(-14.2, 4.7, at, 2.6, 0.05, 6, TUBE, tube('white', 'enamel', BULBS))
    box(-12.56, 5.2, at, 0.14, 0.82, 6.5, SIGN, sign('terminal', 'navy', 'gold', 'lightbox'))
    for (const s of both) box(-14.2, 5.8, at + s * 3.1, 1.3, 1.3, 0.14, SIGN, sign('mark-train', 'navy', 'white', 'lightbox'))
  }
  box(-16.8, 22, -285.6, 3.9, 15.6, 0.42, SIGN, sign('terminal-tall', 'navy', 'gold', 'bulbs'))
  for (const y of [15, 22, 29]) box(-17.4, y, -285.2, 3.4, 0.18, 0.18, METAL)
  for (const s of both) stand(-11.6 + s * 1.5, 0.17, -344.3, 0.16, 4.3, 0.16, METAL)
  box(-11.6, 3.05, -344.3, 2.8, 2.8, 0.26, SIGN, sign('departures', 'black', 'amber', 'flaps'))
  for (const [at, name, field, ink] of [[-328.5, 'poster-coffee', 'rust', 'cream'], [-303.5, 'poster-ledger', 'news', 'black'],
    [-293, 'poster-coast', 'sky', 'navy']])
    for (const s of both) box(-14.9, 1.78, at + s * 2.55, 1.44, 2.14, 0.1, SIGN, sign(name, field, ink, 'poster'))
  // Racks of papers in front of the newsstand.
  for (const k of [-1.7, 1.7]) {
    stand(-12.6, 0.17, -303.5 + k, 0.5, 0.8, 1.2, TIMBER, 20)
    box(-12.6, 1, -303.5 + k, 0.46, 0.14, 1.1, TUBE, tube('white', 'news', PAINT))
  }
  // Four small kitchens open onto the sunken court.
  for (const row of out) {
    if (row[6] !== SHOP || row[1] > 0) continue
    const k = Math.round((row[2] + 309.5) / 7)
    const name = ['cafe', 'ramen', 'bakery', 'florist'][k]
    const [, cell, field, ink, finish] = businesses[name]
    row[7] = lease({ ...businesses[name], 8: false }, k)
    box(41.52, 0.12, row[2], 0.12, 0.66, 5.3, SIGN, sign(cell, field, ink, finish))
  }
  for (const s of both) stand(13.2 + s * 2, 0.17, -316.6, 0.12, 3.1, 0.12, METAL)
  box(13.2, 3.1, -316.6, 4.3, 0.62, 0.16, SIGN, sign('court', 'bottle', 'gold', 'gilt'))

  // Downtown: a hotel on the corner, then a theatre half way along.
  const tower = -13.5
  for (const x of [-18.4, -27, -35.6]) cornerElevation(x, -249.5, 6.6, businesses.hotel)
  box(-27, 5.3, -249.72, 11.4, 1.42, 0.22, SIGN, sign('hotel', 'bronze', 'gold', 'gilt'))
  box(tower + 2, 3.75, -242.3, 4, 0.5, 3.8, TUBE, tube('gold', 'oxblood', PAINT))
  box(tower + 2, 3.47, -242.3, 3.6, 0.05, 3.4, TUBE, tube('amber', 'cream', BULBS))
  for (const s of both) {
    box(tower + 2, 3.75, -242.3 + s * 1.95, 3.9, 0.5, 0.06, SIGN, sign('hotel', 'oxblood', 'gold', 'gilt'))
    stand(tower + 3.8, 0.17, -242.3 + s * 1.7, 0.1, 3.4, 0.1, TUBE, tube('gold', 'butter', PAINT))
  }
  box(tower + 4.03, 3.75, -242.3, 0.06, 0.5, 3.8, SIGN, sign('hotel', 'oxblood', 'gold', 'gilt'))
  tall('hotel-tall', tower, 7, -248.9, 1, 3.2, 'bronze', 'gold', 'bulbs')
  tall('steak-tall', tower, 6.2, -235.1, 1, 1.5, 'black', 'red', 'neon')
  tall('pharmacy-tall', tower, 6.2, -228.1, 1, 1.5, 'mint', 'white', 'neon')
  marquee(tower, 1, -214.3, 12.4, 'stage', 'theatre', 'theatre-tall', 8)
  tall('diner-tall', tower, 6.2, -206.6, 1, 1.7, 'slate', 'teal', 'neon')
  skyline('LEDGER', -33, 25.9, -248.6, 4.4, 'red', 'brick')
  skyline('ATLAS', 50, 28.8, -162.4, 6.6, 'white', 'navy')

  // Curb furniture away from doors, lamps and crossings.
  shelter(1, -400, ['poster-ferry', 'navy', 'cream'])
  shelter(1, -331, ['poster-coast', 'sky', 'navy'])
  shelter(-1, -262.8, ['poster-coffee', 'rust', 'cream'])
  poster(-10.6, -398.2, 'poster-ferry', 'navy', 'cream')
  poster(10.6, -322.6, 'poster-ledger', 'news', 'black')
  poster(10.6, -274, 'poster-coffee', 'teal', 'cream')

  // Trees give way to the two marquees and anything standing at the curb.
  const clearings = [[-1, -393.5, -369.4], [-1, -252, -206], [-1, -347, -341.5], [1, -404, -396.5], [1, -334.6, -321], [-1, -266.5, -259]]
  for (let i = out.length - 1; i >= 0; i--) {
    const [x, , z, , , , material] = out[i]
    if (material === TREE && Math.abs(x) < 12.6 && clearings.some(([side, from, to]) => x * side > 0 && z > from && z < to))
      out.splice(i, 1)
  }
}

// Shops and signs use their own shader. Split them from the walls around them.
export function splitStorefronts(mesh) {
  const part = (material) => material === HOLOGRAM ? 3 : material === CANVAS ? 2 : material === SHOP || material === SIGN || material === TUBE ? 1 : 0
  const words = new Uint32Array(mesh.buffer, mesh.byteOffset, mesh.length)
  const parts = [[], [], [], []]
  for (let i = 0; i < words.length; i += 8) parts[part(words[i + 6])].push(i)
  return parts.map((rows) => {
    const own = new Uint32Array(rows.length * 8)
    rows.forEach((from, k) => own.set(words.subarray(from, from + 8), k * 8))
    return own
  })
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
export const streetSize = [128, 11]
const goods = ['#9c4634', '#33505f', '#b39a6e', '#40573b', '#7d6549', '#353a48', '#c2bcab', '#75573f', '#d1ccc0', '#4c5c66',
  '#cf6a60', '#dfc994', '#d99a42', '#b06a80']
const panels = { deli: 'brick', bakery: 'oxblood', noodles: 'slate', books: 'bottle', laundry: 'teal', cleaners: 'navy',
  pharmacy: 'mint', diner: 'slate', cafe: 'black', barber: 'oxblood', wine: 'bronze', lobby: 'bronze', coffee: 'rust',
  news: 'bottle', tickets: 'navy', florist: 'olive', records: 'navy', steak: 'black', tailor: 'navy' }
const origin = -520, step = 3

// Rows 0 to 5 hold the light that shops and signs throw on each pavement, by
// theme and side. Rows 6 to 8 hold the sign paints, 9 the goods and coats inside
// shops and 10 the painted panels under each trade's window.
export function streetMap(city, skyline) {
  const [width, height] = streetSize
  const light = new Float32Array(width * height * 3)
  // The overlays light only their own theme.
  for (const [mesh, themes] of [[city, [0, 1, 2]], [skyline[0], [1]], [skyline[1], [2]]]) {
  const data = new Float32Array(mesh.buffer, mesh.byteOffset, mesh.length)
  const words = new Uint32Array(mesh.buffer, mesh.byteOffset, mesh.length)
  for (let i = 0; i < mesh.length; i += 8) {
    const [x, y, z, w, h, d] = data.subarray(i, i + 6)
    const material = words[i + 6], seed = words[i + 7]
    if (Math.abs(x) > 19 || y < 0 || (material !== SHOP && material !== SIGN)) continue
    let colour, asleep, power
    if (material === SHOP) {
      const trade = trades[(seed >>> 24) & 31]
      colour = lamplight[trade] ?? warm
      asleep = (seed >>> 29) & 1
      power = Math.max(w, d) * h * 0.05
    } else {
      const finish = finishes[(seed >>> 26) & 15]
      const lit = { neon: 0.11, bulbs: 0.08, lightbox: 0.07, poster: 0.07, gilt: 0.03 }[finish]
      if (!lit) continue
      const ink = rgb(Object.values(inks)[(seed >>> 23) & 7]), field = rgb(Object.values(fields)[(seed >>> 19) & 15][0])
      colour = (finish === 'neon' ? ink : finish === 'bulbs' ? [255, 178, 96] : field).map((v) => (v / 255) ** 1.4)
      asleep = (seed >>> 30) & 1
      power = Math.max(w, d) * h * lit * Math.exp(-Math.max(0, y - 5) * 0.09)
    }
    for (const theme of themes) {
      if (theme === 2 && asleep) continue
      const row = theme * 2 + (x > 0 ? 1 : 0)
      const tint = theme === 2 ? [1, 0.64, 0.33].map((v) => v * (colour[0] + colour[1]) * 0.5) : colour
      for (let k = 0; k < width; k++) {
        const gap = (origin + (k + 0.5) * step - z) / 4.2
        if (gap * gap > 9) continue
        for (let c = 0; c < 3; c++) light[(row * width + k) * 3 + c] += tint[c] * power * Math.exp(-gap * gap)
      }
    }
  }
  }
  const texels = new Uint8Array(width * height * 4)
  const put = (x, y, colour) => texels.set([...colour, 255], (y * width + x) * 4)
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 3
      put(x, y, [0, 1, 2].map((c) => Math.round(255 * (1 - Math.exp(-light[at + c])))))
    }
  Object.values(fields).forEach(([field, accent], k) => {
    put(k, 6, rgb(field))
    put(k, 7, rgb(accent))
  })
  Object.values(inks).forEach((ink, k) => put(k, 8, rgb(ink)))
  goods.forEach((colour, k) => put(k, 9, rgb(colour)))
  trades.forEach((trade, k) => put(k, 10, rgb(fields[panels[trade] ?? 'black'][0])))
  return texels
}
