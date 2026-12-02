// [OF-VIEW] 機能の記号（資料はoffice/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// [OF-PORTAL] 社長と秘書の席・掲示板・書類ケース・未決ボックス（2026-12-02、brain #-254）
// オフィス（2026-11-30、brain #-186）。各部署の会話の状態を、オフィスの絵の人物の動きで見る読み取り専用のアプリ。
// データは app_data/office/status.json と portal.json（どちらもPCの定期処理 tools/office_status.py が書く）。
// 仕様：office/lab/works/261130_オフィスの作業風景アニメーション.md
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { fetchFile } from './modules/github.js?v=3';
import { loadToken, saveToken, loadCache, saveCache, loadPortalCache, savePortalCache } from './modules/storage.js?v=3';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
const REPO = (() => { try { return localStorage.getItem('app_data_repo') || 'app_data'; } catch { return 'app_data'; } })();
const STATUS_PATH = 'office/status.json';
const PORTAL_PATH = 'office/portal.json';
const RELOAD_SEC = 10;      // 読み直しの間隔（見えているあいだ1時間360回まで。トークン付きの上限5000回/時に収まる。2026-12-02、brain #-241）
const STALE_MIN = 30;       // 更新時刻がこれより古ければ「PCの更新が止まっています」
const MAX_PEOPLE = 3;       // 1つの席に描く人数（4人目からは「+n」）

// 部署の色（人物の服の色）。秘書は上の段（社長の隣）、ほかは下の2列×4行の席（8つ目は本棚）
const SECRETARY = { name: '秘書', color: '#c2185b' };
const DEPTS = [
    { name: '管理部',     color: '#5d4037' },
    { name: 'システム部', color: '#2f6fed' },
    { name: '設計部',     color: '#00897b' },
    { name: '編集部',     color: '#ef6c00' },
    { name: '情報部',     color: '#6a1b9a' },
    { name: '研究室',     color: '#2e7d32' },
    { name: '企画部',     color: '#f9a825' },
];
const ALL_DEPTS = [SECRETARY, ...DEPTS];
const BOSS_COLOR = '#37474f';
const STATE_LABEL = { '送信済み': '作業中', '待ち': '順番待ち', '保留': '保留（ご本人への質問など）', '取りまとめ': '取りまとめ中' };
const VIEW_TITLE = { board: '掲示板', case: '書類ケース（やりたいこと）', inbox: '未決ボックス（判断待ち）' };

let status = null;      // { 更新, 依頼: [...] }
let portal = null;      // { 更新, 天気, チャレンジ, やりたいこと, 判断待ち }（まだ届いていなければ null）
let offline = false;
let selected = null;    // { dept, key } 押した人物（key=null は席の全員）／{ view: 'board'|'case'|'inbox' }
let lastRaw = '';       // 前回描いたデータ（変わらなければ描き直さない）
let lastMinute = '';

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
function shortDate(ymd) {
    const m = /^\d{4}-(\d{2})-(\d{2})/.exec(ymd || '');
    return m ? `${m[1]}/${m[2]}` : (ymd || '');
}
function todayYmd() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function minutesSince(iso) {
    const t = Date.parse(iso);   // 「2026-11-30T16:45」はその端末の時刻として読む（PCと同じ日本時間の前提）
    return Number.isNaN(t) ? null : Math.floor((Date.now() - t) / 60000);
}
function deptColor(name) { return (ALL_DEPTS.find(d => d.name === name) || {}).color || '#999'; }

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
    await loadPortal(token);
    render();
}

// ポータルは、届いていなくても（PCの処理が新しくなる前は404）オフィスの絵はそのまま出す
async function loadPortal(token) {
    if (offline) { const c = loadPortalCache(); if (c) portal = JSON.parse(c); return; }
    try {
        const { content } = await fetchFile(token, OWNER, REPO, PORTAL_PATH);
        portal = JSON.parse(content);
        savePortalCache(content);
    } catch (error) {
        if (error.status === 404) { portal = null; return; }
        const c = loadPortalCache();
        if (c) portal = JSON.parse(c);
        console.warn('portal.json を読めませんでした', error);
    }
}

