// [BR-SYNC] 機能の記号（資料はbrain/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// 2026-09-13：ES modules（import文）はURLごとにブラウザキャッシュされるため、更新後もブラウザが古い
// モジュールを使い続けてしまうことがあった。全importに「?v=N」をクエリ文字列として付け、バージョンを
// 上げるたびに全モジュールが新しいURLとして再取得されるようにする（stock/kanziアプリと同じ方式）。
// import文のModuleSpecifierは仕様上「文字列リテラルのみ」（変数や式は不可）のため、下記の全import文・
// index.html・js/modules/calendar.js（task.js）・excel.js（dataModel.js）・merge.js（task.js）・
// recurring.js（dataModel.js・task.js）が内部importする分の「?v=N」は、値を変数化できず文字列として
// 個別に書く必要がある。JS/CSSを編集した際は、これらすべての「?v=N」を同じ新しい値に一括で書き換える
// こと（例：sed的な一括置換、または該当箇所をgrepしてから1件ずつ更新）。
import { loadToken, saveToken, loadCache, saveCache } from './modules/storage.js?v=109';
import { fetchFile, saveFile } from './modules/github.js?v=109';
import { parseMarkdown, stringifyMarkdown, MAIN_DATA_COLUMNS, MASTER_DATA_COLUMNS, formatCellValue } from './modules/dataModel.js?v=109';
import { mergeMainData, rowsEqual } from './modules/merge.js?v=109';
import { isThreadWrittenRow, LAST_EDITOR_KEY, OWNER_SELF } from './modules/author.js?v=109';
import { resolveMergeConflicts } from './views/conflictModal.js?v=109';
import { exportToExcel, importFromExcel } from './modules/excel.js?v=109';
import {
    RECURRING_FREQ_KEY,
    RECURRING_FREQ_OPTIONS,
    getRecurringFrequencyList,
    makeRecurringFrequency,
    getRecurringBaseDate,
    parseChildTemplates,
    stringifyChildTemplates,
    getRecurringTemplatesValue,
    RECURRING_TEMPLATE_KEY
} from './modules/recurring.js?v=109';
import { parseExceptions, getDefaultType } from './modules/workCalendar.js?v=109';
import {
    parseJpDatetime,
    formatJpDatetime,
    formatDuration,
    computeTotalDuration as computeTotalDurationM,
    getTimerSegments,
    setTimerSegments,
    isTimerRunning,
    startTimer,
    stopTimer,
    computeTimerSegmentMs,
    computeTimerTotalMs,
    filterMainDataByCategory,
    filterMainDataByCategoryWithAncestors,
    computeActualHours,
    getChildren as getChildrenM,
    wouldCreateCycle as wouldCreateCycleM,
    isRecurringParentRow,
    isRecurringChildRow,
    isNormalTaskRow,
    nextMainId,
    noteUsedMainIds,
    KIND_WORK_CALENDAR,
    getRowKind,
    setSystemField,
    getSystemInfo
} from './modules/task.js?v=109';
import {
    isDayPlanRow,
    isTaskDoneForCalendar,
    getCalendarMarkDate,
    isDateInTaskPeriod,
    countActiveTasksByField as countActiveTasksByFieldM,
    countTasksByField as countTasksByFieldM,
    sortByTotalCountDesc as sortByTotalCountDescM,
    calendarTaskListStatusRank,
    compareDateAscEmptyLast,
    getCalendarStatusClass,
    getPriorityDotClass,
    taskOrganizeStatusRank,
    detachDayPlanRefs
} from './modules/calendar.js?v=109';
import {
    computeMasterWarnings as computeMasterWarningsM
} from './modules/master.js?v=109';
import { createProjectTreeView } from './views/projectTree.js?v=109';
import { createMindMapView } from './views/mindMap.js?v=109';
import { createGanttView } from './views/gantt.js?v=109';
import { createWorkCalendarView } from './views/workCalendar.js?v=109';
import { createInfoView } from './views/info.js?v=109';
import { createReportView } from './views/report.js?v=109';
import { createDayPlanView } from './views/dayPlan.js?v=109';
import { createWeekPlanView } from './views/weekPlan.js?v=109';
import { createTaskListsView } from './views/taskLists.js?v=109';
import { createProjectAdminView } from './views/projectAdmin.js?v=109';
import { createRecurringListView } from './views/recurringList.js?v=109';
import { createFiltersView } from './views/filters.js?v=109';
import { createTaskTableView } from './views/taskTable.js?v=109';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=109';

// 画面右上の「vバッジ」表示（top-barの「キャッシュ更新」ボタン右）。import.meta.urlはこのモジュール
// 自身の完全URL（?v=N込み）を返すため、キャッシュバスティングの値を別途手入力・同期する必要がない
// （?v=N更新時、ここは自動で追従する）。
const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
const REPO  = 'app_data';
const PATH  = 'brain/data.md';

const CODE_REPO    = 'app';        // アプリ本体・README.mdが置かれているコードリポジトリ
const README_PATH  = 'brain/README.md';

// ===== グローバル状態 =====
let currentSha        = null;
let currentMainData   = [];
let currentMasterData = [];

/** 行を削除した配列などで currentMainData を差し替える（各viewのctx.setMainDataもこれ）。差し替え前のIDを控え、削除したIDをこの画面を開いている間は使い回さない（task.jsのnextMainId）。 */
function setMainData(rows) {
    noteUsedMainIds(currentMainData);
    currentMainData = rows;
}
let lastSyncedMarkdown = null;   // 直近でGitHub/キャッシュと一致している状態のMarkdown（未保存差分の判定基準）
let saveConflictPending = false; // true: 自動保存が他デバイスとの更新競合を検出し、自動マージを保留中（手動保存で解決するまでtrue）
// [BR-SYNC] 読めないデータで上書きしない（2026-12-17、brain #-599。経緯はdocs/sync.mdの「読めないときは保存しない」）
let remoteUnreadable = false;      // true: GitHub上のbrainを読めなかった（JSONが壊れているなど）。読み直して読めるまで保存・自動保存を止める
let remoteUnreadableWarned = false; // 読めないことの知らせ（alert）は、起動中に1回だけ出す
const SHRINK_CONFIRM_ROWS = 20;    // 同期済みの内容よりこの行数以上減る保存は、確かめてから送る（自動保存では送らない）
let currentCategory   = 'すべて';        // カテゴリフィルタの選択値
// 上部のカテゴリの選択の表示名（2026-12-16、brain #-540。値は日本語のまま、表示だけ英語）
const CATEGORY_LABEL_EN = { 'すべて': 'All', '仕事': 'Work', '家庭': 'Home', '自分': 'Owner', '分類': 'Category' };
let categoryInitialized = false;         // 初回ロード時にデフォルトカテゴリを設定済みか

// ===== 新方式（親ID）タブ用の状態 =====
// ステータス／プロジェクト（最上位の親ID）は複数選択、その他フィルタ（プロジェクト行・繰返し親タスク・繰返し子タスクの表示）は表示ON/OFFの単純なチェックボックス。
let taskorg2Filters = {
    status: new Set(), project: new Set(),
    showProject: false, showRecurringParent: false, showRecurringChild: true,
};
const taskorg2FilterKnownOptions = { status: new Set(), project: new Set() };
let taskorg2ProjectDrilldownPath = []; // 新タスク整理・プロジェクトフィルタ下のPJ(n層)ドリルダウンで選択中のID列（ルート→現在選択中の階層の順）
let selectedTaskorg2Id = null;      // 新タスク整理で選択中の行ID
let taskorg2QuickNewMode = false;   // true時: 「クリア」ボタン（旧「新規登録」）から起動した新規登録モード（日付は空欄のまま）
const dayedit2Freq = { month: new Set(), day: new Set(), weekday: new Set() }; // 新タスク整理・編集パネルの頻度チップの選択状態
let dayedit2Templates = []; // 新タスク整理・編集パネルの実行タスクテンプレート編集状態（繰返しテンプレートのみ。Array<{startOffsetDays, endOffsetDays, titleSuffix, content, status, priority, category, estimate}>）
let selectedDayedit2TemplateIndex = null; // dayedit2Templatesのうち、共通フォーム（カテゴリ〜見積時間欄）で個別編集中のテンプレートのインデックス（未選択時はnull）
let dayedit2ParentFieldSnapshot = null;   // テンプレート個別編集モードに入る直前の、親タスク自身のカテゴリ〜見積時間欄の値（モード終了時に復元する）
let dayedit2FormBaseline = null;          // 編集フォームにタスクを読み込んだ直後の値（行の形に正規化したもの）。複数選択時の「変更した項目だけ一括適用」と色付け表示の比較基準
let dayedit2LoadedId = null;              // 編集フォームに読み込んであるタスクのID（未選択＝新規登録の入力中はnull）
let dayedit2LoadedRowKey = null;          // 読み込んだ時点の行の、フォームで扱う項目の値（dayedit2RowFormKey）。描き直しのとき、行がほかの操作で変わっていないかの判定に使う
let dayedit2DiscardInputOnRender = false; // true時: 次に編集フォームを描くとき、適用していない入力を残さず読み込み直す（適用・登録・削除・クリアの直後、確認で「捨てる」を選んだ直後）
let taskorg2CalendarYear  = new Date().getFullYear(); // 新タスク整理のカレンダー表示年（旧タスク整理とは独立）
let taskorg2CalendarMonth = new Date().getMonth();    // 新タスク整理のカレンダー表示月（0始まり、旧タスク整理とは独立）
let selectedTaskorg2Date  = jpDateOnly(formatJpDatetime(new Date())); // 新タスク整理でカレンダーの日クリックにより選択中の日付（YYYY/MM/DD）。開いた時点では常に今日を選択する
let taskorg2View = 'calendar';      // 新タスク整理の表示ビュー（'calendar' | 'week' | 'gantt' | 'workcal' | 'project' | 'report' | 'mindmap'、旧タスク整理とは独立）
let dayedit2ParentPath = [];        // 新タスク整理・編集フォームの親（プロジェクト）階層プルダウンで選択中のID列（ルート→現在選択中の階層の順）

// ===== 初期化 =====
window.addEventListener('DOMContentLoaded', () => {
    const saved = loadToken();
    if (saved) {
        setTokenInputs(saved);
        // 先に端末内のデータを表示してから、裏でGitHubの最新内容を読む（すぐ使い始められるように。
        // 端末内に未保存の変更が残っていれば、読込時に同期済みの基準と比べてマージされる）
        if (applyCachedContent()) setNetworkStatus('<span class="status-badge offline-badge">同期中…</span>');
        loadFromGitproject(saved, true);
    }
    renderSummary();
    registerShellWorker(); // 圏外でもbrainを開けるように、アプリ本体を端末に残す（sw.js、brain #-179）
});

// ===== サイドバー／TOPページ共通コントロール（PW・Load・Save・Export・Import） =====

/** すべてのトークン入力欄（サイドバー・TOPページ）を同じ値に揃える */
function setTokenInputs(value) {
    document.querySelectorAll('.js-token-input').forEach(el => { el.value = value; });
}

/** いずれかのトークン入力欄から値を取得する（全欄が同期されているため先頭の値を使う） */
function getTokenValue() {
    return document.querySelector('.js-token-input')?.value.trim() || '';
}

/** 現在入力中のトークンをlocalStorageに保存する（空欄時は何もしない＝誤って既存の保存値を消さない）。 */
function persistCurrentToken() {
    const token = getTokenValue();
    if (token) saveToken(token);
}

/** すべてのトークン入力欄を相互に同期する */
document.querySelectorAll('.js-token-input').forEach(input => {
    input.addEventListener('input', () => setTokenInputs(input.value));
});

/** すべてのネットワークステータス表示（サイドバー・TOPページ）を更新する */
function setNetworkStatus(html) {
    document.querySelectorAll('.js-network-status').forEach(el => { el.innerHTML = html; });
}

/**
 * 現在のMarkdownが直近の同期済み内容と一致しているかどうかで「最新」「未保存の変更あり」バッジを切り替える。
 * オフライン表示中（読込失敗でキャッシュ表示中）はここでは上書きしない。
 */
function updateSyncBadge(markdown) {
    if (lastSyncedMarkdown === null) return; // 未読み込み状態では何もしない
    if (markdown === lastSyncedMarkdown) {
        setNetworkStatus('<span class="status-badge online-badge">オンライン（最新）</span>');
    } else {
        setNetworkStatus('<span class="status-badge unsaved-badge">オンライン（更新あり）</span>');
    }
}

/**
 * 端末内キャッシュへ書く。未保存の変更があるとき（同期済みの内容と違うとき）は、同期済みの基準も一緒に残す
 * （開き直したときに、未保存分をGitHubの最新内容とマージするため。storage.jsのsaveCache参照）。
 */
let cacheFailureWarned = false;
function writeLocalCache(markdown) {
    const base = (lastSyncedMarkdown !== null && markdown !== lastSyncedMarkdown) ? lastSyncedMarkdown : null;
    if (saveCache(markdown, currentSha, base) || cacheFailureWarned) return;
    cacheFailureWarned = true; // 編集のたびに出ると作業の邪魔になるため、知らせるのは1回だけ
    alert('端末内への一時保存に失敗しました（端末の保存容量が足りない可能性があります）。変更が消えないよう、「Save」を押してGitHubへ保存してください。');
}

/** 現在の内容を端末内キャッシュへ書き、未保存差分バッジを更新する（GitHubへの保存・読込の直後に使う） */
function refreshLocalCache() {
    const markdown = stringifyMarkdown(currentMainData, currentMasterData);
    writeLocalCache(markdown);
    updateSyncBadge(markdown);
}

/** データ変更のたびに呼ぶ：ローカルキャッシュへ保存し、未保存差分バッジを更新する */
function persistLocalCache() {
    invalidateTaskorg2HierarchyCache();
    refreshLocalCache();
}

// ===== 親ID階層の高速判定用キャッシュ =====
// 「他の行から親IDとして参照されているか」「最上位の祖先」の判定は、素朴に書くと currentMainData 全体を毎回スキャンする（O(N)）が、
// タスク整理のカレンダー・フィルタ処理は行ごとにこれらを呼ぶため、素朴に呼ぶと全体でO(N^2)になり
// データ件数増加に伴う体感速度の悪化の主因になっていた。ここでは「ID→行」「親として参照されているID集合」
// 「id→最上位祖先ID」をO(N)で1回だけ作り、以降はO(1)で引けるようにする。
// currentMainDataを変更する操作は必ずpersistLocalCache（またはapplyContentでの初回ロード）を経由する
// 前提のため、そのタイミングでキャッシュを破棄（再構築は次回参照時に遅延実行）すれば整合性を保てる。
let taskorg2HierarchyCache = null;
let taskorg2HierarchyDirty = true;

function invalidateTaskorg2HierarchyCache() {
    taskorg2HierarchyDirty = true;
}

function getTaskorg2HierarchyCache() {
    if (taskorg2HierarchyDirty || !taskorg2HierarchyCache) {
        const idMap = new Map(currentMainData.map(r => [String(r['ID']), r]));
        const parentIdSet = new Set();
        currentMainData.forEach(r => {
            const pid = String(r['親ID'] || '');
            if (pid) parentIdSet.add(pid);
        });
        taskorg2HierarchyCache = { idMap, parentIdSet, rootCache: new Map() };
        taskorg2HierarchyDirty = false;
    }
    return taskorg2HierarchyCache;
}

/** 指定IDが他の行から親IDとして参照されているか（＝実質プロジェクトかどうか）を、キャッシュ済みのSetでO(1)で判定する。 */
function isParentRowFast(id) {
    if (!id) return false;
    return getTaskorg2HierarchyCache().parentIdSet.has(String(id));
}

/** 従来のgetRootParentId(currentMainData, id)と同じ判定を、キャッシュ（id→最上位祖先IDのメモ化）でO(1)〜O(深さ)で行う。 */
function getRootParentIdFast(id) {
    const cache = getTaskorg2HierarchyCache();
    const key = String(id);
    if (cache.rootCache.has(key)) return cache.rootCache.get(key);

    const visited = new Set([key]);
    let currentId = key;
    let current = cache.idMap.get(currentId);
    while (current && current['親ID']) {
        const pid = String(current['親ID']);
        if (visited.has(pid) || !cache.idMap.has(pid)) break;
        visited.add(pid);
        currentId = pid;
        current = cache.idMap.get(pid);
    }
    cache.rootCache.set(key, currentId);
    return currentId;
}

/** id要素が指定アンカーの子でなければ移動する（Summary内の各タブでセクション本体を使い回すため） */
function mountSection(elId, anchorId) {
    const el     = document.getElementById(elId);
    const anchor = document.getElementById(anchorId);
    if (el && anchor && el.parentElement !== anchor) anchor.appendChild(el);
}

// --- ページレンダラー ---

/** Summary ページ（タスク管理の1画面。クイック登録（旧INBOX）は最上部、アプリ概要・メインデータ・マスタデータ一覧はタスク一覧の下のExpander（旧Infoタブ。2026-12-14、#-497でタブをなくした）。PW・Load〜Import・カテゴリは常時表示バーで共通）を描画する */
function renderSummary() {
    mountSection('taskorg2-details', 'taskorg2-anchor-summary');

    renderCategoryFilter(); // 常時表示バーのカテゴリ選択を最新化
    renderWarnings(computeMasterWarnings());
    renderInboxBadge();
    renderCalendar2();
    // 下の3つのExpander（README・メインデータ・マスタデータ）は開いているものだけ描画する（閉じている間は読み込まない）
    renderInfoDataTables();
    // 「プロジェクト管理」表は、パフォーマンスのためExpanderが開いている時のみ再描画する
    // （閉じている間の操作では再描画しない。開いた瞬間はtoggleイベント側で描画）
    if (document.getElementById('taskorg2-project-admin-table-toggle')?.open) renderProject2AdminTable();
}

/** クイック登録欄のカテゴリバッジを更新する */
function renderInboxBadge() {
    const text = currentCategory === 'すべて'
        ? 'カテゴリ: 未設定（「すべて」選択中）'
        : `カテゴリ: ${currentCategory}`;
    document.querySelectorAll('.js-inbox-badge').forEach(badge => { badge.textContent = text; });
}

// ===== 日付の共通ヘルパー =====

/** 日時文字列 "YYYY/MM/DD HH:mm:ss" の日付部分のみを返す */
function jpDateOnly(dt) { return (dt || '').slice(0, 10); }
/** "YYYY-MM-DD" を "YYYY/MM/DD" に変換 */
function isoToJP(d) { return d.replace(/-/g, '/'); }
/** "YYYY/MM/DD" 形式の日付文字列を Date に変換する（末尾の時刻部分は無視）。パース不可ならnull。 */
function parseSlashDateOnly(str) {
    const m = (str || '').match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
/** Date を "YYYY/MM/DD" 形式にフォーマットする */
function formatSlashDateOnly(d) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
}

// ===== <select> 共通ヘルパー =====

/** <select> のoption一覧を再構築する（先頭に空選択肢 + optionsを追加）。 */
function populateSelectOptions(el, options, placeholder) {
    if (!el) return;
    el.innerHTML = `<option value="">${placeholder}</option>`;
    options.forEach(v => {
        const o = document.createElement('option');
        o.value = o.textContent = v;
        el.appendChild(o);
    });
}

/** id指定の既存<select>のoptionを再構築し、現在選択されていた値を維持する。 */
function rebuildSelectById(id, options, placeholder = '（未設定）') {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value;
    populateSelectOptions(el, options, placeholder);
    el.value = prev;
}

// ===== マスタ管理 =====

/** MAIN_DATA_COLUMNS と currentMasterData を照合して警告リストを返す。 */
function computeMasterWarnings() {
    return computeMasterWarningsM(currentMainData, currentMasterData, MAIN_DATA_COLUMNS, MASTER_DATA_COLUMNS);
}

/** Summary ページに警告バナーを描画する。 */
function renderWarnings(warnings) {
    document.querySelectorAll('#summary-dashboard-warning').forEach(dashEl => {
        dashEl.innerHTML = warnings.length > 0
            ? `<p class="warning-text">⚠ ${warnings.join('　/　')}</p>`
            : '';
    });
}

// ===== Info（画面はjs/views/info.js） =====

const infoView = createInfoView({
    getToken: getTokenValue,
    fetchReadme: token => fetchFile(token, OWNER, CODE_REPO, README_PATH),
    getMainData: () => currentMainData,
    getMasterData: () => currentMasterData,
    getFilteredMainData,
    getCategory: () => currentCategory,
    persistLocalCache,
    refreshWarnings: () => renderWarnings(computeMasterWarnings()),
    renderProjectAdminTable: () => renderProject2AdminTable(),
});
function renderInfoDataTables() { infoView.renderDataTables(); }

// ===== データ読み込みヘルパー =====

/**
 * Markdownテキストを受け取り、グローバル状態を更新して現在ページを再描画する。
 */
