// [ST-TOP] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
// TOPの「直近の成績」：ポートフォリオスコアの直近の記録と、直近の実現損益（2026-12-20、brain #-614）
// (1) インポート — なし（Web標準APIのみ使用）

/**
 * スコア履歴（score_history.csv）から、TOPに出す直近の記録を1行選ぶ。TOPでは再計算しない（記録済みの値を出すだけ）。
 *
 * (2) インプット:
 *   historyRows — Array<{ condition_id, recorded_at, score_total, ... }>（score_history.csvの行）
 *   preferredConditionId — 優先する計算条件のid（一番使っている条件。無ければnull）
 * (3) メイン: 優先する条件の記録があればその中で、無ければ全体で、recorded_atが一番新しい行を選ぶ
 * (4) アウトプット: 行（無ければnull）
 */
export function pickLatestScoreRecord(historyRows, preferredConditionId) {
    const valid = (historyRows || []).filter(r => r.recorded_at && Number.isFinite(Number(r.score_total)) && r.score_total !== '');
    const latestOf = rows => rows.reduce((best, r) => (!best || r.recorded_at > best.recorded_at ? r : best), null);
    const preferred = preferredConditionId ? valid.filter(r => r.condition_id === preferredConditionId) : [];
    return latestOf(preferred.length ? preferred : valid);
}

/**
 * 日付文字列（YYYY-MM-DD）の月から、nか月前の月の1日〜末日を返す（2026-12-22、brain #-622：TOPの先月・今月）。
 *
 * (2) インプット: dateStr（YYYY-MM-DD）, months（0＝その月、1＝前の月）
 * (3) メイン: 年・月を引き、その月の1日と末日を作る
 * (4) アウトプット: { from, to, label }（labelは「YYYY年M月」）
 */
export function monthRange(dateStr, months) {
    const [y, m] = dateStr.split('-').map(Number);
    const total = y * 12 + (m - 1) - months;
    const year = Math.floor(total / 12);
    const month = total % 12 + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const pad = n => String(n).padStart(2, '0');
    return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(lastDay)}`, label: `${year}年${month}月` };
}

/**
 * 売買履歴（realized_gains.csv）の実現損益を、約定日の期間で合計する。
 * 売買履歴タブの「実現損益の推移」・「銘柄別 実現損益合計（相殺なし）」と同じく、相殺の調整行は除く。
 *
 * (2) インプット:
 *   rows — Array<{ date, broker, pnl, ... }>（realized_gains.csvの行）
 *   { from, to, adjustBroker } — 期間（YYYY-MM-DD、両端を含む。空なら無制限）と、除く調整行の証券会社名
 * (3) メイン: 期間内の取引のpnlを、利益（0以上）と損失（マイナス）に分けて合計する
 * (4) アウトプット: { net, plus, minus, count }
 */
export function sumRealizedGains(rows, { from = '', to = '', adjustBroker = '' } = {}) {
    const result = { net: 0, plus: 0, minus: 0, count: 0 };
    (rows || []).forEach(r => {
        if (adjustBroker && r.broker === adjustBroker) return;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) return;
        if (from && r.date < from) return;
        if (to && r.date > to) return;
        const pnl = Number(r.pnl);
        if (r.pnl === '' || !Number.isFinite(pnl)) return;
        if (pnl >= 0) result.plus += pnl; else result.minus += pnl;
        result.count += 1;
    });
    result.net = result.plus + result.minus;
    return result;
}
