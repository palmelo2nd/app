// 日記のService Worker（2026-11-30、brain #-182）：アプリ本体（画面・JS・CSS）を端末に残し、圏外でも日記を開けるようにする。
// 中身は共通部品 ../index_common/js/sw_core.js（キャッシュ名 diary-shell）。記事は js/app.js がLocalStorageに、
// 圏外で付けた写真は Cache Storage の diary-pending に持つ（このSWは関与しない）。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'diary' };
importScripts('../index_common/js/sw_core.js?v=1');
