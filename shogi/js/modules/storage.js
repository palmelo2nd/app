// [SG-SYNC] 機能の記号（資料はshogi/docs/note.md）
// (1) インポート — なし（Web標準APIのみ使用）
// 端末への保存（localStorage）。キーはすべて「shogi_」で始める（同じオリジンの他アプリと混ざらないため）。
//   shogi_pat_token        … トークン（入口index_myが書き込む）
//   shogi_index            … { list: [{ id, name, updated }], sha, dirty }
//   shogi_note_<id>        … { note, sha, dirty }（dirty＝GitHubへ未送信の変更がある）
//   shogi_deleted          … 消したがGitHubからはまだ消せていないノート [{ id, sha }]
//   shogi_view             … { noteId, nodeId, flipped }（前回見ていた所）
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