function applyContent(content, sha) {
    const { mainData, masterData, ok } = parseMarkdown(content);
    if (!ok) return false; // 読めない内容で画面のデータを空にしない（brain #-599）
    invalidateTaskorg2HierarchyCache();
    currentSha = sha;
    currentMainData   = mainData;
    currentMasterData = masterData;

    // 初回ロード時のみ、先頭カテゴリをデフォルト選択にする
    if (!categoryInitialized) {
        const categories = [...new Set(currentMasterData.map(r => r['(M)カテゴリ']).filter(Boolean))];
        if (categories.length > 0) currentCategory = categories[0];
        categoryInitialized = true;
    }

    renderCategoryFilter();   // データ更新時にカテゴリ一覧を再構築
    renderSummary();
    return true;
}

// ===== 競合解決モーダル：js/views/conflictModal.js（resolveMergeConflicts） =====

// ===== GitHubとの通信（読込・保存）の順番待ち =====
// 読込・保存を同時に走らせない。同時に走ると、同じSHAに対して2回保存して409（他端末との競合）と
// 誤って判定されたり、読込の結果で保存中の内容が置き換わったりするため、1つずつ順番に実行する。
let syncQueue = Promise.resolve();
let syncPendingCount = 0; // 実行中＋順番待ちの件数

/**
 * 通信を伴う同期処理を、前の処理が終わってから実行する。
 * (2) インプット: task（asyncの関数）, skipIfBusy — trueなら、他の処理が実行中・順番待ちのときは何もしない（自動保存用）
 */
function runSync(task, skipIfBusy = false) {
    if (skipIfBusy && syncPendingCount > 0) return Promise.resolve();
    syncPendingCount += 1;
    const run = syncQueue.then(task).finally(() => { syncPendingCount -= 1; });
    syncQueue = run.catch(() => {}); // 失敗しても、後ろの処理は続けて実行する
    return run;
}

// ===== GitHubから読み込み =====

/**
 * 端末内キャッシュの内容を画面に反映する。同期済みの基準（lastSyncedMarkdown）はキャッシュに残してある基準にする
 * （未保存の変更が無ければ内容と同じ。未保存分を「同期済み」として扱うと、保存されないまま残ったり、
 * 次の読込・競合時のマージで消えたりするため）。
 * (4) アウトプット: キャッシュがあって反映できたらtrue
 */
function applyCachedContent() {
    const cached = loadCache();
    if (!cached) return false;
    if (!applyContent(cached.content, cached.sha)) return false; // 端末内の内容が読めなければ使わない（brain #-599）
    // 基準が読めなければ内容を基準にする（読めない基準でマージすると、行が消えたと判定されるため）
    lastSyncedMarkdown = parseMarkdown(cached.base).ok ? cached.base : cached.content;
    return true;
}

/**
 * GitHub上のbrainが読めなかったとき（JSONが壊れているなど）、保存・自動保存を止めて知らせる（brain #-599）。
 * 画面のデータ（端末内の内容）はそのまま残す。直ったGitHubの内容を「Load」で読めたら解除する（loadFromGithubNow）。
 */
function blockSaveForUnreadableRemote(silent) {
    remoteUnreadable = true;
    setNetworkStatus('<span class="status-badge error-badge">GitHubのデータが読めません（保存を止めています）</span>');
    if (remoteUnreadableWarned && silent) return;
    remoteUnreadableWarned = true;
    alert('GitHub上のbrainのデータを読めませんでした（data.mdの形が壊れている可能性があります）。\n' +
        '全件が消えるのを防ぐため、保存と自動保存を止めています。画面の内容は端末内の前回の内容です。\n' +
        'data.mdを直してから「Load」を押してください（読めたら保存を再開します）。');
}

/**
 * GitHubからデータを読み込み、失敗時はローカルキャッシュへフォールバックする。
 * (2) インプット: token (string), silent (boolean) - trueの場合トークン未入力時にアラートを出さない
 */
function loadFromGitproject(token, silent = false) {
    if (!token) { if (!silent) alert('トークンを入力してください'); return Promise.resolve(); }
    saveToken(token);
    return runSync(() => loadFromGithubNow(token, silent));
}

async function loadFromGithubNow(token, silent) {
    try {
        const { content, sha } = await fetchFile(token, OWNER, REPO, PATH);

        // 読めない内容（JSONが壊れているなど）は、画面にもマージにも使わない。空として扱うと、
        // 保存のときにほぼ全件が消える（2026-12-17の事故、brain #-599）
        if (!parseMarkdown(content).ok) {
            if (lastSyncedMarkdown === null) applyCachedContent(); // 起動直後でまだ何も出ていなければ、端末内の前回の内容を出す
            blockSaveForUnreadableRemote(silent);
            return;
        }
        remoteUnreadable = false;

        // ローカルに未保存の変更（前回の同期済み内容から書き換わっている）が残ったまま読込むと、
        // そのまま上書きしてしまうと変更が失われるため、その場合だけ直近の同期済み内容を基準に
        // リモートの最新内容とローカルの未保存分を3-wayマージし、両方の変更を残す（保存時の競合処理と同じ考え方）。
        // 起動時も、先に表示した端末内キャッシュに未保存分があればここを通る。
        const hasUnsavedLocalEdits = lastSyncedMarkdown !== null &&
            stringifyMarkdown(currentMainData, currentMasterData) !== lastSyncedMarkdown;

        if (hasUnsavedLocalEdits) {
            const { mainData: remoteMain, masterData: remoteMaster } = parseMarkdown(content);
            const { mainData: baseMain, masterData: baseMaster } = parseMarkdown(lastSyncedMarkdown);

            // 同じ行を両方で変えた真の競合は、起動時（silent）でも必ず画面で選んでもらう（自動で片方を捨てない）
            const { merged, conflicts } = mergeMainData(baseMain, currentMainData, remoteMain);
            currentMainData   = await resolveMergeConflicts(merged, conflicts, currentMainData, remoteMain, false);
            currentMasterData = resolveMasterData(baseMaster, currentMasterData, remoteMaster);
            currentSha = sha;
            // 同期済みの基準はGitHubから読んだ内容にする（マージ後の内容にすると、未保存分が「保存済み」と
            // 判定されて、保存を押してもGitHubへ送られない）
            lastSyncedMarkdown = content;
            persistLocalCache(); // 内部でinvalidateTaskorg2HierarchyCacheも実行される
            saveConflictPending = false;
            renderSyncConflictBanner();
            renderCategoryFilter();
            renderSummary();

            if (!silent) {
                alert(conflicts.length > 0
                    ? `未保存の変更が残っていたため、リモートの最新内容とマージしました（${conflicts.length}件の競合はご指定の内容で解決しました）。内容を確認し、「Save」してください。`
                    : '未保存の変更を保持したまま、リモートの最新内容を取り込みました。内容を確認し、必要なら「Save」してください。');
            }
            return;
        }

        // 画面の内容がGitHubと同じなら描き直さない（起動時、先に表示した端末内の内容のまま使い続けられる）
        const unchanged = lastSyncedMarkdown !== null && content === lastSyncedMarkdown;
        if (unchanged) currentSha = sha;
        else applyContent(content, sha);
        lastSyncedMarkdown = content; // GitHub上の内容を「同期済み」の基準にする
        persistLocalCache();          // 現在の状態をキャッシュ＆バッジ反映
        saveConflictPending = false;  // 最新状態を読み込み直したため、競合待ち状態を解除する
        renderSyncConflictBanner();
    } catch (error) {
        console.error(error);
        // すでに画面にデータがあれば（起動時に端末内の内容を表示済み・読込済み）、そのまま使い続ける
        if (lastSyncedMarkdown !== null || applyCachedContent()) {
            setNetworkStatus('<span class="status-badge offline-badge">オフライン（未同期）</span>');
            if (!silent) alert('通信できませんでした。デバイス内に一時保存されている前回のデータを表示します。');
        } else {
            // 端末内キャッシュも無い場合（初回読込・キャッシュクリア後等）、以前は何も表示せず
            // 無言で失敗していた。トークンの権限不足などに気づけないため、必ず状態表示とアラートを出す。
            setNetworkStatus('<span class="status-badge error-badge">読み込み失敗</span>');
            if (!silent) alert(`GitHubからの読み込みに失敗しました（${error.message}）。トークンが「${OWNER}/${REPO}」への読み書き権限を持っているか確認してください。`);
        }
    }
}

document.querySelectorAll('.js-load-btn').forEach(btn => {
    btn.addEventListener('click', () => loadFromGitproject(getTokenValue()));
});

// ===== GitHubへ保存 =====

/**
 * masterDataの競合を解決する。片方しか変更していなければその内容を採用し、
 * 両方が異なる内容に変更している場合のみユーザーに選ばせる（マージはしない）。
 */
function resolveMasterData(baseMasterData, localMasterData, remoteMasterData) {
    const baseJson   = JSON.stringify(baseMasterData);
    const localJson  = JSON.stringify(localMasterData);
    const remoteJson = JSON.stringify(remoteMasterData);

    if (localJson === remoteJson) return localMasterData;
    if (localJson === baseJson)   return remoteMasterData; // ローカルは未変更 → 相手を採用
    if (remoteJson === baseJson)  return localMasterData;  // 相手は未変更 → ローカルを採用

    const useLocal = confirm(
        'マスタデータ（カテゴリ・ステータス等の設定）が他端末でも更新されており、競合しています。\n' +
        'OK：自分のマスタ変更を優先して保存します\nキャンセル：他端末のマスタ内容を優先して保存します'
    );
    return useLocal ? localMasterData : remoteMasterData;
}

/** 同期競合バナー（sync-conflict-banner）の表示・非表示を saveConflictPending の状態に合わせて反映する。 */
function renderSyncConflictBanner() {
    const banner = document.getElementById('sync-conflict-banner');
    if (banner) banner.style.display = saveConflictPending ? '' : 'none';
}

/**
 * 保存時に409（他端末との更新競合）が発生した場合の処理。常にユーザーが明示的に保存操作をした
 * 場合にのみ呼ばれる（自動保存が競合を検出した場合はここを呼ばず、バナー表示のみで停止する）。
 * 相手の最新版を取得し、mainDataはID単位で3-wayマージ、masterDataは競合時のみユーザーに選ばせて、
 * 相手の最新SHAに対して保存し直す。
 */
async function handleSaveConflict(token) {
    try {
        const { content: remoteContent, sha: remoteSha } = await fetchFile(token, OWNER, REPO, PATH);
        const { mainData: remoteMain, masterData: remoteMaster, ok: remoteOk } = parseMarkdown(remoteContent);
        if (!remoteOk) { blockSaveForUnreadableRemote(false); return; } // 読めない相手とはマージしない（brain #-599）
        const { mainData: baseMain,   masterData: baseMaster }   = parseMarkdown(lastSyncedMarkdown);

        const { merged, conflicts } = mergeMainData(baseMain, currentMainData, remoteMain);
        const mergedMain   = await resolveMergeConflicts(merged, conflicts, currentMainData, remoteMain, false);
        const mergedMaster = resolveMasterData(baseMaster, currentMasterData, remoteMaster);
        // マージの結果が大きく減るなら、画面・端末内の内容を変える前に確かめる（brain #-599）
        if (!confirmLargeShrink(mergedMain, mergedMaster, false)) return;
        currentMainData   = mergedMain;
        currentMasterData = mergedMaster;
        invalidateTaskorg2HierarchyCache(); // currentMainDataを丸ごと差し替えたため親ID階層キャッシュも破棄する
        renderCategoryFilter();
        renderSummary();

        const mergedMarkdown = stringifyMarkdown(currentMainData, currentMasterData);
        const { newSha } = await saveFile(token, OWNER, REPO, PATH, mergedMarkdown, remoteSha);

        currentSha = newSha;
        lastSyncedMarkdown = mergedMarkdown;
        refreshLocalCache(); // 通信中に編集した分を残すため、送った内容ではなく現在の内容で書く
        saveConflictPending = false; // 解決済み。自動保存の停止・バナー表示を解除する
        renderSyncConflictBanner();

        alert(conflicts.length > 0
            ? `他端末の更新をマージして保存しました（${conflicts.length}件の競合はご指定の内容で解決しました）。`
            : '他端末の更新を取り込んでマージし、保存しました。');
    } catch (error) {
        console.error(error);
        setNetworkStatus('<span class="status-badge offline-badge">オフライン（未同期）</span>');
        alert('他端末の更新との自動マージに失敗しました。変更は端末内に保存されています。時間をおいて再度「Save」を押してください。');
    }
}

/**
 * 現在のデータをGitHubへ保存する。直近の同期済み内容と変わっていなければ何もしない。
 * 他端末との更新競合（409）が起きた場合、手動保存（silent=false）なら自動マージして保存し直すが、
 * 自動保存（silent=true）の場合は自動マージせずsaveConflictPendingを立てて停止する
 * （画面を見ていない間に古いローカルデータで勝手にマージ・上書きされることを防ぐため。手動で「保存」を
 * 押すか、競合バナーの「今すぐ確認して保存」ボタンを押すまでは、自動保存はスキップされ続ける）。
 * (2) インプット: token (string), silent (boolean) - trueの場合、進捗表示・完了アラートを出さない（自動保存用）
 */
/**
 * 同期済みの内容より大きく減る保存（SHRINK_CONFIRM_ROWS行以上減る・マスタが空になる）を確かめる（brain #-599）。
 * 自動保存（silent）では送らずバッジで知らせ、手動ではconfirmで聞く。
 * (4) アウトプット: 送ってよければtrue
 */
function confirmLargeShrink(mainRows, masterRows, silent) {
    const base = parseMarkdown(lastSyncedMarkdown);
    if (!base.ok) return true;
    const lostMaster = base.masterData.length > 0 && masterRows.length === 0;
    if (base.mainData.length - mainRows.length < SHRINK_CONFIRM_ROWS && !lostMaster) return true;
    if (silent) {
        setNetworkStatus('<span class="status-badge unsaved-badge">大きな削除の確認待ち（Saveで確かめます）</span>');
        return false;
    }
    const msg = `保存すると、GitHub上のbrainの行が ${base.mainData.length}件 → ${mainRows.length}件 に減ります` +
        (lostMaster ? '（設定のマスタも空になります）' : '') + '。';
    return confirm(`${msg}\nこのまま保存してよろしいですか？\n（覚えのない減り方なら「キャンセル」を押し、「Load」で読み直してください）`);
}

function saveToGithub(token, silent = false) {
    // 自動保存は、ほかの読込・保存が実行中なら見送る（次の回で保存される）。手動の保存は順番を待ってから実行する
    return runSync(() => saveToGithubNow(token, silent), silent);
}

/**
 * スレッド（myself・app・book など）が書いた行を、本人がこの端末で書き換えていたら、最終更新者を「本人」にする（brain #1635）。
 * 前回の同期済み内容（lastSyncedMarkdown）と比べて変わった行だけが対象。本人が作った行（投稿者なし）には何も足さない
 * （全行に項目が増えてファイルが大きくならないように）。保存の直前に呼ぶ。
 */
function stampSelfAsLastEditor() {
    if (lastSyncedMarkdown === null) return;
    const baseById = new Map(parseMarkdown(lastSyncedMarkdown).mainData.map(r => [String(r['ID']), r]));
    currentMainData.forEach(row => {
        if (!isThreadWrittenRow(row)) return;
        if (getSystemInfo(row)[LAST_EDITOR_KEY] === OWNER_SELF) return;
        const base = baseById.get(String(row['ID']));
        if (base && rowsEqual(base, row)) return; // この端末では書き換えていない
        if (!base) return; // 同期済みに無い行（スレッドが書いてまだ読み込んでいない行は、ここには来ない）
        setSystemField(row, LAST_EDITOR_KEY, OWNER_SELF);
    });
}

async function saveToGithubNow(token, silent) {
    if (silent && saveConflictPending) return; // 競合解決待ちの間は自動保存を行わない
    if (remoteUnreadable) { // GitHubのデータが読めない間は保存しない（brain #-599）
        if (!silent) alert('GitHub上のbrainのデータが読めないため、保存を止めています。data.mdを直してから「Load」を押してください。変更は端末内に残っています。');
        return;
    }

    stampSelfAsLastEditor();
    const newMarkdown = stringifyMarkdown(currentMainData, currentMasterData);

    if (newMarkdown === lastSyncedMarkdown) {
        return;
    }

    // 同期済みの内容より大きく減る保存は、確かめてから送る（自動保存では送らず、Saveを待つ。brain #-599）
    if (!confirmLargeShrink(currentMainData, currentMasterData, silent)) {
        writeLocalCache(newMarkdown); // 送らない変更も端末内には残す
        return;
    }

    writeLocalCache(newMarkdown);
    requestPersistentStorage(); // 端末に残した未送信の変更をブラウザが消さないように（brain #-179）

    try {
        const { newSha } = await saveFile(token, OWNER, REPO, PATH, newMarkdown, currentSha);
        currentSha = newSha;
        lastSyncedMarkdown = newMarkdown;
        // 通信中に編集した分を残すため、送った内容ではなく現在の内容で端末内キャッシュとバッジを更新する
        // （送った内容で書くと、通信中の編集が端末内から消え、開き直したときに失われる）
        refreshLocalCache();
        // 手動保存の成功のalertは出さない（成功はサイドバー・TOPのバッジで分かるため。brain #-472）。失敗のalertは残す
    } catch (error) {
        console.error(error);

        if (error.status === 409) {
            if (silent) {
                saveConflictPending = true;
                renderSyncConflictBanner();
                setNetworkStatus('<span class="status-badge unsaved-badge">オフライン（他デバイスと競合中）</span>');
                return;
            }
            await handleSaveConflict(token);
            return;
        }

        setNetworkStatus('<span class="status-badge offline-badge">オフライン（未同期）</span>');
        if (!silent) {
            alert('現在通信ができません。変更はデバイス内に一時保存されました。電波の良い場所に移動してから、再度「Save」を押して同期してください。');
        }
    }
}

document.querySelectorAll('.js-save-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const token = getTokenValue();
        if (!token)      return alert('トークンを入力してください');
        if (!currentSha) return alert('先にデータを読み込んでください（またはオフラインキャッシュを読み込んでください）');
        persistCurrentToken();
        saveToGithub(token);
    });
});

document.getElementById('sync-conflict-resolve-btn')?.addEventListener('click', () => {
    const token = getTokenValue();
    if (!token)      return alert('トークンを入力してください');
    if (!currentSha) return alert('先にデータを読み込んでください（またはオフラインキャッシュを読み込んでください）');
    persistCurrentToken();
    saveToGithub(token); // silent=false固定。競合があれば必ずhandleSaveConflictを通り、結果をalertで知らせる
});

// ===== 自動保存（1分ごと。変更がある場合のみGitHubへ保存し、変更が無ければ何もしない。
//        他デバイスとの競合を検出中（saveConflictPending）は、解決されるまで自動保存をスキップする） =====
const AUTO_SAVE_INTERVAL_MS = 1 * 60 * 1000;
setInterval(() => {
    const token = getTokenValue();
    if (!token || !currentSha) return; // 未読み込み・未認証時は自動保存の対象外
    saveToGithub(token, true);
}, AUTO_SAVE_INTERVAL_MS);

// ===== Excelエクスポート =====
document.querySelectorAll('.js-excel-export-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        persistCurrentToken();
        if (currentMainData.length === 0 && currentMasterData.length === 0) {
            return alert('エクスポートするデータがありません。先にGitHubからデータを読み込んでください。');
        }
        exportToExcel(currentMainData, currentMasterData);
    });
});

// ===== Excelインポート =====

/**
 * Excelから読んだ内容に、入力を中止すべき問題があればその説明を返す（無ければ空文字）。
 * (2) インプット: mainData, masterData — importFromExcelの結果
 */
function checkExcelImport(mainData, masterData) {
    if (mainData.length === 0) return '「メインデータ」シートにデータがありません（シート名が違うか、別のファイルの可能性があります）。';
    if (masterData.length === 0 && currentMasterData.length > 0) return '「マスタデータ」シートにデータがありません（シート名が違うか、別のファイルの可能性があります）。';
    const ids = mainData.map(r => String(r['ID'] ?? '').trim());
    const emptyCount = ids.filter(id => id === '').length;
    if (emptyCount > 0) return `「メインデータ」シートに、IDが空の行が${emptyCount}件あります。`;
    const seen = new Set();
    const duplicated = [...new Set(ids.filter(id => seen.has(id) || !seen.add(id)))];
    if (duplicated.length > 0) return `「メインデータ」シートに、同じIDの行があります（ID：${duplicated.slice(0, 5).join('、')}${duplicated.length > 5 ? ' ほか' : ''}）。`;
    return '';
}

