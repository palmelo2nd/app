// family（家族用アプリの入口）。2026-12-28。左のサイドメニュー（#-672で上のタブから変更）で予定表（../yotei/）・家計簿（../kakeibo/）・買い物リスト（../kaimono/、#-672）・目標（../mokuhyo/、#-715）を切り替え、右の枠（iframe）に出す。
// 各アプリのコードは変えない（同じドメインなので、トークン・端末の保存・未送信はそれぞれのアプリのものをそのまま使う）。
// 枠は初めて開いたときに作り、切り替えても消さない（入力の途中が消えないように）。最後に開いたタブを覚え、次はそこから始める。
// [FA-SIDE] メニューは開閉式（#-672）。スマホは閉じて始め、開くと枠の上に重ねる（選ぶと閉じる）。PC・タブレットは開閉を覚える。
// [FA-SET] 設定はメニューの一番下の「設定」にまとめる（#-672）。上から「更新」（未送信・再読込・キャッシュ更新）、「トークン」（全部のアプリ共通）、
//   「設定」（予定表・家計簿の開閉）。開閉を開くと、そのアプリの枠をその場へ移して設定の画面だけを出す（ページは移らない。閉じると元へ戻す）。
//   中のアプリのコードは変えず、同じドメインの枠に小さなCSSを差し込んで、中の「設定」の入口（下のタブ・右上の歯車）とトークン・その他の欄を隠す。
// [FA-SET] トークンは共通のキー family_pat_token を正本にし、開くたびに APPS の各アプリの <アプリ>_pat_token が空なら写す（#-704）。
//   新しいアプリを APPS に足しても、各端末でトークンを入れ直さずに使える。共通のキーが空なら、今ある各アプリのキー・index_fam のキーから拾う。
// キャッシュバスティング：index.html と import の「?v=N」をそろえて上げる。現在のバージョン: 8

const APPS = { yotei: '../yotei/index.html', kakeibo: '../kakeibo/index.html', kaimono: '../kaimono/index.html', mokuhyo: '../mokuhyo/index.html' };
const TAB_KEY = 'family_tab';
const SIDE_KEY = 'family_side';  // PC・タブレットでの開閉（open／closed）
const VERSION = '8';
const TOKEN_KEY = 'family_pat_token';   // 共通のトークン（#-704）
const INDEX_TOKEN_KEY = 'index_pat_token_family_data';   // index_fam が保存したもの（familyの「登録」でもここに書き、1本にそろえる）
const SEEN_KEY = 'family_pat_index_seen';   // 前に見た index_fam のトークン（入れ替えに気づくため）
const NAMES = { yotei: '予定表', kakeibo: '家計簿', kaimono: '買い物', mokuhyo: '目標' };
const frames = document.getElementById('frames');
const settings = document.getElementById('settings');
const setButton = document.getElementById('open-set');
const buttons = [...document.querySelectorAll('#switch [data-app]')];
let current = 'yotei';

// [FA-TAB] 切り替え
function show(app) {
    if (!APPS[app]) app = 'yotei';
    let frame = frames.querySelector(`iframe[data-app="${app}"]`);
    if (!frame) {
        frame = document.createElement('iframe');
        frame.dataset.app = app;
        frame.title = buttons.find(b => b.dataset.app === app)?.textContent || app;
        frame.src = APPS[app];
        frame.addEventListener('load', () => { embed(frame); if (frame.dataset.inline) inline(frame); });
        frames.appendChild(frame);
    } else if (frame.dataset.inline) {
        dock(frame);
    }
    current = app;
    closeInline();
    settings.hidden = true;
    setButton.classList.remove('on');
    frames.querySelectorAll('iframe').forEach(f => { f.hidden = f !== frame; });
    buttons.forEach(b => b.classList.toggle('on', b.dataset.app === app));
    try { localStorage.setItem(TAB_KEY, app); } catch { /* 保存できない環境では何もしない */ }
    const url = new URL(location.href);
    if (url.searchParams.get('tab') !== app) { url.searchParams.set('tab', app); history.replaceState(null, '', url); }
    return frame;
}

// [FA-SET] 中のアプリの設定の入口を隠すCSS（枠が読み込まれるたびに差し込む）
const EMBED_CSS = `.tabbar .tab[data-view="settings"], #open-settings { display: none !important; }
#view-settings .panel:has(#s-token), #view-settings .panel:has(#s-reload) { display: none !important; }`;
function embed(frame) {
    try {
        const doc = frame.contentDocument;
        if (!doc?.head || doc.getElementById('family-embed')) return;
        const style = doc.createElement('style');
        style.id = 'family-embed';
        style.textContent = EMBED_CSS;
        doc.head.appendChild(style);
    } catch (e) { console.warn('枠にCSSを差し込めませんでした', e); }
}

// [FA-SET] 設定の画面
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function lsGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function pendingCount(app) { try { return JSON.parse(lsGet(`${app}_pending`) || '[]').length; } catch { return 0; } }
function tokenSet() { return !!lsGet(TOKEN_KEY) || Object.keys(APPS).some(a => lsGet(`${a}_pat_token`)) || !!lsGet(INDEX_TOKEN_KEY); }

