// 予定表（yotei）本体。家族（パパ・ママ）で予定を共有し、予定ごとのメモをスレッドにしてやり取りする。
// 2026-12-16、brain #-516。計画書：app_data/docs/yotei/261215_予定表アプリ第1段.md
// キャッシュバスティング：index.html と全import文の「?v=N」は同じ値に揃えて更新する。現在のバージョン: 1
// 機能の記号：[YT-DATA] 年ファイル ／ [YT-SYNC] 保存と同期 ／ [YT-CAL] カレンダー ／ [YT-LIST] 一覧と絞り込み ／
//            [YT-EDIT] 予定の入力 ／ [YT-THREAD] 詳細とスレッド ／ [YT-NEW] 新着の印 ／ [YT-SET] 設定・タグ
import * as gh from './modules/github.js?v=4';
import * as st from './modules/storage.js?v=4';
import { PEOPLE, WHO, USERS, parseYear, toYearJSON, newId, todayString, applyOp, onDate, byStart } from './modules/model.js?v=4';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=4';

const OWNER = 'palmelo2nd';
const REPO = 'family_data';     // 予定表は family_data に固定（app_data_repo には従わない）
const DIR = 'yotei';
const VERSION = new URL(import.meta.url).searchParams.get('v');

const today = todayString();
const state = {
    token: st.loadToken(),
    me: st.loadMe(),
    years: new Map(),          // '2026' → 予定の配列（未送信の操作を当てた後のもの）
    shas: new Map(),
    tags: [],                  // [{ id, name }]
    people: [],                // [{ id, name }]（表示名を直したものだけ。無ければPEOPLEの名前）
    view: 'calendar',
    cal: { y: +today.slice(0, 4), m: +today.slice(5, 7), sel: today },
    filter: st.loadFilter(),
    detail: null,              // 開いている予定のid
    detailFrom: 'calendar',
    form: null,                // 入力中の予定（[YT-EDIT]）
    editPost: null,            // 直している書き込みのid
    seen: st.loadSeen(),
    seenBase: st.loadSeenBase(),
    sync: { state: 'idle', msg: '' },
    flushing: false,
};

// ===== 共通の小物 =====
const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const isOffline = e => e instanceof TypeError;
const WD = '日月火水木金土';

function toast(msg) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1600);
}

