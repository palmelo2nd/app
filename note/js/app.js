// [NT-SYNC] 機能の記号（資料はnote/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// 現在のバージョン: 7
// JS/CSSを変更した際は、index.htmlの参照とこのファイルのimport文の?v=Nを同じ値に揃えること（diary/book等と同じ方式）。
import {
    loadToken, saveToken, loadIndex, saveIndex, loadFile, saveFileCache, removeFileCache,
    loadPending, setPending, loadDrafts, setDraft
} from './modules/storage.js?v=7';
import { listFiles, fetchFile, saveFile, saveBinary, fetchBlob } from './modules/github.js?v=7';
import { mergeNoteTexts, hasConflictMarks } from './modules/merge.js?v=7';
import { compressPhoto, blobToBase64 } from './modules/photo.js?v=7';
import {
    NOTE_DIR, CATEGORIES, parseNote, stringifyNote, noteTitle, noteTags, parseTagInput,
    nowStamp, newNoteId, makeNotePath, normalizeForSearch, matchesSearch, snippetFor,
    normTitle, noteLinks, allTags, replaceLinkTarget
} from './modules/noteModel.js?v=7';
import { renderMarkdown } from './modules/markdown.js?v=7';
import { createGraphView } from './graphView.js?v=7';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=7';

// 画面右上の「vバッジ」表示（import.meta.urlの?v=Nから取得。diary/bookと同じ方式）
const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
// 読むデータリポジトリ。用途別INDEX（index_my／index_fam／index_save）が開いたときに保存した値。未設定ならapp_data（diaryと同じ）
const REPO  = (() => { try { return localStorage.getItem('app_data_repo') || 'app_data'; } catch { return 'app_data'; } })();
const FETCH_CONCURRENCY = 6; // 変わったノートを取り直すときの同時通信数

// ===== 状態 =====
// note = { path, sha, meta, body, isNew, pending, conflict, searchText, links, allTags }
//   searchText・links・allTagsは計算結果の覚え書き（本文や属性を変えたらinvalidateで消す）
//   sha：GitHub上の最新として知っているSHA（新規で未送信ならnull）
//   pending：端末にだけある保存（GitHubへ未送信）。conflict：送ろうとしたら他端末で変わっていた
let notes = new Map();      // パス -> note
let selectedPath = '';      // 開いているノート
let editState = null;       // 編集中なら { path, baseSha, baseText, fresh }。baseSha・baseText＝編集を始めたときのGitHub上の版（保存時の衝突検出とマージに使う）
                            // fresh＝衝突を並べて直している（未送信の古い基準を使わず、この基準で送る）
let filterCategory = '';    // '' = すべて
let searchQuery = '';
let filterTag = '';         // '' = すべてのタグ

const layoutEl   = document.getElementById('layout');
const listEl     = document.getElementById('note-list');
const countEl    = document.getElementById('list-count');
const chipsEl    = document.getElementById('category-chips');
const searchEl   = document.getElementById('search-input');
const tagFilterEl = document.getElementById('tag-filter');
const notePaneEl = document.getElementById('note-pane');
const tokenInput = document.getElementById('token-input-top');

// グラフ画面（#graph／#graph:<ノートID>）。ノート欄に描く
const graphView = createGraphView({
    container: notePaneEl,
    getNotes: () => [...notes.values()],
    noteKey: (n) => noteKey(n), noteTitle, allTags, noteLinks, normTitle, matchesSearch, normalizeForSearch,
    escapeHtml: (s) => escapeHtml(s), categories: CATEGORIES
});

// ===== 小道具 =====

function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function dateLabel(stamp) { // 'YYYY/MM/DD HH:MM' -> 今年なら 'M/D'、それ以外は 'YYYY/M/D'
    const m = String(stamp || '').match(/^(\d{4})\/(\d{2})\/(\d{2})/);
    if (!m) return '';
    return Number(m[1]) === new Date().getFullYear() ? `${Number(m[2])}/${Number(m[3])}` : `${m[1]}/${Number(m[2])}/${Number(m[3])}`;
}

let toastTimer = null;
function toast(message, isError = false) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.classList.toggle('toast--error', isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 5000 : 2500);
}

function getToken() { return tokenInput.value.trim() || loadToken() || ''; }

function setNetworkStatus(html) {
    document.querySelectorAll('.js-network-status').forEach(el => { el.innerHTML = html; });
}

/** 通信できなかった（圏外など）エラーか。HTTPの応答があったエラーはstatusを持つ。 */
function isNetworkError(error) { return !error.status; }

/** 同時通信数を絞って順に処理する。 */
async function runPool(items, limit, worker) {
    let next = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) await worker(items[next++]);
    });
    await Promise.all(runners);
}

function makeNote(path, text, sha) {
    const { meta, body } = parseNote(text);
    return { path, sha, meta, body, isNew: false, pending: false, conflict: false, searchText: null };
}

function findNoteByKey(key) {
    if (!key) return null;
    for (const note of notes.values()) if (note.meta.id === key || note.path === key) return note;
    return null;
}

function noteKey(note) { return note.meta.id || note.path; }

/** 本文・属性を変えたときに、覚えておいた計算結果（検索用の文字・リンク・タグ）を消す。 */
function invalidate(note) {
    note.searchText = null;
    note.links = null;
    note.allTags = null;
}

/** [[題名]]のリンク先を引く（題名、またはIDで）。見つからなければnull。 */
function findNoteByTitle(title) {
    const key = normTitle(title);
    for (const note of notes.values()) if (normTitle(noteTitle(note)) === key || normTitle(note.meta.id) === key) return note;
    return null;
}
const resolveLink = (title) => { const n = findNoteByTitle(title); return n ? { key: noteKey(n) } : null; };

