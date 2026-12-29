// [ST-PEER] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/peer.md）
// 同業他社との比較：ラベルの点検で開いた1社と、同じ業種（東証33業種）の会社を同じ指標で横に並べる
// （2026-12-29、brain #-685）。比べる会社の選び方（売上の近い順・業績スコアの近い順）と、業種の中央値もここで出す

// ===== 1. インポート =====
// なし（Web標準APIのみ）

/** 比べる指標のキー（表の列の順。中央値もこのキーで出す） */
export const PEER_METRIC_KEYS = [
    'finScore', 'yieldPct', 'per', 'pbr', 'def', 'revenue', 'revenueRate', 'opMarginAvg', 'roeAvg', 'equityAvg', 'payoutAvg',
];

/** maxYear以下の数値の点を年の新しい順に並べる。 */
function recentPoints(points, maxYear) {
    return (points || []).filter(p => Number.isFinite(p.value) && (!maxYear || p.year <= maxYear))
        .sort((a, b) => b.year - a.year);
}

/** 直近n年の平均（点が無ければnull）。 */
export function avgLastYears(points, n, maxYear) {
    const list = recentPoints(points, maxYear).slice(0, n);
    return list.length ? list.reduce((s, p) => s + p.value, 0) / list.length : null;
}

/**
 * 1社の比べる指標を作る。
 * ===== 2. インプット =====
 * @param {object} input
 *   series     financials_recent.csvの系列（metric -> [{year, value}]。金額は百万円）。無ければnull
 *   details    calcFinancialScoreのdetails（売上の伸び・自己資本比率と配当性向の5年平均に使う。
 *              銀行・保険の「売上の伸び」は採点と同じく経常利益の伸び）。無ければnull
 *   close, priceDate  最新の終値と日付（latest_prices.csv）
 *   yieldPct   配当利回り（%）。出せなければnull
 *   finScore   保存済みの業績スコア。無ければnull
 *   def        DEF（ディフェンシブ度）。無ければnull
 *   yutai      株主優待の行（mergeYutaiの行）。無ければnull
 * @returns {object} PEER_METRIC_KEYSの値（出せないものはnull）と、epsYear・bpsYear・revenueYear・hasYutai
 */
export function peerMetrics({ series = null, details = null, close = null, priceDate = '', yieldPct = null, finScore = null, def = null, yutai = null } = {}) {
    // ===== 3. メイン機能 =====
    const priceYear = priceDate ? Number(String(priceDate).slice(0, 4)) : 0;
    const latest = key => recentPoints(series?.[key], priceYear)[0] || null;
    const eps = latest('eps');
    const bps = latest('bps');
    const revenue = latest('revenue'); // 銀行・保険は経常収益（financials_recent.csvのrevenueの行）
    const hasPrice = Number.isFinite(close) && close > 0;
    const num = v => (Number.isFinite(v) ? v : null);
    // ===== 4. アウトプット =====
    return {
        finScore: num(finScore),
        yieldPct: num(yieldPct),
        // PERは赤字（EPSが0以下）なら出さない。PBRも純資産が0以下なら出さない
        per: hasPrice && eps && eps.value > 0 ? close / eps.value : null,
        pbr: hasPrice && bps && bps.value > 0 ? close / bps.value : null,
        def: num(def),
        revenue: revenue ? revenue.value / 100 : null, // 億円
        revenueRate: num(details?.revenueRate) === null ? null : details.revenueRate * 100, // %/年
        opMarginAvg: avgLastYears(series?.op_margin, 5, priceYear),
        roeAvg: avgLastYears(series?.roe, 5, priceYear),
        equityAvg: num(details?.equityAvg),
        payoutAvg: num(details?.payoutAvg),
        epsYear: eps?.year ?? null,
        bpsYear: bps?.year ?? null,
        revenueYear: revenue?.year ?? null,
        hasYutai: !!yutai,
        yutaiMonths: yutai?.rights_months || '',
        yutaiContent: yutai?.content || '',
    };
}

/**
 * 比べる会社を選ぶ。
 * @param {object} target  { code, metrics }
 * @param {Array<object>} rows  同じ業種の会社 [{ code, metrics }]（targetを含んでいてもよい）
 * @param {object} opts  by：'size'（売上の近い順。比の対数の差）か 'score'（業績スコアの近い順）、count：何社
 * @returns {Array<object>} 近い順のrows（targetは除く。比べる値の無い会社も除く）
 */
export function pickPeers(target, rows, { by = 'size', count = 5 } = {}) {
    const distance = r => {
        if (by === 'score') {
            const a = target.metrics.finScore, b = r.metrics.finScore;
            return Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) : null;
        }
        const a = target.metrics.revenue, b = r.metrics.revenue;
        return a > 0 && b > 0 ? Math.abs(Math.log(b / a)) : null;
    };
    return rows.filter(r => r.code !== target.code)
        .map(r => ({ r, d: distance(r) }))
        .filter(x => x.d !== null)
        .sort((x, y) => x.d - y.d || String(x.r.code).localeCompare(String(y.r.code)))
        .slice(0, count)
        .map(x => x.r);
}

/** 数値の中央値（数値が無ければnull）。 */
export function median(values) {
    const list = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (!list.length) return null;
    const mid = Math.floor(list.length / 2);
    return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

/**
 * 業種の中央値の行（PEER_METRIC_KEYSごと）と、優待のある会社の割合。
 * @param {Array<object>} rows [{ metrics }]
 */
export function peerMedianRow(rows) {
    const out = {};
    PEER_METRIC_KEYS.forEach(key => { out[key] = median(rows.map(r => r.metrics[key])); });
    out.yutaiShare = rows.length ? rows.filter(r => r.metrics.hasYutai).length / rows.length : null;
    return out;
}
