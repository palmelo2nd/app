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

// [OF-APPS] トークンの引き継ぎ（2026-12-05、ご本人の希望。#-350の対話で）：officeから開いた日記などのアプリでトークンを入れ直さずに済むよう、
// 読み込みに成功したトークン（＝今使えるもの）を、index_myと同じく各アプリのキーへ書き、読むデータリポジトリをapp_dataにする。
// officeはmy専用なので、ここから開くアプリもmy（app_data）で動かす。キーの一覧はindex_commonのAPP_TOKEN_KEYSに、hobby・flickflockを足したもの
const HANDOFF_KEYS = [
    'brain_pat_token', 'stock_token', 'cook_pat_token', 'book_pat_token',
    'dream_pat_token', 'memory_pat_token', 'kanzi_pat_token', 'diary_pat_token', 'typing_pat_token', 'note_pat_token', 'skillmap_pat_token', 'opnote_pat_token', 'shogi_pat_token',
    'hobby_pat_token', 'flickflock_pat_token', 'japan_pat_token', 'soudan_pat_token', 'bodymap_pat_token', 'report_pat_token', 'index_pat_token_app_data'
];
let handedOff = null;
export function handOffToken(token) {
    if (!token || handedOff === token) return;   // 10秒ごとの読み直しで毎回は書かない
    safeSet(TOKEN_KEY, token);
    safeSet('app_data_repo', 'app_data');
    HANDOFF_KEYS.forEach(key => safeSet(key, token));
    handedOff = token;
}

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