function mdw(date) {
    const d = new Date(date + 'T00:00:00');
    return `${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]})`;
}
function whenText(ev) {
    let s = mdw(ev.start);
    if (ev.time) s += ` ${ev.time}`;
    if (ev.end && ev.end !== ev.start) s += ` 〜 ${mdw(ev.end)}${ev.endTime ? ' ' + ev.endTime : ''}`;
    else if (ev.endTime) s += `〜${ev.endTime}`;
    if (!ev.time && !ev.endTime) s += ' 終日';
    return s;
}
function atText(iso) {
    const d = new Date(iso);
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const pname = id => state.people.find(p => p.id === id)?.name || PEOPLE.find(p => p.id === id)?.name || id || '';
const whoHtml = ev => (ev.who || []).map(w => `<span class="who p-${esc(w)}">${esc(pname(w))}</span>`).join('');
const tagName = id => state.tags.find(t => t.id === id)?.name;
const tagsHtml = ev => (ev.tags || []).map(tagName).filter(Boolean).map(n => `<span class="tagc">${esc(n)}</span>`).join('');
const whoColor = ev => ({ papa: 'var(--p-papa)', mama: 'var(--p-mama)', m: 'var(--p-m)', all: 'var(--p-all)' })[(ev.who || [])[0]] || 'var(--p-all)';

// ===== [YT-SYNC] 読み込み・保存・同期 =====

function yearOf(date) { return date.slice(0, 4); }

function setYearEvents(year, remote, sha) {
    let events = remote;
    for (const op of st.loadPending().filter(p => p.year === year)) events = applyOp(events, op);
    state.years.set(year, events);
    state.shas.set(year, sha || '');
    st.saveCache(year, toYearJSON(events), sha);
}

function loadYearFromCache(year) {
    const c = st.loadCache(year);
    if (!c) return false;
    state.years.set(year, parseYear(c.content));
    state.shas.set(year, c.sha);
    return true;
}

async function fetchYear(year) {
    const r = await gh.fetchFile(state.token, OWNER, REPO, `${DIR}/${year}.json`);
    setYearEvents(year, r ? parseYear(r.content) : [], r?.sha || '');
}

/** 年の予定を用意する（端末の写し→無ければGitHubから） */
async function ensureYear(year) {
    year = String(year);
    if (state.years.has(year)) return;
    if (loadYearFromCache(year)) return;
    if (state.token) {
        try { await fetchYear(year); return; } catch (e) { console.warn(e); }
    }
    state.years.set(year, []);
}

function allEvents() { return [...state.years.values()].flat(); }
function findEvent(id) {
    for (const [year, events] of state.years) {
        const ev = events.find(e => e.id === id);
        if (ev) return { ev, year };
    }
    return null;
}

// タグ（tags.json）と参加者の表示名（people.json）。どちらも [{ id, name }] の小さいファイル
function loadTagsFromCache() {
    for (const k of ['tags', 'people']) {
        const c = st.loadCache(k);
        try { state[k] = c ? JSON.parse(c.content) : []; } catch (_) { state[k] = []; }
    }
}
async function fetchList(k) {
    const r = await gh.fetchFile(state.token, OWNER, REPO, `${DIR}/${k}.json`);
    state[k] = r ? JSON.parse(r.content) : [];
    st.saveCache(k, r ? r.content : '[]', r?.sha || '');
}
const fetchTags = () => Promise.all([fetchList('tags'), fetchList('people')]);

/** 操作を端末に当てて、未送信に積み、送る */
function commit(ops) {
    const pending = st.loadPending();
    for (const op of ops) {
        op.opId = newId('o');   // 送ったあと、最新の未送信の列からこの操作だけを外すための番号
        state.years.set(op.year, applyOp(state.years.get(op.year) || [], op));
        st.saveCache(op.year, toYearJSON(state.years.get(op.year)), state.shas.get(op.year));
        pending.push(op);
    }
    st.savePending(pending);
    requestPersistentStorage();
    setSync();
    flush();
}

function opLabel(op) {
    return { upsert: `予定 ${op.ev?.start} ${op.ev?.title}`, delete: `予定を削除 ${op.id}`, addPost: `書き込み ${op.id}`,
        editPost: `書き込みを直す ${op.id}`, delPost: `書き込みを消す ${op.id}`, mergePosts: `書き込みを引き継ぐ ${op.id}` }[op.op] || op.op;
}

/** 1件の操作を送る：その年のファイルを読み直し→idで反映→保存。ぶつかったら読み直してやり直す */
async function sendOp(op) {
    const path = `${DIR}/${op.year}.json`;
    for (let attempt = 0; attempt < 4; attempt++) {
        const r = await gh.fetchFile(state.token, OWNER, REPO, path);
        const remote = r ? parseYear(r.content) : [];
        // 書き込みの操作で、予定がこの年に無い＝ほかの端末で別の年へ移されたとき：読み込んでいるほかの年を読み直して探し、見つかればそちらへ送る
        if (['addPost', 'editPost', 'delPost', 'mergePosts'].includes(op.op) && !remote.some(e => e.id === op.id) && !op.retargeted) {
            setYearEvents(op.year, remote, r?.sha || '');
            for (const y of [...state.years.keys()].filter(y => y !== op.year)) await fetchYear(y);
            if (!findEvent(op.id)) {   // 読み込んでいない年へ移されたかもしれないので、全部の年のファイルを探す
                const names = await gh.listFileNames(state.token, OWNER, REPO, DIR);
                for (const y of names.map(n => (n.match(/^(\d{4})\.json$/) || [])[1]).filter(y => y && !state.years.has(y))) await fetchYear(y);
            }
            const now = findEvent(op.id);
            if (now && now.year !== op.year) return sendOp({ ...op, year: now.year, retargeted: true });
            return;   // どこにも無い＝削除された予定。送らずに捨てる
        }
        // 年を移した予定：古い年から消す前に、古い年のファイルにあった書き込み（相手が直前に足したものも）を新しい年の予定へ足す。
        // 途中で切れても、消す操作が未送信に残り、送り直すときにもう一度足してから消す（足す操作は何度当てても同じ）
        const before = op.op === 'delete' && op.movedTo ? remote.find(e => e.id === op.id) : null;
        if (before?.posts?.length) await sendOp({ op: 'mergePosts', year: op.movedTo, id: op.id, posts: before.posts, opId: op.opId, retargeted: true });
        const events = applyOp(remote, op);
        try {
            const sha = await gh.saveFile(state.token, OWNER, REPO, path, toYearJSON(events), r?.sha, `yotei: ${opLabel(op)}`);
            let shown = events;
            for (const p of st.loadPending().filter(p => p.year === op.year && p.opId !== op.opId)) shown = applyOp(shown, p);
            state.years.set(op.year, shown);
            state.shas.set(op.year, sha);
            st.saveCache(op.year, toYearJSON(shown), sha);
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
        // 送っている間に足された操作を消さないよう、毎回保存された列を読み直し、送ったものだけを外す
        for (let op = st.loadPending()[0]; op; op = st.loadPending()[0]) {
            await sendOp(op);
            st.savePending(st.loadPending().filter(p => p !== op && p.opId !== op.opId));
            sent++;
        }
        state.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        state.sync = syncError(e);
    } finally {
        state.flushing = false;
        setSync();
        if (sent && state.view !== 'edit') render();
    }
}

function syncError(e) {
    return isOffline(e) ? { state: 'offline', msg: '' }
        : { state: 'error', msg: e.status === 401 || e.status === 403 || e.status === 404 ? 'トークンを確かめてください（設定）' : e.message };
}

function setSync() {
    const el = $('#sync');
    const n = st.loadPending().length;
    let text = '', cls = '';
    if (!state.token) { text = 'トークンが未登録です。設定で登録すると保存・読み込みができます'; cls = 'err'; }
    else if (state.sync.state === 'error') { text = `保存できませんでした：${state.sync.msg}${n ? `（未送信${n}件）` : ''}`; cls = 'err'; }
    else if (state.sync.state === 'offline' || (n && !navigator.onLine)) text = `圏外です${n ? `。未送信${n}件はつながったら送ります` : '（端末の写しを表示しています）'}`;
    else if (n) text = `未送信${n}件を送っています…`;
    el.hidden = !text;
    el.className = `sync ${cls}`;
    el.textContent = text;
}

/** 表示に要る年（カレンダーの月の年と前年＝年をまたぐ予定のため、今年と来年＝一覧） */
function neededYears() {
    const y = today.slice(0, 4);
    return new Set([String(state.cal.y), String(state.cal.y - 1), y, String(+y + 1)]);
}

/** つながったときの読み込み（タグ・表示に要る年） */
async function refresh() {
    if (!state.token) { setSync(); render(); return; }
    try {
        await Promise.all([fetchTags(), ...[...neededYears()].map(fetchYear)]);
        state.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        state.sync = syncError(e);
    }
    setSync();
    if (state.view !== 'edit') render();
    flush();
}

// ===== [YT-NEW] 新着の印 =====

function isNew(ev) {
    if (!state.me || !ev.updatedBy || ev.updatedBy === state.me) return false;
    const seen = state.seen[ev.id] || '';
    const base = seen > state.seenBase ? seen : state.seenBase;
    return (ev.updatedAt || '') > base;
}
function markSeen(id) {
    state.seen[id] = new Date().toISOString();
    st.saveSeen(state.seen);
}
function updateBadge() {
    const n = allEvents().filter(isNew).length;
    const el = $('#new-count');
    el.hidden = !n;
    el.textContent = n;
}

// ===== 画面の切り替え =====

function render() {
    const tabView = ['detail', 'edit'].includes(state.view) ? state.detailFrom : state.view;
    document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.view === tabView));
    for (const v of ['calendar', 'list', 'settings', 'detail', 'edit']) $(`#view-${v}`).hidden = v !== state.view;
    renderHead();
    ({ calendar: renderCalendar, list: renderList, settings: renderSettings, detail: renderDetail, edit: renderEdit })[state.view]();
    updateBadge();
}

