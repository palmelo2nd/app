// index_myのService Worker（2026-11-27、brain #-105。2026-11-30に共通部品へ移した、brain #-183）：圏外でも master→index_my→reading とたどれるよう、画面と共通部品（../index_common/のCSS・JS）を端末に残す。
// 中身は共通部品 ../common/sw_core.js。キャッシュ名は前からの index-shell のまま（app: 'index'。「キャッシュ更新」は index- で始まるものだけ消す）。
// アプリ一覧（apps.json）はGitHub APIなので関与しない（index_common/js/app.js がLocalStorageに前回の一覧を残す）。
// 2026-12-14（brain #-505）：オフィスエリアの絵（../office/のjs・css）も残す。
// index_fam・index_saveには置かない（一覧にreadingが無く、圏外で開いても読めるアプリが無いため）。
// sw_core.js を直したら、下の ?v=N を上げる（上げないと端末のSWが入れ替わらない）。
self.SHELL_CONFIG = { app: 'index', extras: ['../index_common/', '../office/js/', '../office/css/'] };
importScripts('../common/sw_core.js?v=2');
