// [RP-INBOX] 機能の記号（資料はreport/docs/inbox.md。2026-12-22、brain #-618）
// 報告書の受信トレイ。各部署がご本人へ書いた報告書（app_data/docs/report/）を、メールの受信トレイのように一覧で見る。
// 左のフォルダ（[RP-FOLDER]。アプリ／アプリ名、部署／作業のジャンル）を選び、状態・返信の対応待ちで絞ると、その場で一覧が増減する。報告書を開くと、状態（未確認・保留・承認）を押して変え、
// 返信欄に指示を書ける。部署の対応は返信の返信としてスレッドで連なる（書き方は modules/model.js の冒頭）。
// 書き込みは端末に未送信として残してから送る（圏外でも押せる）。
// [RP-SEARCH] 一覧の上の検索（入れるとフォルダ・状態の絞り込みを外して全部から探す）。[RP-KEEP] お気に入り（☆）とメモ（本文の文を選んで残す）は
// app_data/report/keep.md に置き、左のフォルダの「★ お気に入り」「メモ」で見返す（2026-12-26、brain #-653）。
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { fetchFile, saveFile, listDir } from './modules/github.js?v=4';
import { loadToken, saveToken, loadFiles, saveFiles, loadFilter, saveFilter, loadPending, savePending, loadKeep, saveKeep } from './modules/storage.js?v=4';
import { STATUSES, ME, parseReport, openCount, applyStatus, applyReply, applyMark, nowStr, folderTree, inFolder,
    normalize, searchTerms, matches, snippet, hitRanges,
    KEEP_PATH, parseKeep, applyFav, applyMemoAdd, applyMemoEdit, applyMemoDelete } from './modules/model.js?v=4';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=4';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
const REPO = 'app_data';
const DIR = 'docs/report';

const view = document.getElementById('report-view');
let files = {};                    // { name: { sha, text } }。起動時にIndexedDBから読む（filesLoaded）（送った書き込みを含む、GitHubの最新の写し）
const filesLoaded = loadFiles().then(f => { files = f; });   // 端末の写し（IndexedDB。2026-12-23、brain #-629）
let reports = [];                  // parseReport の結果（未送信の書き込みを当てたもの）
// 絞り込み：状態・対応待ちあり・フォルダ（[RP-FOLDER]。2026-12-23にジャンル・部署のボタンから左のフォルダへ替えた）
const savedFilter = loadFilter() || {};
let filter = {
    statuses: Array.isArray(savedFilter.statuses) ? savedFilter.statuses : ['未確認'],
    open: !!savedFilter.open,
    folder: savedFilter.folder || 'all',
    collapsed: Array.isArray(savedFilter.collapsed) ? savedFilter.collapsed : [],   // 閉じた1段目（既定は全部開く）
};
let drawerOpen = false;            // スマホの幅で、フォルダの一覧を開いているか
let replyTo = null;                // 返信欄を開いている返信の番号（null＝どこも開いていない）
let flash = '';                    // 開いた報告書の上に出す一言（承認して次へ進んだとき）
let offline = false;
let query = '';                    // [RP-SEARCH] 検索の言葉（端末には覚えない）
let keepFile = loadKeep();         // [RP-KEEP] keep.md の写し { sha, text }
let keep = { favs: [], memos: [] }; // parseKeep の結果（未送信を当てたもの）
let memoDraft = null;              // 開いているメモの欄 { quote }（null＝閉じている）
let selQuote = '';                 // 本文で選んでいる文
let markQuote = '';                // 開いた報告書で色を付ける文（メモから開いたとき）
const isKeepOp = (op) => ['fav', 'memo-add', 'memo-edit', 'memo-del'].includes(op.kind);
const favSet = () => new Set(keep.favs.map(f => f.name));
const memoNames = () => new Set(keep.memos.map(m => m.name));

function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function getToken() { return document.querySelector('.js-token-input')?.value.trim() || ''; }

function setNetworkStatus() {
    const el = document.getElementById('network-status-top');
    if (!el) return;
    const n = loadPending().length;
    const base = offline
        ? '<span class="status-badge offline-badge">オフライン（前回の内容）</span>'
        : '<span class="status-badge online-badge">オンライン（最新）</span>';
    el.innerHTML = base + (n ? ` <span class="status-badge pending-badge">未送信 ${n}件</span>` : '');
}

// ===== 書き込みの操作（未送信に積んでから送る） =====

