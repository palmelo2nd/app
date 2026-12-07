// (1) インポート — なし
// [KB-SYNC] 端末への保存（localStorage）。キーはすべて kakeibo_ で始める（キャッシュ更新で他のアプリに触れないため）。
// トークンは kakeibo_pat_token。無ければ index_fam が保存した family_data 用のトークンを読む
// （APP_TOKEN_KEYS には入れない。index_my を開いたときに自分用のトークンで上書きされ、family_data を読めなくなるため）

const TOKEN_KEY = 'kakeibo_pat_token';
const FAM_TOKEN_KEY = 'index_pat_token_family_data';
const PENDING_KEY = 'kakeibo_pending';
const YEARS_KEY = 'kakeibo_years';

function safeGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}

export function loadToken() { return safeGet(TOKEN_KEY) || safeGet(FAM_TOKEN_KEY) || ''; }
export function saveToken(token) { safeSet(TOKEN_KEY, token); }

// 年ファイル・科目の写し（id は '2026' や 'categories'）
export function loadCache(id) {
    const content = safeGet(`kakeibo_cache_${id}`);
    if (content === null) return null;
    return { content, sha: safeGet(`kakeibo_sha_${id}`) || '' };
}
export function saveCache(id, content, sha) {
    safeSet(`kakeibo_cache_${id}`, content);
    safeSet(`kakeibo_sha_${id}`, sha || '');
}

// 未送信の操作：[{ op: 'upsert'|'delete', year, item?, id? }]
export function loadPending() {
    try { return JSON.parse(safeGet(PENDING_KEY) || '[]'); } catch (_) { return []; }
}
export function savePending(list) { safeSet(PENDING_KEY, JSON.stringify(list)); }

// データのある年の一覧（前回つながったときのもの）
export function loadYears() {
    try { return JSON.parse(safeGet(YEARS_KEY) || '[]'); } catch (_) { return []; }
}
export function saveYears(list) { safeSet(YEARS_KEY, JSON.stringify(list)); }

// [KB-KIND] カレンダーとグラフの絞り込み（すべて／日常／一時）
export function loadTypeFilter() {
    const v = safeGet('kakeibo_type_filter');
    return ['すべて', '日常', '一時'].includes(v) ? v : 'すべて';
}
export function saveTypeFilter(v) { safeSet('kakeibo_type_filter', v); }
