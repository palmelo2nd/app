// [RD-CRYPT][RD-BOOK][RD-SHELF][RD-LEDGER][RD-FIG][RD-NEWS][RD-TABS] 機能の記号（資料はreading/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// readingの「book」（書籍・新聞・講義ノート）。旧bookアプリ（v33）を2026-11-17に移した（brain #1695）。
// JS/CSSを変更した際は、index.html・js/app.js・各modeの?v=Nを同じ値に揃えること（brain/cook等と同じ方式）。
import {
    loadToken, saveToken, loadCache, saveCache, loadImageCache, saveImageCache, clearImageCache,
    loadEncKey, saveEncKey, loadProgress, saveProgress
} from '../modules/storage.js?v=22';
import { fetchFile, saveFile, fetchImageDataUrl, fetchBlob, listDir } from '../modules/github.js?v=22';
import * as offline from '../modules/offline.js?v=22';
import { listShelfEntries, shelfEntrySize, shelfFileCount, refreshShelf, removeShelf, isShelfStale } from '../modules/shelfOffline.js?v=22';
import { deriveKeyBase64, importKey, decryptToText, encryptText, decryptToDataUrl, mergeState, extractState } from '../modules/crypto.js?v=22';
import {
    parseFrontMatter, stringifyBookFile,
    getSortedChapters, getSortedPages, computeProgress
} from '../modules/dataModel.js?v=22';
import { makeDiagramsZoomable } from '../modules/diagramZoom.js?v=22';

// 画面右上の「vバッジ」表示。import.meta.urlはこのモジュール自身の完全URL（?v=N込み）を返すため、
// キャッシュバスティングの値を別途手入力・同期する必要がない（brainと同じ方式）。
const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

// データの取得先（brain #1520）。本は暗号化版（book_dataリポジトリ）だけ。
// 2026-11-19にapp_dataの本（reading/01_book・旧book/）を履歴ごと消したので、従来版への切り替え（?src=app_data）は外した。
// 下の ENCRYPTED が false の分岐は従来版の名残（使わない）。
// 暗号化版では、本文（<書籍ID>.enc）は読むだけで、既読・ハイライト・アーカイブは<書籍ID>.state.encへ書き戻す。
const ENCRYPTED = true;

const OWNER = 'palmelo2nd';
const REPO  = ENCRYPTED ? 'book_data' : 'app_data';
const DATA_DIR = 'reading/01_book';
const BOOKS_PATH = ENCRYPTED ? 'books.enc' : `${DATA_DIR}/books.md`;
const KEYCHECK_PATH = 'keycheck.json';
const bookFilePath = (bookId) => ENCRYPTED ? `${bookId}.enc` : `${DATA_DIR}/${bookId}.md`;
const bookStatePath = (bookId) => `${bookId}.state.enc`;
const bookImagePath = (bookId, filename) => ENCRYPTED ? `${bookId}/images/${filename}.enc` : `${DATA_DIR}/${bookId}/images/${filename}`;
// 端末内キャッシュのキー。暗号化版は従来版と混ざらないよう接頭辞を付け、中身も暗号文のまま保存する
const cacheId = (id) => ENCRYPTED ? `bd_${id}` : id;
const stateCacheId = (bookId) => `bd_state_${bookId}`;

let currentBookData = [];   // books.md由来（一覧のみ）
let bookDetailCache = {};   // 本ID -> { chapterData, pageData, tail, sha }

let selectedBook    = null;
let selectedPages   = [];
let selectedPageIdx = 0;
let activeTab       = 'content'; // 'summary' | 'content'
let hasUnsavedChanges = false;
// マーカーは色ごとに意味を持たせる（on/offではなく「今どの色で引くか」を選ぶ方式）
const MARKER_COLORS = {
    yellow: { label: '黄色', meaning: '後で考察', bg: '#fff3a0' },
    blue:   { label: '青',   meaning: '覚えておくこと', bg: '#bfdbfe' },
    green:  { label: '緑',   meaning: '要点（体系的な抜き出し）', bg: '#bbf7d0' },
    pink:   { label: 'ピンク', meaning: '本文にラインがあるだけ', bg: '#fbcfe8' },
};
let markerColor = null; // null=オフ、それ以外はMARKER_COLORSのキー
let pendingMarkClick = null; // { text, offset, color } クリックしたマーカーの操作バナー表示用

const sidebar = document.getElementById('sidebar');
const content = document.getElementById('content');
const layoutEl = document.querySelector('.layout');

// ===== トークン・ネットワークステータス =====

function getTokenValue() {
    return document.querySelector('.js-token-input')?.value.trim() || '';
}

function setTokenInput(value) {
    const el = document.querySelector('.js-token-input');
    if (el) el.value = value;
}

function setNetworkStatus(html) {
    const el = document.getElementById('network-status-top');
    if (el) el.innerHTML = html;
}

// ===== 暗号化版の鍵（パスフレーズは保存せず、導出した鍵だけを端末に保存する） =====

let cryptoKey = null;

function refreshPassphraseInput() {
    const el = document.querySelector('.js-passphrase-input');
    if (!el) return;
    el.hidden = !ENCRYPTED;
    el.placeholder = loadEncKey() ? 'パスフレーズ（保存済み）' : '本のパスフレーズ（初回のみ）';
}

// 入力欄にパスフレーズがあれば鍵を作り直して保存し、無ければ保存済みの鍵を使う。鍵が用意できなければnull
async function ensureCryptoKey(token, silent) {
    const input = document.querySelector('.js-passphrase-input');
    const passphrase = input?.value || '';
    if (passphrase) {
        try {
            const { content } = await fetchFile(token, OWNER, REPO, KEYCHECK_PATH);
            const keyB64 = await deriveKeyBase64(passphrase, JSON.parse(content));
            saveEncKey(keyB64);
            cryptoKey = await importKey(keyB64);
            input.value = '';
            refreshPassphraseInput();
        } catch (error) {
            console.error(error);
            if (!silent) alert(error.message === 'パスフレーズが違います' ? 'パスフレーズが違います。' : `鍵の確認に失敗しました（${error.message}）。`);
            return null;
        }
    }
    if (!cryptoKey && loadEncKey()) cryptoKey = await importKey(loadEncKey());
    if (!cryptoKey && !silent) alert('本のパスフレーズを入力してから「読込」を押してください。');
    return cryptoKey;
}

// 取得したファイルの中身を平文にする（従来版はそのまま）
async function decodeFile(raw, path) {
    return ENCRYPTED ? decryptToText(cryptoKey, raw, path) : raw;
}

// 本ごとのstate（既読・ハイライト・アーカイブ）の取得。まだ一度も保存していない本はファイルが無い（404）
async function fetchStateFile(token, bookId) {
    try {
        return await fetchFile(token, OWNER, REPO, bookStatePath(bookId));
    } catch (error) {
        if (error.status === 404) return { content: '', sha: null };
        throw error;
    }
}

// 本棚の進捗表示用に、本を開いた・保存した時点の全体進捗だけを平文で覚えておく（暗号化版のみ。3.7節）
// テーマ記事の本と、目印「新着」の付いたふつうの本は、本棚の「新着」「まとめ更新」の印に使う新着の状態も一緒に覚える（brain #-408・#-415）
function rememberProgress(bookId, detail) {
    if (!ENCRYPTED) return;
    const book = currentBookData.find(b => b['ID'] === bookId);
    const news = isThemeBook(book) ? themeNewsOf(detail.pageData) : (book?.['新着'] ? pageNewsOf(detail.pageData) : null);
    saveProgress(bookId, computeProgress(detail.chapterData, detail.pageData).overall, news);
}

// [RD-SHELF] テーマ記事の本の新着（brain #-408）。books.encの欄「新着」（book_data.pyのtheme_newsが書く）と同じ形：
// 記事＝未読の記事のページがあるか／まとめ＝サマリー（1ページ目）が未読か／最後の記事・まとめの更新＝どの版を見た結果かの印
function themeNewsOf(pageData) {
    const pages = getSortedPages(pageData);
    const [summary, ...arts] = pages;
    const lastPage = [...arts].reverse().find(p => (p['記事'] || []).length);
    return {
        '記事': arts.some(p => !p['既読']),
        'まとめ': !!summary && !summary['既読'],
        '最後の記事': lastPage ? (lastPage['記事'].at(-1)['ID'] || '') : '',
        'まとめの更新': summary?.['更新'] || '',
    };
}

// [RD-SHELF] ふつうの本（週1のニュースの本など）の新着（brain #-415）。book_data.pyのpage_newsと同じ形：
// 記事＝未読のページがあるか／最後の記事＝最後のページのID（まとめは使わない）
function pageNewsOf(pageData) {
    const pages = getSortedPages(pageData);
    return { '記事': pages.some(p => !p['既読']), 'まとめ': false, '最後の記事': pages.at(-1)?.['ID'] || '', 'まとめの更新': '' };
}

function isThemeBook(book) {
    return !!book && book['種別'] === 'newspaper-theme';
}

// 本棚のカードに出す印：'新着'／'まとめ更新'／''（テーマの本と、books.encに目印「新着」があるふつうの本。brain #-415）。この端末で開いた版がbooks.encの目印と同じ版（最後の記事・まとめの更新が同じ）なら
// この端末で読んだ結果（未送信を含む）を、違えば（朝の追記・まとめの書き直しのあと、まだ開いていない）目印を使う
function themeShelfMark(book) {
    if (!isThemeBook(book) && !book['新着']) return '';
    const mark = book['新着'];
    const local = loadProgress(book['ID'])?.news;
    const sameVersion = mark && local && mark['最後の記事'] === local['最後の記事'] && mark['まとめの更新'] === local['まとめの更新'];
    const news = (sameVersion || !mark) ? local : mark;
    if (!news) return '';
    return news['記事'] ? '新着' : (news['まとめ'] ? 'まとめ更新' : '');
}

// 画像（図版・表紙）をdata URLで取得する
async function fetchImage(token, bookId, filename) {
    const path = bookImagePath(bookId, filename);
    if (!ENCRYPTED) return fetchImageDataUrl(token, OWNER, REPO, path);
    const { content } = await fetchFile(token, OWNER, REPO, path);
    const mime = /\.jpe?g$/i.test(filename) ? 'image/jpeg' : 'image/png';
    return decryptToDataUrl(cryptoKey, content, path, mime);
}

// ===== books.md（本の一覧）読込 =====

async function loadBooks(token, silent = false) {
    if (!token) { if (!silent) alert('トークンを入力してください'); return; }
    if (ENCRYPTED && !(await ensureCryptoKey(token, silent))) return;

    try {
        const { content: raw } = await fetchFile(token, OWNER, REPO, BOOKS_PATH);
        const text = await decodeFile(raw, BOOKS_PATH);
        currentBookData = parseFrontMatter(text).data.bookData || [];
        saveCache(cacheId('books'), raw, '');
        setNetworkStatus('<span class="status-badge online-badge">オンライン（最新）</span>');
        renderShelf();
        checkSavedBooksForUpdates();
        loadLedger(token);
    } catch (error) {
        console.error(error);
        const cached = loadCache(cacheId('books'));
        if (cached) {
            currentBookData = parseFrontMatter(await decodeFile(cached.content, BOOKS_PATH)).data.bookData || [];
            setNetworkStatus('<span class="status-badge offline-badge">オフライン（未同期）</span>');
            if (!silent) alert('通信できませんでした。デバイス内に一時保存されている前回のデータを表示します。');
            renderShelf();
        } else {
            setNetworkStatus('<span class="status-badge error-badge">読み込み失敗</span>');
            if (!silent) alert(`GitHubからの読み込みに失敗しました（${error.message}）。トークンが「${OWNER}/${REPO}」への読み書き権限を持っているか確認してください。`);
        }
    }
}

document.querySelectorAll('.js-load-btn').forEach(btn => {
    btn.addEventListener('click', () => loadBooks(getTokenValue()));
});

// ===== 本ごとのファイル読込（クリック時に遅延読込・キャッシュ） =====

