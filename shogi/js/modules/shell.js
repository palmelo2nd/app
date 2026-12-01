// [SG-OFFLINE] [SG-ENGINE] 機能の記号（資料はshogi/docs/engine.md）
// (1) インポート — なし
// shogiのService Worker（../../sw.js）を登録する。memoryのjs/modules/shell.jsの複製に、見出しの補い（COOP/COEP）のための
// 1回だけの読み直しを足したもの。2026-12-01、brain #-229

const VERSION = new URL(import.meta.url).searchParams.get('v');
const RELOAD_KEY = 'shogi_coi_reloaded';

// (2) インプット — extraUrls：まだ読んでいないが端末に残したいファイル（エンジン。圏外でも評価値を出すため）
// (3) メイン — SW登録・残すファイルの一覧を渡す・見出しが効いていなければ1回だけ読み直す
// (4) アウトプット — なし
export async function registerShellWorker(extraUrls = []) {
    if (!('serviceWorker' in navigator)) return;
    try {
        await navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url).href);
        const reg = await navigator.serviceWorker.ready;
        // SWが動き出す前に開いた画面には見出しが付いていない。エンジンを使えるよう、1回だけ読み直す（読み直しの繰り返しは防ぐ）
        if (window.crossOriginIsolated === false && !sessionStorage.getItem(RELOAD_KEY)) {
            sessionStorage.setItem(RELOAD_KEY, '1');
            location.reload();
            return;
        }
        if (window.crossOriginIsolated) sessionStorage.removeItem(RELOAD_KEY);
        const urls = [...new Set([
            ...performance.getEntriesByType('resource').map(e => e.name),
            ...[...document.querySelectorAll('script[src], link[rel="stylesheet"][href]')].map(el => el.src || el.href),
            ...extraUrls.map(u => new URL(u, location.href).href),
        ])].filter(u => /^https?:/.test(u) && !u.startsWith('https://api.github.com/'));
        reg.active?.postMessage({ type: 'cache-shell', urls, version: VERSION });
    } catch (error) {
        console.warn('Service Workerを登録できませんでした（圏外でshogiを開けません・評価値を出せません）', error);
    }
}

export async function requestPersistentStorage() {
    try {
        if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
    } catch (error) { /* 使えない環境では何もしない */ }
}
