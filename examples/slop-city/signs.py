"""Typeset the city's signs into signs.png and index their cells in signs.json.

Red holds the lettering, green a second paint, blue the soft light around both.
Colours, materials and placement live in signage.js.
"""
import json
import unicodedata
from math import cos, pi, sin
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

UNIT, COLUMNS, ROWS = 64, 32, 64
HERE = Path(__file__).resolve().parent
FONTS = Path('/System/Library/Fonts')
faces = {
    'didot': ('Supplemental/Didot.ttc', 'Bold'), 'bodoni': ('Supplemental/Bodoni 72.ttc', 'Bold'),
    'futura': ('Supplemental/Futura.ttc', 'Bold'), 'futura-tall': ('Supplemental/Futura.ttc', 'Condensed ExtraBold'),
    'futura-mid': ('Supplemental/Futura.ttc', 'Medium'), 'copper': ('Supplemental/Copperplate.ttc', 'Bold'),
    'gill': ('Supplemental/GillSans.ttc', 'Bold'), 'rockwell': ('Supplemental/Rockwell.ttc', 'Bold'),
    'painter': ('Supplemental/SignPainter.ttc', 'HouseScript Semibold'), 'snell': ('Supplemental/SnellRoundhand.ttc', 'Black'),
    'brush': ('Supplemental/Brush Script.ttf', None), 'inline': ('Supplemental/Phosphate.ttc', 'Inline'),
    'solid': ('Supplemental/Phosphate.ttc', 'Solid'), 'din': ('Supplemental/DIN Condensed Bold.ttf', None),
    'type': ('Supplemental/AmericanTypewriter.ttc', 'Bold'), 'baskerville': ('Supplemental/Baskerville.ttc', 'Bold'),
    'avenir': ('Avenir Next Condensed.ttc', 'Heavy'), 'optima': ('Optima.ttc', 'ExtraBlack'),
    'chalk': ('Supplemental/Chalkduster.ttf', None), 'mono': ('Menlo.ttc', 'Bold'),
    'gothic': ('ヒラギノ角ゴシック W6.ttc', None), 'round': ('ヒラギノ丸ゴ ProN W4.ttc', None),
    'mincho': ('ヒラギノ明朝 ProN.ttc', 'W6'),
}
cache = {}


def font(name, size):
    if (name, size) not in cache:
        file, style = faces[name]
        path = str(FONTS / file)
        path = path if Path(path).exists() else unicodedata.normalize('NFD', path)
        choice = ImageFont.truetype(path, size)
        for index in range(24 if style else 0):
            try:
                face = ImageFont.truetype(path, size, index=index)
            except OSError:
                raise ValueError(f'{file} has no style {style}') from None
            if face.getname()[1] == style:
                choice = face
                break
        cache[name, size] = choice
    return cache[name, size]


