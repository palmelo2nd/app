// [SG-WARS] 機能の記号（資料はshogi/docs/wars.md）
// (1) インポート — なし
// 将棋ウォーズの昇段までの進捗（app_data/shogi/wars.json）を、グラフの点と目盛りにする。DOMは触らない（描くのはapp.js）。
// wars.json は myself/life.md「将棋の記録」の表の写し（reading_copy.pyが5分おきに作る）。2026-12-24、brain #-633

const DAY = 24 * 60 * 60 * 1000;
const dayOf = (date) => Date.parse(date + 'T00:00:00Z') / DAY;

// (2) インプット: rows（wars.jsonのrows）  (4) アウトプット: 持ち時間の一覧（記録の多い順）
export function timesOf(rows) {
    const n = new Map();
    for (const r of rows) n.set(r.time, (n.get(r.time) || 0) + 1);
    return [...n.keys()].sort((a, b) => n.get(b) - n.get(a));
}

// (2) インプット: rows, time（持ち時間）  (4) アウトプット: その持ち時間の行（日付順）
export function rowsOf(rows, time) {
    return rows.filter((r) => r.time === time).sort((a, b) => a.date.localeCompare(b.date));
}

// (2) インプット: rows（1つの持ち時間）  (4) アウトプット: 最新の値と前回との差 { last, diff, rankUp }
export function summary(rows) {
    if (!rows.length) return null;
    const last = rows[rows.length - 1];
    const prev = rows[rows.length - 2];
    if (!prev) return { last, diff: null, rankUp: false };
    const rankUp = prev.rank !== last.rank;
    return { last, diff: rankUp ? null : Math.round((last.pct - prev.pct) * 10) / 10, rankUp };
}

// 縦軸の範囲：10%刻みにそろえ、上下に少し余白。0〜100%の外には出さない
function yRange(rows) {
    const vs = rows.map((r) => r.pct);
    let lo = Math.max(0, Math.floor((Math.min(...vs) - 2) / 10) * 10);
    let hi = Math.min(100, Math.ceil((Math.max(...vs) + 2) / 10) * 10);
    if (hi - lo < 20) { hi = Math.min(100, lo + 20); lo = Math.max(0, hi - 20); }
    return [lo, hi];
}

// (2) インプット: rows（1つの持ち時間・日付順）, size { w, h, left, right, top, bottom }
// (4) アウトプット: { points:[{x,y,row}], segments:[[点…]]（段位ごとに線を切る）, yTicks:[{y,label}], xTicks:[{x,label}], rankMarks:[{x,label}] }
export function layout(rows, size) {
    const { w, h, left, right, top, bottom } = size;
    const [lo, hi] = yRange(rows);
    const d0 = dayOf(rows[0].date);
    const d1 = Math.max(dayOf(rows[rows.length - 1].date), d0 + 1);
    const px = (d) => left + ((d - d0) / (d1 - d0)) * (w - left - right);
    const py = (v) => top + (1 - (v - lo) / (hi - lo)) * (h - top - bottom);
    const points = rows.map((row) => ({ x: px(dayOf(row.date)), y: py(row.pct), row }));
    const segments = [];
    const rankMarks = [];
    points.forEach((p, i) => {
        if (i && p.row.rank !== points[i - 1].row.rank) {
            rankMarks.push({ x: (p.x + points[i - 1].x) / 2, label: p.row.rank });
            segments.push([]);
        }
        if (!segments.length) segments.push([]);
        segments[segments.length - 1].push(p);
    });
    const yTicks = [];
    const step = hi - lo > 50 ? 20 : 10;
    for (let v = lo; v <= hi; v += step) yTicks.push({ y: py(v), label: `${v}%` });
    // 横軸：月の初め（範囲が短いときは最初と最後の日）
    const xTicks = [];
    const start = new Date(d0 * DAY);
    for (let m = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)); m.getTime() / DAY <= d1; m.setUTCMonth(m.getUTCMonth() + 1)) {
        xTicks.push({ x: px(m.getTime() / DAY), label: `${m.getUTCMonth() + 1}月` });
    }
    if (xTicks.length < 2) {
        const md = (r) => `${+r.date.slice(5, 7)}/${+r.date.slice(8, 10)}`;
        xTicks.length = 0;
        xTicks.push({ x: points[0].x, label: md(rows[0]), anchor: 'start' });
        if (rows.length > 1) xTicks.push({ x: points[points.length - 1].x, label: md(rows[rows.length - 1]), anchor: 'end' });
    }
    return { points, segments, yTicks, xTicks, rankMarks };
}

// (2) インプット: points, x（グラフ上の横位置）  (4) アウトプット: いちばん近い点
export function nearest(points, x) {
    let best = points[0];
    for (const p of points) if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
    return best;
}
