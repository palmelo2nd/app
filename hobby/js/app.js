// [HB-VIEW] 機能の記号（資料はhobby/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// 趣味ハブ（2026-11-30、brain #-170）。趣味ごとのサマリーと日程を1か所で見る読み取り専用のアプリ。
// 2026-12-02（brain #-284）：カレンダー主体に作り替え。全部の趣味を1つの月カレンダーに重ね、上のフィルターで絞り込む。
// データは app_data/hobby/hobbies.json（趣味の一覧と色）と hobby/<id>.json（情報部が更新）。
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { fetchFile } from './modules/github.js?v=2';
import { loadToken, saveToken, loadHidden, saveHidden, loadCache, saveCache } from './modules/storage.js?v=2';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
const REPO = (() => { try { return localStorage.getItem('app_data_repo') || 'app_data'; } catch { return 'app_data'; } })();
const STALE_DAYS = 30; // 更新日からこの日数を超えたら注意の帯を出す
// hobbies.jsonに「色」が無い趣味に、並び順で割り当てる色
const FALLBACK_COLORS = ['#2f6fed', '#a0522d', '#2e8b57', '#8e44ad', '#d35400', '#c0392b', '#16a085', '#7f8c8d'];

let hobbies = [];          // [{id, 名前, 色}]
let dataById = {};         // id → 趣味のデータ（読めなかった趣味は入らない）
let failed = [];           // 読めなかった趣味のid
const hidden = new Set(loadHidden()); // フィルターで外した趣味のid
let viewMode = 'cal';      // 'cal' | 'list'
let calMonth = null;       // 'yyyy-mm'
let selectedDay = null;    // 'yyyy-mm-dd'（カレンダーで押した日）

const hubView = document.getElementById('hub-view');

function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function getToken() { return document.querySelector('.js-token-input')?.value.trim() || ''; }
function setNetworkStatus(html) { const el = document.getElementById('network-status-top'); if (el) el.innerHTML = html; }
function safeUrl(u) { return /^https?:\/\//.test(String(u || '')) ? u : ''; }
function safeColor(c) { return /^#[0-9a-fA-F]{3,8}$/.test(String(c || '')) ? c : ''; }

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
    let offline = false;
    try {
        const list = await loadJson(token, 'hobbies.json');
        offline = list.offline;
        hobbies = (list.json['趣味'] || []).map((h, i) => ({ ...h, 色: safeColor(h.色) || FALLBACK_COLORS[i % FALLBACK_COLORS.length] }));
    } catch (error) {
        console.error(error);
        setNetworkStatus('<span class="status-badge error-badge">読み込み失敗</span>');
        if (!silent) alert(`読み込みに失敗しました（${error.message}）。トークンが「${OWNER}/${REPO}」を読めるか確認してください。`);
        return;
    }
    // 趣味ごとのファイルはまとめて読む。1つ読めなくても他は出す
    const results = await Promise.allSettled(hobbies.map(h => loadJson(token, `${h.id}.json`)));
    dataById = {};
    failed = [];
    results.forEach((r, i) => {
        const id = hobbies[i].id;
        if (r.status === 'fulfilled') { dataById[id] = r.value.json; offline = offline || r.value.offline; }
        else { console.error(id, r.reason); failed.push(id); }
    });
    setNetworkStatus(offline
        ? '<span class="status-badge offline-badge">オフライン（前回の内容）</span>'
        : '<span class="status-badge online-badge">オンライン（最新）</span>');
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
function shiftMonth(ym, n) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ===== 表示 =====

function shownHobbies() { return hobbies.filter(h => !hidden.has(h.id) && dataById[h.id]); }

// フィルターで選んだ趣味の日程を1つにまとめる（各行に趣味の名前と色を付ける）
function collectEvents() {
    const all = [];
    shownHobbies().forEach(h => {
        (dataById[h.id]['日程'] || []).forEach(e => all.push({ ...e, _name: h.名前, _color: h.色 }));
    });
    return all.sort((a, b) => sortKey(a.日付).localeCompare(sortKey(b.日付)));
}

function renderFilter() {
    const chips = hobbies.map(h => {
        const on = !hidden.has(h.id);
        const bad = failed.includes(h.id) ? '（読めず）' : '';
        return `<button class="chip${on ? ' on' : ''}" data-hobby="${escapeHtml(h.id)}" style="--c:${h.色}"><span class="dot"></span>${escapeHtml(h.名前)}${bad}</button>`;
    }).join('');
    return `<div class="filter">${chips}<button class="chip-all" data-all="1">全部</button></div>`;
}

function eventHtml(e, today, withDate = true) {
    const past = isPast(e.日付, today) ? ' past' : '';
    return `<div class="event${past}" style="--c:${e._color}">${withDate ? `<div class="event-date">${escapeHtml(e.日付)}</div>` : ''}<div class="event-body">
      <div><span class="hobby-tag">${escapeHtml(e._name)}</span><span class="badge">${escapeHtml(e.種別)}</span>${e.確度 ? `<span class="badge">${escapeHtml(e.確度)}</span>` : ''}${escapeHtml(e.題)}</div>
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
    if (!calMonth) calMonth = today.slice(0, 7);
    const [y, m] = calMonth.split('-').map(Number);
    const first = new Date(y, m - 1, 1).getDay();
    const days = new Date(y, m, 0).getDate();
    let cells = ['日', '月', '火', '水', '木', '金', '土'].map(w => `<div class="cal-h">${w}</div>`).join('');
    for (let i = 0; i < first; i++) cells += '<div class="cal-blank"></div>';
    for (let d = 1; d <= days; d++) {
        const ds = `${calMonth}-${String(d).padStart(2, '0')}`;
        const es = events.filter(e => e.日付 === ds);
        const cls = ['cal-d'];
        if (ds === today) cls.push('today');
        if (ds === selectedDay) cls.push('selected');
        if (es.length) cls.push('has');
        // 予定のある日は、最初の予定の趣味の色を薄く敷く
        const style = es.length ? ` style="--c:${es[0]._color}"` : '';
        const items = es.map(e => `<span class="cal-e" style="--c:${e._color}" title="${escapeHtml(e._name + '：' + e.題)}"><span class="dot"></span><span class="cal-t">${escapeHtml(e.題)}</span></span>`).join('');
        cells += `<button class="${cls.join(' ')}" data-day="${ds}"${style}><span class="cal-n">${d}</span><span class="cal-es">${items}</span></button>`;
    }
    const undated = events.filter(e => e.日付 === calMonth);
    return `<div class="cal-nav"><button data-cal="-1">前の月</button><strong>${y}年${m}月</strong><button data-cal="1">次の月</button><button data-cal="0">今月</button></div>
      <div class="cal">${cells}</div>
      ${renderDayDetail(events, today)}
      ${undated.length ? `<div class="cal-undated"><p class="sub">日が未定（${y}年${m}月）</p>${undated.map(e => eventHtml(e, today, false)).join('')}</div>` : ''}`;
}

function renderDayDetail(events, today) {
    if (!selectedDay || selectedDay.slice(0, 7) !== calMonth) return '';
    const es = events.filter(e => e.日付 === selectedDay);
    const [, mm, dd] = selectedDay.split('-').map(Number);
    return `<div class="day-detail"><h3>${mm}月${dd}日の予定</h3>
      ${es.map(e => eventHtml(e, today, false)).join('') || '<p class="sub">予定はありません。</p>'}</div>`;
}

function renderFreshness(d) {
    const days = daysSince(d['更新日']);
    const when = `<p class="sub">更新日：${escapeHtml(d['更新日'] || '不明')}${days !== null ? `（${days}日前）` : ''}</p>`;
    if (days === null || days > STALE_DAYS) {
        return `<div class="notice">データが古いかもしれません（更新日から${days === null ? '日数不明' : days + '日'}）。情報部に更新を頼んでください。</div>` + when;
    }
    return when;
}

function renderCards(d) {
    const cards = d['サマリー'] || [];
    if (!cards.length) return '';
    return `<div class="cards">${cards.map(c => `
      <div class="card"><div class="card-label">${escapeHtml(c.見出し)}</div>
      <div class="card-value">${escapeHtml(c.値)}</div>
      <div class="card-note">${escapeHtml(c.補足)}</div></div>`).join('')}</div>`;
}

function renderSources(d) {
    const src = (d['出典'] || []).map(s => {
        const url = safeUrl(s.URL);
        return `<li>${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(s.名前)}</a>` : escapeHtml(s.名前)}（確認日：${escapeHtml(s.確認日)}）</li>`;
    }).join('');
    const unk = (d['未確認'] || []).map(t => `<li>${escapeHtml(t)}</li>`).join('');
    return `<details class="sources"><summary>出典と未確認</summary>
      <ul>${src || '<li>出典なし</li>'}</ul>
      ${unk ? `<p class="sub" style="margin-top:8px">未確認</p><ul>${unk}</ul>` : ''}</details>`;
}

