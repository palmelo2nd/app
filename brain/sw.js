// [BR-SYNC] 機能の記号（資料はbrain/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// brainのService Worker（2026-11-30、brain #-179）：アプリ本体（画面・JS・CSS・CDN）を端末に残し、圏外でもbrainを開けるようにする。
// 中身は共通部品 ../common/sw_core.js（キャッシュ名 brain-shell）。データ（brain/data.md）はjs/app.jsがLocalStorageに持つ。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'brain' };
importScripts('../common/sw_core.js?v=2');
