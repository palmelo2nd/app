// [ST-SCORE] 機能の記号（資料はstock/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし（Web標準APIのみ使用）

// past/(chk済)_C06_2_(R5)保有銘柄分析.ipynbのcell1（投資金額別のポートフォリオ）・cell3（配当銘柄分析）を
// 移植したもの。旧notebookとの主な違い：
// - ディフェンシブ判定：旧実装は`L_def_score>=60`で二値化してからその配当額シェアで採点していたが、
//   その二値しきい値自体が今回のSIM移行で廃止した「旧・手動しきい値ベースの判定」の名残だったため、
//   `stock/scores.csv`の連続値`defensive_score`（SIM由来）をそのまま配当金額加重平均し、0-100点を
//   0-40点へ線形変換する方式に変更した（good/bad相当の追加閾値は導入せず、SIMの0-100点スケールをそのまま使う）。
// - 実現損益の反映：旧実装は`Data/jyouto/summary.csv`（コード単位の合算、所有者「T」限定のハードコード）を
//   参照していたが、新実装は`stock/realized_gains.csv`が`owner`列を持つため、所有者×コード単位で集計し、
//   特定の所有者名にハードコードしない汎用的な形にした。
// - 対象口座（所有者・証券会社・口座区分）は旧実装のハードコードをやめ、呼び出し側からマルチセレクトの
//   選択値（カテゴリごとの配列。matchesAccountSelection参照）として渡す。2026-08-24、当初の
//   「所有者,証券会社,口座区分」の組み合わせを1行ずつ複数指定する方式（wildcardは空文字）から、
//   所有者・証券会社・口座区分をそれぞれ独立に複数選択できるチェックボックスUIに変更した
//   （3カテゴリの組み合わせをタプルで指定する必要はなく、カテゴリごとに選んだ値のAND条件で十分なため）。

/**
 * 個別コードの配当行（複数年分）から、採用する年間配当を選ぶ。
 * ルール：予想（is_forecast）があれば最新の予想年度を採用、無ければ最新の実績年度を採用（旧notebookと同じ）。
 *
 * (2) インプット: codeDividendRows — 同一コードの配当行の配列（stock/dividends.csvのparseCsv結果の一部。
 *                 各要素は{ year, amount, is_forecast }。is_forecastは'True'/'False'の文字列を想定）
 * (3) メイン: 予想・実績それぞれで最新年度を求め、予想があれば予想を優先する
 * (4) アウトプット: { amount: number, year: number, label: '予想'|'実績' } または該当なしならnull
 */
export function pickAdoptedDividend(codeDividendRows) {
    let latestForecast = null;
    let latestActual = null;

    (codeDividendRows || []).forEach(r => {
        const year = Number(r.year);
        const amount = Number(r.amount);
        if (!Number.isFinite(year) || !Number.isFinite(amount)) return;
        const isForecast = r.is_forecast === 'True' || r.is_forecast === true;
        if (isForecast) {
            if (!latestForecast || year > latestForecast.year) latestForecast = { year, amount };
        } else {
            if (!latestActual || year > latestActual.year) latestActual = { year, amount };
        }
    });

    if (latestForecast) return { amount: latestForecast.amount, year: latestForecast.year, label: '予想' };
    if (latestActual) return { amount: latestActual.amount, year: latestActual.year, label: '実績' };
    return null;
}

/**
 * stock/dividends.csv全体（parseCsvの結果）から、証券コード→採用配当のMapを作る。
 *
 * (2) インプット: dividendRows — stock/dividends.csvのparseCsv結果（全コード分）
 * (3) メイン: コードごとにグループ化し、pickAdoptedDividendを適用する
 * (4) アウトプット: Map<code, { amount, year, label }>（採用配当が無いコードはキー自体を持たない）
 */
export function buildDividendPickMap(dividendRows) {
    const byCode = new Map();
    (dividendRows || []).forEach(r => {
        if (!byCode.has(r.code)) byCode.set(r.code, []);
        byCode.get(r.code).push(r);
    });

    const result = new Map();
    byCode.forEach((rows, code) => {
        const picked = pickAdoptedDividend(rows);
        if (picked) result.set(code, picked);
    });
    return result;
}

/**
 * stock/realized_gains.csv全体から、「所有者×コード」単位の実現損益合計のMapを作る。
 * 旧notebookはコード単位（所有者「T」限定のハードコード）だったが、realized_gains.csvが
 * owner列を持つため所有者ごとに正しく分離できる。
 *
 * (2) インプット: realizedGainsRows — stock/realized_gains.csvのparseCsv結果
 * (3) メイン: 「owner|code」をキーにpnlを合算する
 * (4) アウトプット: Map<"owner|code", number>
 */
export function buildRealizedPnlMap(realizedGainsRows) {
    const map = new Map();
    (realizedGainsRows || []).forEach(r => {
        const pnl = Number(r.pnl);
        if (!Number.isFinite(pnl)) return;
        const key = `${r.owner}|${r.code}`;
        map.set(key, (map.get(key) || 0) + pnl);
    });
    return map;
}

/**
 * 対象口座（所有者・証券会社・口座区分をそれぞれ複数選択したセット）にマッチするかどうか。
 * カテゴリ内はOR（配列に含まれていれば一致）、カテゴリ間はAND。各カテゴリはnullなら絞り込み無し
 * （ワイルドカード）、配列（0件を含む）ならその配列に含まれる値だけを対象にする（0件なら何も一致しない）。
 */
export function matchesAccountSelection(row, selection) {
    const matches = (value, list) => list == null || list.includes(value);
    return matches(row.owner, selection.owners)
        && matches(row.broker, selection.brokers)
        && matches(row.account, selection.accounts);
}

