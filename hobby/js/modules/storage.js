// [HB-DATA] 機能の記号（資料はhobby/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし（Web標準APIのみ使用）
// 趣味ハブの端末内の保存（localStorage）。キーはすべて hobby_ で始める。

const TOKEN_KEY = 'hobby_pat_token';
const FILTER_KEY = 'hobby_filter';
const CACHE_PREFIX = 'hobby_cache_';

function safeGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
}
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}

// トークンはIndexが用途ごとに書き込む。無ければ日記のトークンを使う（同じ人が同じ端末で使うため）
export function loadToken() {
    return safeGet(TOKEN_KEY) || safeGet('diary_pat_token');
}

export function saveToken(token) {
    safeSet(TOKEN_KEY, token);
}

// フィルターで外した趣味のid（2026-12-02、brain #-284。外したものを覚えるので、新しい趣味は最初から表示される）
export function loadHidden() {
    try { const a = JSON.parse(safeGet(FILTER_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; }
}
export function saveHidden(ids) { safeSet(FILTER_KEY, JSON.stringify(ids)); }

// ファイルごとの前回の内容（電波が無いときに見るため）。pathは hobby/shogi.json など
export function loadCache(path) {
    return safeGet(CACHE_PREFIX + path);
}
export function saveCache(path, content) {
    safeSet(CACHE_PREFIX + path, content);
}
