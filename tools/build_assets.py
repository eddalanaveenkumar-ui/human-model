#!/usr/bin/env python3
"""Packs the CC0 MakeHuman source data into small script-loadable files (assets/*.js).

usage: build_assets.py <makehuman/data dir> <unpacked asset packs dir> <output dir>
Only adult ("young" = 25, "old" = 90) shape targets are packed. Child/baby and
genital targets are deliberately left out.
"""
import sys, os, re, glob, json, zlib, base64, struct, io, math
import numpy as np
from PIL import Image
import cv2

MH, PK, OUT = sys.argv[1:4]
os.makedirs(OUT, exist_ok=True)
SYS = PK + '/makehuman_system_assets'
U = 0.1  # MakeHuman decimetres -> metres

def container(arrays, meta):
    head, blobs, off = {}, [], 0
    for k, a in arrays.items():
        a = np.ascontiguousarray(a); b = a.tobytes(); pad = -len(b) % 4
        head[k] = [a.dtype.str[1:], off, a.size]; blobs.append(b + b'\0' * pad); off += len(b) + pad
    j = json.dumps({'arrays': head, 'meta': meta}, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
    return struct.pack('<I', len(j)) + j + b''.join(blobs)

def emit(name, raw, deflate=True):
    if deflate:
        c = zlib.compressobj(9, zlib.DEFLATED, -15); raw = c.compress(raw) + c.flush()
    with open(f'{OUT}/{name}.js', 'w') as f:
        f.write(f'__HS__("{name}","{base64.b64encode(raw).decode()}");\n')
    return len(raw)

def emit_img(name, im, q=84, alpha=False):
    b = io.BytesIO(); im.convert('RGBA' if alpha else 'RGB').save(b, 'WEBP', quality=q, method=5)
    return emit(name, b.getvalue(), False)

def read_obj(p, groups=None):
    v, vt, f, ft, g = [], [], [], [], ''
    for l in open(p, errors='ignore'):
        t = l.split()
        if not t: continue
        if t[0] == 'v': v.append([float(x) for x in t[1:4]])
        elif t[0] == 'vt': vt.append([float(x) for x in t[1:3]])
        elif t[0] == 'g': g = t[1] if len(t) > 1 else ''
        elif t[0] == 'f' and (groups is None or g in groups):
            q = [x.split('/') for x in t[1:]]
            a = [int(x[0]) - 1 for x in q]; b = [int(x[1]) - 1 if len(x) > 1 and x[1] else 0 for x in q]
            for i in range(1, len(a) - 1, 2):      # n-gons -> quads / tris (tri repeats its last corner)
                k = [0, i, i + 1, i + 2 if i + 2 < len(a) else i + 1]
                f.append([a[x] for x in k]); ft.append([b[x] for x in k])
    return np.array(v), np.array(vt if vt else [[0, 0]]), np.array(f), np.array(ft)

# ---------------------------------------------------------------- base mesh
V, VT, F, FT = read_obj(MH + '/3dobjs/base.obj', {'body'})
NV = len(V)
arr = dict(verts=(V * U).astype('<f4'), uv=VT.astype('<f4'), quads=F.astype('<u2'), quadsUV=FT.astype('<u2'))
_, _, SF, SFT = read_obj(MH + '/3dobjs/base.obj', {'helper-skirt'})
arr['skirt'] = SF.astype('<u2')

# ---------------------------------------------------------------- skeleton
sk = json.load(open(MH + '/rigs/default.mhskel'))
order, todo = [], ['root']
while todo:
    b = todo.pop(0); order.append(b)
    todo += [k for k, x in sk['bones'].items() if x['parent'] == b]
bidx = {b: i for i, b in enumerate(order)}
jl = lambda n: sk['joints'][n]
bones = [[b, bidx.get(sk['bones'][b]['parent'], -1), jl(sk['bones'][b]['head']), jl(sk['bones'][b]['tail'])] for b in order]
W = json.load(open(MH + '/rigs/default_weights.mhw'))['weights']
full = np.zeros((NV, len(order)), np.float32)
for b, l in W.items():
    for vi, w in l: full[vi, bidx[b]] += w
top = np.argsort(-full, 1)[:, :4]; tw = np.take_along_axis(full, top, 1)
s = tw.sum(1, keepdims=True); tw = np.where(s > 0, tw / np.maximum(s, 1e-9), [1, 0, 0, 0])
arr['skinIndex'] = top.astype('u1'); arr['skinWeight'] = np.round(tw * 65535).astype('<u2')

# ---------------------------------------------------------------- shape targets
def read_target(p):
    r = [l.split() for l in open(p, errors='ignore') if l[0] not in '#\n"' and len(l.split()) == 4]
    return np.array([int(x[0]) for x in r], np.int64), np.array([[float(y) for y in x[1:]] for x in r])
T = MH + '/targets/'; sel = []
for r in ('african', 'asian', 'caucasian'):
    for g in ('female', 'male'):
        for a in ('young', 'old'): sel.append((f'race/{r}-{g}-{a}', f'{T}macrodetails/{r}-{g}-{a}.target'))
for g in ('female', 'male'):
    for a in ('young', 'old'):
        for m in ('min', 'average', 'max'):
            for w in ('min', 'average', 'max'):
                sel.append((f'body/{g}-{a}-{m}muscle-{w}weight', f'{T}macrodetails/universal-{g}-{a}-{m}muscle-{w}weight.target'))
        for h in ('min', 'max'): sel.append((f'height/{g}-{a}-{h}', f'{T}macrodetails/height/{g}-{a}-averagemuscle-averageweight-{h}height.target'))
        for h in ('ideal', 'uncommon'): sel.append((f'prop/{g}-{a}-{h}', f'{T}macrodetails/proportions/{g}-{a}-averagemuscle-averageweight-{h}proportions.target'))
for p in sorted(glob.glob(T + 'breast/female-*-averagemuscle-*.target')):
    if 'child' not in p: sel.append(('bust/' + os.path.basename(p)[7:-7].replace('-averagemuscle', ''), p))
for d in ('nose', 'mouth', 'eyes', 'cheek', 'chin', 'head', 'forehead', 'neck', 'torso', 'hip', 'stomach', 'buttocks', 'ears', 'eyebrows', 'armslegs', 'measure'):
    for p in sorted(glob.glob(f'{T}{d}/*.target')): sel.append((f'{d}/{os.path.basename(p)[:-7]}', p))
names, offs, I, Dl = [], [0], [], []
for n, p in sel:
    if not os.path.exists(p): print('missing', p); continue
    i, d = read_target(p)
    if not len(i): continue
    q = np.round(d * 1000).astype(np.int64); k = np.any(q != 0, 1) & (i < NV)
    i, q = i[k], np.clip(q[k], -32767, 32767)
    names.append(n); I.append(i); Dl.append(q); offs.append(offs[-1] + len(i))
# delta-code indices so the stream compresses well
arr['tIdx'] = np.concatenate([np.diff(i, prepend=0) for i in I]).astype('<u2')
D_ = np.concatenate(Dl).astype('<i2')
arr['tDx'], arr['tDy'], arr['tDz'] = D_[:, 0], D_[:, 1], D_[:, 2]

# ---------------------------------------------------------------- facial pose units (bone rotations)
def read_bvh(p):
    h, m = open(p).read().split('MOTION'); chans, stack = [], []
    for l in h.splitlines():
        t = l.split()
        if not t: continue
        if t[0] in ('ROOT', 'JOINT'): cur = t[1]
        elif t[0] == 'End': cur = None
        elif t[0] == 'CHANNELS': chans += [(cur, c) for c in t[2:]]
    rows = [[float(x) for x in l.split()] for l in m.splitlines()[3:] if l.strip()]
    return chans, np.array(rows)
def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return [aw*bx+ax*bw+ay*bz-az*by, aw*by-ax*bz+ay*bw+az*bx, aw*bz+ax*by-ay*bx+az*bw, aw*bw-ax*bx-ay*by-az*bz]
ch, rows = read_bvh(MH + '/poseunits/face-poseunits.bvh')
units = json.load(open(MH + '/poseunits/face-poseunits.json'))['framemapping']; pose = {}
for u, r in zip(units, rows):
    q = {}
    for (b, c), v in zip(ch, r):
        if 'rotation' not in c or b not in bidx: continue
        ax = 'XYZ'.index(c[0]); h = math.radians(v) / 2; e = [0, 0, 0, math.cos(h)]; e[ax] = math.sin(h)
        q[b] = qmul(q.get(b, [0, 0, 0, 1]), e)
    pose[u] = {b: [round(x, 5) for x in v] for b, v in q.items() if abs(v[3]) < .999995}

meta = dict(bones=bones, targets=names, tOff=offs, pose=pose)

# ---------------------------------------------------------------- wearables (hair, eyes, clothes ...)
def read_clo(p):
    d = dict(scale={}, refs=[], w=[], off=[], dele=[]); mode = ''
    for l in open(p, errors='ignore'):
        t = l.split('#')[0].split()
        if not t: continue
        if t[0] in ('x_scale', 'y_scale', 'z_scale'): d['scale'][t[0][0]] = [int(t[1]), int(t[2]), float(t[3]) * U]; continue
        if t[0] == 'verts': mode = 'v'; continue
        if t[0] == 'delete_verts': mode = 'd'; continue
        if not re.match(r'^-?[\d.]', t[0]):
            if t[0] == 'weights': mode = ''
            continue
        if mode == 'v':
            if len(t) == 1: i = int(t[0]); d['refs'].append([i, i, i]); d['w'].append([1, 0, 0]); d['off'].append([0, 0, 0])
            elif len(t) >= 6:
                d['refs'].append([int(x) for x in t[:3]]); d['w'].append([float(x) for x in t[3:6]])
                d['off'].append([float(x) for x in t[6:9]] if len(t) >= 9 else [0, 0, 0])
        elif mode == 'd':
            k = 0
            while k < len(t):
                if k + 2 < len(t) and t[k + 1] == '-': d['dele'].append([int(t[k]), int(t[k + 2])]); k += 3
                else: d['dele'].append([int(t[k])] * 2); k += 1
    return d
catalog = {}; warr = {}
def wearable(key, folder, kind, tex=None, size=1024, alpha=False, texfn=None, **extra):
    clo = read_clo(glob.glob(folder + '/*.mhclo')[0]); objp = glob.glob(folder + '/*.obj')[0]
    v, vt, f, ft = read_obj(objp); n = len(v)
    assert len(clo['refs']) == n, (key, len(clo['refs']), n)
    a = dict(refs=np.array(clo['refs']).astype('<u2'), w=np.array(clo['w']).astype('<f4'), off=np.array(clo['off']).astype('<f4'),
             quads=f.astype('<u2'), quadsUV=ft.astype('<u2'), uv=vt.astype('<f4'))
    m = dict(kind=kind, scale=clo['scale'], dele=clo['dele'], alpha=alpha, **extra)
    mt = open(sorted(glob.glob(folder + '/*.mhmat'))[0], errors='ignore').read() if glob.glob(folder + '/*.mhmat') else ''
    g = lambda k: (re.search(rf'^{k}\s+(.+)$', mt, re.M) or [None, ''])[1].strip()
    dp = tex or (folder + '/' + g('diffuseTexture'))
    if os.path.isfile(dp):
        im = Image.open(dp).convert('RGBA'); im.thumbnail((size, size), Image.LANCZOS)
        if texfn: im = texfn(im)
        emit_img(key + '_d', im, 86, alpha); m['map'] = key + '_d'
    np_ = folder + '/' + g('normalmapTexture')
    if g('normalmapTexture') and os.path.isfile(np_):
        im = Image.open(np_).convert('RGB'); im.thumbnail((size, size), Image.LANCZOS); emit_img(key + '_n', im, 88); m['nmap'] = key + '_n'
    ks = emit('w_' + key, container(a, m)); catalog[key] = dict(kind=kind, **extra)
    print(f'{key:18s} {n:6d} verts {ks//1024:5d} KB', m.get('map'), m.get('nmap'))

def lum_hair(im):
    """hair textures become neutral luminance so any hair colour can be applied evenly"""
    a = np.asarray(im).astype(np.float32); l = a[..., :3] @ np.array([.3, .5, .2], np.float32); al = a[..., 3]
    m = al > 100; mu = l[m].mean() if m.any() else 90
    hi = np.percentile(l[m], 98) if m.any() else 200
    l = np.clip(l / mu, 0, max(1.8, hi / mu)) * 118
    # bleed colour under transparent texels to avoid halos
    fill = cv2.inpaint(np.clip(l, 0, 255).astype('u1'), ((al < 40) * 255).astype('u1')[..., None].copy(), 3, cv2.INPAINT_TELEA) if (al < 40).mean() < .6 else np.where(al < 40, 100, np.clip(l, 0, 255))
    l = np.where(al < 40, fill, np.clip(l, 0, 255))
    return Image.fromarray(np.dstack([l, l, l, al]).astype('u1'))
def no_logo(im):
    a = np.asarray(im.convert('RGB')); h = cv2.cvtColor(a, cv2.COLOR_RGB2HSV); H, W = a.shape[:2]
    m = ((h[..., 0] < 25) & (h[..., 1] > 90) & (h[..., 2] > 90)).astype('u1') * 255
    n, lab, st, _ = cv2.connectedComponentsWithStats(m); out = np.zeros((H, W), 'u1')
    y1 = int(H * .4)
    for i in range(1, n):                          # logo = compact orange blob on the shirt area
        x, y, w, hh, ar = st[i]
        if y + hh < y1 and max(w, hh) < H * .16 and min(w, hh) > 3 and ar > 12 and max(w, hh) < 6 * min(w, hh) + 8:
            r = int(H * .05); out[max(0, y - r):y + hh + r, max(0, x - r):x + w + r] = 255
    g = cv2.inpaint(a, out, 9, cv2.INPAINT_TELEA); noise = np.random.default_rng(1).normal(0, 3, a.shape)
    g = np.where(out[..., None] > 0, np.clip(g + noise, 0, 255), a).astype('u1')
    return Image.fromarray(g)

wearable('eyes', SYS + '/eyes/high-poly', 'eyes', tex=SYS + '/eyes/materials/brown_eye.png')
for e in ('brown', 'brownlight', 'blue', 'lightblue', 'green', 'grey', 'bluegreen'):
    p = [x for x in glob.glob(f'{SYS}/eyes/materials/{e}*eye*.png')]
    p = [x for x in p if os.path.basename(x).split('_')[0] == e] or p
    if p: emit_img('eye_' + e, Image.open(p[0]).convert('RGB').resize((1024, 1024), Image.LANCZOS), 88)
    else: print('no eye', e)
wearable('teeth', SYS + '/teeth/teeth_base', 'teeth'); wearable('tongue', SYS + '/tongue/tongue01', 'tongue', size=512)
wearable('lashes1', SYS + '/eyelashes/eyelashes01', 'lashes', alpha=True); wearable('lashes2', SYS + '/eyelashes/eyelashes02', 'lashes', alpha=True)
for i in (1, 2, 4, 5, 6, 8, 9, 10, 11, 12): wearable(f'brow{i:02d}', f'{SYS}/eyebrows/eyebrow{i:03d}', 'brows', size=512, alpha=True)
H1 = PK + '/hair01/hair/'
for k, f, ln in (('short01', 0, 0), ('short02', 0, 0), ('short03', 1, 0), ('short04', 0, 0), ('bob01', 1, 1), ('bob02', 1, 1), ('long01', 1, 3), ('ponytail01', 1, 2), ('braid01', 1, 2), ('afro01', 0, 0)):
    wearable(k, f'{SYS}/hair/{k}', 'hair', alpha=True, texfn=lum_hair, long=ln)
for k, f in (('bob_blunt', 'toigo_blunt_bob'), ('bob_curled', 'toigo_curled_under_bob'), ('bob_inverted', 'toigo_inverted_bob')):
    wearable(k, H1 + f, 'hair', alpha=True, texfn=lum_hair, long=1)
C = SYS + '/clothes/'
for k in ('male_casualsuit01', 'male_casualsuit03', 'male_casualsuit05', 'male_elegantsuit01', 'male_worksuit01', 'female_sportsuit01', 'female_elegantsuit01'):
    wearable(k, C + k, 'outfit')
for k in ('male_casualsuit04', 'male_casualsuit06', 'male_casualsuit02', 'female_casualsuit01', 'female_casualsuit02'): wearable(k, C + k, 'outfit', texfn=no_logo)
for k in ('shoes01', 'shoes02', 'shoes03', 'shoes04', 'shoes06'): wearable(k, C + k, 'shoes', size=512)
S1 = PK + '/shirts01/clothes/'; P1 = PK + '/pants01/clothes/'
wearable('tshirt', S1 + 'toigo_basic_tucked_t-shirt', 'top'); wearable('sweater', S1 + 'toigo_fisherman_sweater', 'top'); wearable('polo', S1 + 'namuhekam_male_polo_shirt', 'top')
wearable('camisole', S1 + 'toigo_camisole_top', 'top'); wearable('halter', S1 + 'toigo_turtleneck_halter_top', 'top'); wearable('tee_f', S1 + 'joepal_crude_t-shirt_female', 'top')
wearable('wool_pants', P1 + 'toigo_wool_pants', 'bottom')
for k, f in (('boots_f', 'toigo_ankle_boots_female'), ('boots_m', 'toigo_ankle_boots_male'), ('flats', 'toigo_ballet_flats')): wearable(k, PK + '/shoes01/clothes/' + f, 'shoes', size=512)

# ---------------------------------------------------------------- UV-space masks: R scalp, G lips, B beard, + rest position
N = 1024; pos = np.zeros((N, N, 3), np.float32); cov = np.zeros((N, N), bool)
for q, t in zip(F, FT):
    for tri in ((0, 1, 2), (0, 2, 3)):
        uv = VT[t[list(tri)]]; P = V[q[list(tri)]]; xy = np.stack([uv[:, 0] * N - .5, (1 - uv[:, 1]) * N - .5], 1)
        x0, y0 = np.maximum(np.floor(xy.min(0)).astype(int) - 1, 0); x1, y1 = np.minimum(np.ceil(xy.max(0)).astype(int) + 2, N)
        gx, gy = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1)); a, b, c = xy
        den = (b[1]-c[1])*(a[0]-c[0]) + (c[0]-b[0])*(a[1]-c[1])
        if abs(den) < 1e-9: continue
        l0 = ((b[1]-c[1])*(gx-c[0]) + (c[0]-b[0])*(gy-c[1])) / den; l1 = ((c[1]-a[1])*(gx-c[0]) + (a[0]-c[0])*(gy-c[1])) / den; l2 = 1 - l0 - l1
        k = (l0 > -.6) & (l1 > -.6) & (l2 > -.6) & (~cov[y0:y1, x0:x1] | ((l0 >= 0) & (l1 >= 0) & (l2 >= 0)))
        w = np.stack([l0, l1, l2], -1); pos[y0:y1, x0:x1][k] = (w @ P)[k]; cov[y0:y1, x0:x1][k & (l0 >= 0) & (l1 >= 0) & (l2 >= 0)] = True
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
rd = lambda n: cv2.resize(np.asarray(Image.open(glob.glob(f'{SYS}/skins/{n}/*diffuse*.png')[0]).convert('RGB')), (N, N), interpolation=cv2.INTER_AREA).astype(np.float32)
x, y, z = np.abs(pos[..., 0]), pos[..., 1], pos[..., 2]
af = rd('young_african_female'); lum = cv2.GaussianBlur(af.sum(2), (0, 0), 5)
scalp = ss(205, 120, lum) * ss(6.75, 7.0, y) * np.where(z > 1.25, ss(7.45, 7.6, y), 1) * (1 - ss(.9, 1.0, z) * ss(7.25, 7.05, y))
ca = rd('young_caucasian_male'); red = ca[..., 0] - ca[..., 1]
lips = ss(74, 100, cv2.GaussianBlur(red, (0, 0), 2)) * ((x < .33) & (y > 6.42) & (y < 6.84) & (z > 1.28))
cl = 6.5 + ss(.36, .72, x) * .62
beard = ss(cl + .07, cl - .07, y) * ss(-.10, .10, y - 6.03 - .52 * ss(.25, .72, x)) * ss(.50, .66, z) * (x < .80)
side = ss(.60, .66, x) * ss(7.3, 7.15, y) * ss(6.9, 7.0, y) * ss(.62, .7, z) * ss(1.0, .9, z)          # sideburns
mo = ss(.35, .24, x) * ss(6.69, 6.73, y) * ss(6.885, 6.84, y) * (z > 1.2)                               # moustache
gt = ss(.40, .33, x) * ss(6.66, 6.60, y) * (y > 6.3) * (z > 1.1)
cn = ss(.235, .28, x) * ss(.43, .37, x) * ss(6.36, 6.46, y) * ss(6.80, 6.72, y) * (z > 1.1)                    # joins moustache and chin
beard = np.maximum(np.maximum(beard, side), np.maximum(np.maximum(mo, cn), gt)) * (1 - cv2.GaussianBlur((lips > .2).astype(np.float32), (0, 0), 2.5))
m = np.dstack([scalp, lips, beard]); m[~(pos[..., 1] > 5.7)] = 0
emit_img('skinmask', Image.fromarray((cv2.GaussianBlur(m, (0, 0), 1.2) * 255).astype('u1')), 95)
# ---------------------------------------------------------------- skins (body-wide tone equalised so every part matches)
P2 = cv2.resize(pos, (2048, 2048), interpolation=cv2.INTER_LINEAR); C2 = cv2.resize(cov.astype(np.float32), (2048, 2048)); QS = 256
c4 = cv2.resize(cov.astype(np.float32), (QS, QS), interpolation=cv2.INTER_AREA)
yy = P2[..., 1]; strength = (.88 - .62 * ss(5.6, 6.1, yy))[..., None]          # keep natural colour zones on the face
for a in ('young', 'middleage', 'old'):
    for r in ('african', 'asian', 'caucasian'):
        for g in ('female', 'male'):
            p = [x for x in glob.glob(f'{SYS}/skins/{a}_{r}_{g}/*diffuse*.png')][0]
            x = np.asarray(Image.open(p).convert('RGB')).astype(np.float32) / 255; x = x ** 2.2
            chest = np.median(x[int(2048*.42):int(2048*.52), int(2048*.22):int(2048*.42)].reshape(-1, 3), 0)
            keep = (cv2.resize(scalp.astype(np.float32), (2048, 2048)) > .05) | (cv2.resize(lips.astype(np.float32), (2048, 2048)) > .05) | (C2 < .5)
            w = (~keep).astype(np.float32); s4 = cv2.resize(x * w[..., None], (QS, QS), interpolation=cv2.INTER_AREA); w4 = cv2.resize(w, (QS, QS), interpolation=cv2.INTER_AREA)
            lo = cv2.GaussianBlur(s4, (0, 0), 5.5) / (cv2.GaussianBlur(w4, (0, 0), 5.5)[..., None] + 1e-4); lo = np.where(cv2.GaussianBlur(w4, (0, 0), 5.5)[..., None] > .02, lo, chest)
            lo = cv2.resize(lo, (2048, 2048), interpolation=cv2.INTER_CUBIC); gain = np.clip(chest / np.maximum(lo, 1e-3), .3, 3.2) ** strength
            x = np.where(keep[..., None] & (C2[..., None] > .5), x, x * gain); x = np.clip(x, 0, 1) ** (1 / 2.2)
            emit_img(f'skin_{a}_{r}_{g}', Image.fromarray((x * 255).astype('u1')), 84)
meta['catalog'] = catalog
print('core KB', emit('core', container(arr, meta)) // 1024, 'targets', len(names))
print('total MB', sum(os.path.getsize(f) for f in glob.glob(OUT + '/*.js')) / 1e6)