/**
 * 保有銘柄一覧を、スコアリング対象として整形する（銘柄情報・配当・実現損益補正を反映）。
 *
 * (2) インプット:
 *   holdingsRows — stock/holdings.csvのparseCsv結果
 *   context — {
 *     nameMap,             // code -> 銘柄名（master.csv優先、無ければstock/asset_info.csv）
 *     industryMap,         // code -> 業種（同上）
 *     dividendPickMap,     // buildDividendPickMapの結果
 *     realizedPnlMap,      // buildRealizedPnlMapの結果
 *     defensiveScoreMap,   // code -> stock/scores.csvのdefensive_score（数値）
 *   }
 *   params — {
 *     targetSelection,     // { owners, brokers, accounts }（matchesAccountSelection参照。
 *                          // 各カテゴリnull＝全口座対象、配列＝その値だけを対象）
 *     dividendYearWindow,  // 配当年度として許容する年の配列（js/app.jsのgetDividendYearWindowで
 *                          // [昨年, 今年, 来年]を渡す想定。決算期の終わる暦年で配当年度を表記する
 *                          // 企業が多く、進行中の期の予想配当が「来年」表記になりうるため）
 *   }
 * (3) メイン: 対象口座に一致し、業種が判明していて、配当年度が許容範囲内の行だけに絞り、
 *            投資金額・年間配当金額・実現損益補正後投資金額（正の実現益のみ控除）・配当利回りを計算する
 * (4) アウトプット: Array<{ ...holdingsRow, name, industry, dividendPerShare, dividendYear, dividendLabel,
 *                    investAmount, investAmountAdj, dividendAmount, yieldPct, yieldAdjPct,
 *                    realizedPnl, defensiveScore }>
 */
export function buildScoreTargetRows(holdingsRows, context, params) {
    const { nameMap, industryMap, dividendPickMap, realizedPnlMap, defensiveScoreMap } = context;
    const targetSelection = params.targetSelection || { owners: null, brokers: null, accounts: null };
    const dividendYears = new Set(params.dividendYearWindow || []);

    const rows = (holdingsRows || [])
        .filter(row => matchesAccountSelection(row, targetSelection))
        .map(row => {
            const industry = industryMap.get(row.code) || null;
            const picked = dividendPickMap.get(row.code) || null;
            const name = nameMap.get(row.code) || row.code;

            const shares = Number(row.shares);
            const avgCost = Number(row.avg_cost);
            const investAmount = Number.isFinite(shares) && Number.isFinite(avgCost) ? shares * avgCost : NaN;

            const dividendPerShare = picked ? picked.amount : NaN;
            const dividendAmount = Number.isFinite(shares) && Number.isFinite(dividendPerShare) ? shares * dividendPerShare : 0;

            const realizedPnl = realizedPnlMap.get(`${row.owner}|${row.code}`) || 0;

            const yieldPct = Number.isFinite(investAmount) && investAmount > 0 ? (dividendAmount / investAmount) * 100 : null;

            const defensiveScoreRaw = defensiveScoreMap.get(row.code);
            const defensiveScore = Number.isFinite(Number(defensiveScoreRaw)) ? Number(defensiveScoreRaw) : null;

            return {
                ...row,
                name, industry,
                dividendPerShare: Number.isFinite(dividendPerShare) ? dividendPerShare : null,
                dividendYear: picked ? picked.year : null,
                dividendLabel: picked ? picked.label : null,
                investAmount, dividendAmount,
                yieldPct,
                realizedPnl,
                defensiveScore,
            };
        });

    applyRealizedGains(rows);

    return rows
        .filter(row => row.industry && !['', '-', '0'].includes(row.industry))
        .filter(row => row.dividendYear !== null && dividendYears.has(row.dividendYear));
}

/**
 * [ST-SCORE] 回収済みの扱い（2026-12-28、brain #-679。仕様は office/works/261228_stockの回収済み銘柄の優先.md）。
 * 正の実現益を「所有者×コード」ごとに1回だけ、その組の保有行の投資金額へ順に当て、投資金額(補)を0円で止める
 * （それまでは行ごとに実現益を丸ごと引いていたため、マイナスの投資金額(補)が点の計算をゆがめ、同じ所有者×
 * コードが複数の口座にあると二重に引いていた）。当てきれなかった分（余り＝max(0, 実現益−今の保有の買付額)）は
 * その組の最初の行のrealizedSurplusに持たせる（ほかの行は0。合算すれば組ごとに1回分になる）。
 * 実現益が今の保有の買付額以上の組は、すべての行をrecovered:trueにする。
 *
 * (2) インプット: rows — buildScoreTargetRowsの途中の行（investAmount・realizedPnl・dividendAmountを持つ）
 * (3) メイン: 所有者×コードでまとめ、実現益を順に当てて投資金額(補)・利回り(補)・余り・回収済みを書き込む
 * (4) アウトプット: なし（rowsの各要素にinvestAmountAdj・yieldAdjPct・realizedSurplus・recoveredを足す）
 */