/** このノートを[[題名]]か[[ID]]で参照しているノート（自分自身を除く）。 */
function backlinksOf(note) {
    const keys = new Set([normTitle(noteTitle(note)), normTitle(note.meta.id)].filter(Boolean));
    return [...notes.values()].filter(n => n !== note && noteLinks(n).some(l => keys.has(l)))
        .sort((a, b) => noteTitle(a).localeCompare(noteTitle(b), 'ja'));
}

/** 本文でリンクしている行（バックリンクの一覧に添える）。 */
function linkingLine(note, target) {
    const keys = [normTitle(noteTitle(target)), normTitle(target.meta.id)].filter(Boolean);
    const line = note.body.split('\n').find(l => [...l.matchAll(/\[\[([^\[\]\n|#]+)/g)].some(m => keys.includes(normTitle(m[1]))));
    return (line || '').trim().replace(/^[-*+]\s+/, '').slice(0, 80);
}

// 未送信の件数（ノート＋圏外で追加した画像）
function pendingCount() { return [...notes.values()].filter(n => n.pending).length + pendingImageNames.size; }

function showStatus(online) {
    const count = pendingCount();
    if (count) setNetworkStatus(`<span class="status-badge unsaved-badge">未送信 ${count}件</span>`);
    else if (online) setNetworkStatus('<span class="status-badge online-badge">オンライン（最新）</span>');
    else setNetworkStatus('<span class="status-badge offline-badge">オフライン（端末内のデータ）</span>');
}

// ===== 読み込み =====

/** 端末に保存してあるノート（＋未送信の保存・新規の下書き）から状態を作る。 */
function loadFromCache() {
    const index = loadIndex();
    const pending = loadPending();
    const next = new Map();
    Object.entries(index).forEach(([path, sha]) => {
        const text = loadFile(path);
        if (text !== null) next.set(path, makeNote(path, text, sha));
    });
    Object.entries(pending).forEach(([path, p]) => {
        const note = makeNote(path, p.text, next.get(path)?.sha ?? null);
        note.isNew = !next.has(path) && !p.baseSha;
        note.pending = true;
        note.conflict = !!p.conflict;
        next.set(path, note);
    });
    Object.entries(loadDrafts()).forEach(([path, d]) => {
        if (d.isNew && !next.has(path)) {
            const note = { path, sha: null, meta: { ...d.meta }, body: d.body || '', isNew: true, pending: false, conflict: false, searchText: null };
            next.set(path, note);
        }
    });
    notes = next;
}

/**
 * GitHubから一覧（SHA付き）を取り、SHAが変わったノートだけ本文を取り直す。そのあと未送信の保存を送る。
 * (2) インプット: token, silent（trueなら失敗時にalertを出さない）
 */
async function loadAll(token, silent = true) {
    if (!token) { if (!silent) alert('トークンを入力してください'); return; }
    setNetworkStatus('<span class="status-badge offline-badge">読み込み中…</span>');
    try {
        const files = (await listFiles(token, OWNER, REPO, NOTE_DIR)).filter(f => /\.md$/i.test(f.name));
        const oldIndex = loadIndex();
        const fetched = new Map();
        const changed = files.filter(f => oldIndex[f.path] !== f.sha || loadFile(f.path) === null);
        await runPool(changed, FETCH_CONCURRENCY, async (f) => {
            const { content, sha } = await fetchFile(token, OWNER, REPO, f.path);
            fetched.set(f.path, { content, sha });
        });

        const pending = loadPending();
        const newIndex = {};
        const next = new Map();
        files.forEach(f => {
            const got = fetched.get(f.path);
            const text = got ? got.content : loadFile(f.path);
            const sha = got ? got.sha : f.sha;
            if (got) saveFileCache(f.path, text);
            newIndex[f.path] = sha;
            const note = makeNote(f.path, text, sha);
            if (pending[f.path]) { // 端末の未送信の保存を優先して表示する（送るときに衝突を調べる）
                Object.assign(note, parseNote(pending[f.path].text), { pending: true, conflict: !!pending[f.path].conflict });
            }
            next.set(f.path, note);
        });
        Object.keys(oldIndex).forEach(path => { if (!(path in newIndex)) removeFileCache(path); }); // 他端末で消されたノート
        // GitHubにまだ無い新規ノート（未送信・下書き）は残す
        notes.forEach((note, path) => { if (!next.has(path) && note.isNew) next.set(path, note); });
        saveIndex(newIndex);
        notes = next;

        await flushPendingImages(token);
        await flushPending(token);
        showStatus(true);
    } catch (error) {
        console.error(error);
        if (isNetworkError(error)) {
            showStatus(false);
            if (!silent) alert('通信できませんでした。端末内に保存されているノートを表示します。');
        } else {
            setNetworkStatus('<span class="status-badge error-badge">読み込み失敗</span>');
            if (!silent) alert(`読み込めませんでした（${error.message}）。トークンの権限（${OWNER}/${REPO}）を確認してください。`);
        }
    }
    // URLの#で開こうとしたノートが、読み込む前は無かった（初めて開いた端末など）なら、読み込んだあとで開き直す
    if (location.hash && !graphView.isOpen() && !notes.get(selectedPath)) route();
    else renderAll();
}

// ===== 保存 =====

/**
 * 1件をGitHubへ送る。成功したら端末の一覧とSHAを更新する。
 * (2) インプット: token, note, text（ファイル全文）, baseSha（編集前のSHA。新規はnull）
 * (4) アウトプット: 'saved' | 'offline' | 'conflict'
 */
async function pushNote(token, note, text, baseSha) {
    try {
        const { newSha } = await saveFile(token, OWNER, REPO, note.path, text, baseSha,
            `docs: ナレッジアプリから${baseSha ? '更新' : '追加'}（${noteTitle(note)}）`);
        note.sha = newSha;
        note.isNew = false;
        note.pending = false;
        note.conflict = false;
        saveFileCache(note.path, text);
        const index = loadIndex();
        index[note.path] = newSha;
        saveIndex(index);
        setPending(note.path, null);
        return 'saved';
    } catch (error) {
        if (isNetworkError(error)) return 'offline';
        if (error.status === 409 || error.status === 422) return 'conflict';
        throw error;
    }
}

/** 端末に残っている未送信の保存を、古いものから順に送る。圏外なら途中でやめる。 */
async function flushPending(token) {
    const pending = loadPending();
    for (const [path, p] of Object.entries(pending)) {
        const note = notes.get(path);
        if (!note || p.conflict) continue;
        const result = await pushNote(token, note, p.text, p.baseSha);
        if (result === 'offline') break;
        if (result === 'conflict' && await mergeOrMarkConflict(token, note, p) === 'offline') break;
    }
}

/**
 * 他の端末で変わっていたとき、3方向マージを試す。重ならなければまとめて送り、重なれば衝突として残す（並べた本文も残す）。
 * (2) インプット: token, note, p（未送信の記録 { text, baseSha, baseText }）
 * (4) アウトプット: 'merged' | 'conflict' | 'offline'
 */
async function mergeOrMarkConflict(token, note, p) {
    const markConflict = (extra = {}) => {
        note.conflict = true;
        setPending(note.path, { ...p, conflict: true, ...extra });
        return 'conflict';
    };
    if (!p.baseText) return markConflict(); // 新規同士・編集前の版が分からないものはまとめられない
    let remote;
    try {
        remote = await fetchFile(token, OWNER, REPO, note.path);
    } catch (error) {
        if (isNetworkError(error)) return 'offline';
        return markConflict();
    }
    const merged = mergeNoteTexts(p.baseText, p.text, remote.content);
    if (merged.conflicts === 0) {
        const meta = { ...merged.meta, updated: nowStamp() };
        const text = stringifyNote(meta, merged.body);
        const result = await pushNote(token, note, text, remote.sha);
        if (result === 'saved') {
            note.meta = meta;
            note.body = merged.body;
            invalidate(note);
            return 'merged';
        }
        if (result === 'offline') {
            setPending(note.path, { text, baseSha: remote.sha, baseText: remote.content });
            note.meta = meta; note.body = merged.body; invalidate(note);
            return 'offline';
        }
    }
    // 重なる変更があった（またはまとめた直後にさらに変わった）：並べた本文を残し、利用者に選んでもらう
    return markConflict({ remoteSha: remote.sha, remoteText: remote.content, mergedBody: merged.body, mergedMeta: merged.meta });
}

/**
 * 編集した内容を保存する。まず端末に反映し、GitHubへ送れなければ「未送信」として残す。
 * (2) インプット: note, meta（新しい属性）, body
 */
async function saveNote(note, meta, body) {
    const baseSha = editState ? editState.baseSha : (note.sha ?? null);
    const baseText = editState ? editState.baseText : null;
    const fresh = !!editState?.fresh;
    editState = null;
    const result = await persistNote(note, meta, body, baseSha, baseText, fresh);
    selectedPath = note.path;
    if (result === 'local') toast('トークンが無いため、端末にだけ保存しました');
    else if (result === 'saved') toast('保存しました');
    else if (result === 'merged') toast('他の端末の変更とまとめて保存しました');
    else if (result === 'offline') toast('圏外のため端末に保存しました。次に読込・保存したときに送ります');
    else toast('他の端末で変更されていたため、送れませんでした', true);
    showStatus(result === 'saved' || result === 'merged' || result === 'conflict');
}

/**
 * ノート1件を保存する共通処理（編集の保存と、題名変更に伴うリンクの書き換えの両方で使う）。
 * まず端末に反映して「未送信」に入れ、GitHubへ送れたら未送信から外す。
 * (2) インプット: note, meta（新しい属性。updatedはここで付ける）, body,
 *   baseSha・baseText（編集前のGitHub上の版のSHAと全文。新規はnull。全文は衝突したときのマージに使う）,
 *   fresh（trueなら未送信の古い基準を使わず、このbaseShaで送る。衝突を並べて直したとき）
 * (4) アウトプット: 'saved' | 'merged'（他の端末の変更とまとめて送った） | 'offline' | 'conflict' | 'local'（トークンが無く端末にだけ保存）
 */
async function persistNote(note, meta, body, baseSha, baseText = null, fresh = false) {
    meta.updated = nowStamp();
    if (!meta.created) meta.created = meta.updated;

    if (note.isNew) { // 新規は保存のときにファイル名を決める（題名を入れ直しても追従する）
        const newPath = makeNotePath(meta.id, meta.title);
        if (newPath !== note.path) {
            setDraft(note.path, null);
            notes.delete(note.path);
            note.path = uniquePath(newPath);
            notes.set(note.path, note);
        }
    }

    const text = stringifyNote(meta, body);
    note.meta = meta;
    note.body = body;
    invalidate(note);
    note.pending = true;
    note.conflict = false;
    // 未送信が既にあるなら、最初の未送信のときの基準を使い続ける（途中の版はGitHubに無いため）
    const prev = fresh ? null : loadPending()[note.path];
    const entry = prev ? { text, baseSha: prev.baseSha, baseText: prev.baseText ?? null } : { text, baseSha, baseText };
    setPending(note.path, entry);
    setDraft(note.path, null);

    requestPersistentStorage(); // 端末に残した未送信の保存をブラウザが消さないように（brain #-180）

    const token = getToken();
    if (!token) return 'local';
    await flushPendingImages(token); // 本文が指す未送信の画像を先に送る（圏外なら何もしないで進む）
    const result = await pushNote(token, note, text, entry.baseSha);
    if (result === 'conflict') return await mergeOrMarkConflict(token, note, entry);
    return result;
}

/** 同じパスのノートが既にあれば「 2」「 3」…を付ける（新規作成で同じ秒・同じ題名が重なったとき用）。 */
function uniquePath(path) {
    if (!notes.has(path)) return path;
    for (let n = 2; ; n++) {
        const candidate = path.replace(/\.md$/, ` ${n}.md`);
        if (!notes.has(candidate)) return candidate;
    }
}

/**
 * 衝突の解消。
 * (2) インプット: note, choice — 'theirs'：GitHubの版を読み込む（端末の変更は捨てる）／'mine'：端末の版を別のノートとして保存し、元のノートはGitHubの版にする
 */
async function resolveConflict(note, choice) {
    const token = getToken();
    if (!token) return alert('トークンを入力してください');
    const mine = loadPending()[note.path];
    try {
        const remote = await fetchFile(token, OWNER, REPO, note.path);
        if (choice === 'mine' && mine) {
            const { meta, body } = parseNote(mine.text);
            const copyMeta = { ...meta, id: newNoteId(), title: `${meta.title || noteTitle(note)}（自分の版）`, created: '' };
            const copy = { path: '', sha: null, meta: copyMeta, body, isNew: true, pending: false, conflict: false, searchText: null };
            copy.path = uniquePath(makeNotePath(copyMeta.id, copyMeta.title));
            notes.set(copy.path, copy);
            editState = null;
            await saveNote(copy, copyMeta, body);
        }
        const fresh = makeNote(note.path, remote.content, remote.sha);
        notes.set(note.path, fresh);
        saveFileCache(note.path, remote.content);
        const index = loadIndex();
        index[note.path] = remote.sha;
        saveIndex(index);
        setPending(note.path, null);
        if (choice === 'theirs') selectedPath = note.path;
        toast(choice === 'mine' ? '自分の版を別のノートとして保存しました' : 'GitHubの版を読み込みました');
    } catch (error) {
        console.error(error);
        toast('解消できませんでした：' + error.message, true);
    }
    showStatus(true);
    renderAll();
}

// ===== 描画：一覧 =====

function searchTerms() {
    return searchQuery.split(/\s+/).map(normalizeForSearch).filter(Boolean);
}

function visibleNotes() {
    const terms = searchTerms();
    return [...notes.values()]
        .filter(n => !filterCategory || n.meta.category === filterCategory)
        .filter(n => !filterTag || allTags(n).includes(filterTag))
        .filter(n => matchesSearch(n, terms))
        .sort((a, b) => String(b.meta.updated || '').localeCompare(String(a.meta.updated || '')) || noteTitle(a).localeCompare(noteTitle(b), 'ja'));
}

function renderCategoryChips() {
    const all = [...notes.values()];
    const options = [['', 'すべて', all.length], ...CATEGORIES.map(c => [c, c, all.filter(n => n.meta.category === c).length])];
    chipsEl.innerHTML = options.map(([value, label, count]) =>
        `<button type="button" class="chip${filterCategory === value ? ' active' : ''}" data-category="${escapeHtml(value)}">${escapeHtml(label)} ${count}</button>`
    ).join('');
}

/** タグの絞り込み（属性のタグと本文の#タグ。件数の多い順）。 */
function renderTagFilter() {
    const counts = new Map();
    notes.forEach(n => allTags(n).forEach(t => counts.set(t, (counts.get(t) || 0) + 1)));
    if (filterTag && !counts.has(filterTag)) counts.set(filterTag, 0);
    const tags = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
    tagFilterEl.innerHTML = '<option value="">すべてのタグ</option>' + tags.map(([t, c]) =>
        `<option value="${escapeHtml(t)}"${t === filterTag ? ' selected' : ''}>${escapeHtml(t)}（${c}）</option>`).join('');
    tagFilterEl.classList.toggle('active', !!filterTag);
}

function renderList() {
    renderCategoryChips();
    renderTagFilter();
    const list = visibleNotes();
    const firstTerm = searchQuery.trim().split(/\s+/)[0] || '';
    countEl.textContent = (searchQuery.trim() || filterTag) ? `${list.length}件が見つかりました` : `${list.length}件`;
    if (list.length === 0) {
        listEl.innerHTML = `<p class="placeholder">${notes.size === 0 ? 'ノートがありません。トークンを入れて「読込」を押すか、「新規」で作ってください。' : '見つかりませんでした。'}</p>`;
        return;
    }
    listEl.innerHTML = list.map(n => {
        const tags = allTags(n).slice(0, 3).map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('');
        const mark = n.conflict ? '<span class="pending-mark">衝突</span>' : n.pending ? '<span class="pending-mark">未送信</span>' : n.isNew ? '<span class="pending-mark">下書き</span>' : '';
        return `<button type="button" class="note-row${n.path === selectedPath ? ' active' : ''}" data-key="${escapeHtml(noteKey(n))}">
            <div class="note-row-head"><span class="note-row-title">${escapeHtml(noteTitle(n) || '（無題）')}</span><span class="note-row-date">${escapeHtml(dateLabel(n.meta.updated))}</span></div>
            <div class="note-row-sub">${mark}${tags}<span class="note-row-snippet">${escapeHtml(snippetFor(n.body, firstTerm))}</span></div>
        </button>`;
    }).join('');
}

// ===== 描画：ノート =====

function renderNote() {
    const note = notes.get(selectedPath);
    layoutEl.classList.toggle('show-note', !!note);
    if (!note || !(editState && editState.path === note.path)) delete notePaneEl.dataset.editing;
    if (!note) {
        notePaneEl.innerHTML = '<div class="panel"><p class="placeholder">一覧からノートを選んでください。</p></div>';
        return;
    }
    if (editState && editState.path === note.path) {
        // 編集フォームを表示中なら描き直さない（読込が裏で終わっても、入力中の文字やカーソルを消さないため）
        if (notePaneEl.dataset.editing !== note.path) renderEditor(note);
    } else {
        renderViewer(note);
    }
}

function backButtonHtml() {
    return '<button type="button" class="btn btn-sub btn-small back-btn" data-action="back">← 一覧</button>';
}

function renderViewer(note) {
    const draft = loadDrafts()[note.path];
    const tags = allTags(note).map(t => `<a class="tag tag-link" href="#" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</a>`).join('');
    const backlinks = backlinksOf(note);
    const backlinkHtml = backlinks.length === 0
        ? `<p class="backlinks-empty">このノートへのリンクはまだありません。ほかのノートに [[${escapeHtml(noteTitle(note))}]] と書くとここに出ます。</p>`
        : '<ul class="backlinks-list">' + backlinks.map(n => `<li><a href="#${encodeURIComponent(noteKey(n))}">${escapeHtml(noteTitle(n))}</a>`
            + `<span class="backlinks-line">${escapeHtml(linkingLine(n, note))}</span></li>`).join('') + '</ul>';
    const notices = [];
    if (note.conflict) {
        const canMerge = typeof loadPending()[note.path]?.mergedBody === 'string';
        notices.push(`<div class="notice">他の端末でも同じ所が変更されていたため、この端末の保存を送れていません（今表示しているのはこの端末の版です）。
            <div class="edit-actions">
              ${canMerge ? '<button type="button" class="btn btn-primary btn-small" data-action="conflict-edit">両方の変更を並べて直す</button>' : ''}
              <button type="button" class="btn btn-sub btn-small" data-action="conflict-theirs">GitHubの版を読み込む（この端末の変更は捨てる）</button>
              <button type="button" class="btn btn-primary btn-small" data-action="conflict-mine">この端末の版を別のノートとして保存</button>
            </div></div>`);
    } else if (note.pending) {
        notices.push('<div class="notice">この端末にだけ保存されています（GitHubへ未送信）。オンラインで「保存」か「読込」を押すと送ります。</div>');
    }
    if (draft && !note.isNew) {
        notices.push(`<div class="notice">保存していない編集の下書きがあります。
            <div class="edit-actions">
              <button type="button" class="btn btn-sub btn-small" data-action="discard-draft">下書きを捨てる</button>
              <button type="button" class="btn btn-primary btn-small" data-action="edit">下書きの続きを編集</button>
            </div></div>`);
    }
    notePaneEl.innerHTML = `<div class="panel">
        <div class="note-head">${backButtonHtml()}<h2 class="note-title">${escapeHtml(noteTitle(note) || '（無題）')}</h2>
          <button type="button" class="btn btn-sub btn-small" data-action="graph">グラフ</button>
          <button type="button" class="btn btn-sub btn-small" data-action="edit">編集</button></div>
        <div class="note-meta">${note.meta.category ? `<span>${escapeHtml(note.meta.category)}</span>` : ''}${tags}
          ${note.meta.updated ? `<span>更新 ${escapeHtml(note.meta.updated)}</span>` : ''}</div>
        ${notices.join('')}
        <div class="md">${renderMarkdown(note.body, { resolveLink }) || '<p class="placeholder">（本文なし）</p>'}</div>
        <div class="backlinks"><h3 class="backlinks-title">このノートへのリンク（${backlinks.length}）</h3>${backlinkHtml}</div>
      </div>`;
    hydrateImages(notePaneEl);
}

function renderEditor(note) {
    const draft = loadDrafts()[note.path];
    const meta = draft ? draft.meta : note.meta;
    const body = draft ? draft.body : note.body;
    const categoryOptions = CATEGORIES.map(c => `<option value="${escapeHtml(c)}"${meta.category === c ? ' selected' : ''}>${escapeHtml(c)}</option>`).join('');
    notePaneEl.innerHTML = `<div class="panel">
        <div class="edit-row">${backButtonHtml()}
          <input type="text" class="form-input edit-title" id="edit-title" placeholder="題名" value="${escapeHtml(meta.title || (note.isNew ? '' : noteTitle(note)))}"></div>
        <div class="edit-row">
          <select class="form-select" id="edit-category">${categoryOptions}</select>
          <input type="text" class="form-input edit-tags" id="edit-tags" placeholder="タグ（カンマ区切り）" value="${escapeHtml(noteTags({ meta }).join(', '))}">
        </div>
        <textarea class="form-textarea edit-body" id="edit-body" placeholder="本文（Markdown）">${escapeHtml(body)}</textarea>
        <div class="edit-actions edit-actions--split">
          <button type="button" class="btn btn-sub btn-small" data-action="add-image">画像を追加</button>
          <input type="file" id="edit-image-input" accept="image/*" hidden>
          <span class="edit-actions-spacer"></span>
          <button type="button" class="btn btn-sub" data-action="cancel-edit">キャンセル</button>
          <button type="button" class="btn btn-primary" data-action="save">保存</button>
        </div>
        <p class="edit-note">[[題名]] でほかのノートへのリンク、#タグ だけの行でタグになります。画像は ![[ファイル名]] で入ります。書きかけの内容は、この端末に下書きとして自動で残ります。</p>
      </div>`;
    notePaneEl.dataset.editing = note.path;
    if (note.isNew && !meta.title) document.getElementById('edit-title').focus();
}

/** 編集フォームの今の値（属性と本文）。 */
function readEditor(note) {
    const meta = { ...note.meta };
    meta.title = document.getElementById('edit-title').value.trim();
    meta.category = document.getElementById('edit-category').value;
    meta.tags = parseTagInput(document.getElementById('edit-tags').value);
    return { meta, body: document.getElementById('edit-body').value };
}

function renderAll() {
    renderList();
    if (graphView.isOpen()) graphView.render();
    else renderNote();
}

// ===== 画面の切り替え（URLの#でノートを指す。iPhoneの戻る操作で一覧に戻れるように） =====

function openNote(key) {
    const target = `#${encodeURIComponent(key)}`;
    if (location.hash === target) route();
    else location.hash = target;
}

function route() {
    const key = decodeURIComponent(location.hash.slice(1));
    if (key === 'graph' || key.startsWith('graph:')) { // グラフ画面
        const center = findNoteByKey(key.slice(6));
        editState = null;
        selectedPath = center ? center.path : '';
        layoutEl.classList.add('show-note');
        delete notePaneEl.dataset.editing;
        renderList();
        graphView.open(center ? noteKey(center) : '');
        window.scrollTo(0, 0);
        return;
    }
    graphView.close();
    const note = findNoteByKey(key);
    const nextPath = note ? note.path : '';
    if (editState && editState.path !== nextPath) editState = null; // 別のノートへ移ったら編集をやめる（下書きは残る）
    selectedPath = nextPath;
    renderAll();
    if (note) window.scrollTo(0, 0);
}

window.addEventListener('hashchange', route);

// ===== 操作 =====

searchEl.addEventListener('input', () => { searchQuery = searchEl.value; renderList(); });

tagFilterEl.addEventListener('change', () => { filterTag = tagFilterEl.value; renderList(); });

/** タグで絞り込んだ一覧を出す（スマホでは一覧の画面へ戻る）。 */
function showTag(tag) {
    filterTag = tag;
    if (window.matchMedia('(max-width: 760px)').matches && location.hash) location.hash = '';
    else renderList();
    window.scrollTo(0, 0);
}

chipsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-category]');
    if (!btn) return;
    filterCategory = btn.dataset.category;
    renderList();
});

listEl.addEventListener('click', (e) => {
    const row = e.target.closest('.note-row');
    if (row) openNote(row.dataset.key);
});

/** 新しいノートを作って編集を始める（「新規」ボタンと、まだ無いノートへのリンクから）。 */
function createNote(title = '', category = filterCategory || CATEGORIES[0]) {
    const id = newNoteId();
    const meta = { id, title, category, tags: [] };
    const note = { path: uniquePath(makeNotePath(id, title)), sha: null, meta, body: '', isNew: true, pending: false, conflict: false, searchText: null };
    notes.set(note.path, note);
    editState = { path: note.path, baseSha: null, baseText: null };
    setDraft(note.path, { meta, body: '', isNew: true });
    openNote(noteKey(note));
}

document.getElementById('new-btn').addEventListener('click', () => createNote());
document.getElementById('graph-btn').addEventListener('click', () => { location.hash = '#graph'; });

/**
 * 題名を変えたとき、ほかのノートの[[旧題名]]を[[新題名]]に書き換える（確認してから）。
 * (2) インプット: note（題名を変えたノート）, oldTitle
 */
async function rewriteLinksAfterRename(note, oldTitle) {
    const newTitle = noteTitle(note);
    if (!oldTitle || normTitle(oldTitle) === normTitle(newTitle)) return;
    const key = normTitle(oldTitle);
    const targets = [...notes.values()].filter(n => n !== note && noteLinks(n).includes(key));
    if (targets.length === 0) return;
    if (!confirm(`「${oldTitle}」へのリンクが${targets.length}件のノートにあります。新しい題名「${newTitle}」に書き換えますか？`)) return;
    let offline = 0, conflict = 0;
    for (const n of targets) {
        const result = await persistNote(n, { ...n.meta }, replaceLinkTarget(n.body, oldTitle, newTitle), n.sha, n.sha ? loadFile(n.path) : null);
        if (result === 'offline' || result === 'local') offline++;
        if (result === 'conflict') conflict++;
    }
    renderList();
    toast(conflict ? `${targets.length}件を書き換えました（うち${conflict}件は他の端末の変更と衝突）`
        : offline ? `${targets.length}件を書き換えました（端末に保存、未送信${offline}件）` : `${targets.length}件のリンクを書き換えました`, conflict > 0);
    showStatus(!offline);
}

notePaneEl.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('.md-copy-btn');
    if (copyBtn) return copyCode(copyBtn);

    const missing = e.target.closest('.wikilink--missing');
    if (missing) {
        e.preventDefault();
        const current = notes.get(selectedPath);
        if (confirm(`ノート「${missing.dataset.newTitle}」はまだありません。作りますか？`)) {
            createNote(missing.dataset.newTitle, current?.meta.category || filterCategory || CATEGORIES[0]);
        }
        return;
    }
    const tagLink = e.target.closest('[data-tag]');
    if (tagLink) {
        e.preventDefault();
        showTag(tagLink.dataset.tag);
        return;
    }

    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const note = notes.get(selectedPath);
    const action = btn.dataset.action;

    if (action === 'back') {
        if (history.length > 1 && location.hash) history.back();
        else location.hash = '';
        return;
    }
    if (!note) return;

    if (action === 'graph') {
        location.hash = `#graph:${encodeURIComponent(noteKey(note))}`;
    } else if (action === 'edit') {
        const p = loadPending()[note.path];
        editState = note.pending
            ? { path: note.path, baseSha: p?.baseSha ?? null, baseText: p?.baseText ?? null }
            : { path: note.path, baseSha: note.sha, baseText: note.sha ? loadFile(note.path) : null };
        renderNote();
    } else if (action === 'cancel-edit') {
        const draft = loadDrafts()[note.path];
        const { meta, body } = readEditor(note);
        const changed = body !== note.body || meta.title !== (note.meta.title || '') || meta.category !== note.meta.category
            || noteTags({ meta }).join(',') !== noteTags(note).join(',');
        if ((changed || draft) && !confirm('編集した内容を捨てますか？')) return;
        setDraft(note.path, null);
        editState = null;
        if (note.isNew && !note.pending) { // 一度も保存していない新規は消す
            notes.delete(note.path);
            location.hash = '';
            return;
        }
        renderAll();
    } else if (action === 'save') {
        const { meta, body } = readEditor(note);
        if (!meta.title) meta.title = '無題';
        if (hasConflictMarks(body) && !confirm('本文に衝突の印（<<<<<<< ／ >>>>>>>）が残っています。このまま保存しますか？')) return;
        const oldTitle = note.isNew ? '' : noteTitle(note);
        btn.disabled = true;
        try {
            await saveNote(note, meta, body);
            await rewriteLinksAfterRename(note, oldTitle);
        } catch (error) {
            console.error(error);
            toast('保存できませんでした：' + error.message, true);
        }
        const key = noteKey(note);
        if (location.hash !== `#${encodeURIComponent(key)}`) history.replaceState(null, '', `#${encodeURIComponent(key)}`);
        renderAll();
    } else if (action === 'discard-draft') {
        if (!confirm('下書きを捨てますか？')) return;
        setDraft(note.path, null);
        renderNote();
    } else if (action === 'conflict-theirs') {
        if (!confirm('この端末の変更を捨てて、GitHubの版を読み込みますか？')) return;
        await resolveConflict(note, 'theirs');
    } else if (action === 'conflict-mine') {
        await resolveConflict(note, 'mine');
    } else if (action === 'conflict-edit') {
        // 並べた本文（<<<<<<< この端末 … ======= … >>>>>>> 他の端末）を下書きにして編集を始める。保存するとGitHubの今の版を基準に送る
        const p = loadPending()[note.path];
        if (!p || typeof p.mergedBody !== 'string') return;
        setDraft(note.path, { meta: { ...note.meta, ...p.mergedMeta, id: note.meta.id }, body: p.mergedBody, isNew: false });
        editState = { path: note.path, baseSha: p.remoteSha, baseText: p.remoteText, fresh: true };
        renderNote();
        toast('<<<<<<< と >>>>>>> の間を直して、印の行を消してから保存してください');
    } else if (action === 'add-image') {
        document.getElementById('edit-image-input')?.click();
    }
});

notePaneEl.addEventListener('change', async (e) => {
    if (e.target.id !== 'edit-image-input' || !editState) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const note = notes.get(editState.path);
    const btn = notePaneEl.querySelector('[data-action="add-image"]');
    if (btn) { btn.disabled = true; btn.textContent = '画像を保存中…'; }
    try {
        const { blob, base64 } = await compressPhoto(file);
        const name = `${note.meta.id || 'n'}_${newNoteId().slice(1)}.jpg`;
        const result = await addImage(name, blob, base64, noteTitle(note));
        insertAtCursor(document.getElementById('edit-body'), `![[${name}]]\n`);
        toast(result === 'saved' ? '画像を追加しました（ノートを保存すると本文に残ります）'
            : result === 'local' ? 'トークンが無いため、画像を端末に残しました（トークンを入れて保存すると送ります）'
            : '圏外のため画像を端末に残しました。電波が戻ったら、読込・保存のときに送ります');
        showStatus(result === 'saved');
    } catch (error) {
        console.error(error);
        toast('画像を追加できませんでした：' + error.message, true);
    }
    if (btn) { btn.disabled = false; btn.textContent = '画像を追加'; }
});

/** textareaのカーソル位置に文字を差し込み、下書きにも残す。 */
function insertAtCursor(textarea, text) {
    if (!textarea) return;
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? start;
    const before = textarea.value.slice(0, start);
    const insert = (before && !before.endsWith('\n') ? '\n' : '') + text;
    textarea.value = before + insert + textarea.value.slice(end);
    textarea.selectionStart = textarea.selectionEnd = start + insert.length;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

// ===== 画像の表示（非公開リポジトリのため、トークン付きで取り、端末のCache Storageに残して圏外でも出せるようにする） =====
const ATTACHMENT_DIR = `${NOTE_DIR}/attachments`;
const IMAGE_CACHE = 'note-attachments';
const imageUrls = new Map(); // ファイル名 -> blob URL（この画面を開いている間だけ）

async function putImageCache(name, blob) {
    imageUrls.set(name, URL.createObjectURL(blob));
    try {
        const cache = await caches.open(IMAGE_CACHE);
        await cache.put(new Request(`./__attachments/${encodeURIComponent(name)}`), new Response(blob, { headers: { 'Content-Type': blob.type || 'image/jpeg' } }));
    } catch (_) { /* Cache Storageが使えない環境では、この画面を開いている間だけ覚える */ }
}

async function getImageUrl(name) {
    if (imageUrls.has(name)) return imageUrls.get(name);
    try {
        const cache = await caches.open(IMAGE_CACHE);
        const hit = await cache.match(new Request(`./__attachments/${encodeURIComponent(name)}`))
            || await (await caches.open(PENDING_IMAGE_CACHE)).match(pendingImageKey(name)); // 未送信の画像
        if (hit) { const url = URL.createObjectURL(await hit.blob()); imageUrls.set(name, url); return url; }
    } catch (_) { /* 何もしない */ }
    const token = getToken();
    if (!token) throw new Error('トークンがありません');
    const blob = await fetchBlob(token, OWNER, REPO, `${ATTACHMENT_DIR}/${name}`);
    await putImageCache(name, blob);
    return imageUrls.get(name);
}

// ===== 圏外で追加した画像（未送信）（2026-11-30、brain #-180） =====
// 圏外・トークン無しで追加した画像は、Cache Storageの note-pending（キー ./__pending/<ファイル名>）に残し、
// 電波が戻ったら（読込・ノートの保存・上のバーの「保存」のとき）送る。送れたら消す（自動では消さない）。
// 「キャッシュ更新」では消さない（消すのは note-shell だけ）
const PENDING_IMAGE_CACHE = 'note-pending';
const pendingImageNames = new Set(); // 未送信の画像のファイル名（件数の表示に使う。起動時にCache Storageから読む）
const pendingImageKey = (name) => new Request(`./__pending/${encodeURIComponent(name)}`);

async function loadPendingImageNames() {
    pendingImageNames.clear();
    try {
        const cache = await caches.open(PENDING_IMAGE_CACHE);
        for (const req of await cache.keys()) {
            const m = new URL(req.url).pathname.match(/\/__pending\/([^/]+)$/);
            if (m) pendingImageNames.add(decodeURIComponent(m[1]));
        }
    } catch (_) { /* Cache Storageが使えない環境 */ }
}

/**
 * 画像を1枚追加する。送れればGitHubへ、圏外・トークン無しなら端末に未送信として残す。
 * (2) インプット: name（ファイル名）, blob, base64, title（コミットの説明に使うノートの題名）
 * (4) アウトプット: 'saved' | 'offline' | 'local'（トークンが無い）
 */
async function addImage(name, blob, base64, title) {
    await putImageCache(name, blob); // 表示用（圏外でもすぐ出す）
    const token = getToken();
    if (token) {
        try {
            await saveBinary(token, OWNER, REPO, `${ATTACHMENT_DIR}/${name}`, base64, `docs: ナレッジアプリから画像を追加（${title}）`);
            return 'saved';
        } catch (error) {
            if (!isNetworkError(error)) throw error;
        }
    }
    const cache = await caches.open(PENDING_IMAGE_CACHE); // 使えない環境ではここで失敗し、「追加できませんでした」と出す
    await cache.put(pendingImageKey(name), new Response(blob, {
        headers: { 'Content-Type': 'image/jpeg', 'X-Note-Title': encodeURIComponent(title) }
    }));
    pendingImageNames.add(name);
    requestPersistentStorage();
    return token ? 'offline' : 'local';
}

/** 未送信の画像を順に送る。送れたものは端末から消す。圏外なら途中でやめる（エラーは投げない）。 */
async function flushPendingImages(token) {
    if (!token || pendingImageNames.size === 0) return;
    let cache;
    try { cache = await caches.open(PENDING_IMAGE_CACHE); } catch (_) { return; }
    for (const name of [...pendingImageNames]) {
        const hit = await cache.match(pendingImageKey(name));
        if (!hit) { pendingImageNames.delete(name); continue; }
        const title = decodeURIComponent(hit.headers.get('X-Note-Title') || '');
        try {
            const base64 = await blobToBase64(await hit.blob());
            await saveBinary(token, OWNER, REPO, `${ATTACHMENT_DIR}/${name}`, base64, `docs: ナレッジアプリから画像を追加（${title || name}）`);
        } catch (error) {
            if (isNetworkError(error)) return;
            // 422＝もうある（前回、送れたのに応答が届かなかった）。送れたものとして消す。それ以外は残して次の機会に
            if (error.status !== 422) { console.error(error); continue; }
        }
        await cache.delete(pendingImageKey(name));
        pendingImageNames.delete(name);
    }
}

/** 表示した本文の ![[画像]] に、画像を読み込んで入れる。 */
function hydrateImages(root) {
    root.querySelectorAll('.md-image[data-attachment]').forEach(async (el) => {
        const name = el.dataset.attachment;
        try {
            const url = await getImageUrl(name);
            el.innerHTML = `<img src="${url}" alt="${escapeHtml(name)}" loading="lazy">`;
        } catch (error) {
            el.innerHTML = `<span class="md-image-status">${isNetworkError(error) ? '画像はオンラインのときに表示されます' : '画像を読み込めませんでした'}（${escapeHtml(name)}）</span>`;
        }
    });
}

// 編集中の内容は入力のたびに下書きとして端末に残す（iPhoneでタブが再読み込みされても消えないように）
notePaneEl.addEventListener('input', (e) => {
    if (!editState || !e.target.closest('#edit-title, #edit-category, #edit-tags, #edit-body')) return;
    const note = notes.get(editState.path);
    if (!note) return;
    const { meta, body } = readEditor(note);
    setDraft(note.path, { meta, body, isNew: note.isNew });
});

async function copyCode(btn) {
    const code = btn.parentElement.querySelector('code')?.textContent ?? '';
    try {
        await navigator.clipboard.writeText(code);
    } catch (_) { // 古い環境向け
        const ta = document.createElement('textarea');
        ta.value = code;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
    }
    btn.textContent = 'コピーしました';
    btn.classList.add('done');
    setTimeout(() => { btn.textContent = 'コピー'; btn.classList.remove('done'); }, 1500);
}

// ===== 上部バー =====

document.querySelectorAll('.js-load-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const token = getToken();
        if (!token) return alert('トークンを入力してください');
        tokenInput.value = token;
        saveToken(token);
        loadAll(token, false);
    });
});

