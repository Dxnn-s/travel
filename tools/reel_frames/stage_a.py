#!/usr/bin/env python3
"""Stage A: for each source reel, download (box only, anonymous yt-dlp, read-only), sample frames, score them, delete the video.
Output per reel: /workspace/reels/frames_work/out/<code>.json  +  frames in /workspace/reels/frames_work/frames/<code>/f_XXX.jpg (720w)."""
import json, os, re, sys, glob, shutil, subprocess, time, math
import numpy as np, cv2
from PIL import Image
from concurrent.futures import ProcessPoolExecutor

W = '/workspace/reels/frames_work'; OUT = W + '/out'; FR = W + '/frames'; DL = W + '/dl'
for d in (OUT, FR, DL): os.makedirs(d, exist_ok=True)
YTDLP = os.path.expanduser('~/.local/bin/yt-dlp')
DEAD = {'DY2mgcUPN13', 'DZ3E9V3Th9B', 'DZ70AU3PTSc', 'DYaWqAJT-es', 'DfJxiDxv4VT'}
_ocr = None; _face = None

def ocr():
    global _ocr
    if _ocr is None:
        from rapidocr_onnxruntime import RapidOCR
        _ocr = RapidOCR(intra_op_num_threads=2)
    return _ocr
def face():
    global _face
    if _face is None: _face = cv2.FaceDetectorYN.create('/workspace/reels/frames/yunet.onnx', '', (360, 640), 0.7)
    return _face

def sh(cmd, timeout=300):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)

def metrics(path):
    im = cv2.imread(path); h, w = im.shape[:2]
    g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    gs = cv2.resize(g, (360, int(360 * h / w)))
    sharp = float(cv2.Laplacian(gs, cv2.CV_64F).var())
    mean = float(gs.mean()); std = float(gs.std())
    b, gg, r = [im[:, :, i].astype('float32') for i in range(3)]
    rg = np.abs(r - gg); yb = np.abs(0.5 * (r + gg) - b)
    colorful = float(math.sqrt(rg.std() ** 2 + yb.std() ** 2) + 0.3 * math.sqrt(rg.mean() ** 2 + yb.mean() ** 2))
    fd = face(); fd.setInputSize((gs.shape[1], gs.shape[0]))
    _, fl = fd.detect(cv2.cvtColor(gs, cv2.COLOR_GRAY2BGR))
    face_frac = 0.0 if fl is None else float(sum(f[2] * f[3] for f in fl) / (gs.shape[0] * gs.shape[1]))
    # OCR on a 480-wide copy
    small = cv2.resize(im, (480, int(480 * h / w)))
    res, _ = ocr()(small)
    boxes, lines, area = [], [], 0.0
    for r_ in (res or []):
        if float(r_[2]) < 0.5: continue
        pts = np.array(r_[0], dtype='float32')
        x0, y0 = pts.min(0); x1, y1 = pts.max(0)
        a = float((x1 - x0) * (y1 - y0) / (small.shape[0] * small.shape[1])); area += a
        boxes.append([round(float(x0) / small.shape[1], 3), round(float(y0) / small.shape[0], 3), round(float(x1) / small.shape[1], 3), round(float(y1) / small.shape[0], 3)])
        lines.append(r_[1])
    return dict(sharp=round(sharp, 1), mean=round(mean, 1), std=round(std, 1), colorful=round(colorful, 1), face=round(face_frac, 4),
                text=round(float(min(area, 1.0)), 4), boxes=boxes, lines=lines, w=w, h=h)

def do(code):
    outp = f'{OUT}/{code}.json'
    if os.path.exists(outp): return code, 'skip'
    d = f'{DL}/{code}'; shutil.rmtree(d, ignore_errors=True); os.makedirs(d)
    fdir = f'{FR}/{code}'; shutil.rmtree(fdir, ignore_errors=True); os.makedirs(fdir)
    try:
        err = ''
        for u in (f'https://www.instagram.com/reel/{code}/', f'https://www.instagram.com/p/{code}/'):
            for attempt in range(2):
                r = sh([YTDLP, '--no-progress', '--write-info-json', '--no-write-comments', '-o', f'{d}/%(id)s.%(ext)s', u], 240)
                vids = [f for f in glob.glob(f'{d}/*') if f.endswith(('.mp4', '.mkv', '.webm', '.mov'))]
                if vids: break
                err = (r.stderr or '')[-300:]; time.sleep(3)
            if vids: break
        info = {}
        for f in glob.glob(f'{d}/*.info.json'):
            try: info = json.load(open(f))
            except Exception: pass
        handle = info.get('channel') or info.get('uploader_id') or ''
        if not vids:
            json.dump(dict(code=code, status='download_failed', error=err), open(outp, 'w')); return code, 'fail'
        vp = max(vids, key=os.path.getsize)
        pr = sh(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', vp])
        dur = float(pr.stdout.strip() or 0)
        if dur < 3:
            ts = [max(dur / 2, 0)]
        else:
            n = min(40, max(3, int((dur - 2) / 1.5)))
            ts = [1.0 + (dur - 2.0) * (i + 0.5) / n for i in range(n)]
        frames = []
        for i, t in enumerate(ts):
            fp = f'{fdir}/f_{i:03d}.jpg'
            sh(['ffmpeg', '-v', 'error', '-ss', f'{t:.2f}', '-i', vp, '-frames:v', '1', '-vf', 'scale=720:-2', '-q:v', '3', '-y', fp], 60)
            if os.path.exists(fp):
                m = metrics(fp); m['t'] = round(t, 2); m['file'] = f'f_{i:03d}.jpg'; frames.append(m)
        os.remove(vp)  # video deleted as soon as frames exist
        shutil.rmtree(d, ignore_errors=True)
        json.dump(dict(code=code, status='ok', handle=handle, duration=dur, uploader=info.get('uploader'), frames=frames), open(outp, 'w'))
        return code, 'ok %d frames' % len(frames)
    except Exception as e:
        shutil.rmtree(d, ignore_errors=True)
        json.dump(dict(code=code, status='error', error=repr(e)[:300]), open(outp, 'w')); return code, 'error ' + repr(e)[:100]

if __name__ == '__main__':
    P = json.load(open('/workspace/travel-repo/data/world_places.json'))
    codes = []
    for p in P:
        for u in p['sources']:
            m = re.search(r'instagram\.com/\w+/([A-Za-z0-9_-]+)', u)
            if m and m.group(1) not in codes and m.group(1) not in DEAD: codes.append(m.group(1))
    if len(sys.argv) > 1: codes = codes[:int(sys.argv[1])]
    print(len(codes), 'reels', flush=True)
    with ProcessPoolExecutor(4) as ex:
        for c, s in ex.map(do, codes):
            print(c, s, flush=True)
