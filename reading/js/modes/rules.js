// [RD-MODES] 機能の記号（資料はreading/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// readingの「rules」（決まり）：各スレッドのCLAUDE.md・スキル・作業役の定義・生活の決まり。毎朝の自動処理が作る写し（手では直さない）。
import { startShelf } from './shelf.js?v=17';
import { SHELF_CONFIGS } from '../modules/shelfOffline.js?v=17';

export function start() {
    startShelf(SHELF_CONFIGS.rules);
}
