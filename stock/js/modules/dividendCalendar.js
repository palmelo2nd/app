// [ST-DIVCAL] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/div_calendar.md。2026-12-17、brain #-596）
// 配当カレンダー：過去12か月の配当の実績（dividend_history.csv）と、今月から先12か月の入金予定を月ごとに並べる。
// (1) インポート — なし（Web標準APIのみ使用）

/** 'YYYY-MM' ⇔ 月の通し番号（年×12＋月−1）。 */
export function ymToIndex(ym) {
    const [y, m] = ym.split('-').map(Number);
    return y * 12 + (m - 1);
}
export function indexToYm(index) {
    const y = Math.floor(index / 12);
    const m = index - y * 12 + 1;
    return `${y}-${String(m).padStart(2, '0')}`;
}
/** 月（1〜12）を、今月から先12か月の中のその月の通し番号にする。 */
function nextOccurrence(month, currentIndex) {
    const cur = currentIndex % 12; // 0〜11
    return currentIndex + ((month - 1 - cur + 12) % 12);
}
/** 1〜12の月同士の、ぐるっと回った距離（0〜6）。 */
function monthDistance(a, b) {
    const d = Math.abs(a - b) % 12;
    return Math.min(d, 12 - d);
}

/**
 * (2) インプット:
 *   holdingsRows   — holdings.csv（owner, account, code, shares）
 *   historyRows    — dividend_history.csv（owner, code, name, date, amount＝税引後の受取額）
 *   dividendPickMap— Map<code, { amount, year, label }>（TOPと同じ採用ルールの年間1株配当。年度の窓で絞ったもの）
 *   calendarMap    — Map<code, { fy_end_month, interim_ratio }>（div_calendar.csv）
 *   masterMap      — Map<code, { name, asset_type }>（master.csv）
 *   options        — { currentYm: 'YYYY-MM', owner: 'all'|所有者名, taxRate: 0.20315, taxFreeAccounts: ['NISA'],
 *                      historyMonths: 24（入金月を見る過去の月数）, thinRatio: 0.5（平均のこの割合に満たない月に印）,
 *                      excludedAssetTypes: ['投資信託'] }
 * (3) メイン:
 *   実績：今月を含む過去12か月の受取額を、所有者で絞って月ごとに足す
 *   予定：保有の行ごとに 株数×年間1株配当（税引前）→ 口座が非課税でなければ税を引く。入金月は
 *     ①その銘柄の過去historyMonthsか月の実績の月（所有者を問わない）。2か月で中間配当の割合があれば、
 *       決算月＋9か月に近いほうを中間として割合で分け、それ以外は過去の受取額の比で分ける
 *     ②実績が無ければ決算月＋3か月（期末）・＋9か月（中間。割合が0より大きいときだけ）
 *     ③どちらも無ければ「予定なし」。年間1株配当が無い銘柄は、所有者Tなど実績のある所有者の過去12か月の受取額÷今の株数で
 *       1株あたりを見積もる（ETFなど）。それも無ければ「予定なし」
 *   投資信託（master.csvのasset_typeがexcludedAssetTypes）と、master.csvに無い銘柄は外す
 * (4) アウトプット: { months: [{ ym, actual, plan, actualItems, planItems, thin, isPast, isFuture }],
 *   planNet, planGross, actualTotal, unplanned: [{ code, name, owner, reason }], excluded: [{ code, name, owner }],
 *   ownersWithoutHistory: [所有者] }
 */
