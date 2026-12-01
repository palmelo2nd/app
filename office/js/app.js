// [OF-VIEW] 機能の記号（資料はoffice/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// オフィス（2026-11-30、brain #-186）。各部署の会話の状態を、オフィスの絵の人物の動きで見る読み取り専用のアプリ。
// データは app_data/office/status.json（PCの定期処理 tools/office_status.py が1分ごとに書く）。
// 仕様：office/lab/works/261130_オフィスの作業風景アニメーション.md
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { fetchFile } from './modules/github.js?v=2';
import { loadToken, saveToken, loadCache, saveCache } from './modules/storage.js?v=2';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
const REPO = (() => { try { return localStorage.getItem('app_data_repo') || 'app_data'; } catch { return 'app_data'; } })();
const STATUS_PATH = 'office/status.json';
const RELOAD_SEC = 10;      // 読み直しの間隔（見えているあいだ1時間360回まで。トークン付きの上限5000回/時に収まる。2026-12-02、brain #-241）
const STALE_MIN = 30;       // 更新時刻がこれより古ければ「PCの更新が止まっています」
const MAX_PEOPLE = 3;       // 1つの席に描く人数（4人目からは「+n」）

// 席の並び（2列×4行）。色は人物の服の色
const DEPTS = [
    { name: '秘書',       color: '#c2185b' },
    { name: '管理部',     color: '#5d4037' },
    { name: 'システム部', color: '#2f6fed' },
    { name: '設計部',     color: '#00897b' },
    { name: '編集部',     color: '#ef6c00' },
    { name: '情報部',     color: '#6a1b9a' },
    { name: '研究室',     color: '#2e7d32' },
    { name: '企画部',     color: '#f9a825' },
];
const STATE_LABEL = { '送信済み': '作業中', '待ち': '順番待ち', '保留': '保留（ご本人への質問など）', '取りまとめ': '取りまとめ中' };

let status = null;      // { 更新, 依頼: [...] }
let offline = false;
let selected = null;    // { dept, idx } 押した人物（idx=null は席の全員）

const view = document.getElementById('office-view');

function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function getToken() { return document.querySelector('.js-token-input')?.value.trim() || ''; }
function setNetworkStatus(html) { const el = document.getElementById('network-status-top'); if (el) el.innerHTML = html; }
function shortTime(iso) {
    const m = /^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(iso || '');
    return m ? `${m[1]}/${m[2]} ${m[3]}` : (iso || '');
}
function minutesSince(iso) {
    const t = Date.parse(iso);   // 「2026-11-30T16:45」はその端末の時刻として読む（PCと同じ日本時間の前提）
    return Number.isNaN(t) ? null : Math.floor((Date.now() - t) / 60000);
}

// ===== 読み込み =====

async function load(token, silent = false) {
    if (!token) { if (!silent) alert('トークンを入力してください'); return; }
    try {
        const { content } = await fetchFile(token, OWNER, REPO, STATUS_PATH);
        status = JSON.parse(content);
        saveCache(content);
        offline = false;
        setNetworkStatus('<span class="status-badge online-badge">オンライン（最新）</span>');
    } catch (error) {
        const cached = loadCache();
        if (cached && error.status === undefined) {
            status = JSON.parse(cached);
            offline = true;
            setNetworkStatus('<span class="status-badge offline-badge">オフライン（前回の内容）</span>');
        } else {
            console.error(error);
            setNetworkStatus('<span class="status-badge error-badge">読み込み失敗</span>');
            if (!silent) alert(`読み込みに失敗しました（${error.message}）。トークンが「${OWNER}/${REPO}」を読めるか確認してください。`);
            return;
        }
    }
    render();
}

// ===== 絵（SVG） =====

const CELL_W = 180, CELL_H = 120, TOP = 74;
const SEAT_X = [82, 54, 110];     // 座る人の位置（席の左端から）
const STAND_X = [160, 18];        // 立って待つ人の位置

