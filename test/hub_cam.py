"""Read the positive LCEDA copper subset emitted for WishPCB bench boards.

No design snapshot or application router is imported. Coordinates are in mm.
The input dialect is deliberate: unknown apertures, macros, scale,
transformations, regions or polarities are errors, never skipped graphics.
Tested with Shapely 2.0.7 and GEOS. See the Ucamco Gerber specification
https://www.ucamco.com/en/gerber/downloads/ for D01, D02, D03 and G36/G37.
"""
from collections import Counter
from math import atan2, ceil, cos, dist, hypot, pi, sin
import re
from shapely import Point, LineString, Polygon, box, union_all

PLOT = re.compile(r'G0([123])X(-?\d+)Y(-?\d+)(?:I(-?\d+)J(-?\d+))?D0([123])\*')
ADD = re.compile(r'%ADD(\d+)(C|R),(\d+(?:\.\d+)?)(?:X(\d+(?:\.\d+)?))?\*%')
SIDES = 48  # segments per quadrant, largest radius 1.6 mm
SCALE = 100000


class BoardError(ValueError):
    pass


def require(ok, message):
    if not ok:
        raise BoardError(message)


def disk(xy, diameter):
    return Point(xy).buffer(diameter / 2, quad_segs=SIDES)


def arc(start, end, offset, clockwise):
    center = start[0] + offset[0], start[1] + offset[1]
    radius = hypot(*offset)
    require(0 < radius < 500 and abs(dist(center, end) - radius) < .0001,
            f"invalid arc {start} {end} {offset}")
    a = atan2(-offset[1], -offset[0])
    b = atan2(end[1] - center[1], end[0] - center[0])
    sweep = (a - b if clockwise else b - a) % (2 * pi)
    sweep = (sweep or 2 * pi) * (-1 if clockwise else 1)
    n = max(2, ceil(abs(sweep) * max(2 * SIDES / pi, (radius / .0008) ** .5)))
    vertices = [(center[0] + radius * cos(a + sweep * i / n),
                 center[1] + radius * sin(a + sweep * i / n)) for i in range(1, n)]
    return vertices + [end]


def region(path):
    require(len(path) >= 4 and path[0] == path[-1], "unclosed G36 contour")
    p = Polygon(path)
    if p.is_valid:
        return p
    # LCEDA encodes holes with a walk out and back along the same zero-area
    # bridge. Accept only split paths whose area is conserved after removing
    # those bridges. Never accept a bow-tie or erase a reversed filled island.
    edges = Counter(zip(path, path[1:]))
    require(any(edges[b, a] and a != b for a, b in edges), "unsupported G36 cut")
    filled = p.buffer(0)
    require(filled.is_valid and not filled.is_empty and abs(filled.area - p.area) < 1e-5,
            "invalid area after G36 cut")
    return filled


def plot(data):
    lines = [s.strip() for s in data.splitlines() if s.strip() and not s.startswith("G04 ")]
    require(lines[:2] == ["%FSLAX45Y45*%", "%MOMM*%"] and lines[-1] == "M02*",
            "unsupported Gerber format")
    apertures, shapes = {}, []
    tool = previous = path = None
    multi = False
    for line in lines[2:-1]:
        if match := ADD.fullmatch(line):
            number, form, a, b = match.groups()
            require(number not in apertures and (form == 'C') == (b is None), "aperture")
            apertures[number] = form, float(a), float(b or a)
            continue
        if match := re.fullmatch(r'G54D(\d+)\*', line):
            tool = apertures[match[1]]
            continue
        if line == 'G75*':
            multi = True
            continue
        if line == 'G36*':
            require(path is None, "nested region")
            path = []
            continue
        if line == 'G37*':
            require(path is not None, "missing region")
            shapes.append(region(path))
            path = None
            continue
        match = PLOT.fullmatch(line)
        require(match, f"unsupported primitive {line[:65]}")
        mode, u, v, i, j, action = match.groups()
        xy = x, y = int(u) / SCALE, int(v) / SCALE
        require((mode == '1') == (i is None) and (mode == '1' or multi and action == '1'), "arc mode")
        if action == '2':
            if path is not None:
                require(not path, "multiple contours not supported")
                path.append(xy)
        elif action == '3':
            require(path is None and tool, "flash without aperture")
            form, w, h = tool
            shapes.append(disk(xy, w) if form == 'C' else box(x - w / 2, y - h / 2, x + w / 2, y + h / 2))
        else:
            require(previous is not None, "trace without origin")
            vertices = [xy] if mode == '1' else arc(previous, xy, (int(i) / SCALE, int(j) / SCALE), mode == '2')
            if path is not None:
                require(path, "contour without move")
                path.extend(vertices)
            else:
                require(tool and tool[0] == 'C', "stroke without round aperture")
                shapes.append(LineString([previous, *vertices]).buffer(tool[1] / 2, quad_segs=SIDES))
        previous = xy
    require(path is None and shapes, "incomplete layer")
    return union_all(shapes)


def holes(data, plated):
    lines = [s.strip() for s in data.splitlines() if s.strip()]
    header = ';TYPE=' + ('PLATED' if plated else 'NON_PLATED')
    require(header in lines and "METRIC,LZ,0000.00000" in lines and "G90" in lines and
            lines[-1] == "M30", "unsupported Excellon format " + lines[0])
    tools, locations = {}, {}
    current = None
    for line in lines[:-1]:
        if line.startswith(';') or line in {'M48', 'G05', 'G90', '%', 'METRIC,LZ,0000.00000'}:
            continue
        if match := re.fullmatch(r'T(\d+)C(\d+\.\d+)', line):
            key, d = match.groups()
            require(key not in tools and float(d) > 0, "drill bit")
            tools[key] = float(d)
        elif match := re.fullmatch(r'T(\d+)', line):
            current = tools[match[1]]
        elif match := re.fullmatch(r'X(-?\d+(?:\.\d+)?)Y(-?\d+(?:\.\d+)?)', line):
            pt = tuple(map(float, match.groups()))
            require(current and pt not in locations, "ambiguous location in drill file")
            locations[pt] = current
        else:
            raise BoardError("unknown drill operation " + line)
    require(len(locations) > 0, "empty drill file")
    return locations