function applyRealizedGains(rows) {
    const groups = new Map();
    rows.forEach(r => {
        const key = `${r.owner}|${r.code}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
    });
    groups.forEach(groupRows => {
        let remaining = Math.max(0, groupRows[0].realizedPnl || 0);
        const groupInvest = groupRows.reduce((s, r) => s + (Number.isFinite(r.investAmount) ? r.investAmount : 0), 0);
        const recovered = remaining > 0 && remaining >= groupInvest;
        groupRows.forEach(r => {
            if (Number.isFinite(r.investAmount)) {
                const used = Math.min(remaining, Math.max(0, r.investAmount));
                r.investAmountAdj = r.investAmount - used;
                remaining -= used;
            } else {
                r.investAmountAdj = NaN;
            }
            r.yieldAdjPct = Number.isFinite(r.investAmountAdj) && r.investAmountAdj > 0 ? (r.dividendAmount / r.investAmountAdj) * 100 : null;
            r.recovered = recovered;
            r.realizedSurplus = 0;
        });
        groupRows[0].realizedSurplus = remaining;
    });
}

// ===== 2026-08-29、スコア体系を「推進系（実質利回り＋目標配当達成率）／防衛系（業種分散＋銘柄集中＋DEF）」の
// 2軸に再設計。目標配当達成率（年間配当/目標年間配当）に応じて、推進系140→60点・防衛系60→140点の配点予算を
// 線形補間でスライドさせる（ゴールに近づくほど守り重視にシフトする設計）。各下位指標は「達成比率（0〜1）」を
// 返す関数に変更し、それに動的な配点予算（budgetGrowth/budgetRisk）を掛けて最終得点にする二層構造にした。
// 比率を先に正規化しておくことで、レーダーチャートでの時系列比較（配点予算が変わっても指標の実力を公正に比較
// できる）にもそのまま使える（calcPortfolioScoreのradarMetrics参照）。

function clamp01(value) {
    return Math.max(0, Math.min(1, value));
}

const GROWTH_YIELD_SHARE = 0.5; // 推進系内の配点比率：実質利回り:達成率＝5:5固定
const RISK_PARTS = { industry: 1, stock: 1, defensive: 2 }; // 防衛系内の配点比率：業種分散:銘柄集中:DEF＝1:1:2固定
const RISK_TOTAL_PARTS = RISK_PARTS.industry + RISK_PARTS.stock + RISK_PARTS.defensive;

/** 目標配当達成率（0〜1）。年間配当をtargetAnnualDividendで割り、100%でクリップする。 */
export function calcAchievementRate(totalDividend, targetAnnualDividend) {
    if (!(targetAnnualDividend > 0)) return 0;
    return clamp01(totalDividend / targetAnnualDividend);
}

/**
 * 達成率に応じた推進系・防衛系の配点予算（常に合計200点）。達成率0%でgrowth=growthMax（既定140）・
 * risk=200-growthMax（既定60）、達成率100%でgrowth=growthMin（既定60）・risk=200-growthMin（既定140）に
 * 線形補間する。
 */
export function calcAxisBudgets(achievementRate, { growthMax = 140, growthMin = 60 } = {}) {
    const growth = growthMax - (growthMax - growthMin) * clamp01(achievementRate);
    return { growth, risk: 200 - growth };
}

/** 配当利回りの達成比率（0〜1）。yieldBad%以下=0、yieldGood%以上=1、間は線形補間（閾値ロジックは旧実装のまま）。 */
export function scoreDividendYieldRatio(totalInvest, totalDividend, { yieldGood, yieldBad }, allRecovered = false) {
    // 2026-12-28（brain #-679）：投資金額(補)の合計が0円（持っている銘柄が全部回収済み）なら満点。yieldPctはnull（表示は「回収済み」）
    if (!(totalInvest > 0)) return allRecovered ? { yieldPct: null, ratio: 1 } : { yieldPct: 0, ratio: 0 };
    const yieldPct = (totalDividend / totalInvest) * 100;
    return { yieldPct, ratio: clamp01((yieldPct - yieldBad) / (yieldGood - yieldBad)) };
}

/**
 * 行をkeyFnでグループ化し、実現損益補正後投資金額の合計とグループ別金額のMapを返す共通ヘルパー。
 */
function computeShareMap(rows, keyFn) {
    const totalInvest = rows.reduce((s, r) => s + (Number.isFinite(r.investAmountAdj) ? r.investAmountAdj : 0), 0);
    const byKey = new Map();
    rows.forEach(r => {
        const amount = Number.isFinite(r.investAmountAdj) ? r.investAmountAdj : 0;
        const key = keyFn(r);
        byKey.set(key, (byKey.get(key) || 0) + amount);
    });
    return { totalInvest, byKey };
}

/**
 * 集中度の達成比率（0〜1）を計算する共通ロジック。行をkeyFnでグループ化し、実現損益補正後投資金額の
 * グループ別シェアがcapPct%を超えた分（%）の合計をpenaltyとし、25点満点基準で比率化する
 * （ratio = 1 - (penalty/2)/25）。2026-09-08、銘柄集中・業種集中の両方が同じ「上限%＋1%超過ごとの
 * 定額減点」方式に揃ったため、共通関数に統合した（業種側は元々「配当金額ベース・全業種均等配分・
 * 下限〜上限〜減点上限の3段階ランプ」という別方式だったが、銘柄集中と同じ単純な上限超過ペナルティ方式に
 * 置き換えた）。配点予算の大きさに関わらず「1%超過の効き方」の体感を変えないよう、25という基準値は
 * 固定にしている。
 */
function computeConcentrationRatio(rows, keyFn, capPct) {
    const { totalInvest, byKey } = computeShareMap(rows, keyFn);
    if (totalInvest <= 0) return 0;

    let penalty = 0;
    byKey.forEach(amount => {
        const sharePct = (amount / totalInvest) * 100;
        penalty += Math.max(0, sharePct - capPct);
    });
    penalty /= 2;

    return clamp01(1 - penalty / 25);
}

/**
 * 業種集中の達成比率（0〜1）。実現損益補正後投資金額の業種別シェアが上限%（既定10%）を超えた分を
 * 銘柄集中と同じ方式で減点する（2026-09-08、配当金額ベース・全業種均等配分の旧方式から変更）。
 *
 * **2026-09-09、業種を増やす方向への推進力が無い問題への対処として下限側のペナルティを追加した**
 * （Why：上限超過分のみを減点する片側ロジックだと、上限%以下に薄く広げてさえいれば保有業種数が少なくても
 * 満点になり、業種を増やす動機がなかった）。`allCategories`（`master.csv`に実在する全業種一覧。旧
 * 「業種分散」方式の分母を再利用）のうち、シェアが下限%（既定0.5%）未満の業種（未保有＝シェア0%を含む）
 * について「下限% - シェア%」を追加のpenaltyとする。旧方式にあった上限側の3段階ランプ・減点除外業種
 * リストは復活させず、上限側は既存の単一cap方式のまま維持する（下限側だけを追加した非対称な設計）。
 */
export function scoreIndustryConcentrationRatio(rows, allCategories, { industryCapPct, industryLowerPct }) {
    const { totalInvest, byKey } = computeShareMap(rows, r => r.industry);
    if (totalInvest <= 0) return 0;

    let upperPenalty = 0;
    byKey.forEach(amount => {
        const sharePct = (amount / totalInvest) * 100;
        upperPenalty += Math.max(0, sharePct - industryCapPct);
    });

    const categories = allCategories && allCategories.length ? allCategories : [...byKey.keys()];
    let lowerPenalty = 0;
    categories.forEach(cat => {
        const sharePct = ((byKey.get(cat) || 0) / totalInvest) * 100;
        lowerPenalty += Math.max(0, industryLowerPct - sharePct);
    });

    const penalty = (upperPenalty + lowerPenalty) / 2;
    return clamp01(1 - penalty / 25);
}

/**
 * 銘柄集中の達成比率（0〜1）。実現損益補正後投資金額の比率が上限%（既定4%）を超えた分を減点する。
 */
export function scoreStockConcentrationRatio(rows, { capPct }) {
    return computeConcentrationRatio(rows, r => r.code, capPct);
}

/**
 * ディフェンシブの達成比率（0〜1）。defensive_scoreが判明している銘柄（かつ配当金額>0）だけを対象に、
 * 配当金額で加重平均したdefensive_score（0-100）を算出し、0〜60の範囲で線形補間して比率化する
 * （2026-09-07変更：0〜100を単純に/100していたが、60点あれば実質的に十分ディフェンシブという判断から、
 * 60以上は満点、0〜60の間を線形補間する方式にした。旧notebookのL_def_score>=60二値化の閾値を、
 * 段階的な評価として引き継いだ形）。
 */
export function scoreDefensiveRatio(rows) {
    const scored = rows.filter(r => Number.isFinite(r.defensiveScore) && (r.dividendAmount || 0) > 0);
    const totalDividend = scored.reduce((s, r) => s + r.dividendAmount, 0);
    if (totalDividend <= 0) return { weightedAvg: null, ratio: 0 };

    const weightedAvg = scored.reduce((s, r) => s + r.defensiveScore * r.dividendAmount, 0) / totalDividend;
    return { weightedAvg, ratio: clamp01(weightedAvg / 60) };
}

/**
 * ポートフォリオスコア（200点満点）を算出する。buildScoreTargetRowsの出力（対象銘柄一覧）を受け取り、
 * 推進系（実質利回り＋目標配当達成率）・防衛系（業種集中＋銘柄集中＋DEF）の内訳と合計を返す。
 * 達成率に応じて推進系140→60点・防衛系60→140点の配点予算が線形にスライドする（calcAxisBudgets）。
 *
 * (2) インプット: rows — buildScoreTargetRowsの出力、
 *                allCategories — 業種集中の下限側ペナルティの分母に使う全業種一覧（master.csvに実在する業種）、
 *                params — { yieldGood, yieldBad, industryCapPct, industryLowerPct, capPct, targetAnnualDividend }
 * (3) メイン: 各下位指標の達成比率（0〜1）を計算し、達成率から求めた動的な配点予算を掛けて得点化する
 * (4) アウトプット: { totalInvest, totalInvestAdj, totalDividend, yieldPct, yieldAdjPct,
 *                    achievementRate, achievementPct, budgetGrowth, budgetRisk,
 *                    scoreYield, scoreYieldRatio, scoreYieldMax,
 *                    scoreAchievement, scoreAchievementMax,
 *                    scoreIndustry, scoreIndustryRatio, scoreIndustryMax,
 *                    scoreStock, scoreStockRatio, scoreStockMax,
 *                    scoreDefensive, scoreDefensiveRatio, scoreDefensiveMax, defensiveWeightedAvg,
 *                    scoreGrowthTotal, scoreRiskTotal, scoreTotal, scoreMax, radarMetrics }
 */
export function calcPortfolioScore(rows, allCategories, params) {
    const totalInvest = rows.reduce((s, r) => s + (Number.isFinite(r.investAmount) ? r.investAmount : 0), 0);
    const totalInvestAdj = rows.reduce((s, r) => s + (Number.isFinite(r.investAmountAdj) ? r.investAmountAdj : 0), 0);
    const totalDividend = rows.reduce((s, r) => s + (r.dividendAmount || 0), 0);

    const yieldRaw = totalInvest > 0 ? (totalDividend / totalInvest) * 100 : 0;
    const yieldResult = scoreDividendYieldRatio(totalInvestAdj, totalDividend, params, totalInvest > 0 && totalInvestAdj <= 0);
    const industryRatio = scoreIndustryConcentrationRatio(rows, allCategories, params);
    // 2026-09-18：REIT（REIT指数連動ETF等、industry33_name==='REIT'）は銘柄集中の減点対象から除外する。
    // REIT自体が複数銘柄に分散されたインデックスであり、個別株と同列の「1銘柄への集中リスク」とは
    // 性質が異なるため。分母（totalInvest）からも除外し、残りの個別株同士の集中度だけで判定する
    // （業種集中側は"REIT"という業種区分として引き続き集計対象のまま。除外するのは銘柄集中のみ）。
    const stockConcentrationRows = rows.filter(r => r.industry !== 'REIT');
    const stockRatio = scoreStockConcentrationRatio(stockConcentrationRows, params);
    const defensiveResult = scoreDefensiveRatio(rows);

    const achievementRate = calcAchievementRate(totalDividend, params.targetAnnualDividend);
    const { growth: budgetGrowth, risk: budgetRisk } = calcAxisBudgets(achievementRate);

    const scoreYieldMax = budgetGrowth * GROWTH_YIELD_SHARE;
    const scoreAchievementMax = budgetGrowth * (1 - GROWTH_YIELD_SHARE);
    const scoreIndustryMax = budgetRisk * (RISK_PARTS.industry / RISK_TOTAL_PARTS);
    const scoreStockMax = budgetRisk * (RISK_PARTS.stock / RISK_TOTAL_PARTS);
    const scoreDefensiveMax = budgetRisk * (RISK_PARTS.defensive / RISK_TOTAL_PARTS);

    const scoreYield = yieldResult.ratio * scoreYieldMax;
    const scoreAchievement = achievementRate * scoreAchievementMax;
    const scoreIndustry = industryRatio * scoreIndustryMax;
    const scoreStock = stockRatio * scoreStockMax;
    const scoreDefensive = defensiveResult.ratio * scoreDefensiveMax;

    const scoreGrowthTotal = scoreYield + scoreAchievement;
    const scoreRiskTotal = scoreIndustry + scoreStock + scoreDefensive;
    const scoreTotal = scoreGrowthTotal + scoreRiskTotal;

    return {
        totalInvest, totalInvestAdj, totalDividend,
        yieldPct: yieldRaw,
        yieldAdjPct: yieldResult.yieldPct,
        achievementRate, achievementPct: achievementRate * 100,
        budgetGrowth, budgetRisk,
        scoreYield, scoreYieldRatio: yieldResult.ratio, scoreYieldMax,
        scoreAchievement, scoreAchievementMax,
        scoreIndustry, scoreIndustryRatio: industryRatio, scoreIndustryMax,
        scoreStock, scoreStockRatio: stockRatio, scoreStockMax,
        scoreDefensive, scoreDefensiveRatio: defensiveResult.ratio, scoreDefensiveMax,
        defensiveWeightedAvg: defensiveResult.weightedAvg,
        scoreGrowthTotal, scoreRiskTotal,
        scoreTotal, scoreMax: 200,
        radarMetrics: [
            { key: 'yield', label: '実質利回り', pct: yieldResult.ratio * 100 },
            { key: 'achievement', label: '達成率', pct: achievementRate * 100 },
            { key: 'industry', label: '業種集中', pct: industryRatio * 100 },
            { key: 'defensive', label: 'DEF', pct: defensiveResult.ratio * 100 },
            { key: 'stock', label: '銘柄集中', pct: stockRatio * 100 },
        ],
    };
}

// ===== ここから銘柄提案（past/(chk済)_C06_2_(R5)保有銘柄分析.ipynbのcell5「推奨銘柄提案」・
// cell9「銘柄詳細」相当）。旧notebookが依存していた`_find_latest_kabuka_file`等の株価参照関数は
// notebook内のどこにも定義が無く（保存時に失われたと見られる）、コメントから挙動を推測して
// stock/prices/{code}.csvベースで作り直した。 =====

/**
 * 候補銘柄プール（証券コードの配列）を、選択されたラベル条件（OR）に基づいて組み立てる。
 * 2026-08-29追加：銘柄提案の候補を「高配当ラベルのみ」から、高配当・優待・米国ETF・その他
 * （いずれのラベルも付いていない銘柄）を選択式にする改修の一部。
 *
 * (2) インプット:
 *   labelsRows — stock/labels.csvのparseCsv結果（{ code, 'L_高配当', 'L_優待', 'L_米国ETF' }の配列）
 *   masterCodes — 「その他」の母集団として使う証券コードの配列（呼び出し側でmaster.csvのstatus=listedに
 *                 絞り込んだものを渡す想定）
 *   selection — { highDiv, perk, usEtf, other }（真偽値。ONにした項目をOR条件で候補プールに加える）
 * (3) メイン: 高配当・優待・米国ETFはlabelsRowsから該当ラベルが立っている行のコードを集め、
 *            その他はmasterCodesのうち三ラベルのいずれも立っていないコードを集める。すべてSetで統合して重複除去する
 * (4) アウトプット: 証券コードの配列（重複なし。順序は保証しない）
 */
export function buildLabelCandidatePool(labelsRows, masterCodes, selection) {
    const codes = new Set();
    const rows = labelsRows || [];

    if (selection.highDiv) rows.forEach(r => { if (r['L_高配当'] === '1') codes.add(r.code); });
    if (selection.perk) rows.forEach(r => { if (r['L_優待'] === '1') codes.add(r.code); });
    if (selection.usEtf) rows.forEach(r => { if (r['L_米国ETF'] === '1') codes.add(r.code); });

    if (selection.other) {
        const labelMap = new Map(rows.map(r => [r.code, r]));
        (masterCodes || []).forEach(code => {
            const row = labelMap.get(code);
            const isLabeled = row && (row['L_高配当'] === '1' || row['L_優待'] === '1' || row['L_米国ETF'] === '1');
            if (!isLabeled) codes.add(code);
        });
    }

    return [...codes];
}

/**
 * 購入株数を計算する（100株単位。100株分の投資金額がminInvestAmount以下なら、
 * minInvestAmountを超える最小の100株単位まで切り上げる。旧notebookのコメントに基づく再実装）。
 */
export function calcBuyShares(price, minInvestAmount) {
    if (!(price > 0)) return NaN;
    if (100 * price > minInvestAmount) return 100;
    const lots = Math.floor(minInvestAmount / (price * 100)) + 1;
    return lots * 100;
}

/**
 * 候補銘柄を1つ追加した場合の仮想的な保有行を作る（calcPortfolioScoreにそのまま渡せる形）。
 * その銘柄を既に保有している場合は、既存分の実現損益補正後投資金額（existing.investAmountAdj）と
 * 既存株数（existing.shares）を新規購入分に合算し、「購入後の実質利回り」（yieldPctAdj）を計算する
 * （2026-09-08追加）。
 *
 * **2026-09-10、investAmountAdj／dividendAmountも合算後（既存＋新規）の値に変更した**（Why：それまでは
 * investAmountAdjが常に新規購入額のみで、yieldPctAdj表示用の補正が「銘柄提案」のスコア計算
 * （calcPortfolioScoreのscoreYield／scoreIndustry／scoreStock／scoreDefensive）には一切反映されて
 * いなかった。スコア計算にも補正後の実質値を使いたいという要望を受け、投資金額(補)・配当(合計)の
 * 両方を「既存保有分＋新規購入分」の合算値に変更した）。呼び出し側（rankCandidates）は、この行を
 * ポートフォリオ配列に加える際、既存の該当コード行をあわせて除外する必要がある（二重計上防止）。
 *
 * (2) インプット: code, info — { name, industry, price, dividendPerShare, defensiveScore }、
 *                minInvestAmount — 最低投資金額、
 *                existing — { shares, investAmountAdj }（同じ銘柄の既存保有分の合算。未保有ならundefined/null可）
 * (3) メイン: calcBuySharesで購入株数を決め、新規購入分の投資金額・配当金額を計算した上で、既存保有分
 *            （株数・実現損益補正後投資金額）と合算する
 * (4) アウトプット: 仮想保有行オブジェクト（investAmountAdj／dividendAmountは合算後の値）、
 *                  または価格が無効ならnull
 */
export function buildCandidateRow(code, info, minInvestAmount, existing) {
    const shares = calcBuyShares(info.price, minInvestAmount);
    if (!Number.isFinite(shares)) return null;

    const investAmount = shares * info.price;
    const dividendPerShare = Number.isFinite(info.dividendPerShare) ? info.dividendPerShare : 0;
    const yieldPct = info.price > 0 ? (dividendPerShare / info.price) * 100 : null;

    const existingShares = existing && Number.isFinite(existing.shares) ? existing.shares : 0;
    const existingInvestAmount = existing && Number.isFinite(existing.investAmount) ? existing.investAmount : 0;
    const existingInvestAmountAdj = existing && Number.isFinite(existing.investAmountAdj) ? Math.max(0, existing.investAmountAdj) : 0;
    // 2026-12-28（brain #-679）：余りの実現益（existing.realizedSurplus）を新規分に当てる。新規分の投資金額(補)＝
    // max(0, 新規の投資金額−余り)、使い残した余りはrealizedSurplusとして返す（SIMが次のラウンドへ持ち越す）
    const surplusBefore = existing && existing.realizedSurplus > 0 ? existing.realizedSurplus : 0;
    const surplusUsed = Math.min(surplusBefore, investAmount);
    const newInvestAmountAdj = investAmount - surplusUsed;
    const recoveredBefore = !!(existing && (existing.recovered || surplusBefore > 0));
    const combinedShares = shares + existingShares;
    const combinedInvestAmount = investAmount + existingInvestAmount;
    const combinedInvestAmountAdj = newInvestAmountAdj + existingInvestAmountAdj;
    const combinedDividendAmount = dividendPerShare * combinedShares;
    const yieldPctAdj = combinedShares > 0 && combinedInvestAmountAdj > 0
        ? (combinedDividendAmount / combinedInvestAmountAdj) * 100
        : null;

    return {
        code, owner: 'ADD', broker: '', account: '',
        name: info.name, industry: info.industry,
        shares, avg_cost: info.price,
        investAmount, investAmountAdj: combinedInvestAmountAdj,
        dividendAmount: combinedDividendAmount, dividendPerShare,
        yieldPct, yieldPctAdj,
        defensiveScore: info.defensiveScore,
        // 回収済み（2026-12-28、brain #-679）：recoveredBefore・surplusBeforeは買う前の状態（推奨の表の印と余りの額）、
        // newInvestAmountAdjは新規分の投資金額(補)、realizedSurplus・recoveredは買ったあとの状態（SIMの持ち越し用）
        recoveredBefore, surplusBefore, newInvestAmountAdj,
        realizedSurplus: surplusBefore - surplusUsed,
        recovered: (surplusBefore - surplusUsed) > 0 || (combinedInvestAmount > 0 && combinedInvestAmountAdj <= 0),
        // sharesとinvestAmountは「今回の新規購入分のみ」（推奨Top N表の「購入株数」「投資金額」列が
        // 期待する意味）。既存保有分＋新規購入分の合計はcombinedShares／combinedInvestAmount（実現損益
        // 補正前の素の金額）として別に持たせる（simulateToTargetDividendが複数ラウンドにわたって株数・
        // 投資金額を正しく積み上げるために必要。2026-10-09・10-10追加、既存の呼び出し側には影響しない）。
        combinedShares,
        combinedInvestAmount,
    };
}

/**
 * 候補銘柄一覧について、現状ポートフォリオ（baselineRows）に1銘柄ずつ追加した場合の
 * スコア差分を計算し、差分が大きい順に並べて返す。
 *
 * (2) インプット:
 *   baselineRows — buildScoreTargetRowsの出力（対象口座で絞り込んだ現状ポートフォリオ。スコア計算に使う）
 *   candidates — [{ code, name, industry, price, dividendPerShare, defensiveScore }]（価格取得済みの候補）
 *   allCategories, params — calcPortfolioScoreと同じ
 *   minInvestAmount — 購入株数計算に使う最低投資金額
 *   allHoldingsRows — buildScoreTargetRowsの出力（「利回り(補)」の既存保有分ダイリューション計算に使う。
 *                     省略時はbaselineRowsを使う）。**どの範囲の保有分を見るかは呼び出し側が決める**
 *                     （2026-10-09、所有者間でデータを混ぜない方針に変更：呼び出し側〈js/app.jsの
 *                     「銘柄提案」実行部〉はbaselineRowsと同じ対象口座スコープのallTargetRowsをそのまま
 *                     渡している。全所有者を合算した家族単位のダイリューションが必要な場合は、
 *                     呼び出し側で対象口座を絞らずに構築した値を渡せばよい）。
 *   realizedPnlMap — buildRealizedPnlMapの結果（"owner|code" -> 実現損益合計）。**そのオーナー自身が**
 *                     現在保有していない（完全売却済み等でholdings.csvに行が無い）銘柄でも、過去の
 *                     正の実現益を「仮に持っていたらどうなるか」の実質投資元本の圧縮に反映するために
 *                     使う（省略可）。判定は「オーナー×コード」単位（2026-09-14修正：以前はコード単位
 *                     で判定していたため、別オーナーが同じコードを保有しているだけで実現益が無視される
 *                     不具合があった）。**このMapに含まれるエントリはそのまま使われる**ため、対象口座の
 *                     所有者以外のエントリを混ぜたくない場合は呼び出し側で事前にフィルタすること
 *                     （2026-10-09、js/app.jsの呼び出し側で対象口座の所有者でフィルタ済みのMapを渡す
 *                     ように変更した）。
 * (3) メイン: allHoldingsRowsをコード単位で集計し（既存保有分の株数・実現損益補正後投資金額）、
 *            realizedPnlMapの各「オーナー×コード」について、そのオーナー自身の保有行が無ければ
 *            （他オーナーの保有有無に関わらず）正の実現益をそのコードの余り（realizedSurplus。新規分に当てる。2026-12-28〜）として
 *            追加する。baselineのスコアを計算し、候補ごとに1銘柄追加した仮想ポートフォリオのスコアと
 *            比較する
 * (4) アウトプット: { baseline, ranked: [{ ...candidateRow, scoreAfter, deltaTotal, deltaGrowthTotal,
 *                    deltaRiskTotal, deltaYield, deltaAchievement, deltaIndustry, deltaStock,
 *                    deltaDefensive }] }（ranked はdeltaTotal降順）
 */
export function rankCandidates(baselineRows, candidates, allCategories, params, minInvestAmount, allHoldingsRows, realizedPnlMap) {
    const baseline = calcPortfolioScore(baselineRows, allCategories, params);

    // 「利回り(補)」の既存保有分はallHoldingsRowsの内容をそのまま集計する（どの範囲〈対象口座のみ／
    // 全所有者〉を見るかは呼び出し側が決める。未指定時はbaselineRowsにフォールバック）。
    // investAmount（実現損益補正前の素の投資金額）もinvestAmountAdjと並行して集計する（2026-10-10追加。
    // SIMが複数ラウンドにわたって同じコードを買い増す際、buildCandidateRowのcombinedInvestAmount
    // 〈累積の素の投資金額〉を正しく計算するために必要。下記参照）。
    const existingByCode = new Map(); // code -> { shares, investAmount, investAmountAdj, realizedSurplus, recovered }（allHoldingsRowsの範囲内で合算）
    const heldOwnerCodeKeys = new Set(); // "owner|code"（この組み合わせは既にrow側でinvestAmountAdjに実現益反映済み）
    (allHoldingsRows || baselineRows).forEach(r => {
        // buildScoreTargetRowsの出力はholdings.csv由来のsharesを数値変換せずそのまま保持している
        // （投資金額等は別途計算済みのフィールドとして持つ）ため、ここでNumber()変換する。
        const shares = Number(r.shares);
        const cur = existingByCode.get(r.code) || { shares: 0, investAmount: 0, investAmountAdj: 0, realizedSurplus: 0, recovered: false };
        cur.shares += Number.isFinite(shares) ? shares : 0;
        cur.investAmount += Number.isFinite(r.investAmount) ? r.investAmount : 0;
        cur.investAmountAdj += Number.isFinite(r.investAmountAdj) ? Math.max(0, r.investAmountAdj) : 0;
        cur.realizedSurplus += r.realizedSurplus > 0 ? r.realizedSurplus : 0;
        cur.recovered = cur.recovered || !!r.recovered;
        existingByCode.set(r.code, cur);
        heldOwnerCodeKeys.add(`${r.owner}|${r.code}`);
    });

    // 2026-09-10追加、2026-09-14修正：完全売却済み等で「そのオーナー」が現在保有していないコードは、
    // 過去に保有していた分のinvestAmountAdj補正（buildScoreTargetRowsのrow単位計算）が丸ごと失われて
    // しまい、「利回り(補)」の補正が効かなくなる問題への対応。
    // **2026-09-14修正**：判定を「コード単位」から「オーナー×コード単位」に変更した。従来は
    // 「そのコードを（別オーナーがわずかでも）現在保有していれば、実現益は反映済み」とみなして
    // スキップしていたが、実現益はオーナー別（buildScoreTargetRowsが`${row.owner}|${row.code}`で
    // 引いている）に対し、このスキップ判定はコードのみだったため、「Aが完全売却して実現益を得た後、
    // Bが同じ銘柄を新規に保有している」ようなケースでAの実現益が丸ごと無視される不具合があった
    // （例：日本フラッシュ/7820でオーナーTが+30,917円の実現益を確定させ完全売却、オーナーYが
    // 別途100株保有 → 従来はTの実現益が完全に無視されていた）。
    // 修正後は、実現益を持つ「オーナー×コード」の組み合わせ自身が現在保有中か否かで判定し、
    // 保有していなければ（他オーナーの保有有無に関わらず）そのコードのinvestAmountAdjに加算する。
    if (realizedPnlMap) {
        realizedPnlMap.forEach((pnl, key) => {
            if (!(pnl > 0)) return;
            if (heldOwnerCodeKeys.has(key)) return; // このオーナー自身の保有行で既に反映済みのためスキップ
            const code = key.slice(key.indexOf('|') + 1);
            // 2026-12-28（brain #-679）：保有していない（売り切った）組の実現益は、全部を余りとして持つ
            // （それまでは投資金額(補)から引いてマイナスにしていた）
            const cur = existingByCode.get(code) || { shares: 0, investAmount: 0, investAmountAdj: 0, realizedSurplus: 0, recovered: false };
            cur.realizedSurplus += pnl;
            existingByCode.set(code, cur);
        });
    }

    const ranked = candidates
        .map(c => buildCandidateRow(c.code, c, minInvestAmount, existingByCode.get(c.code)))
        .filter(Boolean)
        .map(candidateRow => {
            // 2026-09-10：candidateRow.investAmountAdj／dividendAmountは既に「既存保有分（全所有者）＋
            // 新規購入分」の合算値になっているため、baselineRows側に同じコードの行が残っていると二重計上に
            // なる（対象口座内で保有している場合はbaselineRowsに行が存在する）。該当コードの行を除いてから
            // candidateRowを加える。
            const portfolioAfter = [...baselineRows.filter(r => r.code !== candidateRow.code), candidateRow];
            const scoreAfter = calcPortfolioScore(portfolioAfter, allCategories, params);
            return {
                ...candidateRow,
                scoreAfter,
                deltaTotal: scoreAfter.scoreTotal - baseline.scoreTotal,
                deltaGrowthTotal: scoreAfter.scoreGrowthTotal - baseline.scoreGrowthTotal,
                deltaRiskTotal: scoreAfter.scoreRiskTotal - baseline.scoreRiskTotal,
                deltaYield: scoreAfter.scoreYield - baseline.scoreYield,
                deltaAchievement: scoreAfter.scoreAchievement - baseline.scoreAchievement,
                deltaIndustry: scoreAfter.scoreIndustry - baseline.scoreIndustry,
                deltaStock: scoreAfter.scoreStock - baseline.scoreStock,
                deltaDefensive: scoreAfter.scoreDefensive - baseline.scoreDefensive,
            };
        })
        .sort((a, b) => b.deltaTotal - a.deltaTotal);

    return { baseline, ranked };
}

const DEFAULT_SIM_MAX_ROUNDS = 500; // 無限ループ対策の安全装置。目標配当は購入のたびに単調増加するため、
// 通常はこの上限に達する前に目標達成率100%に到達する想定（銘柄の重複購入を許容しているため候補が
// 尽きることもない）。上限に達した場合はreachedGoal:falseで終了する。

/**
 * 目標配当達成率100%に達するまで、各ラウンドでΔ総スコア最大の候補を1つ仮想的に「購入」してポートフォリオに
 * 追加する処理を繰り返すシミュレーション（SIM。試算のみで何も保存しない）。
 *
 * (2) インプット: baselineRows, candidates, allCategories, params, minInvestAmount, allHoldingsRows,
 *                realizedPnlMap — rankCandidatesと同じ（全てrankCandidatesへそのまま渡す）。
 *                maxRounds — 安全装置としての最大反復回数（省略時はDEFAULT_SIM_MAX_ROUNDS）
 * (3) メイン: ラウンドごとにrankCandidates（baselineRowsは毎ラウンド更新）を呼び、1位
 *            （deltaTotal最大）の候補をポートフォリオ・既存保有分の両方に反映させてから次のラウンドへ。
 *            達成率が100%に達するか、候補が1件も得られなくなった場合、またはmaxRoundsに達したら終了する。
 *            候補銘柄の価格は呼び出し側で1回だけ取得したものを全ラウンドで使い回す想定（ラウンドごとの
 *            再取得はしない。価格は変わらない前提のシミュレーションのため）。
 * (4) アウトプット: { rounds: [{ round, code, name, shares, investAmount, dividendAmount,
 *                    achievementPctAfter, scoreTotalAfter }], finalRows, finalScore, totalAdditionalInvest,
 *                    reachedGoal }（roundsは購入順。finalRowsはbaselineRows＋全ラウンドの購入を反映した
 *                    最終ポートフォリオ。totalAdditionalInvestはラウンドごとのinvestAmount（新規購入分のみ、
 *                    既存保有分は含まない）の合計）
 */
export function simulateToTargetDividend(baselineRows, candidates, allCategories, params, minInvestAmount, allHoldingsRows, realizedPnlMap, maxRounds = DEFAULT_SIM_MAX_ROUNDS) {
    let currentRows = [...baselineRows];
    let currentHoldingsRows = [...(allHoldingsRows || baselineRows)];
    const rounds = [];
    let totalAdditionalInvest = 0;

    let score = calcPortfolioScore(currentRows, allCategories, params);
    if (score.achievementRate >= 1) {
        return { rounds, finalRows: currentRows, finalScore: score, totalAdditionalInvest, reachedGoal: true };
    }

    for (let i = 0; i < maxRounds; i++) {
        // rankCandidates内の実現損益補正は「owner|code」の組み合わせが既存保有行にあるかで重複適用を防いでいるが、
        // SIMが仮想購入した行はowner:'ADD'という仮の所有者名のため、実際の所有者（例："T|2124"）のキーとは
        // 一致せず、スキップ判定が効かない。その結果、一度購入したコードについて同じ実現益が毎ラウンド
        // 繰り返し差し引かれ、投資金額(補)がラウンドを経るごとに不自然に膨らみ続けるバグがあった
        // （2026-10-10、実際のシミュレーション結果で発覚：ある銘柄の投資金額(補)がマイナス数百万円まで
        // 膨らみ、不自然に高い利回り(補)で毎ラウンド選ばれ続けていた）。
        // 対策：このシミュレーション内で既に購入済み（currentHoldingsRowsに存在する）コードについては、
        // realizedPnlMapから該当コードのエントリを除いてrankCandidatesに渡す（そのコードの実現益は
        // 購入した最初のラウンドでstoredRow.investAmountAdjに一度だけ正しく反映済みのため、以降は
        // 再適用の必要が無い。まだ購入していないコードは毎ラウンド変わらず正しく反映させる）。
        const boughtCodes = new Set(currentHoldingsRows.map(r => r.code));
        const effectiveRealizedPnlMap = realizedPnlMap
            ? new Map([...realizedPnlMap].filter(([key]) => !boughtCodes.has(key.slice(key.indexOf('|') + 1))))
            : realizedPnlMap;

        const { ranked } = rankCandidates(currentRows, candidates, allCategories, params, minInvestAmount, currentHoldingsRows, effectiveRealizedPnlMap);
        if (ranked.length === 0) break; // 候補が無い（価格取得不可等）→ これ以上進められない

        // rankCandidatesの戻り値（scoreAfter・deltaXxx）は不要なので、buildCandidateRowの出力分だけ取り出す
        const { scoreAfter, deltaTotal, deltaGrowthTotal, deltaRiskTotal, deltaYield, deltaAchievement, deltaIndustry, deltaStock, deltaDefensive, ...candidateRow } = ranked[0];

        // ポートフォリオ・既存保有分として保存する行は、candidateRowをそのまま使わずshares・investAmountを
        // combinedShares／combinedInvestAmountに差し替える。candidateRow.shares／investAmountは「今回の
        // 新規購入分のみ」のため、そのまま保存すると次ラウンドでこの銘柄が再度候補に挙がった際、既存保有分の
        // 株数・投資金額を取りこぼして積み上げが効かなくなる（shares分は2026-10-09の単体テストで発覚・修正
        // 済みだったが、investAmount分は見落としており、同じコードを複数ラウンド買い増すと「投資金額」が
        // 最後に買った1回分の金額のまま、一方「投資金額(補)」だけが正しく積み上がる、という不整合が実際の
        // シミュレーション結果で発覚した。2026-10-10修正。rounds側の記録には元のcandidateRowの
        // shares・investAmount＝今回の新規購入分をそのまま使うため影響しない）。
        const storedRow = { ...candidateRow, shares: candidateRow.combinedShares, investAmount: candidateRow.combinedInvestAmount };
        currentRows = [...currentRows.filter(r => r.code !== candidateRow.code), storedRow];
        currentHoldingsRows = [...currentHoldingsRows.filter(r => r.code !== candidateRow.code), storedRow];

        totalAdditionalInvest += candidateRow.investAmount;
        score = calcPortfolioScore(currentRows, allCategories, params);

        rounds.push({
            round: i + 1,
            code: candidateRow.code, name: candidateRow.name,
            shares: candidateRow.shares, investAmount: candidateRow.investAmount,
            dividendAmount: candidateRow.dividendAmount,
            achievementPctAfter: score.achievementPct,
            scoreTotalAfter: score.scoreTotal,
        });

        if (score.achievementRate >= 1) {
            return { rounds, finalRows: currentRows, finalScore: score, totalAdditionalInvest, reachedGoal: true };
        }
    }

    return { rounds, finalRows: currentRows, finalScore: score, totalAdditionalInvest, reachedGoal: false };
}