// 「保存」：トークンを端末に覚え、未送信の保存があれば送る
document.querySelectorAll('.js-save-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const token = tokenInput.value.trim();
        if (!token) return alert('トークンを入力してください');
        saveToken(token);
        if (pendingCount() === 0) { toast('トークンを保存しました'); return; }
        try {
            await flushPendingImages(token);
            await flushPending(token);
        } catch (error) {
            console.error(error);
            toast('送れませんでした：' + error.message, true);
        }
        const left = pendingCount();
        toast(left ? `未送信が${left}件残っています` : '未送信の保存をすべて送りました', !!left);
        showStatus(true);
        renderAll();
    });
});

document.querySelectorAll('.js-cache-reset-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（ノート・画像と未送信の保存は消えません）')) return;
        try {
            if ('caches' in window) {
                // 消すのはアプリ本体の note-shell だけ（2026-11-30、brain #-180）。見た画像（note-attachments）と
                // 未送信の画像（note-pending）は残す。同じドメインの他のアプリのキャッシュにも触れない
                await caches.delete('note-shell');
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
    route();
    registerShellWorker(); // 圏外でもnoteを開けるように、アプリ本体を端末に残す（sw.js、brain #-180）
    loadPendingImageNames().then(() => {
        if (pendingImageNames.size) showStatus(false);
        if (saved) loadAll(saved, true);
    });
}
