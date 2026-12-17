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
