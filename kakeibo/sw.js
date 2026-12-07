// 家計簿のService Worker（2026-12-07、brain #219）：アプリ本体（画面・JS・CSS）を端末に残し、圏外でも開けるようにする。
// 中身は共通部品 ../common/sw_core.js（キャッシュ名 kakeibo-shell）。明細の写しと未送信は js/app.js が localStorage に持つ。
// sw_core.js を直したら、下の ?v=N を上げる。
self.SHELL_CONFIG = { app: 'kakeibo' };
importScripts('../common/sw_core.js?v=2');
