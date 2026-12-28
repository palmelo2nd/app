// 家計簿（kakeibo）本体。2026-12-07、brain #219。計画書：app_data/docs/kakeibo/261207_家計簿アプリ第1段.md
// キャッシュバスティング：index.html と全import文の「?v=N」は同じ値に揃えて更新する。現在のバージョン: 8
// 機能の記号：[KB-INPUT] 入力・編集 ／ [KB-KIND] 日常／一時 ／ [KB-CAL] カレンダー ／ [KB-GRAPH] グラフ ／ [KB-SET] 設定・CSV出力 ／ [KB-SYNC] 保存と同期 ／ [KB-RECEIPT] レシートの読み取り ／ [KB-SEARCH] 検索
import * as gh from './modules/github.js?v=8';
import * as st from './modules/storage.js?v=8';
import { parseItems, toCSV, newId, nowString, todayString, applyOp, totals, sumByCategory, yen } from './modules/dataModel.js?v=8';
import * as rc from './modules/receipt.js?v=8';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=8';

const OWNER = 'palmelo2nd';
const REPO = 'family_data';     // 家計簿は family_data に固定（app_data_repo には従わない）
const DIR = 'kakeibo';
const VERSION = new URL(import.meta.url).searchParams.get('v');
const DEFAULT_CATS = {
    '支出': ['食費', '外食費', '日用品', '衣服', '赤ちゃん用品', '交通費', '医療費', '家賃', '電気', 'ガス', '水道', '通信費', '旅行', '遊び', '交際費', '嗜好品', 'その他'],
    '収入': ['給料', 'その他'],
};
const PALETTE = ['#5cb85c', '#f0a030', '#2fa4d8', '#3a3f58', '#ef6b5b', '#d9418a', '#2b9b8f', '#8d6e63', '#f4c542',
    '#26a69a', '#4db6e8', '#7e57c2', '#c0392b', '#ab47bc', '#e57373', '#8e44ad', '#9e9e9e'];

const today = todayString();
const state = {
    token: st.loadToken(),
    years: new Map(),          // '2026' → 明細の配列（未送信の操作を当てた後のもの）
    shas: new Map(),           // '2026' → GitHub上のsha
    cats: null,                // { 支出: [{name,color}], 収入: [...] }
    yearList: st.loadYears(),  // データのある年
    view: 'input',
    kind: '支出',              // 入力中の区分
    form: { amount: '', cat: '', memo: '', date: today, type: '日常' },
    editing: null,             // 編集中の明細（{...item, _year}）
    returnTo: null,            // 編集を終えたら戻る画面
    cal: { y: +today.slice(0, 4), m: +today.slice(5, 7), sel: null },
    graph: { tab: '支出', y: +today.slice(0, 4), m: +today.slice(5, 7), cat: null },
    setKind: '支出',
    typeFilter: st.loadTypeFilter(),   // [KB-KIND] カレンダーとグラフの絞り込み（すべて／日常／一時）
    sync: { state: 'idle', msg: '' },
    flushing: false,
    search: { q: '' },        // [KB-SEARCH] 検索の言葉（編集から戻っても残す）
    loadFailed: new Set(),     // 読み込めなかった年（検索で知らせる）
    receipt: { status: rc.loadStatus(), entry: null, data: null, list: null, idx: 0, done: [], rows: null, rowsBy: null, mode: 'bulk', img: null, busy: false },   // [KB-RECEIPT]
};

// ===== 共通の小物 =====
const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ym = (y, m) => `${y}-${pad(m)}`;
const isOffline = e => e instanceof TypeError;

function toast(msg) {
    document.querySelectorAll('.toast').forEach(t => t.remove());   // 重ならないように前のを消す
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1600);
}

function catColor(kind, name) {
    const c = (state.cats?.[kind] || []).find(x => x.name === name);
    return c ? c.color : '#b0b4ba';
}

function shiftMonth(obj, d) {
    let m = obj.m + d, y = obj.y;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    obj.y = y; obj.m = m;
}

// ===== [KB-SYNC] 読み込み・保存・同期 =====

function pendingFor(year, list = st.loadPending()) { return list.filter(p => p.year === year); }

function setYearItems(year, remoteItems, sha) {
    let items = remoteItems;
    for (const op of pendingFor(year)) items = applyOp(items, op);
    state.years.set(year, items);
    state.shas.set(year, sha || '');
    st.saveCache(year, toCSV(items), sha);
}

function loadYearFromCache(year) {
    const c = st.loadCache(year);
    if (!c) return false;
    state.years.set(year, parseItems(c.content));
    state.shas.set(year, c.sha);
    return true;
}

async function fetchYear(year) {
    const r = await gh.fetchFile(state.token, OWNER, REPO, `${DIR}/${year}.csv`);
    setYearItems(year, r ? parseItems(r.content) : [], r?.sha || '');
}

/** その年の明細を用意する（端末の写し→無ければGitHubから） */
async function ensureYear(year) {
    year = String(year);
    if (state.years.has(year)) return state.years.get(year);
    if (loadYearFromCache(year)) return state.years.get(year);
    if (state.token) {
        try { await fetchYear(year); state.loadFailed.delete(year); } catch (e) { console.warn(e); state.loadFailed.add(year); state.years.set(year, []); }
    } else state.years.set(year, []);
    return state.years.get(year);
}

function loadCatsFromCache() {
    const c = st.loadCache('categories');
    if (c) { try { state.cats = JSON.parse(c.content); return; } catch (_) { /* 下で既定値 */ } }
    state.cats = {
        '支出': DEFAULT_CATS['支出'].map((name, i) => ({ name, color: PALETTE[i % PALETTE.length] })),
        '収入': DEFAULT_CATS['収入'].map((name, i) => ({ name, color: ['#3fa9dd', '#9e9e9e'][i % 2] })),
    };
}

async function fetchCats() {
    const r = await gh.fetchFile(state.token, OWNER, REPO, `${DIR}/categories.json`);
    if (!r) return;
    state.cats = JSON.parse(r.content);
    st.saveCache('categories', r.content, r.sha);
}

async function saveCats() {
    const r = await gh.fetchFile(state.token, OWNER, REPO, `${DIR}/categories.json`);
    const content = JSON.stringify(state.cats, null, 2) + '\n';
    const sha = await gh.saveFile(state.token, OWNER, REPO, `${DIR}/categories.json`, content, r?.sha, 'kakeibo: 科目を更新');
    st.saveCache('categories', content, sha);
}

async function fetchYearList() {
    const names = await gh.listFileNames(state.token, OWNER, REPO, DIR);
    state.yearList = names.map(n => (n.match(/^(\d{4})\.csv$/) || [])[1]).filter(Boolean).sort();
    st.saveYears(state.yearList);
}

