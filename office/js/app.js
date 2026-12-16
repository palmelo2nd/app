// [OF-VIEW] 機能の記号（資料はoffice/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// [OF-PORTAL] 社長と秘書の席・掲示板・書類ケース・未決ボックス・本棚・お金の実績（2026-12-02、brain #-254・#-265）
// [OF-APPS] オフィスの物から各アプリを開く（2026-12-02、brain #-265）
// [OF-ASK] 書類ケースのやりたいことから秘書へ依頼する（office/依頼.json。2026-12-02、brain #-265）
// オフィス（2026-11-30、brain #-186）。各部署の会話の状態を、オフィスの絵の人物の動きで見るアプリ。
// データは app_data/office/status.json と portal.json（どちらもPCの定期処理 tools/office_status.py が書く）。
// アプリが書くのは office/依頼.json だけ（秘書への依頼）。
// 仕様：office/lab/works/261130_オフィスの作業風景アニメーション.md
// [OF-AREA] index_myの「オフィスエリア」の絵として読まれる（2026-12-14、brain #-505）。index_myが window.OFFICE_EMBED を置いてから
// このファイルを読み込む。そのときは上のバー（トークン・読込・保存・キャッシュ更新）とテキストのトグルはindex_my側のものを使い、
// ここでは絵か、テキストの節（アプリの一覧の節を除く。一覧はindex_myのもの）を出す（2026-12-16、brain #-546）。
// office/index.html はindex_myへ移るだけのページになった（同日）。単独で動く分（!EMBED）は残してあるが、今は使わない。
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { fetchFile, putFile } from './modules/github.js?v=25';
import { loadToken, saveToken, handOffToken, loadCache, saveCache, loadPortalCache, savePortalCache, loadAppsCache, saveAppsCache, loadTextMode, saveTextMode } from './modules/storage.js?v=25';

const EMBED = window.OFFICE_EMBED || null;   // [OF-AREA] index_myに組み込まれているとき { active: () => 絵を出しているか }
const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = EMBED ? null : document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
const REPO = (() => { try { return localStorage.getItem('app_data_repo') || 'app_data'; } catch { return 'app_data'; } })();
const STATUS_PATH = 'office/status.json';
const PORTAL_PATH = 'office/portal.json';
const ASK_PATH = 'office/依頼.json';
const APPS_PATH = 'index/apps.json';
const RELOAD_SEC = 10;      // 読み直しの間隔（見えているあいだ1時間360回まで。トークン付きの上限5000回/時に収まる。2026-12-02、brain #-241）
const STALE_MIN = 30;       // 更新時刻がこれより古ければ「PCの更新が止まっています」
const MAX_PEOPLE = 3;       // 1つの席に描く人数（4人目からは「+n」）
const ASK_KEEP_DAYS = 14;
const ASK_WORD = 'アプリの依頼';   // 「すぐ」のあと秘書の会話に送る一言（秘書はこれで依頼.jsonの未処理を立ち上げる。brain #-267）   // 依頼.jsonの「済み」をこの日数で消す（ファイルが育ちすぎないように）

// 部署の色（人物の服の色）。秘書は上の段（社長の隣）、管理部は入口の受付、ほかの6部署は個別の机（2列×3段、みな手前向き。brain #-274）
const SECRETARY = { name: '秘書', color: '#c2185b' };
const MANAGER = { name: '管理部', color: '#5d4037' };
const DESK_DEPTS = [   // 左上から右へ、上の段から順に並べる
    { name: 'システム部', color: '#2f6fed' },
    { name: '設計部',     color: '#00897b' },
    { name: '編集部',     color: '#ef6c00' },
    { name: '情報部',     color: '#6a1b9a' },
    { name: '企画部',     color: '#f9a825' },
    { name: '研究室',     color: '#2e7d32' },
];
const DEPTS = [MANAGER, ...DESK_DEPTS];
const ALL_DEPTS = [SECRETARY, ...DEPTS];
const BOSS_COLOR = '#37474f';
const STATE_LABEL = { '送信済み': '作業中', '待ち': '順番待ち', '保留': '保留（ご本人への質問など）', '確認待ち': '確認待ち（ご本人の確認）', '取りまとめ': '取りまとめ中' };
const VIEW_TITLE = { weather: '窓（今日の天気）', board: '掲示板', case: '書類ケース（やりたいこと）', inbox: '未決ボックス（未確認の報告書・判断待ち）', shelf: '本棚', ask: '秘書への依頼' };

// [OF-APPS] アプリと物の対応（workの論点15）。表示するアプリは app_data/index/apps.json に従う。
// 名前はindex_commonのAPPSと同じ。物の決まっていないアプリは受付の案内板に並ぶ（論点16）
const APP_NAMES = {
    brain: 'Brain', stock: 'Stock', cook: 'Cook', reading: 'Reading', memory: 'Memory', kanzi: 'Kanzi', diary: 'Diary',
    note: 'Note', typing: '文字入力', flickflock: 'ふりっくふろっく', skillmap: 'スキルマップ', opnote: '操作ノート',
    chat: 'Chat', world: 'World', japan: 'Japan', hobby: '趣味ハブ', office: 'オフィス', shogi: '将棋検討', soudan: '相談',
    bodymap: '人体マップ',
};
const APP_PLACE = {
    brain: '壁のカレンダー', reading: '本棚', stock: '金庫', note: 'ファイルキャビネット', diary: '社長の机の手帳',
    memory: '研究室の棚', kanzi: '研究室の棚', typing: '研究室の棚', chat: '秘書の机の電話', world: '壁の世界地図',
    japan: '壁の日本地図', cook: '給湯室', hobby: '休憩コーナーの将棋盤', shogi: '休憩コーナーの将棋盤',
    flickflock: 'システム部の机のモニター', office: '（このアプリ）',
};
const APP_GROUPS = {   // 1つの物から複数のアプリを開くもの
    lab: { title: '研究室の棚', ids: ['memory', 'kanzi', 'typing'] },
    rest: { title: '休憩コーナーの将棋盤', ids: ['hobby', 'shogi'] },
};

let status = null;      // { 更新, 依頼: [...], 片付け待ち: [...] }
let portal = null;      // { 更新, 天気, チャレンジ, 今日の通知, やりたいこと, 判断待ち, お金, 本棚 }（まだ届いていなければ null）
let apps = loadAppsCache();   // 表示するアプリのID（null＝まだ分からない：全部出す）
let asks = null;        // 依頼.json の中身 { 依頼: [...] }（書類ケースを開いたときに読む）
let asksSha = null;
let askMsg = '';        // 依頼のあとの知らせ
let offline = false;
let selected = null;    // { dept, key } 押した人物（key=null は席の全員）／{ view: 'board'|'case'|'inbox'|'shelf'|'apps'|'ask', ... }
let lastRaw = '';       // 前回描いたデータ（変わらなければ描き直さない）
let lastMinute = '';
let textMode = EMBED ? !!EMBED.text?.() : loadTextMode();   // テキスト表示（既定ON。brain #-296）。index_myの中では、index_myの「絵／テキスト」に従う（brain #-546）
let lastMode = null;             // 前回描いたときの表示（切り替えたら開いた枠を引き継がない）

const view = document.getElementById('office-view');

