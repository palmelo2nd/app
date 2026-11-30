// masterのService Worker（2026-11-27、brain #-105。2026-11-30に共通部品へ移した、brain #-183）：圏外でも master→index_my→reading とたどれるよう、画面と共通部品（../index_common/のCSS・JS）を端末に残す。
// 中身は共通部品 ../index_common/js/sw_core.js（キャッシュ名 master-shell）。トークンの確認（GitHub API）には関与しない（js/app.js が前回「確認OK」だった結果をLocalStorageに残す）。
// 「キャッシュ更新」ボタンは master- で始まるキャッシュだけを消し、このService Workerを解除する。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'master', extras: ['../index_common/'] };
importScripts('../index_common/js/sw_core.js?v=1');
