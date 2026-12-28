// [ST-TOP] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
// (1) インポート
import { pickYutaiNews, YUTAI_NEWS_KIND_LABEL } from './yutai.js?v=64';

const DAY_MS = 24 * 60 * 60 * 1000;
// [ST-FORECAST] stock/div_forecasts.csvのstatusの呼び方
export const FORECAST_STATUS_LABEL = {
    ok: '決算短信から取得', manual: '手入力の会社', manual_needed: '決算短信を読めない',
    unregistered: '決算短信の一覧が未登録', error: '取得に失敗',
};

/** 'YYYY-MM-DD…'からtodayまでの日数。日付として読めなければnull。 */
function daysSince(dateText, today) {
    const from = Date.parse(String(dateText || '').slice(0, 10));
    return Number.isFinite(from) ? Math.floor((Date.parse(today) - from) / DAY_MS) : null;
}

/**
 * TOPの「要対応」に出す項目を作る（保有銘柄に関わるものだけ）。
 *
 * (2) インプット:
 *   data — {
 *     holdingsRows, latestPriceRows, dividendRows, scoresRows, // 各CSVのparseCsv結果
 *     masterMap,        // Map<code, master.csvの行>
 *     dividendCodes,    // Set<code>（年間配当の計算に使える配当がある銘柄）
 *     today,            // 'YYYY-MM-DD'（JST）
 *     priceStatus,      // stock/bulk_update_status.jsonの中身（無ければnull）
 *     edinetStatus,     // stock/edinet_status.jsonの中身（EDINETの業績・配当の取得。無ければnull）
 *     freshnessReport,  // stock/freshness_report.json（鮮度チェックの結果。無ければnull）
 *     validationReport, // stock/validation_report.json（品質チェックの結果。無ければnull）
 *     delistingSchedule,   // stock/delisting_schedule.csvのparseCsv結果（東証の上場廃止一覧。予定を含む）
 *     delistingCandidates, // stock/delisting_candidates.csvのparseCsv結果（どちらの一覧でも確かめられない銘柄）
 *     forecastRows,     // stock/div_forecasts.csvのparseCsv結果（決算短信の配当予想。[ST-FORECAST]。無ければ[]）
 *     yutaiNewsRows,    // stock/yutai_news.csvのparseCsv結果（優待の新設・変更・記念・廃止。[ST-YUTAI]。無ければ[]）
 *     yutaiWatch,       // Map<code, 理由>（保有・優待/高配当ラベルの銘柄。yutai.jsのbuildYutaiWatch）
 *   }
 *   limits — { priceDays, holdingsDays, dividendDays, checkDays, yutaiNewsDays }（この日数を超えたら出す）
 * (3) メイン: 保有銘柄の上場廃止（予定を含む）・株価の停止・株式分割の可能性・保有銘柄の更新漏れ・配当の欠けと古さ・名称未登録・スコア未計算を判定する。
 *     あわせて、保存データの健全性（データタブ「株価」の鮮度・品質チェックの結果）を、保有銘柄によらず出す
 * (4) アウトプット: Array<{ key, title, codes, detail, mode }>（codesは該当銘柄、modeは移動先のデータタブのモード）
 */
