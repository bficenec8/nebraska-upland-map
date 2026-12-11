import sys, json, math, numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage
painting, statejson, out = sys.argv[1:4]
N = 1024
# ---------- rooster head cut from the user's painting ----------
src = Image.open(painting).convert('RGB').crop((760, 130, 1060, 470))
a = np.asarray(src).astype(int)
bg = np.median(a[150:300, 250:300].reshape(-1, 3), axis=0)
fg = np.abs(a - bg).sum(axis=2) > 55
fg = ndimage.binary_opening(fg, iterations=1); fg = ndimage.binary_fill_holes(ndimage.binary_closing(fg, iterations=2))
lab, n = ndimage.label(fg); fg = lab == lab[150, 140]            # keep only the bird (drops the frame line)
alpha = Image.fromarray((fg * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(.8))
head = src.convert('RGBA'); head.putalpha(alpha)
# ---------- Nebraska outline, projected and fitted ----------
g = json.load(open(statejson))['features'][0]['geometry']
ring = g['coordinates'][0] if g['type'] == 'Polygon' else max((p[0] for p in g['coordinates']), key=len)
k = math.cos(math.radians(41.5))
pts = [((lon + 99.6) * k, -(lat - 41.5)) for lon, lat in ring]
xs, ys = zip(*pts); W0, H0 = max(xs) - min(xs), max(ys) - min(ys)
scale = N * .82 / W0
ox = (N - W0 * scale) / 2 - min(xs) * scale; oy = (N - H0 * scale) / 2 - min(ys) * scale
poly = [(x * scale + ox, y * scale + oy) for x, y in pts]
top, bottom = min(p[1] for p in poly), max(p[1] for p in poly)
def mask(fn, blur=0):
    m = Image.new('L', (N*2, N*2), 0); fn(ImageDraw.Draw(m)); m = m.resize((N, N), Image.LANCZOS)
    return m.filter(ImageFilter.GaussianBlur(blur)) if blur else m
P2 = [(x*2, y*2) for x, y in poly]
state = mask(lambda d: d.polygon(P2, fill=255))
# ---------- walnut wood background ----------
rng = np.random.default_rng(7); yy, xx = np.mgrid[0:N, 0:N].astype(float)
wave = np.sin((yy / N) * 90 + np.sin(xx / N * 5.0) * 2.2 + np.sin(xx / N * 13) * .5)
fine = rng.normal(0, 1, (N // 4, N)).repeat(4, axis=0)
fine = np.asarray(Image.fromarray(((fine - fine.min()) / np.ptp(fine) * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(1.2))) / 255.0
gg = np.clip(.5 + .1 * wave + .3 * (fine - .5), 0, 1)[..., None]
wood = np.array([52, 30, 16]) + (np.array([112, 72, 40]) - np.array([52, 30, 16])) * gg
vign = np.clip(1.15 - .55 * np.hypot((xx - N/2) / (N/2), (yy - N/2) / (N/2)), .55, 1)[..., None]
img = Image.fromarray((wood * vign).clip(0, 255).astype('uint8'), 'RGB')
# ---------- the state: warm dusk sky fill, shadow, dark + gilt outline ----------
t = np.clip((yy - top) / (bottom - top), 0, 1)[..., None]
sky = (np.array([250, 214, 140]) * (1 - t) + np.array([226, 140, 74]) * t)
glow = np.exp(-(((xx - N*.62) / (N*.28))**2 + ((yy - bottom) / (N*.16))**2))[..., None]
skyimg = Image.fromarray((sky + 30 * glow).clip(0, 255).astype('uint8'), 'RGB')
shadow = mask(lambda d: d.polygon([(x+10, y+14) for x, y in P2], fill=255), blur=10)
img = Image.composite(Image.new('RGB', (N, N), (0, 0, 0)), img, shadow.point(lambda v: int(v * .6)))
outer = mask(lambda d: d.line(P2 + [P2[0]], fill=255, width=40, joint='curve'))
img = Image.composite(Image.new('RGB', (N, N), (36, 20, 10)), img, outer)
img = Image.composite(skyimg, img, state)
# rooster head inside the state, neck running off the southern border (clipped by the outline)
hh = int((bottom - top) * 1.04); hw = int(head.width * hh / head.height)
hr = head.resize((hw, hh), Image.LANCZOS)
layer = Image.new('RGBA', (N, N), (0, 0, 0, 0)); hx = int(N * .60 - hw * .45); hy = int(top + (bottom - top) * .1)
layer.paste(hr, (hx, hy), hr)
la = np.asarray(layer.split()[3]).astype(float) * (np.asarray(state).astype(float) / 255)
layer.putalpha(Image.fromarray(la.astype('uint8')))
img.paste(layer, (0, 0), layer)
gilt = mask(lambda d: d.line(P2 + [P2[0]], fill=255, width=14, joint='curve'))
img = Image.composite(Image.new('RGB', (N, N), (214, 180, 112)), img, gilt)
inner = mask(lambda d: d.line(P2 + [P2[0]], fill=255, width=4, joint='curve'))
img = Image.composite(Image.new('RGB', (N, N), (60, 34, 16)), img, inner)
for size, name in ((512, 'icon-512.png'), (192, 'icon-192.png'), (180, 'apple-touch-icon.png'), (32, 'favicon-32.png')):
    img.resize((size, size), Image.LANCZOS).save(f'{out}/{name}', optimize=True)
img.resize((300, 300), Image.LANCZOS).save(f'{out}/_preview.png'); img.resize((64, 64), Image.LANCZOS).save(f'{out}/_preview64.png')
print('state px', round(W0*scale), 'x', round(H0*scale), 'head', hw, hh)
