// [RP-INBOX] 機能の記号（資料はreport/docs/inbox.md。2026-12-22、brain #-618）
// 報告書の受信トレイ。各部署がご本人へ書いた報告書（app_data/docs/report/）を、メールの受信トレイのように一覧で見る。
// 左のフォルダ（[RP-FOLDER]。アプリ／アプリ名、部署／作業のジャンル）を選び、状態・返信の対応待ちで絞ると、その場で一覧が増減する。報告書を開くと、状態（未確認・保留・承認）を押して変え、
// 返信欄に指示を書ける。部署の対応は返信の返信としてスレッドで連なる（書き方は modules/model.js の冒頭）。
// 書き込みは端末に未送信として残してから送る（圏外でも押せる）。
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { fetchFile, saveFile, listDir } from './modules/github.js?v=3';
import { loadToken, saveToken, loadFiles, saveFiles, loadFilter, saveFilter, loadPending, savePending } from './modules/storage.js?v=3';
import { STATUSES, ME, parseReport, openCount, applyStatus, applyReply, applyMark, nowStr, folderTree, inFolder } from './modules/model.js?v=3';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=3';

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
    return (t) => t;
}

function rebuild() {
    const pending = loadPending();
    reports = Object.entries(files).map(([name, f]) => {
        let text = f.text;
        pending.filter(op => op.name === name).forEach(op => { text = transformOf(op)(text); });
        return parseReport(name, text);
    }).sort((a, b) => (b.latest.localeCompare(a.latest)) || b.name.localeCompare(a.name));
}

function pushOp(op) {
    const list = loadPending();
    list.push({ ...op, at: op.at || nowStr(), key: Date.now() + Math.random() });
    savePending(list);
    rebuild();
    requestPersistentStorage();
    flush();
}

