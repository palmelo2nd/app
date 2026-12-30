// [ST-DATA] 機能の記号（資料はstock/CLAUDE.mdの機能の索引。積み上げるデータへの追記の重複判定）
// 売買履歴・配当履歴の仮登録一覧から、既存データに無い行だけを選ぶ（2026-12-30、brain #-700）
// (1) インポート — なし（Web標準APIのみ使用）

/**
 * 仮登録一覧のうち、既存データへ追記する行を選ぶ。
 *
 * 重複判定は「基本キー（keyFn）の出現件数」で行う。同日に同じ銘柄を同額で複数回売買した取引
 * （1回の注文が数口に分かれて約定したものなど）を1件にまとめないよう、キーごとの件数で比べる。
 *
 * 2026-12-30まで（#-613）は仮登録一覧全体の出現件数を既存と比べていたため、期間の重なるファイルを
 * 1回の登録に2つ入れる（データタブのCSV入力とTOPのまとめてアップロードの両方で読む、同じCSVを名前を
 * 変えて2回選ぶ等）と、2つ目の分が「既存より多い＝新しい取引」と数えられ、まるごと二重に登録された
 * （12/30に12月分29件）。証券会社のCSVはそれぞれが自分の期間の取引を全部持つため、キーごとの必要件数は
 * 取込元（_importKey）ごとの件数の「合計」ではなく「最大」とする。手入力の行（_importKeyなし）は
 * まとめて1つの取込元として数える。
 *
 * (2) インプット:
 *   existingRows — 既存データの行（parseCsvの結果）
 *   pendingRows — 仮登録一覧の行（{ _pendingId, _importKey?, ...列 }）
 *   baseKeyFn — 行から基本キーの文字列を作る関数（この関数の中で名義ownerを足して使う）
 * (3) メイン: キーごとに、取込元ごとの件数の最大を求め、既存の件数を超える分だけを、件数が最大の
 *   取込元（同数なら先に出たもの）の行から、その取込元の中での出現順で既存の件数より後ろのものを選ぶ
 * (4) アウトプット: { toAdd: Array<行（_pendingId・_importKeyを除いた列だけ）>, skipped: 件数 }
 */
export function selectNewPendingRows(existingRows, pendingRows, baseKeyFn) {
    const MANUAL = '\u0000manual';
    // 名義（owner）もキーに含める。名義の違う同じ日・同じ銘柄・同じ額の行（同じ株数を持つ2人の配当など）を、
    // 取込元ごとの最大で片方捨てないため（2026-12-30、#-700の検査で見つけた）
    const keyFn = r => [r.owner, baseKeyFn(r)].join('\u0001');
    const existingCounts = new Map();
    (existingRows || []).forEach(r => {
        const key = keyFn(r);
        existingCounts.set(key, (existingCounts.get(key) || 0) + 1);
    });

    // キー -> Map(取込元 -> 件数)。Mapは挿入順を保つため、同数のときは先に出た取込元が選ばれる
    const countsBySource = new Map();
    (pendingRows || []).forEach(({ _pendingId, _importKey, ...row }) => {
        const key = keyFn(row);
        const source = _importKey || MANUAL;
        if (!countsBySource.has(key)) countsBySource.set(key, new Map());
        const m = countsBySource.get(key);
        m.set(source, (m.get(source) || 0) + 1);
    });
    const chosenSource = new Map(); // キー -> 件数が最大の取込元
    countsBySource.forEach((m, key) => {
        let best = null, bestCount = -1;
        m.forEach((count, source) => { if (count > bestCount) { best = source; bestCount = count; } });
        chosenSource.set(key, best);
    });

    const seen = new Map(); // キー -> 選んだ取込元の中で、ここまでに見た件数
    const toAdd = [];
    let skipped = 0;
    (pendingRows || []).forEach(({ _pendingId, _importKey, ...row }) => {
        const key = keyFn(row);
        const source = _importKey || MANUAL;
        if (source !== chosenSource.get(key)) { skipped++; return; } // 別の取込元と重なる分
        const occurrence = (seen.get(key) || 0) + 1;
        seen.set(key, occurrence);
        if (occurrence <= (existingCounts.get(key) || 0)) { skipped++; return; } // 既存データ側に対応する出現がある＝重複
        toAdd.push(row);
    });
    return { toAdd, skipped };
}
