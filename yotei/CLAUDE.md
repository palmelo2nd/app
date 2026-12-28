# 予定表（yotei）

家族（パパ・ママ）で予定を共有し、予定ごとのメモをスレッドにして2人でやり取りするアプリ。2026-12-16に第1段（brain #-516）。計画書と経緯：`app_data/docs/yotei/261215_予定表アプリ第1段.md`（非公開側）。案件の現在地：`office/works/261215_家族の予定アプリ.md`。brainの家族予定（家庭カテゴリ）はそのまま残し、つながない（ご本人）

## 毎回守る決まり
- データは`family_data/yotei/`に固定（`app_data_repo`には従わない）。入口はindex_fam
- トークンは`yotei_pat_token`（設定画面で登録）→無ければ`index_pat_token_family_data`。`index_common`の`APP_TOKEN_KEYS`・officeの`HANDOFF_KEYS`には**足さない**（kakeiboと同じ理由）
- 保存は「その年のファイルを読み直す→操作をidで1件だけ当てる→保存、409・422なら読み直してやり直す」。ファイル全体を手元の写しで上書きしない。予定の項目を直す`upsert`は、ファイル側の`posts`を残す（ほかの端末の書き込みを消さないため）。操作の種類を足すときは`model.js`の`applyOp`に足す
- 予定は**開始日の年**のファイルに置く。開始日の年を変えたら「新しい年へupsert（postsごと）→古い年からdelete」の2つの操作にする。カレンダーは表示中の年と前年、一覧は今年と来年を読む
- 参加者（予定の`who`・書き込みの`by`・`createdBy`・`updatedBy`・端末の使う人`yotei_me`）はid（`papa`・`mama`・`m`・`all`）で持つ。表示名は`people.json`（設定で直せる。無ければ`model.js`の`PEOPLE`の名前）。画面に出すときは必ず`pname(id)`を通す。名前で持っていた古いデータ（パパ・ママ・M・家族）は読むときにidへ読み替える（2026-12-28、brain #-670）
- 書き込みを直す・消すのは自分（端末で選んだ人）の書き込みだけ。`posts[0]`がメモ
- 新着：`updatedBy`が自分でなく、`updatedAt`が端末の「最後に見た時刻」（`yotei_seen`。無ければ初めて開いた時刻`yotei_seen_base`）より新しいもの。書き込みの追加・直しは`updatedAt`を進めるが、消すときは進めない
- localStorageのキーは`yotei_`、Cache Storageは`yotei-shell`。「キャッシュ更新」は`yotei-shell`と自分のSWだけ消す
- 見た目：`DESIGN.md`に沿う（テーマは`--accent`の青）。人ごとの色は`css/style.css`の`--p-*`
- キャッシュバスティング：`index.html`と全importの`?v=N`をそろえて上げる（今は4）

## 機能の索引
| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| [YT-DATA] | 年ファイルの形・操作の当て方 | 計画書の「設計」 | `js/modules/model.js` |
| [YT-SYNC] | 保存と同期（未送信・圏外・ぶつかり） | 計画書 | `js/app.js`の`commit`・`sendOp`・`flush`・`refresh`、`js/modules/github.js`・`storage.js` |
| [YT-CAL] | 月のカレンダー（最初の画面） | `README.md` | `js/app.js`の`renderCalendar` |
| [YT-LIST] | これからの予定・人とタグの絞り込み | `README.md` | `js/app.js`の`renderList` |
| [YT-EDIT] | 予定の登録・直し・削除 | `README.md` | `js/app.js`の`renderEdit`・`saveForm`・`deleteEvent` |
| [YT-THREAD] | 予定の詳細とメモのスレッド | `README.md` | `js/app.js`の`renderDetail`・`postHtml`・`sendPost` |
| [YT-NEW] | 新着の印 | 上の決まり | `js/app.js`の`isNew`・`markSeen`・`updateBadge` |
| [YT-PEOPLE] | 参加者のidと表示名 | 上の決まり | `js/modules/model.js`の`PEOPLE`・`personId`、`js/app.js`の`pname`・`renamePerson` |
| [YT-SET] | 設定（使う人・参加者・タグ・トークン・キャッシュ更新）と、入力画面の「＋」で浮かぶタグの小さい画面 | `README.md` | `js/app.js`の`renderSettings`・`tagAction`・`saveList`・`openTagSheet` |

## 動作確認
- Playwright（Python版、`C:/Users/fuji1/miniforge3/python.exe -X utf8`）で、`code/`をローカルのサーバーで開き、`api.github.com`を手元の辞書に差し替えて、パパとママの2台で確かめる（同時の書き込み・409・圏外は`route.abort`で）
- 2026-12-16の確認の台本：`office/myself/temp/yotei_test/test.py`（19項目）