function transformOf(op) {
    if (op.kind === 'status') return (t) => applyStatus(t, op.status);
    if (op.kind === 'reply') return (t) => applyReply(t, { parent: op.parent, who: ME, at: op.at, body: op.body });
    if (op.kind === 'mark') return (t) => applyMark(t, op.id, op.mark);
    if (op.kind === 'fav') return (t) => applyFav(t, op.name, op.on, op.at);
    if (op.kind === 'memo-add') return (t) => applyMemoAdd(t, { at: op.at, name: op.name, quote: op.quote, note: op.note });
    if (op.kind === 'memo-edit') return (t) => applyMemoEdit(t, op.memoKey, op.note);
    if (op.kind === 'memo-del') return (t) => applyMemoDelete(t, op.memoKey);
    return (t) => t;
}

function rebuild() {
    const pending = loadPending();
    reports = Object.entries(files).map(([name, f]) => {
        let text = f.text;
        pending.filter(op => op.name === name && !isKeepOp(op)).forEach(op => { text = transformOf(op)(text); });
        return parseReport(name, text);
    }).sort((a, b) => (b.latest.localeCompare(a.latest)) || b.name.localeCompare(a.name));
    let kt = keepFile.text || '';
    pending.filter(isKeepOp).forEach(op => { kt = transformOf(op)(kt); });
    keep = parseKeep(kt);
}

function pushOp(op) {
    const list = loadPending();
    list.push({ ...op, at: op.at || nowStr(), key: Date.now() + Math.random() });
    savePending(list);
    rebuild();
    requestPersistentStorage();
    flush();
}

// keep.md は、まだ無ければ（404）新しく作る
async function putWithRetry(token, name, transform, message, isKeep = false) {
    const path = isKeep ? KEEP_PATH : `${DIR}/${name}`;
    const store = (v) => { if (isKeep) { keepFile = v; saveKeep(v); } else files[name] = v; };
    for (let attempt = 0; attempt < 2; attempt++) {
        let content = '', sha;
        try { ({ content, sha } = await fetchFile(token, OWNER, REPO, path)); }
        catch (error) { if (!(isKeep && error.status === 404)) throw error; }
        const next = transform(content);
        if (next === content) { store({ sha: sha || null, text: content }); return; }
        try {
            const { newSha } = await saveFile(token, OWNER, REPO, path, next, sha, message);
            store({ sha: newSha, text: next });
            return;
        } catch (error) {
            if (error.status !== 409 || attempt === 1) throw error;   // 409：同時に書いた。取り直してもう1回
        }
    }
}

// 送っている間に積まれた分は、終わってからもう1回送る（検査役の指摘、2026-12-22）
let flushing = null;
let flushAgain = false;
function flush() {
    if (flushing) { flushAgain = true; return flushing; }
    flushing = doFlush().finally(() => {
        flushing = null;
        setNetworkStatus();
        if (flushAgain && !offline) { flushAgain = false; flush(); }
        flushAgain = false;
    });
    return flushing;
}
async function doFlush() {
    await filesLoaded;   // 写しを読み終える前に送ると、読んだ写しで上書きされるため
    const token = getToken();
    if (!token) return;
    for (const op of loadPending()) {
        const label = { status: `確認を「${op.status}」に`, reply: '返信を足す', mark: `返信${op.id}を「${op.mark}」に`,
            fav: op.on ? 'お気に入りに足す' : 'お気に入りから外す', 'memo-add': 'メモを足す', 'memo-edit': 'メモのひと言を直す', 'memo-del': 'メモを消す' }[op.kind];
        try {
            await putWithRetry(token, op.name, transformOf(op), `report: ${label}（${op.name || op.memoKey}）`, isKeepOp(op));
        } catch (error) {
            if (error.offline || !error.status) { offline = true; return; }   // 圏外：残して次の機会に
            if (error.status !== 404) { console.error(error); return; }        // 404：ファイルが片付いた。外す
        }
        savePending(loadPending().filter(p => p.key !== op.key));
        saveFiles(files);
    }
    offline = false;
    rebuild();
    render();
}

// ===== 読み込み =====

