// 買い物リスト（kaimono）本体。家族（パパ・ママ）で1つのリストを共有する。2026-12-28、brain #-672
// 計画書：app_data/docs/family/261228_買い物リスト.md
// キャッシュバスティング：index.html と全import文の「?v=N」は同じ値に揃えて更新する。現在のバージョン: 1
// 機能の記号：[KM-DATA] リストの形 ／ [KM-SYNC] 保存と同期 ／ [KM-LIST] 一覧・横棒 ／ [KM-ADD] 追加と間への挿入 ／
//            [KM-MOVE] 並び替え（↑↓・ドラッグ） ／ [KM-EDIT] 編集・削除 ／ [KM-HEAD] 区切り（店・カテゴリ・イベント） ／ [KM-SET] 設定
import * as gh from './modules/github.js?v=1';
import * as st from './modules/storage.js?v=1';
import { KINDS, parseList, toListJSON, newId, applyOp } from './modules/model.js?v=1';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=1';

const OWNER = 'palmelo2nd';
const REPO = 'family_data';     // family_data に固定（app_data_repo には従わない）
const PATH = 'kaimono/list.json';

const state = {
    token: st.loadToken(),
    items: [],              // 未送信の操作を当てた後のリスト
    sha: '',
    insertAfter: null,      // [KM-ADD] 「この下に追加」の行のid（null＝いちばん下に足す）
    sheet: null,            // [KM-EDIT] 開いている行のid
    dragging: false,
    sync: { state: 'idle', msg: '' },
    flushing: false,
};

// ===== 共通の小物 =====
const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isOffline = e => e instanceof TypeError;
const now = () => new Date().toISOString();
const findRow = id => state.items.find(r => r.id === id);

function toast(msg) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1600);
}

// ===== [KM-SYNC] 保存と同期（予定表の作りを1ファイル用にしたもの） =====

function setRemote(content, sha) {
    let items = parseList(content);
    for (const p of st.loadPending()) items = applyOp(items, p);
    state.items = items;
    state.sha = sha || '';
    st.saveCache(toListJSON(items), state.sha);
}

function loadFromCache() {
    const c = st.loadCache();
    if (c) { state.items = parseList(c.content); state.sha = c.sha; }
}

/** 操作を端末に当てて、未送信に積み、送る */
function commit(op) {
    op.opId = newId('o');
    op.at = op.at || now();
    state.items = applyOp(state.items, op);
    st.saveCache(toListJSON(state.items), state.sha);
    st.savePending([...st.loadPending(), op]);
    requestPersistentStorage();
    render();
    setSync();
    flush();
}

function opLabel(op) {
    const t = op.row?.text || findRow(op.id)?.text || op.id || '';
    return { add: `追加 ${t}`, edit: `直す ${t}`, toggle: `${op.done ? '買った' : '戻す'} ${t}`, delete: `削除 ${t}`,
        move: `並び替え ${t}`, clearDone: `買った物を片付け ${op.ids?.length || 0}件` }[op.op] || op.op;
}

/** 1件の操作を送る：ファイルを読み直し→idで反映→保存。ぶつかったら読み直してやり直す */
async function sendOp(op) {
    for (let attempt = 0; attempt < 4; attempt++) {
        const r = await gh.fetchFile(state.token, OWNER, REPO, PATH);
        const items = applyOp(r ? parseList(r.content) : [], op);
        try {
            const sha = await gh.saveFile(state.token, OWNER, REPO, PATH, toListJSON(items), r?.sha, `kaimono: ${opLabel(op)}`);
            let shown = items;
            for (const p of st.loadPending().filter(p => p.opId !== op.opId)) shown = applyOp(shown, p);
            state.items = shown;
            state.sha = sha;
            st.saveCache(toListJSON(shown), sha);
            return;
        } catch (e) {
            if (e.status === 409 || e.status === 422) { await new Promise(res => setTimeout(res, 400 * (attempt + 1))); continue; }   // 読み込みが古い版を返す間を少し待つ
            throw e;
        }
    }
    throw new Error('ほかの端末との保存がぶつかり続けました');
}

