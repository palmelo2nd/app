// (1) インポート — なし（Web標準APIのみ使用）
// officeの端末内の保存（localStorage）。キーはすべて office_ で始める。

const TOKEN_KEY = 'office_pat_token';
const CACHE_KEY = 'office_cache_status';

function safeGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
}
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}

// トークンはIndexが用途ごとに書き込む。無ければ日記のトークンを使う（同じ人が同じ端末で使うため。hobbyと同じ）
export function loadToken() {
    return safeGet(TOKEN_KEY) || safeGet('diary_pat_token');
}
export function saveToken(token) { safeSet(TOKEN_KEY, token); }

// 前回の status.json（電波が無いときに見るため）
export function loadCache() { return safeGet(CACHE_KEY); }
export function saveCache(content) { safeSet(CACHE_KEY, content); }

// 前回の portal.json（2026-12-02、brain #-254）
const PORTAL_CACHE_KEY = 'office_cache_portal';
export function loadPortalCache() { return safeGet(PORTAL_CACHE_KEY); }
export function savePortalCache(content) { safeSet(PORTAL_CACHE_KEY, content); }

// 表示するアプリの一覧（app_data/index/apps.json。圏外のときに使う。2026-12-02、brain #-265）
const APPS_CACHE_KEY = 'office_cache_apps';
export function loadAppsCache() {
    try { const ids = JSON.parse(safeGet(APPS_CACHE_KEY)); return Array.isArray(ids) ? ids : null; } catch (_) { return null; }
}
export function saveAppsCache(ids) { safeSet(APPS_CACHE_KEY, JSON.stringify(ids)); }

// テキスト表示のON/OFF（2026-12-03、brain #-296）。端末ごとに覚える。既定はON（保存が無ければON）
const TEXT_MODE_KEY = 'office_text_mode';
export function loadTextMode() { return safeGet(TEXT_MODE_KEY) !== '0'; }
export function saveTextMode(on) { safeSet(TEXT_MODE_KEY, on ? '1' : '0'); }