/** 明細の操作を端末に当てて、未送信に積み、送る */
function commit(ops) {
    const pending = st.loadPending();
    for (const op of ops) {
        op.opId = newId('o');   // 送ったあと、最新の未送信の列からこの操作だけを外すための番号
        state.years.set(op.year, applyOp(state.years.get(op.year) || [], op));
        st.saveCache(op.year, toCSV(state.years.get(op.year)), state.shas.get(op.year));
        pending.push(op);
        if (!state.yearList.includes(op.year)) { state.yearList.push(op.year); state.yearList.sort(); st.saveYears(state.yearList); }
    }
    st.savePending(pending);
    requestPersistentStorage();
    flush();
}

/** 1件の操作を送る：その年のファイルを読み直し→idで反映→保存。ぶつかったら読み直してやり直す */
async function sendOp(op) {
    const path = `${DIR}/${op.year}.csv`;
    for (let attempt = 0; attempt < 3; attempt++) {
        const r = await gh.fetchFile(state.token, OWNER, REPO, path);
        const items = applyOp(r ? parseItems(r.content) : [], op);
        const label = op.op === 'delete' ? '削除' : '保存';
        try {
            const sha = await gh.saveFile(state.token, OWNER, REPO, path, toCSV(items), r?.sha,
                `kakeibo: ${label} ${op.op === 'delete' ? op.id : op.item['日付'] + ' ' + op.item['科目']}`);
            let shown = items;
            for (const p of st.loadPending().filter(p => p.year === op.year && p.opId !== op.opId)) shown = applyOp(shown, p);
            state.years.set(op.year, shown);
            state.shas.set(op.year, sha);
            st.saveCache(op.year, toCSV(shown), sha);
            return;
        } catch (e) {
            if (e.status === 409 || e.status === 422) continue;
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
        // 番号の無い古い未送信（直す前に積んだもの）に番号を付ける
        const old = st.loadPending();
        if (old.some(p => !p.opId)) st.savePending(old.map(p => p.opId ? p : { ...p, opId: newId('o') }));
        // 送っている間に足された操作を消さないよう、毎回保存された列を読み直し、送ったものだけを外す（[YT-SYNC]と同じ形）
        for (let op = st.loadPending()[0]; op; op = st.loadPending()[0]) {
            await sendOp(op);
            st.savePending(st.loadPending().filter(p => p.opId !== op.opId));
            sent++;
        }
        state.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        state.sync = isOffline(e) ? { state: 'offline', msg: '' }
            : { state: 'error', msg: e.status === 401 || e.status === 403 || e.status === 404 ? 'トークンを確かめてください（設定）' : e.message };
    } finally {
        state.flushing = false;
        setSync();
        if (sent) render();
    }
}

function setSync() {
    const el = $('#sync');
    const n = st.loadPending().length;
    let text = '', cls = '';
    if (!state.token) { text = 'トークンが未登録です。設定で登録すると保存・読み込みができます'; cls = 'err'; }
    else if (state.sync.state === 'error') { text = `保存できませんでした：${state.sync.msg}${n ? `（未送信${n}件）` : ''}`; cls = 'err'; }
    else if (state.sync.state === 'offline' || (n && !navigator.onLine)) text = `圏外です。未送信${n}件はつながったら送ります`;
    else if (n) text = `未送信${n}件を送っています…`;
    el.hidden = !text;
    el.className = `sync ${cls}`;
    el.textContent = text;
}

/** つながったときの読み込み（科目・年の一覧・表示中の年） */
async function refresh() {
    if (!state.token) { setSync(); return; }
    try {
        await Promise.all([fetchCats(), fetchYearList()]);
        const years = new Set([String(state.cal.y), String(state.graph.y), today.slice(0, 4)]);
        await Promise.all([...years].map(y => fetchYear(y)));
        state.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        state.sync = isOffline(e) ? { state: 'offline', msg: '' }
            : { state: 'error', msg: e.status === 401 || e.status === 403 || e.status === 404 ? 'トークンを確かめてください（設定）' : e.message };
    }
    setSync();
    render();
    flush();
    checkReceipts();   // [KB-RECEIPT] 5分に1回まで
}

// ===== 画面の切り替え =====

function render() {
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.view === (state.view === 'search' ? 'calendar' : state.view)));
    for (const v of ['input', 'calendar', 'graph', 'settings', 'receipt', 'search']) $(`#view-${v}`).hidden = v !== state.view;
    renderHead();
    ({ input: renderInput, calendar: renderCalendar, graph: renderGraph, settings: renderSettings, receipt: renderReceipt, search: renderSearch })[state.view]();
}

function go(view) {
    if (state.view === 'input' && view !== 'input') readForm();
    if (state.view === 'receipt' && view !== 'receipt') closeReceipt();
    state.view = view;
    render();
    if (view === 'input') checkReceipts();
    window.scrollTo(0, 0);
}

function renderHead() {
    const head = $('#head');
    if (state.view === 'input') {
        head.innerHTML = `<div class="seg">${['支出', '収入'].map(k =>
            `<button type="button" data-kind="${k}" class="${state.kind === k ? 'on' : ''}">${k}</button>`).join('')}</div>`;
        head.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => {
            readForm();
            if (state.kind !== b.dataset.kind) { state.kind = b.dataset.kind; state.form.cat = ''; }
            render();
        });
    } else if (state.view === 'calendar') {
        head.innerHTML = `<button class="nav" id="cal-prev">◁</button><div class="title">${state.cal.y}年${pad(state.cal.m)}月</div><button class="nav" id="cal-next">▷</button><button class="nav search-btn" id="cal-search" aria-label="検索"><svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg></button>`;
        $('#cal-search').onclick = () => go('search');
        $('#cal-prev').onclick = () => { shiftMonth(state.cal, -1); state.cal.sel = null; render(); };
        $('#cal-next').onclick = () => { shiftMonth(state.cal, 1); state.cal.sel = null; render(); };
    } else if (state.view === 'graph') {
        head.innerHTML = `<div class="seg wide">${['支出', '収入', '年間支出', '年間収入'].map(t =>
            `<button type="button" data-tab="${t}" class="${state.graph.tab === t ? 'on' : ''}">${t}</button>`).join('')}</div>`;
        head.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { state.graph.tab = b.dataset.tab; state.graph.cat = null; render(); });
    } else if (state.view === 'search') {
        head.innerHTML = `<button class="nav" id="sr-back">◁</button><input type="search" id="sr-q" class="search-input" placeholder="メモ・科目・金額で探す" enterkeyhint="search" autocomplete="off">`;
        const q = $('#sr-q');
        q.value = state.search.q;
        q.oninput = () => { state.search.q = q.value; renderSearch(); };
        q.onkeydown = e => { if (e.key === 'Enter') q.blur(); };
        $('#sr-back').onclick = () => go('calendar');
        if (!state.search.q) setTimeout(() => q.focus(), 0);
    } else if (state.view === 'receipt') {
        head.innerHTML = '<button class="nav" id="rc-back">◁</button><div class="title">レシートの確認</div><span class="nav-space"></span>';
        $('#rc-back').onclick = () => {
            if (state.receipt.entry) { closeReceipt(); render(); } else go('input');
        };
    } else {
        head.innerHTML = '<div class="title">設定</div>';
    }
}

