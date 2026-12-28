// 買い物リストのService Worker（2026-12-28、brain #-672）：アプリ本体（画面・JS・CSS）を端末に残し、圏外でも開けるようにする。
// 中身は共通部品 ../common/sw_core.js（キャッシュ名 kaimono-shell）。リストの写しと未送信は js/app.js が localStorage に持つ。
// sw_core.js を直したら、下の ?v=N を上げる。
self.SHELL_CONFIG = { app: 'kaimono' };
importScripts('../common/sw_core.js?v=2');