async function putWithRetry(token, name, transform, message) {
    const path = `${DIR}/${name}`;
    for (let attempt = 0; attempt < 2; attempt++) {
        const { content, sha } = await fetchFile(token, OWNER, REPO, path);
        const next = transform(content);
        if (next === content) { files[name] = { sha, text: content }; return; }
        try {
            const { newSha } = await saveFile(token, OWNER, REPO, path, next, sha, message);
            files[name] = { sha: newSha, text: next };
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
        const label = op.kind === 'status' ? `確認を「${op.status}」に` : op.kind === 'reply' ? '返信を足す' : `返信${op.id}を「${op.mark}」に`;
        try {
            await putWithRetry(token, op.name, transformOf(op), `report: ${label}（${op.name}）`);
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

function passes(r, skip = '') {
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
    return key.replace('/', ' ／ ');
}
function renderFolders() {
    const unread = (key) => reports.filter(r => r.status === '未確認' && inFolder(r, key)).length;
    const item = (key, label, cls = '') => {
        const n = unread(key);
        return `<button class="fd${filter.folder === key ? ' on' : ''}${n ? ' has-unread' : ''} ${cls}" data-folder="${escapeHtml(key)}">
          <span class="fd-name">${escapeHtml(label)}</span>${n ? `<span class="fd-n">(${n})</span>` : ''}</button>`;
    };
    const tree = folderTree(reports).map(t => {
        const open = !filter.collapsed.includes(t.name) || filter.folder.startsWith(t.name + '/');
        return `<div class="fd-group">
          <div class="fd-top-row"><button class="fd-caret" data-toggle="${escapeHtml(t.name)}" aria-label="開く・閉じる">${open ? '▾' : '▸'}</button>${item(t.name, t.name, 'fd-top')}</div>
          ${open ? t.children.map(c => item(`${t.name}/${c.name}`, c.name, 'fd-sub')).join('') : ''}
        </div>`;
    }).join('');
    return `<nav class="folders panel${drawerOpen ? ' open' : ''}">
      ${item('inbox', '受信トレイ')}${item('all', 'すべて')}
      <div class="fd-sep"></div>${tree}
    </nav>`;
}

function bindFilter() {
    const set = (patch) => { filter = { ...filter, ...patch }; saveFilter(filter); render(); };
    view.querySelectorAll('[data-status]').forEach(b => b.addEventListener('click', () => {
        const s = b.dataset.status;
        set({ statuses: filter.statuses.includes(s) ? filter.statuses.filter(x => x !== s) : [...filter.statuses, s] });
    }));
    view.querySelector('[data-open]')?.addEventListener('click', () => set({ open: !filter.open }));
    view.querySelectorAll('[data-folder]').forEach(b => b.addEventListener('click', () => {
        const key = b.dataset.folder;
        // 1段目を押したら、中も開く
        const collapsed = filter.collapsed.filter(x => x !== key);
        drawerOpen = false;
        set({ folder: key, collapsed });
    }));
    view.querySelectorAll('[data-toggle]').forEach(b => b.addEventListener('click', () => {
        const t = b.dataset.toggle;
        set({ collapsed: filter.collapsed.includes(t) ? filter.collapsed.filter(x => x !== t) : [...filter.collapsed, t] });
    }));
    view.querySelector('[data-drawer]')?.addEventListener('click', () => { drawerOpen = !drawerOpen; render(); });
    view.querySelector('.fd-backdrop')?.addEventListener('click', () => { drawerOpen = false; render(); });
}

// ===== 受信トレイ =====

function shortDate(s) { const m = String(s).match(/^\d{4}-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?/); return m ? `${Number(m[1])}/${Number(m[2])}${m[3] ? ' ' + m[3] : ''}` : s; }

function renderList() {
    const list = shown();
    const rows = list.map(r => {
        const open = openCount(r);
        const replies = r.entries.length;
        return `<button class="row${r.status === '未確認' ? ' unread' : ''}" data-open-report="${escapeHtml(r.name)}">
          <span class="row-top"><span class="st st-${r.status}">${r.status}</span><span class="row-title">${escapeHtml(r.title)}</span></span>
          <span class="row-meta">${escapeHtml(r.dept)}・${shortDate(r.latest)}・${escapeHtml(r.genre.join('／'))}${replies ? `・返信${replies}` : ''}${open ? `<span class="open-badge">対応待ち${open}</span>` : ''}</span>
        </button>`;
    }).join('');
    const empty = filter.folder === 'inbox' && !reports.some(r => inFolder(r, 'inbox'))
        ? '受信トレイは空です。報告書はジャンルごとに左のフォルダへ振り分けています。'
        : '絞り込みに合う報告書はありません。フォルダか状態の絞り込みを変えてください。';
    view.innerHTML = `<div class="inbox-layout">
      ${drawerOpen ? '<div class="fd-backdrop"></div>' : ''}
      ${renderFolders()}
      <div class="inbox-main">
        <button class="btn-plain drawer-btn" data-drawer="1">☰ フォルダ：${escapeHtml(folderLabel(filter.folder))}</button>
        ${renderFilter()}
        <div class="panel list-panel"><div class="list-head">${escapeHtml(folderLabel(filter.folder))}・${list.length}件</div>
        ${rows || `<p class="sub empty">${empty}</p>`}</div>
      </div></div>`;
    bindFilter();
    view.querySelectorAll('[data-open-report]').forEach(b => b.addEventListener('click', () => openReport(b.dataset.openReport)));
}

// ===== 報告書を開く =====

function openReport(name) { replyTo = null; location.hash = encodeURIComponent(name); }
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
        <div class="status-btns">${STATUSES.map(s => `<button class="st-btn${r.status === s ? ' on st-' + s : ''}" data-set="${s}">${s}</button>`).join('')}</div>
      </div>
      <div class="panel md">${renderBody(r.body)}</div>
      <div class="panel thread"><h3>やりとり（${r.entries.length}件）</h3>
        ${r.entries.map(renderEntry).join('') || '<p class="sub">まだありません。下の欄に書くと、担当の部署に届きます。</p>'}
        <div class="new-topic">${replyForm('')}</div>
      </div>`;
    view.querySelector('[data-back]').addEventListener('click', () => { location.hash = ''; });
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
