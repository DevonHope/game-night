"""Build Transit Lines city maps from OpenStreetMap water data.

For every city in cities.json: fetch water features around the centre from the
Overpass API (cached under .cache/), rasterise them, and write a 128 x 128
water grid (16 km) to public/solo/transit/maps/cities/<id>.json plus index.json.
Each file also gets an outer ring: a 160 x 160 grid of 250 m cells (40 km) centred
on the map, which the game grows into once the first 16 km are full.

Usage (from this folder, see README.md for the Docker one-liner):
    python build.py                 # all cities (map and outer ring)
    python build.py london paris    # only these ids (index.json still covers all files)
    python build.py --outer         # add outer rings to map files that have none
"""
import argparse, base64, gzip, hashlib, json, math, os, sys, time

import numpy as np
import requests
from scipy import ndimage
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache", "overpass")
OUT = os.path.normpath(os.path.join(HERE, "..", "..", "public", "solo", "transit", "maps", "cities"))
UA = "game-night-citymaps/1.0 (self-hosted hobby game)"
# public Overpass servers; a failed try moves on to the next one
ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter",
             "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]

KM = 16                    # map side
GRID = 128                 # output cells per side
SUB = 4                    # hi-res pixels per cell
PX_M = KM * 1000 / (GRID * SUB)  # 31.25 m per hi-res pixel
NUDGE_KM = 4               # how far the centre may move to get more land in the middle
FULL_KM = KM + 2 * NUDGE_KM
FULL = int(round(FULL_KM * 1000 / PX_M))  # 768 hi-res pixels: map plus nudge margin
QUERY_HALF_KM = FULL_KM / 2 + 0.5
KM_PER_DEG = 111.32

# Outer ring: each cell is 2 x 2 map cells, so the game can merge it with the map
OUTER_GRID = 160                               # cells per side (250 m each)
OUTER_KM = KM * OUTER_GRID * 2 / GRID          # 40 km
OUTER_PX_M = OUTER_KM * 1000 / (OUTER_GRID * SUB)  # 62.5 m per hi-res pixel
OUTER_MARGIN_KM = 2                            # extra around it so coastlines classify sea/land
OUTER_TILES = 2                                # fetched as 2 x 2 boxes about the size of a map query

START_F = 0.52             # the engine places the first stations in the middle 52%
MID_A = round(GRID * (1 - START_F) / 2)
MID_B = GRID - MID_A
NUDGE_BELOW = 0.50         # nudge when the middle has less land than this
NUDGE_GOAL = 0.60          # ... to the nearest spot with at least this much
FLAG_BELOW = 0.45          # report maps still under this

RIVER_WIDE_M = 45          # river stretches this wide (from their area polygon) are drawn
RIVER_GAP_M = 1500         # bridge over gaps up to this long between wide stretches
RIVER_MIN_RUN_M = 400      # shorter kept stretches are dropped
RIVER_TAG_MIN_M = 40       # rivers with no polygon are drawn if their width tag says this
RIVER_RADIUS_M = 140.625   # drawn half-width: 281 m wide = ~2.25 map cells
MIN_WATER_CELLS = 10       # smaller water blobs (ponds) are removed
MIN_LAND_CELLS = 6         # smaller land specks are flooded
STRAY_COAST_KM = 5         # coastline that is only closed loops shorter than this in all is a tagging mistake

QUERY = """[out:json][timeout:180];
(
  way["natural"="water"]["intermittent"!="yes"]["covered"!="yes"]({bb});
  relation["natural"="water"]["intermittent"!="yes"]({bb});
  way["waterway"~"^(riverbank|dock)$"]({bb});
  relation["waterway"~"^(riverbank|dock)$"]({bb});
  way["landuse"="reservoir"]["intermittent"!="yes"]({bb});
  relation["landuse"="reservoir"]({bb});
  way["natural"="coastline"]({bb});
  way["waterway"="river"]["intermittent"!="yes"]["tunnel"!~"^(yes|culvert|flooded)$"]({bb});
);
out geom;"""


# ---------------------------------------------------------------- Overpass
PRIMARY = 0  # the server asked first (--endpoint), so parallel runs share the work


