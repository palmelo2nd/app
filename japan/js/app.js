// [JP-MAP] 機能の記号（資料はjapan/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// japan：日本地図アプリ。段階A「都道府県を知る」（2026-11-25、brain #-41）
// 地図の県を押すか一覧から選ぶと、県名（漢字・ふりがな・英語）・地方・県庁所在地を出し、県庁所在地に印を付ける。
// 境界・県の情報は data/（国土数値情報 行政区域を加工したもの。作り方は README.md）。
// worldの js/app.js をもとにした複製（部品はアプリごとに持つ、2026-11-24）。
// 経緯：app_data/docs/japan/261125_段階A_都道府県を知る.md
// [JP-VISIT] 段階B「行ったことのある場所」（2026-12-08、brain #-414・#-417）：旅行とピンの記録・レイヤー・一括入力。
// データは app_data/japan/visits.json（非公開）。資料：docs/visits.md。計画書：app_data/docs/japan/261208_段階B_行ったことのある場所.md

import * as maplibregl from 'https://cdn.jsdelivr.net/npm/maplibre-gl@6.15.0/dist/maplibre-gl.mjs';
import * as gh from './modules/github.js?v=4';
import * as st from './modules/storage.js?v=4';
import * as vz from './modules/visits.js?v=4';
import * as geo from './modules/geo.js?v=4';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const DATA_VERSION = CURRENT_VERSION || '1';   // data/ もキャッシュバスティングに合わせて読み直す

const FONT_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
const OFM_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const LOCAL_FONT = "'Hiragino Sans', 'Yu Gothic', 'Noto Sans JP', sans-serif";

// 地方の並びと色（css/style.css の --rg-* と同じ値）
const REGIONS = ['北海道', '東北', '関東', '中部', '近畿', '中国', '四国', '九州沖縄'];
const REGION_COLORS = {
    '北海道': '#dce8fb', '東北': '#e3f1dc', '関東': '#fbe7c6', '中部': '#e9e1f5',
    '近畿': '#fbdcd6', '中国': '#d9f0ee', '四国': '#f5efc8', '九州沖縄': '#f3dcea',
};
// 全国の寄せ先（北方領土から与那国島まで。小笠原・南鳥島は入れない）
const JAPAN_BOUNDS = [[122.5, 24.0], [149.0, 45.8]];

const state = {
    bg: 'none',
    region: '',
    query: '',
    selectedCode: null,
    // [JP-VISIT] 段階B
    mode: 'view',          // view | place（行先を置く）| bulk（県をまとめて記録）
    placePrevBg: null,     // 行先を置く前の背景（終えたら戻す）
};
let map = null;
let prefs = [];              // data/prefs.json の県
let prefByCode = new Map();
let regionBounds = {};       // 地方 → 寄せ先の箱（data/prefs.json）
let prefsGeoJSON = null;     // 県の面（code・地方を付けたもの）
let lineGeoJSON = null;      // 県と県が接する線

const $ = id => document.getElementById(id);

// ===== 上のバー =====
$('app-version-badge').textContent = CURRENT_VERSION ? `v${CURRENT_VERSION}` : '';

function updateNetworkStatus() {
    const el = $('network-status-top');
    el.textContent = navigator.onLine ? 'オンライン' : 'オフライン';
    el.className = 'js-network-status ' + (navigator.onLine ? 'online' : 'offline');
}
window.addEventListener('online', updateNetworkStatus);
window.addEventListener('offline', updateNetworkStatus);
updateNetworkStatus();

$('cache-reset-btn').addEventListener('click', async () => {
    if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？')) return;
    try {
        if ('caches' in window) {
            // 同じドメインの他のアプリのキャッシュを消さないよう、自分の名前で始まるものだけ消す（app/CLAUDE.md 2章）
            const keys = await caches.keys();
            await Promise.all(keys.filter(k => k.startsWith('japan-')).map(k => caches.delete(k)));
        }
    } catch (error) {
        console.error(error);
    }
    location.href = location.pathname + '?nocache=' + Date.now();
});

// ===== データ =====

async function loadData() {
    const [info, topo] = await Promise.all([
        fetch(`data/prefs.json?v=${DATA_VERSION}`).then(r => r.json()),
        fetch(`data/borders.json?v=${DATA_VERSION}`).then(r => r.json()),
    ]);
    prefs = info.prefs;
    regionBounds = info.regions;
    prefByCode = new Map(prefs.map(p => [p.code, p]));
    prefsGeoJSON = window.topojson.feature(topo, topo.objects.prefs);
    lineGeoJSON = window.topojson.feature(topo, topo.objects.lines);
    prefsGeoJSON.features.forEach(f => {
        const p = prefByCode.get(f.properties.code);
        f.properties.region = p ? p.region : '';
    });
    geo.setPrefShapes(prefsGeoJSON);   // [JP-GEO] ピンの県の判定に使う
}

function labelGeoJSON() {
    return {
        type: 'FeatureCollection',
        features: prefs.map(p => ({
            type: 'Feature',
            properties: { code: p.code, name: p.ja },
            geometry: { type: 'Point', coordinates: [p.lx, p.ly] },
        })),
    };
}

function capitalGeoJSON(p) {
    return {
        type: 'FeatureCollection',
        features: p ? [{
            type: 'Feature',
            properties: { name: p.cap.ja },
            geometry: { type: 'Point', coordinates: [p.cap.lon, p.cap.lat] },
        }] : [],
    };
}

// ===== 地図 =====

/** 背景なしのスタイル（海の色だけ。県は addPrefLayers で足す）。 */
function plainStyle() {
    return {
        version: 8,
        glyphs: FONT_URL,
        sources: {},
        layers: [{ id: 'ocean', type: 'background', paint: { 'background-color': '#bcd3ea' } }],
    };
}

/** OpenFreeMap の地名を日本語（name:ja）優先にする。 */
function toJapaneseLabels(style) {
    style.layers.forEach(layer => {
        if (layer.type === 'symbol' && layer.layout && layer.layout['text-field']) {
            layer.layout['text-field'] = ['coalesce', ['get', 'name:ja'], ['get', 'name']];
        }
    });
    return style;
}

const regionColor = ['match', ['get', 'region'], ...REGIONS.flatMap(r => [r, REGION_COLORS[r]]), '#e3e3e3'];

