// [ME-OFFLINE] 機能の記号（資料はmemory/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし（Web標準APIのみ使用）
// brainアプリのjs/modules/storage.jsと同じ構造。GitHub Pagesでは同一オリジン配下に複数アプリが
// 同居するためlocalStorageキーが衝突しうる。他アプリ（brain/kanzi/stock）と被らないよう、
// キー名には必ず「memory_」プレフィックスを付けている。

const TOKEN_KEY = 'memory_pat_token';
const DATA_KEY  = 'memory_cached_data';
const SHA_KEY   = 'memory_cached_sha';
const BASE_KEY  = 'memory_cached_base'; // 未送信の変更があるときだけ持つ、最後にGitHubと一致していた内容（brainと同じ。2026-11-30、brain #-181）

// (2) インプット — なし  (3) メイン — localStorage読み取り  (4) アウトプット — 保存済みトークン or null
export function loadToken() {
    return localStorage.getItem(TOKEN_KEY);
}

// (2) インプット: token  (3) メイン — localStorage書き込み  (4) アウトプット — なし
export function saveToken(token) {
    localStorage.setItem(TOKEN_KEY, token);
}

// (2) インプット — なし  (3) メイン — localStorage読み取り
// (4) アウトプット — { content, sha, base } or null。baseは最後にGitHubと一致していた内容（未送信が無ければcontentと同じ）
export function loadCache() {
    const content = localStorage.getItem(DATA_KEY);
    const sha     = localStorage.getItem(SHA_KEY);
    if (!content) return null;
    return { content, sha, base: localStorage.getItem(BASE_KEY) ?? content };
}

// (2) インプット: content, sha, base（最後にGitHubと一致していた内容。未送信が無いときはnull）
// (3) メイン — localStorage書き込み。未送信があるときは基準も残す（次に開いたとき・電波が戻ったとき、基準と比べて
//     GitHubの今の内容と3-wayマージするため）。基準を先に書く（内容だけ書けると、未送信が送信済みに見えるため）
// (4) アウトプット — 書き込めたらtrue
export function saveCache(content, sha, base = null) {
    try {
        if (base === null || base === content) localStorage.removeItem(BASE_KEY);
        else if (localStorage.getItem(BASE_KEY) !== base) localStorage.setItem(BASE_KEY, base);
        localStorage.setItem(DATA_KEY, content);
        if (sha) localStorage.setItem(SHA_KEY, sha);
        else localStorage.removeItem(SHA_KEY);
        return true;
    } catch (error) {
        console.error(error);
        return false;
    }
}
