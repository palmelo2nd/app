// [RD-MODES] 機能の記号（資料はreading/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// readingの「dream」「rules」「log」用のLocalStorageキャッシュ（旧dreamアプリのstorage.jsを移した）。
// idには機能ごとの接頭辞（dream_・rules_・log_）を付けて渡す。キーの頭は reading_ で、旧dreamのキャッシュとは混ざらない。
// トークンはbookと共通（book_pat_token）。旧dreamだけで入力していた端末は、初回だけ dream_pat_token を流用する。

// 写しの置き場はIndexedDB（cacheStore.js。2026-12-06、brain #-351）。トークンはlocalStorageのまま
import { cacheGet, cacheSet, cacheRemove } from './cacheStore.js?v=17';

const TOKEN_KEY = 'book_pat_token';
const FALLBACK_TOKEN_KEY = 'dream_pat_token';

function contentKey(id) { return `reading_cache_content_${id}`; }
function shaKey(id)     { return `reading_cache_sha_${id}`; }

export function loadToken() {
    return localStorage.getItem(TOKEN_KEY) || localStorage.getItem(FALLBACK_TOKEN_KEY);
}

export function saveToken(token) {
    localStorage.setItem(TOKEN_KEY, token);
}

export function loadCache(id) {
    const content = cacheGet(contentKey(id));
    const sha     = cacheGet(shaKey(id));
    if (!content) return null;
    return { content, sha };
}

// LocalStorage（全アプリで約5MBを共有）があふれたら残さない。例外を投げると読込が「通信失敗」扱いになるため握りつぶす
// （bookで直したのと同じ不具合。2026-11-27、brain #-107）
export function saveCache(id, content, sha) {
    try {
        cacheSet(contentKey(id), content);
        cacheSet(shaKey(id),     sha);
    } catch (error) {
        cacheRemove(contentKey(id)); cacheRemove(shaKey(id));
        console.warn('端末の一時保存（LocalStorage）がいっぱいのため残せませんでした', error);
    }
}