// 本文と（暗号化版のみ）stateから、従来と同じ形のdetailを組み立てる。shaは書き戻す側のファイルのもの。
// baseStateは読み込んだ時点の既読・マーカー（未送信の変更を他の端末の変更とまとめるときの基準）
async function buildBookDetail(bookId, raw, sha, stateRaw, stateSha) {
    const { data, tail } = parseFrontMatter(await decodeFile(raw, bookFilePath(bookId)));
    const pageData = data.pageData || [];
    if (ENCRYPTED && stateRaw) mergeState(pageData, JSON.parse(await decryptToText(cryptoKey, stateRaw, bookStatePath(bookId))));
    return { chapterData: data.chapterData || [], pageData, tail, sha: ENCRYPTED ? stateSha : sha, baseState: extractState(pageData) };
}

// GitHubから本文と（暗号化版のみ）stateを取る
async function fetchRemoteBook(bookId) {
    const token = getTokenValue();
    const [{ content: raw, sha }, state] = await Promise.all([
        fetchFile(token, OWNER, REPO, bookFilePath(bookId)),
        ENCRYPTED ? fetchStateFile(token, bookId) : Promise.resolve(null),
    ]);
    const detail = await buildBookDetail(bookId, raw, sha, state?.content, state?.sha);
    saveCache(cacheId(bookId), raw, sha);
    if (ENCRYPTED) saveCache(stateCacheId(bookId), state.content, state.sha || '');
    return { raw, sha, state, detail };
}

async function loadBookDetail(bookId) {
    if (bookDetailCache[bookId]) return bookDetailCache[bookId];

    let detail = null;
    try {
        const remote = await fetchRemoteBook(bookId);
        detail = remote.detail;
        refreshOfflineCopy(bookId, detail, remote.raw, remote.sha, remote.state); // 端末に保存した本なら新しい版に差し替える（待たない）
    } catch (error) {
        console.error(error);
        // 圏外など：端末に保存した本 → 一時キャッシュ（LocalStorage）の順に探す
        const saved = await loadOfflineRaw(bookId);
        const cached = saved || (() => {
            const c = loadCache(cacheId(bookId));
            if (!c) return null;
            const cs = ENCRYPTED ? loadCache(stateCacheId(bookId)) : null;
            return { raw: c.content, sha: c.sha, stateRaw: cs?.content, stateSha: cs?.sha || null };
        })();
        if (!cached) {
            alert(`本文の読み込みに失敗しました（${error.message}）。`);
            return { chapterData: [], pageData: [], tail: '', sha: null, baseState: null };
        }
        try {
            detail = await buildBookDetail(bookId, cached.raw, cached.sha, cached.stateRaw, cached.stateSha);
        } catch (decodeError) {
            console.error(decodeError);
            alert('端末に残っている本を開けませんでした（パスフレーズを変えた場合は、電波のある所で開き直してください）。');
            return { chapterData: [], pageData: [], tail: '', sha: null, baseState: null };
        }
    }
    applyPending(bookId, detail);
    bookDetailCache[bookId] = detail;
    rememberProgress(bookId, detail);
    return detail;
}

// ===== 未送信（圏外などで送れていない既読・マーカー）と同期 =====
// 既読・マーカーを変えるたびに端末（LocalStorage）へ「未送信」として残し、「保存」か「すべて同期」でGitHubへ送る。
// 他の端末の変更とは自動でまとめる：この端末で変えた所だけを他の端末の版に重ねる。
// 両方で同じページの既読を違う値にしたときは既読（true）を優先、マーカーは両方の追加を残す（2026-11-07ユーザー判断）。

const pendingKey = (bookId) => `book_pending_${REPO}:${bookId}`;

function loadPending(bookId) {
    try {
        return JSON.parse(localStorage.getItem(pendingKey(bookId)));
    } catch (error) {
        return null;
    }
}

function writePending(bookId, baseState, state) {
    try {
        localStorage.setItem(pendingKey(bookId), JSON.stringify({ baseState, state, updatedAt: new Date().toISOString() }));
    } catch (error) {
        console.warn('未送信の変更を端末に残せませんでした（容量超過の可能性）', error);
    }
}

function clearPending(bookId) {
    localStorage.removeItem(pendingKey(bookId));
}

function pendingBookIds() {
    const prefix = `book_pending_${REPO}:`;
    const ids = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) ids.push(key.slice(prefix.length));
    }
    return ids;
}

// 開いている本の今の既読・マーカーを未送信として残す（入力のたびに呼ばれるので少し待ってまとめる）
let pendingTimer = null;
function schedulePendingSave() {
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(flushPendingSave, 300);
}
function flushPendingSave() {
    clearTimeout(pendingTimer);
    pendingTimer = null;
    if (!selectedBook || !hasUnsavedChanges) return;
    const detail = bookDetailCache[selectedBook['ID']];
    if (detail) writePending(selectedBook['ID'], detail.baseState, extractState(detail.pageData));
}
window.addEventListener('pagehide', flushPendingSave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingSave(); });

function highlightKey(h) {
    return JSON.stringify([highlightTextOf(h), highlightOffsetOf(h) ?? null, highlightColorOf(h)]);
}

// base（この端末で変える前）・local（この端末の今）・remote（GitHubの今）から、送る版を作る
function mergeStates(base, local, remote) {
    base = base || {};
    const out = {
        '既読': { ...(remote['既読'] || {}) },
        'ハイライト': { ...(remote['ハイライト'] || {}) },
        'アーカイブ': { ...(remote['アーカイブ'] || {}) },
    };
    for (const field of ['既読', 'アーカイブ']) {
        for (const [key, value] of Object.entries(local[field] || {})) {
            const before = base[field]?.[key];
            if (value === before) continue;               // この端末では変えていない
            const theirs = remote[field]?.[key];
            out[field][key] = (theirs !== before && theirs !== value) ? !!(value || theirs) : value;
        }
    }
    const pages = new Set([...Object.keys(local['ハイライト'] || {}), ...Object.keys(base['ハイライト'] || {})]);
    for (const order of pages) {
        const before = base['ハイライト']?.[order] || [];
        const mine = local['ハイライト']?.[order] || [];
        const theirs = remote['ハイライト']?.[order] || [];
        const beforeMap = new Map(before.map(h => [highlightKey(h), JSON.stringify(h)]));
        const mineKeys = new Set(mine.map(highlightKey));
        const removed = new Set(before.map(highlightKey).filter(k => !mineKeys.has(k)));
        const changed = mine.filter(h => beforeMap.get(highlightKey(h)) !== JSON.stringify(h)); // 足した・メモを直した
        const changedKeys = new Set(changed.map(highlightKey));
        if (!removed.size && !changed.length) continue;
        out['ハイライト'][order] = [...theirs.filter(h => !removed.has(highlightKey(h)) && !changedKeys.has(highlightKey(h))), ...changed];
    }
    return out;
}

// 読み込んだ本に、この端末の未送信の変更を重ねる
function applyPending(bookId, detail) {
    const pending = loadPending(bookId);
    if (!pending || !detail.baseState) return;
    const merged = mergeStates(pending.baseState, pending.state, detail.baseState);
    mergeState(detail.pageData, merged);
    writePending(bookId, detail.baseState, merged);
}

// GitHubへ書く。暗号化版はstateだけ、従来版は本のファイル全体
async function writeBook(bookId, detail, remote) {
    const token = getTokenValue();
    if (ENCRYPTED) {
        const path = bookStatePath(bookId);
        const raw = await encryptText(cryptoKey, JSON.stringify(extractState(detail.pageData), null, 2), path);
        const { newSha } = await saveFile(token, OWNER, REPO, path, raw, remote.state?.sha || null);
        detail.sha = newSha;
        saveCache(stateCacheId(bookId), raw, newSha);
        return { raw: remote.raw, sha: remote.sha, state: { content: raw, sha: newSha } };
    }
    const path = bookFilePath(bookId);
    const newContent = stringifyBookFile(detail.chapterData, detail.pageData, detail.tail);
    const { newSha } = await saveFile(token, OWNER, REPO, path, newContent, remote.sha);
    detail.sha = newSha;
    saveCache(cacheId(bookId), newContent, newSha);
    return { raw: newContent, sha: newSha, state: null };
}

// 1冊を同期する：GitHubの今の版を取り、未送信があればまとめて送り、端末に保存した本を最新にする。
// 圏外ならエラー（error.statusなし）を投げる。未送信は送れるまで端末に残る
async function syncBook(bookId) {
    const token = getTokenValue();
    if (!token) throw new Error('トークンを入力してください');
    if (ENCRYPTED && !(await ensureCryptoKey(token, true))) throw new Error('パスフレーズを入力してください');
    if (selectedBook?.['ID'] === bookId) flushPendingSave();

    for (let attempt = 0; attempt < 3; attempt++) {
        const remote = await fetchRemoteBook(bookId);
        const { detail } = remote;
        const pending = loadPending(bookId);
        let written = remote;
        if (pending) {
            mergeState(detail.pageData, mergeStates(pending.baseState, pending.state, detail.baseState));
            try {
                written = await writeBook(bookId, detail, remote);
            } catch (error) {
                if (error.status === 409 || error.status === 422) continue; // 取ってから送るまでの間に他の端末が保存した：取り直す
                throw error;
            }
            clearPending(bookId);
            detail.baseState = extractState(detail.pageData);
        }
        await refreshOfflineCopy(bookId, detail, written.raw, written.sha, written.state);
        bookDetailCache[bookId] = detail;
        rememberProgress(bookId, detail);
        if (selectedBook?.['ID'] === bookId) {
            hasUnsavedChanges = false;
            selectedPages = getSortedPages(detail.pageData);
        }
        return { sent: !!pending };
    }
    throw new Error('他の端末の保存と重なり続けたため、送れませんでした');
}

// ===== 保存（トークンのローカル保存＋既読状態などの未保存変更をGitHubへ書き込み） =====

document.querySelectorAll('.js-save-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const token = getTokenValue();
        if (!token) { alert('トークンを入力してください'); return; }
        saveToken(token);

        if (!selectedBook || !hasUnsavedChanges) {
            btn.textContent = '保存しました';
            setTimeout(() => { btn.textContent = '保存'; }, 1200);
            return;
        }

        const book = selectedBook;
        try {
            await syncBook(book['ID']);
            if (selectedBook?.['ID'] === book['ID']) {
                renderContentArea();
                refreshChapterTocProgress();
                renderOfflineBox(book);
            }
            setNetworkStatus('<span class="status-badge online-badge">オンライン（最新）</span>');
            btn.textContent = '保存しました';
            setTimeout(() => { btn.textContent = '保存'; }, 1200);
        } catch (error) {
            console.error(error);
            if (error instanceof TypeError || !navigator.onLine) {
                setNetworkStatus('<span class="status-badge offline-badge">オフライン（未送信あり）</span>');
                alert('通信できなかったため、端末に「未送信」として残しました。電波のある所で「保存」か、本棚の「すべて同期」を押すと送ります。');
            } else {
                alert(`保存に失敗しました（${error.message}）。変更は端末に「未送信」として残っています。`);
            }
        }
    });
});

// ===== キャッシュ更新（brainと同一実装：アプリコードの強制リフレッシュ） =====

document.querySelectorAll('.js-cache-reset-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？')) return;
        try {
            // アプリ本体（reading-shell）だけを消す。端末に保存した本（reading-offline）と他のアプリのキャッシュは残す
            if ('caches' in window) await caches.delete(SHELL_CACHE);
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.filter(r => r.scope.startsWith(new URL('./', location.href).href)).map(r => r.unregister()));
            }
            clearImageCache(); // 図版は差分検知をしないため、ここで手動キャッシュクリアの機会を作っておく
        } catch (error) {
            console.error(error);
        }
        location.href = location.pathname + '?m=book&nocache=' + Date.now();
    });
});

// ===== 端末に保存した本（圏外で読むため。本ごとにユーザーが保存・削除する。自動では消さない） =====
// 保存先はCache Storage「reading-offline」（modules/offline.js）。GitHubから取ったままの形で持ち、暗号化版は暗号文のまま。
// 電波のある所で本を開いたら、新しい版に自動で差し替える（2026-11-07ユーザー判断）。計画：app_data/docs/book/261107_オフライン保存.md

const offlineImageUrls = new Map(); // パス -> 表示用URL（この画面を開いている間だけ）

function findBook(bookId) {
    return currentBookData.find(b => b['ID'] === bookId) || { ID: bookId };
}

