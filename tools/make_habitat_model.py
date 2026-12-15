"""Estimate the Jorgensen et al. (2014) pheasant habitat suitability model for
Nebraska from the USDA Cropland Data Layer, and cut map tiles for the app.

Model equation and landscape scales are taken from UNL's Pheasant Habitat
Simulator (github.com/lsw5077/Pheasant-Habitat-Simulator, server.R), built for
Nebraska Game & Parks:
  - ~100 m grid; land-cover shares measured in an ~1 km window for CRP, grass
    and wetland, and an ~5 km window for row crop, small grain and trees.
  - N = exp(3.0666 + standardized terms ... - 0.15981)

CRP (the CDL can't tell CRP from other grass):
  - Walk-in CRP: Game & Parks' Open Fields & Waters "OFW CRP" areas are mapped,
    so those pixels count as 100% CRP.
  - Other CRP: USDA FSA publishes CRP acres by county and practice (not field
    locations). Pheasant-useful practices are summed per county (Grassland CRP
    CP87/CP88 and tree practices are left out), walk-in CRP acres are subtracted,
    and the rest is spread over the county's grass pixels as a CRP share.

Other notes: land cover classes are mapped from CDL codes (see CLASSES below).

Output: tiles/habitat/{z}/{x}/{y}.png (zooms 6-12, 5 classes by statewide
quintile) and data/habitat_meta.json (year, class breaks, CRP summary).

Usage: python make_habitat_model.py <year> <work_dir> <app_dir> [<FSA CRP practices by county .xlsx>]
"""
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request

import numpy as np
import rasterio
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject
from scipy.ndimage import uniform_filter
from shapely.geometry import shape

YEAR, WORK, APP = int(sys.argv[1]), sys.argv[2], sys.argv[3]
FSA_XLSX = sys.argv[4] if len(sys.argv) > 4 else None
COUNTIES = ("https://giscat.ne.gov/enterprise/rest/services/County_Boundaries/FeatureServer/0/query"
            "?where=1%3D1&outFields=Cnty_Name,CountyFIPS&outSR=5070&f=geojson")
OFW_CRP = ("https://services5.arcgis.com/IOshH1zLrIieqrNk/arcgis/rest/services/OFW_2026_2027_QA_Web_Map_View/"
           "FeatureServer/0/query?where=ProgramBou%3D%27OFW%20CRP%27&outFields=OBJECTID&outSR=5070"
           "&resultRecordCount=2000&f=geojson")
# FSA practice columns that give pheasants grassy/wetland cover. Left out: tree practices
# (CP3, CP3A, CP5, CP11, CP16, CP17, CP22, CP31, CP36) and Grassland CRP (CP87, CP88),
# which is haying/grazing land the Berggren Plan says does little for pheasants.
CRP_PRACTICES = ["CP1", "CP2", "CP4D", "CP4B", "CP8", "CP9", "CP10", "CP12", "CP15", "CP18", "CP21",
                 "CP23", "CP23A", "CP24", "CP25", "CP27", "CP28", "CP29", "CP30", "CP33", "CP37", "CP38",
                 "CP39", "CP40", "CP41", "CP42", "CP43", "CP90"]
MAX_CRP_SHARE = 0.9          # never call more than 90% of a county's grass CRP
CDL = "https://pdi.scinet.usda.gov/image/rest/services/CDL_WM/ImageServer/exportImage"
STATE = ("https://giscat.ne.gov/enterprise/rest/services/NebraskaStateBoundary/FeatureServer/0/query"
         "?where=1%3D1&outFields=*&outSR=5070&f=geojson")
CELL = 90.0                 # metres (EPSG:5070, equal-area)
WIN_SMALL = 11              # 11 x 90 m ~ 1 km  (CRP, grass, wetland)
WIN_LARGE = 55              # 55 x 90 m ~ 5 km  (row crop, small grain, trees)
MARGIN = 6000               # extra metres around the state so windows see neighbours
CHUNK = 4000                # max pixels per request side

# CDL codes -> model land-cover classes (others count as "other", not a predictor)
CLASSES = {
    "crop":  [1, 4, 5, 6, 10, 11, 12, 13, 31, 32, 33, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 53],
    "grain": [21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 39, 205, 225, 226, 230, 233, 234, 235, 236, 237, 238, 240, 254],
    "grass": [37, 58, 59, 60, 62, 152, 171, 176, 181],
    "tree":  [63, 141, 142, 143, 190],
    "wet":   [87, 195],
}

