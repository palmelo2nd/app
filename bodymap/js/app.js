// [BM-VIEW] 人体マップ（2026-12-10、brain #-446）。今のメニューが効く筋肉と、筋肉・臓器の基礎知識を人体図で見る読み取り専用のアプリ。
// データは app_data/bodymap/menu.json（メニューを変えた部署がd03と一緒に直す）。
// JS/CSSを変更した際は、index.html・このファイルのimportの?v=Nを全部同じ新しい値に揃えること。
import { FIGURE } from './modules/figure.js?v=4';
import { MUSCLES, HIDDEN, LINES } from './modules/muscles.js?v=4';
import { MUSCLE_BY_ID, summarize } from './modules/load.js?v=4';
import { fetchFile } from './modules/github.js?v=4';
import { escapeHtml, factsHtml, foldedHtml, groupsHtml } from './modules/html.js?v=4';
import { SEXES, inSex, hasFigure, loadFigure, organFigureHtml, paintOrgans, organInfoHtml, organListHtml } from './modules/organ_view.js?v=4';
import { isCancer, cancerInSex, organsOf, cancerInfoHtml, cancerListHtml } from './modules/cancer_view.js?v=4';
import { loadToken, saveToken, loadCache, saveCache, loadLayer, saveLayer, loadSex, saveSex } from './modules/storage.js?v=4';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
document.getElementById('app-version-badge').textContent = CURRENT_VERSION ? `v${CURRENT_VERSION}` : '';

const OWNER = 'palmelo2nd';
const REPO = 'app_data';   // my専用なので固定
const DATA_PATH = 'bodymap/menu.json';
const KNOWLEDGE = '筋肉';   // 筋肉の名前・基礎知識のレイヤー（[BM-MUSCLE]）
const ORGAN = '臓器';       // 臓器の名前・基礎知識のレイヤー（[BM-ORGAN]）。筋肉とは別の図
const CANCER = '病気';      // がんのレイヤー（[BM-CANCER]）。図は「臓器」と同じもの
const LAYERS = ['筋トレ', 'ストレッチ', KNOWLEDGE, ORGAN, CANCER];
const usesOrganFigure = () => layer === ORGAN || layer === CANCER;

let data = null;            // { 更新日, メニュー: [...] }
let layer = LAYERS.includes(loadLayer()) ? loadLayer() : LAYERS[0];
let sex = SEXES.includes(loadSex()) ? loadSex() : SEXES[0];   // 臓器の図の性別
let figureFailed = false;   // 臓器の図を読み込めなかった
let pinned = null;          // 押した筋肉・臓器のid（「病気」の一覧で選んだがんは cancer: で始まる）
let hovered = null;         // カーソルを合わせている筋肉・臓器のid
let picked = null;          // 一覧で押したメニュー（逆引き）

const view = document.getElementById('map-view');
const tokenInput = document.querySelector('.js-token-input');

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

// 筋肉の色のクラス。逆引き中は、そのメニューの筋肉だけを塗る
function partClass(id, sum, pick) {
    if (layer === KNOWLEDGE) return `tint${MUSCLE_BY_ID[id].色}`;
    if (picked) {
        const p = pick.parts[id];
        if (!p) return 'lv0';
        if (layer === 'ストレッチ') return 'stretch';
        if (p.light) return 'light';
        return p.items[0].役 === '主' ? 'lv3' : 'lv1';
    }
    const p = sum.parts[id];
    if (!p) return 'lv0';
    if (layer === 'ストレッチ') return 'stretch';
    return p.level ? `lv${p.level}` : p.light ? 'light' : 'lv0';
}

function figureHtml(side, label) {
    const { viewBox, parts } = FIGURE[side];
    const shapes = parts.flatMap(p => p.d.map((d, i) => {
        const id = LINES[side][`${p.slug}:${i}`];
        return `<path d="${d}"${id ? ` class="part" data-part="${id}"` : ' class="other"'}/>`;
    })).join('');
    return `<figure><svg viewBox="${viewBox}" role="img" aria-label="人体図（${label}）">${shapes}</svg><figcaption>${label}</figcaption></figure>`;
}

