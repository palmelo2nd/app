// memoryのService Worker（2026-11-30、brain #-181）：アプリ本体（画面・JS・CSS）を端末に残し、圏外でもmemoryを開けるようにする。
// 中身は共通部品 ../index_common/js/sw_core.js（キャッシュ名 memory-shell）。カード（memory/data.md）はjs/app.jsがLocalStorageに持つ。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'memory' };
importScripts('../index_common/js/sw_core.js?v=1');