def overpass(city_id, lat, lon, log):
    dlat = QUERY_HALF_KM / KM_PER_DEG
    dlon = QUERY_HALF_KM / (KM_PER_DEG * math.cos(math.radians(lat)))
    return overpass_bbox(city_id, (lat - dlat, lon - dlon, lat + dlat, lon + dlon), log)


def overpass_bbox(name, box, log):
    """Water features in box = (south, west, north, east), cached by the query text."""
    bb = ",".join(f"{v:.5f}" for v in box)
    q = QUERY.format(bb=bb)
    key = hashlib.sha1(q.encode()).hexdigest()[:10]
    path = os.path.join(CACHE, f"{name}-{key}.json.gz")
    if os.path.exists(path):
        with gzip.open(path, "rt") as f:
            return json.load(f)
    os.makedirs(CACHE, exist_ok=True)
    delay = 10
    for attempt in range(12):
        url = ENDPOINTS[(PRIMARY + attempt) % len(ENDPOINTS)]
        try:
            r = requests.post(url, data={"data": q}, headers={"User-Agent": UA}, timeout=240)
            if r.status_code == 200:
                data = r.json()
                remark = data.get("remark", "")
                if "error" not in remark.lower():
                    with gzip.open(path + ".tmp", "wt") as f:
                        json.dump(data, f)
                    os.replace(path + ".tmp", path)
                    time.sleep(3)  # be polite between requests
                    return data
                log(f"  overpass remark: {remark[:120]}")
            else:
                log(f"  overpass HTTP {r.status_code} from {url}")
        except (requests.RequestException, ValueError) as e:
            log(f"  overpass error {type(e).__name__}: {str(e)[:120]}")
        time.sleep(delay)
        delay = min(delay * 2, 120)
    raise RuntimeError("Overpass failed after retries")


# ---------------------------------------------------------------- geometry
class Frame:
    """Local equirectangular projection onto a hi-res pixel grid of `n` pixels covering `km`."""
    def __init__(self, lat, lon, km, n):
        self.lat, self.lon, self.km, self.n = lat, lon, km, n
        self.cos = math.cos(math.radians(lat))

    def px(self, pts):  # pts: (N,2) array of (lat, lon) -> (N,2) array of (col, row)
        x = (pts[:, 1] - self.lon) * self.cos * KM_PER_DEG
        y = (pts[:, 0] - self.lat) * KM_PER_DEG
        s = self.n / self.km
        return np.stack([(x + self.km / 2) * s, (self.km / 2 - y) * s], axis=1)

    def latlon(self, col, row):
        s = self.n / self.km
        x = col / s - self.km / 2
        y = self.km / 2 - row / s
        return self.lat + y / KM_PER_DEG, self.lon + x / (self.cos * KM_PER_DEG)


def geom(g):
    return np.array([(p["lat"], p["lon"]) for p in g if p], dtype=np.float64)


def segments(pts):  # (N,2) -> (N-1,4) x0,y0,x1,y1
    return np.concatenate([pts[:-1], pts[1:]], axis=1) if len(pts) >= 2 else np.zeros((0, 4))


def fill_evenodd(segs, n):
    """Even-odd scanline fill of all edges (any number of rings) onto an n x n grid."""
    mask = np.zeros((n, n), dtype=bool)
    if len(segs) == 0:
        return mask
    x0, y0, x1, y1 = segs.T
    ymin, ymax = np.minimum(y0, y1), np.maximum(y0, y1)
    rlo = np.clip(np.ceil(ymin - 0.5), 0, n).astype(np.int64)
    rhi = np.clip(np.ceil(ymax - 0.5) - 1, -1, n - 1).astype(np.int64)
    cnt = np.maximum(rhi - rlo + 1, 0)
    keep = cnt > 0
    if not keep.any():
        return mask
    x0, y0, x1, y1, rlo, cnt = x0[keep], y0[keep], x1[keep], y1[keep], rlo[keep], cnt[keep]
    idx = np.repeat(np.arange(len(cnt)), cnt)
    start = np.repeat(np.cumsum(cnt) - cnt, cnt)
    rows = rlo[idx] + (np.arange(len(idx)) - start)
    yc = rows + 0.5
    t = (yc - y0[idx]) / (y1[idx] - y0[idx])
    xc = x0[idx] + t * (x1[idx] - x0[idx])
    cols = np.clip(np.ceil(xc - 0.5), 0, n).astype(np.int64)
    r0, r1 = rows.min(), rows.max() + 1
    acc = np.bincount((rows - r0) * (n + 1) + cols, minlength=(r1 - r0) * (n + 1)).reshape(r1 - r0, n + 1)
    mask[r0:r1] = (np.cumsum(acc, axis=1)[:, :n] & 1).astype(bool)
    return mask


