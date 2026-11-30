// [HB-VIEW] 機能の記号（資料はhobby/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// 趣味ハブ（2026-11-30、brain #-170）。趣味ごとのサマリーと日程を1か所で見る読み取り専用のアプリ。
// データは app_data/hobby/hobbies.json（趣味の一覧）と hobby/<id>.json（情報部が更新）。
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { fetchFile } from './modules/github.js?v=1';
import { loadToken, saveToken, loadLastHobby, saveLastHobby, loadCache, saveCache } from './modules/storage.js?v=1';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
const REPO = (() => { try { return localStorage.getItem('app_data_repo') || 'app_data'; } catch { return 'app_data'; } })();
const STALE_DAYS = 30; // 更新日からこの日数を超えたら注意の帯を出す

let hobbies = [];          // [{id, 名前}]
let currentId = '';
let data = null;           // 表示中の趣味のデータ
let viewMode = 'list';     // 'list' | 'cal'
let calMonth = null;       // 'yyyy-mm'

const hubView = document.getElementById('hub-view');

function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function getToken() { return document.querySelector('.js-token-input')?.value.trim() || ''; }
function setNetworkStatus(html) { const el = document.getElementById('network-status-top'); if (el) el.innerHTML = html; }
function safeUrl(u) { return /^https?:\/\//.test(String(u || '')) ? u : ''; }

function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ===== 読み込み（ファイルごと。電波が無いときは前回の内容） =====

async function loadJson(token, path) {
    const full = `hobby/${path}`;
    try {
        const { content } = await fetchFile(token, OWNER, REPO, full);
        saveCache(full, content);
        return { json: JSON.parse(content), offline: false };
    } catch (error) {
        const cached = loadCache(full);
        if (cached && error.status === undefined) return { json: JSON.parse(cached), offline: true };
        throw error;
    }
}

async function loadAll(token, silent = false) {
    if (!token) { if (!silent) alert('トークンを入力してください'); return; }
    try {
        const list = await loadJson(token, 'hobbies.json');
        hobbies = list.json['趣味'] || [];
        if (!hobbies.some(h => h.id === currentId)) {
            const last = loadLastHobby();
            currentId = hobbies.some(h => h.id === last) ? last : (hobbies[0]?.id || '');
        }
        let offline = list.offline;
        if (currentId) {
            const r = await loadJson(token, `${currentId}.json`);
            data = r.json;
            offline = offline || r.offline;
        } else {
            data = null;
        }
        setNetworkStatus(offline
            ? '<span class="status-badge offline-badge">オフライン（前回の内容）</span>'
            : '<span class="status-badge online-badge">オンライン（最新）</span>');
    } catch (error) {
        console.error(error);
        setNetworkStatus('<span class="status-badge error-badge">読み込み失敗</span>');
        if (!silent) alert(`読み込みに失敗しました（${error.message}）。トークンが「${OWNER}/${REPO}」を読めるか確認してください。`);
        return;
    }
    render();
}

// ===== 日付の扱い（yyyy-mm-dd または yyyy-mm） =====

function sortKey(date) { return /^\d{4}-\d{2}$/.test(date) ? `${date}-99` : String(date || '9999'); }
function isPast(date, today) {
    if (/^\d{4}-\d{2}$/.test(date)) return date < today.slice(0, 7);
    return date < today;
}
function daysSince(dateStr) {
    const t = Date.parse(dateStr);
    if (Number.isNaN(t)) return null;
    return Math.floor((Date.now() - t) / 86400000);
}

// ===== 表示 =====

function renderTabs() {
    return `<div class="tabs">${hobbies.map(h =>
        `<button class="tab${h.id === currentId ? ' active' : ''}" data-id="${escapeHtml(h.id)}">${escapeHtml(h.名前)}</button>`).join('')}</div>`;
}

function renderFreshness() {
    const days = daysSince(data['更新日']);
    const when = `<p class="sub">更新日：${escapeHtml(data['更新日'] || '不明')}${days !== null ? `（${days}日前）` : ''}</p>`;
    if (days === null || days > STALE_DAYS) {
        return `<div class="notice">データが古いかもしれません（更新日から${days === null ? '日数不明' : days + '日'}）。情報部に更新を頼んでください。</div>` + when;
    }
    return when;
}

function renderCards() {
    const cards = data['サマリー'] || [];
    if (!cards.length) return '';
    return `<div class="cards">${cards.map(c => `
      <div class="card"><div class="card-label">${escapeHtml(c.見出し)}</div>
      <div class="card-value">${escapeHtml(c.値)}</div>
      <div class="card-note">${escapeHtml(c.補足)}</div></div>`).join('')}</div>`;
}

function eventHtml(e, today) {
    const past = isPast(e.日付, today) ? ' past' : '';
    return `<div class="event${past}"><div class="event-date">${escapeHtml(e.日付)}</div><div>
      <div><span class="badge">${escapeHtml(e.種別)}</span>${e.確度 ? `<span class="badge">${escapeHtml(e.確度)}</span>` : ''}${escapeHtml(e.題)}</div>
      ${e.補足 ? `<div class="event-sub">${escapeHtml(e.補足)}</div>` : ''}
      ${e['出典の札'] ? `<div class="event-sub">出典：${escapeHtml(e['出典の札'])}</div>` : ''}
    </div></div>`;
}

function renderList(events, today) {
    // 今後の日程を近い順に先に、過ぎたものは後ろへ（薄く）
    const upcoming = events.filter(e => !isPast(e.日付, today));
    const past = events.filter(e => isPast(e.日付, today)).reverse();
    return `<div class="events">${[...upcoming, ...past].map(e => eventHtml(e, today)).join('') || '<p class="sub">日程はまだありません。</p>'}</div>`;
}

function renderCalendar(events, today) {
    if (!calMonth) calMonth = (events.find(e => !isPast(e.日付, today) && /^\d{4}-\d{2}-\d{2}$/.test(e.日付))?.日付 || today).slice(0, 7);
    const [y, m] = calMonth.split('-').map(Number);
    const first = new Date(y, m - 1, 1).getDay();
    const days = new Date(y, m, 0).getDate();
    let cells = ['日', '月', '火', '水', '木', '金', '土'].map(w => `<div class="cal-h">${w}</div>`).join('');
    for (let i = 0; i < first; i++) cells += '<div></div>';
    for (let d = 1; d <= days; d++) {
        const ds = `${calMonth}-${String(d).padStart(2, '0')}`;
        const es = events.filter(e => e.日付 === ds);
        cells += `<div class="cal-d${ds === today ? ' today' : ''}">${d}${es.map(e => `<div class="cal-e" title="${escapeHtml(e.題)}">${escapeHtml(e.題)}</div>`).join('')}</div>`;
    }
    const undated = events.filter(e => e.日付 === calMonth);
    return `<div class="cal-nav"><button data-cal="-1">前の月</button><strong>${y}年${m}月</strong><button data-cal="1">次の月</button></div>
      <div class="cal">${cells}</div>
      ${undated.length ? `<div class="cal-undated">日が未定（${escapeHtml(calMonth)}）：${undated.map(e => escapeHtml(e.題)).join('、')}</div>` : ''}`;
}

function renderSources() {
    const src = (data['出典'] || []).map(s => {
        const url = safeUrl(s.URL);
        return `<li>${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(s.名前)}</a>` : escapeHtml(s.名前)}（確認日：${escapeHtml(s.確認日)}）</li>`;
    }).join('');
    const unk = (data['未確認'] || []).map(t => `<li>${escapeHtml(t)}</li>`).join('');
    return `<details class="panel"><summary>出典と未確認</summary>
      <ul>${src || '<li>出典なし</li>'}</ul>
      ${unk ? `<p class="sub" style="margin-top:8px">未確認</p><ul>${unk}</ul>` : ''}</details>`;
}

function render() {
    if (!hobbies.length || !data) {
        hubView.innerHTML = '<div class="panel"><p class="sub">趣味のデータがまだありません。</p></div>';
        return;
    }
    const today = todayStr();
    const events = [...(data['日程'] || [])].sort((a, b) => sortKey(a.日付).localeCompare(sortKey(b.日付)));
    hubView.innerHTML = `${renderTabs()}
      <div class="panel"><h2 style="font-size:15px;color:var(--navy)">${escapeHtml(data['趣味名'])}</h2>${renderFreshness()}</div>
      ${renderCards()}
      <div class="panel"><div class="panel-head"><h2>日程</h2>
        <div class="seg"><button data-mode="list" class="${viewMode === 'list' ? 'active' : ''}">一覧</button><button data-mode="cal" class="${viewMode === 'cal' ? 'active' : ''}">月カレンダー</button></div></div>
        ${viewMode === 'list' ? renderList(events, today) : renderCalendar(events, today)}</div>
      ${renderSources()}`;

    hubView.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
        currentId = b.dataset.id; saveLastHobby(currentId); calMonth = null; loadAll(getToken(), true);
    }));
    hubView.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { viewMode = b.dataset.mode; render(); }));
    hubView.querySelectorAll('[data-cal]').forEach(b => b.addEventListener('click', () => {
        const [y, m] = calMonth.split('-').map(Number);
        const d = new Date(y, m - 1 + Number(b.dataset.cal), 1);
        calMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        render();
    }));
}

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
    if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？')) return;
    try {
        // 自分の名前で始まるキャッシュとService Workerだけを消す（ルートCLAUDE.mdの決まり）
        if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.filter(k => k.startsWith('hobby-')).map(k => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.filter(r => r.scope.startsWith(new URL('./', location.href).href)).map(r => r.unregister()));
        }
    } catch (error) {
        console.error(error);
    }
    location.href = location.pathname + '?nocache=' + Date.now();
}));

// ===== 初期化 =====

document.addEventListener('DOMContentLoaded', () => {
    const saved = loadToken();
    if (saved) {
        document.querySelector('.js-token-input').value = saved;
        loadAll(saved, true);
    } else {
        hubView.innerHTML = '<div class="panel"><p class="sub">トークンを入れて「読込」を押してください。</p></div>';
    }
});
