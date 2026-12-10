// 相談アプリの画面。2026-12-10、brain #-443。計画書：app_data/docs/soudan/261210_相談アプリ第1段.md
// 質問を app_data/soudan/talks/<id>.json に書き、家のPC（tools/soudan_worker.py）が返事を書き戻すのを待つ
import * as gh from './modules/github.js?v=2';
import * as store from './modules/store.js?v=2';
import { DEFAULT_SETTINGS, MODELS, nowText, newId, withMessage, waiting, updatedAt, esc, toHtml } from './modules/talk.js?v=2';
import { MEMO_MAX, LEVELS, STYLES, parseMemo, buildMemo, bodyFromAnswers, hasLearned, addLearned } from './modules/people.js?v=2';
import { shrink } from './modules/photo.js?v=2';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=2';

const VERSION = new URL(import.meta.url).searchParams.get('v');
const DIR = 'soudan';
const POLL_MS = 15000, POLL_MAX_MS = 5 * 60000;   // 返事待ちの間だけ15秒ごと、最長5分
const SLOW_MS = 3 * 60000;                        // これより待っていたら、PCが止まっていると知らせる
const $ = id => document.getElementById(id);

const state = {
    token: store.loadToken(), settings: DEFAULT_SETTINGS, talks: new Map(), people: new Map(), person: '', room: '', noSettings: false, talk: null, view: 'talk',
    photo: null, sending: false, pollTimer: null, pollUntil: 0, pendingSend: null, error: ''
};
const rooms = () => state.settings['ルーム'];
const memoOf = id => state.people.get(id)?.data;
const nameOf = id => parseMemo(memoOf(id)).name;
const personOf = talk => (state.people.has(talk['人']) ? talk['人'] : '');   // メモの無くなった人の相談は「指定なし」に出す
const current = () => state.talks.get(state.talk)?.data;

// ===== [SD-SYNC] 読み込み =====

async function loadLocal() {
    state.settings = (await store.get('settings')) || DEFAULT_SETTINGS;
    for (const t of await store.talks()) state.talks.set(t.data.id, t);
    for (const p of (await store.get('people')) || []) state.people.set(p.id, p);
    const last = store.loadLast();
    state.person = state.people.has(last.person) ? last.person : '';
    state.room = rooms().some(r => r.id === last.room) ? last.room : rooms()[0].id;
    state.talk = last.talk === null ? null : (state.talks.has(last.talk) ? last.talk : talksOf()[0]?.id ?? null);
}

async function keepTalk(entry) {
    state.talks.set(entry.data.id, entry);
    await store.set(`talk:${entry.data.id}`, entry);
}

async function keepPeople(entries) {
    state.people = new Map(entries.map(p => [p.id, p]));
    await store.set('people', entries);
}
const keepPerson = entry => keepPeople([...new Map(state.people).set(entry.id, entry).values()]);

async function loadPeople() {
    const files = (await gh.list(state.token, `${DIR}/people`)).filter(f => f.name.endsWith('.md'));
    const got = await Promise.all(files.map(async f => {
        const id = f.name.slice(0, -3), old = state.people.get(id);
        if (old?.sha === f.sha) return old;
        const file = await gh.readText(state.token, `${DIR}/people/${f.name}`);
        return file && { id, ...file };
    }));
    await keepPeople(got.filter(Boolean));
    if (!state.people.has(state.person)) state.person = '';
}

/** 設定・人のメモと、変わった相談だけを読み直す */
async function refresh() {
    if (!state.token) return setError('設定でトークンを登録してください');
    try {
        const first = state.talks.size === 0;
        const [conf, files] = await Promise.all([gh.readJSON(state.token, `${DIR}/settings.json`), gh.list(state.token, `${DIR}/talks`), loadPeople()]);
        state.noSettings = !conf;
        if (conf) { state.settings = conf.data; await store.set('settings', conf.data); }
        if (!rooms().some(r => r.id === state.room)) state.room = rooms()[0].id;
        const changed = files.filter(f => f.name.endsWith('.json') && state.talks.get(f.name.slice(0, -5))?.sha !== f.sha);
        for (let i = 0; i < changed.length; i += 6) {
            await Promise.all(changed.slice(i, i + 6).map(f => loadTalk(f.name.slice(0, -5))));
        }
        if (first && !state.talk) state.talk = talksOf()[0]?.id ?? null;
        setError('');
    } catch (e) { showFailure(e); }
    render();
    startPolling();
}