function seatedPerson(px, deskTop, color, item, key) {
    const working = item.状態 === '送信済み' || item.状態 === '取りまとめ';
    const hold = item.状態 === '保留';
    return `<g class="person" data-key="${key}" tabindex="0" role="button" aria-label="${escapeHtml(item.部署)} ${escapeHtml(item.案件)}">
      <rect x="${px - 16}" y="${deskTop - 46}" width="32" height="60" fill="transparent"/>
      <rect x="${px - 12}" y="${deskTop - 22}" width="24" height="24" rx="8" fill="${color}"/>
      <circle cx="${px}" cy="${deskTop - 30}" r="9" fill="#f5d0b0"/>
      <path d="M${px - 9} ${deskTop - 32} a9 9 0 0 1 18 0 q-9 -5 -18 0z" fill="#3e2c23"/>
      <rect x="${px - 10}" y="${deskTop - 12}" width="20" height="13" rx="2" fill="#8a94a6"/>
      <circle class="led${working ? ' blink' : ''}" cx="${px}" cy="${deskTop - 6}" r="1.6" fill="${working ? '#7CFC9A' : '#cfd6e0'}"/>
      <circle class="${working ? 'hand-l' : ''}" cx="${px - 8}" cy="${deskTop + 4}" r="3" fill="#f5d0b0"/>
      <circle class="${working ? 'hand-r' : ''}" cx="${px + 8}" cy="${deskTop + 4}" r="3" fill="#f5d0b0"/>
      ${hold ? bubble(px + 10, deskTop - 52) : ''}
    </g>`;
}

function standingPerson(px, floorY, color, item, key) {
    return `<g class="person" data-key="${key}" tabindex="0" role="button" aria-label="${escapeHtml(item.部署)} ${escapeHtml(item.案件)}">
      <rect x="${px - 14}" y="${floorY - 66}" width="28" height="68" fill="transparent"/>
      <g class="sway">
        <rect x="${px - 7}" y="${floorY - 18}" width="5" height="18" rx="2" fill="#3b4252"/>
        <rect x="${px + 2}" y="${floorY - 18}" width="5" height="18" rx="2" fill="#3b4252"/>
        <rect x="${px - 10}" y="${floorY - 44}" width="20" height="28" rx="7" fill="${color}"/>
        <circle cx="${px}" cy="${floorY - 52}" r="9" fill="#f5d0b0"/>
        <path d="M${px - 9} ${floorY - 54} a9 9 0 0 1 18 0 q-9 -5 -18 0z" fill="#3e2c23"/>
      </g>
      ${item.状態 === '保留' ? bubble(px + 10, floorY - 74) : ''}
    </g>`;
}

function bubble(x, y) {
    return `<g class="bubble"><rect x="${x - 2}" y="${y - 14}" width="18" height="18" rx="9" fill="#fff" stroke="#9aa3b2"/>
      <text x="${x + 7}" y="${y}" text-anchor="middle" font-size="13" font-weight="700" fill="#c0392b">?</text></g>`;
}