/** 県の面・境界・名前・県庁所在地の印。背景を替えたら（style.load）毎回足し直す。 */
function addPrefLayers() {
    const onTiles = state.bg === 'ofm';
    map.addSource('prefs', { type: 'geojson', data: prefsGeoJSON });
    map.addSource('pref-lines', { type: 'geojson', data: lineGeoJSON });
    map.addSource('labels', { type: 'geojson', data: labelGeoJSON() });
    map.addSource('capitals', { type: 'geojson', data: capitalGeoJSON(prefByCode.get(state.selectedCode)) });

    map.addLayer({ id: 'pref-fill', type: 'fill', source: 'prefs',
        paint: { 'fill-color': regionColor, 'fill-opacity': onTiles ? 0.35 : 1 } });
    map.addLayer({ id: 'pref-selected-fill', type: 'fill', source: 'prefs',
        filter: ['==', ['get', 'code'], state.selectedCode || ''],
        paint: { 'fill-color': '#2f6fed', 'fill-opacity': onTiles ? 0.25 : 0.22 } });
    // 海岸線（県の面の外周）。県境の線は隣の県がある所だけなので、北海道・沖縄のような
    // 島だけの県は線がなく、海の色と見分けにくかった（2026-12-01、brain #-239）
    map.addLayer({ id: 'pref-coast', type: 'line', source: 'prefs',
        paint: { 'line-color': '#6f86a3', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 8, 1.2] } });
    map.addLayer({ id: 'pref-line', type: 'line', source: 'pref-lines',
        paint: { 'line-color': '#9aa3b2', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.5, 8, 1.2] } });
    map.addLayer({ id: 'pref-selected-line', type: 'line', source: 'prefs',
        filter: ['==', ['get', 'code'], state.selectedCode || ''],
        paint: { 'line-color': '#2f6fed', 'line-width': 2 } });
    addVisitLayers();

    // 県名（背景の地図にも地名があるときは出さない）
    if (!onTiles) {
        map.addLayer({ id: 'pref-label', type: 'symbol', source: 'labels',
            layout: {
                'text-field': ['get', 'name'],
                'text-font': ['Noto Sans Regular'],
                'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10, 8, 14],
                'text-max-width': 6,
            },
            paint: { 'text-color': '#1a2744', 'text-halo-color': 'rgba(255,255,255,0.85)', 'text-halo-width': 1.2 } });
    }

    // 選んだ県の県庁所在地の印
    map.addLayer({ id: 'capital-dot', type: 'circle', source: 'capitals',
        paint: { 'circle-radius': 5, 'circle-color': '#c0392b', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'capital-label', type: 'symbol', source: 'capitals',
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12,
                  'text-anchor': 'left', 'text-offset': [0.7, 0], 'text-allow-overlap': true, 'text-ignore-placement': true },
        paint: { 'text-color': '#c0392b', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
    addPinLayers();
    applyLayerStyle();
}

/** 出典の表示を閉じた状態にする（スマホで最初から開いて地図の下を隠すため）。 */
function collapseAttribution() {
    const el = document.querySelector('.maplibregl-ctrl-attrib');
    if (!el) return;
    el.classList.remove('maplibregl-compact-show');
    el.removeAttribute('open');
}

async function setStyleForBackground() {
    if (state.bg === 'ofm') {
        const style = toJapaneseLabels(await (await fetch(OFM_STYLE_URL)).json());
        map.setStyle(style, { diff: false });
    } else {
        map.setStyle(plainStyle(), { diff: false });
    }
}

function buildMap() {
    map = new maplibregl.Map({
        container: 'map',
        style: plainStyle(),
        bounds: JAPAN_BOUNDS,
        fitBoundsOptions: { padding: 10 },
        localIdeographFontFamily: LOCAL_FONT,   // 漢字・かなは端末の字で描く（worldの段階0で決定）
        attributionControl: { compact: true, customAttribution: '国土数値情報（行政区域）を加工' },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    window.japanMap = map;   // 動作確認（Playwright）で地図の位置を計算するため
    map.on('style.load', () => {
        map.setProjection({ type: 'mercator' });   // 平面だけ（地球儀なし。labで決定）
        addPrefLayers();
        collapseAttribution();
    });
    map.on('load', collapseAttribution);

    // タップの判定は県の面（形）で行う（県庁所在地の点ではない）。沖縄・離島のように小さな県は
    // 指が少し海に外れやすいので、真下に県がなければ周りを少しずつ広げて探す（2026-12-01、brain #-240）
    map.on('click', e => {
        if (state.mode === 'place') { setTemp(e.lngLat.lng, e.lngLat.lat); return; }   // [JP-VISIT] 行先を置く
        const code = prefAtPoint(e.point);
        if (state.mode === 'bulk') { if (code) toggleBulk(code); return; }             // [JP-VISIT] 一括入力
        const pinId = pinAtPoint(e.point);
        if (pinId) { openPin(pinId); return; }
        if (code) selectPref(code, { fly: false });
    });
    map.on('mousemove', e => {
        const hit = map.queryRenderedFeatures(e.point, { layers: ['pref-fill'] });
        map.getCanvas().style.cursor = hit.length ? 'pointer' : '';
    });
}

/** タップした点の県のコード。真下になければ半径 8・16・24px の範囲で、いちばん近い県を返す。 */
function prefAtPoint(pt) {
    const direct = map.queryRenderedFeatures(pt, { layers: ['pref-fill'] })[0];
    if (direct) return direct.properties.code;
    for (const r of [8, 16, 24]) {
        const hits = map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers: ['pref-fill'] });
        if (!hits.length) continue;
        // 範囲に複数の県があれば、その県の小さな升目（4px）のうち点に近いものを持つ県を選ぶ
        let best = null, bestD = Infinity;
        for (let dx = -r; dx <= r; dx += 4) {
            for (let dy = -r; dy <= r; dy += 4) {
                const d = dx * dx + dy * dy;
                if (d >= bestD || d > r * r) continue;
                const h = map.queryRenderedFeatures([pt.x + dx, pt.y + dy], { layers: ['pref-fill'] })[0];
                if (h) { best = h.properties.code; bestD = d; }
            }
        }
        return best || hits[0].properties.code;
    }
    return null;
}

function refreshSelectionOnMap() {
    if (!map || !map.getSource('prefs')) return;
    const code = state.selectedCode || '';
    map.setFilter('pref-selected-fill', ['==', ['get', 'code'], code]);
    map.setFilter('pref-selected-line', ['==', ['get', 'code'], code]);
    map.getSource('capitals').setData(capitalGeoJSON(prefByCode.get(state.selectedCode)));
}

function flyToBounds(b, maxZoom) {
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 30, maxZoom, duration: 1200 });
}

// ===== 選んだ県の表示 =====

function selectPref(code, { fly = true } = {}) {
    const p = prefByCode.get(code);
    if (!p) return;
    state.selectedCode = code;
    renderPref(p);
    refreshSelectionOnMap();
    if (fly) flyToBounds(p.bbox, 9);
    renderList();
}

