// [KZ-SCREEN][KZ-FILTER] 機能の記号（資料はkanzi/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// 2026-09-13：ES modules（import文）はURLごとにブラウザキャッシュされるため、更新後もブラウザが古い
// モジュールを使い続けてしまうことがあった。全importに「?v=N」をクエリ文字列として付け、バージョンを
// 上げるたびに全モジュールが新しいURLとして再取得されるようにする（stockアプリと同じ方式、CLAUDE.md参照）。
// import文のModuleSpecifierは仕様上「文字列リテラルのみ」（変数や式は不可）のため、下記の全import文・
// index.html・js/modules/quiz.js（progress.js・devReview.jsを内部import）の「?v=N」は、値を変数化できず
// 文字列として個別に書く必要がある。JS/CSSを編集した際は、これらすべての「?v=N」を同じ新しい値に
// 一括で書き換えること（例：sed的な一括置換、または該当箇所をgrepしてから1件ずつ更新）。
// 現在のバージョン: 9
import { fetchFile, saveFile } from './modules/github.js?v=14';
import {
    loadToken, saveToken, loadCache, saveCache,
    loadDevReviewEdits, saveDevReviewEdits, clearDevReviewEdits,
    loadKanjiReviewEdits, saveKanjiReviewEdits, clearKanjiReviewEdits,
    loadOkuriganaReviewEdits, saveOkuriganaReviewEdits, clearOkuriganaReviewEdits,
    loadReadingExampleReviewEdits, saveReadingExampleReviewEdits, clearReadingExampleReviewEdits
} from './modules/storage.js?v=14';
import { parseMarkdown, stringifyMarkdown, QUIZ_GENRES, KYU_GENRE_MAP } from './modules/dataModel.js?v=14';
import { buildReadingQuiz, buildWritingQuiz, buildKakusuuQuiz, buildBushuQuiz, buildOkuriganaQuiz, buildTaigigoRuigigoQuiz, buildHomophoneQuiz, buildJukugoTypeQuiz, buildJukugoKouseiQuiz, buildGojiTeiseiQuiz, buildMeaningQuiz, buildFlashcardDeck, checkAnswer } from './modules/quiz.js?v=14';
import { getProgressRow, calcAccuracy, applyAnswer, getWeakKanji, summarizeProgress } from './modules/progress.js?v=14';
import {
    REVIEW_STATUSES, KYU_ORDER, reviewFieldNames, mergeReviewEdits, filterForReview,
    kanjiReviewFieldName, mergeKanjiReviewEdits, filterKanjiForReview,
    flattenOkuriganaEntries, filterOkuriganaForReview, mergeOkuriganaReviewEdits,
    flattenReadingExampleEntries, filterReadingExampleForReview, mergeReadingExampleReviewEdits
} from './modules/devReview.js?v=14';

// 画面右上の「vバッジ」表示。import.meta.urlはこのモジュール自身の完全URL（?v=N込み）を返すため、
// キャッシュバスティングの値を別途手入力・同期する必要がない（?v=N更新時、ここは自動で追従する）。
const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

/** 「キャッシュを消して再読み込み」ボタン：Cache Storage（あれば）を破棄した上で、
 * 現在のURLにキャッシュバスティング用のクエリを付けて再読込する（stockアプリのforce-reload-btnと同じ方式）。 */
document.getElementById('force-reload-btn')?.addEventListener('click', async () => {
    if ('caches' in window) {
        // 同じドメインの他のアプリ（bookの「端末に保存した本」など）のキャッシュを消さないよう、自分の名前で始まるものだけ消す
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => k.startsWith('kanzi-')).map(k => caches.delete(k)));
    }
    const url = new URL(location.href);
    url.searchParams.set('_r', Date.now().toString());
    location.href = url.toString();
});

// data/kanjiMaster.json（漢字の読み・意味）、data/jukugo.json（熟語。複数の漢字にまたがるため別ファイル）は
// ユーザーごとに変わらない固定参照データなので、コードリポジトリに同梱し、通常のfetchで読み込む（GitHub API・PATは不要）。
// GitHubデータリポジトリには学習進捗（progressData）のみを保存する。
// 例外：開発タブ（後述）は開発者専用機能として、熟語マスタ自体をコードリポジトリへGitHub API経由で書き戻す。
//
// **2026-09-14、RELEASE_BUILD=true時だけ10級・9級（240字・430語）のみの軽量版を読むようにした**
// （Why：strokeOrder.jsonと同じ理由。配布ビルドは`RELEASE_KYU_LIST`＝10級・9級しか使わないのに、
// 起動のたびに全12級分（kanjiMaster.json約3.4MB＋jukugo.json約5.8MB＝計約9.2MB）を無条件で
// 読み込み・パースしていた）。開発時（RELEASE_BUILD=false）は対象級プルダウンで全級へ切り替え可能
// なため、従来どおり全件を読む。軽量版は本体から一部を除いた分割（strokeOrderと同方式）ではなく、
// **全件データはそのまま残し、10級・9級分だけを抽出した別ファイルとして追加**している（開発時は
// 単一の配列をそのまま`state.kanjiData`/`state.jukugoData`として使い回すため、本体側を削ると
// 開発タブでの全級レビュー・8級以上のクイズ確認ができなくなってしまう）。
// 熟語の軽量版は「使用漢字IDが全て10級・9級の漢字IDに含まれる」語を抽出したもの（getScopedJukugoList／
// buildReadingQuiz等の実行時フィルタ〈使用漢字が全て対象級以下〉と同じ判定基準のため、軽量版でも
// 実際に出題されうる語の集合は全件版を読んだ場合と一致する）。
const KANJI_MASTER_PATH       = 'data/kanjiMaster.json';
const KANJI_MASTER_SMALL_PATH = 'data/kanjiMaster_10_9kyu.json';
const JUKUGO_MASTER_PATH       = 'data/jukugo.json';
const JUKUGO_MASTER_SMALL_PATH = 'data/jukugo_10_9kyu.json';
// 筆順データ（HanziWriter形式、KanjiVG由来）。全ユーザーの初回読込を重くしないため、
// 開発タブの筆順レビュー・クイズの「筆順・画数」を開いた時だけ遅延読み込みする（ensureStrokeDataLoaded参照）。
// **2026-09-13、10級・9級（初回トライアルリリースの対象範囲そのもの。RELEASE_KYU_LIST参照）だけを
// 別ファイルに分割した**（Why：全体約15MBのうち10級・9級は240字のみで約0.4MBに収まるが、それ以外の
// 級を含む全体を毎回読み込むと、10級・9級しか使わないユーザー（トライアルリリース版はまさにこれ）まで
// 15MB分の読み込みを強いられていた）。クイズ（対象級が10級・9級のときのみ）は軽量版だけを読めば足り、
// 開発タブの筆順レビューは級をまたいで閲覧するため両方読む（getRequiredStrokeFiles参照）。
const STROKE_ORDER_SMALL_PATH = 'data/strokeOrder_10_9kyu.json'; // 10級・9級のみ（240字、約0.4MB）
const STROKE_ORDER_PATH = 'data/strokeOrder.json'; // 8級〜1級（10級・9級を除いた残り、約15MB）

const OWNER = 'palmelo2nd';
const REPO  = 'app_data';
const PATH  = 'kanzi/data.md';

// 初回トライアルリリース（10級・9級のみ、GitHub PAT同期なし）向けの配布スコープ切り替え。
// true にすると、対象級プルダウンが10級・9級のみになり「開発」タブが選択肢から消え、設定タブの
// GitHub PAT同期UIも非表示になる（myself/TODO.md〈別リポジトリ、kanziセクション〉「位置づけ」参照）。
// 開発時（データレビュー・上位級の作業）はfalseに戻して使う。
const RELEASE_BUILD = false;
const RELEASE_KYU_LIST = ['10級', '9級'];

// 開発タブ（jukugo.jsonの例文・対象級レビュー）が書き戻す先＝コードリポジトリ本体。
// 進捗（app_data）とは別のリポジトリ・パスなので定数を分けて持つ（値はここだけで管理し、モジュール側にはハードコードしない）。
const CODE_OWNER = 'palmelo2nd';
const CODE_REPO  = 'app';
const JUKUGO_REMOTE_PATH = 'kanzi/data/jukugo.json';
const KANJI_MASTER_REMOTE_PATH = 'kanzi/data/kanjiMaster.json';

const state = {
    // 2026-09-13追加：TOPページ（リリース／開発／設定）とその配下の画面構成。
    // 'top'＝TOPページ、'app'＝従来どおりの全機能（対象級プルダウン＋その他タブ＋開発タブ）、
    // 'release'＝配布を想定した最小UI（タイトル→勉強モード→対象級→ジャンル→クイズ）。
    // renderRoot参照。
    rootView: 'top',
    release: {
        kyu: null,          // 勉強モードで選択中の対象級（ジャンル選択画面・クイズで使う）
        drawerTier: 'kyu',  // ハンバーガードロワーの現在の階層（'kyu' | 'genre'）
        drawerKyu: null,    // ドロワーで級を選んだ後、ジャンル一覧を出すために覚えておく級
    },
    token: '',
    sha: null,
    kanjiData: [],
    jukugoData: [],
    strokeData: null,      // 漢字ID -> { strokes, medians }。開発タブの筆順レビューを開くまでnullのまま
    strokeDataLoading: false,
    strokeDataLoadedFiles: new Set(), // 読み込み済みファイル（'small'=10級・9級／'main'=残り）。getRequiredStrokeFiles参照
    progressData: [],
    currentView: 'quiz',
    currentKyu: '10級',
    // 「その他」タブ（ホーム／意味熟語クイズ／フラッシュカード／成績／設定）内で最後に開いていたview。
    // 対象級プルダウンで改めて「その他」を選んだときにここへ戻る。
    otherView: 'home',
    quizGenre: 'reading',
    reading: { quiz: null, answered: false },
    writing: { quiz: null, answered: false },
    kakusuu: { quiz: null, strokeAnswered: false, totalAnswered: false },
    bushu: { quiz: null, busyuAnswered: false, busyumeiAnswered: false },
    okurigana: { quiz: null, answered: false },
    taigigo: { quiz: null, answered: false },
    homophone: { quiz: null, answered: false },
    jukugotype: { quiz: null, answered: false },
    jukugokousei: { quiz: null, answered: false },
    gojiteisei: { quiz: null, answered: false },
    meaning: { quiz: null, answered: false },
    flashcard: { deck: [], index: 0, flipped: false },
    dev: {
        mode: 'example', // 'example' | 'kyu' | 'kousei' | 'goji' | 'okurigana' | 'readingExample' | 'reading' | 'writing' | 'stroke'
        readingExampleSubTab: 'overview', // 'overview'（一覧＝配当漢字グリッド）| 'check'（既存の1件ずつのレビューリスト）
        filters: { status: 'all', kyu: 'all', type: 'all', keyword: '', confidence: 'all' },
        page: 1,
        pageSize: 20,
        jukugoEdits: {},          // 熟語ID -> 変更フィールド（jukugo.json、storage.jsのloadDevReviewEdits系で永続化）
        kanjiEdits: {},           // 漢字ID -> 変更フィールド（kanjiMaster.json、loadKanjiReviewEdits系で永続化）
        okuriganaEdits: {},       // "漢字ID:配列index" -> 変更フィールド（送り仮名例、loadOkuriganaReviewEdits系で永続化）
        readingExampleEdits: {}   // "漢字ID:配列index" -> 変更フィールド（読み例、loadReadingExampleReviewEdits系で永続化）
    }
};

// ---------- ユーティリティ ----------

function getScopedKanjiList() {
    const merged = getMergedKanjiData();
    return merged.filter(k => k['級'] === state.currentKyu);
}

// 熟語は使用漢字IDを1つでもスコープ内の漢字と共有していれば対象に含める
// （元々「1字にぶら下がる熟語」だった頃と同じ挙動を、複数漢字にまたがる形へ拡張したもの）
function getScopedJukugoList() {
    const scopedIds = new Set(getScopedKanjiList().map(k => k['ID']));
    return getMergedJukugoData().filter(j => (j['使用漢字ID'] || []).some(id => scopedIds.has(id)));
}

// 開発タブでの未保存の編集（state.dev.jukugoEdits）を元データに重ねた実効データ。
// 保存前でもクイズ等ですぐ動作を確認できるよう、クイズ出題も含めてこちらを正とする。
function getMergedJukugoData() {
    return mergeReviewEdits(state.jukugoData, state.dev.jukugoEdits);
}

// 開発タブでの未保存の編集（読み・書きレビューのkanjiEdits、送り仮名レビューのokuriganaEdits、
// 読み例レビューのreadingExampleEdits）を元データに重ねた実効データ。getMergedJukugoDataと同じ考え方。
function getMergedKanjiData() {
    const withKanjiEdits = mergeKanjiReviewEdits(state.kanjiData, state.dev.kanjiEdits);
    const withOkurigana = mergeOkuriganaReviewEdits(withKanjiEdits, state.dev.okuriganaEdits);
    return mergeReadingExampleReviewEdits(withOkurigana, state.dev.readingExampleEdits);
}

function persistLocal() {
    const md = stringifyMarkdown(state.progressData);
    saveCache(md, state.sha || '');
}

function el(id) {
    return document.getElementById(id);
}

// data/*.jsonはGitHub Pages・ブラウザ双方でキャッシュされうるため、取得のたびにキャッシュを
// バイパスするクエリパラメータを付ける。データはこのアプリ自体の開発で頻繁に更新されるため、
// 帯域よりも「常に最新を見られること」を優先する。
function cacheBustedUrl(path) {
    const sep = path.includes('?') ? '&' : '?';
    return `${path}${sep}_cb=${Date.now()}`;
}

// ---------- 画面切り替え ----------

// 「開発」「その他」は級プルダウンの選択肢の1つとして扱うため、対応するnav-btnが
// #other-tabs側にある（クイズ以外の5画面のみ）。それ以外のviewにはnav-btnが無いため、
// ボタン取得はoptional chainingで安全に行う。
const OTHER_VIEWS = ['home', 'meaning', 'flashcard', 'stats', 'settings'];
const OTHER_SELECT_VALUE = 'other';
// 2026-09-13追加：リリースフロー（state.rootView==='release'）内の画面。対象級プルダウン・
// その他タブを持たないため、switchView内でそれらに触れないよう分けて判定する。
const RELEASE_VIEWS = ['release-title', 'release-study-kyu', 'release-genre', 'release-comingsoon', 'release-option'];

