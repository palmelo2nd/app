# 開発方針：report（報告書の受信トレイ）

**Why:** 各部署がご本人へ書く報告書を、メールの受信トレイのように一覧で見て、返信で指示も出せるようにする。報告と指示の直しを1か所にまとめる（2026-12-22、brain #-618。それまではreadingのlogの棚の「報告書」）。
**How to apply:** 計画書は`app_data/docs/common/261222_報告書の受信トレイ.md`、workファイルは`office/works/261222_報告書の受信トレイ.md`。共通ルールは[ルートCLAUDE.md](../CLAUDE.md)、見た目は[DESIGN.md](../DESIGN.md)。

## 機能の索引

機能を触るときは、この表の資料を読んでから直す（`grep -rn "\[RP-" .`で資料とコードを辿れる）。履歴は`HISTORY.md`。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[RP-INBOX]` | 受信トレイ（状態・対応待ちありの絞り込み）・報告書の表示・状態のボタン・承認したら次へ | `docs/inbox.md` | `js/app.js` |
| `[RP-FOLDER]` | 左のフォルダ（アプリ／アプリ名、部署／作業のジャンル／調べ物の分類、未確認の件数）・スマホの引き出し | `docs/inbox.md` | `js/modules/model.js`の`folderOf`・`folderTree`・`inFolder`、`js/app.js`の`renderFolders` |
| `[RP-THREAD]` | 返信のスレッド（返信・完了にする・やり直し） | `docs/inbox.md` | `js/app.js`の`renderEntry`・`js/modules/model.js`の`applyReply`・`applyMark` |
| `[RP-DATA]` | 報告書ファイルの読み書き・端末の写し・未送信 | `docs/inbox.md` | `js/modules/model.js`・`github.js`・`storage.js`・`idb.js` |
| `[RP-SEARCH]` | 検索（絞り込みを外して全部から、当たった所に色） | `docs/inbox.md` | `js/modules/model.js`の`matches`・`snippet`・`hitRanges`、`js/app.js`の`listAreaHtml`・`highlightIn` |
| `[RP-KEEP]` | お気に入り・メモ（`app_data/report/keep.md`） | `docs/inbox.md` | `js/modules/model.js`の`parseKeep`・`applyFav`・`applyMemo*`、`js/app.js`の`renderMemos`・`memoBar` |

---

- 正本は`app_data/docs/report/<yymmdd>_<呼び名>_<件名>.md`（1件1ファイル。名前が「_」で始まるものは出さない）。書き方は共通の`handoff`スキル「ご本人への報告書」。形を変えるときは、handoff・`office/tools/office_status.py`（`unconfirmed_reports`・`notice_report_genre`・`notice_report_replies`）も合わせる
- アプリが書くのは、報告書の「確認：」の行と、末尾の「## やりとり」の節だけ。本文は直さない。お気に入り・メモは別のファイル`app_data/report/keep.md`（2026-12-26、brain #-653）
- 状態は 未確認・保留・承認 の3つ（却下は2026-12-22にやめた。古い却下は保留として出す）
- 返信の番号は書くときのファイルで決める（部署の返信とぶつからないため）。書き込みはまず未送信に積み、送れたら消す（圏外でも押せる）。409は取り直して1回やり直す
- 報告書の写しはIndexedDB（データベース`report`。2026-12-23、brain #-629）。トークン・絞り込み・未送信はlocalStorageで、キーは`report_`で始める。Cache Storageは`report-shell`（`common/sw_core.js`）
- 動作確認はPythonのPlaywright（スマホ幅、GitHubを`context.route`で偽物に、`service_workers='block'`）