// ===== 絵（SVG） =====

const W = 360, CELL_W = 180, CELL_H = 120, TOP = 74;
const GRID_TOP = TOP + CELL_H;    // 下の席の始まり（上の段は社長と秘書）
const SEAT_X = [82, 54, 110];     // 座る人の位置（席の左端から）
const STAND_X = [160, 18];        // 立って待つ人の位置

function seatedBody(px, deskTop, color, working) {
    return `<rect x="${px - 16}" y="${deskTop - 46}" width="32" height="60" fill="transparent"/>
      <rect x="${px - 12}" y="${deskTop - 22}" width="24" height="24" rx="8" fill="${color}"/>
      <circle cx="${px}" cy="${deskTop - 30}" r="9" fill="#f5d0b0"/>
      <path d="M${px - 9} ${deskTop - 32} a9 9 0 0 1 18 0 q-9 -5 -18 0z" fill="#3e2c23"/>
      <rect x="${px - 10}" y="${deskTop - 12}" width="20" height="13" rx="2" fill="#8a94a6"/>
      <circle class="led${working ? ' blink' : ''}" cx="${px}" cy="${deskTop - 6}" r="1.6" fill="${working ? '#7CFC9A' : '#cfd6e0'}"/>
      <circle class="${working ? 'hand-l' : ''}" cx="${px - 8}" cy="${deskTop + 4}" r="3" fill="#f5d0b0"/>
      <circle class="${working ? 'hand-r' : ''}" cx="${px + 8}" cy="${deskTop + 4}" r="3" fill="#f5d0b0"/>`;
}

function seatedPerson(px, deskTop, color, item, key) {
    const working = item.状態 === '送信済み' || item.状態 === '取りまとめ';
    return `<g class="person" data-key="${key}" data-dept="${escapeHtml(item.部署)}" tabindex="0" role="button" aria-label="${escapeHtml(item.部署)} ${escapeHtml(item.案件)}">
      ${seatedBody(px, deskTop, color, working)}
      ${item.状態 === '保留' ? bubble(px + 10, deskTop - 52) : ''}
    </g>`;
}

// 依頼のないときも席にいる人（秘書）。押すとその部署の情報（空き）を出す
function idlePerson(px, deskTop, color, dept) {
    return `<g class="person" data-dept="${escapeHtml(dept)}" tabindex="0" role="button" aria-label="${escapeHtml(dept)}（待機中）">
      ${seatedBody(px, deskTop, color, false)}
    </g>`;
}