function deskCell(dept, i, items) {
    const x0 = (i % 2) * CELL_W, y0 = TOP + Math.floor(i / 2) * CELL_H;
    const deskTop = y0 + 62;
    const shown = items.slice(0, MAX_PEOPLE);
    const more = items.length - shown.length;
    const seated = shown.filter(it => it.item.状態 !== '待ち');
    const standing = shown.filter(it => it.item.状態 === '待ち');
    const empty = items.length === 0;

    // 奥から順に：椅子の背 → 座る人（上半身） → 机 → ノートPC・手 → 立つ人 → 名札
    const chairs = (seated.length ? seated : [null]).map((_, n) =>
        `<rect x="${x0 + SEAT_X[n] - 17}" y="${deskTop - 40}" width="34" height="34" rx="8" fill="${empty ? '#d5dae3' : '#59606e'}"/>`).join('');
    const people = seated.map((it, n) => seatedPerson(x0 + SEAT_X[n], deskTop, dept.color, it.item, it.key)).join('');
    const stand = standing.map((it, n) => standingPerson(x0 + STAND_X[n], deskTop + 32, dept.color, it.item, it.key)).join('');
    return `<g class="cell">
      ${chairs}
      <g class="desk" data-dept="${escapeHtml(dept.name)}">
        <rect x="${x0 + 26}" y="${deskTop}" width="112" height="10" rx="3" fill="#b08154"/>
        <rect x="${x0 + 30}" y="${deskTop + 10}" width="104" height="22" fill="#9a6d43"/>
      </g>
      ${people}
      ${stand}
      <text x="${x0 + 82}" y="${deskTop + 48}" text-anchor="middle" font-size="12" font-weight="600" fill="${empty ? '#9aa3b2' : '#1a2744'}">${escapeHtml(dept.name)}${items.length ? `（${items.length}）` : ''}</text>
      ${more > 0 ? `<g class="desk" data-dept="${escapeHtml(dept.name)}"><rect x="${x0 + 140}" y="${deskTop - 50}" width="30" height="18" rx="9" fill="#1a2744"/><text x="${x0 + 155}" y="${deskTop - 37}" text-anchor="middle" font-size="11" fill="#fff">+${more}</text></g>` : ''}
    </g>`;
}

function wall() {
    const d = new Date();
    const h = (d.getHours() % 12 + d.getMinutes() / 60) * 30, m = d.getMinutes() * 6;
    const hand = (deg, len) => `<line x1="300" y1="32" x2="${300 + len * Math.sin(deg * Math.PI / 180)}" y2="${32 - len * Math.cos(deg * Math.PI / 180)}" stroke="#1a2744" stroke-width="2" stroke-linecap="round"/>`;
    return `<rect x="0" y="0" width="360" height="62" fill="#e8ecf3"/>
      <rect x="0" y="60" width="360" height="4" fill="#c9d1de"/>
      <rect x="24" y="12" width="70" height="38" rx="3" fill="#bfe0f7" stroke="#fff" stroke-width="3"/>
      <line x1="59" y1="12" x2="59" y2="50" stroke="#fff" stroke-width="3"/>
      <rect x="120" y="14" width="120" height="30" rx="4" fill="#1a2744"/>
      <text x="180" y="34" text-anchor="middle" font-size="13" fill="#fff" font-weight="600">office</text>
      <circle cx="300" cy="32" r="16" fill="#fff" stroke="#1a2744" stroke-width="2"/>
      ${hand(h, 8)}${hand(m, 12)}
      <rect x="334" y="38" width="14" height="14" rx="2" fill="#a1887f"/>
      <circle cx="341" cy="32" r="9" fill="#66bb6a"/>`;
}

function grouped() {
    const map = new Map(DEPTS.map(d => [d.name, []]));
    (status?.依頼 || []).forEach((item, k) => {
        if (!map.has(item.部署)) map.set(item.部署, []);   // 表にない部署は使わない（席が無い）
        map.get(item.部署).push({ item, key: k });
    });
    return map;
}

function officeSvg(groups) {
    const cells = DEPTS.map((d, i) => deskCell(d, i, groups.get(d.name))).join('');
    return `<svg class="office" viewBox="0 0 360 ${TOP + CELL_H * 4}" role="img" aria-label="オフィスの作業風景">
      <rect x="0" y="0" width="360" height="${TOP + CELL_H * 4}" fill="#f6efe4"/>
      ${wall()}${cells}</svg>`;
}

// ===== 表示 =====

function itemDetail(it) {
    return `<div class="detail-item">
      <div class="detail-head"><span class="dot" style="background:${(DEPTS.find(d => d.name === it.部署) || {}).color || '#999'}"></span>
        <strong>${escapeHtml(it.部署)}</strong><span class="badge state-${escapeHtml(it.状態)}">${escapeHtml(STATE_LABEL[it.状態] || it.状態)}</span></div>
      <dl>
        <dt>案件</dt><dd>${escapeHtml(it.案件)}${it.brain && it.brain !== it.案件 ? `（依頼 ${escapeHtml(it.brain)}）` : ''}</dd>
        <dt>件名</dt><dd>${escapeHtml(it.件名)}</dd>
        <dt>依頼元</dt><dd>${escapeHtml(it.依頼元)}</dd>
        <dt>受付</dt><dd>${escapeHtml(shortTime(it.受付))}</dd>
      </dl></div>`;
}