export function buildAttentionItems(data, limits) {
    const { holdingsRows, latestPriceRows, dividendRows, scoresRows, masterMap, dividendCodes, today, priceStatus, edinetStatus } = data;
    const items = [];
    const add = (key, title, mode, codes = [], detail = '') => items.push({ key, title, mode, codes, detail });
    const heldCodes = [...new Set((holdingsRows || []).map(r => r.code).filter(Boolean))];
    // [ST-YUTAI] 保有・優待/高配当ラベルの銘柄に、優待の新設・変更・記念・廃止の発表があった（2026-12-28、brain #-688）
    const yutaiNews = pickYutaiNews(data.yutaiNewsRows || [], { today, days: limits.yutaiNewsDays ?? 30, watch: data.yutaiWatch || new Map() });
    if (yutaiNews.length) {
        add('yutai-news', '優待の変更あり', 'yutai', [...new Set(yutaiNews.map(r => r.code))],
            yutaiNews.map(r => `${r.code} ${YUTAI_NEWS_KIND_LABEL[r.kind] || r.kind}（${(r.announced || '').slice(5).replace('-', '/')}発表）`).join('、'));
    }

    if (heldCodes.length === 0) return [...items, ...buildHealthItems(data, limits)];

    // 上場廃止（東証の上場廃止一覧。予定を含む）
    const delisting = (data.delistingSchedule || []).filter(r => heldCodes.includes(r.code));
    if (delisting.length) {
        add('delisting', '上場廃止の予定があります', 'holdings', delisting.map(r => r.code),
            delisting.map(r => `${r.code}は${r.delist_date}${r.delist_date <= today ? 'に廃止' : 'に廃止予定'}（${r.reason}）`).join('、'));
    }

    // 株価の更新が止まっていないか（全銘柄の中で一番新しい日付で見る）
    const newestPrice = (latestPriceRows || []).reduce((max, r) => (r.date > max ? r.date : max), '');
    const priceAge = daysSince(newestPrice, today);
    if (priceAge === null) add('price', '株価データがありません', 'price');
    else if (priceAge > limits.priceDays) add('price', `株価の更新が${priceAge}日止まっています`, 'price', [], `最新は${newestPrice}`);

    // 株価の取得の失敗と知らせ（前の値のまま使い続けている）
    if (priceStatus?.last_error) add('price-error', '株価を取得できませんでした', 'price', [], priceStatus.last_error);
    const notes = priceStatus?.notes || [];
    if (notes.length) add('price-note', '株価データの確認が必要です', 'price', [], notes.map(n => n.text).join('、'));
    const pending = new Set(priceStatus?.pending_splits || []);
    const pendingHeld = heldCodes.filter(c => pending.has(c));
    // EDINETの業績・配当の取得の失敗と、保有銘柄の知らせ（取れない・読めない書類は前の値のまま）
    if (edinetStatus?.last_error) add('edinet-error', 'EDINETから業績・配当を取得できませんでした', 'dividend', [], edinetStatus.last_error);
    // 決算期の変更による短い期（irregular）は処理済みの知らせなので出さない（2026-12-25、brain #-635）
    const edinetHeld = (edinetStatus?.notices || []).filter(n => heldCodes.includes(n.code) && n.kind !== 'irregular');
    if (edinetHeld.length) {
        add('edinet-note', 'EDINETの業績・配当に確認が必要な銘柄があります', 'dividend', [...new Set(edinetHeld.map(n => n.code))],
            edinetHeld.map(n => `${n.code}：${n.message}`).join('、'));
    }
    if (pendingHeld.length) add('split-pending', '株式分割の比率が未確定です', 'price', pendingHeld, '分割前の株価は、翌月下旬に出る分割データで直します');

    // 保有銘柄を最後に更新した後に株価が急変 → 株式分割などで株数・取得単価が古い可能性
    const jumpMap = new Map((latestPriceRows || []).filter(r => r.jump_date).map(r => [r.code, r.jump_date]));
    const splitCodes = new Set();
    holdingsRows.forEach(r => {
        const jump = jumpMap.get(r.code);
        if (jump && r.updated_at && r.updated_at.slice(0, 10) < jump) splitCodes.add(r.code);
    });
    if (splitCodes.size) add('split', '株式分割の可能性（株数・取得単価の確認）', 'holdings', [...splitCodes]);

    // 所有者×証券会社ごとの最終更新
    const groups = new Map();
    holdingsRows.forEach(r => {
        const key = `${r.owner} ${r.broker}`;
        const date = (r.updated_at || '').slice(0, 10);
        if (!groups.has(key) || groups.get(key) < date) groups.set(key, date);
    });
    const oldGroups = [...groups].filter(([, date]) => { const d = daysSince(date, today); return d === null || d > limits.holdingsDays; });
    if (oldGroups.length) {
        add('holdings', `保有銘柄の更新が${limits.holdingsDays}日以上ありません`, 'holdings', [],
            oldGroups.map(([key, date]) => `${key}（${date || '更新日なし'}）`).join('、'));
    }

    // 1株配当：計算に使えるものが無い／取得が古い
    const fetchedAt = new Map();
    const touch = (code, at) => { if (at && (!fetchedAt.has(code) || fetchedAt.get(code) < at)) fetchedAt.set(code, at); };
    (dividendRows || []).forEach(r => touch(r.code, r.updated_at));
    // [ST-FORECAST] 決算短信から予想が取れている銘柄は、最後に決算短信の一覧を確かめた日を取得日とみなす（新しい決算短信が無い間も古くならない）
    const forecastRows = data.forecastRows || [];
    forecastRows.filter(r => r.status === 'ok').forEach(r => touch(r.code, r.checked_at));
    const noDividend = heldCodes.filter(c => !dividendCodes.has(c));
    if (noDividend.length) add('dividend-none', '1株配当がありません', 'dividend', noDividend, '年間配当は0円で計算しています。無配なら今年の分を0円で登録すると消えます');
    // [ST-FORECAST] 配当予想を自動で取らない会社（手入力と決めた・読めない・未登録・通信の失敗）。手入力した予想が新しければ出さない
    // 判定は予想の行（is_forecast=True）の更新日だけで見る（EDINETが実績の行を書き直しても隠れないように）
    const forecastAt = new Map();
    // 台本が前に書いた予想（div_forecasts.csvのupdated_atと同じ日時）は手入力に数えない（取れなくなった会社がすぐ出るように）
    const scriptAt = new Map(forecastRows.filter(r => r.updated_at).map(r => [r.code, r.updated_at]));
    (dividendRows || []).filter(r => r.is_forecast === 'True' && scriptAt.get(r.code) !== r.updated_at).forEach(r => {
        if (!forecastAt.has(r.code) || forecastAt.get(r.code) < r.updated_at) forecastAt.set(r.code, r.updated_at);
    });
    const needInput = forecastRows.filter(r => {
        if (!heldCodes.includes(r.code) || r.status === 'ok') return false;
        const d = daysSince(forecastAt.get(r.code), today);   // 予想の行が無ければnull（出す）
        return !(d !== null && d <= limits.dividendDays);
    });
    const needInputCodes = new Set(needInput.map(r => r.code));
    // 手入力のお願いに出す銘柄は、「古い」には重ねて出さない
    const oldDividend = heldCodes.filter(c => dividendCodes.has(c) && !needInputCodes.has(c) && daysSince(fetchedAt.get(c), today) > limits.dividendDays);
    if (oldDividend.length) add('dividend-old', `1株配当が${limits.dividendDays}日以上前のものです`, 'dividend', oldDividend);
    if (needInput.length) {
        add('forecast-manual', '配当予想の手入力をお願いします', 'dividend', needInput.map(r => r.code),
            needInput.map(r => `${r.code}：${FORECAST_STATUS_LABEL[r.status] || r.status}${r.message ? `（${r.message}）` : ''}`).join('、'));
    }

    const noName = heldCodes.filter(c => !masterMap.get(c)?.name);
    if (noName.length) add('name', '名称が未登録です', 'assetinfo', noName);

    // スコア：株価が無い銘柄（投資信託など）はDEFを、国内株式以外は業績スコアを計算できないので数えない
    const pricedCodes = new Set((latestPriceRows || []).map(r => r.code));
    const scoreMap = new Map((scoresRows || []).map(r => [r.code, r]));
    const noDef = heldCodes.filter(c => pricedCodes.has(c) && !scoreMap.get(c)?.defensive_score);
    if (noDef.length) add('def', 'ディフェンシブ度が未計算です', 'def', noDef);
    const noFin = heldCodes.filter(c => masterMap.get(c)?.asset_type === '内国株式' && !scoreMap.get(c)?.fin_score);
    if (noFin.length) add('fin', '業績スコアが未計算です', 'fin', noFin);

    return [...items, ...buildHealthItems(data, limits)];
}

