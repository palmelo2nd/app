// [HB-DATA] 機能の記号（資料はhobby/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし（Web標準APIのみ使用）
// 趣味ハブの端末内の保存（localStorage）。キーはすべて hobby_ で始める。

const TOKEN_KEY = 'hobby_pat_token';
const HOBBY_KEY = 'hobby_last_hobby';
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

// 最後に見た趣味（タブ）を覚える
export function loadLastHobby() { return safeGet(HOBBY_KEY) || ''; }
export function saveLastHobby(id) { safeSet(HOBBY_KEY, id); }

// ファイルごとの前回の内容（電波が無いときに見るため）。pathは hobby/shogi.json など
export function loadCache(path) {
    return safeGet(CACHE_PREFIX + path);
}
export function saveCache(path, content) {
    safeSet(CACHE_PREFIX + path, content);
}
