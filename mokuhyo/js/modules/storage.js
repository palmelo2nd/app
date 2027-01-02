// (1) インポート — なし
// [MH-SYNC] 端末への保存（localStorage）。キーはすべて mokuhyo_ で始める（キャッシュ更新で他のアプリに触れないため）。2027-01-02、brain #-715
// トークンは mokuhyo_pat_token。無ければ index_fam が保存した family_data 用のトークンを読む
// （APP_TOKEN_KEYS には入れない。index_my を開いたときに自分用のトークンで上書きされ、family_data を読めなくなるため。予定表・家計簿と同じ）

const TOKEN_KEY = 'mokuhyo_pat_token';
const FAM_TOKEN_KEY = 'index_pat_token_family_data';

function safeGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}

export function loadToken() { return safeGet(TOKEN_KEY) || safeGet(FAM_TOKEN_KEY) || ''; }
export function saveToken(token) { safeSet(TOKEN_KEY, token); }

// ファイルの写し（name＝'2027' などの年か 'people'。中身と sha）
export function loadCache(name) {
    const content = safeGet(`mokuhyo_cache_${name}`);
    return content === null ? null : { content, sha: safeGet(`mokuhyo_sha_${name}`) || '' };
}
export function saveCache(name, content, sha) { safeSet(`mokuhyo_cache_${name}`, content); safeSet(`mokuhyo_sha_${name}`, sha || ''); }

// 未送信の操作（{ file, op, … }。model.js の applyGoalOp・applyPeopleOp に渡す形）
export function loadPending() { try { return JSON.parse(safeGet('mokuhyo_pending') || '[]'); } catch (_) { return []; } }
export function savePending(list) { safeSet('mokuhyo_pending', JSON.stringify(list)); }

// 最後に見ていた画面（{ mode:'month'|'year'|'list', period }）
export function loadView() { try { return JSON.parse(safeGet('mokuhyo_view') || 'null'); } catch (_) { return null; } }
export function saveView(v) { safeSet('mokuhyo_view', JSON.stringify(v)); }