/**
 * 保存データの健全性（データタブ「株価」の「現在の状態」と同じ数字）を、要対応の項目にする。
 * チェックは「チェック」ボタンで動かすため、結果が古いときはそれも出す。
 */
function buildHealthItems({ freshnessReport, validationReport, delistingCandidates, today }, limits) {
    const items = [];
    const add = (key, title, detail) => items.push({ key, title, mode: 'price', codes: [], detail });
    if (delistingCandidates?.length) {
        add('health-candidates', `上場廃止の候補：${delistingCandidates.length}件`,
            'EDINETの会社一覧にも東証の上場廃止一覧にも無い銘柄。確かめて、上場廃止なら除外に登録します');
    }
    if (!freshnessReport) {
        add('health-check', '保存データのチェックをまだしていません', 'データタブ「株価」の「チェック」で確かめます');
        return items;
    }
    const checkedDate = String(freshnessReport.checked_at || '').slice(0, 10);
    const checkAge = daysSince(checkedDate, today);
    if (checkAge === null || checkAge > limits.checkDays) {
        add('health-check', checkAge === null ? '保存データのチェック日が読めません' : `保存データのチェックが${checkAge}日前のままです`,
            'データタブ「株価」の「チェック」で取り直します');
    }
    const at = `${checkedDate}のチェック`;
    if (freshnessReport.stale_count > 0) {
        add('health-stale', `株価の日付問題：${freshnessReport.stale_count}件`,
            `最終日が${freshnessReport.stale_days}日より前で止まっている銘柄（${at}）。上場廃止なら除外に登録します`);
    }
    if (validationReport?.issue_count > 0) {
        const counts = new Map();
        (validationReport.issues || []).forEach(i => counts.set(i.type, (counts.get(i.type) || 0) + 1));
        const label = { missing_date: '日付の抜け', missing_close: '終値の欠け', duplicate_date: '日付の重複', unsorted: '並び順', empty: '空のファイル', file_not_found: 'ファイルなし' };
        add('health-quality', `株価の品質問題：${validationReport.issue_count}件`,
            `${[...counts].map(([t, n]) => `${label[t] || t}${n}件`).join('、')}（${at}）`);
    }
    return items;
}