function switchView(viewName) {
    state.currentView = viewName;
    document.querySelectorAll('.view').forEach(v => v.classList.remove('view--active'));
    el(`view-${viewName}`).classList.add('view--active');

    const isOtherView = OTHER_VIEWS.includes(viewName);
    const isReleaseView = RELEASE_VIEWS.includes(viewName);
    el('other-tabs').style.display = (isOtherView && state.rootView === 'app') ? '' : 'none';
    document.querySelectorAll('#other-tabs .nav-btn').forEach(b => b.classList.remove('nav-btn--active'));
    if (isReleaseView) {
        // リリースフローの画面は対象級プルダウン・その他タブを持たないため何もしない
        // （プルダウン自体はrootView==='app'のときしか表示されないヘッダー内にあり、無害）。
    } else if (isOtherView) {
        document.querySelector(`#other-tabs .nav-btn[data-view="${viewName}"]`)?.classList.add('nav-btn--active');
        state.otherView = viewName;
        el('kyu-select').value = OTHER_SELECT_VALUE;
    } else if (viewName === 'dev' && RELEASE_BUILD) {
        // 配布ビルドでは「開発」は選択肢自体を出していないが、URL直打ち等の迂回に備えて
        // ホームへフォールバックする（コードリポジトリへの書き込み権限を持つ画面のため）。
        switchView('home');
        return;
    } else if (viewName === 'dev') {
        el('kyu-select').value = 'dev';
    } else {
        // 「クイズ」画面：プルダウンの表示を現在の対象級に戻す
        // （「開発」「その他」が選ばれたままにならないように）。
        el('kyu-select').value = state.currentKyu;
    }

    if (viewName === 'home') renderHome();
    if (viewName === 'quiz') renderQuizView();
    if (viewName === 'meaning') startMeaningQuiz();
    if (viewName === 'flashcard') startFlashcardSession();
    if (viewName === 'stats') renderStats();
    if (viewName === 'dev') renderDevTab();
    if (viewName === 'release-study-kyu') renderReleaseStudyKyu();
    if (viewName === 'release-genre') renderReleaseGenre();
    pushNav();
}

// ---------- 戻る操作（Androidの戻るボタン／ブラウザの戻る） ----------
// 画面遷移のたびにhistoryへ積み、popstateで1つ前の画面に復元する。CapacitorのWebViewは
// historyに戻れる間は戻るボタンでgoBack()し、戻れなくなった（＝起動直後の画面）時点でアプリを終了する。
let navRestoring = false;

function snapshotNav() {
    return {
        root: state.rootView, view: state.currentView,
        kyu: state.currentKyu, genre: state.quizGenre, rk: state.release.kyu,
    };
}

function pushNav() {
    if (navRestoring) return;
    const s = snapshotNav();
    const cur = history.state;
    if (!cur) { history.replaceState(s, ''); return; }
    if (cur.drawer) { history.replaceState(s, ''); return; }
    if (cur.root === s.root && cur.view === s.view && cur.kyu === s.kyu && cur.genre === s.genre) return;
    history.pushState(s, '');
}

function restoreNav(s) {
    navRestoring = true;
    try {
        el('release-drawer').style.display = 'none';
        state.rootView = s.root;
        state.currentKyu = s.kyu;
        state.quizGenre = s.genre;
        state.release.kyu = s.rk;
        renderRoot();
        if (s.root !== 'top') switchView(s.view);
        if (s.drawer) el('release-drawer').style.display = 'flex';
    } finally {
        navRestoring = false;
    }
}

// 2026-09-13追加：TOPページ（リリース／開発／設定）を起点にした画面全体の表示切り替え。
// state.rootViewに応じて「TOPページ」「従来どおりの全機能（.app-shell、通常ヘッダー）」
// 「リリースフロー（.app-shell、リリース専用ミニヘッダー）」のどれを見せるかを決める。
// .app-shell自体はrootView==='top'以外なら常に表示し（#view-quiz等の中身は既存のswitchViewで
// 切り替える）、ヘッダーだけを出し分ける。
function renderRoot() {
    el('view-top').style.display = state.rootView === 'top' ? '' : 'none';
    document.querySelector('.app-shell').style.display = state.rootView === 'top' ? 'none' : '';
    document.querySelector('.app-header').style.display = state.rootView === 'app' ? '' : 'none';
    el('release-header').style.display = state.rootView === 'release' ? '' : 'none';
    if (state.rootView !== 'app') el('other-tabs').style.display = 'none';
}

// ---------- リリースフロー（2026-09-13追加） ----------
// 「勉強モード」の対象級選択・ジャンル選択・ハンバーガードロワーを描画する。実際のクイズ描画は
// 既存のview-quiz／renderQuizViewをそのまま再利用する（switchView('quiz')経由）ため、
// ここでは選択画面（1階層＝級、2階層＝ジャンル）の組み立てのみを担当する。

/** 勉強モードの対象級グリッド（10級〜1級）。RELEASE_KYU_LISTに含まれる級だけ選択可能にし、
 * それ以外は「（開発中）」を付けて無効化スタイルにする（押しても開発中プレースホルダーへ）。
 * RELEASE_KYU_LISTを追加するだけで、追加した級が自動的に選択可能になる。 */
function renderReleaseStudyKyu() {
    const grid = el('release-kyu-grid');
    grid.innerHTML = '';
    KYU_ORDER.forEach(kyu => {
        const isReady = RELEASE_KYU_LIST.includes(kyu);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'release-kyu-btn' + (isReady ? '' : ' release-kyu-btn--soon');
        btn.textContent = isReady ? kyu : `${kyu}（開発中）`;
        btn.addEventListener('click', () => {
            if (!isReady) { switchView('release-comingsoon'); return; }
            state.release.kyu = kyu;
            switchView('release-genre');
        });
        grid.appendChild(btn);
    });
}

/** 選択した対象級のジャンル選択（読み・書き・画数）。KYU_GENRE_MAPからその級のジャンル一覧を
 * 取り、選ぶとstate.currentKyu／state.quizGenreを設定した上で既存のクイズ画面へ遷移する。 */
function renderReleaseGenre() {
    const kyu = state.release.kyu;
    el('release-genre-heading').textContent = `${kyu}：問題を選んでください`;

    const wrap = el('release-genre-buttons');
    wrap.innerHTML = '';
    const genres = KYU_GENRE_MAP[kyu] || [];
    genres.forEach(key => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'release-genre-btn';
        btn.textContent = QUIZ_GENRES[key].label;
        btn.addEventListener('click', () => {
            state.currentKyu = kyu;
            state.quizGenre = key;
            switchView('quiz');
        });
        wrap.appendChild(btn);
    });
}

/** ハンバーガードロワーの中身を描画する。1階層目＝級一覧（RELEASE_KYU_LISTのみ）、
 * 2階層目＝選んだ級のジャンル一覧。state.release.drawerTierで現在の階層を管理する。 */
function renderReleaseDrawer() {
    const content = el('release-drawer-content');
    content.innerHTML = '';

    if (state.release.drawerTier === 'genre' && state.release.drawerKyu) {
        const kyu = state.release.drawerKyu;
        const heading = document.createElement('p');
        heading.className = 'release-drawer-heading';
        heading.textContent = `${kyu}：問題を選ぶ`;
        content.appendChild(heading);

        const backBtn = document.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'secondary-btn';
        backBtn.textContent = '← 級一覧に戻る';
        backBtn.addEventListener('click', () => {
            state.release.drawerTier = 'kyu';
            renderReleaseDrawer();
        });
        content.appendChild(backBtn);

        const list = document.createElement('div');
        list.className = 'release-drawer-list';
        (KYU_GENRE_MAP[kyu] || []).forEach(key => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'release-drawer-btn';
            btn.textContent = QUIZ_GENRES[key].label;
            btn.addEventListener('click', () => {
                state.currentKyu = kyu;
                state.quizGenre = key;
                state.release.kyu = kyu;
                el('release-drawer').style.display = 'none';
                switchView('quiz');
            });
            list.appendChild(btn);
        });
        content.appendChild(list);
        return;
    }

    const heading = document.createElement('p');
    heading.className = 'release-drawer-heading';
    heading.textContent = '級を選ぶ';
    content.appendChild(heading);

    const list = document.createElement('div');
    list.className = 'release-drawer-list';
    RELEASE_KYU_LIST.forEach(kyu => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'release-drawer-btn';
        btn.textContent = kyu;
        btn.addEventListener('click', () => {
            state.release.drawerTier = 'genre';
            state.release.drawerKyu = kyu;
            renderReleaseDrawer();
        });
        list.appendChild(btn);
    });
    content.appendChild(list);
}

function openReleaseDrawer() {
    state.release.drawerTier = 'kyu';
    state.release.drawerKyu = null;
    renderReleaseDrawer();
    el('release-drawer').style.display = 'flex';
    history.pushState({ ...snapshotNav(), drawer: true }, '');
}

function closeReleaseDrawer() {
    if (history.state?.drawer) history.back();
    else el('release-drawer').style.display = 'none';
}

// ---------- ホーム ----------

function renderHome() {
    const scoped  = getScopedKanjiList();
    const summary = summarizeProgress(scoped, state.progressData);

    el('home-summary').innerHTML = `
        <p class="summary-line"><strong>${state.currentKyu}</strong>：全${summary.total}字</p>
        <p class="summary-line">学習済み：${summary.attempted}字</p>
        <p class="summary-line">平均正答率：${summary.averageAccuracy !== null ? Math.round(summary.averageAccuracy * 100) + '%' : '－'}</p>
    `;
}

// ---------- クイズ（級ごとの出題形式タブ） ----------

// 対象級に応じた出題形式タブを描画する。「漢字の読み」以外は現状クイズ未実装のため、
// 選択時はプレースホルダーを表示する（js/modules/dataModel.jsのKYU_GENRE_MAP参照）。
function renderQuizGenreTabs() {
    const genres = KYU_GENRE_MAP[state.currentKyu] || ['reading'];
    if (!genres.includes(state.quizGenre)) state.quizGenre = 'reading';

    const nav = el('quiz-genre-tabs');
    // 2026-09-13追加：リリースフローでは対象級選択→ジャンル選択の専用画面（renderReleaseGenre）で
    // 既に1ジャンルに絞り込んでいるため、このタブバー自体を隠す（二重のナビゲーションを避ける）。
    nav.style.display = state.rootView === 'release' ? 'none' : '';
    nav.innerHTML = '';
    genres.forEach(key => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'quiz-genre-btn' + (key === state.quizGenre ? ' quiz-genre-btn--active' : '');
        btn.textContent = QUIZ_GENRES[key].label;
        btn.addEventListener('click', () => {
            state.quizGenre = key;
            renderQuizView();
        });
        nav.appendChild(btn);
    });
}

function renderQuizView() {
    renderQuizGenreTabs();
    const genre = state.quizGenre;
    const isReading = genre === 'reading';
    const isWriting = genre === 'writing';
    const isKakusuu = genre === 'kakusuu';
    const isBushu = genre === 'bushu';
    const isOkurigana = genre === 'okurigana';
    // 対義語（8級〜7級）と対義語・類義語（6級以降）は同じ画面を共用し、類義語も対象に含めるかだけを
    // buildTaigigoRuigigoQuizへのフラグで切り替える（quiz.js参照）。
    const isTaigigo = genre === 'taigigo' || genre === 'taigigoRuigigo';
    // 8級「同じ漢字の読み」・7級「同音異字」・6級以降「同音・同訓異字」は同じ画面・同じロジック
    // （buildHomophoneQuiz）を共用する（対義語・類義語と同じ考え方、quiz.js参照）。
    const isHomophone = genre === 'onji' || genre === 'doonIji' || genre === 'doonDokunIji';
    // 7級・6級「三字熟語」／5級以降「四字熟語」／準1級・1級「故事・諺」も同じ画面・同じロジック
    // （buildJukugoTypeQuiz）を種別だけ変えて共用する（対義語・類義語と同じ考え方、quiz.js参照）。
    const isJukugoType = genre === 'sanjiJukugo' || genre === 'yonjiJukugo' || genre === 'kojiKotowaza';
    const isJukugoKousei = genre === 'jukugoKousei';
    const isGojiTeisei = genre === 'gojiTeisei';
    el('quiz-genre-reading').style.display = isReading ? '' : 'none';
    el('quiz-genre-writing').style.display = isWriting ? '' : 'none';
    el('quiz-genre-kakusuu').style.display = isKakusuu ? '' : 'none';
    el('quiz-genre-bushu').style.display = isBushu ? '' : 'none';
    el('quiz-genre-okurigana').style.display = isOkurigana ? '' : 'none';
    el('quiz-genre-taigigo').style.display = isTaigigo ? '' : 'none';
    el('quiz-genre-homophone').style.display = isHomophone ? '' : 'none';
    el('quiz-genre-jukugotype').style.display = isJukugoType ? '' : 'none';
    el('quiz-genre-jukugokousei').style.display = isJukugoKousei ? '' : 'none';
    el('quiz-genre-gojiteisei').style.display = isGojiTeisei ? '' : 'none';
    el('quiz-genre-placeholder').style.display =
        (isReading || isWriting || isKakusuu || isBushu || isOkurigana || isTaigigo || isHomophone || isJukugoType || isJukugoKousei || isGojiTeisei) ? 'none' : '';

    if (isReading) {
        startReadingQuiz();
    } else if (isWriting) {
        startWritingQuiz();
    } else if (isKakusuu) {
        // 筆順データ（対象級に応じて軽量版／残り、getRequiredStrokeFiles参照）は開発タブと共用の
        // 遅延読み込み。未取得ならここで取得を始め、完了時のコールバック（ensureStrokeDataLoaded）が
        // 改めてこの画面を描き直す。
        if (!hasRequiredStrokeData()) {
            ensureStrokeDataLoaded();
            const sizeHint = getRequiredStrokeFiles().includes('main') ? '（約15MBあります）' : '';
            el('kakusuu-question').innerHTML = `<p>筆順データを読み込み中…${sizeHint}</p>`;
            el('kakusuu-stroke-choices').innerHTML = '';
            el('kakusuu-stroke-feedback').textContent = '';
            el('kakusuu-total-choices').innerHTML = '';
            el('kakusuu-total-feedback').textContent = '';
            el('kakusuu-next-btn').style.display = 'none';
        } else {
            startKakusuuQuiz();
        }
    } else if (isBushu) {
        startBushuQuiz();
    } else if (isOkurigana) {
        startOkuriganaQuiz();
    } else if (isTaigigo) {
        startTaigigoQuiz(genre === 'taigigoRuigigo');
    } else if (isHomophone) {
        startHomophoneQuiz();
    } else if (isJukugoType) {
        startJukugoTypeQuiz(jukugoTypeForGenre(genre));
    } else if (isJukugoKousei) {
        startJukugoKouseiQuiz();
    } else if (isGojiTeisei) {
        startGojiTeiseiQuiz();
    } else {
        el('quiz-genre-placeholder').innerHTML =
            `<p>「${QUIZ_GENRES[genre].label}」の問題は準備中です。今後、実装が追加され次第ここに表示されます。</p>`;
    }
}