async function loadAll(token, silent = false) {
    if (!token) { if (!silent) alert('トークンを入力してください'); render(); return; }
    try {
        const list = (await listDir(token, OWNER, REPO, DIR)).filter(f => f.type === 'file' && f.name.endsWith('.md') && !f.name.startsWith('_'));
        const next = {};
        const need = list.filter(f => files[f.name]?.sha !== f.sha);
        for (const f of list) if (files[f.name]?.sha === f.sha) next[f.name] = files[f.name];
        // 変わったものだけ読む（6件ずつ）
        for (let i = 0; i < need.length; i += 6) {
            const got = await Promise.all(need.slice(i, i + 6).map(f => fetchFile(token, OWNER, REPO, `${DIR}/${f.name}`).then(r => [f.name, r])));
            got.forEach(([name, r]) => { next[name] = { sha: r.sha, text: r.content }; });
        }
        files = next;
        saveFiles(files);
        // [RP-KEEP] お気に入りとメモ（版の印が変わったときだけ読む。まだ無ければ空）
        const kd = (await listDir(token, OWNER, REPO, KEEP_PATH.replace(/\/[^/]+$/, ''))).find(f => f.name === KEEP_PATH.split('/').pop());
        if (!kd) keepFile = { sha: null, text: '' };
        else if (kd.sha !== keepFile.sha) { const r = await fetchFile(token, OWNER, REPO, KEEP_PATH); keepFile = { sha: r.sha, text: r.content }; }
        saveKeep(keepFile);
        offline = false;
    } catch (error) {
        console.error(error);
        offline = true;
        if (!error.offline && !silent) alert(`読み込みに失敗しました（${error.message}）。トークンが「${OWNER}/${REPO}」を読めるか確認してください。`);
    }
    rebuild();
    setNetworkStatus();
    render();
    if (loadPending().length) flush();
}

// ===== 絞り込み =====

// 検索中は言葉だけで、お気に入り・メモのフォルダはその中だけで決める（状態の絞り込みは当てない）
function passes(r, skip = '') {
    if (query) return matches(r, searchTerms(query));
    if (filter.folder === 'fav') return favSet().has(r.name);
    if (filter.folder === 'memo') return memoNames().has(r.name);
    if (skip !== 'status' && !filter.statuses.includes(r.status)) return false;
    if (skip !== 'open' && filter.open && !openCount(r)) return false;
    if (skip !== 'folder' && !inFolder(r, filter.folder)) return false;
    return true;
}
function shown() { return reports.filter(r => passes(r)); }

function countBy(skip, key) {
    const m = new Map();
    reports.filter(r => passes(r, skip)).forEach(r => { const k = key(r); if (k) m.set(k, (m.get(k) || 0) + 1); });
    return m;
}
function chip(attrs, label, n, on) {
    return `<button class="chip${on ? ' on' : ''}" ${attrs}>${escapeHtml(label)}<span class="n">${n ?? 0}</span></button>`;
}

function renderFilter() {
    const st = countBy('status', r => r.status);
    const openN = reports.filter(r => passes(r, 'open') && openCount(r)).length;
    return `<div class="filter panel"><div class="f-row"><span class="f-label">状態</span><div class="f-chips">
      ${STATUSES.map(s => chip(`data-status="${s}"`, s, st.get(s), filter.statuses.includes(s))).join('') + chip('data-open="1"', '対応待ちあり', openN, filter.open)}
    </div></div></div>`;
}

// [RP-FOLDER] 左のフォルダ。（ ）の数は未確認の件数（状態の絞り込みに関係なく数える。メールの未読の数と同じ）
function folderLabel(key) {
    if (key === 'all') return 'すべて';
    if (key === 'inbox') return '受信トレイ';
    if (key === 'fav') return '★ お気に入り';
    if (key === 'memo') return 'メモ';
    return key.split('/').join(' ／ ');
}
// 1段目と、3段目のある2段目（情報部 ＞ 調べ物 など）は「▾」で閉じられる（閉じたものを端末に覚える）
function renderFolders() {
    const unread = (key) => reports.filter(r => r.status === '未確認' && inFolder(r, key)).length;
    // n：（ ）に出す数。plain＝太字にしない（お気に入り・メモは未確認の数ではなく件数）
    const item = (key, label, cls = '', n = unread(key), plain = false) => `<button class="fd${filter.folder === key ? ' on' : ''}${n && !plain ? ' has-unread' : ''} ${cls}" data-folder="${escapeHtml(key)}">
          <span class="fd-name">${escapeHtml(label)}</span>${n ? `<span class="fd-n">(${n})</span>` : ''}</button>`;
    const isOpen = (key) => !filter.collapsed.includes(key) || filter.folder.startsWith(key + '/');
    const caret = (key, open) => `<button class="fd-caret" data-toggle="${escapeHtml(key)}" aria-label="開く・閉じる">${open ? '▾' : '▸'}</button>`;
    const tree = folderTree(reports).map(t => {
        const open = isOpen(t.name);
        const kids = open ? t.children.map(c => {
            const key = `${t.name}/${c.name}`;
            if (!c.children.length) return item(key, c.name, 'fd-sub');
            const o2 = isOpen(key);
            return `<div class="fd-top-row fd-sub-row">${caret(key, o2)}${item(key, c.name, 'fd-sub-parent')}</div>
              ${o2 ? c.children.map(g => item(`${key}/${g.name}`, g.name, 'fd-sub2')).join('') : ''}`;
        }).join('') : '';
        return `<div class="fd-group">
          <div class="fd-top-row">${caret(t.name, open)}${item(t.name, t.name, 'fd-top')}</div>${kids}
        </div>`;
    }).join('');
    return `<nav class="folders panel${drawerOpen ? ' open' : ''}">
      ${item('inbox', '受信トレイ')}${item('all', 'すべて')}
      ${item('fav', '★ お気に入り', '', keep.favs.filter(f => files[f.name]).length, true)}${item('memo', 'メモ', '', keep.memos.length, true)}
      <div class="fd-sep"></div>${tree}
    </nav>`;
}

