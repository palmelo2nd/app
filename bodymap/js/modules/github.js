// [BM-DATA] GitHub上のファイルの取得（読み取り専用。2026-12-10、brain #-446）

// (2) インプット: token, owner, repo, path  (4) アウトプット: ファイルの中身（文字）。失敗時は error.status にHTTPステータス（圏外なら無い）
export async function fetchFile(token, owner, repo, path) {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw+json' },
        cache: 'no-store',
    });
    if (!res.ok) {
        const error = new Error(`取得失敗 (${res.status})`);
        error.status = res.status;
        throw error;
    }
    return res.text();
}
