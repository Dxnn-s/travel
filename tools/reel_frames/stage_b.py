#!/usr/bin/env python3
"""Stage B: choose the best frame per reel / per place, crop to 4:3 and write JPEGs + data/reel_frames.json.
usage: stage_b.py <repo>"""
import json, os, re, sys, math, unicodedata, difflib, collections
import numpy as np, cv2
from PIL import Image

W = '/workspace/reels/frames_work'; repo = sys.argv[1]
IMG = repo + '/img/reels'; os.makedirs(IMG, exist_ok=True)
P = json.load(open(repo + '/data/world_places.json'))
photos = json.load(open(repo + '/data/place_photos.json'))

reels = {}
for f in os.listdir(W + '/out'):
    d = json.load(open(W + '/out/' + f))
    if d.get('status') == 'ok' and d['frames']: reels[d['code']] = d
def code_of(u):
    m = re.search(r'instagram\.com/\w+/([A-Za-z0-9_-]+)', u); return m.group(1) if m else None
places_of = collections.defaultdict(list)
for p in P:
    for u in p['sources']:
        c = code_of(u)
        if c and p['id'] not in places_of[c]: places_of[c].append(p['id'])
PB = {p['id']: p for p in P}

def score(f):
    s = min(math.log1p(f['sharp']) / math.log1p(600), 1.0)
    if f['mean'] < 40: s -= 1.0
    elif f['mean'] > 215: s -= 0.7
    if f['std'] < 25: s -= 0.5
    s -= 8 * f['text'] + 0.08 * min(len(f['lines']), 8)
    if re.search(r'fuck|shit|bitch|nsfw|sex', ' '.join(f['lines']), re.I): s -= 2
    if f['face'] > 0.02: s -= 14 * f['face']
    s += 0.25 * min(f['colorful'] / 60, 1.0)
    return s

GENERIC = set('the of and park shrine temple lake mount mt national garden museum station street beach island castle river falls waterfall trail view viewpoint cafe restaurant hotel city old new bridge market tower hall center centre road area old town square'.split())
def nz(s):
    s = unicodedata.normalize('NFKD', s or '').lower()
    s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af ]', ' ', s)
CJK = re.compile(r'[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]')
def name_keys(p):
    out = []
    for raw in (p['name'], p.get('native_name') or ''):
        base = re.sub(r'\s*[\(（].*?[\)）]', '', raw).strip()
        if base: out.append(base)
    return out
def frame_matches(p, f):
    text = ' '.join(f['lines'])
    if not text.strip(): return False
    tz = nz(text); toks = [t for t in tz.split() if len(t) >= 3]
    for key in name_keys(p):
        if CJK.search(key):
            k = re.sub(r'\s', '', key)
            if len(k) >= 2 and k in re.sub(r'\s', '', text): return True
            continue
        kt = [t for t in nz(key).split() if len(t) >= 3]
        dist = [t for t in kt if t not in GENERIC] or kt
        if not dist: continue
        if all(any(difflib.SequenceMatcher(None, t, o).ratio() >= 0.84 for o in toks) for t in dist):
            if len(dist) == 1 and len(dist[0]) < 5 and dist[0] not in toks: continue
            return True
    return False

def crop_window(im_bgr, f):
    h, w = im_bgr.shape[:2]; ch = int(round(w * 3 / 4))
    if h <= ch: return 0, h
    g = cv2.cvtColor(im_bgr, cv2.COLOR_BGR2GRAY)
    gm = np.abs(cv2.Sobel(g, cv2.CV_32F, 1, 0)) + np.abs(cv2.Sobel(g, cv2.CV_32F, 0, 1))
    rows = gm.mean(1)
    tmask = np.zeros(h, dtype='float32')
    for x0, y0, x1, y1 in f['boxes']:
        tmask[int(y0 * h):int(y1 * h) + 1] += (x1 - x0)
    best, by = -1e9, 0
    for y in range(0, h - ch + 1, 8):
        e = rows[y:y + ch].mean() / (rows.mean() + 1e-6)
        t = tmask[y:y + ch].sum() / ch
        c = 1 - abs((y + ch / 2) - h * 0.45) / h
        v = e - 2.5 * t + 0.4 * c
        if v > best: best, by = v, y
    return by, ch

written = {}
def export(code, f):
    key = (code, f['file'])
    if key in written: return written[key]
    im = cv2.imread(f"{W}/frames/{code}/{f['file']}")
    y, ch = crop_window(im, f)
    c = im[y:y + ch] if im.shape[0] > ch else im
    pil = Image.fromarray(cv2.cvtColor(c, cv2.COLOR_BGR2RGB))
    pil = pil.resize((720, 540), Image.LANCZOS) if pil.size != (720, 540) else pil
    idx = int(f['file'][2:5]); base = f"{code}_{idx}"
    pil.save(f"{IMG}/{base}.jpg", quality=74, optimize=True, progressive=True)
    pil.resize((240, 180), Image.LANCZOS).save(f"{IMG}/{base}_t.jpg", quality=72, optimize=True, progressive=True)
    written[key] = base; return base

out, stats = {}, collections.Counter()
for p in P:
    entries = []
    for u in p['sources']:
        c = code_of(u)
        if c not in reels: continue
        R = reels[c]; frames = R['frames']
        ok = [f for f in frames if f['t'] >= 0.9 and f['t'] <= R['duration'] - 0.9] or frames
        matched = [i for i, f in enumerate(frames) if f in ok and frame_matches(p, f)]
        single = len(places_of[c]) == 1
        if matched:
            cand = set()
            for i in matched:
                for j in (i - 1, i, i + 1):
                    if 0 <= j < len(frames) and frames[j] in ok: cand.add(j)
            pick = max(cand, key=lambda j: score(frames[j])); mt = 'place'
        else:
            pick = max((i for i, f in enumerate(frames) if f in ok), key=lambda j: score(frames[j])); mt = 'place' if single else 'reel'
        f = frames[pick]
        if (score(f) < (0.25 if mt == 'reel' else -0.2)) and not matched:  # nothing usable in this reel
            stats['reel_too_poor'] += 1; continue
        entries.append(dict(code=c, handle=R.get('handle') or '', reel='https://www.instagram.com/reel/%s/' % c, t=f['t'], match=mt, file=f, score=round(score(f), 2)))
    # best first: place matches before reel matches, then score
    entries.sort(key=lambda e: (e['match'] != 'place', -e['score']))
    entries = entries[:3]
    if photos.get(p['id']) is None and not entries: stats['none'] += 1
    if entries:
        res = []
        for e in entries:
            base = export(e['code'], e['file'])
            res.append(dict(code=e['code'], handle=e['handle'], reel=e['reel'], t=e['t'], match=e['match'], img='img/reels/%s.jpg' % base, thumb='img/reels/%s_t.jpg' % base, w=720, h=540))
        out[p['id']] = res
        stats['place_has_frames'] += 1
        stats['wm' if p['id'] in photos else 'no_wm'] += 1
        stats['m_' + res[0]['match']] += 1
json.dump(out, open(repo + '/data/reel_frames.json', 'w'), ensure_ascii=False, separators=(',', ':'), sort_keys=True)
print(dict(stats), 'files', len(written), 'places', len(out))
tot = sum(os.path.getsize(f'{IMG}/{x}') for x in os.listdir(IMG)); print('img MB', round(tot / 1e6, 1))
