// 現在のバージョン: 8
// JS/CSSを変更した際は、index.htmlの参照とこのファイルのimport文の?v=Nを同じ値に揃えること（brain/book等と同じ方式）。
// すべて同じ値にしておく（Service Workerが、今の ?v=N と違う版を端末から消すため。js/modules/shell.js）
import {
    loadToken, saveToken, loadCache, saveCache, loadMyName, saveMyName,
    loadLastSeen, saveLastSeen, loadDraft, saveDraft, loadPendingOps, savePendingOps, storageUsageReport
} from './modules/storage.js?v=8';
import { fetchFile, saveFile, listFileNames, saveBinary, fetchBlob, deleteFile } from './modules/github.js?v=8';
import {
    parseFrontMatter, stringifyDiaryFile, countChars, nowStamp, newId, sortNewestFirst, lastTouched, collectAuthors
} from './modules/dataModel.js?v=8';
import { compressPhoto, blobToBase64 } from './modules/photo.js?v=8';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=8';

// 画面右上の「vバッジ」表示（import.meta.urlの?v=Nから取得。brain/bookと同じ方式）
const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
// 読むデータリポジトリ。用途別INDEX（index_my／index_fam／index_save）が開いたときに保存した値（my＝app_data／save＝save_data／family＝family_data）。未設定ならapp_data（2026-11-02）
const REPO  = (() => { try { return localStorage.getItem('app_data_repo') || 'app_data'; } catch { return 'app_data'; } })();
const DIR   = 'diary';
const PHOTO_DIR = `${DIR}/photos`;
const yearPath = (year) => `${DIR}/${year}.md`;

const REACTIONS = ['👍', '❤️', '😂', '😮', '😢'];
const PAGE_SIZE = 20; // 一覧に一度に出す記事数（「もっと見る」で追加）

// ===== 状態 =====
let baseData = {};          // 年 -> { diaryData, tail, sha }（GitHubから最後に読んだ内容。端末のdiary_cache_*と同じ）
let yearData = {};          // 画面に出す内容＝baseDataに未送信の操作を重ねたもの（rebuildView）
let filterPerson = '';      // '' = すべて
let filterDate = '';        // '' または 'YYYY/MM/DD'
let calYear, calMonth;      // カレンダーに表示中の年・月（月は1〜12）
let showCount = PAGE_SIZE;
let editingId = '';         // 編集中の記事ID
let editingCommentId = '';  // 編集中のコメントID
let newIds = new Set();     // 新着（前回開いた後に他の人が書いた/直した）記事・コメントのID
let replyIds = new Set();   // そのうち、選んでいる投稿者の記事・コメントへの返事になっているコメントのID
let replyEntryIds = new Map(); // 返事が来ている記事のID -> 件数
const sinceByName = {};     // 投稿者ごとの「前回開いた時刻」（この画面を開いている間は固定。切り替えて戻っても印が消えないように）
let synced = false;         // 今回、最新データを読み込めたか（読めたときだけ「前回開いた時刻」を進める）
let busy = false;
let composePhoto = null;    // 新規記事に添付する写真 { blob, base64 }
let editPhoto = null;       // 編集中の記事の写真の変更 { blob, base64 } / 'remove' / null（変更なし）
const photoUrls = new Map(); // 写真のパス -> blob URL（表示用、メモリ内だけ）

const diaryEl    = document.getElementById('diary-view');
const settingsEl = document.getElementById('settings-view');

{
    const t = new Date();
    calYear = t.getFullYear();
    calMonth = t.getMonth() + 1;
}

// ===== 小道具 =====