/** Excel入力の確認に出す文（現在の件数と入力後の件数、消える行・増える行の数）を返す。 */
function describeExcelImport(mainData, masterData) {
    const currentIds  = new Set(currentMainData.map(r => r['ID']));
    const importedIds = new Set(mainData.map(r => r['ID']));
    const removed = [...currentIds].filter(id => !importedIds.has(id)).length;
    const added   = [...importedIds].filter(id => !currentIds.has(id)).length;
    return [
        'Excelの内容で、現在のデータをすべて置き換えます。',
        `メインデータ：現在 ${currentMainData.length}件 → 入力後 ${mainData.length}件（消える行 ${removed}件、増える行 ${added}件）`,
        `マスタデータ：現在 ${currentMasterData.length}件 → 入力後 ${masterData.length}件`,
        'よろしいですか？',
    ].join('\n');
}

document.querySelectorAll('.js-excel-import').forEach(input => {
    input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        e.target.value = ''; // 同一ファイルの再インポートを可能にするためリセット

        const token      = getTokenValue();
        persistCurrentToken();

        let imported;
        try {
            imported = await importFromExcel(file);
        } catch (error) {
            console.error(error);
            return alert('Excelファイルを読み込めませんでした。ファイルを確認してください（データは変えていません）。');
        }
        const { mainData, masterData } = imported;

        // 全データを置き換える操作なので、中身を確かめてから反映する（シート名が違うファイルを選ぶと0件で上書きしてしまうため）
        const problem = checkExcelImport(mainData, masterData);
        if (problem) return alert(`${problem}\nExcel入力を中止しました（データは変えていません）。`);
        if (!confirm(describeExcelImport(mainData, masterData))) return;

        currentMainData   = mainData;
        currentMasterData = masterData;
        persistLocalCache(); // currentMainDataを丸ごと差し替えたため、親ID階層キャッシュの破棄も含めて行う
        renderCategoryFilter();
        renderSummary();

        if (token && currentSha) {
            if (stringifyMarkdown(currentMainData, currentMasterData) === lastSyncedMarkdown) {
                alert('Excelの内容を入力しました（GitHubの内容と同じため、保存は不要です）。');
                return;
            }
            // 保存の成功・失敗・他端末との競合の知らせは、ふつうの保存と同じ処理が出す
            await saveToGithub(token);
        } else {
            setNetworkStatus('<span class="status-badge offline-badge">オフライン（未同期）</span>');
            alert('インポートデータを端末内に保存しました。GitHubへ同期するには、トークンを入力して読み込んでから再度インポートしてください。');
        }
    });
});

// ===== キャッシュ更新（デバイス等で古いコードが残る場合の強制リフレッシュ） =====

document.querySelectorAll('.js-cache-reset-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（入力中の内容は失われます）')) return;
        try {
            if ('caches' in window) {
                // 同じドメインの他のアプリ（bookの「端末に保存した本」など）のキャッシュを消さないよう、自分の名前で始まるものだけ消す
                const keys = await caches.keys();
                await Promise.all(keys.filter(k => k.startsWith('brain-')).map(k => caches.delete(k)));
            }
            if ('serviceWorker' in navigator) {
                // 他のアプリのService Worker（bookなど）は解除しない
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.filter(r => r.scope.startsWith(new URL('./', location.href).href)).map(r => r.unregister()));
            }
        } catch (error) {
            console.error(error);
        }
        // ページURLにキャッシュバスター用のクエリを付けて再読み込みし、HTML自体のキャッシュを回避する
        location.href = location.pathname + '?nocache=' + Date.now();
    });
});

// ===== クイック登録（旧INBOX。タスク管理タブ最上部） =====

document.querySelectorAll('.js-inbox-submit').forEach(btn => {
    btn.addEventListener('click', () => {
        const form     = btn.closest('.inbox-form');
        const textarea = form.querySelector('.js-inbox-content');
        const content  = textarea.value.trim();
        if (!content) { textarea.focus(); return; }

        // タイムスタンプ: YYYY/MM/DD HH:mm:ss
        const now = new Date();
        const pad = n => String(n).padStart(2, '0');
        const ts  = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} `
                  + `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

        // 全カラムを空文字で初期化してから必要な値だけ設定する。通常のタスク（システム列は空）として、ステータス・優先度・日付などは空欄のまま登録し、
        // タスク管理タブの「属性未設定」一覧で後から整理する（2026-10-28にINBOX区分を廃止し、この方式に変更）
        const entry = Object.fromEntries(MAIN_DATA_COLUMNS.map(col => [col, '']));
        entry['ID']        = nextMainId(currentMainData);
        entry['タイトル']   = content.slice(0, 15);
        entry['内容']       = content;
        entry['作成日時']   = ts;
        entry['更新日時']   = ts;
        entry['カテゴリ']   = currentCategory === 'すべて' ? '' : currentCategory;

        currentMainData.push(entry);

        // LocalStorage に自動保存（GitHub push 前の安全網）
        persistLocalCache();

        document.querySelectorAll('.js-inbox-content').forEach(ta => { ta.value = ''; });
        textarea.focus();
        renderSummary(); // カテゴリバッジ等を再描画
    });
});

// ===== カテゴリフィルタ =====

/**
 * masterData の (M)カテゴリ 列から一意のカテゴリ一覧を取得し、
 * サイドバーにラジオボタンとして描画する。
 * データ未読み込み時は「すべて」のみ表示する。
 */
function renderCategoryFilter() {
    const containers = document.querySelectorAll('.js-category-list');
    if (containers.length === 0) return;

    // (M)カテゴリ列から重複なしで一覧を生成
    const categories = [...new Set(
        currentMasterData.map(r => r['(M)カテゴリ']).filter(Boolean)
    )];

    containers.forEach(container => {
        container.innerHTML = '';

        ['すべて', ...categories].forEach(cat => {
            const label = document.createElement('label');
            label.className = 'category-radio-label' + (cat === currentCategory ? ' active' : '');

            const input  = document.createElement('input');
            input.type   = 'radio';
            input.name   = `category-filter-${container.id}`;
            input.value  = cat;
            input.checked = (cat === currentCategory);

            input.addEventListener('change', () => {
                currentCategory = cat;
                renderCategoryFilter(); // 全コンテナの選択状態を再同期
                renderSummary();
            });

            // 2026-12-16（brain #-540）：表示名だけ英語にする。値（data.mdのカテゴリ）は日本語のまま
            label.append(input, document.createTextNode(CATEGORY_LABEL_EN[cat] || cat));
            container.appendChild(label);
        });
    });
}

/**
 * 選択中のカテゴリでフィルタされたメインデータを返す。
 * 「すべて」選択時は全件返す。
 * @returns {Array}
 */
function getFilteredMainData() {
    return filterMainDataByCategory(currentMainData, currentCategory);
}

/** 指定タスクの補正込み累計時間（ms） */
function computeTotalDuration(taskId) {
    return computeTotalDurationM(currentMainData, taskId);
}

// ===== フィルタ・件数の共通ヘルパー =====

/** 通常のタスクで、指定フィールドが value と一致し、ステータスが完了・中断以外の件数を、カテゴリで絞り込んで返す。 */
function countActiveTasksByField(field, value) {
    return countActiveTasksByFieldM(currentMainData, currentCategory, field, value);
}

/** 通常のタスクで、指定フィールドが value と一致する件数を（ステータスを問わず）、カテゴリで絞り込んで返す。 */
function countTasksByField(field, value) {
    return countTasksByFieldM(currentMainData, currentCategory, field, value);
}

/** 選択肢を複数選択可能なチップ（チェックボックス）群として描画し、選択中はハイライトする。 */
function createCalendarMultiFilter(options, selectedSet, buildLabel, onChange) {
    const wrap = document.createElement('div');
    wrap.className = 'calendar-multi-filter';
    options.forEach(v => {
        const label = document.createElement('label');
        label.className = 'calendar-multi-filter-chip' + (selectedSet.has(v) ? ' calendar-multi-filter-chip--active' : '');

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedSet.has(v);
        cb.addEventListener('change', () => {
            if (cb.checked) selectedSet.add(v); else selectedSet.delete(v);
            onChange();
        });

        label.append(cb, document.createTextNode(buildLabel(v)));
        wrap.appendChild(label);
    });
    return wrap;
}

/** options を件数（N）の多い順にソートして返す。 */
function sortByTotalCountDesc(options, field) {
    return sortByTotalCountDescM(options, currentMainData, currentCategory, field);
}

/** タスクのステータスマスタ値一覧（(M)ステータス）を返す。 */
function getFilteredTaskStatuses() {
    return [...new Set(
        currentMasterData.map(r => r['(M)ステータス']).filter(Boolean)
    )];
}

/** 初めて現れた選択肢をデフォルトでチェック済みにする（既知の選択肢はユーザーの選択状態を尊重して触らない）。 */
function seedFilterOptionSet(options, selectedSet, knownSet) {
    options.forEach(v => {
        if (knownSet.has(v)) return;
        knownSet.add(v);
        selectedSet.add(v);
    });
}

// ===== 親ID方式プロジェクト絞り込みの共通ヘルパー（新タスク整理・旧繰返しで共有） =====

/** set・value の単純一致判定（valueが空なら常に一致扱い）。ステータスの絞り込みに使う。 */
function matchesFilterValue(set, value) {
    return !value || set.has(value);
}

/** rows が属する、実際にプロジェクト（子を持つ最上位の親行）である最上位の親行一覧を返す（繰返しテンプレートは除く）。 */
function getProjectRootRows(rows) {
    const rootIds = new Set();
    rows.forEach(r => {
        const rootId = getRootParentIdFast(r['ID']);
        if (isParentRowFast(rootId)) rootIds.add(rootId);
    });
    return [...rootIds]
        .map(id => currentMainData.find(r => String(r['ID']) === id))
        .filter(Boolean)
        .filter(r => !isRecurringParentRow(r));
}

/** rows のうち、最上位の親IDが rootId と一致する件数を返す（activeOnly指定時は完了・中断を除く）。 */
function countRowsByProjectRoot(rows, rootId, activeOnly = false) {
    return rows.filter(r => {
        if (getRootParentIdFast(r['ID']) !== rootId) return false;
        if (activeOnly && (r['ステータス'] === '完了' || r['ステータス'] === '中断')) return false;
        return true;
    }).length;
}

/** row がプロジェクト（親ID方式）の絞り込みを満たすか判定する。プロジェクトに属さない単独行は常に素通しする。 */
function matchesProjectRootFilter(row, filterSet) {
    const rootId = getRootParentIdFast(row['ID']);
    const rootRow = currentMainData.find(r => String(r['ID']) === rootId);
    // 最上位が繰返しテンプレート（プロジェクトに属さない単独の繰返しタスク）の場合は、
    // プロジェクト一覧の選択肢に出てこないため、単独タスクと同様に常に通過させる。
    if (!isParentRowFast(rootId) || (rootRow && isRecurringParentRow(rootRow))) return true;
    return filterSet.has(rootId);
}

/**
 * row がプロジェクトのPJ(n層)ドリルダウン絞り込みを満たすか判定する。
 * drilldownPath が空なら常に通過。空でなければ、drilldownPath の末尾（最も深い階層で選択中のID）が
 * row自身、またはrowの親ID系列（ルート→row自身）に含まれる場合のみ通過させる（＝そのPJ配下の子孫タスクのみ表示）。
 */
function matchesProjectDrilldownFilter(row, drilldownPath) {
    if (drilldownPath.length === 0) return true;
    const targetId = drilldownPath[drilldownPath.length - 1];
    return buildProject2PathFromId(row['ID']).includes(targetId);
}

/** id要素（expander-count用span）に "N 件" 形式で件数を表示する。 */
function setExpanderCount(id, count) {
    const el = document.getElementById(id);
    if (el) el.textContent = `${count} 件`;
}

/** id要素（expander-count用span）に "N件 / N件" 形式で2つの件数を表示する。 */
function setExpanderCountPair(id, countA, countB) {
    const el = document.getElementById(id);
    if (el) el.textContent = `${countA} 件 / ${countB} 件`;
}

/** 時・分の2つの<input type="number">から "HH:mm" 文字列を組み立てる（いずれか未入力なら空文字）。 */
function readCalendarTime(hourId, minuteId) {
    const hour   = document.getElementById(hourId).value;
    const minute = document.getElementById(minuteId).value;
    if (hour === '' || minute === '') return '';
    const pad = n => String(n).padStart(2, '0');
    return `${pad(hour)}:${pad(minute)}`;
}

// ---- タスク編集フォーム（各画面の prefix-* 入力欄）共通ヘルパー ----
// 各タスク編集パネルは、id接頭辞（prefix）が異なるだけで日時フィールド・頻度チップ等の構造が同一のため、
// prefixを引数に取る共通関数へ集約する。

/** "YYYY/MM/DD[ HH:mm]" または日付なしの "HH:mm" のみの文字列を { date, time } に分解する。 */
function splitDateAndTime(str) {
    const value = str || '';
    const withDate = value.match(/^(\d{4}\/\d{1,2}\/\d{1,2})(?:\s+(\d{1,2}:\d{2}))?$/);
    if (withDate) return { date: withDate[1], time: withDate[2] || '' };
    const timeOnly = value.match(/^(\d{1,2}:\d{2})$/);
    if (timeOnly) return { date: '', time: timeOnly[1] };
    return { date: '', time: '' };
}

