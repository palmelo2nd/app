// (1) インポート — なし（Web標準 fetch API のみ使用）
// [YT-SYNC] GitHub Contents APIの読み書き。kakeiboのgithub.jsの複製（読み・書きの2つだけ。部品はアプリごとに持つ）。2026-12-16、brain #-516

const API_BASE = 'https://api.github.com';

function authHeaders(token) {
    return { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github.v3+json' };
}

function httpError(label, status) {
    const error = new Error(`${label} (${status})`);
    error.status = status;
    return error;
}

/**
 * ファイルを取得する。無ければ null。
 * (4) アウトプット: { content, sha } | null。電波が無いときは fetch の TypeError をそのまま投げる
 */
export async function fetchFile(token, owner, repo, path) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;
    const response = await fetch(url, { headers: authHeaders(token), cache: 'no-store' });
    if (response.status === 404) return null;
    if (!response.ok) throw httpError('取得失敗', response.status);
    const data = await response.json();
    if (data.content) {
        return { content: decodeURIComponent(escape(atob(data.content.replace(/\n/g, '')))), sha: data.sha };
    }
    // 1MBを超えるファイルは content が空なので raw で取り直す
    const raw = await fetch(url, { headers: { ...authHeaders(token), 'Accept': 'application/vnd.github.raw+json' }, cache: 'no-store' });
    if (!raw.ok) throw httpError('取得失敗', raw.status);
    return { content: await raw.text(), sha: data.sha };
}

/**
 * ファイルを保存する。sha を省くと新規作成。
 * (4) アウトプット: 新しい sha。409・422は他の端末との更新のぶつかり（error.status）
 */
export async function saveFile(token, owner, repo, path, content, sha, message) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;
    const body = { message: message || 'yotei: アプリから更新', content: btoa(unescape(encodeURIComponent(content))) };
    if (sha) body.sha = sha;
    const response = await fetch(url, {
        method: 'PUT',
        headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    if (!response.ok) throw httpError('保存失敗', response.status);
    const data = await response.json();
    return data.content.sha;
}

/** フォルダ直下のファイル名の一覧（フォルダが無ければ空） */
export async function listFileNames(token, owner, repo, dirPath) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${dirPath}`;
    const response = await fetch(url, { headers: authHeaders(token), cache: 'no-store' });
    if (response.status === 404) return [];
    if (!response.ok) throw httpError('一覧取得失敗', response.status);
    const data = await response.json();
    return Array.isArray(data) ? data.filter(f => f.type === 'file').map(f => f.name) : [];
}