function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function getToken() { return document.querySelector('.js-token-input')?.value.trim() || (EMBED ? loadToken() || '' : ''); }
function visible() { return document.visibilityState === 'visible' && (!EMBED || EMBED.active()); }
function setNetworkStatus(html) { const el = document.getElementById('network-status-top'); if (el) el.innerHTML = html; }
function shortTime(iso) {
    const m = /^\d{4}-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(iso || '');
    return m ? `${m[1]}/${m[2]} ${m[3]}` : (iso || '');
}
function shortDate(ymd) {
    const m = /^\d{4}-(\d{2})-(\d{2})/.exec(ymd || '');
    return m ? `${m[1]}/${m[2]}` : (ymd || '');
}
function pad2(n) { return String(n).padStart(2, '0'); }
function todayYmd() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
function nowIso() {
    const d = new Date();
    return `${todayYmd()}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function minutesSince(iso) {
    const t = Date.parse(iso);   // 「2026-11-30T16:45」はその端末の時刻として読む（PCと同じ日本時間の前提）
    return Number.isNaN(t) ? null : Math.floor((Date.now() - t) / 60000);
}
function deptColor(name) { return (ALL_DEPTS.find(d => d.name === name) || {}).color || '#999'; }
function appShown(id) { return !apps || apps.includes(id); }
function appUrl(id) { return `../${id}/`; }

// ===== 読み込み =====

async function load(token, silent = false) {
    if (!token) { if (!silent) alert('トークンを入力してください'); return; }
    try {
        const { content } = await fetchFile(token, OWNER, REPO, STATUS_PATH);
        status = JSON.parse(content);
        saveCache(content);
        handOffToken(token);   // 使えたトークンを各アプリへ引き継ぐ（officeから開いたアプリで入れ直さないため）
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
    if (!offline && (!apps || !silent)) await loadApps(token);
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

// [OF-APPS] 表示するアプリ（index_myと同じapps.json）。最初と「読込」のときだけ読む
async function loadApps(token) {
    try {
        const { content } = await fetchFile(token, OWNER, REPO, APPS_PATH);
        const ids = JSON.parse(content).apps;
        if (Array.isArray(ids)) { apps = ids; saveAppsCache(ids); }
    } catch (error) {
        console.warn('apps.json を読めませんでした', error);
    }
}

// [OF-ASK] 依頼.json（無ければ空）
async function loadAsks(token) {
    try {
        const { content, sha } = await fetchFile(token, OWNER, REPO, ASK_PATH);
        asks = JSON.parse(content);
        asksSha = sha;
    } catch (error) {
        if (error.status !== 404) throw error;
        asks = { 依頼: [] };
        asksSha = null;
    }
    if (!Array.isArray(asks.依頼)) asks.依頼 = [];
}

// ===== 絵（SVG） =====
// 縦長のスマホを先に考えた1枚の絵：壁 → 社長と秘書の段 → 6部署の個別の机（2列×3段） → 棚の段 → 受付・給湯室・休憩コーナー

const W = 360, TOP = 74;
const CELL_W = 180, CELL_H = 120;   // 1部署の机の区画（上の段の社長・秘書と同じ大きさ）
const DESKS_TOP = 200;              // 6部署の机の区画の始まり
const SHELF_TOP = DESKS_TOP + CELL_H * 3;   // 本棚・キャビネット・金庫・研究室の棚の段
const LOBBY_TOP = SHELF_TOP + 122;  // 受付・給湯室・休憩コーナーの段
const H = LOBBY_TOP + 138;
const SEAT_DX = [0, -24, 24];       // 同じ席に複数いるときの並び
const STAND_DX = [44, -44];         // 立って待つ人の位置（席の中心から）

const hairPath = (px, y) => `<path d="M${px - 9} ${y - 2} a9 9 0 0 1 18 0 q-9 -5 -18 0z" fill="#3e2c23"/>`;

// こちらを向いて座る人（机の天板の高さ deskTop の奥）
function seatedBody(px, deskTop, color, working) {
    return `<rect x="${px - 16}" y="${deskTop - 46}" width="32" height="60" fill="transparent"/>
      <rect x="${px - 12}" y="${deskTop - 22}" width="24" height="24" rx="8" fill="${color}"/>
      <circle cx="${px}" cy="${deskTop - 30}" r="9" fill="#f5d0b0"/>
      ${hairPath(px, deskTop - 30)}
      <rect x="${px - 10}" y="${deskTop - 12}" width="20" height="13" rx="2" fill="#8a94a6"/>
      <circle class="led${working ? ' blink' : ''}" cx="${px}" cy="${deskTop - 6}" r="1.6" fill="${working ? '#7CFC9A' : '#cfd6e0'}"/>
      <circle class="${working ? 'hand-l' : ''}" cx="${px - 8}" cy="${deskTop + 4}" r="3" fill="#f5d0b0"/>
      <circle class="${working ? 'hand-r' : ''}" cx="${px + 8}" cy="${deskTop + 4}" r="3" fill="#f5d0b0"/>`;
}

function personAttrs(item, key) {
    return `class="person" data-key="${key}" data-dept="${escapeHtml(item.部署)}" tabindex="0" role="button" aria-label="${escapeHtml(item.部署)} ${escapeHtml(item.案件)}"`;
}
function isWorking(item) { return item.状態 === '送信済み' || item.状態 === '取りまとめ'; }
// ご本人待ち（保留・確認待ち）の人の頭上に「?」を出す（確認待ちは2026-12-06、brain #-353）
function isOwnerWait(item) { return item.状態 === '保留' || item.状態 === '確認待ち'; }

function seatedPerson(px, deskTop, color, item, key) {
    return `<g ${personAttrs(item, key)}>
      ${seatedBody(px, deskTop, color, isWorking(item))}
      ${isOwnerWait(item) ? bubble(px + 10, deskTop - 52) : ''}
    </g>`;
}

// 依頼のないときも席にいる人（秘書・管理部）。押すとその部署の情報を出す
function idlePerson(px, deskTop, color, dept, extra = '') {
    return `<g class="person" data-dept="${escapeHtml(dept)}" tabindex="0" role="button" aria-label="${escapeHtml(dept)}（待機中）">
      ${seatedBody(px, deskTop, color, false)}${extra}
    </g>`;
}

function standingPerson(px, floorY, color, item, key) {
    return `<g ${personAttrs(item, key)}>
      <rect x="${px - 14}" y="${floorY - 66}" width="28" height="68" fill="transparent"/>
      <g class="sway">
        <rect x="${px - 7}" y="${floorY - 18}" width="5" height="18" rx="2" fill="#3b4252"/>
        <rect x="${px + 2}" y="${floorY - 18}" width="5" height="18" rx="2" fill="#3b4252"/>
        <rect x="${px - 10}" y="${floorY - 44}" width="20" height="28" rx="7" fill="${color}"/>
        <circle cx="${px}" cy="${floorY - 52}" r="9" fill="#f5d0b0"/>
        ${hairPath(px, floorY - 52)}
      </g>
      ${isOwnerWait(item) ? bubble(px + 10, floorY - 74) : ''}
    </g>`;
}

function bubble(x, y) {
    return `<g class="bubble"><rect x="${x - 2}" y="${y - 14}" width="18" height="18" rx="9" fill="#fff" stroke="#9aa3b2"/>
      <text x="${x + 7}" y="${y}" text-anchor="middle" font-size="13" font-weight="700" fill="#c0392b">?</text></g>`;
}

function moreBadge(x, y, dept, more) {
    return more > 0 ? `<g class="desk" data-dept="${escapeHtml(dept)}"><rect x="${x}" y="${y}" width="30" height="18" rx="9" fill="#1a2744"/><text x="${x + 15}" y="${y + 13}" text-anchor="middle" font-size="11" fill="#fff">+${more}</text></g>` : '';
}

// [OF-APPS] アプリを開く物。表示しないアプリなら薄く描いて押せないようにする
function appProp(id, inner, label = '') {
    if (!appShown(id)) return `<g opacity=".35">${inner}</g>`;
    return `<g class="prop app-prop" data-app="${id}" tabindex="0" role="button" aria-label="${escapeHtml(label || APP_NAMES[id] || id)}を開く">${inner}</g>`;
}
// 複数のアプリを開く物（押すと下に一覧）
function groupProp(group, inner) {
    const shown = APP_GROUPS[group].ids.filter(appShown);
    if (!shown.length) return `<g opacity=".35">${inner}</g>`;
    return `<g class="prop" data-view="apps" data-group="${group}" tabindex="0" role="button" aria-label="${escapeHtml(APP_GROUPS[group].title)}">${inner}</g>`;
}

// ---- 壁：窓・カレンダー（Brain）・掲示板・地図2枚（World・Japan）・時計 ----

// 窓の外は見ている端末の時計で変える：朝5〜9時・昼9〜17時・夕方17〜19時・夜19〜5時（データは要らない）
function timeOfDay(h) { return h >= 5 && h < 9 ? 'morning' : h >= 9 && h < 17 ? 'day' : h >= 17 && h < 19 ? 'evening' : 'night'; }

// [OF-VIEW] 窓の天気（2026-12-02、brain #-270）：portal.jsonの天気の本文の「1時間ごとの天気」の表から、今の時刻にいちばん近い行の天気。
// 表がなければ本文1行目の「〜は○○でございます」の語。天気のファイルが今日のものでなければ null（時間帯だけを出す）
function weatherKind(word) {
    const hit = [['snow', /雪|みぞれ/], ['rain', /雨|雷/], ['cloudy', /曇|くもり/], ['clear', /晴/]]
        .map(([k, re]) => [k, word.search(re)]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
    return hit.length ? hit[0][0] : null;   // 「晴れ時々曇り」「曇りのち雨」は先に出る語
}
function currentWeather() {
    const w = portal?.天気;
    if (!w || w.日付 !== todayYmd() || !w.本文) return null;
    const now = new Date(), t = now.getHours() + now.getMinutes() / 60;
    const rows = [...w.本文.matchAll(/^\|\s*(\d{1,2})時\s*\|\s*([^|]+?)\s*\|/gm)].map(m => [Number(m[1]), m[2]]);
    if (rows.length) {
        const [, word] = rows.reduce((a, b) => Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a);
        return weatherKind(word);
    }
    const first = w.本文.split('\n').find(l => l.trim() && !l.startsWith('<!--')) || '';
    const m = first.match(/は、?([^。は]+?)でございます/);
    return m ? weatherKind(m[1]) : null;
}
const WEATHER_NAME = { clear: '晴れ', cloudy: '曇り', rain: '雨', snow: '雪' };

// [OF-VIEW] 月の満ち欠け（2026-12-05、brain #-345）：端末の時計から月齢を出す。基準の新月（2000-01-06 18:14 UTC）からの経過を
// 平均の朔望月で割る簡易計算。実際の新月・満月とは最大で半日ほどずれる（月の軌道が楕円のため）が、年がたってもずれは広がらない
const SYNODIC = 29.530588853;
function moonAge(date = new Date()) {
    const days = (date.getTime() - Date.UTC(2000, 0, 6, 18, 14)) / 86400000;
    return ((days % SYNODIC) + SYNODIC) % SYNODIC;
}
function moonName(age) {
    if (age < 1 || age >= 28.5) return '新月';
    if (age < 4.5) return '三日月';
    if (age >= 6.4 && age < 8.4) return '上弦の月';
    if (age >= 13.8 && age < 15.8) return '満月';
    if (age >= 21.1 && age < 23.1) return '下弦の月';
    return age < 14.8 ? '満ちていく月' : '欠けていく月';
}
function moonLine() { const a = moonAge(); return `今夜の月：月齢${a.toFixed(1)}・${moonName(a)}`; }
// 光っている側の形：外側の半円と、境目の楕円の弧（横の半径 r·|cos(2πp)|）。日本から見て満ちる間は右、欠ける間は左が光る
function moonShape(cx, cy, r) {
    const p = moonAge() / SYNODIC, rx = r * Math.abs(Math.cos(2 * Math.PI * p));
    const waxing = p < .5;
    const outer = waxing ? 1 : 0;
    const inner = waxing ? (p < .25 ? 0 : 1) : (p < .75 ? 0 : 1);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff6c8" opacity=".15"/>
        <path d="M${cx} ${cy - r} A${r} ${r} 0 0 ${outer} ${cx} ${cy + r} A${rx.toFixed(2)} ${r} 0 0 ${inner} ${cx} ${cy - r}z" fill="#fff6c8"/>`;
}

function cloud(cx, cy, s, color) {
    return `<g opacity=".95" fill="${color}"><ellipse cx="${cx}" cy="${cy + 2 * s}" rx="${11 * s}" ry="${4.5 * s}"/>
        <circle cx="${cx - 4 * s}" cy="${cy}" r="${4.5 * s}"/><circle cx="${cx + 3 * s}" cy="${cy - 1.5 * s}" r="${5.5 * s}"/></g>`;
}

function windowScene(x, y, w, h) {
    const tod = timeOfDay(new Date().getHours());
    const kind = currentWeather();
    const wet = kind === 'rain' || kind === 'snow';
    const sky = { morning: ['#bfe6ff', '#fff4d6'], day: ['#7cc4f5', '#bfe0f7'], evening: ['#ff9a5a', '#ffd38a'], night: ['#0f1d3d', '#263b6b'] }[tod];
    const id = `sky-${tod}`;
    let deco = '';
    if (tod === 'morning' && !wet) deco = `<g class="birds"><path d="M${x + 14} ${y + 14} q3 -3 6 0 q3 -3 6 0" stroke="#37474f" stroke-width="1.4" fill="none"/>
        <path d="M${x + 30} ${y + 22} q2.5 -2.5 5 0 q2.5 -2.5 5 0" stroke="#37474f" stroke-width="1.2" fill="none"/></g>`;
    if (tod === 'day') deco = `<circle cx="${x + w - 15}" cy="${y + 12}" r="7" fill="#ffd54f"/><ellipse cx="${x + 18}" cy="${y + 28}" rx="10" ry="4" fill="#fff" opacity=".9"/>`;
    if (tod === 'evening') deco = `<circle cx="${x + w / 2}" cy="${y + h - 4}" r="9" fill="#ff7043"/>`;
    if (tod === 'night') deco = `${moonShape(x + w - 13, y + 14, 6.5)}
        ${(wet ? [] : [[8, 9], [20, 22], [34, 8], [44, 28], [14, 32]]).map(([dx, dy]) => `<circle class="twinkle" cx="${x + dx}" cy="${y + dy}" r="1" fill="#fff"/>`).join('')}`;
    // 天気：曇りは雲で太陽・月を半分隠す、雨は斜めの線、雪は白い点（雨・雪も雲を出し、空を少し暗くする）
    let wx = '';
    if (kind && kind !== 'clear') {
        const cc = tod === 'night' ? '#9aa5bd' : '#eceff1';
        const body = { morning: [x + w - 14, y + 11], day: [x + w - 13, y + 14], evening: [x + w / 2 + 2, y + h - 6], night: [x + w - 11, y + 16] }[tod];
        wx += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#607d8b" opacity="${wet ? .35 : .18}"/>`;
        wx += cloud(body[0], body[1], 1, cc);
        if (wet) wx += cloud(x + 16, y + 9, .9, cc);
    }
    if (kind === 'rain') wx += `<g class="rain">${[[6, 14], [16, 22], [26, 12], [36, 24], [46, 16], [12, 32], [32, 34], [52, 30]]
        .map(([dx, dy]) => `<line x1="${x + dx}" y1="${y + dy}" x2="${x + dx - 3}" y2="${y + dy + 7}" stroke="#d6e6f5" stroke-width="1.2" stroke-linecap="round"/>`).join('')}</g>`;
    if (kind === 'snow') wx += `<g class="snow">${[[6, 16], [16, 26], [26, 14], [36, 28], [46, 18], [12, 36], [32, 38], [52, 32], [22, 20], [42, 8]]
        .map(([dx, dy]) => `<circle cx="${x + dx}" cy="${y + dy}" r="1.4" fill="#fff"/>`).join('')}</g>`;
    const label = `窓（今日の天気${kind ? `：${WEATHER_NAME[kind]}` : ''}${tod === 'night' ? `、${moonName(moonAge())}` : ''}）`;
    return `<g class="prop" tabindex="0" role="button" aria-label="${label}" data-view="weather">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient>
        <clipPath id="window-clip"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath></defs>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id})"/>
      <g clip-path="url(#window-clip)">${deco}${wx}</g>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#fff" stroke-width="3"/>
      <line x1="${x + w / 2}" y1="${y}" x2="${x + w / 2}" y2="${y + h}" stroke="#fff" stroke-width="3"/></g>`;
}