function bindFilter(root = view) {
    const set = (patch) => { filter = { ...filter, ...patch }; saveFilter(filter); render(); };
    root.querySelectorAll('[data-status]').forEach(b => b.addEventListener('click', () => {
        const s = b.dataset.status;
        set({ statuses: filter.statuses.includes(s) ? filter.statuses.filter(x => x !== s) : [...filter.statuses, s] });
    }));
    root.querySelector('[data-open]')?.addEventListener('click', () => set({ open: !filter.open }));
    root.querySelectorAll('[data-folder]').forEach(b => b.addEventListener('click', () => {
        const key = b.dataset.folder;
        // 1段目を押したら、中も開く
        const collapsed = filter.collapsed.filter(x => x !== key);
        drawerOpen = false;
        query = '';   // フォルダを選んだら検索をやめる
        set({ folder: key, collapsed });
    }));
    root.querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', () => {
        const t = b.dataset.toggle;
        set({ collapsed: filter.collapsed.includes(t) ? filter.collapsed.filter(x => x !== t) : [...filter.collapsed, t] });
    }));
    root.querySelector('[data-drawer]')?.addEventListener('click', () => { drawerOpen = !drawerOpen; render(); });
    root.querySelector('.fd-backdrop')?.addEventListener('click', () => { drawerOpen = false; render(); });
}

// ===== 受信トレイ =====

function shortDate(s) { const m = String(s).match(/^\d{4}-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?/); return m ? `${Number(m[1])}/${Number(m[2])}${m[3] ? ' ' + m[3] : ''}` : s; }

// [RP-SEARCH] 当たった言葉に色を付けた文（HTML）
function markTerms(text, terms) {
    const hit = new Array(text.length).fill(false);
    hitRanges(text, terms).forEach(([a, b]) => hit.fill(true, a, b));
    let html = '', on = false;
    for (let i = 0; i < text.length; i++) {
        if (hit[i] !== on) { html += hit[i] ? '<mark>' : '</mark>'; on = hit[i]; }
        html += escapeHtml(text[i]);
    }
    return html + (on ? '</mark>' : '');
}

function renderRows(list) {
    const terms = query ? searchTerms(query) : [];
    const favs = favSet();
    return list.map(r => {
        const open = openCount(r);
        const replies = r.entries.length;
        return `<button class="row${r.status === '未確認' ? ' unread' : ''}" data-open-report="${escapeHtml(r.name)}">
          <span class="row-top"><span class="st st-${r.status}">${r.status}</span><span class="row-title">${favs.has(r.name) ? '<span class="row-fav">★</span>' : ''}${terms.length ? markTerms(r.title, terms) : escapeHtml(r.title)}</span></span>
          <span class="row-meta">${escapeHtml(r.dept)}・${shortDate(r.latest)}・${escapeHtml(r.genre.join('／'))}${replies ? `・返信${replies}` : ''}${open ? `<span class="open-badge">対応待ち${open}</span>` : ''}</span>
          ${terms.length ? `<span class="row-snip">${markTerms(snippet(r, terms), terms)}</span>` : ''}
        </button>`;
    }).join('');
}

// [RP-KEEP] メモのカード（新しい順）
function renderMemos() {
    if (!keep.memos.length) return '<p class="sub empty">メモはまだありません。報告書の本文の文を選ぶと、下に「メモに残す」が出ます。</p>';
    return keep.memos.map(m => {
        const r = reports.find(x => x.name === m.name);
        return `<div class="memo-card">
          <div class="memo-head"><span class="sub">${shortDate(m.at)}</span>${r
            ? `<button class="memo-link" data-memo-open="${escapeHtml(m.key)}">${escapeHtml(r.title)}</button>`
            : `<span class="sub">元の報告書は片付け済み（${escapeHtml(m.name)}）</span>`}</div>
          <blockquote class="memo-quote">${escapeHtml(m.quote).replace(/\n/g, '<br>')}</blockquote>
          ${m.note ? `<div class="memo-note">${escapeHtml(m.note).replace(/\n/g, '<br>')}</div>` : ''}
          <div class="entry-btns"><button class="btn-plain" data-memo-edit="${escapeHtml(m.key)}">ひと言を直す</button><button class="btn-plain" data-memo-del="${escapeHtml(m.key)}">消す</button></div>
        </div>`;
    }).join('');
}