// 端末に入れる図版の一覧。表紙は小さいので常に入れ、本文の図版は「図版も含める」のときだけ
function offlineImageNames(book, detail, withImages) {
    const names = [];
    if (book['表紙画像']) names.push(book['表紙画像']);
    if (withImages) (detail.pageData || []).forEach(p => (p['画像'] || []).forEach(n => names.push(n)));
    return [...new Set(names)];
}

// 図版1枚をGitHubから取って端末に入れる。戻り値はバイト数
async function storeOfflineImage(token, bookId, filename) {
    const path = bookImagePath(bookId, filename);
    if (ENCRYPTED) {
        const { content } = await fetchFile(token, OWNER, REPO, path);
        return offline.putText(REPO, path, content);
    }
    return offline.putBlob(REPO, path, await fetchBlob(token, OWNER, REPO, path));
}

async function readOfflineImage(bookId, filename) {
    const path = bookImagePath(bookId, filename);
    if (offlineImageUrls.has(path)) return offlineImageUrls.get(path);
    let url = null;
    if (ENCRYPTED) {
        const text = cryptoKey ? await offline.getText(REPO, path) : null;
        if (text) url = await decryptToDataUrl(cryptoKey, text, path, /\.jpe?g$/i.test(filename) ? 'image/jpeg' : 'image/png');
    } else {
        const blob = await offline.getBlob(REPO, path);
        if (blob) url = URL.createObjectURL(blob);
    }
    if (url) offlineImageUrls.set(path, url);
    return url;
}

// 図版・表紙の表示用URL：端末に保存した本 → 一時キャッシュ（LocalStorage） → GitHub の順
async function getImageSrc(bookId, filename) {
    const path = bookImagePath(bookId, filename);
    const entry = offline.getEntry(REPO, bookId);
    if (entry?.images?.some(i => i.name === filename)) {
        try {
            const url = await readOfflineImage(bookId, filename);
            if (url) return url;
        } catch (error) {
            console.error(error);
        }
    }
    const cached = loadImageCache(path);
    if (cached) return cached;
    const token = getTokenValue();
    if (!token || (ENCRYPTED && !cryptoKey)) {
        const error = new Error('トークンがありません');
        error.code = 'no-token';
        throw error;
    }
    const dataUrl = await fetchImage(token, bookId, filename);
    if (!entry?.withImages) saveImageCache(path, dataUrl);
    return dataUrl;
}

// 圏外のとき：端末に保存した本の本文・stateを読む
async function loadOfflineRaw(bookId) {
    const entry = offline.getEntry(REPO, bookId);
    if (!entry) return null;
    const raw = await offline.getText(REPO, bookFilePath(bookId));
    if (!raw) return null;
    const stateRaw = ENCRYPTED ? await offline.getText(REPO, bookStatePath(bookId)) : null;
    return { raw, sha: entry.sha, stateRaw, stateSha: ENCRYPTED ? (entry.stateSha || null) : null };
}

// 本を端末に保存する。onProgress(done, total) で進み具合を知らせる。戻り値は取れなかった図版の枚数
async function saveBookOffline(book, withImages, onProgress) {
    const bookId = book['ID'];
    const token = getTokenValue();
    if (!token) throw new Error('トークンを入力してください');
    if (ENCRYPTED && !(await ensureCryptoKey(token, false))) throw new Error('パスフレーズを入力してください');
    offline.requestPersist();

    const [{ content: raw, sha }, state] = await Promise.all([
        fetchFile(token, OWNER, REPO, bookFilePath(bookId)),
        ENCRYPTED ? fetchStateFile(token, bookId) : Promise.resolve(null),
    ]);
    const detail = bookDetailCache[bookId] || await loadBookDetail(bookId);
    const names = offlineImageNames(book, detail, withImages);
    const total = names.length + 1;
    onProgress?.(0, total);

    const textBytes = await offline.putText(REPO, bookFilePath(bookId), raw)
        + (ENCRYPTED ? await offline.putText(REPO, bookStatePath(bookId), state.content) : 0);
    onProgress?.(1, total);

    const images = [];
    for (const name of names) {
        try {
            images.push({ name, bytes: await storeOfflineImage(token, bookId, name) });
        } catch (error) {
            console.error(error); // 1枚取れなくても本文は読めるので続ける（次に開いたときに取り直す）
        }
        onProgress?.(images.length + 1, total);
    }
    const prev = offline.getEntry(REPO, bookId);
    if (prev) await removeStaleImages(bookId, prev.images, names);
    offline.setEntry(REPO, bookId, {
        title: book['書名'] || bookId,
        savedAt: new Date().toISOString(),
        sha, stateSha: ENCRYPTED ? (state.sha || '') : null,
        withImages, textBytes,
        imageBytes: images.reduce((sum, i) => sum + i.bytes, 0),
        images,
    });
    return names.length - images.length;
}

async function removeStaleImages(bookId, savedImages, keepNames) {
    const stale = (savedImages || []).filter(i => !keepNames.includes(i.name)).map(i => bookImagePath(bookId, i.name));
    if (stale.length) await offline.removePaths(REPO, stale);
}

// 端末から削除する（GitHub上の本は消えない）
async function removeBookOffline(bookId) {
    const entry = offline.getEntry(REPO, bookId);
    if (!entry) return;
    const paths = [bookFilePath(bookId), ...(ENCRYPTED ? [bookStatePath(bookId)] : []), ...(entry.images || []).map(i => bookImagePath(bookId, i.name))];
    await offline.removePaths(REPO, paths);
    offline.removeEntry(REPO, bookId);
    paths.forEach(p => offlineImageUrls.delete(p));
}

// 電波のある所で本を開いたとき：保存した本が古ければ新しい版に差し替え、増えた図版を取りに行く
async function refreshOfflineCopy(bookId, detail, raw, sha, state) {
    const entry = offline.getEntry(REPO, bookId);
    if (!entry) return false;
    let changed = false;
    try {
        if (entry.sha !== sha) {
            const stateBytes = ENCRYPTED ? new Blob([state.content]).size : 0;
            entry.textBytes = await offline.putText(REPO, bookFilePath(bookId), raw) + stateBytes;
            entry.sha = sha;
            changed = true;
        }
        if (ENCRYPTED && entry.stateSha !== (state.sha || '')) {
            await offline.putText(REPO, bookStatePath(bookId), state.content);
            entry.stateSha = state.sha || '';
            changed = true;
        }
        const token = getTokenValue();
        const names = offlineImageNames(findBook(bookId), detail, entry.withImages);
        const have = new Set((entry.images || []).map(i => i.name));
        for (const name of names.filter(n => !have.has(n))) {
            try {
                entry.images.push({ name, bytes: await storeOfflineImage(token, bookId, name) });
                changed = true;
            } catch (error) {
                console.error(error);
            }
        }
        await removeStaleImages(bookId, entry.images, names);
        entry.images = entry.images.filter(i => names.includes(i.name));
        entry.imageBytes = entry.images.reduce((sum, i) => sum + i.bytes, 0);
        entry.syncedAt = new Date().toISOString();
        if (!offline.getEntry(REPO, bookId)) return false; // 更新中に「端末から削除」された：書き戻さない
        offline.setEntry(REPO, bookId, entry);
    } catch (error) {
        console.error('端末に保存した本の更新に失敗しました', error);
    }
    return changed;
}

// 保存前の容量の目安（GitHubのフォルダ一覧の大きさから。通信2回）
async function estimateBookSize(book, detail) {
    const bookId = book['ID'];
    const token = getTokenValue();
    const [parent, imageDir] = await Promise.all([
        listDir(token, OWNER, REPO, ENCRYPTED ? '' : DATA_DIR),
        listDir(token, OWNER, REPO, ENCRYPTED ? `${bookId}/images` : `${DATA_DIR}/${bookId}/images`),
    ]);
    const textNames = ENCRYPTED ? [`${bookId}.enc`, `${bookId}.state.enc`] : [`${bookId}.md`];
    const text = parent.filter(f => textNames.includes(f.name)).reduce((sum, f) => sum + f.size, 0);
    const sizeOf = (names) => names.reduce((sum, n) => sum + (imageDir.find(f => f.name === (ENCRYPTED ? `${n}.enc` : n))?.size || 0), 0);
    return { text, images: sizeOf(offlineImageNames(book, detail, true)), cover: sizeOf(offlineImageNames(book, detail, false)) };
}

function entrySize(entry) {
    return (entry.textBytes || 0) + (entry.imageBytes || 0);
}