async function loadTalk(id) {
    const got = await gh.readJSON(state.token, `${DIR}/talks/${id}.json`);
    if (got && Array.isArray(got.data['発言'])) await keepTalk(got);
}

function showFailure(e) {
    console.error(e);
    if (e.status === 401 || e.status === 403) setError('トークンが使えません。設定で確かめてください');
    else if (e instanceof TypeError) setError('圏外のため、端末の写しを表示しています');
    else setError(e.message);
}
function setError(text) { state.error = text; renderNotice(); }

/** 返事待ちの間だけ、開いている相談を確かめる */
function startPolling() {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
    const talk = current();
    if (!talk || !waiting(talk) || document.hidden || !state.token) return;
    if (!state.pollUntil) state.pollUntil = Date.now() + POLL_MAX_MS;
    if (Date.now() > state.pollUntil) return;
    state.pollTimer = setTimeout(async () => {
        try { await loadTalk(talk.id); setError(''); } catch (e) { showFailure(e); }
        if (state.view === 'talk') renderTalk();
        startPolling();
    }, POLL_MS);
}
function restartPolling() { state.pollUntil = 0; startPolling(); }

// ===== [SD-TALK] 送る =====

async function send() {
    const text = $('text').value.trim();
    if (state.sending || (!text && !state.photo)) return;
    if (!state.token) return setError('設定でトークンを登録してください');
    state.sending = true;
    renderComposer();
    // 送れたか分からないまま失敗したとき、同じ内容の送り直しは同じidを使う（二重に付かないように）
    const key = JSON.stringify([state.talk, state.person, state.room, text, state.photo?.id]);
    if (state.pendingSend?.key !== key) state.pendingSend = { key, talkId: state.talk || newId(), messageId: newId() };
    const { talkId, messageId } = state.pendingSend;
    const photo = state.photo, personId = state.person, roomId = current()?.['ルーム'] || state.room, wasTalk = state.talk;
    try {
        if (state.noSettings) {   // 一度も保存していないと、PC側にルームの話題が伝わらない
            await gh.updateJSON(state.token, `${DIR}/settings.json`, cur => (cur ? null : state.settings), 'soudan: 設定');
            state.noSettings = false;
        }
        if (photo && !photo.sent) {
            try { await gh.writeBase64(state.token, `${DIR}/images/${photo.id}.jpg`, photo.base64, null, 'soudan: 写真'); }
            catch (e) { if (e.status !== 422) throw e; }   // 422＝前回の送信で、もう置けている
            photo.sent = true;
            await store.set(`image:${photo.id}`, photo.blob);
        }
        const message = { id: messageId, '誰': '本人', '本文': text, '画像': photo ? [photo.id] : [], '日時': nowText() };
        await keepTalk(await gh.updateJSON(state.token, `${DIR}/talks/${talkId}.json`, cur => withMessage(cur, talkId, personId, roomId, message), 'soudan: 質問'));
        state.pendingSend = null;
        if ($('text').value.trim() === text) $('text').value = '';
        if (state.photo === photo) state.photo = null;
        if (state.talk === wasTalk) openTalk(talkId);   // 送信中にほかの相談へ移っていたら、そのままにする
        setError('');
        requestPersistentStorage();
    } catch (e) {
        showFailure(e);
        if (e instanceof TypeError) setError('圏外のため送れませんでした。文は残っています');
    }
    state.sending = false;
    render();
    restartPolling();
}

/** 今の人・ルームの相談（新しい順） */
function talksOf() {
    return [...state.talks.values()].map(t => t.data).filter(t => t['ルーム'] === state.room && personOf(t) === state.person).sort((a, b) => updatedAt(b).localeCompare(updatedAt(a)));
}
function openTalk(id) {
    state.talk = id;
    state.view = 'talk';
    store.saveLast({ person: state.person, room: state.room, talk: id });
    render();
    restartPolling();
}

// ===== 表示 =====

