// キャッシュバスティング：index.html・このファイルのimport文の「?v=N」は同じ値に揃えて更新する（brain等と同じ方式）。
// 現在のバージョン: 13
import { loadToken, saveToken, activate, DATA_REPO_KEY } from '../../index_common/js/modules/storage.js?v=29';
import { mapSvg } from '../../index_common/js/modules/map.js?v=29';

// Master（2026-11-02）：管理者（my）の動線用。3つの用途のトークンをここで保存しておき、リンクで各INDEXへ移る。
// トークンは用途別INDEXと同じキー（index_pat_token_<データリポジトリ名>）に保存するだけで、移動先のINDEXが
// 自分の用途のトークンを読み込んで各アプリへ引き継ぐ。URLにはトークンを載せない（閲覧履歴等に残さないため）。
// 公開ページなので開くこと自体は防げない。myのトークンでapp_dataに届くことを確かめたときだけ、リンクを出す。
const OWNER = 'palmelo2nd';
// [MA-MAP] 全体マップ（2026-12-14、brain #-505）：area＝地図の建物（オフィス＝my・家＝family・実家＝save）。
// 各エリアへは ?from=map を付けて移る（エリアの左上に「全体マップへ」を出すため）
const SPACES = [
    { label: 'my',     dataRepo: 'app_data',    href: '../index_my/',   area: 'office',  areaName: 'オフィス' },
    { label: 'save',   dataRepo: 'save_data',   href: '../index_save/', area: 'parents', areaName: '実家' },
    { label: 'family', dataRepo: 'family_data', href: '../index_fam/',  area: 'home',    areaName: '家' },
];
const MAP_ORDER = ['office', 'home', 'parents'];   // 地図の左から
const MODE_KEY = 'master_view_mode';               // 'pic'（絵、既定）／'text'（今までのMaster）
const NOTICE_KEY = 'master_map_notices';           // 前回の知らせ（圏外のときに出す）
const GATE_REPO = 'app_data';
// 前回「確認OK」だった用途（{ dataRepo: true }）。圏外ではGitHubに届かないので、これでリンクを出す（2026-11-27、brain #-105）
const LAST_OK_KEY = 'master_last_ok';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

// (2) インプット: dataRepo, token  (4) アウトプット — 'ok'（届く）／'ng'（届かない）／'offline'（電波が届かず確かめられない）
async function canReach(dataRepo, token) {
    if (!token) return 'ng';
    if (!navigator.onLine) return 'offline';
    try {
        const res = await fetch(`https://api.github.com/repos/${OWNER}/${dataRepo}`, {
            headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github+json' },
            cache: 'no-store',
        });
        return res.ok ? 'ok' : 'ng';
    } catch (error) {
        console.error(error);
        return 'offline';
    }
}

function loadLastOk() {
    try { return JSON.parse(localStorage.getItem(LAST_OK_KEY)) || {}; } catch { return {}; }
}
function saveLastOk(map) {
    try { localStorage.setItem(LAST_OK_KEY, JSON.stringify(map)); } catch { /* 保存できない環境では何もしない */ }
}

function loadMode() { try { return localStorage.getItem(MODE_KEY) || 'pic'; } catch { return 'pic'; } }
function saveMode(mode) { try { localStorage.setItem(MODE_KEY, mode); } catch { /* 保存できない環境では何もしない */ } }
function loadNotices() { try { return JSON.parse(localStorage.getItem(NOTICE_KEY)) || {}; } catch { return {}; } }
function saveNotices(map) { try { localStorage.setItem(NOTICE_KEY, JSON.stringify(map)); } catch { /* 保存できない環境では何もしない */ } }
function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let mode = loadMode();
let opened = {};    // { dataRepo: 開けるか }（refreshで決まる）
let notices = loadNotices();   // { area: ['1行', ...] }

function badge(kind, text) {
    return `<span class="status-badge ${kind}">${text}</span>`;
}

function renderRows() {
    const box = document.getElementById('space-list');
    box.innerHTML = '';
    SPACES.forEach(space => {
        const row = document.createElement('div');
        row.className = 'space-row';
        row.innerHTML = `
            <div class="space-head"><span class="space-name"></span><span class="space-repo"></span></div>
            <div class="space-token">
                <input type="password" autocomplete="off" placeholder="トークン">
                <button type="button">保存</button>
            </div>
            <div class="space-foot">
                <span class="space-status"></span>
                <a class="space-open" hidden>開く</a>
            </div>`;
        row.querySelector('.space-name').textContent = space.label;
        row.querySelector('.space-repo').textContent = space.dataRepo;
        row.querySelector('input').value = loadToken(space.dataRepo) || '';
        row.querySelector('.space-open').href = `${space.href}?from=map`;
        row.querySelector('button').addEventListener('click', () => onSave(space, row));
        space.row = row;
        box.appendChild(row);
    });
}

