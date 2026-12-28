// [ST-YUTAI] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/yutai.md）
// 株主優待の一覧：自動で取った分（yutai.csv）に手で直した分（yutai_manual.csv）を重ね、権利確定月・保有中・文字で絞る
// （2026-12-17、brain #-602）

// ===== 1. インポート =====
// なし（Web標準APIのみ）

// 手で直せる列（yutai_manual.csvで値が入っていれば、自動の値より優先する）
export const YUTAI_MANUAL_COLUMNS = ['rights_months', 'min_shares', 'content', 'long_term', 'value_yen'];

/**
 * 自動の行に手の行を重ねる。
 * ===== 2. インプット =====
 * @param {Array<object>} autoRows   yutai.csvの行（code,name,rights_months,min_shares,content,long_term,min_invest,yutai_yield,…）
 * @param {Array<object>} manualRows yutai_manual.csvの行（code と YUTAI_MANUAL_COLUMNS・note）
 * @returns {Array<object>} 行ごとに manual（手で直した列の名前の配列）を足したもの。手だけにある会社も入る
 */
export function mergeYutai(autoRows, manualRows) {
    // ===== 3. メイン機能 =====
    const byCode = new Map(autoRows.map(r => [r.code, { ...r, manual: [] }]));
    manualRows.forEach(m => {
        if (!m.code) return;
        const row = byCode.get(m.code) || { code: m.code, name: '', source: 'manual', manual: [] };
        YUTAI_MANUAL_COLUMNS.forEach(col => {
            if ((m[col] ?? '') !== '') {
                row[col] = m[col];
                row.manual.push(col);
            }
        });
        if (m.note) row.note = m.note;
        byCode.set(m.code, row);
    });
    // ===== 4. アウトプット =====
    return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
}

/** 「3;9」→ [3, 9] */
export function parseRightsMonths(text) {
    return String(text || '').split(/[;、,]/).map(s => Number(s.trim())).filter(n => n >= 1 && n <= 12);
}

/**
 * 絞り込み。
 * @param {Array<object>} rows mergeYutaiの結果
 * @param {{month?: number, heldOnly?: boolean, heldCodes?: Set<string>, search?: string}} opts
 */
export function filterYutai(rows, { month = 0, heldOnly = false, heldCodes = new Set(), search = '' } = {}) {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
        if (month && !parseRightsMonths(r.rights_months).includes(month)) return false;
        if (heldOnly && !heldCodes.has(r.code)) return false;
        if (q && !`${r.code} ${r.name} ${r.content}`.toLowerCase().includes(q)) return false;
        return true;
    });
}

// ===== 新設・変更・記念・廃止（yutai_news.csv。scripts/fetch_yutai_news.pyが毎日。2026-12-28、brain #-688） =====
export const YUTAI_NEWS_KIND_LABEL = { new: '新設', change: '変更', kinen: '記念', haisi: '廃止' };

/**
 * 気にかける銘柄（保有・優待/高配当ラベル）のコードを集める。
 * @param {Array<object>} holdingsRows holdings.csvの行
 * @param {Array<object>} labelRows    labels.csvの行（L_優待・L_高配当が'1'なら対象）
 * @returns {Map<string, string>} code → '保有'・'ラベル'・'保有・ラベル'
 */
export function buildYutaiWatch(holdingsRows, labelRows) {
    const held = new Set((holdingsRows || []).map(r => r.code).filter(Boolean));
    const labeled = new Set((labelRows || []).filter(r => r['L_優待'] === '1' || r['L_高配当'] === '1').map(r => r.code));
    const out = new Map();
    [...new Set([...held, ...labeled])].forEach(code => {
        out.set(code, [held.has(code) ? '保有' : '', labeled.has(code) ? 'ラベル' : ''].filter(Boolean).join('・'));
    });
    return out;
}

/**
 * 発表日（無ければ初めて見た日）が days 日以内の知らせを、新しい順に返す。
 * @param {Array<object>} newsRows yutai_news.csvの行（kind,code,name,announced,content,rights_months,detail,source_url,first_seen）
 * @param {{today: string, days: number, watch?: Map<string,string>|null}} opts watchを渡すと、その銘柄だけにし、行に watch（理由）を足す
 */
export function pickYutaiNews(newsRows, { today, days, watch = null }) {
    const from = new Date(Date.parse(today) - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return (newsRows || [])
        .filter(r => (r.announced || r.first_seen || '') >= from)
        .filter(r => !watch || watch.has(r.code))
        .map(r => ({ ...r, watch: watch ? watch.get(r.code) : '' }))
        .sort((a, b) => (b.announced || '').localeCompare(a.announced || '') || a.code.localeCompare(b.code));
}