// ---------- 読みクイズ（「クイズ」タブの「漢字の読み」ジャンルの中身） ----------
// 2026-09-02にひらがな入力方式へ変更（実際の漢検が記述式のため）。当初は自前の50音キーボードを
// 用意したが「スマホ標準のフリック入力の方が使いやすい」というユーザー指摘を受け、
// カスタムキーボードは廃止し標準の<input>要素（OS標準の日本語入力を呼び出す）に置き換えた。

function startReadingQuiz() {
    const scoped = getScopedKanjiList();
    const quiz = buildReadingQuiz(scoped, getScopedJukugoList(), state.progressData, getMergedKanjiData());
    state.reading = { quiz, answered: false };
    renderReadingQuiz();
}

// 例文を「対象語のハイライト」と「対象語以外の高度な漢字のひらがな置き換え」を両方適用したHTMLに変換する。
// ふりがな一覧（jukugo.jsonの`ふりがな`：[[文字, 読み], ...]、文中での出現順）は対象語の文字を含まない前提のため、
// 対象語区間はふりがな走査から素通りさせるだけでよい（詳細はCLAUDE.md参照）。
// 2026-09-07、表示方式をルビ注記（<ruby>）から読みそのものへの置き換えに変更した（ユーザー指摘：
// 対象級より高度な漢字が地の文に残っていると、読みを添えても字形自体が難しく感じられるため。
// 低い級ほど「漢字を見せた上で読みを補助する」より「そもそも読めるひらがなで見せる」方が実態に合う）。
// フィールド名・データ構造（[文字, 読み]のペア）自体はそのまま流用し、見せ方だけを変えている。
function renderQuizSentence(sentence, targetWord, furiganaList) {
    const targetIdx = sentence.indexOf(targetWord);
    const queue = (furiganaList || []).map(([char, reading]) => ({ char, reading, used: false }));

    let html = '';
    let i = 0;
    while (i < sentence.length) {
        if (targetIdx !== -1 && i === targetIdx) {
            html += `<span class="quiz-target">${targetWord}</span>`;
            i += targetWord.length;
            continue;
        }
        const ch = sentence[i];
        const match = queue.find(f => !f.used && f.char === ch);
        if (match) {
            match.used = true;
            html += match.reading;
        } else {
            html += ch;
        }
        i += 1;
    }
    return html;
}

function setReadingInputDisabled(disabled) {
    el('reading-answer-input').disabled = disabled;
    el('reading-submit-btn').disabled = disabled;
}

function renderReadingQuiz() {
    const { quiz } = state.reading;
    el('reading-next-btn').style.display = 'none';
    el('reading-feedback').textContent = '';
    el('reading-answer-input').value = '';
    setReadingInputDisabled(false);

    if (!quiz) {
        el('reading-question').innerHTML = '<p>この級には出題できる例文がありません。対象級を切り替えてください。</p>';
        setReadingInputDisabled(true);
        return;
    }

    const furiganaList = quiz.poolType === 'jukugo' ? quiz.jukugo['ふりがな'] : undefined;
    el('reading-question').innerHTML = `
        <p class="quiz-sentence">${renderQuizSentence(quiz.sentence, quiz.targetWord, furiganaList)}</p>
        <p>${quiz.questionText}</p>
    `;
    el('reading-answer-input').focus();
}

function submitReadingAnswer() {
    if (state.reading.answered) return;
    const { quiz } = state.reading;
    if (!quiz) return;
    state.reading.answered = true;

    const isCorrect = checkAnswer(quiz, el('reading-answer-input').value.trim());

    // 単漢字エントリは漢字自身の進捗のみ、熟語エントリは熟語自体と使われている各漢字の進捗の両方に反映する
    const targetIds = quiz.poolType === 'kanji'
        ? [quiz.kanjiRow['ID']]
        : [quiz.jukugo['ID'], ...(quiz.jukugo['使用漢字ID'] || [])];
    targetIds.forEach(id => {
        state.progressData = applyAnswer(state.progressData, id, isCorrect);
    });
    persistLocal();

    setReadingInputDisabled(true);
    el('reading-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('reading-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('reading-next-btn').style.display = 'inline-block';
}

// ---------- 書取クイズ（「クイズ」タブの「漢字の書取」ジャンルの中身） ----------

// 読みクイズの逆：例文中の対象語を読み（ひらがな）に置き換えて見せ、正しい漢字表記を4択で選ばせる。
// レンダリング・ふりがな処理はrenderQuizSentenceをそのまま流用する（targetWordに読みを渡す点だけが異なる）。
function startWritingQuiz() {
    const scoped = getScopedKanjiList();
    const quiz = buildWritingQuiz(scoped, getScopedJukugoList(), state.progressData, getMergedKanjiData());
    state.writing = { quiz, answered: false };
    renderWritingQuiz();
}

function renderWritingQuiz() {
    const { quiz } = state.writing;
    el('writing-next-btn').style.display = 'none';
    el('writing-feedback').textContent = '';

    if (!quiz) {
        el('writing-question').innerHTML = '<p>この級には出題できる例文がありません。対象級を切り替えてください。</p>';
        el('writing-choices').innerHTML = '';
        return;
    }

    const furiganaList = quiz.poolType === 'jukugo' ? quiz.jukugo['ふりがな'] : undefined;
    el('writing-question').innerHTML = `
        <p class="quiz-sentence">${renderQuizSentence(quiz.sentence, quiz.targetReading, furiganaList)}</p>
        <p>${quiz.questionText}</p>
    `;
    el('writing-choices').innerHTML = '';
    quiz.choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => answerWritingQuiz(choiceText));
        el('writing-choices').appendChild(btn);
    });
}

function answerWritingQuiz(choiceText) {
    if (state.writing.answered) return;
    state.writing.answered = true;

    const { quiz } = state.writing;
    const isCorrect = checkAnswer(quiz, choiceText);

    // 単漢字エントリは漢字自身の進捗のみ、熟語エントリは熟語自体と使われている各漢字の進捗の
    // 両方に反映する（読みクイズと同じ考え方）
    const targetIds = quiz.poolType === 'kanji'
        ? [quiz.kanjiRow['ID']]
        : [quiz.jukugo['ID'], ...(quiz.jukugo['使用漢字ID'] || [])];
    targetIds.forEach(id => {
        state.progressData = applyAnswer(state.progressData, id, isCorrect);
    });
    persistLocal();

    document.querySelectorAll('#writing-choices .choice-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === quiz.correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el('writing-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('writing-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('writing-next-btn').style.display = 'inline-block';
}

// ---------- 筆順クイズ（「クイズ」タブの「筆順・画数」ジャンルの中身） ----------

// data/strokeOrder.jsonのstrokesは、HanziWriterのclip-pathではなく単独の塗りつぶし輪郭として
// 直接fillできる形状で確定している（CLAUDE.md参照）。HanziWriterのアニメーション機構は使わず、
// 対象の1画だけ色を変えた静止画SVGを自前で組み立てる方が「1画だけ強調表示する」用途にはシンプル。
// 変換式はHanziWriter本体の描画結果（translate/scale）を実測して合わせたもの
// （scale=(size-2*padding)/1024、縦方向はy軸反転のうえ文字の基準高さ900を基準に配置）。
function buildKakusuuSvg(charData, highlightIndex, size, padding) {
    const scale = (size - 2 * padding) / 1024;
    const ty = padding + 900 * scale;
    const paths = charData.strokes.map((d, i) => {
        const fill = i === highlightIndex ? '#2f6fed' : '#c9d3e0';
        return `<path d="${escapeHtml(d)}" fill="${fill}"></path>`;
    }).join('');
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
        `<g transform="translate(${padding}, ${ty}) scale(${scale}, ${-scale})">${paths}</g></svg>`;
}

// 漢検の実際の出題内容（1字について「何画目」「総画数」の両方を答えさせる、quiz.jsの
// buildKakusuuQuiz参照）を、部首・部首名クイズと同じ「2つの独立した選択グループ、両方
// 正解して初めて正解」という構成で再現する（renderBushuChoiceGroup／answerBushuPartと同型）。
function startKakusuuQuiz() {
    const scoped = getScopedKanjiList();
    const quiz = buildKakusuuQuiz(scoped, state.strokeData, state.progressData);
    state.kakusuu = { quiz, strokeAnswered: false, totalAnswered: false };
    renderKakusuuQuiz();
}

function renderKakusuuQuiz() {
    const { quiz } = state.kakusuu;
    el('kakusuu-next-btn').style.display = 'none';
    el('kakusuu-stroke-feedback').textContent = '';
    el('kakusuu-total-feedback').textContent = '';

    if (!quiz) {
        el('kakusuu-question').innerHTML = '<p>この級には出題できる筆順データがありません。対象級を切り替えてください。</p>';
        el('kakusuu-stroke-choices').innerHTML = '';
        el('kakusuu-total-choices').innerHTML = '';
        return;
    }

    const charData = state.strokeData[quiz.kanjiRow['ID']];
    const svg = buildKakusuuSvg(charData, quiz.strokeIndex, 200, 12);
    el('kakusuu-question').innerHTML = `
        <div class="kakusuu-svg-wrap">${svg}</div>
        <p>${quiz.questionText}</p>
    `;
    renderBushuChoiceGroup('kakusuu-stroke-choices', quiz.strokeChoices.map(c => `${c}画目`), choiceText => answerKakusuuPart('stroke', choiceText.replace('画目', '')));
    renderBushuChoiceGroup('kakusuu-total-choices', quiz.totalChoices.map(c => `${c}画`), choiceText => answerKakusuuPart('total', choiceText.replace('画', '')));
}

function answerKakusuuPart(part, choiceText) {
    const k = state.kakusuu;
    const answeredKey = part === 'stroke' ? 'strokeAnswered' : 'totalAnswered';
    if (k[answeredKey]) return;
    k[answeredKey] = true;

    const correctText = part === 'stroke' ? k.quiz.strokeCorrect : k.quiz.totalCorrect;
    const isCorrect = choiceText === correctText;
    const choicesId = part === 'stroke' ? 'kakusuu-stroke-choices' : 'kakusuu-total-choices';
    const feedbackId = part === 'stroke' ? 'kakusuu-stroke-feedback' : 'kakusuu-total-feedback';
    const suffix = part === 'stroke' ? '画目' : '画';

    document.querySelectorAll(`#${choicesId} .choice-btn`).forEach(btn => {
        const value = btn.textContent.replace(suffix, '');
        btn.disabled = true;
        if (value === correctText) btn.classList.add('choice-btn--correct');
        else if (value === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el(feedbackId).textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${correctText}${suffix}」`;
    el(feedbackId).className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');

    if (k.strokeAnswered && k.totalAnswered) {
        const bothCorrect = document.querySelectorAll('#kakusuu-stroke-choices .choice-btn--wrong').length === 0 &&
            document.querySelectorAll('#kakusuu-total-choices .choice-btn--wrong').length === 0;
        state.progressData = applyAnswer(state.progressData, k.quiz.kanjiRow['ID'], bothCorrect);
        persistLocal();
        el('kakusuu-next-btn').style.display = 'inline-block';
    }
}

// ---------- 部首・部首名クイズ（「クイズ」タブの「部首・部首名」ジャンルの中身） ----------

// 漢検の実際の出題内容（1字について部首・部首名の両方を答えさせる）を、部首・部首名それぞれの
// 4択という2つの選択グループとして1画面にまとめる（quiz.jsのbuildBushuQuiz参照）。
// 両方に解答するまで「次の問題」ボタンは出さず、進捗は両方正解して初めて正解として記録する。
function startBushuQuiz() {
    const scoped = getScopedKanjiList();
    const quiz = buildBushuQuiz(scoped, state.progressData);
    state.bushu = { quiz, busyuAnswered: false, busyumeiAnswered: false };
    renderBushuQuiz();
}

function renderBushuChoiceGroup(containerId, choices, onSelect) {
    const container = el(containerId);
    container.innerHTML = '';
    choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => onSelect(choiceText));
        container.appendChild(btn);
    });
}

function renderBushuQuiz() {
    const { quiz } = state.bushu;
    el('bushu-next-btn').style.display = 'none';
    el('bushu-busyu-feedback').textContent = '';
    el('bushu-busyumei-feedback').textContent = '';

    if (!quiz) {
        el('bushu-question').innerHTML = '<p>この級には出題できる部首データがありません。対象級を切り替えてください。</p>';
        el('bushu-busyu-choices').innerHTML = '';
        el('bushu-busyumei-choices').innerHTML = '';
        return;
    }

    el('bushu-question').innerHTML = `
        <div class="quiz-kanji">${quiz.kanjiRow['漢字']}</div>
        <p>${quiz.questionText}</p>
    `;
    renderBushuChoiceGroup('bushu-busyu-choices', quiz.busyuChoices, choiceText => answerBushuPart('busyu', choiceText));
    renderBushuChoiceGroup('bushu-busyumei-choices', quiz.busyumeiChoices, choiceText => answerBushuPart('busyumei', choiceText));
}

function answerBushuPart(part, choiceText) {
    const b = state.bushu;
    const answeredKey = part === 'busyu' ? 'busyuAnswered' : 'busyumeiAnswered';
    if (b[answeredKey]) return;
    b[answeredKey] = true;

    const correctText = part === 'busyu' ? b.quiz.busyuCorrect : b.quiz.busyumeiCorrect;
    const isCorrect = choiceText === correctText;
    const choicesId = part === 'busyu' ? 'bushu-busyu-choices' : 'bushu-busyumei-choices';
    const feedbackId = part === 'busyu' ? 'bushu-busyu-feedback' : 'bushu-busyumei-feedback';

    document.querySelectorAll(`#${choicesId} .choice-btn`).forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el(feedbackId).textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${correctText}」`;
    el(feedbackId).className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');

    if (b.busyuAnswered && b.busyumeiAnswered) {
        const bothCorrect = document.querySelectorAll('#bushu-busyu-choices .choice-btn--wrong').length === 0 &&
            document.querySelectorAll('#bushu-busyumei-choices .choice-btn--wrong').length === 0;
        state.progressData = applyAnswer(state.progressData, b.quiz.kanjiRow['ID'], bothCorrect);
        persistLocal();
        el('bushu-next-btn').style.display = 'inline-block';
    }
}

// ---------- 送り仮名クイズ（「クイズ」タブの「送り仮名」ジャンルの中身） ----------

// 漢検の実際の出題形式（赤字のカタカナを漢字＋送りがなに直す）に合わせ、読みをカタカナで見せて
// 正しい表記を4択で選ばせる（quiz.jsのbuildOkuriganaQuiz参照）。
function startOkuriganaQuiz() {
    const scoped = getScopedKanjiList();
    const quiz = buildOkuriganaQuiz(scoped, state.progressData);
    state.okurigana = { quiz, answered: false };
    renderOkuriganaQuiz();
}

function renderOkuriganaQuiz() {
    const { quiz } = state.okurigana;
    el('okurigana-next-btn').style.display = 'none';
    el('okurigana-feedback').textContent = '';

    if (!quiz) {
        el('okurigana-question').innerHTML = '<p>この級には出題できる送り仮名データがありません。対象級を切り替えてください。</p>';
        el('okurigana-choices').innerHTML = '';
        return;
    }

    el('okurigana-question').innerHTML = `<p>${quiz.questionText}</p>`;
    el('okurigana-choices').innerHTML = '';
    quiz.choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => answerOkuriganaQuiz(choiceText));
        el('okurigana-choices').appendChild(btn);
    });
}

function answerOkuriganaQuiz(choiceText) {
    if (state.okurigana.answered) return;
    state.okurigana.answered = true;

    const { quiz } = state.okurigana;
    const isCorrect = checkAnswer(quiz, choiceText);

    state.progressData = applyAnswer(state.progressData, quiz.kanjiRow['ID'], isCorrect);
    persistLocal();

    document.querySelectorAll('#okurigana-choices .choice-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === quiz.correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el('okurigana-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('okurigana-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('okurigana-next-btn').style.display = 'inline-block';
}

// ---------- 対義語・類義語クイズ（「クイズ」タブの「対義語」「対義語・類義語」ジャンルの中身） ----------

// 8級〜7級は対義語のみ、6級以降は対義語・類義語の両方が公式の出題範囲（KYU_GENRE_MAPの
// 'taigigo'/'taigigoRuigigo'）。includeSynonymで対象を切り替えるだけで画面・ロジックは共用する。
function startTaigigoQuiz(includeSynonym) {
    const quiz = buildTaigigoRuigigoQuiz(getScopedJukugoList(), state.progressData, includeSynonym);
    state.taigigo = { quiz, answered: false };
    renderTaigigoQuiz();
}

function renderTaigigoQuiz() {
    const { quiz } = state.taigigo;
    el('taigigo-next-btn').style.display = 'none';
    el('taigigo-feedback').textContent = '';

    if (!quiz) {
        el('taigigo-question').innerHTML = '<p>この級には出題できる対義語・類義語データがありません。対象級を切り替えてください。</p>';
        el('taigigo-choices').innerHTML = '';
        return;
    }

    el('taigigo-question').innerHTML = `<p>${quiz.questionText}</p>`;
    el('taigigo-choices').innerHTML = '';
    quiz.choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => answerTaigigoQuiz(choiceText));
        el('taigigo-choices').appendChild(btn);
    });
}

function answerTaigigoQuiz(choiceText) {
    if (state.taigigo.answered) return;
    state.taigigo.answered = true;

    const { quiz } = state.taigigo;
    const isCorrect = checkAnswer(quiz, choiceText);

    // 熟語自体の進捗と、使われている各漢字の進捗の両方に反映する（意味・熟語クイズと同じ考え方）
    const targetIds = [quiz.jukugo['ID'], ...(quiz.jukugo['使用漢字ID'] || [])];
    targetIds.forEach(id => {
        state.progressData = applyAnswer(state.progressData, id, isCorrect);
    });
    persistLocal();

    document.querySelectorAll('#taigigo-choices .choice-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === quiz.correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el('taigigo-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('taigigo-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('taigigo-next-btn').style.display = 'inline-block';
}

// ---------- 同音・同訓異字クイズ（「クイズ」タブの「同じ漢字の読み」「同音異字」「同音・同訓異字」ジャンルの中身） ----------

// 例文中のカタカナ化した読みに対し、同じ読みを持つ複数の漢字表記から文脈に合う正しいものを選ばせる
// （quiz.jsのbuildHomophoneQuiz参照）。表示は書取クイズと同じrenderQuizSentenceを流用する。
function startHomophoneQuiz() {
    const quiz = buildHomophoneQuiz(getScopedJukugoList(), state.progressData);
    state.homophone = { quiz, answered: false };
    renderHomophoneQuiz();
}

function renderHomophoneQuiz() {
    const { quiz } = state.homophone;
    el('homophone-next-btn').style.display = 'none';
    el('homophone-feedback').textContent = '';

    if (!quiz) {
        el('homophone-question').innerHTML = '<p>この級には出題できる同じ読みの熟語がありません。対象級を切り替えてください。</p>';
        el('homophone-choices').innerHTML = '';
        return;
    }

    el('homophone-question').innerHTML = `
        <p class="quiz-sentence">${renderQuizSentence(quiz.sentence, quiz.targetReading, quiz.jukugo['ふりがな'])}</p>
        <p>${quiz.questionText}</p>
    `;
    el('homophone-choices').innerHTML = '';
    quiz.choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => answerHomophoneQuiz(choiceText));
        el('homophone-choices').appendChild(btn);
    });
}

