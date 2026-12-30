// [ST-YUTAIREC] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/yutai_record.md）
// 優待の記録と金額：届いた優待の記録（yutai_history.csv）・サイトの額面から、銘柄の年の価値と
// 配当＋優待の利回り、年ごと・銘柄ごとの配当＋優待の合計を出す（2026-12-29、brain #-698。仕様は office/works/261229_stockの優待の実績と金額.md）

// ===== 1. インポート =====
// なし（Web標準APIのみ。権利確定月の読み方は yutai.js の parseRightsMonths と同じ考え方を内に持つ）

export const YUTAI_HISTORY_HEADERS = ['id', 'owner', 'code', 'name', 'rights_month', 'received_on', 'content', 'value_yen', 'expires_on', 'note', 'updated_at'];

// 年の価値の出どころ（表示用の短い名前）
export const YUTAI_VALUE_SOURCE_LABEL = { manual: '手入力', record: '記録', face: '額面', yield: '利回りから', none: 'なし' };

/** 「3;9」→ [3, 9] */
function parseMonths(text) {
    return String(text || '').split(/[;、,]/).map(s => Number(s.trim())).filter(n => n >= 1 && n <= 12);
}

/** 空でなく数として読める値なら数、そうでなければnull */
function toNumber(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    const n = Number(String(value).replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
}

/**
 * 優待の内容の文章から額面（1回分の円）を読む。「〇円相当」の数を使い、いくつかあれば最小の値（「～」も最小の値）。
 * ===== 2. インプット =====
 * @param {string} content 例「QUOカード（500円相当～）」「自社製品（1,000円相当）」「1セット」
 * ===== 4. アウトプット =====
 * @returns {number|null} 読めなければnull
 */
export function parseFaceValue(content) {
    // ===== 3. メイン機能 =====
    const values = [...String(content || '').matchAll(/([\d,]+)\s*円相当/g)]
        .map(m => Number(m[1].replace(/,/g, '')))
        .filter(n => Number.isFinite(n) && n > 0);
    return values.length ? Math.min(...values) : null;
}

/**
 * 直近の権利月（今月より前で、いちばん新しい権利確定月）を「YYYY-MM」で返す。届くのは権利月の数か月後のため、今月は含めない。
 * @param {string} rightsMonths 「3;9」
 * @param {string} today 「YYYY-MM-DD」
 * @returns {string} 権利月が無ければ ''
 */
export function latestRightsMonth(rightsMonths, today) {
    const months = parseMonths(rightsMonths);
    if (!months.length) return '';
    const year = Number(String(today).slice(0, 4));
    const month = Number(String(today).slice(5, 7));
    const before = months.filter(m => m < month);
    const pad = m => String(m).padStart(2, '0');
    return before.length ? `${year}-${pad(Math.max(...before))}` : `${year - 1}-${pad(Math.max(...months))}`;
}

/** 記録の並べ方：新しい順（権利月→届いた日→更新日時） */
function compareRecordDesc(a, b) {
    return String(b.rights_month || '').localeCompare(String(a.rights_month || ''))
        || String(b.received_on || '').localeCompare(String(a.received_on || ''))
        || String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
}

/**
 * 銘柄の年の価値。権利月ごとに「手入力（yutai_manual.csvのvalue_yen）＞いちばん新しい記録の実感＞サイトの額面
 * （内容の「〇円相当」、読めなければ優待利回り×必要投資金額を権利月の数で割った値）」で1回分を決め、合計する。
 * どの権利月も決まらなければ total は null（利回りに足さない）。value_yen はどれも1回分の円。
 * @param {object|null} yutaiRow   mergeYutaiの行（rights_months,content,min_invest,yutai_yield,value_yen,manual）
 * @param {Array<object>} records  その銘柄の yutai_history.csv の行（ownerは問わない）
 * @returns {{total: number|null, parts: Array<{month: number, value: number|null, source: string}>}}
 */
export function yutaiAnnualValue(yutaiRow, records = []) {
    let months = parseMonths(yutaiRow?.rights_months);
    // 優待DBに無い（廃止など）銘柄でも、記録があればその権利月で数える
    if (!months.length) months = [...new Set(records.map(r => Number(String(r.rights_month || '').slice(5, 7))).filter(m => m >= 1 && m <= 12))].sort((a, b) => a - b);
    const manualValue = yutaiRow && (yutaiRow.manual || []).includes('value_yen') ? toNumber(yutaiRow.value_yen) : null;
    const face = yutaiRow ? parseFaceValue(yutaiRow.content) : null;
    const yieldPct = toNumber(yutaiRow?.yutai_yield);
    const minInvest = toNumber(yutaiRow?.min_invest);
    const fromYield = face === null && yieldPct !== null && minInvest !== null && months.length
        ? Math.round(minInvest * yieldPct / 100 / months.length) : null;
    const sorted = [...records].sort(compareRecordDesc);

    const parts = months.map(month => {
        if (manualValue !== null) return { month, value: manualValue, source: 'manual' };
        const rec = sorted.find(r => Number(String(r.rights_month || '').slice(5, 7)) === month && toNumber(r.value_yen) !== null);
        if (rec) return { month, value: toNumber(rec.value_yen), source: 'record' };
        if (face !== null) return { month, value: face, source: 'face' };
        if (fromYield !== null) return { month, value: fromYield, source: 'yield' };
        return { month, value: null, source: 'none' };
    });
    const known = parts.filter(p => p.value !== null);
    return { total: known.length ? known.reduce((s, p) => s + p.value, 0) : null, parts };
}

/**
 * code → 年の価値 のMapを作る（優待DBの全社と、記録だけにある銘柄）。
 * @param {Array<object>} yutaiRows   mergeYutaiの結果
 * @param {Array<object>} historyRows yutai_history.csv の行
 * @returns {Map<string, {total: number|null, parts: Array, minShares: number|null, minInvest: number|null}>}
 */
export function buildYutaiValueMap(yutaiRows, historyRows) {
    const byCode = new Map();
    (historyRows || []).forEach(r => {
        if (!r.code) return;
        if (!byCode.has(r.code)) byCode.set(r.code, []);
        byCode.get(r.code).push(r);
    });
    const map = new Map();
    const rowByCode = new Map((yutaiRows || []).map(r => [r.code, r]));
    new Set([...rowByCode.keys(), ...byCode.keys()]).forEach(code => {
        const row = rowByCode.get(code) || null;
        const v = yutaiAnnualValue(row, byCode.get(code) || []);
        map.set(code, { ...v, minShares: toNumber(row?.min_shares), minInvest: toNumber(row?.min_invest) });
    });
    return map;
}

/**
 * 候補一覧の優待利回り（％）：年の価値 ÷（必要株数×株価）。必要株数が無ければ必要投資金額で割る。
 * @returns {number|null}
 */
export function candidateYutaiYield(value, close) {
    if (!value || value.total === null) return null;
    const invest = value.minShares && close > 0 ? value.minShares * close : value.minInvest;
    return invest > 0 ? value.total / invest * 100 : null;
}

/**
 * 保有の優待利回り（％）。必要株数は同じ所有者×銘柄の合計株数（証券会社・口座をまたぐ）で判定する（2026-12-30、brain #-699）。
 * 届けば年の価値は所有者×銘柄で1回分だけ数え、行の株数に応じて割り振る：
 *   行の優待＝年の価値×（行の株数÷合計株数）、行の利回り＝それ÷（行の株数×株価）＝年の価値÷（合計株数×株価）。
 * 届かなければ0。必要株数が分からなければnull。長期保有の条件は見ない（最小の条件で計算）。
 * @param {number} shares      その行の株数
 * @param {number} totalShares 同じ所有者×銘柄の合計株数（省略すると行の株数）
 * @returns {number|null}
 */
export function holdingYutaiYield(value, shares, close, totalShares = shares) {
    if (!value || value.total === null || !(shares > 0) || !(close > 0) || !value.minShares) return null;
    const total = totalShares > 0 ? Math.max(totalShares, shares) : shares;
    if (total < value.minShares) return 0;
    return value.total / (total * close) * 100;
}

/**
 * 保有の行から、所有者×銘柄ごとの合計株数を出す（証券会社・口座をまたいで合算。所有者が違えば別の株主として分ける）。
 * @param {Array<object>} rows holdings.csv の行（owner,code,shares）
 * @returns {Map<string, number>} キーは `${owner}|${code}`
 */
export function sumSharesByOwnerCode(rows) {
    const map = new Map();
    (rows || []).forEach(r => {
        const n = Number(r.shares);
        if (!r.code || !(n > 0)) return;
        const key = `${r.owner || ''}|${r.code}`;
        map.set(key, (map.get(key) || 0) + n);
    });
    return map;
}

/**
 * 年ごと・銘柄ごとの「配当の受け取り＋優待の実感」。配当は受取日、優待は届いた日の年で数える。
 * @param {Array<object>} dividendRows dividend_history.csv の行（owner,code,name,date,amount）
 * @param {Array<object>} yutaiRows    yutai_history.csv の行（owner,code,name,received_on,value_yen）
 * @param {{owner?: string}} opts ownerを渡すとその所有者だけ
 * @returns {Array<{year: string, dividend: number, yutai: number, total: number, byCode: Array<{code, name, dividend, yutai, total}>}>} 新しい年が先
 */
export function sumDividendAndYutai(dividendRows, yutaiRows, { owner = '' } = {}) {
    const years = new Map(); // year -> Map(code -> 行)
    const add = (year, code, name, key, amount) => {
        if (!/^\d{4}$/.test(year) || !Number.isFinite(amount)) return;
        if (!years.has(year)) years.set(year, new Map());
        const codes = years.get(year);
        if (!codes.has(code)) codes.set(code, { code, name: name || '', dividend: 0, yutai: 0, total: 0 });
        const row = codes.get(code);
        if (!row.name && name) row.name = name;
        row[key] += amount;
        row.total += amount;
    };
    (dividendRows || []).filter(r => !owner || r.owner === owner)
        .forEach(r => add(String(r.date || '').slice(0, 4), r.code || '', r.name, 'dividend', Number(r.amount)));
    (yutaiRows || []).filter(r => !owner || r.owner === owner)
        .forEach(r => { const v = toNumber(r.value_yen); if (v !== null) add(String(r.received_on || '').slice(0, 4), r.code || '', r.name, 'yutai', v); });
    return [...years.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([year, codes]) => {
        const byCode = [...codes.values()].sort((a, b) => b.total - a.total || a.code.localeCompare(b.code));
        const sum = key => byCode.reduce((s, r) => s + r[key], 0);
        return { year, dividend: sum('dividend'), yutai: sum('yutai'), total: sum('total'), byCode };
    });
}
