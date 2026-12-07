// (1) インポート — なし（Web標準 fetch API のみ使用）
// [KB-SYNC] GitHub Contents APIの読み書き。diaryのgithub.jsと同系統（アプリごとに持つ）。

const API_BASE = 'https://api.github.com';

function authHeaders(token, accept) {
    return { 'Authorization': `Bearer ${token}`, 'Accept': accept || 'application/vnd.github.v3+json' };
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
    const raw = await fetch(url, { headers: authHeaders(token, 'application/vnd.github.raw+json'), cache: 'no-store' });
    if (!raw.ok) throw httpError('取得失敗', raw.status);
    return { content: await raw.text(), sha: data.sha };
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

/**
 * ファイルを保存する。sha を省くと新規作成。
 * (4) アウトプット: 新しい sha。409・422は他の端末との更新のぶつかり（error.status）
 */
export async function saveFile(token, owner, repo, path, content, sha, message) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;
    const body = { message: message || 'kakeibo: アプリから更新', content: btoa(unescape(encodeURIComponent(content))) };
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

// ===== [KB-RECEIPT] レシートの画像と読み取り結果（2026-12-07、第2段） =====

/** フォルダ直下のファイルの一覧（name・sha。フォルダが無ければ空） */
export async function listFiles(token, owner, repo, dirPath) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${dirPath}`;
    const response = await fetch(url, { headers: authHeaders(token), cache: 'no-store' });
    if (response.status === 404) return [];
    if (!response.ok) throw httpError('一覧取得失敗', response.status);
    const data = await response.json();
    return Array.isArray(data) ? data.filter(f => f.type === 'file').map(f => ({ name: f.name, sha: f.sha })) : [];
}

/** バイナリ（画像）を新しく置く。base64 はすでに符号化したもの */
export async function saveBase64(token, owner, repo, path, base64, message) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;
    const response = await fetch(url, {
        method: 'PUT',
        headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, content: base64 })
    });
    if (!response.ok) throw httpError('保存失敗', response.status);
    return (await response.json()).content.sha;
}

/** 画像を Blob で取る */
export async function fetchBlob(token, owner, repo, path) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;
    const response = await fetch(url, { headers: authHeaders(token, 'application/vnd.github.raw+json'), cache: 'no-store' });
    if (!response.ok) throw httpError('取得失敗', response.status);
    return response.blob();
}

/** ファイルを消す（無ければ何もしない） */
export async function deleteFile(token, owner, repo, path, sha, message) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;
    const response = await fetch(url, {
        method: 'DELETE',
        headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, sha })
    });
    if (response.status === 404) return;
    if (!response.ok) throw httpError('削除失敗', response.status);
}