function render() {
    $('person').innerHTML = [['', '指定なし'], ...[...state.people.keys()].map(id => [id, `${nameOf(id)}用`]), ['+', '人を足す']]
        .map(([v, n]) => `<option value="${esc(v)}">${esc(n)}</option>`).join('');
    $('person').value = state.view === 'person' && !asking.id ? '+' : state.person;
    $('room').innerHTML = rooms().map(r => `<option value="${esc(r.id)}">${esc(r['名前'])}</option>`).join('');
    $('room').value = state.room;
    for (const v of ['talk', 'list', 'person', 'settings']) $(`view-${v}`).hidden = state.view !== v;
    $('composer').hidden = state.view !== 'talk';
    $('btn-list').classList.toggle('on', state.view === 'list');
    $('btn-settings').classList.toggle('on', state.view === 'settings');
    if (state.view === 'talk') renderTalk();
    if (state.view === 'list') renderList();
    renderComposer();
    renderNotice();
}

function renderNotice() {
    $('notice').textContent = state.error;
    $('notice').hidden = !state.error;
}

const timeText = s => (s || '').slice(5, 16).replace('-', '/').replace('T', ' ');

let shownTalk = '';   // 前に描いた中身（同じなら描き直さない。読んでいる途中で位置が動かないように）
function renderTalk() {
    const box = $('view-talk'), talk = current(), wait = talk && waiting(talk);
    const slow = wait && Date.now() - new Date(wait['日時']).getTime() > SLOW_MS;
    const key = JSON.stringify([talk, slow, state.person, memoOf(state.person), state.room, rooms()]);
    if (key === shownTalk) return;
    shownTalk = key;
    if (!talk) {
        const r = rooms().find(x => x.id === state.room);
        box.innerHTML = `<div class="empty"><h2>${esc(r['名前'])}</h2><p>話題：${esc(r['話題'] || '指定なし')}</p>
            ${state.person ? personNote() : `<p>使っている機器：${esc(r['機器'] || '未登録（設定で入れておくと、答えが合いやすくなります）')}</p>`}</div>`;
        return;
    }
    box.innerHTML = talk['発言'].map(m => {
        const mine = m['誰'] === '本人';
        const pics = (m['画像'] || []).map(id => `<img data-image="${esc(id)}" alt="添えた写真">`).join('');
        const body = mine ? (m['本文'] ? `<p>${esc(m['本文']).replace(/\n/g, '<br>')}</p>` : '') : toHtml(m['本文']);
        return `<article class="msg ${mine ? 'mine' : 'reply'}${m['種別'] ? ' info' : ''}">${pics}${body}${m['メモの候補'] && state.person ? candidate(m) : ''}<time>${timeText(m['日時'])}</time></article>`;
    }).join('') + (wait ? `<div class="waiting"><span>${esc(wait['状況'] || (slow
        ? 'まだ返事がありません。家のPCが止まっているかもしれません。PCが動くと答えが届きます'
        : '返事待ち（1分前後）'))}</span><button type="button" id="btn-check">更新</button></div>` : '');
    box.querySelectorAll('img[data-image]').forEach(showImage);
    // 返事が来たら、その返事の頭が見える位置へ。返事待ちなら一番下へ
    const last = box.querySelector('.msg:last-of-type');
    if (wait) box.scrollTop = box.scrollHeight;
    else if (last) box.scrollTop = last.offsetTop - box.offsetTop - 8;
}

function personNote() {
    if (parseMemo(memoOf(state.person)).body) return `<p>${esc(nameOf(state.person))}のメモに合わせて答えます</p>`;
    return `<p>${esc(nameOf(state.person))}のメモはまだ空です</p><button type="button" class="sub" id="btn-ask">質問に答えて作る</button>`;
}
function candidate(m) {
    return `<div class="memo-add"><span>メモの候補：${esc(m['メモの候補'])}</span>${hasLearned(memoOf(state.person), m['メモの候補'])
        ? '<small>足しました</small>' : `<button type="button" data-add="${esc(m.id)}">メモに足す</button>`}</div>`;
}

async function showImage(img) {
    const id = img.dataset.image;
    try {
        let blob = await store.get(`image:${id}`);
        if (!blob) {
            blob = await gh.readBlob(state.token, `${DIR}/images/${id}.jpg`);
            if (blob) await store.set(`image:${id}`, blob);
        }
        if (!blob) throw new Error('写真がありません');
        img.onload = () => {
            URL.revokeObjectURL(img.src);
            const box = $('view-talk');   // 写真の分だけ伸びるので、返事待ちの帯が隠れないように下へ送り直す
            if (box.querySelector('.waiting')) box.scrollTop = box.scrollHeight;
        };
        img.src = URL.createObjectURL(blob);
    } catch (e) { img.alt = '写真を読み込めませんでした'; }
}