function answerHomophoneQuiz(choiceText) {
    if (state.homophone.answered) return;
    state.homophone.answered = true;

    const { quiz } = state.homophone;
    const isCorrect = checkAnswer(quiz, choiceText);

    const targetIds = [quiz.jukugo['ID'], ...(quiz.jukugo['使用漢字ID'] || [])];
    targetIds.forEach(id => {
        state.progressData = applyAnswer(state.progressData, id, isCorrect);
    });
    persistLocal();

    document.querySelectorAll('#homophone-choices .choice-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === quiz.correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el('homophone-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('homophone-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('homophone-next-btn').style.display = 'inline-block';
}

// ---------- 三字熟語・四字熟語クイズ（「クイズ」タブの「三字熟語」「四字熟語」ジャンルの中身） ----------

// 例文中の対象語（三字熟語または四字熟語）を読みに置き換えて見せ、正しい表記を4択で選ばせる
// ジャンルkey→jukugo.jsonの`種別`値への対応（`quiz-genre-tabs`のジャンル切り替え・次の問題ボタンの両方から使う）。
function jukugoTypeForGenre(genre) {
    if (genre === 'yonjiJukugo') return '四字熟語';
    if (genre === 'kojiKotowaza') return '故事・諺';
    return '三字熟語';
}

// （書取クイズと同じ考え方、quiz.jsのbuildJukugoTypeQuiz参照）。
function startJukugoTypeQuiz(jukugoType) {
    const quiz = buildJukugoTypeQuiz(getScopedJukugoList(), state.progressData, jukugoType);
    state.jukugotype = { quiz, answered: false };
    renderJukugoTypeQuiz();
}

function renderJukugoTypeQuiz() {
    const { quiz } = state.jukugotype;
    el('jukugotype-next-btn').style.display = 'none';
    el('jukugotype-feedback').textContent = '';

    if (!quiz) {
        el('jukugotype-question').innerHTML = '<p>この級には出題できる熟語がありません。対象級を切り替えてください。</p>';
        el('jukugotype-choices').innerHTML = '';
        return;
    }

    el('jukugotype-question').innerHTML = `
        <p class="quiz-sentence">${renderQuizSentence(quiz.sentence, quiz.targetReading, quiz.jukugo['ふりがな'])}</p>
        <p>${quiz.questionText}</p>
    `;
    el('jukugotype-choices').innerHTML = '';
    quiz.choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => answerJukugoTypeQuiz(choiceText));
        el('jukugotype-choices').appendChild(btn);
    });
}

function answerJukugoTypeQuiz(choiceText) {
    if (state.jukugotype.answered) return;
    state.jukugotype.answered = true;

    const { quiz } = state.jukugotype;
    const isCorrect = checkAnswer(quiz, choiceText);

    const targetIds = [quiz.jukugo['ID'], ...(quiz.jukugo['使用漢字ID'] || [])];
    targetIds.forEach(id => {
        state.progressData = applyAnswer(state.progressData, id, isCorrect);
    });
    persistLocal();

    document.querySelectorAll('#jukugotype-choices .choice-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === quiz.correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el('jukugotype-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('jukugotype-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('jukugotype-next-btn').style.display = 'inline-block';
}

// ---------- 熟語の構成クイズ（「クイズ」タブの「熟語の構成」ジャンルの中身） ----------

// 二字熟語を1つ見せ、漢検公式の5分類ア〜オのどれに当てはまるかを選ばせる（quiz.jsのbuildJukugoKouseiQuiz参照）。
// 確信度「低」のエントリも出題対象に含める（開発タブの「熟語の構成レビュー」で別途レビュー・修正できる）。
function startJukugoKouseiQuiz() {
    const quiz = buildJukugoKouseiQuiz(getScopedJukugoList(), state.progressData);
    state.jukugokousei = { quiz, answered: false };
    renderJukugoKouseiQuiz();
}

function renderJukugoKouseiQuiz() {
    const { quiz } = state.jukugokousei;
    el('jukugokousei-next-btn').style.display = 'none';
    el('jukugokousei-feedback').textContent = '';

    if (!quiz) {
        el('jukugokousei-question').innerHTML = '<p>この級には出題できる熟語がありません。対象級を切り替えてください。</p>';
        el('jukugokousei-choices').innerHTML = '';
        return;
    }

    el('jukugokousei-question').innerHTML = `<p>${quiz.questionText}</p>`;
    el('jukugokousei-choices').innerHTML = '';
    quiz.choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn choice-btn--kousei';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => answerJukugoKouseiQuiz(choiceText));
        el('jukugokousei-choices').appendChild(btn);
    });
}

function answerJukugoKouseiQuiz(choiceText) {
    if (state.jukugokousei.answered) return;
    state.jukugokousei.answered = true;

    const { quiz } = state.jukugokousei;
    const isCorrect = checkAnswer(quiz, choiceText);

    const targetIds = [quiz.jukugo['ID'], ...(quiz.jukugo['使用漢字ID'] || [])];
    targetIds.forEach(id => {
        state.progressData = applyAnswer(state.progressData, id, isCorrect);
    });
    persistLocal();

    document.querySelectorAll('#jukugokousei-choices .choice-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === quiz.correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el('jukugokousei-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('jukugokousei-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('jukugokousei-next-btn').style.display = 'inline-block';
}

// ---------- 誤字訂正クイズ（「クイズ」タブの「誤字訂正」ジャンルの中身） ----------

function startGojiTeiseiQuiz() {
    const scoped = getScopedKanjiList();
    const quiz = buildGojiTeiseiQuiz(scoped, getScopedJukugoList(), state.progressData);
    state.gojiteisei = { quiz, answered: false };
    renderGojiTeiseiQuiz();
}

function renderGojiTeiseiQuiz() {
    const { quiz } = state.gojiteisei;
    el('gojiteisei-next-btn').style.display = 'none';
    el('gojiteisei-feedback').textContent = '';

    if (!quiz) {
        el('gojiteisei-question').innerHTML = '<p>この級には出題できる熟語がありません。対象級を切り替えてください。</p>';
        el('gojiteisei-choices').innerHTML = '';
        return;
    }

    el('gojiteisei-question').innerHTML = `
        <p class="quiz-sentence">${renderQuizSentence(quiz.sentence, quiz.wrongWord, quiz.jukugo['ふりがな'])}</p>
        <p>${quiz.questionText}</p>
    `;
    el('gojiteisei-choices').innerHTML = '';
    quiz.choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => answerGojiTeiseiQuiz(choiceText));
        el('gojiteisei-choices').appendChild(btn);
    });
}

