// 各アプリのService Workerの中身（共通部品。2026-11-30、brain #-179。決定は設計部のwork office/lab/works/261130_圏外対策をほかのアプリへ.md）
// アプリ本体（画面・JS・CSS・CDNのライブラリ）を端末に残し、圏外でもアプリを開けるようにする。中身はreadingのsw.jsと同じ。
// SWのファイル自体はscopeの決まりでアプリのフォルダに置く（GitHub PagesはService-Worker-Allowedヘッダーで広げられない）。
// 各アプリの sw.js は、設定を渡してこれを読む数行だけにする：
//   self.SHELL_CONFIG = { app: 'brain' };
//   importScripts('../index_common/js/sw_core.js?v=1');
// 設定：
//   app     … アプリ名。キャッシュ名は「<app>-shell」（「キャッシュ更新」は自分の -shell とSWだけ消す。未送信の <app>-pending は消さない）
//   extras  … scopeの外で残すフォルダ（sw.jsからの相対。例：['../index_common/']）。省略可
// GitHub API（データ）には関与しない。データの端末保存・未送信は各アプリのJSが持つ。
// このファイルを直したら、読んでいる全アプリの sw.js の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。

(() => {
    const config = self.SHELL_CONFIG || {};
    if (!config.app) throw new Error('SHELL_CONFIG.app がありません');
    const SHELL_CACHE = `${config.app}-shell`;
    const SCOPE = new URL('./', self.location.href).href;  // 例: https://palmelo2nd.github.io/app/brain/
    const EXTRAS = (config.extras || []).map((p) => new URL(p, self.location.href).href);
    const NAV_TIMEOUT_MS = 4000;  // 電波が弱いときに画面が出ないままにならないよう、これを過ぎたら端末の版を出す

    self.addEventListener('install', () => self.skipWaiting());
    self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

    // 同じ画面のURL（?nocache= などが付いたもの）は、すべて SCOPE 1件として持つ
    function isShellAsset(url) {
        if (url.origin === self.location.origin && [SCOPE, ...EXTRAS].some((p) => url.href.startsWith(p))) return true;
        return url.hostname === 'cdn.jsdelivr.net';
    }

    async function putShell(key, response) {
        if (!response || !response.ok) return;
        const cache = await caches.open(SHELL_CACHE);
        await cache.put(key, response);
    }

    // 画面（HTML）：まずネットから（更新を取り込むため）、だめなら端末の版
    async function handleNavigate(request) {
        const network = fetch(request).then(async (res) => { await putShell(SCOPE, res.clone()); return res; });
        const timeout = new Promise((resolve) => setTimeout(resolve, NAV_TIMEOUT_MS, null));
        try {
            const res = await Promise.race([network, timeout]);
            if (res) return res;
        } catch (_) { /* 圏外 */ }
        const cached = await caches.match(SCOPE, { cacheName: SHELL_CACHE });
        return cached || network;
    }

    // JS・CSS・CDN：?v=N 付きでURLが変わるので、端末にあればそれを使う。無ければネットから取って残す
    async function handleAsset(request) {
        const cached = await caches.match(request, { cacheName: SHELL_CACHE });
        if (cached) return cached;
        const res = await fetch(request);
        await putShell(request, res.clone());
        return res;
    }

    self.addEventListener('fetch', (event) => {
        const { request } = event;
        if (request.method !== 'GET') return;
        const url = new URL(request.url);
        if (request.mode === 'navigate' && url.href.startsWith(SCOPE)) {
            event.respondWith(handleNavigate(request));
        } else if (isShellAsset(url)) {
            event.respondWith(handleAsset(request));
        }
    });

    // 最初に開いたときは、Service Workerが動き出す前にJS・CSSを読み終えているので、
    // アプリのJSから「今読んだファイルの一覧」（type: 'cache-shell'）を受け取って取り直し、端末に残す。
    // 古い版の消し方：version（今の ?v=N）が来たら、それと違う ?v= のものだけを消す（今の版は、今回読んでいないJSも残す）。
    // version が無ければ、今回の一覧に無い ?v= 付きのものを消す
    self.addEventListener('message', (event) => {
        if (event.data?.type !== 'cache-shell') return;
        event.waitUntil((async () => {
            const urls = (event.data.urls || []).filter((u) => isShellAsset(new URL(u)));
            const cache = await caches.open(SHELL_CACHE);
            // 画面（HTML）は ?nocache= などを外した SCOPE 1件として持つ。最初に開いた1回で圏外でも開けるようにするため
            if (!(await cache.match(SCOPE))) {
                try { await putShell(SCOPE, await fetch(SCOPE, { cache: 'no-store' })); } catch (_) { /* 次の機会に */ }
            }
            await Promise.all(urls.map(async (u) => {
                if (await cache.match(u)) return;
                try { await putShell(u, await fetch(u)); } catch (_) { /* 次の機会に */ }
            }));
            const current = event.data.version;
            const keep = new Set([SCOPE, ...urls]);
            for (const req of await cache.keys()) {
                const u = new URL(req.url);
                if (u.origin !== self.location.origin || !u.searchParams.has('v')) continue;
                const old = current ? u.searchParams.get('v') !== current : !keep.has(req.url);
                if (old) await cache.delete(req);
            }
        })());
    });
})();