function formatDate(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`;
}

// サイドバー（本を開いたとき）の「端末に保存」欄
async function renderOfflineBox(book) {
    const box = document.getElementById('offline-box');
    if (!box) return;
    const bookId = book['ID'];
    const entry = offline.getEntry(REPO, bookId);

    if (entry) {
        box.innerHTML = `
            <div class="offline-box-status">端末に保存済み・${offline.formatBytes(entrySize(entry))}${entry.withImages ? '' : '（図版なし）'}・${formatDate(entry.syncedAt || entry.savedAt)}</div>
            <button type="button" class="offline-small-btn danger" id="offline-remove-btn">端末から削除</button>
        `;
        document.getElementById('offline-remove-btn').addEventListener('click', async () => {
            if (!confirm(`「${book['書名'] || bookId}」を端末から削除しますか？（GitHub上の本は消えません）`)) return;
            await removeBookOffline(bookId);
            renderOfflineBox(book);
        });
        return;
    }

    box.innerHTML = `
        <button type="button" class="offline-small-btn" id="offline-save-btn">端末に保存</button>
        <label class="offline-box-option"><input type="checkbox" id="offline-with-images" checked> 図版も含める</label>
        <div class="offline-box-status" id="offline-size-text"></div>
    `;
    const sizeText = document.getElementById('offline-size-text');
    const withImagesEl = document.getElementById('offline-with-images');
    let estimate = null;
    const showEstimate = () => {
        if (!estimate) return;
        const imageBytes = withImagesEl.checked ? estimate.images : estimate.cover;
        sizeText.textContent = `保存すると${offline.formatBytes(estimate.text + imageBytes)}（うち図版${offline.formatBytes(imageBytes)}）`;
    };
    withImagesEl.addEventListener('change', showEstimate);
    document.getElementById('offline-save-btn').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        withImagesEl.disabled = true;
        try {
            const missed = await saveBookOffline(book, withImagesEl.checked, (done, total) => {
                sizeText.textContent = `保存中… ${done} / ${total}`;
            });
            if (missed) alert(`図版${missed}枚を取得できませんでした。電波のある所で本を開くと取り直します。`);
        } catch (error) {
            console.error(error);
            alert(`端末に保存できませんでした（${error.message}）。`);
        }
        if (selectedBook?.['ID'] === bookId) renderOfflineBox(book);
    });

    if (!getTokenValue() || !navigator.onLine) return;
    try {
        const detail = await loadBookDetail(bookId);
        estimate = await estimateBookSize(book, detail);
        if (document.getElementById('offline-size-text') === sizeText) showEstimate();
    } catch (error) {
        console.error(error); // 目安が出せなくても保存はできる
    }
}

// 「すべて同期」：端末に保存した本と、未送信がある本を1冊ずつ同期する
async function syncAllBooks() {
    const btn = document.getElementById('offline-sync-all-btn');
    const status = document.getElementById('offline-sync-status');
    const ids = [...new Set([...offline.listEntries(REPO).map(e => e.bookId), ...pendingBookIds()])];
    if (!getTokenValue()) { alert('トークンを入力してください'); return; }
    if (btn) btn.disabled = true;
    let sent = 0;
    const failed = [];
    const shelves = listShelfEntries();
    const total = ids.length + shelves.length;
    for (const [i, bookId] of ids.entries()) {
        if (status) status.textContent = `同期中… ${i + 1} / ${total}`;
        try {
            if ((await syncBook(bookId)).sent) sent++;
            staleBookIds.delete(bookId);
        } catch (error) {
            console.error(error);
            failed.push(findBook(bookId)?.['書名'] || bookId);
            if (error instanceof TypeError || !navigator.onLine) break; // 圏外：残りも送れないので止める
        }
    }
    // dream・rules・log（読むだけなので、変わったファイルを差し替えるだけ）
    for (const [i, e] of shelves.entries()) {
        if (!navigator.onLine) { failed.push(e.title || e.mode); continue; }
        if (status) status.textContent = `同期中… ${ids.length + i + 1} / ${total}`;
        try {
            await refreshShelf(getTokenValue(), e.mode);
            staleShelfModes.delete(e.mode);
        } catch (error) {
            console.error(error);
            failed.push(e.title || e.mode);
        }
    }
    renderShelf();
    const msg = failed.length
        ? `同期できなかったものがあります（${failed.join('、')}）。電波のある所でもう一度押してください。`
        : `${[ids.length || !shelves.length ? `${ids.length}冊` : '', shelves.map(e => e.mode).join('・')].filter(Boolean).join('と')}を最新にしました${sent ? `（未送信${sent}冊を送りました）` : ''}。`;
    const statusAfter = document.getElementById('offline-sync-status');
    if (statusAfter) statusAfter.textContent = msg;
    document.querySelector('#offline-shelf-list details')?.setAttribute('open', '');
    setNetworkStatus(failed.length
        ? '<span class="status-badge offline-badge">オフライン（未送信あり）</span>'
        : '<span class="status-badge online-badge">オンライン（最新）</span>');
}

// 本棚の下の「端末に保存した本」一覧（既定で閉じる）
async function renderOfflineShelfList() {
    const holder = document.getElementById('offline-shelf-list');
    if (!holder) return;
    const entries = offline.listEntries(REPO).sort((a, b) => (a.title || '').localeCompare(b.title || '', 'ja'));
    const shelves = listShelfEntries(); // dream・rules・log（機能ごとにまとめて保存したもの。2026-11-27、brain #-107）
    const total = entries.reduce((sum, e) => sum + entrySize(e), 0) + shelves.reduce((sum, e) => sum + shelfEntrySize(e), 0);
    const pendingCount = pendingBookIds().length;
    const staleCount = entries.filter(e => staleBookIds.has(e.bookId)).length + shelves.filter(e => staleShelfModes.has(e.mode)).length;
    const notes = [staleCount ? `更新あり${staleCount}件` : '', pendingCount ? `未送信${pendingCount}冊` : ''].filter(Boolean).join('・');
    const countText = [entries.length || !shelves.length ? `${entries.length}冊` : '', shelves.map(e => e.mode).join('・')].filter(Boolean).join('＋');
    holder.innerHTML = `
        <details class="offline-panel"${pendingCount || staleCount ? ' open' : ''}>
            <summary>端末に保存した本（${countText}・${offline.formatBytes(total)}）${notes ? `　${notes}` : ''}</summary>
            <div class="offline-panel-actions">
                <button type="button" class="offline-small-btn" id="offline-sync-all-btn"${entries.length || shelves.length || pendingCount ? '' : ' disabled'}>すべて同期</button>
                <span class="offline-panel-note" id="offline-sync-status">電波のある所で押すと、保存した本を最新にし、未送信の既読・マーカーを送ります。</span>
            </div>
            ${entries.length + shelves.length === 0 ? '<p class="offline-panel-note">まだありません。本を開いて、左の「端末に保存」を押すと、圏外でも読めるようになります。dream・rules・logは、それぞれの一覧の上の「まとめて端末に保存」から保存できます。</p>' : `
            <div class="offline-list">
                ${entries.map(e => `
                    <div class="offline-row" data-book-id="${escapeAttr(e.bookId)}">
                        <div class="offline-row-main">
                            <div class="offline-row-title">${escapeHtml(e.title || e.bookId)}</div>
                            <div class="offline-row-meta">${offline.formatBytes(entrySize(e))}（本文${offline.formatBytes(e.textBytes || 0)}・図版${e.withImages ? offline.formatBytes(e.imageBytes || 0) : 'なし'}）・${formatDate(e.syncedAt || e.savedAt)}</div>
                        </div>
                        <button type="button" class="offline-small-btn danger js-offline-remove">削除</button>
                    </div>`).join('')}
                ${shelves.map(e => `
                    <div class="offline-row" data-shelf-mode="${escapeAttr(e.mode)}">
                        <div class="offline-row-main">
                            <div class="offline-row-title">${escapeHtml(e.title || e.mode)}（まとめて）${staleShelfModes.has(e.mode) ? '・更新あり' : ''}</div>
                            <div class="offline-row-meta">${offline.formatBytes(shelfEntrySize(e))}（${shelfFileCount(e)}ファイル）・${formatDate(e.syncedAt || e.savedAt)}</div>
                        </div>
                        <button type="button" class="offline-small-btn danger js-offline-shelf-remove">削除</button>
                    </div>`).join('')}
            </div>`}
            <p class="offline-panel-note" id="offline-usage"></p>
        </details>
    `;
    holder.querySelectorAll('.js-offline-remove').forEach(btn => {
        btn.addEventListener('click', async () => {
            const bookId = btn.closest('.offline-row').dataset.bookId;
            const entry = offline.getEntry(REPO, bookId);
            const note = loadPending(bookId) ? '未送信の既読・マーカーは削除せずに残します。' : '';
            if (!confirm(`「${entry?.title || bookId}」を端末から削除しますか？（GitHub上の本は消えません）${note}`)) return;
            await removeBookOffline(bookId);
            renderShelf();
            document.querySelector('#offline-shelf-list details')?.setAttribute('open', '');
        });
    });
    holder.querySelectorAll('.js-offline-shelf-remove').forEach(btn => {
        btn.addEventListener('click', async () => {
            const mode = btn.closest('.offline-row').dataset.shelfMode;
            const entry = listShelfEntries().find(e => e.mode === mode);
            if (!confirm(`「${entry?.title || mode}」を端末から削除しますか？（GitHub上のデータは消えません）`)) return;
            await removeShelf(mode);
            staleShelfModes.delete(mode);
            renderShelf();
            document.querySelector('#offline-shelf-list details')?.setAttribute('open', '');
        });
    });
    document.getElementById('offline-sync-all-btn')?.addEventListener('click', syncAllBooks);
    const usage = await offline.storageEstimate();
    const usageEl = document.getElementById('offline-usage');
    if (usage && usageEl) usageEl.textContent = `この端末でアプリが使っている容量：${offline.formatBytes(usage.usage)}（使える上限の目安${offline.formatBytes(usage.quota)}）`;
}

// ===== 本棚（複数の本をカード一覧で表示する入口画面） =====

function renderShelf() {
    // 開いていた本の進み具合（読んだ所）を覚え直してから戻る。テーマの本の「新着」は読み終えたらその場で消える（brain #-408）
    if (selectedBook && bookDetailCache[selectedBook['ID']]) rememberProgress(selectedBook['ID'], bookDetailCache[selectedBook['ID']]);
    selectedBook = null;
    layoutEl?.classList.add('shelf-mode');
    sidebar.innerHTML = '<p class="placeholder">本を選ぶと、ここに章一覧が表示されます。</p>';

    if (currentBookData.length === 0) {
        content.innerHTML = '<p class="placeholder">まだ本が登録されていません。</p>';
        return;
    }

    content.innerHTML = `
        <h2 class="shelf-title">本棚</h2>
        <div id="shelf-groups"></div>
        <div id="book-ledger"></div>
        <div id="offline-shelf-list"></div>
    `;
    const groupsEl = document.getElementById('shelf-groups');

    // 分類（books.mdの「分類」欄）ごとに見出しで区切り、見出しごとにたためるようにする（brain #-109）。
    // 分類の並びはSHELF_CATEGORIES、載っていない分類は後ろ、分類の無い本は「その他」。分類の中は登録順
    const collapsed = loadShelfCollapsed();
    const groups = new Map();
    for (const book of currentBookData) {
        const cat = book['分類'] || 'その他';
        if (!groups.has(cat)) groups.set(cat, []);
        groups.get(cat).push(book);
    }
    const cats = [...groups.keys()].sort((a, b) => shelfCategoryRank(a) - shelfCategoryRank(b));
    for (const cat of cats) {
        const books = groups.get(cat);
        const section = document.createElement('details');
        section.className = 'shelf-group';
        section.open = !collapsed.includes(cat); // 最初はすべて開く。たたんだ状態は端末ごとに覚える
        section.innerHTML = `<summary class="shelf-group-title">${escapeHtml(cat)}<span class="shelf-group-count">${books.length}冊</span></summary><div class="shelf-grid"></div>`;
        section.addEventListener('toggle', () => saveShelfCollapsed(cat, !section.open));
        groupsEl.appendChild(section);
        appendShelfCards(section.querySelector('.shelf-grid'), books);
    }
    renderLedger();
    renderOfflineShelfList();
}

// ===== [RD-LEDGER] 本の台帳の表（済み・順番待ち。brain #-226） =====
// 正本は編集部の office/book/台帳.md。readingの写し（app_dataの reading/04_log/l04_本の台帳.md。reading_copy.pyが5分おきに作る）を読み、
// 「## 本棚（書き写し済み）」「## 順番待ち（…）」の2ページのMarkdownの表を出す。書き込みはしない
const LEDGER_REPO = 'app_data';
const LEDGER_PATH = 'reading/04_log/l04_本の台帳.md';
const LEDGER_OPEN_KEY = 'book_ledger_open'; // 開いている表（'done'・'queue'）。最初は閉じる
let ledgerData = null; // { done:{head,rows}, queue:{head,rows}, copied }

async function loadLedger(token) {
    try {
        const { content, sha } = await fetchFile(token, OWNER, LEDGER_REPO, LEDGER_PATH);
        saveCache('ledger', content, sha);
        ledgerData = parseLedger(content);
    } catch (error) {
        console.error(error); // 通信できないときは前回の写し（renderLedgerがキャッシュを読む）
    }
    if (!selectedBook) renderLedger();
}

function parseLedger(text) {
    const pages = parseFrontMatter(text).data.pageData || [];
    const find = (prefix) => pages.find(p => String(p['表示ページ'] || '').startsWith(prefix));
    const copied = (find('本棚')?.['本文'] || '').match(/写しの作成 ([\d-]+ [\d:]+)/)?.[1] || '';
    return { done: parseMdTable(find('本棚')?.['本文']), queue: parseMdTable(find('順番待ち')?.['本文']), copied };
}

// Markdownの表（最初の見出し行＋区切り行のあとの「|」で始まる行）を { head, rows } にする。表が途中で空行で切れても続けて読む
function parseMdTable(body) {
    const out = { head: [], rows: [] };
    if (!body) return out;
    const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim().replace(/`/g, ''));
    for (const line of body.split('\n')) {
        if (!line.trim().startsWith('|')) continue;
        const cells = cellsOf(line);
        if (cells.every(c => /^:?-{3,}:?$/.test(c))) continue; // 区切り行
        if (!out.head.length) { out.head = cells; continue; }
        if (cells.join('|') === out.head.join('|')) continue; // 見出し行の繰り返し
        out.rows.push(cells);
    }
    return out;
}

function renderLedger() {
    const el = document.getElementById('book-ledger');
    if (!el) return;
    if (!ledgerData) {
        const cached = loadCache('ledger');
        if (cached) { try { ledgerData = parseLedger(cached.content); } catch (e) { console.error(e); } }
    }
    if (!ledgerData) { el.innerHTML = ''; return; }
    let open = [];
    try { open = JSON.parse(localStorage.getItem(LEDGER_OPEN_KEY)) || []; } catch { open = []; }
    // 済みは番号・旧番号・書名・分野・状態、順番待ちは順・書名・備考を出す（F:の場所は出さない）
    const sections = [
        { key: 'done', title: '本の台帳：済み（書き写し済み）', table: ledgerData.done, cols: ['番号', '旧番号', '書名', '分野', '状態'] },
        { key: 'queue', title: '本の台帳：順番待ち', table: ledgerData.queue, cols: ['順', '書名', '備考'] },
    ];
    el.innerHTML = '';
    for (const sec of sections) {
        const idx = sec.cols.map(c => sec.table.head.indexOf(c)).filter(i => i >= 0);
        const details = document.createElement('details');
        details.className = 'shelf-group ledger-group';
        details.open = open.includes(sec.key);
        const rowsHtml = sec.table.rows.map(r => `<tr>${idx.map(i => `<td>${escapeHtml(r[i] || '')}</td>`).join('')}</tr>`).join('');
        details.innerHTML = `
            <summary class="shelf-group-title">${escapeHtml(sec.title)}<span class="shelf-group-count">${sec.table.rows.length}冊</span></summary>
            <div class="ledger-table-wrap"><table class="ledger-table">
                <thead><tr>${idx.map(i => `<th>${escapeHtml(sec.table.head[i])}</th>`).join('')}</tr></thead>
                <tbody>${rowsHtml || `<tr><td colspan="${idx.length || 1}">（なし）</td></tr>`}</tbody>
            </table></div>
            <p class="ledger-note">編集部の台帳（office/book/台帳.md）の写し${ledgerData.copied ? `（${escapeHtml(ledgerData.copied)}時点）` : ''}。台帳を書き換えると5分ほどで追いつきます</p>
        `;
        details.addEventListener('toggle', () => {
            const set = new Set(open);
            if (details.open) set.add(sec.key); else set.delete(sec.key);
            open = [...set];
            try { localStorage.setItem(LEDGER_OPEN_KEY, JSON.stringify(open)); } catch { /* 覚えられなくても表示は続ける */ }
        });
        el.appendChild(details);
    }
}