/** 未送信を古い順に送る（同時には1回だけ） */
async function flush() {
    if (state.flushing) return;
    if (!state.token) { setSync(); return; }
    state.flushing = true;
    let sent = 0;
    try {
        for (let op = st.loadPending()[0]; op; op = st.loadPending()[0]) {
            await sendOp(op);
            st.savePending(st.loadPending().filter(p => p.opId !== op.opId));
            sent++;
        }
        state.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        state.sync = syncError(e);
    } finally {
        state.flushing = false;
        setSync();
        if (sent && !state.dragging) render();
    }
}

function syncError(e) {
    return isOffline(e) ? { state: 'offline', msg: '' }
        : { state: 'error', msg: e.status === 401 || e.status === 403 || e.status === 404 ? 'トークンを確かめてください（右上の設定）' : e.message };
}

function setSync() {
    const el = $('#sync');
    const n = st.loadPending().length;
    let text = '', cls = '';
    if (!state.token) { text = 'トークンが未登録です。右上の設定で登録すると保存・読み込みができます'; cls = 'err'; }
    else if (state.sync.state === 'error') { text = `保存できませんでした：${state.sync.msg}${n ? `（未送信${n}件）` : ''}`; cls = 'err'; }
    else if (state.sync.state === 'offline' || (n && !navigator.onLine)) text = `圏外です${n ? `。未送信${n}件はつながったら送ります` : '（端末の写しを表示しています）'}`;
    else if (n) text = `未送信${n}件を送っています…`;
    el.hidden = !text;
    el.className = `sync ${cls}`;
    el.textContent = text;
}

/** つながったときの読み込み */
async function refresh() {
    if (!state.token) { setSync(); render(); return; }
    try {
        const r = await gh.fetchFile(state.token, OWNER, REPO, PATH);
        if (!state.dragging) setRemote(r ? r.content : '', r?.sha);
        state.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        state.sync = syncError(e);
    }
    setSync();
    if (!state.dragging) render();
    flush();
}

// ===== [KM-LIST] 一覧 =====

const ICON_HANDLE = '<svg viewBox="0 0 24 24"><path d="M5 8h14M5 12h14M5 16h14"/></svg>';

function rowHtml(r, i, n) {
    const ops = `<span class="ops">
        <button type="button" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="上へ">↑</button>
        <button type="button" data-act="down" ${i === n - 1 ? 'disabled' : ''} aria-label="下へ">↓</button>
        <button type="button" data-act="menu" aria-label="編集">…</button></span>`;
    const handle = `<span class="handle" data-act="drag" aria-label="つかんで動かす">${ICON_HANDLE}</span>`;
    if (r.type === 'head') {
        const k = KINDS[r.kind] ? r.kind : 'category';
        return `<li class="row head-row k-${k}${state.insertAfter === r.id ? ' mark' : ''}" data-id="${esc(r.id)}">${handle}<span class="kind">${KINDS[k]}</span><span class="text">${esc(r.text)}</span>${ops}</li>`;
    }
    return `<li class="row${r.done ? ' done' : ''}${state.insertAfter === r.id ? ' mark' : ''}" data-id="${esc(r.id)}">${handle}
        <button type="button" class="check" data-act="toggle" aria-label="${r.done ? '買った印を外す' : '買った'}"><i></i></button>
        <span class="text" data-act="toggle">${esc(r.text)}</span>${ops}</li>`;
}

function render() {
    const items = state.items;
    const goods = items.filter(r => r.type !== 'head');
    const left = goods.filter(r => !r.done).length;
    $('#count').textContent = goods.length ? `残り${left}件／${goods.length}件` : '';
    $('#list').innerHTML = items.length ? items.map((r, i) => rowHtml(r, i, items.length)).join('')
        : '<li class="empty">まだ何もありません。上の欄から追加してください</li>';
    const done = goods.filter(r => r.done).length;
    $('#foot').innerHTML = done ? `<button type="button" class="btn-sub" id="clear-done">買った物を片付ける（${done}件）</button>` : '';
    const where = $('#where');
    const target = state.insertAfter && findRow(state.insertAfter);
    if (state.insertAfter && !target) state.insertAfter = null;
    where.hidden = !target;
    where.innerHTML = target ? `<span>「${esc(target.text)}」の下に入れます</span><button type="button" id="where-cancel">いちばん下に戻す</button>` : '';
    if (state.sheet && !findRow(state.sheet)) closeSheet();   // 相手が消した行の画面だけ閉じる（入力中の画面は描き直さない）
}

// ===== [KM-ADD] 追加と間への挿入 =====

