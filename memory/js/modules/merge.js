// [ME-OFFLINE] 機能の記号（資料はmemory/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし（行の比較・組み立てだけ）
// brainのjs/modules/merge.jsのmergeMainDataを写したもの（部品はアプリごとに持つ。2026-11-30、brain #-181）。
// brainと違い、同じカードを両方の端末で変えた「真の競合」も画面で選ばせず、resolveCardConflictで自動でまとめる
// （memoryの変更はほとんどがクイズの回答で、学習履歴を足し合わせれば両方の回答を残せるため）。
// 決定：設計部のwork office/lab/works/261130_圏外対策をほかのアプリへ.md

/**
 * mainData の3-wayマージを行う（ID列を一意キーとして使用）。
 *
 * (2) インプット: baseRows（最後にGitHubと一致していた内容）, localRows（この端末の今の内容）, remoteRows（GitHubの今の内容）
 * (3) メイン: IDごとに base と比べ、片方だけが変えた行はその内容を採る。両方が変えた行は resolveCardConflict でまとめる
 * (4) アウトプット: { merged: Array, conflicts: number（自動でまとめた真の競合の件数） }
 */
export function mergeMainData(baseRows, localRows, remoteRows) {
    const toMap = rows => new Map(rows.map(r => [String(r['ID']), r]));
    const baseMap = toMap(baseRows), localMap = toMap(localRows), remoteMap = toMap(remoteRows);

    const merged = [];
    let conflicts = 0;
    const renumber = [];
    const seen = new Set();
    [...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()].forEach(id => {
        if (seen.has(id)) return;
        seen.add(id);
        const base = baseMap.get(id) || null, local = localMap.get(id) || null, remote = remoteMap.get(id) || null;
        const localChanged = !rowsEqual(base, local), remoteChanged = !rowsEqual(base, remote);

        if (!localChanged) { if (remote) merged.push(remote); return; }
        if (!remoteChanged) { if (local) merged.push(local); return; }
        if (local && remote && rowsEqual(local, remote)) { merged.push(local); return; }
        if (!local && !remote) return;
        // 片方が消し、もう片方が直した → 直した方を残す（memoryにはまだ削除の操作が無いので、消えるのはデータを手で直したときだけ）
        if (!local || !remote) { merged.push(local || remote); return; }
        // 基準に無いIDを両方の端末で使った → 別々に追加した別のカード。GitHubの方はそのIDのまま、この端末の方は新しいIDにする
        if (!base) { merged.push(remote); renumber.push(local); return; }
        conflicts += 1;
        merged.push(resolveCardConflict(base, local, remote));
    });
    let maxId = merged.reduce((max, r) => Math.max(max, Number(r['ID']) || 0), 0);
    renumber.forEach(r => { maxId += 1; merged.push({ ...r, ID: String(maxId) }); });
    return { merged, conflicts };
}

/**
 * 同じカードを両方の端末で変えたときにまとめる。
 * (2) インプット: base（無ければnull）, local, remote
 * (3) メイン: 表面・裏面などは更新日時が新しい方。学習履歴は両方を足し合わせて日時順に並べ、
 *            箱番号・次回復習日は最後に回答した方、正解・不正解の回数は両方で増えた分を足す
 * (4) アウトプット: まとめた行（新しいオブジェクト）
 */
export function resolveCardConflict(base, local, remote) {
    const newer = String(remote['更新日時'] || '') > String(local['更新日時'] || '') ? remote : local;
    const history = mergeHistory(local['学習履歴'], remote['学習履歴']);
    const lastAt = row => { const h = Array.isArray(row['学習履歴']) ? row['学習履歴'] : []; return String(h[h.length - 1]?.['日時'] || ''); };
    const srsFrom = lastAt(remote) > lastAt(local) ? remote : local;
    const count = key => {
        const b = Number(base?.[key]) || 0;
        return b + Math.max(0, (Number(local[key]) || 0) - b) + Math.max(0, (Number(remote[key]) || 0) - b);
    };
    return {
        ...newer,
        箱番号: srsFrom['箱番号'],
        次回復習日: srsFrom['次回復習日'],
        正解回数: count('正解回数'),
        不正解回数: count('不正解回数'),
        学習履歴: history,
    };
}

// 学習履歴を足し合わせる（同じ日時・結果のものは1件にする）
function mergeHistory(a, b) {
    const out = new Map();
    [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])].forEach(h => {
        out.set(`${h['日時']}|${h['結果']}`, h);
    });
    return [...out.values()].sort((x, y) => String(x['日時']).localeCompare(String(y['日時'])));
}

/** 2行が同じ内容かを判定する（列の順番の違いは無視する）。 */
export function rowsEqual(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    return stableJson(a) === stableJson(b);
}

function stableJson(v) {
    if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
    return JSON.stringify(v ?? null);
}
