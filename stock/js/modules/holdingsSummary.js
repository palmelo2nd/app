// [ST-TOP] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
// (1) インポート — なし（Web標準APIのみ使用）

/**
 * 保有銘柄一覧（holdings.csvのパース結果）を「所有者 → 口座区分 → 証券会社」の階層で集計し、
 * 各階層の取得額・評価額・年間配当の小計を返す。
 *
 * (2) インプット:
 *   rows — Array<{ owner, account, broker, code, shares, avg_cost, ... }>（holdings.csvの行データ）
 *   market — {
 *     priceMap,        // Map<code, 最新終値（数値）>
 *     dividendMap,     // Map<code, 1株配当（数値）>
 *   }
 * (3) メイン: 取得額＝株数×取得単価、評価額＝株数×最新終値、年間配当＝株数×1株配当を、階層ごとに合算する。
 *            株価が無い銘柄（投資信託など）は評価額を取得額で代え、コードをnoPriceCodesに入れる
 * (4) アウトプット: { label, cost, value, dividend, children: [同じ形（所有者→口座区分→証券会社）] , noPriceCodes }
 *                  （根のlabelは「合計」。各階層とも評価額の降順）
 */
export function summarizeHoldings(rows, { priceMap, dividendMap }) {
    const makeNode = label => ({ label, cost: 0, value: 0, dividend: 0, childMap: new Map() });
    const root = makeNode('合計');
    const noPriceCodes = new Set();

    (rows || []).forEach(row => {
        const shares = parseFloat(row.shares) || 0;
        const cost = shares * (parseFloat(row.avg_cost) || 0);
        const price = priceMap.get(row.code);
        if (price === undefined) noPriceCodes.add(row.code);
        const value = price === undefined ? cost : shares * price;
        const dividend = shares * (dividendMap.get(row.code) || 0);

        let node = root;
        const path = [null, row.owner || '（所有者未設定）', row.account || '（口座区分未設定）', row.broker || '（証券会社未設定）'];
        path.forEach(label => {
            if (label !== null) {
                if (!node.childMap.has(label)) node.childMap.set(label, makeNode(label));
                node = node.childMap.get(label);
            }
            node.cost += cost;
            node.value += value;
            node.dividend += dividend;
        });
    });

    const finalize = ({ childMap, ...node }) => ({
        ...node,
        children: [...childMap.values()].map(finalize).sort((a, b) => b.value - a.value),
    });
    return { ...finalize(root), noPriceCodes: [...noPriceCodes] };
}
