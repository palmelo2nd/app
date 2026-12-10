// 相談アプリの画面。2026-12-10、brain #-443。計画書：app_data/docs/soudan/261210_相談アプリ第1段.md
// 質問を app_data/soudan/talks/<id>.json に書き、家のPC（tools/soudan_worker.py）が返事を書き戻すのを待つ
import * as gh from './modules/github.js?v=1';
import * as store from './modules/store.js?v=1';
import { DEFAULT_SETTINGS, MODELS, nowText, newId, withMessage, waiting, updatedAt, esc, toHtml } from './modules/talk.js?v=1';
import { shrink } from './modules/photo.js?v=1';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=1';

const VERSION = new URL(import.meta.url).searchParams.get('v');
const DIR = 'soudan';
const POLL_MS = 15000, POLL_MAX_MS = 5 * 60000;   // 返事待ちの間だけ15秒ごと、最長5分
const SLOW_MS = 3 * 60000;                        // これより待っていたら、PCが止まっていると知らせる
const $ = id => document.getElementById(id);

const state = {
    token: store.loadToken(), settings: DEFAULT_SETTINGS, talks: new Map(), room: '', talk: null, view: 'talk',
    photo: null, sending: false, pollTimer: null, pollUntil: 0, pendingSend: null, error: ''
};
const rooms = () => state.settings['ルーム'];
const current = () => state.talks.get(state.talk)?.data;

// ===== [SD-SYNC] 読み込み =====

async function loadLocal() {
    state.settings = (await store.get('settings')) || DEFAULT_SETTINGS;
    for (const t of await store.talks()) state.talks.set(t.data.id, t);
    const last = store.loadLast();
    state.room = rooms().some(r => r.id === last.room) ? last.room : rooms()[0].id;
    state.talk = last.talk === null ? null : (state.talks.has(last.talk) ? last.talk : talksOf(state.room)[0]?.id ?? null);
}

async function keepTalk(entry) {
    state.talks.set(entry.data.id, entry);
    await store.set(`talk:${entry.data.id}`, entry);
}

