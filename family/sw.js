// family（家族用アプリの入口）のService Worker（2026-12-28）：入口の画面・JS・CSSを端末に残し、圏外でも開けるようにする。
// 中身は共通部品 ../common/sw_core.js（キャッシュ名 family-shell）。枠の中の予定表・家計簿は、それぞれのSWが残す。
// sw_core.js を直したら、下の ?v=N を上げる。
self.SHELL_CONFIG = { app: 'family' };
importScripts('../common/sw_core.js?v=2');
