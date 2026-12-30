// [ST-DATA] 機能の記号（資料はstock/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// 2026-09-09：ES modules（import文）はURLごとにブラウザキャッシュされるため、更新後もブラウザが古い
// モジュールを使い続けてしまうことがあった。全importに「?v=N」をクエリ文字列として付け、バージョンを
// 上げるたびに全モジュールが新しいURLとして再取得されるようにする（CLAUDE.md参照）。import文の
// ModuleSpecifierは仕様上「文字列リテラルのみ」（変数や式は不可）のため、下記の全import文・
// index.html・js/modules/brokerCsv.js（csv.jsを内部import）の「?v=N」は、値を変数化できず
// 文字列として個別に書く必要がある。JS/CSSを編集した際は、これらすべての「?v=N」を同じ新しい値に
// 一括で書き換えること（例：sed的な一括置換、または該当箇所をgrepしてから1件ずつ更新）。
// 現在のバージョン: 16
import { loadToken, saveToken, loadUserPw, saveUserPw } from './modules/storage.js?v=75';
import {
    fetchFile, fetchFileIfExists, commitFile, onOfflineFallback, isOfflineMode
} from './modules/github.js?v=75';
import { registerShellWorker } from './modules/shell.js?v=75';
import { parseCsv, stringifyCsv } from './modules/csv.js?v=75';
import { parseSbiHoldingsCsv, parseRakutenHoldingsCsv } from './modules/brokerCsv.js?v=75';
import {
    parseSbiDomesticRealizedGainsCsv, parseSbiForeignRealizedGainsCsv,
    parseSbiFundRealizedGainsCsv, parseRakutenRealizedGainsCsv, parseRakutenFundRealizedGainsCsv,
    parseSbiDividendCsv, parseRakutenDividendCsv, detectBrokerCsvKind,
} from './modules/brokerCsv.js?v=75';
import { summarizeHoldings } from './modules/holdingsSummary.js?v=75';
import { buildAttentionItems, FORECAST_STATUS_LABEL } from './modules/dashboardAttention.js?v=75';
import { pickLatestScoreRecord, monthRange, sumRealizedGains } from './modules/dashboardRecent.js?v=75';
import { selectNewPendingRows } from './modules/pendingMerge.js?v=75';
import { calcDefensiveScore, REFERENCE_LABELS, buildHistogramBins } from './modules/defensiveScore.js?v=75';
import { calcFinancialScore, FIN_ITEMS, FIN_TYPE_LABELS } from './modules/financialScore.js?v=75';
import {
    buildDividendPickMap, buildRealizedPnlMap, buildScoreTargetRows, calcPortfolioScore, rankCandidates,
    buildLabelCandidatePool, matchesAccountSelection, simulateToTargetDividend,
} from './modules/portfolioScore.js?v=75';
import { buildRadarPoints, buildRadarAxisPoints, pointsToSvgAttr, buildStackedBarGeometry, computeNiceAxisMax } from './modules/chartGeometry.js?v=75';
import {
    conditionRowFromParams, paramsFromConditionRow, pickMostUsedConditionRow, describeConditionAuto,
} from './modules/scoreConditions.js?v=75';
import { buildDividendCalendar } from './modules/dividendCalendar.js?v=75';
import { mergeYutai, filterYutai, buildYutaiWatch, pickYutaiNews, YUTAI_NEWS_KIND_LABEL } from './modules/yutai.js?v=75';
import { buildBreakevenRows, pickRecentCloses, buildBreakevenChartGeometry } from './modules/leverageEtf.js?v=75';
import { buildSourceRows, SOURCE_STATE_LABEL } from './modules/sourceStatus.js?v=75';
import { peerMetrics, pickPeers, peerMedianRow } from './modules/peerCompare.js?v=75';
import { YUTAI_HISTORY_HEADERS, YUTAI_VALUE_SOURCE_LABEL, parseFaceValue, latestRightsMonth, yutaiAnnualValue, buildYutaiValueMap, candidateYutaiYield, holdingYutaiYield, sumSharesByOwnerCode, sumDividendAndYutai } from './modules/yutaiValue.js?v=75';

// 2026-09-10追加：画面右上の「v-badge」表示。import.meta.urlはこのモジュール自身の完全URL（?v=N込み）を
// 返すため、キャッシュバスティングの値を別途手入力・同期する必要がない（?v=N更新時、ここは自動で追従する）。
const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

// [ST-OFFLINE] 圏外でも前回の内容で表示（2026-12-17、brain #-598）。アプリ本体はService Worker（sw.js）が、
// データは github.js が端末に残す。端末の版を使ったら、読み込んだ日時（一番古いもの）を画面の上に出す
registerShellWorker();
onOfflineFallback(({ oldestSavedAt }) => {
    const el = document.getElementById('offline-banner');
    if (!el) return;
    const pad = (n) => String(n).padStart(2, '0');
    const when = oldestSavedAt
        ? `${oldestSavedAt.getMonth() + 1}/${oldestSavedAt.getDate()} ${pad(oldestSavedAt.getHours())}:${pad(oldestSavedAt.getMinutes())}`
        : '前回';
    el.textContent = `圏外のため、${when} に読み込んだ内容です（保存はできません）`;
    el.hidden = false;
});

const OWNER              = 'palmelo2nd';
const CODE_REPO          = 'app';        // ワークフローファイルが置かれているコードリポジトリ
// 個人データ（保有銘柄・売買履歴・ラベル・スコア条件等）が置かれているデータリポジトリ。
// 読むデータリポジトリ。用途別INDEX（index_my／index_fam／index_save）が開いたときに保存した値（my＝app_data／save＝save_data／family＝family_data）。未設定ならapp_data（2026-11-02）
const DATA_REPO          = (() => { try { return localStorage.getItem('app_data_repo') || 'app_data'; } catch { return 'app_data'; } })();
const MARKET_REPO        = 'stock_data'; // 全用途で共有する共通データ（株価・銘柄マスタ・業績・配当・スコア等）。2026-11-02にapp_dataから分離
const CODE_REPO_BRANCH   = 'main';
const DATA_REPO_BRANCH   = 'main';
// 個人利用の複数ユーザー共有（2026-09-03導入）：2026-11-02、用途別データリポジトリ（my=app_data／save=save_data等）への
// 分離に伴い、管理者PWによる判定を廃止した。myで開いた場合のみ「管理者モード」（共通パス・全機能）、
// それ以外の用途では「一般ユーザーモード」（PW欄の文字列をフォルダ名とし、stock/users/{pw}/配下のみ読み書き）。
// 用途間のデータ分離はGitHubのトークン（用途ごとに対象リポジトリを限定）で担保する。
const MASTER_PATH   = 'stock/master.csv';
const MASTER_COLUMNS = [
    'id', 'code', 'name', 'market', 'segment', 'asset_type',
    'industry33_code', 'industry33_name', 'industry17_code', 'industry17_name',
    'scale_code', 'scale_name', 'status', 'source', 'as_of',
]; // scripts/build_stock_master.pyのOUTPUT_COLUMNSと揃える
const PRICES_DIR    = 'stock/prices';
const BENCHMARK_CODE = '1321'; // 日経平均の代わりに使う連動ETF（2026-12-11、brain #-458。それまではN225）
const BULK_STATUS_PATH = 'stock/bulk_update_status.json'; // 株価更新の記録（どの日まで取ったか・最後の失敗・知らせ）
const EDINET_STATUS_PATH = 'stock/edinet_status.json'; // EDINETの業績・配当の取得の記録（どの日まで見たか・最後の失敗・知らせ）。[ST-EDINET]
const VALIDATION_REPORT_PATH = 'stock/validation_report.json';
const FRESHNESS_REPORT_PATH  = 'stock/freshness_report.json';
const README_PATH   = 'stock/README.md'; // コードリポジトリ側（アプリ概要ドキュメント）
const HOLDINGS_HEADERS = ['id', 'owner', 'broker', 'account', 'code', 'shares', 'avg_cost', 'updated_at'];
const HOLDINGS_CODE_DISPLAY_MAX = 10; // 一覧表のコード列・銘柄名列の最大表示文字数（全角10文字相当。超過分は…で省略）
/** 保有銘柄の保存先パス。管理者モードはstock/holdings.csv、一般ユーザーモードはstock/users/{PW}/holdings.csv。 */
function holdingsPath() {
    return isAdminMode() ? 'stock/holdings.csv' : `stock/users/${getPwValue()}/holdings.csv`;
}
// 売買履歴（実現損益）。past/(chk済)_C05_(R3)譲渡益の記録.ipynbを移植。holdings.csvと異なり「積み上げるデータ」
// （縦持ちの取引ログ）のため、保存は全体洗い替えではなく追記型マージにする
const REALIZED_GAINS_HEADERS = ['id', 'owner', 'broker', 'asset_type', 'code', 'name', 'date', 'pnl'];
/** 売買履歴の保存先パス。holdingsPath()と同じ振り分け方針。 */
function realizedGainsPath() {
    return isAdminMode() ? 'stock/realized_gains.csv' : `stock/users/${getPwValue()}/realized_gains.csv`;
}
// 配当履歴（証券会社からの配当受取記録）。realized_gainsと同じ「積み上げるデータ」（縦持ちの受取ログ）で、
// 個人依存データのためholdingsPath()と同じ振り分け方針。既存のstock/dividends.csv（IRBANK由来の年別
// 1株配当予想、全ユーザー共有データ。「データ」タブの「配当」モード）とは別物（2026-10-08追加）。
const DIVIDEND_HISTORY_HEADERS = ['id', 'owner', 'broker', 'account', 'asset_type', 'code', 'name', 'date', 'amount', 'tax'];
/** 配当履歴の保存先パス。holdingsPath()と同じ振り分け方針。 */
function dividendHistoryPath() {
    return isAdminMode() ? 'stock/dividend_history.csv' : `stock/users/${getPwValue()}/dividend_history.csv`;
}
/** [ST-YUTAIREC] 優待の記録の保存先パス（届いた優待1回分＝1行。2026-12-29、brain #-698）。holdingsPath()と同じ振り分け方針。 */
function yutaiHistoryPath() {
    return isAdminMode() ? 'stock/yutai_history.csv' : `stock/users/${getPwValue()}/yutai_history.csv`;
}
// 業種集中スコアの下限側ペナルティ（未保有業種を含む）の対象から除外する業種区分（2026-09-30追加）。
// 日経ETF・米国ETF・金はmaster.csvのindustry33_name列を業種の代わりに流用しているだけの資産クラスで、
// 個別株の「業種」とは性質が異なり分散を求める対象ではないため除外する。
const INDUSTRY_LOWER_PENALTY_EXCLUDED_CATEGORIES = ['日経ETF', '米国ETF', '金'];
// 「更新最終日」「データ品質」の内訳を内国株式／その他（ETF等）に分ける分類ラベル（2026-08-18追加）。
// ETFは取引がない日が多く、内国株式と混在させると個別株側の問題が埋もれるため区別する。
const DOMESTIC_STOCK_CATEGORY = '内国株式';
const OTHER_ASSET_CATEGORY = 'その他（ETF等）';
const IRBANK_PATH = 'stock/irbank.csv';
const IRBANK_ASSET_TYPE = '内国株式'; // notebooks/C01_IRBANK企業ID取得.ipynbの対象絞り込みと揃えている（ETF・REIT等はIRBANKの個別企業ページを持たない）
// IRBANKに個別企業ページが無い等、手動確認のうえ「未取得（要再挑戦）」対象から除外する銘柄一覧（積み上げるデータ。
// delisted.csv/extra_targets.csvと同じ即時コミット方式）。2026-08-29追加
const IRBANK_EXCLUDED_PATH = 'stock/irbank_excluded.csv';
const IRBANK_EXCLUDED_HEADERS = ['code', 'note', 'updated_at'];
const DIV_FORECASTS_PATH = 'stock/div_forecasts.csv'; // [ST-FORECAST] 決算短信の配当予想の会社ごとの結果（tools/stock_local.pyが毎日。2026-12-16、brain #-580）
const YUTAI_PATH = 'stock/yutai.csv';               // [ST-YUTAI] 株主優待の一覧（scripts/fetch_yutai.pyがかぶらいふから月1回。2026-12-17、brain #-602）
const YUTAI_MANUAL_PATH = 'stock/yutai_manual.csv'; // [ST-YUTAI] 手で直した分（値の入った列だけ自動より優先）
const YUTAI_NEWS_PATH = 'stock/yutai_news.csv';     // [ST-YUTAI] 新設・変更・記念・廃止（scripts/fetch_yutai_news.pyが毎日。2026-12-28、brain #-688）
const YUTAI_NEWS_DAYS = 30;                          // [ST-YUTAI] 発表からこの日数のあいだ、TOPの要対応と優待の画面に出す
const DIV_CALENDAR_PATH = 'stock/div_calendar.csv'; // [ST-DIVCAL] 銘柄ごとの決算月・中間配当の割合（scripts/build_div_calendar.pyがEDINETから。2026-12-17、brain #-596）
const DIVIDENDS_PATH = 'stock/dividends.csv'; // 年別1株配当（縦持ち）。2026-12-14からscripts/fetch_edinet.pyがEDINETの値で更新（古い年はIRBANK由来）
// source＝書いた元（2026-12-17、brain #-594）：manual＝この画面の「1株配当の手動登録」／tanshin＝配当予想の台本（決算短信）／
// edinet＝EDINETの実績／irbank＝IRBANKの時代／web＝ウェブ調査（#-608）／visual＝ご本人の目視（#-609）。台本は、今の予想の年より前の仕組みの予想（tanshin・irbank・web・visual）を外し、manualは残す
const DIVIDEND_HEADERS = ['code', 'year', 'amount', 'is_forecast', 'updated_at', 'source'];
const LABELS_PATH = 'stock/labels.csv';
// L_*_atは各ラベルを付けた日時（2026-11-01追加。OFF→ONにした時点で記録し、ONのまま再保存しても変えない。OFFにすると空欄）。
// 追加前から付いていたラベルは付けた日時が分からないため空欄のまま
const LABEL_HEADERS = ['code', 'L_高配当', 'L_優待', 'L_米国ETF', 'updated_at', 'L_高配当_at', 'L_優待_at', 'L_米国ETF_at'];
// 高配当の点検記録（2026-11-01追加）。点検1回＝1行の追記型（上書きしない）。点検時点の業績スコア・利回り等も残し、後から判断を振り返れるようにする。
// item_*／check_*／memo_*は業績スコア9項目（FIN_ITEMS）ごとの点数・妥当／疑問・メモ
const LABEL_REVIEWS_PATH = 'stock/label_reviews.csv';
const LABEL_REVIEW_HEADERS = [
    'code', 'name', 'reviewed_at', 'label', 'decision', 'industry',
    'fin_score', 'fin_rank', 'fin_count', 'penalty', 'penalty_reasons',
    'yield_pct', 'dps', 'dps_year', 'close', 'price_date', 'sites_checked',
    ...FIN_ITEMS.flatMap(({ key }) => [`item_${key}`, `check_${key}`, `memo_${key}`]),
    'fundamental_memo', 'summary',
];
const NIKKEI_CLOSES_PATH = 'stock/nikkei225.csv'; // [ST-BREAKEVEN] 日経平均の終値（列: date, close。2026-12-29、brain #-690。取り元を確かめ中で、無い間は水準と図を出さない）
const LATEST_PRICES_PATH = 'stock/latest_prices.csv'; // 各銘柄の最新終値（scripts/build_latest_prices.pyが毎晩の株価更新後に作る。2026-11-01追加）
// master.csvに載らない資産（投資信託・海外ETF等、JPX非上場の保有銘柄）の名称・業種を手動登録する
// （積み上げるデータ。past/(chk済)_C06_1_(R4)銘柄情報の手動追記.ipynbのupdate_idmapを移植）
const SCORES_PATH = 'stock/scores.csv'; // 銘柄選定用のスコア一覧。データ更新タブ（DEF）の「登録」で更新（積み上げるデータ。master.csvの再生成では消えない）
// updated_atはdefensive_scoreの更新日時。fin_score（減点後の合計）・fin_ng（減点理由。列名はNGフラグだった名残）・fin_updated_atは業績モード（2026-10-31追加）の列。
// DEF・業績の「登録」はそれぞれ自分の列だけを書き換え、相手の列は既存行の値をそのまま残す
const SCORES_HEADERS = ['code', 'defensive_score', 'updated_at', 'fin_score', 'fin_ng', 'fin_updated_at'];
const FINANCIALS_RECENT_PATH = 'stock/financials_recent.csv'; // 業績指標のアプリ用軽量版（横持ち）。2026-12-14からscripts/fetch_edinet.pyが作り直す
// スコア履歴（推進系／防衛系の時系列比較・レーダーチャートの過去スナップショット用）。積み上げるデータ
// （記録のたびに追記するのみで洗い替えしない）。「スコア」タブの「スコアを記録」ボタンから【全体】ブロックの
// 結果のみを記録する（所有者別は組み合わせ爆発を避けるため対象外。2026-08-29追加）
/** スコア履歴の保存先パス。holdingsPath()と同じ振り分け方針。 */
function scoreHistoryPath() {
    return isAdminMode() ? 'stock/score_history.csv' : `stock/users/${getPwValue()}/score_history.csv`;
}
const SCORE_HISTORY_HEADERS = [
    'id', 'condition_id', 'recorded_at', 'note',
    'total_invest_adj', 'total_dividend', 'achievement_rate',
    'budget_growth', 'budget_risk',
    'score_yield', 'score_achievement', 'score_industry', 'score_stock', 'score_defensive',
    'score_growth_total', 'score_risk_total', 'score_total',
    // レーダーチャートの過去スナップショット比較用（配点予算に左右されない0〜1の達成比率。
    // achievement_rate自体が達成率の比率そのものなので、達成率列以外の4指標分をここに追加する）
    'yield_ratio', 'industry_ratio', 'stock_ratio', 'defensive_ratio',
];

/** 計算条件（スコアタブのパラメータ一式）の保存先パス。holdingsPath()と同じ振り分け方針。 */
function scoreConditionsPath() {
    return isAdminMode() ? 'stock/score_conditions.csv' : `stock/users/${getPwValue()}/score_conditions.csv`;
}
const SCORE_CONDITIONS_HEADERS = [
    'id', 'name', 'created_at', 'updated_at', 'use_count', 'last_used_at',
    'owners', 'brokers', 'accounts',
    'label_high_div', 'label_perk', 'label_us_etf', 'label_other',
    'yield_good', 'yield_bad', 'industry_cap', 'industry_lower', 'stock_cap', 'target_dividend',
    'excluded_industries', 'min_invest', 'top_n',
];
const DELISTED_PATH = 'stock/delisted.csv'; // 上場廃止銘柄一覧。東証の上場廃止一覧で廃止日を過ぎたものは自動で、それ以外は人が確認して登録する
const DELISTED_HEADERS = ['code', 'note', 'updated_at'];
const DELISTING_SCHEDULE_PATH = 'stock/delisting_schedule.csv';     // 東証の上場廃止一覧（コード・廃止日・理由。update_listings.pyが月1回作る）
const DELISTING_CANDIDATES_PATH = 'stock/delisting_candidates.csv'; // 上場廃止の候補（EDINETにも東証の廃止一覧にも無い銘柄。同上）
const EXTRA_TARGETS_PATH = 'stock/extra_targets.csv'; // master.csvには無いが継続更新したい追加対象（未反映の新規上場銘柄など）
const EXTRA_TARGETS_HEADERS = ['code', 'yf_ticker', 'note', 'updated_at'];

// ===== GitHub PAT入力欄 =====
// app（コードリポジトリ）・app_data（個人データ）・stock_data（共通データ）の各リポジトリに対して
// Actions・Contentsをread/writeできる単一のPersonal Access Tokenを使う。
// 以前はリポジトリごとにID/PW2つの欄に分けていたが（最小権限の原則を意図したもの）、
// 実運用では1つのトークンに両リポジトリの権限をまとめて付与する運用になったため統合した。
// 一度入力すればlocalStorageに保存され、次回以降は自動的に入力済みの状態になる。
const tokenInput = document.getElementById('token-input');

/** GitHub PATを返す。 */
export function getTokenValue() {
    return tokenInput ? tokenInput.value.trim() : '';
}

// ===== 個人用PW入力欄 =====
// myで開いた場合は全機能・共通パスの「管理者モード」、それ以外の用途ではPW欄の入力値を個人フォルダ名として使う
// 「一般ユーザーモード」（stock/users/{PW}/配下の自分専用データのみ）。
const pwInput = document.getElementById('pw-input');

/** 個人用PWを返す。 */
export function getPwValue() {
    return pwInput ? pwInput.value.trim() : '';
}

/** 管理者モードか判定する。2026-11-02〜、用途（データリポジトリ）だけで判定し、my（app_data）のときのみ管理者モード。 */
function isAdminMode() {
    return DATA_REPO === 'app_data';
}

window.addEventListener('DOMContentLoaded', () => {
    const saved = loadToken();
    if (saved && tokenInput) tokenInput.value = saved;
    const savedPw = loadUserPw();
    if (savedPw && pwInput) pwInput.value = savedPw;
    applyRoleUI();
    // TOPは初期表示タブ（クリック無しで見える）のため、他タブと違いページ読込時点でも自動集計する
    if (saved && isAdminMode()) loadDashboardSummary();
});

document.getElementById('token-save-btn')?.addEventListener('click', () => {
    saveToken(getTokenValue());
});

document.getElementById('pw-save-btn')?.addEventListener('click', () => {
    saveUserPw(getPwValue());
    applyRoleUI();
});

// PW欄の入力のたびに（保存前でも）タブ表示を切り替える。「保存」はlocalStorageへの永続化のみが目的で、
// 表示切り替え自体は入力値をその場で見て即座に反映する（トークン欄と同じ考え方）
pwInput?.addEventListener('input', applyRoleUI);

// ===== ページ切り替え（タブ） =====
// 2026-08-23：旧「保有・履歴」タブは「データ更新」タブ内のモード切り替え（保有銘柄／売買履歴／株価／企業ID／配当）
// に統合し、旧「銘柄提案」タブは「スコア」タブ内のモード切り替え（現状スコア／銘柄提案）に統合した
// （どちらも「データの入力・取得」「ポートフォリオの分析」という同じ性質の操作をまとめる目的）。
// 2026-08-24：旧「銘柄属性」タブ（ラベル／銘柄情報）、旧「SIM」タブ（DEF）も同じ理由で「データ更新」タブ内の
// モード切り替えに統合した。あわせて旧「ダッシュボード」タブは表示名を「TOP」に変更した（内部id・データ構造は
// dashboardのまま。表示名のみの変更）。

const STOCK_VIEWS = ['dashboard', 'dataupdate', 'score', 'info'];

function renderStockView(view) {
    STOCK_VIEWS.forEach(v => {
        document.getElementById(`tab-${v}`)?.classList.toggle('view-btn--active', v === view);
        const panel = document.getElementById(`view-${v}`);
        if (panel) panel.style.display = v === view ? '' : 'none';
    });
}

STOCK_VIEWS.forEach(v => {
    document.getElementById(`tab-${v}`)?.addEventListener('click', () => renderStockView(v));
});

// ===== データ更新：表示対象の切り替え（保有銘柄／売買履歴／株価／企業ID／配当／ラベル／銘柄情報／DEF／業績） =====
const DATAUPDATE_MODES = ['holdings', 'gains', 'dividend_history', 'yutai_history', 'price', 'irbank', 'dividend', 'labels', 'assetinfo', 'def', 'fin', 'yutai', 'sources'];

// よく使う3つ以外は「その他」にまとめる（2026-12-11、brain #-459。よく使う3つはapp_dataの更新回数で選んだ）
const DATAUPDATE_OTHER_MODES = ['price', 'irbank', 'dividend', 'assetinfo', 'def', 'fin', 'yutai', 'sources'];

/** 「その他」の中身を開け閉めする。 */
function toggleDataupdateOthers(open) {
    document.getElementById('dataupdate-others').style.display = open ? '' : 'none';
    document.getElementById('dataupdate-others-btn').setAttribute('aria-expanded', String(open));
}

document.getElementById('dataupdate-others-btn')?.addEventListener('click', event => {
    toggleDataupdateOthers(event.currentTarget.getAttribute('aria-expanded') !== 'true');
});

function renderDataupdateMode(mode) {
    // 選んだら「その他」は閉じ、選んでいるものの名前をボタンに出す
    const otherLabel = DATAUPDATE_OTHER_MODES.includes(mode) ? document.getElementById(`dataupdate-mode-${mode}`).textContent : '';
    const othersBtn = document.getElementById('dataupdate-others-btn');
    othersBtn.textContent = otherLabel ? `その他：${otherLabel}` : 'その他';
    othersBtn.classList.toggle('view-btn--active', Boolean(otherLabel));
    toggleDataupdateOthers(false);

    DATAUPDATE_MODES.forEach(m => {
        document.getElementById(`dataupdate-mode-${m}`)?.classList.toggle('view-btn--active', m === mode);
        const panel = document.getElementById(`dataupdate-${m}-panel`);
        if (panel) panel.style.display = m === mode ? '' : 'none';
    });
}

/** データ更新タブのモードに応じた自動読み込みを行う（トークン未入力時は何もしない）。DEF・業績は「計算」ボタン
 *  を押すまで何も取得しない試算専用モードのため、自動読み込みの対象にしない。 */
function autoLoadDataupdateMode(mode) {
    if (!getTokenValue()) return;
    if (mode === 'holdings' || mode === 'gains') { loadHoldings(); loadRealizedGains(); }
    else if (mode === 'dividend_history') loadDividendHistory();
    else if (mode === 'yutai_history') loadYutaiRecords();
    else if (mode === 'price')     { loadPriceFetchStatus(); loadFreshnessStatus(); }
    else if (mode === 'irbank')    loadIrbankStatus();
    else if (mode === 'dividend')  { loadDividendStatus(); loadForecastStatus(); }
    else if (mode === 'labels')    loadLabels();
    else if (mode === 'assetinfo') loadMasterFundList();
    else if (mode === 'yutai')     loadYutai();
    else if (mode === 'sources')   loadSources();
}

DATAUPDATE_MODES.forEach(mode => {
    document.getElementById(`dataupdate-mode-${mode}`)?.addEventListener('click', () => {
        renderDataupdateMode(mode);
        autoLoadDataupdateMode(mode);
    });
});

// データ更新タブを開いたとき、トークンが入力済みなら現在のモード（既定：保有銘柄）を自動読み込みする
document.getElementById('tab-dataupdate')?.addEventListener('click', () => {
    const activeMode = DATAUPDATE_MODES.find(m => document.getElementById(`dataupdate-mode-${m}`)?.classList.contains('view-btn--active')) || 'holdings';
    autoLoadDataupdateMode(activeMode);
});

// TOPタブを開いたとき、トークンが入力済みなら資産サマリーを自動集計する
document.getElementById('tab-dashboard')?.addEventListener('click', () => {
    if (getTokenValue()) loadDashboardSummary();
});

// ===== 一般ユーザーモードのUI制限 =====
// 一般ユーザーモード（PW欄が管理者PWと不一致）では、TOP／Infoタブと、データタブ内の保有銘柄・売買履歴
// 以外のモード（株価／企業ID／配当／ラベル／銘柄情報／DEF。市場データ側は個人に依存しないため一般
// ユーザーには編集させない）を非表示にし、保有銘柄・売買履歴の登録とスコア機能（現状スコア／銘柄提案／
// スコア履歴）のみ使えるようにする。GitHub側で強制されるアクセス制御ではなくUI表示のみの制限（[isAdminMode]参照）。
// 2026-09-08、売買履歴（stock/realized_gains.csv。realizedGainsPath()で元々個人依存パスに分離済み）を
// 一般ユーザーにも開放した。
// 2026-12-09（brain #-72）、TOPのまとめてアップロードを一般ユーザーにも出すため、TOPタブを全員に表示し、
// TOP内の資産サマリーだけを管理者に限った。
const ADMIN_ONLY_TABS = ['info'];
const ADMIN_ONLY_DATAUPDATE_MODES = [...DATAUPDATE_OTHER_MODES, 'labels']; // ラベルは「その他」の外（配当履歴の右。2026-12-29、brain #-684）だが管理者だけのまま

// 所有者を入力する欄。既定値は全部同じ（管理者は「T」、それ以外は空欄）
const OWNER_INPUT_IDS = ['upload-owner', 'holdings-owner', 'holdings-csv-owner', 'gains-owner', 'gains-csv-owner', 'dividend-owner', 'dividend-csv-owner'];

/** 所有者の既定値を返す。 */
function defaultOwner() {
    return isAdminMode() ? 'T' : '';
}

/** PW欄の内容（管理者モードかどうか）に応じて、タブ・データ更新モードの表示/非表示を切り替える。 */
function applyRoleUI() {
    const admin = isAdminMode();

    ADMIN_ONLY_TABS.forEach(v => {
        const btn = document.getElementById(`tab-${v}`);
        if (btn) btn.style.display = admin ? '' : 'none';
    });
    ADMIN_ONLY_DATAUPDATE_MODES.forEach(m => {
        const btn = document.getElementById(`dataupdate-mode-${m}`);
        if (btn) btn.style.display = admin ? '' : 'none';
    });
    const othersBtn = document.getElementById('dataupdate-others-btn');
    if (othersBtn) othersBtn.style.display = admin ? '' : 'none'; // 「その他」の中身はすべて管理者だけのもの
    const summaryBlock = document.getElementById('dashboard-summary-block');
    if (summaryBlock) summaryBlock.style.display = admin ? '' : 'none';
    // 所有者の入力欄の既定値（2026-12-09 TOP、2026-12-11 全入力欄。ご本人指定）。手で入れた値は変えない
    OWNER_INPUT_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (el && !el.value) el.value = defaultOwner();
    });

    if (!admin) {
        // 非表示にしたタブ・モードが選択中だった場合、一般ユーザーが使える先頭（データ更新／保有銘柄）へ寄せる
        const activeTab = STOCK_VIEWS.find(v => document.getElementById(`tab-${v}`)?.classList.contains('view-btn--active'));
        if (activeTab && ADMIN_ONLY_TABS.includes(activeTab)) renderStockView('dataupdate');
        const activeMode = DATAUPDATE_MODES.find(m => document.getElementById(`dataupdate-mode-${m}`)?.classList.contains('view-btn--active'));
        if (activeMode && ADMIN_ONLY_DATAUPDATE_MODES.includes(activeMode)) renderDataupdateMode('holdings');
    }
}

// ===== [ST-TOP] TOP：今の資産（所有者 → 口座区分 → 証券会社）と要対応（2026-12-11、brain #-72） =====
// 計画書：app_data/docs/stock/261211_TOPの今の資産と要対応.md
const ATTENTION_LIMITS = { priceDays: 5, dividendDays: 90, yutaiNewsDays: YUTAI_NEWS_DAYS }; // この日数を超えたら「要対応」に出す
const ATTENTION_CODES_MAX = 5; // 要対応の1項目に名前を出す銘柄数（残りは「ほかN銘柄」）
let dashboardSummary = null;   // summarizeHoldingsの結果
let dashboardGoal = null;      // { rate, conditionName }（目標達成率。計算条件が無ければnull）
const RECENT_LOAD_FAILED = Symbol('読み込めなかった'); // 直近の成績のファイルが読めなかった印（「無い」と分けるため）
let dashboardRecent = null;    // { score: { total, recordedAt, conditionName } | null, gains: { year, lastMonth, thisMonth, yearFrom, today } | null }（直近の成績、brain #-614）
let dashboardBreakeven = null; // [ST-BREAKEVEN] { rows（buildBreakevenRowsの結果）, nikkeiRows, nikkeiFailed, hasNikkeiFile }
const BREAKEVEN_OWNER = 'T';   // 損益の境界を出す所有者（ご本人だけ。brain #-690）
let dashboardLoadSeq = 0;      // 読み込みが重なったとき、古い方の結果を捨てるための番号

/** 保有銘柄と市場データを読み込み、TOPの「要対応」「今の資産」を描く。 */
async function loadDashboardSummary() {
    const statusEl = document.getElementById('dashboard-summary-status');
    const attentionEl = document.getElementById('attention-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }

    const seq = ++dashboardLoadSeq;
    statusEl.textContent = '集計中...';
    attentionEl.textContent = '確認中...';

    try {
        const [holdingsText, pricesText, dividendsText, scoresText, conditionsText, labelsText, masterText, priceStatusText,
            freshnessText, validationText, scheduleText, candidatesText, edinetStatusText, forecastText,
            scoreHistoryText, realizedGainsText, yutaiNewsText, nikkeiText] = await Promise.all([
            fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath()),
            fetchFileIfExists(token, OWNER, MARKET_REPO, LATEST_PRICES_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, DIVIDENDS_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, SCORES_PATH),
            fetchFileIfExists(token, OWNER, DATA_REPO, scoreConditionsPath()),
            fetchFileIfExists(token, OWNER, DATA_REPO, LABELS_PATH),
            fetchFile(token, OWNER, MARKET_REPO, MASTER_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, BULK_STATUS_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, FRESHNESS_REPORT_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, VALIDATION_REPORT_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, DELISTING_SCHEDULE_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, DELISTING_CANDIDATES_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, EDINET_STATUS_PATH).catch(() => null),
            fetchFileIfExists(token, OWNER, MARKET_REPO, DIV_FORECASTS_PATH).catch(() => null),
            // 直近の成績（brain #-614）。読めなくても今の資産・要対応は出す
            fetchFileIfExists(token, OWNER, DATA_REPO, scoreHistoryPath()).catch(() => RECENT_LOAD_FAILED),
            fetchFileIfExists(token, OWNER, DATA_REPO, realizedGainsPath()).catch(() => RECENT_LOAD_FAILED),
            // [ST-YUTAI] 優待の新設・変更・記念・廃止（brain #-688）。読めなくてもほかは出す
            fetchFileIfExists(token, OWNER, MARKET_REPO, YUTAI_NEWS_PATH).catch(() => null),
            // [ST-BREAKEVEN] 日経平均の終値（brain #-690）。読めなくてもほかは出す
            fetchFileIfExists(token, OWNER, MARKET_REPO, NIKKEI_CLOSES_PATH).catch(() => RECENT_LOAD_FAILED),
        ]);
        if (seq !== dashboardLoadSeq) return;

        const rowsOf = text => (text ? parseCsv(text) : []);
        const rows = rowsOf(holdingsText);
        const latestPriceRows = rowsOf(pricesText);
        const dividendRows = rowsOf(dividendsText);
        const masterMap = new Map(parseCsv(masterText).map(r => [r.code, r]));

        // 1株配当はスコアタブと同じ採用ルール（予想優先。年度は昨年〜来年だけ）
        const yearWindow = getDividendYearWindow();
        const dividendPickMap = buildDividendPickMap(dividendRows);
        const dividendMap = new Map([...dividendPickMap].filter(([, d]) => yearWindow.includes(d.year)).map(([code, d]) => [code, d.amount]));
        const priceMap = new Map(latestPriceRows.filter(r => Number(r.close) > 0).map(r => [r.code, Number(r.close)]));

        dashboardSummary = rows.length ? summarizeHoldings(rows, { priceMap, dividendMap }) : null;

        // 目標達成率：一番使っている計算条件の対象口座・候補ラベル・目標額で計算する（スコアタブの達成率と同じ数字にするため。
        // 絞り込みはprepareScoreSuggestionInputsと揃える）
        dashboardGoal = null;
        const conditionRow = pickMostUsedConditionRow(rowsOf(conditionsText));
        if (conditionRow) {
            const { targetSelection, candidateLabels, targetAnnualDividend } = paramsFromConditionRow(conditionRow);
            if (targetAnnualDividend > 0) {
                const targetRows = buildScoreTargetRows(rows, {
                    nameMap: new Map(), dividendPickMap, realizedPnlMap: new Map(), defensiveScoreMap: new Map(),
                    industryMap: new Map([...masterMap].map(([code, r]) => [code, r.industry33_name])),
                }, { targetSelection, dividendYearWindow: yearWindow });
                const labelCodes = new Set(buildLabelCandidatePool(rowsOf(labelsText), targetRows.map(r => r.code), candidateLabels));
                const total = targetRows.filter(r => labelCodes.has(r.code)).reduce((sum, r) => sum + r.dividendAmount, 0);
                dashboardGoal = { rate: total / targetAnnualDividend, conditionName: conditionRow.name };
            }
        }

        // 直近の成績：スコアは記録済みの値を出すだけで、TOPでは再計算しない（brain #-614）
        const conditionRows = rowsOf(conditionsText);
        const scoreFailed = scoreHistoryText === RECENT_LOAD_FAILED;
        const gainsFailed = realizedGainsText === RECENT_LOAD_FAILED;
        const scoreRecord = scoreFailed ? null : pickLatestScoreRecord(rowsOf(scoreHistoryText), conditionRow ? conditionRow.id : null);
        const today = formatJstTimestamp().slice(0, 10);
        const gainsRows = gainsFailed ? [] : rowsOf(realizedGainsText);
        const yearFrom = `${today.slice(0, 4)}-01-01`;
        const lastMonth = monthRange(today, 1);   // 先月：前月の1日〜末日（brain #-622）
        const thisMonth = monthRange(today, 0);   // 今月：今月の1日〜今日
        dashboardRecent = {
            scoreFailed, gainsFailed,
            score: scoreRecord ? {
                total: Number(scoreRecord.score_total),
                recordedAt: scoreRecord.recorded_at,
                conditionName: conditionRows.find(r => r.id === scoreRecord.condition_id)?.name || '',
            } : null,
            gains: gainsFailed || realizedGainsText === null ? null : {
                year: sumRealizedGains(gainsRows, { from: yearFrom, to: today, adjustBroker: GAINS_ADJUST_BROKER }),
                lastMonth: { ...sumRealizedGains(gainsRows, { from: lastMonth.from, to: lastMonth.to, adjustBroker: GAINS_ADJUST_BROKER }), ...lastMonth },
                thisMonth: { ...sumRealizedGains(gainsRows, { from: thisMonth.from, to: today, adjustBroker: GAINS_ADJUST_BROKER }), ...thisMonth, to: today },
                yearFrom, today,
            },
        };

        // [ST-BREAKEVEN] ブル・ベアの損益の境界（所有者Tだけ。brain #-690）
        const quoteMap = new Map(latestPriceRows.filter(r => Number(r.close) > 0).map(r => [r.code, { close: Number(r.close), date: r.date }]));
        const nikkeiFailed = nikkeiText === RECENT_LOAD_FAILED;
        const nikkeiRows = nikkeiFailed ? [] : rowsOf(nikkeiText);
        dashboardBreakeven = {
            rows: buildBreakevenRows(rows, { owner: BREAKEVEN_OWNER, priceMap: quoteMap, nikkeiMap: new Map(nikkeiRows.map(r => [r.date, Number(r.close)])) }),
            nikkeiRows, nikkeiFailed, hasNikkeiFile: !nikkeiFailed && nikkeiText !== null,
        };

        renderDashboardSummaryTable();
        const newestPrice = latestPriceRows.reduce((max, r) => (r.date > max ? r.date : max), '');
        const noPrice = dashboardSummary ? dashboardSummary.noPriceCodes : [];
        statusEl.textContent = rows.length === 0 ? '保有銘柄が登録されていません。'
            : `${rows.length}件を集計しました。株価は${newestPrice || '未取得'}の終値です。`
              + (noPrice.length ? `株価がない${noPrice.length}銘柄（投資信託など）は、取得額のまま計算しています。` : '');

        renderAttention(buildAttentionItems({
            holdingsRows: rows, latestPriceRows, dividendRows, scoresRows: rowsOf(scoresText),
            masterMap, dividendCodes: new Set(dividendMap.keys()), today: formatJstTimestamp().slice(0, 10),
            priceStatus: priceStatusText ? JSON.parse(priceStatusText) : null,
            edinetStatus: edinetStatusText ? JSON.parse(edinetStatusText) : null,
            freshnessReport: freshnessText ? JSON.parse(freshnessText) : null,
            validationReport: validationText ? JSON.parse(validationText) : null,
            delistingSchedule: rowsOf(scheduleText), delistingCandidates: rowsOf(candidatesText),
            forecastRows: rowsOf(forecastText),
            yutaiNewsRows: rowsOf(yutaiNewsText), yutaiWatch: buildYutaiWatch(rows, rowsOf(labelsText)),
        }, ATTENTION_LIMITS), masterMap);
    } catch (error) {
        if (seq !== dashboardLoadSeq) return;
        console.error(error);
        dashboardBreakeven = null; // 前回の境界を残さない
        renderBreakeven(true);
        statusEl.textContent = `集計に失敗しました: ${error.message}`;
        attentionEl.textContent = `確認に失敗しました: ${error.message}`;
    }
}

/** 要対応の一覧を描く。項目を押すと、直す画面（データタブの各モード）へ移る。 */
function renderAttention(items, masterMap) {
    const list = document.getElementById('attention-list');
    list.replaceChildren(...items.map(item => {
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'attention-item';
        const title = document.createElement('span');
        title.className = 'attention-item-title';
        title.textContent = item.codes.length ? `${item.title}：${item.codes.length}銘柄` : item.title;
        const names = item.codes.slice(0, ATTENTION_CODES_MAX).map(code => {
            const name = masterMap.get(code)?.name || code;
            return name.length > HOLDINGS_CODE_DISPLAY_MAX ? `${name.slice(0, HOLDINGS_CODE_DISPLAY_MAX)}…` : name;
        });
        const rest = item.codes.length - names.length;
        const detail = document.createElement('span');
        detail.className = 'attention-item-detail';
        detail.textContent = [names.join('、') + (rest > 0 ? ` ほか${rest}銘柄` : ''), item.detail].filter(Boolean).join('。');
        btn.append(title, detail);
        btn.addEventListener('click', () => openAttentionTarget(item));
        li.appendChild(btn);
        return li;
    }));
    document.getElementById('attention-status').textContent = items.length
        ? `${items.length}件あります。押すと、直す画面へ移ります。` : '要対応はありません。';
}

/** 要対応の項目から、直す画面を開く。DEF・業績は、未計算のコードを「証券コード」欄へ入れておく。 */
function openAttentionTarget(item) {
    renderStockView('dataupdate');
    renderDataupdateMode(item.mode);
    autoLoadDataupdateMode(item.mode);
    const codeInput = { def: 'sim-codes', fin: 'fin-codes' }[item.key];
    if (codeInput) document.getElementById(codeInput).value = item.codes.join(', ');
    window.scrollTo(0, 0);
}

/**
 * 今の資産の表を描く。合計を先頭に、所有者→口座区分→証券会社の順に並べる。
 * 「金額を隠す」がONの間は金額だけを伏せ、割合（損益率・利回り・達成率）は出す。
 */
function renderDashboardSummaryTable() {
    const table = document.getElementById('dashboard-summary-table');
    const goalEl = document.getElementById('dashboard-goal');
    if (!table) return;

    const hidden = document.getElementById('dashboard-hide-amounts')?.checked ?? true;
    const formatYen = amount => (hidden ? '●●●' : `${Math.round(amount).toLocaleString('ja-JP')}円`);
    const formatPnl = amount => (hidden ? '●●●' : `${amount > 0 ? '+' : ''}${Math.round(amount).toLocaleString('ja-JP')}円`);
    const formatPct = (part, whole, sign = false) => {
        if (!(whole > 0)) return '-';
        const pct = (part / whole) * 100;
        return `${sign && pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
    };

    renderBreakeven(hidden);
    goalEl.textContent = dashboardGoal
        ? `目標配当の達成率：${(dashboardGoal.rate * 100).toFixed(1)}%（計算条件「${dashboardGoal.conditionName}」）` : '';
    renderDashboardRecent(formatPnl);

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    const cols = ['区分', '評価額', '評価損益', '年間配当', '取得額'];
    cols.forEach(col => { const th = document.createElement('th'); th.textContent = col; hRow.appendChild(th); });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const appendRow = (node, rowClass) => {
        const tr = document.createElement('tr');
        tr.className = rowClass;
        const pnl = node.value - node.cost;
        [
            [node.label],
            [formatYen(node.value)],
            [formatPnl(pnl), formatPct(pnl, node.cost, true)],
            [formatYen(node.dividend), `利回り ${formatPct(node.dividend, node.value)}`],
            [formatYen(node.cost)],
        ].forEach(([main, sub], i) => {
            const td = document.createElement('td');
            td.textContent = main;
            if (i === 2 && Math.round(pnl) !== 0) td.className = pnl > 0 ? 'dashboard-pnl--plus' : 'dashboard-pnl--minus';
            if (sub) {
                const small = document.createElement('span');
                small.className = 'dashboard-sub';
                small.textContent = sub;
                td.appendChild(small);
            }
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    };

    if (!dashboardSummary) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '保有銘柄が登録されていません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        const levelClasses = ['dashboard-summary-total-row', 'dashboard-summary-row--owner', 'dashboard-summary-row--account', 'dashboard-summary-row--broker'];
        const walk = (node, level) => { appendRow(node, levelClasses[level]); node.children.forEach(child => walk(child, level + 1)); };
        walk(dashboardSummary, 0);
    }
    table.replaceChildren(thead, tbody);
}

/** 直近の成績（ポートフォリオスコアの直近の記録・実現損益の今年と先月・今月）を描く。金額は「金額を隠す」に従う。 */
function renderDashboardRecent(formatPnl) {
    const scoreEl = document.getElementById('dashboard-recent-score');
    const gainsEl = document.getElementById('dashboard-recent-gains');
    if (!scoreEl || !gainsEl) return;
    const recent = dashboardRecent;
    const score = recent?.score;
    scoreEl.textContent = !recent ? ''
        : recent.scoreFailed ? 'ポートフォリオスコア：スコア履歴を読み込めませんでした（「読込」でやり直せます）'
        : score ? `ポートフォリオスコア：${score.total.toFixed(1)} / 200（${score.recordedAt.slice(0, 16)}に計算${score.conditionName ? `、計算条件「${score.conditionName}」` : ''}）`
        : 'ポートフォリオスコア：まだ記録がありません（スコアタブの「銘柄提案」で記録します）';
    const gains = recent?.gains;
    gainsEl.textContent = !recent ? ''
        : recent.gainsFailed ? '実現損益：売買履歴を読み込めませんでした（「読込」でやり直せます）'
        : gains ? `実現損益：今年 ${formatPnl(gains.year.net)}（${gains.year.count}件）／先月（${gains.lastMonth.label}） ${formatPnl(gains.lastMonth.net)}（${gains.lastMonth.count}件）／今月（${gains.thisMonth.label}1日〜今日） ${formatPnl(gains.thisMonth.net)}（${gains.thisMonth.count}件）`
        : '実現損益：売買履歴がありません';
}

// ===== [ST-BREAKEVEN] TOP：ブル・ベアの損益の境界（2026-12-29、brain #-690） =====
// 方針：office/works/261229_stockの日経平均ブル・インバースの目標レンジ.md。計算はmodules/leverageEtf.js。
// 所有者Tの保有に日経平均のブル・ベアのETFがあるときだけ出す。「金額を隠す」の間は株数・金額だけ伏せ、率と水準は出す。
const BREAKEVEN_COLORS = { bull: '#d9480f', bear: '#1c7ed6', line: '#57606a' };

function renderBreakeven(hidden) {
    const block = document.getElementById('breakeven-block');
    if (!block) return;
    const data = dashboardBreakeven;
    if (!data || !data.rows.length) { block.style.display = 'none'; return; }
    block.style.display = '';

    const pct = (v, sign = true) => (v === null ? '-' : `${sign && v > 0 ? '+' : ''}${(v * 100).toFixed(2)}%`);
    const num = (v, digits = 1) => (v === null ? '-' : v.toLocaleString('ja-JP', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
    const table = document.getElementById('breakeven-table');
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    const cols = ['銘柄', '倍率', '取得単価', '現在値', '損益率', '境界までの日経', '境界の日経平均'];
    cols.forEach(col => { const th = document.createElement('th'); th.textContent = col; hRow.appendChild(th); });
    thead.appendChild(hRow);
    const tbody = document.createElement('tbody');
    data.rows.forEach(r => {
        const tr = document.createElement('tr');
        [
            [`${r.code} ${r.name}`, hidden ? '●●●株' : `${r.shares.toLocaleString('ja-JP')}株`],
            [`${r.leverage > 0 ? '+' : ''}${r.leverage}倍`],
            [num(r.avgCost, 2)],
            [num(r.price), r.priceDate ? `${r.priceDate}の終値` : '株価なし'],
            [pct(r.pnlRate), r.pnlAmount === null ? '' : hidden ? '●●●' : `${r.pnlAmount > 0 ? '+' : ''}${Math.round(r.pnlAmount).toLocaleString('ja-JP')}円`],
            [pct(r.nikkeiChange)],
            [r.breakevenLevel === null ? '-' : num(r.breakevenLevel, 0), r.nikkeiClose ? `今 ${num(r.nikkeiClose, 0)}` : ''],
        ].forEach(([main, sub], i) => {
            const td = document.createElement('td');
            td.textContent = main;
            if (i === 1) td.style.color = r.leverage > 0 ? BREAKEVEN_COLORS.bull : BREAKEVEN_COLORS.bear;
            if (i === 4 && r.pnlRate) td.className = r.pnlRate > 0 ? 'dashboard-pnl--plus' : 'dashboard-pnl--minus';
            if (sub) {
                const small = document.createElement('span');
                small.className = 'dashboard-sub';
                small.textContent = sub;
                td.appendChild(small);
            }
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    table.replaceChildren(thead, tbody);

    const statusEl = document.getElementById('breakeven-status');
    const chartEl = document.getElementById('breakeven-chart');
    chartEl.replaceChildren();
    const priceDate = data.rows.map(r => r.priceDate).filter(Boolean).sort().pop();
    if (data.nikkeiFailed) { statusEl.textContent = '日経平均の終値を読み込めませんでした（「読込」でやり直せます）。境界までの変化率だけ出しています。'; return; }
    if (!data.hasNikkeiFile) { statusEl.textContent = '日経平均の終値のファイルがまだ無いため、境界の水準と図は出せません（取り元を確かめ中）。境界までの変化率だけ出しています。'; return; }
    if (!priceDate) { statusEl.textContent = 'ETFの株価が無いため計算できません。'; return; }
    const missing = data.rows.filter(r => r.price !== null && r.breakevenLevel === null);
    statusEl.textContent = missing.length ? `日経平均の終値に${missing[0].priceDate}の値が無いため、一部の水準を出せません。` : `日経平均とETFは、どちらも${priceDate}の終値です。`;
    renderBreakevenChart(chartEl, pickRecentCloses(data.nikkeiRows, { endDate: priceDate, months: 6 }), data.rows);
}

/** 日経平均の直近6か月の終値の折れ線に、銘柄ごとの境界の横線と今の値の点を重ねる。 */
function renderBreakevenChart(container, closes, rows) {
    if (closes.length < 2) { container.textContent = '日経平均の終値が足りないため、図は出せません。'; return; }
    const lines = rows.filter(r => r.breakevenLevel !== null);
    const size = { width: 640, height: 260, padLeft: 56, padRight: 120, padTop: 12, padBottom: 24 };
    const geo = buildBreakevenChartGeometry(closes, lines.map(r => r.breakevenLevel), size);
    const svg = svgEl('svg', { viewBox: `0 0 ${size.width} ${size.height}`, class: 'breakeven-svg', role: 'img', 'aria-label': '日経平均の直近6か月と損益の境界' });
    const right = size.width - size.padRight;
    geo.ticks.forEach(t => {
        svg.appendChild(svgEl('line', { x1: size.padLeft, x2: right, y1: t.y, y2: t.y, stroke: '#e1e4e8', 'stroke-width': 1 }));
        const label = svgEl('text', { x: size.padLeft - 6, y: t.y + 4, 'text-anchor': 'end', 'font-size': 11, fill: '#57606a' });
        label.textContent = Math.round(t.value).toLocaleString('ja-JP');
        svg.appendChild(label);
    });
    // 月の頭に日付の目盛り
    let prevMonth = geo.points[0].date.slice(0, 7); // 途中から始まる最初の月は、次の月と重なるので書かない
    geo.points.forEach(p => {
        const month = p.date.slice(0, 7);
        if (month === prevMonth) return;
        prevMonth = month;
        const label = svgEl('text', { x: p.x, y: size.height - 6, 'text-anchor': 'middle', 'font-size': 11, fill: '#57606a' });
        label.textContent = `${Number(p.date.slice(5, 7))}月`;
        svg.appendChild(label);
    });
    svg.appendChild(svgEl('polyline', { points: pointsToSvgAttr(geo.points), fill: 'none', stroke: BREAKEVEN_COLORS.line, 'stroke-width': 1.5 }));
    // 境界の横線（ラベルが重ならないよう、近いものは下へずらす）
    let lastLabelY = -Infinity;
    lines.map((r, i) => ({ r, y: geo.levelYs[i], off: geo.levelOff[i] })).sort((a, b) => a.y - b.y).forEach(({ r, y, off }) => {
        const color = r.leverage > 0 ? BREAKEVEN_COLORS.bull : BREAKEVEN_COLORS.bear;
        // 図の範囲から大きく外れる境界は、線を引かず端に値だけ書く
        if (!off) svg.appendChild(svgEl('line', { x1: size.padLeft, x2: right, y1: y, y2: y, stroke: color, 'stroke-width': 1.5, 'stroke-dasharray': '6 3' }));
        const labelY = Math.max(y + 4, lastLabelY + 13);
        lastLabelY = labelY;
        const label = svgEl('text', { x: right + 4, y: labelY, 'font-size': 11, fill: color });
        label.textContent = `${off > 0 ? '↑' : off < 0 ? '↓' : ''}${r.code} ${Math.round(r.breakevenLevel).toLocaleString('ja-JP')}`;
        svg.appendChild(label);
    });
    const last = geo.points[geo.points.length - 1];
    svg.appendChild(svgEl('circle', { cx: last.x, cy: last.y, r: 4, fill: BREAKEVEN_COLORS.line }));
    container.appendChild(svg);
    appendLegend(container, [
        { label: `日経平均（${closes[0].date}〜${last.date}、今 ${Math.round(last.close).toLocaleString('ja-JP')}）`, color: BREAKEVEN_COLORS.line },
        ...(lines.some(r => r.leverage > 0) ? [{ label: 'ブルの境界', color: BREAKEVEN_COLORS.bull }] : []),
        ...(lines.some(r => r.leverage < 0) ? [{ label: 'ベアの境界', color: BREAKEVEN_COLORS.bear }] : []),
    ]);
}

document.getElementById('dashboard-reload-btn')?.addEventListener('click', loadDashboardSummary);
document.getElementById('dashboard-hide-amounts')?.addEventListener('change', renderDashboardSummaryTable);

// ===== Info：コードリポジトリのREADME.md（アプリ概要）を取得しMarkdownとして表示 =====
async function loadInfoReadme() {
    const el = document.getElementById('info-content');
    const token = getTokenValue();
    if (!token) { el.textContent = 'トークンを入力してください。'; return; }

    el.textContent = '読み込み中...';

    try {
        const text = await fetchFile(token, OWNER, CODE_REPO, README_PATH);
        el.innerHTML = window.marked.parse(text);
    } catch (error) {
        console.error(error);
        el.textContent = `読み込みに失敗しました: ${error.message}`;
    }
}

// Infoタブを開いたとき、トークンが入力済みなら自動的に読み込む
document.getElementById('tab-info')?.addEventListener('click', () => {
    if (getTokenValue()) loadInfoReadme();
});

document.getElementById('info-reload-btn')?.addEventListener('click', loadInfoReadme);

/** 「キャッシュを回避して再読み込み」ボタン：Service Worker由来のCache Storageを（あれば）破棄した上で、
 * 現在のURLにキャッシュバスティング用のクエリを付けて再読込する。js/app.js・css/style.css自体は
 * 「?v=N」（js/app.js冒頭のコメント参照）で個別にキャッシュ制御しているが、それでも反映されない場合の
 * 手動の逃げ道として2026-09-09追加した。 */
document.getElementById('force-reload-btn')?.addEventListener('click', async () => {
    // 圏外でアプリ本体を消すと、電波が戻るまでstockを開けなくなるため、圏外では消さない
    if (isOfflineMode() || navigator.onLine === false) {
        alert('圏外では再読込できません（アプリ本体を消すと開けなくなるため）。電波のある所で押してください。');
        return;
    }
    try {
        // [ST-OFFLINE] 消すのはアプリ本体（stock-shell）とstockのService Workerだけ。端末に残したデータ（stock-data）は消さない
        // （同じドメインの他のアプリのキャッシュも消さない）
        if ('caches' in window) await caches.delete('stock-shell');
        if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            const scope = new URL('./', location.href).href;
            await Promise.all(regs.filter(r => r.scope.startsWith(scope)).map(r => r.unregister()));
        }
    } catch (e) { console.error(e); }
    const url = new URL(location.href);
    url.searchParams.set('_r', Date.now().toString());
    location.href = url.toString();
});

// ===== データ更新：株価の取得の状態 =====
// 株価は手元のPCの定期処理（stock/tools/stock_local.py）が平日の朝に取る（2026-12-16、brain #-579。SoftHompoがGitHubからの
// 取得を403で断るため）。アプリから取得を起動する「全銘柄更新」ボタンは外し、記録（bulk_update_status.json）の
// 最後に取れた日・最後の失敗を出すだけにした。失敗は今までどおりTOPの「要対応」にも出る。


async function loadPriceFetchStatus() {
    const el = document.getElementById('price-fetch-status');
    if (!el) return;
    const token = getTokenValue();
    if (!token) { el.textContent = 'トークンを入力すると、取得の状態が出ます。'; return; }
    el.textContent = '取得の状態を確認中...';
    try {
        const text = await fetchFileIfExists(token, OWNER, MARKET_REPO, BULK_STATUS_PATH);
        const st = text ? JSON.parse(text) : {};
        el.innerHTML = '';
        const lines = document.createElement('div');
        lines.className = 'status-lines';
        const success = st.last_success_at ? st.last_success_at.slice(0, 16).replace('T', ' ') : '記録なし'; // 日本時間（+09:00付き）で書いてある
        [
            { text: `最後に取れた日：${st.covered_date || '未取得'}の終値まで（取得：${success}）` },
            { text: `最後の失敗：${st.last_error || 'なし'}`, warning: !!st.last_error },
        ].forEach(({ text, warning }) => {
            const p = document.createElement('p');
            p.textContent = text;
            if (warning) p.classList.add('status-line--warning');
            lines.appendChild(p);
        });
        el.appendChild(lines);
    } catch (error) {
        console.error(error);
        el.textContent = `取得の状態を読めませんでした: ${error.message}`;
    }
}

// ===== [ST-SOURCES] データ更新：情報源（各データの取り元・頻度・最後に取れた日時。2026-12-29、brain #-683） =====
// 状態ファイル（bulk_update_status.json・edinet_status.json・freshness_report.json など）と各CSVの日付の列から作る。
// 読めなかったファイルは「記録なし」になるだけで、表全体は出す。
async function loadSources() {
    const statusEl = document.getElementById('sources-status');
    const table = document.getElementById('sources-table');
    if (!statusEl || !table) return;
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力すると、情報源の一覧が出ます。'; return; }
    statusEl.textContent = '読み込み中...';
    const market = path => fetchFileIfExists(token, OWNER, MARKET_REPO, path).catch(error => { console.error(error); return null; });
    const personal = path => fetchFileIfExists(token, OWNER, DATA_REPO, path).catch(error => { console.error(error); return null; });
    const json = text => { try { return text ? JSON.parse(text) : null; } catch (e) { console.error(e); return null; } };
    const csv = text => (text ? parseCsv(text) : null);
    try {
        const [bulk, edinet, freshness, validation, forecasts, delistingSchedule, yutai, yutaiNews, nikkei, holdings, gains, dividendHistory] = await Promise.all([
            market(BULK_STATUS_PATH), market(EDINET_STATUS_PATH), market(FRESHNESS_REPORT_PATH), market(VALIDATION_REPORT_PATH),
            market(DIV_FORECASTS_PATH), market(DELISTING_SCHEDULE_PATH), market(YUTAI_PATH), market(YUTAI_NEWS_PATH), market(NIKKEI_CLOSES_PATH),
            personal(holdingsPath()), personal(realizedGainsPath()), personal(dividendHistoryPath()),
        ]);
        const rows = buildSourceRows({
            bulk: json(bulk), edinet: json(edinet), freshness: json(freshness), validation: json(validation),
            forecasts: csv(forecasts), delistingSchedule: csv(delistingSchedule), yutai: csv(yutai), yutaiNews: csv(yutaiNews),
            nikkei: csv(nikkei), holdings: csv(holdings), gains: csv(gains), dividendHistory: csv(dividendHistory),
        }, formatJstTimestamp().slice(0, 10));

        const thead = document.createElement('thead');
        const hRow = document.createElement('tr');
        // スマホで日時と状態が先に見えるように、この順にする
        ['データ', '最後に取れた日時', '状態', '頻度', '取り元', '中身'].forEach(label => {
            const th = document.createElement('th');
            th.textContent = label;
            hRow.appendChild(th);
        });
        thead.appendChild(hRow);
        const tbody = document.createElement('tbody');
        let group = '';
        rows.forEach(r => {
            if (r.group !== group) {
                group = r.group;
                const gRow = document.createElement('tr');
                const td = document.createElement('td');
                td.colSpan = 6;
                td.className = 'sources-group';
                td.textContent = group === '市場' ? '市場のデータ（ご本人のPCが自動で取る）' : 'ご本人の記録（証券会社のCSVを登録）';
                gRow.appendChild(td);
                tbody.appendChild(gRow);
            }
            const tr = document.createElement('tr');
            [r.item, r.last || '－', SOURCE_STATE_LABEL[r.state], r.frequency, r.source, r.detail].forEach((v, i) => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                if (i === 2 && (r.state === 'old' || r.state === 'error')) td.classList.add('status-line--warning');
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
        table.replaceChildren(thead, tbody);
        const bad = rows.filter(r => r.state === 'old' || r.state === 'error').length;
        statusEl.textContent = bad ? `古い・失敗ありが${bad}件あります。` : 'どのデータも予定どおり取れています。';
        statusEl.classList.toggle('status-line--warning', bad > 0);
    } catch (error) {
        console.error(error);
        statusEl.textContent = `情報源を読めませんでした: ${error.message}`;
    }
}

document.getElementById('sources-reload-btn')?.addEventListener('click', loadSources);

// ===== データ更新：上場廃止銘柄の登録（stock/delisted.csv）。人が確認して登録する方式（自動判定はしない） =====
let delistedRows = [];     // 上場廃止銘柄一覧（メモリ上。読込/登録のたびに最新化）
let delistedLoaded = false; // 一度でも読み込みが済んだか（未読み込みでの登録による取りこぼし上書きを防ぐ）

// ===== データ更新：追加対象銘柄の登録（stock/extra_targets.csv）。master.csvには無いが継続更新したい対象
// （master.csvにまだ反映されていない新規上場銘柄など）を人が登録する =====
let extraTargetsRows = [];     // 追加対象銘柄一覧（メモリ上。読込/登録のたびに最新化）
let extraTargetsLoaded = false; // 一度でも読み込みが済んだか（未読み込みでの登録による取りこぼし上書きを防ぐ）

// ===== データ更新：現在の状態パネル（freshness_report.json・validation_report.json・delisted.csv・
// extra_targets.csvを読み込んで常時表示用に整形） =====
async function loadFreshnessStatus() {
    const summaryEl = document.getElementById('status-summary');
    const token = getTokenValue();
    if (!token) { summaryEl.textContent = 'トークンを入力してください。'; return; }

    summaryEl.textContent = '状態を確認中...';

    try {
        // 品質チェックの結果・上場廃止一覧・追加対象一覧は未実行/未登録だとファイル自体が存在しないため、
        // fetchFileIfExistsでnull許容にする。asset_typeのMap取得も失敗時はnullにフォールバックし
        // （分類無しの旧表示に戻すだけで）状態パネル全体は表示できるようにする
        const [reportText, validationText, delistedText, extraTargetsText, assetTypeMap, candidatesText] = await Promise.all([
            fetchFile(token, OWNER, MARKET_REPO, FRESHNESS_REPORT_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, VALIDATION_REPORT_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, DELISTED_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, EXTRA_TARGETS_PATH),
            getMasterAssetTypeMap(token).catch(error => { console.error(error); return null; }),
            fetchFileIfExists(token, OWNER, MARKET_REPO, DELISTING_CANDIDATES_PATH),
        ]);
        const candidateRows = candidatesText ? parseCsv(candidatesText) : [];
        const report = JSON.parse(reportText);
        const validation = validationText ? JSON.parse(validationText) : null;
        delistedRows = delistedText ? parseCsv(delistedText) : [];
        delistedLoaded = true;
        extraTargetsRows = extraTargetsText ? parseCsv(extraTargetsText) : [];
        extraTargetsLoaded = true;

        summaryEl.innerHTML = '';

        // ----- 常時表示サマリー（更新最終日・データ品質・上場廃止の要点をまとめて出す） -----
        const lines = document.createElement('div');
        lines.className = 'status-lines';
        [
            { text: `チェック日時：${formatUtcIsoToJst(report.checked_at)} / 対象：${report.total_files}件` },
            { text: `全体の最新日付/最古日付：${report.latest_date}/${report.oldest_last_date}` },
            { text: `日付問題（${report.stale_days}日超過）：${report.stale_count}件`, warning: report.stale_count > 0 },
            { text: `品質問題：${validation ? `${validation.issue_count}件` : '未実行'}`, warning: !!validation && validation.issue_count > 0 },
            { text: `上場廃止（除外）：${delistedRows.length}件` },
            { text: `上場廃止の候補：${candidateRows.length}件`, warning: candidateRows.length > 0 },
        ].forEach(({ text, warning }) => {
            const p = document.createElement('p');
            p.textContent = text;
            if (warning) p.classList.add('status-line--warning');
            lines.appendChild(p);
        });
        summaryEl.appendChild(lines);

        // ----- 詳細（更新最終日／データ品質を2列。どちらもExpander閉が既定） -----
        const columns = document.createElement('div');
        columns.className = 'form-columns';

        // 更新最終日：銘柄ごとの最終日付の分布（新しい日付が上に来るように降順）。
        // 大半が最新日付に揃っていれば正常、古い日付に銘柄が散っていれば取りこぼしがあると分かる。
        // codes_by_date（日付ごとの該当銘柄コード一覧）があれば、行ごとに折りたたみで内訳を出す
        // （古いcheck_freshness.pyで作られたレポートにはこのフィールドが無いので、その場合は件数のみ表示する）。
        const freshnessColumn = document.createElement('div');
        freshnessColumn.className = 'form-column';
        const freshnessSection = document.createElement('details');
        freshnessSection.className = 'status-section';
        const freshnessTitle = document.createElement('summary');
        freshnessTitle.className = 'update-form-title';
        freshnessTitle.textContent = '更新最終日';
        freshnessSection.appendChild(freshnessTitle);
        if (report.distribution) {
            const entries = Object.entries(report.distribution).sort((a, b) => b[0].localeCompare(a[0]));
            // codes_by_date（銘柄コード内訳）とasset_typeのMapが両方揃っているときだけ、
            // 内国株式／その他（ETF等）の分類階層を1つ上に挟んで表示する。
            // 揃わない場合（古い形式のレポート・master.csv取得失敗時）は分類無しの従来表示にフォールバックする。
            if (report.codes_by_date && Object.keys(report.codes_by_date).length > 0 && assetTypeMap) {
                [DOMESTIC_STOCK_CATEGORY, OTHER_ASSET_CATEGORY].forEach(category => {
                    const categoryCodesByDate = {};
                    let categoryTotal = 0;
                    Object.entries(report.codes_by_date).forEach(([date, codes]) => {
                        const filtered = codes.filter(code => classifyAssetCategory(code, assetTypeMap) === category);
                        if (filtered.length > 0) {
                            categoryCodesByDate[date] = filtered;
                            categoryTotal += filtered.length;
                        }
                    });
                    if (categoryTotal === 0) return;
                    const categoryEntries = Object.entries(categoryCodesByDate).sort((a, b) => b[0].localeCompare(a[0]));
                    const categoryDetail = document.createElement('details');
                    categoryDetail.className = 'status-category-detail';
                    const categorySummary = document.createElement('summary');
                    categorySummary.textContent = `${category}（${categoryTotal}銘柄）`;
                    categoryDetail.appendChild(categorySummary);
                    categoryDetail.appendChild(buildFreshnessDateList(categoryEntries, categoryCodesByDate));
                    freshnessSection.appendChild(categoryDetail);
                });
            } else {
                freshnessSection.appendChild(buildFreshnessDateList(entries, report.codes_by_date));
            }
        }
        // 登録済み上場廃止銘柄の一覧（削除で登録取り消し可能）。デフォルト閉のサブExpanderにする
        if (delistedRows.length > 0) {
            const delistedDetail = document.createElement('details');
            delistedDetail.className = 'status-date-detail';
            const delistedSummary = document.createElement('summary');
            delistedSummary.textContent = `登録済み上場廃止銘柄（${delistedRows.length}件）`;
            delistedDetail.appendChild(delistedSummary);
            const delistedList = document.createElement('ul');
            delistedList.className = 'status-distribution';
            delistedRows.forEach(row => {
                const li = document.createElement('li');
                li.textContent = `${row.code}${row.note ? ` ${row.note}` : ''}（${row.updated_at || ''}） `;
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'run-btn run-btn--danger status-inline-btn';
                delBtn.textContent = '削除';
                delBtn.addEventListener('click', () => removeDelistedCode(row.code, delBtn));
                li.appendChild(delBtn);
                delistedList.appendChild(li);
            });
            delistedDetail.appendChild(delistedList);
            freshnessSection.appendChild(delistedDetail);
        }
        // 上場廃止の候補（update_listings.pyが月1回作る）。確かめて登録するため、コードを登録欄へ入れるボタンを付ける
        if (candidateRows.length > 0) {
            const candidateDetail = document.createElement('details');
            candidateDetail.className = 'status-date-detail';
            const candidateSummary = document.createElement('summary');
            candidateSummary.textContent = `上場廃止の候補（${candidateRows.length}件。EDINETにも東証の上場廃止一覧にも無い）`;
            candidateDetail.appendChild(candidateSummary);
            const candidateList = document.createElement('ul');
            candidateList.className = 'status-distribution';
            candidateRows.forEach(row => {
                const li = document.createElement('li');
                li.textContent = `${row.code} ${row.name || ''}（${row.detected_at || ''}）`;
                candidateList.appendChild(li);
            });
            candidateDetail.appendChild(candidateList);
            const fillBtn = document.createElement('button');
            fillBtn.type = 'button';
            fillBtn.className = 'run-btn status-inline-btn';
            fillBtn.textContent = '登録欄へ入れる';
            fillBtn.addEventListener('click', () => {
                document.getElementById('delisted-codes').value = candidateRows.map(r => r.code).join(', ');
                document.getElementById('delisted-status').textContent = '候補のコードを入れました。上場廃止でないものを消してから「登録」を押してください。';
            });
            candidateDetail.appendChild(fillBtn);
            freshnessSection.appendChild(candidateDetail);
        }
        // 登録済み追加対象銘柄の一覧（削除で登録取り消し可能）。デフォルト閉のサブExpanderにする
        if (extraTargetsRows.length > 0) {
            const extraDetail = document.createElement('details');
            extraDetail.className = 'status-date-detail';
            const extraSummary = document.createElement('summary');
            extraSummary.textContent = `登録済み追加対象銘柄（${extraTargetsRows.length}件）`;
            extraDetail.appendChild(extraSummary);
            const extraList = document.createElement('ul');
            extraList.className = 'status-distribution';
            extraTargetsRows.forEach(row => {
                const li = document.createElement('li');
                li.textContent = `${row.code}（${row.updated_at || ''}） `;
                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'run-btn run-btn--danger status-inline-btn';
                delBtn.textContent = '削除';
                delBtn.addEventListener('click', () => removeExtraTargetCode(row.code, delBtn));
                li.appendChild(delBtn);
                extraList.appendChild(li);
            });
            extraDetail.appendChild(extraList);
            freshnessSection.appendChild(extraDetail);
        }
        freshnessColumn.appendChild(freshnessSection);
        columns.appendChild(freshnessColumn);

        // データ品質：問題の種類・内容ごとの内訳（問題が無ければ内訳無し）
        const qualityColumn = document.createElement('div');
        qualityColumn.className = 'form-column';
        const qualitySection = document.createElement('details');
        qualitySection.className = 'status-section';
        const qualityTitle = document.createElement('summary');
        qualityTitle.className = 'update-form-title';
        qualityTitle.textContent = 'データ品質';
        qualitySection.appendChild(qualityTitle);
        if (validation && validation.issue_count > 0) {
            renderValidationIssues(qualitySection, validation, assetTypeMap);
        }
        qualityColumn.appendChild(qualitySection);
        columns.appendChild(qualityColumn);

        summaryEl.appendChild(columns);
    } catch (error) {
        console.error(error);
        summaryEl.textContent = `状態の取得に失敗しました: ${error.message}`;
    }
}

// 「更新最終日」の日付ごとの内訳<ul>を構築する（分類なし表示・内国株式／その他への分類後表示のどちらからも使う共通処理）。
// entries: [[date, count], ...]（降順ソート済み前提）。codesByDate: 該当コード内訳（無ければnull＝古い形式のレポート）。
function buildFreshnessDateList(entries, codesByDate) {
    const list = document.createElement('ul');
    list.className = 'status-distribution';
    entries.forEach(([date, count]) => {
        const codes = codesByDate ? codesByDate[date] : null;
        list.appendChild(buildExpandableListItem(`${date}: ${count}銘柄`, codes));
    });
    return list;
}

// 件数テキスト（summaryText）を表示するリスト項目（<li>）を作る。
// codesが1件以上あればExpander（<details>）にして、開くと該当銘柄コードの一覧が見える形にする。
// codesが無ければ（古い形式のレポート等）文字列だけの<li>にする。
// trailingButtonを渡すと、<details>/テキストの外側（summaryの中ではない）にボタンを添える
// （<summary>内に置くとクリックがExpanderの開閉と競合するため）。
// 「更新最終日」の日付ごとの内訳・「データ品質」の問題ごとの内訳の両方で共通して使い、見た目を揃えている。
function buildExpandableListItem(summaryText, codes, trailingButton) {
    const li = document.createElement('li');
    if (codes && codes.length > 0) {
        const details = document.createElement('details');
        details.className = 'status-date-detail';
        const summary = document.createElement('summary');
        summary.textContent = summaryText;
        details.appendChild(summary);
        const codeList = document.createElement('div');
        codeList.className = 'status-code-list';
        codeList.textContent = codes.join(', ');
        details.appendChild(codeList);
        li.appendChild(details);
    } else {
        li.textContent = summaryText;
    }
    if (trailingButton) li.appendChild(trailingButton);
    return li;
}

// ===== 上場廃止銘柄の登録（stock/delisted.csv）。登録は即コミット（labels.csv等と違い仮登録の中間状態を持たない単純な追加/削除リスト） =====
document.getElementById('delisted-register-btn')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const codesInput = document.getElementById('delisted-codes');
    const statusEl = document.getElementById('delisted-status');
    const codes = codesInput.value.split(',').map(s => s.trim()).filter(Boolean);
    if (codes.length === 0) { alert('証券コードを入力してください'); return; }

    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!delistedLoaded) { alert('先に「チェック」を実行してから登録してください（既存データを取りこぼして上書きするのを防ぐため）'); return; }

    // 連打による二重コミット（GitHub側でshaの競合＝409エラーになる）を防ぐ
    btn.disabled = true;
    statusEl.textContent = '登録中...';
    try {
        const now = formatJstTimestamp();
        codes.forEach(code => {
            const existing = delistedRows.find(r => r.code === code);
            if (existing) existing.updated_at = now;
            else delistedRows.push({ code, note: '', updated_at: now });
        });
        const content = stringifyCsv(delistedRows, DELISTED_HEADERS);
        await commitFile(token, OWNER, MARKET_REPO, DELISTED_PATH, DATA_REPO_BRANCH, content, 'chore: 上場廃止銘柄を登録');
        codesInput.value = '';
        statusEl.textContent = `登録しました（現在${delistedRows.length}件）。`;
        await loadFreshnessStatus(); // 状態パネル全体が再描画されるためbtnへの参照はここで役目を終える
    } catch (error) {
        console.error(error);
        btn.disabled = false;
        statusEl.textContent = `登録に失敗しました: ${error.message}`;
    }
});

/** 上場廃止登録の取り消し（誤登録の訂正用）。確認の上、対象コードを除いて即コミットする。 */
async function removeDelistedCode(code, buttonEl) {
    const ok = confirm(`${code}の上場廃止登録を取り消します。よろしいですか？`);
    if (!ok) return;

    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }

    buttonEl.disabled = true;
    try {
        delistedRows = delistedRows.filter(r => r.code !== code);
        const content = stringifyCsv(delistedRows, DELISTED_HEADERS);
        await commitFile(token, OWNER, MARKET_REPO, DELISTED_PATH, DATA_REPO_BRANCH, content, 'chore: 上場廃止銘柄の登録を取り消し');
        await loadFreshnessStatus();
    } catch (error) {
        console.error(error);
        buttonEl.disabled = false;
        alert(`取り消しに失敗しました: ${error.message}`);
    }
}

// ===== 追加対象銘柄の登録（stock/extra_targets.csv）。上場廃止銘柄の登録と同じ操作感（登録は即コミット、
// 仮登録の中間状態を持たない単純な追加/削除リスト）。master.csvには無いが継続更新したい対象
// （master.csvにまだ反映されていない新規上場銘柄など）を登録する =====
document.getElementById('extra-target-register-btn')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const codesInput = document.getElementById('extra-target-codes');
    const statusEl = document.getElementById('extra-target-status');
    const codes = codesInput.value.split(',').map(s => s.trim()).filter(Boolean);
    if (codes.length === 0) { alert('証券コードを入力してください'); return; }

    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!extraTargetsLoaded) { alert('先に「チェック」を実行してから登録してください（既存データを取りこぼして上書きするのを防ぐため）'); return; }

    // 連打による二重コミット（GitHub側でshaの競合＝409エラーになる）を防ぐ
    btn.disabled = true;
    statusEl.textContent = '登録中...';
    try {
        const now = formatJstTimestamp();
        codes.forEach(code => {
            const existing = extraTargetsRows.find(r => r.code === code);
            if (existing) existing.updated_at = now;
            else extraTargetsRows.push({ code, yf_ticker: '', note: '', updated_at: now });
        });
        const content = stringifyCsv(extraTargetsRows, EXTRA_TARGETS_HEADERS);
        await commitFile(token, OWNER, MARKET_REPO, EXTRA_TARGETS_PATH, DATA_REPO_BRANCH, content, 'chore: 追加対象銘柄を登録');
        codesInput.value = '';
        statusEl.textContent = `登録しました（現在${extraTargetsRows.length}件）。`;
        await loadFreshnessStatus(); // 状態パネル全体が再描画されるためbtnへの参照はここで役目を終える
    } catch (error) {
        console.error(error);
        btn.disabled = false;
        statusEl.textContent = `登録に失敗しました: ${error.message}`;
    }
});

/** 追加対象登録の取り消し。確認の上、対象コードを除いて即コミットする。 */
async function removeExtraTargetCode(code, buttonEl) {
    const ok = confirm(`${code}の追加対象登録を取り消します。よろしいですか？`);
    if (!ok) return;

    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }

    buttonEl.disabled = true;
    try {
        extraTargetsRows = extraTargetsRows.filter(r => r.code !== code);
        const content = stringifyCsv(extraTargetsRows, EXTRA_TARGETS_HEADERS);
        await commitFile(token, OWNER, MARKET_REPO, EXTRA_TARGETS_PATH, DATA_REPO_BRANCH, content, 'chore: 追加対象銘柄の登録を取り消し');
        await loadFreshnessStatus();
    } catch (error) {
        console.error(error);
        buttonEl.disabled = false;
        alert(`取り消しに失敗しました: ${error.message}`);
    }
}

// データ品質チェックの問題内訳をcontainerに描画する。
// 問題が1件以上あるときにloadFreshnessStatusから呼ばれる（チェックは手元のPCが株価を足すたびに行う。brain #-681）。
// assetTypeMapが渡された場合は、種類・内容ごとのグループ化（renderValidationIssueGroups）の1つ上に
// 内国株式／その他（ETF等）の分類階層を挟む（無ければ分類無しの従来表示にフォールバックする）。
function renderValidationIssues(container, validation, assetTypeMap) {
    if (assetTypeMap) {
        [DOMESTIC_STOCK_CATEGORY, OTHER_ASSET_CATEGORY].forEach(category => {
            const categoryIssues = validation.issues.filter(issue => classifyAssetCategory(issue.code, assetTypeMap) === category);
            if (categoryIssues.length === 0) return;
            const categoryCodeCount = new Set(categoryIssues.map(issue => issue.code)).size;
            const categoryDetail = document.createElement('details');
            categoryDetail.className = 'status-category-detail';
            const categorySummary = document.createElement('summary');
            categorySummary.textContent = `${category}（${categoryIssues.length}件・${categoryCodeCount}銘柄）`;
            categoryDetail.appendChild(categorySummary);
            renderValidationIssueGroups(categoryDetail, categoryIssues);
            container.appendChild(categoryDetail);
        });
    } else {
        renderValidationIssueGroups(container, validation.issues);
    }
}

// 問題（type+detail）ごとにグループ化して内訳<ul>をcontainerに描画する（renderValidationIssuesの内部処理）。
// 同一内容の問題は銘柄をまたいで多発しやすい（例: 特定期間の連休による欠損）ため、
// 件数付きのサマリーとしてまとめ、該当銘柄コードはExpanderの中に入れる（「更新最終日」と同じ見た目にする）。
function renderValidationIssueGroups(container, issues) {
    const groups = new Map();
    issues.forEach(issue => {
        const key = `${issue.type}::${issue.detail}`;
        if (!groups.has(key)) groups.set(key, { type: issue.type, detail: issue.detail, count: 0, codes: [] });
        const group = groups.get(key);
        group.count += 1;
        group.codes.push(issue.code);
    });
    const sortedGroups = Array.from(groups.values()).sort((a, b) => b.count - a.count);

    const list = document.createElement('ul');
    list.className = 'status-distribution';
    sortedGroups.forEach(group => {
        list.appendChild(buildExpandableListItem(`${group.count}件：${group.detail}`, group.codes));
    });
    container.appendChild(list);
}

// ===== 保有・履歴：保有銘柄（stock/holdings.csv）の手入力登録 =====
// 行単位で編集可能なテーブル（brainアプリの編集タブと同じ操作感: 一覧クリック→フォーム→新規/更新/削除）。
// 「更新」「削除」の時点ではholdingsRows（メモリ上）だけが変わり、GitHubへは反映されない。
// 「登録」を押した時点で初めてstock/holdings.csv（データリポジトリ）へコミットする。

let holdingsRows = [];          // 保有銘柄一覧（メモリ上の編集対象）
let holdingsLoaded = false;     // 一度でも読み込み（新規ファイルの場合は0件読み込み）が済んだか
let selectedHoldingId = null;   // 一覧で選択中の行ID（フォームの編集対象）
let holdingsDirty = false;      // 「読込」「保存」以降、holdingsRowsに未保存の変更が加わっているか（beforeunload警告に使用）

/** ページ離脱前に未保存の変更（holdingsDirty、または売買履歴の仮登録一覧gainsPendingRows）があれば確認ダイアログを出す。
 * どちらも「登録」を押すまでGitHubへは反映されない仕様のため、リロード・タブを閉じるだけで
 * 手動入力・CSV取込の内容が消えてしまう事故を防ぐ（gainsPendingRowsはこの後で宣言されるが、
 * このコールバックは初回読み込み完了後に発火するため参照時点では問題ない）。 */
window.addEventListener('beforeunload', (event) => {
    if (!holdingsDirty && gainsPendingRows.length === 0) return;
    event.preventDefault();
    event.returnValue = '';
});
let masterNameMapPromise = null; // 証券コード→銘柄名のMap（Promise）。セッション中は初回取得分を使い回す
let masterAssetTypeMapPromise = null; // 証券コード→asset_typeのMap（Promise）。セッション中は初回取得分を使い回す

/** master.csv を取得し、証券コード→銘柄名のMapを返す（保有銘柄一覧・入力フォームでの銘柄名表示に使用）。 */
function getMasterNameMap(token) {
    if (!masterNameMapPromise) {
        masterNameMapPromise = fetchFile(token, OWNER, MARKET_REPO, MASTER_PATH)
            .then(text => new Map(parseCsv(text).map(r => [r.code, r.name])))
            .catch(error => { masterNameMapPromise = null; throw error; });
    }
    return masterNameMapPromise;
}

/** master.csv を取得し、証券コード→asset_typeのMapを返す（データ更新ページの内国株式／その他分類に使用）。 */
function getMasterAssetTypeMap(token) {
    if (!masterAssetTypeMapPromise) {
        masterAssetTypeMapPromise = fetchFile(token, OWNER, MARKET_REPO, MASTER_PATH)
            .then(text => new Map(parseCsv(text).map(r => [r.code, r.asset_type])))
            .catch(error => { masterAssetTypeMapPromise = null; throw error; });
    }
    return masterAssetTypeMapPromise;
}

/** 証券コードをmaster.csvのasset_typeで「内国株式」「その他（ETF等）」に分類する。
 * master.csvに存在しないコードも「その他」に含める。 */
function classifyAssetCategory(code, assetTypeMap) {
    return assetTypeMap.get(code) === DOMESTIC_STOCK_CATEGORY ? DOMESTIC_STOCK_CATEGORY : OTHER_ASSET_CATEGORY;
}

/** holdingsRows内の最大id（数値部分）+1を返す（新規行のid採番用）。 */
function nextHoldingId(rows) {
    const maxId = rows.reduce((max, r) => {
        const n = parseInt(r.id, 10);
        return Number.isNaN(n) ? max : Math.max(max, n);
    }, 0);
    return maxId + 1;
}

// 一覧のカラム定義（表示順）。keyは行オブジェクトのプロパティ名（'name'のみmaster.csv解決結果の仮想プロパティ）。
// numeric: trueの列は数値として比較・ソートする。sortクリックのヘッダー描画・getFilteredHoldingsRowsのソート双方で共有する。
const HOLDINGS_TABLE_COLS = [
    { key: 'owner',      label: '所有者' },
    { key: 'broker',     label: '証券会社' },
    { key: 'account',    label: '口座区分' },
    { key: 'code',       label: 'コード' },
    { key: 'name',       label: '銘柄名' },
    { key: 'shares',     label: '株数',     numeric: true },
    { key: 'avg_cost',   label: '取得単価', numeric: true },
    // [ST-YUTAIREC] 配当＋優待の利回り（今の株価で。表示だけ。2026-12-29、brain #-698）
    { key: '_divYield',   label: '配当利回り',  numeric: true, format: r => formatPct(r._divYield) },
    { key: '_yutaiYield', label: '優待利回り',  numeric: true, format: r => formatPct(r._yutaiYield), title: r => r._yutaiTitle },
    { key: '_totalYield', label: '配当＋優待', numeric: true, format: r => formatPct(r._totalYield) },
    { key: 'updated_at', label: '最終更新日' },
];
let holdingsYieldInputs = null; // [ST-YUTAIREC] loadYutaiValueInputsの戻り値（読めるまでは利回りの列は空）

/** 利回り（％）の表示。null・NaNは空 */
function formatPct(v) {
    return Number.isFinite(v) ? `${v.toFixed(2)}%` : '';
}
const HOLDINGS_TRUNCATE_KEYS = new Set(['code', 'name']); // 長いファンド名が入りうるため省略表示する

/** 保有銘柄一覧テーブルを描画する。銘柄名はmaster.csvから解決できた場合のみ表示する（未解決でもコード自体は表示する）。
 * ヘッダークリックでの並び替え、検索欄（コード・銘柄名）による絞り込みに対応する。 */
async function renderHoldingsTable() {
    const table = document.getElementById('holdings-table');
    if (!table) return;

    const token = getTokenValue();
    let nameMap = new Map();
    if (token) {
        try { nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    }

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    HOLDINGS_TABLE_COLS.forEach(col => {
        const th = document.createElement('th');
        th.textContent = col.label + (holdingsSort.key === col.key ? (holdingsSort.dir === 1 ? ' ▲' : ' ▼') : '');
        th.classList.add('holdings-sortable-th');
        th.addEventListener('click', () => {
            holdingsSort = { key: col.key, dir: holdingsSort.key === col.key ? -holdingsSort.dir : 1 };
            renderHoldingsTable();
        });
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const rows = getFilteredHoldingsRows(nameMap);
    if (rows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = HOLDINGS_TABLE_COLS.length;
        td.className = 'empty-cell';
        td.textContent = holdingsRows.length === 0
            ? '保有銘柄が登録されていません'
            : '絞り込み条件に一致する保有銘柄がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        rows.forEach(row => {
            const tr = document.createElement('tr');
            if (String(row.id) === String(selectedHoldingId)) tr.classList.add('selected-row');

            // 最終更新日（updated_at）は2026-08-23追加のため、それ以前に登録された行は空欄になる
            HOLDINGS_TABLE_COLS.forEach(col => {
                const td = document.createElement('td');
                const text = (col.format ? col.format(row) : (col.key === 'name' ? row._name : row[col.key])) ?? '';
                if (col.title) td.title = col.title(row) || '';
                if (HOLDINGS_TRUNCATE_KEYS.has(col.key) && text.length > HOLDINGS_CODE_DISPLAY_MAX) {
                    td.textContent = text.slice(0, HOLDINGS_CODE_DISPLAY_MAX) + '…';
                    td.title = text; // 省略前の全文はホバーで確認できる
                } else {
                    td.textContent = text;
                }
                tr.appendChild(td);
            });

            tr.addEventListener('click', () => loadHoldingIntoForm(row.id));
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

// 所有者／証券会社／口座区分／検索（コード・銘柄名）の絞り込み状態（表示のみに影響。holdingsRows自体・保存内容には影響しない）
const holdingsFilters = { owner: '', broker: '', account: '', search: '' };
// 一覧の並び替え状態（表示のみに影響）。keyがnullの間は元の並び順（≒登録順）のまま。
let holdingsSort = { key: null, dir: 1 };

/** holdingsFilters・holdingsSortを適用した一覧を返す（空文字＝絞り込みなし）。表示用にmaster.csvで解決した
 * 銘柄名を`_name`として各行に付与する（検索・「銘柄名」列でのソート双方に使う。投資信託等、解決できない場合はcodeをそのまま使う）。 */
function getFilteredHoldingsRows(nameMap = new Map()) {
    const search = holdingsFilters.search.trim().toLowerCase();
    const sharesTotals = sumSharesByOwnerCode(holdingsRows); // 絞り込みの前の全行で合算する（#-699）
    let rows = holdingsRows
        .map(row => ({ ...row, _name: nameMap.get(row.code) || row.code || '', ...holdingYieldColumns(row, sharesTotals) }))
        .filter(row =>
            (!holdingsFilters.owner   || row.owner   === holdingsFilters.owner) &&
            (!holdingsFilters.broker  || row.broker  === holdingsFilters.broker) &&
            (!holdingsFilters.account || row.account === holdingsFilters.account) &&
            (!search || (row.code || '').toLowerCase().includes(search) || row._name.toLowerCase().includes(search))
        );

    if (holdingsSort.key) {
        const { key, dir } = holdingsSort;
        const numeric = HOLDINGS_TABLE_COLS.find(c => c.key === key)?.numeric;
        rows = rows.sort((a, b) => {
            const va = key === 'name' ? a._name : a[key];
            const vb = key === 'name' ? b._name : b[key];
            if (numeric && !Number.isFinite(Number(va ?? NaN)) !== !Number.isFinite(Number(vb ?? NaN))) {
                return Number.isFinite(Number(va ?? NaN)) ? -1 : 1; // 値の無い行（利回りの出ない銘柄）は向きによらず下へ
            }
            return numeric
                ? (Number(va) - Number(vb)) * dir
                : String(va || '').localeCompare(String(vb || ''), 'ja') * dir;
        });
    }
    return rows;
}

/** 所有者／証券会社／口座区分の絞り込み用<select>を、現在のholdingsRowsに実在する値から再構築する。選択中の値が引き続き有効なら維持する。 */
function renderHoldingsFilters() {
    const fillFilterSelect = (elId, field) => {
        const el = document.getElementById(elId);
        if (!el) return;

        const values = [...new Set(holdingsRows.map(r => r[field]).filter(Boolean))].sort();
        if (!values.includes(holdingsFilters[field])) holdingsFilters[field] = '';

        el.innerHTML = '';
        const allOption = document.createElement('option');
        allOption.value = '';
        allOption.textContent = 'すべて';
        el.appendChild(allOption);
        values.forEach(value => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value;
            el.appendChild(option);
        });
        el.value = holdingsFilters[field];
    };

    fillFilterSelect('holdings-filter-owner',   'owner');
    fillFilterSelect('holdings-filter-broker',  'broker');
    fillFilterSelect('holdings-filter-account', 'account');
}

['owner', 'broker', 'account'].forEach(field => {
    document.getElementById(`holdings-filter-${field}`)?.addEventListener('change', (event) => {
        holdingsFilters[field] = event.target.value;
        renderHoldingsTable();
    });
});

document.getElementById('holdings-filter-search')?.addEventListener('input', (event) => {
    holdingsFilters.search = event.target.value;
    renderHoldingsTable();
});

/** 所有者／証券会社／口座区分の入力補助（datalist）を、現在のholdingsRowsに実在する値から再構築する。 */
function renderHoldingsDatalists() {
    const fillDatalist = (elId, values) => {
        const el = document.getElementById(elId);
        if (!el) return;
        el.innerHTML = '';
        [...new Set(values.filter(Boolean))].sort().forEach(value => {
            const option = document.createElement('option');
            option.value = value;
            el.appendChild(option);
        });
    };
    fillDatalist('holdings-owner-list',   holdingsRows.map(r => r.owner));
    fillDatalist('holdings-broker-list',  holdingsRows.map(r => r.broker));
    fillDatalist('holdings-account-list', holdingsRows.map(r => r.account));
}

/** 入力フォームを新規登録モードにリセットする（所有者・証券会社・口座区分は連続入力しやすいよう既定値を残す）。 */
function clearHoldingsForm() {
    selectedHoldingId = null;
    document.getElementById('holdings-edit-id').value = '';
    document.getElementById('holdings-owner').value = defaultOwner();
    document.getElementById('holdings-broker').value = 'SBI';
    document.getElementById('holdings-account').value = '特定';
    document.getElementById('holdings-code').value = '';
    document.getElementById('holdings-code-name').textContent = '';
    document.getElementById('holdings-shares').value = '';
    document.getElementById('holdings-avg-cost').value = '';
    document.getElementById('holdings-form-title').textContent = '新規登録';
    renderHoldingsTable();
}

/** 指定idの保有銘柄を入力フォームへ読み込む（一覧クリック時）。 */
function loadHoldingIntoForm(id) {
    const row = holdingsRows.find(r => String(r.id) === String(id));
    if (!row) return;

    selectedHoldingId = row.id;
    document.getElementById('holdings-edit-id').value = row.id;
    document.getElementById('holdings-owner').value   = row.owner   || '';
    document.getElementById('holdings-broker').value  = row.broker  || '';
    document.getElementById('holdings-account').value = row.account || '';
    document.getElementById('holdings-code').value    = row.code    || '';
    document.getElementById('holdings-shares').value  = row.shares  || '';
    document.getElementById('holdings-avg-cost').value = row.avg_cost || '';
    document.getElementById('holdings-form-title').textContent = `編集（ID: ${row.id}）`;
    document.getElementById('holdings-code').dispatchEvent(new Event('input')); // 銘柄名プレビューを更新
    renderHoldingsTable();
}

/** stock/holdings.csv を読み込む（未作成の場合は0件として扱う）。 */
async function loadHoldings() {
    const listStatusEl = document.getElementById('holdings-list-status');
    const token = getTokenValue();
    if (!token) { listStatusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { listStatusEl.textContent = 'PWを入力してください。'; return; }

    listStatusEl.textContent = '読み込み中...';

    try {
        const text = await fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath());
        holdingsRows = text ? parseCsv(text) : [];
        holdingsLoaded = true;
        // [ST-YUTAIREC] 配当＋優待の利回りの列は、株価・配当・優待を読めたら後から埋める（読めなくても一覧は出す）
        loadYutaiValueInputs(token, { force: true })
            .then(inputs => { holdingsYieldInputs = inputs; renderHoldingsTable(); })
            .catch(error => console.error(error));
        holdingsDirty = false; // GitHub側の最新内容を読み込み直したため、未保存扱いをリセットする
        clearHoldingsForm();
        renderHoldingsDatalists();
        renderHoldingsFilters();
        listStatusEl.textContent = text
            ? `${holdingsRows.length}件を読み込みました。`
            : 'まだ保有銘柄が登録されていません（「登録」を押すと保存されます）。';
    } catch (error) {
        console.error(error);
        listStatusEl.textContent = `読み込みに失敗しました: ${error.message}`;
    }
}

document.getElementById('holdings-reload-btn')?.addEventListener('click', loadHoldings);

// 証券コード入力のたびに、master.csvから引ける銘柄名をプレビュー表示する
document.getElementById('holdings-code')?.addEventListener('input', async () => {
    const codeInput = document.getElementById('holdings-code');
    const nameEl = document.getElementById('holdings-code-name');
    const code = codeInput.value.trim();
    const token = getTokenValue();
    if (!code || !token) { nameEl.textContent = ''; return; }

    try {
        const nameMap = await getMasterNameMap(token);
        if (codeInput.value.trim() !== code) return; // 取得中に入力内容が変わっていたら破棄
        nameEl.textContent = nameMap.has(code) ? nameMap.get(code) : '（銘柄マスタに見つかりません）';
    } catch (error) {
        console.error(error);
        nameEl.textContent = '';
    }
});

/** フォームの入力値を検証して返す（idは含まない）。証券コード・株数が未入力ならnullを返す（アラート表示済み）。
 * updated_atはフォーム項目ではなく、呼び出し時点の日時を自動セットする（手入力での更新日時と揃える）。 */
function readHoldingsFormFields() {
    const code   = document.getElementById('holdings-code').value.trim();
    const shares = document.getElementById('holdings-shares').value.trim();
    if (!document.getElementById('holdings-owner').value.trim()) { alert('所有者を入力してください'); return null; }
    if (!code)   { alert('証券コードを入力してください'); return null; }
    if (!shares) { alert('株数を入力してください'); return null; }

    return {
        owner:   document.getElementById('holdings-owner').value.trim(),
        broker:  document.getElementById('holdings-broker').value.trim(),
        account: document.getElementById('holdings-account').value.trim(),
        code,
        shares,
        avg_cost: document.getElementById('holdings-avg-cost').value.trim(),
        updated_at: formatJstTimestamp(),
    };
}

/** 所有者×証券会社×口座区分×証券コードが一致する既存行を返す（無ければundefined）。「新規」の重複登録防止に使う。 */
function findDuplicateHoldingRow(fields) {
    return holdingsRows.find(r =>
        r.owner === fields.owner && r.broker === fields.broker &&
        r.account === fields.account && r.code === fields.code
    );
}

// 「新規」：フォームの内容を、選択中の行とは関係なく常に新しい1件として一覧へ追加する。
// 同一キー（所有者×証券会社×口座区分×コード）の行が既にある場合は、誤った二重登録を防ぐため確認を挟む
// （「更新」で既存行を更新するつもりが「新規」を押してしまうミスを想定）。
document.getElementById('holdings-new-btn')?.addEventListener('click', () => {
    const fields = readHoldingsFormFields();
    if (!fields) return;

    const duplicate = findDuplicateHoldingRow(fields);
    if (duplicate && !confirm(
        `同じ所有者・証券会社・口座区分・コードの行が既にあります（ID: ${duplicate.id}）。\n` +
        '既存行を更新したい場合は一覧からその行を選択し「更新」を使ってください。\n' +
        'このまま別行として新規追加してよろしいですか？'
    )) return;

    holdingsRows.push({ id: String(nextHoldingId(holdingsRows)), ...fields });
    holdingsDirty = true;

    clearHoldingsForm();
    renderHoldingsDatalists();
    renderHoldingsFilters();
    document.getElementById('holdings-list-status').textContent =
        `${holdingsRows.length}件（未登録の変更があります。「登録」を押すと保存されます）。`;
});

// 「更新」：一覧で選択中の行（holdings-edit-idに読み込み済み）を、フォームの内容で更新する。新規追加は行わない。
document.getElementById('holdings-apply-btn')?.addEventListener('click', () => {
    const editId = document.getElementById('holdings-edit-id').value;
    if (!editId) { alert('更新する行を一覧から選択してください（新しく登録する場合は「新規」ボタンを使ってください）'); return; }

    const fields = readHoldingsFormFields();
    if (!fields) return;

    const idx = holdingsRows.findIndex(r => String(r.id) === String(editId));
    if (idx === -1) { alert('選択中の行が見つかりませんでした。一覧から選び直してください'); return; }
    holdingsRows[idx] = { id: editId, ...fields };
    holdingsDirty = true;

    renderHoldingsTable();
    renderHoldingsDatalists();
    renderHoldingsFilters();
    document.getElementById('holdings-list-status').textContent =
        `${holdingsRows.length}件（未登録の変更があります。「登録」を押すと保存されます）。`;
});

document.getElementById('holdings-delete-btn')?.addEventListener('click', () => {
    const editId = document.getElementById('holdings-edit-id').value;
    if (!editId) { alert('削除する行を一覧から選択してください'); return; }
    if (!confirm('選択中の保有銘柄を削除します。よろしいですか？（「登録」を押すまで保存されません）')) return;

    holdingsRows = holdingsRows.filter(r => String(r.id) !== String(editId));
    holdingsDirty = true;
    clearHoldingsForm();
    renderHoldingsDatalists();
    renderHoldingsFilters();
    document.getElementById('holdings-list-status').textContent =
        `${holdingsRows.length}件（未登録の変更があります。「登録」を押すと保存されます）。`;
});

document.getElementById('holdings-save-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('holdings-save-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!isAdminMode() && !getPwValue()) { alert('PWを入力してください'); return; }
    if (!holdingsLoaded) { alert('先に一覧の「読込」を押してから登録してください（既存データを取りこぼして上書きするのを防ぐため）'); return; }

    statusEl.textContent = '保存中...';

    try {
        statusEl.textContent = await saveHoldingsToGitHub(token);
    } catch (error) {
        console.error(error);
        statusEl.textContent = `保存に失敗しました: ${error.message}`;
    }
});

/** holdingsRows全体をstock/holdings.csvへ保存し、結果の文言を返す（失敗時は例外）。データタブの「登録」と
 * TOPのまとめてアップロードの「登録」の両方から呼ぶ（2026-12-09、brain #-72で切り出し）。 */
async function saveHoldingsToGitHub(token) {
    const content = stringifyCsv(holdingsRows, HOLDINGS_HEADERS);
    await commitFile(token, OWNER, DATA_REPO, holdingsPath(), DATA_REPO_BRANCH, content, 'chore: 保有銘柄を更新');
    holdingsDirty = false; // GitHubへ反映済みになったため、未保存扱いを解除する
    document.getElementById('holdings-list-status').textContent = `${holdingsRows.length}件を読み込みました。`;
    return `登録しました（${holdingsRows.length}件）。`;
}

/** 現在のholdingsRows（絞り込み前の全件）をCSVとしてダウンロードする（バックアップ・手元確認用）。
 * stock/holdings.csvと同じ列構成（HOLDINGS_HEADERS）で書き出す。 */
document.getElementById('holdings-export-btn')?.addEventListener('click', () => {
    if (holdingsRows.length === 0) { alert('ダウンロードする保有銘柄がありません（先に「読込」を押してください）'); return; }

    const content = stringifyCsv(holdingsRows, HOLDINGS_HEADERS);
    const blob = new Blob([content], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `holdings_${formatJstTimestamp().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
});

// ===== 保有・履歴：入力方法の切り替え（手動入力／CSV入力） =====
const HOLDINGS_INPUT_MODES = ['manual', 'csv'];

function renderHoldingsInputMode(mode) {
    HOLDINGS_INPUT_MODES.forEach(m => {
        document.getElementById(`holdings-mode-${m}`)?.classList.toggle('view-btn--active', m === mode);
    });
    const manualPanel = document.getElementById('holdings-manual-panel');
    const csvPanel    = document.getElementById('holdings-csv-panel');
    if (manualPanel) manualPanel.style.display = mode === 'manual' ? '' : 'none';
    if (csvPanel)    csvPanel.style.display    = mode === 'csv'    ? '' : 'none';
}

HOLDINGS_INPUT_MODES.forEach(mode => {
    document.getElementById(`holdings-mode-${mode}`)?.addEventListener('click', () => renderHoldingsInputMode(mode));
});

// ===== 保有・履歴：CSV入力（証券会社の出力ファイルから取り込み） =====
// 取り込むと、選択した所有者×証券会社の既存行だけを置き換える（他の所有者・証券会社の行は保持する）。
// SMBC日興証券は保有銘柄が少数のため手動入力で運用し、CSVパーサーは用意していない。
const HOLDINGS_CSV_PARSERS = {
    'SBI': parseSbiHoldingsCsv,
    '楽天': parseRakutenHoldingsCsv,
};
const HOLDINGS_CSV_APP_EXPORT_KIND = 'app_export'; // CSV出力（自アプリのholdings.csv形式）を取り込む特殊種別

/** テキストがCSVではなくHTMLページである可能性を判定する（先頭の空白を除いた冒頭が `<` で始まるか、
 * html/tableタグを含むかで簡易判定）。SBI証券をiPhone（Safari）でダウンロードすると、CSVではなく
 * 見た目だけ表形式のHTMLページが「〇〇.csv.html」という拡張子で保存される場合があるため、
 * その場合に備えて誤ってCSVとして解析する前に検出する（HTML自体の取り込みは未対応。2026-08-25時点）。 */
function looksLikeHtmlNotCsv(text) {
    const head = text.trimStart().slice(0, 200).toLowerCase();
    return head.startsWith('<') || head.includes('<html') || head.includes('<table');
}

/** 証券会社CSVのバイト列を文字列にデコードする。PCからダウンロードした場合はShift-JIS（cp932）だが、
 * 2026-08-25にスマホ（楽天証券アプリ／モバイルサイト）からダウンロードしたCSVがUTF-8だったことを確認したため、
 * まずUTF-8として厳格デコード（`fatal: true`）を試し、不正なバイト列でデコードに失敗した場合のみ
 * Shift-JISとして扱う（Shift-JISの2バイト文字は正しいUTF-8のバイト列としてほぼ成立しないため、
 * この判定順序で誤判定はほぼ起きない）。 */
function decodeBrokerCsvBytes(buffer) {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
        return new TextDecoder('shift-jis').decode(buffer);
    }
}

// 証券会社の選択に応じて所有者欄の要否を切り替える（アプリのCSV出力は各行に所有者を含むため入力不要）
document.getElementById('holdings-csv-broker')?.addEventListener('change', (event) => {
    const ownerRow = document.getElementById('holdings-csv-owner-row');
    if (ownerRow) ownerRow.style.display = event.target.value === HOLDINGS_CSV_APP_EXPORT_KIND ? 'none' : '';
});

document.getElementById('holdings-csv-import-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('holdings-csv-status');
    const broker = document.getElementById('holdings-csv-broker').value;
    const owner  = document.getElementById('holdings-csv-owner').value.trim();
    const file   = document.getElementById('holdings-csv-file').files[0];

    if (!file) { alert('CSVファイルを選択してください'); return; }

    // アプリのCSV出力（3.1のCSV出力ボタンでダウンロードしたファイル）の取り込み：証券会社CSVと違い、
    // ファイル自体が所有者・証券会社・口座区分を列として持つ全件バックアップのため、部分マージではなく
    // 一覧全体をファイルの内容で置き換える（バックアップからの復元用途）。
    if (broker === HOLDINGS_CSV_APP_EXPORT_KIND) {
        if (!confirm('現在の一覧（未保存の変更を含む）を、このCSVファイルの内容ですべて置き換えます。よろしいですか？')) return;

        statusEl.textContent = '読み込み中...';
        try {
            const text = await file.text(); // 自アプリの出力はUTF-8のため、証券会社CSVと異なりShift-JISデコードは不要
            if (looksLikeHtmlNotCsv(text)) {
                statusEl.textContent = 'このファイルはCSVではなくHTML形式のようです（未対応）。CSV出力でダウンロードしたファイルをそのまま選択してください。';
                return;
            }
            const parsed = parseCsv(text);

            if (parsed.length === 0) {
                statusEl.textContent = 'CSVから保有銘柄を読み取れませんでした（CSV出力でダウンロードしたファイルか確認してください）。';
                return;
            }

            holdingsRows = parsed;
            holdingsDirty = true;

            clearHoldingsForm();
            renderHoldingsDatalists();
            renderHoldingsFilters();
            document.getElementById('holdings-csv-file').value = '';
            statusEl.textContent =
                `${parsed.length}件を読み込み、一覧全体を置き換えました` +
                `（未登録の変更があります。「登録」を押すと保存されます）。`;
        } catch (error) {
            console.error(error);
            statusEl.textContent = `取り込みに失敗しました: ${error.message}`;
        }
        return;
    }

    if (!owner) { alert('所有者を入力してください'); return; }

    const parser = HOLDINGS_CSV_PARSERS[broker];
    if (!parser) {
        statusEl.textContent = `${broker}のCSV取込は準備中です（${owner}分・ファイル「${file.name}」）。データ構造をもとに実装予定です。`;
        return;
    }

    statusEl.textContent = '読み込み中...';

    try {
        // 証券会社の出力CSVはPCからのダウンロード時はShift-JIS（cp932）だが、スマホ由来はUTF-8の場合があるため自動判定する
        const buffer = await file.arrayBuffer();
        const text = decodeBrokerCsvBytes(buffer);
        if (looksLikeHtmlNotCsv(text)) {
            statusEl.textContent =
                'このファイルはCSVではなくHTML形式のようです（未対応）。' +
                'iPhoneのSafariでダウンロードすると「.csv.html」という拡張子でHTML形式のページが保存されることがあります。' +
                'PC等でダウンロードしたCSVファイルをお試しください。';
            return;
        }
        const parsed = parser(text);

        if (parsed.length === 0) {
            statusEl.textContent = 'CSVから保有銘柄を読み取れませんでした（ファイル形式が想定と異なる可能性があります）。';
            return;
        }

        // 選択した所有者×証券会社に一致する既存行だけを置き換える（他の所有者・証券会社の行はそのまま保持）
        holdingsRows = holdingsRows.filter(r => !(r.owner === owner && r.broker === broker));
        let nextId = nextHoldingId(holdingsRows);
        const now = formatJstTimestamp();
        parsed.forEach(item => {
            holdingsRows.push({ id: String(nextId++), owner, broker, ...item, updated_at: now });
        });
        holdingsDirty = true;

        clearHoldingsForm();
        renderHoldingsDatalists();
        renderHoldingsFilters();
        document.getElementById('holdings-csv-file').value = '';
        statusEl.textContent =
            `${parsed.length}件を取り込みました（${owner} / ${broker}）。一覧全体: ${holdingsRows.length}件` +
            `（未登録の変更があります。「登録」を押すと保存されます）。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `取り込みに失敗しました: ${error.message}`;
    }
});

// ===== 保有・履歴：売買履歴（実現損益。stock/realized_gains.csv） =====
// past/(chk済)_C05_(R3)譲渡益の記録.ipynbを移植。holdings.csvと違い「積み上げるデータ」（縦持ちの取引ログ）
// のため、保存は全体洗い替えではなく「追記型マージ」にする：登録ボタンを押した時点の最新の内容を取得し直し、
// 仮登録一覧（gainsPendingRows）のうち内容が完全一致する重複行だけを除いて追記する（同一CSVの誤った二重取込を防ぐ）。
// 旧notebookが行っていた同日同銘柄の合算・対話的な競合解決（合算/上書き/スキップ）は行わない
// （縦持ちならそもそも合算不要で、対話プロンプトもブラウザでは使えないため）。

// 銘柄間で実現損益を相殺するために手で追加した調整行の証券会社名（2026-10-28、ユーザーの指示で導入）。
// 元の取引の行は書き換えず、相殺元にマイナス・相殺先にプラスの行を同じ日付で追加する（合計は変わらない）。
// 元の行を書き換えると、期間が重なる証券会社CSVの再取込みで重複判定が外れ、二重登録になるため。
const GAINS_ADJUST_BROKER = '調整';
// 銘柄別 実現損益合計のグラフで、コード・銘柄名とバーを伏せて金額だけを表示する銘柄（2026-10-28、ユーザーの指示）。
// 伏せた行はバーの長さの基準（最大値）にも含めない（他の銘柄のバーが極端に短くならないよう）。
const GAINS_MASKED_CODES = new Set(['1360']);
let realizedGainsRows = [];  // 読込済みの売買履歴一覧（stock/realized_gains.csvの内容。表示・集計専用）
let gainsPendingRows = [];   // 手動入力・CSV取込で仮登録した未保存の行（{ _pendingId, owner, broker, asset_type, code, name, date, pnl }。CSV取込分は_importKeyも持つ）

/** 仮登録一覧から、同じ取込元（_importKeyが一致する、前回のCSV取込分）の行を除いた配列と除いた件数を返す。
 * 同じCSVを2回取り込むと、2回目の分が「同日同銘柄の別取引」（出現順の重複判定）として登録されてしまうため、
 * 取込のたびに前回の同じ取込元の分を置き換える（2026-10-29、10/28に28件が二重登録された件の対策）。
 * 手動入力の行は_importKeyを持たないため対象外。売買履歴・配当履歴の両方で使う。 */
function removePendingImport(rows, importKey) {
    const kept = rows.filter(r => r._importKey !== importKey);
    return { kept, removed: rows.length - kept.length };
}

/** removePendingImportで置き換えた件数を、取込結果の文言に添える。 */
function replacedNote(removed) {
    return removed > 0 ? `（前回の同じ取込分${removed}件は置き換えました）` : '';
}
let gainsPendingSeq = 0;     // 仮登録行のUI管理用の連番（保存時に振り直す本番idとは別）

/** realizedGainsRows内の最大id（数値部分）+1を返す（新規行のid採番用）。holdingsのnextHoldingIdと同じロジック。 */
function nextGainsId(rows) {
    const maxId = rows.reduce((max, r) => {
        const n = parseInt(r.id, 10);
        return Number.isNaN(n) ? max : Math.max(max, n);
    }, 0);
    return maxId + 1;
}

/** 重複判定の基本キー（証券会社・資産種別・コード・日付・損益）。同日同銘柄で同額の取引が複数あると
 * このキーだけでは区別できない（例：同日に同じ銘柄を100株ずつ2回売買し、たまたま損益が同額だった場合）ため、
 * 実際の重複判定（gains-save-btnのクリックハンドラ）ではこのキーの「同一キーの出現順」も合わせて比較する。 */
function gainsBaseKey(row) {
    return [row.broker, row.asset_type, row.code, row.date, row.pnl].join('|');
}

/** stock/realized_gains.csv を読み込み、一覧・集計グラフを再描画する。 */
async function loadRealizedGains() {
    const listStatusEl = document.getElementById('gains-list-status');
    const token = getTokenValue();
    if (!token) { listStatusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { listStatusEl.textContent = 'PWを入力してください。'; return; }

    listStatusEl.textContent = '読込中...';
    try {
        const text = await fetchFileIfExists(token, OWNER, DATA_REPO, realizedGainsPath());
        realizedGainsRows = text ? parseCsv(text) : [];
        renderGainsLatestDates();
        renderGainsListFilters();
        await renderGainsTable();
        await renderGainsSummaryChart();
        renderGainsTrendTable();
        listStatusEl.textContent = `${realizedGainsRows.length}件を読み込みました。`;
    } catch (error) {
        console.error(error);
        listStatusEl.textContent = `読込に失敗しました: ${error.message}`;
    }
}

document.getElementById('gains-reload-btn')?.addEventListener('click', loadRealizedGains);

/** 証券会社×資産種別ごとに、記録済みの約定日の最新値を一覧表示する。次にCSVを取得する際、
 * どの日付以降を取得すればよいか（取得範囲のギャップ）を判断する目安にする
 * （4.1「更新最終日」の株価版と同じ考え方。CSV入力の「種類」プルダウンの区分と揃えている）。 */
function renderGainsLatestDates() {
    const list = document.getElementById('gains-latest-date-list');
    if (!list) return;
    list.replaceChildren();

    const latestByGroup = new Map(); // "証券会社/資産種別" -> 最新の約定日
    realizedGainsRows.forEach(r => {
        if (r.broker === GAINS_ADJUST_BROKER) return; // 調整行は証券会社のCSVの取込範囲と無関係なので出さない
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return;
        const key = `${r.broker || '不明'}（${r.asset_type || '不明'}）`;
        const current = latestByGroup.get(key);
        if (!current || r.date > current) latestByGroup.set(key, r.date);
    });

    if (latestByGroup.size === 0) {
        const li = document.createElement('li');
        li.textContent = '記録がまだありません。';
        list.appendChild(li);
        return;
    }

    [...latestByGroup.entries()].sort(([a], [b]) => a.localeCompare(b, 'ja')).forEach(([group, date]) => {
        const li = document.createElement('li');
        li.textContent = `${group}: ${date} まで記録済み`;
        list.appendChild(li);
    });
}

// 売買履歴一覧の絞り込み状態（表示のみに影響。realizedGainsRows自体・保存内容には影響しない）
const gainsListFilters = { owner: '', broker: '', start: '', end: '', search: '' };

/** gainsListFiltersを適用した一覧を返す（空文字＝絞り込みなし）。表示用の銘柄名はCSV由来のname列を使わず、
 * master.csvで解決できた名前を`_name`として各行に付与する（未解決の場合はcodeにフォールバック。holdingsの
 * `_name`と同じ考え方。検索・テーブル表示の両方に使う）。 */
function getFilteredGainsRows(nameMap = new Map()) {
    const search = gainsListFilters.search.trim().toLowerCase();
    return realizedGainsRows
        .map(r => ({ ...r, _name: nameMap.get(r.code) || r.code || '' }))
        .filter(r =>
            (!gainsListFilters.owner  || r.owner  === gainsListFilters.owner) &&
            (!gainsListFilters.broker || r.broker === gainsListFilters.broker) &&
            (!gainsListFilters.start  || r.date >= gainsListFilters.start) &&
            (!gainsListFilters.end    || r.date <= gainsListFilters.end) &&
            (!search || (r.code || '').toLowerCase().includes(search) || r._name.toLowerCase().includes(search))
        );
}

/** 所有者／証券会社の絞り込み用<select>を、現在のrealizedGainsRowsに実在する値から再構築する。
 * 選択中の値が引き続き有効なら維持する（holdingsのrenderHoldingsFiltersと同じ考え方）。 */
function renderGainsListFilters() {
    const fillFilterSelect = (elId, field) => {
        const el = document.getElementById(elId);
        if (!el) return;

        const values = [...new Set(realizedGainsRows.map(r => r[field]).filter(Boolean))].sort();
        if (!values.includes(gainsListFilters[field])) gainsListFilters[field] = '';

        el.innerHTML = '';
        const allOption = document.createElement('option');
        allOption.value = '';
        allOption.textContent = 'すべて';
        el.appendChild(allOption);
        values.forEach(value => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value;
            el.appendChild(option);
        });
        el.value = gainsListFilters[field];
    };

    fillFilterSelect('gains-list-filter-owner',  'owner');
    fillFilterSelect('gains-list-filter-broker', 'broker');
}

['owner', 'broker'].forEach(field => {
    document.getElementById(`gains-list-filter-${field}`)?.addEventListener('change', (event) => {
        gainsListFilters[field] = event.target.value;
        renderGainsTable();
    });
});
['start', 'end'].forEach(field => {
    document.getElementById(`gains-list-filter-${field}`)?.addEventListener('change', (event) => {
        gainsListFilters[field] = event.target.value;
        renderGainsTable();
    });
});
document.getElementById('gains-list-filter-search')?.addEventListener('input', (event) => {
    gainsListFilters.search = event.target.value;
    renderGainsTable();
});

/** 売買履歴一覧テーブル（読込済み・保存済みの内容）を約定日の降順で描画する。銘柄名はCSV由来のname列を使わず、
 * master.csvのnameMapで解決できた名前を表示する（外国株・投資信託はmaster.csvに載らないため未解決コードのまま
 * 表示されることが多い。holdingsと同じフォールバック）。gainsListFilters（所有者・証券会社・期間・銘柄検索）
 * による絞り込みを適用する。 */
async function renderGainsTable() {
    const table = document.getElementById('gains-table');
    if (!table) return;

    const token = getTokenValue();
    let nameMap = new Map();
    if (token) {
        try { nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    }

    const cols = ['所有者', '証券会社', '資産種別', 'コード', '銘柄名', '約定日', '実現損益（円）'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const sorted = getFilteredGainsRows(nameMap).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    if (sorted.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = realizedGainsRows.length === 0 ? '売買履歴がありません' : '絞り込み条件に一致する売買履歴がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        sorted.forEach(r => {
            const tr = document.createElement('tr');
            const values = [r.owner, r.broker, r.asset_type, r.code, r._name, r.date, Number(r.pnl).toLocaleString('ja-JP')];
            values.forEach(v => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

/** 1グループ分（プラス側／マイナス側）の横棒グラフを描画する。バーは0を左端とし、rows内の最大絶対値を
 * 基準に伸ばす（プラス・マイナスでスケールを共有しない。renderGainsSummaryChartから呼ばれる）。 */
function renderGainsBarGroup(containerId, rows, fillClass) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.replaceChildren();

    if (rows.length === 0) {
        container.textContent = '該当銘柄はありません。';
        return;
    }

    const maxAbs = Math.max(...rows.filter(r => !r.masked).map(r => Math.abs(r.total)), 1);
    rows.forEach(r => {
        const row = document.createElement('div');
        row.className = 'gains-chart-row';

        const label = document.createElement('div');
        label.className = 'gains-chart-label';
        // 伏せる銘柄（GAINS_MASKED_CODES）は、コード・銘柄名とバーを出さず金額だけを表示する
        label.textContent = r.masked ? '－' : (r.name ? `${r.code}：${r.name}` : r.code);
        label.title = label.textContent;

        const track = document.createElement('div');
        track.className = 'gains-chart-track';
        if (r.masked) track.classList.add('gains-chart-track--masked');

        if (!r.masked) {
            const fill = document.createElement('div');
            fill.className = `gains-chart-fill ${fillClass}`;
            fill.style.width = `${(Math.abs(r.total) / maxAbs) * 100}%`;
            track.appendChild(fill);
        }

        const value = document.createElement('div');
        value.className = 'gains-chart-value';
        value.textContent = Math.round(r.total).toLocaleString('ja-JP');

        row.append(label, track, value);
        container.appendChild(row);
    });
}

// 銘柄別 実現損益合計グラフの集計期間（約定日ベース、YYYY-MM-DD文字列。空文字はその方向に無制限）
const gainsSummaryFilters = { start: '', end: '' };

document.getElementById('gains-summary-start')?.addEventListener('change', (event) => {
    gainsSummaryFilters.start = event.target.value;
    renderGainsSummaryChart();
});
document.getElementById('gains-summary-end')?.addEventListener('change', (event) => {
    gainsSummaryFilters.end = event.target.value;
    renderGainsSummaryChart();
});

/** 銘柄別 実現損益合計を、旧notebook同様プラス（利益）／マイナス（損失）の2つのグラフに分けて描画する。
 * realizedGainsRows（読込済みの保存済みデータ）のうち、gainsSummaryFilters（約定日の期間）に
 * 該当する行だけを対象にする（仮登録中の未保存分は含めない。登録後に「読込」し直せば反映される）。
 * 銘柄名はCSV由来のname列を使わず、master.csvで解決できた名前を表示する（未解決はcodeにフォールバック）。 */
async function renderGainsSummaryChart() {
    const { start, end } = gainsSummaryFilters;
    const targetRows = realizedGainsRows.filter(r => {
        if (start && r.date < start) return false;
        if (end && r.date > end) return false;
        return true;
    });

    const token = getTokenValue();
    let nameMap = new Map();
    if (token) {
        try { nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    }

    renderGainsSummaryGroups(targetRows, nameMap, 'gains-summary');
    // 「相殺なし」：証券会社「調整」の相殺行を除き、実際の取引だけで集計し直す
    renderGainsSummaryGroups(targetRows.filter(r => r.broker !== GAINS_ADJUST_BROKER), nameMap, 'gains-summary-raw');
}

/** 銘柄別に合計し、プラス／マイナスの2グループを描画する（idPrefix＝'gains-summary'または'gains-summary-raw'。
 * `${idPrefix}-total-positive`・`${idPrefix}-chart-positive`等の要素に書き込む）。 */
function renderGainsSummaryGroups(targetRows, nameMap, idPrefix) {
    const totals = new Map(); // code -> { name, total }
    targetRows.forEach(r => {
        const pnl = Number(r.pnl);
        if (!Number.isFinite(pnl)) return;
        const entry = totals.get(r.code) || { name: nameMap.get(r.code) || r.code || '', total: 0 };
        entry.total += pnl;
        totals.set(r.code, entry);
    });

    const rows = [...totals.entries()].map(([code, { name, total }]) => ({ code, name, total, masked: GAINS_MASKED_CODES.has(code) }));
    const positive = rows.filter(r => r.total >= 0).sort((a, b) => b.total - a.total);
    const negative = rows.filter(r => r.total < 0).sort((a, b) => a.total - b.total);

    const sumOf = list => list.reduce((s, r) => s + r.total, 0);
    const positiveTotalEl = document.getElementById(`${idPrefix}-total-positive`);
    const negativeTotalEl = document.getElementById(`${idPrefix}-total-negative`);
    if (positiveTotalEl) positiveTotalEl.textContent = `${Math.round(sumOf(positive)).toLocaleString('ja-JP')}円`;
    if (negativeTotalEl) negativeTotalEl.textContent = `${Math.round(sumOf(negative)).toLocaleString('ja-JP')}円`;

    renderGainsBarGroup(`${idPrefix}-chart-positive`, positive, 'gains-chart-fill--positive');
    renderGainsBarGroup(`${idPrefix}-chart-negative`, negative, 'gains-chart-fill--negative');
}

// ===== 売買履歴：実現損益の推移（年別／月別） =====
// 「読込」済みのrealizedGainsRows全体（仮登録中の未保存分は含まない）を約定日の年（YYYY）または年月（YYYY-MM）で
// 集計し、利益（プラスの取引の合計）・損失（マイナスの取引の合計）・差引・差引の累計を期間の昇順で表にする。
// 銘柄別合計（renderGainsSummaryChart）と違い、取引1件ごとの符号で利益・損失に振り分ける
// （同じ銘柄で利益と損失が両方ある場合も、相殺せずにそれぞれへ計上する）。期間の絞り込みは使わない。
let gainsTrendMode = 'yearly'; // 'yearly' | 'monthly'

function renderGainsTrendTable() {
    const table = document.getElementById('gains-trend-table');
    if (!table) return;

    const groups = new Map(); // 期間文字列 -> { plus, minus }
    realizedGainsRows.forEach(r => {
        if (r.broker === GAINS_ADJUST_BROKER) return; // 相殺の調整行は差引0なので、利益・損失が水増しされないよう除く
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return;
        const pnl = Number(r.pnl);
        if (!Number.isFinite(pnl)) return;
        const key = gainsTrendMode === 'monthly' ? r.date.slice(0, 7) : r.date.slice(0, 4);
        const g = groups.get(key) || { plus: 0, minus: 0 };
        if (pnl >= 0) g.plus += pnl; else g.minus += pnl;
        groups.set(key, g);
    });

    const fmt = v => Math.round(v).toLocaleString('ja-JP');
    const cols = [gainsTrendMode === 'monthly' ? '年月' : '年', '利益', '損失', '差引', '累計'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const periods = [...groups.keys()].sort();
    if (periods.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.textContent = '売買履歴がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    }
    let cumulative = 0;
    periods.forEach(period => {
        const { plus, minus } = groups.get(period);
        const net = plus + minus;
        cumulative += net;
        const tr = document.createElement('tr');
        [[period, ''], [fmt(plus), 'gains-trend-num--positive'], [fmt(minus), minus < 0 ? 'gains-trend-num--negative' : ''],
         [fmt(net), net < 0 ? 'gains-trend-num--negative' : 'gains-trend-num--positive'],
         [fmt(cumulative), cumulative < 0 ? 'gains-trend-num--negative' : 'gains-trend-num--positive']].forEach(([text, cls], i) => {
            const td = document.createElement('td');
            td.textContent = text;
            if (i > 0) td.classList.add('gains-trend-num');
            if (cls) td.classList.add(cls);
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });

    table.replaceChildren(thead, tbody);
}

const GAINS_TREND_MODES = ['yearly', 'monthly'];
GAINS_TREND_MODES.forEach(mode => {
    document.getElementById(`gains-trend-mode-${mode}`)?.addEventListener('click', () => {
        gainsTrendMode = mode;
        GAINS_TREND_MODES.forEach(m => {
            document.getElementById(`gains-trend-mode-${m}`)?.classList.toggle('view-btn--active', m === mode);
        });
        renderGainsTrendTable();
    });
});

// ===== 売買履歴：入力方法の切り替え（手動入力／CSV入力） =====
const GAINS_INPUT_MODES = ['manual', 'csv'];

function renderGainsInputMode(mode) {
    GAINS_INPUT_MODES.forEach(m => {
        document.getElementById(`gains-mode-${m}`)?.classList.toggle('view-btn--active', m === mode);
    });
    const manualPanel = document.getElementById('gains-manual-panel');
    const csvPanel    = document.getElementById('gains-csv-panel');
    if (manualPanel) manualPanel.style.display = mode === 'manual' ? '' : 'none';
    if (csvPanel)    csvPanel.style.display    = mode === 'csv'    ? '' : 'none';
}

GAINS_INPUT_MODES.forEach(mode => {
    document.getElementById(`gains-mode-${mode}`)?.addEventListener('click', () => renderGainsInputMode(mode));
});

/** 仮登録一覧（gainsPendingRows）テーブルを描画する。行クリックではなく「削除」ボタンで個別に取り消す。 */
function renderGainsPendingTable() {
    const table = document.getElementById('gains-pending-table');
    if (!table) return;

    const cols = ['所有者', '証券会社', '資産種別', 'コード', '銘柄名', '約定日', '実現損益（円）', ''];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (gainsPendingRows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '仮登録はありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        gainsPendingRows.forEach(r => {
            const tr = document.createElement('tr');
            const values = [r.owner, r.broker, r.asset_type, r.code, r.name, r.date, Number(r.pnl).toLocaleString('ja-JP')];
            values.forEach(v => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                tr.appendChild(td);
            });
            const actionTd = document.createElement('td');
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'run-btn run-btn--danger';
            delBtn.textContent = '削除';
            delBtn.addEventListener('click', () => {
                gainsPendingRows = gainsPendingRows.filter(p => p._pendingId !== r._pendingId);
                renderGainsPendingTable();
            });
            actionTd.appendChild(delBtn);
            tr.appendChild(actionTd);
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

/** 手動入力フォームの内容をクリアする（所有者・証券会社・資産種別は連続入力しやすいよう残す）。 */
function clearGainsManualForm() {
    document.getElementById('gains-code').value = '';
    document.getElementById('gains-name').value = '';
    document.getElementById('gains-date').value = '';
    document.getElementById('gains-pnl').value = '';
}

document.getElementById('gains-add-btn')?.addEventListener('click', () => {
    const owner = document.getElementById('gains-owner').value.trim();
    const broker = document.getElementById('gains-broker').value.trim();
    const asset_type = document.getElementById('gains-asset-type').value;
    const code = document.getElementById('gains-code').value.trim();
    const name = document.getElementById('gains-name').value.trim();
    const date = document.getElementById('gains-date').value;
    const pnl = document.getElementById('gains-pnl').value.trim();

    if (!owner || !broker || !code || !date || pnl === '') { alert('所有者・証券会社・証券コード・約定日・実現損益を入力してください'); return; }

    gainsPendingRows.push({ _pendingId: ++gainsPendingSeq, owner, broker, asset_type, code, name, date, pnl: Number(pnl) });
    renderGainsPendingTable();
    clearGainsManualForm();
});

// ===== 売買履歴：CSV入力（証券会社の実現損益CSVから一括取込） =====
// 取り込んだ内容はいったんgainsPendingRowsに積むだけで、「登録」を押すまでGitHubへは反映されない。
const GAINS_CSV_PARSERS = {
    sbi_domestic: { parser: parseSbiDomesticRealizedGainsCsv, broker: 'SBI',  asset_type: '国内株式' },
    sbi_foreign:  { parser: parseSbiForeignRealizedGainsCsv,  broker: 'SBI',  asset_type: '外国株式' },
    sbi_fund:     { parser: parseSbiFundRealizedGainsCsv,     broker: 'SBI',  asset_type: '投資信託' },
    rakuten:      { parser: parseRakutenRealizedGainsCsv,     broker: '楽天', asset_type: '国内株式' },
    rakuten_fund: { parser: parseRakutenFundRealizedGainsCsv, broker: '楽天', asset_type: '投資信託' },
};

const GAINS_CSV_APP_EXPORT_KIND = 'app_export'; // CSV出力（自アプリのrealized_gains.csv形式）を取り込む特殊種別

// 種類の選択に応じて所有者欄の要否を切り替える（アプリのCSV出力は各行に所有者を含むため入力不要）
document.getElementById('gains-csv-kind')?.addEventListener('change', (event) => {
    const ownerRow = document.getElementById('gains-csv-owner-row');
    if (ownerRow) ownerRow.style.display = event.target.value === GAINS_CSV_APP_EXPORT_KIND ? 'none' : '';
});

document.getElementById('gains-csv-import-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('gains-csv-status');
    const kind  = document.getElementById('gains-csv-kind').value;
    const owner = document.getElementById('gains-csv-owner').value.trim();
    const file  = document.getElementById('gains-csv-file').files[0];

    if (!file) { alert('CSVファイルを選択してください'); return; }

    // バックアップ復元（CSV出力でダウンロードしたファイルの取り込み）：ファイル自体が所有者・証券会社・
    // 資産種別を列として持つため、証券会社CSVと違い所有者の指定は不要。仮登録一覧に積むだけなので
    // holdingsのバックアップ復元と異なり全置換ではなく、既存データとの重複は「登録」時の重複判定に委ねる。
    if (kind === GAINS_CSV_APP_EXPORT_KIND) {
        statusEl.textContent = '読み込み中...';
        try {
            const text = await file.text(); // 自アプリの出力はUTF-8のため、証券会社CSVと異なりShift-JISデコードは不要
            if (looksLikeHtmlNotCsv(text)) {
                statusEl.textContent = 'このファイルはCSVではなくHTML形式のようです（未対応）。CSV出力でダウンロードしたファイルをそのまま選択してください。';
                return;
            }
            const parsed = parseCsv(text);

            if (parsed.length === 0) {
                statusEl.textContent = 'CSVから実現損益を読み取れませんでした（CSV出力でダウンロードしたファイルか確認してください）。';
                return;
            }

            const importKey = GAINS_CSV_APP_EXPORT_KIND;
            const { kept, removed } = removePendingImport(gainsPendingRows, importKey);
            gainsPendingRows = kept;
            parsed.forEach(({ id, ...item }) => { // idは「登録」時に採番し直すため、取り込み時点では捨てる
                gainsPendingRows.push({ _pendingId: ++gainsPendingSeq, _importKey: importKey, ...item });
            });

            renderGainsPendingTable();
            document.getElementById('gains-csv-file').value = '';
            statusEl.textContent =
                `${parsed.length}件を仮登録しました${replacedNote(removed)}。「登録」を押すと保存されます` +
                `（既存の履歴と重複する分は登録時に自動的にスキップされます）。`;
        } catch (error) {
            console.error(error);
            statusEl.textContent = `取り込みに失敗しました: ${error.message}`;
        }
        return;
    }

    if (!owner) { alert('所有者を入力してください'); return; }

    const config = GAINS_CSV_PARSERS[kind];
    statusEl.textContent = '読み込み中...';

    try {
        // 証券会社の出力CSVはPCからのダウンロード時はShift-JIS（cp932）だが、スマホ由来はUTF-8の場合があるため自動判定する
        const buffer = await file.arrayBuffer();
        const text = decodeBrokerCsvBytes(buffer);
        if (looksLikeHtmlNotCsv(text)) {
            statusEl.textContent =
                'このファイルはCSVではなくHTML形式のようです（未対応）。' +
                'iPhoneのSafariでダウンロードすると「.csv.html」という拡張子でHTML形式のページが保存されることがあります。' +
                'PC等でダウンロードしたCSVファイルをお試しください。';
            return;
        }
        const parsed = config.parser(text);

        if (parsed.length === 0) {
            statusEl.textContent = 'CSVから実現損益を読み取れませんでした（ファイル形式が想定と異なる可能性があります）。';
            return;
        }

        const importKey = ['csv', owner, config.broker, config.asset_type].join('|');
        const { kept, removed } = removePendingImport(gainsPendingRows, importKey);
        gainsPendingRows = kept;
        parsed.forEach(item => {
            gainsPendingRows.push({ _pendingId: ++gainsPendingSeq, _importKey: importKey, owner, broker: config.broker, asset_type: config.asset_type, ...item });
        });

        renderGainsPendingTable();
        document.getElementById('gains-csv-file').value = '';
        statusEl.textContent = `${parsed.length}件を仮登録しました${replacedNote(removed)}。「登録」を押すと保存されます。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `取り込みに失敗しました: ${error.message}`;
    }
});

/** 現在のrealizedGainsRows（「読込」済みの保存済みデータ。仮登録中の未保存分は含まない）をCSVとしてダウンロードする
 * （バックアップ・手元確認用）。stock/realized_gains.csvと同じ列構成（REALIZED_GAINS_HEADERS）で書き出す。 */
document.getElementById('gains-export-btn')?.addEventListener('click', () => {
    if (realizedGainsRows.length === 0) { alert('ダウンロードする売買履歴がありません（先に「読込」を押してください）'); return; }

    const content = stringifyCsv(realizedGainsRows, REALIZED_GAINS_HEADERS);
    const blob = new Blob([content], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `realized_gains_${formatJstTimestamp().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
});

// ===== 売買履歴：仮登録一覧をGitHubへ保存（追記型マージ） =====
// 保存直前に最新のstock/realized_gains.csvを取得し直し、重複していない分だけ新しいidを振って追記する
// （delisted.csv/extra_targets.csv等と同様、常に最新の内容の上にマージする）。
//
// 重複判定は「基本キー（gainsBaseKey）が完全一致する行が、既存データ側に何件あるか」を基準にした
// 出現順（1件目、2件目…）比較で行う。基本キーだけで重複を判定すると、同日に同じ銘柄を複数回売買して
// たまたま損益が同額だった場合（例：100株ずつ2回売買）に2件目以降を誤って重複扱いしてしまう。
// 出現順まで含めて比較することで、「本当に複数ある同条件の取引」（基本キーの出現件数が既存より多い分＝新規）と
// 「期間が重複する再取込み」（基本キーの出現件数が既存以下＝重複）を区別できる
// （旧notebook・past/(chk済)_C05_(R3)譲渡益の記録.ipynbは、同日同銘柄を合算してから既存値と完全一致するかを
// 比較する冪等性の仕組みだったため複数取引を区別できなかったが、縦持ちログではこの出現順方式でどちらも実現できる）。
/** 仮登録一覧（gainsPendingRows）を、最新のstock/realized_gains.csvへ重複を除いて追記し、結果の文言を返す
 * （失敗時は例外）。データタブの「登録」とTOPのまとめてアップロードの「登録」の両方から呼ぶ（2026-12-09、brain #-72で切り出し）。 */
async function saveGainsPendingToGitHub(token) {
    const existingText = await fetchFileIfExists(token, OWNER, DATA_REPO, realizedGainsPath());
    const existingRows = existingText ? parseCsv(existingText) : [];

    // 重なるファイルを同じ回に2つ入れても二重にならないよう、取込元ごとに数える（2026-12-30、brain #-700。pendingMerge.jsの説明）
    let nextId = nextGainsId(existingRows);
    const { toAdd, skipped } = selectNewPendingRows(existingRows, gainsPendingRows, gainsBaseKey);
    toAdd.forEach(row => existingRows.push({ id: String(nextId++), ...row }));
    const added = toAdd.length;

    // 全件が重複のときは書き込まない（同じ内容のコミットを作らないため。2026-12-20、brain #-613の実データ確認で見つけた）
    if (added > 0) {
        const content = stringifyCsv(existingRows, REALIZED_GAINS_HEADERS);
        await commitFile(token, OWNER, DATA_REPO, realizedGainsPath(), DATA_REPO_BRANCH, content, 'chore: 売買履歴（実現損益）を追加');
    }

    gainsPendingRows = [];
    renderGainsPendingTable();
    const message = added > 0
        ? `登録しました（追加: ${added}件 / 重複スキップ: ${skipped}件 / 合計: ${existingRows.length}件）。`
        : `登録しました（追加: 0件 / 重複スキップ: ${skipped}件。すべて登録済みのため、書き込みはしていません）。`;
    document.getElementById('gains-save-status').textContent = message;
    await loadRealizedGains();
    return message;
}

document.getElementById('gains-save-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('gains-save-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!isAdminMode() && !getPwValue()) { alert('PWを入力してください'); return; }
    if (gainsPendingRows.length === 0) { alert('仮登録がありません（手動入力またはCSV取込で追加してください）'); return; }

    statusEl.textContent = '保存中...';
    try {
        statusEl.textContent = await saveGainsPendingToGitHub(token);
    } catch (error) {
        console.error(error);
        statusEl.textContent = `保存に失敗しました: ${error.message}`;
    }
});

renderGainsPendingTable();

// ===== 配当履歴：証券会社の配当CSV取込・手動記録 =====
// 売買履歴（実現損益）と全く同じ構造（一覧＋フィルタ／手動入力・CSV入力の切替／仮登録一覧→登録で
// 追記型マージ／CSV出力）を踏襲する。stock/dividend_history.csv（縦持ちの受取ログ＝積み上げるデータ）に保存し、
// 保有銘柄（洗い替え保存）とは異なり既存の履歴を残したまま新規分だけを追記する（同一内容の重複行はスキップ）。
// CSVパーサー（SBI・楽天・SMBC日興証券）は各社の出力データ構造をもとに実装予定（2026-10-08時点、未着手）で、
// 現状はどの証券会社を選んでも「準備中」の案内を表示する（保有銘柄のCSV入力と同じ段階的導入方式）。

let dividendHistoryRows = []; // 読込済みの配当履歴一覧（stock/dividend_history.csvの内容。表示・集計専用）
let dividendPendingRows = []; // 手動入力・CSV取込で仮登録した未保存の行（{ _pendingId, owner, broker, account, asset_type, code, name, date, amount, tax }）
let dividendPendingSeq = 0;   // 仮登録行のUI管理用の連番（保存時に振り直す本番idとは別）

/** dividendHistoryRows内の最大id（数値部分）+1を返す（新規行のid採番用）。nextGainsIdと同じロジック。 */
function nextDividendId(rows) {
    const maxId = rows.reduce((max, r) => {
        const n = parseInt(r.id, 10);
        return Number.isNaN(n) ? max : Math.max(max, n);
    }, 0);
    return maxId + 1;
}

/** 重複判定の基本キー（証券会社・資産種別・コード・日付・受取金額）。gainsBaseKeyと同じ考え方
 * （同日同銘柄で同額の複数回受取はこのキーだけでは区別できないため、実際の重複判定（dividend-save-btnの
 * クリックハンドラ）では同一キーの出現順も合わせて比較する）。 */
function dividendBaseKey(row) {
    return [row.broker, row.asset_type, row.code, row.date, row.amount].join('|');
}

/** stock/dividend_history.csv を読み込み、一覧を再描画する。 */
async function loadDividendHistory() {
    const listStatusEl = document.getElementById('dividend-list-status');
    const token = getTokenValue();
    if (!token) { listStatusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { listStatusEl.textContent = 'PWを入力してください。'; return; }

    listStatusEl.textContent = '読込中...';
    try {
        const text = await fetchFileIfExists(token, OWNER, DATA_REPO, dividendHistoryPath());
        dividendHistoryRows = text ? parseCsv(text) : [];
        dividendCalendarInputs = null; // 配当カレンダーの保有・予想も読み直す
        dividendYutaiRows = null;      // [ST-YUTAIREC] 配当＋優待の優待の記録も読み直す
        renderDividendLatestDates();
        renderDividendListFilters();
        await renderDividendTable();
        renderDividendTrendChart();
        listStatusEl.textContent = `${dividendHistoryRows.length}件を読み込みました。`;
    } catch (error) {
        console.error(error);
        listStatusEl.textContent = `読込に失敗しました: ${error.message}`;
    }
}

document.getElementById('dividend-reload-btn')?.addEventListener('click', loadDividendHistory);

/** 証券会社×資産種別ごとに、記録済みの受取日の最新値を一覧表示する。renderGainsLatestDatesと同じ考え方。 */
function renderDividendLatestDates() {
    const list = document.getElementById('dividend-latest-date-list');
    if (!list) return;
    list.replaceChildren();

    const latestByGroup = new Map(); // "証券会社/資産種別" -> 最新の受取日
    dividendHistoryRows.forEach(r => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return;
        const key = `${r.broker || '不明'}（${r.asset_type || '不明'}）`;
        const current = latestByGroup.get(key);
        if (!current || r.date > current) latestByGroup.set(key, r.date);
    });

    if (latestByGroup.size === 0) {
        const li = document.createElement('li');
        li.textContent = '記録がまだありません。';
        list.appendChild(li);
        return;
    }

    [...latestByGroup.entries()].sort(([a], [b]) => a.localeCompare(b, 'ja')).forEach(([group, date]) => {
        const li = document.createElement('li');
        li.textContent = `${group}: ${date} まで記録済み`;
        list.appendChild(li);
    });
}

// 配当履歴一覧の絞り込み状態（表示のみに影響。dividendHistoryRows自体・保存内容には影響しない）
const dividendListFilters = { owner: '', broker: '', start: '', end: '', search: '' };

/** dividendListFiltersを適用した一覧を返す（空文字＝絞り込みなし）。getFilteredGainsRowsと同じ考え方。 */
function getFilteredDividendRows(nameMap = new Map()) {
    const search = dividendListFilters.search.trim().toLowerCase();
    return dividendHistoryRows
        .map(r => ({ ...r, _name: nameMap.get(r.code) || r.code || '' }))
        .filter(r =>
            (!dividendListFilters.owner  || r.owner  === dividendListFilters.owner) &&
            (!dividendListFilters.broker || r.broker === dividendListFilters.broker) &&
            (!dividendListFilters.start  || r.date >= dividendListFilters.start) &&
            (!dividendListFilters.end    || r.date <= dividendListFilters.end) &&
            (!search || (r.code || '').toLowerCase().includes(search) || r._name.toLowerCase().includes(search))
        );
}

/** 所有者／証券会社の絞り込み用<select>を、現在のdividendHistoryRowsに実在する値から再構築する。
 * renderGainsListFiltersと同じ考え方。 */
function renderDividendListFilters() {
    const fillFilterSelect = (elId, field) => {
        const el = document.getElementById(elId);
        if (!el) return;

        const values = [...new Set(dividendHistoryRows.map(r => r[field]).filter(Boolean))].sort();
        if (!values.includes(dividendListFilters[field])) dividendListFilters[field] = '';

        el.innerHTML = '';
        const allOption = document.createElement('option');
        allOption.value = '';
        allOption.textContent = 'すべて';
        el.appendChild(allOption);
        values.forEach(value => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = value;
            el.appendChild(option);
        });
        el.value = dividendListFilters[field];
    };

    fillFilterSelect('dividend-list-filter-owner',  'owner');
    fillFilterSelect('dividend-list-filter-broker', 'broker');
}

['owner', 'broker'].forEach(field => {
    document.getElementById(`dividend-list-filter-${field}`)?.addEventListener('change', (event) => {
        dividendListFilters[field] = event.target.value;
        renderDividendTable();
        if (field === 'owner' && dividendTrendMode === 'yutai') renderDividendYutai(); // [ST-YUTAIREC] 配当＋優待も所有者に合わせる
    });
});
['start', 'end'].forEach(field => {
    document.getElementById(`dividend-list-filter-${field}`)?.addEventListener('change', (event) => {
        dividendListFilters[field] = event.target.value;
        renderDividendTable();
    });
});
document.getElementById('dividend-list-filter-search')?.addEventListener('input', (event) => {
    dividendListFilters.search = event.target.value;
    renderDividendTable();
});

/** 配当履歴一覧テーブル（読込済み・保存済みの内容）を受取日の降順で描画する。renderGainsTableと同じ考え方
 * （銘柄名はCSV由来のname列を使わず、master.csvのnameMapで解決できた名前を表示する）。 */
async function renderDividendTable() {
    const table = document.getElementById('dividend-table');
    if (!table) return;

    const token = getTokenValue();
    let nameMap = new Map();
    if (token) {
        try { nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    }

    const cols = ['所有者', '証券会社', '口座区分', '資産種別', 'コード', '銘柄名', '受取日', '受取金額（円）', '税額（円）'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const sorted = getFilteredDividendRows(nameMap).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

    if (sorted.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = dividendHistoryRows.length === 0 ? '配当履歴がありません' : '絞り込み条件に一致する配当履歴がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        sorted.forEach(r => {
            const tr = document.createElement('tr');
            const values = [
                r.owner, r.broker, r.account, r.asset_type, r.code, r._name, r.date,
                Number(r.amount).toLocaleString('ja-JP'), Number(r.tax || 0).toLocaleString('ja-JP'),
            ];
            values.forEach(v => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

// ===== 配当履歴：受取金額の推移（年別／月別） =====
// 「読込」済みのdividendHistoryRows全体（仮登録中の未保存分は含まない）を対象に年別・月別で集計する。
// 配当は常に正の値のため、売買履歴のようなプラス/マイナス2分割は不要で、renderGainsBarGroup
// （単一方向の横棒グラフ。rowsは{code, name, total}形式）をそのまま流用する（nameを空文字にし、
// codeに期間文字列を入れることでラベルとして表示させる）。
let dividendTrendMode = 'yearly'; // 'yearly' | 'monthly' | 'calendar' | 'yutai'

function renderDividendTrendChart() {
    const isCalendar = dividendTrendMode === 'calendar';
    const isYutai = dividendTrendMode === 'yutai';
    document.getElementById('dividend-trend-chart').style.display = isCalendar || isYutai ? 'none' : '';
    document.getElementById('dividend-calendar-panel').style.display = isCalendar ? '' : 'none';
    document.getElementById('dividend-yutai-panel').style.display = isYutai ? '' : 'none';
    if (isCalendar) { renderDividendCalendar(); return; }
    if (isYutai) { renderDividendYutai(); return; }
    const groups = new Map(); // 期間文字列（YYYY or YYYY-MM） -> 合計受取金額
    dividendHistoryRows.forEach(r => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return;
        const amount = Number(r.amount);
        if (!Number.isFinite(amount)) return;
        const key = dividendTrendMode === 'monthly' ? r.date.slice(0, 7) : r.date.slice(0, 4);
        groups.set(key, (groups.get(key) || 0) + amount);
    });

    // 時系列の推移として読めるよう、価値の大小ではなく期間の昇順（古い→新しい）で並べる
    // （renderGainsBarGroupは渡された順にそのまま描画するため、ここで並び替えておく）。
    const rows = [...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([period, total]) => ({ code: period, name: '', total }));

    renderGainsBarGroup('dividend-trend-chart', rows, 'gains-chart-fill--positive');
}

const DIVIDEND_TREND_MODES = ['yearly', 'monthly', 'calendar', 'yutai'];
DIVIDEND_TREND_MODES.forEach(mode => {
    document.getElementById(`dividend-trend-mode-${mode}`)?.addEventListener('click', () => {
        dividendTrendMode = mode;
        DIVIDEND_TREND_MODES.forEach(m => {
            document.getElementById(`dividend-trend-mode-${m}`)?.classList.toggle('view-btn--active', m === mode);
        });
        renderDividendTrendChart();
    });
});

// ===== [ST-DIVCAL] 配当履歴：配当カレンダー（2026-12-17、brain #-596。方針は office/works/261217_配当カレンダー.md） =====
// 過去12か月の実績（読込済みのdividendHistoryRows）と、今月から先12か月の予定を月ごとに並べる。予定の計算は
// modules/dividendCalendar.js。保有・年間1株配当・決算月・銘柄マスタは、カレンダーを開いたときに1回だけ読む
// （配当履歴の「読込」で読み直す）。
const DIVIDEND_TAX_RATE = 0.20315;          // 特定口座の源泉徴収（所得税15.315%＋住民税5%）
const DIVIDEND_TAX_FREE_ACCOUNTS = ['NISA'];
let dividendCalendarInputs = null;           // { holdingsRows, dividendPickMap, calendarMap, masterMap }
let dividendCalendarLoading = null;          // 読込中のPromise（二重に読まないため）
let dividendCalendarOwner = 'all';
let dividendCalendarOpenYm = null;           // 中身を開いている月

async function loadDividendCalendarInputs() {
    const token = getTokenValue();
    const [holdingsText, dividendsText, calendarText, masterText] = await Promise.all([
        fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath()),
        fetchFileIfExists(token, OWNER, MARKET_REPO, DIVIDENDS_PATH),
        fetchFileIfExists(token, OWNER, MARKET_REPO, DIV_CALENDAR_PATH).catch(() => null),
        fetchFile(token, OWNER, MARKET_REPO, MASTER_PATH),
    ]);
    const rowsOf = text => (text ? parseCsv(text) : []);
    // 年間1株配当はTOPの「今の資産」と同じ採用ルール（予想優先。年度は昨年〜来年だけ）
    const yearWindow = getDividendYearWindow();
    const dividendPickMap = new Map([...buildDividendPickMap(rowsOf(dividendsText))].filter(([, d]) => yearWindow.includes(d.year)));
    return {
        holdingsRows: rowsOf(holdingsText),
        dividendPickMap,
        calendarMap: new Map(rowsOf(calendarText).map(r => [r.code, r])),
        masterMap: new Map(parseCsv(masterText).map(r => [r.code, r])),
        hasCalendarFile: Boolean(calendarText),
    };
}

async function renderDividendCalendar() {
    const statusEl = document.getElementById('dividend-calendar-status');
    if (!getTokenValue()) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!dividendCalendarInputs) {
        statusEl.textContent = '保有銘柄と配当の予想を読み込み中...';
        try {
            dividendCalendarLoading = dividendCalendarLoading || loadDividendCalendarInputs();
            dividendCalendarInputs = await dividendCalendarLoading;
        } catch (error) {
            console.error(error);
            statusEl.textContent = `読込に失敗しました: ${error.message}`;
            return;
        } finally {
            dividendCalendarLoading = null;
        }
        if (dividendTrendMode !== 'calendar') return;
    }
    const inputs = dividendCalendarInputs;
    const owners = [...new Set(inputs.holdingsRows.map(r => r.owner).filter(Boolean))].sort();
    if (dividendCalendarOwner !== 'all' && !owners.includes(dividendCalendarOwner)) dividendCalendarOwner = 'all';
    renderDividendCalendarOwnerButtons(owners);

    const currentYm = formatJstTimestamp().slice(0, 7);
    const cal = buildDividendCalendar(inputs.holdingsRows, dividendHistoryRows, inputs.dividendPickMap, inputs.calendarMap,
        inputs.masterMap, { currentYm, owner: dividendCalendarOwner, taxRate: DIVIDEND_TAX_RATE, taxFreeAccounts: DIVIDEND_TAX_FREE_ACCOUNTS });
    const yen = n => Math.round(n).toLocaleString('ja-JP');
    statusEl.textContent = `予定の年間合計 ${yen(cal.planNet)}円（税引後の見込み。税引前 ${yen(cal.planGross)}円）・月平均 ${yen(cal.planAverage)}円。`
        + `過去12か月の実績 ${yen(cal.actualTotal)}円。`
        + (inputs.hasCalendarFile ? '' : '決算月のファイル（div_calendar.csv）がまだ無いため、実績の無い銘柄は「予定なし」になります。');
    renderDividendCalendarTable(cal);

    const notes = [];
    if (!dividendHistoryRows.length) notes.push('配当履歴が読み込まれていません（0件）。実績が0円になり、入金月はすべて決算月からの推定になります。上の「読込」を押してください。');
    if (cal.ownersWithoutHistory.length) notes.push(`${cal.ownersWithoutHistory.join('・')}の実績は未記録です（予定だけ出しています）。`);
    notes.push('「少」の印は、予定が12か月の平均の半分に満たない月です。月を押すと、どの銘柄がいくら入るかを開きます。');
    notes.push('予定は「株数×年間1株配当（今期の予想を優先）」で、特定口座は約20%の税を引いています。入金月は過去2年の実績の月、無ければ決算月の3か月後（期末）・9か月後（中間）です。');
    if (cal.unplanned.length) {
        notes.push(`予定なし：${cal.unplanned.map(u => `${u.name}（${u.owner}、${u.reason}）`).join('、')}`);
    }
    if (cal.excluded.length) notes.push(`外したもの（投資信託）：${[...new Set(cal.excluded.map(e => e.name))].join('、')}`);
    const notesEl = document.getElementById('dividend-calendar-notes');
    notesEl.replaceChildren(...notes.map(text => {
        const li = document.createElement('li');
        li.textContent = text;
        return li;
    }));
}

function renderDividendCalendarOwnerButtons(owners) {
    const box = document.getElementById('dividend-calendar-owner');
    const choices = [['all', '全員'], ...owners.map(o => [o, o])];
    box.replaceChildren(...choices.map(([value, label]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'view-btn' + (value === dividendCalendarOwner ? ' view-btn--active' : '');
        btn.textContent = label;
        btn.addEventListener('click', () => {
            dividendCalendarOwner = value;
            renderDividendCalendar();
        });
        return btn;
    }));
}

function renderDividendCalendarTable(cal) {
    const table = document.getElementById('dividend-calendar-table');
    const max = Math.max(1, ...cal.months.map(m => Math.max(m.actual || 0, m.plan || 0)));
    const yen = n => (n == null ? '' : Math.round(n).toLocaleString('ja-JP'));
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    ['月', '実績', '予定', ''].forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);
    const tbody = document.createElement('tbody');
    // 新しい月が上（先の予定→今月→過去の実績）。今月の行は太字
    [...cal.months].reverse().forEach(m => {
        const tr = document.createElement('tr');
        tr.className = 'divcal-row' + (m.thin ? ' divcal-row--thin' : '') + (!m.isPast && !m.isFuture ? ' divcal-row--current' : '');
        const monthTd = document.createElement('td');
        monthTd.textContent = `${m.ym}${!m.isPast && !m.isFuture ? '（今月）' : ''}${m.thin ? ' 少' : ''}`;
        const actualTd = document.createElement('td');
        actualTd.className = 'gains-trend-num';
        actualTd.textContent = yen(m.actual);
        const planTd = document.createElement('td');
        planTd.className = 'gains-trend-num';
        planTd.textContent = yen(m.plan);
        const barTd = document.createElement('td');
        barTd.className = 'divcal-bar-cell';
        [['actual', m.actual], ['plan', m.plan]].forEach(([kind, value]) => {
            if (value == null) return;
            const track = document.createElement('div');
            track.className = 'divcal-track';
            const fill = document.createElement('div');
            fill.className = `divcal-fill divcal-fill--${kind}`;
            fill.style.width = `${(value / max) * 100}%`;
            track.appendChild(fill);
            barTd.appendChild(track);
        });
        tr.append(monthTd, actualTd, planTd, barTd);
        tr.addEventListener('click', () => {
            dividendCalendarOpenYm = dividendCalendarOpenYm === m.ym ? null : m.ym;
            renderDividendCalendarTable(cal);
        });
        tbody.appendChild(tr);
        if (dividendCalendarOpenYm === m.ym) tbody.appendChild(buildDividendCalendarDetailRow(m));
    });
    table.replaceChildren(thead, tbody);
}

/** 開いた月の中身（予定と実績の銘柄ごとの金額）を1行にまとめる。 */
function buildDividendCalendarDetailRow(m) {
    const tr = document.createElement('tr');
    tr.className = 'divcal-detail';
    const td = document.createElement('td');
    td.colSpan = 4;
    const yen = n => Math.round(n).toLocaleString('ja-JP');
    const section = (title, items, withBasis) => {
        const p = document.createElement('p');
        p.className = 'divcal-detail-title';
        p.textContent = title;
        const ul = document.createElement('ul');
        ul.className = 'divcal-detail-list';
        if (!items.length) {
            const li = document.createElement('li');
            li.textContent = 'なし';
            ul.appendChild(li);
        }
        items.forEach(item => {
            const li = document.createElement('li');
            li.textContent = `${item.code} ${item.name}：${yen(item.amount)}円` + (withBasis ? `（${item.basis}）` : '');
            ul.appendChild(li);
        });
        return [p, ul];
    };
    if (m.plan != null) td.append(...section('予定（税引後の見込み）', m.planItems, true));
    if (m.actual != null) td.append(...section('実績', m.actualItems, false));
    tr.appendChild(td);
    tr.addEventListener('click', e => e.stopPropagation());
    return tr;
}

// ===== 配当履歴：入力方法の切り替え（手動入力／CSV入力） =====
const DIVIDEND_INPUT_MODES = ['manual', 'csv'];

function renderDividendInputMode(mode) {
    DIVIDEND_INPUT_MODES.forEach(m => {
        document.getElementById(`dividend-mode-${m}`)?.classList.toggle('view-btn--active', m === mode);
    });
    const manualPanel = document.getElementById('dividend-manual-input-panel');
    const csvPanel    = document.getElementById('dividend-csv-panel');
    if (manualPanel) manualPanel.style.display = mode === 'manual' ? '' : 'none';
    if (csvPanel)    csvPanel.style.display    = mode === 'csv'    ? '' : 'none';
}

DIVIDEND_INPUT_MODES.forEach(mode => {
    document.getElementById(`dividend-mode-${mode}`)?.addEventListener('click', () => renderDividendInputMode(mode));
});

/** 仮登録一覧（dividendPendingRows）テーブルを描画する。renderGainsPendingTableと同じ考え方
 * （行クリックではなく「削除」ボタンで個別に取り消す）。 */
function renderDividendPendingTable() {
    const table = document.getElementById('dividend-pending-table');
    if (!table) return;

    const cols = ['所有者', '証券会社', '口座区分', '資産種別', 'コード', '銘柄名', '受取日', '受取金額（円）', '税額（円）', ''];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (dividendPendingRows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '仮登録はありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        dividendPendingRows.forEach(r => {
            const tr = document.createElement('tr');
            const values = [
                r.owner, r.broker, r.account, r.asset_type, r.code, r.name, r.date,
                Number(r.amount).toLocaleString('ja-JP'), Number(r.tax || 0).toLocaleString('ja-JP'),
            ];
            values.forEach(v => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                tr.appendChild(td);
            });
            const actionTd = document.createElement('td');
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'run-btn run-btn--danger';
            delBtn.textContent = '削除';
            delBtn.addEventListener('click', () => {
                dividendPendingRows = dividendPendingRows.filter(p => p._pendingId !== r._pendingId);
                renderDividendPendingTable();
            });
            actionTd.appendChild(delBtn);
            tr.appendChild(actionTd);
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

/** 手動入力フォームの内容をクリアする（所有者・証券会社・口座区分・資産種別は連続入力しやすいよう残す）。 */
function clearDividendManualForm() {
    document.getElementById('dividend-code').value = '';
    document.getElementById('dividend-name').value = '';
    document.getElementById('dividend-date').value = '';
    document.getElementById('dividend-amount').value = '';
    document.getElementById('dividend-tax').value = '0';
}

document.getElementById('dividend-add-btn')?.addEventListener('click', () => {
    const owner = document.getElementById('dividend-owner').value.trim();
    const broker = document.getElementById('dividend-broker').value.trim();
    const account = document.getElementById('dividend-account').value.trim();
    const asset_type = document.getElementById('dividend-asset-type').value;
    const code = document.getElementById('dividend-code').value.trim();
    const name = document.getElementById('dividend-name').value.trim();
    const date = document.getElementById('dividend-date').value;
    const amount = document.getElementById('dividend-amount').value.trim();
    const tax = document.getElementById('dividend-tax').value.trim();

    if (!owner || !broker || !code || !date || amount === '') { alert('所有者・証券会社・証券コード・受取日・受取金額を入力してください'); return; }

    dividendPendingRows.push({
        _pendingId: ++dividendPendingSeq,
        owner, broker, account, asset_type, code, name, date,
        amount: Number(amount), tax: Number(tax || 0),
    });
    renderDividendPendingTable();
    clearDividendManualForm();
});

// ===== 配当履歴：CSV入力（証券会社の配当CSVから一括取込） =====
// 取り込んだ内容はいったんdividendPendingRowsに積むだけで、「登録」を押すまでGitHubへは反映されない。
// HOLDINGS_CSV_PARSERSと同じ「未実装の証券会社は空のまま＝準備中表示」パターン（brokerCsv.jsへの実装が
// 済んだら、ここにbroker名→パーサー関数のエントリを追加するだけで取込めるようになる）。SBI証券は実データ
// （2026-10-09提供）を確認して実装済み。楽天証券も実データ（2026-10-15提供）を確認して実装済み。
// SMBC日興証券は未着手（実データ未提供のため）。
const DIVIDEND_CSV_PARSERS = {
    'SBI': parseSbiDividendCsv,
    '楽天': parseRakutenDividendCsv,
};
const DIVIDEND_CSV_APP_EXPORT_KIND = 'app_export'; // CSV出力（自アプリのdividend_history.csv形式）を取り込む特殊種別

// 証券会社の選択に応じて所有者欄の要否を切り替える（アプリのCSV出力は各行に所有者を含むため入力不要）
document.getElementById('dividend-csv-broker')?.addEventListener('change', (event) => {
    const ownerRow = document.getElementById('dividend-csv-owner-row');
    if (ownerRow) ownerRow.style.display = event.target.value === DIVIDEND_CSV_APP_EXPORT_KIND ? 'none' : '';
});

document.getElementById('dividend-csv-import-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('dividend-csv-status');
    const broker = document.getElementById('dividend-csv-broker').value;
    const owner  = document.getElementById('dividend-csv-owner').value.trim();
    const file   = document.getElementById('dividend-csv-file').files[0];

    if (!file) { alert('CSVファイルを選択してください'); return; }

    // バックアップ復元（CSV出力でダウンロードしたファイルの取り込み）：仮登録一覧に積むだけなので、
    // holdingsのバックアップ復元と異なり全置換ではなく、既存データとの重複は「登録」時の重複判定に委ねる。
    if (broker === DIVIDEND_CSV_APP_EXPORT_KIND) {
        statusEl.textContent = '読み込み中...';
        try {
            const text = await file.text(); // 自アプリの出力はUTF-8のため、証券会社CSVと異なりShift-JISデコードは不要
            if (looksLikeHtmlNotCsv(text)) {
                statusEl.textContent = 'このファイルはCSVではなくHTML形式のようです（未対応）。CSV出力でダウンロードしたファイルをそのまま選択してください。';
                return;
            }
            const parsed = parseCsv(text);

            if (parsed.length === 0) {
                statusEl.textContent = 'CSVから配当履歴を読み取れませんでした（CSV出力でダウンロードしたファイルか確認してください）。';
                return;
            }

            const importKey = DIVIDEND_CSV_APP_EXPORT_KIND;
            const { kept, removed } = removePendingImport(dividendPendingRows, importKey);
            dividendPendingRows = kept;
            parsed.forEach(({ id, ...item }) => { // idは「登録」時に採番し直すため、取り込み時点では捨てる
                dividendPendingRows.push({ _pendingId: ++dividendPendingSeq, _importKey: importKey, ...item });
            });

            renderDividendPendingTable();
            document.getElementById('dividend-csv-file').value = '';
            statusEl.textContent =
                `${parsed.length}件を仮登録しました${replacedNote(removed)}。「登録」を押すと保存されます` +
                `（既存の履歴と重複する分は登録時に自動的にスキップされます）。`;
        } catch (error) {
            console.error(error);
            statusEl.textContent = `取り込みに失敗しました: ${error.message}`;
        }
        return;
    }

    if (!owner) { alert('所有者を入力してください'); return; }

    const parser = DIVIDEND_CSV_PARSERS[broker];
    if (!parser) {
        statusEl.textContent = `${broker}のCSV取込は準備中です（${owner}分・ファイル「${file.name}」）。データ構造をもとに実装予定です。`;
        return;
    }

    statusEl.textContent = '読み込み中...';
    try {
        // 証券会社の出力CSVはPCからのダウンロード時はShift-JIS（cp932）だが、スマホ由来はUTF-8の場合があるため自動判定する
        const buffer = await file.arrayBuffer();
        const text = decodeBrokerCsvBytes(buffer);
        if (looksLikeHtmlNotCsv(text)) {
            statusEl.textContent =
                'このファイルはCSVではなくHTML形式のようです（未対応）。' +
                'iPhoneのSafariでダウンロードすると「.csv.html」という拡張子でHTML形式のページが保存されることがあります。' +
                'PC等でダウンロードしたCSVファイルをお試しください。';
            return;
        }
        const parsed = parser(text);

        if (parsed.length === 0) {
            statusEl.textContent = 'CSVから配当履歴を読み取れませんでした（ファイル形式が想定と異なる可能性があります）。';
            return;
        }

        const importKey = ['csv', owner, broker].join('|');
        const { kept, removed } = removePendingImport(dividendPendingRows, importKey);
        dividendPendingRows = kept;
        parsed.forEach(item => {
            dividendPendingRows.push({ _pendingId: ++dividendPendingSeq, _importKey: importKey, owner, broker, ...item });
        });

        renderDividendPendingTable();
        document.getElementById('dividend-csv-file').value = '';
        statusEl.textContent = `${parsed.length}件を仮登録しました${replacedNote(removed)}。「登録」を押すと保存されます。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `取り込みに失敗しました: ${error.message}`;
    }
});

/** 現在のdividendHistoryRows（「読込」済みの保存済みデータ。仮登録中の未保存分は含まない）をCSVとしてダウンロードする
 * （バックアップ・手元確認用）。stock/dividend_history.csvと同じ列構成（DIVIDEND_HISTORY_HEADERS）で書き出す。 */
document.getElementById('dividend-export-btn')?.addEventListener('click', () => {
    if (dividendHistoryRows.length === 0) { alert('ダウンロードする配当履歴がありません（先に「読込」を押してください）'); return; }

    const content = stringifyCsv(dividendHistoryRows, DIVIDEND_HISTORY_HEADERS);
    const blob = new Blob([content], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dividend_history_${formatJstTimestamp().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
});

// ===== 配当履歴：仮登録一覧をGitHubへ保存（追記型マージ） =====
// 保存直前に最新のstock/dividend_history.csvを取得し直し、重複していない分だけ新しいidを振って追記する
// （realized_gainsの保存ロジックと同じ、出現順まで含めた重複判定。gainsBaseKeyの説明を参照）。
/** 仮登録一覧（dividendPendingRows）を、最新のstock/dividend_history.csvへ重複を除いて追記し、結果の文言を返す
 * （失敗時は例外）。saveGainsPendingToGitHubと同じ形（2026-12-09、brain #-72で切り出し）。 */
async function saveDividendPendingToGitHub(token) {
    const existingText = await fetchFileIfExists(token, OWNER, DATA_REPO, dividendHistoryPath());
    const existingRows = existingText ? parseCsv(existingText) : [];

    // 売買履歴と同じく、取込元ごとに数える（2026-12-30、brain #-700。pendingMerge.jsの説明）
    let nextId = nextDividendId(existingRows);
    const { toAdd, skipped } = selectNewPendingRows(existingRows, dividendPendingRows, dividendBaseKey);
    toAdd.forEach(row => existingRows.push({ id: String(nextId++), ...row }));
    const added = toAdd.length;

    // 全件が重複のときは書き込まない（売買履歴と同じ。2026-12-30、brain #-700）
    if (added > 0) {
        const content = stringifyCsv(existingRows, DIVIDEND_HISTORY_HEADERS);
        await commitFile(token, OWNER, DATA_REPO, dividendHistoryPath(), DATA_REPO_BRANCH, content, 'chore: 配当履歴を追加');
    }

    dividendPendingRows = [];
    renderDividendPendingTable();
    const message = added > 0
        ? `登録しました（追加: ${added}件 / 重複スキップ: ${skipped}件 / 合計: ${existingRows.length}件）。`
        : `登録しました（追加: 0件 / 重複スキップ: ${skipped}件。すべて登録済みのため、書き込みはしていません）。`;
    document.getElementById('dividend-save-status').textContent = message;
    await loadDividendHistory();
    return message;
}

document.getElementById('dividend-save-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('dividend-save-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!isAdminMode() && !getPwValue()) { alert('PWを入力してください'); return; }
    if (dividendPendingRows.length === 0) { alert('仮登録がありません（手動入力またはCSV取込で追加してください）'); return; }

    statusEl.textContent = '保存中...';
    try {
        statusEl.textContent = await saveDividendPendingToGitHub(token);
    } catch (error) {
        console.error(error);
        statusEl.textContent = `保存に失敗しました: ${error.message}`;
    }
});

renderDividendPendingTable();

// ===== [ST-UPLOAD] TOP：まとめてアップロード（2026-12-09、brain #-72） =====
// 複数のCSVを選ぶと、中身（列の見出し）で種類を判定（detectBrokerCsvKind）し、保有銘柄はholdingsRowsの
// 「所有者×証券会社」を置き換え、売買履歴・配当履歴は各仮登録一覧に積む（データタブのCSV入力と同じ置き場）。
// 「登録」で、変更のあったものだけをデータタブの保存処理（save*ToGitHub）で保存する。
// 計画書：app_data/docs/stock/261209_まとめてアップロード.md
const UPLOAD_KINDS = {
    sbi_holdings:     { label: 'SBI 保有銘柄',            target: 'holdings', broker: 'SBI',  parser: parseSbiHoldingsCsv },
    rakuten_holdings: { label: '楽天 保有銘柄',           target: 'holdings', broker: '楽天', parser: parseRakutenHoldingsCsv },
    sbi_domestic:     { label: 'SBI 譲渡益（国内株式）',  target: 'gains' },
    sbi_foreign:      { label: 'SBI 譲渡益（外国株式）',  target: 'gains' },
    sbi_fund:         { label: 'SBI 譲渡益（投資信託）',  target: 'gains' },
    rakuten:          { label: '楽天 譲渡益（国内株式）', target: 'gains' },
    rakuten_fund:     { label: '楽天 譲渡益（投資信託）', target: 'gains' },
    sbi_dividend:     { label: 'SBI 配当',                target: 'dividend', broker: 'SBI' },
    rakuten_dividend: { label: '楽天 配当',               target: 'dividend', broker: '楽天' },
    app_gains:        { label: 'アプリの出力（売買履歴）', target: 'gains', appExport: true },
    app_dividend:     { label: 'アプリの出力（配当履歴）', target: 'dividend', appExport: true },
    app_holdings:     { label: 'アプリの出力（保有銘柄）', target: 'holdings', appExport: true },
};
const UPLOAD_TARGET_LABELS = { holdings: '保有銘柄', gains: '売買履歴', dividend: '配当履歴' };
let uploadResults = []; // 直近の「読込」の結果（{ fileName, kindLabel, count, targetLabel, note }）

function renderUploadResultTable() {
    const table = document.getElementById('upload-result-table');
    if (!table) return;
    table.innerHTML = '';
    if (uploadResults.length === 0) return;

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    ['ファイル', '種類', '件数', '更新先', 'メモ'].forEach(c => { const th = document.createElement('th'); th.textContent = c; hRow.appendChild(th); });
    thead.appendChild(hRow);
    const tbody = document.createElement('tbody');
    uploadResults.forEach(r => {
        const tr = document.createElement('tr');
        [r.fileName, r.kindLabel, r.count === '' ? '' : String(r.count), r.targetLabel, r.note].forEach(v => {
            const td = document.createElement('td'); td.textContent = v; tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    table.append(thead, tbody);
}

/** 1ファイル分を判定・取り込みし、結果の1行を返す（取り込み先はholdingsRows／gainsPendingRows／dividendPendingRows）。 */
function importUploadedText(fileName, text, owner, holdingsBrokersThisRound) {
    const result = { fileName, kindLabel: '', count: '', targetLabel: '', note: '' };
    if (looksLikeHtmlNotCsv(text)) {
        result.kindLabel = '読めません';
        result.note = 'CSVではなくHTML形式です（iPhoneのSafariで落とした「.csv.html」など）。PCで落としたCSVをお使いください。';
        return result;
    }
    const kind = detectBrokerCsvKind(text);
    const def = kind ? UPLOAD_KINDS[kind] : null;
    if (!def) {
        result.kindLabel = '判定できず';
        result.note = '対応している形式ではありません（取り込んでいません）。';
        return result;
    }
    result.kindLabel = def.label;
    result.targetLabel = UPLOAD_TARGET_LABELS[def.target];

    if (kind === 'app_holdings') {
        result.note = '一覧全体の置き換えになるため取り込んでいません。データタブの保有銘柄の「バックアップ復元」をお使いください。';
        return result;
    }
    if (!def.appExport && !owner) {
        result.note = '所有者が空欄のため取り込んでいません。';
        return result;
    }

    if (def.target === 'holdings') {
        const parsed = def.parser(text);
        result.count = parsed.length;
        if (parsed.length === 0) { result.note = '保有銘柄を読み取れませんでした。'; return result; }
        const key = `${owner}|${def.broker}`;
        if (holdingsBrokersThisRound.has(key)) result.note = `同じ回の前の${def.broker}の保有ファイルを置き換えました。`;
        holdingsBrokersThisRound.add(key);
        holdingsRows = holdingsRows.filter(r => !(r.owner === owner && r.broker === def.broker));
        let nextId = nextHoldingId(holdingsRows);
        const now = formatJstTimestamp();
        parsed.forEach(item => holdingsRows.push({ id: String(nextId++), owner, broker: def.broker, ...item, updated_at: now }));
        holdingsDirty = true;
        if (!result.note) result.note = `${owner}の${def.broker}の分を置き換えます。`;
        return result;
    }

    // 売買履歴・配当履歴：仮登録一覧に積む。同じファイルを読み直したときだけ前回分を置き換えるよう、
    // 取込元の印（_importKey）にファイル名を含める（別の月のファイルを同じ回に複数入れても消し合わないため）
    const importKey = ['upload', owner, kind, fileName].join('|');
    let parsed;
    if (def.appExport) {
        parsed = parseCsv(text).map(({ id, ...item }) => item); // idは「登録」時に採番し直す
    } else if (def.target === 'gains') {
        const config = GAINS_CSV_PARSERS[kind];
        parsed = config.parser(text).map(item => ({ owner, broker: config.broker, asset_type: config.asset_type, ...item }));
    } else {
        parsed = DIVIDEND_CSV_PARSERS[def.broker](text).map(item => ({ owner, broker: def.broker, ...item }));
    }
    result.count = parsed.length;
    if (parsed.length === 0) { result.note = '明細を読み取れませんでした。'; return result; }

    if (def.target === 'gains') {
        const { kept, removed } = removePendingImport(gainsPendingRows, importKey);
        gainsPendingRows = kept;
        parsed.forEach(item => gainsPendingRows.push({ _pendingId: ++gainsPendingSeq, _importKey: importKey, ...item }));
        result.note = '登録済みの分は登録時に自動で飛ばします。' + replacedNote(removed);
    } else {
        const { kept, removed } = removePendingImport(dividendPendingRows, importKey);
        dividendPendingRows = kept;
        parsed.forEach(item => dividendPendingRows.push({ _pendingId: ++dividendPendingSeq, _importKey: importKey, ...item }));
        result.note = '登録済みの分は登録時に自動で飛ばします。' + replacedNote(removed);
    }
    return result;
}

document.getElementById('upload-read-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('upload-status');
    const fileInput = document.getElementById('upload-files');
    const files = Array.from(fileInput.files || []);
    const owner = document.getElementById('upload-owner').value.trim();
    if (files.length === 0) { alert('ファイルを選んでください'); return; }

    statusEl.textContent = '読み込み中...';
    try {
        const decoded = [];
        for (const file of files) {
            const text = decodeBrokerCsvBytes(await file.arrayBuffer()); // アプリの出力（UTF-8）もこの判定で読める
            decoded.push({ fileName: file.name, text });
        }

        // 保有銘柄を置き換えるファイルがあれば、置き換える前に保存済みの一覧を読み込んでおく
        // （読み込まずに置き換えて保存すると、他の所有者・証券会社の行を取りこぼして上書きするため）
        const needsHoldings = decoded.some(d => !looksLikeHtmlNotCsv(d.text) && UPLOAD_KINDS[detectBrokerCsvKind(d.text)]?.target === 'holdings');
        if (needsHoldings && !holdingsLoaded) {
            await loadHoldings();
            if (!holdingsLoaded) {
                statusEl.textContent = '保有銘柄の一覧を読み込めませんでした（トークン・PWを確かめてください）。何も取り込んでいません。';
                return;
            }
        }

        const holdingsBrokersThisRound = new Set();
        uploadResults = decoded.map(d => importUploadedText(d.fileName, d.text, owner, holdingsBrokersThisRound));

        renderUploadResultTable();
        clearHoldingsForm();
        renderHoldingsDatalists();
        renderHoldingsFilters();
        renderGainsPendingTable();
        renderDividendPendingTable();
        fileInput.value = '';

        const imported = uploadResults.filter(r => r.count !== '' && r.count > 0 && !r.note.includes('取り込んでいません')).length;
        statusEl.textContent = imported > 0
            ? `${files.length}ファイル中${imported}ファイルを読み込みました。内容を確かめて「登録」を押すとGitHubへ保存します（まだ保存していません）。`
            : '取り込めるファイルがありませんでした。一覧のメモをご確認ください。';
    } catch (error) {
        console.error(error);
        statusEl.textContent = `読み込みに失敗しました: ${error.message}`;
    }
});

document.getElementById('upload-save-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('upload-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!isAdminMode() && !getPwValue()) { alert('PWを入力してください'); return; }

    const jobs = [];
    if (holdingsDirty && holdingsLoaded) jobs.push({ label: '保有銘柄', affectsScore: true, run: () => saveHoldingsToGitHub(token) });
    if (gainsPendingRows.length > 0)     jobs.push({ label: '売買履歴', affectsScore: true, run: () => saveGainsPendingToGitHub(token) });
    if (dividendPendingRows.length > 0)  jobs.push({ label: '配当履歴', run: () => saveDividendPendingToGitHub(token) });
    if (jobs.length === 0) { alert('登録するものがありません（先にファイルを選んで「読込」を押してください）'); return; }

    const buttons = ['upload-read-btn', 'upload-save-btn'].map(id => document.getElementById(id));
    const scoreStatusEl = document.getElementById('upload-score-status');
    document.getElementById('upload-score-open-btn').style.display = 'none';
    scoreStatusEl.textContent = '';
    buttons.forEach(btn => { btn.disabled = true; }); // 計算まで続けて進む間の二重押しを防ぐ
    statusEl.textContent = '保存中...';
    try {
        const messages = [];
        let failed = false;
        for (const job of jobs) {
            try {
                messages.push(`${job.label}：${await job.run()}`);
            } catch (error) {
                console.error(error);
                failed = true;
                messages.push(`${job.label}：保存に失敗しました（${error.message}）`);
            }
        }
        statusEl.textContent = messages.join(' ／ ');
        if (jobs.some(j => j.label === '保有銘柄') && isAdminMode()) loadDashboardSummary();

        if (!jobs.some(j => j.affectsScore)) return; // 配当履歴はスコアの計算に使わないため、計算し直さない
        if (failed) {
            scoreStatusEl.textContent = 'スコア：登録に失敗したものがあるため、計算していません。';
            return;
        }
        await runScoreAfterUpload(token);
    } finally {
        buttons.forEach(btn => { btn.disabled = false; });
    }
});

/** まとめてアップロードの「登録」のあとに、スコアの計算と記録まで続けて行う（2026-12-11、brain #-459）。
 * スコアタブを開いて「銘柄提案」を押すのと同じ処理を呼ぶだけで、書き込むのもスコア履歴と計算条件の使用回数だけ
 * （登録済みの保有銘柄・売買履歴・配当履歴には触らない）。結果はスコアタブに描かれる。 */
async function runScoreAfterUpload(token) {
    const statusEl = document.getElementById('upload-score-status');
    if (scoreActionsBusy) { statusEl.textContent = 'スコア：ほかの計算の途中のため、計算していません。スコアタブの「銘柄提案」で計算できます。'; return; }

    statusEl.textContent = 'スコア：計算中...（登録は済んでいます）';
    try {
        await prepareScoreForm(token);
        if (currentConditionId === null) {
            statusEl.textContent = 'スコア：保存した計算条件がないため、計算していません。スコアタブの「設定」で計算条件を保存すると、次から続けて計算します。';
            return;
        }
        const { score, problem } = await runSuggestion(token, {
            wrap: document.getElementById('upload-score-progress'),
            bar: document.getElementById('upload-score-progress-bar'),
            percent: document.getElementById('upload-score-progress-percent'),
        });
        if (!score) { statusEl.textContent = `スコア：記録していません（登録は済んでいます）。${problem}`; return; }
        const conditionName = scoreConditionRows.find(r => r.id === currentConditionId)?.name || '';
        statusEl.textContent = `スコア：${score.scoreTotal.toFixed(1)} / ${score.scoreMax}、目標配当の達成率 ${score.achievementPct.toFixed(1)}%`
            + `（計算条件「${conditionName}」で記録しました）。${problem ? `そのあとの銘柄提案は最後まで進みませんでした：${problem}` : ''}`;
        document.getElementById('upload-score-open-btn').style.display = '';
    } catch (error) {
        console.error(error);
        statusEl.textContent = `スコア：計算に失敗しました（登録は済んでいます）: ${error.message}`;
    }
}

document.getElementById('upload-score-open-btn')?.addEventListener('click', () => {
    renderScoreMode('suggest');
    document.getElementById('tab-score').click();
    window.scrollTo(0, 0);
});

// ===== データ更新：IRBANK企業ID取得（stock/irbank.csv。内国株式のEID・URL・社名） =====
// master.csvとは別ファイルにする理由: master.csvはJPX公式データからいつでも作り直せる派生データだが、
// irbank.csvはスクレイピングで積み上げた（再取得コストが高い）データのため、master.csvの再生成で
// 消えないよう独立させている（詳細はREADME参照）。

let irbankNotFoundRows = [];  // 直近チェックの未取得（除外済みを除く）銘柄一覧（{ code, name }）。除外ボタンから参照する
let irbankExcludedRows = [];  // 直近チェックのstock/irbank_excluded.csvの内容（メモリ上。除外/戻すのたびに最新化）
let irbankChecked = false;    // 一度でもチェックが済んだか（未チェックでの除外による取りこぼし上書きを防ぐ）

/** 未取得銘柄（要確認）テーブルを描画する。行ごとにチェックボックス・コード・銘柄名・IRBANKへのリンクを表示する。 */
function renderIrbankNotFoundTable() {
    const table = document.getElementById('irbank-notfound-table');
    if (!table) return;

    const cols = ['', 'コード', '銘柄名', 'IRBANK'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(c => { const th = document.createElement('th'); th.textContent = c; hRow.appendChild(th); });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (irbankNotFoundRows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '未取得の銘柄はありません。';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        irbankNotFoundRows.forEach(row => {
            const tr = document.createElement('tr');

            const checkTd = document.createElement('td');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'irbank-notfound-check';
            checkbox.dataset.code = row.code;
            checkTd.appendChild(checkbox);
            tr.appendChild(checkTd);

            const codeTd = document.createElement('td');
            codeTd.textContent = row.code;
            tr.appendChild(codeTd);

            const nameTd = document.createElement('td');
            nameTd.textContent = row.name || '（名称未登録）';
            tr.appendChild(nameTd);

            const linkTd = document.createElement('td');
            const a = document.createElement('a');
            a.href = `https://irbank.net/${row.code}`;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            a.textContent = '確認';
            linkTd.appendChild(a);
            tr.appendChild(linkTd);

            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

/** 除外済み銘柄テーブルを描画する（デフォルト閉のExpander内）。行ごとに「戻す」で除外を取り消せる。 */
function renderIrbankExcludedTable(nameMap) {
    const table = document.getElementById('irbank-excluded-table');
    if (!table) return;

    const cols = ['コード', '銘柄名', '除外日時', ''];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(c => { const th = document.createElement('th'); th.textContent = c; hRow.appendChild(th); });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (irbankExcludedRows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '除外済みの銘柄はありません。';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        irbankExcludedRows.forEach(row => {
            const tr = document.createElement('tr');
            [row.code, nameMap.get(row.code) || '', row.updated_at || ''].forEach(v => {
                const td = document.createElement('td');
                td.textContent = v;
                tr.appendChild(td);
            });

            const actionTd = document.createElement('td');
            const undoBtn = document.createElement('button');
            undoBtn.type = 'button';
            undoBtn.className = 'run-btn run-btn--danger status-inline-btn';
            undoBtn.textContent = '戻す';
            undoBtn.addEventListener('click', () => handleIrbankUnexcludeClick(row.code, undoBtn));
            actionTd.appendChild(undoBtn);
            tr.appendChild(actionTd);

            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

/** stock/irbank.csv を読み込み、内国株式の取得状況（取得済み／未取得／未着手／除外）を集計して表示する。
 * あわせて未取得銘柄（要確認）テーブル・除外済み銘柄テーブルも再描画する。 */
async function loadIrbankStatus() {
    const summaryEl = document.getElementById('irbank-status-summary');
    const token = getTokenValue();
    if (!token) { summaryEl.textContent = 'トークンを入力し「チェック」を押してください。'; return; }

    summaryEl.textContent = '状態を確認中...';

    try {
        const [masterText, irbankText, excludedText] = await Promise.all([
            fetchFile(token, OWNER, MARKET_REPO, MASTER_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, IRBANK_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, IRBANK_EXCLUDED_PATH),
        ]);

        const masterRows = parseCsv(masterText);
        const nameMap = new Map(masterRows.map(r => [r.code, r.name]));
        const targetRows = masterRows.filter(r => r.status === 'listed' && r.asset_type === IRBANK_ASSET_TYPE);
        const irbankRows = irbankText ? parseCsv(irbankText) : [];
        const irbankByCode = new Map(irbankRows.map(r => [r.code, r]));

        irbankExcludedRows = excludedText ? parseCsv(excludedText) : [];
        irbankChecked = true;
        const excludedCodes = new Set(irbankExcludedRows.map(r => r.code));

        let okCount = 0;
        let notFoundCount = 0;
        let missingCount = 0;
        irbankNotFoundRows = [];
        targetRows.forEach(row => {
            if (excludedCodes.has(row.code)) return; // 除外済みは集計・一覧のどちらからも外す
            const irbankRow = irbankByCode.get(row.code);
            if (irbankRow && irbankRow.status === 'ok' && irbankRow.eid) okCount++;
            else if (irbankRow && irbankRow.status === 'not_found') {
                notFoundCount++;
                irbankNotFoundRows.push({ code: row.code, name: nameMap.get(row.code) || '' });
            } else missingCount++;
        });

        summaryEl.textContent =
            `対象（内国株式）: ${targetRows.length}銘柄 / 取得済み: ${okCount}件 / ` +
            `未取得（要再挑戦）: ${notFoundCount}件 / 未着手: ${missingCount}件 / 除外: ${irbankExcludedRows.length}件`;

        renderIrbankNotFoundTable();
        renderIrbankExcludedTable(nameMap);
    } catch (error) {
        console.error(error);
        summaryEl.textContent = `状態の取得に失敗しました: ${error.message}`;
    }
}

document.getElementById('irbank-status-check-btn')?.addEventListener('click', loadIrbankStatus);

/** 未取得銘柄（要確認）でチェックした銘柄を、stock/irbank_excluded.csvへ即時コミットで登録する
 * （delisted.csv等と同じ操作感。仮登録の中間状態は持たない）。 */
document.getElementById('irbank-exclude-btn')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const statusEl = document.getElementById('irbank-exclude-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!irbankChecked) { alert('先に「チェック」を実行してから除外してください（既存データを取りこぼして上書きするのを防ぐため）'); return; }

    const checkedCodes = [...document.querySelectorAll('.irbank-notfound-check:checked')].map(cb => cb.dataset.code);
    if (checkedCodes.length === 0) { alert('除外する銘柄にチェックを付けてください'); return; }

    btn.disabled = true;
    statusEl.textContent = '除外中...';
    try {
        const now = formatJstTimestamp();
        checkedCodes.forEach(code => {
            const existing = irbankExcludedRows.find(r => r.code === code);
            if (existing) existing.updated_at = now;
            else irbankExcludedRows.push({ code, note: '手動確認（IRBANKに個別ページ無し等）', updated_at: now });
        });
        const content = stringifyCsv(irbankExcludedRows, IRBANK_EXCLUDED_HEADERS);
        await commitFile(token, OWNER, MARKET_REPO, IRBANK_EXCLUDED_PATH, DATA_REPO_BRANCH, content, 'chore: IRBANK企業ID未取得の除外銘柄を登録');
        statusEl.textContent = `${checkedCodes.length}件を除外しました。`;
        await loadIrbankStatus(); // 一覧・集計全体が再描画されるためbtnへの参照はここで役目を終える
    } catch (error) {
        console.error(error);
        btn.disabled = false;
        statusEl.textContent = `除外に失敗しました: ${error.message}`;
    }
});

/** 除外の取り消し（誤って除外した場合の訂正用）。確認の上、対象コードを除いて即コミットする。 */
async function handleIrbankUnexcludeClick(code, buttonEl) {
    const ok = confirm(`${code}の除外を取り消します（再び「未取得（要再挑戦）」の対象になります）。よろしいですか？`);
    if (!ok) return;

    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }

    buttonEl.disabled = true;
    try {
        irbankExcludedRows = irbankExcludedRows.filter(r => r.code !== code);
        const content = stringifyCsv(irbankExcludedRows, IRBANK_EXCLUDED_HEADERS);
        await commitFile(token, OWNER, MARKET_REPO, IRBANK_EXCLUDED_PATH, DATA_REPO_BRANCH, content, 'chore: IRBANK企業IDの除外銘柄を取り消し');
        await loadIrbankStatus();
    } catch (error) {
        console.error(error);
        buttonEl.disabled = false;
        alert(`取り消しに失敗しました: ${error.message}`);
    }
}

// ===== データ更新：配当情報取得（stock/dividends.csv。年別1株配当。past/(chk済)_C04_1_業績情報取得.ipynbを移植） =====
// stock/irbank.csvでURL取得済みの銘柄を対象に、notebooks/C04_配当情報取得.ipynbが年別の配当（予想／実績）を取得する。
// 縦持ち形式（1行=1年分）にしており、旧notebookの「銘柄コード×年の横持ち表」から変更している（他の移行済み
// データと同じキー名ベースのアクセスに揃えるため。詳細はnotebook側のmarkdownセル参照）。

/** [ST-EDINET] EDINETの業績・配当の取得の記録（stock/edinet_status.json）を表示する。
 * 取れない・読めない書類と、分割の基準が決められない年は、前の値のまま「知らせ」に出る（2026-12-14、brain #-492）。 */
async function loadDividendStatus() {
    const summaryEl = document.getElementById('dividend-status-summary');
    const noticeEl = document.getElementById('dividend-edinet-notices');
    const token = getTokenValue();
    if (!token) { summaryEl.textContent = 'トークンを入力し「チェック」を押してください。'; return; }

    summaryEl.textContent = '状態を確認中...';
    noticeEl.replaceChildren();
    try {
        const text = await fetchFileIfExists(token, OWNER, MARKET_REPO, EDINET_STATUS_PATH);
        if (!text) { summaryEl.textContent = 'EDINETからの取得はまだ動いていません（stock/edinet_status.jsonがありません）。'; return; }
        const st = JSON.parse(text);
        const c = st.doc_counts || {};
        const lines = [
            `最後の実行: ${st.finished_at || '－'}`,
            `書類一覧: ${st.list_backfill_from || '－'} 〜 ${st.list_checked_until || '－'}${st.backfill_done ? '' : '（過去10年分へさかのぼり中）'}`,
            `報告書: 取り込み済み${c.ok || 0}件・取得待ち${c.queued || 0}件・読めない${c.error || 0}件（${st.companies || 0}社）`,
        ];
        if (st.last_error) lines.push(`最後の失敗: ${st.last_error}`);
        summaryEl.textContent = lines.join(' / ');

        // 知らせは全件が種類（kind）付きで来る。種類ごとの件数と保有分を出し、種類ごとの一覧は閉じた中に置く。
        // 処理済みの「年のずれ」は件数だけ（保有分は出す）（2026-12-22、brain #-607）
        const notices = st.notices || [];
        if (notices.length) {
            const holdingsText = await fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath());
            const held = new Set((holdingsText ? parseCsv(holdingsText) : []).map(r => r.code));
            const line = n => {
                const li = document.createElement('li');
                li.textContent = `${n.code} ${n.name || ''}：${n.message}（${n.doc_id || '組み立て'}、${n.date}）`;
                return li;
            };
            const list = items => { const ul = document.createElement('ul'); items.forEach(n => ul.appendChild(line(n))); return ul; };
            const kinds = [
                ['eps_split', 'EPSの分割の基準が決められない（EPSは前の値のまま）'],
                ['no_revenue', '売上の欄が無い（売上は前の値のまま）'],
                ['other', 'そのほか（読めない書類など。前の値のまま）'],
                ['split_candidate', '記録に無い分割・併合の候補（株数だけが変わった。EPSで確かめられないので当てていない）'],
                ['year_shift', '後の報告書が売上を書き直した（会計基準の変更など。その年の報告書の値を使った。処理済み）'],
                ['irregular', '決算期の変更による12か月でない期（12か月の期を優先した。処理済み）'],
            ];
            const processed = ['year_shift', 'irregular']; // 処理済みの種類は件数だけ（2026-12-25、brain #-635）
            const title = document.createElement('p');
            title.textContent = `知らせ（${notices.length}件）：`
                + kinds.map(([k, label]) => `${label.split('（')[0]} ${notices.filter(n => (n.kind || 'other') === k).length}件`).join('・');
            const parts = [title];
            const heldNotices = notices.filter(n => held.has(n.code));
            const heldTitle = document.createElement('p');
            heldTitle.textContent = heldNotices.length ? `保有銘柄の知らせ（${heldNotices.length}件）` : '保有銘柄の知らせはありません。';
            parts.push(heldTitle);
            if (heldNotices.length) parts.push(list(heldNotices));
            kinds.filter(([k]) => !processed.includes(k)).forEach(([k, label]) => {
                const items = notices.filter(n => (n.kind || 'other') === k);
                if (!items.length) return;
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                summary.textContent = `${label}：${items.length}件`;
                details.append(summary, list(items));
                parts.push(details);
            });
            noticeEl.replaceChildren(...parts);
        }
    } catch (error) {
        console.error(error);
        summaryEl.textContent = `状態の取得に失敗しました: ${error.message}`;
    }
}

document.getElementById('dividend-status-check-btn')?.addEventListener('click', loadDividendStatus);

/** [ST-FORECAST] 決算短信の配当予想の会社ごとの結果（stock/div_forecasts.csv）を表示する（2026-12-16、brain #-580）。 */
async function loadForecastStatus() {
    const summaryEl = document.getElementById('dividend-forecast-summary');
    const table = document.getElementById('dividend-forecast-table');
    const token = getTokenValue();
    if (!summaryEl || !token) return;
    try {
        const text = await fetchFileIfExists(token, OWNER, MARKET_REPO, DIV_FORECASTS_PATH);
        if (!text) { summaryEl.textContent = '配当予想の取得はまだ動いていません（stock/div_forecasts.csvがありません）。'; return; }
        const rows = parseCsv(text);
        const count = s => rows.filter(r => r.status === s).length;
        const last = rows.reduce((max, r) => (r.checked_at > max ? r.checked_at : max), '');
        summaryEl.textContent = `対象${rows.length}社：取れた${count('ok')}社・手入力の会社${count('manual')}社・読めない${count('manual_needed')}社・`
            + `未登録${count('unregistered')}社・失敗${count('error')}社（最後に見た日時 ${last || '－'}）`;
        const order = { manual_needed: 0, error: 1, unregistered: 2, manual: 3, ok: 4 };
        rows.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.code.localeCompare(b.code));
        const thead = document.createElement('thead');
        const hRow = document.createElement('tr');
        ['コード', '名称', '状態', '年度', '予想（円）', '決算短信', 'メモ'].forEach(label => {
            const th = document.createElement('th');
            th.textContent = label;
            hRow.appendChild(th);
        });
        thead.appendChild(hRow);
        const tbody = document.createElement('tbody');
        rows.forEach(r => {
            const tr = document.createElement('tr');
            [r.code, r.name, FORECAST_STATUS_LABEL[r.status] || r.status, r.fiscal_year, r.amount, r.source_date, r.message].forEach(v => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
        table.replaceChildren(thead, tbody);
    } catch (error) {
        console.error(error);
        summaryEl.textContent = `状態の取得に失敗しました: ${error.message}`;
    }
}

document.getElementById('dividend-status-check-btn')?.addEventListener('click', loadForecastStatus);

/** 指定した証券コードの配当履歴（stock/dividends.csv）を年昇順で一覧表示する。 */
document.getElementById('dividend-lookup-btn')?.addEventListener('click', async () => {
    const table = document.getElementById('dividend-lookup-table');
    const code = document.getElementById('dividend-lookup-code').value.trim();
    const token = getTokenValue();
    if (!code)  { alert('証券コードを入力してください'); return; }
    if (!token) { alert('トークンを入力してください'); return; }

    try {
        const [dividendsText, forecastText] = await Promise.all([
            fetchFileIfExists(token, OWNER, MARKET_REPO, DIVIDENDS_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, DIV_FORECASTS_PATH).catch(() => null),
        ]);
        // [ST-FORECAST] 決算短信から取った予想は「会社予想（決算短信 yyyy/mm/dd）」と出す
        const fc = (forecastText ? parseCsv(forecastText) : []).find(r => r.code === code && r.status === 'ok');
        const kindOf = r => (r.is_forecast !== 'True' ? (r.source === 'manual' ? '実績（手入力）' : '実績')
            : r.source === 'manual' ? '予想（手入力）'
            : fc && fc.fiscal_year === r.year && fc.amount === r.amount ? `会社予想（決算短信 ${fc.source_date.replaceAll('-', '/')}）` : '予想');
        const rows = (dividendsText ? parseCsv(dividendsText) : [])
            .filter(r => r.code === code)
            .sort((a, b) => Number(a.year) - Number(b.year));

        const thead = document.createElement('thead');
        const hRow = document.createElement('tr');
        ['年', '1株配当（円）', '区分'].forEach(label => {
            const th = document.createElement('th');
            th.textContent = label;
            hRow.appendChild(th);
        });
        thead.appendChild(hRow);

        const tbody = document.createElement('tbody');
        if (rows.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 3;
            td.className = 'empty-cell';
            td.textContent = '配当データがありません';
            tr.appendChild(td);
            tbody.appendChild(tr);
        } else {
            rows.forEach(r => {
                const tr = document.createElement('tr');
                [r.year, r.amount, kindOf(r)].forEach(v => {
                    const td = document.createElement('td');
                    td.textContent = v ?? '';
                    tr.appendChild(td);
                });
                tbody.appendChild(tr);
            });
        }
        table.replaceChildren(thead, tbody);
    } catch (error) {
        console.error(error);
        alert(`取得に失敗しました: ${error.message}`);
    }
});

// 配当情報の手動追記：IRBANK対象外の資産（投資信託・海外ETF等）や取得漏れの補完用。
// past/(chk済)_C06_1_(R4)銘柄情報の手動追記.ipynbのupdate_haitou_manualを移植。自動取得（notebooks/C04_配当情報取得.ipynb）
// と違い、「確定値を予想で退行させない」制約は適用せず、手入力の内容を常に優先して(コード,年)を上書きする。
document.getElementById('dividend-manual-register-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('dividend-manual-status');
    const token = getTokenValue();
    const code = document.getElementById('dividend-manual-code').value.trim();
    const year = document.getElementById('dividend-manual-year').value.trim();
    const amount = document.getElementById('dividend-manual-amount').value.trim();
    const isForecast = document.getElementById('dividend-manual-is-forecast').value;

    if (!token)  { alert('トークンを入力してください'); return; }
    if (!code)   { alert('証券コードを入力してください'); return; }
    if (!year)   { alert('年を入力してください'); return; }
    if (!amount) { alert('1株配当を入力してください'); return; }

    statusEl.textContent = '登録中...';
    try {
        const existingText = await fetchFileIfExists(token, OWNER, MARKET_REPO, DIVIDENDS_PATH);
        const existingRows = existingText ? parseCsv(existingText) : [];
        const rowsMap = new Map(existingRows.map(r => [`${r.code}|${r.year}`, r]));

        const now = formatJstTimestamp();
        // [ST-FORECAST] 手で入れた行は source=manual（台本が古い予想として外さない。#-594）
        rowsMap.set(`${code}|${year}`, { code, year, amount, is_forecast: isForecast, updated_at: now, source: 'manual' });

        // 今の表にある列は、知らない列も含めて残す（保存で列が消えないように）
        const extraCols = existingRows.length ? Object.keys(existingRows[0]).filter(h => !DIVIDEND_HEADERS.includes(h)) : [];
        const content = stringifyCsv([...rowsMap.values()], [...DIVIDEND_HEADERS, ...extraCols]);
        await commitFile(token, OWNER, MARKET_REPO, DIVIDENDS_PATH, DATA_REPO_BRANCH, content, 'chore: 配当情報を手動更新');

        statusEl.textContent = `登録しました（コード: ${code} / 年: ${year}）。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `登録に失敗しました: ${error.message}`;
    }
});

// ===== 銘柄属性：高配当・優待ラベル（stock/labels.csv） =====
// master.csvとは別ファイルにする理由: master.csvはJPX公式データから毎回作り直される派生データだが、
// ラベルは人手で積み上げる再取得コストの高いデータのため（過去のirbank.csvと同じ判断。詳細はCLAUDE.md参照）。
// 「追加」「削除」はどちらもlabelsRows（登録対象・GitHubへ送る内容）を更新するが、上部の「登録済み一覧」表示には
// 反映しない（holdings.csvの手動入力と違い、編集中に何度でも上書きしうるため）。代わりに右側の「仮登録一覧（未登録）」欄に
// 内容を追記していき、「登録」でコミットが成功した時点で初めて登録済み一覧に反映・仮登録一覧をクリアする。

let labelsRows = [];             // ラベル一覧（メモリ上の編集対象。「登録」でこの内容をまるごとコミットする）
let labelsLoaded = false;        // 一度でも読み込みが済んだか（未読み込みでの「登録」による取りこぼし上書きを防ぐ）
let labelsBaseline = new Map();  // 直近の読込/登録時点でのcode→行。「削除」がGitHub上に既に存在するコード対象かどうかの判定に使う
let pendingLabelChanges = [];    // 直近の読込/登録以降に「追加」「削除」した内容（表示専用。コードごとに最新の内容で上書き）
// 業績スコア（stock/scores.csvのfin_*列。業績モードの「登録」で保存）。ラベルを付ける判断材料として検索時・一覧に表示する（表示専用。2026-11-01追加）。
// code -> { score: number, ng: string, updatedAt: string, rank: number }。fin_scoreが空欄の行（DEFのみの行）は入れない。
// rankは業績スコアの高い順の順位（scores.csvに業績スコアがある全銘柄の中での順位。同点は同順位）
let labelFinScoreMap = new Map();
// 配当利回り（表示専用。2026-11-01追加）。code -> { close, priceDate, dps, dpsYear, dpsForecast, yieldPct }。
// 株価はstock/latest_prices.csvの最新終値、配当はstock/dividends.csvの最新年度（予想があれば予想）の1株配当
let labelYieldMap = new Map();
let labelIndustryMap = new Map(); // code -> 業種（master.csvのindustry33_name）
// 高配当の点検（2026-11-01追加）
let labelReviewsRows = [];         // stock/label_reviews.csvの全行（読込時点）
let labelReviewsMap = new Map();   // code -> その銘柄の点検行の配列（reviewed_at昇順。最後が最新の判定）
let labelDividendMap = new Map();  // code -> [{ year, amount }]（点検パネルで9項目を計算し直すため）
let labelIrbankUrlMap = new Map(); // code -> IRBANKの決算ページURL（stock/irbank.csvのurl）
let labelReviewCode = '';          // 点検パネルで開いている銘柄コード
let labelReviewCalc = null;        // 点検パネルで計算し直した業績スコア（calcFinancialScoreの戻り値。業績データが無ければnull）
let labelFinSeriesPromise = null;  // financials_recent.csvの code -> 系列Map（2〜3MBあるため点検を初めて開いたときに1回だけ読む）
// [ST-PEER] 同業他社との比較（2026-12-29、brain #-685）
let labelDefMap = new Map();       // code -> DEF（scores.csvのdefensive_score）
let labelYutaiMap = new Map();     // code -> 株主優待の行（yutai.csvにyutai_manual.csvを重ねたもの）
let labelYutaiValueMap = new Map(); // [ST-YUTAIREC] code -> 年の価値（buildYutaiValueMap）
let labelPeerMetricsCache = new Map(); // code -> peerMetricsの戻り値（読み直すまで使い回す）
let labelPeerBy = 'size';          // 比べる会社の選び方：'size'（売上の近い順）・'score'（業績スコアの近い順）
let labelPeerAdded = [];           // 手で足した会社（点検の銘柄を替えると空にする）
let labelPeerRemoved = new Set();  // 手で外した会社（同上）
const LABEL_PEER_COUNT = 5;

/** scores.csvの行配列から業績スコアのMap（順位付き）を作る。 */
function buildLabelFinScoreMap(rows) {
    const entries = rows
        .filter(r => r.fin_score !== undefined && r.fin_score !== '')
        .map(r => [r.code, { score: Number(r.fin_score), ng: r.fin_ng || '', updatedAt: r.fin_updated_at || '' }]);
    const sortedScores = entries.map(([, v]) => v.score).sort((a, b) => b - a);
    const firstIndex = new Map();
    sortedScores.forEach((v, i) => { if (!firstIndex.has(v)) firstIndex.set(v, i); });
    entries.forEach(([, v]) => { v.rank = firstIndex.get(v.score) + 1; });
    return new Map(entries);
}

/** latest_prices.csvとdividends.csvの行配列から配当利回りのMapを作る。株価・配当のどちらかが無い銘柄は入れない。 */
function buildLabelYieldMap(priceRows, dividendRows) {
    const latestDividend = new Map(); // code -> 最新年度の行
    dividendRows.forEach(r => {
        const prev = latestDividend.get(r.code);
        if (!prev || Number(r.year) > Number(prev.year)) latestDividend.set(r.code, r);
    });
    const map = new Map();
    priceRows.forEach(p => {
        const d = latestDividend.get(p.code);
        const close = Number(p.close);
        const dps = d ? Number(d.amount) : NaN;
        if (!d || !(close > 0) || !Number.isFinite(dps)) return;
        const dpsYear = Number(d.year);
        // 配当の最新年度が株価の年の前年より古い（無配転落・上場廃止予定等で配当データが更新されていない）銘柄は
        // 今の利回りとして意味が無いため利回りを出さない（staleDividend）
        const staleDividend = dpsYear < Number(String(p.date).slice(0, 4)) - 1;
        // 配当データを取得した後に株価が急変（分割・併合の目安。latest_prices.csvのjump_date）していれば、
        // 配当が分割前の基準のままで利回りが数倍に跳ねている可能性がある（splitSuspect）
        const splitSuspect = !!p.jump_date && String(d.updated_at || '').slice(0, 10) < p.jump_date;
        map.set(p.code, {
            close, priceDate: p.date, dps, dpsYear,
            dpsForecast: String(d.is_forecast).toLowerCase() === 'true',
            yieldPct: staleDividend ? null : dps / close * 100,
            staleDividend, splitSuspect, jumpDate: p.jump_date || '', dividendFetchedAt: String(d.updated_at || '').slice(0, 10),
        });
    });
    return map;
}

/** 業績スコアの表示文字列（例：「業績スコア 69.4点・512位／3720銘柄（減点理由：減配1回）」）。未計算ならその旨を返す。 */
function formatLabelFinScore(code) {
    const fin = labelFinScoreMap.get(code);
    if (!fin) return '業績スコア：なし（未計算、またはETF・REIT等で業績データが無い銘柄）';
    return `業績スコア ${fin.score.toFixed(1)}点・${fin.rank}位／${labelFinScoreMap.size}銘柄` + (fin.ng ? `（減点理由：${fin.ng}）` : '（減点なし）')
        + (fin.updatedAt ? `　${fin.updatedAt.slice(0, 10)}計算` : '');
}

/** 配当利回りの表示文字列（計算に使った配当の年度と株価の日付も示す）。 */
function formatLabelYield(code) {
    const y = labelYieldMap.get(code);
    if (!y) return '配当利回り：なし（株価または配当のデータが無い銘柄）';
    if (y.staleDividend) return `配当利回り：なし（配当データが${y.dpsYear}年度までしか無いため）`;
    return `配当利回り ${y.yieldPct.toFixed(2)}%（${y.dpsYear}年度${y.dpsForecast ? '予想' : '実績'}配当 ${y.dps.toLocaleString('ja-JP')}円 ÷ `
        + `${y.priceDate}終値 ${y.close.toLocaleString('ja-JP')}円）`
        + (y.splitSuspect ? `\n⚠ ${y.jumpDate}に株価が急変しています（株式分割等の可能性）。配当データは${y.dividendFetchedAt}取得のため分割前の基準のままで、利回りが高く出ている可能性があります` : '');
}

// ----- ラベル：候補一覧（業績スコア順。2026-11-01追加） -----
// 業績スコア（scores.csv）がある銘柄を順位・業種・配当利回り付きで一覧にし、業種・利回り・ラベル有無で絞り込む。
// 行クリックで下の「ラベル編集」へ読み込み、そのまま「追加」できる（画面移動せずにラベル付けを終えられるようにするため）。
const LABEL_CANDIDATE_MAX_ROWS = 300; // 業績モードの一覧と同じ理由（全銘柄を一度に描くとスマホで重い）
const LABEL_CANDIDATE_COLUMNS = [
    { key: 'rank',     label: '順位',     sortValue: r => r.rank },
    { key: 'indRank',  label: '業種内',   sortValue: r => r.industryRank, format: r => (r.industryRank ? `${r.industryRank}/${r.industryCount}` : '') },
    { key: 'code',     label: 'コード',   sortValue: r => r.code },
    { key: 'name',     label: '銘柄名',   sortValue: r => r.name },
    { key: 'industry', label: '業種',     sortValue: r => r.industry },
    { key: 'score',    label: '業績',     sortValue: r => r.score, format: r => r.score.toFixed(1) },
    { key: 'ng',       label: '減点理由', sortValue: r => r.ng },
    { key: 'yield',    label: '利回り',   sortValue: r => r.yieldPct, format: r => (Number.isFinite(r.yieldPct) ? `${r.yieldPct.toFixed(2)}%${r.splitSuspect ? '⚠' : ''}` : r.staleDividend ? '－（配当が古い）' : '－') },
    // [ST-YUTAIREC] 優待利回り＝年の価値÷（必要株数×株価）、配当＋優待＝配当利回りに足したもの（表示だけ。点数は変えない。2026-12-29、brain #-698）
    { key: 'yutaiYield', label: '優待',     sortValue: r => r.yutaiYieldPct, format: r => formatPct(r.yutaiYieldPct) },
    { key: 'totalYield', label: '配当＋優待', sortValue: r => r.totalYieldPct, format: r => formatPct(r.totalYieldPct) },
    { key: 'dps',      label: '配当',     sortValue: r => r.dps, format: r => (Number.isFinite(r.dps) ? `${r.dps.toLocaleString('ja-JP')}（${r.dpsYear}${r.dpsForecast ? '予' : ''}）` : '－') },
    { key: 'close',    label: '株価',     sortValue: r => r.close, format: r => (Number.isFinite(r.close) ? r.close.toLocaleString('ja-JP') : '－') },
    { key: 'date',     label: '株価日付', sortValue: r => r.priceDate },
    { key: 'labeled',  label: '高配当',   sortValue: r => (r.labeled ? 1 : 0), format: r => (r.labeled ? '○' : '') },
    { key: 'review',   label: '点検',     sortValue: r => r.reviewedAt, format: r => (r.review ? `${r.review.decision} ${r.reviewedAt.slice(0, 10)}` : '') },
];
let labelCandidateSortKey = 'rank';
let labelCandidateSortDir = 1;

/** 候補一覧の元データ（業績スコアがある全銘柄）。ラベル状態はlabelsRows（未登録の変更を含む）から引く。 */
async function buildLabelCandidates() {
    let nameMap = new Map();
    const token = getTokenValue();
    if (token) {
        try { nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    }
    const highDivCodes = new Set(labelsRows.filter(r => r['L_高配当'] === '1').map(r => r.code));
    const rows = [...labelFinScoreMap.entries()].map(([code, fin]) => {
        const y = labelYieldMap.get(code);
        const review = latestLabelReview(code);
        const yutaiYieldPct = candidateYutaiYield(labelYutaiValueMap.get(code), y?.close);
        const divYield = y && Number.isFinite(y.yieldPct) ? y.yieldPct : null;
        return {
            yutaiYieldPct,
            totalYieldPct: divYield === null && yutaiYieldPct === null ? null : (divYield || 0) + (yutaiYieldPct || 0),
            code, name: nameMap.get(code) || '', industry: labelIndustryMap.get(code) || '',
            score: fin.score, rank: fin.rank, ng: fin.ng,
            yieldPct: y ? y.yieldPct : null, dps: y ? y.dps : null, dpsYear: y?.dpsYear, dpsForecast: y?.dpsForecast, splitSuspect: !!y?.splitSuspect, staleDividend: !!y?.staleDividend,
            close: y ? y.close : null, priceDate: y ? y.priceDate : '',
            labeled: highDivCodes.has(code),
            review, reviewedAt: review ? review.reviewed_at : '',
        };
    });
    // 業種内の順位（業績スコアの高い順。同点は同順位）。業種で絞り込んだときに、その業種の中で何番目かを見られるようにする
    const byIndustry = new Map();
    rows.forEach(r => { if (r.industry) { if (!byIndustry.has(r.industry)) byIndustry.set(r.industry, []); byIndustry.get(r.industry).push(r); } });
    byIndustry.forEach(list => {
        const scores = list.map(r => r.score).sort((a, b) => b - a);
        list.forEach(r => { r.industryRank = scores.indexOf(r.score) + 1; r.industryCount = list.length; });
    });
    return rows;
}

/** その銘柄の最新の点検行（無ければnull）。 */
function latestLabelReview(code) {
    const list = labelReviewsMap.get(code);
    return list && list.length ? list[list.length - 1] : null;
}

/** label_reviews.csvの行配列から code -> 点検行の配列（reviewed_at昇順）のMapを作る。 */
function buildLabelReviewsMap(rows) {
    const map = new Map();
    [...rows].sort((a, b) => String(a.reviewed_at).localeCompare(String(b.reviewed_at))).forEach(r => {
        if (!map.has(r.code)) map.set(r.code, []);
        map.get(r.code).push(r);
    });
    return map;
}

/** 業種のプルダウンを、業績スコアがある銘柄の業種で作り直す（選択中の業種は残す）。 */
function refreshLabelCandidateIndustryOptions() {
    const select = document.getElementById('label-cand-industry');
    if (!select) return;
    const current = select.value;
    const industries = [...new Set([...labelFinScoreMap.keys()].map(c => labelIndustryMap.get(c)).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'ja'));
    select.replaceChildren(...['', ...industries].map(v => {
        const option = document.createElement('option');
        option.value = v;
        option.textContent = v || 'すべて';
        return option;
    }));
    select.value = industries.includes(current) ? current : '';
}

async function renderLabelCandidateTable() {
    const table = document.getElementById('label-cand-table');
    const note = document.getElementById('label-cand-note');
    if (!table) return;

    const industry = document.getElementById('label-cand-industry')?.value || '';
    const minYield = Number(document.getElementById('label-cand-min-yield')?.value);
    const unlabeledOnly = document.getElementById('label-cand-unlabeled')?.checked;
    const noPenaltyOnly = document.getElementById('label-cand-no-penalty')?.checked;
    const unreviewedOnly = document.getElementById('label-cand-unreviewed')?.checked;

    const all = await buildLabelCandidates();
    const filtered = all.filter(r =>
        (!industry || r.industry === industry) &&
        (!(minYield > 0) || (Number.isFinite(r.yieldPct) && r.yieldPct >= minYield)) &&
        (!unlabeledOnly || !r.labeled) &&
        (!noPenaltyOnly || r.ng === '') &&
        (!unreviewedOnly || !r.review));
    const sortCol = LABEL_CANDIDATE_COLUMNS.find(c => c.key === labelCandidateSortKey) || LABEL_CANDIDATE_COLUMNS[0];
    const sorted = filtered.sort((a, b) => compareSimSortValues(sortCol.sortValue(a), sortCol.sortValue(b), labelCandidateSortDir));
    const shown = sorted.slice(0, LABEL_CANDIDATE_MAX_ROWS);

    if (note) {
        // 株価の基準日：最も多い日付を示し、それより古い銘柄の件数も添える（株価更新が止まっている銘柄に気付けるように）
        const dateCount = new Map();
        all.forEach(r => { if (r.priceDate) dateCount.set(r.priceDate, (dateCount.get(r.priceDate) || 0) + 1); });
        const baseDate = [...dateCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        const olderCount = baseDate ? all.filter(r => r.priceDate && r.priceDate < baseDate).length : 0;
        note.textContent = all.length === 0
            ? '業績スコアがありません（「業績」モードで計算・登録すると表示されます）。'
            : `${filtered.length}件中 ${shown.length}件を表示${filtered.length > shown.length ? `（並べ替え・絞り込み後の上位${LABEL_CANDIDATE_MAX_ROWS}件）` : ''}。`
              + (baseDate ? `利回りは${baseDate}の終値で計算${olderCount ? `（${olderCount}件はそれより前の終値。「株価日付」列を参照）` : ''}。` : '')
              + (all.some(r => r.splitSuspect) ? '⚠は配当データの取得後に株価が急変した銘柄（株式分割等で利回りが高く出ている可能性。行を選ぶと詳細）。' : '');
    }

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    LABEL_CANDIDATE_COLUMNS.forEach(col => {
        const th = document.createElement('th');
        th.className = 'sim-table-sortable';
        th.textContent = col.label + (labelCandidateSortKey === col.key ? (labelCandidateSortDir === 1 ? ' ▲' : ' ▼') : '');
        th.addEventListener('click', () => {
            if (labelCandidateSortKey === col.key) labelCandidateSortDir *= -1;
            else { labelCandidateSortKey = col.key; labelCandidateSortDir = col.key === 'rank' ? 1 : -1; } // 順位だけは昇順（1位が上）から
            renderLabelCandidateTable();
        });
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const selectedCode = labelReviewCode;
    if (shown.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = LABEL_CANDIDATE_COLUMNS.length;
        td.className = 'empty-cell';
        td.textContent = all.length === 0 ? '業績スコアがありません' : '絞り込み条件に一致する銘柄がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        shown.forEach(r => {
            const tr = document.createElement('tr');
            if (r.code === selectedCode) tr.classList.add('selected-row');
            LABEL_CANDIDATE_COLUMNS.forEach(col => {
                const td = document.createElement('td');
                td.textContent = col.format ? col.format(r) : (col.sortValue(r) ?? '');
                tr.appendChild(td);
            });
            tr.addEventListener('click', () => {
                openLabelReview(r.code);
                renderLabelCandidateTable(); // 選択行のハイライトを更新
                document.getElementById('label-review-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

['label-cand-industry', 'label-cand-unlabeled', 'label-cand-no-penalty', 'label-cand-unreviewed'].forEach(id =>
    document.getElementById(id)?.addEventListener('change', renderLabelCandidateTable));
document.getElementById('label-cand-min-yield')?.addEventListener('input', renderLabelCandidateTable);

// ----- ラベル：高配当の点検（2026-11-01追加） -----
// 候補一覧の行クリックで開く。①IRBANK・Yahooファイナンスを開いて確認 → ②9項目の採点が妥当か（疑問ならメモ必須）→
// ③事業・業績の判断（任意）→ ④総合判断（必須）→ 判定（付与・見送り・保留）の順に入力し、「登録」でstock/label_reviews.csvへ
// 1行追記する（点検時点のスコア・利回りも残す）。付与のときだけstock/labels.csvの高配当をONにして同時にコミットする。
// 9項目の点数はscores.csvに合計しか無いため、financials_recent.csvから計算し直して表示する（業績モードと同じ計算）。
const LABEL_REVIEW_SITES = [
    { id: 'irbank',  label: 'IRBANK' },
    { id: 'chart',   label: 'Yahoo株価' },
    { id: 'profile', label: 'Yahoo企業情報' },
];

/** financials_recent.csvを読み、code -> 系列のMapを返す（セッション中は使い回す）。 */
function getLabelFinSeriesMap(token) {
    if (!labelFinSeriesPromise) {
        labelFinSeriesPromise = fetchFileIfExists(token, OWNER, MARKET_REPO, FINANCIALS_RECENT_PATH)
            .then(text => buildFinancialSeriesMap(text ? parseCsv(text) : []))
            .catch(error => { labelFinSeriesPromise = null; throw error; });
    }
    return labelFinSeriesPromise;
}

const formatReviewRate = v => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%/年` : '－');
const formatReviewPct = v => (Number.isFinite(v) ? `${v.toFixed(1)}%` : '－');

/** 9項目それぞれの点数の根拠（元になった数値）の説明。dはcalcFinancialScoreのdetails。 */
function labelReviewItemBasis(key, d) {
    switch (key) {
        case 'revenue':  return d.revenueExcluded ? `総合商社のため評価しない（成長率 ${formatReviewRate(d.revenueRate)}。売上の載せ方で大きく変わるため）`
            : `${d.revenueKey === 'ordinary_profit' ? '経常利益の' : ''}成長率 ${formatReviewRate(d.revenueRate)}`;
        case 'eps':      return `成長率 ${formatReviewRate(d.epsRate)}`;
        case 'margin':   return `${d.useRoe ? 'ROE' : '営業利益率'} 5年平均 ${formatReviewPct(d.marginAvg)}`;
        case 'equity':   return d.isBank ? `5年平均 ${formatReviewPct(d.equityAvg)}（会計上の値で健全さを表さないため、銀行・保険は評価しない）`
            : `5年平均 ${formatReviewPct(d.equityAvg)}${d.finType ? '（金融の基準・減点なし）' : ''}`;
        case 'opcf':     return d.finType ? `${FIN_TYPE_LABELS[d.finType]}のため評価しない` : `傾向 ${formatReviewRate(d.opcfRate)}・赤字${d.opcfDeficitYears ?? 0}年`;
        case 'cash':     return d.isBank ? '銀行・保険のため評価しない' : `傾向 ${formatReviewRate(d.cashRate)}`;
        case 'dividend': return d.dividendStreak == null ? '配当データなし（0点）'
            : `減配なし${d.dividendStreak}年連続・減配${d.dividendCutCount}回・傾向 ${formatReviewRate(d.dividendRate)}`;
        case 'payout':   return `5年平均 ${formatReviewPct(d.payoutAvg)}`;
        case 'crisis':   return d.crisisDrop == null ? '2019〜2021年のデータなし'
            : d.crisisDrop <= 0 ? '2019年比で落ち込みなし'
            : `2019年比 −${d.crisisDrop.toFixed(1)}pt・${d.crisisRecoveryYears ? `${d.crisisRecoveryYears}年で回復` : '未回復'}`;
        default:         return '';
    }
}

/** 点検パネルの入力欄を空にする（銘柄を切り替えたとき・登録した後）。 */
function resetLabelReviewInputs() {
    LABEL_REVIEW_SITES.forEach(s => { document.getElementById(`label-review-site-${s.id}`).checked = false; });
    document.getElementById('label-review-fundamental').value = '';
    document.getElementById('label-review-summary').value = '';
    document.getElementById('label-review-decision').value = '';
}

/** 株主優待の表示文字列（無ければその旨）。 */
function formatLabelYutai(code) {
    const y = labelYutaiMap.get(code);
    if (!y) return '株主優待：なし（優待の一覧に無い）';
    return `株主優待：${y.rights_months ? `${String(y.rights_months).replace(/;/g, '・')}月　` : ''}${y.content || ''}`
        + (y.min_shares ? `（${Number(y.min_shares).toLocaleString('ja-JP')}株から）` : '');
}

/** 候補一覧で選んだ銘柄の点検パネルを開く。 */
async function openLabelReview(code) {
    const panel = document.getElementById('label-review-panel');
    const statusEl = document.getElementById('label-review-status');
    if (!panel) return;
    const token = getTokenValue();
    if (code !== labelReviewCode) { // 同じ銘柄を開き直したときは書きかけの内容と比べる会社の足し外しを残す
        resetLabelReviewInputs();
        labelPeerAdded = [];
        labelPeerRemoved = new Set();
    }
    labelReviewCode = code;
    labelReviewCalc = null;
    panel.style.display = '';
    statusEl.textContent = '';

    let nameMap = new Map();
    try { if (token) nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    const name = nameMap.get(code) || '';
    document.getElementById('label-review-title').textContent = `点検：${code} ${name}`;

    const industry = labelIndustryMap.get(code);
    const labelRow = labelsRows.find(r => r.code === code);
    const reviews = labelReviewsMap.get(code) || [];
    document.getElementById('label-review-overview').textContent = [
        industry ? `業種：${industry}` : '',
        formatLabelFinScore(code),
        formatLabelYield(code),
        labelDefMap.has(code) ? `DEF（景気に左右されにくさ）${labelDefMap.get(code).toFixed(1)}点` : 'DEF：なし（未計算）',
        formatLabelYutai(code),
        labelRow?.['L_高配当'] === '1' ? `高配当ラベル：付与済み${labelRow['L_高配当_at'] ? `（${labelRow['L_高配当_at'].slice(0, 10)}）` : ''}` : '高配当ラベル：未付与',
        reviews.length ? `過去の点検：${reviews.length}回（最新 ${reviews[reviews.length - 1].reviewed_at.slice(0, 10)} ${reviews[reviews.length - 1].decision}）` : '',
    ].filter(Boolean).join('\n');

    document.getElementById('label-review-link-irbank').href = labelIrbankUrlMap.get(code) || `https://irbank.net/${code}`;
    document.getElementById('label-review-link-chart').href = `https://finance.yahoo.co.jp/quote/${code}.T`;
    document.getElementById('label-review-link-profile').href = `https://finance.yahoo.co.jp/quote/${code}.T/profile`;

    renderLabelReviewHistory(code);
    document.getElementById('label-review-penalty').textContent = '業績データを読み込み中...';
    document.getElementById('label-review-items').replaceChildren();
    document.getElementById('label-review-series').replaceChildren();
    document.getElementById('label-peer-table').replaceChildren();
    document.getElementById('label-peer-note').textContent = '業績データを読み込み中...';
    try {
        const seriesMap = token ? await getLabelFinSeriesMap(token) : new Map();
        if (labelReviewCode !== code) return; // 読み込み中に別の銘柄を開いた
        const series = seriesMap.get(code);
        labelReviewCalc = series ? calcFinancialScore(series, labelDividendMap.get(code) || [], {}, { industry, code }) : null;
        renderLabelReviewItems(code);
        renderLabelReviewSeries(series, labelDividendMap.get(code) || [], labelReviewCalc?.details?.finType);
        renderLabelPeers(code, seriesMap, nameMap);
        const valuation = formatLabelValuation(code, series);
        if (valuation) document.getElementById('label-review-overview').textContent += `\n${valuation}`;
    } catch (error) {
        console.error(error);
        document.getElementById('label-review-penalty').textContent = `業績データの読み込みに失敗しました: ${error.message}`;
    }
}

/** ②の9項目テーブル（点数・根拠・妥当／疑問・メモ）を描画する。 */
function renderLabelReviewItems(code) {
    const penaltyEl = document.getElementById('label-review-penalty');
    const table = document.getElementById('label-review-items');
    const calc = labelReviewCalc;
    if (!calc) {
        penaltyEl.textContent = '業績データにこの銘柄が無いため、9項目の採点はありません。';
        table.replaceChildren();
        return;
    }
    const saved = labelFinScoreMap.get(code);
    penaltyEl.textContent = `採点した${calc.itemCount}項目の平均 ${calc.baseTotal?.toFixed(1) ?? '－'}点`
        + (calc.penalty > 0 ? ` − 減点${calc.penalty}（${calc.ng.filter(s => s !== '配当データなし').join('／')}）` : '（減点なし）')
        + ` ＝ 合計 ${calc.total?.toFixed(1) ?? '－'}点`
        + (saved && Number.isFinite(calc.total) && Math.abs(saved.score - calc.total) >= 0.05
            ? `\n※保存済みの業績スコア（${saved.score.toFixed(1)}点）と違います。データが更新されているため、業績モードで計算・登録し直すと揃います` : '');

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    ['項目・点数（根拠）・メモ', '判断'].forEach(label => { const th = document.createElement('th'); th.textContent = label; hRow.appendChild(th); });
    thead.appendChild(hRow);

    // スマホ幅でも横スクロールせずに入力できるよう、項目名・点数・根拠・メモ欄は1つのセルに縦に並べ、判断だけ右の列にする
    const tbody = document.createElement('tbody');
    FIN_ITEMS.forEach(({ key, label, weight }) => {
        const tr = document.createElement('tr');
        const score = calc.items[key];
        const itemTd = document.createElement('td');
        const head = document.createElement('div');
        head.className = 'label-review-item-head';
        head.textContent = `${label}${weight !== 1 ? `（×${weight}）` : ''}　${Number.isFinite(score) ? `${score.toFixed(0)}点` : '－'}`;
        const basis = document.createElement('div');
        basis.className = 'label-review-item-basis';
        basis.textContent = labelReviewItemBasis(key, calc.details);
        itemTd.append(head, basis);
        tr.appendChild(itemTd);

        const checkTd = document.createElement('td');
        if (Number.isFinite(score)) {
            const select = document.createElement('select');
            select.id = `label-review-check-${key}`;
            ['', '妥当', '疑問'].forEach(v => {
                const option = document.createElement('option');
                option.value = v;
                option.textContent = v || '選択';
                select.appendChild(option);
            });
            select.addEventListener('change', () => tr.classList.toggle('label-review-doubt', select.value === '疑問'));
            checkTd.appendChild(select);
            const memo = document.createElement('input');
            memo.type = 'text';
            memo.id = `label-review-memo-${key}`;
            memo.placeholder = '疑問のときは理由を書く';
            itemTd.appendChild(memo);
        } else {
            checkTd.textContent = 'データなし';
        }
        tr.appendChild(checkTd);
        tbody.appendChild(tr);
    });
    table.replaceChildren(thead, tbody);
}

/**
 * 今の株価で見たPER・PBR（2026-12-25、brain #-636）。EPS・1株純資産は株価の年までの最新の実績（予想は使わない）。
 * 株価はlatest_prices.csv（labelYieldMapのclose）。どちらも出せなければ空文字。
 */
function formatLabelValuation(code, series) {
    const y = labelYieldMap.get(code);
    if (!y || !series) return '';
    const priceYear = Number(String(y.priceDate).slice(0, 4));
    const latest = key => (series[key] || []).filter(p => p.year <= priceYear && Number.isFinite(p.value))
        .sort((a, b) => b.year - a.year)[0];
    const eps = latest('eps');
    const bps = latest('bps');
    const parts = [];
    if (eps) parts.push(eps.value > 0 ? `PER ${(y.close / eps.value).toFixed(1)}倍（${eps.year}年度EPS ${eps.value.toLocaleString('ja-JP')}円）` : `PER：なし（${eps.year}年度は赤字）`);
    if (bps && bps.value > 0) parts.push(`PBR ${(y.close / bps.value).toFixed(2)}倍（${bps.year}年度1株純資産 ${bps.value.toLocaleString('ja-JP')}円）`);
    return parts.length ? `${parts.join('・')}　${y.priceDate}終値 ${y.close.toLocaleString('ja-JP')}円で計算` : '';
}

/**
 * 採点に使った年別の推移（業績8指標・金融向けの4項目＋1株配当）。金額は億円で表示する
 * （financials_recent.csvの金額は百万円。2026-12-25までは1e8で割っていて、1万分の1で出ていた）。
 * finTypeは金融の型（financialScore.jsのfinTypeOf）。銀行・保険は売上を「経常収益」と書く。
 */
function renderLabelReviewSeries(series, dividends, finType) {
    const table = document.getElementById('label-review-series');
    if (!series) { table.replaceChildren(); return; }
    const oku = v => (v / 100).toLocaleString('ja-JP', { maximumFractionDigits: 0 });
    const rows = [
        { key: 'revenue', label: finType === 'bank' ? '経常収益（億円）' : '売上高（億円）', fmt: oku },
        { key: 'ordinary_profit', label: '経常利益（億円。IFRS・米国基準は税引前利益）', fmt: oku },
        { key: 'eps', label: 'EPS（円）', fmt: v => v.toLocaleString('ja-JP', { maximumFractionDigits: 1 }) },
        { key: 'bps', label: '1株純資産（円）', fmt: v => v.toLocaleString('ja-JP', { maximumFractionDigits: 0 }) },
        { key: 'op_margin', label: '営業利益率（%）', fmt: v => v.toFixed(1) },
        { key: 'roe', label: 'ROE（%）', fmt: v => v.toFixed(1) },
        { key: 'equity_ratio', label: finType === 'bank' || finType === 'finance' ? '自己資本比率（%。会計上の値で、規制上の自己資本比率ではない）' : '自己資本比率（%）', fmt: v => v.toFixed(1) },
        { key: 'op_cf', label: '営業CF（億円）', fmt: oku },
        { key: 'cash', label: '現金等（億円）', fmt: oku },
        { key: 'deposits', label: '預金（億円）', fmt: oku },
        { key: 'loans', label: '貸出金（億円）', fmt: oku },
        { key: 'payout', label: '配当性向（%）', fmt: v => v.toFixed(1) },
    ].map(r => ({ ...r, points: series[r.key] || [] }))
        .concat([{ key: 'dps', label: '1株配当（円）', fmt: v => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 }), points: dividends.map(d => ({ year: d.year, value: d.amount })) }])
        .filter(r => r.points.length > 0);
    const years = [...new Set(rows.flatMap(r => r.points.map(p => p.year)))].sort((a, b) => a - b).slice(-11);

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    ['', ...years].forEach(y => { const th = document.createElement('th'); th.textContent = y; hRow.appendChild(th); });
    thead.appendChild(hRow);
    const tbody = document.createElement('tbody');
    rows.forEach(r => {
        const tr = document.createElement('tr');
        const byYear = new Map(r.points.map(p => [p.year, p.value]));
        [r.label, ...years.map(y => (Number.isFinite(byYear.get(y)) ? r.fmt(byYear.get(y)) : ''))].forEach(text => {
            const td = document.createElement('td');
            td.textContent = text;
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    table.replaceChildren(thead, tbody);
}

// ----- [ST-PEER] 同業他社との比較（2026-12-29、brain #-685。資料はdocs/peer.md） -----
// 点検で開いた1社と、同じ業種で売上（または業績スコア）の近い5社を同じ指標で並べ、業種の中央値の行も付ける。
// 業種の会社は候補一覧の母集団（業績スコアのある会社）。行を押すとその会社の点検に切り替わる
const LABEL_PEER_COLUMNS = [
    { key: 'finScore',    label: '業績',           fmt: v => v.toFixed(1) },
    { key: 'yieldPct',    label: '利回り',         fmt: v => `${v.toFixed(2)}%` },
    { key: 'per',         label: 'PER',            fmt: v => `${v.toFixed(1)}倍` },
    { key: 'pbr',         label: 'PBR',            fmt: v => `${v.toFixed(2)}倍` },
    { key: 'def',         label: 'DEF',            fmt: v => v.toFixed(1) },
    { key: 'revenue',     label: '売上（億円）',   fmt: v => v.toLocaleString('ja-JP', { maximumFractionDigits: 0 }) },
    { key: 'revenueRate', label: '売上の伸び',     fmt: v => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%/年` },
    { key: 'opMarginAvg', label: '営業利益率（5年）', fmt: v => `${v.toFixed(1)}%` },
    { key: 'roeAvg',      label: 'ROE（5年）',     fmt: v => `${v.toFixed(1)}%` },
    { key: 'equityAvg',   label: '自己資本比率（5年）', fmt: v => `${v.toFixed(1)}%` },
    { key: 'payoutAvg',   label: '配当性向（5年）', fmt: v => `${v.toFixed(1)}%` },
];

/** 1社の比べる指標（キャッシュつき）。業績の系列が無い会社も、株価・利回り・DEFだけで作る。 */
function labelPeerMetricsOf(code, seriesMap) {
    if (labelPeerMetricsCache.has(code)) return labelPeerMetricsCache.get(code);
    const series = seriesMap.get(code) || null;
    const industry = labelIndustryMap.get(code);
    const calc = series ? calcFinancialScore(series, labelDividendMap.get(code) || [], {}, { industry, code }) : null;
    const y = labelYieldMap.get(code);
    const metrics = peerMetrics({
        series, details: calc?.details || null,
        close: y?.close ?? null, priceDate: y?.priceDate || '', yieldPct: y?.yieldPct ?? null,
        finScore: labelFinScoreMap.get(code)?.score ?? null, def: labelDefMap.get(code) ?? null,
        yutai: labelYutaiMap.get(code) || null,
    });
    labelPeerMetricsCache.set(code, metrics);
    return metrics;
}

/** 同業他社との比較の表を描く。 */
function renderLabelPeers(code, seriesMap, nameMap) {
    const table = document.getElementById('label-peer-table');
    const note = document.getElementById('label-peer-note');
    if (!table) return;
    const industry = labelIndustryMap.get(code);
    if (!industry) {
        note.textContent = '業種が分からない銘柄のため、同業他社と比べられません。';
        table.replaceChildren();
        return;
    }
    const members = [...labelFinScoreMap.keys()].filter(c => labelIndustryMap.get(c) === industry)
        .map(c => ({ code: c, metrics: labelPeerMetricsOf(c, seriesMap) }));
    const target = { code, metrics: labelPeerMetricsOf(code, seriesMap) };
    const picked = pickPeers(target, members.filter(r => !labelPeerRemoved.has(r.code)), { by: labelPeerBy, count: LABEL_PEER_COUNT });
    const added = labelPeerAdded.filter(c => c !== code && !picked.some(r => r.code === c))
        .map(c => ({ code: c, metrics: labelPeerMetricsOf(c, seriesMap), added: true }));
    const rows = [{ ...target, self: true }, ...picked, ...added];
    const med = peerMedianRow(members);

    note.textContent = `${industry}（業績スコアのある${members.length}社）の中で、${labelPeerBy === 'score' ? '業績スコア' : '売上'}の近い${picked.length}社と比べています。`
        + '行を押すとその会社の点検に切り替わります。PER・PBRは最新の実績のEPS・1株純資産、5年は直近5年の平均です。'
        + (labelPeerRemoved.size ? `外した会社：${[...labelPeerRemoved].join('・')}（銘柄を替えると戻ります）。` : '');

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    ['銘柄', ...LABEL_PEER_COLUMNS.map(c => c.label), '優待', ''].forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const cell = (tr, text, title = '') => {
        const td = document.createElement('td');
        td.textContent = text;
        if (title) td.title = title;
        tr.appendChild(td);
        return td;
    };
    rows.forEach(r => {
        const tr = document.createElement('tr');
        if (r.self) tr.classList.add('selected-row');
        const nameTd = cell(tr, `${r.code} ${nameMap.get(r.code) || ''}${r.added ? '（足した会社）' : ''}`);
        nameTd.className = 'label-peer-name';
        if (r.added && labelIndustryMap.get(r.code) && labelIndustryMap.get(r.code) !== industry) nameTd.textContent += `［${labelIndustryMap.get(r.code)}］`;
        LABEL_PEER_COLUMNS.forEach(col => {
            const v = r.metrics[col.key];
            const td = cell(tr, Number.isFinite(v) ? col.fmt(v) : '－');
            if (col.key === 'per' && r.metrics.epsYear) td.title = `${r.metrics.epsYear}年度のEPSで計算`;
            if (col.key === 'pbr' && r.metrics.bpsYear) td.title = `${r.metrics.bpsYear}年度の1株純資産で計算`;
            if (col.key === 'revenue' && r.metrics.revenueYear) td.title = `${r.metrics.revenueYear}年度`;
        });
        cell(tr, r.metrics.hasYutai ? `○${r.metrics.yutaiMonths ? `（${String(r.metrics.yutaiMonths).replace(/;/g, '・')}月）` : ''}` : '', r.metrics.yutaiContent);
        const actTd = document.createElement('td');
        if (!r.self) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'run-btn run-btn--secondary label-peer-remove';
            btn.textContent = '外す';
            btn.addEventListener('click', event => {
                event.stopPropagation();
                if (r.added) labelPeerAdded = labelPeerAdded.filter(c => c !== r.code);
                else labelPeerRemoved.add(r.code);
                renderLabelPeers(code, seriesMap, nameMap);
            });
            actTd.appendChild(btn);
            tr.classList.add('clickable-row');
            tr.addEventListener('click', () => {
                openLabelReview(r.code);
                renderLabelCandidateTable();
                document.getElementById('label-review-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        }
        tr.appendChild(actTd);
        tbody.appendChild(tr);
    });
    const medTr = document.createElement('tr');
    medTr.className = 'label-peer-median';
    cell(medTr, `業種の中央値（${members.length}社）`);
    LABEL_PEER_COLUMNS.forEach(col => cell(medTr, Number.isFinite(med[col.key]) ? col.fmt(med[col.key]) : '－'));
    cell(medTr, Number.isFinite(med.yutaiShare) ? `${Math.round(med.yutaiShare * 100)}%の会社` : '');
    cell(medTr, '');
    tbody.appendChild(medTr);
    table.replaceChildren(thead, tbody);
}

/** 比べる会社の選び方・足す・外すを変えたときに描き直す。 */
async function refreshLabelPeers() {
    if (!labelReviewCode) return;
    const token = getTokenValue();
    if (!token) return;
    try {
        const [seriesMap, nameMap] = await Promise.all([getLabelFinSeriesMap(token), getMasterNameMap(token).catch(() => new Map())]);
        renderLabelPeers(labelReviewCode, seriesMap, nameMap);
    } catch (error) {
        console.error(error);
        document.getElementById('label-peer-note').textContent = `業績データの読み込みに失敗しました: ${error.message}`;
    }
}

document.querySelectorAll('input[name="label-peer-by"]').forEach(input => input.addEventListener('change', () => {
    labelPeerBy = input.value;
    refreshLabelPeers();
}));
document.getElementById('label-peer-add-btn')?.addEventListener('click', () => {
    const input = document.getElementById('label-peer-add');
    const codes = input.value.split(/[,、\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
    codes.forEach(c => {
        labelPeerRemoved.delete(c);
        if (!labelPeerAdded.includes(c)) labelPeerAdded.push(c);
    });
    input.value = '';
    refreshLabelPeers();
});

/** この銘柄の過去の点検（新しい順）。 */
function renderLabelReviewHistory(code) {
    const wrap = document.getElementById('label-review-history-wrap');
    const table = document.getElementById('label-review-history');
    const reviews = [...(labelReviewsMap.get(code) || [])].reverse();
    wrap.style.display = reviews.length ? '' : 'none';
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    ['点検日時', '判定', '業績', '利回り', '疑問の項目', '総合判断'].forEach(label => { const th = document.createElement('th'); th.textContent = label; hRow.appendChild(th); });
    thead.appendChild(hRow);
    const tbody = document.createElement('tbody');
    reviews.forEach(r => {
        const tr = document.createElement('tr');
        const doubts = FIN_ITEMS.filter(({ key }) => r[`check_${key}`] === '疑問').map(({ key, label }) => `${label}${r[`memo_${key}`] ? `：${r[`memo_${key}`]}` : ''}`);
        [r.reviewed_at, r.decision, r.fin_score, r.yield_pct ? `${r.yield_pct}%` : '', doubts.join('／'), r.summary].forEach(text => {
            const td = document.createElement('td');
            td.textContent = text ?? '';
            td.style.whiteSpace = 'pre-line';
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    table.replaceChildren(thead, tbody);
}

LABEL_REVIEW_SITES.forEach(s => {
    document.getElementById(`label-review-link-${s.id}`)?.addEventListener('click', () => {
        document.getElementById(`label-review-site-${s.id}`).checked = true;
    });
});

document.getElementById('label-review-all-ok')?.addEventListener('click', () => {
    FIN_ITEMS.forEach(({ key }) => {
        const select = document.getElementById(`label-review-check-${key}`);
        if (select && !select.value) select.value = '妥当';
    });
});

document.getElementById('label-review-save')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const statusEl = document.getElementById('label-review-status');
    const token = getTokenValue();
    const code = labelReviewCode;
    if (!token) { alert('トークンを入力してください'); return; }
    if (!code) return;
    if (!labelsLoaded) { alert('先に「読込」を押してください（既存データを取りこぼして上書きするのを防ぐため）'); return; }

    // 入力チェック：採点がある項目はすべて妥当／疑問を選ぶ・疑問はメモ必須・総合判断と判定は必須
    const itemValues = FIN_ITEMS.map(({ key, label }) => ({
        key, label,
        check: document.getElementById(`label-review-check-${key}`)?.value || '',
        memo: document.getElementById(`label-review-memo-${key}`)?.value.trim() || '',
        hasScore: !!document.getElementById(`label-review-check-${key}`),
    }));
    const unchecked = itemValues.filter(v => v.hasScore && !v.check).map(v => v.label);
    if (unchecked.length) { alert(`②で妥当／疑問を選んでいない項目があります：${unchecked.join('、')}`); return; }
    const noMemo = itemValues.filter(v => v.check === '疑問' && !v.memo).map(v => v.label);
    if (noMemo.length) { alert(`「疑問」にした項目はメモを書いてください：${noMemo.join('、')}`); return; }
    const summary = document.getElementById('label-review-summary').value.trim();
    if (!summary) { alert('④総合判断を書いてください'); return; }
    const decision = document.getElementById('label-review-decision').value;
    if (!decision) { alert('判定（付与・見送り・保留）を選んでください'); return; }
    if (decision === '付与' && pendingLabelChanges.length > 0) {
        alert('「ラベル編集」に未登録の変更があります。先にそちらを「登録」してから点検を登録してください（ラベルを一緒に保存してしまうため）');
        return;
    }

    btn.disabled = true;
    statusEl.textContent = '登録中...';
    const now = formatJstTimestamp();
    try {
        let name = '';
        try { name = (await getMasterNameMap(token)).get(code) || ''; } catch (error) { console.error(error); }
        const fin = labelFinScoreMap.get(code);
        const y = labelYieldMap.get(code);
        const calc = labelReviewCalc;
        const row = {
            code, name, reviewed_at: now, label: '高配当', decision, industry: labelIndustryMap.get(code) || '',
            fin_score: Number.isFinite(calc?.total) ? calc.total.toFixed(1) : (fin ? fin.score.toFixed(1) : ''),
            fin_rank: fin ? fin.rank : '', fin_count: fin ? labelFinScoreMap.size : '',
            penalty: calc ? calc.penalty : '', penalty_reasons: calc ? calc.ng.join('／') : (fin?.ng || ''),
            yield_pct: Number.isFinite(y?.yieldPct) ? y.yieldPct.toFixed(2) : '', dps: y ? y.dps : '', dps_year: y ? `${y.dpsYear}${y.dpsForecast ? '予' : ''}` : '',
            close: y ? y.close : '', price_date: y ? y.priceDate : '',
            sites_checked: LABEL_REVIEW_SITES.filter(s => document.getElementById(`label-review-site-${s.id}`).checked).map(s => s.label).join('／'),
            fundamental_memo: document.getElementById('label-review-fundamental').value.trim(),
            summary,
        };
        itemValues.forEach(v => {
            const score = calc?.items[v.key];
            row[`item_${v.key}`] = Number.isFinite(score) ? score.toFixed(0) : '';
            row[`check_${v.key}`] = v.check;
            row[`memo_${v.key}`] = v.memo;
        });

        // 追記型：押した時点の最新ファイルを読み直してから1行足す（別の端末で登録した分を消さないため）
        const existingText = await fetchFileIfExists(token, OWNER, DATA_REPO, LABEL_REVIEWS_PATH);
        const reviewRows = [...(existingText ? parseCsv(existingText) : []), row];
        await commitFile(token, OWNER, DATA_REPO, LABEL_REVIEWS_PATH, DATA_REPO_BRANCH, stringifyCsv(reviewRows, LABEL_REVIEW_HEADERS), `chore: 高配当の点検を記録（${code} ${decision}）`);
        labelReviewsRows = reviewRows;
        labelReviewsMap = buildLabelReviewsMap(reviewRows);

        let labelMessage = '';
        if (decision === '付与') {
            const idx = labelsRows.findIndex(r => r.code === code);
            const prev = idx !== -1 ? labelsRows[idx] : null;
            if (prev?.['L_高配当'] === '1') {
                labelMessage = '（高配当ラベルは付与済みのため変更なし）';
            } else {
                const labelRow = {
                    code, 'L_優待': '0', 'L_米国ETF': '0', 'L_優待_at': '', 'L_米国ETF_at': '', ...prev,
                    'L_高配当': '1', 'L_高配当_at': now, updated_at: now,
                };
                if (idx !== -1) labelsRows[idx] = labelRow; else labelsRows.push(labelRow);
                try {
                    await commitFile(token, OWNER, DATA_REPO, LABELS_PATH, DATA_REPO_BRANCH, stringifyCsv(labelsRows, LABEL_HEADERS), `chore: 高配当ラベルを付与（${code}）`);
                    labelsBaseline = new Map(labelsRows.map(r => [r.code, r]));
                    labelMessage = '・高配当ラベルを付けました';
                } catch (error) {
                    // 点検の記録は済んでいるので、ラベルだけ「ラベル編集」の仮登録に残して手動で登録できるようにする
                    console.error(error);
                    pendingLabelChanges.push({ code, highDiv: true, perk: labelRow['L_優待'] === '1', usEtf: labelRow['L_米国ETF'] === '1', deleted: false });
                    labelMessage = `。ただしラベルの保存に失敗しました（${error.message}）。「ラベル編集」の仮登録一覧に残したので、下の「登録」を押してください`;
                    renderAttributesPendingTable();
                }
            }
        } else if (labelsRows.find(r => r.code === code)?.['L_高配当'] === '1') {
            labelMessage = '（高配当ラベルは付いたままです。外す場合は「ラベル編集」で操作してください）';
        }

        statusEl.textContent = `${now} 点検を登録しました（${decision}）${labelMessage}`;
        resetLabelReviewInputs();
        FIN_ITEMS.forEach(({ key }) => {
            const select = document.getElementById(`label-review-check-${key}`);
            if (select) { select.value = ''; select.closest('tr')?.classList.remove('label-review-doubt'); }
            const memo = document.getElementById(`label-review-memo-${key}`);
            if (memo) memo.value = '';
        });
        renderLabelReviewHistory(code);
        renderAttributesTable();
        renderLabelCandidateTable();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `登録に失敗しました: ${error.message}`;
    } finally {
        btn.disabled = false;
    }
});

/** 現在時刻をJST・"YYYY-MM-DD HH:MM:SS"形式で返す（irbank.csvのupdated_atと表記を揃えている）。 */
function formatJstTimestamp() {
    const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const iso = jst.toISOString();
    return `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

/**
 * freshness_report.json/validation_report.jsonのchecked_at（例: "2026-08-17T05:03:27"）をJSTの
 * "YYYY/MM/DD HH:MM:SS"形式に変換する。scripts/*.pyはGitHub ActionsランナーのUTC時刻をタイムゾーン変換せず
 * そのままisoformat()で出力しているため、末尾に'Z'を補ってUTCとして明示的にパースしてからJSTへ変換する。
 */
function formatUtcIsoToJst(isoString) {
    if (!isoString) return isoString;
    const date = new Date(`${isoString}Z`);
    if (Number.isNaN(date.getTime())) return isoString;
    const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    const iso = jst.toISOString();
    return `${iso.slice(0, 10).replace(/-/g, '/')} ${iso.slice(11, 19)}`;
}

// 登録済み一覧（Expander内）：高配当・優待・米国ETFの絞り込み（チェックON時のみそのラベルが1の行に絞る。OFFは絞り込みなし）。
// 業績情報をもとにした絞り込みは将来追加予定（ここに条件を足していく想定）。
const attributesFilters = { highDiv: false, perk: false, usEtf: false };

/** attributesFiltersを適用した一覧を返す。 */
function getFilteredLabelsRows() {
    return labelsRows.filter(row =>
        (!attributesFilters.highDiv || row['L_高配当'] === '1') &&
        (!attributesFilters.perk    || row['L_優待']   === '1') &&
        (!attributesFilters.usEtf   || row['L_米国ETF'] === '1')
    );
}

/** 登録済みラベル一覧テーブルを描画する。銘柄名はmaster.csvから解決できた場合のみ表示する。 */
async function renderAttributesTable() {
    const table = document.getElementById('attributes-table');
    if (!table) return;

    const token = getTokenValue();
    let nameMap = new Map();
    if (token) {
        try { nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    }

    const cols = ['コード', '銘柄名', '高配当', '優待', '米国ETF', '業績', '高配当付与日', '更新日時'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(col => { const th = document.createElement('th'); th.textContent = col; hRow.appendChild(th); });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const rows = getFilteredLabelsRows();
    const selectedCode = document.getElementById('attributes-code').value.trim();
    if (rows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = labelsRows.length === 0
            ? 'ラベルが登録されていません'
            : '絞り込み条件に一致する銘柄がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        rows.forEach(row => {
            const tr = document.createElement('tr');
            if (row.code === selectedCode) tr.classList.add('selected-row');

            const fin = labelFinScoreMap.get(row.code);
            const values = [row.code, nameMap.get(row.code) || '', row['L_高配当'] === '1' ? '○' : '', row['L_優待'] === '1' ? '○' : '', row['L_米国ETF'] === '1' ? '○' : '', fin ? fin.score.toFixed(0) : '', (row['L_高配当_at'] || '').slice(0, 10), row.updated_at || ''];
            values.forEach(value => {
                const td = document.createElement('td');
                td.textContent = value;
                tr.appendChild(td);
            });

            tr.addEventListener('click', () => loadLabelIntoForm(row.code));
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

/** 「仮登録一覧（未登録）」テーブルを描画する。pendingLabelChanges（表示専用）の内容をそのまま出す。 */
async function renderAttributesPendingTable() {
    const table = document.getElementById('attributes-pending-table');
    if (!table) return;

    const token = getTokenValue();
    let nameMap = new Map();
    if (token) {
        try { nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    }

    const cols = ['コード', '銘柄名', '高配当', '優待', '米国ETF', '状態'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(col => { const th = document.createElement('th'); th.textContent = col; hRow.appendChild(th); });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (pendingLabelChanges.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '仮登録はありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        pendingLabelChanges.forEach(change => {
            const tr = document.createElement('tr');
            const values = [
                change.code,
                nameMap.get(change.code) || '',
                !change.deleted && change.highDiv ? '○' : '',
                !change.deleted && change.perk ? '○' : '',
                !change.deleted && change.usEtf ? '○' : '',
                change.deleted ? '削除' : '追加',
            ];
            values.forEach(value => {
                const td = document.createElement('td');
                td.textContent = value;
                tr.appendChild(td);
            });

            tr.addEventListener('click', () => loadLabelIntoForm(change.code));
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

document.getElementById('attributes-filter-high-div')?.addEventListener('change', (event) => {
    attributesFilters.highDiv = event.target.checked;
    renderAttributesTable();
});
document.getElementById('attributes-filter-perk')?.addEventListener('change', (event) => {
    attributesFilters.perk = event.target.checked;
    renderAttributesTable();
});
document.getElementById('attributes-filter-us-etf')?.addEventListener('change', (event) => {
    attributesFilters.usEtf = event.target.checked;
    renderAttributesTable();
});

/** 一覧クリック時：指定コードを編集フォームへ読み込む（銘柄名・チェック状態のプレビューはinputイベントに委譲）。 */
function loadLabelIntoForm(code) {
    const codeInput = document.getElementById('attributes-code');
    codeInput.value = code;
    codeInput.dispatchEvent(new Event('input'));
    renderAttributesTable(); // 選択行のハイライトを更新
}

/** stock/labels.csv を読み込む（未作成の場合は0件として扱う）。 */
async function loadLabels() {
    const statusEl = document.getElementById('attributes-list-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }

    statusEl.textContent = '読み込み中...';

    try {
        // scores.csv・株価・配当・業種は表示用の参考情報のため、読めなくてもラベルの読み込み自体は続ける
        const optional = promise => promise.catch(error => { console.error(error); return null; });
        // 点検記録（label_reviews.csv）は付与・見送りの判断履歴のため、読めないまま登録すると取りこぼすので必須にする
        const [text, reviewsText, scoresText, pricesText, dividendsText, industryMap, irbankText, yutaiText, yutaiManualText, yutaiHistoryText] = await Promise.all([
            fetchFileIfExists(token, OWNER, DATA_REPO, LABELS_PATH),
            fetchFileIfExists(token, OWNER, DATA_REPO, LABEL_REVIEWS_PATH),
            optional(fetchFileIfExists(token, OWNER, MARKET_REPO, SCORES_PATH)),
            optional(fetchFileIfExists(token, OWNER, MARKET_REPO, LATEST_PRICES_PATH)),
            optional(fetchFileIfExists(token, OWNER, MARKET_REPO, DIVIDENDS_PATH)),
            optional(getMasterIndustryMap(token)),
            optional(fetchFileIfExists(token, OWNER, MARKET_REPO, IRBANK_PATH)),
            optional(fetchFileIfExists(token, OWNER, MARKET_REPO, YUTAI_PATH)),
            optional(fetchFileIfExists(token, OWNER, MARKET_REPO, YUTAI_MANUAL_PATH)),
            optional(fetchFileIfExists(token, OWNER, DATA_REPO, yutaiHistoryPath())),
        ]);
        const scoresRows = scoresText ? parseCsv(scoresText) : [];
        labelFinScoreMap = buildLabelFinScoreMap(scoresRows);
        labelDefMap = new Map(scoresRows.filter(r => (r.defensive_score ?? '') !== '').map(r => [r.code, Number(r.defensive_score)]));
        labelYutaiMap = new Map(mergeYutai(yutaiText ? parseCsv(yutaiText) : [], yutaiManualText ? parseCsv(yutaiManualText) : []).map(r => [r.code, r]));
        labelYutaiValueMap = buildYutaiValueMap([...labelYutaiMap.values()], yutaiHistoryText ? parseCsv(yutaiHistoryText) : []);
        labelPeerMetricsCache = new Map();
        const dividendRows = dividendsText ? parseCsv(dividendsText) : [];
        labelYieldMap = buildLabelYieldMap(pricesText ? parseCsv(pricesText) : [], dividendRows);
        labelDividendMap = new Map();
        dividendRows.forEach(r => {
            if (!labelDividendMap.has(r.code)) labelDividendMap.set(r.code, []);
            labelDividendMap.get(r.code).push({ year: Number(r.year), amount: Number(r.amount) });
        });
        labelIndustryMap = industryMap || new Map();
        labelIrbankUrlMap = new Map((irbankText ? parseCsv(irbankText) : []).filter(r => r.url).map(r => [r.code, r.url]));
        labelReviewsRows = reviewsText ? parseCsv(reviewsText) : [];
        labelReviewsMap = buildLabelReviewsMap(labelReviewsRows);
        refreshLabelCandidateIndustryOptions();
        labelsRows = text ? parseCsv(text) : [];
        labelsLoaded = true;
        labelsBaseline = new Map(labelsRows.map(r => [r.code, r]));
        pendingLabelChanges = []; // 再読込により未登録の仮登録は破棄される（labelsRows自体を読み込み直すため）
        statusEl.textContent = text
            ? `${labelsRows.length}件を読み込みました。`
            : 'まだラベルが登録されていません（「登録」を押すと保存されます）。';
        // 検索欄に既にコードが入力済みなら、読み込んだ内容でチェック状態を再反映する
        document.getElementById('attributes-code')?.dispatchEvent(new Event('input'));
        renderAttributesTable();
        renderAttributesPendingTable();
        renderLabelCandidateTable();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `読み込みに失敗しました: ${error.message}`;
    }
}

document.getElementById('attributes-reload-btn')?.addEventListener('click', loadLabels);

// ===== [ST-YUTAI] データタブ「優待」：株主優待の一覧（2026-12-17、brain #-602。資料はdocs/yutai.md） =====
let yutaiRows = [];            // mergeYutaiの結果
let yutaiHeldCodes = new Set(); // 保有中の銘柄コード（holdings.csv）
let yutaiFetchedAt = '';
let yutaiNewsRows = [];         // yutai_news.csvの行（新設・変更・記念・廃止。brain #-688）
let yutaiWatch = new Map();     // 保有・優待/高配当ラベルの銘柄（code → 理由）

/** yutai.csv・yutai_manual.csv・保有銘柄を読み、一覧を出す。 */
async function loadYutai() {
    const statusEl = document.getElementById('yutai-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    statusEl.textContent = '読み込み中...';
    try {
        const optional = promise => promise.catch(error => { console.error(error); return null; });
        const [autoText, manualText, holdingsText, newsText, labelsText] = await Promise.all([
            fetchFileIfExists(token, OWNER, MARKET_REPO, YUTAI_PATH),
            optional(fetchFileIfExists(token, OWNER, MARKET_REPO, YUTAI_MANUAL_PATH)),
            optional(fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath())),
            optional(fetchFileIfExists(token, OWNER, MARKET_REPO, YUTAI_NEWS_PATH)),
            optional(fetchFileIfExists(token, OWNER, DATA_REPO, LABELS_PATH)),
        ]);
        const holdingsRowsForYutai = holdingsText ? parseCsv(holdingsText) : [];
        yutaiNewsRows = newsText ? parseCsv(newsText) : [];
        yutaiWatch = buildYutaiWatch(holdingsRowsForYutai, labelsText ? parseCsv(labelsText) : []);
        renderYutaiNews();
        if (!autoText) { statusEl.textContent = 'まだ優待の一覧がありません（手元のPCの定期処理が月1回作ります）。'; return; }
        const autoRows = parseCsv(autoText);
        yutaiRows = mergeYutai(autoRows, manualText ? parseCsv(manualText) : []);
        yutaiHeldCodes = new Set(holdingsRowsForYutai.map(r => r.code));
        yutaiFetchedAt = (autoRows[0]?.fetched_at || '').slice(0, 10);
        renderYutaiTable();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `読み込みに失敗しました: ${error.message}`;
    }
}

function renderYutaiTable() {
    const table = document.getElementById('yutai-table');
    const statusEl = document.getElementById('yutai-status');
    const rows = filterYutai(yutaiRows, {
        month: Number(document.getElementById('yutai-filter-month').value),
        heldOnly: document.getElementById('yutai-filter-held').checked,
        heldCodes: yutaiHeldCodes,
        search: document.getElementById('yutai-filter-search').value,
    });
    const cols = ['コード', '銘柄名', '権利確定月', '必要株数', '必要投資金額', '優待の内容', '長期', '優待利回り', '保有', '手'];
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    cols.forEach(c => { const th = document.createElement('th'); th.textContent = c; htr.appendChild(th); });
    thead.appendChild(htr);
    const tbody = document.createElement('tbody');
    rows.forEach(r => {
        const tr = document.createElement('tr');
        const values = [
            r.code, r.name,
            (r.rights_months || '').split(';').filter(Boolean).map(m => `${m}月`).join('・'),
            r.min_shares ? `${Number(r.min_shares).toLocaleString()}株` : '',
            r.min_invest ? `${Number(r.min_invest).toLocaleString()}円` : '',
            r.content || '', r.long_term || '',
            r.yutai_yield ? `${r.yutai_yield}%` : '',
            yutaiHeldCodes.has(r.code) ? '○' : '',
            r.manual?.length ? '○' : '',
        ];
        values.forEach((v, i) => {
            const td = document.createElement('td');
            if (i === 1 && r.source_url) {
                const a = document.createElement('a');
                a.href = r.source_url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = v;
                td.appendChild(a);
            } else {
                td.textContent = v;
            }
            if (i === 9 && r.manual?.length) td.title = `手で直した列：${r.manual.join('・')}${r.note ? `（${r.note}）` : ''}`;
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    table.replaceChildren(thead, tbody);
    statusEl.textContent = `${rows.length}件（全${yutaiRows.length}社。取得日：${yutaiFetchedAt || '不明'}、出典：かぶらいふ）`;
}

/** 新設・変更・記念・廃止の表（発表から30日以内。既定は保有・ラベルの銘柄だけ）。 */
function renderYutaiNews() {
    const table = document.getElementById('yutai-news-table');
    const statusEl = document.getElementById('yutai-news-status');
    if (!table) return;
    const watchOnly = document.getElementById('yutai-news-watch-only').checked;
    const today = formatJstTimestamp().slice(0, 10);
    const rows = pickYutaiNews(yutaiNewsRows, { today, days: YUTAI_NEWS_DAYS, watch: watchOnly ? yutaiWatch : null })
        .map(r => ({ ...r, watch: yutaiWatch.get(r.code) || '' }));
    const cols = ['発表日', '種類', 'コード', '銘柄名', '対象', '変更の中身・優待の内容'];
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    cols.forEach(c => { const th = document.createElement('th'); th.textContent = c; htr.appendChild(th); });
    thead.appendChild(htr);
    const tbody = document.createElement('tbody');
    rows.forEach(r => {
        const tr = document.createElement('tr');
        const what = r.detail || r.content || '（中身はサイトのページで）';
        [r.announced, YUTAI_NEWS_KIND_LABEL[r.kind] || r.kind, r.code, r.name, r.watch, what].forEach((v, i) => {
            const td = document.createElement('td');
            if (i === 3 && r.source_url) {
                const a = document.createElement('a');
                a.href = r.source_url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = v;
                td.appendChild(a);
            } else {
                td.textContent = v;
            }
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    table.replaceChildren(thead, tbody);
    const newest = yutaiNewsRows.reduce((max, r) => (r.first_seen > max ? r.first_seen : max), '');
    statusEl.textContent = yutaiNewsRows.length
        ? `${rows.length}件（${watchOnly ? '保有・優待/高配当ラベルの銘柄、' : ''}発表から${YUTAI_NEWS_DAYS}日以内。最後に新しく見つけた日：${newest || '不明'}、出典：かぶらいふ）`
        : 'まだ知らせがありません（手元のPCの定期処理が毎日、かぶらいふの更新履歴を読みます）。';
}

document.getElementById('yutai-reload-btn')?.addEventListener('click', loadYutai);
document.getElementById('yutai-news-watch-only')?.addEventListener('change', renderYutaiNews);
['yutai-filter-month', 'yutai-filter-held'].forEach(id => document.getElementById(id)?.addEventListener('change', renderYutaiTable));
document.getElementById('yutai-filter-search')?.addEventListener('input', renderYutaiTable);

// ===== [ST-YUTAIREC] 優待の記録と金額（2026-12-29、brain #-698。資料はdocs/yutai_record.md） =====
// 届いた優待1回分を stock/yutai_history.csv に1行で残し（金額はご本人の実感）、銘柄の年の価値（手入力＞記録＞サイトの額面）から
// 保有・候補一覧の「配当＋優待」の利回りと、配当履歴の「配当＋優待」の合計を出す。計算は modules/yutaiValue.js。
let yutaiValueInputs = null;  // { yieldMap, valueMap, yutaiByCode }（loadYutaiValueInputs）
let yutaiRecordRows = [];      // 優待の記録の画面で読んだ yutai_history.csv の行
let yutaiRecordHoldings = [];  // 同じく holdings.csv の行（銘柄の選び先）
let yutaiRecordEditId = '';    // 直している行のid（新しく入れるときは''）

/** 株価・配当・優待DB・手の分・優待の記録を読み、利回りの計算に使う形にする。forceでなければ前の結果を使い回す。 */
async function loadYutaiValueInputs(token, { force = false } = {}) {
    if (yutaiValueInputs && !force) return yutaiValueInputs;
    const optional = promise => promise.catch(error => { console.error(error); return null; });
    const [pricesText, dividendsText, yutaiText, manualText, historyText] = await Promise.all([
        optional(fetchFileIfExists(token, OWNER, MARKET_REPO, LATEST_PRICES_PATH)),
        optional(fetchFileIfExists(token, OWNER, MARKET_REPO, DIVIDENDS_PATH)),
        optional(fetchFileIfExists(token, OWNER, MARKET_REPO, YUTAI_PATH)),
        optional(fetchFileIfExists(token, OWNER, MARKET_REPO, YUTAI_MANUAL_PATH)),
        optional(fetchFileIfExists(token, OWNER, DATA_REPO, yutaiHistoryPath())),
    ]);
    const merged = mergeYutai(yutaiText ? parseCsv(yutaiText) : [], manualText ? parseCsv(manualText) : []);
    const historyRows = historyText ? parseCsv(historyText) : [];
    yutaiValueInputs = {
        yieldMap: buildLabelYieldMap(pricesText ? parseCsv(pricesText) : [], dividendsText ? parseCsv(dividendsText) : []),
        valueMap: buildYutaiValueMap(merged, historyRows),
        yutaiByCode: new Map(merged.map(r => [r.code, r])),
    };
    return yutaiValueInputs;
}

/** 保有の1行の配当利回り・優待利回り・配当＋優待（holdingsYieldInputsが無ければ空）。
 * sharesTotalsは所有者×銘柄の合計株数（sumSharesByOwnerCode(holdingsRows)、#-699）。 */
function holdingYieldColumns(row, sharesTotals = new Map()) {
    if (!holdingsYieldInputs) return { _divYield: null, _yutaiYield: null, _totalYield: null, _yutaiTitle: '' };
    const y = holdingsYieldInputs.yieldMap.get(row.code);
    const value = holdingsYieldInputs.valueMap.get(row.code);
    const divYield = y && Number.isFinite(y.yieldPct) ? y.yieldPct : null;
    // 必要株数は同じ所有者×銘柄の合計株数で判定し、年の価値は行の株数に応じて割り振る（#-699）
    const shares = Number(row.shares);
    const totalShares = sharesTotals.get(`${row.owner || ''}|${row.code}`) || shares;
    const yutaiYield = holdingYutaiYield(value, shares, y?.close, totalShares);
    let title = '';
    if (value && value.total !== null) {
        const pooled = totalShares > shares;
        title = `年の価値 ${value.total.toLocaleString('ja-JP')}円（` + value.parts.map(p => `${p.month}月 ${p.value === null ? '－' : `${p.value.toLocaleString('ja-JP')}円`}・${YUTAI_VALUE_SOURCE_LABEL[p.source]}`).join('／') + '）'
            + (value.minShares ? `　必要株数 ${value.minShares}株${pooled ? `（${row.owner || '所有者'}の合計 ${totalShares}株で判定）` : ''}${totalShares < value.minShares ? '（届かないため0）' : ''}` : '')
            + (pooled && totalShares >= value.minShares && shares > 0 ? `　この行の分 ${Math.round(value.total * shares / totalShares).toLocaleString('ja-JP')}円（${shares}/${totalShares}株）` : '');
    }
    return {
        _divYield: divYield, _yutaiYield: yutaiYield, _yutaiTitle: title,
        _totalYield: divYield === null && yutaiYield === null ? null : (divYield || 0) + (yutaiYield || 0),
    };
}

/** 優待の記録の画面：記録・保有・優待DBを読み、一覧と銘柄の選び先を出す。 */
async function loadYutaiRecords() {
    const statusEl = document.getElementById('yutairec-list-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }
    statusEl.textContent = '読込中...';
    try {
        // 記録と保有は必ず読む（読めないまま登録すると記録を取りこぼすため）。優待DBは額面の初期値に使う
        const [historyText, holdingsText] = await Promise.all([
            fetchFileIfExists(token, OWNER, DATA_REPO, yutaiHistoryPath()),
            fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath()),
        ]);
        await loadYutaiValueInputs(token, { force: true });
        yutaiRecordRows = historyText ? parseCsv(historyText) : [];
        yutaiRecordHoldings = holdingsText ? parseCsv(holdingsText) : [];
        renderYutaiRecordPick();
        renderYutaiRecordTable();
        if (!document.getElementById('yutairec-owner').value) document.getElementById('yutairec-owner').value = defaultOwner();
        statusEl.textContent = `${yutaiRecordRows.length}件を読み込みました。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `読込に失敗しました: ${error.message}`;
    }
}

/** 銘柄の選び先：保有中で優待DBにある銘柄（所有者ごと）。 */
function renderYutaiRecordPick() {
    const select = document.getElementById('yutairec-pick');
    const byCode = yutaiValueInputs?.yutaiByCode || new Map();
    const seen = new Set();
    const options = [];
    yutaiRecordHoldings.forEach(h => {
        const key = `${h.owner}|${h.code}`;
        if (seen.has(key) || !byCode.has(h.code)) return;
        seen.add(key);
        const y = byCode.get(h.code);
        options.push({ key, label: `${h.owner} ${h.code} ${y.name || ''}（${String(y.rights_months || '').replace(/;/g, '・')}月）` });
    });
    options.sort((a, b) => a.label.localeCompare(b.label, 'ja'));
    const first = document.createElement('option');
    first.value = '';
    first.textContent = options.length ? '選ぶと内容・額面・権利月が入ります' : '保有中の優待銘柄がありません（直接入れられます）';
    select.replaceChildren(first, ...options.map(o => {
        const option = document.createElement('option');
        option.value = o.key;
        option.textContent = o.label;
        return option;
    }));
}

/** 銘柄のかぶらいふの個別ページ（優待DBのsource_url）へのリンクを出す。URLの無い銘柄は隠す（2026-12-30、brain #-701）。 */
function showYutaiRecordSourceLink(code) {
    const link = document.getElementById('yutairec-source-link');
    if (!link) return;
    const url = code ? yutaiValueInputs?.yutaiByCode.get(String(code).trim())?.source_url : '';
    if (url) { link.href = url; link.style.display = ''; } else { link.removeAttribute('href'); link.style.display = 'none'; }
}

/** 選んだ銘柄の内容・額面・直近の権利月・今日の日付を入れる。 */
function fillYutaiRecordFromPick() {
    const key = document.getElementById('yutairec-pick').value;
    if (!key) { showYutaiRecordSourceLink(document.getElementById('yutairec-code').value); return; }
    const [owner, code] = key.split('|');
    showYutaiRecordSourceLink(code);
    const y = yutaiValueInputs?.yutaiByCode.get(code);
    if (!y) return;
    const today = formatJstTimestamp().slice(0, 10);
    const rightsMonth = latestRightsMonth(y.rights_months, today);
    const part = yutaiAnnualValue(y, []).parts.find(p => p.month === Number(rightsMonth.slice(5, 7)));
    document.getElementById('yutairec-owner').value = owner;
    document.getElementById('yutairec-code').value = code;
    document.getElementById('yutairec-name').value = y.name || '';
    document.getElementById('yutairec-rights-month').value = rightsMonth;
    document.getElementById('yutairec-received-on').value = today;
    document.getElementById('yutairec-content').value = y.content || '';
    document.getElementById('yutairec-value').value = part && part.value !== null ? part.value : '';
    document.getElementById('yutairec-face-note').textContent = part && part.value !== null
        ? `初期値は${{ manual: '手で直した金額', face: 'サイトの額面', yield: 'サイトの優待利回りから出した金額' }[part.source] || 'サイトの額面'}（${part.value.toLocaleString('ja-JP')}円）です。実感と違えば直してください。`
        : `サイトの額面が読めない銘柄です（内容に「〇円相当」が無く、優待利回りも無い）。実感の金額を入れてください。`;
}

/** 記録の一覧（届いた日の新しい順）。行を押すとフォームで直せる。 */
function renderYutaiRecordTable() {
    const table = document.getElementById('yutairec-table');
    const cols = [
        ['received_on', '届いた日'], ['rights_month', '権利月'], ['owner', '所有者'], ['code', 'コード'], ['name', '銘柄名'],
        ['content', '内容'], ['value_yen', '金額'], ['expires_on', '期限'], ['note', 'メモ'],
    ];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(([, label]) => { const th = document.createElement('th'); th.textContent = label; hRow.appendChild(th); });
    thead.appendChild(hRow);
    const tbody = document.createElement('tbody');
    const rows = [...yutaiRecordRows].sort((a, b) => String(b.received_on).localeCompare(String(a.received_on)) || Number(b.id) - Number(a.id));
    if (!rows.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = 'まだ記録がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    }
    rows.forEach(r => {
        const tr = document.createElement('tr');
        if (String(r.id) === String(yutaiRecordEditId)) tr.classList.add('selected-row');
        cols.forEach(([key]) => {
            const td = document.createElement('td');
            td.textContent = key === 'value_yen' && r.value_yen !== '' ? `${Number(r.value_yen).toLocaleString('ja-JP')}円` : (r[key] ?? '');
            tr.appendChild(td);
        });
        tr.addEventListener('click', () => loadYutaiRecordIntoForm(r.id));
        tbody.appendChild(tr);
    });
    table.replaceChildren(thead, tbody);
}

const YUTAI_RECORD_FIELDS = {
    owner: 'yutairec-owner', code: 'yutairec-code', name: 'yutairec-name', rights_month: 'yutairec-rights-month',
    received_on: 'yutairec-received-on', content: 'yutairec-content', value_yen: 'yutairec-value',
    expires_on: 'yutairec-expires-on', note: 'yutairec-note',
};

function loadYutaiRecordIntoForm(id) {
    const row = yutaiRecordRows.find(r => String(r.id) === String(id));
    if (!row) return;
    yutaiRecordEditId = String(row.id);
    Object.entries(YUTAI_RECORD_FIELDS).forEach(([key, elId]) => { document.getElementById(elId).value = row[key] ?? ''; });
    document.getElementById('yutairec-pick').value = '';
    document.getElementById('yutairec-face-note').textContent = '';
    document.getElementById('yutairec-form-title').textContent = `直す（ID: ${row.id}）`;
    showYutaiRecordSourceLink(row.code);
    document.getElementById('yutairec-delete-btn').style.display = '';
    renderYutaiRecordTable();
}

function clearYutaiRecordForm() {
    yutaiRecordEditId = '';
    Object.values(YUTAI_RECORD_FIELDS).forEach(elId => { document.getElementById(elId).value = ''; });
    document.getElementById('yutairec-owner').value = defaultOwner();
    document.getElementById('yutairec-pick').value = '';
    document.getElementById('yutairec-face-note').textContent = '';
    document.getElementById('yutairec-form-title').textContent = '新しい記録';
    showYutaiRecordSourceLink('');
    document.getElementById('yutairec-delete-btn').style.display = 'none';
    renderYutaiRecordTable();
}

/** 最新の yutai_history.csv を読み直し、change（行の配列を受けて新しい配列を返す）を当てて保存する。 */
async function commitYutaiRecords(change, message) {
    const token = getTokenValue();
    const latestText = await fetchFileIfExists(token, OWNER, DATA_REPO, yutaiHistoryPath());
    const next = change(latestText ? parseCsv(latestText) : []);
    await commitFile(token, OWNER, DATA_REPO, yutaiHistoryPath(), DATA_REPO_BRANCH, stringifyCsv(next, YUTAI_HISTORY_HEADERS), message);
    yutaiRecordRows = next;
    yutaiValueInputs = null; // 年の価値を次に計算し直す
}

document.getElementById('yutairec-reload-btn')?.addEventListener('click', loadYutaiRecords);
document.getElementById('yutairec-pick')?.addEventListener('change', fillYutaiRecordFromPick);
document.getElementById('yutairec-code')?.addEventListener('change', e => showYutaiRecordSourceLink(e.target.value));
document.getElementById('yutairec-clear-btn')?.addEventListener('click', clearYutaiRecordForm);
document.getElementById('yutairec-save-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('yutairec-save-status');
    if (!getTokenValue()) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }
    const fields = {};
    Object.entries(YUTAI_RECORD_FIELDS).forEach(([key, elId]) => { fields[key] = document.getElementById(elId).value.trim(); });
    if (!fields.owner) { alert('所有者を入力してください'); return; }
    if (!fields.code) { alert('証券コードを入力してください'); return; }
    if (!/^\d{4}-\d{2}$/.test(fields.rights_month)) { alert('権利の年月を入力してください'); return; }
    if (!fields.received_on) { alert('届いた日を入力してください'); return; }
    if (fields.value_yen === '' || !(Number(fields.value_yen) >= 0)) { alert('金額（0円以上）を入力してください'); return; }
    fields.value_yen = String(Math.round(Number(fields.value_yen)));
    fields.updated_at = formatJstTimestamp();
    const editId = yutaiRecordEditId;
    statusEl.textContent = '登録中...';
    try {
        let savedId = editId;
        await commitYutaiRecords(rows => {
            if (editId && rows.some(r => String(r.id) === editId)) return rows.map(r => (String(r.id) === editId ? { ...r, ...fields } : r));
            savedId = String(nextDividendId(rows));
            return [...rows, { id: savedId, ...fields }];
        }, `chore: 優待の記録を${editId ? '直す' : '追加'}（${fields.code} ${fields.rights_month}）`);
        statusEl.textContent = `登録しました（ID: ${savedId}）。`;
        clearYutaiRecordForm();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `登録に失敗しました: ${error.message}`;
    }
});
document.getElementById('yutairec-delete-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('yutairec-save-status');
    const editId = yutaiRecordEditId;
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }
    if (!editId || !confirm(`ID ${editId} の記録を削除しますか？`)) return;
    statusEl.textContent = '削除中...';
    try {
        await commitYutaiRecords(rows => rows.filter(r => String(r.id) !== editId), `chore: 優待の記録を削除（ID ${editId}）`);
        statusEl.textContent = `削除しました（ID: ${editId}）。`;
        clearYutaiRecordForm();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `削除に失敗しました: ${error.message}`;
    }
});

// ----- 配当履歴の「配当＋優待」：年ごと・銘柄ごとの配当の受け取り＋優待の実感 -----
let dividendYutaiRows = null;   // 優待の記録（配当履歴の「読込」で読み直す）
let dividendYutaiYear = '';     // 銘柄ごとの表で出している年

async function renderDividendYutai() {
    const statusEl = document.getElementById('dividend-yutai-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (dividendYutaiRows === null) {
        statusEl.textContent = '優待の記録を読込中...';
        try {
            const text = await fetchFileIfExists(token, OWNER, DATA_REPO, yutaiHistoryPath());
            dividendYutaiRows = text ? parseCsv(text) : [];
        } catch (error) {
            console.error(error);
            statusEl.textContent = `優待の記録の読込に失敗しました: ${error.message}`;
            return;
        }
    }
    let nameMap = new Map();
    try { nameMap = await getMasterNameMap(token); } catch (error) { console.error(error); }
    const owner = dividendListFilters.owner;
    const years = sumDividendAndYutai(dividendHistoryRows, dividendYutaiRows, { owner });
    const yen = v => `${Math.round(v).toLocaleString('ja-JP')}円`;
    statusEl.textContent = `${owner ? `所有者 ${owner}。` : 'すべての所有者。'}配当は受取日（税引後）、優待は届いた日の年で、優待の金額は「優待の記録」の実感です（記録の${dividendYutaiRows.length}件）。年を押すと銘柄ごとの内訳を出します。`;

    const yearTable = document.getElementById('dividend-yutai-year-table');
    const head = labels => {
        const thead = document.createElement('thead');
        const tr = document.createElement('tr');
        labels.forEach(l => { const th = document.createElement('th'); th.textContent = l; tr.appendChild(th); });
        thead.appendChild(tr);
        return thead;
    };
    const tbody = document.createElement('tbody');
    if (!years.some(y => y.year === dividendYutaiYear)) dividendYutaiYear = years[0]?.year || '';
    years.forEach(y => {
        const tr = document.createElement('tr');
        if (y.year === dividendYutaiYear) tr.classList.add('selected-row');
        [y.year, yen(y.dividend), yen(y.yutai), yen(y.total)].forEach(text => { const td = document.createElement('td'); td.textContent = text; tr.appendChild(td); });
        tr.addEventListener('click', () => { dividendYutaiYear = y.year; renderDividendYutai(); });
        tbody.appendChild(tr);
    });
    yearTable.replaceChildren(head(['年', '配当', '優待', '合計']), tbody);

    const current = years.find(y => y.year === dividendYutaiYear);
    document.getElementById('dividend-yutai-code-title').textContent = current ? `${current.year}年の銘柄ごと` : '';
    const codeBody = document.createElement('tbody');
    (current?.byCode || []).forEach(r => {
        const tr = document.createElement('tr');
        [r.code, nameMap.get(r.code) || r.name || '', yen(r.dividend), yen(r.yutai), yen(r.total)].forEach(text => { const td = document.createElement('td'); td.textContent = text; tr.appendChild(td); });
        codeBody.appendChild(tr);
    });
    document.getElementById('dividend-yutai-code-table').replaceChildren(head(['コード', '銘柄名', '配当', '優待', '合計']), codeBody);
}

/** 証券コード欄の入力値を、カンマ区切り（前後の空白は許容）でコード配列に分解する。空要素は除く。 */
function parseAttributesCodes(raw) {
    return raw.split(',').map(s => s.trim()).filter(Boolean);
}

// 証券コード入力のたびに、master.csvから引ける銘柄名と、labelsRowsに既存のラベル状態をプレビュー表示する。
// 複数コード（カンマ区切り）の場合は、一括適用先の確認用に銘柄名一覧のみ表示し、チェック状態の自動反映は行わない
// （コードごとに既存状態が異なりうるため、単一コードの場合のみ意味を持つ）。
document.getElementById('attributes-code')?.addEventListener('input', async () => {
    const codeInput = document.getElementById('attributes-code');
    const nameEl = document.getElementById('attributes-code-name');
    const finEl = document.getElementById('attributes-code-fin');
    const highDivEl = document.getElementById('attributes-label-high-div');
    const perkEl = document.getElementById('attributes-label-perk');
    const usEtfEl = document.getElementById('attributes-label-us-etf');
    const raw = codeInput.value.trim();
    const codes = parseAttributesCodes(raw);

    if (codes.length === 1) {
        const existing = labelsRows.find(r => r.code === codes[0]);
        highDivEl.checked = existing ? existing['L_高配当'] === '1' : false;
        perkEl.checked = existing ? existing['L_優待'] === '1' : false;
        usEtfEl.checked = existing ? existing['L_米国ETF'] === '1' : false;
    }
    // 業績スコアは単一コードのときだけ表示する（複数コードは銘柄名一覧の確認用のため）
    if (finEl) {
        const code = codes[0];
        const industry = labelIndustryMap.get(code);
        finEl.textContent = codes.length === 1 && labelsLoaded
            ? [industry ? `業種：${industry}` : '', formatLabelFinScore(code), formatLabelYield(code)].filter(Boolean).join('\n')
            : '';
    }

    const token = getTokenValue();
    if (codes.length === 0 || !token) { nameEl.textContent = ''; return; }

    try {
        const nameMap = await getMasterNameMap(token);
        if (codeInput.value.trim() !== raw) return; // 取得中に入力内容が変わっていたら破棄
        if (codes.length === 1) {
            nameEl.textContent = nameMap.has(codes[0]) ? nameMap.get(codes[0]) : '（銘柄マスタに見つかりません）';
        } else {
            nameEl.textContent = `${codes.length}件: ` + codes
                .map(c => `${c}（${nameMap.has(c) ? nameMap.get(c) : '銘柄マスタに見つかりません'}）`)
                .join('、');
        }
    } catch (error) {
        console.error(error);
        nameEl.textContent = '';
    }
});

// 「追加」：入力中のコード（カンマ区切りで複数可）すべてに、同じラベル状態をlabelsRowsへ反映する
// （GitHubへはまだ反映されない）。いずれかのラベルがONであることが前提（両方OFFでの削除は「削除」ボタンを使う）。
// 上部の「登録済み一覧」はここでは更新せず、代わりに右側の「仮登録一覧（未登録）」に今回の内容を追記する
// （同じコードを再度「追加」した場合は最新の内容で上書き）。
document.getElementById('attributes-add-btn')?.addEventListener('click', () => {
    if (!labelsLoaded) { alert('先に「読込」を押してから編集してください（既存データを取りこぼして上書きするのを防ぐため）'); return; }

    const codes = parseAttributesCodes(document.getElementById('attributes-code').value.trim());
    if (codes.length === 0) { alert('証券コードを入力してください'); return; }

    const highDiv = document.getElementById('attributes-label-high-div').checked;
    const perk = document.getElementById('attributes-label-perk').checked;
    const usEtf = document.getElementById('attributes-label-us-etf').checked;
    if (!highDiv && !perk && !usEtf) { alert('「仮登録」は、ラベルを1つ以上選んでから押してください（削除する場合は「削除」ボタンを使ってください）'); return; }

    const now = formatJstTimestamp();

    codes.forEach(code => {
        const idx = labelsRows.findIndex(r => r.code === code);
        // 付けた日時：OFF→ONにしたラベルだけ今の日時を入れ、ONのままのラベルは元の日時を引き継ぐ（OFFは空欄）
        const prev = idx !== -1 ? labelsRows[idx] : null;
        const labeledAt = (key, on) => (!on ? '' : prev && prev[key] === '1' ? (prev[`${key}_at`] || '') : now);
        const row = {
            code, 'L_高配当': highDiv ? '1' : '0', 'L_優待': perk ? '1' : '0', 'L_米国ETF': usEtf ? '1' : '0', updated_at: now,
            'L_高配当_at': labeledAt('L_高配当', highDiv), 'L_優待_at': labeledAt('L_優待', perk), 'L_米国ETF_at': labeledAt('L_米国ETF', usEtf),
        };
        if (idx !== -1) labelsRows[idx] = row; else labelsRows.push(row);

        const pendingIdx = pendingLabelChanges.findIndex(p => p.code === code);
        const pendingEntry = { code, highDiv, perk, usEtf, deleted: false };
        if (pendingIdx !== -1) pendingLabelChanges[pendingIdx] = pendingEntry; else pendingLabelChanges.push(pendingEntry);
    });

    renderAttributesPendingTable();
    renderLabelCandidateTable();
    document.getElementById('attributes-edit-status').textContent =
        `${codes.length}件を追加しました（右側に追記。累計${pendingLabelChanges.length}件）。「登録」を押すとGitHubへ反映されます。`;
});

// 「削除」：入力中のコード（カンマ区切りで複数可）をlabelsRowsから取り除く（GitHubへはまだ反映されない）。
// GitHub上に既に存在するコード（labelsBaseline）は「削除予定」として右側に残し、「登録」を押すまで確定しない。
// まだ登録されていない（今回「仮登録」しただけの）コードは、追加自体を取り消して仮登録一覧からも消す。
document.getElementById('attributes-delete-btn')?.addEventListener('click', () => {
    if (!labelsLoaded) { alert('先に「読込」を押してから編集してください（既存データを取りこぼして上書きするのを防ぐため）'); return; }

    const codes = parseAttributesCodes(document.getElementById('attributes-code').value.trim());
    if (codes.length === 0) { alert('証券コードを入力してください'); return; }

    if (!confirm(`${codes.length}件を削除対象にします。よろしいですか？（この時点ではGitHubへは反映されません。反映するには「登録」を押してください）`)) return;

    codes.forEach(code => {
        const idx = labelsRows.findIndex(r => r.code === code);
        if (idx !== -1) labelsRows.splice(idx, 1);

        const pendingIdx = pendingLabelChanges.findIndex(p => p.code === code);
        if (labelsBaseline.has(code)) {
            const pendingEntry = { code, highDiv: false, perk: false, usEtf: false, deleted: true };
            if (pendingIdx !== -1) pendingLabelChanges[pendingIdx] = pendingEntry; else pendingLabelChanges.push(pendingEntry);
        } else if (pendingIdx !== -1) {
            pendingLabelChanges.splice(pendingIdx, 1); // 未登録の追加を取り消すだけなので、仮登録一覧からも消す
        }
    });

    renderAttributesPendingTable();
    renderLabelCandidateTable();
    document.getElementById('attributes-edit-status').textContent =
        `${codes.length}件を削除対象にしました（累計${pendingLabelChanges.length}件）。「登録」を押すとGitHubへ反映されます。`;
});

document.getElementById('attributes-save-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('attributes-save-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!labelsLoaded) { alert('先に一覧の「読込」を押してから登録してください（既存データを取りこぼして上書きするのを防ぐため）'); return; }

    statusEl.textContent = '保存中...';

    try {
        const content = stringifyCsv(labelsRows, LABEL_HEADERS);
        await commitFile(token, OWNER, DATA_REPO, LABELS_PATH, DATA_REPO_BRANCH, content, 'chore: 銘柄属性ラベルを更新');
        statusEl.textContent = `登録しました（${labelsRows.length}件）。`;
        document.getElementById('attributes-list-status').textContent = `${labelsRows.length}件を読み込みました。`;
        labelsBaseline = new Map(labelsRows.map(r => [r.code, r]));
        pendingLabelChanges = []; // 登録済み一覧に反映されたので、仮登録（未登録）一覧はクリアする
        document.getElementById('attributes-edit-status').textContent = '';
        renderAttributesTable();
        renderAttributesPendingTable();
        renderLabelCandidateTable();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `保存に失敗しました: ${error.message}`;
    }
});

// ===== 銘柄属性：銘柄情報。master.csvに載らない資産の名称・業種を手動登録する =====
// past/(chk済)_C06_1_(R4)銘柄情報の手動追記.ipynbのupdate_idmapを移植した機能だが、2026-08-26に方針転換：
// stock/asset_info.csvは廃止し、master.csvを「コード→銘柄名・業種」対応の唯一の正の基準にする
// （JPX上場銘柄はJPX一覧由来の値、それ以外はsource=manual_fundとして手動登録した値を同じ列に持つ）。
// delisted.csv/extra_targets.csvと同様、仮登録の中間状態を持たず、コード指定→即時コミット方式。

let masterIndustryMapPromise = null; // 証券コード→industry33_nameのMap（Promise）。セッション中は初回取得分を使い回す
let masterRowMapPromise = null;      // 証券コード→master.csvの行全体のMap（Promise）。チェック・編集フォームへの
                                      // プリフィルで名称/資産種別/業種すべてを参照するために使う

/** master.csv を取得し、証券コード→industry33_nameのMapを返す（業種の入力補助・重複表記防止に使用）。 */
function getMasterIndustryMap(token) {
    if (!masterIndustryMapPromise) {
        masterIndustryMapPromise = fetchFile(token, OWNER, MARKET_REPO, MASTER_PATH)
            .then(text => new Map(parseCsv(text).map(r => [r.code, r.industry33_name])))
            .catch(error => { masterIndustryMapPromise = null; throw error; });
    }
    return masterIndustryMapPromise;
}

/** master.csv を取得し、証券コード→行全体のMapを返す（未登録・業種未登録チェック、編集フォームへのプリフィルに使用）。 */
function getMasterRowMap(token) {
    if (!masterRowMapPromise) {
        masterRowMapPromise = fetchFile(token, OWNER, MARKET_REPO, MASTER_PATH)
            .then(text => new Map(parseCsv(text).map(r => [r.code, r])))
            .catch(error => { masterRowMapPromise = null; throw error; });
    }
    return masterRowMapPromise;
}

/** master-fund-*の登録フォームへ、既存行（あれば）の内容を入力する。無ければコードのみ入力する。 */
function fillMasterFundForm(code, row) {
    document.getElementById('master-fund-code').value = code;
    document.getElementById('master-fund-name').value = row?.name || (row ? '' : code);
    document.getElementById('master-fund-asset-type').value = row?.asset_type || '内国株式'; // 不明な場合は最多パターンの内国株式をデフォルトにする（datalistで投資信託・外国株式・ETF・ETNへ変更可）
    document.getElementById('master-fund-industry').value = row?.industry33_name || '';
    document.getElementById('master-fund-status-select').value = row?.status === 'delisted' ? 'delisted' : 'listed';
    document.getElementById('master-fund-name').focus();
}

/** 業種入力欄（datalist）を、master.csvの既存業種一覧から再構築する（旧notebookのshow_industry_33_choices相当。
 * 表記ゆれ防止のため、新規に別表記を作る前に既存候補を提示する）。 */
async function renderMasterFundIndustryDatalist() {
    const datalist = document.getElementById('master-fund-industry-list');
    if (!datalist) return;
    const token = getTokenValue();
    if (!token) return;

    try {
        const industryMap = await getMasterIndustryMap(token);
        const choices = [...new Set(industryMap.values())].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ja'));

        datalist.replaceChildren();
        choices.forEach(choice => {
            const option = document.createElement('option');
            option.value = choice;
            datalist.appendChild(option);
        });
    } catch (error) {
        console.error(error);
    }
}

/** 登録済み一覧（master.csvのうちsource=manual_fundの行のみ）テーブルを描画する。行クリックで登録フォームに
 * 内容を読み込んで編集できるようにし、「削除」ボタンでその場でmaster.csvから該当行を削除する。 */
function renderMasterFundTable(rows) {
    const table = document.getElementById('master-fund-table');
    if (!table) return;

    const cols = ['コード', '名称', '資産種別', '業種', 'ステータス', '最終更新日', ''];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (rows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '手動登録された銘柄がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        rows.forEach(r => {
            const tr = document.createElement('tr');
            tr.style.cursor = 'pointer';
            tr.title = 'クリックで登録フォームに読み込んで編集';
            tr.addEventListener('click', () => fillMasterFundForm(r.code, r));
            [r.code, r.name, r.asset_type, r.industry33_name, r.status, r.as_of].forEach(v => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                tr.appendChild(td);
            });
            const actionTd = document.createElement('td');
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'run-btn run-btn--danger';
            delBtn.textContent = '削除';
            delBtn.addEventListener('click', (event) => {
                event.stopPropagation(); // 行クリック（編集読み込み）に伝播させない
                deleteMasterFundRow(r.code);
            });
            actionTd.appendChild(delBtn);
            tr.appendChild(actionTd);
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

/** master.csvから、source=manual_fundの該当コード行だけを削除してコミットする（JPX由来の行は対象外）。 */
async function deleteMasterFundRow(code) {
    const statusEl = document.getElementById('master-fund-list-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (!confirm(`コード「${code}」を登録済み一覧から削除しますか？`)) return;

    statusEl.textContent = '削除中...';
    try {
        const existingText = await fetchFileIfExists(token, OWNER, MARKET_REPO, MASTER_PATH);
        const rows = (existingText ? parseCsv(existingText) : [])
            .filter(r => !(r.code === code && r.source === 'manual_fund'));

        const content = stringifyCsv(rows, MASTER_COLUMNS);
        await commitFile(token, OWNER, MARKET_REPO, MASTER_PATH, DATA_REPO_BRANCH, content, 'chore: master.csvから手動登録銘柄を削除');

        masterNameMapPromise = null;
        masterIndustryMapPromise = null;
        masterRowMapPromise = null;
        statusEl.textContent = `削除しました（コード: ${code}）。`;
        await loadMasterFundList();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `削除に失敗しました: ${error.message}`;
    }
}

/** master.csv を読み込み、手動登録分（source=manual_fund）の一覧・業種datalistを再描画する。 */
async function loadMasterFundList() {
    const listStatusEl = document.getElementById('master-fund-list-status');
    const token = getTokenValue();
    if (!token) { listStatusEl.textContent = 'トークンを入力してください。'; return; }

    listStatusEl.textContent = '読込中...';
    try {
        const text = await fetchFileIfExists(token, OWNER, MARKET_REPO, MASTER_PATH);
        const rows = (text ? parseCsv(text) : []).filter(r => r.source === 'manual_fund');
        renderMasterFundTable(rows);
        await renderMasterFundIndustryDatalist();
        listStatusEl.textContent = `${rows.length}件を読み込みました。`;
    } catch (error) {
        console.error(error);
        listStatusEl.textContent = `読込に失敗しました: ${error.message}`;
    }
}

document.getElementById('master-fund-reload-btn')?.addEventListener('click', loadMasterFundList);

/** codesのうちmaster.csvで「名称未登録」または「業種未登録（名称はあるが業種が空欄）」のものをlistEl（<ul>）に
 * 一覧表示する共通処理。行クリックで登録フォームに既存内容（業種未登録の場合は名称・資産種別も含む）を読み込む。
 * 戻り値は該当件数（0件時のメッセージ判定用）。 */
function renderMasterFundMissingList(listEl, codes, rowMap) {
    listEl.replaceChildren();
    const missing = codes
        .map(code => ({ code, row: rowMap.get(code) }))
        .filter(({ row }) => !row || !row.name || !row.industry33_name);

    missing.forEach(({ code, row }) => {
        const li = document.createElement('li');
        li.textContent = !row || !row.name ? `${code}（名称未登録）` : `${code}（業種未登録）`;
        li.style.cursor = 'pointer';
        li.title = 'クリックで登録フォームに読み込む';
        li.addEventListener('click', () => fillMasterFundForm(code, row));
        listEl.appendChild(li);
    });
    return missing.length;
}

// データ品質チェック：保有銘柄（stock/holdings.csv）のうち、master.csvで名称または業種が未登録のものを
// 一覧表示する（past/(chk済)_C06_1_(R4)銘柄情報の手動追記.ipynbの「bad = merged_df[...]」相当）。
// クリックすると登録フォームに読み込む。
document.getElementById('master-fund-check-holdings-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('master-fund-check-holdings-status');
    const listEl = document.getElementById('master-fund-check-holdings-list');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }

    statusEl.textContent = 'チェック中...';
    listEl.replaceChildren();

    try {
        const [holdingsText, rowMap] = await Promise.all([
            fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath()),
            getMasterRowMap(token),
        ]);

        const holdingsCodes = [...new Set((holdingsText ? parseCsv(holdingsText) : []).map(r => r.code))];
        const missingCount = renderMasterFundMissingList(listEl, holdingsCodes, rowMap);

        statusEl.textContent = missingCount === 0
            ? `保有銘柄 ${holdingsCodes.length}件中、名称・業種とも未登録のものはありません。`
            : `保有銘柄 ${holdingsCodes.length}件中、${missingCount}件が名称または業種未登録です（クリックで登録フォームに読み込み）。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `チェックに失敗しました: ${error.message}`;
    }
});

// データ品質チェック：売買履歴（stock/realized_gains.csv）のコード列のうち、master.csvで名称または業種が
// 未登録のものを一覧表示する。クリックすると登録フォームに読み込む。
document.getElementById('master-fund-check-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('master-fund-check-status');
    const listEl = document.getElementById('master-fund-check-list');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }

    statusEl.textContent = 'チェック中...';
    listEl.replaceChildren();

    try {
        const [gainsText, rowMap] = await Promise.all([
            fetchFileIfExists(token, OWNER, DATA_REPO, realizedGainsPath()),
            getMasterRowMap(token),
        ]);

        const gainsCodes = [...new Set((gainsText ? parseCsv(gainsText) : []).map(r => r.code).filter(Boolean))];
        const missingCount = renderMasterFundMissingList(listEl, gainsCodes, rowMap);

        statusEl.textContent = missingCount === 0
            ? `売買履歴の銘柄コード ${gainsCodes.length}件中、名称・業種とも未登録のものはありません。`
            : `売買履歴の銘柄コード ${gainsCodes.length}件中、${missingCount}件が名称または業種未登録です（クリックで登録フォームに読み込み）。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `チェックに失敗しました: ${error.message}`;
    }
});

// 候補への追加・まとめてのmaster.csv登録：複数件を編集して溜めてから一括コミットできるようにする
// （売買履歴のgainsPendingRowsと同じ「仮登録一覧→まとめて保存」パターン。キーはcode）。
let masterFundPendingRows = []; // { code, name, asset_type, industry33_name, _delete }（_delete=trueは登録時に削除扱い）
renderMasterFundPendingTable(); // 初期表示で「登録候補はありません」を出す（関数宣言は巻き上げられるため定義前でも呼べる）

/** 登録候補一覧（未コミット）テーブルを描画する。行クリックで上のフォームに読み込んで編集し直せる。
 * 削除チェックは、まとめて登録した際にその行をmaster.csvから削除する指示として扱う。 */
function renderMasterFundPendingTable() {
    const table = document.getElementById('master-fund-pending-table');
    if (!table) return;

    const cols = ['コード', '名称', '資産種別', '業種', 'ステータス', '削除', ''];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (masterFundPendingRows.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '登録候補はありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        masterFundPendingRows.forEach(p => {
            const tr = document.createElement('tr');
            tr.style.cursor = 'pointer';
            tr.title = 'クリックで上のフォームに読み込んで編集';
            tr.addEventListener('click', () => fillMasterFundForm(p.code, p));
            [p.code, p.name, p.asset_type, p.industry33_name, p.status].forEach(v => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                tr.appendChild(td);
            });

            const delTd = document.createElement('td');
            const delCheckbox = document.createElement('input');
            delCheckbox.type = 'checkbox';
            delCheckbox.checked = !!p._delete;
            delCheckbox.addEventListener('click', (event) => event.stopPropagation()); // 行クリックに伝播させない
            delCheckbox.addEventListener('change', () => { p._delete = delCheckbox.checked; });
            delTd.appendChild(delCheckbox);
            tr.appendChild(delTd);

            const actionTd = document.createElement('td');
            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'run-btn run-btn--danger';
            removeBtn.textContent = '候補から外す';
            removeBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                masterFundPendingRows = masterFundPendingRows.filter(r => r.code !== p.code);
                renderMasterFundPendingTable();
            });
            actionTd.appendChild(removeBtn);
            tr.appendChild(actionTd);

            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

/** 手動登録フォームの内容をクリアする（資産種別・ステータスは連続入力しやすいよう残す）。 */
function clearMasterFundForm() {
    document.getElementById('master-fund-code').value = '';
    document.getElementById('master-fund-name').value = '';
    document.getElementById('master-fund-industry').value = '';
}

// 「仮登録」：フォームの内容を登録候補一覧（masterFundPendingRows）へcodeキーで追加・上書きする
// （まだmaster.csvへはコミットしない）。
document.getElementById('master-fund-add-btn')?.addEventListener('click', () => {
    const statusEl = document.getElementById('master-fund-add-status');
    const code = document.getElementById('master-fund-code').value.trim();
    const name = document.getElementById('master-fund-name').value.trim();
    const assetType = document.getElementById('master-fund-asset-type').value.trim();
    const industry = document.getElementById('master-fund-industry').value.trim();
    const status = document.getElementById('master-fund-status-select').value;
    if (!code || !name) { alert('コード・名称を入力してください'); return; }

    masterFundPendingRows = masterFundPendingRows.filter(r => r.code !== code);
    masterFundPendingRows.push({ code, name, asset_type: assetType, industry33_name: industry, status, _delete: false });
    renderMasterFundPendingTable();
    clearMasterFundForm();
    statusEl.textContent = `仮登録しました（コード: ${code} / 仮登録: ${masterFundPendingRows.length}件）。「登録」を押すと保存されます。`;
    document.getElementById('master-fund-code').focus();
});

// 登録：登録候補一覧（masterFundPendingRows）をまとめてmaster.csvへコミットする（source=manual_fund, statusは候補ごとに指定）。
// _delete=trueの候補はmaster.csvから該当コード（source=manual_fundのみ）を削除、それ以外は追加・更新する。
// build_stock_master.pyの積み上げマージはsource=tse_data_j以外の行をdelisted化しないため、次回のJPX一覧
// 取り込みでも追加・更新した行は消えない。
document.getElementById('master-fund-register-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('master-fund-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }
    if (masterFundPendingRows.length === 0) { alert('仮登録がありません（フォームに入力して「仮登録」を押してください）'); return; }

    statusEl.textContent = '登録中...';
    try {
        const existingText = await fetchFileIfExists(token, OWNER, MARKET_REPO, MASTER_PATH);
        const rows = existingText ? parseCsv(existingText) : [];
        const rowsMap = new Map(rows.map(r => [r.code, r]));

        const now = formatJstTimestamp().slice(0, 10);
        let upserted = 0, deleted = 0;
        masterFundPendingRows.forEach(p => {
            if (p._delete) {
                if (rowsMap.get(p.code)?.source === 'manual_fund') { rowsMap.delete(p.code); deleted++; }
                return;
            }
            rowsMap.set(p.code, {
                id: p.code, code: p.code, name: p.name, market: '', segment: '', asset_type: p.asset_type,
                industry33_code: '', industry33_name: p.industry33_name, industry17_code: '', industry17_name: '',
                scale_code: '', scale_name: '', status: p.status === 'delisted' ? 'delisted' : 'listed', source: 'manual_fund', as_of: now,
            });
            upserted++;
        });

        const content = stringifyCsv([...rowsMap.values()], MASTER_COLUMNS);
        await commitFile(token, OWNER, MARKET_REPO, MASTER_PATH, DATA_REPO_BRANCH, content, 'chore: master.csvに投信等を手動登録・削除');

        masterNameMapPromise = null;     // キャッシュ済みのnameMapを次回取得時に再構築させる
        masterIndustryMapPromise = null; // 業種Mapも同様
        masterRowMapPromise = null;      // 行全体のMapも同様
        masterFundPendingRows = [];
        renderMasterFundPendingTable();
        statusEl.textContent = `登録しました（更新・追加: ${upserted}件 / 削除: ${deleted}件 / 合計: ${rowsMap.size}件）。`;
        await loadMasterFundList();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `登録に失敗しました: ${error.message}`;
    }
});

// ===== DEF：ディフェンシブ度（景気連動度）シミュレータ（2026-08-24、データ更新タブのDEFモードへ移動） =====
// past/(chk済)_C02-2_ディフェンシブ判定ラベル付け.ipynbのスコアリングロジックを移植したもの（js/modules/defensiveScore.js）。
// 旧実装の手動教師ラベル（L_def）は廃止し、連続スコアで評価する方針に変更した。
// 2026-08-22：下落局面相関・ボラ比を別々に重み付けする方式から、両者を統合した下方β（downside beta）1本に
// よるスコアリングへ変更（購入金額加重平均でポートフォリオ全体のディフェンシブ度を出す用途に対し、加重平均が
// 数学的に厳密に合成できる指標はβだけであるため）。MDD比・重みパラメータは完全に廃止した。
// 「計算」自体は試算のみで何もコミットしない。「登録」を押した時点で初めてスコアをstock/scores.csvへ保存する
// （銘柄選定用のスコアとして積み上げる。対象コードだけ更新・追加するマージ方式で、対象外の既存スコアは残す）。
// 旧手動ラベル（REFERENCE_LABELS）は、保存先を持たない比較表示専用の参考データ（scores.csvには含めない）。
// 2026-08-22：ディフェンシブ／オフェンシブの二値判定・判定しきい値の概念を廃止し、スコアの連続値のみで評価する
// 方針に変更（判定しきい値入力欄・判定列・旧参考ラベルとの不一致ハイライトを削除。旧手動ラベルはヒストグラムの
// 参考比較表示にのみ残す）。

const SIM_FETCH_BATCH_SIZE = 6; // 株価CSVの並列取得数（多すぎるとGitHub APIのレート制限に触れやすいため控えめに）
let simResults = []; // 直近の計算結果（{ code, name, score, beta, corrDown, volRatio, periods, downPeriods, refLabel, error }）

/** SIM入力欄からパラメータを読み取る（未入力・不正値はデフォルト値にフォールバック）。 */
function getSimParams() {
    const num = (id, fallback) => {
        const v = Number(document.getElementById(id)?.value);
        return Number.isFinite(v) ? v : fallback;
    };
    return {
        years:     num('sim-years', 10),
        betaGood:  num('sim-beta-good', 0),
        betaBad:   num('sim-beta-bad', 2),
        // 指標の定義（詳細設定）。js/modules/defensiveScore.jsのcalcDefensiveScoreへそのまま渡す
        downThreshold:     num('sim-down-threshold', 0),
        returnPeriodWeeks: num('sim-return-period-weeks', 2),
        volOutlierClip:    num('sim-vol-outlier-clip', 0.5),
    };
}

/** 対象銘柄コード一覧を返す。手入力があればそれを優先し、空欄ならlabels.csvのL_高配当=1銘柄を対象にする。 */
async function resolveSimTargetCodes(token) {
    const raw = document.getElementById('sim-codes').value.trim();
    if (raw) return [...new Set(raw.split(',').map(s => s.trim()).filter(Boolean))];

    const labelsText = await fetchFileIfExists(token, OWNER, DATA_REPO, LABELS_PATH);
    const rows = labelsText ? parseCsv(labelsText) : [];
    return rows.filter(r => r['L_高配当'] === '1').map(r => r.code);
}

async function runSimCalculation() {
    const statusEl = document.getElementById('sim-status');
    const progressWrap = document.getElementById('sim-progress');
    const progressBar = document.getElementById('sim-progress-bar');
    const progressPercent = document.getElementById('sim-progress-percent');
    const runBtn = document.getElementById('sim-run-btn');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }

    runBtn.disabled = true;
    progressWrap.style.display = '';
    progressBar.value = 0;
    progressPercent.textContent = '0%';
    statusEl.textContent = '対象銘柄を確認中...';

    try {
        const [codes, benchmarkText, nameMap] = await Promise.all([
            resolveSimTargetCodes(token),
            fetchFileIfExists(token, OWNER, MARKET_REPO, `${PRICES_DIR}/${BENCHMARK_CODE}.csv`),
            getMasterNameMap(token).catch(() => new Map()),
        ]);
        if (codes.length === 0) { statusEl.textContent = '対象銘柄が0件です（証券コードを入れるか、高配当ラベルを付けてください）。'; return; }
        if (!benchmarkText) {
            statusEl.textContent = `日経平均の代わりに使うETF（${BENCHMARK_CODE}）の株価データがありません。`;
            return;
        }

        const benchmarkRows = parseCsv(benchmarkText);
        const params = getSimParams();

        const results = [];
        let done = 0;
        for (let i = 0; i < codes.length; i += SIM_FETCH_BATCH_SIZE) {
            const batch = codes.slice(i, i + SIM_FETCH_BATCH_SIZE);
            const batchResults = await Promise.all(batch.map(async code => {
                try {
                    const text = await fetchFile(token, OWNER, MARKET_REPO, `${PRICES_DIR}/${code}.csv`);
                    const result = calcDefensiveScore(parseCsv(text), benchmarkRows, params);
                    return { code, name: nameMap.get(code) || '', ...result, refLabel: REFERENCE_LABELS.get(code) || null, error: null };
                } catch (error) {
                    return { code, name: nameMap.get(code) || '', score: null, periods: 0, refLabel: REFERENCE_LABELS.get(code) || null, error: error.message };
                }
            }));
            results.push(...batchResults);
            done += batch.length;
            const pct = Math.round((done / codes.length) * 100);
            progressBar.value = pct;
            progressPercent.textContent = `${pct}%（${done}/${codes.length}）`;
        }

        simResults = results;
        const okCount = results.filter(r => Number.isFinite(r.score)).length;
        statusEl.textContent = `計算完了：${results.length}件中 ${okCount}件でスコアを算出しました（データ不足・取得エラー: ${results.length - okCount}件）。`;
        renderSimResults();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `エラー: ${error.message}`;
    } finally {
        runBtn.disabled = false;
        progressWrap.style.display = 'none';
    }
}

document.getElementById('sim-run-btn')?.addEventListener('click', runSimCalculation);
document.getElementById('sim-hist-metric')?.addEventListener('change', renderSimHistogram);

// ===== DEF：計算結果を銘柄選定用のスコアとして保存（stock/scores.csv）。
// マージ方式（上書き）：今回計算できた銘柄（スコアが算出できたもののみ。データ不足・取得エラーは対象外）だけを
// 更新・追加し、対象外の銘柄の既存スコアはそのまま残す。DEFモードはscores.csvを読み込んでキャッシュする
// ステップを持たない（読込ボタンが無い）ため、押下のたびにGitHubから最新を取得してからマージする
// （delisted.csv/extra_targets.csvの登録と同様、常に最新の内容の上にマージすることで取りこぼしを防ぐ）。
document.getElementById('sim-apply-btn')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const statusEl = document.getElementById('sim-apply-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }

    const targets = simResults.filter(r => Number.isFinite(r.score));
    if (targets.length === 0) { alert('保存できるスコアがありません（先に「計算」を実行してください）'); return; }

    btn.disabled = true;
    statusEl.textContent = '保存中...';
    try {
        const existingText = await fetchFileIfExists(token, OWNER, MARKET_REPO, SCORES_PATH);
        const scoresMap = new Map((existingText ? parseCsv(existingText) : []).map(r => [r.code, r]));

        const now = formatJstTimestamp();
        targets.forEach(r => {
            // 業績モードの列（fin_*）を消さないよう、既存行に上書きする
            scoresMap.set(r.code, { ...scoresMap.get(r.code), code: r.code, defensive_score: r.score.toFixed(1), updated_at: now });
        });

        const content = stringifyCsv([...scoresMap.values()], SCORES_HEADERS);
        await commitFile(token, OWNER, MARKET_REPO, SCORES_PATH, DATA_REPO_BRANCH, content, 'chore: ディフェンシブ度スコアを更新');
        statusEl.textContent = `登録しました（今回更新・追加：${targets.length}件 / 合計：${scoresMap.size}件）。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `保存に失敗しました: ${error.message}`;
    } finally {
        btn.disabled = false;
    }
});

function renderSimResults() {
    renderSimHistogram();
    renderSimTable();
}

// ヒストグラムに表示できる指標一覧。fieldはsimResultsの各要素のキーと対応させる。
// min/maxを指定した指標は範囲固定（score: 0〜100の定義域そのもの／corrDown: 相関係数の定義域-1〜1）。
// beta・volRatioはgood/bad閾値次第でデータの実際の範囲が変わるため、都度simResultsの実測値から自動算出する（min/max省略）。
const SIM_HIST_METRICS = {
    score:    { label: 'スコア',           field: 'score',    min: 0, max: 100, binCount: 20, decimals: 0 },
    beta:     { label: 'β',                field: 'beta',                      binCount: 20, decimals: 2 },
    corrDown: { label: '下落局面相関',     field: 'corrDown', min: -1, max: 1,  binCount: 20, decimals: 1 },
    volRatio: { label: '下落局面ボラ比',   field: 'volRatio',                  binCount: 20, decimals: 2 },
};

/** ヒストグラムの指標選択欄（sim-hist-metric）から現在の選択を読み取る。未選択・不正値は'score'にフォールバック。 */
function getSimHistMetricKey() {
    const key = document.getElementById('sim-hist-metric')?.value;
    return SIM_HIST_METRICS[key] ? key : 'score';
}

/** ヒストグラムの軸ラベル・ツールチップ用に、指標の値を桁数を揃えて文字列化する。 */
function formatSimHistValue(value, metric) {
    return value.toFixed(metric.decimals);
}

/**
 * 指標分布をdiv要素の積み上げ棒グラフで描く（外部チャートライブラリは使わない簡易実装）。
 * 各binの棒は、旧実装の手動ラベル（refLabel。past/(chk済)_C02-2_ディフェンシブ判定ラベル付け.ipynb由来）で
 * 「旧ディフェンシブ／旧オフェンシブ／参考ラベル無し」の3区分に積み上げる（現在の判定しきい値とは無関係の表示）。
 */
function renderSimHistogram() {
    const container = document.getElementById('sim-histogram');
    if (!container) return;
    container.replaceChildren();

    const metric = SIM_HIST_METRICS[getSimHistMetricKey()];
    const items = simResults
        .map(r => ({ value: r[metric.field], category: r.refLabel }))
        .filter(it => Number.isFinite(it.value));
    if (items.length === 0) {
        container.textContent = '計算するとヒストグラムが表示されます。';
        return;
    }

    const bins = buildHistogramBins(items, { min: metric.min, max: metric.max, binCount: metric.binCount });
    // 積み上げの順（DOM順＝上から下）。旧ディフェンシブを一番下（軸線側）に置く
    const stackOrder = [
        { key: '_none',     cls: 'sim-hist-seg--none' },
        { key: 'offensive', cls: 'sim-hist-seg--offensive' },
        { key: 'defensive', cls: 'sim-hist-seg--defensive' },
    ];
    renderStackedHistogram(container, bins, stackOrder, v => formatSimHistValue(v, metric));
}

/**
 * buildHistogramBinsの結果を、div要素の積み上げ棒グラフとしてcontainerに描く（DEF・業績モードで共通。2026-10-31に
 * renderSimHistogramから切り出した）。stackOrderは[{ key: カテゴリ, cls: CSSクラス }]をDOM順（上から下）で渡す。
 */
function renderStackedHistogram(container, bins, stackOrder, formatValue) {
    const maxCount = Math.max(...bins.map(b => b.count), 1);

    // 軸ラベル（数字）はバー本体（線＝border-bottomで下端を揃える行）とは別行にして線の下に出す。
    // 同じ縦積みのカラム内で下揃えしていた旧実装では、数字が付くビンだけカラムの占有高さが変わり、
    // バーの下端が列ごとにずれてがたついて見える問題があった。
    const bars = document.createElement('div');
    bars.className = 'sim-hist-bars';
    const labels = document.createElement('div');
    labels.className = 'sim-hist-labels';

    bins.forEach((bin, i) => {
        const col = document.createElement('div');
        col.className = 'sim-hist-col';

        const count = document.createElement('div');
        count.className = 'sim-hist-count';
        count.textContent = bin.count > 0 ? String(bin.count) : '';

        const stack = document.createElement('div');
        stack.className = 'sim-hist-stack';
        stack.style.height = `${(bin.count / maxCount) * 100}%`;
        stack.title = `${formatValue(bin.from)}〜${formatValue(bin.to)}: ${bin.count}件`;

        stackOrder.forEach(({ key, cls }) => {
            const segCount = bin.byCategory[key] || 0;
            if (segCount === 0) return;
            const seg = document.createElement('div');
            seg.className = `sim-hist-seg ${cls}`;
            seg.style.height = `${(segCount / bin.count) * 100}%`;
            stack.appendChild(seg);
        });

        col.append(count, stack);
        bars.appendChild(col);

        const label = document.createElement('div');
        label.className = 'sim-hist-label';
        label.textContent = i % 2 === 0 ? formatValue(bin.from) : '';
        labels.appendChild(label);
    });

    container.append(bars, labels);
}

// SIM：銘柄一覧テーブルの列定義。sortValueは並べ替えに使う生の値、formatは表示用の文字列を返す
// （format省略時はsortValueの結果をそのまま表示する）。ディフェンシブ／オフェンシブの二値判定は行わず、
// スコア・β・下落局面相関・下落局面ボラ比の連続値のみを表示する。
const SIM_TABLE_COLUMNS = [
    { key: 'code',     label: 'コード',         sortValue: r => r.code },
    { key: 'name',     label: '銘柄名',         sortValue: r => r.name },
    { key: 'score',    label: 'スコア',         sortValue: r => r.score,    format: r => Number.isFinite(r.score) ? r.score.toFixed(1) : (r.error || '－') },
    { key: 'beta',     label: 'β',              sortValue: r => r.beta,     format: r => Number.isFinite(r.beta) ? r.beta.toFixed(2) : '－' },
    { key: 'corrDown', label: '下落局面相関',   sortValue: r => r.corrDown, format: r => Number.isFinite(r.corrDown) ? r.corrDown.toFixed(2) : '－' },
    { key: 'volRatio', label: '下落局面ボラ比', sortValue: r => r.volRatio, format: r => Number.isFinite(r.volRatio) ? r.volRatio.toFixed(2) : '－' },
];

let simSortKey = 'score'; // 現在のソート対象列のkey（既定：スコア）
let simSortDir = -1;      // 1=昇順、-1=降順（既定：スコア降順。旧実装のデフォルト表示と揃えている）

/** ソート値の比較。数値同士は数値として、それ以外は文字列として比較する。
 * null/undefined/算出不能（NaN）は昇順・降順どちらでも常に末尾に回す（値が無い行が上位に来て紛らわしくなるのを防ぐ）。 */
function compareSimSortValues(a, b, dir) {
    const aEmpty = a === null || a === undefined || (typeof a === 'number' && !Number.isFinite(a));
    const bEmpty = b === null || b === undefined || (typeof b === 'number' && !Number.isFinite(b));
    if (aEmpty && bEmpty) return 0;
    if (aEmpty) return 1;
    if (bEmpty) return -1;
    if (typeof a === 'number' && typeof b === 'number') return dir * (a - b);
    return dir * String(a).localeCompare(String(b), 'ja');
}

/** 結果一覧テーブル。列ヘッダークリックでその列でソートする（同じ列の再クリックで昇順/降順トグル、
 * 別の列への切り替えは降順から始める）。既定はスコア降順。 */
function renderSimTable() {
    const table = document.getElementById('sim-table');
    if (!table) return;

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    SIM_TABLE_COLUMNS.forEach(col => {
        const th = document.createElement('th');
        th.className = 'sim-table-sortable';
        const arrow = simSortKey === col.key ? (simSortDir === 1 ? ' ▲' : ' ▼') : '';
        th.textContent = col.label + arrow;
        th.addEventListener('click', () => {
            if (simSortKey === col.key) simSortDir *= -1;
            else { simSortKey = col.key; simSortDir = -1; }
            renderSimTable();
        });
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const sortCol = SIM_TABLE_COLUMNS.find(c => c.key === simSortKey) || SIM_TABLE_COLUMNS[2];
    const sorted = [...simResults].sort((a, b) => compareSimSortValues(sortCol.sortValue(a), sortCol.sortValue(b), simSortDir));

    if (sorted.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = SIM_TABLE_COLUMNS.length;
        td.className = 'empty-cell';
        td.textContent = '計算結果がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        sorted.forEach(r => {
            const tr = document.createElement('tr');

            SIM_TABLE_COLUMNS.forEach(col => {
                const td = document.createElement('td');
                const raw = col.sortValue(r);
                td.textContent = col.format ? col.format(r) : (raw ?? '－');
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}


// ===== 業績：業績スコア（高配当ラベル判定用。2026-10-31追加） =====
// 旧#Python/250811_株式投資自動化/Python/01_Code/03_スコア化R1.ipynbの主要8項目スコアをルールから見直して移植したもの
// （計算ロジックはjs/modules/financialScore.js）。入力はstock/financials_recent.csv（notebooks/C07_業績情報取得.ipynbが
// 出力するアプリ用の軽量版）とstock/dividends.csv。DEFと同じく「計算」は試算のみで、「登録」を押した時点で
// stock/scores.csvの業績スコア列（fin_score・fin_ng・fin_updated_at）へ保存する（fin_scoreは減点後の合計、fin_ngは減点理由）。ラベルは自動では付けない
// （スコアを見て「ラベル」モードで人が付ける方針。上場廃止を自動判定しないのと同じ考え方）。
// 配当利回りはここでは評価しない（実際に買うときに別途スクリーニングする方針のため）。

const FIN_TABLE_MAX_ROWS = 300; // 一覧に描画する最大行数（全銘柄約3,700行を一度に描くとスマホで重いため。ソート・絞り込み後の上位を表示）
let finResults = []; // 直近の計算結果（{ code, name, labeled, total, baseTotal, penalty, items, ng, itemCount, details }。ngは減点理由）

/** financials_recent.csv（code, metric, {年}...の横持ち）を code -> { metric: [{ year, value }] } に変換する。 */
function buildFinancialSeriesMap(rows) {
    const map = new Map();
    rows.forEach(row => {
        if (!map.has(row.code)) map.set(row.code, {});
        map.get(row.code)[row.metric] = Object.keys(row)
            .filter(k => /^\d{4}$/.test(k) && row[k] !== '')
            .map(k => ({ year: Number(k), value: Number(row[k]) }));
    });
    return map;
}

async function runFinCalculation() {
    const statusEl = document.getElementById('fin-status');
    const runBtn = document.getElementById('fin-run-btn');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }

    runBtn.disabled = true;
    statusEl.textContent = '業績データを読み込み中...（2〜3MBあるため少し時間がかかります）';
    try {
        const [recentText, dividendsText, labelsText, nameMap, industryMap] = await Promise.all([
            fetchFileIfExists(token, OWNER, MARKET_REPO, FINANCIALS_RECENT_PATH),
            fetchFileIfExists(token, OWNER, MARKET_REPO, DIVIDENDS_PATH),
            fetchFileIfExists(token, OWNER, DATA_REPO, LABELS_PATH),
            getMasterNameMap(token).catch(() => new Map()),
            getMasterIndustryMap(token).catch(() => new Map()),
        ]);
        if (!recentText) {
            statusEl.textContent = '業績データ（stock/financials_recent.csv）がまだありません。EDINETからの取得（Fetch EDINET Financialsのワークフロー）が動くのを待ってください。';
            return;
        }
        // 業種で金融の会社の付け方を決めるので、銘柄の一覧が読めないときは計算しない（銀行が一般の会社として減点されるため）
        if (industryMap.size === 0) {
            statusEl.textContent = '銘柄の一覧（stock/master.csv）の業種が読めませんでした。金融の会社の点数が正しく出ないため、計算を止めました。しばらくしてからもう一度「計算」を押してください。';
            return;
        }

        const seriesMap = buildFinancialSeriesMap(parseCsv(recentText));
        const dividendMap = new Map();
        (dividendsText ? parseCsv(dividendsText) : []).forEach(r => {
            if (!dividendMap.has(r.code)) dividendMap.set(r.code, []);
            dividendMap.get(r.code).push({ year: Number(r.year), amount: Number(r.amount) });
        });
        const highDivCodes = new Set((labelsText ? parseCsv(labelsText) : []).filter(r => r['L_高配当'] === '1').map(r => r.code));

        const raw = document.getElementById('fin-codes').value.trim();
        const codes = raw ? [...new Set(raw.split(',').map(s => s.trim()).filter(Boolean))] : [...seriesMap.keys()];
        const missing = codes.filter(c => !seriesMap.has(c));

        finResults = codes.filter(c => seriesMap.has(c)).map(code => ({
            code,
            name: nameMap.get(code) || '',
            labeled: highDivCodes.has(code),
            ...calcFinancialScore(seriesMap.get(code), dividendMap.get(code) || [], {}, { industry: industryMap.get(code) || '', code }),
        }));

        const noNg = finResults.filter(r => r.ng.length === 0).length;
        statusEl.textContent = `計算完了：${finResults.length}件（減点なし ${noNg}件）`
            + (missing.length ? `。業績データが無いため対象外：${missing.join(', ')}` : '');
        renderFinResults();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `エラー: ${error.message}`;
    } finally {
        runBtn.disabled = false;
    }
}

document.getElementById('fin-run-btn')?.addEventListener('click', runFinCalculation);

// ヒストグラム・一覧の項目（合計＋9項目）。プルダウンの選択肢もここから作る
const FIN_METRICS = [
    { key: 'total', label: '合計', value: r => r.total },
    ...FIN_ITEMS.map(item => ({ key: item.key, label: item.label, value: r => r.items[item.key] })),
];

(function initFinHistMetricSelect() {
    const select = document.getElementById('fin-hist-metric');
    if (!select) return;
    FIN_METRICS.forEach(m => {
        const option = document.createElement('option');
        option.value = m.key;
        option.textContent = m.label;
        select.appendChild(option);
    });
    select.addEventListener('change', renderFinHistogram);
})();

function renderFinResults() {
    renderFinHistogram();
    renderFinTable();
}

/** 選択した項目の点数分布。高配当ラベルの有無で積み上げ、今のラベルとスコアが合っているかを見られるようにする。 */
function renderFinHistogram() {
    const container = document.getElementById('fin-histogram');
    if (!container) return;
    container.replaceChildren();

    const key = document.getElementById('fin-hist-metric')?.value || 'total';
    const metric = FIN_METRICS.find(m => m.key === key) || FIN_METRICS[0];
    const items = finResults
        .map(r => ({ value: metric.value(r), category: r.labeled ? 'labeled' : null }))
        .filter(it => Number.isFinite(it.value));
    if (items.length === 0) {
        container.textContent = '計算するとヒストグラムが表示されます。';
        return;
    }
    const bins = buildHistogramBins(items, { min: 0, max: 100, binCount: 20 });
    const stackOrder = [
        { key: '_none',   cls: 'sim-hist-seg--none' },
        { key: 'labeled', cls: 'sim-hist-seg--defensive' },
    ];
    renderStackedHistogram(container, bins, stackOrder, v => v.toFixed(0));
}

const formatFinScore = v => (Number.isFinite(v) ? v.toFixed(0) : '－');
const FIN_TABLE_COLUMNS = [
    { key: 'code',    label: 'コード',   sortValue: r => r.code },
    { key: 'name',    label: '銘柄名',   sortValue: r => r.name },
    { key: 'labeled', label: '高配当',   sortValue: r => (r.labeled ? 1 : 0), format: r => (r.labeled ? '★' : '') },
    // 金融の型（2026-12-25、brain #-636）。点数に入れない項目は「－」
    { key: 'finType', label: '金融',     sortValue: r => FIN_TYPE_LABELS[r.details.finType] || '', format: r => FIN_TYPE_LABELS[r.details.finType] || '' },
    ...FIN_METRICS.map(m => ({ key: m.key, label: m.label, sortValue: m.value, format: r => formatFinScore(m.value(r)) })),
    { key: 'penalty', label: '減点',     sortValue: r => r.penalty, format: r => (r.penalty > 0 ? `−${r.penalty}` : '') },
    { key: 'ng',      label: '減点理由', sortValue: r => r.ng.length, format: r => r.ng.join('／') },
];

let finSortKey = 'total';
let finSortDir = -1;

function getFilteredFinResults() {
    const noNg = document.getElementById('fin-filter-no-ng')?.checked;
    const unlabeled = document.getElementById('fin-filter-unlabeled')?.checked;
    return finResults.filter(r => (!noNg || r.ng.length === 0) && (!unlabeled || !r.labeled));
}

/** 結果一覧。列ヘッダークリックでソート（DEFの一覧と同じ操作感）。上位FIN_TABLE_MAX_ROWS行だけ描画する。 */
function renderFinTable() {
    const table = document.getElementById('fin-table');
    const note = document.getElementById('fin-table-note');
    if (!table) return;

    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    FIN_TABLE_COLUMNS.forEach(col => {
        const th = document.createElement('th');
        th.className = 'sim-table-sortable';
        const arrow = finSortKey === col.key ? (finSortDir === 1 ? ' ▲' : ' ▼') : '';
        th.textContent = col.label + arrow;
        th.addEventListener('click', () => {
            if (finSortKey === col.key) finSortDir *= -1;
            else { finSortKey = col.key; finSortDir = -1; }
            renderFinTable();
        });
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const filtered = getFilteredFinResults();
    const sortCol = FIN_TABLE_COLUMNS.find(c => c.key === finSortKey) || FIN_TABLE_COLUMNS[3];
    const sorted = [...filtered].sort((a, b) => compareSimSortValues(sortCol.sortValue(a), sortCol.sortValue(b), finSortDir));
    const shown = sorted.slice(0, FIN_TABLE_MAX_ROWS);
    if (note) {
        note.textContent = finResults.length === 0 ? ''
            : `${filtered.length}件中 ${shown.length}件を表示${filtered.length > shown.length ? `（並べ替え・絞り込み後の上位${FIN_TABLE_MAX_ROWS}件）` : ''}`;
    }

    const tbody = document.createElement('tbody');
    if (shown.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = FIN_TABLE_COLUMNS.length;
        td.className = 'empty-cell';
        td.textContent = '計算結果がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        shown.forEach(r => {
            const tr = document.createElement('tr');
            FIN_TABLE_COLUMNS.forEach(col => {
                const td = document.createElement('td');
                const raw = col.sortValue(r);
                td.textContent = col.format ? col.format(r) : (raw ?? '－');
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
    }
    table.replaceChildren(thead, tbody);
}

document.getElementById('fin-filter-no-ng')?.addEventListener('change', renderFinTable);
document.getElementById('fin-filter-unlabeled')?.addEventListener('change', renderFinTable);

// 業績：計算結果をstock/scores.csvの業績スコア列へ保存する。DEFの「登録」と同じく押下のたびに最新のscores.csvを
// 取得してからマージし、defensive_score・updated_at（DEFの列）は既存行の値をそのまま残す。
// 絞り込み（減点なしのみ等）は表示だけの機能のため、保存対象は計算した全銘柄（合計を算出できたもの）とする。
document.getElementById('fin-apply-btn')?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const statusEl = document.getElementById('fin-apply-status');
    const token = getTokenValue();
    if (!token) { alert('トークンを入力してください'); return; }

    const targets = finResults.filter(r => Number.isFinite(r.total));
    if (targets.length === 0) { alert('保存できるスコアがありません（先に「計算」を実行してください）'); return; }

    btn.disabled = true;
    statusEl.textContent = '保存中...';
    try {
        const existingText = await fetchFileIfExists(token, OWNER, MARKET_REPO, SCORES_PATH);
        const scoresMap = new Map((existingText ? parseCsv(existingText) : []).map(r => [r.code, r]));

        const now = formatJstTimestamp();
        targets.forEach(r => {
            scoresMap.set(r.code, { ...scoresMap.get(r.code), code: r.code, fin_score: r.total.toFixed(1), fin_ng: r.ng.join('／'), fin_updated_at: now });
        });

        const content = stringifyCsv([...scoresMap.values()], SCORES_HEADERS);
        await commitFile(token, OWNER, MARKET_REPO, SCORES_PATH, DATA_REPO_BRANCH, content, 'chore: 業績スコアを更新');
        labelFinScoreMap = buildLabelFinScoreMap([...scoresMap.values()]); // ラベル画面の表示にも反映する
        statusEl.textContent = `登録しました（今回更新・追加：${targets.length}件 / 合計：${scoresMap.size}件）。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `保存に失敗しました: ${error.message}`;
    } finally {
        btn.disabled = false;
    }
});

// ===== スコア：ポートフォリオスコア（200点満点） =====
// past/(chk済)_C06_2_(R5)保有銘柄分析.ipynbのcell1（投資金額別のポートフォリオ）・cell3（配当銘柄分析）を移植。
// js/modules/portfolioScore.jsに計算ロジックを分離し、ここではデータ取得・DOM描画に専念する。
// DEFモードと同じ「パラメータ調整→計算→結果表示」の試算ページで、「計算」だけでは何も保存されない。

/** 対象口座チェックボックスグループ（所有者／証券会社／口座区分）の現在の選択値を返す。
 * チェックボックスが1つも無い（まだ読み込んでいない）場合はnull（絞り込み無し）を返し、
 * 1つ以上ある場合はチェック済みの値の配列（0件もありうる＝何も一致しない）を返す。 */
function getCheckboxGroupSelection(containerId) {
    const container = document.getElementById(containerId);
    const boxes = container ? [...container.querySelectorAll('input[type="checkbox"]')] : [];
    if (boxes.length === 0) return null;
    return boxes.filter(cb => cb.checked).map(cb => cb.value);
}

/**
 * 対象口座チェックボックスグループ（所有者／証券会社／口座区分のいずれか1つ）を、指定した値一覧から
 * 再構築する。既にチェックボックスが存在する値はそのチェック状態を保持し、新規の値は既定でON
 * （2026-08-24：マルチセレクトへの変更に伴い、既定は全選択とする方針のため）にする。
 */
function renderScoreAccountFilterGroup(containerId, values) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const previousChecked = new Map(
        [...container.querySelectorAll('input[type="checkbox"]')].map(cb => [cb.value, cb.checked])
    );

    container.replaceChildren();
    if (values.length === 0) {
        container.textContent = '（保有銘柄がありません）';
        return;
    }
    values.forEach(value => {
        const label = document.createElement('label');
        label.className = 'checkbox-chip';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = value;
        input.checked = previousChecked.has(value) ? previousChecked.get(value) : true;
        label.append(input, document.createTextNode(value));
        container.appendChild(label);
    });
}

/** 対象口座チェックボックス3グループ（所有者／証券会社／口座区分）を、保有銘柄一覧に実在する値から
 * 再構築する（既存のチェック状態は保持）。 */
function renderScoreAccountFilters(holdingsRows) {
    const distinct = (field) => [...new Set((holdingsRows || []).map(r => r[field]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
    renderScoreAccountFilterGroup('score-target-owners', distinct('owner'));
    renderScoreAccountFilterGroup('score-target-brokers', distinct('broker'));
    renderScoreAccountFilterGroup('score-target-accounts', distinct('account'));
}

// ===== スコア：表示切り替え（推奨／SIM） =====
// 計算条件（対象口座・候補ラベル・各種閾値・目標配当）は両モード共通のため、モード切り替えの対象外
// （常時表示のまま）。2026-10-09追加。
const SCORE_MODES = ['suggest', 'sim'];

function renderScoreMode(mode) {
    SCORE_MODES.forEach(m => {
        document.getElementById(`score-mode-${m}`)?.classList.toggle('view-btn--active', m === mode);
        // run＝ボタン、panel＝結果。間に両モード共通の設定欄がある
        ['run', 'panel'].forEach(part => {
            const el = document.getElementById(`score-mode-${m}-${part}`);
            if (el) el.style.display = m === mode ? '' : 'none';
        });
    });
}

SCORE_MODES.forEach(mode => {
    document.getElementById(`score-mode-${mode}`)?.addEventListener('click', () => renderScoreMode(mode));
});

/** 対象口座チェックボックスの選択値をまとめて返す（js/modules/portfolioScore.jsのmatchesAccountSelection参照）。 */
function getScoreTargetSelection() {
    return {
        owners: getCheckboxGroupSelection('score-target-owners'),
        brokers: getCheckboxGroupSelection('score-target-brokers'),
        accounts: getCheckboxGroupSelection('score-target-accounts'),
    };
}

// スコアタブを開いたとき、トークンが入力済みなら対象口座チェックボックスを保有銘柄一覧から構築する
// （計算・銘柄提案の実行時にも最新のholdings.csvで再構築するため、ここでの読み込みは事前表示用）。
// 2026-09-08、あわせて計算条件一覧を取得し、このセッションでまだ何も読み込んでいなければ
// 使用回数が最も多い計算条件を自動で読み込む（読込済みなら上書きしない）。
document.getElementById('tab-score')?.addEventListener('click', async () => {
    const token = getTokenValue();
    if (!token) return;
    if (!isAdminMode() && !getPwValue()) return;
    await prepareScoreForm(token);
    await showLastRecordedScore(token);
});

/** 対象口座の選択肢を最新の保有銘柄で作り直し、計算条件が未読込なら一番使っているものを読み込む。
 * スコアタブを開いたときと、TOPの「登録」に続く計算（runScoreAfterUpload）の両方から呼ぶ。 */
async function prepareScoreForm(token) {
    const holdingsText = await fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath());
    const wasClean = isScoreConditionClean();
    renderScoreAccountFilters(holdingsText ? parseCsv(holdingsText) : []);

    // 保有銘柄に新しい証券会社などが増えると、その選択肢がONで足されて「条件が変更された」扱いになる。
    // 手で変えていないのに計算できなくなるのを防ぐため、読み込み済みの条件をもう一度当てる
    const loadedRow = scoreConditionRows.find(r => r.id === currentConditionId);
    if (wasClean && loadedRow && !isScoreConditionClean()) {
        applyConditionParamsToForm(paramsFromConditionRow(loadedRow));
        currentConditionParamsJson = JSON.stringify(getSuggestParams());
    }

    if (currentConditionId === null) {
        await loadScoreConditionsFromRemote(token);
        const best = pickMostUsedConditionRow(scoreConditionRows);
        if (best) {
            const select = document.getElementById('score-condition-select');
            applyConditionParamsToForm(paramsFromConditionRow(best));
            document.getElementById('score-condition-name').value = best.name;
            if (select) select.value = best.id;
            currentConditionId = best.id;
            currentConditionParamsJson = JSON.stringify(getSuggestParams());
            document.getElementById('score-condition-status').textContent = `自動で読み込みました：${best.name}`;
        }
    }
    renderScoreSettingsSummary();
}

/** 計算条件が読み込み済みで、読み込んだときから変更されていないか。 */
function isScoreConditionClean() {
    return currentConditionId !== null && JSON.stringify(getSuggestParams()) === currentConditionParamsJson;
}

/** たたんだ設定欄の見出しに、いまの計算条件の名前と、変更して未保存かどうかを出す。 */
function renderScoreSettingsSummary() {
    const nameEl = document.getElementById('score-settings-current');
    const row = scoreConditionRows.find(r => r.id === currentConditionId);
    if (!row) { nameEl.textContent = '計算条件は未読込'; return; }
    nameEl.textContent = `計算条件「${row.name}」${isScoreConditionClean() ? '' : '（変更あり・未保存）'}`;
}

['input', 'change'].forEach(type => document.getElementById('score-settings')?.addEventListener(type, renderScoreSettingsSummary));

/** スコアタブを開いてすぐ結果が見えるよう、まだ計算していなければ、いまの計算条件で最後に記録した結果を出す
 * （読むだけで、計算も記録もしない。2026-12-11、brain #-459）。 */
async function showLastRecordedScore(token) {
    const container = document.getElementById('score-results');
    const conditionId = currentConditionId;
    // 計算した結果（前回の記録以外）が出ているときは、そのまま残す
    const canShow = () => !scoreActionsBusy && [...container.children].every(el => el.id === 'score-last-record');
    if (conditionId === null || !canShow()) return;

    let rows;
    try {
        const text = await fetchFileIfExists(token, OWNER, DATA_REPO, scoreHistoryPath());
        rows = (text ? parseCsv(text) : []).filter(r => r.condition_id === conditionId);
    } catch (error) {
        console.error(error); // 前回の記録は参考表示なので、読めなくても「銘柄提案」はそのまま使える
        return;
    }
    if (conditionId !== currentConditionId || !canShow()) return; // 読んでいる間に条件の切り替え・計算が始まった
    container.replaceChildren();
    if (rows.length === 0) return;

    const last = rows.reduce((a, b) => (b.recorded_at > a.recorded_at ? b : a));
    const num = (key, digits) => Number(last[key]).toFixed(digits);
    const yen = amount => Math.round(amount).toLocaleString('ja-JP');
    const block = document.createElement('div');
    block.id = 'score-last-record';
    block.className = 'score-summary-block';
    const heading = document.createElement('p');
    heading.className = 'update-form-title';
    heading.textContent = `前回の記録（${last.recorded_at.slice(0, 16)}）`;
    const total = document.createElement('p');
    total.className = 'score-last-total';
    total.textContent = `${num('score_total', 1)} / 200`;
    const detail = document.createElement('p');
    detail.className = 'update-status';
    [
        `目標配当達成率: ${(Number(last.achievement_rate) * 100).toFixed(1)}% / 年間配当: ${yen(last.total_dividend)}円`,
        `推進系 ${num('score_growth_total', 1)}/${num('budget_growth', 1)}（実質利回り ${num('score_yield', 1)}、達成率 ${num('score_achievement', 1)}）`,
        `防衛系 ${num('score_risk_total', 1)}/${num('budget_risk', 1)}（業種集中 ${num('score_industry', 1)}、銘柄集中 ${num('score_stock', 1)}、DEF ${num('score_defensive', 1)}）`,
        '「銘柄提案」を押すと、いまの保有銘柄で計算し直します。',
    ].forEach(line => { const div = document.createElement('div'); div.textContent = line; detail.appendChild(div); });
    block.append(heading, total, detail);
    container.appendChild(block);
}

/** スコア計算パラメータを入力欄から読み取る（未入力・不正値はデフォルト値にフォールバック）。 */
function getScoreParams() {
    const num = (id, fallback) => {
        const v = Number(document.getElementById(id)?.value);
        return Number.isFinite(v) ? v : fallback;
    };
    return {
        targetSelection: getScoreTargetSelection(),
        yieldGood: num('score-yield-good', 8),
        yieldBad:  num('score-yield-bad', 2),
        industryCapPct: num('score-industry-cap', 10),
        industryLowerPct: num('score-industry-lower', 0.5),
        capPct: num('score-stock-cap', 4),
        targetAnnualDividend: num('score-target-dividend', 4200000),
    };
}

/** 業種別の割合（%）を降順に並べたバー配列を返す（renderScoreIndustryBarsで描画する）。 */
function buildIndustryShareList(rows, amountKey) {
    const total = rows.reduce((s, r) => s + (r[amountKey] || 0), 0);
    if (total <= 0) return [];
    const byIndustry = new Map();
    rows.forEach(r => {
        byIndustry.set(r.industry, (byIndustry.get(r.industry) || 0) + (r[amountKey] || 0));
    });
    return [...byIndustry.entries()]
        .map(([industry, amount]) => ({ industry, pct: (amount / total) * 100 }))
        .filter(item => item.pct > 0)
        .sort((a, b) => b.pct - a.pct);
}

/** 業種別配分の横棒グラフを描画する。axisMax（%）がグラフの右端＝バー幅100%に対応する
 * （2026-09-30、固定100%スケールから、データの最大値に応じた動的スケールに変更）。 */
function renderScoreIndustryBars(container, items, axisMax) {
    container.replaceChildren();
    if (items.length === 0) {
        container.textContent = '対象銘柄がありません。';
        return;
    }
    items.forEach(({ industry, pct }) => {
        const row = document.createElement('div');
        row.className = 'score-bar-row';

        const label = document.createElement('div');
        label.className = 'score-bar-label';
        label.textContent = industry;
        label.title = industry;

        const track = document.createElement('div');
        track.className = 'score-bar-track';
        const fill = document.createElement('div');
        fill.className = 'score-bar-fill';
        fill.style.width = `${Math.min(100, (pct / axisMax) * 100)}%`;
        track.appendChild(fill);

        const value = document.createElement('div');
        value.className = 'score-bar-value';
        value.textContent = `${pct.toFixed(1)}%`;

        row.append(label, track, value);
        container.appendChild(row);
    });
}

/**
 * [ST-SCORE] 利回り(補)の表示。投資金額(補)が0円（実現益で購入代金を回収済み）なら数値の代わりに「回収済み」と出す
 * （2026-12-28、brain #-679）。
 */
function formatYieldAdj(pct, investAmount, investAmountAdj) {
    if (pct != null && Number.isFinite(pct)) return `${pct.toFixed(2)}%`;
    if (investAmount > 0 && Number.isFinite(investAmountAdj) && investAmountAdj <= 0) return '回収済み';
    return '－';
}

/** 銘柄一覧テーブルを描画する（スコア対象行、投資金額降順）。 */
function renderScoreStockTable(container, rows) {
    const table = document.createElement('table');
    table.className = 'data-table';

    const cols = ['コード', '銘柄名', '業種', '株数', '取得単価', '投資金額', '投資金額(補)', '配当(1株)', '配当年度', '配当利回り(補)', 'defensive'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    const sorted = [...rows].sort((a, b) => (b.investAmount || 0) - (a.investAmount || 0));
    sorted.forEach(r => {
        const tr = document.createElement('tr');
        const values = [
            r.code, r.name, r.industry, r.shares, r.avg_cost,
            Number.isFinite(r.investAmount) ? Math.round(r.investAmount).toLocaleString('ja-JP') : '－',
            Number.isFinite(r.investAmountAdj) ? Math.round(r.investAmountAdj).toLocaleString('ja-JP') : '－',
            r.dividendPerShare ?? '－',
            r.dividendYear ? `${r.dividendYear}（${r.dividendLabel}）` : '－',
            formatYieldAdj(r.yieldAdjPct ?? r.yieldPctAdj, r.investAmount, r.investAmountAdj),
            r.defensiveScore != null ? r.defensiveScore.toFixed(1) : '－',
        ];
        values.forEach(v => {
            const td = document.createElement('td');
            td.textContent = v ?? '';
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    table.append(thead, tbody);

    const wrapper = document.createElement('div');
    wrapper.className = 'table-wrapper table-wrapper--limited';
    wrapper.appendChild(table);
    container.appendChild(wrapper);
}

/** スコアの内訳サマリーHTML（投資金額・利回り・達成率・配点内訳）を組み立てる。 */
function buildScoreSummaryHtml(score) {
    return (
        `投資金額: ${Math.round(score.totalInvest).toLocaleString('ja-JP')}円 / ` +
        `投資金額(補): ${Math.round(score.totalInvestAdj).toLocaleString('ja-JP')}円 / ` +
        `年間配当: ${Math.round(score.totalDividend).toLocaleString('ja-JP')}円` +
        `（月間配当: ${Math.round(score.totalDividend / 12).toLocaleString('ja-JP')}円）<br>` +
        `配当利回り: ${score.yieldPct.toFixed(2)}% / 配当利回り(補): ${formatYieldAdj(score.yieldAdjPct, score.totalInvest, score.totalInvestAdj)}<br>` +
        `目標配当達成率: ${score.achievementPct.toFixed(1)}%（推進系予算${score.budgetGrowth.toFixed(1)}点／防衛系予算${score.budgetRisk.toFixed(1)}点）<br>` +
        `<strong>スコア合計: ${score.scoreTotal.toFixed(1)} / ${score.scoreMax}</strong><br>` +
        `推進系 ${score.scoreGrowthTotal.toFixed(1)}/${score.budgetGrowth.toFixed(1)}` +
        `（実質利回り ${score.scoreYield.toFixed(1)}/${score.scoreYieldMax.toFixed(1)}、` +
        `達成率 ${score.scoreAchievement.toFixed(1)}/${score.scoreAchievementMax.toFixed(1)}）<br>` +
        `防衛系 ${score.scoreRiskTotal.toFixed(1)}/${score.budgetRisk.toFixed(1)}` +
        `（業種集中 ${score.scoreIndustry.toFixed(1)}/${score.scoreIndustryMax.toFixed(1)}、` +
        `銘柄集中 ${score.scoreStock.toFixed(1)}/${score.scoreStockMax.toFixed(1)}、` +
        `DEF ${score.scoreDefensive.toFixed(1)}/${score.scoreDefensiveMax.toFixed(1)}` +
        (score.defensiveWeightedAvg != null ? `〈加重平均 ${score.defensiveWeightedAvg.toFixed(1)}点〉` : '〈対象銘柄無し〉') +
        `）`
    );
}

/** 見出し＋サマリーテキストのみを描画する（2026-09-07、レーダーチャートを常時表示エリアの直後に置くため、
 * 詳細表（銘柄一覧・業種別配分）と切り離した）。calcPortfolioScoreの結果を返す（対象銘柄0件ならnull）。 */
function renderScoreSummary(container, title, rows, allCategories, params) {
    const block = document.createElement('div');
    block.className = 'score-summary-block';

    const heading = document.createElement('p');
    heading.className = 'update-form-title';
    heading.textContent = title;
    block.appendChild(heading);

    if (rows.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'placeholder-text';
        empty.textContent = '対象銘柄がありません。';
        block.appendChild(empty);
        container.appendChild(block);
        return null;
    }

    const score = calcPortfolioScore(rows, allCategories, params);
    const summary = document.createElement('p');
    summary.className = 'update-status';
    summary.innerHTML = buildScoreSummaryHtml(score);
    block.appendChild(summary);

    container.appendChild(block);
    return score;
}

/** 銘柄一覧・業種別配分（配当額／投資額ベース、2列表示）を描画する（見出し・サマリーは含まない）。
 * 2026-09-30：2列表示（左＝配当額ベース）にまとめ、軸上限を固定100%から
 * 「2つのグラフ共通の、データ最大値より大きいキリの良い数字」（computeNiceAxisMax）へ変更した
 * （共通軸にすることで、同じ業種の配当額ベース・投資額ベースの棒の長さを見比べられるようにする狙い）。 */
function renderScoreDetail(container, rows) {
    if (rows.length === 0) return;

    renderScoreStockTable(container, rows);

    const divShare = buildIndustryShareList(rows, 'dividendAmount');
    const investShare = buildIndustryShareList(rows, 'investAmountAdj');
    const axisMax = computeNiceAxisMax(Math.max(0, ...divShare.map(i => i.pct), ...investShare.map(i => i.pct)));

    const columns = document.createElement('div');
    columns.className = 'score-bar-chart-columns';
    container.appendChild(columns);

    [
        { title: '業種別配分（配当額ベース）', items: divShare },
        { title: '業種別配分（投資額ベース）', items: investShare },
    ].forEach(({ title, items }) => {
        const col = document.createElement('div');
        const colTitle = document.createElement('p');
        colTitle.className = 'update-form-title';
        colTitle.textContent = `${title}（上限${axisMax}%）`;
        col.appendChild(colTitle);
        const chart = document.createElement('div');
        chart.className = 'score-bar-chart';
        col.appendChild(chart);
        renderScoreIndustryBars(chart, items, axisMax);
        columns.appendChild(col);
    });
}

/** 1ブロック分（所有者別）のスコア結果を描画する（見出し＋サマリー＋詳細）。「その他の情報」expander内で使用。 */
function renderScoreBlock(container, title, rows, allCategories, params) {
    const score = renderScoreSummary(container, title, rows, allCategories, params);
    if (score) renderScoreDetail(container.lastElementChild, rows);
    return score;
}

/** スコア・銘柄提案の両ページで共通して使うデータ（保有銘柄・銘柄名/業種・配当・実現損益・ディフェンシブ度）を
 * まとめて取得する。holdings.csvが空の場合はholdingsRows: []を返す（呼び出し側でエラー表示を判断する）。 */
async function loadPortfolioScoreContext(token) {
    const [holdingsText, masterText, dividendsText, scoresText, realizedGainsText] = await Promise.all([
        fetchFileIfExists(token, OWNER, DATA_REPO, holdingsPath()),
        fetchFile(token, OWNER, MARKET_REPO, MASTER_PATH),
        fetchFileIfExists(token, OWNER, MARKET_REPO, DIVIDENDS_PATH),
        fetchFileIfExists(token, OWNER, MARKET_REPO, SCORES_PATH),
        fetchFileIfExists(token, OWNER, DATA_REPO, realizedGainsPath()),
    ]);

    const holdingsRows = holdingsText ? parseCsv(holdingsText) : [];
    const masterRows = parseCsv(masterText);
    const scoresRows = scoresText ? parseCsv(scoresText) : [];
    const realizedGainsRows = realizedGainsText ? parseCsv(realizedGainsText) : [];
    const dividendRows = dividendsText ? parseCsv(dividendsText) : [];

    // 銘柄名・業種：master.csvが唯一の正の基準（2026-08-26〜）。JPX上場銘柄はJPX一覧由来の値、
    // 投信等はsource=manual_fundとして手動登録した値が同じ列に入っている
    const nameMap = new Map();
    const industryMap = new Map();
    masterRows.forEach(r => { if (r.name) nameMap.set(r.code, r.name); if (r.industry33_name) industryMap.set(r.code, r.industry33_name); });

    // 業種集中スコアの下限側ペナルティ（2026-09-09追加）の分母：master.csvに実在する全業種一覧
    // （日経ETF・米国ETF・金は資産クラスであり業種ではないため対象外。2026-09-30）
    const allCategories = [...new Set(masterRows.map(r => r.industry33_name))]
        .filter(v => v && !['', '-', '0'].includes(v))
        .filter(v => !INDUSTRY_LOWER_PENALTY_EXCLUDED_CATEGORIES.includes(v));

    // 業績モードで追加した行（fin_scoreのみ。defensive_scoreは空欄）は除く。空欄を渡すとNumber('')=0となり、
    // 「ディフェンシブ度0点」と誤って扱われるため（2026-10-31、scores.csvに業績スコア列を追加した際に対応）
    const defensiveScoreMap = new Map(scoresRows.filter(r => (r.defensive_score ?? '') !== '').map(r => [r.code, r.defensive_score]));
    const dividendPickMap = buildDividendPickMap(dividendRows);
    const realizedPnlMap = buildRealizedPnlMap(realizedGainsRows);

    return { holdingsRows, masterRows, nameMap, industryMap, allCategories, defensiveScoreMap, dividendPickMap, realizedPnlMap };
}

/** JSTの今年（西暦）を返す。 */
function getJstCurrentYear() {
    return new Date(Date.now() + 9 * 60 * 60 * 1000).getUTCFullYear();
}

/**
 * スコア・銘柄提案で「配当データが古すぎない」とみなす年度の一覧を返す（昨年・今年・来年）。
 * 2026-08-23判断：当初は{今年,昨年}のみだったが、多くの日本企業は決算期（3月期等）の終わる年で
 * 配当年度を表記するIRBANK方式のため、進行中の期の予想配当が「来年」表記になるケースが多く
 * （例：2026年4月〜2027年3月期の予想は「2027年」）、暦年ベースの{今年,昨年}だけでは実際には
 * 最新の予想配当を弾いてしまっていた（実データで確認：投資額ベースで除外分の約64%がこれが原因だった）。
 * 来年分も含めることで、進行中の期の予想配当を正しく「最新」として扱えるようにする。
 */
function getDividendYearWindow() {
    const currentYear = getJstCurrentYear();
    return [currentYear - 1, currentYear, currentYear + 1];
}

// ===== スコア：現状スコアの描画（2026-08-24、旧「現状スコア」「銘柄提案」タブ切り替えを廃止し、
// 「銘柄提案」ボタン1つで現状スコア計算・銘柄提案の両方を行う1ページ構成に統合した） =====
// 2026-08-29、スコア履歴（stock/score_history.csv）の記録機能を追加。
// 2026-09-08、計算条件（stock/score_conditions.csv）の保存・読込機能を追加し、履歴の記録は手動の
// 「スコアを記録」ボタンから「銘柄提案」実行時の自動保存（1日1回・同日は上書き）へ変更した。すべての
// 計算結果は必ずいずれかの計算条件idに紐づく（未保存・変更中は「銘柄提案」自体を実行させない）ため、
// パラメータの異なる履歴同士を誤って比較しない設計にしている。

let latestOverallScore = null; // 直近に計算した【全体】ブロックのcalcPortfolioScore結果（履歴保存用）
let latestScopeNote = '';      // 直近計算時の対象口座選択の説明文（記録時にnote列へ残す）

let scoreConditionRows = [];             // 直近フェッチしたstock/score_conditions.csvの内容
let currentConditionId = null;           // 現在フォームに読み込まれている計算条件のid（未読込ならnull）
let currentConditionParamsJson = null;   // 読込/保存直後のgetSuggestParams()のJSON文字列（dirty判定の基準）

// 2026-09-08：「銘柄提案」（score_history.csv／score_conditions.csvへ書き込む）と「計算条件 保存」
// （score_conditions.csvへ書き込む）は別ボタンだが同じファイルへ書き込みうるため、片方の実行中は
// もう片方も押せないようにする（GitHub Contents APIのsha競合＝409エラーを避けるため）。
let scoreActionsBusy = false;
function setScoreActionsBusy(busy) {
    scoreActionsBusy = busy;
    ['suggest-run-btn', 'score-condition-save-btn', 'score-condition-load-btn', 'score-condition-delete-btn'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = busy;
    });
}

function nextScoreHistoryId(rows) {
    const maxId = rows.reduce((max, r) => {
        const n = parseInt(r.id, 10);
        return Number.isNaN(n) ? max : Math.max(max, n);
    }, 0);
    return maxId + 1;
}

function nextConditionId(rows) {
    const maxId = rows.reduce((max, r) => {
        const n = parseInt(r.id, 10);
        return Number.isNaN(n) ? max : Math.max(max, n);
    }, 0);
    return maxId + 1;
}

/** 対象口座の選択内容を、履歴のnote列に残すための短い説明文にする。 */
function describeTargetSelection(selection) {
    const describe = (label, list) => `${label}:${list == null ? '全' : (list.length ? list.join('・') : 'なし')}`;
    return [
        describe('所有者', selection.owners),
        describe('証券会社', selection.brokers),
        describe('口座区分', selection.accounts),
    ].join(' / ');
}

/** 計算条件の<select>を、scoreConditionRowsの内容で再構築する（先頭に「(新規)」を追加）。 */
function renderScoreConditionOptions() {
    const select = document.getElementById('score-condition-select');
    if (!select) return;
    const selected = select.value;
    select.replaceChildren();
    const newOpt = document.createElement('option');
    newOpt.value = '';
    newOpt.textContent = '(新規)';
    select.appendChild(newOpt);
    // 2026-09-09：使用回数（use_count）が多い順に表示する（同数はidが小さい方＝古い方を先に）
    [...scoreConditionRows]
        .sort((a, b) => (Number(b.use_count) || 0) - (Number(a.use_count) || 0) || (Number(a.id) - Number(b.id)))
        .forEach(row => {
            const opt = document.createElement('option');
            opt.value = row.id;
            opt.textContent = `${row.name}（使用${row.use_count || 0}回）`;
            select.appendChild(opt);
        });
    if ([...select.options].some(o => o.value === selected)) select.value = selected;
}

/** stock/score_conditions.csvを取得し、scoreConditionRows・<select>を更新する。 */
async function loadScoreConditionsFromRemote(token) {
    const text = await fetchFileIfExists(token, OWNER, DATA_REPO, scoreConditionsPath());
    scoreConditionRows = text ? parseCsv(text) : [];
    renderScoreConditionOptions();
}

/** paramsFromConditionRowで得たparamsを、スコアタブの各入力欄へ反映する（DOM操作はこの関数に集約）。 */
function applyConditionParamsToForm(params) {
    const setChecked = (containerId, list) => {
        if (list == null) return; // null＝全選択のまま触らない
        const container = document.getElementById(containerId);
        if (!container) return;
        container.querySelectorAll('input[type="checkbox"]').forEach(cb => {
            cb.checked = list.includes(cb.value);
        });
    };
    setChecked('score-target-owners', params.targetSelection.owners);
    setChecked('score-target-brokers', params.targetSelection.brokers);
    setChecked('score-target-accounts', params.targetSelection.accounts);

    document.getElementById('suggest-label-high-div').checked = params.candidateLabels.highDiv;
    document.getElementById('suggest-label-perk').checked = params.candidateLabels.perk;
    document.getElementById('suggest-label-us-etf').checked = params.candidateLabels.usEtf;
    document.getElementById('suggest-label-other').checked = params.candidateLabels.other;

    document.getElementById('score-yield-good').value = params.yieldGood;
    document.getElementById('score-yield-bad').value = params.yieldBad;
    document.getElementById('score-industry-cap').value = params.industryCapPct;
    document.getElementById('score-industry-lower').value = params.industryLowerPct;
    document.getElementById('score-stock-cap').value = params.capPct;
    document.getElementById('score-target-dividend').value = params.targetAnnualDividend;
    document.getElementById('suggest-industry-excluded').value = params.excludedCandidateIndustries.join(', ');
    document.getElementById('suggest-min-invest').value = params.minInvestAmount;
    document.getElementById('suggest-topn').value = params.topN;
}

/** 「計算条件 読込」ボタン：<select>で選んだ条件をフォームへ反映し、dirty判定の基準を更新する。 */
document.getElementById('score-condition-load-btn')?.addEventListener('click', () => {
    const statusEl = document.getElementById('score-condition-status');
    const select = document.getElementById('score-condition-select');
    const row = scoreConditionRows.find(r => r.id === select.value);
    if (!row) { statusEl.textContent = '読み込む計算条件を選択してください。'; return; }

    applyConditionParamsToForm(paramsFromConditionRow(row));
    document.getElementById('score-condition-name').value = row.name;
    if (currentConditionId !== row.id) resetScoreHistoryState(); // 別条件に切り替えたら前条件の履歴表示を持ち越さない
    currentConditionId = row.id;
    currentConditionParamsJson = JSON.stringify(getSuggestParams());
    statusEl.textContent = `読み込みました：${row.name}`;
    renderScoreSettingsSummary();
    showLastRecordedScore(getTokenValue());
});

/** 「計算条件 保存」ボタン：現在のフォーム値を、選択中の条件に上書き保存、または新規条件として保存する。 */
document.getElementById('score-condition-save-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('score-condition-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }
    if (scoreActionsBusy) return; // 「銘柄提案」等の他の書き込み中は多重実行を防ぐ

    setScoreActionsBusy(true);
    statusEl.textContent = '保存中...';
    try {
        const select = document.getElementById('score-condition-select');
        const nameInput = document.getElementById('score-condition-name');
        const params = getSuggestParams();
        const now = formatJstTimestamp();

        const existingText = await fetchFileIfExists(token, OWNER, DATA_REPO, scoreConditionsPath());
        const rows = existingText ? parseCsv(existingText) : [];

        const editingId = select.value; // 既存条件を選択中ならそのid、「(新規)」なら空文字
        const existing = rows.find(r => r.id === editingId);

        const meta = existing
            ? { id: existing.id, name: nameInput.value.trim() || existing.name, createdAt: existing.created_at, updatedAt: now, useCount: existing.use_count, lastUsedAt: existing.last_used_at }
            : { id: String(nextConditionId(rows)), name: nameInput.value.trim(), createdAt: now, updatedAt: now, useCount: 0, lastUsedAt: '' };
        const row = conditionRowFromParams(meta, params);

        const nextRows = existing ? rows.map(r => (r.id === existing.id ? row : r)) : [...rows, row];
        await commitFile(token, OWNER, DATA_REPO, scoreConditionsPath(), DATA_REPO_BRANCH, stringifyCsv(nextRows, SCORE_CONDITIONS_HEADERS), 'chore: 計算条件を保存');

        scoreConditionRows = nextRows;
        renderScoreConditionOptions();
        select.value = row.id;
        nameInput.value = row.name;
        currentConditionId = row.id;
        currentConditionParamsJson = JSON.stringify(params);
        statusEl.textContent = `保存しました：${row.name}`;
        renderScoreSettingsSummary();
        showLastRecordedScore(token);
    } catch (error) {
        console.error(error);
        statusEl.textContent = `保存に失敗しました: ${error.message}`;
    } finally {
        setScoreActionsBusy(false);
    }
});

/** 「計算条件 削除」ボタン：<select>で選んだ計算条件をstock/score_conditions.csvから削除する。
 * 2026-09-09追加。score_history.csvに記録済みの計算結果（condition_id）は削除しない（記録として残す）。 */
document.getElementById('score-condition-delete-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('score-condition-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }
    if (scoreActionsBusy) return; // 「銘柄提案」等の他の書き込み中は多重実行を防ぐ

    const select = document.getElementById('score-condition-select');
    const target = scoreConditionRows.find(r => r.id === select.value);
    if (!target) { statusEl.textContent = '削除する計算条件を選択してください。'; return; }
    if (!confirm(`計算条件「${target.name}」を削除します。よろしいですか？（記録済みのスコア履歴は削除されません）`)) return;

    setScoreActionsBusy(true);
    statusEl.textContent = '削除中...';
    try {
        const existingText = await fetchFileIfExists(token, OWNER, DATA_REPO, scoreConditionsPath());
        const rows = existingText ? parseCsv(existingText) : [];
        const nextRows = rows.filter(r => r.id !== target.id);
        await commitFile(token, OWNER, DATA_REPO, scoreConditionsPath(), DATA_REPO_BRANCH, stringifyCsv(nextRows, SCORE_CONDITIONS_HEADERS), 'chore: 計算条件を削除');

        scoreConditionRows = nextRows;
        renderScoreConditionOptions();
        if (currentConditionId === target.id) {
            // 削除したのが現在読込中の条件だった場合、未読込状態に戻す（保存し直すまで「銘柄提案」は実行不可になる）
            currentConditionId = null;
            currentConditionParamsJson = null;
            document.getElementById('score-condition-select').value = '';
            document.getElementById('score-condition-name').value = '';
        }
        statusEl.textContent = `削除しました：${target.name}`;
        renderScoreSettingsSummary();
    } catch (error) {
        console.error(error);
        statusEl.textContent = `削除に失敗しました: ${error.message}`;
    } finally {
        setScoreActionsBusy(false);
    }
});

/** stock/score_history.csvへ、【全体】スコア1行を自動保存する（同一条件・同日の既存行があれば上書き、
 * なければ追記）。「銘柄提案」実行のたびに1日1回だけ記録される。 */
async function saveScoreHistorySnapshot(token, score, conditionId, scopeNote) {
    const existingText = await fetchFileIfExists(token, OWNER, DATA_REPO, scoreHistoryPath());
    const rows = existingText ? parseCsv(existingText) : [];
    const today = formatJstTimestamp().slice(0, 10);
    const existing = rows.find(r => r.condition_id === conditionId && (r.recorded_at || '').slice(0, 10) === today);

    const row = {
        id: existing ? existing.id : String(nextScoreHistoryId(rows)),
        condition_id: conditionId,
        recorded_at: formatJstTimestamp(),
        note: scopeNote,
        total_invest_adj: Math.round(score.totalInvestAdj),
        total_dividend: Math.round(score.totalDividend),
        achievement_rate: score.achievementRate.toFixed(4),
        budget_growth: score.budgetGrowth.toFixed(2),
        budget_risk: score.budgetRisk.toFixed(2),
        score_yield: score.scoreYield.toFixed(2),
        score_achievement: score.scoreAchievement.toFixed(2),
        score_industry: score.scoreIndustry.toFixed(2),
        score_stock: score.scoreStock.toFixed(2),
        score_defensive: score.scoreDefensive.toFixed(2),
        score_growth_total: score.scoreGrowthTotal.toFixed(2),
        score_risk_total: score.scoreRiskTotal.toFixed(2),
        score_total: score.scoreTotal.toFixed(2),
        yield_ratio: score.scoreYieldRatio.toFixed(4),
        industry_ratio: score.scoreIndustryRatio.toFixed(4),
        stock_ratio: score.scoreStockRatio.toFixed(4),
        defensive_ratio: score.scoreDefensiveRatio.toFixed(4),
    };
    const nextRows = existing ? rows.map(r => (r.id === existing.id ? row : r)) : [...rows, row];
    await commitFile(token, OWNER, DATA_REPO, scoreHistoryPath(), DATA_REPO_BRANCH, stringifyCsv(nextRows, SCORE_HISTORY_HEADERS), 'chore: スコア履歴を記録');
}

/** stock/score_conditions.csvの該当条件について、use_count+1・last_used_at更新をコミットする。 */
async function bumpConditionUsage(token, conditionId) {
    const existingText = await fetchFileIfExists(token, OWNER, DATA_REPO, scoreConditionsPath());
    const rows = existingText ? parseCsv(existingText) : [];
    const now = formatJstTimestamp();
    const nextRows = rows.map(r => (r.id === conditionId ? { ...r, use_count: String((Number(r.use_count) || 0) + 1), last_used_at: now } : r));
    await commitFile(token, OWNER, DATA_REPO, scoreConditionsPath(), DATA_REPO_BRANCH, stringifyCsv(nextRows, SCORE_CONDITIONS_HEADERS), 'chore: 計算条件の使用回数を更新');
    scoreConditionRows = nextRows;
    renderScoreConditionOptions();
}

// ----- 2026-08-29追加：五角形レーダーチャート（現在値＋過去スナップショット比較）と
// 2軸（推進系／防衛系）時系列折れ線グラフ。外部グラフライブラリは使わずSVGで自前描画する
// （js/modules/chartGeometry.jsで座標だけ計算し、DOM生成はここで行う。CLAUDE.md参照）。

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    return el;
}

const RADAR_AXIS_LABELS = ['実質利回り', '達成率', '業種集中', 'DEF', '銘柄集中']; // calcPortfolioScoreのradarMetricsと同じ並び
const RADAR_CURRENT_COLOR = '#0d6efd';
const RADAR_OVERLAY_COLORS = ['#adb5bd', '#6f42c1', '#fd7e14']; // 過去スナップショット比較（最大3件）用

/** stock/score_history.csvの1行から、レーダーチャート用の5指標配列（0-100、radarMetricsと同じ並び）を作る。 */
function radarValuesFromHistoryRow(row) {
    return [
        Number(row.yield_ratio) * 100,
        Number(row.achievement_rate) * 100,
        Number(row.industry_ratio) * 100,
        Number(row.defensive_ratio) * 100,
        Number(row.stock_ratio) * 100,
    ];
}

function appendLegend(container, items) {
    const legend = document.createElement('div');
    legend.className = 'score-chart-legend';
    items.forEach(({ label, color }) => {
        const item = document.createElement('span');
        item.className = 'score-chart-legend-item';
        const swatch = document.createElement('span');
        swatch.className = 'score-chart-legend-swatch';
        swatch.style.background = color;
        item.append(swatch, document.createTextNode(label));
        legend.appendChild(item);
    });
    container.appendChild(legend);
}

/** 五角形レーダーチャートをSVGで描画する。seriesは[{ label, values(0-100の5要素、RADAR_AXIS_LABELS順), color, dashed }]。 */
function renderRadarChart(container, series) {
    container.replaceChildren();
    const size = 260, cx = size / 2, cy = size / 2, radius = 90;
    const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, class: 'score-radar-svg' });

    // グリッド（25/50/75/100%の同心五角形）
    [25, 50, 75, 100].forEach(pct => {
        const pts = buildRadarPoints(Array(5).fill(pct), { cx, cy, radius });
        svg.appendChild(svgEl('polygon', { points: pointsToSvgAttr(pts), class: 'score-radar-grid' }));
    });

    // 軸線
    buildRadarAxisPoints(5, { cx, cy, radius }).forEach(p => {
        svg.appendChild(svgEl('line', { x1: cx, y1: cy, x2: p.x, y2: p.y, class: 'score-radar-axis' }));
    });

    // 軸ラベル（外周の少し外側に配置）
    buildRadarPoints(Array(5).fill(122), { cx, cy, radius }).forEach((p, i) => {
        const text = svgEl('text', { x: p.x, y: p.y, class: 'score-radar-label', 'text-anchor': 'middle', 'dominant-baseline': 'middle' });
        text.textContent = RADAR_AXIS_LABELS[i];
        svg.appendChild(text);
    });

    // 各シリーズ（現在値＋比較用の過去スナップショット）
    series.forEach(s => {
        const pts = buildRadarPoints(s.values, { cx, cy, radius });
        svg.appendChild(svgEl('polygon', {
            points: pointsToSvgAttr(pts),
            class: 'score-radar-polygon' + (s.dashed ? ' score-radar-polygon--dashed' : ''),
            style: `stroke:${s.color}; fill:${s.color};`,
        }));
        pts.forEach(p => svg.appendChild(svgEl('circle', { cx: p.x, cy: p.y, r: 3, style: `fill:${s.color};` })));
    });

    container.appendChild(svg);
    appendLegend(container, series.map(s => ({ label: s.label, color: s.color })));
}

// 5指標積み上げ棒グラフの配色（dataviz skillのカテゴリカルパレット slot1-5、light modeで検証済み：
// CVD/通常視ともにadjacent floorをクリア。コントラストWARN対象の3色は凡例併記で緩和している）。
const SCORE_HISTORY_BAR_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4'];
const SCORE_HISTORY_BAR_LABELS = ['実質利回り', '達成率', '業種集中', '銘柄集中', 'DEF'];
const SCORE_HISTORY_YEARS_WINDOW = 2; // 横軸に表示する最大期間

/** 5指標（実質利回り／達成率／業種集中／銘柄集中／DEF）の積み上げ棒グラフ（直近2年）をSVGで描画する。
 * historyRowsは呼び出し側で計算条件スコープ済みのstock/score_history.csv行。 */
function renderScoreHistoryBarChart(container, historyRows) {
    container.replaceChildren();
    if (historyRows.length === 0) {
        container.textContent = 'この計算条件の記録はまだありません（「銘柄提案」を実行すると自動で記録されます）。';
        return;
    }

    const cutoff = new Date();
    cutoff.setFullYear(cutoff.getFullYear() - SCORE_HISTORY_YEARS_WINDOW);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    const sorted = [...historyRows]
        .filter(r => (r.recorded_at || '').slice(0, 10) >= cutoffStr)
        .sort((a, b) => (a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : 0));

    if (sorted.length === 0) {
        container.textContent = `直近${SCORE_HISTORY_YEARS_WINDOW}年以内の記録がありません。`;
        return;
    }

    const bars = sorted.map(r => [
        Number(r.score_yield), Number(r.score_achievement), Number(r.score_industry),
        Number(r.score_stock), Number(r.score_defensive),
    ]);
    const maxY = 200; // 推進系+防衛系の配点予算は常に合計200点のため固定でよい

    const width = 560, height = 200;
    const padding = { left: 36, right: 12, top: 12, bottom: 10 };
    const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'score-history-bar-svg' });

    [0, 50, 100, 150, 200].forEach(v => {
        const y = padding.top + (height - padding.top - padding.bottom) * (1 - v / maxY);
        svg.appendChild(svgEl('line', { x1: padding.left, y1: y.toFixed(2), x2: width - padding.right, y2: y.toFixed(2), class: 'score-history-bar-grid' }));
        const label = svgEl('text', { x: padding.left - 6, y: y.toFixed(2), class: 'score-history-bar-axis-label', 'text-anchor': 'end', 'dominant-baseline': 'middle' });
        label.textContent = String(v);
        svg.appendChild(label);
    });

    const geometry = buildStackedBarGeometry(bars, {
        width, height,
        paddingLeft: padding.left, paddingRight: padding.right, paddingTop: padding.top, paddingBottom: padding.bottom,
        maxY, barGapRatio: 0.35,
    });

    const SEGMENT_GAP = 1; // 積み上げセグメント間の隙間（dataviz skillのマーク仕様：サーフェスギャップ）
    geometry.forEach(bar => {
        bar.segments.forEach((seg, i) => {
            if (seg.height <= 0) return;
            svg.appendChild(svgEl('rect', {
                x: bar.x.toFixed(2),
                y: (seg.y + SEGMENT_GAP / 2).toFixed(2),
                width: bar.width.toFixed(2),
                height: Math.max(0, seg.height - SEGMENT_GAP).toFixed(2),
                style: `fill:${SCORE_HISTORY_BAR_COLORS[i]};`,
            }));
        });
    });

    container.appendChild(svg);

    const xLabels = document.createElement('div');
    xLabels.className = 'score-history-bar-x-labels';
    const showIdx = new Set([0, Math.floor((sorted.length - 1) / 2), sorted.length - 1]);
    sorted.forEach((r, i) => {
        if (!showIdx.has(i)) return;
        const span = document.createElement('span');
        span.textContent = (r.recorded_at || '').slice(0, 10);
        xLabels.appendChild(span);
    });
    container.appendChild(xLabels);

    appendLegend(container, SCORE_HISTORY_BAR_LABELS.map((label, i) => ({ label, color: SCORE_HISTORY_BAR_COLORS[i] })));
}

let scoreHistoryRows = [];          // 読み込んだstock/score_history.csvの行（現在の計算条件にスコープ済み）
let radarCompareIds = new Set();    // レーダー比較に選んだ履歴行のid（最大3件）

/** 計算条件を切り替えたときに、前の条件で読み込んでいた履歴表示状態をクリアする
 * （パラメータの異なる条件間で履歴が混ざって見えないようにする）。 */
function resetScoreHistoryState() {
    scoreHistoryRows = [];
    radarCompareIds = new Set();
}

/** 現在のスコア（latestOverallScore）＋選択中の過去スナップショットを重ねてレーダーチャートを描画する。 */
function renderCurrentRadarChart() {
    const container = document.getElementById('score-radar-chart');
    if (!container) return;
    if (!latestOverallScore) { container.textContent = '先に「銘柄提案」を押してスコアを計算してください。'; return; }

    const series = [{ label: '現在', values: latestOverallScore.radarMetrics.map(m => m.pct), color: RADAR_CURRENT_COLOR }];
    scoreHistoryRows
        .filter(row => radarCompareIds.has(row.id))
        .forEach((row, i) => {
            series.push({
                label: (row.recorded_at || '').slice(0, 10),
                values: radarValuesFromHistoryRow(row),
                color: RADAR_OVERLAY_COLORS[i % RADAR_OVERLAY_COLORS.length],
                dashed: true,
            });
        });

    renderRadarChart(container, series);
}

/** 履歴の直近10件をチェックボックスで一覧表示し、レーダー比較対象を選べるようにする（最大3件）。 */
function renderScoreHistoryPicker() {
    const container = document.getElementById('score-history-picker');
    if (!container) return;
    container.replaceChildren();

    if (scoreHistoryRows.length === 0) {
        container.textContent = '記録がありません。';
        return;
    }

    [...scoreHistoryRows]
        .sort((a, b) => (a.recorded_at < b.recorded_at ? 1 : a.recorded_at > b.recorded_at ? -1 : 0))
        .slice(0, 10)
        .forEach(row => {
            const label = document.createElement('label');
            label.className = 'checkbox-chip';
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = radarCompareIds.has(row.id);
            input.addEventListener('change', () => {
                if (input.checked) {
                    if (radarCompareIds.size >= 3) {
                        input.checked = false;
                        alert('比較できるのは最大3件までです。');
                        return;
                    }
                    radarCompareIds.add(row.id);
                } else {
                    radarCompareIds.delete(row.id);
                }
                renderCurrentRadarChart();
            });
            label.append(input, document.createTextNode(`${(row.recorded_at || '').slice(0, 10)}（${Number(row.score_total).toFixed(0)}点）`));
            container.appendChild(label);
        });
}

async function handleLoadScoreHistoryClick() {
    const statusEl = document.getElementById('score-history-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }

    statusEl.textContent = '読み込み中...';
    try {
        const text = await fetchFileIfExists(token, OWNER, DATA_REPO, scoreHistoryPath());
        const allRows = text ? parseCsv(text) : [];
        // パラメータが異なる計算条件同士を誤って比較しないよう、現在読み込み中の計算条件の履歴だけに絞る
        scoreHistoryRows = allRows.filter(r => r.condition_id === currentConditionId);
        radarCompareIds = new Set();
        statusEl.textContent = scoreHistoryRows.length
            ? `${scoreHistoryRows.length}件を読み込みました（現在の計算条件のみ）。`
            : 'この計算条件の記録はまだありません（「銘柄提案」を実行すると自動で記録されます）。';
        renderScoreHistoryPicker();
        renderCurrentRadarChart();
        renderScoreHistoryBarChart(document.getElementById('score-history-bar-chart'), scoreHistoryRows);
    } catch (error) {
        console.error(error);
        statusEl.textContent = `読み込みに失敗しました: ${error.message}`;
    }
}

/** レーダーチャート（現在値）をcontainerへ追加する。2026-09-07、常時表示エリア（サマリー直後）に
 * 置くため、記録／履歴読込ボタンや時系列グラフ（「その他の情報」expander側）とは別関数に分離した。 */
function renderRadarSection(container) {
    const wrap = document.createElement('div');
    wrap.className = 'update-form';

    const radarTitle = document.createElement('p');
    radarTitle.className = 'update-form-title';
    radarTitle.textContent = 'レーダーチャート（5指標の達成比率）';
    wrap.appendChild(radarTitle);

    const radarChart = document.createElement('div');
    radarChart.id = 'score-radar-chart';
    radarChart.className = 'score-radar';
    wrap.appendChild(radarChart);

    container.appendChild(wrap);
    renderCurrentRadarChart();
}

/** 「履歴を読込」ボタンに続けて、「その他の情報」（対象銘柄一覧・業種別配分・過去スナップショット比較・
 * 所有者別ブロック）を閉じたexpanderでcontainerへ追加する。
 * 2026-09-07、常時表示はサマリー・レーダーチャート・推奨銘柄・記録系ボタンのみとし、それ以外は
 * 詳細を見たい人だけが開く形にしてトップの見た目をシンプルにした。2026-09-08、計算結果の履歴保存は
 * 「銘柄提案」実行時の自動保存に一本化したため、手動の「スコアを記録」ボタンは廃止した。2026-09-30、
 * 積み上げ棒グラフの時系列は毎回参照したい情報のためexpanderの外（renderScoreHistoryBarSection）へ分離した。 */
function renderScoreExtraSection(container, targetRows, allCategories, params, owners) {
    const actionRow = document.createElement('div');
    actionRow.className = 'update-form';

    const btnRow = document.createElement('div');
    btnRow.className = 'update-form-row';
    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'run-btn run-btn--secondary';
    loadBtn.textContent = '履歴を読込';
    loadBtn.addEventListener('click', handleLoadScoreHistoryClick);
    btnRow.append(loadBtn);
    actionRow.appendChild(btnRow);

    const historyStatus = document.createElement('p');
    historyStatus.id = 'score-history-status';
    historyStatus.className = 'update-status';
    historyStatus.textContent = '「履歴を読込」で、現在の計算条件に紐づく記録済みのスコアを取得します。';
    actionRow.appendChild(historyStatus);

    container.appendChild(actionRow);

    const details = document.createElement('details');
    details.className = 'advanced-settings';
    const summaryEl = document.createElement('summary');
    summaryEl.textContent = 'その他の情報（対象銘柄一覧・業種別配分・スコア履歴比較・所有者別内訳）';
    details.appendChild(summaryEl);

    const overallDetailWrap = document.createElement('div');
    overallDetailWrap.className = 'score-summary-block';
    renderScoreDetail(overallDetailWrap, targetRows);
    details.appendChild(overallDetailWrap);

    const historyWrap = document.createElement('div');
    historyWrap.className = 'update-form';

    const pickerTitle = document.createElement('p');
    pickerTitle.className = 'update-form-title';
    pickerTitle.textContent = '過去スナップショットとの比較（レーダーチャートに重ねて表示、最大3件、現在の計算条件の履歴のみ）';
    historyWrap.appendChild(pickerTitle);

    const picker = document.createElement('div');
    picker.id = 'score-history-picker';
    picker.className = 'checkbox-group';
    picker.textContent = '「履歴を読込」を押すと、比較したい過去の記録を選べます。';
    historyWrap.appendChild(picker);

    details.appendChild(historyWrap);

    // 直前の計算で既に履歴を読み込み済みなら、再計算後もその内容を引き継いで再描画する
    if (scoreHistoryRows.length > 0) {
        historyStatus.textContent = `${scoreHistoryRows.length}件を読み込み済みです。`;
        renderScoreHistoryPicker();
    }

    owners.forEach(owner => {
        renderScoreBlock(details, `【所有者別】所有者=${owner}`, targetRows.filter(r => r.owner === owner), allCategories, params);
    });

    container.appendChild(details);
}

/** 時系列推移（5指標の積み上げ棒グラフ、直近2年、現在の計算条件の履歴のみ）を常時表示エリアへ描画する。
 * 2026-09-30、推奨Top N表の下・「その他の情報」expanderの外に独立させた（過去の推移は毎回参照したい
 * 情報のため、毎回開く必要がある場所に置かないようにした）。 */
function renderScoreHistoryBarSection(container) {
    container.replaceChildren();

    const barTitle = document.createElement('p');
    barTitle.className = 'update-form-title';
    barTitle.textContent = '時系列推移（5指標の積み上げ棒グラフ、直近2年、現在の計算条件の履歴のみ）';
    container.appendChild(barTitle);

    const barChart = document.createElement('div');
    barChart.id = 'score-history-bar-chart';
    barChart.className = 'score-history-bar-chart';
    barChart.textContent = '「履歴を読込」を押すと表示されます。';
    container.appendChild(barChart);

    // 直前の計算で既に履歴を読み込み済みなら、再計算後もその内容を引き継いで再描画する
    if (scoreHistoryRows.length > 0) renderScoreHistoryBarChart(barChart, scoreHistoryRows);
}

// ===== 銘柄提案：推奨銘柄提案（past/(chk済)_C06_2_(R5)保有銘柄分析.ipynbのcell5を移植） =====
// 対象口座・スコア閾値パラメータは現状スコアと共有し、現状ポートフォリオを定義した上で、高配当ラベル銘柄
// （未保有）を1銘柄追加した場合のスコア差分をシミュレーションして順位付けする。株価はstock/prices/{code}.csvの
// 最終終値を使う（旧notebookが依存していたData/kabuka参照関数はnotebook内に定義が残っておらず、
// コメントから挙動を推測して作り直した。詳細はjs/modules/portfolioScore.js参照）。
// 2026-08-24：「現状スコア」「銘柄提案」のタブ切り替えを廃止し、「銘柄提案」ボタン1つで現状スコアの計算と
// 銘柄提案の両方を行う1ページ構成に統合した（銘柄提案は現状ポートフォリオの計算を前提とする処理のため、
// 別ボタンに分ける必要が無かった）。

const SUGGEST_FETCH_BATCH_SIZE = 6; // 株価CSVの並列取得数（DEFモードと同じ理由で控えめにする）

/** 銘柄提案の計算パラメータを読み取る。対象口座・スコア閾値は現状スコアと共有（getScoreParams）で、
 * 銘柄提案固有の項目（候補ラベル・候補除外業種・最低投資金額・表示件数）だけをここで追加する。 */
function getSuggestParams() {
    const num = (id, fallback) => {
        const v = Number(document.getElementById(id)?.value);
        return Number.isFinite(v) ? v : fallback;
    };
    const excludedText = document.getElementById('suggest-industry-excluded')?.value || '';
    return {
        ...getScoreParams(),
        candidateLabels: {
            highDiv: document.getElementById('suggest-label-high-div')?.checked ?? false,
            perk: document.getElementById('suggest-label-perk')?.checked ?? false,
            usEtf: document.getElementById('suggest-label-us-etf')?.checked ?? false,
            other: document.getElementById('suggest-label-other')?.checked ?? false,
        },
        excludedCandidateIndustries: excludedText.split(',').map(s => s.trim()).filter(Boolean),
        minInvestAmount: num('suggest-min-invest', 200000),
        topN: Math.max(1, Math.round(num('suggest-topn', 30))),
    };
}

/** 保有行をコードごとに集計する（同一コードが複数口座にまたがる場合の合算）。 */
function groupHoldingsByCode(rows) {
    const map = new Map();
    rows.forEach(r => {
        if (!map.has(r.code)) map.set(r.code, { code: r.code, name: r.name, industry: r.industry, investAmountAdj: 0, dividendAmount: 0 });
        const g = map.get(r.code);
        g.investAmountAdj += (Number.isFinite(r.investAmountAdj) ? r.investAmountAdj : 0);
        g.dividendAmount += (r.dividendAmount || 0);
    });
    return [...map.values()];
}

/** 銘柄集中の減点対象（投資割合が上限%を超える銘柄）を降順で返す。 */
function findOverConcentratedStocks(rows, capPct) {
    const grouped = groupHoldingsByCode(rows);
    const total = grouped.reduce((s, g) => s + g.investAmountAdj, 0);
    if (total <= 0) return [];
    return grouped
        .map(g => ({ ...g, sharePct: (g.investAmountAdj / total) * 100 }))
        .filter(g => g.sharePct > capPct)
        .sort((a, b) => b.sharePct - a.sharePct);
}

/** 業種集中の減点対象（投資割合が上限%を超える業種）を降順で返す。2026-09-08、配当額ベースから
 * 銘柄集中と同じ投資金額(補)ベースに変更した。 */
function findOverConcentratedIndustries(rows, industryCapPct) {
    const total = rows.reduce((s, r) => s + (Number.isFinite(r.investAmountAdj) ? r.investAmountAdj : 0), 0);
    if (total <= 0) return [];
    const byIndustry = new Map();
    rows.forEach(r => byIndustry.set(r.industry, (byIndustry.get(r.industry) || 0) + (Number.isFinite(r.investAmountAdj) ? r.investAmountAdj : 0)));
    return [...byIndustry.entries()]
        .map(([industry, amount]) => ({ industry, sharePct: (amount / total) * 100 }))
        .filter(item => item.sharePct > industryCapPct)
        .sort((a, b) => b.sharePct - a.sharePct);
}

/** 業種集中の下限側の減点対象（投資割合が下限%未満の業種。未保有＝0%を含む）を昇順で返す。
 * 2026-09-09追加：上限超過のみを見る片側ロジックだと業種を増やす動機がないため、下限側の可視化を追加した。 */
function findUnderConcentratedIndustries(rows, allCategories, industryLowerPct) {
    const total = rows.reduce((s, r) => s + (Number.isFinite(r.investAmountAdj) ? r.investAmountAdj : 0), 0);
    if (total <= 0) return [];
    const byIndustry = new Map();
    rows.forEach(r => byIndustry.set(r.industry, (byIndustry.get(r.industry) || 0) + (Number.isFinite(r.investAmountAdj) ? r.investAmountAdj : 0)));
    const categories = allCategories && allCategories.length ? allCategories : [...byIndustry.keys()];
    return categories
        .map(industry => ({ industry, sharePct: ((byIndustry.get(industry) || 0) / total) * 100 }))
        .filter(item => item.sharePct < industryLowerPct)
        .sort((a, b) => a.sharePct - b.sharePct);
}

/** 減点対象（銘柄集中・業種集中の上限超過／業種集中の下限未達）を一覧表示する。該当が無ければ何も描画しない。 */
function renderSuggestPenalties(container, targetRows, allCategories, params) {
    // 銘柄集中の減点対象からはREITを除外する（js/modules/portfolioScore.jsのcalcPortfolioScoreと同じ扱い。
    // 業種集中側はREITを引き続き対象にするため、こちらの絞り込みは適用しない）
    const overStocks = findOverConcentratedStocks(targetRows.filter(r => r.industry !== 'REIT'), params.capPct);
    const overIndustries = findOverConcentratedIndustries(targetRows, params.industryCapPct);
    const underIndustries = findUnderConcentratedIndustries(targetRows, allCategories, params.industryLowerPct);
    if (overStocks.length === 0 && overIndustries.length === 0 && underIndustries.length === 0) return;

    if (overStocks.length > 0) {
        const title = document.createElement('p');
        title.className = 'update-form-title';
        title.textContent = `減点対象（銘柄集中：投資割合>${params.capPct}%）`;
        container.appendChild(title);
        const list = document.createElement('ul');
        list.className = 'status-distribution';
        overStocks.forEach(g => {
            const li = document.createElement('li');
            li.textContent = `${g.code} ${g.name}（${g.industry}）: ${g.sharePct.toFixed(1)}%`;
            list.appendChild(li);
        });
        container.appendChild(list);
    }

    if (overIndustries.length > 0) {
        const title = document.createElement('p');
        title.className = 'update-form-title';
        title.textContent = `減点対象（業種集中：投資割合>${params.industryCapPct}%）`;
        container.appendChild(title);
        const list = document.createElement('ul');
        list.className = 'status-distribution';
        overIndustries.forEach(item => {
            const li = document.createElement('li');
            li.textContent = `${item.industry}: ${item.sharePct.toFixed(1)}%`;
            list.appendChild(li);
        });
        container.appendChild(list);
    }

    if (underIndustries.length > 0) {
        const title = document.createElement('p');
        title.className = 'update-form-title';
        title.textContent = `減点対象（業種集中：投資割合<${params.industryLowerPct}%。未保有業種を含む）`;
        container.appendChild(title);
        const list = document.createElement('ul');
        list.className = 'status-distribution';
        underIndustries.forEach(item => {
            const li = document.createElement('li');
            li.textContent = `${item.industry}: ${item.sharePct.toFixed(1)}%`;
            list.appendChild(li);
        });
        container.appendChild(list);
    }
}

/** 推奨銘柄一覧テーブルを描画する（Δ総スコア降順、topN件）。 */
function renderSuggestTable(container, ranked, topN) {
    const table = document.createElement('table');
    table.className = 'data-table';

    const cols = ['コード', '銘柄名', '業種', '株価', '購入株数', '投資金額', '配当(合計)', '利回り', '利回り(補)', '回収済み', 'Δ総スコア', 'Δ配当', 'Δ業種', 'Δ銘柄', 'Δdefensive', '追加後スコア'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (ranked.length === 0) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = cols.length;
        td.className = 'empty-cell';
        td.textContent = '候補銘柄がありません';
        tr.appendChild(td);
        tbody.appendChild(tr);
    } else {
        ranked.slice(0, topN).forEach(r => {
            const tr = document.createElement('tr');
            const values = [
                r.code, r.name, r.industry,
                r.avg_cost.toLocaleString('ja-JP'),
                r.shares.toLocaleString('ja-JP'),
                Math.round(r.investAmount).toLocaleString('ja-JP'),
                Math.round(r.dividendAmount).toLocaleString('ja-JP'),
                r.yieldPct != null ? `${r.yieldPct.toFixed(2)}%` : '－',
                formatYieldAdj(r.yieldPctAdj, r.combinedInvestAmount, r.investAmountAdj),
                // 回収済みの印と余りの額（買う前の状態。2026-12-28、brain #-679）
                r.recoveredBefore ? `回収済み（余り${Math.round(r.surplusBefore).toLocaleString('ja-JP')}円）` : '',
                `${r.deltaTotal >= 0 ? '+' : ''}${r.deltaTotal.toFixed(2)}`,
                `${r.deltaYield >= 0 ? '+' : ''}${r.deltaYield.toFixed(2)}`,
                `${r.deltaIndustry >= 0 ? '+' : ''}${r.deltaIndustry.toFixed(2)}`,
                `${r.deltaStock >= 0 ? '+' : ''}${r.deltaStock.toFixed(2)}`,
                `${r.deltaDefensive >= 0 ? '+' : ''}${r.deltaDefensive.toFixed(2)}`,
                r.scoreAfter.scoreTotal.toFixed(1),
            ];
            values.forEach(v => {
                const td = document.createElement('td');
                td.textContent = v ?? '';
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
    }
    table.append(thead, tbody);

    const wrapper = document.createElement('div');
    wrapper.className = 'table-wrapper table-wrapper--limited';
    wrapper.appendChild(table);
    container.appendChild(wrapper);
}

// 2026-09-18追加：対象口座には一致するが、現状スコア・銘柄提案の集計対象（targetRows）に入らなかった
// 保有銘柄を、除外理由付きで一覧表示する（Top N一覧の下、デフォルト閉のExpanderにまとめて縦の圧迫を避ける）。
// 除外理由は3種類：業種未判明（master.csvで解決できない）／配当データなし・対象年度外（stock/dividends.csv
// 未登録、または採用配当が昨年・今年・来年の対象年度外）／候補ラベル対象外（業種・配当は判明しているが、
// 選択中の候補ラベル〈高配当／優待／米国ETF／その他〉のいずれにも該当しない）。
function renderExcludedHoldingsTable(container, excludedRows) {
    if (excludedRows.length === 0) return;

    const details = document.createElement('details');
    details.className = 'advanced-settings';
    const summary = document.createElement('summary');
    summary.textContent = `集計対象外の保有銘柄（${excludedRows.length}件）`;
    details.appendChild(summary);

    const table = document.createElement('table');
    table.className = 'data-table';

    const cols = ['所有者', '証券会社', '口座区分', 'コード', '銘柄名', '株数', '除外理由'];
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    cols.forEach(label => {
        const th = document.createElement('th');
        th.textContent = label;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    excludedRows.forEach(row => {
        const tr = document.createElement('tr');
        [row.owner, row.broker, row.account, row.code, row.name, row.shares, row.reason].forEach(v => {
            const td = document.createElement('td');
            td.textContent = v ?? '';
            tr.appendChild(td);
        });
        tbody.appendChild(tr);
    });
    table.append(thead, tbody);

    const detailsWrapper = document.createElement('div');
    detailsWrapper.className = 'table-wrapper table-wrapper--limited';
    detailsWrapper.appendChild(table);
    details.appendChild(detailsWrapper);
    container.appendChild(details);
}

/**
 * 「推奨」「SIM」共通：現状ポートフォリオ算出に必要な材料（対象銘柄・既存保有分・実現損益補正・
 * 価格取得済みの候補銘柄一覧）をまとめて準備する。旧実装（推奨銘柄提案の実行部）から変更せず抜き出した
 * もので、挙動は変えていない（2026-10-09、SIM機能追加のための共通化）。
 *
 * (2) インプット: token, progressElements — { wrap, bar, percent }（株価取得の進捗表示に使うDOM要素）
 * (3) メイン: 計算条件の保存済みチェック→対象銘柄の算出（候補ラベルでも絞り込み）→既存保有分・実現損益
 *            補正の対象口座スコープ→候補銘柄（母集団全体）の価格をバッチ並列取得
 * (4) アウトプット: 失敗時は{ error }（既にstatusEl相当のメッセージを含む）。成功時は
 *                  { context, params, allTargetRows, targetRows, allHoldingsRows, scopedRealizedPnlMap,
 *                    candidates, candidateCodes, labelsRows }
 *                  候補銘柄0件・価格取得0件の場合も、それまでに計算済みの値を含めてerrorを返す
 *                  （呼び出し側が「現状スコアは計算済みだが提案は出せない」という表示をできるようにするため）。
 */
async function prepareScoreSuggestionInputs(token, progressElements) {
    const context = await loadPortfolioScoreContext(token);
    if (context.holdingsRows.length === 0) {
        return { error: '保有銘柄が登録されていません（3.1 保有銘柄で登録してください）。' };
    }

    // 対象口座チェックボックスを最新のholdings.csvで再構築してから（既存のチェック状態は保持）、
    // その選択値を含むパラメータを読み取る
    renderScoreAccountFilters(context.holdingsRows);
    const params = getSuggestParams();

    // 2026-09-08：すべての計算結果を必ずいずれかの計算条件idに紐づけるため、計算条件が未保存、
    // または保存時からパラメータが変更されている（dirty）場合は計算自体を実行させない。
    if (!isScoreConditionClean()) {
        document.getElementById('score-settings').open = true; // 直す場所（たたんだ設定欄）を開いておく
        renderScoreSettingsSummary();
        return { error: '計算条件が未保存、または保存時から変更されています。「計算条件 保存」を押してから実行してください。' };
    }

    if (!params.candidateLabels.highDiv && !params.candidateLabels.perk && !params.candidateLabels.usEtf && !params.candidateLabels.other) {
        return { error: '候補ラベルを1つ以上選択してください（2026-09-07、現状スコアの対象銘柄も候補ラベルで絞り込むようにしたため）。' };
    }

    // 候補銘柄：選択した候補ラベル（高配当／優待／米国ETF／その他＝いずれのラベルも無し）のOR和集合のうち、
    // 業種判明・候補除外業種でない・配当が直近2年度以内のもの（2026-08-29、候補ラベルを選択式にした。
    // 2026-09-07、保有中の銘柄も追加購入候補として計算したいという要望から「未保有」条件を廃止した。
    // 保有中の銘柄が候補に挙がった場合、rankCandidatesはbaselineRowsに仮想行を追加する形で計算するため、
    // 同一コードの行が2つ（既存保有分＋追加分）になるが、scoreStockConcentrationRatio等はコード単位で
    // 金額を合算してから判定するため、二重計上にはならない）
    const labelsText = await fetchFileIfExists(token, OWNER, DATA_REPO, LABELS_PATH);
    const labelsRows = labelsText ? parseCsv(labelsText) : [];
    const dividendYearWindow = getDividendYearWindow();
    const dividendYearSet = new Set(dividendYearWindow);

    // 2026-09-07：「現状スコア」の対象銘柄も、銘柄提案の候補プールと同じ候補ラベル選択（高配当／優待／
    // 米国ETF／その他）でフィルタする（要望：高配当銘柄だけで現状スコアを見たい、等）。対象口座等で
    // 絞り込んだ保有銘柄のコード一覧をbuildLabelCandidatePoolの母集団として渡し、「その他」（いずれの
    // ラベルも無し）の判定も同じロジックで行う。
    const allTargetRows = buildScoreTargetRows(context.holdingsRows, context, {
        targetSelection: params.targetSelection,
        dividendYearWindow,
    });
    const heldCodes = allTargetRows.map(r => r.code);
    const labelMatchedCodes = new Set(buildLabelCandidatePool(labelsRows, heldCodes, params.candidateLabels));
    const targetRows = allTargetRows.filter(r => labelMatchedCodes.has(r.code));

    // 2026-10-09、所有者間でデータを混ぜない方針に変更：「利回り(補)」で使う既存保有分は対象口座
    // （所有者・証券会社・口座区分の選択）でスコープする。allTargetRowsは候補ラベルで絞り込む前の
    // 値（対象口座の選択は既に反映済み）のため、そのまま使えばよい。
    // （旧実装は対象口座を無視して全所有者分を見ていたが、「候補が対象口座の選択外の所有者で保有
    // されていると未保有扱いになる」問題を避けるためだった。各所有者を独立した投資家として評価
    // したいという要望により、対象口座でスコープする方針に戻した。）
    const allHoldingsRows = allTargetRows;

    // 同様に、既存保有分の実現損益補正（realizedPnlMap）も対象口座の所有者でスコープする
    // （owners===nullは絞り込み無し＝全所有者を意味する。buildRealizedPnlMapのキーは
    // "owner|code"で、証券会社・口座区分の情報は持たないため所有者単位のみで絞り込む）。
    const targetOwners = params.targetSelection.owners;
    const scopedRealizedPnlMap = targetOwners == null
        ? context.realizedPnlMap
        : new Map([...context.realizedPnlMap].filter(([key]) => targetOwners.includes(key.slice(0, key.indexOf('|')))));

    if (targetRows.length === 0) {
        return { error: '対象銘柄が0件です（対象口座の指定、候補ラベルの選択、または配当データ・業種情報の登録状況を確認してください）。' };
    }

    const masterCodes = context.masterRows.filter(r => r.status === 'listed').map(r => r.code);
    const candidateCodes = buildLabelCandidatePool(labelsRows, masterCodes, params.candidateLabels)
        .filter(code => {
            const industry = context.industryMap.get(code);
            if (!industry || ['', '-', '0'].includes(industry)) return false;
            if (params.excludedCandidateIndustries.includes(industry)) return false;
            const picked = context.dividendPickMap.get(code);
            if (!picked || !dividendYearSet.has(picked.year)) return false;
            return true;
        });

    const base = { context, params, allTargetRows, targetRows, allHoldingsRows, scopedRealizedPnlMap, labelsRows, candidateCodes };

    if (candidateCodes.length === 0) {
        return { ...base, error: '候補銘柄が0件のため実行できません（データタブ「ラベル」でラベルを登録するか、候補ラベル・候補除外業種の設定を確認してください）。' };
    }

    // 株価取得（バッチ並列、DEFモードと同じ方式）
    const { wrap, bar, percent } = progressElements;
    wrap.style.display = '';
    bar.value = 0;
    percent.textContent = '0%';

    const candidates = [];
    let done = 0;
    for (let i = 0; i < candidateCodes.length; i += SUGGEST_FETCH_BATCH_SIZE) {
        const batch = candidateCodes.slice(i, i + SUGGEST_FETCH_BATCH_SIZE);
        await Promise.all(batch.map(async code => {
            try {
                const text = await fetchFile(token, OWNER, MARKET_REPO, `${PRICES_DIR}/${code}.csv`);
                const priceRows = parseCsv(text);
                if (priceRows.length === 0) return;
                const price = Number(priceRows[priceRows.length - 1].close);
                if (!Number.isFinite(price) || price <= 0) return;

                const picked = context.dividendPickMap.get(code);
                const defensiveScoreRaw = context.defensiveScoreMap.get(code);
                candidates.push({
                    code,
                    name: context.nameMap.get(code) || code,
                    industry: context.industryMap.get(code),
                    price,
                    dividendPerShare: picked.amount,
                    defensiveScore: Number.isFinite(Number(defensiveScoreRaw)) ? Number(defensiveScoreRaw) : null,
                });
            } catch (error) {
                // 株価CSV未取得（404等）の候補はスキップする
            }
        }));
        done += batch.length;
        const pct = Math.round((done / candidateCodes.length) * 100);
        bar.value = pct;
        percent.textContent = `${pct}%（${done}/${candidateCodes.length}）`;
    }

    if (candidates.length === 0) {
        return { ...base, error: '株価が取得できた候補銘柄がないため実行できません（データタブで株価を取得してください）。' };
    }

    return { ...base, candidates };
}

document.getElementById('suggest-run-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('suggest-status');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }
    if (scoreActionsBusy) return; // 「計算条件 保存」等の他の書き込み中は多重実行を防ぐ
    await runSuggestion(token, {
        wrap: document.getElementById('suggest-progress'),
        bar: document.getElementById('suggest-progress-bar'),
        percent: document.getElementById('suggest-progress-percent'),
    });
});

/** 現状スコアの計算・履歴への記録・銘柄提案を行い、スコアタブへ描画する（「銘柄提案」ボタンの中身）。
 * TOPの「登録」に続く計算（runScoreAfterUpload）からも、進捗バーだけ替えて同じものを呼ぶ（2026-12-11、brain #-459）。
 * 返り値：{ score, problem }。scoreは履歴に記録できた【全体】スコア（記録していなければnull）、problemは最後まで進めなかった理由（進めたら空）。 */
async function runSuggestion(token, progressElements) {
    const statusEl = document.getElementById('suggest-status');
    const scoreResultsEl = document.getElementById('score-results');
    const resultsEl = document.getElementById('suggest-results');
    const historyBarEl = document.getElementById('score-history-bar-section');
    const extraEl = document.getElementById('score-extra');
    let recordedScore = null;

    setScoreActionsBusy(true);
    statusEl.textContent = '現状ポートフォリオを計算中...';
    scoreResultsEl.replaceChildren();
    resultsEl.replaceChildren();
    extraEl.replaceChildren();

    try {
        const prepared = await prepareScoreSuggestionInputs(token, progressElements);
        if (prepared.error && !prepared.targetRows) { statusEl.textContent = prepared.error; return { score: null, problem: prepared.error }; }
        const { context, params, allTargetRows, targetRows, allHoldingsRows, scopedRealizedPnlMap, candidateCodes, candidates } = prepared;

        latestOverallScore = renderScoreSummary(scoreResultsEl, '【全体】', targetRows, context.allCategories, params);
        latestScopeNote = describeTargetSelection(params.targetSelection);
        renderRadarSection(scoreResultsEl);

        // 2026-09-08：計算結果を計算条件に紐づけて自動保存する（同一条件・同日なら上書き）。
        // あわせてその条件の使用回数を+1する（「使用回数が最も多い条件」の自動選択に使う）。
        // [ST-OFFLINE] 圏外（端末の版を表示中）では保存せず、計算結果だけ出す（2026-12-17、brain #-598）
        if (!isOfflineMode()) {
            statusEl.textContent = 'スコア履歴を保存中...';
            await saveScoreHistorySnapshot(token, latestOverallScore, currentConditionId, latestScopeNote);
            recordedScore = latestOverallScore;
            await bumpConditionUsage(token, currentConditionId);
        }

        const owners = [...new Set(targetRows.map(r => r.owner))].sort((a, b) => a.localeCompare(b, 'ja'));
        renderScoreExtraSection(extraEl, targetRows, context.allCategories, params, owners);

        if (prepared.error) {
            statusEl.textContent = `現状スコアは計算しました。${prepared.error}`;
            return { score: recordedScore, problem: prepared.error };
        }

        const { ranked } = rankCandidates(targetRows, candidates, context.allCategories, params, params.minInvestAmount, allHoldingsRows, scopedRealizedPnlMap);

        renderSuggestPenalties(resultsEl, targetRows, context.allCategories, params);

        const tableTitle = document.createElement('p');
        tableTitle.className = 'update-form-title';
        tableTitle.textContent = `推奨（1銘柄追加でスコア最大化）Top${Math.min(params.topN, ranked.length)}`;
        resultsEl.appendChild(tableTitle);
        renderSuggestTable(resultsEl, ranked, params.topN);

        renderScoreHistoryBarSection(historyBarEl);

        // 対象口座には一致するが、targetRows（現状スコア・銘柄提案の集計対象）に入らなかった保有銘柄を
        // 除外理由付きで一覧表示する（allTargetRowsとの差分＝候補ラベル対象外、allTargetRowsにも
        // 入らなかった行は業種未判明または配当データなし・対象年度外）
        const allTargetIds = new Set(allTargetRows.map(r => r.id));
        const targetIds = new Set(targetRows.map(r => r.id));
        const excludedRows = context.holdingsRows
            .filter(row => matchesAccountSelection(row, params.targetSelection))
            .filter(row => !targetIds.has(row.id))
            .map(row => {
                let reason;
                if (allTargetIds.has(row.id)) {
                    reason = '候補ラベル対象外（選択中のラベルに該当しない）';
                } else {
                    const industry = context.industryMap.get(row.code);
                    reason = (!industry || ['', '-', '0'].includes(industry))
                        ? '業種未判明'
                        : '配当データなし／対象年度外';
                }
                return {
                    owner: row.owner, broker: row.broker, account: row.account,
                    code: row.code, name: context.nameMap.get(row.code) || row.code,
                    shares: row.shares, reason,
                };
            });
        renderExcludedHoldingsTable(resultsEl, excludedRows);

        statusEl.textContent = `計算しました（対象銘柄: ${targetRows.length}件 / 所有者: ${owners.join(', ')} / 候補銘柄: ${candidates.length}件 / 全候補: ${candidateCodes.length}件）。`;
        return { score: recordedScore, problem: '' };
    } catch (error) {
        console.error(error);
        statusEl.textContent = `計算に失敗しました: ${error.message}`;
        return { score: recordedScore, problem: statusEl.textContent };
    } finally {
        setScoreActionsBusy(false);
        progressElements.wrap.style.display = 'none';
    }
}

// ===== SIM：目標配当達成までの購入シミュレーション =====
// 推奨（上の「銘柄提案」）と同じ計算条件・候補銘柄プールを使い、simulateToTargetDividend（純粋関数、
// js/modules/portfolioScore.js）に計算を委ねる。試算のみで何も保存しない（score_history.csvへの記録も
// 行わない。「今日の現状スコア」ではなく仮想的な未来の試算のため）。2026-10-09追加。

/** SIM結果を描画する：ラウンドごとの購入ログ表＋最終ポートフォリオの構成（既存のrenderScoreBlockを流用）。 */
function renderScoreSimResults(container, sim, allCategories, params) {
    const summary = document.createElement('p');
    summary.className = 'update-status';
    summary.innerHTML =
        `<strong>${sim.reachedGoal ? '目標配当達成率100%に到達しました。' : `上限（${sim.rounds.length}回）に到達しましたが、目標に届きませんでした。`}</strong><br>` +
        `購入回数: ${sim.rounds.length}回 / 追加資金合計: ${Math.round(sim.totalAdditionalInvest).toLocaleString('ja-JP')}円<br>` +
        `シミュレーション後の状態: ${buildScoreSummaryHtml(sim.finalScore)}`;
    container.appendChild(summary);

    if (sim.rounds.length > 0) {
        const logTitle = document.createElement('p');
        logTitle.className = 'update-form-title';
        logTitle.textContent = '購入ログ（購入順）';
        container.appendChild(logTitle);

        const wrapper = document.createElement('div');
        wrapper.className = 'table-wrapper table-wrapper--limited';
        const table = document.createElement('table');
        table.className = 'data-table';
        const cols = ['#', 'コード', '銘柄名', '購入株数', '投資金額', '配当(合計)', '達成率'];
        const thead = document.createElement('thead');
        const hRow = document.createElement('tr');
        cols.forEach(label => { const th = document.createElement('th'); th.textContent = label; hRow.appendChild(th); });
        thead.appendChild(hRow);
        const tbody = document.createElement('tbody');
        sim.rounds.forEach(r => {
            const tr = document.createElement('tr');
            const values = [
                String(r.round), r.code, r.name, r.shares.toLocaleString('ja-JP'),
                Math.round(r.investAmount).toLocaleString('ja-JP'),
                Math.round(r.dividendAmount).toLocaleString('ja-JP'),
                `${r.achievementPctAfter.toFixed(1)}%`,
            ];
            values.forEach(v => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
            tbody.appendChild(tr);
        });
        table.replaceChildren(thead, tbody);
        wrapper.appendChild(table);
        container.appendChild(wrapper);
    }

    const finalTitle = document.createElement('p');
    finalTitle.className = 'update-form-title';
    finalTitle.textContent = '最終的な構成（既存保有分＋シミュレーションでの購入分）';
    container.appendChild(finalTitle);
    renderScoreBlock(container, '【SIM結果】', sim.finalRows, allCategories, params);
}

document.getElementById('score-sim-run-btn')?.addEventListener('click', async () => {
    const statusEl = document.getElementById('score-sim-status');
    const resultsEl = document.getElementById('score-sim-results');
    const progressWrap = document.getElementById('score-sim-progress');
    const progressBar = document.getElementById('score-sim-progress-bar');
    const progressPercent = document.getElementById('score-sim-progress-percent');
    const token = getTokenValue();
    if (!token) { statusEl.textContent = 'トークンを入力してください。'; return; }
    if (!isAdminMode() && !getPwValue()) { statusEl.textContent = 'PWを入力してください。'; return; }
    if (scoreActionsBusy) return; // 「計算条件 保存」「銘柄提案」等の他の処理中は多重実行を防ぐ

    setScoreActionsBusy(true);
    statusEl.textContent = '準備中...';
    resultsEl.replaceChildren();

    try {
        const prepared = await prepareScoreSuggestionInputs(token, { wrap: progressWrap, bar: progressBar, percent: progressPercent });
        if (prepared.error) { statusEl.textContent = prepared.error; return; }
        const { context, params, targetRows, allHoldingsRows, scopedRealizedPnlMap, candidates } = prepared;

        statusEl.textContent = `シミュレーション中...（候補銘柄 ${candidates.length}件）`;
        const sim = simulateToTargetDividend(targetRows, candidates, context.allCategories, params, params.minInvestAmount, allHoldingsRows, scopedRealizedPnlMap);

        renderScoreSimResults(resultsEl, sim, context.allCategories, params);
        statusEl.textContent = sim.reachedGoal
            ? `目標配当達成率100%に到達しました（${sim.rounds.length}回購入、追加資金合計${Math.round(sim.totalAdditionalInvest).toLocaleString('ja-JP')}円）。`
            : `上限（${sim.rounds.length}回）に達しましたが、目標配当達成率${sim.finalScore.achievementPct.toFixed(1)}%で目標に届きませんでした。`;
    } catch (error) {
        console.error(error);
        statusEl.textContent = `計算に失敗しました: ${error.message}`;
    } finally {
        setScoreActionsBusy(false);
        progressWrap.style.display = 'none';
    }
});
