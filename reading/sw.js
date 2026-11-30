// readingのService Worker（旧bookのものを2026-11-17に移した。2026-11-30に共通部品へ移した、brain #-183）：アプリ本体（画面・JS・CSS・CDN）を端末に残し、圏外でもアプリを開けるようにする。
// 中身は共通部品 ../index_common/js/sw_core.js（キャッシュ名 reading-shell）。本文・図版（GitHub API）には関与しない。
// 保存した本は app.js 側が Cache Storage「reading-offline」に入れる（ここでは触らない。「キャッシュ更新」も reading-shell とSWだけ消す）。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'reading' };
importScripts('../index_common/js/sw_core.js?v=1');
