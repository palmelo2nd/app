// (1) インポート — なし
// [JP-SYNC] 端末への保存（localStorage）。キーは japan- で始める（キャッシュ更新で他のアプリに触れないため）。
// トークンだけは各アプリにそろえて japan_pat_token（index_my・office が引き継ぐ。index_common の APP_TOKEN_KEYS・office の HANDOFF_KEYS）

const TOKEN_KEY = 'japan_pat_token';
const CACHE_KEY = 'japan-visits-cache';     // 前回 GitHub から読んだ visits.json（未送信の操作は当てていない形）
const SHA_KEY = 'japan-visits-sha';
const PENDING_KEY = 'japan-pending';
const LAYERS_KEY = 'japan-layers';

function safeGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}

export function loadToken() { return safeGet(TOKEN_KEY) || ''; }
export function saveToken(token) { safeSet(TOKEN_KEY, token); }

export function loadCache() {
    const content = safeGet(CACHE_KEY);
    return content === null ? null : { content, sha: safeGet(SHA_KEY) || '' };
}
export function saveCache(content, sha) {
    safeSet(CACHE_KEY, content);
    safeSet(SHA_KEY, sha || '');
}

// 未送信の操作：[{ kind: 'trip'|'pin', op: 'upsert'|'delete', item?, id?, base }]（visits.js の applyOp）
export function loadPending() {
    try { return JSON.parse(safeGet(PENDING_KEY) || '[]'); } catch (_) { return []; }
}
export function savePending(list) { safeSet(PENDING_KEY, JSON.stringify(list)); }

// レイヤーのチェック（既定は両方オン）
export function loadLayers() {
    try {
        const v = JSON.parse(safeGet(LAYERS_KEY) || 'null');
        if (v && typeof v.prefs === 'boolean' && typeof v.visits === 'boolean') return v;
    } catch (_) { /* 下で既定値 */ }
    return { prefs: true, visits: true };
}
export function saveLayers(v) { safeSet(LAYERS_KEY, JSON.stringify(v)); }