function moneyShort() {
    const r = portal?.お金?.配当?.達成率;
    return typeof r === 'number' ? `配当${Math.round(r * 100)}%` : '';
}

function wall() {
    const d = new Date();
    const cx = 328, cy = 31;
    const h = (d.getHours() % 12 + d.getMinutes() / 60) * 30, m = d.getMinutes() * 6;
    const hand = (deg, len) => `<line x1="${cx}" y1="${cy}" x2="${cx + len * Math.sin(deg * Math.PI / 180)}" y2="${cy - len * Math.cos(deg * Math.PI / 180)}" stroke="#1a2744" stroke-width="2" stroke-linecap="round"/>`;
    const fresh = portal?.天気?.日付 === todayYmd();
    const pt = portal?.チャレンジ?.累計pt;
    const money = moneyShort();
    const notices = todayNotices().length;
    return `<rect x="0" y="0" width="${W}" height="62" fill="#e8ecf3"/>
      <rect x="0" y="60" width="${W}" height="4" fill="#c9d1de"/>
      ${windowScene(8, 10, 60, 42)}
      ${appProp('brain', `<rect x="76" y="8" width="30" height="40" rx="2" fill="#fff" stroke="#9aa3b2"/>
        <rect x="76" y="8" width="30" height="10" rx="2" fill="#c0392b"/>
        <text x="91" y="16" text-anchor="middle" font-size="7" fill="#fff">${d.getMonth() + 1}月</text>
        <text x="91" y="38" text-anchor="middle" font-size="15" font-weight="700" fill="#1a2744">${d.getDate()}</text>`, 'Brain（壁のカレンダー）')}
      <g class="prop" tabindex="0" role="button" aria-label="掲示板（今日の通知・天気・チャレンジ・お金の実績）${notices ? `、通知${notices}件` : ''}" data-view="board">
        <rect x="113" y="8" width="118" height="46" rx="4" fill="#c49a6c" stroke="#7b4f2c" stroke-width="3"/>
        <rect x="120" y="14" width="30" height="24" fill="#fff8c4" transform="rotate(-4 135 26)"/>
        <circle cx="135" cy="24" r="5" fill="#f9a825"/>
        <rect x="155" y="15" width="26" height="30" fill="#fff"/>
        <line x1="159" y1="22" x2="177" y2="22" stroke="#9aa3b2" stroke-width="2"/>
        <line x1="159" y1="29" x2="175" y2="29" stroke="#9aa3b2" stroke-width="2"/>
        <line x1="159" y1="36" x2="176" y2="36" stroke="#9aa3b2" stroke-width="2"/>
        <rect x="186" y="13" width="40" height="34" fill="#d9f0dc" transform="rotate(3 206 30)"/>
        <text x="206" y="27" text-anchor="middle" font-size="10" font-weight="700" fill="#2e7d32">${escapeHtml(pt || '')}${pt ? 'pt' : ''}</text>
        <text x="206" y="40" text-anchor="middle" font-size="7.5" fill="#5d4037">${escapeHtml(money)}</text>
        ${fresh ? '' : '<circle cx="228" cy="12" r="4" fill="#9aa3b2"/>'}
        ${notices ? `<circle cx="117" cy="12" r="7" fill="#c0392b"/><text x="117" y="15" text-anchor="middle" font-size="8" font-weight="700" fill="#fff">${notices}</text>` : ''}
      </g>
      ${appProp('world', `<rect x="238" y="12" width="30" height="22" fill="#d6ecf7" stroke="#7b8796"/>
        <path d="M239.3 16.2 L240.1 15.5 L242.6 15.6 L245.1 15.4 L246.3 15.2 L247.6 16.6 L248.4 17.8 L247.4 18.6 L246.8 19.4 L246.3 20.3 L246.3 21 L246.2 20.5 L245.5 20.4 L244.9 20.9 L244.9 21.6 L245.8 21.5 L246.1 22.8 L246.5 23 L245.9 22.6 L245.3 22.2 L244.3 21.6 L243.7 20.4 L243.3 20.2 L242.7 19.2 L242.7 18.2 L241.8 17 L240.5 16.8 L239.3 17.4 L239.7 16.8z M248.4 16.8 L249.3 16.8 L251.3 15.6 L251.3 14.4 L248 14.2 L247.2 14.8 L248.4 15.8z M246.5 23 L248 22.8 L248.8 24 L250.1 24.7 L249.7 26.6 L249 27.4 L248.2 28.6 L247.6 29 L247.3 30.6 L246.8 30 L247 27.6 L247.2 26.2 L246.3 24.6 L246.3 23.9z M252.2 19.7 L252.3 18.8 L252.8 18.7 L252.6 18.2 L253.4 17.6 L253.7 17.2 L253.4 16.6 L254.3 15.7 L255.3 15.5 L256.3 16 L258 15.6 L259.7 15.2 L261.8 14.6 L264.7 15.4 L267.2 15.6 L268 16 L267.2 16.8 L266.3 17.4 L264.8 18.4 L264.3 18.8 L263.7 19.4 L263.2 19.2 L263.1 20.3 L262.8 21.1 L262 21.5 L261.8 22.8 L261.3 22.4 L261.6 23.9 L261.2 23 L260.8 21.6 L260.3 21.4 L259.7 22.2 L259.4 23 L259 21.6 L258.6 21 L257.8 21 L257.7 20.8 L257.2 20.4 L257 20.4 L257.8 21.4 L257.3 22.1 L256.7 22.6 L256.2 21.6 L255.9 20.6 L255.8 20.2 L256 19.7 L255.3 19.6 L255.2 19.1 L254.9 19.6 L254.7 19.2 L254.1 18.6 L254.5 19.2 L254.3 19.4 L254 18.7 L253.7 18.7 L253.3 18.8 L252.9 19.6 L252.5 19.7z M251.6 21.5 L252.2 20.4 L252.6 19.7 L253.8 19.6 L253.9 20 L254.7 20.3 L255.7 20.3 L255.9 20.6 L256.6 22.6 L257.3 22.6 L256.3 24.2 L256.3 25.8 L255.9 27 L254.7 28.2 L254.5 27.6 L254 26 L254.1 24.6 L253.8 23.5 L252.3 23.5 L251.6 22.4z M262.5 26.6 L263.2 26.2 L263.8 25.4 L264.4 25.4 L264.8 25.3 L265.2 26.2 L265.8 27.4 L265.5 28.4 L264.7 28.6 L263.9 27.7 L262.6 28.1z M252.6 18 L253.1 17.9 L252.8 17.2 L252.6 17 L252.7 17.5z M256.7 27 L257.2 25.8 L257.1 25.4 L256.7 26z M263.8 20.3 L264.3 19.9 L264.7 19.8 L264.8 19.2 L264.8 18.6 L264.6 19.4 L264.1 19.8z M260.9 23.4 L261.8 24.7 L262.6 25 L262.8 24.2 L262.2 23.8 L261.3 23.8z" fill="#81c784" stroke="#5a9e5e" stroke-width=".3" stroke-linejoin="round"/>`, 'World（壁の世界地図）')}
      ${appProp('japan', `<rect x="272" y="12" width="30" height="22" fill="#d6ecf7" stroke="#7b8796"/>
        <path d="M289.7 18.3 L291 17.8 L290.4 16.8 L290.8 17.1 L291.5 16.7 L293.3 17.6 L294.5 16.1 L295.8 15.7 L295.5 14.3 L294.4 14.8 L291.8 12.7 L291.5 14.8 L290.8 15.8 L290.2 15.7 L289.6 17 L289.8 17.6z M291.2 18.3 L291.8 20.3 L291.9 21.6 L290.8 22.6 L290.8 24.4 L290.4 25.8 L290.6 26.2 L289.6 27.1 L288.7 26.9 L288.4 27.7 L286.8 27.7 L286.2 28.1 L286.3 29.2 L285.1 29.2 L284.4 28.1 L283.4 27.5 L281.6 28.1 L279.9 28.5 L279.8 28 L281.7 26.4 L283.7 26.3 L285.4 26.2 L286.2 24.4 L286.8 24.7 L288.1 23.8 L289.2 22.7 L289.7 20.9 L289.6 19.4 L290 18.6 L290.6 19z M281 29.3 L281.6 30 L282.1 30.3 L283.4 29.5 L284 28.5 L283.2 28 L282.1 28.5z M279.8 28.6 L280.6 29.5 L280.9 30.6 L280.2 32.1 L279.5 32.6 L279.1 31.9 L279.1 30.4 L278.4 29.6 L279.3 29.1z" fill="#81c784" stroke="#5a9e5e" stroke-width=".3" stroke-linejoin="round"/>`, 'Japan（壁の日本地図）')}
      <text x="253" y="46" text-anchor="middle" font-size="8" fill="#6b7280">世界</text>
      <text x="287" y="46" text-anchor="middle" font-size="8" fill="#6b7280">日本</text>
      <circle cx="${cx}" cy="${cy}" r="15" fill="#fff" stroke="#1a2744" stroke-width="2"/>
      ${hand(h, 8)}${hand(m, 11)}`;
}

// ---- 上の段：社長と秘書 ----

// 社長の席：机の左に書類ケース（やりたいこと）、右に未決ボックス（未確認の報告書と判断待ち）、手元に手帳（Diary）
// 未決ボックスの赤い数字と書類の束は、未確認の報告書の件数（2026-12-13、brain #-469。それまでは判断待ちの件数）
function reportCount() { return portal?.未確認の報告書?.length || 0; }