function answerGojiTeiseiQuiz(choiceText) {
    if (state.gojiteisei.answered) return;
    state.gojiteisei.answered = true;

    const { quiz } = state.gojiteisei;
    const isCorrect = checkAnswer(quiz, choiceText);

    const targetIds = [quiz.jukugo['ID'], ...(quiz.jukugo['使用漢字ID'] || [])];
    targetIds.forEach(id => {
        state.progressData = applyAnswer(state.progressData, id, isCorrect);
    });
    persistLocal();

    document.querySelectorAll('#gojiteisei-choices .choice-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === quiz.correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el('gojiteisei-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('gojiteisei-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('gojiteisei-next-btn').style.display = 'inline-block';
}

// ---------- 意味・熟語クイズ ----------

function startMeaningQuiz() {
    const scoped = getScopedKanjiList();
    const quiz = buildMeaningQuiz(scoped, getScopedJukugoList(), state.progressData);
    state.meaning = { quiz, answered: false };
    renderMeaningQuiz();
}

function renderMeaningQuiz() {
    const { quiz } = state.meaning;
    el('meaning-next-btn').style.display = 'none';
    el('meaning-feedback').textContent = '';

    if (!quiz) {
        el('meaning-question').innerHTML = '<p>この級にはまだ意味・熟語データがありません。対象級を切り替えてください。</p>';
        el('meaning-choices').innerHTML = '';
        return;
    }

    el('meaning-question').innerHTML = `
        <div class="quiz-kanji">${quiz.type === 'jukugo' ? '' : quiz.kanjiRow['漢字']}</div>
        <p>${quiz.questionText}</p>
    `;
    el('meaning-choices').innerHTML = '';
    quiz.choices.forEach(choiceText => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice-btn';
        btn.textContent = choiceText;
        btn.addEventListener('click', () => answerMeaningQuiz(choiceText));
        el('meaning-choices').appendChild(btn);
    });
}

function answerMeaningQuiz(choiceText) {
    if (state.meaning.answered) return;
    state.meaning.answered = true;

    const { quiz } = state.meaning;
    const isCorrect = checkAnswer(quiz, choiceText);

    // 熟語の空欄補充問題は、熟語自体と使われている各漢字の進捗の両方に反映する
    const targetIds = quiz.type === 'jukugo'
        ? [quiz.jukugo['ID'], ...(quiz.jukugo['使用漢字ID'] || [])]
        : [quiz.kanjiRow['ID']];
    targetIds.forEach(id => {
        state.progressData = applyAnswer(state.progressData, id, isCorrect);
    });
    persistLocal();

    document.querySelectorAll('#meaning-choices .choice-btn').forEach(btn => {
        btn.disabled = true;
        if (btn.textContent === quiz.correctText) btn.classList.add('choice-btn--correct');
        else if (btn.textContent === choiceText) btn.classList.add('choice-btn--wrong');
    });

    el('meaning-feedback').textContent = isCorrect ? '正解！' : `ちがうよ。正解は「${quiz.correctText}」`;
    el('meaning-feedback').className = 'quiz-feedback ' + (isCorrect ? 'quiz-feedback--correct' : 'quiz-feedback--wrong');
    el('meaning-next-btn').style.display = 'inline-block';
}

// ---------- フラッシュカード ----------

function startFlashcardSession() {
    const scoped = getScopedKanjiList();
    const deck = buildFlashcardDeck(scoped, state.progressData, 20);
    state.flashcard = { deck, index: 0, flipped: false };
    renderFlashcard();
}

function renderFlashcard() {
    const { deck, index, flipped } = state.flashcard;
    el('flashcard-restart-btn').style.display = 'none';
    el('flashcard-rate-buttons').style.display = 'none';
    el('flashcard-back').style.display = 'none';

    if (deck.length === 0) {
        el('flashcard-progress').textContent = '';
        el('flashcard-front').innerHTML = '<p>この範囲には出題できる漢字がありません。</p>';
        return;
    }

    if (index >= deck.length) {
        el('flashcard-progress').textContent = `${deck.length} / ${deck.length}`;
        el('flashcard-front').innerHTML = '<p>おつかれさま！このセットは終わりです。</p>';
        el('flashcard-back').style.display = 'none';
        el('flashcard-restart-btn').style.display = 'inline-block';
        return;
    }

    const card = deck[index];
    el('flashcard-progress').textContent = `${index + 1} / ${deck.length}`;
    el('flashcard-front').innerHTML = `<div class="quiz-kanji">${card['漢字']}</div>`;

    if (flipped) {
        const onyomi = card['音読み']?.length ? `音：${card['音読み'].join('、')}` : '';
        const kunyomi = card['訓読み']?.length ? `訓：${card['訓読み'].join('、')}` : '';
        const imi = card['意味'] ? `<p class="flashcard-imi">${card['意味']}</p>` : '';
        el('flashcard-back').innerHTML = `<p>${onyomi}</p><p>${kunyomi}</p>${imi}`;
        el('flashcard-back').style.display = 'block';
        el('flashcard-rate-buttons').style.display = 'flex';
    }
}

function flipFlashcard() {
    if (state.flashcard.index >= state.flashcard.deck.length) return;
    state.flashcard.flipped = true;
    renderFlashcard();
}

function rateFlashcard(known) {
    const { deck, index } = state.flashcard;
    const card = deck[index];
    state.progressData = applyAnswer(state.progressData, card['ID'], known);
    persistLocal();

    state.flashcard.index += 1;
    state.flashcard.flipped = false;
    renderFlashcard();
}

// ---------- 成績 ----------

function renderStats() {
    const scoped  = getScopedKanjiList();
    const summary = summarizeProgress(scoped, state.progressData);
    const weak    = getWeakKanji(scoped, state.progressData).slice(0, 20);

    el('stats-summary').innerHTML = `
        <p class="summary-line">対象：${summary.total}字／学習済み：${summary.attempted}字</p>
        <p class="summary-line">平均正答率：${summary.averageAccuracy !== null ? Math.round(summary.averageAccuracy * 100) + '%' : '－'}</p>
    `;

    el('stats-weak-list').innerHTML = '';
    if (weak.length === 0) {
        el('stats-weak-list').innerHTML = '<li>まだ苦手な漢字はありません（出題数が少ないか、正答率が良好です）。</li>';
        return;
    }
    weak.forEach(({ kanjiRow, accuracy, attempts }) => {
        const li = document.createElement('li');
        li.textContent = `${kanjiRow['漢字']}（${Math.round(accuracy * 100)}% ・ ${attempts}回出題）`;
        el('stats-weak-list').appendChild(li);
    });
}

// ---------- 開発（開発者専用：例文・対象級レビュー） ----------

const JUKUGO_MODES = ['example', 'kyu', 'kousei', 'goji'];

// 現在のモードに応じて「絞り込み後の一覧・全体件数・行の組み立て関数」をまとめて返す。
// example/kyu は熟語（jukugo.json）、okurigana/reading/writing/strokeは漢字（kanjiMaster.json、
// strokeはさらにstrokeOrder.jsonとの突き合わせ）が対象。
function getDevListForMode() {
    const mode = state.dev.mode;
    if (JUKUGO_MODES.includes(mode)) {
        const merged = getMergedJukugoData();
        return { filtered: filterForReview(merged, mode, state.dev.filters), totalCount: merged.length, buildRow: buildJukugoDevRow };
    }
    if (mode === 'okurigana') {
        const rows = flattenOkuriganaEntries(getMergedKanjiData());
        return { filtered: filterOkuriganaForReview(rows, state.dev.filters), totalCount: rows.length, buildRow: buildOkuriganaDevRow };
    }
    if (mode === 'readingExample') {
        const rows = flattenReadingExampleEntries(getMergedKanjiData());
        return { filtered: filterReadingExampleForReview(rows, state.dev.filters), totalCount: rows.length, buildRow: buildReadingExampleDevRow };
    }
    if (mode === 'stroke') {
        const merged = getMergedKanjiData();
        const withStroke = state.strokeData ? merged.filter(k => state.strokeData[k.ID]) : [];
        return { filtered: filterKanjiForReview(withStroke, mode, state.dev.filters), totalCount: withStroke.length, buildRow: buildStrokeDevRow };
    }
    const merged = getMergedKanjiData();
    return { filtered: filterKanjiForReview(merged, mode, state.dev.filters), totalCount: merged.length, buildRow: buildKanjiDevRow };
}

// 2026-09-13追加：現在の画面が筆順データとして何を必要としているかを返す（'small'=10級・9級の軽量版、
// 'main'=残り）。開発タブの筆順レビューは級をまたいで閲覧するため両方必要、クイズ（筆順・画数）は
// 選択中の対象級（state.currentKyu）に応じた分だけで足りる。
function getRequiredStrokeFiles() {
    if (state.dev.mode === 'stroke') return ['small', 'main'];
    return (state.currentKyu === '10級' || state.currentKyu === '9級') ? ['small'] : ['main'];
}

/** 現在の画面に必要な筆順データが、既に読み込み済み（state.strokeDataLoadedFilesに含まれる）かどうか。 */
function hasRequiredStrokeData() {
    return getRequiredStrokeFiles().every(f => state.strokeDataLoadedFiles.has(f));
}

const STROKE_FILE_PATHS = { small: STROKE_ORDER_SMALL_PATH, main: STROKE_ORDER_PATH };

// 筆順データは、現在の画面（クイズの対象級 or 開発タブ）に必要なファイルだけを取得する
// （getRequiredStrokeFiles参照）。複数ファイルにまたがる場合はstate.strokeDataへマージして保持し、
// 一度読み込んだファイルは読み直さない（state.strokeDataLoadedFiles）。取得完了後、その時点で
// まだ該当の画面を見ていれば再描画する。
function ensureStrokeDataLoaded() {
    if (state.strokeDataLoading) return;
    const missing = getRequiredStrokeFiles().filter(f => !state.strokeDataLoadedFiles.has(f));
    if (missing.length === 0) return;

    state.strokeDataLoading = true;
    Promise.all(missing.map(f =>
        fetch(cacheBustedUrl(STROKE_FILE_PATHS[f]))
            .then(res => {
                if (!res.ok) throw new Error(`${STROKE_FILE_PATHS[f]} 読込失敗 (${res.status})`);
                return res.json();
            })
            .then(data => ({ f, data }))
    ))
        .then(results => {
            state.strokeData = state.strokeData || {};
            results.forEach(({ f, data }) => {
                Object.assign(state.strokeData, data);
                state.strokeDataLoadedFiles.add(f);
            });
            state.strokeDataLoading = false;
            if (state.dev.mode === 'stroke') renderDevTab();
            if (state.currentView === 'quiz' && state.quizGenre === 'kakusuu') renderQuizView();
        })
        .catch(err => {
            state.strokeDataLoading = false;
            const message = `筆順データの読み込みに失敗しました：${escapeHtml(err.message)}`;
            if (state.dev.mode === 'stroke') el('dev-list').innerHTML = `<p class="dev-row">${message}</p>`;
            if (state.currentView === 'quiz' && state.quizGenre === 'kakusuu') el('kakusuu-question').innerHTML = `<p>${message}</p>`;
        });
}

function renderDevTab() {
    updateDevSaveButton();
    updateDevFilterVisibility();
    updateReadingExampleSubtabVisibility();

    if (state.dev.mode === 'readingExample' && state.dev.readingExampleSubTab === 'overview') {
        renderReadingExampleOverview();
        return;
    }

    if (state.dev.mode === 'stroke' && !hasRequiredStrokeData()) {
        ensureStrokeDataLoaded();
        el('dev-filter-summary').textContent = '';
        el('dev-page-info').textContent = '';
        el('dev-page-prev-btn').disabled = true;
        el('dev-page-next-btn').disabled = true;
        el('dev-list').innerHTML = '<p class="dev-row">筆順データを読み込み中…（約15MBあります）</p>';
        return;
    }

    const { filtered, totalCount, buildRow } = getDevListForMode();
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.dev.pageSize));
    if (state.dev.page > totalPages) state.dev.page = totalPages;

    el('dev-filter-summary').textContent = `${filtered.length}件（全${totalCount}件中）`;
    el('dev-page-info').textContent = `${state.dev.page} / ${totalPages}ページ`;
    el('dev-page-prev-btn').disabled = state.dev.page <= 1;
    el('dev-page-next-btn').disabled = state.dev.page >= totalPages;

    const pageItems = filtered.slice((state.dev.page - 1) * state.dev.pageSize, state.dev.page * state.dev.pageSize);

    el('dev-list').innerHTML = '';
    if (pageItems.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'dev-row';
        empty.textContent = '条件に一致する項目はありません。';
        el('dev-list').appendChild(empty);
        return;
    }
    pageItems.forEach(entry => el('dev-list').appendChild(buildRow(entry)));

    // HanziWriterはDOMに実際に挿入された要素が必要なため、行の追加が終わってから初期化する
    if (state.dev.mode === 'stroke') {
        pageItems.forEach(entry => initStrokeWriter(entry));
    }
}

// 種別フィルタは熟語（jukugo.json）のみに存在する概念なので、漢字系モードでは隠す。
// kousei（熟語の構成レビュー）・goji（誤字訂正レビュー）は対象が二字熟語のみに固定されるため
// 種別フィルタは不要な代わりに、確信度／視覚類似度フィルタ（構成_確信度／誤字候補_視覚類似度）を表示する。
function updateDevFilterVisibility() {
    el('dev-filter-type-field').style.display = (JUKUGO_MODES.includes(state.dev.mode) && state.dev.mode !== 'kousei' && state.dev.mode !== 'goji') ? '' : 'none';
    el('dev-filter-confidence-field').style.display = (state.dev.mode === 'kousei' || state.dev.mode === 'goji') ? '' : 'none';
    el('dev-filter-confidence-label').textContent = state.dev.mode === 'goji' ? '視覚類似度' : '確信度';
}

// 読み例レビューのサブタブ（一覧／チェック）表示切り替え。他のモードではサブタブ自体を隠し、
// 通常のフィルタ・リスト・ページングをそのまま表示する（従来どおりの挙動）。
// 「一覧」タブでは、進捗はグリッドの色だけで表現するため、ステータス・キーワードの絞り込みと
// 通常のリスト・ページングを隠し、代わりにグリッドを表示する（級の絞り込みだけは「どの級のグリッドを
// 見るか」に使うため表示したままにする）。
function updateReadingExampleSubtabVisibility() {
    const isReadingExample = state.dev.mode === 'readingExample';
    el('reading-example-subtabs').style.display = isReadingExample ? '' : 'none';

    const isOverview = isReadingExample && state.dev.readingExampleSubTab === 'overview';
    el('reading-example-overview').style.display = isOverview ? '' : 'none';
    el('dev-filter-status-field').style.display = isOverview ? 'none' : '';
    el('dev-filter-keyword-field').style.display = isOverview ? 'none' : '';
    el('dev-filter-summary').style.display = isOverview ? 'none' : '';
    el('dev-list').style.display = isOverview ? 'none' : '';
    el('dev-pagination').style.display = isOverview ? 'none' : '';
}

// 読み例レビュー「一覧」タブ：対象級（dev-filter-kyuで選択中。「すべて」の場合はヘッダーの
// 対象級プルダウンと同じ級を使う）の配当漢字を10列グリッドで並べ、読み例の承認状況を色分けする
// （未承認：赤／一部承認：黄／全部承認：緑／読み例が無い字：グレー）。1字クリックで詳細モーダルを開く。
function renderReadingExampleOverview() {
    const kyu = state.dev.filters.kyu !== 'all' ? state.dev.filters.kyu : state.currentKyu;
    const kanjiList = getMergedKanjiData().filter(k => k['級'] === kyu);

    const grid = el('reading-example-grid');
    grid.innerHTML = '';
    kanjiList.forEach(k => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `kanji-overview-cell kanji-overview-cell--${readingExampleStatusOf(k)}`;
        btn.textContent = k['漢字'];
        btn.addEventListener('click', () => openKanjiDetailModal(k['ID']));
        grid.appendChild(btn);
    });
}

