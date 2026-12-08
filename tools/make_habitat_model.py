"""Estimate the Jorgensen et al. (2014) pheasant habitat suitability model for
Nebraska from the USDA Cropland Data Layer, and cut map tiles for the app.

Model equation and landscape scales are taken from UNL's Pheasant Habitat
Simulator (github.com/lsw5077/Pheasant-Habitat-Simulator, server.R), built for
Nebraska Game & Parks:
  - ~100 m grid; land-cover shares measured in an ~1 km window for CRP, grass
    and wetland, and an ~5 km window for row crop, small grain and trees.
  - N = exp(3.0666 + standardized terms ... - 0.15981)

Differences from the official model (documented in the app):
  - USDA CDL can't separate CRP from other grass, so CRP = 0 and all grass is "grass".
  - Land cover classes are mapped from CDL codes (see CLASSES below).

Output: tiles/habitat/{z}/{x}/{y}.png (zooms 6-12, 5 classes by statewide
quintile) and data/habitat_meta.json (year, class breaks).

Usage: python make_habitat_model.py <year> <work_dir> <app_dir>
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
DISPLAY = {1: ("Very low", "3b2a63"), 2: ("Low", "3b6e8f"), 3: ("Moderate", "2a9d8f"),
           4: ("High", "8cc63f"), 5: ("Very high", "fde725")}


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

# ---------------- landscape shares ----------------
def share(codes, win):
    return uniform_filter(np.isin(cdl, codes).astype(np.float32), size=win, mode="nearest")

log("computing landscape shares")
grass = share(CLASSES["grass"], WIN_SMALL)
wet = share(CLASSES["wet"], WIN_SMALL)
crp = np.zeros_like(grass)                     # not available from CDL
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
        "model": "Jorgensen et al. 2014 via UNL Pheasant Habitat Simulator; CRP not separable (set to 0)"}
os.makedirs(os.path.join(APP, "data"), exist_ok=True)
with open(os.path.join(APP, "data", "habitat_meta.json"), "w") as fh:
    json.dump(meta, fh, indent=1)
total = sum(os.path.getsize(os.path.join(r, fn)) for r, _, fs in os.walk(out) for fn in fs)
log(f"done: {count} tiles, {total / 1048576:.1f} MB")
