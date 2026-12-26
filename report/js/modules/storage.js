// [RP-DATA] 機能の記号（資料はreport/docs/inbox.md。2026-12-22、brain #-618）
// (1) インポート
import { idbGet, idbSet } from './idb.js?v=4';
// 端末への保存。報告書の写しはIndexedDB（データベース report）、ほか（トークン・絞り込み・未送信）はlocalStorage。
// localStorageのキーはすべて report_ で始める（キャッシュ更新で他のアプリに触れないため）。

function safeGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
function safeRemove(key) { try { localStorage.removeItem(key); } catch (_) { /* 何もしない */ } }
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}
function getJSON(key, fallback) {
    try { return JSON.parse(safeGet(key) || '') ?? fallback; } catch (_) { return fallback; }
}

// トークンはIndex（my）が書き込む。無ければreadingのトークン（同じapp_dataを読むため）
export function loadToken() { return safeGet('report_pat_token') || safeGet('book_pat_token') || ''; }
export function saveToken(token) { safeSet('report_pat_token', token); }

// 報告書の写し { <ファイル名>: { sha, text } }。フォルダの一覧の sha が変わったものだけ読み直す
// 置き場はIndexedDB（idb.js、キー files。2026-12-23、brain #-629）。全アプリで約5MBを分け合うlocalStorageで約2MBになったため。
// IndexedDBが使えない端末だけ、前と同じlocalStorageの report_files に置く。前の版の写しは最初に開いたとき移して消す
const FILES_KEY = 'report_files';
const FILES_IDB_KEY = 'files';
let idbOk = true;

export async function loadFiles() {
    try {
        const saved = await idbGet(FILES_IDB_KEY);
        if (saved && typeof saved === 'object') {
            if (safeGet(FILES_KEY) !== null) safeRemove(FILES_KEY);   // 移したあとで残った古い写し
            return saved;
        }
        const old = getJSON(FILES_KEY, null);
        if (old && typeof old === 'object') {
            await idbSet(FILES_IDB_KEY, old);
            safeRemove(FILES_KEY);
            return old;
        }
        return {};
    } catch (error) {
        console.warn('IndexedDBが使えないので、localStorageの写しを使います', error);
        idbOk = false;
        return getJSON(FILES_KEY, {});
    }
}

// 書き込みは順番に（前の保存が終わってから次を書く。最後に渡した写しが残る）
let saving = Promise.resolve();
export function saveFiles(files) {
    const snapshot = { ...files };
    saving = saving.then(async () => {
        if (idbOk) {
            try { await idbSet(FILES_IDB_KEY, snapshot); return; }
            catch (error) { console.warn('IndexedDBに保存できないので、localStorageに置きます', error); idbOk = false; }
        }
        safeSet(FILES_KEY, JSON.stringify(snapshot));
    });
    return saving;
}

// 絞り込み { statuses: [...], open: bool, folder: 'all'|'inbox'|'アプリ'|'アプリ/stock'…, collapsed: [閉じた1段目] }
export function loadFilter() { return getJSON('report_filter', null); }
export function saveFilter(f) { safeSet('report_filter', JSON.stringify(f)); }

// 未送信の操作 [{ kind: 'status'|'reply'|'mark'（報告書）|'fav'|'memo-add'|'memo-edit'|'memo-del'（keep.md）, name, ... , at }]
export function loadPending() { return getJSON('report_pending', []); }
export function savePending(list) { safeSet('report_pending', JSON.stringify(list)); }

// [RP-KEEP] お気に入りとメモのファイル（app_data/report/keep.md）の写し { sha, text }。小さいのでlocalStorage（2026-12-26、brain #-653）
export function loadKeep() { return getJSON('report_keep', { sha: null, text: '' }); }
export function saveKeep(k) { safeSet('report_keep', JSON.stringify(k)); }
