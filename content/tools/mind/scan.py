"""Step 3: looks for text and faces in the working copies. python3 content/tools/mind/scan.py <cascade.xml>  -> data/mind/scan.json
Uses the detectors of content/tools/vision.py. Only pictures wide enough to use are read. Safe to run again."""
import json, os, sys
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import vision

if __name__ == '__main__':
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', 'data', 'mind')
    out = os.path.join(root, 'scan.json')
    known = json.load(open(out)) if os.path.exists(out) else {}
    want = [m for m in json.load(open(os.path.join(root, 'measured.json'))) if not m.get('error') and m['width'] >= 600 and m['sharp'] >= 22 and 28 <= m['bright'] <= 225]
    jobs = [(m['id'], os.path.join(root, 'stills', m['id'] + '.webp')) for m in want if m['id'] not in known]
    with ProcessPoolExecutor(4) as pool:
        for i, (k, v) in enumerate(pool.map(vision.look, jobs, chunksize=8)):
            known[k] = v
            if i % 250 == 0:
                print(i, len(jobs), flush=True); json.dump(known, open(out + '.tmp', 'w')); os.replace(out + '.tmp', out)
    json.dump(known, open(out, 'w')); print('done', len(known), flush=True)