# Display classes (statewide quintiles): index -> (label, colour)
DISPLAY = {1: ("Very poor habitat", "3b2a63"), 2: ("Poor habitat", "3b6e8f"), 3: ("Fair habitat", "2a9d8f"),
           4: ("Good habitat", "8cc63f"), 5: ("Great habitat", "fde725")}


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def fetch(url, path=None):
    req = urllib.request.Request(url, headers={"User-Agent": "nebraska-upland-map/1.0"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                data = r.read()
            if path:
                with open(path, "wb") as fh:
                    fh.write(data)
            return data
        except Exception as e:  # noqa: BLE001
            log(f"  retry {attempt + 1} after error: {e}")
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"failed: {url}")


os.makedirs(WORK, exist_ok=True)

# ---------------- state outline ----------------
state = json.loads(fetch(STATE))
geoms = [shape(f["geometry"]) for f in state["features"]]
minx = min(g.bounds[0] for g in geoms) - MARGIN
miny = min(g.bounds[1] for g in geoms) - MARGIN
maxx = max(g.bounds[2] for g in geoms) + MARGIN
maxy = max(g.bounds[3] for g in geoms) + MARGIN
minx, miny = math.floor(minx / CELL) * CELL, math.floor(miny / CELL) * CELL
W, H = int(math.ceil((maxx - minx) / CELL)), int(math.ceil((maxy - miny) / CELL))
maxx, maxy = minx + W * CELL, miny + H * CELL
transform = from_origin(minx, maxy, CELL, CELL)
log(f"grid {W} x {H} at {CELL:.0f} m")

# ---------------- download CDL ----------------
cdl_path = os.path.join(WORK, f"cdl_{YEAR}_ne_90m.tif")
if not os.path.exists(cdl_path):
    cdl = np.zeros((H, W), dtype=np.uint8)
    t = int(time.mktime((YEAR, 1, 1, 0, 0, 0, 0, 0, 0)) - time.timezone) * 1000
    for r0 in range(0, H, CHUNK):
        for c0 in range(0, W, CHUNK):
            h, w = min(CHUNK, H - r0), min(CHUNK, W - c0)
            bx0, by1 = minx + c0 * CELL, maxy - r0 * CELL
            bbox = f"{bx0},{by1 - h * CELL},{bx0 + w * CELL},{by1}"
            q = urllib.parse.urlencode({"bbox": bbox, "bboxSR": 5070, "imageSR": 5070, "size": f"{w},{h}",
                                        "format": "tiff", "pixelType": "U8",
                                        "interpolation": "RSP_NearestNeighbor", "time": t, "f": "image"})
            part = os.path.join(WORK, f"part_{r0}_{c0}.tif")
            log(f"  downloading block row {r0} col {c0} ({w} x {h})")
            fetch(f"{CDL}?{q}", part)
            with rasterio.open(part) as ds:
                cdl[r0:r0 + h, c0:c0 + w] = ds.read(1)[:h, :w]
    with rasterio.open(cdl_path, "w", driver="GTiff", width=W, height=H, count=1, dtype="uint8",
                       crs="EPSG:5070", transform=transform, compress="deflate") as dst:
        dst.write(cdl, 1)
else:
    log("CDL already downloaded, reusing")
    with rasterio.open(cdl_path) as ds:
        cdl = ds.read(1)

# ---------------- CRP: walk-in CRP (mapped) + county estimates ----------------
PIX_ACRES = CELL * CELL / 4046.8564224
is_grass = np.isin(cdl, CLASSES["grass"])
ofw = np.zeros((H, W), dtype=bool)
crp_pix = np.zeros((H, W), dtype=np.float32)       # CRP share of each pixel
grass_pix = is_grass.astype(np.float32)            # non-CRP grass share of each pixel
crp_summary = {"used": False}

ofw_fc = json.loads(fetch(OFW_CRP))
ofw_geoms = [shape(f["geometry"]) for f in ofw_fc["features"] if f.get("geometry")]
if ofw_geoms:
    ofw = rasterize([(g, 1) for g in ofw_geoms], out_shape=(H, W), transform=transform, fill=0, dtype="uint8") == 1
crp_pix[ofw] = 1.0
grass_pix[ofw] = 0.0
log(f"walk-in CRP: {len(ofw_geoms)} areas, {ofw.sum() * PIX_ACRES:,.0f} acres")

if FSA_XLSX:
    import openpyxl  # noqa: E402
    import re  # noqa: E402
    rows = list(openpyxl.load_workbook(FSA_XLSX, read_only=True, data_only=True).worksheets[0].iter_rows(values_only=True))
    # Practice codes sit in the two header rows; build column -> code.
    hdr = [" ".join(str(x or "") for x in pair) for pair in zip(rows[3], rows[4])]
    col_code = {}
    for i, h in enumerate(hdr):
        m = re.findall(r"\((CP\d+[A-Z]?)(?:&CP\d+)?\)", h.replace("\n", " "))
        if m:
            col_code[i] = m[-1]
    use_cols = [i for i, c in col_code.items() if c in CRP_PRACTICES]
    fsa = {}
    for r in rows:
        if r and r[1] == "NEBRASKA" and isinstance(r[0], (int, float)):
            fsa[int(r[0]) % 1000] = sum(float(r[i] or 0) for i in use_cols)
    log(f"FSA: {len(fsa)} counties, {sum(fsa.values()):,.0f} pheasant-useful CRP acres "
        f"(practices used: {sorted(set(col_code[i] for i in use_cols))})")

    counties = json.loads(fetch(COUNTIES))["features"]
    cgeo = [(shape(f["geometry"]), int(str(f["properties"]["CountyFIPS"])[-3:])) for f in counties]
    cid = rasterize(cgeo, out_shape=(H, W), transform=transform, fill=0, dtype="int32")
    shares = {}
    for fips, crp_acres in fsa.items():
        in_c = cid == fips
        remaining = max(0.0, crp_acres - (ofw & in_c).sum() * PIX_ACRES)
        grass_acres = (is_grass & ~ofw & in_c).sum() * PIX_ACRES
        f = min(MAX_CRP_SHARE, remaining / grass_acres) if grass_acres > 0 else 0.0
        shares[fips] = round(f, 4)
        sel = in_c & is_grass & ~ofw
        crp_pix[sel] = f
        grass_pix[sel] = 1.0 - f
    vals = sorted(shares.values())
    log(f"county CRP share of grass: median {vals[len(vals) // 2]:.1%}, max {vals[-1]:.1%}")
    crp_summary = {"used": True, "fsa_file": os.path.basename(FSA_XLSX),
                   "fsa_acres": round(sum(fsa.values())), "ofw_crp_acres": round(ofw.sum() * PIX_ACRES),
                   "county_share_of_grass": shares}
    del cid

# ---------------- landscape shares ----------------
def share(codes, win):
    m = np.isin(cdl, codes) & ~ofw                 # walk-in CRP pixels count only as CRP
    return uniform_filter(m.astype(np.float32), size=win, mode="nearest")

log("computing landscape shares")
grass = uniform_filter(grass_pix, size=WIN_SMALL, mode="nearest")
crp = uniform_filter(crp_pix, size=WIN_SMALL, mode="nearest")
del grass_pix, crp_pix
wet = share(CLASSES["wet"], WIN_SMALL)
crop = share(CLASSES["crop"], WIN_LARGE)
grain = share(CLASSES["grain"], WIN_LARGE)
tree = share(CLASSES["tree"], WIN_LARGE)

# ---------------- Jorgensen et al. 2014 equation (from the Habitat Simulator) ----------------
log("applying model")
eta = (3.0666
       + ((-0.54781 * tree) - (-0.54781 * 0.06301747)) / 0.053441
       + ((0.131763 * tree * tree) - (0.131763 * 0.00682374)) / 0.00918277
       + ((0.511138 * crop) - (0.511138 * 0.25670848)) / 0.20208898
       + ((-0.05282 * crop * crop) - (-0.05282 * 0.10669046)) / 0.16528966
       + (-4.6611202 * crop * crop * crop)
       + ((0.133586 * grass) - (0.133586 * 0.47500357)) / 0.21036192
       + ((0.226327 * crp) - (0.226327 * 0.11351257)) / 0.14869116
       + ((0.451256 * grain) - (0.451256 * 0.07708618)) / 0.06580207
       + ((-0.04344 * grain * grain) - (-0.04344 * 0.01026702)) / 0.016885
       + (-6.849455 * grain * grain * grain)
       + ((-0.10249 * wet) - (-0.10249 * 0.02997624)) / 0.07880755
       + (-0.15981 * 1))
N = np.exp(eta).astype(np.float32)
del grass, wet, crp, crop, grain, tree, eta

# Mask to Nebraska and to land (open water / developed are not habitat).
inside = rasterize([(g, 1) for g in geoms], out_shape=(H, W), transform=transform, fill=0, dtype="uint8")
water_dev = np.isin(cdl, [111, 121, 122, 123, 124])
valid = (inside == 1) & (cdl > 0)
N[~valid] = np.nan

breaks = np.nanpercentile(N[valid & ~water_dev], [20, 40, 60, 80]).tolist()
log(f"quintile breaks: {[round(b, 2) for b in breaks]}; median N {np.nanmedian(N):.2f}")

# ---------------- to Web Mercator zoom-12 grid ----------------
R = 6378137.0
WORLD, ORIGIN, MAX_Z, MIN_Z = 2 * math.pi * R, math.pi * R, 12, 6
res = WORLD / (256 * 2 ** MAX_Z)
from rasterio.warp import transform_bounds  # noqa: E402
west, south, east, north = transform_bounds("EPSG:5070", "EPSG:3857", minx, miny, maxx, maxy)
tx0, tx1 = int(math.floor((west + ORIGIN) / (256 * res))), int(math.ceil((east + ORIGIN) / (256 * res)))
ty0, ty1 = int(math.floor((ORIGIN - north) / (256 * res))), int(math.ceil((ORIGIN - south) / (256 * res)))
MW, MH = (tx1 - tx0) * 256, (ty1 - ty0) * 256
dst_transform = from_origin(tx0 * 256 * res - ORIGIN, ORIGIN - ty0 * 256 * res, res, res)
log(f"reprojecting to Web Mercator {MW} x {MH}")
merc = np.full((MH, MW), np.nan, dtype=np.float32)
reproject(source=N, destination=merc, src_transform=transform, src_crs="EPSG:5070", src_nodata=np.nan,
          dst_transform=dst_transform, dst_crs="EPSG:3857", dst_nodata=np.nan, resampling=Resampling.bilinear)
cls = np.zeros((MH, MW), dtype=np.uint8)
ok = ~np.isnan(merc)
cls[ok] = (np.digitize(merc[ok], breaks) + 1).astype(np.uint8)
del merc

# ---------------- tiles ----------------
out = os.path.join(APP, "tiles", "habitat")
pal = [0, 0, 0] * 256
for k, (_, hexc) in DISPLAY.items():
    pal[k * 3:k * 3 + 3] = [int(hexc[i:i + 2], 16) for i in (0, 2, 4)]
gx0, gy0, count = tx0 * 256, ty0 * 256, 0
for z in range(MAX_Z, MIN_Z - 1, -1):
    f = 2 ** (MAX_Z - z)
    span = 256 * f
    n_z = 0
    for x in range(gx0 // span, (gx0 + MW - 1) // span + 1):
        for y in range(gy0 // span, (gy0 + MH - 1) // span + 1):
            ax0, ay0 = x * span - gx0, y * span - gy0
            sx0, sy0 = max(ax0, 0), max(ay0, 0)
            sx1, sy1 = min(ax0 + span, MW), min(ay0 + span, MH)
            if sx1 <= sx0 or sy1 <= sy0:
                continue
            win = np.zeros((span, span), dtype=np.uint8)
            win[sy0 - ay0:sy1 - ay0, sx0 - ax0:sx1 - ax0] = cls[sy0:sy1, sx0:sx1]
            tile = win[::f, ::f] if f > 1 else win
            if not tile.any():
                continue
            d = os.path.join(out, str(z), str(x))
            os.makedirs(d, exist_ok=True)
            img = Image.fromarray(np.ascontiguousarray(tile), mode="P")
            img.putpalette(pal)
            img.save(os.path.join(d, f"{y}.png"), optimize=True, transparency=0)
            n_z += 1
    count += n_z
    log(f"zoom {z}: {n_z} tiles")

meta = {"year": YEAR, "breaks": breaks, "classes": {k: {"label": v[0], "color": v[1]} for k, v in DISPLAY.items()},
        "model": "Jorgensen et al. 2014 via UNL Pheasant Habitat Simulator",
        "crp": crp_summary}
os.makedirs(os.path.join(APP, "data"), exist_ok=True)
with open(os.path.join(APP, "data", "habitat_meta.json"), "w") as fh:
    json.dump(meta, fh, indent=1)
total = sum(os.path.getsize(os.path.join(r, fn)) for r, _, fs in os.walk(out) for fn in fs)
log(f"done: {count} tiles, {total / 1048576:.1f} MB")