function renderList() {
    const items = talksOf(state.room);
    $('view-list').innerHTML = `<section class="panel"><h2>過去の相談</h2>${items.length ? `<div class="rows">${items.map(t =>
        `<button type="button" class="row" data-talk="${esc(t.id)}"><span>${esc(t['題名'])}</span><small>${waiting(t) ? '返事待ち　' : ''}${timeText(updatedAt(t))}</small></button>`).join('')}</div>`
        : '<p class="muted">この人・ルームの相談はまだありません</p>'}</section>`;
}

function renderComposer() {
    $('send').disabled = state.sending;
    $('send').textContent = state.sending ? '送信中' : '送信';
    $('preview').hidden = !state.photo;
    $('preview').innerHTML = state.photo ? `<img src="data:image/jpeg;base64,${state.photo.base64}" alt="添える写真"><button type="button" id="photo-remove">写真を外す</button>` : '';
    fitText();
}
function fitText() {
    const t = $('text');
    t.style.height = 'auto';
    t.style.height = `${Math.min(140, t.scrollHeight + 2)}px`;
}

// ===== [SD-PEOPLE] 人とメモ =====

let asking = { id: '' };   // 質問に答えている人（''＝新しく足す）

function selectPerson(id) {
    state.person = id;
    openTalk(talksOf()[0]?.id ?? null);
}
function openQuestions(id) {
    asking = { id };
    const pick = (key, label, options) => `<label>${label}<select data-ask="${key}"><option value="">選ばない</option>${options.map(o => `<option>${o}</option>`).join('')}</select></label>`;
    $('view-person').innerHTML = `<section class="panel"><h2>${id ? `${esc(nameOf(id))}について` : '人を足す'}</h2>
      ${id ? '' : '<label>呼び名<input data-ask="name" maxlength="20" autocomplete="off"></label>'}
      <label>使っているスマホ<input data-ask="phone" maxlength="100" placeholder="例：iPhone SE（第2世代）"></label>
      <label>使っているパソコン<input data-ask="pc" maxlength="100" placeholder="例：Windows 11のノートPC"></label>
      <div class="pair">${pick('phoneLevel', 'スマホの慣れ具合', LEVELS)}${pick('pcLevel', 'パソコンの慣れ具合', LEVELS)}</div>
      ${pick('style', '説明の好み', STYLES)}
      <label>よく使うもの・困りがちなこと<textarea rows="3" maxlength="500" data-ask="notes"></textarea></label>
      <p class="muted">分からないところは空けたままで構いません。パスワード・健康・お金のことは書かないでください</p>
      <div class="actions"><button type="button" class="sub" id="ask-later">${id ? 'あとで' : 'やめる'}</button><button type="button" class="send" id="ask-save">登録</button></div></section>`;
    state.view = 'person';
    render();
}

async function saveAnswers() {
    const a = Object.fromEntries([...$('view-person').querySelectorAll('[data-ask]')].map(el => [el.dataset.ask, el.value]));
    if (!asking.id && !a.name.trim()) return setError('呼び名を入れてください');
    const body = bodyFromAnswers(a);
    if (asking.id && !body) return setError('1つ以上答えてください');
    const btn = $('ask-save');
    btn.disabled = true;
    asking.newId ??= newId();   // 失敗して押し直しても、同じ人が2人できないように
    const id = asking.id || asking.newId;
    try {
        // 質問に答えているあいだに、ほかの端末でメモが書かれていたら消さずに後ろへ足す
        const saved = await gh.updateText(state.token, `${DIR}/people/${id}.md`, cur => {
            const old = cur === null ? { name: a.name, body: '' } : parseMemo(cur);
            return old.body.includes(body) && body ? null : buildMemo(old.name, [old.body, body].filter(Boolean).join('\n'));
        }, 'soudan: 人のメモ');
        await keepPerson({ id, ...saved });
        setError('');
        selectPerson(id);
    } catch (e) {
        btn.disabled = false;
        showFailure(e);
        if (e instanceof TypeError) setError('圏外のため登録できませんでした');
    }
}