def sample_lines(segs, n, step=0.35):
    """Points along segments every `step` px, limited to segments touching the grid."""
    if len(segs) == 0:
        return np.zeros((0, 2))
    x0, y0, x1, y1 = segs.T
    vis = ~(((x0 < 0) & (x1 < 0)) | ((x0 >= n) & (x1 >= n)) | ((y0 < 0) & (y1 < 0)) | ((y0 >= n) & (y1 >= n)))
    segs = segs[vis]
    if len(segs) == 0:
        return np.zeros((0, 2))
    x0, y0, x1, y1 = segs.T
    k = np.ceil(np.hypot(x1 - x0, y1 - y0) / step).astype(np.int64) + 1
    idx = np.repeat(np.arange(len(k)), k)
    start = np.repeat(np.cumsum(k) - k, k)
    t = (np.arange(len(idx)) - start) / np.maximum(k[idx] - 1, 1)
    return np.stack([x0[idx] + t * (x1[idx] - x0[idx]), y0[idx] + t * (y1[idx] - y0[idx])], axis=1)


def plot(mask, pts):
    c = np.floor(pts[:, 0]).astype(np.int64); r = np.floor(pts[:, 1]).astype(np.int64)
    n = mask.shape[0]
    ok = (c >= 0) & (c < n) & (r >= 0) & (r < n)
    mask[r[ok], c[ok]] = True


# ---------------------------------------------------------------- features
def is_area(tags):
    return (tags.get("natural") == "water" or tags.get("waterway") in ("riverbank", "dock")
            or tags.get("landuse") == "reservoir")


def ring_ok(paths):
    """True when the way pieces close into rings (every endpoint used an even number of times)."""
    ends = {}
    for p in paths:
        if len(p) < 2:
            continue
        if p[0][0] == p[-1][0] and p[0][1] == p[-1][1]:
            continue
        for q in (p[0], p[-1]):
            k = (round(q[0], 7), round(q[1], 7))
            ends[k] = ends.get(k, 0) + 1
    return all(v % 2 == 0 for v in ends.values())


def parse(data):
    areas, coast, rivers, broken = [], [], [], 0
    for el in data["elements"]:
        tags = el.get("tags", {})
        if el["type"] == "way":
            if "geometry" not in el:
                continue
            pts = geom(el["geometry"])
            if tags.get("natural") == "coastline":
                coast.append(pts)
            elif tags.get("waterway") == "river" and not is_area(tags):
                w = tags.get("width", "").replace("m", "").strip()
                try:
                    w = float(w)
                except ValueError:
                    w = 0.0
                rivers.append((pts, w, tags.get("name", "")))
            elif is_area(tags):
                if len(pts) >= 4 and pts[0][0] == pts[-1][0] and pts[0][1] == pts[-1][1]:
                    areas.append([pts])
        elif el["type"] == "relation" and is_area(tags):
            paths = [geom(m["geometry"]) for m in el.get("members", [])
                     if m.get("type") == "way" and m.get("geometry") and m.get("role") in ("outer", "inner", "")]
            paths = [p for p in paths if len(p) >= 2]
            if not paths:
                continue
            if not ring_ok(paths):
                broken += 1
                continue
            areas.append(paths)
    return areas, coast, chain_rivers(rivers), broken