function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
function dateLabel(dateStr) { // 'YYYY/MM/DD' -> 'YYYY/MM/DD(曜)'
    const [y, m, d] = dateStr.split('/').map(Number);
    if (!y) return dateStr;
    return `${dateStr}(${WEEKDAYS[new Date(y, m - 1, d).getDay()]})`;
}
function stampLabel(stamp) { // 'YYYY/MM/DD HH:MM(:SS)' -> 'M/D HH:MM'
    const m = (stamp || '').match(/^\d{4}\/(\d{2})\/(\d{2}) (\d{2}:\d{2})/);
    return m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}` : (stamp || '');
}
function todayInput() {
    const t = new Date();
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
const inputToDate = (v) => (v || '').replace(/-/g, '/');   // 'YYYY-MM-DD' -> 'YYYY/MM/DD'
const dateToInput = (v) => (v || '').replace(/\//g, '-');  // 'YYYY/MM/DD' -> 'YYYY-MM-DD'

let toastTimer = null;
function toast(message, isError = false) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.className = 'toast' + (isError ? ' toast--error' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 5000 : 2200);
}

function myName() { return loadMyName(); }

function allEntries() {
    return Object.values(yearData).flatMap(y => y.diaryData || []);
}

function findEntry(id) {
    return allEntries().find(e => e['ID'] === id);
}

// ===== トークン・ネットワークステータス =====

const tokenInput = document.querySelector('.js-token-input');
function getToken() { return tokenInput.value.trim() || loadToken() || ''; }
function setNetworkStatus(html) { const el = document.getElementById('network-status-top'); if (el) el.innerHTML = html; }

// ===== 読込（diary/配下の<西暦>.mdを全部読む） =====

function parseYears(names) {
    return names.map(n => (n.match(/^(\d{4})\.md$/) || [])[1]).filter(Boolean).sort();
}

function loadFromCache() {
    const cached = loadCache('years');
    baseData = {};
    if (cached) {
        for (const year of parseYears(JSON.parse(cached.content))) {
            const c = loadCache(year);
            if (!c) continue;
            try {
                const { data, tail } = parseFrontMatter(c.content);
                baseData[year] = { diaryData: data.diaryData || [], tail, sha: c.sha };
            } catch (error) {
                console.error(error);
            }
        }
    }
    rebuildView(); // 未送信の操作（圏外で書いた記事など）を重ねる
    return !!cached;
}

/**
 * 選んでいる投稿者の「前回開いた時刻」より後に、他の人が書いた/直した記事・コメントを新着にする（初回は印を付けない）。
 * 新着のコメントのうち、その人の記事へのコメント、またはその人が先にコメントした記事への後からのコメントを「返事」とする。
 */
function markNew() {
    newIds = new Set();
    replyIds = new Set();
    replyEntryIds = new Map();
    const me = myName();
    if (!me) return;
    if (!(me in sinceByName)) sinceByName[me] = loadLastSeen(me);
    if (synced) saveLastSeen(me, nowStamp());
    const since = sinceByName[me];
    if (!since) return;
    for (const e of allEntries()) {
        if (e['投稿者'] !== me && lastTouched(e) > since) newIds.add(e['ID']);
        let involved = e['投稿者'] === me; // この記事にその人が関わっているか（自分の記事、または先に自分がコメントした）
        for (const c of e['コメント'] || []) {
            if (c['投稿者'] === me) { involved = true; continue; }
            if (lastTouched(c) <= since) continue;
            newIds.add(c['ID']);
            if (involved) {
                replyIds.add(c['ID']);
                replyEntryIds.set(e['ID'], (replyEntryIds.get(e['ID']) || 0) + 1);
            }
        }
    }
}

// 投稿者を切り替える（日記画面の投稿者ボタン・設定画面の保存から）
function selectPoster(name) {
    saveMyName(name);
    markNew();
    editingId = '';
    editingCommentId = '';
}

function showStatus(online) {
    const count = pendingOps.length;
    if (count) setNetworkStatus(`<span class="status-badge unsaved-badge">未送信 ${count}件</span>`);
    else if (online) setNetworkStatus('<span class="status-badge online-badge">オンライン（最新）</span>');
    else setNetworkStatus('<span class="status-badge offline-badge">オフライン（未同期）</span>');
}

async function loadAll(token, silent = true) {
    if (!token) { if (!silent) alert('トークンを入力してください'); return; }
    try {
        await flushPending(); // 先に未送信を送る（圏外なら送らずに進み、下の読み込みも失敗してオフライン表示になる）
        const names = await listFileNames(token, OWNER, REPO, DIR);
        const years = parseYears(names);
        const next = {};
        await Promise.all(years.map(async (year) => {
            const { content, sha } = await fetchFile(token, OWNER, REPO, yearPath(year));
            const { data, tail } = parseFrontMatter(content);
            next[year] = { diaryData: data.diaryData || [], tail, sha };
            saveCache(year, content, sha);
        }));
        saveCache('years', JSON.stringify(names), '');
        baseData = next;
        rebuildView();
        synced = true;
        markNew();
        showStatus(true);
    } catch (error) {
        console.error(error);
        showStatus(false);
        if (!silent) alert('通信できませんでした（' + error.message + '）。端末内に保存されている前回のデータを表示します。');
    }
    renderDiary();
}

// ===== 未送信の操作（圏外対策。2026-11-30、brain #-182） =====
// 決定は設計部のwork（office/lab/works/261130_圏外対策をほかのアプリへ.md）。
// 書く操作（投稿・編集・削除・コメント・リアクション）は、まず「操作」として端末（diary_pending）に残し、古い順にGitHubへ送る。
// 画面に出すのは「GitHubから最後に読んだ内容（baseData）」に未送信の操作を重ねたもの（yearData）。
// 圏外・トークン無しなら残したまま。電波が戻ったとき（online）・起動時・「読込」・次の書き込みのときに送る。
// 送るときは毎回年ファイルを取り直して操作をかけ直すので、ほかの人の書き込みと混ざっても消えない。
// 同じ操作を2回送っても結果が変わらないようにしてある（応答が届かず送り直したときのため）。
// 写真は Cache Storage の diary-pending（キー ./__pending/<保存先のパス>）に残し、その操作を送る直前に上げる。送れたら消す（自動では消さない）。

const PENDING_PHOTO_CACHE = 'diary-pending';
const NO_CHANGE = Symbol('no-change');
const photoKey = (path) => new Request(`./__pending/${encodeURIComponent(path)}`);
let pendingOps = await loadPendingOps(); // IndexedDB（#-351）
let flushing = null;
let lastSendError = '';

// 通信できなかった（fetchの失敗）。HTTPの応答があったものや、記事が見つからないものは含めない
function isNetworkError(error) { return !error.status && !error.gone; }
function goneError(message) { const e = new Error(message); e.gone = true; return e; }

function yearOf(view, year) {
    return view[year] || (view[year] = { diaryData: [], tail: '\n', sha: undefined });
}

/** 記事を全部の年から探す。(4) { year, entry, list } または null */
function locate(view, id) {
    for (const [year, y] of Object.entries(view)) {
        const entry = (y.diaryData || []).find(e => e['ID'] === id);
        if (entry) return { year, entry, list: y.diaryData };
    }
    return null;
}

/** 画面に出す内容を作り直す：GitHubの内容（baseData）に、未送信の操作を古い順に重ねる */
function rebuildView() {
    const view = structuredClone(baseData);
    for (const op of pendingOps) {
        try {
            if (op.type === 'edit') applyEditLocal(view, op);
            else mutateYear(yearOf(view, op.type === 'post' ? op.entry['日付'].slice(0, 4) : op.year).diaryData, op);
        } catch (_) { /* ほかの人が消した記事への操作など。送るときに知らせる */ }
    }
    yearData = view;
}

function applyEdit(e, op) {
    e['日付'] = op.date;
    e['本文'] = op.body;
    e['更新日時'] = op.stamp;
    if (op.photoMode === 'remove') e['写真'] = '';
    else if (op.photoMode === 'new') e['写真'] = op.photo.path;
}

function applyEditLocal(view, op) {
    const loc = locate(view, op.id);
    if (!loc) return;
    applyEdit(loc.entry, op);
    const year = op.date.slice(0, 4);
    if (year !== loc.year) {
        loc.list.splice(loc.list.indexOf(loc.entry), 1);
        yearOf(view, year).diaryData.push(loc.entry);
    }
}

/**
 * 1つの年ファイルの記事の配列に、編集以外の操作をかける（画面用・送信用で共通）。
 * (4) 変わらなかったら NO_CHANGE（もうかかっている＝前に送れていた）
 */
function mutateYear(d, op) {
    switch (op.type) {
        case 'post':
            if (d.some(e => e['ID'] === op.entry['ID'])) return NO_CHANGE;
            d.push(structuredClone(op.entry));
            return;
        case 'delete': {
            const i = d.findIndex(e => e['ID'] === op.id);
            if (i < 0) return NO_CHANGE;
            d.splice(i, 1);
            return;
        }
        case 'comment': {
            const e = requireEntry(d, op.entryId);
            const comments = e['コメント'] = e['コメント'] || [];
            if (comments.some(c => c['ID'] === op.comment['ID'])) return NO_CHANGE;
            comments.push({ ...op.comment });
            return;
        }
        case 'commentEdit': {
            const c = requireComment(requireEntry(d, op.entryId), op.commentId);
            if (c['本文'] === op.body && c['更新日時'] === op.stamp) return NO_CHANGE;
            c['本文'] = op.body;
            c['更新日時'] = op.stamp;
            return;
        }
        case 'commentDelete': {
            const e = requireEntry(d, op.entryId);
            const i = (e['コメント'] || []).findIndex(c => c['ID'] === op.commentId);
            if (i < 0) return NO_CHANGE;
            e['コメント'].splice(i, 1);
            return;
        }
        case 'reaction': {
            const e = requireEntry(d, op.entryId);
            const rx = e['リアクション'] = e['リアクション'] || {};
            const names = rx[op.emoji] || [];
            if (names.includes(op.name) === op.on) return NO_CHANGE;
            rx[op.emoji] = op.on ? [...names, op.name] : names.filter(n => n !== op.name);
            if (rx[op.emoji].length === 0) delete rx[op.emoji];
            return;
        }
    }
    throw new Error('知らない操作です：' + op.type);
}

/** 操作を1つ端末に残して、画面の内容を作り直す */
async function enqueue(op) {
    pendingOps.push(op);
    try {
        await savePendingOps(pendingOps);
    } catch (error) {
        pendingOps.pop();
        showStorageReport(error, op);
        throw new Error('端末に保存できませんでした（空き容量が足りない可能性があります）');
    }
    rebuildView();
    requestPersistentStorage(); // 端末に残した未送信をブラウザが消さないように
}

/** 保存できなかったときに、原因を調べるための内訳を出す（#-351。スクリーンショットで送ってもらう） */
function showStorageReport(error, op) {
    const r = storageUsageReport();
    const lines = [
        '【原因調べ用】この画面のスクリーンショットを送ってください',
        `エラー：${error && error.name}／${error && error.message}`,
        `今回の操作：${op.type}（約${Math.round(JSON.stringify(op).length * 2 / 1024)}KB）、未送信${pendingOps.length}件`,
        `使用量の合計：約${r.totalKB}KB（上限はおよそ5000KB）`,
        'アプリ別：' + r.groups.slice(0, 8).map(([h, kb]) => `${h} ${kb}KB`).join('、'),
        '大きい順：' + r.keys.map(([k, kb]) => `${k} ${kb}KB`).join('、')
    ];
    try { alert(lines.join('\n')); } catch (_) { console.warn(lines.join('\n')); }
}

/** 付けた写真を端末（diary-pending）に残す。(4) { path, sent: false } */
async function keepPhoto(entryId, photo) {
    const path = `${PHOTO_DIR}/${entryId}-${Date.now()}.jpg`;
    const cache = await caches.open(PENDING_PHOTO_CACHE); // 使えない環境ではここで失敗し、「保存できませんでした」と出す
    await cache.put(photoKey(path), new Response(photo.blob, { headers: { 'Content-Type': 'image/jpeg' } }));
    photoUrls.set(path, photo.url);
    return { path, sent: false };
}

async function pendingPhotoBlob(path) {
    try {
        const hit = await (await caches.open(PENDING_PHOTO_CACHE)).match(photoKey(path));
        return hit ? await hit.blob() : null;
    } catch (_) { return null; }
}

async function forgetPendingPhoto(op) {
    if (!op.photo) return;
    try { await (await caches.open(PENDING_PHOTO_CACHE)).delete(photoKey(op.photo.path)); } catch (_) { /* 何もしない */ }
}

/**
 * 未送信の操作を古い順に送る。同時には1回だけ走る。
 * (4) 'saved'（全部送れた）| 'offline'（圏外で止まった）| 'local'（トークンが無い）| 'error'（トークン違いなどで止まった）
 */
function flushPending() {
    if (!flushing) flushing = doFlush().finally(() => { flushing = null; });
    return flushing;
}

async function doFlush() {
    if (!pendingOps.length) return 'saved';
    const token = getToken();
    if (!token) return 'local';
    let result = 'saved';
    while (pendingOps.length) {
        const op = pendingOps[0];
        try {
            await sendOp(token, op);
        } catch (error) {
            if (isNetworkError(error)) { result = 'offline'; break; }
            if (!error.gone) {
                // トークン違い・競合が続いたなど：残したまま止め、次の機会に送り直す
                console.error(error);
                lastSendError = error.message;
                result = 'error';
                break;
            }
            // 送りようがない（ほかの人が記事を消したなど）：この操作は取りやめて知らせる
            console.error(error);
            toast('送れなかった操作を取りやめました：' + error.message, true);
            if (op.photo?.sent) await removePhoto(token, op.photo.path);
        }
        pendingOps.shift();
        await savePendingOps(pendingOps);
        await forgetPendingPhoto(op);
    }
    rebuildView();
    return result;
}

/** 操作を1つGitHubへ送る（写真があれば先に上げる） */
async function sendOp(token, op) {
    if (op.photo && !op.photo.sent) {
        const blob = await pendingPhotoBlob(op.photo.path);
        if (blob) {
            try {
                await saveBinary(token, OWNER, REPO, op.photo.path, await blobToBase64(blob), 'docs: 日記アプリから写真を追加');
            } catch (error) {
                if (error.status !== 422) throw error; // 422＝もうある（前回、送れたのに応答が届かなかった）
            }
            op.photo.sent = true;
        } else {
            // 端末に写真が残っていない（ブラウザに消された）：写真なしで送る
            toast('端末に残した写真が見つからないため、写真なしで送ります', true);
            if (op.type === 'post') op.entry['写真'] = '';
            else op.photoMode = 'keep';
            op.photo = null;
        }
        await savePendingOps(pendingOps);
    }

    if (op.type === 'edit') return sendEdit(token, op);
    const year = op.type === 'post' ? op.entry['日付'].slice(0, 4) : op.year;
    await updateYear(token, year, d => mutateYear(d, op), OP_MESSAGES[op.type]);
    if (op.type === 'delete') await removePhoto(token, op.oldPhoto);
}

const OP_MESSAGES = {
    post: 'docs: 日記を投稿', delete: 'docs: 日記を削除', comment: 'docs: 日記にコメント',
    commentEdit: 'docs: 日記のコメントを編集', commentDelete: 'docs: 日記のコメントを削除', reaction: 'docs: 日記にリアクション',
};

async function sendEdit(token, op) {
    const year = op.date.slice(0, 4);
    if (op.fromYear === year) {
        await updateYear(token, year, d => applyEdit(requireEntry(d, op.id), op), 'docs: 日記を編集');
    } else {
        // 年をまたいで日付を変えたときは、新しい年ファイルに入れてから元の年ファイルから外す（途中で切れても記事を失わないように）
        const source = (await readYear(token, op.fromYear)).find(e => e['ID'] === op.id);
        await updateYear(token, year, d => {
            let e = d.find(x => x['ID'] === op.id);
            if (!e) {
                if (!source) throw goneError('記事が見つかりません（ほかの人が削除した可能性があります）');
                e = structuredClone(source);
                d.push(e);
            }
            applyEdit(e, op);
        }, 'docs: 日記を編集（年の移動）');
        if (source) {
            await updateYear(token, op.fromYear, d => {
                const i = d.findIndex(x => x['ID'] === op.id);
                if (i < 0) return NO_CHANGE;
                d.splice(i, 1);
            }, 'docs: 日記を編集（年の移動）');
        }
    }
    if (op.photoMode !== 'keep' && op.oldPhoto && op.oldPhoto !== op.photo?.path) await removePhoto(token, op.oldPhoto);
}

async function readYear(token, year) {
    try {
        const file = await fetchFile(token, OWNER, REPO, yearPath(year));
        return parseFrontMatter(file.content).data.diaryData || [];
    } catch (error) {
        if (error.status === 404) return [];
        throw error;
    }
}

/**
 * 年ファイルを取り直して変更し、保存する。競合（409）は取り直して1回だけ再試行。
 * (2) インプット: token, year, mutate(diaryData) — 配列を直接書き換える。NO_CHANGE を返したら保存しない
 */
async function updateYear(token, year, mutate, message) {
    for (let attempt = 0; attempt < 2; attempt++) {
        let diaryData = [], tail = '\n', sha, content = '';
        try {
            const file = await fetchFile(token, OWNER, REPO, yearPath(year));
            const parsed = parseFrontMatter(file.content);
            diaryData = parsed.data.diaryData || [];
            tail = parsed.tail;
            sha = file.sha;
            content = file.content;
        } catch (error) {
            if (error.status !== 404) throw error; // 404＝その年の最初の記事
        }
        const result = mutate(diaryData);
        if (result === NO_CHANGE) {
            if (sha) { baseData[year] = { diaryData, tail, sha }; saveCache(year, content, sha); }
            return result;
        }
        const text = stringifyDiaryFile(diaryData, tail);
        try {
            const { newSha } = await saveFile(token, OWNER, REPO, yearPath(year), text, sha, message);
            baseData[year] = { diaryData, tail, sha: newSha };
            saveCache(year, text, newSha);
            const years = Object.keys(baseData).sort();
            saveCache('years', JSON.stringify(years.map(y => `${y}.md`)), '');
            return result;
        } catch (error) {
            if (error.status === 409 && attempt === 0) continue;
            throw error;
        }
    }
}

function requireEntry(diaryData, id) {
    const entry = diaryData.find(e => e['ID'] === id);
    if (!entry) throw goneError('記事が見つかりません（ほかの人が削除した可能性があります）');
    return entry;
}

function locateOrThrow(id) {
    const loc = locate(yearData, id);
    if (!loc) throw new Error('記事が見つかりません');
    return loc;
}

// 書く操作の共通処理（二重押し防止・端末に残す・送る・結果の表示・再描画）
async function run(task, doneMessage) {
    if (busy) return;
    busy = true;
    diaryEl.classList.add('is-busy');
    try {
        await task();
        const result = await flushPending();
        if (result === 'saved') { if (doneMessage) toast(doneMessage); }
        else if (result === 'offline') toast('圏外のため端末に残しました。電波が戻ったら送ります');
        else if (result === 'local') toast('トークンが無いため端末に残しました（トークンを入れて「読込」を押すと送ります）');
        else toast(`送れませんでした（${lastSendError}）。端末に残しているので、あとで「読込」を押してください`, true);
        showStatus(result === 'saved');
    } catch (error) {
        console.error(error);
        toast('保存できませんでした：' + error.message, true);
    } finally {
        busy = false;
        diaryEl.classList.remove('is-busy');
        renderDiary();
    }
}

async function removePhoto(token, path) {
    if (!path) return;
    try {
        await deleteFile(token, OWNER, REPO, path, 'docs: 日記アプリから写真を削除');
    } catch (error) {
        console.warn('写真の削除に失敗しました（記事の保存は完了しています）', error);
    }
}

// ===== 記事の操作（端末に操作を残すだけ。送るのは run → flushPending） =====

async function postEntry(dateStr, body) {
    const me = myName();
    const id = newId();
    const stamp = nowStamp();
    const photo = composePhoto ? await keepPhoto(id, composePhoto) : null;
    const entry = {
        'ID': id, '日付': dateStr, '投稿者': me, '本文': body,
        '投稿日時': stamp, '更新日時': stamp, '写真': photo ? photo.path : '', 'コメント': [], 'リアクション': {},
    };
    await enqueue({ type: 'post', entry, photo });
    composePhoto = null;
    saveDraft('post', null);
    // 書いた記事が見えるように絞り込みを合わせる
    if (filterDate && filterDate !== dateStr) filterDate = '';
    if (filterPerson && filterPerson !== me) filterPerson = '';
}

async function saveEdit(id, dateStr, body) {
    const loc = locateOrThrow(id);
    let photoMode = 'keep', photo = null;
    if (editPhoto === 'remove') photoMode = 'remove';
    else if (editPhoto) { photoMode = 'new'; photo = await keepPhoto(id, editPhoto); }
    await enqueue({
        type: 'edit', id, fromYear: loc.year, date: dateStr, body, stamp: nowStamp(),
        photoMode, photo, oldPhoto: loc.entry['写真'] || '',
    });
    editingId = '';
    editPhoto = null;
}

async function deleteEntry(id) {
    const loc = locate(yearData, id);
    if (!loc) return;
    await enqueue({ type: 'delete', id, year: loc.year, oldPhoto: loc.entry['写真'] || '' });
}

async function addComment(entryId, body) {
    const loc = locateOrThrow(entryId);
    const stamp = nowStamp();
    const comment = { 'ID': newId(), '投稿者': myName(), '本文': body, '投稿日時': stamp, '更新日時': stamp };
    await enqueue({ type: 'comment', entryId, year: loc.year, comment });
    saveDraft('comment:' + entryId, null);
}

function requireComment(entry, commentId) {
    const c = (entry['コメント'] || []).find(x => x['ID'] === commentId);
    if (!c) throw goneError('コメントが見つかりません（ほかの人が削除した可能性があります）');
    return c;
}

async function saveCommentEdit(entryId, commentId, body) {
    const loc = locateOrThrow(entryId);
    await enqueue({ type: 'commentEdit', entryId, year: loc.year, commentId, body, stamp: nowStamp() });
    editingCommentId = '';
}

async function deleteComment(entryId, commentId) {
    const loc = locateOrThrow(entryId);
    await enqueue({ type: 'commentDelete', entryId, year: loc.year, commentId });
}

async function toggleReaction(entryId, emoji) {
    const loc = locateOrThrow(entryId);
    const me = myName();
    const on = !((loc.entry['リアクション'] || {})[emoji] || []).includes(me);
    await enqueue({ type: 'reaction', entryId, year: loc.year, emoji, name: me, on });
}

// ===== 画面：日記 =====

function filteredEntries() {
    return sortNewestFirst(allEntries()).filter(e =>
        (!filterPerson || e['投稿者'] === filterPerson) && (!filterDate || e['日付'] === filterDate));
}

function personNames() {
    const names = collectAuthors(allEntries());
    const me = myName();
    if (me && !names.includes(me)) names.unshift(me);
    return names;
}

function renderFilters() {
    const names = personNames();
    const chip = (value, label) =>
        `<button type="button" class="chip ${filterPerson === value ? 'active' : ''}" data-action="person" data-value="${escapeHtml(value)}">${escapeHtml(label)}</button>`;
    return `<div class="chips">${chip('', 'すべて')}${names.map(n => chip(n, n)).join('')}</div>`;
}

// 投稿者の選択（記事・コメント・リアクションに付く名前。新しい人の登録は「設定」で行う）
function renderPoster() {
    const me = myName();
    const names = personNames();
    const replies = [...replyEntryIds.values()].reduce((a, b) => a + b, 0);
    return `
        <div class="poster-row">
            <span class="poster-label">投稿者</span>
            <div class="chips">
                ${names.map(n => `<button type="button" class="chip poster-chip ${n === me ? 'active' : ''}" data-action="poster" data-value="${escapeHtml(n)}">${escapeHtml(n)}</button>`).join('')}
                <button type="button" class="link-btn" data-action="poster-new">＋新しい人（設定）</button>
            </div>
        </div>
        ${me && replies ? `<div class="reply-notice">${escapeHtml(me)}さんへの新しい返事が${replies}件あります</div>` : ''}`;
}

function renderCalendar() {
    // 記事がある日（人の絞り込みは反映する）に印を付ける
    const days = new Map();
    for (const e of allEntries()) {
        if (filterPerson && e['投稿者'] !== filterPerson) continue;
        days.set(e['日付'], (days.get(e['日付']) || 0) + 1);
    }
    const first = new Date(calYear, calMonth - 1, 1);
    const lastDay = new Date(calYear, calMonth, 0).getDate();
    const today = inputToDate(todayInput());
    const cells = [];
    for (let i = 0; i < first.getDay(); i++) cells.push('<span class="cal-cell empty"></span>');
    for (let d = 1; d <= lastDay; d++) {
        const ds = `${calYear}/${String(calMonth).padStart(2, '0')}/${String(d).padStart(2, '0')}`;
        const cls = ['cal-cell', days.has(ds) ? 'has' : '', ds === filterDate ? 'selected' : '', ds === today ? 'today' : ''].join(' ');
        cells.push(`<button type="button" class="${cls}" data-action="date" data-value="${ds}">${d}${days.has(ds) ? '<i class="cal-dot"></i>' : ''}</button>`);
    }
    return `
        <div class="calendar">
            <div class="cal-head">
                <button type="button" class="cal-nav" data-action="cal-prev" aria-label="前の月">‹</button>
                <span class="cal-title">${calYear}年${calMonth}月</span>
                <button type="button" class="cal-nav" data-action="cal-next" aria-label="次の月">›</button>
            </div>
            <div class="cal-grid">
                ${WEEKDAYS.map((w, i) => `<span class="cal-week ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</span>`).join('')}
                ${cells.join('')}
            </div>
        </div>`;
}

function renderCompose() {
    const me = myName();
    if (!me) return '<p class="notice">記事を書くには、「設定」で名前を入れてください。</p>';
    const draft = loadDraft('post') || {};
    const body = draft.body || '';
    const date = draft.date || todayInput();
    const chars = countChars(body);
    return `
        <details class="compose" ${body ? 'open' : ''}>
            <summary>✏️ 記事を書く（${escapeHtml(me)}）</summary>
            <div class="form-row">
                <label class="form-label" for="compose-date">日付</label>
                <input type="date" id="compose-date" class="form-input" value="${escapeHtml(date)}">
            </div>
            <textarea id="compose-body" class="form-textarea" rows="8" placeholder="今日のできごと">${escapeHtml(body)}</textarea>
            <div class="char-count" id="compose-count">${chars.all} 文字（改行・空白を除くと ${chars.plain} 文字）</div>
            ${renderPhotoPicker('compose', composePhoto ? composePhoto.url : '')}
            ${body ? '<p class="draft-note">下書きはこの端末に自動で保存されています。</p>' : ''}
            <div class="form-actions">
                <button type="button" class="btn btn-primary" data-action="post">投稿</button>
            </div>
        </details>`;
}

function renderPhotoPicker(prefix, previewUrl) {
    return `
        <div class="photo-picker">
            ${previewUrl ? `<img class="photo-preview" src="${previewUrl}" alt="添付する写真">` : ''}
            <label class="btn btn-sub">
                📷 ${previewUrl ? '写真を変える' : '写真を付ける'}
                <input type="file" accept="image/*" class="photo-input" data-prefix="${prefix}" hidden>
            </label>
            ${previewUrl ? `<button type="button" class="btn btn-sub" data-action="${prefix}-photo-remove">写真を外す</button>` : ''}
        </div>`;
}

function newBadge(id) {
    if (replyIds.has(id)) return '<span class="new-badge reply-badge">NEW 返事</span>';
    return newIds.has(id) ? '<span class="new-badge">NEW</span>' : '';
}

function renderEntry(e) {
    const me = myName();
    const mine = me && e['投稿者'] === me;
    const id = e['ID'];

    if (editingId === id) return renderEntryEdit(e);

    const updated = e['更新日時'] && e['更新日時'] !== e['投稿日時'];
    const chars = countChars(e['本文']).plain;
    const rx = e['リアクション'] || {};
    const comments = e['コメント'] || [];
    const replies = replyEntryIds.get(id) || 0;
    return `
        <article class="entry ${replies ? 'has-reply' : ''}" data-id="${escapeHtml(id)}">
            <header class="entry-head">
                <span class="entry-date">${escapeHtml(dateLabel(e['日付']))}</span>
                <span class="entry-author">${escapeHtml(e['投稿者'])}</span>
                ${newBadge(id)}
                ${replies ? `<span class="new-badge reply-badge">返事 ${replies}件</span>` : ''}
                ${mine ? `<span class="entry-tools">
                    <button type="button" class="link-btn" data-action="edit">編集</button>
                    <button type="button" class="link-btn danger" data-action="delete">削除</button>
                </span>` : ''}
            </header>
            <div class="entry-body">${escapeHtml(e['本文'])}</div>
            ${e['写真'] ? `<div class="entry-photo" data-path="${escapeHtml(e['写真'])}"><span class="photo-loading">写真を読み込み中…</span></div>` : ''}
            <div class="entry-meta">投稿 ${escapeHtml(stampLabel(e['投稿日時']))}${updated ? `・更新 ${escapeHtml(stampLabel(e['更新日時']))}` : ''}・${chars}文字</div>
            <div class="reactions">
                ${REACTIONS.map(emoji => {
                    const names = rx[emoji] || [];
                    const active = me && names.includes(me);
                    return `<button type="button" class="rx-btn ${active ? 'active' : ''} ${names.length ? 'has' : ''}" data-action="react" data-value="${emoji}" title="${escapeHtml(names.join('、'))}" ${me ? '' : 'disabled'}>${emoji}${names.length ? `<span class="rx-count">${names.length}</span>` : ''}</button>`;
                }).join('')}
            </div>
            ${Object.keys(rx).length ? `<div class="rx-names">${REACTIONS.filter(x => rx[x]?.length).map(x => `${x} ${escapeHtml(rx[x].join('、'))}`).join('　')}</div>` : ''}
            <div class="comments">
                ${comments.map(c => renderComment(e, c)).join('')}
                ${me ? `
                <div class="comment-form">
                    <textarea class="form-textarea comment-input" rows="1" placeholder="コメントを書く" data-entry="${escapeHtml(id)}">${escapeHtml(loadDraft('comment:' + id) || '')}</textarea>
                    <button type="button" class="btn btn-primary btn-small" data-action="comment">送信</button>
                </div>` : ''}
            </div>
        </article>`;
}

function renderComment(e, c) {
    const me = myName();
    const mine = me && c['投稿者'] === me;
    const updated = c['更新日時'] && c['更新日時'] !== c['投稿日時'];
    if (editingCommentId === c['ID']) {
        return `
            <div class="comment editing" data-comment="${escapeHtml(c['ID'])}">
                <textarea class="form-textarea comment-edit-input" rows="2">${escapeHtml(c['本文'])}</textarea>
                <div class="form-actions">
                    <button type="button" class="btn btn-sub btn-small" data-action="comment-cancel">キャンセル</button>
                    <button type="button" class="btn btn-primary btn-small" data-action="comment-save">保存</button>
                </div>
            </div>`;
    }
    return `
        <div class="comment ${replyIds.has(c['ID']) ? 'is-reply' : ''}" data-comment="${escapeHtml(c['ID'])}">
            <div class="comment-head">
                <span class="comment-author">${escapeHtml(c['投稿者'])}</span>
                <span class="comment-time">${escapeHtml(stampLabel(c['投稿日時']))}${updated ? `（更新 ${escapeHtml(stampLabel(c['更新日時']))}）` : ''}</span>
                ${newBadge(c['ID'])}
                ${mine ? `<span class="entry-tools">
                    <button type="button" class="link-btn" data-action="comment-edit">編集</button>
                    <button type="button" class="link-btn danger" data-action="comment-delete">削除</button>
                </span>` : ''}
            </div>
            <div class="comment-body">${escapeHtml(c['本文'])}</div>
        </div>`;
}

function renderEntryEdit(e) {
    let previewUrl = '';
    if (editPhoto && editPhoto !== 'remove') previewUrl = editPhoto.url;
    else if (!editPhoto && e['写真']) previewUrl = photoUrls.get(e['写真']) || '';
    const hasPhoto = editPhoto ? editPhoto !== 'remove' : !!e['写真'];
    const chars = countChars(e['本文']);
    return `
        <article class="entry editing" data-id="${escapeHtml(e['ID'])}">
            <div class="form-row">
                <label class="form-label" for="edit-date">日付</label>
                <input type="date" id="edit-date" class="form-input" value="${escapeHtml(dateToInput(e['日付']))}">
            </div>
            <textarea id="edit-body" class="form-textarea" rows="8">${escapeHtml(e['本文'])}</textarea>
            <div class="char-count" id="edit-count">${chars.all} 文字（改行・空白を除くと ${chars.plain} 文字）</div>
            ${hasPhoto && !previewUrl ? '<p class="draft-note">写真あり（読み込み中のため表示できません）</p>' : ''}
            ${renderPhotoPicker('edit', previewUrl)}
            ${hasPhoto && !previewUrl ? '<button type="button" class="btn btn-sub" data-action="edit-photo-remove">写真を外す</button>' : ''}
            <div class="form-actions">
                <button type="button" class="btn btn-sub" data-action="edit-cancel">キャンセル</button>
                <button type="button" class="btn btn-primary" data-action="edit-save">保存</button>
            </div>
        </article>`;
}

function renderDiary() {
    const entries = filteredEntries();
    const shown = entries.slice(0, showCount);
    const filterLabel = [filterPerson && `${filterPerson}さん`, filterDate && dateLabel(filterDate)].filter(Boolean).join('・');
    diaryEl.innerHTML = `
        <section class="panel poster-panel">${renderPoster()}</section>
        <section class="panel filters">
            ${renderFilters()}
            ${renderCalendar()}
        </section>
        <section class="panel compose-panel">${renderCompose()}</section>
        <div class="list-head">
            <span>${filterLabel ? `${escapeHtml(filterLabel)}の記事` : 'すべての記事'}（${entries.length}件）</span>
            ${filterLabel ? '<button type="button" class="link-btn" data-action="clear-filter">絞り込みを解除</button>' : ''}
        </div>
        <div class="entry-list">
            ${shown.length ? shown.map(renderEntry).join('') : `<p class="placeholder">${Object.keys(yearData).length ? '記事がありません。' : '「読込」を押してください。'}</p>`}
        </div>
        ${entries.length > showCount ? `<button type="button" class="btn btn-sub more-btn" data-action="more">もっと見る（残り${entries.length - showCount}件）</button>` : ''}
    `;
    loadPhotos();
}

// 写真は非公開リポジトリにあるので、トークン付きで取得してから表示する
function loadPhotos() {
    const token = getToken();
    diaryEl.querySelectorAll('.entry-photo[data-path]').forEach(async (box) => {
        const path = box.dataset.path;
        const show = (url) => { box.innerHTML = `<img src="${url}" alt="写真" loading="lazy">`; };
        if (photoUrls.has(path)) return show(photoUrls.get(path));
        const pending = await pendingPhotoBlob(path); // 圏外で付けた、まだ送っていない写真
        if (pending) {
            if (!photoUrls.has(path)) photoUrls.set(path, URL.createObjectURL(pending));
            return box.isConnected && show(photoUrls.get(path));
        }
        if (!token) { box.innerHTML = '<span class="photo-loading">写真（読込すると表示されます）</span>'; return; }
        try {
            const blob = await fetchBlob(token, OWNER, REPO, path);
            photoUrls.set(path, URL.createObjectURL(blob));
            if (box.isConnected) show(photoUrls.get(path));
        } catch (error) {
            console.error(error);
            if (box.isConnected) box.innerHTML = '<span class="photo-loading">写真を表示できませんでした</span>';
        }
    });
}

function updateCount(textarea, countEl) {
    const c = countChars(textarea.value);
    countEl.textContent = `${c.all} 文字（改行・空白を除くと ${c.plain} 文字）`;
}

// --- 日記画面の操作（イベントは画面全体でまとめて受ける） ---

diaryEl.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.action;
    const entryEl = btn.closest('.entry');
    const entryId = entryEl?.dataset.id;
    const commentId = btn.closest('.comment')?.dataset.comment;

    switch (action) {
        case 'poster':
            if (btn.dataset.value === myName()) return;
            selectPoster(btn.dataset.value);
            toast(`投稿者を${btn.dataset.value}さんにしました`);
            return renderDiary();
        case 'poster-new':
            return switchView('settings');
        case 'person':
            filterPerson = btn.dataset.value;
            showCount = PAGE_SIZE;
            return renderDiary();
        case 'date':
            filterDate = filterDate === btn.dataset.value ? '' : btn.dataset.value;
            showCount = PAGE_SIZE;
            return renderDiary();
        case 'cal-prev':
        case 'cal-next': {
            const d = new Date(calYear, calMonth - 1 + (action === 'cal-prev' ? -1 : 1), 1);
            calYear = d.getFullYear();
            calMonth = d.getMonth() + 1;
            return renderDiary();
        }
        case 'clear-filter':
            filterPerson = '';
            filterDate = '';
            showCount = PAGE_SIZE;
            return renderDiary();
        case 'more':
            showCount += PAGE_SIZE;
            return renderDiary();
        case 'post': {
            const body = document.getElementById('compose-body').value.trim();
            const date = inputToDate(document.getElementById('compose-date').value);
            if (!date) return alert('日付を選んでください');
            if (!body) return alert('本文を入力してください');
            return run(() => postEntry(date, body), '投稿しました');
        }
        case 'compose-photo-remove':
            composePhoto = null;
            return renderDiary();
        case 'edit':
            editingId = entryId;
            editPhoto = null;
            return renderDiary();
        case 'edit-cancel':
            editingId = '';
            editPhoto = null;
            return renderDiary();
        case 'edit-photo-remove':
            editPhoto = 'remove';
            return rerenderKeepingEdit();
        case 'edit-save': {
            const body = document.getElementById('edit-body').value.trim();
            const date = inputToDate(document.getElementById('edit-date').value);
            if (!date) return alert('日付を選んでください');
            if (!body) return alert('本文を入力してください');
            return run(() => saveEdit(entryId, date, body), '保存しました');
        }
        case 'delete':
            if (!confirm('この記事を削除します（コメント・リアクション・写真も消えます）。よろしいですか？')) return;
            return run(() => deleteEntry(entryId), '削除しました');
        case 'react':
            return run(() => toggleReaction(entryId, btn.dataset.value));
        case 'comment': {
            const body = entryEl.querySelector('.comment-input').value.trim();
            if (!body) return;
            return run(() => addComment(entryId, body), 'コメントしました');
        }
        case 'comment-edit':
            editingCommentId = commentId;
            return renderDiary();
        case 'comment-cancel':
            editingCommentId = '';
            return renderDiary();
        case 'comment-save': {
            const body = btn.closest('.comment').querySelector('.comment-edit-input').value.trim();
            if (!body) return alert('コメントを入力してください');
            return run(() => saveCommentEdit(entryId, commentId, body), '保存しました');
        }
        case 'comment-delete':
            if (!confirm('このコメントを削除します。よろしいですか？')) return;
            return run(() => deleteComment(entryId, commentId), '削除しました');
    }
});

// 編集中の本文・日付を保ったまま描き直す（写真を変えたとき用）
function rerenderKeepingEdit() {
    const body = document.getElementById('edit-body')?.value;
    const date = document.getElementById('edit-date')?.value;
    renderDiary();
    if (body !== undefined) document.getElementById('edit-body').value = body;
    if (date !== undefined) document.getElementById('edit-date').value = date;
}

diaryEl.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'compose-body' || t.id === 'compose-date') {
        saveDraft('post', {
            date: document.getElementById('compose-date').value,
            body: document.getElementById('compose-body').value,
        });
        if (t.id === 'compose-body') updateCount(t, document.getElementById('compose-count'));
    } else if (t.id === 'edit-body') {
        updateCount(t, document.getElementById('edit-count'));
    } else if (t.classList.contains('comment-input')) {
        saveDraft('comment:' + t.dataset.entry, t.value);
    }
});

diaryEl.addEventListener('change', async (ev) => {
    const t = ev.target;
    if (!t.classList.contains('photo-input') || !t.files?.[0]) return;
    const prefix = t.dataset.prefix;
    try {
        toast('写真を縮めています…');
        const photo = await compressPhoto(t.files[0]);
        photo.url = URL.createObjectURL(photo.blob);
        toast(`写真を縮めました（${Math.round(photo.blob.size / 1024)}KB）`);
        if (prefix === 'compose') {
            composePhoto = photo;
            renderDiary();
            document.querySelector('.compose')?.setAttribute('open', '');
        } else {
            editPhoto = photo;
            rerenderKeepingEdit();
        }
    } catch (error) {
        console.error(error);
        toast(error.message, true);
    }
});

// ===== 画面：設定 =====

function renderSettings() {
    const me = myName();
    const others = collectAuthors(allEntries()).filter(n => n !== me);
    settingsEl.innerHTML = `
        <section class="panel">
            <h2 class="panel-title">名前</h2>
            <p class="panel-note">記事・コメント・リアクションに付く名前です。この端末に記憶され、次に開いたときも使われます。</p>
            <div class="form-row">
                <input type="text" id="my-name" class="form-input" maxlength="20" placeholder="名前を入力" value="${escapeHtml(me)}" autocomplete="off">
                <button type="button" class="btn btn-primary" id="my-name-save">保存</button>
            </div>
            ${others.length ? `<div class="chips">${others.map(n => `<button type="button" class="chip" data-name="${escapeHtml(n)}">${escapeHtml(n)}</button>`).join('')}</div>
            <p class="panel-note">これまでの投稿者（押すと入力欄に入ります）</p>` : ''}
        </section>`;
    const input = document.getElementById('my-name');
    settingsEl.querySelectorAll('[data-name]').forEach(b => b.addEventListener('click', () => { input.value = b.dataset.name; }));
    document.getElementById('my-name-save').addEventListener('click', () => {
        const name = input.value.trim();
        if (!name) return alert('名前を入力してください');
        selectPoster(name);
        toast('名前を保存しました');
        switchView('diary');
    });
}

// ===== メニュー切り替え =====

function switchView(view) {
    document.querySelectorAll('.view-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    diaryEl.hidden = view !== 'diary';
    settingsEl.hidden = view !== 'settings';
    if (view === 'diary') renderDiary(); else renderSettings();
}

document.querySelectorAll('.view-tab-btn').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));

// ===== 上部バー =====

document.querySelectorAll('.js-load-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const token = getToken();
        if (!token) return alert('トークンを入力してください');
        tokenInput.value = token;
        loadAll(token, false);
    });
});

document.querySelectorAll('.js-save-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const token = tokenInput.value.trim();
        if (!token) return alert('トークンを入力してください');
        saveToken(token);
        btn.textContent = '保存しました';
        setTimeout(() => { btn.textContent = '保存'; }, 1200);
        if (!pendingOps.length || busy) return;
        const result = await flushPending(); // トークン無しで残した書き込みを送る
        showStatus(result === 'saved');
        if (result === 'saved') toast('端末に残していた書き込みを送りました');
        renderDiary();
    });
});

document.querySelectorAll('.js-cache-reset-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（記事と未送信の書き込み・写真は消えません）')) return;
        try {
            if ('caches' in window) {
                // 消すのはアプリ本体の diary-shell だけ（2026-11-30、brain #-182）。未送信の写真（diary-pending）は残す。
                // 同じドメインの他のアプリのキャッシュにも触れない
                await caches.delete('diary-shell');
            }
            if ('serviceWorker' in navigator) {
                // 他のアプリのService Worker（bookなど）は解除しない
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.filter(r => r.scope.startsWith(new URL('./', location.href).href)).map(r => r.unregister()));
            }
        } catch (error) {
            console.error(error);
        }
        location.href = location.pathname + '?nocache=' + Date.now();
    });
});

// ===== 起動 =====
{
    const saved = loadToken();
    if (saved) tokenInput.value = saved;
    loadFromCache();
    showStatus(false);
    switchView(myName() ? 'diary' : 'settings');
    registerShellWorker(); // 圏外でも日記を開けるように、アプリ本体を端末に残す（sw.js、brain #-182）
    if (saved) loadAll(saved, true);
}

// 電波が戻ったら、未送信を送る（書いている途中の画面は描き直さない）
window.addEventListener('online', async () => {
    if (!pendingOps.length || !getToken() || busy) return;
    const result = await flushPending();
    showStatus(result === 'saved');
    if (result === 'saved') toast('端末に残していた書き込みを送りました');
    const typing = document.activeElement?.matches?.('textarea, input');
    if (!typing && !diaryEl.hidden && !editingId && !editingCommentId) renderDiary();
});