function bossCell() {
    const x0 = 0, deskTop = TOP + 62;
    const waiting = reportCount();
    const papers = Math.min(waiting, 5);
    const stack = Array.from({ length: papers }, (_, n) =>
        `<rect x="${x0 + 141}" y="${deskTop - 6 - n * 3}" width="26" height="3" fill="#fff" stroke="#c9d1de" stroke-width=".6"/>`).join('');
    return `<g class="cell">
      <rect x="${x0 + 65}" y="${deskTop - 42}" width="34" height="36" rx="8" fill="#3b2f2a"/>
      <g class="boss" tabindex="0" role="button" aria-label="社長（未確認の報告書と判断待ちを見る）" data-view="inbox">
        ${seatedBody(x0 + 82, deskTop, BOSS_COLOR, false)}
        <path d="M${x0 + 82} ${deskTop - 21} l-3 6 l3 7 l3 -7z" fill="#c0392b"/>
      </g>
      <rect x="${x0 + 10}" y="${deskTop}" width="164" height="10" rx="3" fill="#7b4f2c"/>
      <rect x="${x0 + 14}" y="${deskTop + 10}" width="156" height="22" fill="#6a4426"/>
      <g class="prop" tabindex="0" role="button" aria-label="書類ケース（やりたいこと・秘書への依頼）" data-view="case">
        <rect x="${x0 + 10}" y="${deskTop - 34}" width="40" height="36" fill="transparent"/>
        <rect x="${x0 + 16}" y="${deskTop - 26}" width="10" height="26" rx="1" fill="#2f6fed"/>
        <rect x="${x0 + 27}" y="${deskTop - 30}" width="10" height="30" rx="1" fill="#00897b"/>
        <rect x="${x0 + 38}" y="${deskTop - 24}" width="10" height="24" rx="1" fill="#ef6c00"/>
        <rect x="${x0 + 14}" y="${deskTop - 8}" width="36" height="8" rx="1" fill="#455a64"/>
      </g>
      ${appProp('diary', `<rect x="${x0 + 100}" y="${deskTop - 18}" width="26" height="20" fill="transparent"/>
        <rect x="${x0 + 103}" y="${deskTop - 9}" width="20" height="9" rx="1" fill="#8e244d" transform="rotate(-8 ${x0 + 113} ${deskTop - 4})"/>
        <rect x="${x0 + 104}" y="${deskTop - 8}" width="2" height="8" fill="#f9a825" transform="rotate(-8 ${x0 + 113} ${deskTop - 4})"/>`, 'Diary（社長の机の手帳）')}
      <g class="prop" tabindex="0" role="button" aria-label="未決ボックス（未確認の報告書${waiting}件）" data-view="inbox">
        <rect x="${x0 + 132}" y="${deskTop - 36}" width="44" height="38" fill="transparent"/>
        ${stack}
        <path d="M${x0 + 136} ${deskTop - 10} h36 l-3 10 h-30z" fill="#8d6e63"/>
        ${waiting ? `<circle cx="${x0 + 172}" cy="${deskTop - 26}" r="8" fill="#c0392b"/><text x="${x0 + 172}" y="${deskTop - 22.5}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${waiting > 99 ? '99+' : waiting}</text>` : ''}
      </g>
      <text x="${x0 + 82}" y="${deskTop + 48}" text-anchor="middle" font-size="12" font-weight="600" fill="#1a2744">社長</text>
    </g>`;
}

// 秘書の席：依頼がなくても座っている。頭上に片付けの確認待ちの件数、机に電話（Chat）
function secretaryCell(items) {
    const x0 = 180, deskTop = TOP + 62, px = x0 + 82;
    const cleanup = status?.片付け待ち?.length || 0;
    const shown = items.slice(0, MAX_PEOPLE);
    const seated = shown.filter(it => it.item.状態 !== '待ち');
    const standing = shown.filter(it => it.item.状態 === '待ち');
    const badge = cleanup ? `<g class="person" data-dept="秘書" tabindex="0" role="button" aria-label="片付けの確認待ち${cleanup}件">
        <rect x="${px + 6}" y="${deskTop - 72}" width="56" height="18" rx="9" fill="#ef6c00"/>
        <text x="${px + 34}" y="${deskTop - 59}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">片付け${cleanup > 99 ? '99+' : cleanup}</text></g>` : '';
    const people = seated.length
        ? seated.map((it, n) => seatedPerson(px + SEAT_DX[n] * 1.2, deskTop, SECRETARY.color, it.item, it.key)).join('')
        : idlePerson(px, deskTop, SECRETARY.color, SECRETARY.name);
    return `<g class="cell">
      <rect x="${px - 17}" y="${deskTop - 40}" width="34" height="34" rx="8" fill="#59606e"/>
      ${people}
      <g class="desk" data-dept="秘書">
        <rect x="${x0 + 26}" y="${deskTop}" width="128" height="10" rx="3" fill="#b08154"/>
        <rect x="${x0 + 30}" y="${deskTop + 10}" width="120" height="22" fill="#9a6d43"/>
      </g>
      ${appProp('chat', `<rect x="${x0 + 118}" y="${deskTop - 16}" width="30" height="18" fill="transparent"/>
        <rect x="${x0 + 122}" y="${deskTop - 8}" width="22" height="8" rx="2" fill="#263238"/>
        <path d="M${x0 + 121} ${deskTop - 9} q12 -9 24 0 l-3 3 q-9 -5 -18 0z" fill="#37474f"/>`, 'Chat（秘書の机の電話）')}
      ${standing.map((it, n) => standingPerson(px + STAND_DX[n], deskTop + 32, SECRETARY.color, it.item, it.key)).join('')}
      ${badge}
      ${moreBadge(x0 + 140, deskTop - 50, '秘書', items.length - shown.length)}
      <text x="${px}" y="${deskTop + 48}" text-anchor="middle" font-size="12" font-weight="600" fill="#1a2744">秘書${items.length ? `（${items.length}）` : ''}</text>
    </g>`;
}

// ---- 6部署の個別の机（v3までの形に戻した。brain #-274） ----

// 1部署の机：作業中・保留の人は座り、順番待ちの人は机の横に立つ。誰もいないときは空の椅子だけ（名札を薄く）
function deskCell(dept, x0, y0, items, extra = '') {
    const deskTop = y0 + 62, px = x0 + 82;
    const shown = items.slice(0, MAX_PEOPLE);
    const seated = shown.filter(it => it.item.状態 !== '待ち');
    const standing = shown.filter(it => it.item.状態 === '待ち');
    const empty = items.length === 0;
    const chairs = (seated.length ? seated : [null]).map((_, n) =>
        `<rect x="${px + SEAT_DX[n] * 1.2 - 17}" y="${deskTop - 40}" width="34" height="34" rx="8" fill="${empty ? '#d5dae3' : '#59606e'}"/>`).join('');
    return `<g class="cell">
      <rect class="desk" data-dept="${escapeHtml(dept.name)}" x="${x0 + 4}" y="${y0 + 4}" width="${CELL_W - 8}" height="${CELL_H - 8}" fill="transparent"/>
      ${chairs}
      <g class="desk" data-dept="${escapeHtml(dept.name)}">
        <rect x="${x0 + 26}" y="${deskTop}" width="112" height="10" rx="3" fill="#b08154"/>
        <rect x="${x0 + 30}" y="${deskTop + 10}" width="104" height="22" fill="#9a6d43"/>
      </g>
      ${extra}
      ${seated.map((it, n) => seatedPerson(px + SEAT_DX[n] * 1.2, deskTop, dept.color, it.item, it.key)).join('')}
      ${standing.map((it, n) => standingPerson(px + STAND_DX[n], deskTop + 32, dept.color, it.item, it.key)).join('')}
      ${moreBadge(x0 + 140, deskTop - 50, dept.name, items.length - shown.length)}
      <text x="${px}" y="${deskTop + 48}" text-anchor="middle" font-size="12" font-weight="600" fill="${empty ? '#9aa3b2' : '#1a2744'}">${escapeHtml(dept.name)}${items.length ? `（${items.length}）` : ''}</text>
    </g>`;
}

function deskArea(groups) {
    // システム部の机のモニター（ふりっくふろっく）：机の右端
    const x0 = 0, deskTop = DESKS_TOP + 62;
    const monitor = appProp('flickflock', `<rect x="${x0 + 136}" y="${deskTop - 26}" width="24" height="26" fill="transparent"/>
        <rect x="${x0 + 138}" y="${deskTop - 22}" width="20" height="14" rx="1.5" fill="#263238"/>
        <rect x="${x0 + 140}" y="${deskTop - 20}" width="16" height="10" fill="#4fc3f7"/>
        <rect x="${x0 + 147}" y="${deskTop - 8}" width="2" height="5" fill="#263238"/>
        <rect x="${x0 + 143}" y="${deskTop - 3}" width="10" height="3" fill="#263238"/>`, 'ふりっくふろっく（システム部の机のモニター）');
    return `<g class="desks">
      <rect x="0" y="${DESKS_TOP}" width="${W}" height="${SHELF_TOP - DESKS_TOP}" fill="#f6efe4"/>
      ${DESK_DEPTS.map((d, i) => deskCell(d, (i % 2) * CELL_W, DESKS_TOP + Math.floor(i / 2) * CELL_H,
          groups.get(d.name) || [], d.name === 'システム部' ? monitor : '')).join('')}
    </g>`;
}

// ---- 棚の段：本棚（Reading・調べ物）・ファイルキャビネット（Note）・金庫（Stock）・研究室の棚 ----

function shelfRow() {
    const y0 = SHELF_TOP;
    const unread = portal?.本棚?.調べ物 || [];
    const colors = ['#c0392b', '#2f6fed', '#f9a825', '#00897b', '#6a1b9a', '#ef6c00', '#5d4037'];
    const books = (y) => colors.map((c, n) => `<rect x="${12 + n * 11}" y="${y}" width="8" height="20" rx="1" fill="${c}"/>`).join('');
    // 下の段は調べ物（未読）の背表紙。白い背表紙1本＝1件（多ければ「+n」）
    const spines = unread.slice(0, 8).map((_, n) => `<rect x="${12 + n * 10}" y="${y0 + 70}" width="8" height="22" rx="1" fill="#fff" stroke="#6a1b9a" stroke-width="1"/>`).join('');
    const labBooks = [['#2e7d32', 'memory'], ['#c0392b', 'kanzi'], ['#2f6fed', 'typing']]
        .map(([c, id], n) => `<rect x="${262 + n * 26}" y="${y0 + 46}" width="20" height="30" rx="2" fill="${appShown(id) ? c : '#cfd6e0'}"/>
          <text x="${272 + n * 26}" y="${y0 + 65}" text-anchor="middle" font-size="8" fill="#fff">${{ memory: 'M', kanzi: '漢', typing: '文' }[id]}</text>`).join('');
    return `<g class="shelf-row">
      <rect x="0" y="${y0}" width="${W}" height="${LOBBY_TOP - y0}" fill="#efe2cf"/>
      <g class="prop" data-view="shelf" tabindex="0" role="button" aria-label="本棚（Readingと、まだ見ていない調べ物${unread.length}件）">
        <rect x="6" y="${y0 + 8}" width="98" height="92" rx="3" fill="#8d6e63"/>
        <rect x="10" y="${y0 + 12}" width="90" height="84" fill="#efe3d3"/>
        <rect x="10" y="${y0 + 52}" width="90" height="4" fill="#8d6e63"/>
        ${books(y0 + 31)}
        ${spines}
        ${unread.length > 8 ? `<text x="96" y="${y0 + 88}" text-anchor="end" font-size="9" fill="#6a1b9a">+${unread.length - 8}</text>` : ''}
        ${unread.length ? `<circle cx="100" cy="${y0 + 12}" r="8" fill="#6a1b9a"/><text x="100" y="${y0 + 15.5}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${unread.length > 99 ? '99+' : unread.length}</text>` : ''}
      </g>
      ${appProp('note', `<rect x="114" y="${y0 + 20}" width="44" height="80" rx="2" fill="#90a4ae"/>
        ${[0, 1, 2].map(n => `<rect x="118" y="${y0 + 25 + n * 25}" width="36" height="21" rx="1" fill="#b0bec5"/><rect x="130" y="${y0 + 33 + n * 25}" width="12" height="3" rx="1" fill="#546e7a"/>`).join('')}`, 'Note（ファイルキャビネット）')}
      ${appProp('stock', `<rect x="168" y="${y0 + 46}" width="54" height="54" rx="4" fill="#455a64"/>
        <rect x="173" y="${y0 + 51}" width="44" height="44" rx="3" fill="#546e7a"/>
        <circle cx="195" cy="${y0 + 73}" r="10" fill="#cfd8dc"/><circle cx="195" cy="${y0 + 73}" r="3" fill="#455a64"/>
        <rect x="211" y="${y0 + 68}" width="4" height="10" rx="1" fill="#cfd8dc"/>`, 'Stock（金庫）')}
      ${groupProp('lab', `<rect x="254" y="${y0 + 36}" width="94" height="58" rx="3" fill="#a1887f"/>
        <rect x="258" y="${y0 + 40}" width="86" height="40" fill="#efe3d3"/>
        ${labBooks}
        <rect x="254" y="${y0 + 80}" width="94" height="6" fill="#8d6e63"/>`)}
      <text x="55" y="${y0 + 114}" text-anchor="middle" font-size="11" font-weight="600" fill="#1a2744">本棚</text>
      <text x="136" y="${y0 + 114}" text-anchor="middle" font-size="10" fill="#6b7280">ノート</text>
      <text x="195" y="${y0 + 114}" text-anchor="middle" font-size="10" fill="#6b7280">金庫</text>
      <text x="301" y="${y0 + 106}" text-anchor="middle" font-size="10" fill="#6b7280">研究室の棚</text>
    </g>`;
}

// ---- 入口の段：受付（管理部・案内板）・給湯室（Cook）・休憩コーナー（将棋盤） ----

function lobby(items) {
    const y0 = LOBBY_TOP, deskTop = y0 + 64, px = 62;
    const count = items.length;
    const working = count > 0;
    const manager = `<g class="person" data-dept="管理部" tabindex="0" role="button" aria-label="管理部（取りまとめ中${count}件）">
        ${seatedBody(px, deskTop, MANAGER.color, working)}</g>`;
    const unplaced = (apps || []).filter(id => !APP_PLACE[id]);
    return `<g class="lobby">
      <rect x="0" y="${y0}" width="${W}" height="${H - y0}" fill="#e9dcc6"/>
      <rect x="${px - 17}" y="${deskTop - 40}" width="34" height="34" rx="8" fill="#59606e"/>
      ${manager}
      <g class="desk" data-dept="管理部">
        <rect x="10" y="${deskTop}" width="112" height="12" rx="3" fill="#6d8fa8"/>
        <rect x="14" y="${deskTop + 12}" width="104" height="30" fill="#557a94"/>
        <rect x="88" y="${deskTop - 20}" width="30" height="20" rx="3" fill="#fff" stroke="#557a94"/>
        <text x="103" y="${deskTop - 6}" text-anchor="middle" font-size="12" font-weight="700" fill="${count ? '#c0392b' : '#9aa3b2'}">${count}</text>
        <text x="66" y="${deskTop + 31}" text-anchor="middle" font-size="10" fill="#fff">受付</text>
      </g>
      <g class="prop" data-view="apps" data-group="guide" tabindex="0" role="button" aria-label="案内板（ほかのアプリ）">
        <rect x="128" y="${y0 + 18}" width="40" height="34" rx="3" fill="#fff" stroke="#1a2744" stroke-width="1.5"/>
        <text x="148" y="${y0 + 32}" text-anchor="middle" font-size="9" font-weight="700" fill="#1a2744">案内</text>
        <text x="148" y="${y0 + 45}" text-anchor="middle" font-size="9" fill="#6b7280">${unplaced.length ? `${unplaced.length}件` : '一覧'}</text>
        <rect x="146" y="${y0 + 52}" width="4" height="40" fill="#1a2744"/>
        <rect x="136" y="${y0 + 92}" width="24" height="4" rx="2" fill="#1a2744"/>
      </g>
      <text x="66" y="${y0 + 120}" text-anchor="middle" font-size="12" font-weight="600" fill="#1a2744">管理部</text>
      <path d="M0 ${H - 8} h40" stroke="#9aa3b2" stroke-width="4"/>
      <text x="22" y="${H - 12}" text-anchor="middle" font-size="9" fill="#6b7280">入口</text>
      ${appProp('cook', `<rect x="180" y="${y0 + 40}" width="76" height="52" rx="2" fill="#cfd8dc"/>
        <rect x="180" y="${y0 + 36}" width="76" height="6" fill="#90a4ae"/>
        <path d="M196 ${y0 + 36} q0 -14 12 -14 q12 0 12 14z" fill="#e57373"/>
        <rect x="205" y="${y0 + 18}" width="6" height="5" rx="2" fill="#37474f"/>
        <path d="M220 ${y0 + 28} q8 -2 8 -8" stroke="#e57373" stroke-width="3" fill="none"/>
        <g class="steam"><path d="M232 ${y0 + 18} q-3 -5 0 -9 q3 -4 0 -8" stroke="#b0bec5" stroke-width="1.5" fill="none"/></g>
        <rect x="236" y="${y0 + 26}" width="10" height="10" rx="2" fill="#fff" stroke="#90a4ae"/>`, 'Cook（給湯室）')}
      <text x="218" y="${y0 + 108}" text-anchor="middle" font-size="10" fill="#6b7280">給湯室</text>
      ${groupProp('rest', `<rect x="276" y="${y0 + 54}" width="70" height="10" rx="3" fill="#b08154"/>
        <rect x="306" y="${y0 + 64}" width="10" height="30" fill="#8d6e63"/>
        <rect x="286" y="${y0 + 36}" width="50" height="20" fill="#e6c27a" stroke="#8d6e63"/>
        ${[1, 2, 3].map(n => `<line x1="${286 + n * 12.5}" y1="${y0 + 36}" x2="${286 + n * 12.5}" y2="${y0 + 56}" stroke="#8d6e63" stroke-width=".6"/>`).join('')}
        <line x1="286" y1="${y0 + 46}" x2="336" y2="${y0 + 46}" stroke="#8d6e63" stroke-width=".6"/>
        <path d="M298 ${y0 + 44} l3 -6 l3 6z M318 ${y0 + 54} l3 -6 l3 6z" fill="#5d4037"/>`)}
      <text x="311" y="${y0 + 108}" text-anchor="middle" font-size="10" fill="#6b7280">休憩コーナー</text>
    </g>`;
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
    return `<svg class="office" viewBox="0 0 ${W} ${H}" role="img" aria-label="オフィスの作業風景">
      <rect x="0" y="0" width="${W}" height="${H}" fill="#f6efe4"/>
      <rect x="0" y="${TOP - 10}" width="${W}" height="${DESKS_TOP - TOP + 10}" fill="#efe2cf"/>
      ${wall()}
      ${bossCell()}
      ${secretaryCell(groups.get(SECRETARY.name))}
      ${deskArea(groups)}
      ${shelfRow()}
      ${lobby(groups.get(MANAGER.name))}</svg>`;
}

// ===== 簡単なMarkdownの表示（天気・やりたいこと用。見出し・太字・箇条書き・表・リンクだけ） =====

// ask=true のとき、「#123 タイトル」を押せる形にする（書類ケースから秘書へ依頼。[OF-ASK]）
function mdInline(s, ask = false) {
    const fmt = t => escapeHtml(t)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(https?:\/\/[^\s<）)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
    if (!ask) return fmt(s);
    // 「#-123 タイトル」（区切りは「、」か行末）。「（#123）」のように空白の続かない番号は対象外
    const re = /#(-?\d+)\s+([^、]+)/g;
    let out = '', last = 0, m;
    while ((m = re.exec(s))) {
        out += fmt(s.slice(last, m.index));
        const title = m[2].trim();
        out += `<button class="ask-item" data-ask="#${m[1]}" data-title="${escapeHtml(title)}">#${escapeHtml(m[1])} ${fmt(title)}</button>`;
        last = m.index + m[0].length;
    }
    return out + fmt(s.slice(last));
}