function addFromBar(e) {
    e.preventDefault();
    const input = $('#add-text');
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    const kind = $('#add-kind').value;
    const row = kind === 'item' ? { id: newId('i'), type: 'item', text, done: false, at: now() }
        : { id: newId('h'), type: 'head', kind, text, at: now() };
    const after = state.insertAfter || 'END';
    if (state.insertAfter) state.insertAfter = row.id;   // 続けて足すと、入れた行の下に順に並ぶ
    input.value = '';
    $('#add-kind').value = 'item';                        // 区切りを足したら、次は項目に戻す
    commit({ op: 'add', row, after });
    input.focus();
}

// ===== [KM-MOVE] 並び替え =====

function moveBy(id, dir) {
    const i = state.items.findIndex(r => r.id === id);
    if (i < 0) return;
    if (dir < 0 && i > 0) commit({ op: 'move', id, after: i >= 2 ? state.items[i - 2].id : null });
    if (dir > 0 && i < state.items.length - 1) commit({ op: 'move', id, after: state.items[i + 1].id });
}

/** ドラッグ：つまみ（≡）を押したまま上下に動かす。指の位置が隣の行の真ん中を越えたら、その場で入れ替える */
function startDrag(e, li, handle) {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault();
    const id = li.dataset.id;
    const before = li.previousElementSibling?.dataset.id ?? null;
    let startY = e.clientY;
    let lastY = e.clientY;
    let scrollTimer = null;
    state.dragging = true;
    li.classList.add('dragging');
    document.body.classList.add('drag-on');
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* 使えない環境では何もしない */ }

    const place = () => {
        li.style.transform = `translateY(${lastY - startY}px)`;
        for (let next = li.nextElementSibling; next && lastY > next.getBoundingClientRect().top + next.offsetHeight / 2; next = li.nextElementSibling) {
            li.parentNode.insertBefore(next, li);
            startY += next.offsetHeight;
        }
        for (let prev = li.previousElementSibling; prev && lastY < prev.getBoundingClientRect().top + prev.offsetHeight / 2; prev = li.previousElementSibling) {
            li.parentNode.insertBefore(li, prev);
            startY -= prev.offsetHeight;
        }
        li.style.transform = `translateY(${lastY - startY}px)`;
    };
    // 画面の端に近づいたら少しずつ送る（長いリストでも上下へ運べるように）
    const autoScroll = () => {
        const h = window.innerHeight;
        const step = lastY < 70 ? -8 : lastY > h - 70 ? 8 : 0;
        if (step) { window.scrollBy(0, step); startY -= step; place(); }
    };
    const onMove = ev => { lastY = ev.clientY; place(); };
    const onEnd = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onEnd);
        handle.removeEventListener('pointercancel', onEnd);
        clearInterval(scrollTimer);
        li.style.transform = '';
        li.classList.remove('dragging');
        document.body.classList.remove('drag-on');
        state.dragging = false;
        const after = li.previousElementSibling?.dataset.id ?? null;
        if (after !== before) commit({ op: 'move', id, after });
        else render();
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
    scrollTimer = setInterval(autoScroll, 30);
}

// ===== [KM-EDIT] 編集・削除（下から出る小さい画面） =====

function openSheet(id) { state.sheet = id; renderSheet(); $('#sheet input')?.focus(); }
function closeSheet() { state.sheet = null; $('#sheet').hidden = true; $('#sheet-back').hidden = true; }

