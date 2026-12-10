// [BM-VIEW] 人体マップ（2026-12-10、brain #-446）。今のメニューが効く筋肉を人体図の色で見る読み取り専用のアプリ。
// データは app_data/bodymap/menu.json（メニューを変えた部署がd03と一緒に直す）。
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { FIGURE } from './modules/figure.js?v=1';
import { PART_NAMES, summarize } from './modules/load.js?v=1';
import { fetchFile } from './modules/github.js?v=1';
import { loadToken, saveToken, loadCache, saveCache, loadLayer, saveLayer } from './modules/storage.js?v=1';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
document.getElementById('app-version-badge').textContent = CURRENT_VERSION ? `v${CURRENT_VERSION}` : '';

const OWNER = 'palmelo2nd';
const REPO = 'app_data';   // my専用なので固定
const DATA_PATH = 'bodymap/menu.json';
const LAYERS = ['筋トレ', 'ストレッチ'];   // 次の版で、筋肉の基礎知識・臓器・病気を足す

let data = null;            // { 更新日, メニュー: [...] }
let layer = LAYERS.includes(loadLayer()) ? loadLayer() : LAYERS[0];
let pinned = null;          // 押した部位
let hovered = null;         // カーソルを合わせている部位
let picked = null;          // 一覧で押したメニュー（逆引き）

const view = document.getElementById('map-view');
const tokenInput = document.querySelector('.js-token-input');

