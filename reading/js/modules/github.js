// [RD-BOOK] 機能の記号（資料はreading/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし（Web標準 fetch API のみ使用）
// brainのgithub.jsと同一実装。既読チェックの保存のためsaveFileも使用する。

const API_BASE = 'https://api.github.com';

/**
 * GitHub上のファイルを取得し、デコード済みテキストとSHAを返す。
 *
 * (2) インプット: token, owner, repo, path
 * (3) メイン: GET /repos/{owner}/{repo}/contents/{path}
 * (4) アウトプット: { content: string, sha: string }
 *
 * 注意：Contents APIはレスポンスJSON内にbase64埋め込みで返せるのが1MBまでで、
 * それを超えるファイルは`content`が空になる（shaなど他の項目は入る）。
 * その場合はAcceptをrawメディアタイプに変えて同じURLに再リクエストし、
 * レスポンスボディをそのままテキストとして受け取る（100MBまで対応）。
 */
export async function fetchFile(token, owner, repo, path) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;

    // cache: 'no-store'：同一URLにAcceptだけ変えて2回取得するため、ブラウザの通信キャッシュ（304）が
    // JSONとrawを取り違え、本文のはずの応答に管理情報JSONが返る不具合があった（2026-10-19、PCブラウザで発生）
    const response = await fetch(url, {
        cache: 'no-store',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github.v3+json'
        }
    });

    if (!response.ok) {
        const error = new Error(`取得失敗 (${response.status})`);
        error.status = response.status; // 404：暗号化版でまだ保存したことのない本のstateファイル等
        throw error;
    }

    const data = await response.json();

    if (data.content) {
        const content = decodeURIComponent(escape(atob(data.content)));
        return { content, sha: data.sha };
    }

    // 1MB超のファイル：rawメディアタイプで本文のみ再取得する
    const rawResponse = await fetch(url, {
        cache: 'no-store',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github.raw+json'
        }
    });

    if (!rawResponse.ok) throw new Error(`取得失敗 (${rawResponse.status})`);

    const content = await rawResponse.text();

    // 管理情報JSONが本文として返ってきた場合は、空の本として扱わずエラーにする
    if (content.startsWith('{"name"') || content.startsWith('{"type"')) throw new Error('本文を取得できませんでした（応答が管理情報）');

    return { content, sha: data.sha };
}

/**
 * GitHub上の画像ファイルを取得し、data URLとして返す（本文と違いUTF-8デコードしない）。
 *
 * (2) インプット: token, owner, repo, path
 * (3) メイン: GET /repos/{owner}/{repo}/contents/{path}
 * (4) アウトプット: data URL文字列（例: "data:image/png;base64,..."）
 */
export async function fetchImageDataUrl(token, owner, repo, path) {
    const url = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;

    const response = await fetch(url, {
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github.v3+json'
        }
    });

    if (!response.ok) throw new Error(`画像取得失敗 (${response.status})`);

    const data = await response.json();
    const mime = /\.jpe?g$/i.test(path) ? 'image/jpeg' : 'image/png';
    return `data:${mime};base64,${data.content.replace(/\n/g, '')}`;
}

/**
 * GitHub上のファイルを上書き保存し、新しいSHAを返す。
 *
 * (2) インプット: token, owner, repo, path, markdownContent, sha, message（省略時は既読の更新。報告書の確認の状態は別の文）
 * (3) メイン: PUT /repos/{owner}/{repo}/contents/{path}
 * (4) アウトプット: { newSha: string }
 */
export async function saveFile(token, owner, repo, path, markdownContent, sha, message = 'docs: 読書ビューアから既読状態を更新') {
    const url            = `${API_BASE}/repos/${owner}/${repo}/contents/${path}`;
    const encodedContent = btoa(unescape(encodeURIComponent(markdownContent)));

    const response = await fetch(url, {
        method: 'PUT',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github.v3+json',
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            message,
            content: encodedContent,
            ...(sha ? { sha } : {}) // shaが無い＝新規作成（暗号化版で初めて保存する本のstateファイル）
        })
    });

    if (!response.ok) {
        const error = new Error(`保存失敗 (${response.status})`);
        error.status = response.status; // 409の場合は他端末との更新競合を意味する
        throw error;
    }

    const result = await response.json();

    return { newSha: result.content.sha };
}

/**
 * GitHub上のファイルをBlobのまま取得する（端末に保存する図版用。noteのfetchBlobと同じ考え方）。
 *
 * (2) インプット: token, owner, repo, path
 * (3) メイン: GET /repos/{owner}/{repo}/contents/{path}（rawメディアタイプ）
 * (4) アウトプット: Blob
 */
export async function fetchBlob(token, owner, repo, path) {
    const response = await fetch(`${API_BASE}/repos/${owner}/${repo}/contents/${path}`, {
        cache: 'no-store',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github.raw+json'
        }
    });
    if (!response.ok) throw new Error(`取得失敗 (${response.status})`);
    const blob = await response.blob();
    const mime = /\.jpe?g$/i.test(path) ? 'image/jpeg' : /\.png$/i.test(path) ? 'image/png' : blob.type;
    return blob.type === mime ? blob : new Blob([blob], { type: mime });
}

/**
 * フォルダの中身（ファイル名・大きさ・SHA）を取得する。端末に保存する前の容量の目安と、保存した本が古くなっていないかの確認に使う。
 *
 * (2) インプット: token, owner, repo, path（''でリポジトリ直下）
 * (3) メイン: GET /repos/{owner}/{repo}/contents/{path}
 * (4) アウトプット: [{ name, size, sha, type }]（フォルダが無ければ空配列）
 */
export async function listDir(token, owner, repo, path) {
    const response = await fetch(`${API_BASE}/repos/${owner}/${repo}/contents/${path}`, {
        cache: 'no-store',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github.v3+json'
        }
    });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`取得失敗 (${response.status})`);
    const data = await response.json();
    return Array.isArray(data) ? data.map(({ name, size, sha, type }) => ({ name, size, sha, type })) : [];
}