def chain_rivers(rivers):
    """Join river ways that continue one another (same name, end meets start), so gaps
    between wide stretches can be bridged across way splits."""
    key = lambda q: (round(q[0], 7), round(q[1], 7))
    out, by_name = [], {}
    for r in rivers:
        (by_name.setdefault(r[2], []) if r[2] else out).append(r)
    for name, rs in by_name.items():
        starts = {}
        for i, r in enumerate(rs):
            starts.setdefault(key(r[0][0]), []).append(i)
        ends = {key(r[0][-1]) for r in rs}
        used = [False] * len(rs)
        order = sorted(range(len(rs)), key=lambda i: key(rs[i][0][0]) in ends)  # chain heads first
        for i in order:
            if used[i]:
                continue
            used[i] = True
            pts, w = [rs[i][0]], rs[i][1]
            while True:
                nxt = [j for j in starts.get(key(pts[-1][-1]), []) if not used[j]]
                if not nxt:
                    break
                used[nxt[0]] = True
                pts.append(rs[nxt[0]][0][1:])
                w = max(w, rs[nxt[0]][1])
            out.append((np.concatenate(pts), w, name))
    return out


# ---------------------------------------------------------------- rasterise
def stray_coast(fr, coast, px_m):
    """True when the only coastline here is a few small closed loops: an inland outline
    tagged natural=coastline by mistake (a market near Tehran flooded all of Karaj's ring).
    Real sea coast runs on for kilometres, and Overpass returns whole ways, so it is never
    this short; small real islands come with the mainland coast around them."""
    closed = all(len(p) > 2 and np.allclose(p[0], p[-1]) for p in coast)
    km = sum(np.hypot(s[:, 2] - s[:, 0], s[:, 3] - s[:, 1]).sum() for s in (segments(fr.px(p)) for p in coast)) * px_m / 1000
    return closed and km < STRAY_COAST_KM


def rasterise(fr, areas, coast, rivers, px_m=PX_M):
    n = fr.n
    water = np.zeros((n, n), dtype=bool)
    for paths in areas:
        segs = np.concatenate([segments(fr.px(p)) for p in paths])
        xs, ys = segs[:, [0, 2]], segs[:, [1, 3]]
        if xs.min() >= n or ys.max() < 0 or ys.min() >= n or xs.max() < 0:
            continue
        water |= fill_evenodd(segs, n)

    # Sea: coastlines split the grid into regions; OSM keeps land on the left of the way,
    # water on the right, so each region is voted sea or land by samples beside the line.
    sea = np.zeros((n, n), dtype=bool)
    csegs = None
    if coast and stray_coast(fr, coast, px_m):
        coast = []
    if coast:
        csegs = np.concatenate([segments(fr.px(p)) for p in coast])
        barrier = np.zeros((n, n), dtype=bool)
        plot(barrier, sample_lines(csegs, n))
        labels, nl = ndimage.label(~barrier)
        x0, y0, x1, y1 = csegs.T
        L = np.hypot(x1 - x0, y1 - y0)
        good = L > 1e-9
        x0, y0, x1, y1, L = x0[good], y0[good], x1[good], y1[good], L[good]
        m = np.maximum(1, np.round(L / 2)).astype(np.int64)
        idx = np.repeat(np.arange(len(m)), m)
        start = np.repeat(np.cumsum(m) - m, m)
        t = (np.arange(len(idx)) - start + 0.5) / m[idx]
        px = x0[idx] + t * (x1[idx] - x0[idx]); py = y0[idx] + t * (y1[idx] - y0[idx])
        nx = -(y1 - y0)[idx] / L[idx]; ny = (x1 - x0)[idx] / L[idx]  # right-hand normal (row axis points south)
        votes = np.zeros((nl + 1, 2), dtype=np.int64)
        for side, sgn in ((0, 1.0), (1, -1.0)):  # 0 = sea (right), 1 = land (left)
            for off in (1.5, 3.0):
                c = np.floor(px + sgn * off * nx).astype(np.int64); r = np.floor(py + sgn * off * ny).astype(np.int64)
                ok = (c >= 0) & (c < n) & (r >= 0) & (r < n)
                lab = labels[r[ok], c[ok]]
                votes[:, side] += np.bincount(lab, minlength=nl + 1)
        is_sea = votes[:, 0] > votes[:, 1]
        is_sea[0] = False
        sea = is_sea[labels]
        sea |= barrier & ndimage.binary_dilation(sea)

    base = water | sea
    # Rivers: keep the stretches whose area polygon is wide enough, close short gaps
    # (bridges, unmapped bits), and draw them at a minimum playable width. Widths come
    # from the distance between the centreline and the polygon edges (vector, not pixels).
    marks = np.zeros((n, n), dtype=bool)
    if rivers:
        edge_segs = [segments(fr.px(p)) for paths in areas for p in paths]
        if coast:
            edge_segs.append(csegs)
        edge_pts = sample_lines(np.concatenate(edge_segs), n, step=0.25) if edge_segs else np.zeros((0, 2))
        tree = cKDTree(edge_pts) if len(edge_pts) else None
    for pts, wtag, name in rivers:
        p = sample_lines(segments(fr.px(pts)), n, step=1.0)
        if len(p) < 2:
            continue
        c = np.floor(p[:, 0]).astype(np.int64); r = np.floor(p[:, 1]).astype(np.int64)
        inside = (c >= 0) & (c < n) & (r >= 0) & (r < n)
        if not inside.any():
            continue
        if wtag >= RIVER_TAG_MIN_M:
            keep = inside.copy()
        else:
            width = np.zeros(len(p))
            cov = inside.copy()
            cov[inside] = base[r[inside], c[inside]]
            if tree is not None and cov.any():
                width[cov] = 2 * tree.query(p[cov])[0] * px_m
            keep = width >= RIVER_WIDE_M
            idx = np.flatnonzero(keep)
            if len(idx) >= 2:
                for a, g in zip(idx[:-1], np.diff(idx)):
                    if 1 < g <= RIVER_GAP_M / px_m:
                        keep[a:a + g] = True
            # drop short kept runs (a pond-like bulge on a small river)
            edges = np.flatnonzero(np.diff(np.concatenate([[0], keep.astype(np.int8), [0]])))
            for a, b in zip(edges[::2], edges[1::2]):
                if b - a < RIVER_MIN_RUN_M / px_m:
                    keep[a:b] = False
        plot(marks, p[keep & inside])
    if marks.any():
        rad = RIVER_RADIUS_M / px_m
        rr = int(math.ceil(rad))
        yy, xx = np.mgrid[-rr:rr + 1, -rr:rr + 1]
        marks = ndimage.binary_dilation(marks, structure=(xx * xx + yy * yy) <= rad ** 2)
    return base | marks