function renderSheet() {
    const r = findRow(state.sheet);
    if (!r) { closeSheet(); return; }
    const isHead = r.type === 'head';
    const sheet = $('#sheet');
    // 入力中に相手の更新で描き直されても、打っている文字は消さない
    const typed = sheet.querySelector('input')?.dataset.for === r.id ? sheet.querySelector('input').value : r.text;
    sheet.innerHTML = `<h3>${isHead ? '区切りを直す' : '項目を直す'}</h3>
        <form class="fields" id="sheet-form">
          ${isHead ? `<select id="sheet-kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}"${r.kind === k ? ' selected' : ''}>${v}</option>`).join('')}</select>` : ''}
          <input type="text" data-for="${esc(r.id)}" value="${esc(typed)}" enterkeyhint="done">
        </form>
        <div class="btns">
          <button type="button" class="btn-main" data-sheet="save">保存</button>
          <button type="button" class="btn-sub" data-sheet="below">この下に追加</button>
          <span class="spacer"></span>
          <button type="button" class="btn-sub btn-danger" data-sheet="delete">削除</button>
          <button type="button" class="btn-sub" data-sheet="close">閉じる</button>
        </div>`;
    sheet.hidden = false;
    $('#sheet-back').hidden = false;
}

function sheetAction(act) {
    const r = findRow(state.sheet);
    if (!r) { closeSheet(); return; }
    if (act === 'save') {
        const text = $('#sheet input').value.trim();
        if (!text) { toast('名前を入れてください'); return; }
        const kind = $('#sheet-kind')?.value;
        closeSheet();
        if (text !== r.text || (kind && kind !== r.kind)) commit({ op: 'edit', id: r.id, text, ...(kind ? { kind } : {}) });
    } else if (act === 'below') {
        state.insertAfter = r.id;
        closeSheet();
        render();
        $('#add-text').focus();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (act === 'delete') {
        if (!confirm(`「${r.text}」を削除します。よろしいですか？`)) return;
        closeSheet();
        commit({ op: 'delete', id: r.id });
    } else closeSheet();
}

// ===== [KM-SET] 設定（トークン・キャッシュ更新） =====

function renderSettings() {
    const el = $('#settings');
    el.innerHTML = `<label for="token">GitHubのトークン（family_data用）</label>
        <div class="row"><input id="token" type="password" placeholder="${state.token ? '登録済み（入れ直すときだけ）' : 'github_pat_…'}"><button type="button" class="btn-sub" id="token-save">登録</button></div>
        <p class="note">ふだんは家族用の入口（index_fam）で登録したトークンを使います。</p>
        <button type="button" class="btn-sub" id="reset-cache">キャッシュ更新</button>`;
}

async function resetCache() {
    if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（リストと未送信の入力は消えません）')) return;
    try {
        if ('caches' in window) await caches.delete('kaimono-shell');   // 自分のアプリ本体のキャッシュだけ消す
        if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            const scope = new URL('./', location.href).href;
            await Promise.all(regs.filter(r => r.scope.startsWith(scope)).map(r => r.unregister()));
        }
    } catch (e) { console.error(e); }
    location.href = `${location.pathname}?nocache=${Date.now()}`;
}

// ===== 起動 =====

$('#addbar').addEventListener('submit', addFromBar);
$('#list').addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-act="drag"]');
    if (h) startDrag(e, h.closest('.row'), h);
});
$('#list').addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    const li = e.target.closest('.row');
    if (!el || !li || state.dragging) return;
    const r = findRow(li.dataset.id);
    if (!r) return;
    const act = el.dataset.act;
    if (act === 'toggle' && r.type === 'item') commit({ op: 'toggle', id: r.id, done: !r.done });
    else if (act === 'up') moveBy(r.id, -1);
    else if (act === 'down') moveBy(r.id, 1);
    else if (act === 'menu') openSheet(r.id);
});
document.addEventListener('click', e => {
    if (e.target.id === 'where-cancel') { state.insertAfter = null; render(); }
    if (e.target.id === 'clear-done') {
        const ids = state.items.filter(r => r.type !== 'head' && r.done).map(r => r.id);
        if (ids.length && confirm(`買った物${ids.length}件をリストから消します。よろしいですか？`)) commit({ op: 'clearDone', ids });
    }
    if (e.target.id === 'token-save') {
        const v = $('#token').value.trim();
        if (!v) return;
        st.saveToken(v);
        state.token = v;
        $('#settings').hidden = true;
        toast('トークンを登録しました');
        refresh();
    }
    if (e.target.id === 'reset-cache') resetCache();
    const s = e.target.closest('[data-sheet]');
    if (s) sheetAction(s.dataset.sheet);
});
$('#sheet').addEventListener('submit', e => { e.preventDefault(); sheetAction('save'); });
$('#sheet-back').addEventListener('click', closeSheet);
$('#open-settings').addEventListener('click', () => {
    const el = $('#settings');
    if (el.hidden) renderSettings();
    el.hidden = !el.hidden;
});
window.addEventListener('online', () => { state.sync = { state: 'idle', msg: '' }; flush(); });
window.addEventListener('offline', setSync);
// 相手の追加・消しを拾うため、アプリに戻ってきたら読み直す
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });

loadFromCache();
render();
setSync();
refresh();
registerShellWorker();
