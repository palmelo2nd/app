# [ST-SOURCES] 情報源（各データの取り元・頻度・最後に取れた日時）

stockのCLAUDE.mdの機能の索引から辿る資料（2026-12-29、brain #-683）。関係するコードの冒頭コメントにも同じ記号`[ST-SOURCES]`がある。

- **何をするか:** データタブ「その他：情報源」に、stockの各データの取り元・頻度・最後に取れた日時・中身・状態を1つの表で出す。読むだけで、どこにも書かない
- **Why:** 取得が手元のPC（StockLocal）・月1回・毎日・手入力と分かれ、どれがいつ取れたかを見るのに画面をいくつも開く必要があった（ご本人の依頼）。下書きは`office/works/261206_stockの改善案.md`の「取り元と頻度の整理（2026-12-28）」
- **作り:** 行の定義と判定は`js/modules/sourceStatus.js`（`buildSourceRows`）。読み込みと表の組み立ては`js/app.js`の`loadSources`。読めなかったファイルはその行が「記録なし」になるだけで、表全体は出す

| データ | 最後に取れた日時の元 | 「古い」「失敗あり」の判定 |
|---|---|---|
| 株価（終値） | `bulk_update_status.json`の`last_success_at`（中身は`covered_date`） | `last_error`があれば失敗／`covered_date`が5日超で古い（TOPの要対応と同じ） |
| 日経平均（前日終値） | `nikkei225.csv`の最後の`date` | 株価の`covered_date`より前なら古い／5日超で古い |
| 株価の新しさ・品質のチェック | `freshness_report.json`の`checked_at`（UTCで書かれるので日本時間へ直す）。件数は`validation_report.json`も | 5日超で古い |
| 株式分割 | `bulk_update_status.json`の`split_checked_month` | `pending_splits`があれば失敗／2か月前より前なら古い（確かめは翌月のため） |
| 配当の実績・業績 | `edinet_status.json`の`finished_at` | `last_error`があれば失敗／3日超で古い |
| 配当予想 | `div_forecasts.csv`の`checked_at`の最大 | 3日超で古い（失敗の社数は中身に出すだけ） |
| 銘柄の一覧・上場廃止 | `delisting_schedule.csv`の`fetched_at`の最大 | 40日超で古い |
| 株主優待の一覧 | `yutai.csv`の`fetched_at`の最大 | 40日超で古い |
| 優待の新設・変更・記念・廃止 | `yutai_news.csv`の`first_seen`の最大 | 判定しない（新しい知らせがあった日だけ書かれるため） |
| 保有銘柄・売買履歴・配当の受け取り（app_data） | `holdings.csv`の`updated_at`・`realized_gains.csv`と`dividend_history.csv`の`date`の最大 | 判定しない（ご本人が登録したとき） |

- **秘書の朝の点検へも出す（2026-12-29、brain #-695）**：`tools/source_check.mjs`（node）が同じ`buildSourceRows`を手元の`data/stock_data`の複製に当て、市場のデータのうち「古い」「失敗あり」の行だけを1行ずつ出す。秘書の`morning-weather/auto/git_check.py`が2時に呼び、「stock取得：」の行で掲示板の「今日の通知」に出る。判定の日数はアプリと共有するので、`sourceStatus.js`を直せば両方に効く。手で登録する記録（保有・売買・配当）は出さない（秘書補佐の習慣チャレンジで扱う）。「記録なし」も出さない（アプリの件数と同じく古い・失敗ありだけ）。手元の複製はStockLocalが毎朝pullしてから書くので、2時の時点では前の朝までの分で判定する
- 新しい取得を足したら、`sourceStatus.js`に1行足し、この表と取扱説明書6.4も直す（読むファイルを増やしたら`tools/source_check.mjs`にも足す）
- 状態ファイルを持たない取得（銘柄の一覧・優待・予想）は、CSVの日付の列で代えている。取得が動いて変化が無いときにcommitしない処理は、最後に取れた日時が進まない（今は該当なし。優待の新設・変更は判定しない）
