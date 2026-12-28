// [ST-BREAKEVEN] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
/**
 * 日経平均のブル・ベアのETFの「損益の境界になる日経平均の水準」（2026-12-29、brain #-690。方針は
 * office/works/261229_stockの日経平均ブル・インバースの目標レンジ.md）。
 *
 * (1) インポート: なし（Web標準APIのみ）
 */

/**
 * 日経平均（225）に連動するレバレッジ・インバースのETFの表。倍率は日経平均の1日の値動きに対する倍率。
 * 2026-12-29に銘柄マスタ（JPXの上場銘柄一覧から作るmaster.csv）の名前で確かめた。JPX日経400・TOPIXの同種は含めない。
 */
export const NIKKEI_LEVERAGE_ETFS = [
    { code: '1579', name: '日経平均ブル2倍（日興）', leverage: 2 },
    { code: '1358', name: '日経レバレッジ指数（日興）', leverage: 2 },
    { code: '1570', name: '日経レバレッジ（野村）', leverage: 2 },
    { code: '1365', name: 'iFree 日経レバレッジ（大和）', leverage: 2 },
    { code: '1458', name: '楽天 日経レバレッジ', leverage: 2 },
    { code: '1360', name: '日経平均ベア2倍（日興）', leverage: -2 },
    { code: '1357', name: '日経ダブルインバース（野村）', leverage: -2 },
    { code: '1366', name: 'iFree 日経ダブルインバース（大和）', leverage: -2 },
    { code: '1459', name: '楽天 日経ダブルインバース', leverage: -2 },
    { code: '1580', name: '日経平均ベア（日興）', leverage: -1 },
    { code: '1571', name: '日経インバース（野村）', leverage: -1 },
    { code: '1456', name: 'iFree 日経インバース（大和）', leverage: -1 },
];

/**
 * 保有のうち表のETFを銘柄ごとにまとめ、損益の境界になる日経平均の水準を計算する。
 * 境界の日経平均＝今の日経平均×（1＋（取得単価÷現在値−1）÷倍率）。日々倍率を掛け直す型なので目安。
 *
 * (2) インプット: holdingsRows — holdings.csvの行、options — { owner（対象の所有者）, priceMap（code→{ close, date }）,
 *                nikkeiMap（date→日経平均の終値）, etfs（既定はNIKKEI_LEVERAGE_ETFS） }
 * (3) メイン: 所有者と表で絞り、口座をまたいで株数を合わせ、取得単価は株数で加重平均する。現在値の日付の日経平均を使う
 * (4) アウトプット: [{ code, name, leverage, shares, avgCost, price, priceDate, pnlRate, pnlAmount,
 *                    nikkeiChange, nikkeiClose, breakevenLevel }]（倍率の大きい順→コード順）。
 *                  現在値が無ければprice以下はnull、その日の日経平均が無ければnikkeiClose・breakevenLevelはnull
 */
export function buildBreakevenRows(holdingsRows, { owner, priceMap, nikkeiMap, etfs = NIKKEI_LEVERAGE_ETFS }) {
    const etfMap = new Map(etfs.map(e => [e.code, e]));
    const groups = new Map();
    holdingsRows.forEach(r => {
        if (r.owner !== owner || !etfMap.has(r.code)) return;
        const shares = Number(r.shares);
        const cost = Number(r.avg_cost);
        if (!(shares > 0) || !(cost > 0)) return;
        const g = groups.get(r.code) || { shares: 0, costTotal: 0 };
        g.shares += shares;
        g.costTotal += shares * cost;
        groups.set(r.code, g);
    });

    return [...groups].map(([code, g]) => {
        const etf = etfMap.get(code);
        const avgCost = g.costTotal / g.shares;
        const quote = priceMap.get(code);
        const price = quote && Number(quote.close) > 0 ? Number(quote.close) : null;
        const row = {
            code, name: etf.name, leverage: etf.leverage, shares: g.shares, avgCost,
            price, priceDate: quote ? quote.date : null,
            pnlRate: null, pnlAmount: null, nikkeiChange: null, nikkeiClose: null, breakevenLevel: null,
        };
        if (price === null) return row;
        row.pnlRate = price / avgCost - 1;
        row.pnlAmount = (price - avgCost) * g.shares;
        row.nikkeiChange = (avgCost / price - 1) / etf.leverage;
        const nikkei = nikkeiMap.get(row.priceDate);
        if (nikkei > 0) {
            row.nikkeiClose = nikkei;
            row.breakevenLevel = nikkei * (1 + row.nikkeiChange);
        }
        return row;
    }).sort((a, b) => (b.leverage - a.leverage) || a.code.localeCompare(b.code));
}

