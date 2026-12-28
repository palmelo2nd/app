// family（家族用アプリの入口）。2026-12-28。左のサイドメニュー（#-672で上のタブから変更）で予定表（../yotei/）・家計簿（../kakeibo/）・買い物リスト（../kaimono/、#-672）を切り替え、右の枠（iframe）に出す。
// 各アプリのコードは変えない（同じドメインなので、トークン・端末の保存・未送信はそれぞれのアプリのものをそのまま使う）。
// 枠は初めて開いたときに作り、切り替えても消さない（入力の途中が消えないように）。最後に開いたタブを覚え、次はそこから始める。
// [FA-SIDE] メニューは開閉式（#-672）。スマホは閉じて始め、開くと枠の上に重ねる（選ぶと閉じる）。PC・タブレットは開閉を覚える。
// キャッシュバスティング：index.html と import の「?v=N」をそろえて上げる。現在のバージョン: 4

const APPS = { yotei: '../yotei/index.html', kakeibo: '../kakeibo/index.html', kaimono: '../kaimono/index.html' };
const TAB_KEY = 'family_tab';
const SIDE_KEY = 'family_side';  // PC・タブレットでの開閉（open／closed）
const frames = document.getElementById('frames');
const buttons = [...document.querySelectorAll('#switch [data-app]')];

// [FA-TAB] 切り替え
function show(app) {
    if (!APPS[app]) app = 'yotei';
    let frame = frames.querySelector(`iframe[data-app="${app}"]`);
    if (!frame) {
        frame = document.createElement('iframe');
        frame.dataset.app = app;
        frame.title = buttons.find(b => b.dataset.app === app)?.textContent || app;
        frame.src = APPS[app];
        frames.appendChild(frame);
    }
    frames.querySelectorAll('iframe').forEach(f => { f.hidden = f !== frame; });
    buttons.forEach(b => b.classList.toggle('on', b.dataset.app === app));
    try { localStorage.setItem(TAB_KEY, app); } catch { /* 保存できない環境では何もしない */ }
    const url = new URL(location.href);
    if (url.searchParams.get('tab') !== app) { url.searchParams.set('tab', app); history.replaceState(null, '', url); }
}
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
