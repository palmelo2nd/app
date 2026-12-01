// [SG-SYNC] 機能の記号（資料はshogi/docs/note.md）
// (1) インポート — なし（Web標準 fetch API のみ使用）
// memoryのjs/modules/github.jsの複製に、ファイルが無いとき（404）の扱いと削除を足したもの。
// 2026-12-01、brain #-229

const API_BASE = 'https://api.github.com';

function headers(token) {
    return { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github.v3+json' };
}

// 電波が届かないときは error.offline = true を付けて投げる
async function request(url, options) {
    try {
        return await fetch(url, { cache: 'no-store', ...options });
    } catch (error) {
        error.offline = true;
        throw error;
    }
}

// (2) インプット: token, owner, repo, path
// (4) アウトプット: { content, sha }。ファイルが無ければ null
export async function fetchFile(token, owner, repo, path) {
    const response = await request(`${API_BASE}/repos/${owner}/${repo}/contents/${path}`, { headers: headers(token) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`取得失敗 (${response.status})`);
    const data = await response.json();
    const content = decodeURIComponent(escape(atob(data.content.replace(/\n/g, ''))));
    return { content, sha: data.sha };
}

// (2) インプット: token, owner, repo, path, content, sha（新しいファイルならnull）, message
// (4) アウトプット: { newSha }。他の端末で先に変わっていたときは error.status が 409／422
export async function saveFile(token, owner, repo, path, content, sha, message) {
    const body = { message, content: btoa(unescape(encodeURIComponent(content))) };
    if (sha) body.sha = sha;
    const response = await request(`${API_BASE}/repos/${owner}/${repo}/contents/${path}`, {
        method: 'PUT',
        headers: { ...headers(token), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!response.ok) {
        const error = new Error(`保存失敗 (${response.status})`);
        error.status = response.status;
        throw error;
    }
    const result = await response.json();
    return { newSha: result.content.sha };
}

// (2) インプット: token, owner, repo, path, sha, message  (4) アウトプット — なし。無いファイルは消せたものとする
export async function deleteFile(token, owner, repo, path, sha, message) {
    const response = await request(`${API_BASE}/repos/${owner}/${repo}/contents/${path}`, {
        method: 'DELETE',
        headers: { ...headers(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, sha }),
    });
    if (response.status === 404) return;
    if (!response.ok) {
        const error = new Error(`削除失敗 (${response.status})`);
        error.status = response.status;
        throw error;
    }
}
