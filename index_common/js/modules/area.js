// [IX-AREA] 各入口の「エリア」（絵）とテキストの切り替え（2026-12-14、brain #-505。方針は office/works/261214_オフィスを全体マップに広げる.md）
// 入口（index_my等）の INDEX_CONFIG.area があるときだけ使う。右上に「絵／テキスト」を出し、端末ごとに覚える。
// テキスト＝今までのアプリの一覧（#app-links）。絵＝そのエリアの絵（今はオフィスだけ：office/js/app.js を読み込んで #office-view に描く）。
// 左上の「全体マップへ」は、全体マップ（master）から開いたとき（?from=map。同じタブのあいだ覚える）だけ出す。ご家族の方の画面には出ない。
// (1) インポート — なし

const FROM_MAP_KEY = 'index_from_map';   // sessionStorage（同じタブのあいだだけ）
// エリアごとの絵の作り方。css・js はこのファイル（index_common/js/modules/）からの相対
const AREAS = {
    office: { name: 'オフィス', css: '../../../office/css/style.css?v=24', js: '../../../office/js/app.js?v=24', defaultMode: 'pic' },
};

function safeGet(store, key) { try { return store.getItem(key); } catch { return null; } }
function safeSet(store, key, value) { try { store.setItem(key, value); } catch { /* 保存できない環境では何もしない */ } }

const modeKey = dataRepo => `index_view_mode_${dataRepo}`;

// (2) インプット: config（INDEX_CONFIG）  (3) メイン — 切り替えの行を作り、保存された表示で出す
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
    stage.innerHTML = '<main id="office-view"></main>';
    links.before(bar);
    links.before(stage);

    let mode = safeGet(localStorage, modeKey(config.dataRepo)) || area.defaultMode;
    let loaded = null;   // 読み込んだ絵のモジュール
    let cssLink = null;

    const show = async () => {
        bar.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
        const pic = mode === 'pic';
        links.hidden = pic;
        stage.hidden = !pic;
        document.body.classList.toggle('area-pic', pic);
        if (!pic) {
            // テキストのときは絵の見た目（officeのCSS）を外す（アプリの一覧の幅などが変わらないように）
            cssLink?.remove(); cssLink = null;
            return;
        }
        if (!cssLink) {
            cssLink = document.createElement('link');
            cssLink.rel = 'stylesheet';
            cssLink.href = new URL(area.css, import.meta.url).href;
            document.head.appendChild(cssLink);
        }
        if (loaded) { loaded.refreshNow?.(); return; }
        window.OFFICE_EMBED = { active: () => mode === 'pic' };
        try {
            loaded = await import(new URL(area.js, import.meta.url).href);
        } catch (error) {
            console.error(error);
            stage.innerHTML = `<p class="app-links-message">${area.name}の絵を読み込めませんでした（圏外のときは「テキスト」に切り替えてください）。</p>`;
        }
    };
    bar.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
        if (mode === b.dataset.mode) return;
        mode = b.dataset.mode;
        safeSet(localStorage, modeKey(config.dataRepo), mode);
        show();
    }));
    show();
}