async function addToMemo(btn) {
    const id = state.person, item = current()['発言'].find(m => m.id === btn.dataset.add)['メモの候補'];
    btn.disabled = true;
    try {
        let full = false;
        const saved = await gh.updateText(state.token, `${DIR}/people/${id}.md`, cur => {
            const next = cur === null ? null : addLearned(cur, item, nowText().slice(5, 10).replace('-', '/'));
            full = !!next && next.length > MEMO_MAX;
            return full ? null : next;
        }, 'soudan: メモに足す');
        if (saved) await keepPerson({ id, ...saved });
        setError(full ? `メモが${MEMO_MAX}字を超えるため足せません。設定でメモを短くしてください` : '');
    } catch (e) {
        showFailure(e);
        if (e instanceof TypeError) setError('圏外のため足せませんでした');
    }
    btn.disabled = false;
    if (state.view !== 'talk') return;
    const box = $('view-talk'), top = box.scrollTop;
    renderTalk();
    box.scrollTop = top;   // 読んでいた位置のまま
}

// ===== [SD-SET] 設定 =====

const FIELDS = [['名前', '名前', 1], ['話題', '話題', 2], ['機器', '使っている機器（人を選んでいないとき）', 2], ['レベル感', '回答のレベル感', 3], ['話題外', '話題から外れた質問の扱い', 2]];
let draft = null, memo = null;   // memo：選んでいる人のメモの下書き { id, name, body, sha }