/** row の開始予定・終了予定・完了日を、prefix-start-date/hour/minute 等のフォーム欄に分解して反映する。 */
function writeTaskDateTimeFieldsToForm(prefix, row) {
    const start = splitDateAndTime(row['開始予定']);
    const end   = splitDateAndTime(row['終了予定']);
    const [startHour, startMinute] = (start.time || '').split(':');
    const [endHour,   endMinute]   = (end.time   || '').split(':');
    document.getElementById(`${prefix}-start-date`).value   = start.date ? start.date.replace(/\//g, '-') : '';
    document.getElementById(`${prefix}-start-hour`).value   = startHour   || '';
    document.getElementById(`${prefix}-start-minute`).value = startMinute || '';
    document.getElementById(`${prefix}-end-date`).value     = end.date ? end.date.replace(/\//g, '-') : '';
    document.getElementById(`${prefix}-end-hour`).value     = endHour     || '';
    document.getElementById(`${prefix}-end-minute`).value   = endMinute   || '';
    document.getElementById(`${prefix}-complete-date`).value = (row['完了日'] || '').replace(/\//g, '-');
}

/** 日付・時刻を組み合わせて保存用文字列にする。日付が無くても時刻だけは失わずに残す（繰返し親タスクなど日付を持たない行向け）。 */
function combineDateAndTime(dateVal, timeVal) {
    const datePart = dateVal ? dateVal.replace(/-/g, '/') : '';
    if (datePart && timeVal) return `${datePart} ${timeVal}`;
    return datePart || timeVal;
}

/** prefix-start-date/hour/minute 等のフォーム欄から開始予定・終了予定・完了日を読み取り、保存用文字列にまとめて返す。 */
function readTaskDateTimeFieldsFromForm(prefix) {
    const startDate = document.getElementById(`${prefix}-start-date`).value;
    const startTime = readCalendarTime(`${prefix}-start-hour`, `${prefix}-start-minute`);
    const endDate    = document.getElementById(`${prefix}-end-date`).value;
    const endTime    = readCalendarTime(`${prefix}-end-hour`, `${prefix}-end-minute`);
    return {
        開始予定: combineDateAndTime(startDate, startTime),
        終了予定: combineDateAndTime(endDate, endTime),
        完了日:   document.getElementById(`${prefix}-complete-date`).value.replace(/-/g, '/'),
    };
}

/**
 * 実績時間を分単位で返す。「実績時間」列に手入力値（h）があればそれを分に換算し、
 * 無ければタイマーの累計（区間ごとの補正込み）から直接分単位で算出する
 * （computeActualHoursの0.1h＝6分刻みの丸めを経由すると短時間の実績が0分に潰れてしまうため、分表示専用に独立して計算する）。
 */
function computeActualMinutes(row) {
    const manual = parseFloat(row['実績時間'] || '');
    if (!isNaN(manual) && manual > 0) return Math.round(manual * 60);
    const ms = computeTimerTotalMs(row);
    return ms > 0 ? Math.round(ms / 60000) : 0;
}

/**
 * row の見積時間・実績時間（実績は編集不可）をフォームへ反映する。
 * unit が 'minutes' の場合、実績時間は分単位で表示する（タスク整理・繰り返し編集用）。省略時は時間単位（プロジェクト編集用）。
 */
function writeTaskEstimateActualToForm(prefix, row, unit = 'hours') {
    const estimateEl = document.getElementById(`${prefix}-estimate`);
    if (estimateEl) estimateEl.value = row['見積時間'] ?? '';
    const actualEl = document.getElementById(`${prefix}-actual`);
    if (actualEl) actualEl.value = String(unit === 'minutes' ? computeActualMinutes(row) : computeActualHours(row));
}

/** prefix-freq-month/day/weekday の頻度チップを freqState に基づいて描画する（選択変更時は自身を再描画）。各項目に全て選択／全て解除ボタンを併設する。 */
function renderFreqChipsFor(prefix, freqState) {
    const monthOptions   = RECURRING_FREQ_OPTIONS['月'];
    const dayOptions     = RECURRING_FREQ_OPTIONS['日'];
    const weekdayOptions = RECURRING_FREQ_OPTIONS['曜日'];

    const rerender = () => renderFreqChipsFor(prefix, freqState);

    function buildFreqControl(containerId, options, selectedSet) {
        const el = document.getElementById(containerId);
        if (!el) return;

        const selectAllBtn = document.createElement('button');
        selectAllBtn.type = 'button';
        selectAllBtn.className = 'calendar-filter-bulk-btn';
        selectAllBtn.textContent = '全て選択';
        selectAllBtn.addEventListener('click', () => { options.forEach(v => selectedSet.add(v)); rerender(); });

        const deselectAllBtn = document.createElement('button');
        deselectAllBtn.type = 'button';
        deselectAllBtn.className = 'calendar-filter-bulk-btn';
        deselectAllBtn.textContent = '全て解除';
        deselectAllBtn.addEventListener('click', () => { selectedSet.clear(); rerender(); });

        const chips = createCalendarMultiFilter(options, selectedSet, v => v, rerender);
        el.replaceChildren(selectAllBtn, deselectAllBtn, chips);
    }

    buildFreqControl(`${prefix}-freq-month`,   monthOptions,   freqState.month);
    buildFreqControl(`${prefix}-freq-day`,     dayOptions,     freqState.day);
    buildFreqControl(`${prefix}-freq-weekday`, weekdayOptions, freqState.weekday);
}

/** row の繰返し頻度（システム列の「繰返し頻度」の月／日／曜日）を freqState（{month,day,weekday}のSet集合）へ読み込む。 */
function loadFreqStateFromRow(freqState, row) {
    freqState.month.clear();   getRecurringFrequencyList(row, '月').forEach(v => freqState.month.add(v));
    freqState.day.clear();     getRecurringFrequencyList(row, '日').forEach(v => freqState.day.add(v));
    freqState.weekday.clear(); getRecurringFrequencyList(row, '曜日').forEach(v => freqState.weekday.add(v));
}


// ===== 日付ずらしヘルパー =====

/** "YYYY/MM/DD HH:mm" のような日時文字列の日付部分だけを days 日分ずらして返す（時刻部分は保持）。パース不可なら元の文字列のまま返す。 */
function shiftSlashDateTimeString(str, days) {
    const [datePart, timePart] = (str || '').split(' ');
    const d = parseSlashDateOnly(datePart);
    if (!d) return str;
    d.setDate(d.getDate() + days);
    const shifted = formatSlashDateOnly(d);
    return timePart ? `${shifted} ${timePart}` : shifted;
}

// ===== 勤務カレンダーのデータ（画面はjs/views/workCalendar.js） =====

/** 指定年の勤務カレンダーエントリをメインデータから返す。存在しなければ undefined。 */
function findWorkCalendarEntry(year) {
    return currentMainData.find(r =>
        getRowKind(r) === KIND_WORK_CALENDAR && r['タイトル'] === `${year}休日`
    );
}

/** 指定年の内容テキストを返す（エントリ未作成時は空文字）。 */
function getWorkCalendarContent(year) {
    return findWorkCalendarEntry(year)?.['内容'] ?? '';
}

/** 指定年のエントリの内容テキストを更新し LocalStorage へキャッシュする。エントリが無ければ新規作成する。 */
function saveWorkCalendarContent(year, contentText) {
    const ts    = formatJpDatetime(new Date());
    let   entry = findWorkCalendarEntry(year);
    if (!entry) {
        entry = Object.fromEntries(MAIN_DATA_COLUMNS.map(c => [c, '']));
        entry['ID']        = nextMainId(currentMainData);
        entry['システム']   = { '種別': KIND_WORK_CALENDAR };
        entry['タイトル']   = `${year}休日`;
        entry['作成日時']   = ts;
        currentMainData.push(entry);
    }
    entry['内容']     = contentText;
    entry['更新日時'] = ts;
    persistLocalCache();
}

const workCalendarView = createWorkCalendarView({
    getWorkCalendarContent,
    saveWorkCalendarContent,
    onSaved: () => { if (taskorg2View === 'calendar') renderTaskorg2CalendarGrid(); },
});
function renderWorkCalendar() { workCalendarView.render(); }

// ===========================================================================
// タスク管理タブ（親ID方式）
// プロジェクトという特別な区分は無く、他行から親IDとして参照されている行が
// 実質的にプロジェクト（親）として扱われる。
// ===========================================================================

// ===== 選択肢・親（プロジェクト）の階層プルダウン =====

/** prefix-status／priority／category の select 選択肢を再構築する（新方式にはプロジェクトselectが無いため対象外）。 */
function populateTaskEditSelects2(prefix) {
    const statuses = [...new Set(
        currentMasterData.map(r => r['(M)ステータス']).filter(Boolean)
    )];
    rebuildSelectById(`${prefix}-status`,   statuses);
    rebuildSelectById(`${prefix}-priority`, [...new Set(currentMasterData.map(r => r['(M)優先度']).filter(Boolean))]);
    rebuildSelectById(`${prefix}-category`, [...new Set(currentMasterData.map(r => r['(M)カテゴリ']).filter(Boolean))]);
}

/**
 * 親（プロジェクト）階層プルダウン用に、excludeId自身とその子孫を除いた「親になれる（通常のタスク）」行一覧を返す（新タスク整理の編集フォームで使用）。
 * 繰返しテンプレート（繰返し親タスク）も候補に含める。手動で選んでも実行タスク生成時と同じ親子関係になるだけで支障は無いため。
 */
function getParentEligibleRows(excludeId) {
    let excludedIds = new Set();
    if (excludeId) {
        excludedIds.add(String(excludeId));
        let frontier = [String(excludeId)];
        while (frontier.length > 0) {
            const next = currentMainData
                .filter(r => frontier.includes(String(r['親ID'] || '')))
                .map(r => String(r['ID']))
                .filter(id => !excludedIds.has(id));
            next.forEach(id => excludedIds.add(id));
            frontier = next;
        }
    }
    return filterMainDataByCategory(currentMainData, currentCategory)
        .filter(r => !excludedIds.has(String(r['ID'])))
        .filter(r => isNormalTaskRow(r));
}

const NEW_PJ_MARK = '__new_pj__'; // 親プルダウンの「＋ 新規PJを追加」選択肢の特殊値

/**
 * 親（プロジェクト）階層プルダウンで「＋ 新規PJを追加」を選んだ際、その場で新規プロジェクト（タスク）を作成しIDを返す。
 * ステータス=進行中、優先度・開始予定・終了予定・完了日は空欄とする（優先度は高・低だけを付ける運用。2026-10-30）。タイトル未入力（キャンセル含む）ならnullを返す。
 * @param {string} parentId - 新規プロジェクトの親ID（空文字ならルート＝最上位プロジェクトとして作成）
 */
function createNewProjectViaPrompt(parentId) {
    const title = (prompt('新しいプロジェクト（PJ）のタイトルを入力してください') || '').trim();
    if (!title) return null;

    const ts = formatJpDatetime(new Date());

    const entry = Object.fromEntries(MAIN_DATA_COLUMNS.map(col => [col, '']));
    entry['ID']        = nextMainId(currentMainData);
    entry['タイトル']   = title;
    entry['ステータス'] = '進行中';
    entry['カテゴリ']   = currentCategory === 'すべて' ? '' : currentCategory;
    entry['親ID']       = parentId || '';
    entry['作成日時']   = ts;
    entry['更新日時']   = ts;

    currentMainData.push(entry);
    persistLocalCache();

    return entry['ID'];
}

/**
 * 「新タスク整理」編集フォームの親（プロジェクト）階層プルダウン（PJ(1層)〜必要な階層数だけ）を描画する。
 * 階層1は既存の最上位プロジェクトのみ、階層2以降は直前に選択した行の子（通常のタスク）を選択肢とする。
 * どの階層にも「＋ 新規PJを追加」を用意し、選ぶとその階層でその場に新規プロジェクトを作成して選択状態にする。
 * 何かが選択されている限り次の階層のプルダウンを（既存の子が無くても）表示し、任意の深さまで追加できるようにする。
 * 選択のたびに dayedit2ParentPath を再構築し、最終選択値を dayedit2-parent-id（hidden）へ反映する。
 */
function renderDayedit2ParentDropdowns() {
    const container = document.getElementById('dayedit2-parent-dropdowns');
    if (!container) return;
    container.innerHTML = '';

    const eligibleRows = getParentEligibleRows(selectedTaskorg2Id);
    const newPjExtraOption = [{ value: NEW_PJ_MARK, label: '＋ 新規PJを追加' }];

    let level = 0;
    let parentId = ''; // 空文字ならこのレベルはルート階層（親ID空欄）の選択肢を出す
    for (;;) {
        let options = level === 0
            ? eligibleRows.filter(r => !r['親ID'] && (isParentRowFast(r['ID']) || String(r['ID']) === dayedit2ParentPath[0]))
            : getChildrenM(eligibleRows, parentId);

        const currentValue = dayedit2ParentPath[level] || '';

        // 繰返しテンプレートは通常の親候補（eligibleRows）から除外されているため、実行タスクが
        // テンプレートを親IDに持つ場合はそのままだとこの階層の選択肢に出てこない。新規に他タスクの
        // 親として選べるようにするためではなく、既存の関係を正しく表示するために、現在の選択値が
        // テンプレートの時だけこの階層の選択肢に補って表示する。
        if (currentValue && !options.some(r => String(r['ID']) === currentValue)) {
            const currentRow = currentMainData.find(r => String(r['ID']) === currentValue);
            if (currentRow && String(currentRow['親ID'] || '') === parentId) {
                options = [...options, currentRow];
            }
        }
        const levelForClosure = level;
        const parentIdForClosure = parentId;
        appendProject2DropdownRow(container, `PJ(${level + 1}層)`, decorateProjectDropdownOptions(options), currentValue, value => {
            if (value === NEW_PJ_MARK) {
                const newId = createNewProjectViaPrompt(parentIdForClosure);
                if (newId) dayedit2ParentPath = [...dayedit2ParentPath.slice(0, levelForClosure), newId];
                renderDayedit2ParentDropdowns();
                return;
            }
            dayedit2ParentPath = value ? buildProject2PathFromId(value) : dayedit2ParentPath.slice(0, levelForClosure);
            renderDayedit2ParentDropdowns();
        }, newPjExtraOption);

        if (!currentValue) break; // このレベルで何も選ばれていなければ、これ以上下の階層は出さない
        parentId = currentValue;
        level++;
    }

    const hiddenEl = document.getElementById('dayedit2-parent-id');
    if (hiddenEl) hiddenEl.value = dayedit2ParentPath[dayedit2ParentPath.length - 1] || '';
}

/** 指定行の親IDに newParentId を設定しようとした際に循環参照になる場合、確認アラートを出して false を返す。 */
function checkParentCycleOrAlert(childId, newParentId) {
    if (!newParentId) return true;
    const parentRow = currentMainData.find(r => String(r['ID']) === String(newParentId));
    // 繰返しテンプレート自身は通常の親候補選択UIには出さないが（getParentEligibleRows）、
    // 実行タスク生成（recurring.js の buildChild）が正規に割り当てる親IDのため、保存時の検証では許可する。
    if (!parentRow || (!isNormalTaskRow(parentRow) && !isRecurringParentRow(parentRow))) {
        alert('親（プロジェクト）に設定できるのはタスクのみです。');
        return false;
    }
    if (wouldCreateCycleM(currentMainData, childId, newParentId)) {
        alert('この親を設定すると循環参照になるため、保存できません。');
        return false;
    }
    return true;
}

// ===== タスク管理タブのフィルタ判定・母集団 =====

/** 選択中カテゴリのメインデータのうち、実際にプロジェクト（子を持つ最上位の親行）に属するものを対象に、最上位の親行一覧を返す。 */
function getTaskorg2ProjectRootRows() {
    return getProjectRootRows(filterMainDataByCategory(currentMainData, currentCategory));
}

/** rootId を最上位の親に持つ通常のタスクの件数（activeOnly指定時は完了・中断を除く）を、選択中カテゴリで絞り込んで返す。 */
function countTaskorg2ProjectTasks(rootId, activeOnly) {
    const pool = filterMainDataByCategory(currentMainData, currentCategory).filter(r => isNormalTaskRow(r));
    return countRowsByProjectRoot(pool, rootId, activeOnly);
}

/** ステータス／プロジェクト（親ID・ドリルダウン）／繰返し親子タスク表示ON/OFFのtaskorg2フィルタ条件をrowが満たすか判定する（1日タスク除外は含まない）。 */
function matchesTaskorg2CommonFilters(r) {
    if (!matchesFilterValue(taskorg2Filters.status, r['ステータス'])) return false;
    if (!matchesProjectRootFilter(r, taskorg2Filters.project)) return false;
    if (!matchesProjectDrilldownFilter(r, taskorg2ProjectDrilldownPath)) return false;

    if (isRecurringParentRow(r) && !taskorg2Filters.showRecurringParent) return false;
    if (isRecurringChildRow(currentMainData, r) && !taskorg2Filters.showRecurringChild) return false;
    // 繰返しテンプレートは専用のshowRecurringParentで制御するため、showProjectの対象からは除く
    if (!taskorg2Filters.showProject && !isRecurringParentRow(r) && isParentRowFast(r['ID'])) return false;
    return true;
}

/** 選択中カテゴリ・ステータスフィルタ＋その他フィルタ（プロジェクト・繰返し親子タスクの表示ON/OFF）で絞り込んだメインデータ一覧を返す（日付絞り込みは含まない）。カレンダーの日別集計に使う。 */
function getTaskorg2BaseFilteredList() {
    return filterMainDataByCategory(currentMainData, currentCategory).filter(r => {
        // 1日タスク・報告・勤務カレンダーなど種別のある行は、通常の一覧・カレンダーには出さない（2026-12-14。それまで1日タスクだけを外しており、
        // カテゴリ「すべて」のとき報告日の行（開始予定あり）がカレンダーの●・対応中の一覧に混ざっていた）
        if (!isNormalTaskRow(r)) return false;
        return matchesTaskorg2CommonFilters(r);
    });
}

/**
 * 選択中カテゴリ・ステータス／プロジェクト（最上位の親ID）フィルタ＋その他フィルタで絞り込んだ、通常のタスクの行一覧を返す（日付を問わず全件、旧タスク整理と同一仕様）。
 * 通常のタスク（isNormalTaskRow）のみを対象とするため、1日タスク（DAYPLAN）の器行は含まれない。
 * ソート順: ステータス（完了・連絡待ち・中断・進行中・未着手・空欄の順）→ 完了日 昇順 → 開始予定 昇順 → 終了予定 昇順。
 */
function matchesTaskorg2ListFilters(r) {
    if (!matchesFilterValue(taskorg2Filters.status, r['ステータス'])) return false;
    if (!matchesProjectRootFilter(r, taskorg2Filters.project)) return false;
    if (!matchesProjectDrilldownFilter(r, taskorg2ProjectDrilldownPath)) return false;

    if (isRecurringParentRow(r) && !taskorg2Filters.showRecurringParent) return false;
    if (isRecurringChildRow(currentMainData, r) && !taskorg2Filters.showRecurringChild) return false;

    if (taskorg2ProjectDrilldownPath.length > 0) {
        // PJ(n層)を選択中は、選択階層を親IDとする直接の子タスクのみ表示する（孫以降は非表示）
        const targetId = taskorg2ProjectDrilldownPath[taskorg2ProjectDrilldownPath.length - 1];
        if (String(r['親ID'] || '') !== targetId) return false;
    }
    // showProjectがOFFならプロジェクト行（さらに子を持つ親行）を除外し、最下層タスクのみ表示（ドリルダウン選択中も同様に適用）
    if (!taskorg2Filters.showProject && !isRecurringParentRow(r) && isParentRowFast(r['ID'])) return false;
    return true;
}

/** 選択中カテゴリ・ステータス／プロジェクト（最上位の親ID）フィルタ＋その他フィルタで絞り込んだ、通常のタスクの行一覧を返す（日付を問わず全件、旧タスク整理と同一仕様）。
 * PJ(n層)ドリルダウン選択中は、選択階層の直接の子タスクのみに絞り込む（孫は非表示）。
 */
function getTaskorg2FilteredList() {
    const tasks = filterMainDataByCategory(currentMainData, currentCategory)
        .filter(r => isNormalTaskRow(r) && matchesTaskorg2ListFilters(r));

    tasks.sort((a, b) => {
        const rankDiff = calendarTaskListStatusRank(a['ステータス']) - calendarTaskListStatusRank(b['ステータス']);
        if (rankDiff !== 0) return rankDiff;

        let cmp = compareDateAscEmptyLast(a['完了日'], b['完了日']);
        if (cmp !== 0) return cmp;

        cmp = compareDateAscEmptyLast(a['開始予定'], b['開始予定']);
        if (cmp !== 0) return cmp;

        return compareDateAscEmptyLast(a['終了予定'], b['終了予定']);
    });

    return tasks;
}

// ===== 月間カレンダー・月送り・ビュー切り替え =====

/**
 * dateJP の対応中タスク一覧・タイムラインに出すtaskorg2の行一覧を、プロジェクト／ステータスフィルタ適用済みで返す。
 * 過ぎた日：その日に●印が出るタスク（終了予定を過ぎて残っているタスクは終了予定の日に出るので、そこで見直せる）。
 * 今日以降：その日に●印が出るタスクに、dateJP が開始予定〜終了予定に入る完了・中断以外のタスクを足す（2026-11-09、v71）。
 * 今日は足す側が●の側に必ず含まれるので、結果は●だけの判定と同じ。カレンダーの●（groupTaskorg2TasksByMarkDate）は変えない。
 */
function getTaskorg2TasksForDate(dateJP) {
    const todayJP = jpDateOnly(formatJpDatetime(new Date()));
    const isFutureOrToday = dateJP >= todayJP;
    return getTaskorg2BaseFilteredList().filter(r =>
        getCalendarMarkDate(r, todayJP) === dateJP
        || (isFutureOrToday && !isTaskDoneForCalendar(r) && isDateInTaskPeriod(r, dateJP)));
}

/**
 * dateJP→該当taskorg2行一覧 のMapを1回のフィルタ走査だけで作る。
 * 月カレンダーは日セルごとにgetTaskorg2TasksForDateを呼ぶと、フィルタ済み一覧をセル数（最大31回）分
 * 再計算してしまい重いため、月グリッド描画側ではこちらを使って1回の走査結果を使い回す。
 */
function groupTaskorg2TasksByMarkDate() {
    const todayJP = jpDateOnly(formatJpDatetime(new Date()));
    const map = new Map();
    getTaskorg2BaseFilteredList().forEach(r => {
        const dateJP = getCalendarMarkDate(r, todayJP);
        if (!dateJP) return;
        if (!map.has(dateJP)) map.set(dateJP, []);
        map.get(dateJP).push(r);
    });
    return map;
}

/** 現在の taskorg2CalendarYear／taskorg2CalendarMonth に基づいて新タスク整理の月間カレンダーを描画する。日クリックでその日の一覧絞り込みを切り替える。 */
function renderTaskorg2CalendarGrid() {
    const label = document.getElementById('calendar2-month-label');
    if (label) label.textContent = `${taskorg2CalendarYear}年${taskorg2CalendarMonth + 1}月`;

    const grid = document.getElementById('calendar2-grid');
    if (!grid) return;
    grid.innerHTML = '';

    ['日', '月', '火', '水', '木', '金', '土'].forEach(d => {
        const head = document.createElement('div');
        head.className = 'calendar-day-head';
        head.textContent = d;
        grid.appendChild(head);
    });

    const todayJP        = jpDateOnly(formatJpDatetime(new Date()));
    const startWeekday   = new Date(taskorg2CalendarYear, taskorg2CalendarMonth, 1).getDay();
    const daysInMonth    = new Date(taskorg2CalendarYear, taskorg2CalendarMonth + 1, 0).getDate();
    const pad            = n => String(n).padStart(2, '0');

    for (let i = 0; i < startWeekday; i++) {
        const cell = document.createElement('div');
        cell.className = 'calendar-day calendar-day--empty';
        grid.appendChild(cell);
    }

    const workExceptions = parseExceptions(getWorkCalendarContent(taskorg2CalendarYear));
    const tasksByDate = groupTaskorg2TasksByMarkDate(); // 日セルごとの再フィルタを避けるため、1回の走査結果を使い回す

    for (let d = 1; d <= daysInMonth; d++) {
        const dateJP = `${taskorg2CalendarYear}/${pad(taskorg2CalendarMonth + 1)}/${pad(d)}`;
        const cell = document.createElement('div');
        cell.className = 'calendar-day';
        if (dateJP === todayJP)              cell.classList.add('calendar-day--today');
        if (dateJP === selectedTaskorg2Date) cell.classList.add('calendar-day--selected');

        const workType = workExceptions.get(dateJP)?.type
            ?? getDefaultType(new Date(taskorg2CalendarYear, taskorg2CalendarMonth, d));
        if (workType !== '出勤日') cell.classList.add(`calendar-day--work-${workType}`);

        const num = document.createElement('div');
        num.className = 'calendar-day-num';
        num.textContent = String(d);
        cell.appendChild(num);

        const dayTasks = tasksByDate.get(dateJP) || [];
        if (dayTasks.length > 0) {
            const hasRemaining = dayTasks.some(r => !isTaskDoneForCalendar(r));
            const badge = document.createElement('span');
            badge.className = `calendar-day-badge ${hasRemaining ? 'calendar-day-badge--red' : 'calendar-day-badge--green'}`;
            badge.textContent = '●';
            badge.title = `${dayTasks.length} 件の予定`;
            cell.appendChild(badge);
        }

        cell.addEventListener('click', () => {
            if (!confirmDiscardDayedit2Input(null)) return; // タスクの選択が外れる（編集フォームが空になる）ため
            selectedTaskorg2Date = dateJP;
            selectedTaskorg2Id   = null;
            taskorg2QuickNewMode = false;
            renderTaskorg2DateChange();
        });
        grid.appendChild(cell);
    }
}

/** taskorg2CalendarYear／Month に依存する、現在表示中のビューだけを再描画する（カレンダー／ガント）。 */
function refreshTaskorg2MonthDependentView() {
    if (taskorg2View === 'calendar') renderTaskorg2CalendarGrid();
    else if (taskorg2View === 'gantt') renderTaskorg2GanttChart();
}
function goToPrevMonthTaskorg2() {
    taskorg2CalendarMonth--;
    if (taskorg2CalendarMonth < 0) { taskorg2CalendarMonth = 11; taskorg2CalendarYear--; }
    refreshTaskorg2MonthDependentView();
}
function goToNextMonthTaskorg2() {
    taskorg2CalendarMonth++;
    if (taskorg2CalendarMonth > 11) { taskorg2CalendarMonth = 0; taskorg2CalendarYear++; }
    refreshTaskorg2MonthDependentView();
}
document.getElementById('calendar2-prev-btn')?.addEventListener('click', goToPrevMonthTaskorg2);
document.getElementById('calendar2-next-btn')?.addEventListener('click', goToNextMonthTaskorg2);
document.getElementById('calendar2-gantt-prev-btn')?.addEventListener('click', goToPrevMonthTaskorg2);
document.getElementById('calendar2-gantt-next-btn')?.addEventListener('click', goToNextMonthTaskorg2);

/** 新タスク整理の「カレンダー」「ガントチャート」「勤務歴」「プロジェクト」「報告」「MM」表示切り替えボタンの状態・表示パネルを反映する。 */
function renderTaskorg2ViewToggle() {
    document.getElementById('taskorg2-tab-calendar')?.classList.toggle('taskorg-view-btn--active', taskorg2View === 'calendar');
    document.getElementById('taskorg2-tab-week')?.classList.toggle('taskorg-view-btn--active', taskorg2View === 'week');
    document.getElementById('taskorg2-tab-gantt')?.classList.toggle('taskorg-view-btn--active', taskorg2View === 'gantt');
    document.getElementById('taskorg2-tab-workcal')?.classList.toggle('taskorg-view-btn--active', taskorg2View === 'workcal');
    document.getElementById('taskorg2-tab-project')?.classList.toggle('taskorg-view-btn--active', taskorg2View === 'project');
    document.getElementById('taskorg2-tab-report')?.classList.toggle('taskorg-view-btn--active', taskorg2View === 'report');
    document.getElementById('taskorg2-tab-mindmap')?.classList.toggle('taskorg-view-btn--active', taskorg2View === 'mindmap');
    const calEl       = document.getElementById('taskorg2-view-calendar');
    const ganttEl     = document.getElementById('taskorg2-view-gantt');
    const workcalEl   = document.getElementById('taskorg2-view-workcal');
    const projectEl   = document.getElementById('taskorg2-view-project');
    const reportEl    = document.getElementById('taskorg2-view-report');
    if (calEl)       calEl.style.display       = taskorg2View === 'calendar'  ? '' : 'none';
    const weekEl = document.getElementById('taskorg2-view-week');
    if (weekEl)      weekEl.style.display      = taskorg2View === 'week'      ? '' : 'none';
    if (ganttEl)     ganttEl.style.display     = taskorg2View === 'gantt'     ? '' : 'none';
    if (workcalEl)   workcalEl.style.display   = taskorg2View === 'workcal'   ? '' : 'none';
    if (projectEl)   projectEl.style.display   = taskorg2View === 'project'   ? '' : 'none';
    if (reportEl)    reportEl.style.display    = taskorg2View === 'report'    ? '' : 'none';
    const mindMapEl = document.getElementById('taskorg2-view-mindmap');
    if (mindMapEl)   mindMapEl.style.display   = taskorg2View === 'mindmap'   ? '' : 'none';
}

document.getElementById('taskorg2-tab-calendar')?.addEventListener('click', () => { taskorg2View = 'calendar'; renderCalendar2(); });
document.getElementById('taskorg2-tab-week')?.addEventListener('click', () => { taskorg2View = 'week'; renderCalendar2(); }); // 週ビューは日別タイムラインの描画の後に描く（renderWeekPlanIfVisible）
document.getElementById('taskorg2-tab-gantt')?.addEventListener('click', () => { taskorg2View = 'gantt'; renderCalendar2(); });
document.getElementById('taskorg2-tab-workcal')?.addEventListener('click', () => { taskorg2View = 'workcal'; renderCalendar2(); });
document.getElementById('taskorg2-tab-project')?.addEventListener('click', () => { taskorg2View = 'project'; renderCalendar2(); });
document.getElementById('taskorg2-tab-report')?.addEventListener('click', () => { taskorg2View = 'report'; renderCalendar2(); });
document.getElementById('taskorg2-tab-mindmap')?.addEventListener('click', () => { taskorg2View = 'mindmap'; renderCalendar2(); });

// ===== ガントチャート（画面はjs/views/gantt.js） =====

/** カテゴリ・taskorg2Filters（ステータス／その他フィルタ）で絞り込んだタスク一覧を返す。1日タスクは除外し、日付未設定の行も除外する。 */
function getTaskorg2GanttTasks() {
    return getTaskorg2BaseFilteredList().filter(r => isNormalTaskRow(r) && (r['開始予定'] || r['終了予定']));
}

const ganttView = createGanttView({
    getTasks: getTaskorg2GanttTasks,
    getMonth: () => ({ year: taskorg2CalendarYear, month: taskorg2CalendarMonth }),
    getSelectedDate: () => selectedTaskorg2Date,
    onSelectDate: date => { selectedTaskorg2Date = date; renderTaskorg2DateChange(); },
    getWorkCalendarContent,
    isChipSelected: isTaskorg2ChipSelected,
    selectTask: selectTaskorg2TaskFromView,
    jpDateOnly,
});
function renderTaskorg2GanttChart() { ganttView.render(); }
function renderTaskorg2GanttUnitToggle() { ganttView.renderUnitToggle(); }

// ===== プロジェクトツリー（画面はjs/views/projectTree.js） =====

/**
 * 「プロジェクト」ツリービューの対象母集団を返す。カレンダー・ガントチャートと同じ taskorg2Filters
 * （ステータス／プロジェクト／PJ(n層)ドリルダウン／繰返し親子タスク表示ON/OFF）を適用したうえで、
 * 通常のタスク（isNormalTaskRow）に絞り込む（1日タスクは常に除外）。
 * ただし「その他フィルタ」の“プロジェクト”表示チェック（showProject）だけは適用しない。
 * プロジェクトタブはツリー構造そのものを見せる画面のため、他画面向けの「親（プロジェクト）行を隠す」
 * トグルがOFF（既定）だと階層の頂点が軒並み消えて何も表示されなくなってしまうため。
 */
function getTaskorg2ProjectTreePool() {
    // カテゴリはその行と祖先を残す（分類の入れ物の下も辿れるように。2026-12-08、brain #-404）
    return filterMainDataByCategoryWithAncestors(currentMainData, currentCategory).filter(r => {
        if (isDayPlanRow(r)) return false;
        if (!isNormalTaskRow(r)) return false;
        if (!matchesFilterValue(taskorg2Filters.status, r['ステータス'])) return false;
        if (!matchesProjectRootFilter(r, taskorg2Filters.project)) return false;
        if (!matchesProjectDrilldownFilter(r, taskorg2ProjectDrilldownPath)) return false;
        if (isRecurringParentRow(r) && !taskorg2Filters.showRecurringParent) return false;
        if (isRecurringChildRow(currentMainData, r) && !taskorg2Filters.showRecurringChild) return false;
        return true;
    });
}

/**
 * ビュー（プロジェクトツリーなど）の行・チップのクリックで、タスクを単独選択して編集フォームに読み込む。
 * 編集フォームに適用していない入力があり、確認で取りやめた場合は何もしない（元のタスクに留まる）。
 */
function selectTaskorg2TaskFromView(id) {
    if (!confirmDiscardDayedit2Input(id)) return;
    clearAllTaskorg2BulkSelections(); // チップの選択とチェックボックスの複数選択は同時に使わない（チップを選んだらチェックは外す）
    selectedTaskorg2Id = id;
    taskorg2QuickNewMode = false;
    renderTaskorg2TaskChange();
}

// ===== MM（マインドマップ。画面はjs/views/mindMap.js、2026-11-24、brain #-37） =====

const mindMapView = createMindMapView({
    getMainData: () => currentMainData,
    buildPathFromId: id => buildProject2PathFromId(id),
    selectTask: id => selectTaskorg2TaskFromView(id),
    getCategory: () => currentCategory,
});

const projectTreeView = createProjectTreeView({
    getPool: getTaskorg2ProjectTreePool,
    getMainData: () => currentMainData,
    getSelectedIds: () => selectedTaskorg2ProjectTreeIds, // 宣言がこれより後ろにあるため、取得関数で渡す
    pruneSelection: pruneTaskorg2Selection,
    onCheckboxChange: onTaskorg2BulkCheckboxChange,
    isChipSelected: isTaskorg2ChipSelected,
    appendChipLabel,
    selectTask: selectTaskorg2TaskFromView,
});
function renderTaskorg2ProjectTree() { projectTreeView.render(); }

// ===== 報告（画面はjs/views/report.js） =====

const reportView = createReportView({
    getMainData: () => currentMainData,
    setMainData,
    persistLocalCache,
    jpDateOnly,
    isoToJP,
});
function renderReportTab() { reportView.render(); }

// ===== チップの共通部品 =====

/** バッジ（チップ）の左端に付ける優先度ドット（高=赤／低=緑）を1件分組み立てる。それ以外の値・未設定ならnull。 */
function createPriorityDot(row) {
    const cls = getPriorityDotClass(row['優先度']);
    if (!cls) return null;
    const dot = document.createElement('span');
    dot.className = `calendar-priority-dot ${cls}`;
    dot.setAttribute('aria-hidden', 'true');
    return dot;
}

/** チップのバッジ本体に、優先度ドット（あれば）＋タイトルのテキストノードを組み立てて追加する。 */
function appendChipLabel(chip, row, text) {
    const dot = createPriorityDot(row);
    if (dot) chip.appendChild(dot);
    chip.appendChild(document.createTextNode(text));
}

// ===== 日別タイムライン＋1日タスク（画面はjs/views/dayPlan.js） =====

const dayPlanView = createDayPlanView({
    getMainData: () => currentMainData,
    setMainData,
    getCategory: () => currentCategory,
    getSelectedDate: () => selectedTaskorg2Date,
    getTasksForDate: getTaskorg2TasksForDate,
    persistLocalCache: persistLocalCache,
    isChipSelected: isTaskorg2ChipSelected,
    selectTask: selectTaskorg2TaskFromView,
    confirmSelectTask: confirmDiscardDayedit2Input,
    renderCalendar2: renderCalendar2,
    renderUnsetSection: renderTaskorg2UnsetSection,
    selectDate: selectTaskorg2Date,
    afterTimelineRender: renderWeekPlanIfVisible,
});
function getTaskorg2SegmentsForDate(dateJP) { return dayPlanView.getSegmentsForDate(dateJP); }
function renderTaskorg2Timeline() { dayPlanView.renderTimeline(); }
function addTaskorg2ToDayPlan(row) { dayPlanView.addToDayPlan(row); }

/** 日を選ぶ（週ビュー・週ビューのブロックから）。カレンダーの表示月も選んだ日の月に合わせる。 */
function selectTaskorg2Date(dateJP) {
    selectedTaskorg2Date = dateJP;
    const [y, m] = dateJP.split('/').map(Number);
    taskorg2CalendarYear  = y;
    taskorg2CalendarMonth = m - 1;
    renderTaskorg2DateChange();
}

// ===== 週ビュー（画面はjs/views/weekPlan.js） =====

const weekPlanView = createWeekPlanView({
    getMainData: () => currentMainData,
    getSelectedDate: () => selectedTaskorg2Date,
    selectDate: selectTaskorg2Date,
    getTasksForDate: getTaskorg2TasksForDate,
    renderDayLanes: (lanesEl, dateJP, options) => dayPlanView.renderDayLanes(lanesEl, dateJP, options),
    renderGroupedChips: renderTaskorg2GroupedChips,
    getWorkType: dateJP => {
        const [y, m, d] = dateJP.split('/').map(Number);
        return parseExceptions(getWorkCalendarContent(y)).get(dateJP)?.type ?? getDefaultType(new Date(y, m - 1, d));
    },
    getTodayJP: () => jpDateOnly(formatJpDatetime(new Date())),
});
/** 週ビューが表示中なら描く。1日タスクを変える操作は日別タイムラインの描画を通るので、その最後（afterTimelineRender）から呼ぶ。 */
function renderWeekPlanIfVisible() {
    if (taskorg2View === 'week') weekPlanView.render();
}
// スマホ幅（3日）とPC幅（7日）の境目をまたいだら描き直す
window.matchMedia('(max-width: 640px)').addEventListener?.('change', renderWeekPlanIfVisible);


// ===== チップ一覧の描画（共通） =====

/**
 * チップ（ボタン）一覧を描画する。selectionSetを渡すと、各チップの左側にチェックボックスを配置し、
 * 複数選択→編集エリアの「適用」「削除」での一括編集対象にできるようにする（getTaskorg2BulkSelectedIds参照）。
 * チェックを入れたタスクは、その場で編集エリアのアクティブ対象にもする。
 */
function renderTaskorg2ChipList(container, chipEntries, emptyText, options = {}) {
    const { showAddButton = true, selectionSet = null } = options;
    if (!container) return;
    container.innerHTML = '';
    if (chipEntries.length === 0) {
        const p = document.createElement('p');
        p.className = 'calendar-empty-text';
        p.textContent = emptyText;
        container.appendChild(p);
        return;
    }
    chipEntries.forEach(({ row, label }) => {
        const rowId = String(row['ID']);

        const line = document.createElement('span');
        line.className = 'calendar-unscheduled-chip-line';

        if (selectionSet) {
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'calendar-unscheduled-chip-checkbox';
            checkbox.checked = selectionSet.has(rowId);
            checkbox.addEventListener('click', (e) => e.stopPropagation());
            checkbox.addEventListener('change', () => {
                onTaskorg2BulkCheckboxChange(selectionSet, rowId, checkbox.checked);
            });
            line.appendChild(checkbox);
        }

        const wrap = document.createElement('span');
        wrap.className = 'calendar-unscheduled-chip-wrap';

        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `calendar-unscheduled-chip ${showAddButton ? '' : 'calendar-unscheduled-chip--solo'} ${getCalendarStatusClass(row['ステータス'])}`;
        if (isTaskorg2ChipSelected(rowId)) chip.classList.add('calendar-unscheduled-chip--active-outline');
        chip.title = label;
        appendChipLabel(chip, row, label);
        chip.addEventListener('click', () => selectTaskorg2TaskFromView(rowId));
        wrap.appendChild(chip);

        if (showAddButton) {
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'calendar-unscheduled-chip-add';
            addBtn.title = '1日タスクに追加';
            addBtn.textContent = '+';
            addBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                addTaskorg2ToDayPlan(row);
            });
            wrap.appendChild(addBtn);
        }

        line.appendChild(wrap);
        container.appendChild(line);
    });
}

/** 未設定タスクの一覧を、ステータス順でグループ化して描画する（旧タスク整理と同一仕様）。 */
function renderTaskorg2GroupedChips(container, chipEntries, emptyText, options = {}) {
    const { showAddButton = false, selectionSet = null } = options;
    if (!container) return;
    container.innerHTML = '';
    if (chipEntries.length === 0) {
        const p = document.createElement('p');
        p.className = 'calendar-empty-text';
        p.textContent = emptyText;
        container.appendChild(p);
        return;
    }

    const groups = new Map();
    chipEntries.forEach(entry => {
        const status = entry.row['ステータス'] || '（未設定）';
        if (!groups.has(status)) groups.set(status, []);
        groups.get(status).push(entry);
    });
    const sortedStatuses = [...groups.keys()].sort((a, b) => taskOrganizeStatusRank(a) - taskOrganizeStatusRank(b));

    sortedStatuses.forEach(status => {
        const groupEntries = groups.get(status)
            .sort((a, b) => compareDateAscEmptyLast(a.row['終了予定'], b.row['終了予定']));

        const header = document.createElement('p');
        header.className = 'calendar-section-label calendar-section-label--accent calendar-section-label--nested';
        header.textContent = `${status}（${groupEntries.length}）`;
        container.appendChild(header);

        const listEl = document.createElement('div');
        listEl.className = 'calendar-unscheduled-list calendar-unscheduled-list--grid2';
        container.appendChild(listEl);

        renderTaskorg2ChipList(listEl, groupEntries, '', { showAddButton, selectionSet });
    });
}

// ===== 対応中／対応待ち／属性未設定タスク一覧（画面はjs/views/taskLists.js） =====

const taskListsView = createTaskListsView({
    getMainData: () => currentMainData,
    getCategory: () => currentCategory,
    getSelectedDate: () => selectedTaskorg2Date,
    getInProgressIds: () => selectedTaskorg2InProgressIds,
    getWaitingIds: () => selectedTaskorg2WaitingIds,
    getUnsetIds: () => selectedTaskorg2UnsetIds,
    getBaseFilteredList: getTaskorg2BaseFilteredList,
    matchesCommonFilters: matchesTaskorg2CommonFilters,
    getSegmentsForDate: getTaskorg2SegmentsForDate,
    pruneSelection: pruneTaskorg2Selection,
    renderChipList: renderTaskorg2ChipList,
    renderGroupedChips: renderTaskorg2GroupedChips,
    setExpanderCount: setExpanderCount,
    setExpanderCountPair: setExpanderCountPair,
    jpDateOnly: jpDateOnly,
    parseSlashDateOnly: parseSlashDateOnly,
});
function renderTaskorg2UnsetSection() { taskListsView.render(); }


// ===== フィルタの描画（画面はjs/views/filters.js） =====

const filtersView = createFiltersView({
    getMainData: () => currentMainData,
    getFilters: () => taskorg2Filters,
    getKnownOptions: () => taskorg2FilterKnownOptions,
    getDrilldownPath: () => taskorg2ProjectDrilldownPath,
    setDrilldownPath: path => { taskorg2ProjectDrilldownPath = path; },
    getRootProjectRows: getTaskorg2ProjectRootRows,
    renderCalendar2: renderCalendar2,
    createMultiFilter: createCalendarMultiFilter,
    seedFilterOptionSet: seedFilterOptionSet,
    getFilteredTaskStatuses: getFilteredTaskStatuses,
    sortByTotalCountDesc: sortByTotalCountDesc,
    countActiveTasksByField: countActiveTasksByField,
    countTasksByField: countTasksByField,
    countProjectTasks: countTaskorg2ProjectTasks,
    sortProjectOptions: sortProject2OptionsByDescendantCountDesc,
    decorateProjectOptions: decorateProjectDropdownOptions,
    appendDropdownRow: appendProject2DropdownRow,
});
function renderTaskorg2Filters() { filtersView.render(); }


// ===== タスク一覧・PJ一括編集（画面はjs/views/taskTable.js） =====

const taskTableView = createTaskTableView({
    getMainData: () => currentMainData,
    getListIds: () => selectedTaskorg2ListIds,
    getNewPjMark: () => NEW_PJ_MARK,
    getFilteredList: getTaskorg2FilteredList,
    getBulkSelectedIds: getTaskorg2BulkSelectedIds,
    clearSelections: clearAllTaskorg2BulkSelections,
    pruneSelection: pruneTaskorg2Selection,
    onCheckboxChange: onTaskorg2BulkCheckboxChange,
    isChipSelected: isTaskorg2ChipSelected,
    selectTask: selectTaskorg2TaskFromView,
    getParentEligibleRows: getParentEligibleRows,
    isParentRowFast: isParentRowFast,
    buildProjectPathFromId: buildProject2PathFromId,
    sortProjectOptions: sortProject2OptionsByDescendantCountDesc,
    decorateProjectOptions: decorateProjectDropdownOptions,
    appendDropdownRow: appendProject2DropdownRow,
    createNewProjectViaPrompt: createNewProjectViaPrompt,
    checkParentCycleOrAlert: checkParentCycleOrAlert,
    renderParentDropdowns: renderDayedit2ParentDropdowns,
    persistLocalCache: persistLocalCache,
    renderCalendar2: renderCalendar2,
});
function renderTaskorg2List() { taskTableView.render(); }
function renderTaskorg2BulkPjDropdowns() { taskTableView.renderBulkPjDropdowns(); }


// ===== 繰返しタスク（画面はjs/views/recurringList.js） =====

/**
 * タスク整理「繰返しタスク」Expander用: カテゴリ・ステータス・プロジェクト（親ID・ドリルダウン）の
 * taskorg2フィルタを適用した繰返し親タスク（テンプレート）一覧を返す。旧繰返しエリア専用のフィルタ
 * （recurringFilters）の代わりに、タスク整理共通のフィルタで絞り込めるようにする。
 * ただし「繰返し親タスク／繰返し子タスクの表示ON/OFF」はカレンダー・一覧側の表示制御用のため、
 * この繰返し管理エリア自体には適用しない（OFFでも常に一覧できるようにする）。
 */
function getTaskorg2RecurringParentRows() {
    return getFilteredMainData().filter(r =>
        isRecurringParentRow(r) &&
        matchesFilterValue(taskorg2Filters.status, r['ステータス']) &&
        matchesProjectRootFilter(r, taskorg2Filters.project) &&
        matchesProjectDrilldownFilter(r, taskorg2ProjectDrilldownPath)
    );
}

const recurringListView = createRecurringListView({
    getMainData: () => currentMainData,
    getChildIds: () => selectedTaskorg2RecurringChildIds,
    getParentRows: getTaskorg2RecurringParentRows,
    getFilteredMainData: getFilteredMainData,
    clearSelections: clearAllTaskorg2BulkSelections,
    selectTask: selectTaskorg2TaskFromView,
    confirmSelectTask: confirmDiscardDayedit2Input,
    isChipSelected: isTaskorg2ChipSelected,
    onCheckboxChange: onTaskorg2BulkCheckboxChange,
    appendChipLabel: appendChipLabel,
    setExpanderCount: setExpanderCount,
    persistLocalCache: persistLocalCache,
});
function renderTaskorg2RecurringList() { recurringListView.render(); }
function updateTaskorg2RecurringCount() { recurringListView.updateCount(); }


// ===== 編集フォーム：繰返しの頻度・実行タスクテンプレート =====

/**
 * 「繰り返しタスクの親として管理する」チェックボックスの状態に応じて、頻度（月/日/曜日）チップと
 * 子タスクテンプレート欄の表示・非表示を切り替える（新タスク整理版）。
 */
function updateDayedit2FreqVisibility() {
    const section = document.getElementById('dayedit2-freq-section');
    const checkbox = document.getElementById('dayedit2-recurring-parent');
    const isParent = !!(checkbox && checkbox.checked);
    if (section) section.style.display = isParent ? '' : 'none';

    const templateSectionEl = document.getElementById('dayedit2-template-section');
    if (templateSectionEl) templateSectionEl.style.display = isParent ? '' : 'none';
}

/** 新タスク整理・編集パネルの頻度（月/日/曜日）チップを描画する。 */
function renderDayedit2FreqChips() {
    renderFreqChipsFor('dayedit2', dayedit2Freq);
}

/**
 * 新タスク整理・編集パネルの実行タスクテンプレート一覧を、1行1テンプレートの表形式で描画する
 * （dayedit2Templatesを直接編集するDOM行を生成）。列は「開始予定」「終了予定」「タイトル」「内容（省略可）」。
 * 開始予定・終了予定は基準日からのオフセット日数（±の整数）で、テンプレートごとに個別に指定できる。
 */
function renderDayedit2Templates() {
    const list = document.getElementById('dayedit2-template-list');
    if (!list) return;

    const table = document.createElement('table');
    table.className = 'data-table recur-template-table';

    const thead = document.createElement('thead');
    const hRow  = document.createElement('tr');
    ['開始予定', '終了予定', 'タイトル', '内容（省略可）', ''].forEach(text => {
        const th = document.createElement('th');
        th.textContent = text;
        hRow.appendChild(th);
    });
    thead.appendChild(hRow);

    const tbody = document.createElement('tbody');
    if (dayedit2Templates.length === 0) {
        const emptyRow = document.createElement('tr');
        const emptyTd = document.createElement('td');
        emptyTd.className = 'empty-cell';
        emptyTd.colSpan = 5;
        emptyTd.textContent = 'テンプレートがありません';
        emptyRow.appendChild(emptyTd);
        tbody.appendChild(emptyRow);
    }
    dayedit2Templates.forEach((template, index) => {
        const row = document.createElement('tr');
        row.dataset.templateIndex = String(index);
        row.className = 'recur-template-row' + (index === selectedDayedit2TemplateIndex ? ' recur-template-row--selected' : '');
        // 行クリックで個別編集モードに切り替える。ハイライト更新のみで表全体は再描画しないため、
        // 行内のinput（オフセット・タイトル・内容）をクリックしてもフォーカスが失われない。
        row.addEventListener('click', (e) => {
            if (e.target.closest('.recur-template-remove-btn')) return;
            selectDayedit2Template(index);
        });

        const startTd = document.createElement('td');
        const startInput = document.createElement('input');
        startInput.type  = 'number';
        startInput.step  = '1';
        startInput.title = '基準日からの相対日数（例: -7で1週間前、0で当日）';
        startInput.value = template.startOffsetDays;
        startInput.addEventListener('input', () => {
            template.startOffsetDays = parseInt(startInput.value, 10) || 0;
        });
        startTd.appendChild(startInput);
        row.appendChild(startTd);

        const endTd = document.createElement('td');
        const endInput = document.createElement('input');
        endInput.type  = 'number';
        endInput.step  = '1';
        endInput.title = '基準日からの相対日数（例: -7で1週間前、0で当日）';
        endInput.value = template.endOffsetDays;
        endInput.addEventListener('input', () => {
            template.endOffsetDays = parseInt(endInput.value, 10) || 0;
        });
        endTd.appendChild(endInput);
        row.appendChild(endTd);

        const suffixTd = document.createElement('td');
        const suffixInput = document.createElement('input');
        suffixInput.type = 'text';
        suffixInput.placeholder = '例: 資料作成';
        suffixInput.value = template.titleSuffix;
        suffixInput.addEventListener('input', () => { template.titleSuffix = suffixInput.value; });
        suffixTd.appendChild(suffixInput);
        row.appendChild(suffixTd);

        const contentTd = document.createElement('td');
        const contentInput = document.createElement('input');
        contentInput.type = 'text';
        contentInput.placeholder = '省略時は親の内容を使用';
        contentInput.value = template.content;
        contentInput.addEventListener('input', () => { template.content = contentInput.value; });
        contentTd.appendChild(contentInput);
        row.appendChild(contentTd);

        const removeTd = document.createElement('td');
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'recur-template-remove-btn';
        removeBtn.textContent = '削除';
        removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            dayedit2Templates.splice(index, 1);
            if (selectedDayedit2TemplateIndex === index) {
                restoreDayedit2ParentFieldSnapshot();
                selectedDayedit2TemplateIndex = null;
            } else if (selectedDayedit2TemplateIndex !== null && selectedDayedit2TemplateIndex > index) {
                selectedDayedit2TemplateIndex -= 1;
            }
            renderDayedit2Templates();
            updateDayedit2TemplateModeBanner();
        });
        removeTd.appendChild(removeBtn);
        row.appendChild(removeTd);

        tbody.appendChild(row);
    });
    table.appendChild(tbody);

    list.replaceChildren(table);
}

