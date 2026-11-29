"""Builds nordvik-dots.woff: a tiny font whose every glyph is a filled disc.

The targets' password fields are text inputs shown as dots with this font (`.masked` in each target's
stylesheet). `-webkit-text-security` would also draw dots, but Safari treats a field with that style as a
password field and offers its password AutoFill over the sign-in. A font has no such side effect.

Needs fontTools (`pip install fonttools`). Only rerun it to change the design; the output is committed and
copied next to each target's stylesheet (test/unit/masked-font.test.ts checks the copies are identical).

    python3 vendor/fonts/make-dots-font.py vendor/fonts/nordvik-dots.woff
"""
import math
import sys

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

UPM = 1000
ADVANCE = 560
RADIUS = 190
CENTRE = (ADVANCE // 2, 330)
SEGMENTS = 8


def disc():
    """A circle as 8 quadratic segments: on-curve points on the circle, off-curve points at the tangent corners."""
    pen = TTGlyphPen(None)
    k = 1 / math.cos(math.pi / SEGMENTS)
    pts = []
    for i in range(SEGMENTS):
        a = 2 * math.pi * i / SEGMENTS
        pts.append(("on", CENTRE[0] + RADIUS * math.cos(a), CENTRE[1] + RADIUS * math.sin(a)))
        b = a + math.pi / SEGMENTS
        pts.append(("off", CENTRE[0] + RADIUS * k * math.cos(b), CENTRE[1] + RADIUS * k * math.sin(b)))
    pts.reverse()  # TrueType outer contours run clockwise
    point = lambda p: (round(p[1]), round(p[2]))
    pen.moveTo(point(pts[0]))
    i = 1
    while i < len(pts):
        if pts[i][0] == "off":
            pen.qCurveTo(point(pts[i]), point(pts[(i + 1) % len(pts)]))
            i += 2
        else:
            pen.lineTo(point(pts[i]))
            i += 1
    pen.closePath()
    return pen.glyph()


# Basic Latin, Latin-1 and Latin Extended-A (Swedish letters included), dashes, quotes and the euro sign.
codes = list(range(0x20, 0x7F)) + list(range(0xA0, 0x180)) + [0x2013, 0x2014, 0x2018, 0x2019, 0x20AC]
fb = FontBuilder(UPM, isTTF=True)
fb.setupGlyphOrder([".notdef", "dot"])
fb.setupCharacterMap({c: "dot" for c in codes})
fb.setupGlyf({".notdef": disc(), "dot": disc()})
fb.setupHorizontalMetrics({".notdef": (ADVANCE, 0), "dot": (ADVANCE, 0)})
fb.setupHorizontalHeader(ascent=900, descent=-200)
fb.setupNameTable({"familyName": "Nordvik Dots", "styleName": "Regular"})
fb.setupOS2(sTypoAscender=900, sTypoDescender=-200, usWinAscent=900, usWinDescent=200)
fb.setupPost()
fb.font.recalcTimestamp = False  # the same bytes every run
fb.font["head"].created = fb.font["head"].modified = 0
fb.font.flavor = "woff"
fb.save(sys.argv[1])
