"""Convert the engine's GD&T font to the glyph outlines the local renderer draws.

The engine draws GD&T text with this font: the boxes around datum labels and
control frames, the datum triangle and the characteristic symbols are glyphs.

Requires fontTools. From the repository root:

    python3 scripts/convert-mbd-font.py \
        ../engine/resources/fonts/Y1452018-1Gjd0.ttf \
        src/clientSideScene/localRenderer/mbd/mbdFont.json

Outlines use the three.js typeface command format: m (move), l (line),
q (quadratic: end, control) and b (cubic: end, control 1, control 2), in font
units. Adapted from scripts/convert-mbd-font.py in KittyCAD/viewer.
"""

import argparse
import json
from pathlib import Path

from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont


def number(value):
    return f'{value:g}'


class OutlinePen(BasePen):
    def __init__(self, glyph_set):
        super().__init__(glyph_set)
        self.commands = []

    def emit(self, command, *points):
        self.commands.append(command)
        self.commands.extend(number(v) for point in points for v in point)

    def _moveTo(self, point):
        self.start = point
        self.emit('m', point)

    def _lineTo(self, point):
        self.emit('l', point)

    def _curveToOne(self, control1, control2, end):
        self.emit('b', end, control1, control2)

    def _qCurveToOne(self, control, end):
        self.emit('q', end, control)

    def _closePath(self):
        self.emit('l', self.start)


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', type=Path)
parser.add_argument('output', type=Path)
args = parser.parse_args()

font = TTFont(args.source)
glyph_set = font.getGlyphSet()
glyphs = {}
for codepoint, name in sorted(font.getBestCmap().items()):
    pen = OutlinePen(glyph_set)
    glyph_set[name].draw(pen)
    glyph = {'a': font['hmtx'][name][0]}
    if pen.commands:
        glyph['o'] = ' '.join(pen.commands)
    glyphs[chr(codepoint)] = glyph

hhea = font['hhea']
result = {
    'copyright': font['name'].getDebugName(0),
    'source': 'KittyCAD/engine/resources/fonts/' + args.source.name,
    # FreeType's metrics for this font come from the hhea table.
    'unitsPerEm': font['head'].unitsPerEm,
    'ascender': hhea.ascent,
    'descender': hhea.descent,
    'lineGap': hhea.lineGap,
    'glyphs': glyphs,
}
args.output.parent.mkdir(parents=True, exist_ok=True)
args.output.write_text(json.dumps(result, ensure_ascii=True, separators=(',', ':')) + '\n')
