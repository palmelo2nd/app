// 目標（mokuhyo）本体。家族が人ごとに年・月の目標を書いて共有し、区切りに◯△✖で振り返って、次の期間の目標につなげる。2027-01-02、brain #-715
// 計画書：app_data/docs/family/270102_目標.md ／ 入口はfamilyの左のメニュー「目標」
// キャッシュバスティング：index.html と全import文の「?v=N」は同じ値に揃えて更新する。現在のバージョン: 1
// 機能の記号：[MH-DATA] データの形 ／ [MH-SYNC] 保存と同期 ／ [MH-VIEW] 月・年の画面（人ごとの目標） ／ [MH-REVIEW] 振り返り（◯△✖・メモ）と引き継ぎ ／
//            [MH-LIST] 一覧（過去の目標と評価） ／ [MH-EDIT] 直す・消す ／ [MH-PEOPLE] 人の名前 ／ [MH-SET] 設定
import * as gh from './modules/github.js?v=1';
import * as st from './modules/storage.js?v=1';
import { GRADES, GRADE_NAMES, DEFAULT_PEOPLE, isYear, yearOf, monthPeriod, periodLabel, shortLabel, shiftPeriod, currentPeriod, reviewTime,
    parseGoals, toGoalsJSON, parsePeople, toPeopleJSON, newId, applyGoalOp, applyPeopleOp, tally } from './modules/model.js?v=1';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=1';

const OWNER = 'palmelo2nd';
const REPO = 'family_data';     // family_data に固定（app_data_repo には従わない）
const pathOf = name => `mokuhyo/${name}.json`;   // name：'2027' などの年か 'people'

const savedView = st.loadView();
const state = {
    token: st.loadToken(),
    files: {},              // name → { data, sha }（data：年のファイルは目標の配列、people は人の配列か null）。未送信を当てた後のもの
    loaded: new Set(),      // GitHubから読んだファイル
    mode: savedView?.mode || 'month',    // 'month' | 'year' | 'list'
    period: savedView?.period || currentPeriod('month'),
    drafts: {},             // 人のid → 追加の欄に打ちかけの文字（描き直しで消さない）
    sheet: null,            // [MH-EDIT] 開いている目標のid
    sync: { state: 'idle', msg: '' },
    flushing: false,
};
fixPeriod();

// ===== 共通の小物 =====
const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isOffline = e => e instanceof TypeError;
const now = () => new Date().toISOString();

function toast(msg) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1600);
}

/** 画面の種類に合わせて期間の形をそろえる（月の画面は'2027-01'、年・一覧は'2027'） */
function fixPeriod() {
    const p = String(state.period || '');
    if (state.mode === 'month') state.period = isYear(p) ? (p === currentPeriod('year') ? currentPeriod('month') : `${p}-01`) : (p || currentPeriod('month'));
    else state.period = p ? yearOf(p) : currentPeriod('year');
}

const people = () => state.files.people?.data || DEFAULT_PEOPLE;
const pname = id => people().find(p => p.id === id)?.name || id;
const goalsIn = name => (state.files[name]?.data || []);
const goalsOf = (period, who) => goalsIn(yearOf(period)).filter(g => g.period === period && g.who === who);
const findGoal = id => { for (const [k, f] of Object.entries(state.files)) if (k !== 'people') { const g = (f.data || []).find(x => x.id === id); if (g) return g; } return null; };
const applyTo = (name, data, op) => name === 'people' ? applyPeopleOp(data, op) : applyGoalOp(data || [], op);
const parseFile = (name, text) => name === 'people' ? parsePeople(text) : parseGoals(text);
const toFile = (name, data) => name === 'people' ? toPeopleJSON(data || DEFAULT_PEOPLE) : toGoalsJSON(data || []);

// ===== [MH-SYNC] 保存と同期（買い物リストの作りを、年ごとのファイルと人のファイルに分けたもの） =====

function setFile(name, data, sha) {
    state.files[name] = { data, sha: sha || '' };
    st.saveCache(name, toFile(name, data), sha);
}

function pendingFor(name, data) {
    for (const p of st.loadPending().filter(p => p.file === name)) data = applyTo(name, data, p);
    return data;
}

function loadFromCache(name) {
    if (state.files[name]) return;
    const c = st.loadCache(name);
    state.files[name] = { data: pendingFor(name, c ? parseFile(name, c.content) : (name === 'people' ? null : [])), sha: c?.sha || '' };
}

