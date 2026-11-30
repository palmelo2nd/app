// noteのService Worker（2026-11-30、brain #-180）：アプリ本体（画面・JS・CSS・同梱のforce-graph）を端末に残し、圏外でもnoteを開けるようにする。
// 中身は共通部品 ../index_common/js/sw_core.js（キャッシュ名 note-shell）。ノートはjs/modules/storage.jsがLocalStorageに、
// 画像はjs/app.jsがCache Storage（見た画像 note-attachments、圏外で追加した未送信の画像 note-pending）に持つ。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'note' };
importScripts('../index_common/js/sw_core.js?v=1');
