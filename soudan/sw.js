// 相談アプリのService Worker（2026-12-10、brain #-443）：アプリ本体（画面・JS・CSS）を端末に残し、圏外でも開けるようにする。
// 中身は共通部品 ../common/sw_core.js（キャッシュ名 soudan-shell）。相談の写しは js/modules/store.js が IndexedDB に持つ。
// sw_core.js を直したら、下の ?v=N を上げる。
self.SHELL_CONFIG = { app: 'soudan' };
importScripts('../common/sw_core.js?v=2');
