// (1) インポート — なし
// [KM-SYNC] 端末への保存（localStorage）。キーはすべて kaimono_ で始める（キャッシュ更新で他のアプリに触れないため）。2026-12-28、brain #-672
// トークンは kaimono_pat_token。無ければ index_fam が保存した family_data 用のトークンを読む
// （APP_TOKEN_KEYS には入れない。index_my を開いたときに自分用のトークンで上書きされ、family_data を読めなくなるため。予定表・家計簿と同じ）

const TOKEN_KEY = 'kaimono_pat_token';
const FAM_TOKEN_KEY = 'index_pat_token_family_data';

function safeGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}

export function loadToken() { return safeGet(TOKEN_KEY) || safeGet(FAM_TOKEN_KEY) || ''; }
export function saveToken(token) { safeSet(TOKEN_KEY, token); }

// リストの写し（list.json の中身と sha）
export function loadCache() {
    const content = safeGet('kaimono_cache');
    return content === null ? null : { content, sha: safeGet('kaimono_sha') || '' };
}
export function saveCache(content, sha) { safeSet('kaimono_cache', content); safeSet('kaimono_sha', sha || ''); }

// 未送信の操作（model.js の applyOp に渡す形）
export function loadPending() { try { return JSON.parse(safeGet('kaimono_pending') || '[]'); } catch (_) { return []; } }
export function savePending(list) { safeSet('kaimono_pending', JSON.stringify(list)); }
