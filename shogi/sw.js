// [SG-ENGINE] [SG-OFFLINE] 機能の記号（資料はshogi/CLAUDE.mdの機能の索引）
// shogiのService Worker（2026-12-01、brain #-229）。2つの役目を1つにまとめている：
// (1) 圏外対策：アプリ本体を端末に残す。中身は共通部品 ../common/sw_core.js（キャッシュ名 shogi-shell）
// (2) 見出しの補い：やねうら王のブラウザ版はSharedArrayBufferを使うので、ページにCOOP/COEPの見出しが要る。
//     GitHub Pagesでは付けられないので、このSWが返す応答すべてに見出しを足す（coi-serviceworker v0.1.7、MITと同じ考え方）。
// 仕組み：sw_core.jsを読む前に respondWith を包み、sw_core.jsが返す応答にも見出しを足す。
//         sw_core.jsが扱わなかった同じオリジンの読み込みは、最後のfetchの受け手がネットから取って見出しを足す。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。このファイルを直したときも上げる。
// 版：1

function addIsolationHeaders(response) {
    if (!response || response.status === 0) return response;  // 中身の見えない応答は包めない
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

const originalRespondWith = FetchEvent.prototype.respondWith;
FetchEvent.prototype.respondWith = function (promise) {
    this.shogiHandled = true;
    return originalRespondWith.call(this, Promise.resolve(promise).then(addIsolationHeaders));
};

self.SHELL_CONFIG = { app: 'shogi' };
importScripts('../common/sw_core.js?v=2');

// sw_core.jsが扱わなかったもの（同じオリジンでscopeの外など）も見出しを足して返す。GitHub API（別オリジン）はそのまま通す
self.addEventListener('fetch', (event) => {
    if (event.shogiHandled) return;
    const { request } = event;
    if (request.method !== 'GET') return;
    if (new URL(request.url).origin !== self.location.origin) return;
    event.respondWith(fetch(request));
});
