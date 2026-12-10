// [SD-SYNC] GitHub Contents APIの読み書き。kakeiboのgithub.jsと同系統（アプリごとに持つ）。2026-12-10、brain #-443
// (1) インポート — なし（Web標準のfetchのみ）
// 通信そのものの失敗（圏外）は fetch の TypeError のまま、HTTPの失敗は error.status を付けて投げる

const BASE = 'https://api.github.com/repos/palmelo2nd/app_data/contents/';   // ご本人専用なのでapp_data固定

async function call(token, path, options = {}, accept = 'application/vnd.github+json') {
    const res = await fetch(BASE + path, { cache: 'no-store', ...options, headers: { Authorization: `Bearer ${token}`, Accept: accept } });
    if (res.status === 404 && !options.method) return null;
    if (!res.ok) throw Object.assign(new Error(`GitHubとの通信に失敗しました（${res.status}）`), { status: res.status });
    return res;
}

/** (4) アウトプット: { data, sha } | null（ファイルが無い） */
export async function readJSON(token, path) {
    const res = await call(token, path);
    if (!res) return null;
    const j = await res.json();
    const bytes = Uint8Array.from(atob(j.content.replace(/\n/g, '')), c => c.charCodeAt(0));
    return { data: JSON.parse(new TextDecoder().decode(bytes)), sha: j.sha };
}

export async function writeBase64(token, path, content, sha, message) {
    const res = await call(token, path, { method: 'PUT', body: JSON.stringify({ message, content, ...(sha ? { sha } : {}) }) });
    return (await res.json()).content.sha;
}

export function writeJSON(token, path, data, sha, message) {
    const bytes = new TextEncoder().encode(JSON.stringify(data, null, 1) + '\n');
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return writeBase64(token, path, btoa(bin), sha, message);
}

/**
 * 読み直す→change(今の中身 | null)で直す→書く。ぶつかったら（409・422）やり直す。change が null を返したら書かない。
 * PC側（soudan_worker.py）も同じファイルに書くので、手元の写しで上書きしない
 */
export async function updateJSON(token, path, change, message) {
    for (let attempt = 0; ; attempt++) {
        const cur = await readJSON(token, path);
        const next = change(cur ? cur.data : null);
        if (!next) return cur;
        try {
            return { data: next, sha: await writeJSON(token, path, next, cur?.sha, message) };
        } catch (e) {
            if (![409, 422].includes(e.status) || attempt >= 3) throw e;
        }
    }
}

/** フォルダ直下のファイル（name・sha）。フォルダが無ければ空 */
export async function list(token, path) {
    const res = await call(token, path);
    return res ? (await res.json()).filter(f => f.type === 'file').map(f => ({ name: f.name, sha: f.sha })) : [];
}

export async function readBlob(token, path) {
    const res = await call(token, path, {}, 'application/vnd.github.raw+json');
    return res ? res.blob() : null;
}
