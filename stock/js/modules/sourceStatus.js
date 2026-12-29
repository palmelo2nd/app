// [ST-SOURCES] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/sources.md）
// 情報源：stockの各データを、どこから・どんな頻度で取っているかと、最後に取れた日時を1つの表にする
// （データタブ「その他：情報源」。2026-12-29、brain #-683。下書きはoffice/works/261206_stockの改善案.mdの「取り元と頻度の整理」）

// ===== 1. インポート =====
// なし（Web標準APIのみ）

/** 'YYYY-MM-DD…' 2つの日数の差（b − a）。どちらかが無ければnull。 */
function daysBetween(a, b) {
    if (!a || !b) return null;
    const ms = Date.parse(`${b.slice(0, 10)}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`);
    return Number.isFinite(ms) ? Math.round(ms / 86400000) : null;
}

/** 列の値のいちばん新しいもの（文字列の比較。日付・日時の列に使う）。 */
function maxOf(rows, col) {
    return (rows || []).reduce((max, r) => ((r[col] || '') > max ? r[col] : max), '');
}

/** '2026-12-29T09:30:04+09:00' / '2026-12-29 09:30:04' → '2026-12-29 09:30'。日付だけならそのまま。 */
function shortTime(text) {
    if (!text) return '';
    return text.length > 10 ? text.slice(0, 16).replace('T', ' ') : text;
}