function mdToHtml(text, ask = false) {
    const lines = String(text || '').split(/\r?\n/);   // Windowsの改行（\r\n）もそろえる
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
            out.push(`<div class="md-li" style="padding-left:${12 + level * 14}px">${mdInline(m[2], ask)}</div>`);
            continue;
        }
        if (!line.trim()) { out.push('<div class="md-gap"></div>'); continue; }
        out.push(`<p class="md-p">${mdInline(line)}</p>`);
    }
    return out.join('');
}

// ===== 掲示板・書類ケース・未決ボックス・本棚・アプリの一覧 =====

const notYet = '<p class="sub">PCからまだ届いていません（PCの定期処理が新しくなると、1分ほどで出ます）。</p>';

function weatherSection(key = 'weather', open = true) {   // 窓のポップアップでは閉じて出す（brain #-350）
    const w = portal.天気;
    return w ? `<details class="sec" data-keep="${key}"${open ? ' open' : ''}><summary>今日の天気${w.日付 !== todayYmd() ? `<span class="sub">（${escapeHtml(shortDate(w.日付))}の内容）</span>` : ''}</summary>
        <div class="md">${mdToHtml(w.本文)}</div></details>` : '<p class="sub">天気のファイルがまだありません。</p>';
}

function renderBoard() {
    if (!portal) return notYet;
    return renderNotice() + weatherSection() + renderChallenge(portal.チャレンジ) + renderMoney(portal.お金);
}

// [OF-NOTICE] 今日の通知（2026-12-03、brain #-292）：秘書のおはようの「今日の通知」のうちPCで分かるもの。
// 定期の要実施・2時のgitの点検・曜日の定例・d02の入力待ち・月曜の情報収集。残った会話などは会話のおはようで出す
function todayNotices() {
    const n = portal?.今日の通知;
    return n && n.日付 === todayYmd() ? (n.一覧 || []) : [];
}

// 通知の中身（テキスト表示でも使う）。今日の分が無ければ一言
function noticeBody() {
    const n = portal?.今日の通知;
    if (!n || n.日付 !== todayYmd()) return '<p class="sub">今日の通知はまだ作られていません（PCの定期処理が動くと出ます）。</p>';
    const list = n.一覧 || [];
    return list.length
        ? `<ul class="notice">${list.map(x => `<li><span class="notice-kind">${escapeHtml(x.種類)}</span>${escapeHtml(x.本文)}</li>`).join('')}</ul>`
        : '<p class="sub">今日の通知はございません。</p>';
}

function renderNotice() {
    const n = portal?.今日の通知;
    if (!n) return '';
    if (n.日付 !== todayYmd()) return noticeBody();
    return `<details class="sec" data-keep="notice" open><summary>今日の通知<span class="sub">　${todayNotices().length}件</span></summary>${noticeBody()}</details>`;
}

// 窓を押すと今日の月と、今日の天気（掲示板と同じ中身）だけを出す（brain #-270・#-345）
// [OF-VIEW] 上の段（2026-12-05、brain #-349）：左に月の絵・名前・月齢・次の満月と新月、右に今の天気の印。下に天気の本文
function moonNext(target) {   // target：満月＝朔望月の半分、新月＝0。今日がその日（前後半日）なら今日
    const age = moonAge(), d = ((target - age) % SYNODIC + SYNODIC) % SYNODIC;
    const days = d > SYNODIC - .5 ? 0 : d;
    const t = new Date(Date.now() + days * 86400000);
    return days < .5 ? '今日' : `${t.getMonth() + 1}/${t.getDate()}`;
}
function weatherIcon(kind) {
    const sun = '<circle cx="24" cy="22" r="10" fill="#ffd54f"/>';
    const cl = c => `<g fill="${c}"><ellipse cx="26" cy="30" rx="15" ry="7"/><circle cx="20" cy="26" r="7"/><circle cx="30" cy="24" r="9"/></g>`;
    const body = {
        clear: sun,
        cloudy: '<circle cx="16" cy="18" r="8" fill="#ffd54f"/>' + cl('#b0bec5'),
        rain: cl('#90a4ae') + [12, 22, 32].map(x => `<line x1="${x}" y1="38" x2="${x - 3}" y2="45" stroke="#4f8fd6" stroke-width="2" stroke-linecap="round"/>`).join(''),
        snow: cl('#90a4ae') + [12, 22, 32].map(x => `<circle cx="${x}" cy="42" r="2.2" fill="#90caf9"/>`).join(''),
    }[kind];
    return `<svg viewBox="0 0 48 48" width="56" height="56" aria-hidden="true">${body || '<text x="24" y="31" text-anchor="middle" font-size="20" fill="#999">?</text>'}</svg>`;
}
function skyCard() {
    const a = moonAge(), kind = currentWeather();
    return `<div class="sky-card">
      <div class="sky-moon"><svg viewBox="0 0 48 48" width="56" height="56" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="#1c2b52"/>${moonShape(24, 24, 15)}</svg>
        <div><b>${moonName(a)}</b><div class="sub">月齢${a.toFixed(1)}</div><div class="sub">次の満月：${moonNext(SYNODIC / 2)}</div><div class="sub">次の新月：${moonNext(0)}</div></div></div>
      <div class="sky-wx">${weatherIcon(kind)}<div><b>いま：${kind ? WEATHER_NAME[kind] : '不明'}</b>${kind ? '' : '<div class="sub">今日の天気のファイルがまだありません</div>'}</div></div>
    </div>`;
}
function renderWeather(popup = false) { return skyCard() + (portal ? (popup ? weatherSection('sky-weather', false) : weatherSection()) : notYet); }
// 窓を押したときは、絵の上に浮かぶ小さな窓で月と今の天気、その下に天気の本文の全文を出す
// （2026-12-05、brain #-349で月と今の天気、#-350で本文を足した。掲示板と同じ中身。長いので窓の中でスクロール）
let skyOpen = false;
function skyPopup() {
    return skyOpen ? `<div class="sky-pop" role="dialog" aria-label="月と今日の天気"><div class="sky-pop-head"><b>窓の外</b>
        <button class="sky-close" aria-label="閉じる">×</button></div><div class="sky-pop-body">${renderWeather(true)}</div></div>` : '';
}