function renderDetail(groups) {
    if (!selected) return '<p class="sub">人物か席を押すと、案件の情報が出ます。</p>';
    const list = groups.get(selected.dept) || [];
    const picked = selected.key === null ? list : list.filter(x => x.key === selected.key);
    if (!picked.length) return `<p class="sub">${escapeHtml(selected.dept)}はいま空いています。</p>`;
    return picked.map(x => itemDetail(x.item)).join('');
}

function renderList() {
    const items = status?.依頼 || [];
    if (!items.length) return '<p class="sub">いまの依頼はありません。</p>';
    return `<div class="rows">${items.map((it, k) => `<button class="row" data-key="${k}">
      <span class="dot" style="background:${(DEPTS.find(d => d.name === it.部署) || {}).color || '#999'}"></span>
      <span class="row-dept">${escapeHtml(it.部署)}</span>
      <span class="row-title">${escapeHtml(it.案件)} ${escapeHtml(it.件名)}</span>
      <span class="badge state-${escapeHtml(it.状態)}">${escapeHtml(STATE_LABEL[it.状態]?.replace(/（.*）/, '') || it.状態)}</span></button>`).join('')}</div>`;
}

function render() {
    if (!status) return;
    const groups = grouped();
    const age = minutesSince(status.更新);
    const stale = age === null || age > STALE_MIN;
    view.innerHTML = `
      ${stale ? `<div class="notice">PCの更新が止まっています（最終：${escapeHtml(shortTime(status.更新))}）。PCが起動しているか確かめてください。</div>` : ''}
      <div class="stage">${officeSvg(groups)}</div>
      <p class="sub legend">更新：${escapeHtml(shortTime(status.更新))}${offline ? '（前回の内容）' : ''}　座って手が動く＝作業中／横で立つ＝順番待ち／「?」＝保留</p>
      <div class="panel" id="detail">${renderDetail(groups)}</div>
      <details class="panel"><summary>いまの依頼の一覧（${(status.依頼 || []).length}件）</summary>${renderList()}</details>`;

    const pick = (dept, key) => { selected = { dept, key }; document.getElementById('detail').innerHTML = renderDetail(groups); };
    view.querySelectorAll('.person').forEach(el => {
        const k = Number(el.dataset.key);
        const handler = (e) => { e.stopPropagation(); pick(status.依頼[k].部署, k); };
        el.addEventListener('click', handler);
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') handler(e); });
    });
    view.querySelectorAll('.desk').forEach(el => el.addEventListener('click', () => pick(el.dataset.dept, null)));
    view.querySelectorAll('.row').forEach(el => el.addEventListener('click', () => {
        const k = Number(el.dataset.key); pick(status.依頼[k].部署, k);
        document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }));
}

// ===== 上のバー =====

document.querySelectorAll('.js-load-btn').forEach(btn => btn.addEventListener('click', () => load(getToken())));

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
            await Promise.all(keys.filter(k => k.startsWith('office-')).map(k => caches.delete(k)));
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

// ===== 初期化と10秒ごとの読み直し =====

document.addEventListener('DOMContentLoaded', () => {
    const saved = loadToken();
    if (saved) {
        document.querySelector('.js-token-input').value = saved;
        load(saved, true);
    } else {
        view.innerHTML = '<div class="panel"><p class="sub">トークンを入れて「読込」を押してください。</p></div>';
    }
    setInterval(() => {
        const token = getToken();
        if (token && document.visibilityState === 'visible') load(token, true);
    }, RELOAD_SEC * 1000);
    document.addEventListener('visibilitychange', () => {
        const token = getToken();
        if (token && document.visibilityState === 'visible') load(token, true);
    });
});