document.getElementById('dayedit2-template-add-btn')?.addEventListener('click', () => {
    dayedit2Templates.push({ startOffsetDays: 0, endOffsetDays: 0, titleSuffix: '', content: '', status: '', priority: '', category: '', estimate: '' });
    renderDayedit2Templates();
});

/**
 * カテゴリ〜見積時間欄（共通フォーム）に、選択中テンプレートの個別設定値を読み込む。
 * 未設定の項目は空欄のまま表示する（生成時に親タスクの値を使うため）。
 */
function loadDayedit2TemplateFieldsIntoForm(template) {
    document.getElementById('dayedit2-status').value    = template.status   || '';
    document.getElementById('dayedit2-priority').value  = template.priority || '';
    document.getElementById('dayedit2-category').value  = template.category || '';
    document.getElementById('dayedit2-estimate').value  = template.estimate || '';
}

/** テンプレート個別編集モードに入る直前に保存しておいた、親タスク自身のカテゴリ〜見積時間欄の値をフォームへ復元する。 */
function restoreDayedit2ParentFieldSnapshot() {
    if (!dayedit2ParentFieldSnapshot) return;
    document.getElementById('dayedit2-status').value    = dayedit2ParentFieldSnapshot.status;
    document.getElementById('dayedit2-priority').value  = dayedit2ParentFieldSnapshot.priority;
    document.getElementById('dayedit2-category').value  = dayedit2ParentFieldSnapshot.category;
    document.getElementById('dayedit2-estimate').value  = dayedit2ParentFieldSnapshot.estimate;
    dayedit2ParentFieldSnapshot = null;
}