const SHELF_CATEGORIES = ['新聞', 'テーマ記事', '学習', '調査と情報収集', '記録']; // テーマ記事は2026-12-08、brain #-406（1テーマ1冊）
const SHELF_COLLAPSED_KEY = 'book_shelf_collapsed';

function shelfCategoryRank(cat) {
    const i = SHELF_CATEGORIES.indexOf(cat);
    return i >= 0 ? i : (cat === 'その他' ? SHELF_CATEGORIES.length + 1 : SHELF_CATEGORIES.length);
}

function loadShelfCollapsed() {
    try {
        const v = JSON.parse(localStorage.getItem(SHELF_COLLAPSED_KEY));
        return Array.isArray(v) ? v : [];
    } catch { return []; }
}

function saveShelfCollapsed(cat, isCollapsed) {
    try {
        const set = new Set(loadShelfCollapsed());
        if (isCollapsed) set.add(cat); else set.delete(cat);
        localStorage.setItem(SHELF_COLLAPSED_KEY, JSON.stringify([...set]));
    } catch { /* 保存できなくても表示は続ける */ }
}

function appendShelfCards(grid, shelfBooks) {
    for (const book of shelfBooks) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'shelf-card';
        card.dataset.bookId = book['ID'];
        card.innerHTML = `
            <div class="shelf-card-cover">
                <span class="shelf-card-cover-placeholder">${escapeHtml((book['書名'] || book['ID'])[0] || '?')}</span>
            </div>
            <div class="shelf-card-info">
                <div class="shelf-card-title">${escapeHtml(book['書名'] || book['ID'])}</div>
                <div class="shelf-card-meta">${escapeHtml([book['著者'], book['ステータス']].filter(Boolean).join(' ・ '))}</div>
                <div class="progress-bar-track"><div class="progress-bar-fill" style="width:0%"></div></div>
                <span class="shelf-card-progress-text">読込中…</span>
                ${shelfBadgesHtml(book)}
            </div>
        `;
        card.addEventListener('click', () => openBook(book, null));
        grid.appendChild(card);
        fillShelfCardProgress(book); // ネットワーク通信なし・デバイス内キャッシュのみを見て即座に埋める
        if (book['表紙画像']) loadShelfCardCover(book); // 表紙は初回のみ通信、以後はキャッシュ
    }
}

// 本棚カードの小さな印：テーマ記事・ニュースの本の新着・まとめ更新／端末に保存済み／更新あり（GitHubの方が新しい）／未送信あり
function shelfBadgesHtml(book) {
    const bookId = book['ID'];
    const badges = [];
    const themeMark = themeShelfMark(book);
    if (themeMark) badges.push(`<span class="offline-saved-badge theme-news-badge">${themeMark}</span>`);
    if (offline.getEntry(REPO, bookId)) badges.push(staleBookIds.has(bookId) ? '<span class="offline-saved-badge stale">端末に保存済み・更新あり</span>' : '<span class="offline-saved-badge">端末に保存済み</span>');
    if (loadPending(bookId)) badges.push('<span class="offline-saved-badge stale">未送信あり</span>');
    return badges.join(' ');
}

// 読込のあと：端末に保存した本のうち、GitHubの方が新しくなっている本を調べる（フォルダ一覧1回）
const staleBookIds = new Set();
const staleShelfModes = new Set(); // dream・rules・logで、GitHubの方が新しいファイルがあるもの
async function checkSavedShelvesForUpdates() {
    const shelves = listShelfEntries();
    if (!shelves.length || !getTokenValue()) return;
    let changed = false;
    for (const e of shelves) {
        try {
            const stale = await isShelfStale(getTokenValue(), e.mode);
            if (stale !== staleShelfModes.has(e.mode)) changed = true;
            if (stale) staleShelfModes.add(e.mode); else staleShelfModes.delete(e.mode);
        } catch (error) {
            console.error(error);
            return;
        }
    }
    if (changed && !selectedBook) renderShelf();
}
async function checkSavedBooksForUpdates() {
    checkSavedShelvesForUpdates();
    const entries = offline.listEntries(REPO);
    if (!entries.length || !getTokenValue()) return;
    try {
        const files = await listDir(getTokenValue(), OWNER, REPO, ENCRYPTED ? '' : DATA_DIR);
        const shaOf = (name) => files.find(f => f.name === name)?.sha;
        staleBookIds.clear();
        for (const e of entries) {
            const textSha = shaOf(ENCRYPTED ? `${e.bookId}.enc` : `${e.bookId}.md`);
            const stateSha = ENCRYPTED ? (shaOf(`${e.bookId}.state.enc`) || '') : null;
            if ((textSha && textSha !== e.sha) || (ENCRYPTED && stateSha !== (e.stateSha || ''))) staleBookIds.add(e.bookId);
        }
        if (!selectedBook) renderShelf();
    } catch (error) {
        console.error(error);
    }
}

// 表紙画像（books.mdの任意フィールド「表紙画像」＝ファイル名）をbook/<書籍ID>/images/配下から取得して表示する。
// ページ内図版（loadPageImages）と同じgetImageSrc（端末に保存した本→一時キャッシュ→GitHub）を使う。
async function loadShelfCardCover(book) {
    try {
        const src = await getImageSrc(book['ID'], book['表紙画像']);
        const cover = content.querySelector(`.shelf-card[data-book-id="${CSS.escape(book['ID'])}"] .shelf-card-cover`);
        if (cover) cover.innerHTML = `<img src="${src}" alt="表紙">`;
    } catch (error) {
        // プレースホルダーのまま（トークン未入力・圏外など。表紙が無くても本棚として成立するため、エラー表示はしない）
        if (error.code !== 'no-token') console.error(error);
    }
}

// 本棚の進捗表示は、本を開くまでネットワーク通信を発生させないよう、
// デバイス内キャッシュ（loadCache）のみを参照する。最新状態とズレていてもよい（本人合意事項）。
// 一度も開いたことがない本・別端末での更新が反映されていない場合は「-」表示になる。
function fillShelfCardProgress(book) {
    const card = content.querySelector(`.shelf-card[data-book-id="${CSS.escape(book['ID'])}"]`);
    if (!card) return;

    const cached = ENCRYPTED ? null : loadCache(book['ID']);
    const remembered = ENCRYPTED ? loadProgress(book['ID']) : null;
    if (!cached && !remembered) {
        card.querySelector('.shelf-card-progress-text').textContent = '未読込（開くと表示されます）';
        return;
    }

    try {
        // 暗号化版は本文キャッシュを復号せず、開いた・保存した時点の進捗（rememberProgress）を出す
        const overall = remembered || (() => {
            const { data } = parseFrontMatter(cached.content);
            return computeProgress(data.chapterData || [], data.pageData || []).overall;
        })();
        const percent = overall.total > 0 ? Math.round((overall.read / overall.total) * 100) : 0;
        card.querySelector('.progress-bar-fill').style.width = `${percent}%`;
        card.querySelector('.shelf-card-progress-text').textContent = progressCellText(overall.total, overall.read);
    } catch (error) {
        console.error(error);
        card.querySelector('.shelf-card-progress-text').textContent = '-';
    }
}

// ===== 選択中の本のサイドバー（本棚へ戻るボタン＋章一覧） =====

function renderBookSidebarShell(book) {
    sidebar.innerHTML = `
        <button type="button" class="shelf-back-btn" id="shelf-back-btn">← 本棚</button>
        <div class="book-block">
            <div class="book-title">${escapeHtml(book['書名'] || book['ID'])}</div>
            <div class="book-meta">${escapeHtml([book['著者'], book['ステータス']].filter(Boolean).join(' ・ '))}</div>
            <div class="offline-box" id="offline-box"></div>
            <details class="chapter-toc"${isNewspaperBook(book) ? ' open' : ''}>
                <summary class="chapter-toc-summary">目次<span class="chapter-toc-progress" id="chapter-toc-progress"></span></summary>
                <div class="chapter-holder" data-book-id="${escapeAttr(book['ID'])}"></div>
            </details>
        </div>
    `;
    document.getElementById('shelf-back-btn').addEventListener('click', renderShelf);
}

// 目次（expander）の見出し横に「既読n/全n」を表示する。selectedBookのキャッシュ済みデータ（メモリ内）を
// そのまま見るだけなので通信は発生せず、チェックボックス操作の都度呼んでも軽い。
function refreshChapterTocProgress() {
    const progressEl = document.getElementById('chapter-toc-progress');
    if (!progressEl || !selectedBook) return;
    const detail = bookDetailCache[selectedBook['ID']];
    if (!detail) return;
    const { overall, chapters } = computeProgress(detail.chapterData, detail.pageData);
    progressEl.textContent = `　${overall.read} / ${overall.total} 既読`;

    const holder = sidebar.querySelector(`.chapter-holder[data-book-id="${CSS.escape(selectedBook['ID'])}"]`);
    holder?.querySelectorAll('.chapter-item').forEach((btn) => {
        const stat = chapters[Number(btn.dataset.chapterIndex)];
        const done = !!stat && stat.total > 0 && stat.read === stat.total;
        btn.classList.toggle('chapter-item-done', done);
    });
}

async function renderChapterList(book) {
    const holder = sidebar.querySelector(`.chapter-holder[data-book-id="${CSS.escape(book['ID'])}"]`);
    if (!holder) return;

    const detail = await loadBookDetail(book['ID']);
    const chapters = getSortedChapters(detail.chapterData);
    const pages = getSortedPages(detail.pageData);

    refreshChapterTocProgress();

    holder.innerHTML = '';
    if (chapters.length === 0 && pages.length > 0) {
        const hint = document.createElement('div');
        hint.className = 'book-meta';
        hint.textContent = `（章の区切りは未登録。全${pages.length}ページ）`;
        holder.appendChild(hint);
        return;
    }

    const { chapters: chapterStats } = computeProgress(detail.chapterData, detail.pageData);

    chapters.forEach((chapter, chapterIdx) => {
        const btn = document.createElement('button');
        btn.className = 'chapter-item';
        btn.dataset.chapterIndex = String(chapterIdx);
        const stat = chapterStats[chapterIdx];
        if (stat && stat.total > 0 && stat.read === stat.total) {
            btn.classList.add('chapter-item-done');
        }
        btn.textContent = chapter['章タイトル'];
        btn.addEventListener('click', () => {
            const idx = pages.findIndex(p => (p['順序'] || 0) >= (chapter['開始順序'] || 0));
            activeTab = 'content';
            openBook(book, idx >= 0 ? idx : 0);
        });
        holder.appendChild(btn);
    });
}

async function openBook(book, pageIdx = null) {
    if (selectedBook?.['ID'] !== book['ID']) {
        hasUnsavedChanges = false; // 別の本に切り替える時だけリセット（同じ本の章ジャンプ等では保持する）
        pendingMarkClick = null;
        editingHighlight = null;
    }
    selectedBook = book;
    layoutEl?.classList.remove('shelf-mode');
    content.innerHTML = '<p class="loading">読み込み中...</p>';
    renderBookSidebarShell(book);

    const detail = await loadBookDetail(book['ID']);
    if (selectedBook?.['ID'] !== book['ID']) return; // 読み込み中に別の本・本棚へ移った
    if (loadPending(book['ID'])) markUnsaved(); // 前に付けた未送信の既読・マーカーがある
    selectedPages = getSortedPages(detail.pageData);
    if (pageIdx === null || pageIdx === undefined) {
        // 本棚からの新規オープン時は、完了チェックがついていない先頭ページから再開する（章ジャンプ時はpageIdxが明示指定されるのでここは通らない）
        const firstUnreadIdx = selectedPages.findIndex(p => !p['既読']);
        pageIdx = firstUnreadIdx >= 0 ? firstUnreadIdx : 0;
    }
    selectedPageIdx = Math.min(Math.max(pageIdx, 0), Math.max(selectedPages.length - 1, 0));
    renderContentArea();
    renderChapterList(book);
    renderOfflineBox(book);
}

