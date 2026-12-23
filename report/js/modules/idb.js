// (1) インポート — なし（Web標準APIのみ使用）
// [RP-DATA] IndexedDBの小さなキーと値の置き場（diary/js/modules/idb.jsの複製。2026-12-23、brain #-629）。
// localStorageは同じドメインの全アプリで約5MBを分け合い、報告書の写しが約2MBになったため、写し（report_files）はこちらに置く。
// データベース名は「report」、ストアは「kv」。値は構造化複製できるもの（配列・オブジェクト・文字列）をそのまま入れる。

const DB_NAME = 'report';
const STORE = 'kv';
let dbPromise = null;

function openDb() {
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            // 古いiPhoneで開くのが返ってこないことがあるので、3秒で諦める（呼び出し側がlocalStorageに切り替える）
            setTimeout(() => reject(new Error('IndexedDBが開けません（時間切れ）')), 3000);
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => req.result.createObjectStore(STORE);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        dbPromise.catch(() => { dbPromise = null; }); // 失敗したら次に開き直す
    }
    return dbPromise;
}

function request(mode, run) {
    return openDb().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = run(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    }));
}

/** (4) 値。無ければ undefined。開けない環境では例外 */
export function idbGet(key) { return request('readonly', s => s.get(key)); }
/** 書けなかったら例外 */
export function idbSet(key, value) { return request('readwrite', s => s.put(value, key)); }
export function idbDelete(key) { return request('readwrite', s => s.delete(key)); }