// (3) メイン — 各用途のトークンを確かめ、状態を表示する。myが通ったときだけ「開く」を出す
// 圏外で確かめられなかった用途は、前回「確認OK」だったかどうかで代わりに判断する
async function refresh() {
    const checked = await Promise.all(SPACES.map(s => canReach(s.dataRepo, loadToken(s.dataRepo))));
    const lastOk = loadLastOk();
    SPACES.forEach((s, i) => { if (checked[i] !== 'offline') lastOk[s.dataRepo] = checked[i] === 'ok'; });
    saveLastOk(lastOk);
    const usedLast = checked.some(r => r === 'offline');
    const results = SPACES.map((s, i) => checked[i] === 'offline' ? !!lastOk[s.dataRepo] : checked[i] === 'ok');
    const gateOk = results[SPACES.findIndex(s => s.dataRepo === GATE_REPO)];
    SPACES.forEach((space, i) => {
        const saved = loadToken(space.dataRepo);
        const status = !saved ? badge('offline-badge', '未保存')
            : checked[i] === 'offline' ? (results[i] ? badge('online-badge', '前回確認OK') : badge('offline-badge', '圏外'))
            : results[i] ? badge('online-badge', '確認OK') : badge('error-badge', '届きません');
        space.row.querySelector('.space-status').innerHTML = status;
        space.row.querySelector('.space-open').hidden = !(gateOk && results[i]);
    });
    document.getElementById('gate-message').textContent = !gateOk
        ? (mode === 'pic' ? 'myのトークンを下の「トークン」に保存して確認できると、地図の建物から開けます。' : 'myのトークンを保存して確認できると、各INDEXへのリンクが表示されます。')
        : usedLast ? '圏外のため、前回の確認結果でリンクを表示しています（圏外で開けるのはmyだけです）。' : '';
    opened = {};
    SPACES.forEach((s, i) => { opened[s.dataRepo] = !!(gateOk && results[i]); });
    if (!gateOk && mode === 'pic') document.getElementById('token-box').open = true;
    renderMap();
    if (gateOk && !usedLast) refreshNotices(checked);
}

// ===== [MA-MAP] 全体マップ（絵）と各エリアの知らせ =====

