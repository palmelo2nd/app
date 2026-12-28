// family（家族用アプリの入口）。2026-12-28。上のタブで予定表（../yotei/）と家計簿（../kakeibo/）を切り替え、下の枠（iframe）に出す。
// 各アプリのコードは変えない（同じドメインなので、トークン・端末の保存・未送信はそれぞれのアプリのものをそのまま使う）。
// 枠は初めて開いたときに作り、切り替えても消さない（入力の途中が消えないように）。最後に開いたタブを覚え、次はそこから始める。
// アプリの名前（例：家の名前）は公開のコードに書かず、非公開のfamily_dataの index/apps.json の {"id":"family","name":"…"} から読む。
// キャッシュバスティング：index.html と import の「?v=N」をそろえて上げる。現在のバージョン: 1

const APPS = { yotei: '../yotei/index.html', kakeibo: '../kakeibo/index.html' };
const TAB_KEY = 'family_tab';
const NAME_KEY = 'family_name';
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
buttons.forEach(b => b.onclick = () => show(b.dataset.app));

// [FA-NAME] 名前：前回の名前をすぐ出し、family_dataの index/apps.json から読み直す
function setName(name) {
    if (name) document.title = name;
}
async function loadName() {
    setName(localStorage.getItem(NAME_KEY));
    const token = localStorage.getItem('index_pat_token_family_data') || localStorage.getItem('kakeibo_pat_token') || localStorage.getItem('yotei_pat_token');
    if (!token) return;
    try {
        const res = await fetch('https://api.github.com/repos/palmelo2nd/family_data/contents/index/apps.json', {
            headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github.raw+json' }, cache: 'no-store',
        });
        if (!res.ok) return;
        const json = await res.json();
        const me = (json.apps || []).find(a => a && typeof a === 'object' && a.id === 'family');
        if (me?.name) { setName(me.name); localStorage.setItem(NAME_KEY, me.name); }
    } catch { /* 圏外などは前回の名前のまま */ }
}

show(new URL(location.href).searchParams.get('tab') || localStorage.getItem(TAB_KEY) || 'yotei');
loadName();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(e => console.warn('Service Workerを登録できませんでした', e));