// 一覧の中身（検索の欄は描き直さない。入力中の文字や変換を消さないため）
function listAreaHtml() {
    const list = shown();
    const memoView = filter.folder === 'memo' && !query;
    let empty;
    if (query) empty = `「${escapeHtml(query)}」に合う報告書はありません。`;
    else if (filter.folder === 'fav') empty = 'お気に入りはまだありません。報告書を開いて、上の「☆」を押すと、ここに集まります。';
    else if (filter.folder === 'inbox' && !reports.some(r => inFolder(r, 'inbox'))) empty = '受信トレイは空です。報告書はジャンルごとに左のフォルダへ振り分けています。';
    else empty = '絞り込みに合う報告書はありません。フォルダか状態の絞り込みを変えてください。';
    const head = query ? `「${escapeHtml(query)}」の検索・${list.length}件（フォルダと状態の絞り込みを外して、全部から探しています）`
        : memoView ? `メモ・${keep.memos.length}件` : `${escapeHtml(folderLabel(filter.folder))}・${list.length}件`;
    const showFilter = !query && !['fav', 'memo'].includes(filter.folder);
    const rows = memoView ? renderMemos() : (renderRows(list) || `<p class="sub empty">${empty}</p>`);
    return `${showFilter ? renderFilter() : ''}
        <div class="panel list-panel"><div class="list-head">${head}</div>${rows}</div>`;
}

function bindListArea() {
    view.querySelectorAll('[data-open-report]').forEach(b => b.addEventListener('click', () => openReport(b.dataset.openReport)));
    view.querySelectorAll('[data-memo-open]').forEach(b => b.addEventListener('click', () => {
        const m = keep.memos.find(x => x.key === b.dataset.memoOpen);
        if (m) openReport(m.name, m.quote);
    }));
    view.querySelectorAll('[data-memo-edit]').forEach(b => b.addEventListener('click', () => {
        const m = keep.memos.find(x => x.key === b.dataset.memoEdit);
        if (!m) return;
        const note = prompt('ひと言を直す', m.note);
        if (note === null) return;
        pushOp({ kind: 'memo-edit', memoKey: m.key, note });
        render();
    }));
    view.querySelectorAll('[data-memo-del]').forEach(b => b.addEventListener('click', () => {
        const m = keep.memos.find(x => x.key === b.dataset.memoDel);
        if (!m || !confirm('このメモを消しますか？')) return;
        pushOp({ kind: 'memo-del', memoKey: m.key });
        render();
    }));
}

function updateListArea() {
    const area = view.querySelector('.list-area');
    if (!area) { render(); return; }
    area.innerHTML = listAreaHtml();
    bindFilter(area);
    bindListArea();
}

function renderList() {
    view.innerHTML = `<div class="inbox-layout">
      ${drawerOpen ? '<div class="fd-backdrop"></div>' : ''}
      ${renderFolders()}
      <div class="inbox-main">
        <button class="btn-plain drawer-btn" data-drawer="1">☰ フォルダ：${escapeHtml(folderLabel(filter.folder))}</button>
        <input type="search" class="search-input" placeholder="報告書を探す（題名・本文・やりとり）" value="${escapeHtml(query)}" enterkeyhint="search">
        <div class="list-area">${listAreaHtml()}</div>
      </div></div>`;
    bindFilter();
    bindListArea();
    // [RP-SEARCH] 打つたびに一覧だけ描き直す（日本語の変換中は待つ）
    const input = view.querySelector('.search-input');
    const apply = () => { if (query !== input.value.trim()) { query = input.value.trim(); updateListArea(); } };
    input.addEventListener('input', (e) => { if (!e.isComposing) apply(); });
    input.addEventListener('compositionend', apply);
}

// ===== 報告書を開く =====

// quote：メモから開いたとき、その文に色を付けて見せる
function openReport(name, quote = '') { replyTo = null; memoDraft = null; markQuote = quote; location.hash = encodeURIComponent(name); }