// 読み例配列から承認状況（'none'|'red'|'yellow'|'green'）を判定する共通ロジック。
// グリッドのセル色・詳細モーダルの背景色の両方で使う。
function readingExampleStatusOf(kanjiRow) {
    const examples = kanjiRow['読み例'] || [];
    if (examples.length === 0) return 'none';
    const approved = examples.filter(ex => ex['確認状態'] === '承認').length;
    if (approved === 0) return 'red';
    if (approved === examples.length) return 'green';
    return 'yellow';
}

// グリッドの1字をクリックして開く、読み取り専用の漢字詳細モーダル。承認等の編集はここでは行わない
// （ユーザー方針：「一覧」経由のモーダルに承認ボタンは置かず、編集は「チェック」タブで行う）。
// 漢字マスタの基本情報に加え、この字を含む熟語（対象級を問わず、実際に出題されうる＝例文を持つもの全件、
// 読み取り専用）と、読み例（実際の読みクイズと同じrenderQuizSentenceで描画、正解も表示）を並べる。
function openKanjiDetailModal(kanjiId) {
    const k = getMergedKanjiData().find(row => row['ID'] === kanjiId);
    if (!k) return;

    const status = readingExampleStatusOf(k);
    el('kanji-detail-card').className = `kanji-modal-card kanji-modal-card--${status}`;

    const jukugoMatches = getMergedJukugoData().filter(j => (j['使用漢字ID'] || []).includes(kanjiId) && j['例文']);
    const jukugoHtml = jukugoMatches.length
        ? jukugoMatches.map(j => `<span class="dev-status-badge">${escapeHtml(j['語'])}（${escapeHtml(j['読み'])}）</span>`).join(' ')
        : '（該当なし）';

    const examples = k['読み例'] || [];
    const examplesHtml = examples.length
        ? examples.map(ex => `
            <div class="kanji-modal-example">
                <p class="quiz-sentence">${renderQuizSentence(ex['例文'] || '', ex['語'] || '')}</p>
                <div class="kanji-modal-answer">
                    <span class="kanji-modal-answer-text">${escapeHtml(ex['読み'] || '')}</span>
                    <span class="dev-status-badge dev-status-badge--${escapeHtml(ex['確認状態'] || '未確認')}">${escapeHtml(ex['確認状態'] || '未確認')}</span>
                </div>
            </div>
        `).join('')
        : '<p class="dev-row-meaning">（読み例なし）</p>';

    el('kanji-detail-content').innerHTML = `
        <div class="kanji-modal-char">${escapeHtml(k['漢字'] || '')}</div>
        <p class="kanji-modal-line"><strong>音読み：</strong>${escapeHtml((k['音読み'] || []).join('、') || 'ー')}</p>
        <p class="kanji-modal-line"><strong>訓読み：</strong>${escapeHtml((k['訓読み'] || []).join('、') || 'ー')}</p>
        <p class="kanji-modal-line"><strong>部首：</strong>${escapeHtml(k['部首'] || '')}（${escapeHtml(k['部首名'] || '')}）</p>
        <p class="kanji-modal-line"><strong>画数：</strong>${k['画数'] ?? '？'}画</p>
        <p class="kanji-modal-line"><strong>意味：</strong>${escapeHtml(k['意味'] || '（未設定）')}</p>
        <p class="kanji-modal-heading">熟語</p>
        <p class="kanji-modal-line">${jukugoHtml}</p>
        <p class="kanji-modal-heading">読み例（出題される問題）</p>
        ${examplesHtml}
    `;

    el('kanji-detail-modal').style.display = 'flex';
}

function closeKanjiDetailModal() {
    el('kanji-detail-modal').style.display = 'none';
}

function buildDevStatusActions(status, onClickKey) {
    const actions = document.createElement('div');
    actions.className = 'dev-row-actions';

    const statusButtons = document.createElement('div');
    statusButtons.className = 'dev-status-buttons';
    ['承認', '保留', '却下'].forEach(key => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `dev-status-btn dev-status-btn--${key}` + (status === key ? ' dev-status-btn--active' : '');
        btn.textContent = key;
        btn.addEventListener('click', () => onClickKey(status === key ? '未確認' : key)); // 同じボタンをもう一度押すと未確認に戻す
        statusButtons.appendChild(btn);
    });
    actions.appendChild(statusButtons);

    const badge = document.createElement('span');
    badge.className = `dev-status-badge dev-status-badge--${status}`;
    badge.textContent = status;
    actions.appendChild(badge);

    return actions;
}

function buildJukugoDevRow(entry) {
    const { reviewField, contentField } = reviewFieldNames(state.dev.mode);
    const status = entry[reviewField] || '未確認';
    const isDirty = !!state.dev.jukugoEdits[entry.ID];

    const row = document.createElement('div');
    row.className = 'dev-row' + (isDirty ? ' dev-row--dirty' : '');

    const head = document.createElement('div');
    head.className = 'dev-row-head';
    let confidenceBadge = '';
    if (state.dev.mode === 'kousei' && entry['構成_確信度']) {
        confidenceBadge = `<span class="dev-confidence-badge dev-confidence-badge--${escapeHtml(entry['構成_確信度'])}">確信度：${escapeHtml(entry['構成_確信度'])}</span>`;
    } else if (state.dev.mode === 'goji' && entry['誤字候補_視覚類似度']) {
        confidenceBadge = `<span class="dev-confidence-badge dev-confidence-badge--${escapeHtml(entry['誤字候補_視覚類似度'])}">視覚類似度：${escapeHtml(entry['誤字候補_視覚類似度'])}</span>`;
    }
    head.innerHTML = `
        <span><span class="dev-row-word">${escapeHtml(entry['語'] || '')}</span> <span class="dev-row-reading">${escapeHtml(entry['読み'] || '')}</span> ${confidenceBadge}</span>
        <span class="dev-row-tag">${escapeHtml(entry['対象級'] || '')}・${escapeHtml(entry['ID'] || '')}</span>
    `;
    row.appendChild(head);

    const meaning = document.createElement('div');
    meaning.className = 'dev-row-meaning';
    meaning.textContent = entry['意味'] || '（意味未設定）';
    row.appendChild(meaning);

    // 「例文レビュー」は読みクイズ・書取クイズ両方が同じ例文_確認状態を参照して出題するため、
    // 承認・却下の判断材料として両クイズの実際の見え方をrenderQuizSentenceでそのまま描画する
    // （2026-09-06、書取プレビュー追加。2026-09-07、生のテキストのままだったのをrenderQuizSentence
    // 経由に変更：ふりがな＝地の文の高度な漢字のひらがな置き換えが実際のクイズでは効いているのに、
    // レビュー画面では反映されず生の漢字のまま見えていたため、判定基準がずれていた）。
    if (state.dev.mode === 'example' && entry['例文'] && entry['語']) {
        const readingPreview = document.createElement('div');
        readingPreview.className = 'dev-row-meaning';
        readingPreview.innerHTML = `読みクイズでの見え方：${renderQuizSentence(entry['例文'], entry['語'], entry['ふりがな'])}`;
        row.appendChild(readingPreview);

        const writingSentenceRaw = entry['例文'].split(entry['語']).join(entry['読み'] || '');
        const writingPreview = document.createElement('div');
        writingPreview.className = 'dev-row-meaning';
        writingPreview.innerHTML = `書取クイズでの見え方：${renderQuizSentence(writingSentenceRaw, entry['読み'] || '', entry['ふりがな'])}（→ 正解は「${escapeHtml(entry['語'])}」）`;
        row.appendChild(writingPreview);
    }

    if (state.dev.mode === 'goji') {
        const chars = [...(entry['語'] || '')];
        const position = entry['誤字候補_位置'];
        const correctChar = chars[position];
        chars[position] = entry['誤字候補_文字'] || '？';
        const wrongPreview = document.createElement('div');
        wrongPreview.className = 'dev-row-meaning';
        wrongPreview.textContent = `${position + 1}文字目「${correctChar}」を「${entry['誤字候補_文字'] || ''}」に差し替え → 誤字表記「${chars.join('')}」（読み：${entry['誤字候補_読み'] || ''}）`;
        row.appendChild(wrongPreview);
    }

    let contentInput;
    if (state.dev.mode === 'example' || state.dev.mode === 'goji') {
        contentInput = document.createElement('input');
        contentInput.type = 'text';
        contentInput.value = (state.dev.mode === 'goji' ? entry['誤字候補_文字'] : entry['例文']) || '';
        contentInput.placeholder = state.dev.mode === 'goji' ? '（誤字の漢字1字）' : '（例文なし）';
    } else if (state.dev.mode === 'kousei') {
        contentInput = document.createElement('select');
        [['ア', 'ア（同じような意味を重ねる）'], ['イ', 'イ（反対・対応の意味）'], ['ウ', 'ウ（上が下を修飾）'], ['エ', 'エ（下が上の目的語・補語）'], ['オ', 'オ（上が下を打ち消す）']].forEach(([key, label]) => {
            const opt = document.createElement('option');
            opt.value = key;
            opt.textContent = label;
            if (key === entry['構成']) opt.selected = true;
            contentInput.appendChild(opt);
        });
    } else {
        contentInput = document.createElement('select');
        KYU_ORDER.forEach(kyu => {
            const opt = document.createElement('option');
            opt.value = kyu;
            opt.textContent = kyu;
            if (kyu === entry['対象級']) opt.selected = true;
            contentInput.appendChild(opt);
        });
    }
    contentInput.className = 'dev-row-content-input';
    contentInput.addEventListener('change', () => {
        applyJukugoEdit(entry.ID, { [contentField]: contentInput.value });
    });
    row.appendChild(contentInput);

    row.appendChild(buildDevStatusActions(status, (next) => applyJukugoEdit(entry.ID, { [reviewField]: next })));
    return row;
}

// 読み・書きレビュー（kanjiMaster.json、漢字1字単位）の行。
// 「書き」モードは読みタブの逆＝読みを主役に表示し、対応する漢字が正しいかを確認する形式。
function buildKanjiDevRow(entry) {
    const mode = state.dev.mode; // 'reading' | 'writing'
    const reviewField = kanjiReviewFieldName(mode);
    const status = entry[reviewField] || '未確認';
    const isDirty = !!state.dev.kanjiEdits[entry.ID];

    const row = document.createElement('div');
    row.className = 'dev-row' + (isDirty ? ' dev-row--dirty' : '');

    const head = document.createElement('div');
    head.className = 'dev-row-head';
    if (mode === 'writing') {
        const readings = [...(entry['音読み'] || []), ...(entry['訓読み'] || [])].filter(r => r && r !== 'ー');
        head.innerHTML = `
            <span><span class="dev-row-word">${escapeHtml(readings.join('／') || '（読みなし）')}</span> <span class="dev-row-reading">→ ${escapeHtml(entry['漢字'] || '')}</span></span>
            <span class="dev-row-tag">${escapeHtml(entry['級'] || '')}・${escapeHtml(entry['ID'] || '')}</span>
        `;
    } else {
        head.innerHTML = `
            <span><span class="dev-row-word">${escapeHtml(entry['漢字'] || '')}</span></span>
            <span class="dev-row-tag">${escapeHtml(entry['級'] || '')}・${escapeHtml(entry['ID'] || '')}</span>
        `;
    }
    row.appendChild(head);

    if (mode === 'reading') {
        const meaning = document.createElement('div');
        meaning.className = 'dev-row-meaning';
        meaning.textContent = entry['意味'] || '（意味未設定）';
        row.appendChild(meaning);

        const onyomiInput = document.createElement('input');
        onyomiInput.type = 'text';
        onyomiInput.className = 'dev-row-content-input';
        onyomiInput.value = (entry['音読み'] || []).join('、');
        onyomiInput.placeholder = '音読み（読点区切り）';
        onyomiInput.addEventListener('change', () => {
            applyKanjiEdit(entry.ID, { '音読み': onyomiInput.value.split('、').map(s => s.trim()).filter(Boolean) });
        });
        row.appendChild(onyomiInput);

        const kunyomiInput = document.createElement('input');
        kunyomiInput.type = 'text';
        kunyomiInput.className = 'dev-row-content-input';
        kunyomiInput.value = (entry['訓読み'] || []).join('、');
        kunyomiInput.placeholder = '訓読み（読点区切り）';
        kunyomiInput.addEventListener('change', () => {
            applyKanjiEdit(entry.ID, { '訓読み': kunyomiInput.value.split('、').map(s => s.trim()).filter(Boolean) });
        });
        row.appendChild(kunyomiInput);
    }

    row.appendChild(buildDevStatusActions(status, (next) => applyKanjiEdit(entry.ID, { [reviewField]: next })));
    return row;
}

// 送り仮名レビュー（kanjiMaster.json、送り仮名例1件単位。1字に複数件ありうるためflattenOkuriganaEntriesで展開済み）の行。
function buildOkuriganaDevRow(entry) {
    const editKey = `${entry.kanjiId}:${entry.exampleIndex}`;
    const status = entry['確認状態'] || '未確認';
    const isDirty = !!state.dev.okuriganaEdits[editKey];

    const row = document.createElement('div');
    row.className = 'dev-row' + (isDirty ? ' dev-row--dirty' : '');

    const head = document.createElement('div');
    head.className = 'dev-row-head';
    head.innerHTML = `
        <span><span class="dev-row-word">${escapeHtml(entry['漢字'] || '')}</span></span>
        <span class="dev-row-tag">${escapeHtml(entry['級'] || '')}・${escapeHtml(entry.kanjiId || '')}</span>
    `;
    row.appendChild(head);

    const wordInput = document.createElement('input');
    wordInput.type = 'text';
    wordInput.className = 'dev-row-content-input';
    wordInput.value = entry['語'] || '';
    wordInput.placeholder = '語（例：明るい）';
    wordInput.addEventListener('change', () => {
        applyOkuriganaEdit(editKey, { '語': wordInput.value });
    });
    row.appendChild(wordInput);

    const readingInput = document.createElement('input');
    readingInput.type = 'text';
    readingInput.className = 'dev-row-content-input';
    readingInput.value = entry['読み'] || '';
    readingInput.placeholder = '読み（例：あかるい）';
    readingInput.addEventListener('change', () => {
        applyOkuriganaEdit(editKey, { '読み': readingInput.value });
    });
    row.appendChild(readingInput);

    row.appendChild(buildDevStatusActions(status, (next) => applyOkuriganaEdit(editKey, { '確認状態': next })));
    return row;
}