function renderPref(p) {
    $('pref-hint').hidden = true;
    $('pref-info').hidden = false;
    $('pref-name').textContent = p.ja;
    $('pref-sub').textContent = `${p.kana}・${p.en}`;
    const regionEl = $('pref-region');
    regionEl.innerHTML = '';
    const badge = document.createElement('span');
    badge.className = 'badge badge-region';
    badge.style.background = REGION_COLORS[p.region];
    badge.textContent = p.region;
    regionEl.appendChild(badge);
    $('pref-capital').textContent = `${p.cap.ja}（${p.cap.kana}・${p.cap.en}）`;
    renderPrefVisits();
}

// ===== 一覧・検索 =====

/** カタカナをひらがなに（検索は、ひらがなにそろえて比べる）。 */
function toHiragana(s) {
    return s.replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

function matchesQuery(p, q) {
    if (!q) return true;
    const qh = toHiragana(q);
    const qe = q.toLowerCase();
    return [p.ja, p.kana, p.cap.ja, p.cap.kana].some(s => s.includes(q) || s.includes(qh))
        || p.en.toLowerCase().includes(qe) || p.cap.en.toLowerCase().includes(qe);
}

function renderList() {
    const listEl = $('pref-list');
    const q = state.query.trim();
    const rows = prefs.filter(p => (!state.region || p.region === state.region) && matchesQuery(p, q));
    $('list-count').textContent = `${rows.length} 件`;

    listEl.innerHTML = '';
    if (!rows.length) {
        const li = document.createElement('li');
        li.className = 'empty';
        li.textContent = '見つかりません';
        listEl.appendChild(li);
        return;
    }
    const frag = document.createDocumentFragment();
    REGIONS.forEach(region => {
        const inRegion = rows.filter(p => p.region === region);
        if (!inRegion.length) return;
        const head = document.createElement('li');
        head.className = 'region-head';
        head.textContent = `${region}（${inRegion.length}）`;
        frag.appendChild(head);
        inRegion.forEach(p => {
            const li = document.createElement('li');
            li.dataset.code = p.code;
            if (p.code === state.selectedCode) li.classList.add('selected');
            const sw = document.createElement('span');
            sw.className = 'pref-swatch';
            sw.style.background = REGION_COLORS[p.region];
            li.appendChild(sw);
            const name = document.createElement('span');
            name.className = 'li-name';
            name.textContent = p.ja;
            const sub = document.createElement('span');
            sub.className = 'li-en';
            sub.textContent = `${p.kana}・県庁所在地 ${p.cap.ja}`;
            name.appendChild(sub);
            li.appendChild(name);
            frag.appendChild(li);
        });
    });
    listEl.appendChild(frag);
}

$('pref-list').addEventListener('click', e => {
    const li = e.target.closest('li[data-code]');
    if (!li) return;
    selectPref(li.dataset.code);
    $('map').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('search-input').addEventListener('input', e => {
    state.query = e.target.value;
    renderList();
});

// ===== ボタン =====

function renderRegionBar() {
    const bar = $('region-bar');
    ['', ...REGIONS].forEach(region => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.region = region;
        btn.textContent = region || '全国';
        if (region === state.region) btn.classList.add('active');
        bar.appendChild(btn);
    });
    bar.addEventListener('click', e => {
        const btn = e.target.closest('button[data-region]');
        if (!btn) return;
        state.region = btn.dataset.region;
        bar.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
        if (state.region) flyToBounds(regionBounds[state.region], 8);
        else map.fitBounds(JAPAN_BOUNDS, { padding: 10, duration: 1200 });
        renderList();
    });
}

function renderLegend() {
    const el = $('legend');
    REGIONS.forEach(region => {
        const span = document.createElement('span');
        const sw = document.createElement('i');
        sw.className = 'sw';
        sw.style.background = REGION_COLORS[region];
        span.append(sw, region);
        el.appendChild(span);
    });
}

$('bg-seg').addEventListener('click', e => {
    const btn = e.target.closest('button[data-v]');
    if (!btn || state.bg === btn.dataset.v) return;
    if (state.mode === 'place') { state.placePrevBg = btn.dataset.v; return; }   // 行先を置くあいだは地図のまま（終えたら選んだ背景へ）
    state.bg = btn.dataset.v;
    $('bg-seg').querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
    setStyleForBackground().catch(error => alert(`背景の地図を読み込めませんでした：${error.message}`));
});

// ===== [JP-VISIT] 行ったことのある場所（段階B、2026-12-08、brain #-417） =====

const OWNER = 'palmelo2nd';
const REPO = 'app_data';            // my 向けの個人の記録なので app_data 固定（app_data_repo には従わない）
const VISITS_PATH = 'japan/visits.json';
const VISITED_FILL = '#bcd0fa';     // 行った県（DESIGN.md の主色の薄い色）
const UNVISITED_FILL = '#e6e8ec';
const PLAIN_FILL = '#f4f5f7';
const VISITED_LINE = '#b8481d';     // 両方オンのときの行った県の枠線（選んだ県の青と分けるため濃い橙）
const PIN_COLOR = '#1f4fbf';
const PIN_HL_COLOR = '#c0392b';

const vs = {
    token: st.loadToken(),
    layers: st.loadLayers(),
    remote: vz.emptyData(),   // 前回 GitHub から読んだもの
    sha: '',
    view: vz.emptyData(),     // remote に未送信の操作を当てたもの（画面はこれを出す）
    loaded: false,
    flushing: false,
    sync: { state: 'idle', msg: '' },
    highlightTrip: '',        // 強調している旅行の id
    panel: null,              // 編集の場所に出しているもの { type, id? }
    place: null,              // 行先を置く：{ trip, date, added }
    temp: null,               // 仮のピン：{ lng, lat, judge }
    bulkSet: null,            // 一括入力で印を付けた県
    bulkFixed: null,          // 一括でない記録がある県（外せない）
};

const isOffline = e => e instanceof TypeError;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const prefName = code => (prefByCode.get(code) || {}).ja || '';
const tripMap = () => new Map(vs.view.trips.map(t => [t.id, t]));

// ----- 読み込み・保存・同期 [JP-SYNC] -----

function recompute() {
    vs.view = vz.applyAll(vs.remote, st.loadPending());
}

function loadFromCache() {
    const c = st.loadCache();
    if (!c) return;
    vs.remote = vz.parseData(c.content);
    vs.sha = c.sha;
    vs.loaded = true;
    recompute();
}

async function refreshRemote() {
    if (!vs.token) return;
    try {
        const r = await gh.fetchFile(vs.token, OWNER, REPO, VISITS_PATH);
        vs.remote = r ? vz.parseData(r.content) : vz.emptyData();
        vs.sha = r?.sha || '';
        vs.loaded = true;
        st.saveCache(vz.toText(vs.remote), vs.sha);
        recompute();
        if (vs.sync.state !== 'error') vs.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        vs.sync = syncError(e);
    }
    renderVisitsAll();
}

function syncError(e) {
    return isOffline(e) ? { state: 'offline', msg: '' }
        : { state: 'error', msg: e.status === 401 || e.status === 403 || e.status === 404 ? 'トークンを確かめてください（表示の「設定」）' : e.message };
}

/** 操作を端末に当てて未送信に積み、送る */
function commit(ops) {
    const pending = st.loadPending();
    pending.push(...ops);
    st.savePending(pending);
    recompute();
    renderVisitsAll();
    flush();
}

/** 未送信をまとめて送る：読み直す→古い順に当てる→保存。409・422は3回までやり直す */
async function flush() {
    if (vs.flushing || !vs.token) { renderSync(); return; }
    let pending = st.loadPending();
    if (!pending.length) { renderSync(); return; }
    vs.flushing = true;
    renderSync();
    try {
        for (let attempt = 0; ; attempt++) {
            pending = st.loadPending();
            const n = pending.length;
            const r = await gh.fetchFile(vs.token, OWNER, REPO, VISITS_PATH);
            const remote = r ? vz.parseData(r.content) : vz.emptyData();
            const next = vz.applyAll(remote, pending);
            try {
                const sha = await gh.saveFile(vs.token, OWNER, REPO, VISITS_PATH, vz.toText(next), r?.sha,
                    `japan: 行ったことのある場所を更新（${n}件）`);
                vs.remote = next;
                vs.sha = sha;
                st.saveCache(vz.toText(next), sha);
                st.savePending(st.loadPending().slice(n));   // 送っているあいだに積まれた分は残す
                break;
            } catch (e) {
                if ((e.status === 409 || e.status === 422) && attempt < 2) continue;
                if (e.status === 409 || e.status === 422) throw new Error('ほかの端末との保存がぶつかり続けました');
                throw e;
            }
        }
        vs.sync = { state: 'idle', msg: '' };
    } catch (e) {
        console.warn(e);
        vs.sync = syncError(e);
    } finally {
        vs.flushing = false;
        recompute();
        renderVisitsAll();
    }
    if (st.loadPending().length && vs.sync.state === 'idle') flush();
}

function renderSync() {
    const el = $('sync-status');
    const n = st.loadPending().length;
    let text = '', cls = '';
    if (!vs.token) { text = ''; }
    else if (vs.flushing) { text = `送信中（${n}件）`; cls = 'busy'; }
    else if (vs.sync.state === 'offline') { text = n ? `未送信${n}件（つながったら送ります）` : 'オフライン'; cls = 'warn'; }
    else if (vs.sync.state === 'error') { text = `送れませんでした：${vs.sync.msg}${n ? `（未送信${n}件）` : ''}`; cls = 'error'; }
    else if (n) { text = `未送信${n}件`; cls = 'warn'; }
    else if (vs.loaded) { text = '同期済み'; cls = 'ok'; }
    el.textContent = text;
    el.className = 'sync-status ' + cls;
    el.hidden = !text;
}

// ----- 地図のレイヤー -----

function pinsGeoJSON() {
    const trips = tripMap();
    return {
        type: 'FeatureCollection',
        features: vs.view.pins.filter(p => typeof p.lat === 'number' && typeof p.lng === 'number').map(p => ({
            type: 'Feature',
            properties: { id: p.id, trip: p.trip || '', name: p.name, tripName: (trips.get(p.trip) || {}).name || '' },
            geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
        })),
    };
}

function tempGeoJSON() {
    return { type: 'FeatureCollection', features: vs.temp ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [vs.temp.lng, vs.temp.lat] } }] : [] };
}

