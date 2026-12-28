// (1) インポート — なし
// [YT-SYNC] 端末への保存（localStorage）。キーはすべて yotei_ で始める（キャッシュ更新で他のアプリに触れないため）。
// トークンは yotei_pat_token。無ければ index_fam が保存した family_data 用のトークンを読む
// （APP_TOKEN_KEYS には入れない。index_my を開いたときに自分用のトークンで上書きされ、family_data を読めなくなるため。kakeiboと同じ）

const TOKEN_KEY = 'yotei_pat_token';
const FAM_TOKEN_KEY = 'index_pat_token_family_data';

function safeGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}
function getJSON(key, fallback) {
    try { return JSON.parse(safeGet(key) || '') ?? fallback; } catch (_) { return fallback; }
}

export function loadToken() { return safeGet(TOKEN_KEY) || safeGet(FAM_TOKEN_KEY) || ''; }
export function saveToken(token) { safeSet(TOKEN_KEY, token); }

// [YT-SET] この端末で使う人（'パパ' | 'ママ' | ''）
// 使う人はid（papa・mama）。名前で持っていたころの値も読み替える
export function loadMe() { const v = ({ 'パパ': 'papa', 'ママ': 'mama' })[safeGet('yotei_me')] || safeGet('yotei_me'); return v === 'papa' || v === 'mama' ? v : ''; }
export function saveMe(v) { safeSet('yotei_me', v); }

// 年ファイル・タグの写し（id は '2026' や 'tags'）
export function loadCache(id) {
    const content = safeGet(`yotei_cache_${id}`);
    if (content === null) return null;
    return { content, sha: safeGet(`yotei_sha_${id}`) || '' };
}
export function saveCache(id, content, sha) {
    safeSet(`yotei_cache_${id}`, content);
    safeSet(`yotei_sha_${id}`, sha || '');
}

// 未送信の操作（model.js の applyOp に渡す形）
export function loadPending() { return getJSON('yotei_pending', []); }
export function savePending(list) { safeSet('yotei_pending', JSON.stringify(list)); }

// [YT-NEW] 予定ごとの「最後に見た時刻」と、初めて開いた時刻（それより前の書き込みは新着にしない）
export function loadSeen() { return getJSON('yotei_seen', {}); }
export function saveSeen(map) { safeSet('yotei_seen', JSON.stringify(map)); }
export function loadSeenBase() {
    let v = safeGet('yotei_seen_base');
    if (!v) { v = new Date().toISOString(); safeSet('yotei_seen_base', v); }
    return v;
}

// [YT-LIST] 一覧の絞り込み（{ who: [], tags: [] }）
export function loadFilter() { const f = getJSON('yotei_filter', {}); const old = { 'パパ': 'papa', 'ママ': 'mama', 'M': 'm', '家族': 'all' }; return { who: (f.who || []).map(w => old[w] || w), tags: f.tags || [] }; }
export function saveFilter(f) { safeSet('yotei_filter', JSON.stringify(f)); }
