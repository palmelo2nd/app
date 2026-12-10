// [SD-SYNC] 端末の写し（IndexedDB）とトークン。localStorageは全アプリで約5MBを分け合うので、相談と写真はIndexedDBに置く
// (1) インポート — なし。2026-12-10、brain #-443
// キー：talk:<id>＝{ data, sha }、image:<id>＝Blob、settings＝設定、people＝人のメモ [{ id, data, sha }]

let dbPromise = null;
function db() {
    dbPromise ??= new Promise((resolve, reject) => {
        const req = indexedDB.open('soudan', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    return dbPromise;
}
async function run(mode, work) {
    const store = (await db()).transaction('kv', mode).objectStore('kv');
    return new Promise((resolve, reject) => {
        const req = work(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
// 写しが使えない環境（プライベートブラウズなど）でも、通信があれば動くように失敗は飲み込む
const quiet = promise => promise.catch(e => { console.warn('端末の写しを使えません', e); return undefined; });

export const get = key => quiet(run('readonly', s => s.get(key)));
export const set = (key, value) => quiet(run('readwrite', s => s.put(value, key)));
export async function talks() {
    const range = IDBKeyRange.bound('talk:', 'talk:￿');
    return (await quiet(run('readonly', s => s.getAll(range)))) || [];
}

const TOKEN_KEY = 'soudan_pat_token';   // 入口（index_my・office）が書き込む
const LAST_KEY = 'soudan_last';         // 前回見ていた { person, room, talk }
const ls = fn => { try { return fn(); } catch { return null; } };
export const loadToken = () => ls(() => localStorage.getItem(TOKEN_KEY)) || '';
export const saveToken = t => ls(() => localStorage.setItem(TOKEN_KEY, t));
export const loadLast = () => ls(() => JSON.parse(localStorage.getItem(LAST_KEY))) || {};
export const saveLast = v => ls(() => localStorage.setItem(LAST_KEY, JSON.stringify(v)));