// [RP-SEARCH][RP-KEEP] 描いた本文の中の言葉・文に色を付ける（空白と全角・半角の違いは見ない。太字などをまたいでもよい）
// (4) 最初に付けた<mark>（無ければnull）
function highlightIn(container, needles, cls) {
    if (!container) return null;
    const nodes = [];
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    let norm = '';
    const map = [];   // norm の1文字ごとの [何番目の文字の節, その中の位置]
    nodes.forEach((n, ni) => {
        const t = n.nodeValue;
        for (let i = 0; i < t.length; i++) {
            if (/\s/.test(t[i])) continue;
            const c = normalize(t[i]);
            for (const ch of c) { norm += ch; map.push([ni, i]); }
        }
    });
    const ranges = [];
    needles.map(x => normalize(x).replace(/\s+/g, '')).filter(Boolean).forEach(nd => {
        for (let i = norm.indexOf(nd); i >= 0; i = norm.indexOf(nd, i + nd.length)) ranges.push([i, i + nd.length - 1]);
    });
    if (!ranges.length) return null;
    // 重なる所は1つにまとめる（同じ文字を2回包まないため）
    ranges.sort((x, y) => x[0] - y[0]);
    const merged = [];
    ranges.forEach(rg => { const last = merged[merged.length - 1]; if (last && rg[0] <= last[1] + 1) last[1] = Math.max(last[1], rg[1]); else merged.push([...rg]); });
    ranges.length = 0;
    ranges.push(...merged);
    // 節ごとの [始め, 終わり] の区切りに分け、後ろから包む（前の位置がずれないため）
    const segs = [];
    ranges.forEach(([a, b]) => {
        let cur = null;
        for (let k = a; k <= b; k++) {
            const [ni, i] = map[k];
            if (cur && cur.ni === ni) cur.end = i + 1; else { cur = { ni, start: i, end: i + 1 }; segs.push(cur); }
        }
    });
    segs.sort((x, y) => y.ni - x.ni || y.start - x.start);
    let first = null;
    const done = new Set();
    segs.forEach(({ ni, start, end }) => {
        const key = `${ni}:${start}`;
        if (done.has(key)) return;
        done.add(key);
        const mid = nodes[ni].splitText(start);
        mid.splitText(end - start);
        const mark = document.createElement('mark');
        if (cls) mark.className = cls;
        mid.replaceWith(mark);
        mark.appendChild(mid);
        first = mark;
    });
    return first;
}

// [RP-KEEP] 本文で文を選んでいる間、下に「メモに残す」を出す
function memoBar() {
    let bar = document.getElementById('memo-bar');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'memo-bar';
        bar.innerHTML = '<button class="btn-send">メモに残す</button>';
        document.body.appendChild(bar);
        // 押した瞬間に選択が外れても、覚えた文を使う
        bar.querySelector('button').addEventListener('pointerdown', (e) => e.preventDefault());
        bar.querySelector('button').addEventListener('click', () => {
            if (!selQuote) return;
            memoDraft = { quote: selQuote };
            bar.classList.remove('show');
            window.getSelection()?.removeAllRanges();
            render();
            view.querySelector('.memo-form textarea')?.focus();
        });
    }
    return bar;
}
document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    const md = view.querySelector('.panel.md');
    const text = sel && !sel.isCollapsed ? sel.toString().trim() : '';
    const inside = text && md && md.contains(sel.anchorNode) && md.contains(sel.focusNode);
    if (inside) selQuote = text.slice(0, 2000);
    memoBar().classList.toggle('show', !!inside && !memoDraft);
});
function currentName() { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } }

function renderBody(md) {
    // 1行目の見出しと、日付・確認・ジャンルの行は上に出しているので本文から外す
    const text = md.replace(/^# .+\n?/, '').split('\n')
        .filter(l => !/^(?:- )?(?:日付：|\d{4}-\d{2}-\d{2}｜).*確認：/.test(l) && !/^(?:- )?ジャンル：/.test(l)).join('\n');
    return window.marked ? window.marked.parse(text) : `<pre>${escapeHtml(text)}</pre>`;
}

function replyForm(parent) {
    return `<div class="reply-form" data-form="${parent}">
      <textarea rows="3" placeholder="${parent ? '返信を書く' : '指示・質問・感想を書く'}"></textarea>
      <div class="form-btns"><button class="btn-send" data-send="${parent}">送る</button>${parent ? '<button class="btn-plain" data-cancel="1">やめる</button>' : ''}</div></div>`;
}

function renderEntry(e) {
    const mine = e.who === ME;
    const markBtn = mine ? (e.mark === '完了'
        ? `<button class="btn-plain" data-mark="${e.id}" data-to="対応待ち">やり直し</button>`
        : `<button class="btn-plain" data-mark="${e.id}" data-to="完了">完了にする</button>`) : '';
    return `<div class="entry${mine ? ' mine' : ''}" style="--d:${Math.min(e.depth, 4)}">
      <div class="entry-head"><strong>${escapeHtml(e.who)}</strong><span class="sub">${shortDate(e.at)}</span>${e.mark ? `<span class="mark mark-${e.mark}">${e.mark}</span>` : ''}<span class="sub">#${e.id}</span></div>
      <div class="entry-text">${escapeHtml(e.text).replace(/\n/g, '<br>')}</div>
      <div class="entry-btns"><button class="btn-plain" data-reply="${e.id}">返信</button>${markBtn}</div>
      ${replyTo === e.id ? replyForm(e.id) : ''}
    </div>`;
}

function renderDetail(r) {
    const list = shown();
    const idx = list.findIndex(x => x.name === r.name);
    const nav = idx >= 0 ? `<span class="sub">${idx + 1} / ${list.length}</span>` : '';
    view.innerHTML = `<div class="detail-nav"><button class="btn-plain" data-back="1">← 一覧</button>${nav}
        <button class="btn-plain" data-step="-1" ${idx > 0 ? '' : 'disabled'}>前</button><button class="btn-plain" data-step="1" ${idx >= 0 && idx < list.length - 1 ? '' : 'disabled'}>次</button></div>
      ${flash ? `<div class="flash">${escapeHtml(flash)}</div>` : ''}
      <div class="panel">
        <h2 class="d-title">${escapeHtml(r.title)}</h2>
        <p class="sub">${escapeHtml(r.dept)}・${escapeHtml(r.date)}・${escapeHtml(r.genre.join('／'))}</p>
        <div class="status-btns">${STATUSES.map(s => `<button class="st-btn${r.status === s ? ' on st-' + s : ''}" data-set="${s}">${s}</button>`).join('')}
          <button class="fav-btn${favSet().has(r.name) ? ' on' : ''}" data-fav="1" title="お気に入り">${favSet().has(r.name) ? '★' : '☆'}</button></div>
      </div>
      ${memoDraft ? `<div class="panel memo-form"><h3>メモに残す</h3>
        <blockquote class="memo-quote">${escapeHtml(memoDraft.quote).replace(/\n/g, '<br>')}</blockquote>
        <textarea rows="2" placeholder="ひと言（なくてもよい）"></textarea>
        <div class="form-btns"><button class="btn-send" data-memo-save="1">残す</button><button class="btn-plain" data-memo-cancel="1">やめる</button></div></div>` : ''}
      ${r.name && keep.memos.some(m => m.name === r.name) ? `<p class="sub memo-count">この報告書のメモ：${keep.memos.filter(m => m.name === r.name).length}件（左の「メモ」で見られます）</p>` : ''}
      <div class="panel md">${renderBody(r.body)}</div>
      <div class="panel thread"><h3>やりとり（${r.entries.length}件）</h3>
        ${r.entries.map(renderEntry).join('') || '<p class="sub">まだありません。下の欄に書くと、担当の部署に届きます。</p>'}
        <div class="new-topic">${replyForm('')}</div>
      </div>`;
    view.querySelector('[data-back]').addEventListener('click', () => { location.hash = ''; });
    // [RP-KEEP] お気に入り・メモ
    view.querySelector('[data-fav]').addEventListener('click', () => {
        pushOp({ kind: 'fav', name: r.name, on: !favSet().has(r.name) });
        render();
    });
    view.querySelector('[data-memo-save]')?.addEventListener('click', () => {
        const note = view.querySelector('.memo-form textarea')?.value || '';
        pushOp({ kind: 'memo-add', name: r.name, quote: memoDraft.quote, note, at: nowStr(new Date(), true) });
        flash = 'メモに残しました（左の「メモ」で見られます）';
        memoDraft = null;
        render();
    });
    view.querySelector('[data-memo-cancel]')?.addEventListener('click', () => { memoDraft = null; render(); });
    // [RP-SEARCH] 検索から開いたときは言葉に、メモから開いたときはその文に色を付ける
    const md = view.querySelector('.panel.md');
    if (query) { highlightIn(md, searchTerms(query)); highlightIn(view.querySelector('.panel.thread'), searchTerms(query)); }
    if (markQuote) {
        const lines = markQuote.split(/\n+/).map(x => x.trim()).filter(Boolean);
        const m = highlightIn(md, [markQuote], 'memo-mark') || highlightIn(md, lines, 'memo-mark');
        if (m && view.dataset.report !== r.name) setTimeout(() => m.scrollIntoView({ block: 'center' }), 0);
    }
    view.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => {
        const t = list[idx + Number(b.dataset.step)];
        if (t) { flash = ''; openReport(t.name); }
    }));
    view.querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', () => setStatus(r, b.dataset.set, list, idx)));
    view.querySelectorAll('[data-reply]').forEach(b => b.addEventListener('click', () => {
        replyTo = replyTo === b.dataset.reply ? null : b.dataset.reply;
        render();
        view.querySelector(`[data-form="${replyTo}"] textarea`)?.focus();
    }));
    view.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', () => { replyTo = null; render(); }));
    view.querySelectorAll('[data-send]').forEach(b => b.addEventListener('click', () => {
        const parent = b.dataset.send;
        const ta = view.querySelector(`[data-form="${parent}"] textarea`);
        const body = ta?.value.trim();
        if (!body) { ta?.focus(); return; }
        ta.value = '';   // 描き直しで書きかけとして戻さないよう、先に空にする
        ta.blur();
        replyTo = null;
        pushOp({ kind: 'reply', name: r.name, parent, body });
        render();
    }));
    view.querySelectorAll('[data-mark]').forEach(b => b.addEventListener('click', () => {
        pushOp({ kind: 'mark', name: r.name, id: b.dataset.mark, mark: b.dataset.to });
        render();
    }));
}