// [FA-SET] 共通のトークンを各アプリへ写す（枠を作る前に呼ぶ。#-704）。
//   - 共通のキーが空なら、各アプリのキー・index_fam のキーの順に拾って埋める（共通化の前からの端末で入れ直さないため）
//   - index_fam でトークンを入れ替えたら（前に見た値と違えば）、それを新しい共通のトークンにする（期限の更新で古い値が残らないため）
//   - 各アプリのキーは、空か、前の共通のトークンと同じとき（familyが写したもの）だけ書き換える。アプリ単独で別の値を入れたものは残す
function shareToken() {
    try {
        const old = lsGet(TOKEN_KEY);
        const idx = lsGet(INDEX_TOKEN_KEY);
        const seen = lsGet(SEEN_KEY);
        let tok = old;
        if (!tok) tok = Object.keys(APPS).map(a => lsGet(`${a}_pat_token`)).find(Boolean) || idx;
        else if (idx && seen !== null && idx !== seen) tok = idx;
        if (idx && idx !== seen) localStorage.setItem(SEEN_KEY, idx);
        if (!tok) return;
        if (tok !== old) localStorage.setItem(TOKEN_KEY, tok);
        for (const a of Object.keys(APPS)) {
            const cur = lsGet(`${a}_pat_token`);
            if (!cur || (old && cur === old)) localStorage.setItem(`${a}_pat_token`, tok);
        }
    } catch (e) { console.warn('トークンを写せませんでした', e); }
}

function openSettings() {
    renderSettings();
    frames.querySelectorAll('iframe').forEach(f => { f.hidden = true; });
    buttons.forEach(b => b.classList.remove('on'));
    setButton.classList.add('on');
    settings.hidden = false;
    settings.scrollTop = 0;
}

function renderSettings() {
    closeInline();
    const pend = Object.keys(APPS).map(a => `${NAMES[a]} ${pendingCount(a)}件`).join('・');
    settings.innerHTML = `
      <div class="panel"><h2>更新</h2>
        <p class="note">未送信：${esc(pend)}</p>
        <div class="line"><button type="button" class="btn-sub" id="f-reload">再読込</button>
          <button type="button" class="btn-sub" id="f-cache">キャッシュ更新</button><span class="version">v${VERSION}</span></div>
      </div>
      <div class="panel"><h2>トークン</h2>
        <div class="line"><input type="password" id="f-token" autocomplete="off" aria-label="トークン">
          <button type="button" class="btn-sub" id="f-token-save">登録</button></div>
      </div>
      <div class="panel"><h2>設定</h2>
        ${INLINE_APPS.map(a => `<details class="app-set" data-appset="${a}"><summary>${NAMES[a]}</summary><div class="slot"></div></details>`).join('')}
      </div>`;
    settings.querySelectorAll('details[data-appset]').forEach(d => d.addEventListener('toggle', () => d.open ? mountInline(d) : unmountInline(d)));
}

// [FA-SET] アプリごとの設定の開閉。中のアプリの枠（1つだけ）をその場へ移し、設定の画面だけを出す。
//   枠を2つにしないのは、同じアプリが2つ動いて未送信を二重に送らないため。移すと枠が読み込み直される端末がある（入力の途中は消える。データ・未送信は消えない）
const INLINE_APPS = ['yotei', 'kakeibo'];
const INLINE_CSS = `html.family-inline .head, html.family-inline .tabbar, html.family-inline .sync { display: none !important; }
html.family-inline .app { min-height: 0 !important; padding-bottom: 1px !important; background: #fff !important; }
html.family-inline body { background: #fff; }`;
/** moveBeforeが使える端末は、枠を読み込み直さずに移す（使えない・まだ置いていない枠は普通に足す） */
function move(parent, el) {
    if (parent.moveBefore && el.isConnected) { try { parent.moveBefore(el, null); return; } catch { /* 下で普通に足す */ } }
    parent.appendChild(el);
}

function mountInline(det) {
    const app = det.dataset.appset;
    let frame = frames.querySelector(`iframe[data-app="${app}"]`);
    if (!frame) {
        frame = document.createElement('iframe');
        frame.dataset.app = app;
        frame.title = NAMES[app];
        frame.src = APPS[app];
        frame.addEventListener('load', () => { embed(frame); if (frame.dataset.inline) inline(frame); });
    } else {
        frame.dataset.back = frame.contentDocument?.querySelector('.tab.on')?.dataset.view || '';
    }
    frame.dataset.inline = '1';
    frame.hidden = false;
    frame.style.height = '320px';
    move(det.querySelector('.slot'), frame);
    if (frame.contentDocument?.readyState === 'complete' && frame.contentDocument.URL !== 'about:blank') inline(frame);
}