class Cell:
    """Draw in cell units from 0 to 1, with text fitted to a box and centred."""

    def __init__(self, columns, rows):
        self.size = self.w, self.h = columns * UNIT, rows * UNIT
        self.layers = Image.new('L', self.size), Image.new('L', self.size)
        self.pens = [ImageDraw.Draw(layer) for layer in self.layers]

    def text(self, words, face, box, paint=0, track=0., stretch=1.3):
        x0, y0, x1, y1 = box[0] * self.w, box[1] * self.h, box[2] * self.w, box[3] * self.h
        # Draw oversize once, then fit so every line uses its whole box.
        size = 220
        drawn = font(face, size)
        gap = track * size
        advance = [drawn.getlength(words[:i + 1]) - drawn.getlength(words[i]) for i in range(len(words))]
        stamp = Image.new('L', (int(drawn.getlength(words) + gap * len(words)) + size, size * 2))
        pen = ImageDraw.Draw(stamp)
        if track:
            for i, letter in enumerate(words):
                pen.text((size / 2 + advance[i] + gap * i, size * .4), letter, font=drawn, fill=255)
        else:
            pen.text((size / 2, size * .4), words, font=drawn, fill=255)
        stamp = stamp.crop(stamp.getbbox())
        down = min((y1 - y0) / stamp.height, (x1 - x0) / stamp.width)
        across = min((x1 - x0) / stamp.width, down * stretch)
        stamp = stamp.resize((max(1, round(stamp.width * across)), max(1, round(stamp.height * down))), Image.LANCZOS)
        at = round((x0 + x1 - stamp.width) / 2), round((y0 + y1 - stamp.height) / 2)
        layer = self.layers[paint]
        under = Image.new('L', self.size)
        under.paste(stamp, at)
        layer.paste(ImageChops.lighter(layer, under))

    def stack(self, words, face, box, paint=0, fill=.84):
        x0, y0, x1, y1 = box
        step = (y1 - y0) / len(words)
        for i, letter in enumerate(words):
            if letter == ' ':
                continue
            margin = step * (1 - fill) / 2
            self.text(letter, face, (x0, y0 + i * step + margin, x1, y0 + (i + 1) * step - margin), paint)

    def line(self, box, paint=1):
        self.pens[paint].rectangle([box[0] * self.w, box[1] * self.h, box[2] * self.w, box[3] * self.h], fill=255)

    def disc(self, x, y, radius, paint=1, width=0):
        r = radius * min(self.size)
        box = [x * self.w - r, y * self.h - r, x * self.w + r, y * self.h + r]
        if width:
            self.pens[paint].ellipse(box, outline=255, width=max(1, round(width * min(self.size))))
        else:
            self.pens[paint].ellipse(box, fill=255)

    def shape(self, points, paint=1, x=.5, y=.5, scale=.5):
        s = scale * min(self.size)
        self.pens[paint].polygon([(x * self.w + a * s, y * self.h + b * s) for a, b in points], fill=255)

    def star(self, x, y, radius, paint=1, points=5):
        spokes = [(r * sin(k * pi / points), -r * cos(k * pi / points))
                  for k, r in enumerate([1, .42] * points)]
        self.shape(spokes, paint, x, y, radius)

    def frame(self, inset=.06, width=.012, paint=1):
        d, t = inset * min(self.size), width * min(self.size)
        self.pens[paint].rectangle([d, d, self.w - d, self.h - d], outline=255, width=max(1, round(t)))

    def reduce(self, columns, rows):
        self.size = self.w, self.h = columns * UNIT, rows * UNIT
        self.layers = tuple(layer.resize(self.size, Image.LANCZOS) for layer in self.layers)

    def image(self):
        both = ImageChops.lighter(*self.layers)
        near, far = both.filter(ImageFilter.GaussianBlur(7)), both.filter(ImageFilter.GaussianBlur(24))
        glow = ImageChops.add(near.point(lambda v: v * .55), far.point(lambda v: v * .8))
        # Coarse steps halve the file. Filtering and film grain hide them.
        return Image.merge('RGB', (*self.layers, glow.point(lambda v: v // 8 * 8)))


signs = {}


def sign(name, columns, rows):
    cell = signs[name] = Cell(columns, rows)
    return cell


def fascia(name, title, face, tag=None, tagface='gill', track=.02, script=False, ends=None):
    """A long shop board: a name, a trade line below it and optional end marks."""
    cell = sign(name, 16, 2)
    left = .04 if not ends else .13
    bottom = .64 if tag else .84
    cell.text(title, face, (left, .05 if script else .15, 1 - left, .7 if script else bottom), track=0 if script else track,
              stretch=1.55 if script else 1.3)
    if tag:
        cell.text(tag, tagface, (.2, .745, .8, .9), 1, track=.16, stretch=1.15)
        for side in (.07, .93):
            cell.line((side - .03, .812, side + .03, .832)) if ends is None else None
    for x in (.065, .935):
        if ends == 'star':
            cell.star(x, .48, .24)
        elif ends == 'dot':
            cell.disc(x, .48, .13)
        elif ends == 'ring':
            cell.disc(x, .48, .27, width=.05)


fascia('bakery', 'Rossi & Daughters', 'painter', 'BREAD  BAKED  DAILY', script=True)
fascia('deli', 'KESSLER DELI', 'futura', 'SANDWICHES  GROCERY  COLD BEER', 'futura-mid', ends='star')
fascia('books', 'Marlowe Books', 'baskerville', 'NEW  USED  RARE', 'baskerville')
fascia('laundry', 'BRIGHT WASH', 'avenir', 'COIN LAUNDROMAT', 'avenir', ends='ring')
fascia('cleaners', 'Park Cleaners', 'brush', 'SAME DAY PRESSING', 'gill', script=True)
fascia('pharmacy', 'ELLIS PHARMACY', 'gill', 'PRESCRIPTIONS  OPEN LATE')
fascia('diner', 'STARLITE DINER', 'solid', None, ends='star')
fascia('cinema', 'ROXANA', 'inline', None, track=.16, ends='star')
fascia('cafe', 'Café Juniper', 'didot', 'COFFEE  PASTRY  WINE', 'futura-mid')
fascia('barber', 'LIDO BARBERS', 'copper', 'HOT TOWEL SHAVES', 'copper')
fascia('wine', 'Cellar & Vine', 'bodoni', 'WINE MERCHANTS', 'gill')
fascia('florist', 'Fern & Stem', 'snell', 'FLOWERS', 'futura-mid', script=True)
fascia('coffee', 'PLATFORM COFFEE', 'futura', None, ends='dot')
fascia('news', 'NEWS  MAGAZINES  CANDY', 'rockwell')
fascia('tickets', 'TICKETS  &  INFORMATION', 'gill')
fascia('hotel', 'HOTEL BELMORE', 'didot', None, track=.1)
fascia('theatre', 'PARAGON', 'inline', None, track=.2, ends='star')
fascia('steak', "DRISCOLL'S", 'rockwell', 'STEAKS  CHOPS  OYSTERS', 'rockwell')
fascia('tailor', 'Abbott & Lane', 'didot', 'TAILORS', 'futura-mid')
fascia('music', 'BLUE DOOR RECORDS', 'avenir', None, track=.04)
fascia('terminal', 'CENTRAL TERMINAL', 'optima', None, track=.12)
fascia('court', 'FOUNTAIN COURT', 'copper', None, track=.1, ends='dot')
ramen = sign('ramen', 16, 2)
ramen.text('風', 'mincho', (.04, .12, .15, .88), 1)
ramen.text('RAMEN KAZE', 'avenir', (.19, .17, .81, .83), track=.06)
ramen.text('麺', 'mincho', (.85, .12, .96, .88), 1)

mark = sign('moonlight', 8, 2)
mark.text('月光音楽', 'gothic', (.03, .08, .97, .92))

# Tall signs for the landmarks.
hero = sign('terminal-tall', 4, 16)
hero.stack('TERMINAL', 'futura', (.17, .1, .83, .9), fill=.86)
hero.star(.5, .05, .17)
hero.star(.5, .95, .17)
hero = sign('hotel-tall', 4, 16)
hero.text('HOTEL', 'didot', (.12, .035, .88, .09), track=.06)
hero.line((.16, .105, .84, .109))
hero.stack('BELMORE', 'didot', (.16, .125, .84, .97), fill=.8)
hero = sign('theatre-tall', 4, 16)
hero.stack('PARAGON', 'inline', (.12, .1, .88, .97), fill=.9)
hero.star(.5, .05, .18)
hero = sign('cinema-tall', 4, 16)
hero.stack('ROXANA', 'solid', (.12, .03, .88, .88), fill=.88)
hero.text('CINEMA', 'futura-mid', (.1, .91, .9, .955), 1, track=.08)

for name, words, face in (
    ('pharmacy-tall', 'PHARMACY', 'gill'), ('diner-tall', 'DINER', 'solid'), ('books-tall', 'BOOKS', 'baskerville'),
    ('eat-tall', 'NOODLES', 'avenir'),
    ('steak-tall', 'STEAKS', 'rockwell'),
    ('sky', '夜空電気', 'gothic'), ('star', '星光劇場', 'mincho'), ('future', '未来都市', 'gothic'), ('galaxy', '銀河酒場', 'round'),
    ('central', '中央市場', 'gothic'), ('telecom', '東京通信', 'gothic'), ('midnight', '深夜食堂', 'mincho'), ('moon', '月光音楽', 'round'),
    ('teahouse', '純喫茶月', 'mincho'), ('chemist', '山手薬局', 'gothic'), ('inn', '旅館銀水', 'mincho'), ('pub', '立呑み処', 'round'),
    ('sushi', '江戸前鮨', 'mincho'), ('bath', '天然温泉', 'mincho'),
):
    cell = sign(name, 2, 8)
    cell.stack(words, face, (.13, .045, .87, .955), fill=.86 if len(words) < 6 else .8)

# Square hanging signs: one drawn object and at most one word.
badge = {}
for name in ('bread', 'bowl', 'book', 'washer', 'hanger', 'cross', 'cup', 'pole', 'glass', 'flower', 'train', 'bus',
             'record', 'sandwich', 'needle'):
    badge[name] = sign('mark-' + name, 4, 4)
c = badge['bread']
for k in range(4):
    c.pens[0].ellipse([40 + k * 42, 74 + (k % 2) * 4, 96 + k * 42, 158], fill=255)
c.text('BREAD', 'futura', (.14, .68, .86, .84), 1, track=.1)
c = badge['bowl']
c.pens[0].pieslice([44, 40, 212, 208], 0, 180, fill=255)
c.pens[0].rectangle([92, 204, 164, 218], fill=255)
for k in range(3):
    c.pens[1].arc([78 + k * 34, 50, 108 + k * 34, 82], 90, 270, fill=255, width=8)
    c.pens[1].arc([64 + k * 34, 78, 94 + k * 34, 110], 270, 90, fill=255, width=8)
c = badge['book']
c.shape([(-.78, -.5), (-.06, -.36), (-.06, .56), (-.78, .42)], 0, y=.44, scale=.5)
c.shape([(.78, -.5), (.06, -.36), (.06, .56), (.78, .42)], 0, y=.44, scale=.5)
c.text('BOOKS', 'baskerville', (.18, .76, .82, .9), 1, track=.1)
c = badge['washer']
c.disc(.5, .5, .36, 0, .06)
c.disc(.5, .5, .22, 1)
c = badge['hanger']
c.pens[0].line([(128, 104), (128, 84)], fill=255, width=12)
c.pens[0].arc([106, 40, 150, 84], 150, 90, fill=255, width=12)
c.pens[0].line([(128, 104), (34, 172), (222, 172), (128, 104)], fill=255, width=13, joint='curve')
c.text('1 HOUR', 'gill', (.22, .76, .78, .9), 1, track=.06)
c = badge['cross']
c.line((.38, .12, .62, .88), 0)
c.line((.12, .38, .88, .62), 0)
c = badge['cup']
c.pens[0].rounded_rectangle([58, 92, 174, 196], 26, fill=255)
c.pens[0].ellipse([154, 106, 214, 164], outline=255, width=14)
c.pens[0].rectangle([46, 206, 188, 218], fill=255)
for k in range(3):
    c.pens[1].line([(88 + k * 28, 76), (98 + k * 28, 58), (88 + k * 28, 40)], fill=255, width=9, joint='curve')
c = badge['pole']
c.pens[0].rounded_rectangle([94, 22, 162, 234], 20, outline=255, width=9)
for k in range(5):
    c.pens[1].polygon([(104, 76 + k * 34), (152, 46 + k * 34), (152, 62 + k * 34), (104, 92 + k * 34)], fill=255)
c = badge['glass']
c.pens[0].pieslice([76, 4, 180, 148], 0, 180, fill=255)
c.line((.475, .55, .525, .82), 0)
c.pens[0].ellipse([86, 202, 170, 222], fill=255)
c = badge['flower']
for k in range(6):
    c.disc(.5 + .17 * cos(k * pi / 3), .42 + .17 * sin(k * pi / 3), .105, 0)
c.disc(.5, .42, .085, 1)
c.line((.485, .66, .515, .9), 1)
c = badge['train']
c.pens[0].rounded_rectangle([66, 36, 190, 184], 30, fill=255)
c.pens[0].rounded_rectangle([82, 62, 174, 116], 10, fill=0)
for x in (98, 158):
    c.pens[0].ellipse([x - 11, 138, x + 11, 160], fill=0)
c.shape([(-.44, .88), (-.3, .88), (-.12, .48), (-.26, .48)], 0)
c.shape([(.44, .88), (.3, .88), (.12, .48), (.26, .48)], 0)
c = badge['bus']
c.pens[0].rounded_rectangle([54, 44, 202, 196], 18, fill=255)
c.pens[0].rounded_rectangle([70, 66, 186, 126], 8, fill=0)
for x in (84, 172):
    c.pens[0].ellipse([x - 12, 148, x + 12, 172], fill=0)
    c.pens[0].rectangle([x - 13, 190, x + 13, 216], fill=255)
c = badge['record']
c.disc(.5, .5, .41, 0)
c.pens[0].ellipse([86, 86, 170, 170], fill=0)
c.disc(.5, .5, .14, 1, .06)
c = badge['sandwich']
c.text('DELI', 'futura', (.1, .2, .9, .58))
c.line((.14, .66, .86, .69))
c.text('EST. 1931', 'gill', (.2, .75, .8, .87), 1, track=.06)
c = badge['needle']
c.text('A&L', 'didot', (.14, .24, .86, .64))
c.text('TAILORS', 'futura-mid', (.2, .74, .8, .86), 1, track=.1)

# Cinema letterboards, wide for the front and short for the returns.
for name, width, lines in (
    ('feature', 16, ('THE LAST FERRY', 'AND  NIGHT MAIL    7  9  11')), ('feature-side', 8, ('THE LAST', 'FERRY  7  9')),
    ('stage', 16, ('THE HARBOR CITY REVUE', 'TONIGHT AT EIGHT')), ('stage-side', 8, ('HARBOR', 'CITY REVUE')),
):
    board = sign(name, width, 3)
    for k, words in enumerate(lines):
        board.line((.03, .485 + k * .42, .97, .495 + k * .42))
        board.text(words, 'din', (.05, .1 + k * .42, .95, .46 + k * .42), track=.05, stretch=1.5)

for cell in badge.values():
    cell.reduce(3, 3)

board = sign('departures', 8, 8)
board.text('DEPARTURES', 'gill', (.05, .03, .74, .11), 1)
for k, (when, where, gate) in enumerate((
    ('20:04', 'HARBOR', '4'), ('20:11', 'NORTHGATE', '12'), ('20:15', 'RIVERSIDE', '2'), ('20:22', 'OLD MILL', '7'),
    ('20:30', 'WESTFIELD', '9'), ('20:41', 'LAKE SHORE', '1'), ('20:48', 'COASTLINE', '5'), ('21:02', 'SUMMIT', '11'),
)):
    y = .16 + k * .103
    board.line((.04, y + .092, .96, y + .0955))
    board.text(when, 'mono', (.05, y + .012, .2, y + .08))
    board.text(where, 'mono', (.25, y + .012, .25 + .058 * len(where), y + .08))
    board.text(gate, 'mono', (.86, y + .012, .86 + .045 * len(gate), y + .08))

poster = sign('poster-ferry', 4, 6)
poster.disc(.5, .36, .3, 1)
poster.shape([(-1, .1), (1, .1), (.66, .48), (-.72, .48)], 0, y=.48, scale=.43)
poster.line((.36, .4, .6, .53), 0)
poster.line((.43, .26, .5, .41), 0)
poster.text('THE LAST FERRY', 'din', (.08, .74, .92, .85))
poster.text('A PICTURE BY O. HALE', 'gill', (.16, .89, .84, .93), 1)
poster = sign('poster-coast', 4, 6)
for k in range(5):
    poster.pens[1].rectangle([20, 150 + k * 22, 236, 156 + k * 22 + k], fill=255)
poster.disc(.64, .25, .18, 0)
poster.text('COASTLINE', 'futura', (.08, .74, .92, .84))
poster.text('TWO HOURS TO THE SEA', 'futura-mid', (.1, .885, .9, .925), 1)
poster = sign('poster-coffee', 4, 6)
poster.text('GOOD', 'futura-tall', (.1, .07, .9, .3))
poster.text('MORNING', 'futura-tall', (.1, .33, .9, .5))
poster.disc(.5, .7, .24, 1)
poster.disc(.5, .7, .17, 0, .05)
poster = sign('poster-ledger', 4, 6)
poster.text('The City Ledger', 'baskerville', (.07, .05, .93, .15))
poster.line((.07, .175, .93, .183), 0)
poster.text('BRIDGE', 'rockwell', (.08, .22, .92, .37))
poster.text('OPENS', 'rockwell', (.08, .4, .92, .55))
poster.text('AT DAWN', 'rockwell', (.08, .58, .92, .73))
for k in range(5):
    poster.line((.08, .79 + k * .035, .9 - .1 * (k % 3), .8 + k * .035))
for name, lines in (('board-soup', ('TODAY', 'soup', '& bread')), ('board-coffee', ('hot', 'coffee', 'this way')),
                    ('board-noodle', ('拉麺', 'open', 'til 2'))):
    board = sign(name, 4, 6)
    for k, words in enumerate(lines):
        face = 'mincho' if words == '拉麺' else 'chalk'
        board.text(words, face, (.12, .1 + k * .27, .88, .33 + k * .27), int(k == 2))

# Painted advertisements sized for a blank gable.
mural = sign('mural-bread', 8, 8)
mural.frame(.03, .014)
mural.text('Rossi', 'painter', (.1, .1, .9, .47))
mural.text('BREAD', 'futura-tall', (.1, .5, .9, .76), 1)
mural.text('FRESH AT FIVE EVERY MORNING', 'gill', (.1, .82, .9, .89))
mural = sign('mural-tea', 8, 8)
mural.disc(.5, .4, .32, 1)
mural.text('Crane', 'snell', (.08, .2, .92, .58))
mural.text('TEA & COFFEE', 'copper', (.08, .74, .92, .88))


def pack():
    """Put each cell, tallest first, in the highest free place on the unit grid."""
    free = [[True] * COLUMNS for _ in range(ROWS)]
    index = {}
    for name, cell in sorted(signs.items(), key=lambda item: (-item[1].size[1], -item[1].size[0])):
        w, h = (side // UNIT for side in cell.size)
        spots = ((x, y) for y in range(ROWS - h + 1) for x in range(COLUMNS - w + 1)
                 if all(all(row[x:x + w]) for row in free[y:y + h]))
        x, y = next(spots, (None, None))
        if x is None:
            raise ValueError(f'The atlas is full at {name}')
        for row in free[y:y + h]:
            row[x:x + w] = [False] * w
        index[name] = [x, y, w, h]
    return index, 1 - sum(map(sum, free)) / (ROWS * COLUMNS)


index, used = pack()
atlas = Image.new('RGB', (COLUMNS * UNIT, ROWS * UNIT))
for name, (x, y, _, _) in index.items():
    atlas.paste(signs[name].image(), (x * UNIT, y * UNIT))
atlas.save(HERE / 'signs.png', optimize=True)
(HERE / 'signs.json').write_text('{\n' + ',\n'.join(f'  {json.dumps(k)}: {v}' for k, v in index.items()) + '\n}\n')
print(len(index), 'signs,', f'{used:.0%} of the atlas,', (HERE / 'signs.png').stat().st_size // 1024, 'KB')