// カレンダーの下に、フィルターで選んだ趣味ごとのサマリー・更新日・出典
function renderHobbySections() {
    return shownHobbies().map(h => {
        const d = dataById[h.id];
        return `<section class="panel hobby-sec" style="--c:${h.色}">
          <h2><span class="dot"></span>${escapeHtml(d['趣味名'] || h.名前)}</h2>
          ${renderFreshness(d)}${renderCards(d)}${renderSources(d)}</section>`;
    }).join('');
}

function render() {
    if (!hobbies.length) {
        hubView.innerHTML = '<div class="panel"><p class="sub">趣味のデータがまだありません。</p></div>';
        return;
    }
    const today = todayStr();
    const events = collectEvents();
    hubView.innerHTML = `${renderFilter()}
      <div class="panel"><div class="panel-head"><h2>日程</h2>
        <div class="seg"><button data-mode="cal" class="${viewMode === 'cal' ? 'active' : ''}">カレンダー</button><button data-mode="list" class="${viewMode === 'list' ? 'active' : ''}">一覧</button></div></div>
        ${viewMode === 'cal' ? renderCalendar(events, today) : renderList(events, today)}</div>
      ${renderHobbySections() || '<div class="panel"><p class="sub">フィルターで趣味を選んでください。</p></div>'}`;

    hubView.querySelectorAll('[data-hobby]').forEach(b => b.addEventListener('click', () => {
        const id = b.dataset.hobby;
        if (hidden.has(id)) hidden.delete(id); else hidden.add(id);
        saveHidden([...hidden]);
        render();
    }));
    hubView.querySelector('[data-all]')?.addEventListener('click', () => { hidden.clear(); saveHidden([]); render(); });
    hubView.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { viewMode = b.dataset.mode; render(); }));
    hubView.querySelectorAll('[data-cal]').forEach(b => b.addEventListener('click', () => {
        const n = Number(b.dataset.cal);
        calMonth = n === 0 ? today.slice(0, 7) : shiftMonth(calMonth, n);
        render();
    }));
    hubView.querySelectorAll('[data-day]').forEach(b => b.addEventListener('click', () => {
        selectedDay = selectedDay === b.dataset.day ? null : b.dataset.day;
        render();
        hubView.querySelector('.day-detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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
