// [RP-DATA] 機能の記号（資料はreport/docs/inbox.md。2026-12-22、brain #-618）
// (1) インポート — なし
// 端末への保存（localStorage）。キーはすべて report_ で始める（キャッシュ更新で他のアプリに触れないため）。

function safeGet(key) { try { return localStorage.getItem(key); } catch (_) { return null; } }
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
export function loadFiles() { return getJSON('report_files', {}); }
export function saveFiles(files) { safeSet('report_files', JSON.stringify(files)); }

// 絞り込み { statuses: [...], open: bool, folder: 'all'|'inbox'|'アプリ'|'アプリ/stock'…, collapsed: [閉じた1段目] }
export function loadFilter() { return getJSON('report_filter', null); }
export function saveFilter(f) { safeSet('report_filter', JSON.stringify(f)); }

// 未送信の操作 [{ kind: 'status'|'reply'|'mark', name, ... , at }]
export function loadPending() { return getJSON('report_pending', []); }
export function savePending(list) { safeSet('report_pending', JSON.stringify(list)); }