// ===== コンテンツ領域（上部タブ：サマリー／本文／TIPS／要点／QA） =====

const TABS = [
    { key: 'summary', label: 'サマリー', render: renderSummaryView },
    { key: 'content', label: '本文',     render: renderPageView },
    { key: 'tips',    label: 'TIPS',    render: () => renderMarkerListView('yellow', 'tips') },
    { key: 'points',  label: '要点',    render: () => renderMarkerListView('green', 'points') },
    { key: 'qa',      label: 'QA',      render: () => renderMarkerListView('blue', 'qa') },
];

function renderContentArea() {
    if (!selectedBook) {
        content.innerHTML = '<p class="placeholder">左の一覧から本を選んでください。</p>';
        return;
    }

    content.innerHTML = `
        <div class="content-tabs">
            ${TABS.map(t => `<button type="button" class="content-tab-btn ${activeTab === t.key ? 'active' : ''}" data-tab="${t.key}">${t.label}</button>`).join('')}
        </div>
        <div class="content-tab-body" id="content-tab-body"></div>
    `;

    document.querySelectorAll('.content-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => { activeTab = btn.dataset.tab; renderContentArea(); });
    });

    const tab = TABS.find(t => t.key === activeTab) || TABS[1];
    tab.render();
}

// ===== サマリー：全体／章ごとの既読進捗バー =====

function progressBarHtml(label, total, read) {
    const percent = total > 0 ? Math.round((read / total) * 100) : 0;
    return `
        <div class="progress-row">
            <div class="progress-label">${label}<span class="progress-count">${read} / ${total}（${percent}%）</span></div>
            <div class="progress-bar-track"><div class="progress-bar-fill" style="width:${percent}%"></div></div>
        </div>
    `;
}

function progressCellText(total, read) {
    const percent = total > 0 ? Math.round((read / total) * 100) : 0;
    return `${read} / ${total}（${percent}%）`;
}

function renderSummaryView() {
    const holder = document.getElementById('content-tab-body');
    const detail = bookDetailCache[selectedBook['ID']];
    const { overall, chapters } = computeProgress(detail.chapterData, detail.pageData);

    let html = `<h2 class="summary-title">${selectedBook['書名']}</h2>`;
    html += progressBarHtml('全体', overall.total, overall.read);

    const checks = collectCheckMarks(selectedPages);
    if (checks.length > 0) {
        html += `
            <h3 class="summary-subtitle">〔要確認〕${checks.length}件</h3>
            <ul class="text-mark-list">
                ${checks.map(c => `
                    <li>
                        <button type="button" class="page-nav-btn text-mark-jump-btn" data-page-idx="${c.pageIdx}">p.${escapeHtml(String(c.page['表示ページ'] || c.pageIdx + 1))}へ移動</button>
                        <span class="text-mark-excerpt">${escapeHtml(c.excerpt)}</span>
                    </li>
                `).join('')}
            </ul>
        `;
    }

    if (chapters.length > 0) {
        html += `
            <h3 class="summary-subtitle">目次</h3>
            <table class="progress-table">
                <thead><tr><th>章</th><th>進捗</th></tr></thead>
                <tbody>
                    ${chapters.map(c => `
                        <tr>
                            <td>${c.chapter['章タイトル']}</td>
                            <td class="progress-cell">${progressCellText(c.total, c.read)}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        `;
    }

    holder.innerHTML = html;

    holder.querySelectorAll('.text-mark-jump-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            selectedPageIdx = Number(btn.dataset.pageIdx);
            activeTab = 'content';
            renderContentArea();
        });
    });
}

// ===== 本文の印（〔推測〕〔要確認〕〔メモ〕） =====
// book-readingスキルの記録方針（brain #1520）で本文に入る印。〔推測〕＝文脈から補った箇所、
// 〔要確認〕＝解釈を保留した箇所（そのページの画像を添付）、〔メモ〕＝読んでいて覚えた違和感。
// 「〔推測〕」単独でも「〔推測：補った語〕」のように中身付きでもよい。本文は書き換えず、表示時にバッジにする。
const TEXT_MARKS = { '推測': 'guess', '要確認': 'check', 'メモ': 'note' };
const TEXT_MARK_RE = /〔(推測|要確認|メモ)([^〕]*)〕/g;

// 描画済みのDOMのテキストノードだけを対象に印をspanで囲む（HTML文字列に置換をかけると、
// マーカーのdata属性の中の印まで書き換えてHTMLが壊れるため）。文字数は変わらないのでマーカーのoffsetにも影響しない
function decorateTextMarks(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const targets = [];
    while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.nodeValue.includes('〔') && !node.parentElement.closest('pre, code, .text-mark')) targets.push(node);
    }
    for (const node of targets) {
        const text = node.nodeValue;
        const frag = document.createDocumentFragment();
        let last = 0;
        for (const m of text.matchAll(TEXT_MARK_RE)) {
            frag.append(text.slice(last, m.index));
            const span = document.createElement('span');
            span.className = `text-mark text-mark-${TEXT_MARKS[m[1]]}`;
            span.textContent = m[0];
            frag.append(span);
            last = m.index + m[0].length;
        }
        if (last === 0) continue;
        frag.append(text.slice(last));
        node.replaceWith(frag);
    }
}

// サマリータブ用：〔要確認〕を含むページの一覧（ページ位置と前後の抜粋）
function collectCheckMarks(pages) {
    const found = [];
    pages.forEach((page, pageIdx) => {
        const text = page['本文'] || '';
        for (const m of text.matchAll(TEXT_MARK_RE)) {
            if (m[1] !== '要確認') continue;
            found.push({ page, pageIdx, excerpt: text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 10).replace(/\s+/g, ' ') });
        }
    });
    return found;
}

// ===== マーカー（わかりにくかった箇所のハイライト） =====
// 本文（page['本文']）そのものは書き換えず、page['ハイライト']（{text, offset}の配列）を
// 別途持たせ、表示時にだけ<mark>で挟み込む。本文の書き込みはbook-readingスキル側の役割のまま。
// offsetは選択時点の.page-body内での文字位置（近似値）で、同じ文字列が複数箇所にある場合に
// どの出現箇所を光らせるかの判定と、あとで見返す時のおおよその位置の目安に使う。
// textも一緒に保持しているのは、後で検索・一覧表示したい時のため。

function escapeAttr(s) {
    return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function escapeHtml(s) {
    return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function highlightTextOf(h) { return typeof h === 'string' ? h : h.text; }
function highlightOffsetOf(h) { return typeof h === 'string' ? undefined : h.offset; }
function highlightColorOf(h) { return typeof h === 'string' ? 'yellow' : (h.color || 'yellow'); } // 色追加前の旧データは黄色扱い

// DOM上の<mark>要素群から、指定したtext/offsetに対応するものを探す（編集開始時に使う）
function findMarkElement(container, text, offset) {
    return [...container.querySelectorAll('.reader-highlight')].find(el => {
        if (el.dataset.highlight !== text) return false;
        const elOffsetRaw = el.dataset.highlightOffset;
        const elOffset = elOffsetRaw === '' ? undefined : Number(elOffsetRaw);
        return elOffset === offset;
    });
}

// containerの先頭からrangeの開始位置までのプレーンテキスト文字数を返す（選択位置の近似オフセット）
function computeOffsetWithinContainer(container, range) {
    const preRange = document.createRange();
    preRange.selectNodeContents(container);
    preRange.setEnd(range.startContainer, range.startOffset);
    return preRange.toString().length;
}

// text中でtargetが複数回出現する場合、hintOffsetに最も近い出現箇所だけを<mark>で挟む
function wrapNearestOccurrence(text, target, hintOffset, color) {
    const indices = [];
    let idx = text.indexOf(target);
    while (idx !== -1) {
        indices.push(idx);
        idx = text.indexOf(target, idx + target.length);
    }
    if (indices.length === 0) return text;

    let bestIdx = indices[0];
    if (typeof hintOffset === 'number') {
        let bestDist = Math.abs(indices[0] - hintOffset);
        for (const i of indices) {
            const d = Math.abs(i - hintOffset);
            if (d < bestDist) { bestDist = d; bestIdx = i; }
        }
    }

    const offsetAttr = typeof hintOffset === 'number' ? hintOffset : '';
    const wrapped = `<mark class="reader-highlight reader-highlight-${color}" data-highlight="${escapeAttr(target)}" data-highlight-offset="${offsetAttr}" data-highlight-color="${color}">${target}</mark>`;
    return text.slice(0, bestIdx) + wrapped + text.slice(bestIdx + target.length);
}

function withHighlightMarks(text, highlights) {
    let out = text;
    for (const h of (highlights || [])) {
        const hText = highlightTextOf(h);
        if (!hText) continue;
        out = wrapNearestOccurrence(out, hText, highlightOffsetOf(h), highlightColorOf(h));
    }
    return out;
}

function markUnsaved() {
    hasUnsavedChanges = true;
    schedulePendingSave(); // 圏外でタブが閉じても消えないよう、端末に「未送信」として残す
    setNetworkStatus(navigator.onLine
        ? '<span class="status-badge unsaved-badge">オンライン（未保存あり）</span>'
        : '<span class="status-badge offline-badge">オフライン（未送信あり）</span>');
}

function getCurrentPage() {
    return selectedPages[selectedPageIdx] || null;
}

// 既存マーカーの「編集」中は、確定時に古いエントリを新しい範囲へ差し替える
let editingHighlight = null; // { text, offset } 編集対象として除去予定の既存エントリ

function commitHighlightText(text, offset, color) {
    const page = getCurrentPage();
    if (!page || !text || !color) return;
    page['ハイライト'] = page['ハイライト'] || [];

    if (editingHighlight) {
        page['ハイライト'] = page['ハイライト'].filter(h => !(highlightTextOf(h) === editingHighlight.text && highlightOffsetOf(h) === editingHighlight.offset));
        editingHighlight = null;
    }

    const alreadyExists = page['ハイライト'].some(h => highlightTextOf(h) === text && highlightOffsetOf(h) === offset);
    if (!alreadyExists) {
        page['ハイライト'].push({ text, offset, color });
        markUnsaved();
    }
    if (activeTab === 'content') renderPageView();
}

// iOSなどのモバイルブラウザでは、選択後に別のボタンをタップすると、その最初のタップが
// 「選択解除（コピー等のメニューを閉じる）」に使われてしまい、ボタンのclickハンドラに
// 到達しないことがある（preventDefault等のJS側の対策では防げないOSレベルの挙動）。
// そのため、マーカーの確定はボタンのタップを介さず、「選択が終わったタイミング」＝
// selectionchangeで選択が空（isCollapsed）に戻った瞬間に、直前まで保持していた選択内容
// （pendingHighlight）を確定する。広い範囲を選ぶ間（選択が変化し続けている間）はいつまでも
// 確定されないため、途中で意図しない範囲が確定されることもない。
// 万一、環境によって選択解除イベントが来ない場合に備え、長めのフォールバックタイマーも残す。
let pendingHighlight = null; // { text, offset, color } 選択中でまだ確定していない内容
let markerFallbackTimer = null;
const MARKER_FALLBACK_DELAY = 3000;

function commitPendingHighlight() {
    if (!pendingHighlight) return;
    const { text, offset, color } = pendingHighlight;
    pendingHighlight = null;
    commitHighlightText(text, offset, color);
}

document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();

    if (!sel || sel.isCollapsed) {
        // 選択が終わった（タップして選択解除された、等）タイミングで確定する
        if (markerFallbackTimer) { clearTimeout(markerFallbackTimer); markerFallbackTimer = null; }
        if (pendingHighlight) commitPendingHighlight();
        return;
    }

    if (!markerColor) return;
    const text = sel.toString().trim();
    if (!text) return;
    const pageBodyEl = document.querySelector('.page-body');
    if (!pageBodyEl || !sel.anchorNode || !pageBodyEl.contains(sel.anchorNode)) return;

    const offset = computeOffsetWithinContainer(pageBodyEl, sel.getRangeAt(0));
    pendingHighlight = { text, offset, color: markerColor };

    if (markerFallbackTimer) clearTimeout(markerFallbackTimer);
    markerFallbackTimer = setTimeout(() => commitPendingHighlight(), MARKER_FALLBACK_DELAY);
});

// ===== TIPS／要点／QAタブ：色ごとのマーカー一覧＋メモ入力 =====
// 黄=TIPS（前提・考察・実験メモ）、緑=要点（本文からの体系的な抜き出し）、青=QA（一問一答）
// いずれも本の全ページを横断してその色のマーカーを集め、引用＋メモ欄を並べる。
// メモ欄の入力は直接page['ハイライト']内の該当オブジェクトを書き換える（配列は共有参照のため）。

function renderMarkerListView(color, mode) {
    const holder = document.getElementById('content-tab-body');
    if (!selectedBook || selectedPages.length === 0) {
        holder.innerHTML = '<p class="placeholder">まだページが登録されていません。</p>';
        return;
    }

    const entries = [];
    selectedPages.forEach((page, pageIdx) => {
        (page['ハイライト'] || []).forEach(h => {
            if (highlightColorOf(h) === color) entries.push({ page, pageIdx, h });
        });
    });

    if (entries.length === 0) {
        holder.innerHTML = `<p class="placeholder">まだ${MARKER_COLORS[color].label}マーカーがありません。本文タブでマーカーを引くとここに表示されます。</p>`;
        return;
    }

    holder.innerHTML = entries.map((entry, i) => {
        const label = entry.page['表示ページ'] || `#${entry.pageIdx + 1}`;
        const editor = mode === 'qa'
            ? `
                <label class="marker-field-label">問い</label>
                <textarea class="marker-note-input" data-entry="${i}" data-field="question" rows="2">${escapeHtml(entry.h.question)}</textarea>
                <label class="marker-field-label">答え</label>
                <textarea class="marker-note-input" data-entry="${i}" data-field="answer" rows="2">${escapeHtml(entry.h.answer)}</textarea>
              `
            : `
                <label class="marker-field-label">メモ</label>
                <textarea class="marker-note-input" data-entry="${i}" data-field="note" rows="3" placeholder="前提・考察・実験メモなど">${escapeHtml(entry.h.note)}</textarea>
              `;

        return `
            <div class="marker-entry">
                <div class="marker-entry-head">
                    <button type="button" class="page-nav-btn marker-jump-btn" data-page-idx="${entry.pageIdx}">p.${label}へ移動</button>
                </div>
                <blockquote class="marker-quote">${escapeHtml(entry.h.text)}</blockquote>
                ${editor}
            </div>
        `;
    }).join('');

    holder.querySelectorAll('.marker-jump-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            selectedPageIdx = Number(btn.dataset.pageIdx);
            activeTab = 'content';
            renderContentArea();
        });
    });

    holder.querySelectorAll('.marker-note-input').forEach(input => {
        input.addEventListener('input', () => {
            const entry = entries[Number(input.dataset.entry)];
            entry.h[input.dataset.field] = input.value;
            markUnsaved();
        });
    });
}

