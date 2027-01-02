// [IX-SORT] アプリの一覧の並べ替え（2027-01-03、brain #-716。work：office/works/270103_INDEXの並べ替え.md）
// 並びは各データリポジトリの index/apps.json（{"apps": [...]}）の順そのもの。形は変えず、順番だけ書き換える。
// 保存の直前に apps.json を読み直し、画面に出していたアプリが占めていた位置だけを新しい順で埋める。
// 画面に出していないもの（index_myの「オフィス」など）と、並べ替えのあいだにほかの端末が足したアプリは、元の位置のまま残る。
// (1) インポート — なし（Web標準APIのみ使用）

// (2) インプット: fileIds（今のapps.jsonの並び）, newVisible（画面で並べ替えた、表示していたアプリの並び）
// (4) アウトプット — 書き込む並び
export function reorderIds(fileIds, newVisible) {
    const inFile = new Set(fileIds);
    const moved = newVisible.filter(id => inFile.has(id));   // ほかの端末で外されたものは落とす
    const movedSet = new Set(moved);
    let k = 0;
    return fileIds.map(id => (movedSet.has(id) ? moved[k++] : id));
}

function toBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin);
}
function fromBase64(b64) {
    const bin = atob(b64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

// (2) インプット: { owner, repo, path, token, visible }  (3) メイン — 読み直し→並べ替え→書き込み（ぶつかったら1回だけやり直す）
// (4) アウトプット — 書き込んだ並び（apps.jsonの全部）
export async function saveOrder({ owner, repo, path, token, visible }) {
    const url = `https://api.github.com/repos/${owner}/${repo}/contents/${path}`;
    const headers = { Authorization: `token ${token}`, Accept: 'application/vnd.github+json' };
    for (let attempt = 0; attempt < 2; attempt++) {
        const res = await fetch(url, { headers, cache: 'no-store' });
        if (!res.ok) throw new Error(`並びを読み直せませんでした（${res.status}）`);
        const file = await res.json();
        const json = JSON.parse(fromBase64(file.content));
        const fileIds = Array.isArray(json.apps) ? json.apps : [];
        const ids = reorderIds(fileIds, visible);
        if (ids.join(',') === fileIds.join(',')) return ids;   // 変わらないなら書かない
        json.apps = ids;
        // 今の書き方（1行に並べる）に合わせる。apps のほかの欄があれば、そのまま残す
        const body = Object.keys(json).length === 1
            ? `{\n  "apps": [${ids.map(id => JSON.stringify(id)).join(', ')}]\n}\n`
            : `${JSON.stringify(json, null, 2)}\n`;
        const put = await fetch(url, {
            method: 'PUT',
            headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: 'index: アプリの並べ替え', content: toBase64(body), sha: file.sha }),
        });
        if (put.ok) return ids;
        if (put.status !== 409 && put.status !== 422) throw new Error(`並びを保存できませんでした（${put.status}）`);
    }
    throw new Error('ほかの端末の保存とぶつかりました。もう一度押してください');
}
