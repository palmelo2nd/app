// [BR-SYNC] 機能の記号（資料はbrain/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし
// brainのService Worker（../../sw.js、中身はcommon/sw_core.js）を登録し、アプリ本体（画面・JS・CSS・CDN）を端末に残してもらう。
// readingのjs/modules/shell.jsと同じ方式（部品はアプリごとに持つ）。brainのJSはすべて静的importなので、読んだファイルの一覧だけで足りる。
// 2026-11-30、brain #-179

const VERSION = new URL(import.meta.url).searchParams.get('v');

// (2) インプット — なし  (3) メイン — SW登録＋残すファイルの一覧を渡す  (4) アウトプット — なし
export async function registerShellWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
        await navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url).href);
        const reg = await navigator.serviceWorker.ready;
        const urls = [...new Set([
            ...performance.getEntriesByType('resource').map(e => e.name),
            ...[...document.querySelectorAll('script[src], link[rel="stylesheet"][href]')].map(el => el.src || el.href),
        ])].filter(u => /^https?:/.test(u) && !u.startsWith('https://api.github.com/'));
        reg.active?.postMessage({ type: 'cache-shell', urls, version: VERSION });
    } catch (error) {
        console.warn('Service Workerを登録できませんでした（圏外でbrainを開けません）', error);
    }
}

// 端末に残したデータを、空き容量が減ったときにブラウザが消さないよう頼む（保存のたびに呼んでよい。認められたら何もしない）。
// iPhoneのSafariは、ホーム画面に置いていないと7日使わないと消えることがある
export async function requestPersistentStorage() {
    try {
        if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
    } catch (error) { /* 使えない環境では何もしない */ }
}
