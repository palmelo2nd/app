// (1) インポート — 未送信の置き場（IndexedDB）
import { idbGet, idbSet, idbDelete } from './idb.js?v=8';
// キーは年一覧用（id='years'）／年ごとのファイル用（id=西暦4桁）で共用できるよう汎用化している。

const TOKEN_KEY     = 'diary_pat_token';
const NAME_KEY      = 'diary_my_name';
const OLD_NAME_KEY  = 'diary_last_author'; // v1の「前回の投稿者名」。設定の名前の初期値として引き継ぐ
const LAST_SEEN_KEY = 'diary_last_seen';
const DRAFT_KEY     = 'diary_draft';

function contentKey(id) { return `diary_cache_content_${id}`; }
function shaKey(id)     { return `diary_cache_sha_${id}`; }

function safeGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
}
function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); }
}
function safeRemove(key) {
    try { localStorage.removeItem(key); } catch (_) { /* 何もしない */ }
}

// (2) インプット — なし  (3) メイン — localStorage読み取り  (4) アウトプット — 保存済みトークン or null
export function loadToken() {
    return safeGet(TOKEN_KEY);
}

// (2) インプット: token  (3) メイン — localStorage書き込み  (4) アウトプット — なし
export function saveToken(token) {
    safeSet(TOKEN_KEY, token);
}

// (2) インプット: id  (3) メイン — localStorage読み取り  (4) アウトプット — { content, sha } or null
export function loadCache(id) {
    const content = safeGet(contentKey(id));
    const sha     = safeGet(shaKey(id));
    if (!content) return null;
    return { content, sha };
}

// (2) インプット: id, content, sha  (3) メイン — localStorage書き込み  (4) アウトプット — なし
export function saveCache(id, content, sha) {
    safeSet(contentKey(id), content);
    safeSet(shaKey(id),     sha || '');
}

// ===== 設定：自分の名前（この端末で記憶） =====

export function loadMyName() {
    return safeGet(NAME_KEY) || safeGet(OLD_NAME_KEY) || '';
}

export function saveMyName(name) {
    safeSet(NAME_KEY, name);
}

// ===== 新着の印：投稿者ごとの前回開いた時刻（'YYYY/MM/DD HH:MM:SS'）。未保存なら '' =====
// 1台の端末を複数人で使い分けられるよう、名前ごとに記憶する（v4〜）。v3までの共通の値は、最初の1回だけ引き継ぐ

function lastSeenKey(name) { return `${LAST_SEEN_KEY}:${name}`; }

export function loadLastSeen(name) {
    return safeGet(lastSeenKey(name)) || safeGet(LAST_SEEN_KEY) || '';
}

export function saveLastSeen(name, stamp) {
    safeSet(lastSeenKey(name), stamp);
}

// ===== 下書き：新しく書く記事（{ date, body }）とコメント（記事IDごと） =====

function loadDrafts() {
    try { return JSON.parse(safeGet(DRAFT_KEY)) || {}; } catch (_) { return {}; }
}

/** key: 'post'（新しい記事）または 'comment:<記事ID>'。値は文字列またはオブジェクト。 */
export function loadDraft(key) {
    return loadDrafts()[key] ?? null;
}

export function saveDraft(key, value) {
    const drafts = loadDrafts();
    if (value === null || value === '' || (typeof value === 'object' && !value.body)) delete drafts[key];
    else drafts[key] = value;
    if (Object.keys(drafts).length === 0) safeRemove(DRAFT_KEY);
    else safeSet(DRAFT_KEY, JSON.stringify(drafts));
}

// ===== 未送信の操作（圏外対策。2026-11-30、brain #-182） =====
// 投稿・編集・削除・コメント・リアクションを1件ずつ順に残し、電波が戻ったら古い順に送る。写真の中身はCache Storageの diary-pending
// 置き場はIndexedDB（idb.js、キー pending。2026-12-06、#-351）。localStorageはほかのアプリの写しで埋まり、投稿できなくなったため。
// IndexedDBが使えない環境だけ、今までどおりlocalStorage（diary_pending）に置く。

const PENDING_KEY = 'diary_pending';
const PENDING_IDB_KEY = 'pending';
let useIdb = true;

function loadPendingFromLocal() {
    try { return JSON.parse(safeGet(PENDING_KEY)) || []; } catch (_) { return []; }
}

/** (4) 未送信の操作の配列。前の版がlocalStorageに残した分は、IndexedDBへ移してから消す */
export async function loadPendingOps() {
    try {
        const saved = await idbGet(PENDING_IDB_KEY);
        const local = loadPendingFromLocal();
        if (local.length) {
            const merged = [...(saved || []), ...local.filter(op => !(saved || []).some(s => JSON.stringify(s) === JSON.stringify(op)))];
            await idbSet(PENDING_IDB_KEY, merged);
            safeRemove(PENDING_KEY);
            return merged;
        }
        return saved || [];
    } catch (error) {
        console.warn('IndexedDBを使えないため、未送信はlocalStorageに置きます', error);
        useIdb = false;
        return loadPendingFromLocal();
    }
}

// ===== 端末の使用量の内訳（#-351、保存できなかったときの原因調べ） =====
// localStorageは同じドメインの全アプリで約5MBを分け合うので、キーの頭（アプリ名）ごとの量と、大きいキーを返す

/** (4) { totalKB, groups: [[頭, KB]...]（多い順）, keys: [[キー, KB]...]（大きい順、上位5つ） } */
export function storageUsageReport() {
    const groups = {};
    const keys = [];
    let total = 0;
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            const bytes = (k.length + (localStorage.getItem(k) || '').length) * 2; // UTF-16で数える
            total += bytes;
            const head = k.split(/[_\-:.]/)[0] || k;
            groups[head] = (groups[head] || 0) + bytes;
            keys.push([k, bytes]);
        }
    } catch (_) { /* 読めない環境 */ }
    const kb = (b) => Math.round(b / 1024);
    return {
        totalKB: kb(total),
        groups: Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([h, b]) => [h, kb(b)]),
        keys: keys.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, b]) => [k, kb(b)])
    };
}

/** 残せなかったら（容量不足など）例外を投げる。未送信が消えたと気づかないままにしないため */
export async function savePendingOps(ops) {
    if (useIdb) {
        if (ops.length) await idbSet(PENDING_IDB_KEY, ops);
        else await idbDelete(PENDING_IDB_KEY);
        return;
    }
    if (!ops.length) { safeRemove(PENDING_KEY); return; }
    localStorage.setItem(PENDING_KEY, JSON.stringify(ops));
}