function openSettings() {
    draft = structuredClone(state.settings);
    memo = state.person ? { id: state.person, sha: state.people.get(state.person).sha, ...parseMemo(memoOf(state.person)) } : null;
    state.view = 'settings';
    renderSettings();
    render();
}
function renderSettings() {
    $('view-settings').innerHTML = `
    ${memo ? `<section class="panel"><h2>${esc(nameOf(memo.id))}のメモ</h2>
      <label>呼び名<input data-memo="name" maxlength="20" value="${esc(memo.name)}"></label>
      <label>中身<textarea rows="9" data-memo="body">${esc(memo.body)}</textarea></label>
      <p class="muted">相談のたびにClaudeへ渡ります。パスワード・健康・お金のことは書かないでください</p></section>` : ''}
    <section class="panel"><h2>答え方</h2>
      <label>モデル<select data-set="モデル">${MODELS.map(([v, n]) => `<option value="${v}"${draft['モデル'] === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>1日の上限（回）<input type="number" inputmode="numeric" min="1" max="200" data-set="1日の上限" value="${esc(draft['1日の上限'])}"></label>
      <p class="muted">次の質問から効きます</p>
    </section>
    ${draft['ルーム'].map((r, i) => `<section class="panel"><h2>ルーム：${esc(r['名前'] || '新しいルーム')}</h2>${FIELDS.map(([k, n, rows]) =>
        `<label>${n}<textarea rows="${rows}" data-room="${i}" data-field="${k}">${esc(r[k])}</textarea></label>`).join('')}</section>`).join('')}
    <div class="actions"><button type="button" class="sub" id="room-add">ルームを追加</button><button type="button" class="send" id="settings-save">保存</button></div>
    <section class="panel"><h2>この端末</h2>
      <label>トークン<input type="password" id="token" autocomplete="off" placeholder="${state.token ? '登録済み（変えるときだけ入力）' : 'GitHubのトークン'}"></label>
      <div class="actions"><button type="button" class="sub" id="token-save">トークンを保存</button><button type="button" class="sub" id="cache-clear">キャッシュ更新</button><span class="muted">v${esc(VERSION)}</span></div>
    </section>`;
}

async function saveSettings() {
    const n = Number(draft['1日の上限']);
    if (!Number.isInteger(n) || n < 1 || n > 200) return setError('1日の上限は1〜200の整数で入れてください');
    if (draft['ルーム'].some(r => !r['名前'].trim())) return setError('ルームの名前を入れてください');
    draft['1日の上限'] = n;
    const text = memo && buildMemo(memo.name, memo.body);
    if (memo && !memo.name.trim()) return setError('呼び名を入れてください');
    if (memo && text.length > MEMO_MAX) return setError(`メモは${MEMO_MAX}字までです（今は${text.length}字）`);
    const btn = $('settings-save');
    btn.disabled = true;
    try {
        const old = memo && parseMemo(memoOf(memo.id));
        if (memo && text !== buildMemo(old.name, old.body)) await saveMemo(text);
        if (state.noSettings || JSON.stringify(draft) !== JSON.stringify(state.settings)) {
            const saved = await gh.updateJSON(state.token, `${DIR}/settings.json`, () => draft, 'soudan: 設定');
            state.settings = saved.data;
            state.noSettings = false;
            await store.set('settings', saved.data);
        }
        state.view = 'talk';
        setError('');
        render();
    } catch (e) {
        btn.disabled = false;
        showFailure(e);
        if (e instanceof TypeError) setError('圏外のため保存できませんでした');
    }
}

/** 開いたときの版に書く。ほかで変わっていたら上書きせずに知らせる */
async function saveMemo(text) {
    try {
        const sha = await gh.writeText(state.token, `${DIR}/people/${memo.id}.md`, text, memo.sha, 'soudan: 人のメモ');
        memo.sha = sha;
        await keepPerson({ id: memo.id, data: text, sha });
    } catch (e) {
        if ([409, 422].includes(e.status)) throw new Error('メモがほかで変わっていたため保存していません。書いた文を控えてから、画面を読み込み直してください');
        throw e;
    }
}

/** 自分の分（soudan-のキャッシュと自分のSW）だけを消す。相談の写しは残す */
async function clearCache() {
    for (const k of await caches.keys()) if (k.startsWith('soudan-')) await caches.delete(k);
    const scope = new URL('../', import.meta.url).href;
    for (const r of await navigator.serviceWorker?.getRegistrations() ?? []) if (r.scope === scope) await r.unregister();
    location.reload();
}

// ===== 操作 =====

$('room').addEventListener('change', e => { state.room = e.target.value; openTalk(talksOf()[0]?.id ?? null); });
$('person').addEventListener('change', e => {
    const id = e.target.value;
    if (id === '+') return openQuestions('');
    selectPerson(id);
    if (id && !parseMemo(memoOf(id)).body && !state.talk) openQuestions(id);
});
$('btn-new').addEventListener('click', () => { openTalk(null); $('text').focus(); });
$('btn-list').addEventListener('click', () => { state.view = state.view === 'list' ? 'talk' : 'list'; render(); });
$('btn-settings').addEventListener('click', () => { if (state.view === 'settings') { state.view = 'talk'; render(); } else openSettings(); });
$('view-list').addEventListener('click', e => { const b = e.target.closest('[data-talk]'); if (b) openTalk(b.dataset.talk); });
$('view-talk').addEventListener('click', e => {
    if (e.target.id === 'btn-check') { state.pollUntil = 0; refresh(); }
    if (e.target.id === 'btn-ask') openQuestions(state.person);
    if (e.target.dataset.add) addToMemo(e.target);
});
$('view-person').addEventListener('click', e => {
    if (e.target.id === 'ask-save') saveAnswers();
    if (e.target.id === 'ask-later') { state.view = 'talk'; setError(''); render(); }
});
$('view-settings').addEventListener('input', e => {
    const d = e.target.dataset;
    if (d.memo) memo[d.memo] = e.target.value;
    if (d.set) draft[d.set] = e.target.value;
    if (d.field) draft['ルーム'][d.room][d.field] = e.target.value;
});
$('view-settings').addEventListener('click', e => {
    if (e.target.id === 'room-add') {
        const base = DEFAULT_SETTINGS['ルーム'][0];
        draft['ルーム'].push({ id: newId(), '名前': '', '話題': '', '機器': '', 'レベル感': base['レベル感'], '話題外': base['話題外'] });
        renderSettings();
    }
    if (e.target.id === 'settings-save') saveSettings();
    if (e.target.id === 'token-save' && $('token').value.trim()) {
        state.token = $('token').value.trim();
        store.saveToken(state.token);
        state.view = 'talk';
        refresh();
    }
    if (e.target.id === 'cache-clear') clearCache();
});
$('composer').addEventListener('submit', e => { e.preventDefault(); send(); });
$('text').addEventListener('input', fitText);
$('text').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); send(); } });
$('photo').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { state.photo = { id: newId(), ...(await shrink(file)) }; setError(''); } catch (err) { setError(err.message); }
    renderComposer();
});
$('preview').addEventListener('click', e => { if (e.target.id === 'photo-remove') { state.photo = null; renderComposer(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.view === 'talk') { state.pollUntil = 0; refresh(); } });

await loadLocal();
render();
refresh();
registerShellWorker();