function go(view) {
    state.view = view;
    render();
    window.scrollTo(0, 0);
}

function renderHead() {
    const head = $('#head');
    if (state.view === 'calendar') {
        head.innerHTML = `<button class="nav" id="h-prev">‹</button><div class="title">${state.cal.y}年${state.cal.m}月</div><button class="nav" id="h-next">›</button>
          <button class="right" id="h-today">今日</button>`;
        const shift = d => {
            let m = state.cal.m + d, y = state.cal.y;
            if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
            state.cal = { y, m, sel: null };
            render();
        };
        $('#h-prev').onclick = () => shift(-1);
        $('#h-next').onclick = () => shift(1);
        $('#h-today').onclick = () => { state.cal = { y: +today.slice(0, 4), m: +today.slice(5, 7), sel: today }; render(); };
    } else if (state.view === 'detail' || state.view === 'edit') {
        const title = state.view === 'detail' ? '予定' : (state.form?.isNew ? '予定を追加' : '予定を直す');
        head.innerHTML = `<button class="back" id="h-back">‹ 戻る</button><div class="title">${title}</div>`;
        $('#h-back').onclick = () => {
            if (state.view === 'edit' && !state.form.isNew) { state.form = null; go('detail'); }
            else { state.form = null; go(state.detailFrom); }
        };
    } else {
        head.innerHTML = `<div class="title">${state.view === 'list' ? 'これからの予定' : '設定'}</div>`;
    }
}

// [YT-SET] この端末で使う人がまだ決まっていないときの帯
function whoAskHtml() {
    if (state.me) return '';
    return `<div class="who-ask">この端末で使う人を選んでください：
      ${USERS.map(u => `<button class="chip" data-me="${u}">${esc(pname(u))}</button>`).join('')}</div>`;
}
function bindWhoAsk(root) {
    root.querySelectorAll('[data-me]').forEach(b => b.onclick = () => { state.me = b.dataset.me; st.saveMe(state.me); toast(`${pname(state.me)}として使います`); render(); });
}
function needMe() {
    if (state.me) return true;
    alert(`先に、この端末で使う人（${USERS.map(pname).join('／')}）を選んでください（設定でも選べます）`);
    return false;
}

/** 予定の行（カレンダーの下・一覧で共通） */
function itemHtml(ev) {
    const n = (ev.posts || []).length;
    const time = ev.time || (ev.end && ev.end !== ev.start ? '連日' : '終日');
    return `<div class="item" data-id="${esc(ev.id)}">
      <div class="time">${esc(time)}</div>
      <div class="body"><div class="t">${isNew(ev) ? '<span class="newmark">新着</span>' : ''}${esc(ev.title)}</div>
        <div class="meta">${whoHtml(ev)}${tagsHtml(ev)}${n ? `<span class="cnt">メモ・書き込み${n}</span>` : ''}</div></div>
    </div>`;
}
function bindItems(root, from) {
    root.querySelectorAll('.item[data-id]').forEach(el => el.onclick = () => openDetail(el.dataset.id, from));
}

