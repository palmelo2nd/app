// 目標のService Worker（2027-01-02、brain #-715）：アプリ本体（画面・JS・CSS）を端末に残し、圏外でも開けるようにする。
// 中身は共通部品 ../common/sw_core.js（キャッシュ名 mokuhyo-shell）。目標の写しと未送信は js/app.js が localStorage に持つ。
// sw_core.js を直したら、下の ?v=N を上げる。
self.SHELL_CONFIG = { app: 'mokuhyo' };
importScripts('../common/sw_core.js?v=2');
