// [RD-BOOK] 機能の記号（資料はreading/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし（Web標準APIのみ使用）
// 本文・一覧・図版の写しの置き場（2026-12-06、brain #-351）。
// それまではlocalStorageに置いていたが、localStorageは同じドメインの全アプリで約5MBを分け合い、
// readingの写し（日経新聞だけで1.3MB）で埋まって日記が投稿できなくなった。容量の大きいIndexedDB（DB「reading」、ストア「kv」）へ移す。
// 呼び出し側（storage.js・shelfStorage.js）を同期のまま使えるよう、起動時に全部をメモリへ読み、書くときはメモリとIndexedDBの両方に書く。
// 起動時に、前の版がlocalStorageに置いた写しをIndexedDBへ移して消し、旧dreamアプリの写し（dream_cache_、今は読まない）も消す。
// IndexedDBが使えない環境だけ、今までどおりlocalStorageに置く。

const DB_NAME = 'reading';
const STORE = 'kv';
// IndexedDBへ移すlocalStorageのキーの頭（中身はキー名のまま入れる）
const MOVE_PREFIXES = ['book_cache_content_', 'book_cache_sha_', 'book_cache_image_', 'reading_cache_content_', 'reading_cache_sha_'];
const DEAD_PREFIXES = ['dream_cache_'];

const mem = new Map();
let db = null; // null＝localStorageで代用

function openDb() {
    return new Promise((resolve, reject) => {
        // 古いiPhoneで開くのが返ってこないことがあるので、3秒で諦める
        setTimeout(() => reject(new Error('IndexedDBが開けません（時間切れ）')), 3000);
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function tx(mode, run) {
    return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const result = run(t.objectStore(STORE));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
    });
}

function localKeys() {
    const keys = [];
    try {
        for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
    } catch (_) { /* 何もしない */ }
    return keys;
}

async function init() {
    try {
        db = await openDb();
        // 全部をメモリへ
        await tx('readonly', store => {
            const req = store.openCursor();
            req.onsuccess = () => {
                const c = req.result;
                if (!c) return;
                mem.set(c.key, c.value);
                c.continue();
            };
        });
        // 前の版のlocalStorageの写しを移す（IndexedDBに書けたものだけlocalStorageから消す）
        const moving = localKeys().filter(k => MOVE_PREFIXES.some(p => k.startsWith(p)));
        if (moving.length) {
            const pairs = moving.map(k => [k, localStorage.getItem(k)]).filter(([, v]) => v != null);
            await tx('readwrite', store => pairs.forEach(([k, v]) => { if (!mem.has(k)) store.put(v, k); }));
            pairs.forEach(([k, v]) => { if (!mem.has(k)) mem.set(k, v); });
            moving.forEach(k => { try { localStorage.removeItem(k); } catch (_) { /* 何もしない */ } });
        }
    } catch (error) {
        console.warn('IndexedDBを使えないため、写しはlocalStorageに置きます', error);
        db = null;
    }
    // 旧dreamアプリの写しは今は読まないので消す（IndexedDBが使えなくても消してよい）
    localKeys().filter(k => DEAD_PREFIXES.some(p => k.startsWith(p)))
        .forEach(k => { try { localStorage.removeItem(k); } catch (_) { /* 何もしない */ } });
}

await init();

/** (4) 値の文字列 or null */
export function cacheGet(key) {
    if (!db) { try { return localStorage.getItem(key); } catch (_) { return null; } }
    return mem.has(key) ? mem.get(key) : null;
}

/** 書けなかったら（localStorageで代用中にあふれたなど）例外を投げる */
export function cacheSet(key, value) {
    if (!db) { localStorage.setItem(key, value); return; }
    mem.set(key, value);
    tx('readwrite', store => { store.put(value, key); })
        .catch(error => console.warn('写しをIndexedDBに残せませんでした', key, error));
}

export function cacheRemove(key) {
    if (!db) { try { localStorage.removeItem(key); } catch (_) { /* 何もしない */ } return; }
    mem.delete(key);
    tx('readwrite', store => { store.delete(key); })
        .catch(error => console.warn('写しをIndexedDBから消せませんでした', key, error));
}

/** (4) 指定した頭で始まるキーの一覧 */
export function cacheKeys(prefix) {
    if (!db) return localKeys().filter(k => k && k.startsWith(prefix));
    return [...mem.keys()].filter(k => k.startsWith(prefix));
}