/** 設定と、変わった相談だけを読み直す */
async function refresh() {
    if (!state.token) return setError('設定でトークンを登録してください');
    try {
        const first = state.talks.size === 0;
        const [conf, files] = await Promise.all([gh.readJSON(state.token, `${DIR}/settings.json`), gh.list(state.token, `${DIR}/talks`)]);
        if (conf) { state.settings = conf.data; await store.set('settings', conf.data); }
        if (!rooms().some(r => r.id === state.room)) state.room = rooms()[0].id;
        const changed = files.filter(f => f.name.endsWith('.json') && state.talks.get(f.name.slice(0, -5))?.sha !== f.sha);
        for (let i = 0; i < changed.length; i += 6) {
            await Promise.all(changed.slice(i, i + 6).map(f => loadTalk(f.name.slice(0, -5))));
        }
        if (first && !state.talk) state.talk = talksOf(state.room)[0]?.id ?? null;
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
    const key = JSON.stringify([state.talk, state.room, text, state.photo?.id]);
    if (state.pendingSend?.key !== key) state.pendingSend = { key, talkId: state.talk || newId(), messageId: newId() };
    const { talkId, messageId } = state.pendingSend;
    const photo = state.photo, roomId = current()?.['ルーム'] || state.room, wasTalk = state.talk;
    try {
        if (photo && !photo.sent) {
            try { await gh.writeBase64(state.token, `${DIR}/images/${photo.id}.jpg`, photo.base64, null, 'soudan: 写真'); }
            catch (e) { if (e.status !== 422) throw e; }   // 422＝前回の送信で、もう置けている
            photo.sent = true;
            await store.set(`image:${photo.id}`, photo.blob);
        }
        const message = { id: messageId, '誰': '本人', '本文': text, '画像': photo ? [photo.id] : [], '日時': nowText() };
        await keepTalk(await gh.updateJSON(state.token, `${DIR}/talks/${talkId}.json`, cur => withMessage(cur, talkId, roomId, message), 'soudan: 質問'));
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

function talksOf(roomId) {
    return [...state.talks.values()].map(t => t.data).filter(t => t['ルーム'] === roomId).sort((a, b) => updatedAt(b).localeCompare(updatedAt(a)));
}
function openTalk(id) {
    state.talk = id;
    state.view = 'talk';
    store.saveLast({ room: state.room, talk: id });
    render();
    restartPolling();
}

// ===== 表示 =====

function render() {
    $('room').innerHTML = rooms().map(r => `<option value="${esc(r.id)}">${esc(r['名前'])}</option>`).join('');
    $('room').value = state.room;
    for (const v of ['talk', 'list', 'settings']) $(`view-${v}`).hidden = state.view !== v;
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
    const key = JSON.stringify([talk, slow, state.room, rooms()]);
    if (key === shownTalk) return;
    shownTalk = key;
    if (!talk) {
        const r = rooms().find(x => x.id === state.room);
        box.innerHTML = `<div class="empty"><h2>${esc(r['名前'])}</h2><p>話題：${esc(r['話題'] || '指定なし')}</p>
            <p>使っている機器：${esc(r['機器'] || '未登録（設定で入れておくと、答えが合いやすくなります）')}</p></div>`;
        return;
    }
    box.innerHTML = talk['発言'].map(m => {
        const mine = m['誰'] === '本人';
        const pics = (m['画像'] || []).map(id => `<img data-image="${esc(id)}" alt="添えた写真">`).join('');
        const body = mine ? (m['本文'] ? `<p>${esc(m['本文']).replace(/\n/g, '<br>')}</p>` : '') : toHtml(m['本文']);
        return `<article class="msg ${mine ? 'mine' : 'reply'}${m['種別'] ? ' info' : ''}">${pics}${body}<time>${timeText(m['日時'])}</time></article>`;
    }).join('') + (wait ? `<div class="waiting"><span>${esc(wait['状況'] || (slow
        ? 'まだ返事がありません。家のPCが止まっているかもしれません。PCが動くと答えが届きます'
        : '返事待ち（1分前後）'))}</span><button type="button" id="btn-check">更新</button></div>` : '');
    box.querySelectorAll('img[data-image]').forEach(showImage);
    // 返事が来たら、その返事の頭が見える位置へ。返事待ちなら一番下へ
    const last = box.querySelector('.msg:last-of-type');
    if (wait) box.scrollTop = box.scrollHeight;
    else if (last) box.scrollTop = last.offsetTop - box.offsetTop - 8;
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
        : '<p class="muted">このルームの相談はまだありません</p>'}</section>`;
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

// ===== [SD-SET] 設定 =====

const FIELDS = [['名前', '名前', 1], ['話題', '話題', 2], ['機器', '使っている機器（機種・OS）', 2], ['レベル感', '回答のレベル感', 3], ['話題外', '話題から外れた質問の扱い', 2]];
let draft = null;

function openSettings() {
    draft = structuredClone(state.settings);
    state.view = 'settings';
    renderSettings();
    render();
}
function renderSettings() {
    $('view-settings').innerHTML = `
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
    const btn = $('settings-save');
    btn.disabled = true;
    try {
        const saved = await gh.updateJSON(state.token, `${DIR}/settings.json`, () => draft, 'soudan: 設定');
        state.settings = saved.data;
        await store.set('settings', saved.data);
        state.view = 'talk';
        setError('');
        render();
    } catch (e) {
        btn.disabled = false;
        showFailure(e);
        if (e instanceof TypeError) setError('圏外のため保存できませんでした');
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

$('room').addEventListener('change', e => { state.room = e.target.value; openTalk(talksOf(state.room)[0]?.id ?? null); });
$('btn-new').addEventListener('click', () => { openTalk(null); $('text').focus(); });
$('btn-list').addEventListener('click', () => { state.view = state.view === 'list' ? 'talk' : 'list'; render(); });
$('btn-settings').addEventListener('click', () => { if (state.view === 'settings') { state.view = 'talk'; render(); } else openSettings(); });
$('view-list').addEventListener('click', e => { const b = e.target.closest('[data-talk]'); if (b) openTalk(b.dataset.talk); });
$('view-talk').addEventListener('click', e => { if (e.target.id === 'btn-check') { state.pollUntil = 0; refresh(); } });
$('view-settings').addEventListener('input', e => {
    const d = e.target.dataset;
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
