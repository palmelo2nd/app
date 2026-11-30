// [ME-OFFLINE] 機能の記号（資料はmemory/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// memoryのService Worker（2026-11-30、brain #-181）：アプリ本体（画面・JS・CSS）を端末に残し、圏外でもmemoryを開けるようにする。
// 中身は共通部品 ../common/sw_core.js（キャッシュ名 memory-shell）。カード（memory/data.md）はjs/app.jsがLocalStorageに持つ。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'memory' };
importScripts('../common/sw_core.js?v=2');