// 状態を変える。絞り込みから外れたら、絞り込みの中の次の報告書へ（無ければ前、どれも無ければ一覧へ）
function setStatus(r, status, list, idx) {
    if (r.status === status) return;
    pushOp({ kind: 'status', name: r.name, status });
    const now = reports.find(x => x.name === r.name);
    if (now && passes(now)) { flash = ''; render(); return; }
    const next = list[idx + 1] || list[idx - 1];
    if (next && next.name !== r.name) {
        flash = `「${r.title}」を${status}にしました。続けて次の報告書です`;
        openReport(next.name);
    } else {
        flash = '';
        location.hash = '';
    }
}

// 描き直しても、書きかけの返信欄の文を残す（送信が終わったときの描き直しで消えていた。検査役の指摘、2026-12-22）
function render() {
    setNetworkStatus();
    const name = currentName();
    const r = name && reports.find(x => x.name === name);
    if (r) {
        const drafts = {};
        const focused = document.activeElement?.closest?.('[data-form]')?.dataset.form;
        if (view.dataset.report === name) view.querySelectorAll('[data-form]').forEach(f => { const v = f.querySelector('textarea')?.value; if (v) drafts[f.dataset.form] = v; });
        renderDetail(r);
        view.dataset.report = name;
        for (const [form, v] of Object.entries(drafts)) {
            const ta = view.querySelector(`[data-form="${form}"] textarea`);
            if (ta && !ta.value) ta.value = v;
        }
        if (focused !== undefined) view.querySelector(`[data-form="${focused}"] textarea`)?.focus();
        return;
    }
    view.dataset.report = '';
    flash = '';
    markQuote = '';
    memoDraft = null;
    memoBar().classList.remove('show');
    if (!reports.length) {
        view.innerHTML = `<div class="panel"><p class="sub">${getToken() ? '報告書を読み込んでいます…' : 'トークンを入れて「読込」を押してください。'}</p></div>`;
        return;
    }
    renderList();
}

let lastHash = location.hash;
window.addEventListener('hashchange', () => {
    const toList = !location.hash;
    render();
    if (toList || location.hash !== lastHash) window.scrollTo(0, 0);
    lastHash = location.hash;
});

// ===== 上のバー =====

document.querySelectorAll('.js-load-btn').forEach(btn => btn.addEventListener('click', () => loadAll(getToken())));
document.querySelectorAll('.js-save-btn').forEach(btn => btn.addEventListener('click', () => {
    const token = getToken();
    if (!token) { alert('トークンを入力してください'); return; }
    saveToken(token);
    btn.textContent = '保存しました';
    setTimeout(() => { btn.textContent = '保存'; }, 1200);
}));
document.querySelectorAll('.js-cache-reset-btn').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（未送信の書き込みは残ります）')) return;
    try {
        // 自分の名前で始まるキャッシュとService Workerだけを消す（ルートCLAUDE.mdの決まり）
        if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.filter(k => k.startsWith('report-')).map(k => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.filter(r => r.scope.startsWith(new URL('./', location.href).href)).map(r => r.unregister()));
        }
    } catch (error) { console.error(error); }
    location.href = location.pathname + '?nocache=' + Date.now();
}));

// 電波が戻ったら未送信を送る
window.addEventListener('online', () => { if (loadPending().length) flush(); });

// ===== 初期化 =====

document.addEventListener('DOMContentLoaded', async () => {
    await filesLoaded;
    rebuild();
    const saved = loadToken();
    if (saved) document.querySelector('.js-token-input').value = saved;
    render();
    loadAll(saved, true);
    registerShellWorker();
});
