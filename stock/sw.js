// stockのService Worker（2026-12-17、brain #-598）：アプリ本体（画面・JS・CSS・CDN）を端末に残し、圏外でも開けるようにする。
// 中身は共通部品 ../common/sw_core.js（キャッシュ名 stock-shell）。データ（GitHub API）は js/modules/github.js が stock-data に残す。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'stock' };
importScripts('../common/sw_core.js?v=2');