/**
 * テンプレート一覧の行ハイライトだけを更新する（表全体の再描画はしない）。表全体を作り直すと
 * 行内のinput（オフセット・タイトル・内容）がクリックのたびに再生成されフォーカスが失われてしまうため、
 * 選択状態の切り替えではDOMのclassだけを差し替える。
 */
function updateDayedit2TemplateRowHighlight() {
    document.querySelectorAll('#dayedit2-template-list tbody tr').forEach(tr => {
        tr.classList.toggle('recur-template-row--selected', Number(tr.dataset.templateIndex) === selectedDayedit2TemplateIndex);
    });
}

/**
 * 実行タスクテンプレート一覧の行をクリックした時の処理。共通フォーム（カテゴリ〜見積時間欄）を
 * そのテンプレートの個別編集モードに切り替える。初回切り替え時のみ、親タスク自身の値をスナップショットしておき、
 * モード終了時（親タスクの編集に戻る／他の行・他のタスクへ選択が移る／適用・新規登録時）に復元する。
 */
function selectDayedit2Template(index) {
    if (selectedDayedit2TemplateIndex === null) {
        dayedit2ParentFieldSnapshot = {
            status:   document.getElementById('dayedit2-status').value,
            priority: document.getElementById('dayedit2-priority').value,
            category: document.getElementById('dayedit2-category').value,
            estimate: document.getElementById('dayedit2-estimate').value
        };
    }
    selectedDayedit2TemplateIndex = index;
    loadDayedit2TemplateFieldsIntoForm(dayedit2Templates[index]);
    updateDayedit2TemplateRowHighlight();
    updateDayedit2TemplateModeBanner();
}

/** テンプレート個別編集モードを終了し、親タスク自身のカテゴリ〜見積時間欄の値をフォームへ戻す。 */
function exitDayedit2TemplateDetailMode() {
    if (selectedDayedit2TemplateIndex === null) return;
    restoreDayedit2ParentFieldSnapshot();
    selectedDayedit2TemplateIndex = null;
    updateDayedit2TemplateRowHighlight();
    updateDayedit2TemplateModeBanner();
}

/** テンプレート個別編集モード中であることを示すバナーの表示・非表示とラベル文言を更新する。 */
function updateDayedit2TemplateModeBanner() {
    const banner = document.getElementById('dayedit2-template-mode-banner');
    const label  = document.getElementById('dayedit2-template-mode-label');
    if (!banner) return;
    if (selectedDayedit2TemplateIndex === null) {
        banner.style.display = 'none';
        return;
    }
    const template = dayedit2Templates[selectedDayedit2TemplateIndex];
    const name = template?.titleSuffix ? template.titleSuffix : `実行タスク${selectedDayedit2TemplateIndex + 1}`;
    if (label) label.textContent = `「${name}」を個別編集中（カテゴリ〜見積時間欄はこのテンプレートだけの設定。空欄なら親タスクの値を使用）`;
    banner.style.display = '';
}

document.getElementById('dayedit2-template-mode-exit-btn')?.addEventListener('click', exitDayedit2TemplateDetailMode);

// テンプレート個別編集モード中、カテゴリ〜見積時間欄への入力を選択中テンプレートへ直接書き戻す
// （通常モード時は何もしない＝従来通り「適用」ボタン押下時にrowへまとめて反映）。
['status', 'priority', 'category'].forEach(field => {
    document.getElementById(`dayedit2-${field}`)?.addEventListener('change', () => {
        if (selectedDayedit2TemplateIndex === null) return;
        dayedit2Templates[selectedDayedit2TemplateIndex][field] = document.getElementById(`dayedit2-${field}`).value;
    });
});
document.getElementById('dayedit2-estimate')?.addEventListener('input', () => {
    if (selectedDayedit2TemplateIndex === null) return;
    dayedit2Templates[selectedDayedit2TemplateIndex].estimate = document.getElementById('dayedit2-estimate').value;
});

document.getElementById('dayedit2-recurring-parent')?.addEventListener('change', (e) => {
    exitDayedit2TemplateDetailMode(); // 繰返し親のON/OFF切り替え時はテンプレート個別編集モードを解除しておく
    // チェックを入れた直後、テンプレートが1件も無ければ既定の1件（オフセット0）を用意する
    if (e.target.checked && dayedit2Templates.length === 0) {
        dayedit2Templates = parseChildTemplates('');
        renderDayedit2Templates();
    }
    updateDayedit2FreqVisibility();
});

/** ステータスを「完了」「中断」に変更したら、完了日を自動的に本日の日付にする（新タスク整理版）。既に完了日が入力済みなら上書きしない。中断の完了日は中断した日の記録（カレンダーの●もその日に付く）。 */
document.getElementById('dayedit2-status')?.addEventListener('change', (e) => {
    if (selectedDayedit2TemplateIndex !== null) return; // テンプレート個別編集モード中は親タスクの完了日には触れない
    if (e.target.value !== '完了' && e.target.value !== '中断') return;
    const completeEl = document.getElementById('dayedit2-complete-date');
    if (!completeEl || completeEl.value) return;
    const today = new Date();
    const pad = n => String(n).padStart(2, '0');
    completeEl.value = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
});

// ===== 編集フォーム：入力補助・クリア・読み込み =====

/** 開始予定の日付を入力したら、終了予定の日付に同じ日付を自動セットする（新タスク整理版）。手動で修正可能。 */
function autoFillTaskorg2EndDate() {
    const startDateEl = document.getElementById('dayedit2-start-date');
    const endDateEl   = document.getElementById('dayedit2-end-date');
    if (!startDateEl.value) return;
    endDateEl.value = startDateEl.value;
}
document.getElementById('dayedit2-start-date')?.addEventListener('change', autoFillTaskorg2EndDate);

/** 開始予定の時間を入力したら、開始予定の分を0に、終了予定の時間を+1・分を0に自動セットする（新タスク整理版。日付は見ない）。手動で修正可能。 */
function autoFillTaskorg2EndTime() {
    const startHourEl   = document.getElementById('dayedit2-start-hour');
    const startMinuteEl = document.getElementById('dayedit2-start-minute');
    const endHourEl     = document.getElementById('dayedit2-end-hour');
    const endMinuteEl   = document.getElementById('dayedit2-end-minute');
    if (startHourEl.value === '') return;

    startMinuteEl.value = 0;
    endHourEl.value     = (Number(startHourEl.value) + 1) % 24;
    endMinuteEl.value   = 0;
}
document.getElementById('dayedit2-start-hour')?.addEventListener('change', autoFillTaskorg2EndTime);

/** 「開始/終了リセット」ボタン（新タスク整理版）: 開始予定・終了予定の日付・時・分をまとめて空欄に戻す。 */
document.getElementById('dayedit2-reset-start-end-btn')?.addEventListener('click', () => {
    ['start-date', 'start-hour', 'start-minute', 'end-date', 'end-hour', 'end-minute'].forEach(f => {
        const el = document.getElementById(`dayedit2-${f}`);
        if (el) el.value = '';
    });
});

/** 「完了日を開始/終了予定に代入」ボタン（新タスク整理版）: 完了日が入力済みで、開始予定・終了予定の空欄になっている方だけに完了日（時間帯なし）を代入する。 */
document.getElementById('dayedit2-fill-date-from-complete-btn')?.addEventListener('click', () => {
    const completeDate = document.getElementById('dayedit2-complete-date').value;
    if (!completeDate) return;

    const startDateEl = document.getElementById('dayedit2-start-date');
    const endDateEl   = document.getElementById('dayedit2-end-date');
    if (!startDateEl.value) startDateEl.value = completeDate;
    if (!endDateEl.value)   endDateEl.value   = completeDate;
});

/**
 * 「繰り返しタスクの親として管理する」チェックボックスがONなら、target を繰り返しタスクの親として
 * システム列の「繰返し頻度」（月/日/曜日）と「繰返しテンプレート」を設定する。OFFなら両方を消す（新タスク整理版）。
 */
function applyRecurringFieldsFromForm2(target) {
    const isRecurringParent = document.getElementById('dayedit2-recurring-parent')?.checked;
    if (isRecurringParent) {
        // 頻度を1つも選んでいなくても空の配列を持たせる（「繰返し頻度」がある行＝繰返しテンプレートと判定するため）
        setSystemField(target, RECURRING_FREQ_KEY, makeRecurringFrequency({ '月': dayedit2Freq.month, '日': dayedit2Freq.day, '曜日': dayedit2Freq.weekday }));
        setSystemField(target, RECURRING_TEMPLATE_KEY, stringifyChildTemplates(dayedit2Templates)); // 子タスクテンプレートはシステム列に保存する
    } else {
        if (getSystemInfo(target)[RECURRING_FREQ_KEY]) setSystemField(target, RECURRING_FREQ_KEY, '');
        if (getRecurringTemplatesValue(target) !== '') setSystemField(target, RECURRING_TEMPLATE_KEY, '');
    }
}

/**
 * 新規登録モード（未選択）の際、編集フォームを既定値へリセットする。
 * - 開始予定・終了予定の日付: 選択中のカレンダー日付（「クリア」ボタン起動時＝taskorg2QuickNewModeは空欄のまま）
 */