/** 枠の中を設定の画面だけにして、高さを中身に合わせる */
function inline(frame) {
    let tries = 0;
    const press = () => {
        if (!frame.dataset.inline) return;
        const doc = frame.contentDocument;
        const tab = doc?.querySelector('.tab[data-view="settings"]');
        if (!tab || doc.readyState !== 'complete') { if (++tries < 50) setTimeout(press, 100); return; }
        if (!doc.getElementById('family-inline')) {
            const style = doc.createElement('style');
            style.id = 'family-inline';
            style.textContent = INLINE_CSS;
            doc.head.appendChild(style);
        }
        doc.documentElement.classList.add('family-inline');
        tab.click();
        const box = doc.querySelector('.app') || doc.body;
        const fit = () => { if (frame.dataset.inline) frame.style.height = `${Math.max(120, Math.ceil(box.getBoundingClientRect().height))}px`; };
        frame._fit?.disconnect();
        frame._fit = new frame.contentWindow.ResizeObserver(fit);
        frame._fit.observe(box);
        fit();
    };
    press();
}

function unmountInline(det) {
    const frame = det.querySelector('iframe');
    if (frame) dock(frame);
}

/** 枠を元の場所へ戻し、移す前に出していた画面に戻す */
function dock(frame) {
    delete frame.dataset.inline;
    frame._fit?.disconnect();
    frame._fit = null;
    frame.style.height = '';
    frame.hidden = frame.dataset.app !== current || !settings.hidden;
    const doc = frame.contentDocument;
    doc?.documentElement.classList.remove('family-inline');
    const back = frame.dataset.back;   // 設定の開閉で初めて作った枠は、そのアプリの最初の画面（一番左のタブ）へ
    (back ? doc?.querySelector(`.tab[data-view="${back}"]`) : doc?.querySelector('.tabbar .tab'))?.click();
    delete frame.dataset.back;
    move(frames, frame);
    const det = settings.querySelector(`details[data-appset="${frame.dataset.app}"]`);
    if (det?.open) det.open = false;
}

function closeInline() {
    settings.querySelectorAll('details iframe').forEach(dock);
}

function saveToken() {
    const v = document.getElementById('f-token').value.trim();
    if (!v) return;
    try { localStorage.setItem(TOKEN_KEY, v); localStorage.setItem(INDEX_TOKEN_KEY, v); localStorage.setItem(SEEN_KEY, v); for (const a of Object.keys(APPS)) localStorage.setItem(`${a}_pat_token`, v); }
    catch (e) { alert(`保存できませんでした：${e.message}`); return; }
    document.querySelectorAll('iframe').forEach(f => f.contentWindow?.location.reload());
    renderSettings();
    alert(`トークンを登録しました（${Object.keys(APPS).map(a => NAMES[a] || a).join('・')}に入れました）`);
}

function reloadApps() {
    document.querySelectorAll('iframe').forEach(f => f.contentWindow?.location.reload());
    renderSettings();
    alert('アプリを読み込み直しています');
}

async function resetCache() {
    if (!confirm('メニューと中のアプリを最新版にして読み込み直します。よろしいですか？（予定・明細・リスト・目標と未送信の入力は消えません）')) return;
    const names = ['family', ...Object.keys(APPS)];
    try {
        if ('caches' in window) await Promise.all(names.map(n => caches.delete(`${n}-shell`)));   // familyと中のアプリの本体のキャッシュだけ消す
        if ('serviceWorker' in navigator) {
            const scopes = names.map(n => new URL(`../${n}/`, location.href).href);
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.filter(r => scopes.some(s => r.scope.startsWith(s))).map(r => r.unregister()));
        }
    } catch (e) { console.error(e); }
    location.href = `${location.pathname}?tab=${current}&nocache=${Date.now()}`;
}

setButton.onclick = () => { openSettings(); if (!wide.matches) setSide(false, false); };
settings.addEventListener('click', e => {
    if (e.target.id === 'f-token-save') saveToken();
    else if (e.target.id === 'f-reload') reloadApps();
    else if (e.target.id === 'f-cache') resetCache();
});
// [FA-SIDE] 開閉
const wide = matchMedia('(min-width: 720px)');
const rail = document.getElementById('rail');
function savedOpen() { try { return localStorage.getItem(SIDE_KEY) !== 'closed'; } catch { return true; } }
function setSide(open, remember) {
    document.body.classList.toggle('side-open', open);
    rail.setAttribute('aria-expanded', String(open));
    if (remember && wide.matches) { try { localStorage.setItem(SIDE_KEY, open ? 'open' : 'closed'); } catch { /* 保存できない環境では何もしない */ } }
}
function initSide() { setSide(wide.matches ? savedOpen() : false, false); }
rail.onclick = () => setSide(true, true);
document.getElementById('side-close').onclick = () => setSide(false, true);
document.getElementById('shade').onclick = () => setSide(false, false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !wide.matches) setSide(false, false); });
wide.addEventListener('change', initSide);
initSide();

buttons.forEach(b => b.onclick = () => { show(b.dataset.app); if (!wide.matches) setSide(false, false); });

shareToken();
show(new URL(location.href).searchParams.get('tab') || localStorage.getItem(TAB_KEY) || 'yotei');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service Workerを登録できませんでした', e));
