// (1) インポート — なし（Web標準 fetch API のみ使用）
// hobbyのgithub.jsから、ファイルの取得だけを持ってきた（2026-11-30）。officeは読み取り専用

const API_BASE = 'https://api.github.com';

function authHeaders(token, accept) {
    return { 'Authorization': `Bearer ${token}`, 'Accept': accept || 'application/vnd.github.v3+json' };
}

/**
 * GitHub上のファイルを取得し、デコード済みテキストとSHAを返す。
 * (2) インプット: token, owner, repo, path
 * (3) メイン: GET /repos/{owner}/{repo}/contents/{path}（1MB超はrawで再取得）
 * (4) アウトプット: { content: string, sha: string }。失敗時は error.status にHTTPステータスを持つ
 */
export async function fetchFile(token, owner, repo, path) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;
    // GitHubの応答は60秒ブラウザに残る（max-age=60）ので、毎回ETagで確かめ直す（変化なしの304は回数の上限に数えられない。2026-12-02、brain #-241）
    const response = await fetch(url, { headers: authHeaders(token), cache: 'no-cache' });
    if (!response.ok) {
        const error = new Error(`取得失敗 (${response.status})`);
        error.status = response.status;
        throw error;
    }
    const data = await response.json();

    if (data.content) {
        return { content: decodeURIComponent(escape(atob(data.content))), sha: data.sha };
    }

    const rawResponse = await fetch(url, { headers: authHeaders(token, 'application/vnd.github.raw+json'), cache: 'no-cache' });
    if (!rawResponse.ok) {
        const error = new Error(`取得失敗 (${rawResponse.status})`);
        error.status = rawResponse.status;
        throw error;
    }
    return { content: await rawResponse.text(), sha: data.sha };
}