function escapeHtml(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function setStatus(cls, text) {
    document.getElementById('network-status-top').innerHTML = `<span class="status-badge ${cls}">${escapeHtml(text)}</span>`;
}
function showMessage(text) { view.innerHTML = `<div class="panel"><p class="sub">${escapeHtml(text)}</p></div>`; }

// ===== 読み込み（圏外のときは前回の内容） =====

function parseMenu(text) {
    const json = JSON.parse(text);
    if (!Array.isArray(json.メニュー)) throw new Error('menu.jsonに「メニュー」がありません');
    return json;
}

async function load(token) {
    if (!token) { showMessage('トークンを入れて「読込」を押してください。'); return; }
    try {
        const text = await fetchFile(token, OWNER, REPO, DATA_PATH);
        data = parseMenu(text);
        saveCache(text);
        saveToken(token);
        setStatus('online-badge', 'オンライン（最新）');
    } catch (error) {
        console.error(error);
        const cached = error instanceof TypeError ? loadCache() : null;   // fetchそのものの失敗＝圏外
        if (!cached) {
            setStatus('error-badge', '読み込み失敗');
            if (!data) showMessage(`メニューを読み込めませんでした（${error.message}）。トークンと電波を確かめて「読込」を押してください。`);
            return;
        }
        data = parseMenu(cached);
        setStatus('offline-badge', 'オフライン（前回の内容）');
    }
    pinned = hovered = picked = null;
    render();
}

// ===== 図 =====

const menusOfLayer = () => data.メニュー.filter(m => m.レイヤー === layer);

// 部位の色のクラス。逆引き中は、そのメニューの部位だけを塗る
function partClass(slug, sum) {
    if (picked) {
        const main = (picked.主 || []).includes(slug);
        if (!main && !(picked.補助 || []).includes(slug)) return 'lv0';
        if (layer === 'ストレッチ') return 'stretch';
        if (picked.軽い運動) return 'light';
        return main ? 'lv3' : 'lv1';
    }
    const p = sum.parts[slug];
    if (!p) return 'lv0';
    if (layer === 'ストレッチ') return 'stretch';
    return p.level ? `lv${p.level}` : p.light ? 'light' : 'lv0';
}

function figureHtml(side, label) {
    const { viewBox, parts } = FIGURE[side];
    const shapes = parts.map(p => {
        const name = PART_NAMES[p.slug];
        return `<g${name ? ` class="part" data-part="${p.slug}"` : ' class="other"'}>${p.d.map(d => `<path d="${d}"/>`).join('')}</g>`;
    }).join('');
    return `<figure><svg viewBox="${viewBox}" role="img" aria-label="人体図（${label}）">${shapes}</svg><figcaption>${label}</figcaption></figure>`;
}

function legendHtml() {
    const item = (cls, text) => `<span class="key"><span class="swatch ${cls}"></span>${text}</span>`;
    if (layer === 'ストレッチ') return `<div class="legend">${item('stretch', '今のメニューの対象')}${item('lv0', 'なし')}</div>`;
    if (picked) return `<div class="legend">${picked.軽い運動 ? item('light', '軽い運動') : item('lv3', '主に効く') + item('lv1', '補助')}</div>`;
    return `<div class="legend">${item('lv4', '10以上')}${item('lv3', '7〜9')}${item('lv2', '4〜6')}${item('lv1', '1〜3')}${item('light', '軽い運動')}${item('lv0', 'なし')}</div>`;
}

function infoHtml(sum) {
    const slug = hovered || pinned;
    if (slug) {
        const p = sum.parts[slug];
        const head = `<h2>${escapeHtml(PART_NAMES[slug])}${p?.total ? `<span class="total">週 ${p.total}セット分</span>` : ''}</h2>`;
        if (!p) return `${head}<p class="sub">今の${layer}のメニューにはありません。</p>`;
        const role = i => i.軽い運動 ? ['light', '軽い運動'] : layer === 'ストレッチ' ? ['stretch', '対象'] : i.役 === '主' ? ['main', '主'] : ['assist', '補助'];
        return `${head}<ul>${p.items.map(i => { const [cls, text] = role(i); return `<li><span class="role ${cls}">${text}</span>${escapeHtml(i.名前)}</li>`; }).join('')}</ul>`;
    }
    if (picked) {
        const names = key => (picked[key] || []).map(s => escapeHtml(PART_NAMES[s] || s)).join('、');
        const label = layer === 'ストレッチ' || picked.軽い運動 ? '対象' : '主に効く';
        return `<h2>${escapeHtml(picked.名前)}${picked.週の目標セット ? `<span class="total">週の目標 ${escapeHtml(picked.週の目標セット)}セット</span>` : ''}</h2>
          <p>${label}：${names('主')}</p>${picked.補助?.length ? `<p>補助：${names('補助')}</p>` : ''}${picked.補足 ? `<p class="sub">${escapeHtml(picked.補足)}</p>` : ''}`;
    }
    return '<p class="sub">筋肉にカーソルを合わせるか押すと、効いているメニューが出ます。</p>';
}

// 色・説明・凡例だけを書き換える（図は作り直さない。カーソルを動かすたびに呼ぶため）
function paint() {
    const sum = summarize(data.メニュー, layer);
    view.querySelectorAll('[data-part]').forEach(g => {
        const slug = g.dataset.part;
        g.setAttribute('class', `part ${partClass(slug, sum)}${slug === (hovered || pinned) ? ' focus' : ''}`);
    });
    view.querySelector('#info').innerHTML = infoHtml(sum);
    view.querySelector('#legend').innerHTML = legendHtml();
    view.querySelectorAll('[data-menu]').forEach(b => b.setAttribute('aria-pressed', String(menusOfLayer()[b.dataset.menu] === picked)));
}

// 押した場所の部位。細い筋肉を指で押しやすいよう、真下に無ければ近くを探す
function partAt(x, y) {
    for (const r of [0, 6, 12]) {
        for (let i = 0; i < (r ? 8 : 1); i++) {
            const a = i * Math.PI / 4;
            const slug = document.elementFromPoint(x + r * Math.cos(a), y + r * Math.sin(a))?.closest('[data-part]')?.dataset.part;
            if (slug) return slug;
        }
    }
    return null;
}

function render() {
    const { problems } = summarize(data.メニュー, layer);
    view.innerHTML = `
      <div class="seg" role="group" aria-label="レイヤー">${LAYERS.map(l => `<button data-layer="${l}" aria-pressed="${l === layer}">${l}</button>`).join('')}</div>
      ${problems.length ? `<div class="notice">${problems.map(escapeHtml).join('<br>')}</div>` : ''}
      <div class="columns"><div class="panel figure-panel">
        <div id="legend"></div>
        <div class="figures">${figureHtml('front', '前')}${figureHtml('back', '後ろ')}</div>
      </div><div>
      <div class="panel" id="info" aria-live="polite"></div>
      <div class="panel"><h2>メニュー</h2>
        <div class="menus">${menusOfLayer().map((m, i) => `<button data-menu="${i}">${escapeHtml(m.名前)}</button>`).join('') || '<p class="sub">メニューがありません。</p>'}</div>
        <p class="sub">押すと、そのメニューの筋肉だけが光ります。もう一度押すと全体に戻ります。</p></div></div></div>
      <details class="panel"><summary>色の決め方と出典</summary>
        <p class="sub">筋トレの色は、週の目標セット数×（主1・補助0.5）の合計です。集まり具合の目安で、実際のきつさとは違います。首・肩の軽い運動は計算に入れず、筋トレの色がない場所だけ水色にしています。</p>
        <p class="sub">メニューの更新日：${escapeHtml(data.更新日 || '不明')}</p>
        <p class="sub">図：<a href="https://github.com/HichamELBSI/react-native-body-highlighter" target="_blank" rel="noopener">react-native-body-highlighter</a>（Copyright (c) 2022 ELABBASSI Hicham、<a href="LICENSE-figure.txt" target="_blank">MIT License</a>）</p></details>`;

    view.querySelectorAll('[data-layer]').forEach(b => b.addEventListener('click', () => {
        layer = b.dataset.layer;
        saveLayer(layer);
        pinned = hovered = picked = null;
        render();
    }));
    view.querySelectorAll('[data-menu]').forEach(b => b.addEventListener('click', () => {
        const m = menusOfLayer()[b.dataset.menu];
        picked = picked === m ? null : m;
        pinned = hovered = null;
        paint();
        if (picked) view.querySelector('.figure-panel').scrollIntoView({ block: 'nearest' });
    }));
    const figures = view.querySelector('.figures');
    const hover = slug => { if (slug !== hovered) { hovered = slug; paint(); } };
    figures.addEventListener('pointermove', e => {
        if (e.pointerType === 'mouse') hover(e.target.closest('[data-part]')?.dataset.part || null);
    });
    figures.addEventListener('pointerleave', () => hover(null));
    figures.addEventListener('click', e => {
        const slug = partAt(e.clientX, e.clientY);
        pinned = slug === pinned ? null : slug;
        picked = null;
        paint();
        if (slug) view.querySelector('#info').scrollIntoView({ block: 'nearest' });   // 低い画面では説明が下に隠れるため
    });
    paint();
}

// ===== 上のバー =====

document.querySelector('.js-load-btn').addEventListener('click', () => load(tokenInput.value.trim()));

document.querySelector('.js-cache-reset-btn').addEventListener('click', async () => {
    if (!confirm('キャッシュを更新して最新版を読み込み直します。よろしいですか？')) return;
    try {
        // 自分の名前で始まるキャッシュだけを消す（app/CLAUDE.mdの決まり）
        const keys = 'caches' in window ? await caches.keys() : [];
        await Promise.all(keys.filter(k => k.startsWith('bodymap-')).map(k => caches.delete(k)));
    } catch (error) { console.error(error); }
    location.href = `${location.pathname}?nocache=${Date.now()}`;
});

// ===== 初期化 =====

tokenInput.value = loadToken() || '';
load(tokenInput.value);