// お金の実績（論点13）：配当と達成率を小さく、開くとd02の判定の表を行ごとそのまま
function renderMoney(money) {
    if (!money) return '<p class="sub">お金の実績はまだ届いていません。</p>';
    const div = money.配当;
    const summary = div ? `配当 ${Number(div.配当総額).toLocaleString('ja-JP')}円（目標の${(div.達成率 * 100).toFixed(1)}%、${escapeHtml(shortDate(div.日付))}）` : '';
    const t = money.判定;
    const table = t?.表?.length ? `<p class="sub">${escapeHtml(t.見出し || '判定')}（dreamのd02「現在地」）</p>
      <div class="md-table"><table><thead><tr>${t.表[0].map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
        <tbody>${t.表.slice(1).map(r => `<tr>${r.map(c => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="sub">d02の判定の表が読めませんでした。</p>';
    return `<details class="sec" data-keep="money"><summary>お金の実績<span class="sub">　${summary}</span></summary>
      ${table}
      ${div?.条件 ? `<p class="sub">配当の集計の条件：${escapeHtml(div.条件)}（stockのスコアの記録の最新）</p>` : ''}</details>`;
}

// チャレンジの表示用ID（時間帯-番号）と表示名。元は myself/life.md の「表示用ID」「表示名」。
// CSVの列名の先頭の丸数字（管理ID）で引く。life.md で項目が増えたり動いたりしたら、ここも合わせる（brain #-272）
const CHALLENGE_GROUPS = ['朝', '昼', '夜', '定期'];
const CHALLENGE_IDS = {
    '⑩': ['朝', 1, '朝'], '①': ['朝', 2, '天気'], '⑫': ['朝', 3, '洗顔'], '④': ['朝', 4, 'SUP'], '⑰': ['朝', 5, '日経登録'],
    '⑦': ['昼', 1, '首'], '②': ['昼', 2, '日経'], '㉒': ['昼', 3, '肩甲'],
    '⑥': ['夜', 1, '日記'], '⑤': ['夜', 2, 'スキン'], '③': ['夜', 3, '股関節'], '⑧': ['夜', 4, '首肩'], '⑯': ['夜', 5, '屈伸'],
    '⑮': ['夜', 6, '読書'], '㉓': ['夜', 7, '壁'], '㉔': ['夜', 8, 'sup乾'], '㉕': ['夜', 9, '腕立て'], '㉖': ['夜', 10, 'ヒップ'],
    '㉗': ['夜', 11, '背中'], '㉘': ['夜', 12, 'プランク'], '㉑': ['夜', 13, '昇降'], '⑨': ['夜', 14, 'pt'], '⑪': ['夜', 15, '夜'],
    '⑬': ['定期', 1, '爪'], '⑭': ['定期', 2, '眉'], '⑱': ['定期', 3, '収支'], '⑲': ['定期', 4, '耳'], '⑳': ['定期', 5, '振返'],
};
// 列名から [区分, 番号, 表示名, 元の名前]。表に無い項目は「定期」の後ろに元の名前のまま出す
function challengeItem(name) {
    const hit = CHALLENGE_IDS[[...name][0]];
    return hit ? [...hit, name] : ['他', 99, name, name];
}

function renderChallenge(c) {
    if (!c) return '<p class="sub">チャレンジの記録が読めませんでした。</p>';
    const mark = { '1': ['done', 'できた'], '0': ['miss', 'できなかった'], '': ['blank', '未記入'] };
    const items = (c.項目 || []).map((name, k) => ({ k, info: challengeItem(name) }));
    const groups = [...CHALLENGE_GROUPS, ...(items.some(x => x.info[0] === '他') ? ['他'] : [])];
    const days = (c.記録 || []).map((r, n) => {
        const vals = r.値 || [];
        const target = vals.filter(v => v !== '-');
        const done = target.filter(v => v === '1').length;
        const blank = target.filter(v => v === '').length;
        const cols = groups.map(g => {
            const chips = items.filter(x => x.info[0] === g).sort((a, b) => a.info[1] - b.info[1]).map(({ k, info }) => {
                const v = vals[k] ?? '';
                if (v === '-') return '';
                const [cls, label] = mark[v] || ['blank', v];
                const id = g === '他' ? '' : `${g}-${info[1]}`;
                return `<span class="chip chip-${cls}" title="${escapeHtml(`${id} ${info[3]}：${label}`)}">${escapeHtml(info[2])}</span>`;
            }).join('');
            return `<div class="ch-col"><div class="ch-head">${escapeHtml(g === '他' ? 'その他' : g)}</div>${chips || '<span class="sub">-</span>'}</div>`;
        }).join('');
        const add = r.追加pt ? `${Number(r.追加pt) > 0 ? '+' : ''}${escapeHtml(r.追加pt)}pt` : '';
        return `<details class="day" data-keep="day-${escapeHtml(r.日付)}"${n === 0 ? ' open' : ''}>
          <summary><span class="day-date">${escapeHtml(shortDate(r.日付))}</span>
            <span class="day-score">${done}/${target.length}</span>
            ${blank ? `<span class="sub">未記入${blank}</span>` : ''}
            <span class="day-pt">${add}${r.累計pt ? `（累計${escapeHtml(r.累計pt)}）` : ''}</span></summary>
          <div class="ch-cols" style="--ch-n:${groups.length}">${cols}</div>
          ${r.メモ ? `<p class="sub">${escapeHtml(r.メモ)}</p>` : ''}</details>`;
    }).join('');
    const money = moneyShort();
    return `<details class="sec" data-keep="challenge" open><summary>チャレンジ<span class="sub">　${c.設定数 ? `${escapeHtml(c.設定数)}個設定済み／` : ''}累計${escapeHtml(c.累計pt || '-')}pt（${escapeHtml(shortDate(c.累計の日付))}まで）${money ? `／${escapeHtml(money)}` : ''}</span></summary>
      <p class="sub legend-chips"><span class="chip chip-done">できた</span><span class="chip chip-miss">できなかった</span><span class="chip chip-blank">未記入</span>（対象外は出さない）</p>
      <div class="days">${days}</div></details>`;
}

// [OF-ASK] 秘書への依頼の一覧（書類ケースの上に出す）
function renderAskList() {
    if (!asks) return '';
    const open = asks.依頼.filter(a => a.状態 !== '済み');
    if (!open.length) return '';
    return `<div class="ask-list"><p class="sub">秘書への依頼（まだ立ち上げていないもの ${open.length}件）</p>
      ${open.map(a => `<div class="ask-row"><span class="badge">${escapeHtml(a.時機)}</span> ${escapeHtml(a.brain)} ${escapeHtml(a.タイトル)}<span class="sub">　${escapeHtml(shortTime(a.受付))}</span></div>`).join('')}
      ${open.some(a => a.時機 === 'すぐ') ? renderOpenSecretary() : ''}</div>`;
}

// [OF-ASK] 「すぐ」の依頼のあと、秘書の今の会話を開く（論点17の案B、brain #-267）。
// 開く前に「アプリの依頼」を写しておき、ご本人は貼って送るだけ。開く先は status.json の「秘書」（PCが台帳から書く。無ければ一覧）
function secretaryUrl() {
    const id = status?.秘書 || '';
    return id ? `https://claude.ai/code/${encodeURIComponent(id)}` : 'https://claude.ai/code';
}

function renderOpenSecretary() {
    return `<div class="ask-open"><a class="abtn primary" href="${escapeHtml(secretaryUrl())}" target="_blank" rel="noopener" data-open-secretary>秘書の会話を開く</a>
      <p class="sub">押すと「${ASK_WORD}」を写してから開きます。秘書の会話に貼って送ると、秘書が立ち上げます${status?.秘書 ? '' : '（秘書の会話が分からないので、会話の一覧を開きます）'}。</p></div>`;
}

function renderCase() {
    if (!portal) return notYet;
    if (!portal.やりたいこと) return '<p class="sub">やりたいことの一覧を作れませんでした（PCのerror.logを確かめてください）。</p>';
    return `${askMsg ? `<div class="ask-msg">${escapeHtml(askMsg)}</div>` : ''}
      ${renderAskList()}
      <p class="sub">「#番号 件名」を押すと、秘書に依頼できます。</p>
      <div class="md md-scroll">${mdToHtml(portal.やりたいこと, true)}</div>`;
}

function renderAsk() {
    const { brain, title } = selected;
    return `<p class="ask-q">${escapeHtml(brain)}「${escapeHtml(title)}」を秘書に依頼しますか。</p>
      <div class="ask-btns">
        <button class="abtn primary" data-ask-go="すぐ">すぐ</button>
        <button class="abtn" data-ask-go="あとで">あとで</button>
        <button class="abtn ghost" data-ask-go="">やめる</button>
      </div>
      <p class="sub">すぐ：このあと秘書の会話を開き「${ASK_WORD}」と送ると、秘書が立ち上げます／あとで：秘書が次に動くとき（朝の案内・会話の始め）にまとめて拾います。</p>`;
}

// 未確認の報告書（2026-12-13、brain #-469）：確認はReadingのlogの「報告書」で押す
function reportLink() {
    return appShown('reading') ? `<a class="app-btn" href="${appUrl('reading')}?m=log">Readingの報告書を開く</a>` : '';
}

function reportItems(list) {
    return `<ul class="tlist">${list.map(x => `<li><span class="dot" style="background:${deptColor(x.部署)}"></span>
        ${escapeHtml(x.件名)}<span class="sub">（${escapeHtml(x.部署 || '-')}${x.日付 ? `・${escapeHtml(shortDate(x.日付))}` : ''}${x.brain ? `・${escapeHtml(x.brain)}` : ''}）</span></li>`).join('')}</ul>`;
}

function reportsBody() {
    const list = portal?.未確認の報告書;
    if (!list) return '<p class="sub">PCの定期処理が新しくなると出ます。</p>';
    const body = list.length ? reportItems(list) : '<p class="sub">未確認の報告書はありません。</p>';
    return body + reportLink() + '<p class="sub">Readingで「承認」などを押すと、5分ほどで数が減ります。</p>';
}

function renderInbox() {
    if (!portal) return notYet;
    const reports = `<h4 class="md-h">未確認の報告書（${reportCount()}件）</h4>${reportsBody()}`;
    const list = portal.判断待ち || [];
    if (!list.length) return reports + '<h4 class="md-h">判断待ち</h4><p class="sub">判断待ちの書類はありません。</p>';
    return `${reports}<h4 class="md-h">判断待ち（${list.length}件）</h4><p class="sub">台帳で保留・確認待ちの依頼と、workファイルでご本人待ちのもの</p>
      <div class="inbox">${list.map(x => `<div class="detail-item">
        <div class="detail-head"><span class="dot" style="background:${deptColor(x.部署)}"></span>
          <strong>${escapeHtml(x.部署)}</strong><span class="badge${x.種類 !== 'work' ? ` state-${escapeHtml(x.種類)}` : ''}">${x.種類 === 'work' ? 'work' : escapeHtml(x.種類)}</span></div>
        <dl>
          <dt>案件</dt><dd>${escapeHtml(x.案件 || '-')}${x.brain && x.brain !== x.案件 ? `（依頼 ${escapeHtml(x.brain)}）` : ''}</dd>
          <dt>件名</dt><dd>${escapeHtml(x.件名)}</dd>
          <dt>待ち</dt><dd>${escapeHtml(x.待ち)}</dd>
          ${x.ファイル ? `<dt>ファイル</dt><dd class="path">${escapeHtml(x.ファイル)}</dd>` : ''}
          ${x.更新 ? `<dt>更新</dt><dd>${escapeHtml(shortDate(x.更新))}</dd>` : ''}
        </dl></div>`).join('')}</div>`;
}

// 本棚（論点11）：本はreadingアプリの本棚へのリンク、調べ物は「確認済み」の札がないもの（未読）を並べる
function renderShelf() {
    const link = appShown('reading') ? `<a class="app-btn" href="${appUrl('reading')}?m=book">Readingの本棚を開く</a>` : '';
    if (!portal) return link + notYet;
    const list = portal.本棚?.調べ物 || [];
    const rows = list.length ? `<div class="inbox">${list.map(x => `<div class="detail-item">
        <div class="detail-head"><span class="dot" style="background:${deptColor('情報部')}"></span><strong>${escapeHtml(x.件名)}</strong></div>
        <dl><dt>状態</dt><dd>${escapeHtml(x.状態)}</dd><dt>ファイル</dt><dd class="path">${escapeHtml(x.ファイル)}</dd></dl></div>`).join('')}</div>`
        : '<p class="sub">まだ見ていない調べ物はありません。</p>';
    return `${link}<p class="sub shelf-note">まだ見ていない調べ物（情報部の調査で、「確認済み」の札がないもの ${list.length}件）。中身はReadingの調査の本でも読めます。読んだら情報部に「確認した」と伝えると棚から外れます。</p>${rows}`;
}

// [OF-APPS] 複数のアプリを開く物・案内板
function renderApps() {
    const group = selected.group;
    let title, ids;
    if (group === 'guide') {
        title = '案内板';
        ids = (apps || []).filter(id => !APP_PLACE[id]);
    } else {
        title = APP_GROUPS[group].title;
        ids = APP_GROUPS[group].ids.filter(appShown);
    }
    const btns = ids.map(id => `<a class="app-btn" href="${appUrl(id)}">${escapeHtml(APP_NAMES[id] || id)}</a>`).join('');
    const note = group === 'guide'
        ? (ids.length ? '<p class="sub">オフィスに置き場所の決まっていないアプリです。</p>' : '<p class="sub">いまのアプリはどれもオフィスの物から開けます。</p>')
        : '';
    return `<h3 class="panel-title">${escapeHtml(title)}</h3>${note}<div class="app-btns">${btns}</div>
      ${group === 'guide' ? `<p class="sub">アプリの一覧：<a href="../index_my/">index_my</a></p>` : ''}`;
}

// ===== [OF-TEXT] テキスト表示（2026-12-03、brain #-296。lab「officeのテキスト化」） =====
// 上部のトグルがONのとき（既定）、絵を出さず、status.json・portal.jsonの情報を箇条書きで出す。
// 並び：更新時刻→今日の通知（開）→いまの依頼（開）→未確認の報告書（開）→判断待ち（開）→やりたいこと→天気→チャレンジ・お金→本棚の調べ物（以上は閉）。
// index_myの中ではこのあとにindex_myのアプリの一覧が続く（ここのアプリの一覧の節は出さない。brain #-546）
// 操作は絵と同じ：やりたいことから秘書へ依頼（すぐ／あとで）、アプリはリンク

function textSec(key, title, count, body, open = false) {
    const n = count === null ? '' : `<span class="sub">　${count}件</span>`;
    return `<details class="panel tsec" data-keep="t-${key}"${open ? ' open' : ''}><summary>${title}${n}</summary><div class="tsec-body">${body}</div></details>`;
}

function textItemLine(it) {
    const state = STATE_LABEL[it.状態]?.replace(/（.*）/, '') || it.状態;
    const brain = it.brain && it.brain !== it.案件 ? `（依頼 ${escapeHtml(it.brain)}）` : '';
    return `<li><strong>${escapeHtml(it.案件)}</strong> ${escapeHtml(it.件名)}${brain}：<span class="badge state-${escapeHtml(it.状態)}">${escapeHtml(state)}</span>
      <span class="sub">　${escapeHtml(it.依頼元 || '')}${it.依頼元 ? 'から・' : ''}${escapeHtml(shortTime(it.受付))}</span></li>`;
}

function textRequests(groups) {
    const total = (status?.依頼 || []).length;
    const cleanup = status?.片付け待ち || [];
    const depts = ALL_DEPTS.map(d => d.name);
    [...groups.keys()].forEach(name => { if (!depts.includes(name)) depts.push(name); });   // 表にない部署も文字では出す
    const blocks = depts.map(name => {
        const list = groups.get(name) || [];
        if (!list.length) return '';
        const label = name === '管理部' ? '管理部（取りまとめ）' : name;
        return `<div class="tdept"><div class="tdept-head"><span class="dot" style="background:${deptColor(name)}"></span>${escapeHtml(label)}<span class="sub">（${list.length}）</span></div>
          <ul class="tlist">${list.map(x => textItemLine(x.item)).join('')}</ul></div>`;
    }).join('');
    const idle = ALL_DEPTS.map(d => d.name).filter(name => !(groups.get(name) || []).length);
    const clean = cleanup.length ? `<div class="tdept"><div class="tdept-head"><span class="dot" style="background:${SECRETARY.color}"></span>片付けの確認待ち<span class="sub">（${cleanup.length}）</span></div>
        <ul class="tlist">${cleanup.map(x => `<li><strong>${escapeHtml(x.案件)}</strong> ${escapeHtml(x.件名)}<span class="sub">　完了 ${escapeHtml(shortTime(x.完了))}</span></li>`).join('')}</ul>
        <p class="sub">秘書に「片付けて」と伝えると進みます。</p></div>` : '';
    const body = (total ? blocks : '<p class="sub">いまの依頼はありません。</p>') + clean
        + (idle.length ? `<p class="sub">空き・待機中：${idle.map(escapeHtml).join('、')}</p>` : '');
    return textSec('requests', 'いまの依頼', total, body, true);
}

function textReports() {
    if (!portal) return textSec('reports', '未確認の報告書', null, notYet, true);
    return textSec('reports', '未確認の報告書', reportCount(), reportsBody(), true);
}

function textInbox() {
    const list = portal?.判断待ち;
    if (!portal) return textSec('inbox', '判断待ち', null, notYet, true);
    const body = list?.length ? `<ul class="tlist">${list.map(x => `<li><span class="dot" style="background:${deptColor(x.部署)}"></span>
        <strong>${escapeHtml(x.案件 || '-')}</strong> ${escapeHtml(x.件名)}<span class="sub">（${escapeHtml(x.部署)}・${escapeHtml(x.種類 || 'work')}）</span>
        <div class="sub">待ち：${escapeHtml(String(x.待ち || '').replace(/^待ち[：:]\s*/, ''))}${x.更新 ? `　更新 ${escapeHtml(shortDate(x.更新))}` : ''}</div>
        ${x.ファイル ? `<div class="path">${escapeHtml(x.ファイル)}</div>` : ''}</li>`).join('')}</ul>`
        : '<p class="sub">判断待ちの書類はありません。</p>';
    return textSec('inbox', '判断待ち', list?.length || 0, body, true);
}

function textYaritai() {
    const ask = selected?.view === 'ask' ? `<div class="task-box" id="detail">${renderAsk()}</div>` : '';
    return textSec('yaritai', 'やりたいこと', null, ask + renderCase());
}

function textWeather() {
    const moon = `<p>${moonLine()}</p>`;
    if (!portal) return textSec('weather', '天気', null, moon + notYet);
    const kind = currentWeather();
    const title = `天気${kind ? `<span class="sub">　いま：${WEATHER_NAME[kind]}</span>` : ''}`;
    const w = portal.天気;
    const body = moon + (w ?`${w.日付 !== todayYmd() ? `<p class="sub">（${escapeHtml(shortDate(w.日付))}の内容）</p>` : ''}<div class="md">${mdToHtml(w.本文)}</div>`
        : '<p class="sub">天気のファイルがまだありません。</p>');
    return textSec('weather', title, null, body);
}

function textChallenge() {
    if (!portal) return textSec('challenge', 'チャレンジ・お金', null, notYet);
    const c = portal.チャレンジ;
    const money = moneyShort();
    const head = [c?.累計pt ? `累計${escapeHtml(c.累計pt)}pt` : '', escapeHtml(money)].filter(Boolean).join('／');
    return textSec('challenge', `チャレンジ・お金${head ? `<span class="sub">　${head}</span>` : ''}`, null, renderChallenge(c) + renderMoney(portal.お金));
}

function textShelf() {
    const n = portal?.本棚?.調べ物?.length || 0;
    return textSec('shelf', '本棚の調べ物', portal ? n : null, renderShelf());
}

function textApps() {
    const ids = (apps || Object.keys(APP_NAMES)).filter(id => id !== 'office');
    const body = `<div class="app-btns">${ids.map(id => `<a class="app-btn" href="${appUrl(id)}">${escapeHtml(APP_NAMES[id] || id)}</a>`).join('')}</div>
      <p class="sub">アプリの一覧：<a href="../index_my/">index_my</a></p>`;
    return textSec('apps', 'アプリの一覧', ids.length, body);
}

// [OF-TASKWATCH] 見張り役のOfficeStatusPush自身が止まったときの知らせ（自分では知らせられないので、更新時刻の古さで出す。brain #-461）
function staleText() {
    return `PCの更新が止まっています（最終：${escapeHtml(shortTime(status.更新))}）。影響：席の状態と今日の通知が古いままで、ほかの定期処理が止まっても出ません。直し方：PCが起動しているか確かめ、起動していれば秘書へ「OfficeStatusPushが止まっている」とお伝えください。`;
}

function renderText(groups, stale) {
    const fresh = portal?.今日の通知?.日付 === todayYmd();
    const notice = textSec('notice', '今日の通知', fresh ? todayNotices().length : null, portal ? noticeBody() : notYet, true);
    return `
      ${stale ? `<div class="notice">${staleText()}</div>` : ''}
      <p class="sub legend">更新：${escapeHtml(shortTime(status.更新))}${offline ? '（前回の内容）' : ''}</p>
      ${notice}
      ${textRequests(groups)}
      ${textReports()}
      ${textInbox()}
      ${textYaritai()}
      ${textWeather()}
      ${textChallenge()}
      ${textShelf()}
      ${EMBED ? '' : textApps()}`;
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

// 秘書を押したとき：片付けの確認待ち（論点12）
function renderCleanup() {
    const list = status?.片付け待ち || [];
    if (!list.length) return '';
    return `<div class="detail-item"><div class="detail-head"><span class="dot" style="background:${SECRETARY.color}"></span>
        <strong>片付けの確認待ち</strong><span class="badge state-待ち">${list.length}件</span></div>
      <p class="sub">案件の依頼が全部終わり、会話の片付けをまだご本人に確かめていないもの。秘書に「片付けて」と伝えると進みます。</p>
      <div class="rows">${list.map(x => `<div class="row static"><span class="row-dept">${escapeHtml(x.案件)}</span><span class="row-title">${escapeHtml(x.件名)}</span><span class="sub">${escapeHtml(shortTime(x.完了))}</span></div>`).join('')}</div></div>`;
}

function renderDetail(groups) {
    if (!selected) return '<p class="sub">人物か席を押すと案件の情報が、掲示板・書類ケース・未決ボックス・本棚を押すとその中身が出ます。カレンダー・金庫などの物を押すと、そのアプリが開きます。</p>';
    if (selected.view === 'apps') return renderApps();
    if (selected.view) {
        const body = { weather: renderWeather, board: renderBoard, case: renderCase, inbox: renderInbox, shelf: renderShelf, ask: renderAsk }[selected.view]();
        return `<h3 class="panel-title">${VIEW_TITLE[selected.view]}</h3>${body}`;
    }
    const list = groups.get(selected.dept) || [];
    const picked = selected.key === null ? list : list.filter(x => x.key === selected.key);
    const cleanup = selected.dept === '秘書' ? renderCleanup() : '';
    if (!picked.length) {
        const idle = selected.dept === '秘書' ? '待機中です（依頼の会話はありません）'
            : selected.dept === '管理部' ? '受付で待機中です（取りまとめ中の案件はありません）' : '空いています';
        return `${cleanup}<p class="sub">${escapeHtml(selected.dept)}はいま${idle}。</p>`;
    }
    const head = selected.dept === '管理部' && selected.key === null ? `<p class="sub">管理部が取りまとめ中の案件（${picked.length}件）</p>` : '';
    return cleanup + head + picked.map(x => itemDetail(x.item)).join('');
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
    const raw = JSON.stringify([status, portal, offline, apps, textMode]);
    const minute = new Date().toISOString().slice(0, 16);
    if (!force && raw === lastRaw && minute === lastMinute) return;
    lastRaw = raw; lastMinute = minute;

    // 開いている枠（data-keep）とスクロールを覚えておき、描き直したあと戻す（表示を切り替えたときは引き継がない）
    const sameMode = lastMode === textMode;
    lastMode = textMode;
    const openState = new Map(sameMode ? [...view.querySelectorAll('details[data-keep]')].map(d => [d.dataset.keep, d.open]) : []);
    const scrolls = sameMode ? [...view.querySelectorAll('.md-scroll, .rows, .md-table, .inbox')].map(el => el.scrollTop) : [];

    const groups = grouped();
    const age = minutesSince(status.更新);
    const stale = age === null || age > STALE_MIN;
    if (textMode) {
        view.innerHTML = renderText(groups, stale);
        view.querySelectorAll('details[data-keep]').forEach(d => { if (openState.has(d.dataset.keep)) d.open = openState.get(d.dataset.keep); });
        view.querySelectorAll('.md-scroll, .rows, .md-table, .inbox').forEach((el, n) => { if (scrolls[n]) el.scrollTop = scrolls[n]; });
        // やりたいことを開いたら、秘書への依頼の一覧（依頼.json）を読み直す（押したときだけ。描き直しで開いたときは読まない）
        view.querySelector('details[data-keep="t-yaritai"] > summary')?.addEventListener('click', (e) => {
            if (!e.currentTarget.parentElement.open) { askMsg = ''; refreshAsks(); }
        });
        return;
    }
    const waiting = reportCount();
    const unread = portal?.本棚?.調べ物?.length || 0;
    view.innerHTML = `
      ${stale ? `<div class="notice">${staleText()}</div>` : ''}
      <div class="stage">${officeSvg(groups)}${skyPopup()}</div>
      <div class="portal-btns">
        <button class="pbtn" data-view="board">掲示板</button>
        <button class="pbtn" data-view="case">書類ケース</button>
        <button class="pbtn" data-view="inbox">未決${waiting ? `<span class="count">${waiting}</span>` : ''}</button>
        <button class="pbtn" data-view="shelf">本棚${unread ? `<span class="count count-shelf">${unread}</span>` : ''}</button>
      </div>
      <p class="sub legend">更新：${escapeHtml(shortTime(status.更新))}${offline ? '（前回の内容）' : ''}　座って手が動く＝作業中／横で立つ＝順番待ち／「?」＝保留・確認待ち</p>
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
    const open = (v, scroll, extra = {}) => {
        selected = { view: v, ...extra };
        if (v === 'case') { askMsg = ''; refreshAsks(); }
        showDetail(scroll);
    };
    view.querySelectorAll('.pbtn').forEach(b => b.classList.toggle('active', selected?.view === b.dataset.view));

    const activate = (el, handler) => {
        el.addEventListener('click', handler);
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handler(e); } });
    };
    view.querySelectorAll('.person').forEach(el => activate(el, (e) => {
        e.stopPropagation();
        pick(el.dataset.dept, el.dataset.key === undefined ? null : Number(el.dataset.key));
    }));
    const setSky = (on) => {
        skyOpen = on;
        view.querySelector('.sky-pop')?.remove();
        if (on) {
            view.querySelector('.stage').insertAdjacentHTML('beforeend', skyPopup());
            view.querySelector('.sky-close').addEventListener('click', (e) => { e.stopPropagation(); setSky(false); });
            view.querySelector('.sky-pop').addEventListener('click', e => e.stopPropagation());
        }
    };
    if (skyOpen) setSky(true);
    view.querySelector('.stage').addEventListener('click', () => { if (skyOpen) setSky(false); });
    view.querySelectorAll('.boss, .prop[data-view]').forEach(el => activate(el, (e) => {
        if (el.dataset.view === 'weather') { e.stopPropagation(); setSky(!skyOpen); return; }
        e.stopPropagation(); open(el.dataset.view, true, el.dataset.group ? { group: el.dataset.group } : {});
    }));
    view.querySelectorAll('.app-prop').forEach(el => activate(el, (e) => { e.stopPropagation(); location.href = appUrl(el.dataset.app); }));
    view.querySelectorAll('.pbtn').forEach(el => el.addEventListener('click', () => open(el.dataset.view, false)));
    view.querySelectorAll('.desk').forEach(el => el.addEventListener('click', () => pick(el.dataset.dept, null)));
    view.querySelectorAll('.row[data-key]').forEach(el => el.addEventListener('click', () => {
        const k = Number(el.dataset.key); pick(status.依頼[k].部署, k);
        document.getElementById('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }));
}

// ===== [OF-ASK] 秘書への依頼（office/依頼.json に1件書く。PCの処理・秘書が拾う） =====

async function refreshAsks() {
    const token = getToken();
    if (!token || offline) return;
    try {
        await loadAsks(token);
        if (selected?.view === 'case' || textMode) render(true);
    } catch (error) {
        console.warn('依頼.json を読めませんでした', error);
    }
}

function askId() {
    return `${nowIso().replace(/[-:]/g, '')}-${Math.random().toString(36).slice(2, 6)}`;
}

async function sendAsk(brain, title, timing) {
    const token = getToken();
    if (!token) { alert('トークンを入力してください'); return false; }
    const keepFrom = Date.now() - ASK_KEEP_DAYS * 86400000;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            await loadAsks(token);   // 書く直前に読み直す（秘書が済みにした分を消さないため）
            const list = asks.依頼.filter(a => a.状態 !== '済み' || Date.parse(a.済み || a.受付) >= keepFrom);
            if (list.some(a => a.brain === brain && a.状態 !== '済み')) { askMsg = `${brain}はもう依頼済みです（秘書がまだ立ち上げていません）。`; return true; }
            const item = { id: askId(), brain, タイトル: title, 時機: timing, 受付: nowIso(), 状態: '未処理', 済み: '' };
            const doc = { 依頼: [...list, item] };
            asksSha = await putFile(token, OWNER, REPO, ASK_PATH, JSON.stringify(doc, null, 1) + '\n', asksSha, `office: 秘書への依頼 ${brain}（${timing}）`);
            asks = doc;
            askMsg = timing === 'すぐ'
                ? `${brain}を秘書に依頼しました（すぐ）。下の「秘書の会話を開く」から「${ASK_WORD}」と送ってください。秘書が立ち上げると、オフィスの席に人が出ます。`
                : `${brain}を秘書に依頼しました（あとで）。秘書が次に動くとき（朝の案内・会話の始め）に拾います。`;
            return true;
        } catch (error) {
            if (attempt === 0 && (error.status === 409 || error.status === 422)) continue;   // 同時に書き換わった：読み直して1回だけやり直す
            console.error(error);
            alert(`依頼を書けませんでした（${error.message}）。トークンに「${OWNER}/${REPO}」への書き込みの権限があるか確かめてください。`);
            return false;
        }
    }
    return false;
}

// 書類ケースの「#番号」と、確認の「すぐ／あとで／やめる」は、描き直しても効くように view で受ける
view.addEventListener('click', async (e) => {
    const open = e.target.closest('[data-open-secretary]');
    if (open) {   // 開くのはリンクのまま（ポップアップを止められないように）。写すのだけここで行う
        navigator.clipboard?.writeText(ASK_WORD).catch(() => {});
        return;
    }
    const item = e.target.closest('[data-ask]');
    if (item) {
        selected = { view: 'ask', brain: item.dataset.ask, title: item.dataset.title };
        render(true);
        document.getElementById('detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
    }
    const go = e.target.closest('[data-ask-go]');
    if (!go || selected?.view !== 'ask') return;
    const timing = go.dataset.askGo;
    if (!timing) { selected = { view: 'case' }; askMsg = ''; render(true); return; }
    view.querySelectorAll('[data-ask-go]').forEach(b => { b.disabled = true; });
    const { brain, title } = selected;
    const ok = await sendAsk(brain, title, timing);
    selected = ok ? { view: 'case' } : selected;
    render(true);
});

// ===== 上のバー（index_myの中ではindex_myのものを使うので付けない） =====

if (!EMBED) {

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

}

// ===== 初期化と10秒ごとの読み直し =====

// index_myからは画面を開いたあとに読み込まれる（DOMContentLoadedはもう済んでいる）ので、どちらでも始められるようにする
function start() {
    // [OF-TEXT] テキスト表示のトグル（端末ごとに覚える。既定ON）
    const toggle = EMBED ? null : document.getElementById('text-mode-toggle');
    if (toggle) {
        toggle.checked = textMode;
        toggle.addEventListener('change', () => {
            textMode = toggle.checked;
            saveTextMode(textMode);
            render(true);
        });
    }
    const saved = loadToken();
    if (saved) {
        const input = document.querySelector('.js-token-input');
        if (input && !input.value) input.value = saved;
        load(saved, true);
    } else {
        view.innerHTML = '<div class="panel"><p class="sub">トークンを入れて「読込」を押してください。</p></div>';
    }
    setInterval(() => {
        const token = getToken();
        if (token && visible()) load(token, true);
    }, RELOAD_SEC * 1000);
    document.addEventListener('visibilitychange', () => {
        const token = getToken();
        if (token && visible()) load(token, true);
    });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();

// [OF-AREA] index_myで「絵／テキスト」を切り替えたとき（brain #-546）
export function setTextMode(on) {
    textMode = !!on;
    render(true);
}

// [OF-AREA] index_myで切り替え直したとき、すぐ最新を読み直す
export function refreshNow() {
    const token = getToken();
    if (token) load(token, true).then(() => render(true));
}