/** 行った県の枠線（両方オンのとき。必須⑥） */
function addVisitLayers() {
    map.addLayer({ id: 'visited-line', type: 'line', source: 'prefs',
        filter: ['in', ['get', 'code'], ['literal', []]],
        paint: { 'line-color': VISITED_LINE, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2, 8, 3.5] } });
}

/** ピン・仮のピン（いちばん上に描く） */
function addPinLayers() {
    map.addSource('pins', { type: 'geojson', data: pinsGeoJSON() });
    map.addSource('temp-pin', { type: 'geojson', data: tempGeoJSON() });
    map.addLayer({ id: 'pin-dot', type: 'circle', source: 'pins',
        paint: { 'circle-radius': 5, 'circle-color': PIN_COLOR, 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
    map.addLayer({ id: 'pin-label', type: 'symbol', source: 'pins', minzoom: 7,
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11,
                  'text-anchor': 'left', 'text-offset': [0.7, 0] },
        paint: { 'text-color': PIN_COLOR, 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
    map.addLayer({ id: 'temp-dot', type: 'circle', source: 'temp-pin',
        paint: { 'circle-radius': 8, 'circle-color': '#28a745', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
}

/** レイヤーのチェック・一括入力・強調に合わせて、塗り・枠線・ピンの見え方を変える */
function applyLayerStyle() {
    if (!map || !map.getLayer('pin-dot')) return;
    const bulk = state.mode === 'bulk';
    const showVisits = vs.layers.visits && !!vs.token;
    const visited = bulk ? [...vs.bulkSet] : [...vz.visitedPrefs(vs.view)];
    const inVisited = ['in', ['get', 'code'], ['literal', visited]];
    let fill;
    if (bulk || (showVisits && !vs.layers.prefs)) fill = ['case', inVisited, VISITED_FILL, UNVISITED_FILL];
    else if (vs.layers.prefs) fill = regionColor;
    else fill = PLAIN_FILL;
    map.setPaintProperty('pref-fill', 'fill-color', fill);
    map.setFilter('visited-line', inVisited);
    map.setLayoutProperty('visited-line', 'visibility', showVisits && vs.layers.prefs && !bulk ? 'visible' : 'none');

    map.getSource('pins').setData(pinsGeoJSON());
    map.getSource('temp-pin').setData(tempGeoJSON());
    const pinVis = (showVisits || state.mode === 'place') && !bulk ? 'visible' : 'none';
    map.setLayoutProperty('pin-dot', 'visibility', pinVis);
    map.setLayoutProperty('pin-label', 'visibility', pinVis);
    const hl = vs.highlightTrip;
    const isHl = ['==', ['get', 'trip'], hl];
    map.setPaintProperty('pin-dot', 'circle-color', hl ? ['case', isHl, PIN_HL_COLOR, PIN_COLOR] : PIN_COLOR);
    map.setPaintProperty('pin-dot', 'circle-radius', hl ? ['case', isHl, 7, 4] : 5);
    map.setPaintProperty('pin-dot', 'circle-opacity', hl ? ['case', isHl, 1, 0.45] : 1);
    map.setPaintProperty('pin-label', 'text-color', hl ? ['case', isHl, PIN_HL_COLOR, PIN_COLOR] : PIN_COLOR);
    // 強調した旅行の行先は、縮めていても名前を出す
    map.setFilter('pin-label', null);
    map.setLayerZoomRange('pin-label', hl ? 0 : 7, 24);
    if (hl) map.setFilter('pin-label', isHl);
}

function pinAtPoint(pt) {
    if (!map.getLayer('pin-dot') || map.getLayoutProperty('pin-dot', 'visibility') === 'none') return null;
    const r = 6;
    const hit = map.queryRenderedFeatures([[pt.x - r, pt.y - r], [pt.x + r, pt.y + r]], { layers: ['pin-dot'] })[0];
    return hit ? hit.properties.id : null;
}

/** 旅行の行先が全部入るように寄る（位置のないピンだけなら、その県） */
function fitToPins(pins) {
    const pts = pins.filter(p => typeof p.lat === 'number').map(p => [p.lng, p.lat]);
    if (!pts.length) {
        const boxes = [...new Set(pins.map(p => p.pref))].map(c => (prefByCode.get(c) || {}).bbox).filter(Boolean);
        if (!boxes.length) return;
        const b = boxes.reduce((a, x) => [Math.min(a[0], x[0]), Math.min(a[1], x[1]), Math.max(a[2], x[2]), Math.max(a[3], x[3])]);
        flyToBounds(b, 8);
        return;
    }
    if (pts.length === 1) { map.flyTo({ center: pts[0], zoom: 10, duration: 1000 }); return; }
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 50, maxZoom: 11, duration: 1000 });
}

// ----- 一覧（選んだ県・記録の一覧） -----

/** 旅行と、旅行に入れないピンを新しい順に。code があればその県に行ったものだけ */
function entries(code) {
    const trips = tripMap();
    const out = [];
    for (const t of vs.view.trips) {
        const pins = vs.view.pins.filter(p => p.trip === t.id && (!code || p.pref === code));
        if (code && !pins.length) continue;
        out.push({ type: 'trip', id: t.id, key: vz.sortKey(t.start), period: vz.formatPeriod(t.start, t.end), name: t.name, sub: pins.map(p => p.name).join('・') });
    }
    for (const p of vs.view.pins) {
        if (p.trip && trips.has(p.trip)) continue;
        if (code && p.pref !== code) continue;
        out.push({ type: 'pin', id: p.id, key: vz.sortKey(p.date), period: vz.formatPeriod(p.date, p.date),
            name: p.bulk ? `${p.name}（まとめて記録）` : p.name, sub: code ? '' : prefName(p.pref) });
    }
    return out.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : a.name.localeCompare(b.name, 'ja')));
}

function renderEntries(ul, list, emptyText) {
    ul.innerHTML = '';
    if (!list.length) {
        ul.innerHTML = `<li class="empty">${esc(emptyText)}</li>`;
        return;
    }
    ul.innerHTML = list.map(e => `
        <li data-type="${e.type}" data-id="${esc(e.id)}" class="${e.type === 'trip' && e.id === vs.highlightTrip ? 'selected' : ''}">
          <span class="v-period">${esc(e.period)}</span>
          <span class="li-name">${e.type === 'pin' ? '<span class="v-tag">ピン</span>' : ''}${esc(e.name)}
            ${e.sub ? `<span class="li-en">${esc(e.sub)}</span>` : ''}</span>
        </li>`).join('');
}

function renderPrefVisits() {
    const box = $('pref-visits');
    const code = state.selectedCode;
    if (!code || !vs.token || !vs.layers.visits) { box.hidden = true; return; }
    box.hidden = false;
    renderEntries($('pref-visit-list'), entries(code), 'まだ記録がありません');
}

function renderRecordPanel() {
    const noToken = !vs.token;
    $('record-need-token').hidden = !noToken;
    document.querySelectorAll('#record-actions button').forEach(b => { b.disabled = noToken || state.mode !== 'view'; });
    const list = noToken ? [] : entries('');
    $('record-count').textContent = noToken ? '' : `旅行 ${vs.view.trips.length} 件・行った県 ${vz.visitedPrefs(vs.view).size} / 47`;
    renderEntries($('record-list'), list, noToken ? 'トークンを登録すると、ここに記録が出ます' : 'まだ記録がありません。上のボタンから記録します');
}

function onEntryClick(e) {
    const li = e.target.closest('li[data-id]');
    if (!li) return;
    if (li.dataset.type === 'trip') toggleTrip(li.dataset.id);
    else openPin(li.dataset.id);
}

function toggleTrip(id) {
    if (state.mode !== 'view') return;
    if (vs.highlightTrip === id) {   // もう一度押すと戻る
        vs.highlightTrip = '';
        closePanel();
        return;
    }
    vs.highlightTrip = id;
    openTrip(id);
    fitToPins(vs.view.pins.filter(p => p.trip === id));
}

function renderVisitsAll() {
    // 開いている旅行・ピンが（ほかの端末で）消えていたら閉じる
    if (vs.panel?.type === 'trip' && !vs.view.trips.some(t => t.id === vs.panel.id)) vs.panel = null;
    if (vs.panel?.type === 'pin' && !vs.view.pins.some(p => p.id === vs.panel.id)) vs.panel = null;
    if (vs.highlightTrip && !vs.view.trips.some(t => t.id === vs.highlightTrip)) vs.highlightTrip = '';
    renderSync();
    renderRecordPanel();
    renderPrefVisits();
    applyLayerStyle();
    if (vs.panel?.type === 'trip') renderTripDetail(vs.panel.id);
    if (vs.panel?.type === 'pin' && !$('edit-panel').hidden && !document.activeElement?.closest?.('#edit-panel')) renderPinEdit(vs.panel.id);
}

// ----- 編集の場所（地図のすぐ下） -----

function showPanel(html, info) {
    vs.panel = info;
    const el = $('edit-panel');
    el.innerHTML = html;
    el.hidden = false;
}

function closePanel() {
    vs.panel = null;
    $('edit-panel').hidden = true;
    $('edit-panel').innerHTML = '';
    if (state.mode === 'view') vs.highlightTrip = '';
    renderVisitsAll();
}

function scrollToPanel() {
    const el = $('edit-panel');
    if (el.hidden) return;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight - 80) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function dateFields(prefix, value) {
    const { y, m, d } = vz.splitDate(value);
    return `<span class="date-fields">
        <input type="number" inputmode="numeric" id="${prefix}-y" class="in-y" placeholder="年" value="${esc(y)}" min="1900" max="2100">年
        <input type="number" inputmode="numeric" id="${prefix}-m" class="in-md" placeholder="月" value="${esc(m)}" min="1" max="12">月
        <input type="number" inputmode="numeric" id="${prefix}-d" class="in-md" placeholder="日" value="${esc(d)}" min="1" max="31">日
      </span>`;
}
const readDate = prefix => vz.joinDate($(`${prefix}-y`).value, $(`${prefix}-m`).value, $(`${prefix}-d`).value);

function prefOptions(selected) {
    return `<option value="">（県を選ぶ）</option>` + prefs.map(p =>
        `<option value="${p.code}"${p.code === selected ? ' selected' : ''}>${esc(p.ja)}</option>`).join('');
}

// 旅行を記録・直す
function openTripForm(id) {
    const t = id ? vs.view.trips.find(x => x.id === id) : null;
    showPanel(`
      <h3 class="panel-title">${t ? '旅行を直す' : '旅行を記録'}</h3>
      <div class="form">
        <label>名前<input type="text" id="tf-name" value="${esc(t?.name || '')}" placeholder="例：金沢旅行"></label>
        <div class="form-row"><span class="label">開始</span>${dateFields('tf-s', t?.start)}</div>
        <div class="form-row"><span class="label">終了</span>${dateFields('tf-e', t?.end && t.end !== t.start ? t.end : '')}</div>
        <p class="hint">年だけ・年と月だけでも、空（時期不明）でも登録できます。終了が空なら開始と同じ日です。</p>
        <label>メモ<textarea id="tf-note" rows="2">${esc(t?.note || '')}</textarea></label>
        <details class="help"><summary>写真のURL（任意）</summary>
          <input type="url" id="tf-photo" value="${esc(t?.photo || '')}" placeholder="https://…（写真アルバムのリンク）"></details>
        <div class="btn-row">
          <button type="button" class="btn-primary" id="tf-save">登録</button>
          <button type="button" class="btn-sub" id="tf-cancel">やめる</button>
        </div>
      </div>`, { type: 'tripForm', id });
    $('tf-name').focus();
    $('tf-cancel').onclick = () => (id ? openTrip(id) : closePanel());
    $('tf-save').onclick = () => {
        const name = $('tf-name').value.trim();
        if (!name) { alert('名前を入れてください'); return; }
        const start = readDate('tf-s');
        const end = readDate('tf-e') || start;
        if (start && end && end < start) { alert('終了が開始より前になっています'); return; }
        const now = vz.nowIso();
        const item = { id: t?.id || vz.newId('t'), name, start, end, note: $('tf-note').value.trim(),
            photo: $('tf-photo').value.trim(), created: t?.created || now, updated: now };
        commit([{ kind: 'trip', op: 'upsert', item, base: t?.updated || '' }]);
        if (t) openTrip(t.id);
        else { vs.highlightTrip = item.id; startPlace({ trip: item.id, date: '' }); }
    };
    scrollToPanel();
}

// ピンだけ置く（旅行に入れない）
function openPinOnlyForm() {
    showPanel(`
      <h3 class="panel-title">ピンだけ置く</h3>
      <p class="hint">旅行に入れない行先（日帰り・帰省・通っただけ）。あとで旅行に入れられます。</p>
      <div class="form">
        <div class="form-row"><span class="label">日付</span>${dateFields('po', '')}</div>
        <p class="hint">年だけ・年と月だけ・空（時期不明）でもかまいません。</p>
        <div class="btn-row">
          <button type="button" class="btn-primary" id="po-next">行先を置く</button>
          <button type="button" class="btn-sub" id="po-cancel">やめる</button>
        </div>
      </div>`, { type: 'pinOnly' });
    $('po-cancel').onclick = closePanel;
    $('po-next').onclick = () => startPlace({ trip: '', date: readDate('po') });
    scrollToPanel();
}

// 旅行の中身
function openTrip(id) {
    vs.highlightTrip = id;
    renderTripDetail(id);
    renderVisitsAll();
    scrollToPanel();
}

function renderTripDetail(id) {
    const t = vs.view.trips.find(x => x.id === id);
    if (!t) return;
    const pins = vs.view.pins.filter(p => p.trip === id);
    showPanel(`
      <div class="list-head"><h3 class="panel-title">${esc(t.name)}</h3><button type="button" class="link-btn" id="td-close">閉じる</button></div>
      <p class="v-meta">${esc(vz.formatPeriod(t.start, t.end))}</p>
      ${t.note ? `<p class="v-note">${esc(t.note)}</p>` : ''}
      ${t.photo ? `<p><a href="${esc(t.photo)}" target="_blank" rel="noopener">写真</a></p>` : ''}
      <ul class="country-list v-list" id="td-pins">${pins.length ? pins.map(p => `
        <li data-type="pin" data-id="${esc(p.id)}"><span class="li-name">${esc(p.name)}
          <span class="li-en">${esc(prefName(p.pref))}${p.lat === null ? '・位置なし' : ''}${p.note ? '・' + esc(p.note) : ''}</span></span></li>`).join('')
        : '<li class="empty">行先がまだありません</li>'}</ul>
      <div class="btn-row">
        <button type="button" class="btn-primary" id="td-add">行先を足す</button>
        <button type="button" class="btn-sub" id="td-edit">直す</button>
        <button type="button" class="btn-danger" id="td-del">消す</button>
      </div>`, { type: 'trip', id });
    $('td-close').onclick = closePanel;
    $('td-pins').onclick = e => { const li = e.target.closest('li[data-id]'); if (li) openPin(li.dataset.id); };
    $('td-add').onclick = () => startPlace({ trip: id, date: '' });
    $('td-edit').onclick = () => openTripForm(id);
    $('td-del').onclick = () => {
        if (!confirm(`旅行「${t.name}」${pins.length ? `と行先${pins.length}件` : ''}を消します。よろしいですか？`)) return;
        commit([{ kind: 'trip', op: 'delete', id, base: t.updated },
            ...pins.map(p => ({ kind: 'pin', op: 'delete', id: p.id, base: p.updated }))]);
        closePanel();
    };
}

// ピンを直す・消す・旅行に入れる
function openPin(id) {
    if (state.mode !== 'view') return;
    renderPinEdit(id);
    scrollToPanel();
}

function renderPinEdit(id) {
    const p = vs.view.pins.find(x => x.id === id);
    if (!p) return;
    const trips = vs.view.trips.slice().sort((a, b) => (vz.sortKey(a.start) < vz.sortKey(b.start) ? 1 : -1));
    showPanel(`
      <div class="list-head"><h3 class="panel-title">行先</h3><button type="button" class="link-btn" id="pe-close">閉じる</button></div>
      <div class="form">
        <label>場所の名前<input type="text" id="pe-name" value="${esc(p.name)}"></label>
        <label>県<select id="pe-pref">${prefOptions(p.pref)}</select></label>
        <p class="hint">${p.lat === null ? '位置は残していません（県だけ）' : `位置：${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`}${p.prefBy === 'auto' ? '・県は位置から判定' : ''}</p>
        <label>旅行に入れる<select id="pe-trip"><option value="">（旅行に入れない）</option>${trips.map(t =>
            `<option value="${esc(t.id)}"${t.id === p.trip ? ' selected' : ''}>${esc(vz.formatPeriod(t.start, t.end))}　${esc(t.name)}</option>`).join('')}</select></label>
        <div class="form-row" id="pe-date-row"><span class="label">日付</span>${dateFields('pe', p.date)}</div>
        <label>一言メモ<input type="text" id="pe-note" value="${esc(p.note || '')}"></label>
        <details class="help"><summary>写真のURL（任意）</summary>
          <input type="url" id="pe-photo" value="${esc(p.photo || '')}" placeholder="https://…"></details>
        <div class="btn-row">
          <button type="button" class="btn-primary" id="pe-save">直す</button>
          <button type="button" class="btn-danger" id="pe-del">消す</button>
        </div>
      </div>`, { type: 'pin', id });
    const syncDateRow = () => { $('pe-date-row').hidden = !!$('pe-trip').value; };
    syncDateRow();
    $('pe-trip').onchange = syncDateRow;
    $('pe-close').onclick = closePanel;
    $('pe-save').onclick = () => {
        const pref = $('pe-pref').value;
        if (!pref) { alert('県を選んでください'); return; }
        const trip = $('pe-trip').value;
        const item = { ...p, name: $('pe-name').value.trim() || prefName(pref), note: $('pe-note').value.trim(),
            photo: $('pe-photo').value.trim(), trip, date: trip ? '' : readDate('pe'), updated: vz.nowIso() };
        if (pref !== p.pref) { item.pref = pref; item.prefBy = 'manual'; }
        if (item.bulk && (item.name !== p.name || trip || item.date)) item.bulk = false;   // 中身を入れたら一括の印を外す
        commit([{ kind: 'pin', op: 'upsert', item, base: p.updated }]);
        if (trip) openTrip(trip); else closePanel();
    };
    $('pe-del').onclick = () => {
        if (!confirm(`「${p.name}」を消します。よろしいですか？`)) return;
        commit([{ kind: 'pin', op: 'delete', id, base: p.updated }]);
        if (p.trip && vs.view.trips.some(t => t.id === p.trip)) openTrip(p.trip); else closePanel();
    };
}

// ----- 行先を置く（必須①③） -----

function setMode(mode, text) {
    state.mode = mode;
    $('mode-bar').hidden = mode === 'view';
    $('mode-text').textContent = text || '';
    document.body.classList.toggle('is-placing', mode !== 'view');
}

function startPlace(place) {
    vs.place = { ...place, added: 0 };
    vs.temp = null;
    setMode('place', '地図を押して行先を置く');
    // 入力中は背景の地図をはじめから出す
    if (state.bg !== 'ofm') {
        state.placePrevBg = state.bg;
        state.bg = 'ofm';
        setStyleForBackground().catch(error => alert(`背景の地図を読み込めませんでした：${error.message}`));
    } else state.placePrevBg = null;
    $('bg-seg').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.v === 'ofm'));
    renderPlacePanel();
    renderVisitsAll();
    $('map').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function endPlace() {
    const trip = vs.place?.trip;
    vs.place = null;
    vs.temp = null;
    setMode('view');
    if (state.placePrevBg && state.placePrevBg !== state.bg) {
        state.bg = state.placePrevBg;
        setStyleForBackground().catch(error => console.warn(error));
    }
    state.placePrevBg = null;
    $('bg-seg').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.v === state.bg));
    if (trip && vs.view.trips.some(t => t.id === trip)) { openTrip(trip); fitToPins(vs.view.pins.filter(p => p.trip === trip)); }
    else closePanel();
}

function renderPlacePanel() {
    const t = vs.place.trip ? vs.view.trips.find(x => x.id === vs.place.trip) : null;
    const head = t ? `「${esc(t.name)}」の行先` : `ピン（${esc(vz.formatPeriod(vs.place.date, vs.place.date))}）`;
    showPanel(`
      <div class="list-head"><h3 class="panel-title">${head}</h3><span class="count">${vs.place.added ? `${vs.place.added}件置きました` : ''}</span></div>
      <div class="btn-row">
        <button type="button" class="btn-sub" id="pl-here">現在地に置く</button>
        <button type="button" class="btn-sub" id="pl-end">終わる</button>
      </div>
      <div id="pl-form"></div>
      <p class="hint" id="pl-hint">${vs.temp ? '' : '地図を押すと、そこに行先の仮のピンを置きます。'}</p>`, { type: 'place' });
    $('pl-end').onclick = endPlace;
    $('pl-here').onclick = placeHere;
    if (vs.temp) renderPlaceForm();
}

function placeHere() {
    if (!navigator.geolocation) { alert('この端末では現在地を使えません'); return; }
    const btn = $('pl-here');
    btn.disabled = true;
    btn.textContent = '現在地を調べています…';
    navigator.geolocation.getCurrentPosition(pos => {
        btn.disabled = false;
        btn.textContent = '現在地に置く';
        setTemp(pos.coords.longitude, pos.coords.latitude);
        map.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: Math.max(map.getZoom(), 12), duration: 800 });
    }, err => {
        btn.disabled = false;
        btn.textContent = '現在地に置く';
        alert(`現在地を取れませんでした（${err.message}）`);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}

function judgeText(j) {
    if (!j) return '判定：県が決まりません（選んでください）';
    return `判定：${prefName(j.code)}${j.how === 'near' ? `（いちばん近い県。約${Math.round(j.km)}km）` : ''}`;
}

/** 仮のピンを置く・動かす。入れかけた名前などは残し、判定と県だけ直す（手で選んだ県はそのまま） */
function setTemp(lng, lat) {
    const judge = geo.prefOf(lng, lat);
    const manual = vs.temp?.manual || false;
    vs.temp = { lng, lat, judge, manual };
    applyLayerStyle();
    if (!$('pl-name')) { renderPlaceForm(); return; }
    $('pl-judge').textContent = judgeText(judge);
    if (!manual) $('pl-pref').value = judge ? judge.code : '';
}

function renderPlaceForm() {
    const j = vs.temp.judge;
    $('pl-hint').textContent = '';
    $('pl-form').innerHTML = `
      <div class="form">
        <label>場所の名前<input type="text" id="pl-name" placeholder="空なら県名"></label>
        <p class="judge" id="pl-judge">${esc(judgeText(j))}</p>
        <label>県<select id="pl-pref">${prefOptions(j ? j.code : '')}</select></label>
        <label>一言メモ（任意）<input type="text" id="pl-note"></label>
        <label class="check"><input type="checkbox" id="pl-hide"> 位置を残さない（県だけ。自宅・実家など）</label>
        <div class="btn-row">
          <button type="button" class="btn-primary" id="pl-save">登録</button>
          <button type="button" class="btn-sub" id="pl-cancel">やめる</button>
        </div>
      </div>`;
    $('pl-pref').onchange = () => { if (vs.temp) vs.temp.manual = true; };
    $('pl-cancel').onclick = () => { vs.temp = null; renderPlacePanel(); applyLayerStyle(); };
    $('pl-save').onclick = savePlace;
}

function savePlace() {
    const pref = $('pl-pref').value;
    if (!pref) { alert('県を選んでください'); return; }
    const hide = $('pl-hide').checked;
    const judged = vs.temp.judge?.code;
    const now = vz.nowIso();
    const item = {
        id: vz.newId('p'), trip: vs.place.trip, name: $('pl-name').value.trim() || prefName(pref), note: $('pl-note').value.trim(),
        country: 'JP', pref, prefBy: !hide && pref === judged ? 'auto' : 'manual',
        lat: hide ? null : Math.round(vs.temp.lat * 1e5) / 1e5, lng: hide ? null : Math.round(vs.temp.lng * 1e5) / 1e5,
        date: vs.place.trip ? '' : vs.place.date, bulk: false, photo: '', created: now, updated: now,
    };
    vs.place.added++;
    vs.temp = null;
    commit([{ kind: 'pin', op: 'upsert', item, base: '' }]);
    renderPlacePanel();   // 続けて次の行先を置ける
}

// ----- 県をまとめて記録（一括入力） -----

function startBulk() {
    const bulkPrefs = new Set(vs.view.pins.filter(p => p.bulk).map(p => p.pref));
    vs.bulkFixed = new Set(vs.view.pins.filter(p => !p.bulk).map(p => p.pref));
    vs.bulkSet = new Set([...bulkPrefs, ...vs.bulkFixed]);
    vs.highlightTrip = '';
    setMode('bulk', '県を押して「行った」の印を付ける・外す');
    renderBulkPanel();
    renderVisitsAll();
    $('map').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderBulkPanel() {
    showPanel(`
      <h3 class="panel-title">県をまとめて記録</h3>
      <p class="hint">地図の県を押すたびに「行った」の印が付く・外れます。旅行やピンの記録がある県は外せません。印を付けた県のうち記録のない県に、日付なしの記録（まとめて記録）を1件ずつ作ります。</p>
      <p class="count" id="bulk-count">印：${vs.bulkSet.size} / 47</p>
      <div class="btn-row">
        <button type="button" class="btn-primary" id="bulk-save">登録</button>
        <button type="button" class="btn-sub" id="bulk-cancel">やめる</button>
      </div>`, { type: 'bulk' });
    $('bulk-cancel').onclick = endBulk;
    $('bulk-save').onclick = saveBulk;
}

function toggleBulk(code) {
    if (vs.bulkFixed.has(code)) { toast(`${prefName(code)}は記録があるので外せません`); return; }
    if (vs.bulkSet.has(code)) vs.bulkSet.delete(code); else vs.bulkSet.add(code);
    $('bulk-count').textContent = `印：${vs.bulkSet.size} / 47`;
    applyLayerStyle();
}

function saveBulk() {
    const have = vz.visitedPrefs(vs.view);
    const now = vz.nowIso();
    const ops = [];
    for (const code of vs.bulkSet) {
        if (have.has(code)) continue;   // 既に記録のある県は何もしない
        ops.push({ kind: 'pin', op: 'upsert', base: '', item: {
            id: vz.newId('p'), trip: '', name: prefName(code), note: '', country: 'JP', pref: code, prefBy: 'manual',
            lat: null, lng: null, date: '', bulk: true, photo: '', created: now, updated: now } });
    }
    for (const p of vs.view.pins) {   // 印を外した県の一括のピンは消す（一括でないピンは消さない）
        if (p.bulk && !vs.bulkSet.has(p.pref)) ops.push({ kind: 'pin', op: 'delete', id: p.id, base: p.updated });
    }
    endBulk();
    if (ops.length) commit(ops);
    toast(ops.length ? `${ops.length}件を記録しました` : '変わったところはありません');
}

function endBulk() {
    vs.bulkSet = null;
    vs.bulkFixed = null;
    setMode('view');
    closePanel();
}

function toast(msg) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2500);
}

// ----- レイヤーのチェック・設定・はじめ -----

function renderLayerChecks() {
    $('layer-prefs').checked = vs.layers.prefs;
    $('layer-visits').checked = vs.layers.visits;
    $('layer-need-token').hidden = !!vs.token || !vs.layers.visits;
}

['layer-prefs', 'layer-visits'].forEach(id => $(id).addEventListener('change', () => {
    vs.layers = { prefs: $('layer-prefs').checked, visits: $('layer-visits').checked };
    st.saveLayers(vs.layers);
    renderLayerChecks();
    renderVisitsAll();
}));

$('record-actions').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn || state.mode !== 'view') return;
    vs.highlightTrip = '';
    if (btn.dataset.act === 'trip') openTripForm(null);
    else if (btn.dataset.act === 'pin') openPinOnlyForm();
    else if (btn.dataset.act === 'bulk') startBulk();
    renderVisitsAll();
});
$('record-list').addEventListener('click', onEntryClick);
$('pref-visit-list').addEventListener('click', onEntryClick);
$('mode-end').addEventListener('click', () => (state.mode === 'place' ? endPlace() : endBulk()));

$('token-save').addEventListener('click', () => {
    const token = $('token-input').value.trim();
    if (!token) { alert('トークンを入れてください'); return; }
    vs.token = token;
    st.saveToken(token);
    $('token-input').value = '';
    $('token-state').textContent = '登録済み';
    renderLayerChecks();
    renderVisitsAll();
    refreshRemote().then(flush);
});

function startVisits() {
    $('token-state').textContent = vs.token ? '登録済み' : '未登録';
    renderLayerChecks();
    if (vs.token) loadFromCache();
    renderVisitsAll();
    if (vs.token) refreshRemote().then(flush);
    window.addEventListener('online', () => { vs.sync = { state: 'idle', msg: '' }; flush(); });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && vs.token && !vs.flushing) refreshRemote().then(flush);
    });
}

// ===== はじめ =====
(async () => {
    renderRegionBar();
    renderLegend();
    try {
        await loadData();
    } catch (error) {
        $('pref-hint').textContent = `県のデータを読み込めませんでした（${error.message}）。キャッシュ更新を押してください。`;
        return;
    }
    renderList();
    buildMap();
    startVisits();
})();