def to_grid(hi, grid=GRID):
    g = hi.reshape(grid, SUB, grid, SUB).mean(axis=(1, 3)) >= 0.5
    four = ndimage.generate_binary_structure(2, 1)
    lab, nl = ndimage.label(g, structure=four)
    if nl:
        sizes = np.bincount(lab.ravel())
        g &= ~((sizes < MIN_WATER_CELLS)[lab] & (lab > 0))
    lab, nl = ndimage.label(~g, structure=four)
    if nl:
        sizes = np.bincount(lab.ravel())
        g |= (sizes < MIN_LAND_CELLS)[lab] & (lab > 0)
    return g


def mid_land(g):
    return 1.0 - g[MID_A:MID_B, MID_A:MID_B].mean()


def choose_offset(full):
    """Smallest centre shift (multiples of 0.5 km, up to NUDGE_KM) giving enough land mid-map."""
    m = int(round(NUDGE_KM * 1000 / PX_M))
    hi = GRID * SUB
    a, b = MID_A * SUB, MID_B * SUB
    ii = np.pad(full.astype(np.int64).cumsum(0).cumsum(1), ((1, 0), (1, 0)))
    best = None
    step = SUB * 4  # 0.5 km
    for dy in range(-m, m + 1, step):
        for dx in range(-m, m + 1, step):
            d = math.hypot(dx, dy)
            if d > m:
                continue
            r0, c0 = m + dy + a, m + dx + a
            r1, c1 = m + dy + b, m + dx + b
            w = ii[r1, c1] - ii[r0, c1] - ii[r1, c0] + ii[r0, c0]
            land = 1 - w / ((b - a) ** 2)
            key = (0, d, -land) if land >= NUDGE_GOAL else (1, -land, d)
            if best is None or key < best[0]:
                best = (key, dx, dy, land)
    return best[1], best[2]


def encode(g):
    return base64.b64encode(np.packbits(g.astype(np.uint8).ravel()).tobytes()).decode()