export function buildDividendCalendar(holdingsRows, historyRows, dividendPickMap, calendarMap, masterMap, options) {
    const {
        currentYm, owner = 'all', taxRate = 0.20315, taxFreeAccounts = ['NISA'], historyMonths = 24, thinRatio = 0.5,
        excludedAssetTypes = ['投資信託'],
    } = options;
    const cur = ymToIndex(currentYm);
    const matchOwner = r => owner === 'all' || r.owner === owner;
    const validHistory = (historyRows || []).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(Number(r.amount)));

    // 月の枠：実績は cur-11〜cur、予定は cur〜cur+11
    const monthMap = new Map();
    for (let i = cur - 11; i <= cur + 11; i++) {
        monthMap.set(i, {
            ym: indexToYm(i), actual: i <= cur ? 0 : null, plan: i >= cur ? 0 : null,
            actualItems: new Map(), planItems: new Map(), thin: false, isPast: i < cur, isFuture: i > cur,
        });
    }

    // ===== 実績 =====
    let actualTotal = 0;
    validHistory.filter(matchOwner).forEach(r => {
        const i = ymToIndex(r.date.slice(0, 7));
        if (i < cur - 11 || i > cur) return;
        const amount = Number(r.amount);
        const m = monthMap.get(i);
        m.actual += amount;
        actualTotal += amount;
        const item = m.actualItems.get(r.code) || { code: r.code, name: masterMap.get(r.code)?.name || r.name || r.code, amount: 0 };
        item.amount += amount;
        m.actualItems.set(r.code, item);
    });

    // ===== 入金月の型（銘柄ごと。所有者を問わず過去historyMonthsか月の実績から） =====
    const patternMap = new Map(); // code -> Map<月(1〜12), 受取額>
    validHistory.forEach(r => {
        const i = ymToIndex(r.date.slice(0, 7));
        if (i < cur - historyMonths || i > cur - 1) return;
        const month = Number(r.date.slice(5, 7));
        if (!patternMap.has(r.code)) patternMap.set(r.code, new Map());
        const p = patternMap.get(r.code);
        p.set(month, (p.get(month) || 0) + Math.max(Number(r.amount), 0));
    });

    // 年間1株配当の無い銘柄用：所有者ごとの過去12か月の受取額と今の株数から、1株あたりの手取りを見積もる
    const recentByOwnerCode = new Map();
    validHistory.forEach(r => {
        const i = ymToIndex(r.date.slice(0, 7));
        if (i < cur - 12 || i > cur - 1) return;
        const key = `${r.owner}|${r.code}`;
        recentByOwnerCode.set(key, (recentByOwnerCode.get(key) || 0) + Number(r.amount));
    });
    const sharesByOwnerCode = new Map();
    (holdingsRows || []).forEach(r => {
        const key = `${r.owner}|${r.code}`;
        sharesByOwnerCode.set(key, (sharesByOwnerCode.get(key) || 0) + (Number(r.shares) || 0));
    });
    const estimateNetPerShare = code => {
        // 実績のある所有者の受取額÷その所有者の今の株数（いちばん株数の多い所有者を使う）
        let best = null;
        recentByOwnerCode.forEach((amount, key) => {
            const [o, c] = key.split('|');
            if (c !== code || amount <= 0) return;
            const shares = sharesByOwnerCode.get(key) || 0;
            if (shares > 0 && (!best || shares > best.shares)) best = { shares, perShare: amount / shares };
        });
        return best ? best.perShare : null;
    };

    /** 銘柄の入金月と割合 [{ month, share }] と、決め方。決められなければnull。 */
    const scheduleOf = code => {
        const cal = calendarMap.get(code);
        const fyMonth = cal ? Number(cal.fy_end_month) : null;
        const ratio = cal && cal.interim_ratio !== '' && cal.interim_ratio != null ? Number(cal.interim_ratio) : null;
        const pattern = patternMap.get(code);
        if (pattern && pattern.size) {
            const months = [...pattern.keys()];
            if (months.length === 2 && fyMonth && ratio > 0 && ratio < 1) {
                const interimTarget = ((fyMonth + 9 - 1) % 12) + 1;
                const [a, b] = months;
                const interimMonth = monthDistance(a, interimTarget) <= monthDistance(b, interimTarget) ? a : b;
                const finalMonth = interimMonth === a ? b : a;
                return { basis: '実績の月', parts: [{ month: interimMonth, share: ratio }, { month: finalMonth, share: 1 - ratio }] };
            }
            const sum = [...pattern.values()].reduce((s, v) => s + v, 0);
            return {
                basis: '実績の月',
                parts: months.map(month => ({ month, share: sum > 0 ? pattern.get(month) / sum : 1 / months.length })),
            };
        }
        if (fyMonth) {
            const finalMonth = ((fyMonth + 3 - 1) % 12) + 1;
            const interimMonth = ((fyMonth + 9 - 1) % 12) + 1;
            const r = ratio > 0 && ratio < 1 ? ratio : 0;
            return {
                basis: '決算月から',
                parts: r > 0 ? [{ month: interimMonth, share: r }, { month: finalMonth, share: 1 - r }] : [{ month: finalMonth, share: 1 }],
            };
        }
        return null;
    };

    // ===== 予定 =====
    let planNet = 0;
    let planGross = 0;
    const unplanned = [];
    const excluded = [];
    (holdingsRows || []).filter(matchOwner).forEach(r => {
        const shares = Number(r.shares);
        if (!(shares > 0)) return;
        const master = masterMap.get(r.code);
        if (!master || excludedAssetTypes.includes(master.asset_type)) {
            excluded.push({ code: r.code, name: master?.name || r.code, owner: r.owner });
            return;
        }
        const name = master.name || r.code;
        const taxFree = taxFreeAccounts.includes(r.account);
        const pick = dividendPickMap.get(r.code);
        let gross;
        let net;
        let estimated = false;
        if (pick && pick.amount > 0) {
            gross = shares * pick.amount;
            net = taxFree ? gross : gross * (1 - taxRate);
        } else {
            const perShare = estimateNetPerShare(r.code);
            if (perShare == null) {
                unplanned.push({ code: r.code, name, owner: r.owner, reason: pick ? '年間配当が0' : '年間1株配当が無い' });
                return;
            }
            net = shares * perShare; // 実績の手取りからの見積もり（税は実績のまま）
            gross = net;
            estimated = true;
        }
        const schedule = scheduleOf(r.code);
        if (!schedule) {
            unplanned.push({ code: r.code, name, owner: r.owner, reason: '入金月が分からない（実績も決算月も無い）' });
            return;
        }
        planNet += net;
        planGross += gross;
        schedule.parts.forEach(({ month, share }) => {
            const m = monthMap.get(nextOccurrence(month, cur));
            m.plan += net * share;
            const key = r.code;
            const item = m.planItems.get(key) || {
                code: r.code, name, amount: 0, gross: 0, basis: estimated ? `${schedule.basis}・金額は実績から` : schedule.basis,
            };
            item.amount += net * share;
            item.gross += gross * share;
            m.planItems.set(key, item);
        });
    });

    // ===== 薄い月の印（予定の12か月の平均の thinRatio に満たない月） =====
    const planMonths = [...monthMap.values()].filter(m => m.plan != null);
    const avg = planMonths.reduce((s, m) => s + m.plan, 0) / (planMonths.length || 1);
    planMonths.forEach(m => { m.thin = avg > 0 && m.plan < avg * thinRatio; });

    // 実績の記録が1件も無い所有者（保有はある）
    const ownersWithHistory = new Set(validHistory.map(r => r.owner));
    const ownersWithoutHistory = [...new Set((holdingsRows || []).filter(matchOwner).map(r => r.owner))]
        .filter(o => o && !ownersWithHistory.has(o)).sort();

    const sortItems = map => [...map.values()].sort((a, b) => b.amount - a.amount);
    const months = [...monthMap.values()].map(m => ({
        ...m, actualItems: sortItems(m.actualItems), planItems: sortItems(m.planItems),
    }));
    return { months, planNet, planGross, actualTotal, planAverage: avg, unplanned, excluded, ownersWithoutHistory };
}