// 読み例レビュー（kanjiMaster.json、単漢字読みクイズ用の例1件単位。flattenReadingExampleEntriesで展開済み）の行。
// ユーザー要望「承認する対象は実際に出題される問題と同じ見た目で、すでに答えが入っている状態にする」を反映し、
// 実際の読みクイズ（renderReadingQuiz）と同じrenderQuizSentenceで例文を描画した上で、
// 読み入力欄（実クイズの#reading-answer-inputと同じ見た目のkana-answer-inputクラス）に正解を初期値として入れて見せる。
// 開発者はこの状態のまま目視で正誤を確認し、必要なら例文・読みを直接編集してから承認／保留／却下する。
function buildReadingExampleDevRow(entry) {
    const editKey = `${entry.kanjiId}:${entry.exampleIndex}`;
    const status = entry['確認状態'] || '未確認';
    const isDirty = !!state.dev.readingExampleEdits[editKey];

    const row = document.createElement('div');
    row.className = 'dev-row' + (isDirty ? ' dev-row--dirty' : '');

    const head = document.createElement('div');
    head.className = 'dev-row-head';
    head.innerHTML = `
        <span><span class="dev-row-word">${escapeHtml(entry['漢字'] || '')}</span></span>
        <span class="dev-row-tag">${escapeHtml(entry['級'] || '')}・${escapeHtml(entry.kanjiId || '')}</span>
    `;
    row.appendChild(head);

    const sentence = document.createElement('p');
    sentence.className = 'quiz-sentence';
    sentence.innerHTML = renderQuizSentence(entry['例文'] || '', entry['語'] || '');
    row.appendChild(sentence);

    const sentenceInput = document.createElement('input');
    sentenceInput.type = 'text';
    sentenceInput.className = 'dev-row-content-input';
    sentenceInput.value = entry['例文'] || '';
    sentenceInput.placeholder = '例文';
    sentenceInput.addEventListener('change', () => {
        applyReadingExampleEdit(editKey, { '例文': sentenceInput.value });
    });
    row.appendChild(sentenceInput);

    const answerInput = document.createElement('input');
    answerInput.type = 'text';
    answerInput.className = 'kana-answer-input dev-row-content-input';
    answerInput.value = entry['読み'] || '';
    answerInput.placeholder = '読み（実際のクイズでユーザーが入力する答え）';
    answerInput.addEventListener('change', () => {
        applyReadingExampleEdit(editKey, { '読み': answerInput.value });
    });
    row.appendChild(answerInput);

    row.appendChild(buildDevStatusActions(status, (next) => applyReadingExampleEdit(editKey, { '確認状態': next })));
    return row;
}

// 筆順レビュー（kanjiMaster.json、漢字1字単位。実データはstrokeOrder.jsonから）の行。
// HanziWriter本体の初期化はDOM挿入後に行うため、ここでは空のcanvas要素を用意するだけ。
function buildStrokeDevRow(entry) {
    const reviewField = '筆順_確認状態';
    const status = entry[reviewField] || '未確認';
    const isDirty = !!state.dev.kanjiEdits[entry.ID];
    const strokeCount = state.strokeData?.[entry.ID]?.strokes?.length ?? '?';

    const row = document.createElement('div');
    row.className = 'dev-row' + (isDirty ? ' dev-row--dirty' : '');

    const head = document.createElement('div');
    head.className = 'dev-row-head';
    head.innerHTML = `
        <span><span class="dev-row-word">${escapeHtml(entry['漢字'] || '')}</span> <span class="dev-row-reading">${strokeCount}画</span></span>
        <span class="dev-row-tag">${escapeHtml(entry['級'] || '')}・${escapeHtml(entry['ID'] || '')}</span>
    `;
    row.appendChild(head);

    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'dev-stroke-canvas-wrap';

    const canvas = document.createElement('div');
    canvas.className = 'dev-stroke-canvas';
    canvas.id = `dev-stroke-canvas-${entry.ID}`;
    canvasWrap.appendChild(canvas);

    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.className = 'secondary-btn dev-stroke-replay-btn';
    replayBtn.textContent = '▶ 筆順を再生';
    canvasWrap.appendChild(replayBtn);

    row.appendChild(canvasWrap);
    row.appendChild(buildDevStatusActions(status, (next) => applyKanjiEdit(entry.ID, { [reviewField]: next })));
    return row;
}

// buildStrokeDevRowで作った空のcanvas要素がDOMに挿入された後に呼ぶ。HanziWriterは
// 要素が実際に存在しないと初期化できないため、renderDevTabの行追加ループとは別パスにしている。
function initStrokeWriter(entry) {
    const canvas = el(`dev-stroke-canvas-${entry.ID}`);
    const charData = state.strokeData?.[entry.ID];
    if (!canvas || !charData || !window.HanziWriter) return;

    const writer = window.HanziWriter.create(canvas, entry['漢字'], {
        width: 110,
        height: 110,
        padding: 5,
        showCharacter: true,
        showOutline: true,
        strokeAnimationSpeed: 1,
        delayBetweenStrokes: 300,
        charDataLoader: (_char, onComplete) => onComplete(charData)
    });

    const replayBtn = canvas.parentElement.querySelector('.dev-stroke-replay-btn');
    if (replayBtn) replayBtn.addEventListener('click', () => writer.animateCharacter());
}

function applyJukugoEdit(id, changes) {
    state.dev.jukugoEdits[id] = { ...(state.dev.jukugoEdits[id] || {}), ...changes };
    saveDevReviewEdits(state.dev.jukugoEdits);
    updateDevSaveButton();
    renderDevTab();
}

function applyKanjiEdit(id, changes) {
    state.dev.kanjiEdits[id] = { ...(state.dev.kanjiEdits[id] || {}), ...changes };
    saveKanjiReviewEdits(state.dev.kanjiEdits);
    updateDevSaveButton();
    renderDevTab();
}

function applyOkuriganaEdit(editKey, changes) {
    state.dev.okuriganaEdits[editKey] = { ...(state.dev.okuriganaEdits[editKey] || {}), ...changes };
    saveOkuriganaReviewEdits(state.dev.okuriganaEdits);
    updateDevSaveButton();
    renderDevTab();
}

function applyReadingExampleEdit(editKey, changes) {
    state.dev.readingExampleEdits[editKey] = { ...(state.dev.readingExampleEdits[editKey] || {}), ...changes };
    saveReadingExampleReviewEdits(state.dev.readingExampleEdits);
    updateDevSaveButton();
    renderDevTab();
}

function updateDevSaveButton() {
    const count = Object.keys(state.dev.jukugoEdits).length
        + Object.keys(state.dev.kanjiEdits).length
        + Object.keys(state.dev.okuriganaEdits).length
        + Object.keys(state.dev.readingExampleEdits).length;
    const btn = el('dev-save-btn');
    btn.disabled = count === 0 || !state.token;
    btn.textContent = count > 0 ? `変更をGitHubに保存（${count}件）` : '変更をGitHubに保存';
    // ボタンがdisabledだとクリックイベント自体が発火せず、押しても何も起きたように見えない
    // （2026-09-07、ユーザー報告）。理由をtitle属性（ホバー時のツールチップ）で常に示しておく。
    if (!state.token) {
        btn.title = '設定タブでGitHub Personal Access Tokenを登録すると保存できます。';
    } else if (count === 0) {
        btn.title = '未保存の変更がありません。開発タブで承認・却下などを行うとここに反映されます。';
    } else {
        btn.title = '';
    }
}

// jukugo.json・kanjiMaster.jsonそれぞれに未保存の編集があれば、両方を独立して保存する。
// 一方が失敗してももう一方の結果には影響しない（失敗した方の編集はローカルに残る）。
async function handleDevSaveClick() {
    if (!state.token) {
        el('dev-status').textContent = '保存には設定タブでGitHub Personal Access Tokenを登録してください。';
        el('dev-status').className = 'dev-status dev-status--error';
        return;
    }
    const jukugoEditCount = Object.keys(state.dev.jukugoEdits).length;
    const kanjiEditCount = Object.keys(state.dev.kanjiEdits).length
        + Object.keys(state.dev.okuriganaEdits).length
        + Object.keys(state.dev.readingExampleEdits).length;
    if (jukugoEditCount === 0 && kanjiEditCount === 0) return;

    // ボタンを即座に無効化・文言変更することで、クリックが確かに受理されたことを同期的に示す
    // （通信が終わるまで待たないと分かる状態変化が無かった、という2026-09-07の報告への対応）。
    // 二重クリックによる多重送信の防止も兼ねる。
    const saveBtn = el('dev-save-btn');
    saveBtn.disabled = true;
    saveBtn.textContent = '保存中…';
    el('dev-status').textContent = `保存中…（${new Date().toLocaleTimeString('ja-JP')}にGitHubへ送信を開始しました）`;
    el('dev-status').className = 'dev-status dev-status--saving';

    const savedParts = [];
    const errorParts = [];

    // try/finallyで囲み、想定外の例外が起きてもボタンが「保存中…」のまま固まったり、
    // 結果が一切表示されないまま終わったりしないようにする（2026-09-07、ユーザー報告への対応。
    // 「保存できたのか分からない」状態が起きる最悪のケースは、こうした無言の失敗だと考えられるため）。
    try {
        if (jukugoEditCount > 0) {
            try {
                const { content, sha } = await fetchFile(state.token, CODE_OWNER, CODE_REPO, JUKUGO_REMOTE_PATH);
                const remoteData = JSON.parse(content);
                const merged = mergeReviewEdits(remoteData, state.dev.jukugoEdits);
                const message = `chore(kanzi): 開発タブから熟語データを更新（${jukugoEditCount}件）`;
                await saveFile(state.token, CODE_OWNER, CODE_REPO, JUKUGO_REMOTE_PATH, JSON.stringify(merged, null, 2), sha, message);

                state.jukugoData = merged;
                state.dev.jukugoEdits = {};
                clearDevReviewEdits();
                savedParts.push(`熟語データ${jukugoEditCount}件`);
            } catch (err) {
                errorParts.push(err.status === 409
                    ? '熟語データ：他の場所で更新されています。「最新のデータを再取得」してから保存し直してください。'
                    : `熟語データの保存に失敗：${err.message || err}`);
            }
        }

        if (kanjiEditCount > 0) {
            try {
                const { content, sha } = await fetchFile(state.token, CODE_OWNER, CODE_REPO, KANJI_MASTER_REMOTE_PATH);
                const remoteData = JSON.parse(content);
                const withKanjiEdits = mergeKanjiReviewEdits(remoteData, state.dev.kanjiEdits);
                const withOkurigana = mergeOkuriganaReviewEdits(withKanjiEdits, state.dev.okuriganaEdits);
                const merged = mergeReadingExampleReviewEdits(withOkurigana, state.dev.readingExampleEdits);
                const message = `chore(kanzi): 開発タブから漢字マスタを更新（${kanjiEditCount}件）`;
                await saveFile(state.token, CODE_OWNER, CODE_REPO, KANJI_MASTER_REMOTE_PATH, JSON.stringify(merged, null, 2), sha, message);

                state.kanjiData = merged;
                state.dev.kanjiEdits = {};
                state.dev.okuriganaEdits = {};
                state.dev.readingExampleEdits = {};
                clearKanjiReviewEdits();
                clearOkuriganaReviewEdits();
                clearReadingExampleReviewEdits();
                savedParts.push(`漢字マスタ${kanjiEditCount}件`);
            } catch (err) {
                errorParts.push(err.status === 409
                    ? '漢字マスタ：他の場所で更新されています。「最新のデータを再取得」してから保存し直してください。'
                    : `漢字マスタの保存に失敗：${err.message || err}`);
            }
        }
    } catch (unexpectedErr) {
        errorParts.push(`予期しないエラーが発生しました：${unexpectedErr.message || unexpectedErr}`);
    } finally {
        const messageParts = [];
        if (savedParts.length > 0) messageParts.push(`GitHubへ保存しました（${savedParts.join('、')}、${new Date().toLocaleString('ja-JP')}）。`);
        if (errorParts.length > 0) messageParts.push(errorParts.join(' '));
        el('dev-status').textContent = messageParts.join(' ') || '保存処理が終了しましたが、結果を判定できませんでした。';
        el('dev-status').className = 'dev-status ' + (errorParts.length > 0 ? 'dev-status--error' : 'dev-status--success');

        updateDevSaveButton();
        renderDevTab();
    }
}

