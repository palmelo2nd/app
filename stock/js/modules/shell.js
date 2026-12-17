// (1) インポート — なし
// stockのService Worker（../../sw.js、中身はcommon/sw_core.js）を登録し、アプリ本体（画面・JS・CSS）を端末に残してもらう。
// kakeibo（元はdiary）のjs/modules/shell.jsの複製（部品はアプリごとに持つ）。stockのJSはすべて静的importなので、読んだファイルの一覧だけで足りる。
// [ST-OFFLINE] 2026-12-17、brain #-598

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
        console.warn('Service Workerを登録できませんでした（圏外でstockを開けません）', error);
    }
}
// 端末に残したデータを消さないよう頼む処理（navigator.storage.persist）は、データを残す github.js が持つ
