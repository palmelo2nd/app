# [JP-DATA] 機能の記号（資料はjapan/CLAUDE.mdの機能の索引）
# data/prefs.json の県庁所在地の印の位置を、prefs_table.py の CAPITAL_OFFICE（県庁の位置）に入れ替える（2026-12-01、brain #-240）。
# build_data.py も同じ表を使うので、N03 から作り直したときは不要。元データなしで位置だけ直すときに使う。
# 確かめること：各県庁が data/borders.json のその県の面の中にあること（打ち間違いの検出）。
import json, os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prefs_table import CAPITAL_OFFICE

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data')

def decode_topo(topo):
    sx, sy = topo['transform']['scale']; tx, ty = topo['transform']['translate']
    arcs = []
    for arc in topo['arcs']:
        x = y = 0; pts = []
        for dx, dy in arc:
            x += dx; y += dy; pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)
    def ring(ids):
        out = []
        for i in ids:
            pts = arcs[i] if i >= 0 else arcs[~i][::-1]
            out += pts if not out else pts[1:]
        return out
    polys = {}
    for g in topo['objects']['prefs']['geometries']:
        ps = [g['arcs']] if g['type'] == 'Polygon' else g['arcs']
        polys[g['properties']['code']] = [[ring(r) for r in p] for p in ps]
    return polys

def inside(pt, rings):
    x, y = pt; c = False
    for r in rings:
        for (x0, y0), (x1, y1) in zip(r, r[1:] + r[:1]):
            if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0:
                c = not c
    return c

polys = decode_topo(json.load(open(os.path.join(DATA, 'borders.json'), encoding='utf-8')))
path = os.path.join(DATA, 'prefs.json')
data = json.load(open(path, encoding='utf-8'))
bad = []
for p in data['prefs']:
    lat, lon = CAPITAL_OFFICE[p['code']]
    old = (p['cap']['lon'], p['cap']['lat'])
    km = math.hypot((lon - old[0]) * 111 * math.cos(math.radians(lat)), (lat - old[1]) * 111)
    ok = any(inside((lon, lat), poly) for poly in polys[p['code']])
    print(p['code'], p['ja'], f'{km:5.1f}km', '' if ok else 'NG（県の面の外）')
    if not ok: bad.append(p['ja'])
    p['cap']['lon'], p['cap']['lat'] = lon, lat
if bad:
    sys.exit('県の面の外：' + '、'.join(bad))
if '--check' not in sys.argv:
    json.dump(data, open(path, 'w', encoding='utf-8', newline='\n'), ensure_ascii=False, separators=(',', ':'))
    print('prefs.json を書きました')