/** 時差の付いていないUTCの日時（freshness_report.jsonのchecked_atなど）→ 日本時間の 'YYYY-MM-DD HH:MM'。 */
function utcToJst(text) {
    if (!text) return '';
    const ms = Date.parse(`${text}Z`);
    if (!Number.isFinite(ms)) return shortTime(text);
    return new Date(ms + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
}

/** 'YYYY-MM' から n か月前の 'YYYY-MM'。 */
function monthsBefore(today, n) {
    const y = Number(today.slice(0, 4));
    const m = Number(today.slice(5, 7)) - n;
    const d = new Date(Date.UTC(y, m - 1, 1));
    return d.toISOString().slice(0, 7);
}

/**
 * 情報源の表の行を作る。
 * ===== 2. インプット =====
 * @param {object} src 読めたファイルの中身（読めなかったものはnull）
 *   bulk（bulk_update_status.json）・edinet（edinet_status.json）・freshness（freshness_report.json）・validation（validation_report.json）
 *   ・forecasts（div_forecasts.csvの行）・delistingSchedule（delisting_schedule.csvの行）・yutai（yutai.csvの行）
 *   ・yutaiNews（yutai_news.csvの行）・nikkei（nikkei225.csvの行）・holdings・gains・dividendHistory（app_dataの個人の行）
 * @param {string} today 'YYYY-MM-DD'（日本時間の今日）
 * @returns {Array<{group:string,item:string,source:string,frequency:string,last:string,detail:string,state:'ok'|'old'|'error'|'none'}>}
 *   state：ok＝予定どおり／old＝頻度から見て古い／error＝最後の回が失敗／none＝記録が無い
 */
export function buildSourceRows(src, today) {
    // ===== 3. メイン機能 =====
    const rows = [];
    // 古さの判定：last（日付か日時）が今日から limitDays を超えたら old
    const judge = (last, limitDays) => {
        if (!last) return 'none';
        const age = daysBetween(last, today);
        return limitDays != null && age != null && age > limitDays ? 'old' : 'ok';
    };
    const add = (row) => rows.push({ detail: '', ...row });

    // --- 市場のデータ（手元のPCの定期処理 StockLocal が取る） ---
    const bulk = src.bulk;
    add({
        group: '市場', item: '株価（終値）', source: 'SoftHompo（日別・月別の株価のファイル）',
        frequency: '平日の毎朝9時半ごろ（PCが切れていたら次の起動時）',
        last: bulk ? shortTime(bulk.last_success_at) : '',
        detail: bulk ? `${bulk.covered_date || '－'}の終値まで${bulk.last_error ? `／最後の失敗：${bulk.last_error}` : ''}` : '',
        // 年末年始・連休でも5日を超えて止まることはまれ（TOPの要対応と同じ5日）
        state: !bulk ? 'none' : bulk.last_error ? 'error' : judge(bulk.covered_date, 5),
    });

    const nikkeiLast = maxOf(src.nikkei, 'date');
    const nikkeiBehind = nikkeiLast && bulk?.covered_date && nikkeiLast < bulk.covered_date;
    add({
        group: '市場', item: '日経平均（前日終値）', source: 'SBI証券の日経平均のページ（ログインなし）',
        frequency: '毎朝1回（株価のあと）',
        last: nikkeiLast,
        detail: nikkeiLast ? `${nikkeiLast}の終値まで${nikkeiBehind ? '（株価より古い）' : ''}` : '',
        state: !nikkeiLast ? 'none' : nikkeiBehind ? 'old' : judge(nikkeiLast, 5),
    });

    const fr = src.freshness;
    const va = src.validation;
    add({
        group: '市場', item: '株価の新しさ・品質のチェック', source: '取った株価から計算（手元のPC）',
        frequency: '株価を取るたび',
        last: fr ? utcToJst(fr.checked_at) : '', // scripts/check_freshness.pyはUTCで書く
        detail: [fr ? `止まった銘柄${fr.stale_count ?? 0}件` : '', va ? `品質の問題${va.issue_count ?? 0}件` : ''].filter(Boolean).join('・'),
        state: fr ? judge(utcToJst(fr.checked_at), 5) : 'none',
    });

    const pending = bulk?.pending_splits?.length || 0;
    const splitMonth = bulk?.split_checked_month || '';
    add({
        group: '市場', item: '株式分割', source: '株価の動きから推し量り、翌月に分割の一覧で確かめる',
        frequency: '毎日＋月1回',
        last: splitMonth ? `${splitMonth}分まで確かめ済み` : '',
        detail: bulk ? `比率が決まらない分割${pending}件` : '',
        // 確かめは翌月に行うので、2か月前の分まで済んでいれば予定どおり
        state: !splitMonth ? 'none' : pending ? 'error' : splitMonth < monthsBefore(today, 2) ? 'old' : 'ok',
    });

    const ed = src.edinet;
    add({
        group: '市場', item: '配当の実績・業績', source: 'EDINET（金融庁。有価証券報告書）',
        frequency: '毎日（新しい報告書だけ）',
        last: ed ? shortTime(ed.finished_at) : '',
        detail: ed ? `書類一覧は${ed.list_checked_until || '－'}まで${ed.last_error ? `／最後の失敗：${ed.last_error}` : ''}` : '',
        state: !ed ? 'none' : ed.last_error ? 'error' : judge(ed.finished_at, 3),
    });

    const fcLast = maxOf(src.forecasts, 'checked_at');
    const fcError = (src.forecasts || []).filter(r => r.status === 'error').length;
    add({
        group: '市場', item: '配当予想', source: '会社のIRページの決算短信',
        frequency: '毎日見直し（決算の時期に会社のページを見に行く）',
        last: shortTime(fcLast),
        detail: src.forecasts ? `${src.forecasts.length}社${fcError ? `／失敗${fcError}社` : ''}` : '',
        state: judge(fcLast, 3),
    });

    const listLast = maxOf(src.delistingSchedule, 'fetched_at');
    add({
        group: '市場', item: '銘柄の一覧・上場廃止', source: '東証の上場廃止一覧とEDINETの会社一覧',
        frequency: '月1回（3日以後の最初の回）',
        last: shortTime(listLast),
        state: judge(listLast, 40),
    });

    const yutaiLast = maxOf(src.yutai, 'fetched_at');
    add({
        group: '市場', item: '株主優待の一覧', source: 'かぶらいふ（優待情報サイト）',
        frequency: '月1回（5日以後の最初の回）',
        last: shortTime(yutaiLast),
        detail: src.yutai ? `${src.yutai.length}社` : '',
        state: judge(yutaiLast, 40),
    });

    const newsLast = maxOf(src.yutaiNews, 'first_seen');
    add({
        group: '市場', item: '優待の新設・変更・記念・廃止', source: 'かぶらいふのトップの更新履歴と一覧4ページ',
        frequency: '毎日',
        last: newsLast,
        // 新しい知らせがあった日だけ書かれるので、古さは判定しない
        detail: newsLast ? '最後に新しい知らせを見つけた日' : '',
        state: newsLast ? 'ok' : 'none',
    });

    // --- ご本人の記録（証券会社のCSVを手で登録） ---
    const holdLast = maxOf(src.holdings, 'updated_at');
    add({
        group: '記録', item: '保有銘柄', source: '証券会社のCSV（SBI・楽天）と手入力',
        frequency: 'ご本人が登録したとき',
        last: holdLast.slice(0, 10), detail: holdLast ? '最後に更新した行の日付' : '',
        state: holdLast ? 'ok' : 'none',
    });
    const gainsLast = maxOf(src.gains, 'date');
    add({
        group: '記録', item: '売買履歴（実現損益）', source: '証券会社のCSV（SBI・楽天）と手入力',
        frequency: 'ご本人が登録したとき',
        last: gainsLast, detail: gainsLast ? '最後の約定日' : '',
        state: gainsLast ? 'ok' : 'none',
    });
    const divLast = maxOf(src.dividendHistory, 'date');
    add({
        group: '記録', item: '配当の受け取り', source: '証券会社のCSV（SBI・楽天）と手入力',
        frequency: 'ご本人が登録したとき',
        last: divLast, detail: divLast ? '最後の受取日' : '',
        state: divLast ? 'ok' : 'none',
    });

    // ===== 4. アウトプット =====
    return rows;
}

/** 状態の表示名。 */
export const SOURCE_STATE_LABEL = { ok: '予定どおり', old: '古い', error: '失敗あり', none: '記録なし' };
