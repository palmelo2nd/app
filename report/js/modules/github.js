// [RP-DATA] 機能の記号（資料はreport/docs/inbox.md。2026-12-22、brain #-618）
// (1) インポート — なし（Web標準 fetch API のみ使用）
// readingのgithub.js（fetchFile・saveFile・listDir）の複製。直すときは reading/js/modules/github.js も見る。

const API_BASE = 'https://api.github.com';

function headers(token, accept = 'application/vnd.github.v3+json') {
    return { 'Authorization': `Bearer ${token}`, 'Accept': accept };
}

// 電波が無い（fetchそのものが失敗）ときは error.offline = true を付けて投げる
async function call(url, init) {
    try { return await fetch(url, { cache: 'no-store', ...init }); }
    catch (error) { error.offline = true; throw error; }
}

// (2) token, owner, repo, path  (4) { content, sha }
export async function fetchFile(token, owner, repo, path) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${encodeURI(path)}`;
    const response = await call(url, { headers: headers(token) });
    if (!response.ok) {
        const error = new Error(`取得失敗 (${response.status})`);
        error.status = response.status;
        throw error;
    }
    const data = await response.json();
    if (data.content) return { content: decodeURIComponent(escape(atob(data.content))), sha: data.sha };
    // 1MB超：rawで取り直す
    const raw = await call(url, { headers: headers(token, 'application/vnd.github.raw+json') });
    if (!raw.ok) throw new Error(`取得失敗 (${raw.status})`);
    return { content: await raw.text(), sha: data.sha };
}

// (2) token, owner, repo, path, content, sha, message  (4) { newSha }。409はほかの端末・自動処理と同時に書いたとき
export async function saveFile(token, owner, repo, path, content, sha, message) {
    const response = await call(`${API_BASE}/repos/${owner}/${repo}/contents/${encodeURI(path)}`, {
        method: 'PUT',
        headers: { ...headers(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, content: btoa(unescape(encodeURIComponent(content))), ...(sha ? { sha } : {}) }),
    });
    if (!response.ok) {
        const error = new Error(`保存失敗 (${response.status})`);
        error.status = response.status;
        throw error;
    }
    const result = await response.json();
    return { newSha: result.content.sha };
}

// (2) token, owner, repo, path  (4) [{ name, sha, type }]（フォルダが無ければ空配列）
export async function listDir(token, owner, repo, path) {
    const response = await call(`${API_BASE}/repos/${owner}/${repo}/contents/${encodeURI(path)}`, { headers: headers(token) });
    if (response.status === 404) return [];
    if (!response.ok) {
        const error = new Error(`取得失敗 (${response.status})`);
        error.status = response.status;
        throw error;
    }
    const data = await response.json();
    return Array.isArray(data) ? data.map(({ name, sha, type }) => ({ name, sha, type })) : [];
}
