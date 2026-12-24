// [SG-SYNC] 機能の記号（資料はshogi/docs/note.md）
// (1) インポート — なし（Web標準APIのみ使用）
// 端末への保存（localStorage）。キーはすべて「shogi_」で始める（同じオリジンの他アプリと混ざらないため）。
//   shogi_pat_token        … トークン（入口index_myが書き込む）
//   shogi_index            … { list: [{ id, name, updated }], sha, dirty }
//   shogi_note_<id>        … { note, sha, dirty }（dirty＝GitHubへ未送信の変更がある）
//   shogi_deleted          … 消したがGitHubからはまだ消せていないノート [{ id, sha }]
//   shogi_view             … { noteId, nodeId, flipped }（前回見ていた所）
//   shogi_pbooks           … 問題集の一覧 { list: [{ id, name, kind, count, updated }], sha }（brain #-632）
//   shogi_pbook_<id>       … 問題集 { book, sha }
//   shogi_records          … 問題の記録 { data: { <本>: { <番号>: { r, at, n } } }, sha, dirty }
//   shogi_pview            … { mode: 'note'|'prob'|'wars', bookId, no }（前回の問題集の画面）
//   shogi_wars             … 将棋ウォーズの昇段の記録 { rows: [{ date, time, rank, pct, memo }], time（選んだ持ち時間） }（brain #-633）
//   shogi_key              … ノートの暗号化の鍵（base64。readingの本と同じパスフレーズから作る。2026-12-02、brain #-261）
// 2026-12-01、brain #-229

const TOKEN_KEY = 'shogi_pat_token';
const INDEX_KEY = 'shogi_index';
const NOTE_PREFIX = 'shogi_note_';
const DELETED_KEY = 'shogi_deleted';
const VIEW_KEY = 'shogi_view';
const KEY_KEY = 'shogi_key';

function getJson(key, fallback) {
    try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : fallback; } catch { return fallback; }
}
// (4) アウトプット — 書き込めたらtrue（容量不足などで失敗したらfalse）
function setJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (error) { console.error(error); return false; }
}

export function loadToken() { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }
export function saveToken(token) { try { localStorage.setItem(TOKEN_KEY, token); } catch { /* 何もしない */ } }

export function loadKey() { try { return localStorage.getItem(KEY_KEY); } catch { return null; } }
export function saveKey(key) { try { localStorage.setItem(KEY_KEY, key); } catch { /* 何もしない */ } }

export function loadIndex() { return getJson(INDEX_KEY, { list: [], sha: null, dirty: false }); }
export function saveIndex(index) { return setJson(INDEX_KEY, index); }

export function loadNote(id) { return getJson(NOTE_PREFIX + id, null); }
export function saveNote(id, entry) { return setJson(NOTE_PREFIX + id, entry); }
export function removeNote(id) { try { localStorage.removeItem(NOTE_PREFIX + id); } catch { /* 何もしない */ } }
export function cachedNoteIds() {
    const ids = [];
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(NOTE_PREFIX)) ids.push(k.slice(NOTE_PREFIX.length));
    }
    return ids;
}

export function loadDeleted() { return getJson(DELETED_KEY, []); }
export function saveDeleted(list) { return setJson(DELETED_KEY, list); }

export function loadView() { return getJson(VIEW_KEY, {}); }
export function saveView(view) { return setJson(VIEW_KEY, view); }

// 問題集（[SG-PROB]、brain #-632）
export function loadPbooks() { return getJson('shogi_pbooks', { list: [], sha: null }); }
export function savePbooks(v) { return setJson('shogi_pbooks', v); }
export function loadPbook(id) { return getJson('shogi_pbook_' + id, null); }
export function savePbook(id, v) { return setJson('shogi_pbook_' + id, v); }
export function loadRecords() { return getJson('shogi_records', { data: {}, sha: null, dirty: false }); }
export function saveRecords(v) { return setJson('shogi_records', v); }
export function loadPview() { return getJson('shogi_pview', { mode: 'note' }); }
export function savePview(v) { return setJson('shogi_pview', v); }
// [SG-WARS] 昇段の記録（brain #-633）
export function loadWars() { return getJson('shogi_wars', { rows: [], time: null }); }
export function saveWars(v) { return setJson('shogi_wars', v); }