/**
 * 日経平均の終値の列から、基準日までの直近の月数分を取り出す。
 *
 * (2) インプット: nikkeiRows — [{ date, close }]、options — { endDate（YYYY-MM-DD）, months（既定6） }
 * (3) メイン: endDateのmonthsか月前の同じ日より後で、endDate以前の行を日付順に並べる
 * (4) アウトプット: [{ date, close }]（closeは数値）
 */
export function pickRecentCloses(nikkeiRows, { endDate, months = 6 }) {
    const [y, m, d] = endDate.split('-').map(Number);
    // 月末から数えるとき（8/31の6か月前など）に翌月へ繰り越さないよう、その月の末日で止める
    const lastDay = new Date(Date.UTC(y, m - 1 - months + 1, 0)).getUTCDate();
    const start = new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay)));
    const startStr = start.toISOString().slice(0, 10);
    return nikkeiRows
        .map(r => ({ date: r.date, close: Number(r.close) }))
        .filter(r => r.date > startStr && r.date <= endDate && r.close > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 折れ線（日経平均の終値）と横線（境界の水準）の座標を計算する。
 *
 * (2) インプット: closes — [{ date, close }]、levels — 数値の配列、options — { width, height, padLeft, padRight, padTop, padBottom }
 * (3) メイン: 縦軸は終値と横線が入る範囲に上下5%の余白を足す。終値の範囲から30%より離れた横線は範囲に入れず、
 *            上端・下端に寄せる（図がつぶれないため）。横軸は日付の並び順で等間隔
 * (4) アウトプット: { points: [{ x, y, date, close }], levelYs: number[]（levelsと同じ順）,
 *                    levelOff: (-1|0|1)[]（1＝上にはみ出し、-1＝下にはみ出し）, min, max, ticks: [{ value, y }] }
 */
export function buildBreakevenChartGeometry(closes, levels, { width, height, padLeft, padRight, padTop, padBottom }) {
    const closeMin = Math.min(...closes.map(c => c.close));
    const closeMax = Math.max(...closes.map(c => c.close));
    const offOf = v => (v > closeMax * 1.3 ? 1 : v < closeMin * 0.7 ? -1 : 0);
    const values = [...closes.map(c => c.close), ...levels.filter(v => Number.isFinite(v) && offOf(v) === 0)];
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (!(max > min)) { min -= 1; max += 1; }
    const margin = (max - min) * 0.05;
    min -= margin;
    max += margin;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;
    const yOf = v => padTop + (1 - (v - min) / (max - min)) * plotH;
    const step = closes.length > 1 ? plotW / (closes.length - 1) : 0;
    const points = closes.map((c, i) => ({ x: padLeft + step * i, y: yOf(c.close), date: c.date, close: c.close }));
    const tickStep = niceStep((max - min) / 4);
    const ticks = [];
    for (let v = Math.ceil(min / tickStep) * tickStep; v <= max; v += tickStep) ticks.push({ value: v, y: yOf(v) });
    const levelOff = levels.map(v => (Number.isFinite(v) ? offOf(v) : 0));
    const levelYs = levels.map((v, i) => (!Number.isFinite(v) ? null : levelOff[i] === 1 ? padTop : levelOff[i] === -1 ? padTop + plotH : yOf(v)));
    return { points, levelYs, levelOff, min, max, ticks };
}

/** 目盛りの間隔を1・2・5×10のべき乗に丸める。 */
function niceStep(raw) {
    const p = 10 ** Math.floor(Math.log10(raw));
    const n = raw / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
