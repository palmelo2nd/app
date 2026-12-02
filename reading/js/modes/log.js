// [RD-MODES] 機能の記号（資料はreading/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// readingの「log」（記録）：作業ログ・取り組みの現在地（HUB・引き継ぎ・labの検討メモ）・出張と宿泊。毎朝の自動処理が作る写し（手では直さない）。
import { startShelf } from './shelf.js?v=10';
import { SHELF_CONFIGS } from '../modules/shelfOffline.js?v=10';

export function start() {
    startShelf(SHELF_CONFIGS.log);
}