def preview(bits):
    """64x64 preview for the picker cards: a 2x2 block is water if at least 2 of its 4 cells are,
    so a river one cell wide survives. Same rule as lib/maps.js previewOf()."""
    g = np.asarray(bits, dtype=np.uint8).reshape(GRID // 2, 2, GRID // 2, 2).sum(axis=(1, 3)) >= 2
    return encode(g)


def build_city(c, log):
    data = overpass(c["id"], c["lat"], c["lon"], log)
    areas, coast, rivers, broken = parse(data)
    fr = Frame(c["lat"], c["lon"], FULL_KM, FULL)
    full = rasterise(fr, areas, coast, rivers)
    m = (FULL - GRID * SUB) // 2
    hi = GRID * SUB
    g = to_grid(full[m:m + hi, m:m + hi])
    lat, lon, note = c["lat"], c["lon"], None
    land0 = mid_land(g)
    if land0 < NUDGE_BELOW:
        dx, dy = choose_offset(full)
        if dx or dy:
            g2 = to_grid(full[m + dy:m + dy + hi, m + dx:m + dx + hi])
            if mid_land(g2) > land0:
                g = g2
                lat, lon = fr.latlon(FULL / 2 + dx, FULL / 2 + dy)
                note = f"nudged {dx * PX_M / 1000:+.1f} km E, {-dy * PX_M / 1000:+.1f} km N (middle land {land0:.0%} -> {mid_land(g):.0%})"
    stats = {"features": len(areas), "coast": len(coast), "rivers": len(rivers), "broken": broken}
    return g, round(lat, 4), round(lon, 4), note, stats


def build_outer(doc, log):
    """The outer ring around a built map: same centre (after any nudge), 250 m cells."""
    lat, lon = doc["lat"], doc["lon"]
    full_km = OUTER_KM + 2 * OUTER_MARGIN_KM
    half = full_km / 2 + 0.5
    dlat = half / KM_PER_DEG
    dlon = half / (KM_PER_DEG * math.cos(math.radians(lat)))
    s0, w0 = lat - dlat, lon - dlon
    step_lat, step_lon = 2 * dlat / OUTER_TILES, 2 * dlon / OUTER_TILES
    pad_lat, pad_lon = 0.3 / KM_PER_DEG, 0.3 / (KM_PER_DEG * math.cos(math.radians(lat)))
    seen, elements = set(), []
    for ty in range(OUTER_TILES):
        for tx in range(OUTER_TILES):
            box = (s0 + ty * step_lat - pad_lat, w0 + tx * step_lon - pad_lon,
                   s0 + (ty + 1) * step_lat + pad_lat, w0 + (tx + 1) * step_lon + pad_lon)
            for el in overpass_bbox(f"{doc['id']}-outer{ty}{tx}", box, log)["elements"]:
                k = (el["type"], el["id"])
                if k not in seen:
                    seen.add(k)
                    elements.append(el)
    areas, coast, rivers, broken = parse({"elements": elements})
    n = int(round(full_km * 1000 / OUTER_PX_M))
    fr = Frame(lat, lon, full_km, n)
    full = rasterise(fr, areas, coast, rivers, px_m=OUTER_PX_M)
    m = (n - OUTER_GRID * SUB) // 2
    g = to_grid(full[m:m + OUTER_GRID * SUB, m:m + OUTER_GRID * SUB], grid=OUTER_GRID)
    return {"km": OUTER_KM, "size": OUTER_GRID, "water": encode(g)}, broken


def write_doc(path, doc):
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(path + ".tmp", path)


def add_outer(path, i, total, log, force=False):
    doc = json.load(open(path, encoding="utf-8"))
    if doc.get("outer") and not force:
        return True
    t1 = time.time()
    try:
        doc["outer"], broken = build_outer(doc, log)
    except Exception as e:  # keep going; report at the end
        log(f"[{i + 1}/{total}] {doc['id']} outer: FAILED {e}")
        return False
    write_doc(path, doc)
    bits = np.unpackbits(np.frombuffer(base64.b64decode(doc["outer"]["water"]), dtype=np.uint8))
    log(f"[{i + 1}/{total}] {doc['id']} outer: water {bits.mean():.0%}"
        f"{f', {broken} broken skipped' if broken else ''} ({time.time() - t1:.1f}s)")
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ids", nargs="*")
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--index-only", action="store_true", help="rewrite index.json from the map files, fetch nothing")
    ap.add_argument("--outer", action="store_true", help="only add outer rings to map files that have none")
    ap.add_argument("--force", action="store_true", help="with --outer: rebuild rings that exist")
    ap.add_argument("--endpoint", type=int, default=0, help="which Overpass server to ask first (index into ENDPOINTS)")
    args = ap.parse_args()
    global PRIMARY
    PRIMARY = args.endpoint
    log = lambda s: print(s, flush=True)
    if args.outer:
        files = sorted(fn for fn in os.listdir(args.out) if fn.endswith(".json") and fn != "index.json"
                       and (not args.ids or fn[:-5] in args.ids))
        t0 = time.time()
        failed = [fn[:-5] for i, fn in enumerate(files)
                  if not add_outer(os.path.join(args.out, fn), i, len(files), log, args.force)]
        print(f"outer done: {len(files) - len(failed)} ok, {len(failed)} failed {failed}, {time.time() - t0:.0f}s", flush=True)
        return
    cities = json.load(open(os.path.join(HERE, "cities.json"), encoding="utf-8"))
    ids = [c["id"] for c in cities]
    assert len(ids) == len(set(ids)), "duplicate ids in cities.json"
    todo = [] if args.index_only else [c for c in cities if not args.ids or c["id"] in args.ids]
    os.makedirs(args.out, exist_ok=True)
    report_path = os.path.join(HERE, "report.json")
    report = json.load(open(report_path)) if os.path.exists(report_path) else {}
    t0 = time.time()
    failed = []
    for i, c in enumerate(todo):
        try:
            t1 = time.time()
            g, lat, lon, note, stats = build_city(c, log)
        except Exception as e:  # keep going; report at the end
            log(f"[{i + 1}/{len(todo)}] {c['id']}: FAILED {e}")
            failed.append(c["id"])
            continue
        doc = {"v": 1, "id": c["id"], "name": c["name"], "country": c["country"], "continent": c["continent"],
               "lat": lat, "lon": lon, "km": KM, "size": GRID, "water": encode(g),
               "attribution": "© OpenStreetMap contributors"}
        path = os.path.join(args.out, c["id"] + ".json")
        write_doc(path, doc)
        if not add_outer(path, i, len(todo), log, force=True):
            failed.append(c["id"])
        ml = mid_land(g)
        report[c["id"]] = {"water": round(float(g.mean()), 3), "mid_land": round(float(ml), 3),
                           "nudge": note, "flag": bool(ml < FLAG_BELOW), **stats}
        log(f"[{i + 1}/{len(todo)}] {c['id']}: water {g.mean():.0%}, middle land {ml:.0%}"
            f"{' ' + note if note else ''}{' FLAG' if ml < FLAG_BELOW else ''} ({time.time() - t1:.1f}s)")
    # index.json covers every city file present
    by_id = {c["id"]: c for c in cities}
    index = []
    for fn in os.listdir(args.out):
        if not fn.endswith(".json") or fn == "index.json":
            continue
        d = json.load(open(os.path.join(args.out, fn), encoding="utf-8"))
        if d["id"] not in by_id:
            print(f"warning: {fn} is not in cities.json", flush=True)
        bits = np.unpackbits(np.frombuffer(base64.b64decode(d["water"]), dtype=np.uint8))
        index.append({"id": d["id"], "name": d["name"], "country": d["country"], "continent": d["continent"],
                      "water": round(float(bits.mean()), 2), "p": preview(bits)})
    import unicodedata
    fold = lambda s: unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    index.sort(key=lambda e: fold(e["name"]))
    with open(os.path.join(args.out, "index.json"), "w", encoding="utf-8") as f:
        f.write("[\n" + ",\n".join(json.dumps(e, ensure_ascii=False) for e in index) + "\n]\n")
    with open(report_path, "w") as f:
        f.write("{\n" + ",\n".join(f"{json.dumps(k)}: {json.dumps(report[k])}" for k in sorted(report)) + "\n}\n")
    print(f"done: {len(todo) - len(failed)} built, {len(failed)} failed {failed}, {len(index)} in index, "
          f"{time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
