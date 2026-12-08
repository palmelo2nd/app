// (1) インポート — なし
// [JP-GEO] 押した位置がどの県かを、手元で決める（必須①。外部の逆ジオコーディングは使わない）。
// 県の面（data/borders.json を GeoJSON にしたもの）で点と多角形の内外判定をし、どの面にも入らなければ
// 一番近い県の境界（NEAR_KM 以内）を候補にする（簡略化で海岸の点が面の外に落ちるため）。それより遠ければ null。

const NEAR_KM = 30;

let shapes = [];   // [{ code, polys: [[ring, ...holes], ...], bbox: [minX, minY, maxX, maxY] }]

/** 県の面（FeatureCollection。properties.code）を覚える */
export function setPrefShapes(geojson) {
    shapes = geojson.features.map(f => {
        const g = f.geometry;
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        polys.forEach(p => p[0].forEach(([x, y]) => {
            if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
        }));
        return { code: f.properties.code, polys, bbox: [minX, minY, maxX, maxY] };
    });
}

function inRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

function inPoly(x, y, poly) {
    if (!inRing(x, y, poly[0])) return false;
    for (let h = 1; h < poly.length; h++) if (inRing(x, y, poly[h])) return false;
    return true;
}

/** 点から線分までの距離（km。その場所の近くでは平らとみなす） */
function segKm(px, py, ax, ay, bx, by, kx, ky) {
    const x1 = (ax - px) * kx, y1 = (ay - py) * ky, x2 = (bx - px) * kx, y2 = (by - py) * ky;
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? -(x1 * dx + y1 * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = x1 + t * dx, cy = y1 + t * dy;
    return Math.sqrt(cx * cx + cy * cy);
}

/**
 * (2) インプット: 経度・緯度
 * (4) アウトプット: { code, how: 'inside'|'near', km } または null（NEAR_KM より遠い）
 */
export function prefOf(lng, lat) {
    for (const s of shapes) {
        const [x0, y0, x1, y1] = s.bbox;
        if (lng < x0 || lng > x1 || lat < y0 || lat > y1) continue;
        if (s.polys.some(p => inPoly(lng, lat, p))) return { code: s.code, how: 'inside', km: 0 };
    }
    const ky = 110.57, kx = 111.32 * Math.cos(lat * Math.PI / 180);
    const padX = NEAR_KM / kx, padY = NEAR_KM / ky;
    let best = null;
    for (const s of shapes) {
        const [x0, y0, x1, y1] = s.bbox;
        if (lng < x0 - padX || lng > x1 + padX || lat < y0 - padY || lat > y1 + padY) continue;
        for (const poly of s.polys) for (const ring of poly) {
            for (let i = 1; i < ring.length; i++) {
                const d = segKm(lng, lat, ring[i - 1][0], ring[i - 1][1], ring[i][0], ring[i][1], kx, ky);
                if (d <= NEAR_KM && (!best || d < best.km)) best = { code: s.code, how: 'near', km: d };
            }
        }
    }
    return best;
}