// ===== [YT-CAL] カレンダー =====

function renderCalendar() {
    const { y, m, sel } = state.cal;
    const view = $('#view-calendar');
    const missing = [String(y), String(y - 1)].filter(yy => !state.years.has(yy));
    if (missing.length) {
        view.innerHTML = '<div class="empty">読み込み中…</div>';
        Promise.all(missing.map(ensureYear)).then(() => state.view === 'calendar' && render());
        return;
    }
    const events = allEvents();
    const prefix = `${y}-${pad(m)}`;
    const first = new Date(y, m - 1, 1).getDay();
    const days = new Date(y, m, 0).getDate();
    const prevDays = new Date(y, m - 1, 0).getDate();
    let cells = WD.split('').map((w, i) => `<div class="dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('');
    const total = Math.ceil((first + days) / 7) * 7;
    for (let i = 0; i < total; i++) {
        const d = i - first + 1;
        const wcls = i % 7 === 0 ? 'sun' : i % 7 === 6 ? 'sat' : '';
        if (d < 1 || d > days) {
            cells += `<div class="day out ${wcls}"><div class="num">${d < 1 ? prevDays + d : d - days}</div></div>`;
            continue;
        }
        const date = `${prefix}-${pad(d)}`;
        const list = events.filter(ev => onDate(ev, date)).sort(byStart);
        const shown = list.slice(0, 3).map(ev => `<div class="ev ${isNew(ev) ? 'new' : ''}" style="border-left-color:${whoColor(ev)}">${esc(ev.title)}</div>`).join('');
        cells += `<div class="day ${wcls} ${sel === date ? 'sel' : ''} ${date === today ? 'today' : ''}" data-date="${date}">
          <div class="num">${d}</div>${shown}${list.length > 3 ? `<div class="more">+${list.length - 3}</div>` : ''}</div>`;
    }
    const selList = sel && sel.startsWith(prefix) ? events.filter(ev => onDate(ev, sel)).sort(byStart) : null;
    view.innerHTML = `${whoAskHtml()}
      <div class="cal">${cells}</div>
      ${selList ? `<div class="day-tools"><span>${mdw(sel)}の予定</span><button class="btn-sub" id="day-add">＋この日に追加</button></div>
        <div class="list">${selList.length ? selList.map(itemHtml).join('') : '<div class="empty">予定はありません</div>'}</div>`
        : `<div class="day-tools"><span>日を押すと、その日の予定が出ます</span><button class="btn-sub" id="day-add">＋予定を追加</button></div>`}`;
    bindWhoAsk(view);
    view.querySelectorAll('.day[data-date]').forEach(el => el.onclick = () => { state.cal.sel = el.dataset.date; render(); });
    $('#day-add').onclick = () => startNew(selList ? sel : (prefix === today.slice(0, 7) ? today : `${prefix}-01`), 'calendar');
    bindItems(view, 'calendar');
}

// ===== [YT-LIST] これからの予定 =====

function renderList() {
    const view = $('#view-list');
    const missing = [...neededYears()].filter(yy => !state.years.has(yy));
    if (missing.length) {
        view.innerHTML = '<div class="empty">読み込み中…</div>';
        Promise.all(missing.map(ensureYear)).then(() => state.view === 'list' && render());
        return;
    }
    const f = state.filter;
    const list = allEvents()
        .filter(ev => (ev.end || ev.start) >= today)
        .filter(ev => !f.who.length || (ev.who || []).some(w => f.who.includes(w)))
        .filter(ev => !f.tags.length || (ev.tags || []).some(t => f.tags.includes(t)))
        .sort(byStart);
    let html = '', lastDate = '';
    for (const ev of list) {
        const d = ev.start < today ? today : ev.start;
        if (d !== lastDate) { html += `<div class="band ${d === today ? 'today' : ''}">${mdw(d)}${d === today ? ' 今日' : ''}</div>`; lastDate = d; }
        html += itemHtml(ev);
    }
    view.innerHTML = `${whoAskHtml()}
      <div class="filter">
        <div class="row"><small>参加者</small>${WHO.map(w => `<button class="chip ${f.who.includes(w) ? 'on' : ''}" data-fwho="${w}">${esc(pname(w))}</button>`).join('')}</div>
        ${state.tags.length ? `<div class="row"><small>タグ</small>${state.tags.map(t => `<button class="chip ${f.tags.includes(t.id) ? 'on' : ''}" data-ftag="${esc(t.id)}">${esc(t.name)}</button>`).join('')}</div>` : ''}
      </div>
      <div class="list">${html || '<div class="empty">これからの予定はありません</div>'}</div>
      <div class="actions"><button class="btn-sub" id="list-add">＋予定を追加</button></div>`;
    bindWhoAsk(view);
    const toggle = (arr, v) => arr.includes(v) ? arr.filter(x => x !== v) : [...arr, v];
    view.querySelectorAll('[data-fwho]').forEach(b => b.onclick = () => { f.who = toggle(f.who, b.dataset.fwho); st.saveFilter(f); render(); });
    view.querySelectorAll('[data-ftag]').forEach(b => b.onclick = () => { f.tags = toggle(f.tags, b.dataset.ftag); st.saveFilter(f); render(); });
    $('#list-add').onclick = () => startNew(today, 'list');
    bindItems(view, 'list');
}

// ===== [YT-EDIT] 予定の入力・直し・削除 =====

function startNew(date, from) {
    if (!needMe()) return;
    state.detailFrom = from;
    state.form = { isNew: true, id: newId(), start: date, end: '', time: '', endTime: '', who: [], title: '', tags: [], memo: '' };
    go('edit');
    setTimeout(() => $('#f-title')?.focus(), 50);
}

function startEdit(id) {
    const found = findEvent(id);
    if (!found || !needMe()) return;
    const ev = found.ev;
    state.form = { isNew: false, id: ev.id, year: found.year, start: ev.start, end: ev.end || '', time: ev.time || '', endTime: ev.endTime || '',
        who: [...(ev.who || [])], title: ev.title, tags: [...(ev.tags || [])] };
    go('edit');
}

function readForm() {
    const f = state.form;
    if (!f) return;
    f.title = $('#f-title').value;
    f.start = $('#f-start').value;
    f.end = $('#f-end').value;
    f.time = $('#f-time').value;
    f.endTime = $('#f-endtime').value;
    if (f.isNew) f.memo = $('#f-memo').value;
}

function renderEdit() {
    const f = state.form;
    const view = $('#view-edit');
    if (!f) { go('calendar'); return; }
    view.innerHTML = `
      <div class="form">
        <div class="row"><label>件名</label><input type="text" id="f-title" value="${esc(f.title)}"></div>
        <div class="row"><label>日付</label><input type="date" id="f-start" value="${esc(f.start)}"><span>〜</span><input type="date" id="f-end" value="${esc(f.end)}"></div>
        <div class="row"><label>時刻</label><input type="time" id="f-time" value="${esc(f.time)}"><span>〜</span><input type="time" id="f-endtime" value="${esc(f.endTime)}">
          <span class="hint">空欄なら終日</span></div>
        <div class="row"><label>参加者</label><div class="chips">${WHO.map(w => `<button type="button" class="chip ${f.who.includes(w) ? 'on' : ''}" data-who="${w}">${esc(pname(w))}</button>`).join('')}</div></div>
        <div class="row"><label>タグ</label><div class="chips">${state.tags.map(t => `<button type="button" class="chip ${f.tags.includes(t.id) ? 'on' : ''}" data-tag="${esc(t.id)}">${esc(t.name)}</button>`).join('')}
            <button type="button" class="chip plus" id="f-tagedit" aria-label="タグの追加・編集">＋</button></div></div>
        ${f.isNew ? `<div class="row memo"><label>メモ</label>
          <textarea id="f-memo" rows="7">${esc(f.memo)}</textarea></div>` : ''}
      </div>
      ${f.isNew ? '' : '<p class="hint" style="text-align:center;color:var(--muted)">メモと書き込みは、予定の画面で直せます</p>'}
      <div class="actions">
        <button class="btn-main" id="f-save">${f.isNew ? '登録' : '保存'}</button>
        ${f.isNew ? '' : '<button class="btn-danger" id="f-del">削除</button>'}
      </div>`;
    view.querySelectorAll('[data-who]').forEach(b => b.onclick = () => {
        readForm();
        f.who = f.who.includes(b.dataset.who) ? f.who.filter(w => w !== b.dataset.who) : [...f.who, b.dataset.who];
        renderEdit();
    });
    view.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => {
        readForm();
        f.tags = f.tags.includes(b.dataset.tag) ? f.tags.filter(t => t !== b.dataset.tag) : [...f.tags, b.dataset.tag];
        renderEdit();
    });
    $('#f-tagedit').onclick = () => { readForm(); openTagSheet(); };
    $('#f-save').onclick = saveForm;
    if (!f.isNew) $('#f-del').onclick = deleteEvent;
}

function saveForm() {
    readForm();
    const f = state.form;
    if (!f.title.trim()) { alert('件名を入れてください'); return; }
    if (!f.start) { alert('日付を入れてください'); return; }
    if (!f.who.length) { alert('参加者を選んでください'); return; }
    if (f.end && f.end < f.start) { alert('終わりの日が、始まりの日より前になっています'); return; }
    const end = f.end && f.end !== f.start ? f.end : '';
    const now = new Date().toISOString();
    const year = yearOf(f.start);
    const fields = { id: f.id, start: f.start, end, time: f.time, endTime: f.endTime, who: WHO.filter(w => f.who.includes(w)),
        title: f.title.trim(), tags: f.tags.filter(t => state.tags.some(x => x.id === t)), updatedAt: now, updatedBy: state.me };
    if (f.isNew) {
        const memo = f.memo.trim();
        const ev = { ...fields, posts: memo ? [{ id: newId('p'), by: state.me, at: now, text: memo }] : [], createdBy: state.me, createdAt: now };
        commit([{ op: 'upsert', year, ev }]);
        markSeen(f.id);
        state.form = null;
        state.cal = { y: +f.start.slice(0, 4), m: +f.start.slice(5, 7), sel: f.start };
        toast('登録しました');
        state.detail = ev.id;
        go('detail');
        return;
    }
    const found = findEvent(f.id);
    if (!found) { alert('この予定はほかの端末で削除されたようです'); state.form = null; go(state.detailFrom); return; }
    const ev = { ...found.ev, ...fields };
    // 開始日の年が変わったら、新しい年のファイルへ移す（スレッドごと）→古い年から消す
    const ops = found.year === year ? [{ op: 'upsert', year, ev }]
        : [{ op: 'upsert', year, ev }, { op: 'delete', year: found.year, id: f.id, movedTo: year }];
    commit(ops);
    markSeen(f.id);
    state.form = null;
    toast('保存しました');
    go('detail');
}

function deleteEvent() {
    const found = findEvent(state.form.id);
    if (!found) return;
    if (!confirm(`予定「${found.ev.title}」を、メモと書き込みごと削除します。よろしいですか？`)) return;
    commit([{ op: 'delete', year: found.year, id: found.ev.id }]);
    state.form = null;
    toast('削除しました');
    go(state.detailFrom);
}

// ===== [YT-THREAD] 予定の詳細とスレッド =====

function openDetail(id, from) {
    state.detail = id;
    state.detailFrom = from;
    state.editPost = null;
    go('detail');
}

function renderDetail() {
    const view = $('#view-detail');
    const found = findEvent(state.detail);
    if (!found) { view.innerHTML = '<div class="empty">この予定は削除されました</div>'; return; }
    const ev = found.ev;
    const keepText = $('#d-text')?.value || '', keepEdit = $('#p-edit')?.value;   // 読み直しで描き直しても、書きかけを残す
    const seenAt = state.seen[ev.id] || state.seenBase;
    const posts = ev.posts || [];
    view.innerHTML = `${whoAskHtml()}
      <div class="ev-head">
        <h2>${esc(ev.title)}</h2>
        <div class="when">${esc(whenText(ev))}</div>
        <div class="meta">${whoHtml(ev)}${tagsHtml(ev)}</div>
        <div class="tools"><button class="btn-sub" id="d-edit">予定を直す</button></div>
      </div>
      <div class="thread">${posts.length ? posts.map((p, i) => postHtml(p, i === 0, seenAt)).join('') : '<div class="empty">メモはまだありません</div>'}</div>
      <div class="composer">
        <textarea id="d-text" rows="4" placeholder="${posts.length ? '返信を書く' : 'メモを書く'}"></textarea>
        <div class="line"><small style="color:var(--muted)">${state.me ? `${esc(pname(state.me))}として書き込みます` : ''}</small><button class="btn-main" id="d-send">送る</button></div>
      </div>`;
    bindWhoAsk(view);
    $('#d-text').value = keepText;
    if (keepEdit !== undefined && $('#p-edit')) $('#p-edit').value = keepEdit;
    $('#d-edit').onclick = () => startEdit(ev.id);
    $('#d-send').onclick = () => sendPost(found);
    view.querySelectorAll('[data-pedit]').forEach(b => b.onclick = () => { state.editPost = b.dataset.pedit; renderDetail(); $('#p-edit')?.focus(); });
    view.querySelectorAll('[data-pdel]').forEach(b => b.onclick = () => deletePost(found, b.dataset.pdel));
    const save = $('#p-save'), cancel = $('#p-cancel');
    if (save) save.onclick = () => savePostEdit(found);
    if (cancel) cancel.onclick = () => { state.editPost = null; renderDetail(); };
    markSeen(ev.id);
    updateBadge();
}

function postHtml(p, isMemo, seenAt) {
    const mine = p.by === state.me;
    const fresh = !mine && state.me && (p.editedAt || p.at) > seenAt;
    if (state.editPost === p.id) {
        return `<div class="post mine ${isMemo ? 'memo' : ''}"><div class="by"><b>${esc(pname(p.by))}</b>${isMemo ? 'メモ' : ''}</div>
          <textarea id="p-edit" rows="5" style="width:100%;font-size:16px;border:1px solid var(--border);border-radius:6px;padding:8px;margin-top:4px">${esc(p.text)}</textarea>
          <div class="ops"><button class="btn-link" id="p-cancel">やめる</button><button class="btn-sub" id="p-save">保存</button></div></div>`;
    }
    return `<div class="post ${mine ? 'mine' : ''} ${isMemo ? 'memo' : ''} ${fresh ? 'new' : ''}">
      <div class="by"><b>${esc(pname(p.by))}</b>${isMemo ? '<span>メモ</span>' : ''}<span>${atText(p.at)}${p.editedAt ? '（直した）' : ''}</span>${fresh ? '<span class="newmark">新着</span>' : ''}</div>
      <div class="text">${esc(p.text)}</div>
      ${mine ? `<div class="ops"><button class="btn-link" data-pedit="${esc(p.id)}">直す</button><button class="btn-link" data-pdel="${esc(p.id)}">消す</button></div>` : ''}
    </div>`;
}

function sendPost(found) {
    if (!needMe()) return;
    const text = $('#d-text').value.trim();
    if (!text) return;
    const at = new Date().toISOString();
    $('#d-text').value = '';
    commit([{ op: 'addPost', year: found.year, id: found.ev.id, post: { id: newId('p'), by: state.me, at, text }, at, by: state.me }]);
    markSeen(found.ev.id);
    renderDetail();
    window.scrollTo(0, document.body.scrollHeight);
}

function savePostEdit(found) {
    const text = $('#p-edit').value.trim();
    if (!text) { alert('空にするときは「消す」を使ってください'); return; }
    const at = new Date().toISOString();
    commit([{ op: 'editPost', year: found.year, id: found.ev.id, postId: state.editPost, text, at, by: state.me }]);
    markSeen(found.ev.id);
    state.editPost = null;
    renderDetail();
}

function deletePost(found, postId) {
    if (!confirm('この書き込みを消します。よろしいですか？')) return;
    const at = new Date().toISOString();
    commit([{ op: 'delPost', year: found.year, id: found.ev.id, postId, at, by: state.me }]);
    renderDetail();
}

// ===== [YT-SET] 設定（使う人・タグ・トークン） =====

function renderSettings() {
    $('#view-settings').innerHTML = `
      <div class="panel"><h2>この端末で使う人</h2>
        <p>書き込みに付く名前です。新着の印は、相手が書いたものに付きます。</p>
        <div class="line">${USERS.map(w => `<button class="chip ${state.me === w ? 'on' : ''}" data-setme="${w}">${esc(pname(w))}</button>`).join('')}</div>
      </div>
      <div class="panel"><h2>参加者</h2>
        <p>予定の参加者です。名前を変えると、これまでの予定と書き込みの表示も変わります。</p>
        <div class="taglist">${PEOPLE.map(p => `<div class="c"><span class="who p-${p.id}">&nbsp;</span><span class="n">${esc(pname(p.id))}</span>
          <button data-pren="${p.id}">名前</button></div>`).join('')}</div>
      </div>
      <div class="panel"><h2>タグ</h2>
        <p>予定に複数付けられます。名前を変えると、付けてある予定の表示も変わります。削除すると、予定からも外れて見えなくなります。</p>
        ${tagEditorHtml()}
      </div>
      <div class="panel"><h2>トークン</h2>
        <p>family_data を読み書きできるGitHubのトークンを入れます。index_famで保存したものがあれば、自動で使います。</p>
        <div class="line"><input type="password" id="s-token" placeholder="GitHub Personal Access Token" value="${esc(state.token)}">
          <button class="btn-sub" id="s-token-save">登録</button></div>
      </div>
      <div class="panel"><h2>その他</h2>
        <div class="line"><button class="btn-sub" id="s-reload">読み込み直す</button>
          <button class="btn-sub" id="s-cache">キャッシュ更新</button><span class="version">v${esc(VERSION)}</span></div>
        <p>未送信：${st.loadPending().length}件</p>
      </div>`;
    document.querySelectorAll('[data-setme]').forEach(b => b.onclick = () => { state.me = b.dataset.setme; st.saveMe(state.me); toast(`${pname(state.me)}として使います`); render(); });
    document.querySelectorAll('[data-pren]').forEach(b => b.onclick = () => renamePerson(b.dataset.pren));
    bindTagEditor($('#view-settings'));
    $('#s-token-save').onclick = () => {
        state.token = $('#s-token').value.trim();
        st.saveToken(state.token);
        toast('トークンを登録しました');
        state.years.clear();
        refresh();
    };
    $('#s-reload').onclick = () => { state.years.clear(); refresh(); toast('読み込み直しています'); };
    $('#s-cache').onclick = resetCache;
}

/** タグの一覧と追加の欄（設定と、予定の入力画面の小さい画面で共用） */
function tagEditorHtml() {
    return `<div class="taglist">${state.tags.length ? state.tags.map((t, i) => `<div class="c"><span class="n">${esc(t.name)}</span>
          <button data-tact="up" data-i="${i}" ${i === 0 ? 'disabled' : ''}>↑</button><button data-tact="down" data-i="${i}" ${i === state.tags.length - 1 ? 'disabled' : ''}>↓</button>
          <button data-tact="rename" data-i="${i}">名前</button><button data-tact="del" data-i="${i}">削除</button></div>`).join('')
            : '<div class="c"><span class="n" style="color:var(--muted)">まだありません</span></div>'}</div>
        <div class="line"><input type="text" class="tag-new" placeholder="新しいタグ"><button class="btn-sub tag-add">追加</button></div>`;
}

function bindTagEditor(root) {
    root.querySelectorAll('[data-tact]').forEach(b => b.onclick = () => tagAction(b.dataset.tact, +b.dataset.i));
    const input = root.querySelector('.tag-new');
    const add = () => tagAction('add', 0, input.value);
    root.querySelector('.tag-add').onclick = add;
    input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); add(); } };
}

/** 予定の入力画面の「＋」で浮かぶ小さい画面。追加したタグは、入力中の予定に付ける */
function openTagSheet() {
    let sheet = $('#tag-sheet');
    if (!sheet) {
        sheet = document.createElement('div');
        sheet.id = 'tag-sheet';
        sheet.className = 'sheet-bg';
        sheet.onclick = e => { if (e.target === sheet) closeTagSheet(); };
        document.body.appendChild(sheet);
    }
    renderTagSheet();
}

function renderTagSheet() {
    const sheet = $('#tag-sheet');
    if (!sheet) return;
    sheet.innerHTML = `<div class="sheet"><div class="sheet-head"><b>タグ</b><button class="btn-sub" id="ts-close">閉じる</button></div>${tagEditorHtml()}</div>`;
    bindTagEditor(sheet);
    $('#ts-close').onclick = closeTagSheet;
}

function closeTagSheet() {
    $('#tag-sheet')?.remove();
    if (state.view === 'edit') renderEdit();
}

/** タグの変更：読み直したtags.jsonに当てて保存（ぶつかったらやり直す）。つながっているときだけ */
async function tagAction(act, i, newName = '') {
    if (!state.token || !navigator.onLine) { alert('タグの変更は、トークンを登録してつながっているときにできます'); return; }
    let change, added = '';
    if (act === 'add') {
        const name = newName.trim();
        if (!name) return;
        if (state.tags.some(t => t.name === name)) { alert('同じ名前のタグがあります'); return; }
        const id = newId('t');
        change = tags => [...tags, { id, name }];
        added = id;
    } else {
        const target = state.tags[i];
        if (act === 'up' || act === 'down') {
            change = tags => {
                const list = [...tags];
                const k = list.findIndex(t => t.id === target.id);
                const j = act === 'up' ? k - 1 : k + 1;
                if (k < 0 || j < 0 || j >= list.length) return list;
                [list[k], list[j]] = [list[j], list[k]];
                return list;
            };
        } else if (act === 'rename') {
            const name = (prompt(`「${target.name}」の新しい名前`, target.name) || '').trim();
            if (!name || name === target.name) return;
            if (state.tags.some(t => t.name === name)) { alert('同じ名前のタグがあります'); return; }
            change = tags => tags.map(t => t.id === target.id ? { ...t, name } : t);
        } else if (act === 'del') {
            if (!confirm(`タグ「${target.name}」を削除します。付けてある予定からも外れて見えなくなります。よろしいですか？`)) return;
            change = tags => tags.filter(t => t.id !== target.id);
        }
    }
    if (!await saveList('tags', change, 'タグ')) return;
    if (added && $('#tag-sheet') && state.form && state.view === 'edit') state.form.tags.push(added);
    if ($('#tag-sheet')) renderTagSheet();
    else render();
}

/** 参加者の表示名を直す（idは変えない） */
async function renamePerson(id) {
    if (!state.token || !navigator.onLine) { alert('名前の変更は、トークンを登録してつながっているときにできます'); return; }
    const cur = pname(id);
    const name = (prompt(`「${cur}」の新しい名前`, cur) || '').trim();
    if (!name || name === cur) return;
    if (PEOPLE.some(p => p.id !== id && pname(p.id) === name)) { alert('同じ名前の参加者がいます'); return; }
    const change = list => [...list.filter(p => p.id !== id), { id, name }].sort((a, b) => WHO.indexOf(a.id) - WHO.indexOf(b.id));
    if (await saveList('people', change, '名前')) render();
}

/** tags.json・people.json の保存：読み直したファイルに当てて保存（ぶつかったらやり直す） */
async function saveList(k, change, label) {
    try {
        for (let attempt = 0; attempt < 4; attempt++) {
            const r = await gh.fetchFile(state.token, OWNER, REPO, `${DIR}/${k}.json`);
            const list = change(r ? JSON.parse(r.content) : []);
            const content = JSON.stringify(list, null, 1) + '\n';
            try {
                const sha = await gh.saveFile(state.token, OWNER, REPO, `${DIR}/${k}.json`, content, r?.sha, `yotei: ${label}を更新`);
                state[k] = list;
                st.saveCache(k, content, sha);
                toast(`${label}を保存しました`);
                return true;
            } catch (e) {
                if (e.status !== 409 && e.status !== 422) throw e;
            }
        }
        throw new Error('ほかの端末との保存がぶつかり続けました');
    } catch (e) {
        console.warn(e);
        alert(`保存できませんでした：${e.message}`);
        return false;
    }
}

async function resetCache() {
    if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（予定と未送信の入力は消えません）')) return;
    try {
        if ('caches' in window) await caches.delete('yotei-shell');   // 自分のアプリ本体のキャッシュだけ消す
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
    if (state.view === 'edit' && state.form && !confirm('入力中の予定を保存せずに移ります。よろしいですか？')) return;
    state.form = null;
    state.detailFrom = b.dataset.view;
    go(b.dataset.view);
});
window.addEventListener('online', () => { state.sync = { state: 'idle', msg: '' }; flush(); });
window.addEventListener('offline', setSync);
// 相手の書き込みを拾うため、アプリに戻ってきたら読み直す（入力中は画面を描き直さない）
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });

loadTagsFromCache();
for (const y of neededYears()) loadYearFromCache(y);
render();
setSync();
refresh();
registerShellWorker();