/** 操作を端末に当てて、未送信に積み、送る */
function commit(name, op) {
    loadFromCache(name);
    op.file = name;
    op.opId = newId('o');
    op.at = op.at || now();
    const f = state.files[name];
    setFile(name, applyTo(name, f.data, op), f.sha);
    st.savePending([...st.loadPending(), op]);
    requestPersistentStorage();
    render();
    setSync();
    flush();
}

function opLabel(op) {
    const t = op.goal?.text || findGoal(op.id)?.text || op.person?.name || op.name || op.id || '';
    return { add: `追加 ${t}`, edit: `直す ${t}`, grade: `振り返り ${GRADES[op.grade] || '取り消し'} ${t}`, delete: `削除 ${t}`, move: `並び替え ${t}`,
        addPerson: `人を足す ${t}`, renamePerson: `名前を直す ${t}` }[op.op] || op.op;
}

/** 1件の操作を送る：ファイルを読み直し→idで反映→保存。ぶつかったら読み直してやり直す */
async function sendOp(op) {
    const name = op.file;
    for (let attempt = 0; attempt < 4; attempt++) {
        const r = await gh.fetchFile(state.token, OWNER, REPO, pathOf(name));
        const data = applyTo(name, r ? parseFile(name, r.content) : (name === 'people' ? null : []), op);
        try {
            const sha = await gh.saveFile(state.token, OWNER, REPO, pathOf(name), toFile(name, data), r?.sha, `mokuhyo: ${opLabel(op)}`);
            let shown = data;
            for (const p of st.loadPending().filter(p => p.file === name && p.opId !== op.opId)) shown = applyTo(name, shown, p);
            setFile(name, shown, sha);
            state.loaded.add(name);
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
        if (sent) render();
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

/** 今の画面に要るファイル（人・表示する年と、引き継ぎ元の前の期間の年） */
function neededFiles() {
    const p = state.period;
    const years = state.mode === 'list' ? [p] : [yearOf(p), yearOf(shiftPeriod(p, -1))];
    return ['people', ...new Set(years)];
}

/** GitHubから読み直す（force：読んだことのあるファイルも読み直す） */
async function refresh(force = false) {
    const names = neededFiles();
    names.forEach(loadFromCache);
    render();
    if (!state.token) { setSync(); return; }
    try {
        await Promise.all(names.filter(n => force || !state.loaded.has(n)).map(async name => {
            const r = await gh.fetchFile(state.token, OWNER, REPO, pathOf(name));
            setFile(name, pendingFor(name, r ? parseFile(name, r.content) : (name === 'people' ? null : [])), r?.sha);
            state.loaded.add(name);
        }));
        state.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        state.sync = syncError(e);
    }
    setSync();
    render();
    flush();
}

// ===== 画面 =====

function go(mode, period) {
    state.mode = mode;
    state.period = period;
    fixPeriod();
    state.drafts = {};
    st.saveView({ mode: state.mode, period: state.period });
    refresh();
    window.scrollTo({ top: 0 });
}

function renderNav() {
    const mode = state.mode;
    const p = state.period;
    const cur = mode === 'month' ? currentPeriod('month') : currentPeriod('year');
    $('#nav').innerHTML = `<div class="seg">
          ${[['month', '月'], ['year', '年'], ['list', '一覧']].map(([m, t]) => `<button type="button" data-mode="${m}" class="${mode === m ? 'on' : ''}">${t}</button>`).join('')}
        </div>
        <div class="per">
          <button type="button" data-shift="-1" aria-label="前へ">‹</button>
          <span class="label">${esc(mode === 'list' ? `${p}年の一覧` : periodLabel(p))}</span>
          <button type="button" data-shift="1" aria-label="次へ">›</button>
          ${p !== cur ? `<button type="button" class="today" data-today>今</button>` : ''}
        </div>`;
}

function render() {
    // 描き直しても、打ちかけの振り返りのメモと入力の場所は消さない
    const typed = [...document.querySelectorAll('input[data-review]')].map(i => [i.dataset.review, i.value]).filter(([id, v]) => v !== (findGoal(id)?.review || ''));
    const a = document.activeElement;
    const focus = a?.dataset && (a.dataset.review || a.dataset.draft) ? { sel: a.dataset.review ? `input[data-review="${CSS.escape(a.dataset.review)}"]` : `input[data-draft="${CSS.escape(a.dataset.draft)}"]`, pos: a.selectionStart } : null;
    renderNav();
    if (state.mode === 'list') renderList(); else renderPeriod();
    for (const [id, v] of typed) { const i = $(`input[data-review="${CSS.escape(id)}"]`); if (i) i.value = v; }
    if (focus) { const i = $(focus.sel); if (i) { i.focus(); try { i.setSelectionRange(focus.pos, focus.pos); } catch (_) { /* 何もしない */ } } }
    renderPeople();
    if (state.sheet) { if (findGoal(state.sheet)) renderSheet(); else closeSheet(); }   // 相手が消した目標の画面だけ閉じる
}

// ===== [MH-VIEW] 月・年の画面（人ごとの目標） と [MH-REVIEW] 振り返り =====

const unit = p => isYear(p) ? '年' : '月';
const prevWord = p => isYear(p) ? '去年' : '先月';

function carryList(p, who) {
    const prev = shiftPeriod(p, -1);
    const here = goalsOf(p, who);
    return goalsOf(prev, who).filter(g => g.grade !== 'o' && !here.some(h => h.from === g.id));
}

function goalHtml(g, reviewing, i, n) {
    const grade = GRADES[g.grade] ? g.grade : '';
    const grades = reviewing ? `<div class="grades">${Object.entries(GRADES).map(([k, v]) =>
        `<button type="button" class="gr gr-${k}${grade === k ? ' on' : ''}" data-grade="${k}" title="${GRADE_NAMES[k]}" aria-label="${GRADE_NAMES[k]}">${v}</button>`).join('')}</div>` : (grade ? `<span class="mark gr-${grade}">${GRADES[grade]}</span>` : '');
    const review = reviewing
        ? `<input class="rev-in" type="text" data-review="${esc(g.id)}" value="${esc(g.review || '')}" placeholder="振り返りのひとこと（なくてもよい）" enterkeyhint="done">`
        : (g.review ? `<span class="rev">振り返り：${esc(g.review)}</span>` : '');
    return `<li class="goal${grade ? ` g-${grade}` : ''}" data-id="${esc(g.id)}">
        <div class="gmain"><div class="gtext"><span class="t">${esc(g.text)}</span>${g.note ? `<span class="note">${esc(g.note)}</span>` : ''}${g.from ? '<span class="tag">引き継ぎ</span>' : ''}</div>
          ${grades}<button type="button" class="menu" data-act="menu" aria-label="直す">…</button></div>
        ${review}</li>`;
}

function tallyHtml(goals) {
    if (!goals.length) return '';
    const t = tally(goals);
    return `<span class="tally">${Object.entries(GRADES).map(([k, v]) => `<b class="gr-${k}">${v}${t[k]}</b>`).join('')}${t.none ? `<b>まだ${t.none}</b>` : ''}</span>`;
}

function renderPeriod() {
    const p = state.period;
    const time = reviewTime(p);
    const reviewing = time === 'end' || time === 'past';
    const all = people().flatMap(x => goalsOf(p, x.id));
    const left = all.filter(g => !GRADES[g.grade]).length;
    const prev = shiftPeriod(p, -1);
    const prevLeft = people().flatMap(x => goalsOf(prev, x.id)).filter(g => !GRADES[g.grade]).length;
    const next = shiftPeriod(p, 1);

    let banner = '';
    if (reviewing && all.length && left) banner = `<div class="banner">${shortLabel(p)}の振り返り：目標ごとに◯△✖を付けてください（まだ${left}件）</div>`;
    else if (reviewing && all.length) banner = `<div class="banner ok">${shortLabel(p)}の振り返りが済みました<button type="button" class="btn-sub" data-go="${next}">${shortLabel(next)}の目標へ ›</button></div>`;
    else if (time === 'now' && prevLeft && state.loaded.has(yearOf(prev))) banner = `<div class="banner">${prevWord(p)}（${shortLabel(prev)}）の振り返りがまだです（${prevLeft}件）<button type="button" class="btn-sub" data-go="${prev}">${shortLabel(prev)}を開く</button></div>`;
    $('#banner').innerHTML = banner;

    $('#main').innerHTML = people().map(person => {
        const goals = goalsOf(p, person.id);
        const carry = carryList(p, person.id);
        const draft = state.drafts[person.id] || '';
        return `<section class="card" data-who="${esc(person.id)}">
          <h2><span class="name">${esc(person.name)}</span>${tallyHtml(goals)}</h2>
          <ul class="goals">${goals.length ? goals.map((g, i) => goalHtml(g, reviewing, i, goals.length)).join('') : `<li class="empty">${shortLabel(p)}の目標はまだありません</li>`}</ul>
          ${carry.length ? `<div class="carry"><small>${shortLabel(prev)}から引き継ぐ</small>${carry.map(g =>
              `<button type="button" class="chip" data-carry="${esc(g.id)}">＋ ${esc(g.text)}${GRADES[g.grade] ? `<i class="gr-${g.grade}">${GRADES[g.grade]}</i>` : ''}</button>`).join('')}</div>` : ''}
          <form class="add" data-who="${esc(person.id)}" autocomplete="off">
            <input type="text" data-draft="${esc(person.id)}" value="${esc(draft)}" placeholder="${esc(`${person.name}の${unit(p)}の目標を入力`)}" enterkeyhint="done">
            <button type="submit" class="btn-main">追加</button>
          </form>
        </section>`;
    }).join('') + (reviewing && all.length && !left ? '' : reviewing && all.length ? `<div class="next"><button type="button" class="btn-sub" data-go="${next}">${shortLabel(next)}の目標を書く ›</button></div>` : '');
}

function addGoal(form) {
    const who = form.dataset.who;
    const input = form.querySelector('input');
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    state.drafts[who] = '';
    commit(yearOf(state.period), { op: 'add', goal: { id: newId('g'), who, period: state.period, text, note: '', grade: '', review: '', from: '', at: now() } });
    $(`input[data-draft="${CSS.escape(who)}"]`)?.focus();
}

function carryGoal(id, who) {
    const g = findGoal(id);
    if (!g) return;
    commit(yearOf(state.period), { op: 'add', goal: { id: newId('g'), who, period: state.period, text: g.text, note: g.note || '', grade: '', review: '', from: g.id, at: now() } });
}

function setGrade(id, grade) {
    const g = findGoal(id);
    if (!g) return;
    if (document.activeElement?.dataset?.review) document.activeElement.blur();   // 打っていたメモは、ここで先に保存する（下の押し下げの決まり）
    const review = $(`input[data-review="${CSS.escape(id)}"]`)?.value.trim();
    commit(yearOf(g.period), { op: 'grade', id, grade: g.grade === grade ? '' : grade, ...(review !== undefined && review !== (g.review || '') ? { review } : {}) });
}

function saveReview(input) {
    const g = findGoal(input.dataset.review);
    const review = input.value.trim();
    if (!g || review === (g.review || '')) return;
    commit(yearOf(g.period), { op: 'grade', id: g.id, review });   // 印は送らない（ほかの端末が付けた印を消さないため）
    toast('振り返りを保存しました');
}

// ===== [MH-LIST] 一覧（その年の年・月の目標と評価） =====

function renderList() {
    const y = state.period;
    $('#banner').innerHTML = '';
    const periods = [y, ...Array.from({ length: 12 }, (_, i) => monthPeriod(y, i + 1))];
    $('#main').innerHTML = people().map(person => {
        const blocks = periods.map(p => {
            const goals = goalsOf(p, person.id);
            if (!goals.length) return '';
            return `<div class="lblock"><h3><button type="button" class="plink" data-open="${p}">${esc(shortLabel(p) === `${y}年` ? '年の目標' : shortLabel(p))}</button>${tallyHtml(goals)}</h3>
              <ul class="lgoals">${goals.map(g => `<li><span class="mark gr-${GRADES[g.grade] ? g.grade : 'none'}">${GRADES[g.grade] || '・'}</span><span class="t">${esc(g.text)}${g.review ? `<span class="rev">${esc(g.review)}</span>` : ''}</span></li>`).join('')}</ul></div>`;
        }).join('');
        const all = periods.flatMap(p => goalsOf(p, person.id));
        return `<section class="card"><h2><span class="name">${esc(person.name)}</span>${tallyHtml(all)}</h2>${blocks || `<p class="empty">${y}年の目標はありません</p>`}</section>`;
    }).join('');
}

// ===== [MH-EDIT] 直す・消す（下から出る小さい画面） =====

function openSheet(id) { state.sheet = id; renderSheet(); $('#sheet-text')?.focus(); }
function closeSheet() { state.sheet = null; $('#sheet').hidden = true; $('#sheet-back').hidden = true; }

function renderSheet() {
    const g = findGoal(state.sheet);
    if (!g) { closeSheet(); return; }
    const sheet = $('#sheet');
    // 入力中に相手の更新で描き直されても、打っている文字は消さない
    const mine = sheet.dataset.for === g.id && !sheet.hidden;
    const val = (sel, v) => mine && $(sel, sheet) ? $(sel, sheet).value : v;
    const grade = mine ? (sheet.dataset.grade ?? g.grade ?? '') : (g.grade || '');
    sheet.dataset.for = g.id;
    sheet.dataset.grade = grade;
    sheet.innerHTML = `<h3>${esc(pname(g.who))}・${esc(periodLabel(g.period))}の目標</h3>
        <form id="sheet-form" class="fields">
          <label>目標<input id="sheet-text" type="text" value="${esc(val('#sheet-text', g.text))}" enterkeyhint="done"></label>
          <label>ひとこと（なぜ・どうやって）<input id="sheet-note" type="text" value="${esc(val('#sheet-note', g.note || ''))}" enterkeyhint="done"></label>
          <div class="lab">振り返り<div class="grades">${Object.entries(GRADES).map(([k, v]) =>
              `<button type="button" class="gr gr-${k}${grade === k ? ' on' : ''}" data-sgrade="${k}" title="${GRADE_NAMES[k]}">${v}</button>`).join('')}</div></div>
          <label>振り返りのメモ<input id="sheet-review" type="text" value="${esc(val('#sheet-review', g.review || ''))}" enterkeyhint="done"></label>
        </form>
        <div class="btns">
          <button type="button" class="btn-main" data-sheet="save">保存</button>
          <button type="button" class="btn-sub" data-sheet="up" aria-label="上へ">↑</button>
          <button type="button" class="btn-sub" data-sheet="down" aria-label="下へ">↓</button>
          <span class="spacer"></span>
          <button type="button" class="btn-sub btn-danger" data-sheet="delete">削除</button>
          <button type="button" class="btn-sub" data-sheet="close">閉じる</button>
        </div>`;
    sheet.hidden = false;
    $('#sheet-back').hidden = false;
}

function sheetAction(act) {
    const g = findGoal(state.sheet);
    if (!g) { closeSheet(); return; }
    const name = yearOf(g.period);
    if (act === 'save') {
        const text = $('#sheet-text').value.trim();
        if (!text) { toast('目標を入れてください'); return; }
        const note = $('#sheet-note').value.trim();
        const review = $('#sheet-review').value.trim();
        const grade = $('#sheet').dataset.grade || '';
        closeSheet();
        if (text !== g.text || note !== (g.note || '')) commit(name, { op: 'edit', id: g.id, text, note });
        if (grade !== (g.grade || '') || review !== (g.review || '')) commit(name, { op: 'grade', id: g.id, ...(grade !== (g.grade || '') ? { grade } : {}), ...(review !== (g.review || '') ? { review } : {}) });   // 変えた欄だけ送る
    } else if (act === 'up' || act === 'down') {
        commit(name, { op: 'move', id: g.id, dir: act === 'up' ? -1 : 1 });
    } else if (act === 'delete') {
        if (!confirm(`「${g.text}」を削除します。よろしいですか？`)) return;
        closeSheet();
        commit(name, { op: 'delete', id: g.id });
    } else closeSheet();
}

// ===== [MH-PEOPLE] 人の名前（画面のいちばん下。familyの中でも開けるよう、設定とは分ける） =====

function renderPeople() {
    const el = $('#people');
    const open = el.querySelector('details')?.open;
    if (open && el.contains(document.activeElement)) return;   // 入力中は描き直さない
    el.innerHTML = `<details${open ? ' open' : ''}><summary>人の名前を直す・足す</summary>
        ${people().map(p => `<div class="prow"><input type="text" data-pid="${esc(p.id)}" value="${esc(p.name)}" aria-label="名前"><button type="button" class="btn-sub" data-rename="${esc(p.id)}">保存</button></div>`).join('')}
        <div class="prow"><input type="text" id="new-person" placeholder="足す人の名前"><button type="button" class="btn-sub" id="add-person">追加</button></div>
        <p class="note">名前はfamily_dataに入ります。人を消すことはできません（名前を直して使い回せます）。</p>
      </details>`;
}

// ===== [MH-SET] 設定（トークン・キャッシュ更新） =====

function renderSettings() {
    const el = $('#settings');
    el.innerHTML = `<label for="token">GitHubのトークン（family_data用）</label>
        <div class="row"><input id="token" type="password" placeholder="${state.token ? '登録済み（入れ直すときだけ）' : 'github_pat_…'}"><button type="button" class="btn-sub" id="token-save">登録</button></div>
        <p class="note">ふだんは家族用の入口（index_fam・family）で登録したトークンを使います。</p>
        <button type="button" class="btn-sub" id="reset-cache">キャッシュ更新</button>`;
}

async function resetCache() {
    if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？（目標と未送信の入力は消えません）')) return;
    try {
        if ('caches' in window) await caches.delete('mokuhyo-shell');   // 自分のアプリ本体のキャッシュだけ消す
        if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            const scope = new URL('./', location.href).href;
            await Promise.all(regs.filter(r => r.scope.startsWith(scope)).map(r => r.unregister()));
        }
    } catch (e) { console.error(e); }
    location.href = `${location.pathname}?nocache=${Date.now()}`;
}

// ===== 起動 =====

document.addEventListener('submit', e => {
    const f = e.target;
    if (f.matches('form.add')) { e.preventDefault(); addGoal(f); }
    else if (f.id === 'sheet-form') { e.preventDefault(); sheetAction('save'); }
});
// ◯△✖を押したとき、メモの欄から先に外れると描き直しで押したボタンが消え、印が付かない。押し下げでは欄から外さず、押したあとに外す
['mousedown', 'pointerdown'].forEach(t => document.addEventListener(t, e => { if (e.target.closest?.('[data-grade]')) e.preventDefault(); }));
document.addEventListener('input', e => { if (e.target.dataset.draft) state.drafts[e.target.dataset.draft] = e.target.value; });
document.addEventListener('change', e => { if (e.target.dataset.review) saveReview(e.target); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.review) { e.preventDefault(); e.target.blur(); } });
document.addEventListener('click', e => {
    const t = e.target;
    const btn = t.closest('button');
    if (!btn) return;
    if (btn.dataset.mode) go(btn.dataset.mode, state.period);
    else if (btn.dataset.shift) go(state.mode, shiftPeriod(state.period, Number(btn.dataset.shift)));
    else if (btn.hasAttribute('data-today')) go(state.mode, state.mode === 'month' ? currentPeriod('month') : currentPeriod('year'));
    else if (btn.dataset.go) go(isYear(btn.dataset.go) ? 'year' : 'month', btn.dataset.go);
    else if (btn.dataset.open) go(isYear(btn.dataset.open) ? 'year' : 'month', btn.dataset.open);
    else if (btn.dataset.carry) carryGoal(btn.dataset.carry, btn.closest('.card').dataset.who);
    else if (btn.dataset.grade) setGrade(btn.closest('.goal').dataset.id, btn.dataset.grade);
    else if (btn.dataset.act === 'menu') openSheet(btn.closest('.goal').dataset.id);
    else if (btn.dataset.sgrade) {
        const sheet = $('#sheet');
        sheet.dataset.grade = sheet.dataset.grade === btn.dataset.sgrade ? '' : btn.dataset.sgrade;
        sheet.querySelectorAll('[data-sgrade]').forEach(b => b.classList.toggle('on', b.dataset.sgrade === sheet.dataset.grade));
    }
    else if (btn.dataset.sheet) sheetAction(btn.dataset.sheet);
    else if (btn.dataset.rename) {
        const name = $(`input[data-pid="${CSS.escape(btn.dataset.rename)}"]`).value.trim();
        if (!name) { toast('名前を入れてください'); return; }
        if (name !== pname(btn.dataset.rename)) { btn.blur(); commit('people', { op: 'renamePerson', id: btn.dataset.rename, name }); toast('名前を直しました'); }
    }
    else if (btn.id === 'add-person') {
        const name = $('#new-person').value.trim();
        if (!name) { $('#new-person').focus(); return; }
        btn.blur();
        commit('people', { op: 'addPerson', person: { id: newId('p'), name } });
        toast(`${name}を足しました`);
    }
    else if (btn.id === 'token-save') {
        const v = $('#token').value.trim();
        if (!v) return;
        st.saveToken(v);
        state.token = v;
        $('#settings').hidden = true;
        toast('トークンを登録しました');
        refresh(true);
    }
    else if (btn.id === 'reset-cache') resetCache();
    else if (btn.id === 'open-settings') {
        const el = $('#settings');
        if (el.hidden) renderSettings();
        el.hidden = !el.hidden;
    }
});
$('#sheet-back').addEventListener('click', closeSheet);
window.addEventListener('online', () => { state.sync = { state: 'idle', msg: '' }; flush(); });
window.addEventListener('offline', setSync);
// 相手の書き込みを拾うため、アプリに戻ってきたら読み直す
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(true); });

setSync();
refresh(true);
registerShellWorker();
