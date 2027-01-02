// [IX-AREA] 各入口の「エリア」（絵）とテキストの切り替え（2026-12-14、brain #-505。方針は office/works/261214_オフィスを全体マップに広げる.md）
// 入口（index_my等）の INDEX_CONFIG.area があるときだけ使う。右上に「絵／テキスト」を出す。
// テキスト＝アプリの一覧（#app-links）。絵＝そのエリアの絵：オフィス＝office/js/app.js を読み込んで #office-view に描く。
// オフィス（index_my）は、テキストでも office/js/app.js を読み込み、オフィスのテキストの節（今日の通知・依頼など）を出す（2026-12-16、brain #-546。office単体のページはindex_myへ一本化）。
// [IX-FOLD] オフィスでは、アプリの一覧を折りたたみ（初めから開いた<details>）に入れて、テキストの節より上に出す（2026-12-22、brain #-621。報告書などへすぐたどり着くため）。
// 家・ふるさと（2026-12-14、brain #-506）＝scene.js の絵と、notices.js の知らせ（自分の用途のトークンで、その用途のデータだけ読む）。
// 最初の表示は、どの入口も開くたびにテキスト（切り替えは覚えない。開いている間だけ有効。2026-12-16、brain #-546）。
// 左上の「全体マップへ」は、全体マップ（master）から開いたとき（?from=map。同じタブのあいだ覚える）だけ出す。ご家族の方の画面には出ない。
// (1) インポート
import { sceneSvg } from './scene.js?v=40';
import { readNotices, loadNoticeCache, saveNoticeCache, noticeItems } from './notices.js?v=40';
import { loadToken } from './storage.js?v=40';

const FROM_MAP_KEY = 'index_from_map';   // sessionStorage（同じタブのあいだだけ）
// エリアごとの絵の作り方。css・js はこのファイル（index_common/js/modules/）からの相対
const AREAS = {
    office: { name: 'オフィス', css: '../../../office/css/style.css?v=27', js: '../../../office/js/app.js?v=27', withText: true },   // withText：テキストでも絵のモジュールの文字の節を出す
    home: { name: '家', scene: true },
    parents: { name: 'ふるさと', scene: true },
};
const noticeKey = dataRepo => `index_area_notices_${dataRepo}`;   // 前回の知らせ（圏外のときに出す）

function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// [IX-SCENE] 家・ふるさとの絵と知らせ。知らせのカードを押すと、そのアプリ（家計簿・日記・操作ノート）を開く
function renderNotices(box, items, note) {
    box.innerHTML = items.map(n => n.app
        ? `<a class="area-notice" href="../${escapeHtml(n.app)}/${n.tab ? `?tab=${encodeURIComponent(n.tab)}` : ''}">${escapeHtml(n.text)}</a>`
        : `<div class="area-notice">${escapeHtml(n.text)}</div>`).join('')
        + (note ? `<p class="app-links-message">${escapeHtml(note)}</p>` : '');
}
async function refreshScene(stage, config) {
    const box = stage.querySelector('.area-notices');
    const cache = loadNoticeCache(noticeKey(config.dataRepo));
    const cached = noticeItems(cache[config.area]);
    if (!loadToken(config.dataRepo)) return renderNotices(box, cached, 'トークンを保存すると、ここに知らせが出ます。');
    if (!navigator.onLine) return renderNotices(box, cached, cached.length ? '圏外のため、前回の知らせを出しています。' : '圏外のため、知らせを読めませんでした。');
    renderNotices(box, cached, cached.length ? '' : '読み込み中…');
    try {
        const items = await readNotices(config.area);
        cache[config.area] = items;
        saveNoticeCache(noticeKey(config.dataRepo), cache);
        renderNotices(box, items, '');
    } catch (error) {
        console.warn('知らせを読めませんでした', error);
        renderNotices(box, cached, '知らせを読めませんでした（トークンが正しいか確認してください）。');
    }
}

function safeGet(store, key) { try { return store.getItem(key); } catch { return null; } }
function safeSet(store, key, value) { try { store.setItem(key, value); } catch { /* 保存できない環境では何もしない */ } }

// (2) インプット: config（INDEX_CONFIG）  (3) メイン — 切り替えの行を作り、テキストで出す
export function setupArea(config) {
    const area = AREAS[config.area];
    if (!area) return;
    if (new URLSearchParams(location.search).get('from') === 'map') safeSet(sessionStorage, FROM_MAP_KEY, '1');
    const fromMap = safeGet(sessionStorage, FROM_MAP_KEY) === '1';

    const links = document.getElementById('app-links');
    const bar = document.createElement('div');
    bar.className = 'area-bar';
    bar.innerHTML = `
        ${fromMap ? '<a class="area-back" href="../master/">← 全体マップへ</a>' : '<span></span>'}
        <div class="area-switch" role="group" aria-label="表示の切り替え">
            <button type="button" data-mode="pic">絵</button><button type="button" data-mode="text">テキスト</button>
        </div>`;
    const stage = document.createElement('div');
    stage.className = 'area-stage';
    stage.innerHTML = area.scene
        ? `<div class="area-scene-box">${sceneSvg(config.area)}</div><div class="area-notices"></div>`
        : '<main id="office-view"></main>';
    // オフィス：アプリの一覧を折りたたみに入れ、テキストの節の上に置く
    let fold = links;   // 絵のときに隠すもの
    if (area.withText) {
        fold = document.createElement('details');
        fold.className = 'app-links-fold';
        fold.open = true;
        fold.innerHTML = '<summary>アプリの一覧</summary>';
        links.before(fold);
        fold.appendChild(links);
    }
    fold.before(bar);
    fold.after(stage);

    let mode = 'text';   // 開くたびテキスト。切り替えは覚えない
    let loaded = null;   // 読み込んだ絵のモジュール
    let cssLink = null;
    let failed = false;   // 絵のモジュールを読めなかった

    const show = async () => {
        bar.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
        const pic = mode === 'pic';
        fold.hidden = pic && !failed;
        stage.hidden = !pic && !area.withText;
        document.body.classList.toggle('area-pic', pic);
        if (area.scene) {
            if (pic) refreshScene(stage, config);
            return;
        }
        // オフィス：テキストでも絵のモジュールを読み込み、文字の節を出す（officeのCSSも両方で使う）
        if (!cssLink) {
            cssLink = document.createElement('link');
            cssLink.rel = 'stylesheet';
            cssLink.href = new URL(area.css, import.meta.url).href;
            document.head.appendChild(cssLink);
        }
        if (loaded) { loaded.setTextMode?.(!pic); loaded.refreshNow?.(); return; }
        if (failed) return;
        // active：読み直してよいか（テキストでも節を出すので常に真）／text：テキストで出すか
        window.OFFICE_EMBED = { active: () => true, text: () => mode === 'text' };
        try {
            loaded = await import(new URL(area.js, import.meta.url).href);
        } catch (error) {
            console.error(error);
            failed = true;
            stage.innerHTML = `<p class="app-links-message">${area.name}の情報を読み込めませんでした（圏外のときは、上のアプリの一覧から開いてください）。</p>`;
            fold.hidden = false;
        }
    };
    bar.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
        if (mode === b.dataset.mode) return;
        mode = b.dataset.mode;
        show();
    }));
    show();
}