async function handleDevReloadClick() {
    const reloadBtn = el('dev-reload-btn');
    reloadBtn.disabled = true;
    el('dev-status').textContent = '取得中…';
    el('dev-status').className = 'dev-status dev-status--saving';
    try {
        await loadKanjiMaster();
        await loadJukugoMaster();
        // 筆順データ（state.strokeData）は一度読み込むとメモリ上にキャッシュされたままなので、
        // ここで明示的に破棄し、筆順モードを見ていれば即座に取り直す。
        state.strokeData = null;
        state.strokeDataLoadedFiles.clear();
        if (state.dev.mode === 'stroke') ensureStrokeDataLoaded();
        el('dev-status').textContent = `最新のデータを取得しました（未保存の編集は保持されています、${new Date().toLocaleTimeString('ja-JP')}）。`;
        el('dev-status').className = 'dev-status dev-status--success';
        renderDevTab();
    } catch (err) {
        el('dev-status').textContent = `取得に失敗しました：${err.message || err}`;
        el('dev-status').className = 'dev-status dev-status--error';
    } finally {
        reloadBtn.disabled = false;
    }
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// ---------- 設定・データ読込／保存 ----------

async function loadKanjiMaster() {
    const path = RELEASE_BUILD ? KANJI_MASTER_SMALL_PATH : KANJI_MASTER_PATH;
    const res = await fetch(cacheBustedUrl(path));
    if (!res.ok) throw new Error(`${path} 読込失敗 (${res.status})`);
    const data = await res.json();
    // 想定外の確認状態の値（データ破損等）は安全側で「未確認」に正規化する（loadJukugoMasterと同じ考え方）
    data.forEach(entry => {
        if (!REVIEW_STATUSES.includes(entry['読み_確認状態'])) entry['読み_確認状態'] = '未確認';
        if (!REVIEW_STATUSES.includes(entry['書き_確認状態'])) entry['書き_確認状態'] = '未確認';
        (entry['送り仮名例'] || []).forEach(ex => {
            if (!REVIEW_STATUSES.includes(ex['確認状態'])) ex['確認状態'] = '未確認';
        });
    });
    state.kanjiData = data;
}

async function loadJukugoMaster() {
    const path = RELEASE_BUILD ? JUKUGO_MASTER_SMALL_PATH : JUKUGO_MASTER_PATH;
    const res = await fetch(cacheBustedUrl(path));
    if (!res.ok) throw new Error(`${path} 読込失敗 (${res.status})`);
    const data = await res.json();
    // 想定外の確認状態の値（データ破損等）は安全側で「未確認」に正規化する
    data.forEach(entry => {
        if (!REVIEW_STATUSES.includes(entry['例文_確認状態'])) entry['例文_確認状態'] = '未確認';
        if (!REVIEW_STATUSES.includes(entry['対象級_確認状態'])) entry['対象級_確認状態'] = '未確認';
    });
    state.jukugoData = data;
}

async function loadProgressData() {
    const cache = loadCache();
    if (cache) {
        const parsed = parseMarkdown(cache.content);
        state.progressData = parsed.progressData;
        state.sha = cache.sha || null;
    }

    if (!state.token) return;

    try {
        const { content, sha } = await fetchFile(state.token, OWNER, REPO, PATH);
        const parsed = parseMarkdown(content);
        state.progressData = parsed.progressData;
        state.sha = sha;
        saveCache(content, sha);
        setStatus('GitHubから進捗を読み込みました。');
    } catch (err) {
        setStatus(`GitHubからの読込に失敗しました（オフラインのキャッシュを表示中）：${err.message}`);
    }
}

async function handleLoadClick() {
    state.token = el('settings-token-input').value.trim();
    if (state.token) saveToken(state.token);
    setStatus('読み込み中…');
    await loadProgressData();
    switchView('home');
}

async function handleSaveClick() {
    state.token = el('settings-token-input').value.trim();
    if (!state.token) {
        setStatus('保存にはGitHub Personal Access Tokenが必要です。');
        return;
    }
    saveToken(state.token);

    const md = stringifyMarkdown(state.progressData);
    saveCache(md, state.sha || '');

    try {
        setStatus('保存中…');
        const { newSha } = await saveFile(state.token, OWNER, REPO, PATH, md, state.sha);
        state.sha = newSha;
        saveCache(md, newSha);
        setStatus('GitHubへ保存しました。');
    } catch (err) {
        if (err.status === 409) {
            setStatus('他の端末で更新されています。設定タブの「読み込み」で最新化してから、もう一度保存してください。');
        } else {
            setStatus(`保存に失敗しました（進捗はこの端末には保存済みです）：${err.message}`);
        }
    }
}

function setStatus(text) {
    el('settings-status').textContent = text;
}

// Cache Storage API（Service Workerが使っている場合のみ実在する）を消去し、
// キャッシュを無視した状態でページを再読み込みする。「更新したのに反映されない」を
// ブラウザの設定を触らずアプリ内から解消できるようにするためのボタン用ハンドラ。
async function handleClearCacheClick() {
    try {
        if (window.caches) {
            // 同じドメインの他のアプリ（bookの「端末に保存した本」など）のキャッシュを消さないよう、自分の名前で始まるものだけ消す
            const keys = await caches.keys();
            await Promise.all(keys.filter(key => key.startsWith('kanzi-')).map(key => caches.delete(key)));
        }
    } catch (err) {
        // ベストエフォート。失敗しても再読み込みは続行する
    }
    const url = new URL(location.href);
    url.searchParams.set('_cb', Date.now().toString());
    location.href = url.toString();
}

// ---------- 初期化 ----------

function bindEvents() {
    // ===== TOPページ（2026-09-13追加） =====
    el('top-btn-release').addEventListener('click', () => {
        state.rootView = 'release';
        state.release.kyu = null;
        renderRoot();
        switchView('release-title');
    });
    el('top-btn-dev').addEventListener('click', () => {
        state.rootView = 'app';
        renderRoot();
        switchView('dev');
    });
    el('top-btn-settings').addEventListener('click', () => {
        state.rootView = 'app';
        renderRoot();
        switchView('settings');
    });

    // 「← TOP」ボタン（通常ヘッダー・リリースヘッダーの両方）。どちらもTOPページへ戻るだけの同じ処理。
    const goToTop = () => { state.rootView = 'top'; renderRoot(); pushNav(); };
    window.addEventListener('popstate', (e) => { if (e.state) restoreNav(e.state); });
    // ネイティブ（Capacitor）のみ。@capacitor/appはバンドラ無しのためグローバルから参照する。
    const capApp = window.Capacitor?.Plugins?.App;
    if (capApp) {
        capApp.addListener('backButton', ({ canGoBack }) => {
            if (canGoBack) history.back();
            else capApp.exitApp();
        });
    }
    el('app-top-btn').addEventListener('click', goToTop);
    el('release-top-btn').addEventListener('click', goToTop);

    // リリースフロー：タイトル画面の3ボタン（勉強モードのみ実装、試験モード・オプションは開発中）
    el('release-mode-study').addEventListener('click', () => switchView('release-study-kyu'));
    el('release-mode-exam').addEventListener('click', () => switchView('release-comingsoon'));
    el('release-mode-option').addEventListener('click', () => switchView('release-option'));

    // リリースフロー：ハンバーガーメニュー（級→ジャンルの2階層でどこからでも移動できる）
    el('release-hamburger-btn').addEventListener('click', openReleaseDrawer);
    el('release-drawer-close-btn').addEventListener('click', closeReleaseDrawer);
    el('release-drawer').addEventListener('click', (e) => {
        if (e.target === el('release-drawer')) closeReleaseDrawer();
    });

    // 「その他」タブ内（ホーム／意味熟語クイズ／フラッシュカード／成績／設定）のサブナビ切り替え。
    document.querySelectorAll('#other-tabs .nav-btn').forEach(btn => {
        btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    // 級プルダウンには「開発」「その他」も選択肢として含める。10級〜1級を選ぶと常に
    // クイズ画面（対象級に応じたジャンルサブタブ）へ直接遷移し、「その他」を選ぶと
    // 最後に開いていたその他系画面（初回はホーム）へ、「開発」を選ぶと開発タブへ遷移する。
    el('kyu-select').addEventListener('change', (e) => {
        const value = e.target.value;
        if (value === 'dev') {
            switchView('dev');
            return;
        }
        if (value === OTHER_SELECT_VALUE) {
            switchView(state.otherView || 'home');
            return;
        }
        state.currentKyu = value;
        switchView('quiz');
    });

    el('reading-next-btn').addEventListener('click', startReadingQuiz);
    el('reading-submit-btn').addEventListener('click', submitReadingAnswer);
    el('reading-answer-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submitReadingAnswer();
    });
    el('writing-next-btn').addEventListener('click', startWritingQuiz);
    el('kakusuu-next-btn').addEventListener('click', startKakusuuQuiz);
    el('bushu-next-btn').addEventListener('click', startBushuQuiz);
    el('okurigana-next-btn').addEventListener('click', startOkuriganaQuiz);
    el('taigigo-next-btn').addEventListener('click', () => startTaigigoQuiz(state.quizGenre === 'taigigoRuigigo'));
    el('homophone-next-btn').addEventListener('click', startHomophoneQuiz);
    el('jukugotype-next-btn').addEventListener('click', () => startJukugoTypeQuiz(jukugoTypeForGenre(state.quizGenre)));
    el('jukugokousei-next-btn').addEventListener('click', startJukugoKouseiQuiz);
    el('gojiteisei-next-btn').addEventListener('click', startGojiTeiseiQuiz);
    el('meaning-next-btn').addEventListener('click', startMeaningQuiz);

    el('flashcard-card').addEventListener('click', flipFlashcard);
    el('flashcard-again-btn').addEventListener('click', () => rateFlashcard(false));
    el('flashcard-known-btn').addEventListener('click', () => rateFlashcard(true));
    el('flashcard-restart-btn').addEventListener('click', startFlashcardSession);

    el('settings-load-btn').addEventListener('click', handleLoadClick);
    el('settings-save-btn').addEventListener('click', handleSaveClick);
    el('settings-clear-cache-btn').addEventListener('click', handleClearCacheClick);

    document.querySelectorAll('.dev-mode-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.dev.mode = btn.dataset.mode;
            state.dev.page = 1;
            document.querySelectorAll('.dev-mode-btn').forEach(b => b.classList.toggle('dev-mode-btn--active', b === btn));
            renderDevTab();
        });
    });

    document.querySelectorAll('.dev-subtab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.dev.readingExampleSubTab = btn.dataset.subtab;
            document.querySelectorAll('.dev-subtab-btn').forEach(b => b.classList.toggle('dev-subtab-btn--active', b === btn));
            renderDevTab();
        });
    });

    el('kanji-detail-close-btn').addEventListener('click', closeKanjiDetailModal);
    el('kanji-detail-modal').addEventListener('click', (e) => {
        if (e.target === el('kanji-detail-modal')) closeKanjiDetailModal();
    });

    [el('dev-filter-status'), el('dev-filter-kyu'), el('dev-filter-type'), el('dev-filter-confidence')].forEach(sel => {
        sel.addEventListener('change', () => {
            state.dev.filters.status = el('dev-filter-status').value;
            state.dev.filters.kyu = el('dev-filter-kyu').value;
            state.dev.filters.type = el('dev-filter-type').value;
            state.dev.filters.confidence = el('dev-filter-confidence').value;
            state.dev.page = 1;
            renderDevTab();
        });
    });

    let devKeywordTimer = null;
    el('dev-filter-keyword').addEventListener('input', () => {
        clearTimeout(devKeywordTimer);
        devKeywordTimer = setTimeout(() => {
            state.dev.filters.keyword = el('dev-filter-keyword').value.trim();
            state.dev.page = 1;
            renderDevTab();
        }, 200);
    });

    el('dev-page-prev-btn').addEventListener('click', () => {
        if (state.dev.page > 1) { state.dev.page--; renderDevTab(); }
    });
    el('dev-page-next-btn').addEventListener('click', () => {
        const { filtered } = getDevListForMode();
        const totalPages = Math.max(1, Math.ceil(filtered.length / state.dev.pageSize));
        if (state.dev.page < totalPages) { state.dev.page++; renderDevTab(); }
    });

    el('dev-save-btn').addEventListener('click', handleDevSaveClick);
    el('dev-reload-btn').addEventListener('click', handleDevReloadClick);
}

function initDevFilters() {
    KYU_ORDER.forEach(kyu => {
        const opt = document.createElement('option');
        opt.value = kyu;
        opt.textContent = kyu;
        el('dev-filter-kyu').appendChild(opt);
    });
}

// ヘッダーの級プルダウン（#kyu-select）に10級〜1級の選択肢を並べ、末尾に「開発」「その他」を追加する
// （開発タブ・その他タブ群はいずれも独立したnavボタンではなく、この級プルダウンの選択肢として統合している）。
function initKyuSelect() {
    const select = el('kyu-select');
    const kyuList = RELEASE_BUILD ? KYU_ORDER.filter(kyu => RELEASE_KYU_LIST.includes(kyu)) : KYU_ORDER;
    kyuList.forEach(kyu => {
        const opt = document.createElement('option');
        opt.value = kyu;
        opt.textContent = kyu;
        select.appendChild(opt);
    });
    if (!RELEASE_BUILD) {
        const devOpt = document.createElement('option');
        devOpt.value = 'dev';
        devOpt.textContent = '開発';
        select.appendChild(devOpt);
    }
    const otherOpt = document.createElement('option');
    otherOpt.value = OTHER_SELECT_VALUE;
    otherOpt.textContent = 'その他';
    select.appendChild(otherOpt);
    select.value = state.currentKyu;
}

async function init() {
    bindEvents();
    initDevFilters();
    initKyuSelect();

    if (RELEASE_BUILD) {
        // 進捗はLocalStorageのみで扱う初回リリースのため、GitHub PAT入力欄そのものを見せない
        // （05_リリース_ストア申請/README.md「初回リリースのスコープ」参照）。
        el('settings-sync-section').style.display = 'none';
        // 2026-09-14追加：配布ビルドでは一般ユーザーに開発者専用機能（コードリポジトリへの書き込み
        // 権限を要求する開発タブ・GitHub PAT同期欄を含む設定タブ）を見せる導線自体を消す。
        // TOPページの「開発」「設定」ボタンを非表示にし、「リリース」ボタンのみ残す。
        el('top-btn-dev').style.display = 'none';
        el('top-btn-settings').style.display = 'none';
    }

    state.token = loadToken() || '';
    if (state.token) el('settings-token-input').value = state.token;

    try {
        await loadKanjiMaster();
        await loadJukugoMaster();
    } catch (err) {
        setStatus(`漢字データの読込に失敗しました：${err.message}`);
        return;
    }

    state.dev.jukugoEdits = loadDevReviewEdits();
    state.dev.kanjiEdits = loadKanjiReviewEdits();
    state.dev.okuriganaEdits = loadOkuriganaReviewEdits();
    state.dev.readingExampleEdits = loadReadingExampleReviewEdits();
    updateDevSaveButton();

    await loadProgressData();
    if (RELEASE_BUILD) {
        // 2026-09-14追加：配布ビルドでは、一般ユーザーがTOPページの「開発」「設定」ボタンを
        // 誤って（あるいはURL直打ち等で）目にすることが無いよう、TOPページ自体を経由せず
        // 「リリース」フローのタイトル画面から直接起動する（実際に配布する体験そのもの）。
        state.rootView = 'release';
        state.release.kyu = null;
        el('top-btn-release').textContent = 'スタート';
        renderRoot();
        switchView('release-title');
    } else {
        // 2026-09-13変更：開発時は起動直後にいきなりクイズを始めるのではなく、TOPページ
        // （リリース／開発／設定の3ボタン）を起点にする（state.rootViewの初期値は'top'）。
        renderRoot();
    }
    history.replaceState(snapshotNav(), '');
}

init();
