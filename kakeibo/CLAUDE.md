# 家計簿（kakeibo）

明細（1件ずつの収入・支出）を一次情報として持ち、カレンダー・月別・年別・科目別で見る家計簿。2026-12-07に第1段（brain #219）。旧家計簿アプリ（出力機能なし）の明細を画面収録から移した。計画書と経緯：`app_data/docs/kakeibo/261207_家計簿アプリ第1段.md`（非公開側）。案件の現在地：`office/works/261206_家計簿・資産管理アプリ.md`

## 毎回守る決まり
- データは`family_data/kakeibo/`に固定（`app_data_repo`には従わない）。入口はindex_fam
- トークンは`kakeibo_pat_token`（設定画面で登録）→無ければ`index_pat_token_family_data`（index_famが保存したもの）。`index_common`の`APP_TOKEN_KEYS`・officeの`HANDOFF_KEYS`には**足さない**（足すと、index_myを開いたときに自分用のトークンで上書きされ、family_dataを読めなくなる）
- 明細の保存は「その年のファイルを読み直す→idで1件だけ足す・置き換える・消す→保存、409・422なら読み直してやり直す」。ファイル全体を手元の写しで上書きしない（ほかの端末の追加を消さないため）
- 列を足すときは`dataModel.js`の`COLUMNS`と`tools/import_old.py`の`COLUMNS`をそろえる。読み込みは見出し行で列を引くので、古いファイルに無い列は空になる
- 見た目：配置は旧家計簿アプリに似せる（下に入力・カレンダー・グラフ・設定のタブ）。色・文字・角は`DESIGN.md`に沿うが、テーマカラーはご本人の指定で水色（`--theme`）。主ボタンも水色（DESIGN.mdの緑の例外）
- localStorageのキーは`kakeibo_`、Cache Storageは`kakeibo-shell`。「キャッシュ更新」は`kakeibo-shell`と自分のSWだけ消す
- キャッシュバスティング：`index.html`と全importの`?v=N`をそろえて上げる（今は5）

## 機能の索引
| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| [KB-DATA] | 明細のCSV（年ごとのファイル）・集計 | `docs/data.md` | `js/modules/dataModel.js` |
| [KB-SYNC] | 保存と同期（未送信・圏外・ぶつかり） | `docs/data.md` | `js/app.js`の`commit`・`flush`・`sendOp`、`js/modules/github.js`・`storage.js` |
| [KB-INPUT] | 入力・編集・削除 | `README.md` | `js/app.js`の`renderInput`・`saveForm`・`startEdit` |
| [KB-KIND] | 日常／一時（入力の切り替え、カレンダー・グラフの絞り込み） | `README.md`・第2段の計画書 | `js/app.js`の`byType`・`typeFilterHtml`、`storage.js`の`loadTypeFilter` |
| [KB-CAL] | カレンダー | `README.md` | `js/app.js`の`renderCalendar` |
| [KB-GRAPH] | 月別・年別・科目別（円グラフ） | `README.md` | `js/app.js`の`renderGraph`・`donutSvg` |
| [KB-SET] | 設定（トークン・科目・CSV出力・キャッシュ更新） | `README.md` | `js/app.js`の`renderSettings`・`catAction`・`exportCSV` |
| [KB-RECEIPT] | レシートの読み取り（画像を置く→PCがClaude Codeで読む→確認して登録） | `docs/receipt.md` | `js/modules/receipt.js`、`js/app.js`の`renderReceipt`・`registerReceipt`・`nextReceipt`・`sameEntries`、`tools/receipt_worker.py`・`register_task.ps1` |
| [KB-SEARCH] | 検索（全期間・メモ・科目・金額） | `README.md`・第3段の計画書 | `js/app.js`の`renderSearch`・`matchItem`、`renderHead`の検索の帯 |
| [KB-IMPORT] | 旧アプリからの移行（1回だけ） | 計画書 | `tools/import_old.py` |

## 動作確認
- Playwright（Python版。`C:/Users/fuji1/miniforge3`に入っている。Node版は無い）で、`code/`をローカルのサーバー（`python -m http.server`）で開き、`api.github.com`への通信を差し替えて確かめる（読み・書き・409・圏外は`route.abort`で）。iPhoneの大きさで画面を撮って見る
- 2026-12-07の確認の台本：`office/myself/temp/kakeibo_test/test.py`・`test_off.py`・`test_receipt.py`（レシート）。2026-12-09（1枚に複数のレシート）：`test_multi.py`（`REAL=1`で実物の読み取り結果`multi_real.json`）。2026-12-09（検索）：`test_search.py`
- `receipt_worker.py`は`KAKEIBO_REPO`・`KAKEIBO_RECEIPT_STATE`で手元の写しと記録の置き場を差し替えられる（ローカルのbareリポジトリをoriginにして試す）。`--now`で1分待たずに読む

## これから（第2段の計画書 `app_data/docs/kakeibo/261207_家計簿アプリ第2段.md`）
税金などの記載（ご本人が科目を足す）。検索は第3段（`261209_家計簿アプリ第3段.md`）で済。貯金額・予算・繰り返し入力は2026-12-09にご本人が「一旦作らない」