async function gh(dataRepo, path, accept = 'application/vnd.github+json') {
    const res = await fetch(`https://api.github.com/repos/${OWNER}/${dataRepo}/${path}`, {
        headers: { Authorization: `token ${loadToken(dataRepo)}`, Accept: accept },
        cache: 'no-cache',
    });
    if (!res.ok) throw Object.assign(new Error(`${dataRepo}/${path}（${res.status}）`), { status: res.status });
    return res.json();
}
// そのフォルダの最後のコミットの日時（無ければnull）
async function lastCommit(dataRepo, dir) {
    const list = await gh(dataRepo, `commits?path=${encodeURIComponent(dir)}&per_page=1`);
    return list[0]?.commit?.committer?.date || null;
}
function daysAgo(iso) {
    const d = new Date(iso); const now = new Date();
    const day = x => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
    return Math.round((day(now) - day(d)) / 86400000);
}
function md(iso) { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`; }
function agoText(iso) { const n = daysAgo(iso); return n <= 0 ? '今日' : `${n}日前`; }

// (2) インプット: area  (4) アウトプット — 知らせの行（文字列の配列）。各エリアは自分の用途のトークンで、ほかの用途のデータは読まない
const NOTICE_READERS = {
    // オフィス：未決ボックスの件数（officeのportal.json。PCの定期処理が書く）
    office: async () => {
        const p = await gh('app_data', 'contents/office/portal.json', 'application/vnd.github.raw+json');
        const reports = (p.未確認の報告書 || []).length;
        const waits = (p.判断待ち || []).length;
        return [`未決：報告書${reports}件・判断待ち${waits}件`];
    },
    // 家：家計簿の最後の入力（family_data/kakeiboの最後のコミット）から何日
    home: async () => {
        const at = await lastCommit('family_data', 'kakeibo');
        return [at ? `家計簿：最後の入力は${agoText(at)}（${md(at)}）` : '家計簿：まだ入力がありません'];
    },
    // 実家：日記・操作ノートの最後の書き込み（save_data/diary・opnoteの最後のコミット）
    parents: async () => {
        const [diary, opnote] = await Promise.all([lastCommit('save_data', 'diary'), lastCommit('save_data', 'opnote')]);
        return [
            diary ? `日記：最新は${md(diary)}（${agoText(diary)}）` : '日記：まだありません',
            opnote ? `操作ノート：最新の書き込みは${md(opnote)}（${agoText(opnote)}）` : '操作ノート：まだありません',
        ];
    },
};

async function refreshNotices(checked) {
    await Promise.all(SPACES.map(async (s, i) => {
        if (checked[i] !== 'ok') return;
        try { notices[s.area] = await NOTICE_READERS[s.area](); }
        catch (error) { console.warn('知らせを読めませんでした', s.area, error); }
    }));
    saveNotices(notices);
    renderMap();
}

function goArea(key) {
    const space = SPACES.find(s => s.area === key);
    if (space && opened[space.dataRepo]) location.href = `${space.href}?from=map`;
}

function renderMap() {
    const box = document.getElementById('map-view');
    if (!box) return;
    const areas = MAP_ORDER.map(key => {
        const space = SPACES.find(s => s.area === key);
        return { key, space, enabled: !!opened[space.dataRepo] };
    });
    box.innerHTML = `<div class="map-stage">${mapSvg(areas)}</div>
      <div class="map-cards">${areas.map(a => {
        const lines = notices[a.key] || [];
        const inner = `<div class="map-card-name">${escapeHtml(a.space.areaName)}</div>
          ${lines.map(l => `<div class="map-card-notice">${escapeHtml(l)}</div>`).join('') || '<div class="map-card-notice muted">知らせはまだありません</div>'}`;
        return a.enabled
            ? `<a class="map-card" href="${a.space.href}?from=map">${inner}</a>`
            : `<div class="map-card map-card-off">${inner}<div class="map-card-notice muted">トークンを確認すると開けます</div></div>`;
      }).join('')}</div>`;
    box.querySelectorAll('.map-area[data-area]').forEach(el => {
        el.addEventListener('click', () => goArea(el.dataset.area));
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goArea(el.dataset.area); } });
    });
}

// 絵／テキストの切り替え（端末ごとに覚える）。テキスト＝今までのMaster（トークンの行とリンク）
function applyMode() {
    document.querySelectorAll('.area-switch [data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    const pic = mode === 'pic';
    document.getElementById('map-view').hidden = !pic;
    const list = document.getElementById('space-list');
    (pic ? document.getElementById('token-body') : document.getElementById('text-body')).appendChild(list);
    document.getElementById('token-box').hidden = !pic;
}

// ===== 画面を圏外でも開けるようにする（このフォルダのsw.js。readingと同じ方式） =====
// 最初に開いたときはService Workerが動き出す前にJS・CSSを読み終えているので、読んだファイルの一覧を渡して端末に残してもらう
async function registerShellWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
        await navigator.serviceWorker.register('./sw.js');
        const reg = await navigator.serviceWorker.ready;
        const urls = [...new Set([
            ...performance.getEntriesByType('resource').map(e => e.name),
            ...[...document.querySelectorAll('script[src], link[rel="stylesheet"][href]')].map(el => el.src || el.href),
            new URL(import.meta.url).href,
        ])].filter(u => !u.startsWith('https://api.github.com/'));
        reg.active?.postMessage({ type: 'cache-shell', urls });
    } catch (error) {
        console.warn('Service Workerを登録できませんでした（圏外でこの画面を開けません）', error);
    }
}

// 電波が切れた・戻ったら確かめ直す
window.addEventListener('offline', () => refresh());
window.addEventListener('online', () => refresh());

async function onSave(space, row) {
    const token = row.querySelector('input').value.trim();
    if (!token) return alert('トークンを入力してください');
    // saveTokenは「現在の用途」も切り替えるため、保存の前の用途に戻しておく（用途の切り替えは移動先のINDEXで行う）
    let prevRepo = null;
    try { prevRepo = localStorage.getItem(DATA_REPO_KEY); } catch { /* 読めない環境では戻さない */ }
    saveToken(space.dataRepo, token);
    if (prevRepo && prevRepo !== space.dataRepo) activate(prevRepo, loadToken(prevRepo));
    await refresh();
}

window.addEventListener('DOMContentLoaded', () => {
    renderRows();
    applyMode();
    renderMap();
    document.querySelectorAll('.area-switch [data-mode]').forEach(b => b.addEventListener('click', () => {
        if (mode === b.dataset.mode) return;
        mode = b.dataset.mode;
        saveMode(mode);
        applyMode();
        refresh();
    }));
    refresh();
    registerShellWorker();
});

// ===== キャッシュ更新（INDEXと同じ） =====
document.querySelectorAll('.js-cache-reset-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？')) return;
        try {
            if ('caches' in window) {
                // 同じドメインの他のアプリ（bookの「端末に保存した本」など）のキャッシュを消さないよう、自分の名前で始まるものだけ消す
                const keys = await caches.keys();
                await Promise.all(keys.filter(k => k.startsWith('master-')).map(k => caches.delete(k)));
            }
            if ('serviceWorker' in navigator) {
                // 他のアプリのService Worker（bookなど）は解除しない
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.filter(r => r.scope.startsWith(new URL('./', location.href).href)).map(r => r.unregister()));
            }
        } catch (error) {
            console.error(error);
        }
        location.href = location.pathname + '?nocache=' + Date.now();
    });
});