function clearTaskorg2EditForm() {
    ['dayedit2-id', 'dayedit2-title', 'dayedit2-content'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const statusEl = document.getElementById('dayedit2-status');
    if (statusEl) statusEl.value = '未着手';
    const priorityEl = document.getElementById('dayedit2-priority');
    if (priorityEl) priorityEl.value = ''; // 優先度は高・低だけを付け、普通は空欄（2026-10-30）
    const categoryEl = document.getElementById('dayedit2-category');
    if (categoryEl && currentCategory !== 'すべて') categoryEl.value = currentCategory;

    dayedit2Freq.month.clear();
    dayedit2Freq.day.clear();
    dayedit2Freq.weekday.clear();
    const recurringCheckbox = document.getElementById('dayedit2-recurring-parent');
    if (recurringCheckbox) recurringCheckbox.checked = false;
    dayedit2Templates = [];
    selectedDayedit2TemplateIndex = null;
    dayedit2ParentFieldSnapshot = null;
    renderDayedit2Templates();
    updateDayedit2TemplateModeBanner();

    dayedit2ParentPath = [];
    ['start-hour', 'start-minute', 'end-hour', 'end-minute', 'complete-date'].forEach(f => {
        const el = document.getElementById(`dayedit2-${f}`);
        if (el) el.value = '';
    });

    // 「クリア」ボタンから起動した場合は、日付をカレンダー選択日で埋めずに空欄のままにする
    const dateValue = (!taskorg2QuickNewMode && selectedTaskorg2Date) ? selectedTaskorg2Date.replace(/\//g, '-') : '';
    const startDateEl = document.getElementById('dayedit2-start-date');
    if (startDateEl) startDateEl.value = dateValue;
    const endDateEl = document.getElementById('dayedit2-end-date');
    if (endDateEl) endDateEl.value = dateValue;

    document.getElementById('dayedit2-estimate').value = '';
    document.getElementById('dayedit2-actual').value   = '';

    const timerSection = document.getElementById('dayedit2-timer-section');
    if (timerSection) timerSection.style.display = 'none';
}

/** タスク整理・進行中タスクのタイマー表示（累計時間・実績時間）のみを更新する（他の未適用の入力値は保持するため、フォーム全体は再描画しない）。 */
function updateDayedit2TimerDisplay() {
    const row = currentMainData.find(r => String(r['ID']) === selectedTaskorg2Id);
    if (!row) return;
    const elapsedEl = document.getElementById('dayedit2-timer-elapsed');
    if (elapsedEl) elapsedEl.textContent = formatDuration(computeTotalDuration(row['ID']));
    const actualEl = document.getElementById('dayedit2-actual');
    if (actualEl) actualEl.value = String(computeActualMinutes(row));
    const running = isTimerRunning(row);
    const startBtn = document.getElementById('dayedit2-timer-start-btn');
    if (startBtn) startBtn.disabled = running;
    const stopBtn = document.getElementById('dayedit2-timer-stop-btn');
    if (stopBtn) stopBtn.disabled = !running;
}

/**
 * 新タスク整理の編集フォーム（選択中行、または新規登録モード）を描画する。
 * 同じタスク（または新規登録の入力中）のまま描き直すときは、適用していない入力を残す（shouldKeepDayedit2Input）。
 */
/**
 * 編集フォームの下に、行のシステム列をJSONのまま表示する（読むだけ。投稿者・最終更新者などを見るため。2026-11-23、brain #-23）。
 * 空なら欄ごと隠す。
 */
function renderDayedit2SystemView(row) {
    const wrap = document.getElementById('dayedit2-system-section');
    const pre = document.getElementById('dayedit2-system');
    if (!wrap || !pre) return;
    const info = row ? getSystemInfo(row) : {};
    const empty = Object.keys(info).length === 0;
    wrap.style.display = empty ? 'none' : '';
    pre.textContent = empty ? '' : JSON.stringify(info, null, 2);
}

function renderTaskorg2Edit() {
    const selectedRow = currentMainData.find(r => String(r['ID']) === selectedTaskorg2Id);
    const discardInput = dayedit2DiscardInputOnRender;
    dayedit2DiscardInputOnRender = false;
    if (!discardInput && shouldKeepDayedit2Input(selectedRow)) {
        // 入力欄はそのままにして、行やチェックの数で変わる表示だけを最新にする
        if (selectedRow) {
            const segEl = document.getElementById('dayedit2-timer-segments');
            if (segEl) renderTimerSegmentTable(segEl, selectedRow);
            updateDayedit2TimerDisplay();
            setDayedit2BatchSyncVisibility(!isRecurringParentRow(selectedRow) && !!getRecurringBaseDate(selectedRow));
        }
        renderDayedit2SystemView(selectedRow);
        updateDayedit2BulkChangeHighlight();
        return;
    }

    populateTaskEditSelects2('dayedit2');

    // 選択行が変わるたびフォーム全体を作り直すため、テンプレート個別編集モードも一旦解除する
    // （復元は不要。次の行データでカテゴリ〜見積時間欄をこの後すぐ上書きするため）。
    selectedDayedit2TemplateIndex = null;
    dayedit2ParentFieldSnapshot = null;

    const row = selectedRow;
    if (!row) {
        dayedit2FormBaseline = null;
        dayedit2LoadedId = null;
        dayedit2LoadedRowKey = null;
        updateDayedit2BulkChangeHighlight();
        clearTaskorg2EditForm();
        renderDayedit2ParentDropdowns();
        renderDayedit2FreqChips();
        updateDayedit2FreqVisibility();
        setDayedit2BatchSyncVisibility(false);
        renderDayedit2SystemView(null);
        return;
    }

    const isParentRow = isRecurringParentRow(row);

    document.getElementById('dayedit2-id').value       = row['ID'];
    document.getElementById('dayedit2-title').value    = row['タイトル'] || '';
    document.getElementById('dayedit2-content').value  = row['内容'] || '';
    document.getElementById('dayedit2-status').value   = row['ステータス'] || '';
    document.getElementById('dayedit2-priority').value = row['優先度'] || '';
    document.getElementById('dayedit2-category').value = row['カテゴリ'] || '';
    dayedit2ParentPath = buildProject2PathFromId(row['親ID']);
    renderDayedit2ParentDropdowns();
    writeTaskDateTimeFieldsToForm('dayedit2', row);
    writeTaskEstimateActualToForm('dayedit2', row, 'minutes');

    dayedit2Templates = isParentRow ? parseChildTemplates(getRecurringTemplatesValue(row)) : [];
    renderDayedit2Templates();
    updateDayedit2TemplateModeBanner();

    const recurringCheckbox = document.getElementById('dayedit2-recurring-parent');
    if (recurringCheckbox) recurringCheckbox.checked = isParentRow;
    loadFreqStateFromRow(dayedit2Freq, row);
    renderDayedit2FreqChips();
    updateDayedit2FreqVisibility();

    const timerSection = document.getElementById('dayedit2-timer-section');
    if (timerSection) {
        timerSection.style.display = '';
        const segEl = document.getElementById('dayedit2-timer-segments');
        if (segEl) renderTimerSegmentTable(segEl, row);
        updateDayedit2TimerDisplay();
    }

    setDayedit2BatchSyncVisibility(!isParentRow && !!getRecurringBaseDate(row));

    renderDayedit2SystemView(row);
    dayedit2FormBaseline = readDayedit2FormAsRow(row);
    dayedit2LoadedId = String(row['ID']);
    dayedit2LoadedRowKey = dayedit2RowFormKey(row);
    updateDayedit2BulkChangeHighlight();
}

// ===== 再描画の入口（全体・日付変更・タスク選択変更） =====

/** 「新タスク整理」タブ全体（フィルタ・カレンダー・一覧・編集フォーム・子一覧）を再描画する。 */
function renderCalendar2() {
    renderTaskorg2Filters();
    renderTaskorg2ViewToggle();
    // カレンダー／ガントは実際に表示中のビューのみ再描画する（両方は不要）
    if (taskorg2View === 'calendar') renderTaskorg2CalendarGrid();
    renderTaskorg2GanttUnitToggle();
    if (taskorg2View === 'gantt') renderTaskorg2GanttChart();
    if (taskorg2View === 'workcal') renderWorkCalendar();
    if (taskorg2View === 'project') renderTaskorg2ProjectTree();
    if (taskorg2View === 'report') renderReportTab();
    if (taskorg2View === 'mindmap') mindMapView.render();
    renderTaskorg2Timeline();
    renderTaskorg2UnsetSection();
    renderTaskorg2List();
    renderTaskorg2BulkPjDropdowns();
    // 「繰返しタスク」Expanderの中身（親子一覧・チャート）は、パフォーマンスのため開いている時だけ再描画する
    // （閉じている間はスキップ、開いた瞬間はtoggleイベント側で描画）。ただし件数バッジは常に最新化する。
    updateTaskorg2RecurringCount();
    if (document.getElementById('calendar2-recurring-toggle')?.open) renderTaskorg2RecurringList();
    renderTaskorg2Edit();
}

/**
 * カレンダー／ガントの「日付」だけを選び直した時の軽量再描画。フィルタ・タスク一覧は選択日に依存しないため
 * 再描画不要（重いため省略）。ビュー(カレンダー/ガント)・タイムライン・対応中タスク（期間内）のみ更新する。
 */
function renderTaskorg2DateChange() {
    if (taskorg2View === 'calendar') renderTaskorg2CalendarGrid();
    else if (taskorg2View === 'gantt') renderTaskorg2GanttChart(); // 週ビューは日別タイムラインの描画の後に描く
    renderTaskorg2Timeline();
    renderTaskorg2UnsetSection();
    renderTaskorg2List();
    renderTaskorg2Edit();
}

/**
 * タスクを選び直した（一覧行・ガント行・タイムライン・未設定チップのクリック）時の軽量再描画。
 * フィルタ・カレンダー本体・ガント本体は選択タスクに依存しないため再描画不要（重いため省略）。
 * 選択ハイライトを持つタイムライン・一覧・未設定チップと、編集フォームのみ更新する。
 */
function renderTaskorg2TaskChange() {
    // ガントチャート／プロジェクトツリーは選択タスクの行ハイライトを持つため、表示中の場合のみ更新する
    if (taskorg2View === 'gantt') renderTaskorg2GanttChart();
    if (taskorg2View === 'project') renderTaskorg2ProjectTree();
    renderTaskorg2Timeline();
    renderTaskorg2UnsetSection();
    renderTaskorg2List();
    if (document.getElementById('calendar2-recurring-toggle')?.open) renderTaskorg2RecurringList();
    renderTaskorg2Edit();
}

// 繰返しタスク／プロジェクト管理のExpanderを開いた瞬間だけ、その場で再描画する
// （閉じている間はrenderSummary側で再描画をスキップしているため、開いた直後の内容を最新化する目的）
document.getElementById('calendar2-recurring-toggle')?.addEventListener('toggle', (e) => { if (e.target.open) renderTaskorg2RecurringList(); });
document.getElementById('taskorg2-project-admin-table-toggle')?.addEventListener('toggle', (e) => { if (e.target.open) renderProject2AdminTable(); });
['taskorg2-inprogress-toggle', 'taskorg2-waiting-toggle', 'taskorg2-unset-toggle'].forEach(id => {
    document.getElementById(id)?.addEventListener('toggle', (e) => { if (e.target.open) renderTaskorg2UnsetSection(); });
});

document.getElementById('dayedit2-parent-clear-btn')?.addEventListener('click', () => {
    dayedit2ParentPath = [];
    renderDayedit2ParentDropdowns();
});

/** タイマー開始（編集フォーム）: 開始=現在時刻の区間を追加する。 */
document.getElementById('dayedit2-timer-start-btn')?.addEventListener('click', () => {
    const row = currentMainData.find(r => String(r['ID']) === selectedTaskorg2Id);
    if (!row) return;
    const ts = formatJpDatetime(new Date());
    if (!startTimer(row, ts)) return;
    row['更新日時'] = ts;
    afterTimerEdit(row);
});

/** タイマー停止（編集フォーム）: 計測中の区間に終了=現在時刻を入れる。 */
document.getElementById('dayedit2-timer-stop-btn')?.addEventListener('click', () => {
    const row = currentMainData.find(r => String(r['ID']) === selectedTaskorg2Id);
    if (!row) return;
    const ts = formatJpDatetime(new Date());
    if (!stopTimer(row, ts)) return;
    row['更新日時'] = ts;
    afterTimerEdit(row);
});

// ===== 編集フォーム：タイマーの計測区間 =====

/** "yyyy/mm/dd hh:mm:ss" ⇔ datetime-local の値（"yyyy-mm-ddThh:mm:ss"）の変換。 */
function jpDatetimeToLocalInput(s) {
    const m = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(s || '').trim());
    return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}` : '';
}
function localInputToJpDatetime(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(v || ''));
    return m ? `${m[1]}/${m[2]}/${m[3]} ${m[4]}:${m[5]}:${m[6] || '00'}` : '';
}

/**
 * タイマーの区間を編集したあとの共通処理：保存し、（同じタスクを開いていれば）編集フォームの表示を更新する。
 */
function afterTimerEdit(row) {
    persistLocalCache();
    if (String(row['ID']) === String(selectedTaskorg2Id)) {
        const segEl = document.getElementById('dayedit2-timer-segments');
        if (segEl) renderTimerSegmentTable(segEl, row);
        updateDayedit2TimerDisplay();
    }
}

/**
 * タイマーの計測区間の一覧表（開始・終了・時間・補正(分)・削除、合計、＋区間を追加）を container に描画する。
 * 編集フォームのタイマー欄で使う。編集はその場で保存する（編集フォームの「適用」は不要）。
 * 開始が空・読めない、終了が開始より前、計測中（終了が空）の区間が最後以外にある、のいずれかの場合は保存せず元に戻す。
 */
function renderTimerSegmentTable(container, row) {
    const segs = getTimerSegments(row).map(s => ({ ...s }));
    const table = document.createElement('table');
    table.className = 'timer-seg-table';
    const head = document.createElement('tr');
    ['開始', '終了', '時間', '補正(分)', ''].forEach(t => { const th = document.createElement('th'); th.textContent = t; head.appendChild(th); });
    table.appendChild(head);

    const commit = () => {
        for (let i = 0; i < segs.length; i++) {
            const s = segs[i];
            const start = parseJpDatetime(s['開始']);
            if (!start) { alert('開始の日時を入力してください'); renderTimerSegmentTable(container, row); return; }
            if (s['終了']) {
                const end = parseJpDatetime(s['終了']);
                if (!end || end < start) { alert('終了は開始より後の日時にしてください'); renderTimerSegmentTable(container, row); return; }
            } else if (i !== segs.length - 1) {
                alert('計測中（終了が空）にできるのは最後の区間だけです'); renderTimerSegmentTable(container, row); return;
            }
        }
        setTimerSegments(row, segs);
        row['更新日時'] = formatJpDatetime(new Date());
        afterTimerEdit(row);
    };

    const now = Date.now();
    segs.forEach((s, i) => {
        const tr = document.createElement('tr');
        const mkDt = (key) => {
            const td = document.createElement('td');
            const input = document.createElement('input');
            input.type = 'datetime-local';
            input.step = '1';
            input.value = jpDatetimeToLocalInput(s[key]);
            input.addEventListener('change', () => { s[key] = localInputToJpDatetime(input.value); commit(); });
            td.appendChild(input);
            return td;
        };
        tr.appendChild(mkDt('開始'));
        tr.appendChild(mkDt('終了'));
        const durTd = document.createElement('td');
        durTd.className = 'timer-seg-duration' + (s['終了'] ? '' : ' timer-seg-running');
        durTd.textContent = s['終了'] ? formatDuration(computeTimerSegmentMs(s, now)) : '計測中';
        tr.appendChild(durTd);
        const adjTd = document.createElement('td');
        const adj = document.createElement('input');
        adj.type = 'number';
        adj.step = '1';
        adj.className = 'runner-adj-input';
        adj.value = s['補正'] ? String(s['補正']) : '';
        adj.placeholder = '±分';
        adj.addEventListener('change', () => { s['補正'] = parseFloat(adj.value) || 0; commit(); });
        adjTd.appendChild(adj);
        tr.appendChild(adjTd);
        const delTd = document.createElement('td');
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'calendar-filter-bulk-btn';
        del.textContent = '削除';
        del.addEventListener('click', () => {
            if (!confirm('この区間を削除しますか？')) return;
            segs.splice(i, 1);
            commit();
        });
        delTd.appendChild(del);
        tr.appendChild(delTd);
        table.appendChild(tr);
    });

    const total = document.createElement('tr');
    total.className = 'timer-seg-total';
    const tl = document.createElement('td'); tl.colSpan = 2; tl.textContent = segs.length > 0 ? '合計' : '（計測区間はまだありません）';
    const tv = document.createElement('td'); tv.className = 'timer-seg-duration'; tv.textContent = segs.length > 0 ? formatDuration(computeTimerTotalMs(row, now)) : '';
    const tr2 = document.createElement('td'); tr2.colSpan = 2;
    total.append(tl, tv, tr2);
    table.appendChild(total);

    const actions = document.createElement('div');
    actions.className = 'timer-seg-actions';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'calendar-filter-bulk-btn';
    addBtn.textContent = '＋ 区間を追加';
    addBtn.title = 'タイマーを使わなかった作業を後から記録します（開始・終了とも現在時刻で追加されるので、編集してください）';
    addBtn.addEventListener('click', () => {
        const ts = formatJpDatetime(new Date());
        const item = { '開始': ts, '終了': ts, '補正': 0 };
        // 計測中の区間は常に最後に置くため、その手前に追加する
        if (segs.length > 0 && !segs[segs.length - 1]['終了']) segs.splice(segs.length - 1, 0, item);
        else segs.push(item);
        commit();
    });
    actions.appendChild(addBtn);
    container.replaceChildren(table, actions);
}

// ===== 編集フォーム：新規登録（「クリア」ボタン＝新規登録モードへ・「登録」ボタン＝行を追加） =====

document.getElementById('calendar2-quick-new-btn')?.addEventListener('click', () => {
    clearAllTaskorg2BulkSelections(); // チップの選択とチェックボックスの複数選択は同時に使わない（チップを選んだらチェックは外す）
    selectedTaskorg2Id = null;
    taskorg2QuickNewMode = true;
    dayedit2DiscardInputOnRender = true; // フォームを空にするボタンなので、入力中の内容は残さない
    renderCalendar2();
});

/** 「登録」ボタン（旧「新規」）: フォームの現在値で新規行を追加する（常に通常のタスク）。 */
document.getElementById('dayedit2-new-btn')?.addEventListener('click', () => {
    exitDayedit2TemplateDetailMode(); // カテゴリ〜見積時間欄が親タスクの値に戻っている状態で読み取る
    const title = document.getElementById('dayedit2-title').value.trim();
    if (!title) { alert('タイトルを入力してください'); return; }

    const parentId = document.getElementById('dayedit2-parent-id').value || '';

    const ts = formatJpDatetime(new Date());

    const entry = Object.fromEntries(MAIN_DATA_COLUMNS.map(col => [col, '']));
    entry['ID']        = nextMainId(currentMainData);
    entry['タイトル']   = title;
    entry['内容']       = document.getElementById('dayedit2-content').value.trim();
    entry['ステータス'] = document.getElementById('dayedit2-status').value;
    entry['優先度']     = document.getElementById('dayedit2-priority').value;
    entry['見積時間']   = document.getElementById('dayedit2-estimate').value;
    entry['カテゴリ']   = document.getElementById('dayedit2-category').value || (currentCategory === 'すべて' ? '' : currentCategory);
    entry['親ID']       = parentId;
    applyRecurringFieldsFromForm2(entry);
    Object.assign(entry, readTaskDateTimeFieldsFromForm('dayedit2'));
    entry['作成日時']   = ts;
    entry['更新日時']   = ts;

    currentMainData.push(entry);
    persistLocalCache();

    selectedTaskorg2Id = entry['ID'];
    dayedit2DiscardInputOnRender = true;
    renderCalendar2();
});

// ===== 編集フォーム：保存・一括編集 =====

/** dayedit2フォームの入力内容を row へ書き戻す（親IDは呼び出し側で循環参照チェック済みのものを渡すこと）。 */
function writeDayedit2FormFieldsToRow(row, parentId) {
    row['タイトル']   = document.getElementById('dayedit2-title').value.trim();
    row['内容']       = document.getElementById('dayedit2-content').value.trim();
    row['ステータス'] = document.getElementById('dayedit2-status').value;
    row['優先度']     = document.getElementById('dayedit2-priority').value;
    row['見積時間']   = document.getElementById('dayedit2-estimate').value;
    row['カテゴリ']   = document.getElementById('dayedit2-category').value;
    row['親ID']       = parentId;
    applyRecurringFieldsFromForm2(row);
    Object.assign(row, readTaskDateTimeFieldsFromForm('dayedit2'));
    row['更新日時'] = formatJpDatetime(new Date());
}

/** 編集フォームの現在値を、baseRow を土台にした行の形で返す（baseRow 自体は書き換えない）。更新日時は比較対象外のため除く。 */
function readDayedit2FormAsRow(baseRow) {
    const r = { ...baseRow };
    writeDayedit2FormFieldsToRow(r, document.getElementById('dayedit2-parent-id').value || '');
    delete r['更新日時'];
    return r;
}

/** フォームに読み込んだ時点（dayedit2FormBaseline）から変更された項目を返す。基準が無い場合はnull。 */
function getDayedit2ChangedFields() {
    if (!dayedit2FormBaseline) return null;
    const current = readDayedit2FormAsRow(dayedit2FormBaseline);
    // テンプレート個別編集中は、カテゴリ〜見積時間欄にテンプレートの値が入っている。親タスク自身の値（個別編集に入る直前の値）で比べる
    if (dayedit2ParentFieldSnapshot) {
        current['ステータス'] = dayedit2ParentFieldSnapshot.status;
        current['優先度']     = dayedit2ParentFieldSnapshot.priority;
        current['カテゴリ']   = dayedit2ParentFieldSnapshot.category;
        current['見積時間']   = dayedit2ParentFieldSnapshot.estimate;
    }
    // 値は中身（JSON文字列）で比べる（システム列のオブジェクトは書き込みのたびに別オブジェクトになるため）。
    // システム列は、編集フォームで変わりうる項目（DAYEDIT2_SYSTEM_KEYS）ごとに「システム.項目名」として判定する
    const keys = [];
    Object.keys(current).forEach(k => {
        if (k === 'システム') {
            DAYEDIT2_SYSTEM_KEYS.forEach(sk => {
                if (formatCellValue(getSystemInfo(current)[sk] ?? '') !== formatCellValue(getSystemInfo(dayedit2FormBaseline)[sk] ?? '')) keys.push(`システム.${sk}`);
            });
        } else if (formatCellValue(current[k]) !== formatCellValue(dayedit2FormBaseline[k])) keys.push(k);
    });
    return { keys, values: current };
}

// 編集フォームで変わりうるシステム列の項目（一括編集の変更判定・反映の単位）
const DAYEDIT2_SYSTEM_KEYS = [RECURRING_FREQ_KEY, RECURRING_TEMPLATE_KEY];
// 編集フォームの「適用」で書き込む列（システム列は上のDAYEDIT2_SYSTEM_KEYS）
const DAYEDIT2_FORM_COLUMNS = ['タイトル', '内容', 'ステータス', '優先度', '見積時間', 'カテゴリ', '親ID', '開始予定', '終了予定', '完了日'];

// ===== 編集フォーム：適用していない入力の保護 =====

/** 行のうち、編集フォームで扱う項目の値をまとめた文字列を返す（フォームに読み込んだあとで、行がほかの操作で変わったかの判定に使う）。 */
function dayedit2RowFormKey(row) {
    return JSON.stringify([
        ...DAYEDIT2_FORM_COLUMNS.map(k => formatCellValue(row[k])),
        ...DAYEDIT2_SYSTEM_KEYS.map(sk => formatCellValue(getSystemInfo(row)[sk] ?? '')),
    ]);
}

/**
 * 編集フォームに、適用していない変更（タスクを読み込んである場合）や、登録していない入力（新規登録の入力中。タイトルか内容に
 * 何か書いてある場合）があるか。
 */
function hasUnappliedDayedit2Input() {
    if (dayedit2FormBaseline) return getDayedit2ChangedFields().keys.length > 0;
    return ['dayedit2-title', 'dayedit2-content'].some(id => (document.getElementById(id)?.value || '').trim() !== '');
}

/**
 * 編集フォームを描き直すとき、入力欄をそのまま残すか。適用していない入力があり、フォームの対象が変わらず
 * （row＝選択中の行。未選択ならundefined）、読み込んだあとで行がほかの操作で変わっていない場合だけ残す。
 * Why：フィルタ・表示の切り替え・＋ボタン・ほかのチェックの付け外しなどで全体を描き直すたびに、入力中の内容が消えていたため。
 */
function shouldKeepDayedit2Input(row) {
    if (!hasUnappliedDayedit2Input()) return false;
    if (!row) return dayedit2LoadedId === null && !selectedTaskorg2Id;
    return String(row['ID']) === dayedit2LoadedId && dayedit2RowFormKey(row) === dayedit2LoadedRowKey;
}

/**
 * 編集フォームの対象を nextId（選択を外すならnull）へ切り替える前に呼ぶ。適用していない入力があれば、捨ててよいかを確認する。
 * 切り替えてよければtrue（入力が無い・対象が変わらない・確認でOK）、取りやめたらfalse（呼び出し側は何もせず、元のタスクに留まる）。
 * OKのあとは、次の描画で読み込み直すまで、もう一度呼んでも確認を出さない（ビューが先に確認してから selectTask を呼ぶ場合のため）。
 */
function confirmDiscardDayedit2Input(nextId) {
    if (dayedit2DiscardInputOnRender) return true;
    if (String(nextId ?? '') === String(dayedit2LoadedId ?? '')) return true; // 対象が変わらなければ入力は残る
    if (!hasUnappliedDayedit2Input()) return true;
    const message = dayedit2LoadedId !== null
        ? '適用していない変更があります。捨てて移りますか？'
        : '登録していない入力があります。捨てて移りますか？';
    if (!confirm(message)) return false;
    dayedit2DiscardInputOnRender = true;
    return true;
}

/** 一括編集の案内・確認で表示する項目名（システム列の項目は画面上の名前で表示する）。 */
function dayedit2FieldLabel(key) {
    if (key === `システム.${RECURRING_FREQ_KEY}`) return '繰返し（親として管理・頻度）';
    if (key === `システム.${RECURRING_TEMPLATE_KEY}`) return '実行タスクテンプレート';
    return key;
}

// 一括編集で変更した項目を色付けする対象の要素（行の列名 → 編集フォームの要素ID）
const DAYEDIT2_FIELD_ELEMENT_IDS = {
    'タイトル': ['dayedit2-title'],
    '内容': ['dayedit2-content'],
    'システム.繰返し頻度': ['dayedit2-recurring-parent', 'dayedit2-freq-month', 'dayedit2-freq-day', 'dayedit2-freq-weekday'],
    'システム.繰返しテンプレート': ['dayedit2-template-list'],
    'ステータス': ['dayedit2-status'],
    '優先度': ['dayedit2-priority'],
    '見積時間': ['dayedit2-estimate'],
    'カテゴリ': ['dayedit2-category'],
    '親ID': ['dayedit2-parent-dropdowns'],
    '開始予定': ['dayedit2-start-date', 'dayedit2-start-hour', 'dayedit2-start-minute'],
    '終了予定': ['dayedit2-end-date', 'dayedit2-end-hour', 'dayedit2-end-minute'],
    '完了日': ['dayedit2-complete-date'],
};

/**
 * 複数選択中（一括編集モード）のとき、変更した項目の入力欄に色を付け、編集フォーム上部に案内を表示する。
 * 単独編集中・テンプレート個別編集中は色付けしない。
 */
function updateDayedit2BulkChangeHighlight() {
    const bannerEl = document.getElementById('dayedit2-bulk-banner');
    const bulkCount = getTaskorg2BulkSelectedIds().size;
    const active = isDayedit2BulkMode() && !!dayedit2FormBaseline && selectedDayedit2TemplateIndex === null;
    const changedKeys = active ? (getDayedit2ChangedFields()?.keys || []) : [];

    Object.entries(DAYEDIT2_FIELD_ELEMENT_IDS).forEach(([key, ids]) => {
        ids.forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            const target = el.type === 'checkbox' ? el.parentElement : el; // チェックボックスは自身に背景色が付かないためラベル側を色付けする
            target.classList.toggle('dayedit2-bulk-changed', changedKeys.includes(key));
        });
    });

    if (!bannerEl) return;
    bannerEl.style.display = active ? '' : 'none';
    if (active) {
        bannerEl.textContent = `${bulkCount}件を一括編集中：色の付いた項目だけを、選択中の全タスクに反映します（変更していない項目は各タスクの値のまま）。`
            + (changedKeys.length > 0 ? `変更した項目：${changedKeys.map(dayedit2FieldLabel).join('、')}` : 'まだ変更した項目はありません。');
    }
}

// 編集フォームの入力・チェックボックスの選択変更・チップ類のクリックのたびに、色付け表示を最新化する
['input', 'change', 'click'].forEach(type => {
    document.addEventListener(type, () => requestAnimationFrame(updateDayedit2BulkChangeHighlight));
});

/**
 * 「グループに適用」ボタン・ヒントの表示切り替え。同時生成された子タスク（繰返し基準日を持つ）を
 * 編集中のときのみ表示する（旧繰返しエリアと同じ条件）。チェックボックスで複数タスクを選択中の場合は、
 * 対象が曖昧になるためボタンを無効化する（非表示にはしない）。
 */
function setDayedit2BatchSyncVisibility(show) {
    const btnEl  = document.getElementById('dayedit2-batch-sync-btn');
    const hintEl = document.getElementById('dayedit2-batch-sync-hint');
    if (btnEl) {
        btnEl.style.display = show ? '' : 'none';
        btnEl.disabled = isDayedit2BulkMode();
    }
    if (hintEl) hintEl.style.display = show ? '' : 'none';
}

/**
 * 「グループに適用」ボタン: 選択中の子タスクへの変更を適用したうえで、同じ回（親ID＝繰返しテンプレート＋
 * 繰返し基準日が同じ）の他の子タスクへも連動反映する（旧繰返しエリアの同機能を移植）。開始予定・終了予定
 * どちらも「変更前後の日数差分」で扱い、その差分だけグループ全体（編集中タスク自身も含む）の開始予定・
 * 終了予定を平行移動する（＝各タスクの長さ・相対位置を保ったまま全体が動く）。
 * 開始予定と終了予定を両方変更した場合は、開始予定側の差分を優先して使う。
 * チェックボックスで複数タスクを選択中（一括編集モード）の場合は、対象が曖昧になるため何もしない。
 */
function applyDayedit2BatchSync() {
    exitDayedit2TemplateDetailMode(); // カテゴリ〜見積時間欄が親タスクの値に戻っている状態で読み取る
    if (isDayedit2BulkMode()) return; // 複数選択中は動作させない
    if (!selectedTaskorg2Id) return;
    const row = currentMainData.find(r => String(r['ID']) === selectedTaskorg2Id);
    if (!row || isRecurringParentRow(row) || !getRecurringBaseDate(row)) return;

    const parentId = document.getElementById('dayedit2-parent-id').value || '';
    if (!checkParentCycleOrAlert(row['ID'], parentId)) return;

    const oldStartStr  = row['開始予定'];
    const oldEndStr    = row['終了予定'];
    const oldStartDate = parseSlashDateOnly(oldStartStr);
    const oldEndDate   = parseSlashDateOnly(oldEndStr);
    const { 開始予定: newStart, 終了予定: newEnd } = readTaskDateTimeFieldsFromForm('dayedit2');
    const newStartDate = parseSlashDateOnly(newStart);
    const newEndDate   = parseSlashDateOnly(newEnd);

    const deltaStart = (oldStartDate && newStartDate) ? Math.round((newStartDate - oldStartDate) / 86400000) : 0;
    const deltaEnd    = (oldEndDate   && newEndDate)   ? Math.round((newEndDate   - oldEndDate)   / 86400000) : 0;
    const delta = deltaStart !== 0 ? deltaStart : deltaEnd; // 開始予定の差分を優先

    writeDayedit2FormFieldsToRow(row, parentId); // 選択中タスク自身の変更（日付以外も含む）を通常通り適用

    if (delta !== 0) {
        // 編集中タスク自身も、他タスクと同じ delta シフトで開始予定・終了予定を揃え直す
        // （フォームに入力した値そのものではなく、変更前の値からの平行移動として再計算するため、
        //   触っていない側の日付も含めて他タスクと同じだけ動く）
        if (oldStartStr) row['開始予定'] = shiftSlashDateTimeString(oldStartStr, delta);
        if (oldEndStr)   row['終了予定'] = shiftSlashDateTimeString(oldEndStr, delta);

        const siblings = currentMainData.filter(r =>
            r['親ID'] === row['親ID'] &&
            getRecurringBaseDate(r) === getRecurringBaseDate(row) &&
            String(r['ID']) !== selectedTaskorg2Id
        );

        const ts = formatJpDatetime(new Date());
        row['更新日時'] = ts;
        siblings.forEach(sib => {
            if (sib['開始予定']) sib['開始予定'] = shiftSlashDateTimeString(sib['開始予定'], delta);
            if (sib['終了予定']) sib['終了予定'] = shiftSlashDateTimeString(sib['終了予定'], delta);
            sib['更新日時'] = ts;
        });
    }

    persistLocalCache();
    dayedit2DiscardInputOnRender = true;
    renderCalendar2();
}

document.getElementById('dayedit2-batch-sync-btn')?.addEventListener('click', applyDayedit2BatchSync);

// ===== チップの選択状態（単独選択とチェックボックスの複数選択） =====

// 右側（子タスク一覧）でチェックボックスにより複数選択中の子タスクID集合（適用／削除ボタンの一括操作対象）
const selectedTaskorg2RecurringChildIds = new Set();
// 「対応中タスク（期間内）」「対応待ちタスク（期間外）」「属性未設定タスク」「タスク一覧」でチェックボックスにより
// 複数選択中のタスクID集合（エリアごとに独立。適用／削除ボタンの一括操作対象）
const selectedTaskorg2InProgressIds = new Set();
const selectedTaskorg2WaitingIds    = new Set();
const selectedTaskorg2UnsetIds      = new Set();
const selectedTaskorg2ListIds       = new Set();
// 「プロジェクト」ツリービューでチェックボックスにより複数選択中の行ID集合（親・子いずれの階層でも選択可）
const selectedTaskorg2ProjectTreeIds = new Set();

/** 上記6つの複数選択集合すべての和集合を返す（編集エリアの「適用」「削除」ボタンの一括操作対象の判定に使う）。 */
function getTaskorg2BulkSelectedIds() {
    return new Set([
        ...selectedTaskorg2RecurringChildIds,
        ...selectedTaskorg2InProgressIds,
        ...selectedTaskorg2WaitingIds,
        ...selectedTaskorg2UnsetIds,
        ...selectedTaskorg2ListIds,
        ...selectedTaskorg2ProjectTreeIds,
    ]);
}

/**
 * 編集フォームの「適用」「削除」を一括編集として扱うか。チェックが2件以上のときだけ一括編集にする。
 * チェックが1件だけのときは、フォームに表示中のタスクの単独編集として扱う（Why：チェックが1件残ったまま別のタスクを開いて
 * 「適用」すると、表示中のタスクではなくチェックの付いたタスクへ書き込まれてしまっていたため。2026-10-28）。
 */
function isDayedit2BulkMode() {
    return getTaskorg2BulkSelectedIds().size >= 2;
}

/** selectionSet から、validIds に含まれなくなったID（フィルタ変更等で一覧から消えたタスク）を取り除く。 */
function pruneTaskorg2Selection(selectionSet, validIds) {
    [...selectionSet].forEach(id => { if (!validIds.has(id)) selectionSet.delete(id); });
}

/**
 * チップ（行）の単独選択として強調表示するか。チェックボックスで1件でも選んでいる間は、編集フォームに読み込んだタスクが
 * あってもチップの選択としては表示しない（チップの選択とチェックボックスの複数選択は同時に使わない運用。2026-10-28）。
 */
function isTaskorg2ChipSelected(id) {
    return String(id) === String(selectedTaskorg2Id) && getTaskorg2BulkSelectedIds().size === 0;
}

/**
 * チェックボックス（タスク一覧・対応中／対応待ち／属性未設定・繰返し子タスク・プロジェクトツリー）の変更。
 * チェックを入れたタスクを編集フォームに読み込む（一括編集の変更判定の基準にするため。チップの選択表示は消える）。
 * 編集フォームに表示中のタスクのチェックを外したときは、残りのチェックのうち最後のものを読み込む（残りが無ければ選択なし）。
 * フォームに読み込むタスクが変わる場合に、適用していない入力があれば確認し、取りやめたらチェックを元に戻す。
 */
function onTaskorg2BulkCheckboxChange(selectionSet, id, checked) {
    let nextId = selectedTaskorg2Id;
    if (checked) {
        selectionSet.add(id);
        nextId = id;
    } else {
        selectionSet.delete(id);
        if (String(selectedTaskorg2Id) === String(id)) {
            const rest = [...getTaskorg2BulkSelectedIds()];
            nextId = rest.length > 0 ? rest[rest.length - 1] : null;
        }
    }
    if (!confirmDiscardDayedit2Input(nextId)) {
        if (checked) selectionSet.delete(id);
        else selectionSet.add(id);
        renderTaskorg2TaskChange(); // チェックボックスの表示を元に戻す（編集フォームの入力は残る）
        return;
    }
    selectedTaskorg2Id = nextId;
    taskorg2QuickNewMode = false;
    renderTaskorg2TaskChange();
}

/** 6つのチェックボックス複数選択集合（繰返し子・対応中・対応待ち・属性未設定・タスク一覧・プロジェクトツリー）をすべてクリアする。 */
function clearAllTaskorg2BulkSelections() {
    selectedTaskorg2RecurringChildIds.clear();
    selectedTaskorg2InProgressIds.clear();
    selectedTaskorg2WaitingIds.clear();
    selectedTaskorg2UnsetIds.clear();
    selectedTaskorg2ListIds.clear();
    selectedTaskorg2ProjectTreeIds.clear();
}

/**
 * 「適用」ボタン: 通常は選択中行へフォーム内容を書き戻す。親IDは循環参照チェックを通過した場合のみ保存する。
 * いずれかのチェックボックス一覧（繰返し子タスク／対応中／対応待ち／属性未設定／タスク一覧）でタスクを複数選択中の場合は、
 * 選択中の全タスクへ同じフォーム内容をまとめて反映する（一括編集）。
 */
document.getElementById('dayedit2-apply-btn')?.addEventListener('click', () => {
    exitDayedit2TemplateDetailMode(); // カテゴリ〜見積時間欄が親タスクの値に戻っている状態で読み取る
    const parentId = document.getElementById('dayedit2-parent-id').value || '';
    const bulkIds = getTaskorg2BulkSelectedIds();

    if (isDayedit2BulkMode()) {
        // 一括編集：フォームに読み込んだ時点から変更した項目だけを、選択中の全タスクへ反映する
        // （フォーム全項目を書き込むと、表示中の1件のタイトル・内容などで他のタスクまで上書きしてしまうため）
        const changed = getDayedit2ChangedFields();
        if (!changed) { alert('一括編集の基準になるタスクが読み込まれていません。タスクを1件クリックしてから操作してください'); return; }
        if (changed.keys.length === 0) { alert('変更された項目がありません。反映したい項目だけを書き換えてから「適用」を押してください'); return; }
        const rows = [...bulkIds]
            .map(id => currentMainData.find(r => String(r['ID']) === id))
            .filter(Boolean);
        if (!confirm(`選択中の${rows.length}件に、次の項目を反映します。
${changed.keys.map(dayedit2FieldLabel).join('、')}`)) return;
        if (changed.keys.includes('親ID') && rows.some(row => !checkParentCycleOrAlert(row['ID'], parentId))) return;
        const ts = formatJpDatetime(new Date());
        rows.forEach(row => {
            changed.keys.forEach(k => {
                // システム列は丸ごと書き写さず、変更した項目（繰返し頻度・繰返しテンプレート）だけを反映する（種別・投稿者などを他のタスクへ写さないため）。
                // 配列・オブジェクトはタスクごとに複製して、複数のタスクで同じオブジェクトを共有しないようにする
                if (k.startsWith('システム.')) {
                    const sk = k.slice('システム.'.length);
                    const v = getSystemInfo(changed.values)[sk];
                    setSystemField(row, sk, v === undefined || v === '' ? '' : JSON.parse(JSON.stringify(v)));
                } else row[k] = changed.values[k];
            });
            row['更新日時'] = ts;
        });
    } else {
        if (!selectedTaskorg2Id) return;
        const row = currentMainData.find(r => String(r['ID']) === selectedTaskorg2Id);
        if (!row) return;
        if (!checkParentCycleOrAlert(row['ID'], parentId)) return;
        writeDayedit2FormFieldsToRow(row, parentId);
    }

    persistLocalCache();
    dayedit2DiscardInputOnRender = true;
    renderCalendar2();
});

/**
 * 「削除」ボタン: 通常は選択中行を削除する（この行を親IDとして参照していた子行は親ID欄を空欄化し、1日タスクの内容欄の「#ID」は外してラベルだけ残す）。
 * いずれかのチェックボックス一覧でタスクを複数選択中の場合は、選択中の全タスクをまとめて削除する。
 */
document.getElementById('dayedit2-delete-btn')?.addEventListener('click', () => {
    const bulkIds = getTaskorg2BulkSelectedIds();
    if (isDayedit2BulkMode()) {
        const targetIds = [...bulkIds];
        const titles = targetIds.map(id => currentMainData.find(r => String(r['ID']) === id)).filter(Boolean).map(r => `・${r['タイトル'] || '（無題）'}`);
        const shown = titles.slice(0, 10).join('\n') + (titles.length > 10 ? `\n…ほか${titles.length - 10}件` : '');
        if (!confirm(`選択中の${targetIds.length}件のタスクを削除しますか？\n\n${shown}`)) return;

        targetIds.forEach(id => {
            currentMainData.forEach(r => { if (String(r['親ID'] || '') === id) r['親ID'] = ''; });
        });
        detachDayPlanRefs(currentMainData, currentMainData.filter(r => targetIds.includes(String(r['ID']))), formatJpDatetime(new Date()));
        setMainData(currentMainData.filter(r => !targetIds.includes(String(r['ID']))));
        if (targetIds.includes(selectedTaskorg2Id)) selectedTaskorg2Id = null;
        clearAllTaskorg2BulkSelections();
        persistLocalCache();
        dayedit2DiscardInputOnRender = true;
        renderCalendar2();
        return;
    }

    if (!selectedTaskorg2Id) return;
    const targetRow = currentMainData.find(r => String(r['ID']) === selectedTaskorg2Id);
    if (!confirm(`「${targetRow?.['タイトル'] || '（無題）'}」を削除しますか？`)) return;

    currentMainData.forEach(r => { if (String(r['親ID'] || '') === selectedTaskorg2Id) r['親ID'] = ''; });
    detachDayPlanRefs(currentMainData, currentMainData.filter(r => String(r['ID']) === selectedTaskorg2Id), formatJpDatetime(new Date()));
    setMainData(currentMainData.filter(r => String(r['ID']) !== selectedTaskorg2Id));
    persistLocalCache();

    selectedTaskorg2Id = null;
    dayedit2DiscardInputOnRender = true;
    renderCalendar2();
});

// ===========================================================================
// プロジェクト管理（一覧表示・名前変更・統合・削除）
// 特別な「プロジェクト」区分は無く、他行から親IDとして参照されている行を
// 一覧表示・編集する。
// ===========================================================================

/** PJ(n層)階層プルダウンの選択肢を、配下の子孫（子・孫…全階層）の総数が多い順にソートする（フィルタ・PJ一括編集の階層プルダウン共通）。 */
function sortProject2OptionsByDescendantCountDesc(rows) {
    return [...rows].sort((a, b) => collectProject2Descendants(b['ID']).length - collectProject2Descendants(a['ID']).length);
}

/** rootId 配下の全階層の子孫を { row, depth } の配列（深さ優先、親の直後にその子が続く順）で返す。「新規プロジェクトの追加」の付け替え候補一覧に使用する。 */
function collectProject2Descendants(rootId, depth = 1, out = [], visited = new Set()) {
    if (visited.has(String(rootId))) return out; // 循環データ保護
    visited.add(String(rootId));
    getChildrenM(currentMainData, rootId).forEach(child => {
        out.push({ row: child, depth });
        collectProject2Descendants(child['ID'], depth + 1, out, visited);
    });
    return out;
}

/** id からその行自身までの親ID系列を、ルート→id自身の順で返す（循環データ保護つき）。プルダウン選択・行選択のたびに現在の実データを基準に再構築する。 */
function buildProject2PathFromId(id) {
    if (!id) return [];
    const idMap = new Map(currentMainData.map(r => [String(r['ID']), r]));
    const chain = [];
    const visited = new Set();
    let currentId = String(id);
    let current = idMap.get(currentId);
    while (current && !visited.has(currentId)) {
        chain.unshift(currentId);
        visited.add(currentId);
        const pid = current['親ID'] ? String(current['親ID']) : null;
        if (!pid || !idMap.has(pid)) break;
        currentId = pid;
        current = idMap.get(pid);
    }
    return chain;
}

// ---- プロジェクト管理表（画面はjs/views/projectAdmin.js） ----

const projectAdminView = createProjectAdminView({
    getMainData: () => currentMainData,
    setMainData,
    getCategory: () => currentCategory,
    isParentRowFast: isParentRowFast,
    collectDescendants: collectProject2Descendants,
    decorateProjectOptions: decorateProjectDropdownOptions,
    persistLocalCache: persistLocalCache,
});
function renderProject2AdminTable() { projectAdminView.render(); }


/**
 * PJ(n層)プルダウンの選択肢を、子タスクを持つもの（＝プロジェクト）を先頭に、その中では子タスク数が
 * 多い順に並べ替える。プロジェクトのタイトルには表示上「PJ:」を接頭辞として付ける（実データは変更しない）。
 */
function decorateProjectDropdownOptions(options) {
    return options
        .map(r => {
            const descendantCount = collectProject2Descendants(r['ID']).length; // 子だけでなく孫以降も含めた総階層数
            return descendantCount > 0
                ? { ...r, 'タイトル': `【PJ】${r['タイトル'] || ''}`, __childCount: descendantCount }
                : { ...r, __childCount: 0 };
        })
        .sort((a, b) => b.__childCount - a.__childCount);
}

/** 汎用の階層プルダウン1段を container に追加する（ラベル・選択肢・現在値・changeハンドラを指定）。extraOptions（{value, label}の配列）指定時は先頭付近に特殊選択肢を追加する。 */
function appendProject2DropdownRow(container, labelText, options, currentValue, onChange, extraOptions = []) {
    const row = document.createElement('div');
    row.className = 'calendar-edit-row';
    const label = document.createElement('label');
    label.textContent = labelText;
    const select = document.createElement('select');
    const blankOpt = document.createElement('option');
    blankOpt.value = '';
    blankOpt.textContent = '（未選択）';
    select.appendChild(blankOpt);
    extraOptions.forEach(({ value, label: text }) => {
        const extraOpt = document.createElement('option');
        extraOpt.value = value;
        extraOpt.textContent = text;
        select.appendChild(extraOpt);
    });
    options.forEach(r => {
        const opt = document.createElement('option');
        opt.value = String(r['ID']);
        opt.textContent = r['タイトル'] || '';
        select.appendChild(opt);
    });
    select.value = currentValue || '';
    select.addEventListener('change', () => onChange(select.value));
    row.append(label, select);
    container.appendChild(row);
}

// ===== （app.jsの末尾） =====