// ===== 新聞ビュー：1ページ（チャンク）分の記事を描画 =====
// 記事に「段」があるページ（2026-11-27〜、brain #-95）は3段で出す：上段「今日の10本」（要約つき）・
// 中段「ほかの話題」（一言だけ）・下段「見出し」（見出しだけ、たたむ）。段の無いページ（古い日・アーカイブ）は
// 従来どおり面ごとの見出し帯で出す。どの段も本文は<details>で開ける。
// 記事ごとの印は「アーカイブ」だけ（2026-11-29、brain #-153で「あとで読む」をやめ、アーカイブに一本化）。

const NP_TIERS = [
    { key: '上', title: '今日の10本' },
    { key: '中', title: 'ほかの話題' },
    { key: '下', title: '見出し' },
];

function npBodyHtml(art) {
    const paragraphs = (art['本文'] || '').split('\n').filter(p => p.trim()).map(p => `<p>${escapeHtml(p)}</p>`).join('');
    return paragraphs ? `<details class="np-body"><summary>本文を読む</summary><div class="np-body-text">${paragraphs}</div></details>` : '';
}

// 種別：'newspaper'＝日経新聞・アーカイブ（記事ごとのアーカイブの印あり）、'newspaper-theme'＝テーマ記事（印なし）
// （2026-12-04、brain #-339。テーマ記事の1ページ目は記事の無いサマリーのページで、本文をMarkdownで出す）
function isNewspaperBook(book) {
    return !!book && (book['種別'] === 'newspaper' || book['種別'] === 'newspaper-theme');
}

function npChecksHtml(art) {
    if (selectedBook && selectedBook['種別'] === 'newspaper-theme') return '';
    const id = escapeAttr(art['ID'] || '');
    return `
        <span class="np-checks">
            <label class="page-read-check np-archive-check">
                <input type="checkbox" class="np-archive-checkbox" data-article-id="${id}" ${art['アーカイブ'] ? 'checked' : ''}>
                アーカイブ
            </label>
        </span>`;
}

// mode：'full'（見出し＋要約か一言）・'line'（一言を主に、見出しを添える）・'title'（見出しだけ）
function npArticleHtml(art, mode, showFace) {
    const face = showFace && art['面'] ? `<span class="np-face">${escapeHtml(art['面'])}</span>` : '';
    if (mode === 'line' && art['一言']) {
        return `
            <article class="np-article np-article--line">
                <div class="np-article-head">
                    <p class="np-oneline">${face}${escapeHtml(art['一言'])}</p>
                    ${npChecksHtml(art)}
                </div>
                <p class="np-subtitle">${escapeHtml(art['タイトル'] || '')}</p>
                ${npBodyHtml(art)}
            </article>`;
    }
    const lead = mode === 'full' ? (art['要約'] || art['一言'] || '') : '';
    return `
        <article class="np-article ${mode === 'title' ? 'np-article--title' : ''}">
            <div class="np-article-head">
                <h4 class="np-article-title">${face}${escapeHtml(art['タイトル'] || '')}</h4>
                ${npChecksHtml(art)}
            </div>
            ${lead ? `<p class="np-summary">${escapeHtml(lead)}</p>` : ''}
            ${npBodyHtml(art)}
        </article>`;
}

// 面ごとの見出し帯で区切って並べる（従来の形。下段の中でも使う）
function npBySectionHtml(articles, mode) {
    let html = '';
    let currentSection = null;
    articles.forEach(art => {
        if (art['面'] !== currentSection) {
            if (currentSection !== null) html += '</div>';
            currentSection = art['面'];
            html += `<div class="np-section"><div class="np-section-tag">${escapeHtml(currentSection || '')}</div>`;
        }
        html += npArticleHtml(art, mode, false);
    });
    if (currentSection !== null) html += '</div>';
    return html;
}

// テーマへ振替の1行（2026-12-05、brain #-342）：テーマ記事へ移した記事の数（2026-12-14、#-496から上段も）を、その日の1ページ目の最後に出す
function npTransferHtml(page) {
    return page['振替'] ? `<p class="np-transfer">${escapeHtml(page['振替'])}</p>` : '';
}

function renderNewspaperArticles(page) {
    const articles = page['記事'] || [];
    if (articles.length === 0) return npTransferHtml(page) || '<p class="placeholder">記事がありません。</p>';
    if (!articles.some(a => a['段'])) return npBySectionHtml(articles, 'full') + npTransferHtml(page);

    return NP_TIERS.map(tier => {
        const list = articles.filter(a => (a['段'] || '下') === tier.key);
        if (list.length === 0) return '';
        const count = `<span class="np-tier-count">${list.length}本</span>`;
        if (tier.key === '下') {
            return `
                <section class="np-tier np-tier--low">
                    <details class="np-low">
                        <summary class="np-tier-title">${tier.title}${count}<span class="np-low-hint">見出しだけ・タップで開く</span></summary>
                        ${npBySectionHtml(list, 'title')}
                    </details>
                </section>`;
        }
        const mode = tier.key === '上' ? 'full' : 'line';
        return `
            <section class="np-tier np-tier--${tier.key === '上' ? 'top' : 'mid'}">
                <h3 class="np-tier-title">${tier.title}${count}</h3>
                ${list.map(a => npArticleHtml(a, mode, true)).join('')}
            </section>`;
    }).join('') + npTransferHtml(page);
}

function findNewspaperArticle(id) {
    for (const page of selectedPages) {
        for (const art of page['記事'] || []) {
            if (art['ID'] === id) return art;
        }
    }
    return null;
}

// ===== 本文：ページ表示（既読チェック・マーカー・前へ／次へ送り） =====