function legendHtml() {
    const item = (cls, text) => `<span class="key"><span class="swatch ${cls}"></span>${text}</span>`;
    if (layer === CANCER) return '<div class="legend">色は臓器の区切りを見分けるためのもので、病気の意味はありません</div>';
    if (layer === KNOWLEDGE || layer === ORGAN) return `<div class="legend">色は${layer}の区切りを見分けるためのものです</div>`;
    if (layer === 'ストレッチ') return `<div class="legend">${item('stretch', '今のメニューの対象')}${item('lv0', 'なし')}</div>`;
    if (picked) return `<div class="legend">${picked.軽い運動 ? item('light', '軽い運動') : item('lv3', '主に効く') + item('lv1', '補助')}</div>`;
    return `<div class="legend">${item('lv4', '10以上')}${item('lv3', '7〜9')}${item('lv2', '4〜6')}${item('lv1', '1〜3')}${item('light', '軽い運動')}${item('lv0', 'なし')}</div>`;
}

// 効いているメニューの一覧
function itemsHtml(items, itemLayer) {
    const role = i => i.軽い運動 ? ['light', '軽い運動'] : itemLayer === 'ストレッチ' ? ['stretch', itemLayer === layer ? '対象' : 'ストレッチ'] : i.役 === '主' ? ['main', '主'] : ['assist', '補助'];
    return items.map(i => { const [cls, text] = role(i); return `<li><span class="role ${cls}">${text}</span>${escapeHtml(i.名前)}${i.奥 ? `<span class="deep">（奥の${escapeHtml(i.奥)}）</span>` : ''}</li>`; }).join('');
}

function muscleHtml(id) {
    const m = MUSCLE_BY_ID[id];
    const menus = ['筋トレ', 'ストレッチ'].map(l => itemsHtml(summarize(data.メニュー, l).parts[id]?.items || [], l)).join('');
    return `<h2>${escapeHtml(m.名前)}<span class="total">${escapeHtml(m.読み)}</span></h2>
      ${m.おおよそ ? '<p class="sub">図の場所はおおよそです。</p>' : ''}${factsHtml(m)}
      <h3>今のメニュー</h3>${menus ? `<ul>${menus}</ul>` : '<p>ありません</p>'}
      ${foldedHtml('奥の筋肉（表面から見えません）', HIDDEN.filter(h => h.入れる先 === id))}`;
}

function infoHtml(sum) {
    const id = hovered || pinned;
    if (layer === ORGAN) return organInfoHtml(id);
    if (layer === CANCER) return cancerInfoHtml(id, sex);
    if (layer === KNOWLEDGE) return id ? muscleHtml(id) : '<p class="sub">筋肉にカーソルを合わせるか押すと、名前・場所・働きが出ます。下の一覧からも選べます。</p>';
    if (id) {
        const p = sum.parts[id];
        return `<h2>${escapeHtml(MUSCLE_BY_ID[id].名前)}${p?.total ? `<span class="total">週 ${p.total}セット分</span>` : ''}<button class="link" data-knowledge="${id}">この筋肉の説明</button></h2>
          ${p ? `<ul>${itemsHtml(p.items, layer)}</ul>` : `<p class="sub">今の${layer}のメニューにはありません。</p>`}`;
    }
    if (picked) {
        const names = key => (picked[key] || []).map(escapeHtml).join('、');
        const label = layer === 'ストレッチ' || picked.軽い運動 ? '対象' : '主に効く';
        return `<h2>${escapeHtml(picked.名前)}${picked.週の目標セット ? `<span class="total">週の目標 ${escapeHtml(picked.週の目標セット)}セット</span>` : ''}</h2>
          <p>${label}：${names('主')}</p>${picked.補助?.length ? `<p>補助：${names('補助')}</p>` : ''}${picked.補足 ? `<p class="sub">${escapeHtml(picked.補足)}</p>` : ''}`;
    }
    return '<p class="sub">筋肉にカーソルを合わせるか押すと、効いているメニューが出ます。</p>';
}