function standingPerson(px, floorY, color, item, key) {
    return `<g class="person" data-key="${key}" data-dept="${escapeHtml(item.部署)}" tabindex="0" role="button" aria-label="${escapeHtml(item.部署)} ${escapeHtml(item.案件)}">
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

function deskCell(dept, x0, y0, items, alwaysThere = false) {
    const deskTop = y0 + 62;
    const shown = items.slice(0, MAX_PEOPLE);
    const more = items.length - shown.length;
    const seated = shown.filter(it => it.item.状態 !== '待ち');
    const standing = shown.filter(it => it.item.状態 === '待ち');
    const empty = items.length === 0 && !alwaysThere;
    const idle = alwaysThere && seated.length === 0;

    // 奥から順に：椅子の背 → 座る人（上半身） → 机 → ノートPC・手 → 立つ人 → 名札
    const chairs = (seated.length ? seated : [null]).map((_, n) =>
        `<rect x="${x0 + SEAT_X[n] - 17}" y="${deskTop - 40}" width="34" height="34" rx="8" fill="${empty ? '#d5dae3' : '#59606e'}"/>`).join('');
    const people = idle ? idlePerson(x0 + SEAT_X[0], deskTop, dept.color, dept.name)
        : seated.map((it, n) => seatedPerson(x0 + SEAT_X[n], deskTop, dept.color, it.item, it.key)).join('');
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

// 社長の席：机の左に書類ケース（やりたいこと）、右に未決ボックス（判断待ち）
function bossCell() {
    const x0 = 0, deskTop = TOP + 62;
    const waiting = portal?.判断待ち?.length || 0;
    const papers = Math.min(waiting, 5);
    const stack = Array.from({ length: papers }, (_, n) =>
        `<rect x="${x0 + 141}" y="${deskTop - 6 - n * 3}" width="26" height="3" fill="#fff" stroke="#c9d1de" stroke-width=".6"/>`).join('');
    return `<g class="cell">
      <rect x="${x0 + 65}" y="${deskTop - 42}" width="34" height="36" rx="8" fill="#3b2f2a"/>
      <g class="boss" tabindex="0" role="button" aria-label="社長（判断待ちを見る）" data-view="inbox">
        ${seatedBody(x0 + 82, deskTop, BOSS_COLOR, false)}
        <path d="M${x0 + 82} ${deskTop - 21} l-3 6 l3 7 l3 -7z" fill="#c0392b"/>
      </g>
      <rect x="${x0 + 10}" y="${deskTop}" width="164" height="10" rx="3" fill="#7b4f2c"/>
      <rect x="${x0 + 14}" y="${deskTop + 10}" width="156" height="22" fill="#6a4426"/>
      <g class="prop" tabindex="0" role="button" aria-label="書類ケース（やりたいこと）" data-view="case">
        <rect x="${x0 + 10}" y="${deskTop - 34}" width="40" height="36" fill="transparent"/>
        <rect x="${x0 + 16}" y="${deskTop - 26}" width="10" height="26" rx="1" fill="#2f6fed"/>
        <rect x="${x0 + 27}" y="${deskTop - 30}" width="10" height="30" rx="1" fill="#00897b"/>
        <rect x="${x0 + 38}" y="${deskTop - 24}" width="10" height="24" rx="1" fill="#ef6c00"/>
        <rect x="${x0 + 14}" y="${deskTop - 8}" width="36" height="8" rx="1" fill="#455a64"/>
      </g>
      <g class="prop" tabindex="0" role="button" aria-label="未決ボックス（判断待ち${waiting}件）" data-view="inbox">
        <rect x="${x0 + 132}" y="${deskTop - 36}" width="44" height="38" fill="transparent"/>
        ${stack}
        <path d="M${x0 + 136} ${deskTop - 10} h36 l-3 10 h-30z" fill="#8d6e63"/>
        ${waiting ? `<circle cx="${x0 + 172}" cy="${deskTop - 26}" r="8" fill="#c0392b"/><text x="${x0 + 172}" y="${deskTop - 22.5}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${waiting > 99 ? '99+' : waiting}</text>` : ''}
      </g>
      <text x="${x0 + 82}" y="${deskTop + 48}" text-anchor="middle" font-size="12" font-weight="600" fill="#1a2744">社長</text>
    </g>`;
}

// 8つ目の席の場所は本棚（いまは飾り。未読の本棚は#-112の2回目以降）
function shelfCell(x0, y0) {
    const books = ['#c0392b', '#2f6fed', '#f9a825', '#00897b', '#6a1b9a', '#ef6c00', '#5d4037'];
    const row = (y) => books.map((c, n) => `<rect x="${x0 + 48 + n * 12}" y="${y}" width="9" height="20" rx="1" fill="${c}"/>`).join('');
    return `<g class="cell">
      <rect x="${x0 + 40}" y="${y0 + 14}" width="100" height="84" rx="3" fill="#8d6e63"/>
      <rect x="${x0 + 44}" y="${y0 + 18}" width="92" height="76" fill="#efe3d3"/>
      <rect x="${x0 + 44}" y="${y0 + 54}" width="92" height="4" fill="#8d6e63"/>
      ${row(y0 + 33)}${row(y0 + 72)}
      <text x="${x0 + 90}" y="${y0 + 110}" text-anchor="middle" font-size="12" font-weight="600" fill="#9aa3b2">本棚</text>
    </g>`;
}

function wall() {
    const d = new Date();
    const h = (d.getHours() % 12 + d.getMinutes() / 60) * 30, m = d.getMinutes() * 6;
    const hand = (deg, len) => `<line x1="300" y1="32" x2="${300 + len * Math.sin(deg * Math.PI / 180)}" y2="${32 - len * Math.cos(deg * Math.PI / 180)}" stroke="#1a2744" stroke-width="2" stroke-linecap="round"/>`;
    const fresh = portal?.天気?.日付 === todayYmd();
    return `<rect x="0" y="0" width="${W}" height="62" fill="#e8ecf3"/>
      <rect x="0" y="60" width="${W}" height="4" fill="#c9d1de"/>
      <rect x="24" y="12" width="70" height="38" rx="3" fill="#bfe0f7" stroke="#fff" stroke-width="3"/>
      <line x1="59" y1="12" x2="59" y2="50" stroke="#fff" stroke-width="3"/>
      <g class="prop" tabindex="0" role="button" aria-label="掲示板（天気・チャレンジ）" data-view="board">
        <rect x="116" y="8" width="128" height="46" rx="4" fill="#c49a6c" stroke="#7b4f2c" stroke-width="3"/>
        <rect x="124" y="14" width="34" height="26" fill="#fff8c4" transform="rotate(-4 141 27)"/>
        <circle cx="141" cy="25" r="5" fill="#f9a825"/>
        <rect x="164" y="15" width="34" height="30" fill="#fff"/>
        <line x1="168" y1="22" x2="194" y2="22" stroke="#9aa3b2" stroke-width="2"/>
        <line x1="168" y1="29" x2="190" y2="29" stroke="#9aa3b2" stroke-width="2"/>
        <line x1="168" y1="36" x2="192" y2="36" stroke="#9aa3b2" stroke-width="2"/>
        <rect x="204" y="14" width="32" height="24" fill="#d9f0dc" transform="rotate(5 220 26)"/>
        <text x="220" y="31" text-anchor="middle" font-size="10" font-weight="700" fill="#2e7d32">${escapeHtml(portal?.チャレンジ?.累計pt || '')}${portal?.チャレンジ?.累計pt ? 'pt' : ''}</text>
        ${fresh ? '' : '<circle cx="240" cy="12" r="4" fill="#9aa3b2"/>'}
      </g>
      <circle cx="300" cy="32" r="16" fill="#fff" stroke="#1a2744" stroke-width="2"/>
      ${hand(h, 8)}${hand(m, 12)}
      <rect x="334" y="38" width="14" height="14" rx="2" fill="#a1887f"/>
      <circle cx="341" cy="32" r="9" fill="#66bb6a"/>`;
}

function grouped() {
    const map = new Map(ALL_DEPTS.map(d => [d.name, []]));
    (status?.依頼 || []).forEach((item, k) => {
        if (!map.has(item.部署)) map.set(item.部署, []);   // 表にない部署は使わない（席が無い）
        map.get(item.部署).push({ item, key: k });
    });
    return map;
}

function officeSvg(groups) {
    const H = GRID_TOP + CELL_H * 4;
    const cells = DEPTS.map((d, i) => deskCell(d, (i % 2) * CELL_W, GRID_TOP + Math.floor(i / 2) * CELL_H, groups.get(d.name))).join('');
    return `<svg class="office" viewBox="0 0 ${W} ${H}" role="img" aria-label="オフィスの作業風景">
      <rect x="0" y="0" width="${W}" height="${H}" fill="#f6efe4"/>
      <rect x="0" y="${TOP - 10}" width="${W}" height="${CELL_H + 6}" fill="#efe2cf"/>
      ${wall()}
      ${bossCell()}
      ${deskCell(SECRETARY, CELL_W, TOP, groups.get(SECRETARY.name), true)}
      ${cells}
      ${shelfCell(CELL_W, GRID_TOP + CELL_H * 3)}</svg>`;
}

// ===== 簡単なMarkdownの表示（天気・やりたいこと用。見出し・太字・箇条書き・表・リンクだけ） =====

function mdInline(s) {
    return escapeHtml(s)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(https?:\/\/[^\s<）)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}

function mdToHtml(text) {
    const lines = String(text || '').split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*\|/.test(line)) {          // 表（2行目の区切りは飛ばす）
            const rows = [];
            while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
            i--;
            const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => mdInline(c.trim()));
            const body = rows.filter((r, n) => !(n === 1 && /^[\s|:-]+$/.test(r)));
            const [head, ...rest] = body;
            out.push(`<div class="md-table"><table><thead><tr>${cells(head).map(c => `<th>${c}</th>`).join('')}</tr></thead>
              <tbody>${rest.map(r => `<tr>${cells(r).map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
            continue;
        }
        let m;
        if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) { out.push(`<h4 class="md-h">${mdInline(m[2])}</h4>`); continue; }
        if ((m = /^(\s*)[-*]\s+(.*)$/.exec(line))) {
            const level = Math.floor(m[1].replace(/\t/g, '  ').length / 2);
            out.push(`<div class="md-li" style="padding-left:${12 + level * 14}px">${mdInline(m[2])}</div>`);
            continue;
        }
        if (!line.trim()) { out.push('<div class="md-gap"></div>'); continue; }
        out.push(`<p class="md-p">${mdInline(line)}</p>`);
    }
    return out.join('');
}

// ===== 掲示板・書類ケース・未決ボックス =====

const notYet = '<p class="sub">PCからまだ届いていません（PCの定期処理が新しくなると、1分ほどで出ます）。</p>';

function renderBoard() {
    if (!portal) return notYet;
    const w = portal.天気;
    const weather = w ? `<details class="sec" data-keep="weather" open><summary>今日の天気${w.日付 !== todayYmd() ? `<span class="sub">（${escapeHtml(shortDate(w.日付))}の内容）</span>` : ''}</summary>
        <div class="md">${mdToHtml(w.本文)}</div></details>` : '<p class="sub">天気のファイルがまだありません。</p>';
    return weather + renderChallenge(portal.チャレンジ);
}

function renderChallenge(c) {
    if (!c) return '<p class="sub">チャレンジの記録が読めませんでした。</p>';
    const mark = { '1': ['done', 'できた'], '0': ['miss', 'できなかった'], '': ['blank', '未記入'] };
    const days = (c.記録 || []).map((r, n) => {
        const vals = r.値 || [];
        const target = vals.filter(v => v !== '-');
        const done = target.filter(v => v === '1').length;
        const blank = target.filter(v => v === '').length;
        const chips = (c.項目 || []).map((name, k) => {
            const v = vals[k] ?? '';
            if (v === '-') return '';
            const [cls, label] = mark[v] || ['blank', v];
            return `<span class="chip chip-${cls}" title="${escapeHtml(label)}">${escapeHtml(name)}</span>`;
        }).join('');
        const add = r.追加pt ? `${Number(r.追加pt) > 0 ? '+' : ''}${escapeHtml(r.追加pt)}pt` : '';
        return `<details class="day" data-keep="day-${escapeHtml(r.日付)}"${n === 0 ? ' open' : ''}>
          <summary><span class="day-date">${escapeHtml(shortDate(r.日付))}</span>
            <span class="day-score">${done}/${target.length}</span>
            ${blank ? `<span class="sub">未記入${blank}</span>` : ''}
            <span class="day-pt">${add}${r.累計pt ? `（累計${escapeHtml(r.累計pt)}）` : ''}</span></summary>
          <div class="chips">${chips}</div>
          ${r.メモ ? `<p class="sub">${escapeHtml(r.メモ)}</p>` : ''}</details>`;
    }).join('');
    return `<details class="sec" data-keep="challenge" open><summary>チャレンジ<span class="sub">　累計${escapeHtml(c.累計pt || '-')}pt（${escapeHtml(shortDate(c.累計の日付))}まで）</span></summary>
      <p class="sub legend-chips"><span class="chip chip-done">できた</span><span class="chip chip-miss">できなかった</span><span class="chip chip-blank">未記入</span>（対象外は出さない）</p>
      <div class="days">${days}</div></details>`;
}

function renderCase() {
    if (!portal) return notYet;
    if (!portal.やりたいこと) return '<p class="sub">やりたいことの一覧を作れませんでした（PCのerror.logを確かめてください）。</p>';
    return `<div class="md md-scroll">${mdToHtml(portal.やりたいこと)}</div>`;
}

function renderInbox() {
    if (!portal) return notYet;
    const list = portal.判断待ち || [];
    if (!list.length) return '<p class="sub">判断待ちの書類はありません。</p>';
    return `<p class="sub">台帳で保留の依頼と、workファイルでご本人待ちのもの（${list.length}件）</p>
      <div class="inbox">${list.map(x => `<div class="detail-item">
        <div class="detail-head"><span class="dot" style="background:${deptColor(x.部署)}"></span>
          <strong>${escapeHtml(x.部署)}</strong><span class="badge${x.種類 === '保留' ? ' state-保留' : ''}">${x.種類 === '保留' ? '保留' : 'work'}</span></div>
        <dl>
          <dt>案件</dt><dd>${escapeHtml(x.案件 || '-')}${x.brain && x.brain !== x.案件 ? `（依頼 ${escapeHtml(x.brain)}）` : ''}</dd>
          <dt>件名</dt><dd>${escapeHtml(x.件名)}</dd>
          <dt>待ち</dt><dd>${escapeHtml(x.待ち)}</dd>
          ${x.ファイル ? `<dt>ファイル</dt><dd class="path">${escapeHtml(x.ファイル)}</dd>` : ''}
          ${x.更新 ? `<dt>更新</dt><dd>${escapeHtml(shortDate(x.更新))}</dd>` : ''}
        </dl></div>`).join('')}</div>`;
}

// ===== 表示 =====

function itemDetail(it) {
    return `<div class="detail-item">
      <div class="detail-head"><span class="dot" style="background:${deptColor(it.部署)}"></span>
        <strong>${escapeHtml(it.部署)}</strong><span class="badge state-${escapeHtml(it.状態)}">${escapeHtml(STATE_LABEL[it.状態] || it.状態)}</span></div>
      <dl>
        <dt>案件</dt><dd>${escapeHtml(it.案件)}${it.brain && it.brain !== it.案件 ? `（依頼 ${escapeHtml(it.brain)}）` : ''}</dd>
        <dt>件名</dt><dd>${escapeHtml(it.件名)}</dd>
        <dt>依頼元</dt><dd>${escapeHtml(it.依頼元)}</dd>
        <dt>受付</dt><dd>${escapeHtml(shortTime(it.受付))}</dd>
      </dl></div>`;
}

function renderDetail(groups) {
    if (!selected) return '<p class="sub">人物か席を押すと案件の情報が、掲示板・書類ケース・未決ボックスを押すとその中身が出ます。</p>';
    if (selected.view) {
        const body = selected.view === 'board' ? renderBoard() : selected.view === 'case' ? renderCase() : renderInbox();
        return `<h3 class="panel-title">${VIEW_TITLE[selected.view]}</h3>${body}`;
    }
    const list = groups.get(selected.dept) || [];
    const picked = selected.key === null ? list : list.filter(x => x.key === selected.key);
    if (!picked.length) return `<p class="sub">${escapeHtml(selected.dept)}はいま${selected.dept === '秘書' ? '待機中です（依頼の会話はありません）' : '空いています'}。</p>`;
    return picked.map(x => itemDetail(x.item)).join('');
}

function renderList() {
    const items = status?.依頼 || [];
    if (!items.length) return '<p class="sub">いまの依頼はありません。</p>';
    return `<div class="rows">${items.map((it, k) => `<button class="row" data-key="${k}">
      <span class="dot" style="background:${deptColor(it.部署)}"></span>
      <span class="row-dept">${escapeHtml(it.部署)}</span>
      <span class="row-title">${escapeHtml(it.案件)} ${escapeHtml(it.件名)}</span>
      <span class="badge state-${escapeHtml(it.状態)}">${escapeHtml(STATE_LABEL[it.状態]?.replace(/（.*）/, '') || it.状態)}</span></button>`).join('')}</div>`;
}

function render(force = false) {
    if (!status) return;
    // 中身が同じで分も変わっていなければ描き直さない（開いた枠やスクロールが閉じないように）
    const raw = JSON.stringify([status, portal, offline]);
    const minute = new Date().toISOString().slice(0, 16);
    if (!force && raw === lastRaw && minute === lastMinute) return;
    lastRaw = raw; lastMinute = minute;

    // 開いている枠（data-keep）とスクロールを覚えておき、描き直したあと戻す
    const openState = new Map([...view.querySelectorAll('details[data-keep]')].map(d => [d.dataset.keep, d.open]));
    const scrolls = [...view.querySelectorAll('.md-scroll, .rows, .md-table, .inbox')].map(el => el.scrollTop);

    const groups = grouped();
    const age = minutesSince(status.更新);
    const stale = age === null || age > STALE_MIN;
    const waiting = portal?.判断待ち?.length || 0;
    view.innerHTML = `
      ${stale ? `<div class="notice">PCの更新が止まっています（最終：${escapeHtml(shortTime(status.更新))}）。PCが起動しているか確かめてください。</div>` : ''}
      <div class="stage">${officeSvg(groups)}</div>
      <div class="portal-btns">
        <button class="pbtn" data-view="board">掲示板</button>
        <button class="pbtn" data-view="case">書類ケース</button>
        <button class="pbtn" data-view="inbox">未決ボックス${waiting ? `<span class="count">${waiting}</span>` : ''}</button>
      </div>
      <p class="sub legend">更新：${escapeHtml(shortTime(status.更新))}${offline ? '（前回の内容）' : ''}　座って手が動く＝作業中／横で立つ＝順番待ち／「?」＝保留</p>
      <div class="panel" id="detail">${renderDetail(groups)}</div>
      <details class="panel" data-keep="list"><summary>いまの依頼の一覧（${(status.依頼 || []).length}件）</summary>${renderList()}</details>`;

    view.querySelectorAll('details[data-keep]').forEach(d => { if (openState.has(d.dataset.keep)) d.open = openState.get(d.dataset.keep); });
    view.querySelectorAll('.md-scroll, .rows, .md-table, .inbox').forEach((el, n) => { if (scrolls[n]) el.scrollTop = scrolls[n]; });

    const showDetail = (scroll) => {
        document.getElementById('detail').innerHTML = renderDetail(groups);
        view.querySelectorAll('.pbtn').forEach(b => b.classList.toggle('active', selected?.view === b.dataset.view));
        if (scroll) document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    const pick = (dept, key) => { selected = { dept, key }; showDetail(false); };
    const open = (v, scroll) => { selected = { view: v }; showDetail(scroll); };
    view.querySelectorAll('.pbtn').forEach(b => b.classList.toggle('active', selected?.view === b.dataset.view));

    const activate = (el, handler) => {
        el.addEventListener('click', handler);
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handler(e); } });
    };
    view.querySelectorAll('.person').forEach(el => activate(el, (e) => {
        e.stopPropagation();
        pick(el.dataset.dept, el.dataset.key === undefined ? null : Number(el.dataset.key));
    }));
    view.querySelectorAll('.boss, .prop').forEach(el => activate(el, (e) => { e.stopPropagation(); open(el.dataset.view, true); }));
    view.querySelectorAll('.pbtn').forEach(el => el.addEventListener('click', () => open(el.dataset.view, false)));
    view.querySelectorAll('.desk').forEach(el => el.addEventListener('click', () => pick(el.dataset.dept, null)));
    view.querySelectorAll('.row').forEach(el => el.addEventListener('click', () => {
        const k = Number(el.dataset.key); pick(status.依頼[k].部署, k);
        document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }));
}

// ===== 上のバー =====

document.querySelectorAll('.js-load-btn').forEach(btn => btn.addEventListener('click', async () => { await load(getToken()); render(true); }));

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