// ===== [KB-INPUT] 入力・編集 =====

function readForm() {
    const v = id => $(id)?.value;
    if (!$('#f-amount')) return;
    state.form = { amount: v('#f-amount'), cat: v('#f-cat'), memo: v('#f-memo'), date: v('#f-date') || today, type: state.form.type || '日常' };
}

function renderInput() {
    const f = state.form;
    const list = (state.cats?.[state.kind] || []).map(c => c.name);
    if (f.cat && !list.includes(f.cat)) list.push(f.cat);
    const cat = f.cat || list[0] || '';
    $('#view-input').innerHTML = `
      ${state.editing ? '<div class="edit-note">明細を編集しています</div>' : receiptBarHtml()}
      <div class="form"><div class="row amount"><label for="f-amount">金額</label>
        <input id="f-amount" type="text" inputmode="numeric" autocomplete="off" placeholder="金額" value="${esc(f.amount)}"></div></div>
      <div class="form">
        <div class="row"><label for="f-cat">科目</label><select id="f-cat">${list.map(n =>
            `<option ${n === cat ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
        <div class="row"><label for="f-memo">メモ</label><input id="f-memo" type="text" placeholder="品目やお店" value="${esc(f.memo)}"></div>
        <div class="row"><label for="f-date">日付</label><input id="f-date" type="date" value="${esc(f.date)}"></div>
        <div class="row"><label>種別</label><div class="seg small" id="f-type">${['日常', '一時'].map(t =>
            `<button type="button" data-type="${t}" class="${(f.type || '日常') === t ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      </div>
      <div class="actions">
        <button class="btn-main" id="f-save">保存</button>
        ${state.editing ? '<button class="btn-danger" id="f-del">この明細を削除</button><button class="btn-link" id="f-cancel">編集をやめる</button>' : ''}
      </div>`;
    $('#f-amount').addEventListener('input', e => {
        const digits = e.target.value.replace(/[^\d]/g, '');
        e.target.value = digits ? Number(digits).toLocaleString('ja-JP') : '';
    });
    document.querySelectorAll('#f-type [data-type]').forEach(b => b.onclick = () => {
        state.form.type = b.dataset.type;
        document.querySelectorAll('#f-type [data-type]').forEach(x => x.classList.toggle('on', x === b));
    });
    $('#f-save').onclick = saveForm;
    if (!state.editing) bindReceiptBar();
    if (state.editing) {
        $('#f-del').onclick = deleteEditing;
        $('#f-cancel').onclick = endEdit;
    }
}

function saveForm() {
    readForm();
    const f = state.form;
    const amount = Number(String(f.amount).replace(/[^\d]/g, ''));
    if (!amount) { toast('金額を入れてください'); $('#f-amount').focus(); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) { toast('日付を入れてください'); return; }
    const year = f.date.slice(0, 4);
    const now = nowString();
    if (state.editing) {
        const old = state.editing;
        const item = { ...old, '日付': f.date, '区分': state.kind, '科目': f.cat, 'メモ': f.memo.trim(), '金額': amount, '種別': f.type || '日常', '更新日時': now };
        delete item._year;
        const ops = [];
        if (old._year !== year) ops.push({ op: 'delete', year: old._year, id: old.id });
        ops.push({ op: 'upsert', year, item });
        ensureYear(year).then(() => { commit(ops); toast('直しました'); endEdit(); });
        return;
    }
    const item = { id: newId(f.date), '日付': f.date, '区分': state.kind, '科目': f.cat, 'メモ': f.memo.trim(), '金額': amount,
        '種別': f.type || '日常', '登録日時': now, '更新日時': now };
    ensureYear(year).then(() => {
        commit([{ op: 'upsert', year, item }]);
        toast(`保存しました（${f.date.slice(5).replace('-', '/')} ${f.cat} ${yen(amount)}${f.type === '一時' ? '・一時' : ''}）`);
        state.form = { ...state.form, amount: '', memo: '', type: '日常' };   // 日付と科目は残す（続けて入れやすく）。一時は例外なので日常に戻す
        render();
        $('#f-amount').focus();
    });
}

function startEdit(year, id) {
    const item = (state.years.get(year) || []).find(it => it.id === id);
    if (!item) return;
    if (state.view === 'input') readForm();
    state.editing = { ...item, _year: year };
    state.returnTo = state.view;
    state.kind = item['区分'];
    state.savedForm = state.form;
    state.form = { amount: item['金額'].toLocaleString('ja-JP'), cat: item['科目'], memo: item['メモ'], date: item['日付'], type: item['種別'] || '日常' };
    go('input');
}

function endEdit() {
    const back = state.returnTo || 'calendar';
    state.editing = null;
    state.form = state.savedForm || { amount: '', cat: '', memo: '', date: today, type: '日常' };
    state.kind = '支出';
    go(back);
}

function deleteEditing() {
    const it = state.editing;
    if (!confirm(`${it['日付']} ${it['科目']} ${yen(it['金額'])} を削除します。よろしいですか？`)) return;
    commit([{ op: 'delete', year: it._year, id: it.id }]);
    toast('削除しました');
    endEdit();
}

// ===== [KB-KIND] 日常／一時の絞り込み（カレンダーとグラフで共用） =====

function byType(items) {
    const t = state.typeFilter;
    return t === 'すべて' ? items : items.filter(it => (it['種別'] || '日常') === t);
}

function typeFilterHtml() {
    return `<div class="type-filter"><div class="seg small">${['すべて', '日常', '一時'].map(t =>
        `<button type="button" data-tf="${t}" class="${state.typeFilter === t ? 'on' : ''}">${t}</button>`).join('')}</div></div>`;
}

function bindTypeFilter(root) {
    root.querySelectorAll('[data-tf]').forEach(b => b.onclick = () => {
        state.typeFilter = b.dataset.tf;
        st.saveTypeFilter(state.typeFilter);
        render();
    });
}

// ===== 明細の一覧（カレンダー・グラフの科目で共用） =====

function itemListHtml(items, withYear = false) {
    if (!items.length) return '<div class="empty">明細はありません</div>';
    const sorted = [...items].sort((a, b) => b['日付'].localeCompare(a['日付']));
    let html = '', cur = '';
    for (const it of sorted) {
        if (it['日付'] !== cur) {
            cur = it['日付'];
            const d = new Date(cur + 'T00:00:00');
            html += `<div class="band">${withYear ? `${cur.slice(0, 4)}年` : ''}${cur.slice(5, 7)}月${cur.slice(8)}日(${'日月火水木金土'[d.getDay()]})</div>`;
        }
        const inc = it['区分'] === '収入';
        html += `<div class="item ${inc ? 'income' : ''}" data-id="${esc(it.id)}" data-year="${cur.slice(0, 4)}">
          <span class="name">${esc(it['科目'])}${it['メモ'] ? `<small>(${esc(it['メモ'])})</small>` : ''}${it['種別'] === '一時' ? '<span class="tag">一時</span>' : ''}</span>
          <span class="amt">${yen(it['金額'])}</span></div>`;
    }
    return `<div class="list">${html}</div>`;
}

function bindItemList(root) {
    root.querySelectorAll('.item[data-id]').forEach(el => el.onclick = () => startEdit(el.dataset.year, el.dataset.id));
}

// ===== [KB-SEARCH] 検索（全期間の明細をメモ・科目・金額の一部で探す） =====

/** 言葉に合う明細か（金額は「3,261」「3261」「¥3261」どれでも） */
function matchItem(it, q) {
    const words = q.toLowerCase();
    if ((it['メモ'] || '').toLowerCase().includes(words) || (it['科目'] || '').toLowerCase().includes(words)) return true;
    const digits = q.replace(/[,，円¥￥\s]/g, '');
    return /^\d+$/.test(digits) && String(it['金額']).includes(digits);
}

function renderSearch() {
    const view = $('#view-search');
    const years = state.yearList.length ? state.yearList : [String(state.cal.y)];
    const missing = years.filter(y => !state.years.has(y));
    if (missing.length) {
        view.innerHTML = '<div class="empty">読み込み中…</div>';
        Promise.all(missing.map(y => ensureYear(y))).then(() => state.view === 'search' && renderSearch());
        return;
    }
    const q = state.search.q.trim();
    const failed = years.filter(y => state.loadFailed.has(y));
    const warn = failed.length ? `<div class="sync err">${failed.join('・')}年は読み込めませんでした（その年は探していません）</div>` : '';
    if (!q) { view.innerHTML = `${warn}<div class="empty">メモ・科目・金額の一部を入れてください</div>`; return; }
    const items = years.flatMap(y => state.years.get(y)).filter(it => matchItem(it, q));
    const t = totals(items);
    view.innerHTML = `${warn}<div class="search-sum">${items.length}件<span>支出 ${yen(t.expense)}</span><span>収入 ${yen(t.income)}</span></div>${itemListHtml(items, true)}`;
    bindItemList(view);
}

// ===== [KB-CAL] カレンダー =====

function renderCalendar() {
    const { y, m, sel } = state.cal;
    const view = $('#view-calendar');
    if (!state.years.has(String(y))) {
        view.innerHTML = '<div class="empty">読み込み中…</div>';
        ensureYear(y).then(() => state.view === 'calendar' && render());
        return;
    }
    const prefix = ym(y, m);
    const monthItems = byType(state.years.get(String(y)).filter(it => it['日付'].startsWith(prefix)));
    const byDay = new Map();
    for (const it of monthItems) {
        const d = +it['日付'].slice(8);
        const t = byDay.get(d) || { in: 0, out: 0 };
        if (it['区分'] === '収入') t.in += it['金額']; else t.out += it['金額'];
        byDay.set(d, t);
    }
    const first = new Date(y, m - 1, 1).getDay();
    const days = new Date(y, m, 0).getDate();
    const prevDays = new Date(y, m - 1, 0).getDate();
    let cells = '日月火水木金土'.split('').map((w, i) => `<div class="dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('');
    const total = Math.ceil((first + days) / 7) * 7;
    for (let i = 0; i < total; i++) {
        const d = i - first + 1;
        const wd = i % 7;
        const wcls = wd === 0 ? 'sun' : wd === 6 ? 'sat' : '';
        if (d < 1 || d > days) {
            cells += `<div class="day out ${wcls}"><div class="num">${d < 1 ? prevDays + d : d - days}</div></div>`;
            continue;
        }
        const t = byDay.get(d);
        const date = `${prefix}-${pad(d)}`;
        cells += `<div class="day ${wcls} ${sel === d ? 'sel' : ''} ${date === today ? 'today' : ''}" data-day="${d}">
          <div class="num">${d}</div>${t?.in ? `<div class="in">${t.in.toLocaleString('ja-JP')}</div>` : ''}${t?.out ? `<div class="out-amt">${t.out.toLocaleString('ja-JP')}</div>` : ''}</div>`;
    }
    const tt = totals(monthItems);
    const shown = sel ? monthItems.filter(it => +it['日付'].slice(8) === sel) : monthItems;
    view.innerHTML = `
      ${typeFilterHtml()}
      <div class="cal">${cells}</div>
      <div class="summary">
        <div><small>収入</small><b>${yen(tt.income)}</b></div>
        <div><small>支出</small><b>${yen(tt.expense)}</b></div>
        <div><small>合計</small><b>${yen(tt.balance)}</b></div>
      </div>
      ${sel ? `<div class="day-tools"><span>${m}月${sel}日の明細</span><span>
        <button class="btn-link" id="day-add">＋この日に追加</button><button class="btn-link" id="day-all">月の全部</button></span></div>` : ''}
      ${itemListHtml(shown)}`;
    bindTypeFilter(view);
    view.querySelectorAll('.day[data-day]').forEach(el => el.onclick = () => {
        const d = +el.dataset.day;
        state.cal.sel = state.cal.sel === d ? null : d;
        render();
    });
    if (sel) {
        $('#day-all').onclick = () => { state.cal.sel = null; render(); };
        $('#day-add').onclick = () => {
            state.editing = null;
            state.form = { ...state.form, amount: '', memo: '', date: `${prefix}-${pad(sel)}` };
            go('input');
        };
    }
    bindItemList(view);
}

// ===== [KB-GRAPH] グラフ（月別・年別・科目別） =====

function donutSvg(rows, kind, total) {
    const R = 100, r = 52, C = 110;
    if (!total) return `<svg class="donut" viewBox="0 0 220 220"><circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="#e5e7eb" stroke-width="${R - r}"/></svg>`;
    let a0 = -Math.PI / 2, parts = '', labels = '';
    const pt = (rad, a) => `${(C + rad * Math.cos(a)).toFixed(2)} ${(C + rad * Math.sin(a)).toFixed(2)}`;
    for (const row of rows) {
        const frac = row.amount / total;
        const color = catColor(kind, row.name);
        if (frac >= 0.9999) {
            parts += `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="${color}" stroke-width="${R - r}"/>`;
        } else {
            const a1 = a0 + frac * Math.PI * 2;
            const large = frac > 0.5 ? 1 : 0;
            parts += `<path d="M ${pt(R, a0)} A ${R} ${R} 0 ${large} 1 ${pt(R, a1)} L ${pt(r, a1)} A ${r} ${r} 0 ${large} 0 ${pt(r, a0)} Z" fill="${color}" stroke="#fff" stroke-width="1"/>`;
        }
        if (frac >= 0.07) {
            const am = a0 + frac * Math.PI;
            const p = pt((R + r) / 2, am).split(' ');
            labels += `<text x="${p[0]}" y="${p[1]}">${esc(row.name)}</text>`;
        }
        a0 += frac * Math.PI * 2;
    }
    return `<svg class="donut" viewBox="0 0 220 220">${parts}${labels}</svg>`;
}

function renderGraph() {
    const g = state.graph;
    const yearly = g.tab.startsWith('年間');
    const kind = g.tab.endsWith('収入') ? '収入' : '支出';
    const view = $('#view-graph');
    if (!state.years.has(String(g.y))) {
        view.innerHTML = '<div class="empty">読み込み中…</div>';
        ensureYear(g.y).then(() => state.view === 'graph' && render());
        return;
    }
    const prefix = yearly ? String(g.y) : ym(g.y, g.m);
    const label = yearly ? `${g.y}年` : `${g.y}年${pad(g.m)}月`;
    const items = byType(state.years.get(String(g.y)).filter(it => it['区分'] === kind && it['日付'].startsWith(prefix)));
    const period = `<div class="period"><button class="nav" id="g-prev">◁</button><div class="label">${label}</div><button class="nav" id="g-next">▷</button></div>${typeFilterHtml()}`;
    const bindPeriod = () => {
        const move = d => { if (yearly) g.y += d; else shiftMonth(g, d); render(); };
        $('#g-prev').onclick = () => move(-1);
        $('#g-next').onclick = () => move(1);
        bindTypeFilter(view);
    };
    if (g.cat) {
        const list = items.filter(it => it['科目'] === g.cat);
        view.innerHTML = `${period}
          <div class="detail-head"><button class="btn-link" id="g-back">‹ 戻る</button>
            <span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${catColor(kind, g.cat)}"></span>
            <b>${esc(g.cat)}</b><span style="margin-left:auto">${yen(totals(list)[kind === '収入' ? 'income' : 'expense'])}（${list.length}件）</span></div>
          ${itemListHtml(list)}`;
        bindPeriod();
        $('#g-back').onclick = () => { g.cat = null; render(); };
        bindItemList(view);
        return;
    }
    const rows = sumByCategory(items);
    const total = rows.reduce((s, r) => s + r.amount, 0);
    view.innerHTML = `${period}${donutSvg(rows, kind, total)}
      <div class="cats"><div class="total"><span>合計</span><span>${yen(total)}</span></div>
      ${rows.map(r => `<div class="cat" data-cat="${esc(r.name)}"><span><span class="dot" style="background:${catColor(kind, r.name)}"></span>${esc(r.name)}</span>
        <span>${yen(r.amount)}<span class="pct">${Math.round(r.amount / total * 100)}%</span><span class="chev">›</span></span></div>`).join('')}
      ${rows.length ? '' : '<div class="empty">明細はありません</div>'}</div>`;
    bindPeriod();
    view.querySelectorAll('.cat[data-cat]').forEach(el => el.onclick = () => { g.cat = el.dataset.cat; render(); window.scrollTo(0, 0); });
}

// ===== [KB-RECEIPT] レシートの読み取り（画像を置く→PCが読む→確認して登録） =====

let receiptTimers = [];

/** 一覧を確かめて、入力画面の帯を直す（force でなければ5分に1回まで） */
async function checkReceipts(force = false) {
    if (!state.token) return;
    try {
        if (await rc.check(state.token, OWNER, REPO, force)) {
            state.receipt.status = rc.loadStatus();
            if (state.view === 'input' && !state.editing) render();
            else if (state.view === 'receipt' && !state.receipt.entry) render();
        }
    } catch (e) { console.warn(e); }
}

function receiptBarHtml() {
    const { waiting, ready } = state.receipt.status;
    const parts = [];
    if (waiting.length) parts.push(`読み取り待ち ${waiting.length}件`);
    if (ready.length) parts.push(`<b>確認待ち ${ready.length}件</b>`);
    return `<div class="receipt-bar">
      <label class="btn-sub receipt-pick">レシートを読み取る<input type="file" id="rc-file" accept="image/*" hidden></label>
      ${parts.length ? `<button type="button" class="btn-link" id="rc-open">${parts.join('／')} ›</button>` : ''}
    </div>`;
}

function bindReceiptBar() {
    $('#rc-file').onchange = async e => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!state.token) { alert('トークンを設定で登録してください'); return; }
        readForm();
        toast('レシートを送っています…');
        try {
            await rc.upload(state.token, OWNER, REPO, file);
            state.receipt.status = rc.loadStatus();
            toast('送りました。1〜3分で読み取ります');
            render();
            // PCの読み取り（1分ごと＋1分待ってまとめる）に合わせて、少しあとに確かめる
            receiptTimers.forEach(clearTimeout);
            receiptTimers = [150, 300].map(sec => setTimeout(() => checkReceipts(true), sec * 1000));
        } catch (err) {
            console.warn(err);
            alert(isOffline(err) ? '圏外のため送れませんでした。つながってからもう一度撮ってください' : `送れませんでした：${err.message}`);
        }
    };
    const open = $('#rc-open');
    if (open) open.onclick = () => { readForm(); go('receipt'); checkReceipts(true); };
}

function closeReceipt() {
    const r = state.receipt;
    if (r.img) URL.revokeObjectURL(r.img);
    Object.assign(r, { entry: null, data: null, list: null, idx: 0, done: [], rows: null, rowsBy: null, mode: 'bulk', img: null, busy: false });
}

function receiptLabel(id) {
    const m = id.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/);
    return m ? `${+m[2]}/${+m[3]} ${m[4]}:${m[5]}に撮影` : id;
}

function renderReceipt() {
    const r = state.receipt;
    const view = $('#view-receipt');
    if (!r.entry) {
        const { waiting, ready } = r.status;
        view.innerHTML = `
          <div class="panel"><h2>確認待ち（${ready.length}件）</h2>
            ${ready.length ? `<div class="rc-list">${ready.map(e => `<button type="button" class="rc-item" data-id="${esc(e.id)}">
              <span>${esc(receiptLabel(e.id))}</span><span class="chev">›</span></button>`).join('')}</div>` : '<p>ありません</p>'}
          </div>
          <div class="panel"><h2>読み取り待ち（${waiting.length}件）</h2>
            <p>PCが1分ごとに確かめて読みます（PCの電源が入っているときだけ）。${waiting.map(w => esc(receiptLabel(w.id))).join('、')}</p>
            <div class="line"><button class="btn-sub" id="rc-check">いま確かめる</button></div>
          </div>`;
        view.querySelectorAll('.rc-item').forEach(b => b.onclick = () => openReceipt(ready.find(e => e.id === b.dataset.id)));
        $('#rc-check').onclick = async () => { await checkReceipts(true); toast('確かめました'); render(); };
        return;
    }
    if (!r.data) { view.innerHTML = '<div class="empty">読み込み中…</div>'; return; }
    const d = r.list[r.idx];
    const many = r.list.length > 1;
    const dup = sameEntries(d);
    const canSplit = r.canSplit;   // 科目が分かれるときだけ一括／分割を選ぶ（開いたときの明細案の数で決める。#-669）
    const bulk = canSplit && r.mode === 'bulk';
    const sum = r.rows.reduce((s, x) => s + (Number(String(x['金額']).replace(/[^\d]/g, '')) || 0), 0);
    const catOptions = (kind, cur) => {
        const list = (state.cats?.[kind] || []).map(c => c.name);
        if (cur && !list.includes(cur)) list.push(cur);
        return list.map(n => `<option ${n === cur ? 'selected' : ''}>${esc(n)}</option>`).join('');
    };
    view.innerHTML = `
      ${r.img ? `<div class="rc-img"><img src="${r.img}" alt="レシート"></div>` : '<div class="empty">画像はありません</div>'}
      ${r.data['注意'] ? `<p class="rc-note rc-note-img">${esc(r.data['注意'])}</p>` : ''}
      <div class="panel rc-head">
        ${many ? `<div class="rc-step">この写真のレシート ${r.idx + 1}／${r.list.length}枚目${r.done.length ? `（${r.done.length}枚済み）` : ''}</div>` : ''}
        <div><b>${esc(d['お店'] || '（お店の名前なし）')}</b>　${esc(d['日付'] || '')}</div>
        <div>合計 ${yen(d['合計'] || 0)}　<span class="${d['合計'] && sum !== d['合計'] ? 'rc-ng' : 'rc-ok'}">明細の和 ${yen(sum)}</span></div>
        ${d['注意'] ? `<p class="rc-note">${esc(d['注意'])}</p>` : ''}
        ${dup.length ? `<p class="rc-note">似た明細がもうあります（二重の登録に気をつけてください）：${dup.map(x =>
            `${esc(x['日付'].slice(5).replace('-', '/'))} ${esc(x['科目'])} ${esc(x['メモ'])} ${yen(x['金額'])}`).join('、')}</p>` : ''}
        ${(d['品目'] || []).length ? `<details><summary>品目（${d['品目'].length}件）</summary><div class="rc-items">${d['品目'].map(i =>
            `<div><span>${esc(i['名前'])}<small>${esc(i['科目'])}</small></span><span>${yen(i['金額'] || 0)}</span></div>`).join('')}</div></details>` : ''}
      </div>
      ${canSplit ? `<div class="rc-mode"><div class="seg wide">${[['bulk', '一括（1件・1科目）'], ['split', '科目ごとに分割']].map(([m, l]) =>
            `<button type="button" data-mode="${m}" class="${r.mode === m ? 'on' : ''}">${l}</button>`).join('')}</div>
          ${r.mode === 'bulk' ? `<p class="rc-breakdown">読み取りの内訳：${r.rowsBy.split.map(x => `${esc(x['科目'])} ${yen(amountNum(x['金額']))}`).join('・')}</p>` : ''}</div>` : ''}
      ${r.rows.map((x, i) => `<div class="form rc-row" data-i="${i}">
        <div class="row"><label>科目</label><select data-f="科目">${catOptions(x['区分'], x['科目'])}</select>
          ${bulk ? '' : `<button type="button" class="rc-del" data-del="${i}" title="この行を外す">×</button>`}</div>
        <div class="row amount"><label>金額</label><input data-f="金額" type="text" inputmode="numeric" value="${esc(amountText(x['金額']))}"></div>
        <div class="row"><label>メモ</label><input data-f="メモ" type="text" value="${esc(x['メモ'])}"></div>
        <div class="row"><label>日付</label><input data-f="日付" type="date" value="${esc(x['日付'])}"></div>
        <div class="row"><label>区分・種別</label><div class="seg small">${['支出', '収入'].map(k =>
            `<button type="button" data-k="${k}" class="${x['区分'] === k ? 'on' : ''}">${k}</button>`).join('')}</div>
          <div class="seg small">${['日常', '一時'].map(t =>
            `<button type="button" data-t="${t}" class="${x['種別'] === t ? 'on' : ''}">${t}</button>`).join('')}</div></div>
      </div>`).join('')}
      <div class="actions">
        ${bulk ? '' : '<button class="btn-link" id="rc-add">＋行を足す</button>'}
        <button class="btn-main" id="rc-save" ${r.busy ? 'disabled' : ''}>${r.rows.length}件を登録</button>
        ${many ? `<button class="btn-sub" id="rc-skip" ${r.busy ? 'disabled' : ''}>このレシートは登録しない</button>` : ''}
        <button class="btn-danger" id="rc-discard" ${r.busy ? 'disabled' : ''}>${many ? '写真ごと捨てる' : 'このレシートを捨てる'}</button>
      </div>`;
    const readRows = () => view.querySelectorAll('.rc-row').forEach(el => {
        const x = r.rows[+el.dataset.i];
        el.querySelectorAll('[data-f]').forEach(inp => { x[inp.dataset.f] = inp.value; });
    });
    view.querySelectorAll('.rc-row').forEach(el => {
        const x = r.rows[+el.dataset.i];
        el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
            readRows();
            if (x['区分'] !== b.dataset.k) { x['区分'] = b.dataset.k; x['科目'] = (state.cats?.[x['区分']] || [])[0]?.name || ''; }
            render();
        });
        el.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { readRows(); x['種別'] = b.dataset.t; render(); });
        el.querySelector('[data-f="金額"]').addEventListener('input', e => {
            const digits = e.target.value.replace(/[^\d]/g, '');
            e.target.value = digits ? Number(digits).toLocaleString('ja-JP') : '';
        });
        el.querySelector('[data-f="金額"]').addEventListener('change', () => { readRows(); render(); });
    });
    view.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { readRows(); r.rows.splice(+b.dataset.del, 1); render(); });
    view.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
        readRows();
        r.mode = b.dataset.mode;
        r.rows = r.rowsBy[r.mode];
        render();
    });
    const add = $('#rc-add');
    if (add) add.onclick = () => {
        readRows();
        r.rows.push({ '日付': d['日付'] || today, '区分': '支出', '科目': (state.cats?.['支出'] || [])[0]?.name || '', 'メモ': d['お店'] || '', '金額': '', '種別': '日常' });
        render();
    };
    $('#rc-save').onclick = () => { readRows(); registerReceipt(); };
    const skip = $('#rc-skip');
    if (skip) skip.onclick = () => nextReceipt('登録しないで次へ進みました');
    $('#rc-discard').onclick = () => {
        const left = r.list.length - r.done.length;
        const msg = many ? `この写真の画像と読み取り結果を消します（まだ登録していない${left}枚は明細に入れません）。よろしいですか？`
            : 'このレシートの画像と読み取り結果を消します（明細には入れません）。よろしいですか？';
        if (!confirm(msg)) return;
        finishReceipt('捨てました');
    };
}

/** 金額の欄に出す文字（入力欄の値「1,515」のようなカンマ付きの文字も数字だけ拾う。NaNにしない。#-668） */
function amountText(v) {
    const digits = String(v ?? '').replace(/[^\d]/g, '');
    return digits ? Number(digits).toLocaleString('ja-JP') : '';
}

async function openReceipt(entry) {
    if (!entry) return;
    const r = state.receipt;
    r.entry = entry;
    render();
    window.scrollTo(0, 0);
    try {
        const [data, img] = await Promise.all([
            rc.loadResult(state.token, OWNER, REPO, entry),
            rc.loadImageUrl(state.token, OWNER, REPO, entry).catch(e => { console.warn(e); return null; }),
        ]);
        if (r.entry !== entry) { if (img) URL.revokeObjectURL(img); return; }
        r.data = data;
        r.img = img;
        r.list = rc.receiptsOf(data, today);
        r.done = rc.loadProgress(entry.id).filter(i => i < r.list.length);
        r.idx = r.list.findIndex((_, i) => !r.done.includes(i));
        if (r.idx < 0) { r.done = []; r.idx = 0; }
        await loadReceiptRows();
    } catch (e) {
        console.warn(e);
        alert(`読み込めませんでした：${e.message}`);
        closeReceipt();
    }
    if (state.view === 'receipt') render();
}

/** いまのレシートの明細案を、直せる行にする（その年の明細も読んでおく：二重の登録の確かめ用） */
async function loadReceiptRows() {
    const r = state.receipt;
    const d = r.list[r.idx];
    const split = (d['明細案'] || []).map(x => ({ ...x }));
    if (!split.length) split.push({ '日付': d['日付'] || today, '区分': '支出', '科目': (state.cats?.['支出'] || [])[0]?.name || '', 'メモ': d['お店'] || '', '金額': d['合計'] || '', '種別': '日常' });
    r.rowsBy = { split, bulk: [bulkRow(d, split)] };
    r.canSplit = split.length > 1;
    r.mode = 'bulk';   // 既定は一括（1枚＝合計1件・1科目。#-669、ご本人決定）
    r.rows = r.canSplit ? r.rowsBy.bulk : split;
    if (/^\d{4}/.test(d['日付'] || '')) await ensureYear(d['日付'].slice(0, 4)).catch(e => console.warn(e));
}

function amountNum(v) {
    return Number(String(v ?? '').replace(/[^\d]/g, '')) || 0;
}

/** 一括の1件：合計（読めなければ明細案の和）を、金額の多い科目で（#-669） */
function bulkRow(d, split) {
    const byCat = new Map();
    for (const x of split) {
        const k = `${x['区分']}\t${x['科目']}`;
        const cur = byCat.get(k) || { x, amount: 0 };
        cur.amount += amountNum(x['金額']);
        byCat.set(k, cur);
    }
    const top = [...byCat.values()].sort((a, b) => b.amount - a.amount)[0].x;
    const sum = split.reduce((s, x) => s + amountNum(x['金額']), 0);
    return { '日付': d['日付'] || top['日付'] || today, '区分': top['区分'], '科目': top['科目'],
        'メモ': d['お店'] || top['メモ'] || '', '金額': amountNum(d['合計']) || sum, '種別': top['種別'] };
}

/** 似た明細がもうあるか：同じ日で同じお店（メモ）か同じ金額、または同じ年で同じお店かつ同じ金額（日付の読み違いに備えて） */
function sameEntries(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d['日付'] || '')) return [];
    const items = state.years.get(d['日付'].slice(0, 4)) || [];
    const shop = String(d['お店'] || '').trim();
    const sameShop = x => shop && String(x['メモ'] || '').trim() === shop;
    const sameAmount = x => d['合計'] && Number(x['金額']) === Number(d['合計']);
    return items.filter(x => x['日付'] === d['日付'] ? (sameShop(x) || sameAmount(x)) : (sameShop(x) && sameAmount(x)));
}

/** いまのレシートを済みにして次へ。全部済んだら画像と結果を消す */
async function nextReceipt(msg) {
    const r = state.receipt;
    r.done = [...new Set([...r.done, r.idx])];
    const next = r.list.findIndex((_, i) => !r.done.includes(i));
    if (next < 0) { finishReceipt(msg); return; }
    rc.saveProgress(r.entry.id, r.done);
    r.idx = next;
    r.busy = false;
    await loadReceiptRows();
    toast(`${msg}（次は${next + 1}枚目）`);
    render();
    $('.rc-head')?.scrollIntoView();
}

function registerReceipt() {
    const r = state.receipt;
    const rows = r.rows.map(x => ({ ...x, '金額': Number(String(x['金額']).replace(/[^\d]/g, '')) || 0 }));
    if (!rows.length) { toast('明細がありません。捨てるときは「このレシートを捨てる」'); return; }
    if (rows.some(x => !x['金額'])) { toast('金額の無い行があります'); return; }
    if (rows.some(x => !/^\d{4}-\d{2}-\d{2}$/.test(x['日付']))) { toast('日付の無い行があります'); return; }
    const now = nowString();
    const ops = rows.map(x => ({ op: 'upsert', year: x['日付'].slice(0, 4), item: {
        id: newId(x['日付']), '日付': x['日付'], '区分': x['区分'], '科目': x['科目'], 'メモ': String(x['メモ'] || '').trim(),
        '金額': x['金額'], '種別': x['種別'] === '一時' ? '一時' : '日常', '登録日時': now, '更新日時': now } }));
    r.busy = true;
    Promise.all([...new Set(ops.map(o => o.year))].map(y => ensureYear(y))).then(() => {
        commit(ops);
        nextReceipt(`${ops.length}件を登録しました`);
    });
}

async function finishReceipt(msg) {
    const r = state.receipt;
    const entry = r.entry;
    r.busy = true;
    const ok = await rc.remove(state.token, OWNER, REPO, entry);
    state.receipt.status = rc.loadStatus();
    closeReceipt();
    toast(ok ? msg : `${msg}（画像はあとで消します）`);
    if (state.receipt.status.ready.length) render(); else go('input');
}

// ===== [KB-SET] 設定・CSV出力 =====

function renderSettings() {
    const kind = state.setKind;
    const cats = state.cats?.[kind] || [];
    const years = [...state.yearList].sort().reverse();
    $('#view-settings').innerHTML = `
      <div class="panel"><h2>トークン</h2>
        <p>family_data を読み書きできるGitHubのトークンを入れます。index_famで保存したものがあれば、自動で使います。</p>
        <div class="line"><input type="password" id="s-token" placeholder="GitHub Personal Access Token" value="${esc(state.token)}">
          <button class="btn-sub" id="s-token-save">登録</button></div>
      </div>
      <div class="panel"><h2>科目</h2>
        <div class="seg" style="display:inline-flex;border:1px solid var(--border)">${['支出', '収入'].map(k =>
            `<button type="button" data-skind="${k}" class="${kind === k ? 'on' : ''}">${k}</button>`).join('')}</div>
        <div class="catlist">${cats.map((c, i) => `<div class="c"><span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${c.color}"></span>
          <span class="n">${esc(c.name)}</span>
          <button data-act="up" data-i="${i}" ${i === 0 ? 'disabled' : ''}>↑</button><button data-act="down" data-i="${i}" ${i === cats.length - 1 ? 'disabled' : ''}>↓</button>
          <button data-act="rename" data-i="${i}">名前</button><button data-act="del" data-i="${i}">削除</button></div>`).join('')}</div>
        <div class="line"><input type="text" id="s-newcat" placeholder="新しい科目（例：税金）"><button class="btn-sub" id="s-addcat">追加</button></div>
        <p>名前を変えると、これまでの明細の科目も書き換えます。削除しても、これまでの明細はそのまま残ります。</p>
      </div>
      <div class="panel"><h2>CSV出力</h2>
        <p>Excelで開ける形（UTF-8、BOM付き）で書き出します。</p>
        <div class="line"><select id="s-csv"><option value="all">全期間</option>${years.map(y => `<option value="${y}">${y}年</option>`).join('')}</select>
          <button class="btn-sub" id="s-csv-btn">書き出す</button></div>
      </div>
      <div class="panel"><h2>その他</h2>
        <div class="line"><button class="btn-sub" id="s-reload">読み込み直す</button>
          <button class="btn-sub" id="s-cache">キャッシュ更新</button><span class="version">v${esc(VERSION)}</span></div>
        <p>未送信：${st.loadPending().length}件</p>
      </div>`;
    $('#s-token-save').onclick = () => {
        state.token = $('#s-token').value.trim();
        st.saveToken(state.token);
        toast('トークンを登録しました');
        state.years.clear();
        refresh();
    };
    document.querySelectorAll('[data-skind]').forEach(b => b.onclick = () => { state.setKind = b.dataset.skind; render(); });
    document.querySelectorAll('.catlist button[data-act]').forEach(b => b.onclick = () => catAction(b.dataset.act, +b.dataset.i));
    $('#s-addcat').onclick = () => catAction('add');
    $('#s-csv-btn').onclick = exportCSV;
    $('#s-reload').onclick = () => { state.years.clear(); refresh(); toast('読み込み直しています'); };
    $('#s-cache').onclick = resetCache;
}

async function catAction(act, i) {
    if (!state.token || !navigator.onLine) { alert('科目の変更は、トークンを登録してつながっているときにできます'); return; }
    const kind = state.setKind;
    const list = state.cats[kind];
    const before = JSON.stringify(state.cats);
    try {
        if (act === 'up' || act === 'down') {
            const j = act === 'up' ? i - 1 : i + 1;
            [list[i], list[j]] = [list[j], list[i]];
        } else if (act === 'add') {
            const name = $('#s-newcat').value.trim();
            if (!name) return;
            if (list.some(c => c.name === name)) { alert('同じ名前の科目があります'); return; }
            const used = new Set(list.map(c => c.color));
            list.push({ name, color: PALETTE.find(c => !used.has(c)) || PALETTE[list.length % PALETTE.length] });
        } else if (act === 'del') {
            if (!confirm(`科目「${list[i].name}」を一覧から外します。これまでの明細はそのまま残ります。よろしいですか？`)) return;
            list.splice(i, 1);
        } else if (act === 'rename') {
            const old = list[i].name;
            const name = (prompt(`「${old}」の新しい名前`, old) || '').trim();
            if (!name || name === old) return;
            if (list.some(c => c.name === name)) { alert('同じ名前の科目があります'); return; }
            if (!confirm(`これまでの明細の「${old}」（${kind}）も「${name}」に書き換えます。よろしいですか？`)) return;
            while (state.flushing) await new Promise(r => setTimeout(r, 200));   // ほかの送信の最中なら、終わるのを待ってから送る
            await flush();
            if (st.loadPending().length) { alert('未送信の明細を送れなかったため、名前を変えられませんでした'); return; }
            await renameInAllYears(kind, old, name);
            list[i].name = name;
        }
        await saveCats();
        toast('科目を保存しました');
    } catch (e) {
        console.warn(e);
        state.cats = JSON.parse(before);
        alert(`保存できませんでした：${e.message}`);
    }
    render();
}

async function renameInAllYears(kind, old, name) {
    await fetchYearList();
    const now = nowString();
    for (const year of state.yearList) {
        for (let attempt = 0; attempt < 3; attempt++) {
            const path = `${DIR}/${year}.csv`;
            const r = await gh.fetchFile(state.token, OWNER, REPO, path);
            if (!r) break;
            const items = parseItems(r.content);
            let changed = false;
            for (const it of items) {
                if (it['区分'] === kind && it['科目'] === old) { it['科目'] = name; it['更新日時'] = now; changed = true; }
            }
            if (!changed) { setYearItems(year, items, r.sha); break; }
            try {
                const sha = await gh.saveFile(state.token, OWNER, REPO, path, toCSV(items), r.sha, `kakeibo: 科目の名前を変更 ${old}→${name}`);
                setYearItems(year, items, sha);
                break;
            } catch (e) {
                if (e.status !== 409 && e.status !== 422) throw e;
            }
        }
    }
}

async function exportCSV() {
    const sel = $('#s-csv').value;
    if (state.token && navigator.onLine) {
        try { await fetchYearList(); } catch (e) { console.warn(e); }
    }
    const years = sel === 'all' ? [...state.yearList].sort() : [sel];
    let items = [];
    for (const y of years) items = items.concat(await ensureYear(y));
    const csv = '﻿' + toCSV(items);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `kakeibo_${sel === 'all' ? '全期間' : sel}_${today.replace(/-/g, '')}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`${items.length}件を書き出しました`);
}

async function resetCache() {
    if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（明細と未送信の入力は消えません）')) return;
    try {
        if ('caches' in window) await caches.delete('kakeibo-shell');   // 自分のアプリ本体のキャッシュだけ消す
        if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            const scope = new URL('./', location.href).href;
            await Promise.all(regs.filter(r => r.scope.startsWith(scope)).map(r => r.unregister()));
        }
    } catch (e) { console.error(e); }
    location.href = `${location.pathname}?nocache=${Date.now()}`;
}

// ===== 起動 =====

document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
    if (b.dataset.view !== 'input' && state.editing) { state.editing = null; state.form = state.savedForm || state.form; state.kind = '支出'; }
    if (b.dataset.view === 'graph') state.graph.cat = null;
    go(b.dataset.view);
});
window.addEventListener('online', () => { state.sync = { state: 'idle', msg: '' }; flush(); });
window.addEventListener('offline', setSync);

loadCatsFromCache();
for (const y of new Set([String(state.cal.y), today.slice(0, 4)])) loadYearFromCache(y);
render();
setSync();
refresh();
registerShellWorker();
