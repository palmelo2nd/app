// family（家族用アプリの入口）。2026-12-28。左のサイドメニュー（#-672で上のタブから変更）で予定表（../yotei/）・家計簿（../kakeibo/）・買い物リスト（../kaimono/、#-672）を切り替え、右の枠（iframe）に出す。
// 各アプリのコードは変えない（同じドメインなので、トークン・端末の保存・未送信はそれぞれのアプリのものをそのまま使う）。
// 枠は初めて開いたときに作り、切り替えても消さない（入力の途中が消えないように）。最後に開いたタブを覚え、次はそこから始める。
// [FA-SIDE] メニューは開閉式（#-672）。スマホは閉じて始め、開くと枠の上に重ねる（選ぶと閉じる）。PC・タブレットは開閉を覚える。
// [FA-SET] 設定はメニューの一番下の「設定」にまとめる（#-672）。トークン・読み込み直し・キャッシュ更新は3つのアプリに共通でここで行い、
//   アプリごとの設定（予定表の使う人・参加者・タグ、家計簿の科目・CSV出力）は、そのアプリの設定画面を開いて使う。
//   中のアプリのコードは変えず、同じドメインの枠に小さなCSSを差し込んで、中の「設定」の入口（下のタブ・右上の歯車）とトークン・その他の欄を隠す。
// キャッシュバスティング：index.html と import の「?v=N」をそろえて上げる。現在のバージョン: 5

const APPS = { yotei: '../yotei/index.html', kakeibo: '../kakeibo/index.html', kaimono: '../kaimono/index.html' };
const TAB_KEY = 'family_tab';
const SIDE_KEY = 'family_side';  // PC・タブレットでの開閉（open／closed）
const VERSION = '5';
const NAMES = { yotei: '予定表', kakeibo: '家計簿', kaimono: '買い物' };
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
        frame.addEventListener('load', () => embed(frame));
        frames.appendChild(frame);
    }
    current = app;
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
function tokenSet() { return Object.keys(APPS).some(a => lsGet(`${a}_pat_token`)) || !!lsGet('index_pat_token_family_data'); }

function openSettings() {
    frames.querySelectorAll('iframe').forEach(f => { f.hidden = true; });
    buttons.forEach(b => b.classList.remove('on'));
    setButton.classList.add('on');
    renderSettings();
    settings.hidden = false;
    settings.scrollTop = 0;
}

function renderSettings() {
    const pend = Object.keys(APPS).map(a => `${NAMES[a]} ${pendingCount(a)}件`).join('・');
    settings.innerHTML = `<h1>設定</h1>
      <div class="panel"><h2>アプリごとの設定</h2>
        <button type="button" class="go" data-appset="yotei"><b>予定表</b><small>この端末で使う人・参加者・タグ</small><i>›</i></button>
        <button type="button" class="go" data-appset="kakeibo"><b>家計簿</b><small>科目・CSV出力</small><i>›</i></button>
        <p class="note">買い物リストには、アプリごとの設定はありません。</p>
      </div>
      <div class="panel"><h2>トークン（3つのアプリ共通）</h2>
        <p class="note">family_data を読み書きできるGitHubのトークンです。ふだんは index_fam で登録したものを使うので、入れ直すときだけ使います。予定表・家計簿・買い物リストに同じものが入ります。</p>
        <div class="line"><input type="password" id="f-token" autocomplete="off" placeholder="${tokenSet() ? '登録済み（入れ直すときだけ）' : 'github_pat_…'}">
          <button type="button" class="btn-sub" id="f-token-save">登録</button></div>
      </div>
      <div class="panel"><h2>読み込み・最新版</h2>
        <p class="note">未送信：${esc(pend)}</p>
        <div class="line"><button type="button" class="btn-sub" id="f-reload">読み込み直す</button>
          <button type="button" class="btn-sub" id="f-cache">キャッシュ更新</button><span class="version">v${VERSION}</span></div>
        <p class="note">「読み込み直す」は3つのアプリを開き直します（入力の途中は消えます）。「キャッシュ更新」は、メニューと3つのアプリの画面を最新版にします。予定・明細・リストと未送信の入力は、どちらでも消えません。</p>
      </div>`;
}

/** アプリの設定画面を開く（中のアプリの隠した「設定」タブを押す） */
function openAppSettings(app) {
    const frame = show(app);
    let tries = 0;
    const press = () => {
        const tab = frame.contentDocument?.querySelector('.tab[data-view="settings"]');
        if (tab && frame.contentDocument.readyState === 'complete') { tab.click(); return; }
        if (++tries < 50) setTimeout(press, 100);
    };
    press();
}

function saveToken() {
    const v = document.getElementById('f-token').value.trim();
    if (!v) return;
    try { for (const a of Object.keys(APPS)) localStorage.setItem(`${a}_pat_token`, v); }
    catch (e) { alert(`保存できませんでした：${e.message}`); return; }
    frames.querySelectorAll('iframe').forEach(f => f.contentWindow?.location.reload());
    renderSettings();
    alert('トークンを登録しました（3つのアプリに入れました）');
}

function reloadApps() {
    frames.querySelectorAll('iframe').forEach(f => f.contentWindow?.location.reload());
    renderSettings();
    alert('3つのアプリを読み込み直しています');
}

async function resetCache() {
    if (!confirm('メニューと3つのアプリを最新版にして読み込み直します。よろしいですか？（予定・明細・リストと未送信の入力は消えません）')) return;
    const names = ['family', ...Object.keys(APPS)];
    try {
        if ('caches' in window) await Promise.all(names.map(n => caches.delete(`${n}-shell`)));   // この4つのアプリ本体のキャッシュだけ消す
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
    const go = e.target.closest('[data-appset]');
    if (go) openAppSettings(go.dataset.appset);
    else if (e.target.id === 'f-token-save') saveToken();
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

show(new URL(location.href).searchParams.get('tab') || localStorage.getItem(TAB_KEY) || 'yotei');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service Workerを登録できませんでした', e));
