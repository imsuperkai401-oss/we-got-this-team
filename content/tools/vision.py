"""Finds readable text and drawn faces in every original picture. Writes content/quality/vision.json.

pip install rapidocr-onnxruntime "opencv-python-headless<5"
python content/tools/vision.py <lbpcascade_animeface.xml> [--all]   (without --all, only pictures not scanned yet)

Only needed when pictures are added: the result is committed, and the game never runs this.
The cascade is github.com/nagadomi/lbpcascade_animeface (MIT). Boxes are x, y, width, height as shares of the picture.
"""
import json, os, sys
from concurrent.futures import ProcessPoolExecutor
import cv2

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CASCADE = sys.argv[1]
ocr = faces = None

def look(job):
    global ocr, faces
    cv2.setNumThreads(1)
    if ocr is None:
        from rapidocr_onnxruntime import RapidOCR
        ocr = RapidOCR(intra_op_num_threads=1, inter_op_num_threads=1, use_angle_cls=False, det_model_path=None, det_limit_type="max", det_limit_side_len=640)
        faces = cv2.CascadeClassifier(CASCADE)
    key, path = job
    img = cv2.imread(path)
    if img is None:
        import numpy as np
        from PIL import Image
        try: img = cv2.cvtColor(np.array(Image.open(path).convert('RGB')), cv2.COLOR_RGB2BGR)
        except Exception as e: return key, {'error': str(e)[:80]}
    h, w = img.shape[:2]
    s = 960 / max(h, w)
    if s < 1: img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    H, W = img.shape[:2]
    r = lambda v: round(float(v), 3)
    out = {}
    found, _ = ocr(cv2.resize(img, None, fx=640 / max(H, W), fy=640 / max(H, W)))
    text = []
    for box, words, score in found or []:
        k = 640 / max(H, W); xs = [p[0] / k for p in box]; ys = [p[1] / k for p in box]
        text.append([r(min(xs) / W), r(min(ys) / H), r((max(xs) - min(xs)) / W), r((max(ys) - min(ys)) / H), r(score), words])
    if text: out['text'] = text
    big = cv2.resize(img, None, fx=max(1, 640 / W), fy=max(1, 640 / W)) if W < 640 else img
    grey = cv2.equalizeHist(cv2.cvtColor(big, cv2.COLOR_BGR2GRAY)); BH, BW = grey.shape
    hits = faces.detectMultiScale(grey, scaleFactor=1.1, minNeighbors=5, minSize=(BW // 16, BW // 16))
    if len(hits): out['faces'] = sorted(([r(x / BW), r(y / BH), r(a / BW), r(b / BH)] for x, y, a, b in hits), key=lambda f: -f[2] * f[3])
    return key, out

if __name__ == '__main__':
    path = os.path.join(ROOT, 'quality', 'vision.json')
    known = json.load(open(path)) if os.path.exists(path) and '--all' not in sys.argv else {}
    jobs, out = [], {}
    for pack in ['anime-wide', 'anime-cast', 'ghibli-places']:
        d = os.path.join(ROOT, 'packs', pack)
        for a in json.load(open(os.path.join(d, 'pack.json')))['assets']:
            if a['id'] in known: out[a['id']] = known[a['id']]
            else: jobs.append((a['id'], os.path.join(d, 'originals', a['file'])))
    with ProcessPoolExecutor(4) as pool:
        for i, (k, v) in enumerate(pool.map(look, jobs, chunksize=8)):
            out[k] = v
            if i % 200 == 0: print(i, len(jobs), flush=True)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as f: f.write('{\n' + ',\n'.join(f'{json.dumps(k)}: {json.dumps(out[k], ensure_ascii=False, separators=(",", ":"))}' for k in sorted(out)) + '\n}\n')
    print('done', len(out), 'with text', sum('text' in v for v in out.values()), 'with faces', sum('faces' in v for v in out.values()), 'errors', sum('error' in v for v in out.values()))