// 図の下（右）の一覧。「筋肉」「臓器」「病気」のレイヤーではその名前、ほかではメニュー
function listHtml() {
    if (layer === KNOWLEDGE) return groupsHtml('筋肉の一覧', MUSCLES);
    if (layer === ORGAN) return organListHtml(sex);
    if (layer === CANCER) return cancerListHtml(sex);
    return `<h2>メニュー</h2>
        <div class="menus">${menusOfLayer().map((m, i) => `<button data-menu="${i}">${escapeHtml(m.名前)}</button>`).join('') || '<p class="sub">メニューがありません。</p>'}</div>
        <p class="sub">押すと、そのメニューの筋肉だけが光ります。もう一度押すと全体に戻ります。</p>`;
}

// 選んだものを、図の臓器のidの並びにする
const organIds = id => !id ? [] : isCancer(id) ? organsOf(id) : [id];

// 色・説明・凡例だけを書き換える（図は作り直さない。カーソルを動かすたびに呼ぶため）
function paint() {
    const sum = summarize(data.メニュー, layer);
    const pick = picked && summarize([picked], layer);
    if (usesOrganFigure()) paintOrgans(view, sex, organIds(hovered || pinned), organIds(pinned));
    else view.querySelectorAll('[data-part]').forEach(path => {
        const id = path.dataset.part;
        path.setAttribute('class', `part ${partClass(id, sum, pick)}${id === (hovered || pinned) ? ' focus' : ''}`);
    });
    view.querySelector('#info').innerHTML = infoHtml(sum);
    view.querySelector('#legend').innerHTML = legendHtml();
    view.querySelectorAll('[data-menu]').forEach(b => b.setAttribute('aria-pressed', String(menusOfLayer()[b.dataset.menu] === picked)));
    view.querySelectorAll('[data-pick]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pick === pinned)));
}

// 押した場所の筋肉・臓器。細いものを指で押しやすいよう、真下に無ければ近くを探す
function partAt(x, y) {
    for (const r of [0, 6, 12]) {
        for (let i = 0; i < (r ? 8 : 1); i++) {
            const a = i * Math.PI / 4;
            const id = document.elementFromPoint(x + r * Math.cos(a), y + r * Math.sin(a))?.closest('[data-part]')?.dataset.part;
            if (id) return id;
        }
    }
    return null;
}

function changeLayer(next, id = null) {
    figureFailed = false;   // 押し直したら、図をもう一度読み込む
    layer = next;
    saveLayer(layer);
    pinned = id;
    hovered = picked = null;
    render();
}

function changeSex(next) {
    sex = next;
    figureFailed = false;
    saveSex(sex);
    if (!inSex(pinned, sex) && !cancerInSex(pinned, sex)) pinned = null;   // 片方の性別だけの臓器・がん
    hovered = null;
    render();
}

// 臓器の図は、開いたときに読み込む
async function prepareOrganFigure() {
    const wanted = sex;
    figureFailed = false;
    try { await loadFigure(wanted); } catch (error) { console.error(error); figureFailed = true; }
    if (usesOrganFigure() && sex === wanted) render();
}

function render() {
    const { problems } = summarize(data.メニュー, layer);
    const organ = usesOrganFigure();
    const knowledge = layer === KNOWLEDGE || organ;
    view.innerHTML = `
      <div class="seg" role="group" aria-label="レイヤー">${LAYERS.map(l => `<button data-layer="${l}" aria-pressed="${l === layer}">${l}</button>`).join('')}</div>
      ${organ ? `<div class="seg small" role="group" aria-label="図の性別">${SEXES.map(s => `<button data-sex="${s}" aria-pressed="${s === sex}">${s}</button>`).join('')}</div>` : ''}
      ${problems.length ? `<div class="notice">${problems.map(escapeHtml).join('<br>')}</div>` : ''}
      <div class="columns"><div class="panel figure-panel">
        <div id="legend"></div>
        <div class="figures">${organ ? organFigureHtml(sex, figureFailed) : figureHtml('front', '前') + figureHtml('back', '後ろ')}</div>
      </div><div>
      <div class="panel${knowledge ? ' tall' : ''}" id="info" aria-live="polite"></div>
      <div class="panel" id="list">${listHtml()}</div></div></div>
      <details class="panel"><summary>色の決め方と出典</summary>
        <p class="sub">筋トレの色は、週の目標セット数×（主1・補助0.5）の合計です。集まり具合の目安で、実際のきつさとは違います。首・肩の軽い運動は計算に入れず、筋トレの色がない場所だけ水色にしています。</p>
        <p class="sub">奥にあって見えない筋肉に効くメニューは、すぐ上の筋肉に色を付けています。図の線と筋肉の対応は、解剖図と見比べて決めたもので、推測を含みます。</p>
        <p class="sub">筋肉と臓器の説明は、一般的な知識をまとめたもので、健康の助言ではありません。出典は1つずつに付けています。</p>
        <p class="sub">病気（がん）の説明も一般的な情報のまとめで、診断に代わるものではありません。気になる症状は、医療機関に相談してください。検診と統計の数字は、書いてある時点のものです。</p>
        <p class="sub">メニューの更新日：${escapeHtml(data.更新日 || '不明')}</p>
        <p class="sub">筋肉の図：<a href="https://github.com/HichamELBSI/react-native-body-highlighter" target="_blank" rel="noopener">react-native-body-highlighter</a>（Copyright (c) 2022 ELABBASSI Hicham、<a href="LICENSE-figure.txt" target="_blank">MIT License</a>）</p>
        <p class="sub">臓器の図：<a href="https://github.com/ebi-gene-expression-group/anatomogram" target="_blank" rel="noopener">EBI anatomogram</a>（Expression Atlas、<a href="https://creativecommons.org/licenses/by/4.0/deed.ja" target="_blank" rel="noopener">CC BY 4.0</a>）。使う部品だけを取り出し、線を間引き、色と重ねる順を変えています。</p></details>`;

    view.querySelectorAll('[data-layer]').forEach(b => b.addEventListener('click', () => changeLayer(b.dataset.layer)));
    view.querySelectorAll('[data-sex]').forEach(b => b.addEventListener('click', () => changeSex(b.dataset.sex)));
    view.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => {
        pinned = pinned === b.dataset.pick ? null : b.dataset.pick;
        hovered = null;
        paint();
        view.querySelector('#info').scrollTop = 0;
        if (pinned) view.querySelector('.figure-panel').scrollIntoView({ block: 'nearest' });
    }));
    view.querySelector('#info').addEventListener('click', e => {
        const id = e.target.closest('[data-knowledge]')?.dataset.knowledge;
        if (id) changeLayer(KNOWLEDGE, id);
        const organId = e.target.closest('[data-cancer]')?.dataset.cancer;
        if (organId) changeLayer(CANCER, organId);
        const cancer = e.target.closest('[data-pick]')?.dataset.pick;   // 臓器に関係するがんが2つ以上あるときのボタン
        if (cancer) { pinned = cancer; hovered = null; paint(); view.querySelector('#info').scrollTop = 0; }
    });
    view.querySelectorAll('[data-menu]').forEach(b => b.addEventListener('click', () => {
        const m = menusOfLayer()[b.dataset.menu];
        picked = picked === m ? null : m;
        pinned = hovered = null;
        paint();
        if (picked) view.querySelector('.figure-panel').scrollIntoView({ block: 'nearest' });
    }));
    const figures = view.querySelector('.figures');
    const hover = id => { if (id !== hovered) { hovered = id; paint(); } };
    figures.addEventListener('pointermove', e => {
        if (e.pointerType === 'mouse') hover(e.target.closest('[data-part]')?.dataset.part || null);
    });
    figures.addEventListener('pointerleave', () => hover(null));
    figures.addEventListener('click', e => {
        const id = partAt(e.clientX, e.clientY);
        pinned = id === pinned ? null : id;
        picked = null;
        paint();
        view.querySelector('#info').scrollTop = 0;
        if (id) view.querySelector('#info').scrollIntoView({ block: 'nearest' });   // 低い画面では説明が下に隠れるため
    });
    paint();
    if (organ && !hasFigure(sex) && !figureFailed) prepareOrganFigure();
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