function renderPageView() {
    const holder = document.getElementById('content-tab-body');

    if (!selectedBook || selectedPages.length === 0) {
        holder.innerHTML = '<p class="placeholder">まだページが登録されていません。</p>';
        return;
    }

    const page = selectedPages[selectedPageIdx];
    const label = page['表示ページ'] || `#${selectedPageIdx + 1}`;
    const posLabel = `${selectedPageIdx + 1} / ${selectedPages.length}`;
    const isNewspaper = isNewspaperBook(selectedBook);
    const pageLocationLabel = isNewspaper ? label : `p.${label}`;

    // ページ送りは上下とも同じ形：1行目に「書名 ／ 日付かp.ページ（x / y）」、2行目に ←・完了・→（文言なし）
    // （2026-11-29、新聞で始めた形（brain #-153）を、2026-11-30に新聞以外の本にも広げた（brain #-221））
    const npNav = (suffix) => `
        <div class="page-nav np-page-nav ${suffix ? 'page-nav--bottom' : ''}">
            <div class="np-page-nav-title">${escapeHtml(selectedBook['書名'] || '')} ／ ${escapeHtml(pageLocationLabel)}（${posLabel}）</div>
            <div class="np-page-nav-row">
                <button type="button" class="page-nav-btn np-page-nav-btn" id="page-prev-btn${suffix}" aria-label="前のページ" ${selectedPageIdx === 0 ? 'disabled' : ''}>←</button>
                <label class="page-read-check np-page-nav-check" title="完了">
                    <input type="checkbox" id="page-read-checkbox${suffix}" aria-label="完了" ${page['既読'] ? 'checked' : ''}>
                </label>
                <button type="button" class="page-nav-btn np-page-nav-btn" id="page-next-btn${suffix}" aria-label="次のページ" ${selectedPageIdx === selectedPages.length - 1 ? 'disabled' : ''}>→</button>
            </div>
        </div>`;

    holder.innerHTML = `
        ${npNav('')}
        ${isNewspaper ? '' : `
        <div class="highlight-toolbar">
            ${Object.entries(MARKER_COLORS).map(([key, c]) => `
                <button type="button" class="marker-color-btn ${markerColor === key ? 'marker-color-btn-active' : ''}"
                        style="--marker-color:${c.bg}" data-color="${key}" title="${c.meaning}">${c.label}</button>
            `).join('')}
            <span class="highlight-hint">${markerColor ? `「${MARKER_COLORS[markerColor].label}」（${MARKER_COLORS[markerColor].meaning}）で選択中。範囲を選び終わって指を離す（別の場所をタップする）とマーカーが確定します。ハンドルで範囲を調整してから離してもOK` : '色を選ぶとマーカーモードになります。既存のマーカーをタップすると編集・削除できます'}</span>
        </div>
        ${pendingMarkClick ? `
            <div class="marker-edit-banner">
                このマーカーをどうしますか？
                <button type="button" class="page-nav-btn" id="marker-edit-btn">編集（範囲を調整）</button>
                <button type="button" class="page-nav-btn" id="marker-delete-btn">削除</button>
                <button type="button" class="page-nav-btn" id="marker-cancel-btn">キャンセル</button>
            </div>
        ` : ''}`}
        ${isNewspaper && !page['記事'] && page['本文']
            ? `<div class="page-body newspaper-body np-theme-summary">${marked.parse(page['本文'])}</div>`
            : isNewspaper
            ? `<div class="page-body newspaper-body">${renderNewspaperArticles(page)}</div>`
            : `<div class="page-body ${markerColor ? 'marker-mode' : ''}" style="${markerColor ? `--marker-preview:${MARKER_COLORS[markerColor].bg}` : ''}">${marked.parse(withHighlightMarks(page['本文'] || '', page['ハイライト']))}</div>`}
        ${(page['画像'] && page['画像'].length > 0) ? `
            <div class="page-images" id="page-images">
                ${page['画像'].map(filename => `
                    <div class="page-image-slot" data-image="${escapeAttr(filename)}">
                        <p class="placeholder">図版読込中…</p>
                    </div>
                `).join('')}
            </div>
        ` : ''}
        ${npNav('-bottom')}
    `;

    // ページを移ったら、本文の先頭（タブの上）まで画面を戻す。スクロールするのは画面全体なので、windowを動かす
    // （2026-11-29、brain #-153。それまでのholder.scrollTo(0, 0)はholderがスクロールしないため効いていなかった）
    const scrollToContentTop = () => {
        const top = content.getBoundingClientRect().top + window.scrollY;
        if (window.scrollY > top) window.scrollTo(0, top);
    };
    const goPrev = () => { if (selectedPageIdx > 0) { selectedPageIdx--; renderPageView(); scrollToContentTop(); } };
    const goNext = () => { if (selectedPageIdx < selectedPages.length - 1) { selectedPageIdx++; renderPageView(); scrollToContentTop(); } };

    document.getElementById('page-prev-btn')?.addEventListener('click', goPrev);
    document.getElementById('page-next-btn')?.addEventListener('click', goNext);
    document.getElementById('page-prev-btn-bottom')?.addEventListener('click', goPrev);
    document.getElementById('page-next-btn-bottom')?.addEventListener('click', goNext);

    ['page-read-checkbox', 'page-read-checkbox-bottom'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', (e) => {
            page['既読'] = e.target.checked;
            document.querySelectorAll('#page-read-checkbox, #page-read-checkbox-bottom').forEach(cb => { cb.checked = page['既読']; });
            markUnsaved();
            refreshChapterTocProgress();
        });
    });

    // 記事の印（アーカイブ）
    holder.querySelectorAll('.np-archive-checkbox').forEach(cb => {
        cb.addEventListener('change', (e) => {
            const art = findNewspaperArticle(e.target.dataset.articleId);
            if (art) art['アーカイブ'] = e.target.checked;
            markUnsaved();
        });
    });

    holder.querySelectorAll('.marker-color-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const key = btn.dataset.color;
            markerColor = markerColor === key ? null : key; // もう一度押すとオフ
            renderPageView();
        });
    });

    document.getElementById('marker-delete-btn')?.addEventListener('click', () => {
        if (!pendingMarkClick) return;
        const { text, offset } = pendingMarkClick;
        page['ハイライト'] = (page['ハイライト'] || []).filter(h => !(highlightTextOf(h) === text && highlightOffsetOf(h) === offset));
        pendingMarkClick = null;
        markUnsaved();
        renderPageView();
    });

    document.getElementById('marker-cancel-btn')?.addEventListener('click', () => {
        pendingMarkClick = null;
        renderPageView();
    });

    document.getElementById('marker-edit-btn')?.addEventListener('click', () => {
        if (!pendingMarkClick) return;
        const { text, offset, color } = pendingMarkClick;
        const markEl = findMarkElement(holder, text, offset);
        pendingMarkClick = null;
        if (!markEl) { renderPageView(); return; }

        // ここではrenderPageView()を呼ばない：呼ぶとDOM全体が作り直され、
        // これから作るテキスト選択（ネイティブの開始・終了ハンドル）が消えてしまうため。
        markerColor = color;
        editingHighlight = { text, offset };

        const range = document.createRange();
        range.selectNodeContents(markEl);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    });

    holder.querySelector('.page-body')?.addEventListener('click', (e) => {
        const mark = e.target.closest('.reader-highlight');
        if (!mark) return;
        const text = mark.dataset.highlight;
        const offsetAttr = mark.dataset.highlightOffset;
        const offset = offsetAttr === '' ? undefined : Number(offsetAttr);
        const color = mark.dataset.highlightColor;
        pendingMarkClick = { text, offset, color };
        renderPageView();
    });

    if (page['画像'] && page['画像'].length > 0) {
        loadPageImages(page);
    }

    if (!isNewspaper) decorateTextMarks(holder.querySelector('.page-body'));
    renderMermaidBlocks(holder);
}

// ===== Mermaid図（本文中の```mermaidコードブロックを図として描画） =====
// mermaidは重いため、該当ブロックを含むページを開いた時だけCDNから遅延読み込みする。
// 読み込み失敗（オフライン等）の場合はコードブロックのまま表示する。
let mermaidPromise = null;
function loadMermaid() {
    if (!mermaidPromise) {
        mermaidPromise = import('https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs')
            .then(m => {
                m.default.initialize({ startOnLoad: false, securityLevel: 'strict' });
                return m.default;
            })
            .catch(error => { mermaidPromise = null; throw error; });
    }
    return mermaidPromise;
}

async function renderMermaidBlocks(root) {
    const codes = [...root.querySelectorAll('pre > code.language-mermaid')];
    if (codes.length === 0) return;
    let mermaid;
    try {
        mermaid = await loadMermaid();
    } catch (error) {
        console.error(error);
        return;
    }
    const nodes = [];
    for (const code of codes) {
        if (!root.contains(code)) continue; // 読込待ちの間にページ送りされた場合
        const div = document.createElement('div');
        div.className = 'mermaid';
        div.textContent = code.textContent;
        code.parentElement.replaceWith(div);
        nodes.push(div);
    }
    if (nodes.length === 0) return;
    try {
        await mermaid.run({ nodes });
    } catch (error) {
        console.error(error);
    }
    // 図は画面の幅に合わせて縮めて全体を見せ、押すと全画面で拡大・移動できる（2026-11-22、brain #-19。
    // それまでは最大720pxの原寸＋横スクロールで、大きいマップは全体が見えなかった）
    makeDiagramsZoomable(nodes);
}

// ===== 図版（グラフ・図など、表以外でMarkdownで表現しにくい要素のページ画像） =====
// pageData各要素の任意フィールド「画像」（ファイル名の配列）を見て、
// app_data/reading/01_book/<書籍ID>/images/配下から取得・表示する。ファイル自体はbook-readingスキル側で配置し、
// アプリは読み取り専用（book_data.pyのset-page-imagesコマンドでファイル名をpageDataへ登録する運用）。
async function loadPageImages(page) {
    const bookId = selectedBook['ID'];
    for (const filename of page['画像']) {
        if (!document.querySelector(`.page-image-slot[data-image="${CSS.escape(filename)}"]`)) continue;
        let html;
        try {
            html = `<img src="${await getImageSrc(bookId, filename)}" alt="図版" loading="lazy">`;
        } catch (error) {
            if (error.code !== 'no-token') console.error(error);
            html = error.code === 'no-token'
                ? '<p class="placeholder">図版を表示するにはトークン（暗号化版はパスフレーズも）を入力してください。</p>'
                : '<p class="placeholder">図版の読み込みに失敗しました（圏外では、図版も含めて端末に保存した本だけ図版が出ます）。</p>';
        }
        // 取得待ちの間にページ送り等でDOMが作り直されている可能性があるため、探し直してから差し込む
        const currentSlot = document.querySelector(`.page-image-slot[data-image="${CSS.escape(filename)}"]`);
        if (currentSlot && selectedBook?.['ID'] === bookId) currentSlot.innerHTML = html;
    }
}

// キーボードの左右矢印でもページ送りできるようにする（本文タブ表示中のみ）
document.addEventListener('keydown', (e) => {
    if (activeTab !== 'content' || selectedPages.length === 0) return;
    if (e.key === 'ArrowRight') document.getElementById('page-next-btn')?.click();
    if (e.key === 'ArrowLeft')  document.getElementById('page-prev-btn')?.click();
});

// ページ移動前に未保存の既読チェックがあれば知らせる
window.addEventListener('beforeunload', (e) => {
    if (hasUnsavedChanges) { e.preventDefault(); e.returnValue = ''; }
});

// ===== アプリ本体を圏外でも開けるようにする（sw.js） =====
// 最初に開いたときはService Workerが動き出す前にJS・CSSを読み終えているので、読んだファイルの一覧を渡して端末に残してもらう
const SHELL_CACHE = 'reading-shell';

// ===== 初期化 =====

// js/app.js（入口）が、画面の準備ができてから呼ぶ
// Service Workerの登録はjs/app.js（modules/shell.js）が全機能で行う
// [RD-BOOK] 書籍IDの付け替え（2026-12-02、brain #-225。bは本だけ、本でないものはl）。
// 端末に残った古いIDの「未送信」と本棚の進捗を新しいIDへ移し、古いIDで端末に保存した本は消す
// （暗号化はファイル名ごとなので、古い保存は使えない。必要な本は保存し直す）。1回だけ動く
const RENAMED_IDS = [
    ['b03_日経新聞', 'l01_日経新聞'],
    ['b04_妊娠出産事典', 'b03_妊娠出産事典'],
    ['b05_複素関数', 'b04_複素関数'],
    ['b06_世界史', 'l02_世界史'],
    ['b07_常微分方程式', 'b05_常微分方程式'],
    ['b08_微分積分', 'b06_微分積分'],
    ['b09_統計学', 'b07_統計学'],
    ['b10_線形代数', 'b08_線形代数'],
    ['b11_入門線形代数', 'b09_入門線形代数'],
    ['b12_情報収集_Claudeの有効な使い方', 'l03_情報収集_Claudeの有効な使い方'],
    ['b13_スキルと記憶の棚卸し', 'l04_スキルと記憶の棚卸し'],
    ['b14_情報収集_Claude_Codeの活用事例', 'l05_情報収集_Claude_Codeの活用事例'],
    ['b15_情報収集_個人のアプリ開発とGoogle_Play公開', 'l06_情報収集_個人のアプリ開発とGoogle_Play公開'],
    ['b16_調査_頭痛対策_首肩由来', 'l15_調査_頭痛対策_首肩由来'],
    ['b17_調査', 'l07_調査'],
    ['b18_雑学と学びの記録', 'l08_雑学と学びの記録'],
    ['b19_学びの途中経過', 'l09_学びの途中経過'],
    ['b20_新聞の切り抜き', 'l10_新聞の切り抜き'],
    ['b21_単語調査', 'l11_単語調査'],
    ['b22_アプリ調査', 'l12_アプリ調査'],
    ['b23_旅行調査', 'l13_旅行調査'],
    ['b24_入門微分積分', 'b10_入門微分積分'],
    ['b25_解析学概論', 'b11_解析学概論'],
    ['b26_Pythonの入門講座と機械学習', 'b12_Pythonの入門講座と機械学習'],
    ['b27_英単語ターゲット1400', 'b13_英単語ターゲット1400'],
    ['b28_速読英単語上級', 'b14_速読英単語上級'],
    ['b29_情報収集_Chromeの活用法', 'l14_情報収集_Chromeの活用法'],
    ['b30_機械学習入門', 'b15_機械学習入門'],
    ['b31_Python1年生', 'b16_Python1年生'],
    ['b32_たのしいプログラミング', 'b17_たのしいプログラミング'],
];
const RENAMED_DONE_KEY = 'book_renamed_225';

async function migrateRenamedIds() {
    if (localStorage.getItem(RENAMED_DONE_KEY)) return;
    for (const [oldId, newId] of RENAMED_IDS) {
        const oldPending = localStorage.getItem(pendingKey(oldId));
        if (oldPending) {
            if (!localStorage.getItem(pendingKey(newId))) localStorage.setItem(pendingKey(newId), oldPending);
            localStorage.removeItem(pendingKey(oldId));
        }
        const progress = loadProgress(oldId);
        if (progress && !loadProgress(newId)) saveProgress(newId, progress);
        localStorage.removeItem(`book_progress_${oldId}`);
        try {
            await removeBookOffline(oldId);
        } catch (error) {
            console.warn('古いIDの保存を消せませんでした', oldId, error);
        }
    }
    localStorage.setItem(RENAMED_DONE_KEY, '1');
}

export async function start() {
    await migrateRenamedIds();
    refreshPassphraseInput();
    const saved = loadToken();
    if (saved) {
        setTokenInput(saved);
        loadBooks(saved, true);
    }
}
