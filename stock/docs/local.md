# [ST-LOCAL] 株価とEDINETを手元のPCの定期処理で取る

stockのCLAUDE.mdから切り出した機能別の資料（2026-12-16、brain #-579）。関係するコードの冒頭コメントにも同じ記号`[ST-LOCAL]`がある。

### 株価とEDINETは、GitHubではなく手元のPCで取る（2026-12-16、brain #-579）

- **Why:** SoftHompoがGitHubからの取得を403で断るようになった（12/15・12/16の回が失敗、12/11の分で止まった）。手元のPCからは取れる。EDINETは、GitHubの6時間の制限で1日1年強ずつしかさかのぼれなかった。ご本人の決定（経緯：`office/works/261211_株価データの取得元.md`の「株価とEDINETを手元のPCの定期処理へ」）
- **仕組み:** タスクスケジューラ「StockLocal」（登録は`tools/register_task.ps1`）が、毎日9:30とログオンの3分後に`tools/stock_local.py`を`pythonw.exe -I`で動かす。PCが切れていた時刻の分は、次に起動したときに動く。1つの処理の中で株価→EDINETの順に動かし、2つが同時に`stock_data`を書かない
- **株価（`scripts/fetch_softhompo.py`→`scripts/build_latest_prices.py`→鮮度・品質のチェック`scripts/check_freshness.py`・`scripts/validate_prices.py`。チェックは2026-12-29、brain #-681から。アプリの「チェック」ボタンの代わり。問題が見つかっても止めず、結果の`freshness_report.json`・`validation_report.json`も一緒にcommitする）:** 平日だけ／9時前は動かない／前回の成功から20時間たっていなければ動かない／失敗した日も取りに行くのは1日2回まで／1回の通信は15回まで（`--max-requests`。超えたら何も足さずに失敗にする）／間隔は5秒以上（`--wait-seconds`）。取れなかった日の分は、次に動いたときに日別・月別のzipから埋まる。取れた分も失敗の記録（`last_error`）もcommitし、`pull --rebase`してpushする
  - 月の途中で平日12日以上取れなかったときは、通信が15回を超えて取れない。そのときは手で`python stock_local.py --prices-only`ではなく、`scripts/fetch_softhompo.py --data-dir … --max-requests 30`を1回動かしてからcommit・pushする
  - `--force`で「平日」「20時間」「今日は確認済み」の止めを外せる（9時前・通信の上限・間隔は外さない）
- **EDINET（`scripts/fetch_edinet.py`）:** さかのぼり（`edinet_status.json`の`backfill_done`がfalse）か取得待ちが残る間は、30分・一覧60日ずつに区切って時間の上限なしで続け、区切りごとにcommit・pushする。区切りの合間に株価の止めも見るので、さかのぼりの途中でも朝の株価は取れる。終われば1日1回、新しい報告書だけを取る。キーは`office/research/.env`の`EDINET_API_KEY`（画面・記録に出さない）
  - 止まっても続きから：一覧を取り終えた時点で進み具合を保存し、書類は50件ごとに保存する（値→書類の順に書くので、「済み」なのに値が無い書類はできない）。書類はdocIDごとに置き換えるので、取り直しても重複しない（2026-12-16、写しで強制終了→再開を試して、重複・欠落0）
  - 手元の最初のEDINETは、GitHubで12/16 18:33に始まった回（最長340分）が終わる12/17 0:30より後（`stock_local.py`の`EDINET_START_AFTER`）
- **配当予想（`scripts/fetch_div_forecast.py`、2026-12-16、brain #-580）:** 株価のあと・EDINETの前に1日1回（9時以降）。決算の時期だけ会社のIRページを見に行く。詳しくは`docs/forecast.md`（`[ST-FORECAST]`）。`--forecast-only`で配当予想だけ動かせる。失敗が続いたときの知らせは株価・EDINETと同じ
- **銘柄の一覧の見直し（`scripts/update_listings.py`、2026-12-17、brain #-594）:** 株価のあと・配当予想の前に、月1回（3日かその後の最初の回、9時以降）。済んだ月は`state.json`の`listings_done_month`、失敗した日は`listings_try_date`に残し、失敗した日は取り直さない（次の日に）。`--listings-only`で銘柄の一覧だけ動かせる。仕組みは`docs/targets.md`（`[ST-TARGET]`）
- **株主優待の一覧（`scripts/fetch_yutai.py`、2026-12-17、brain #-602）:** 銘柄の一覧の見直しのあと・配当予想の前に、月1回（5日かその後の最初の回、9時以降）。かぶらいふの一覧を1秒に1回、約120ページ。済んだ月は`state.json`の`yutai_done_month`、失敗した日は`yutai_try_date`。`--yutai-only`で単独。失敗の種類名は`yutai`。詳細は`docs/yutai.md`（`[ST-YUTAI]`）
- **株主優待の新設・変更・記念・廃止（`scripts/fetch_yutai_news.py`、2026-12-28、brain #-688）:** 月1回の一覧のあと・配当予想の前に、1日1回（9時以降）。かぶらいふのトップと一覧4ページの5回だけ、1秒に1回。済んだ日は`state.json`の`yutai_news_done_date`、失敗した日は`yutai_news_try_date`（失敗した日は取り直さない）。`--yutai-news-only`で単独。失敗の種類名は`yutai_news`
- **日経平均の前日終値（`scripts/fetch_nikkei_close.py`、2026-12-29、brain #-690）:** 株価のあと・銘柄の一覧の前に1日1回（9時以降）、SBI証券の日経平均のページのデータを1回だけ読み`nikkei225.csv`に足す。失敗しても1日2回まで、種類名は`nikkei`、`--nikkei-only`で単独。SBIのrobots.txtは自動の読み取りを断っているが、ご本人の判断で動かす（2026-12-29。止めるときは`NIKKEI_ENABLED = False`）。詳細は`docs/breakeven.md`（`[ST-BREAKEVEN]`）
- **GitHub側:** `fetch-stock-prices-bulk.yml`・`fetch-edinet.yml`・`update-listings.yml`（2026-12-17、#-594）の予約は外した（手動の起動だけ残す。手元の処理と同時に動かさない）。品質チェック・鮮度チェック・修理用の手動の道具は、今のままGitHubで動く
- **アプリ:** データタブ「株価更新」の「全銘柄更新」ボタンは外し、「取得の状態」に最後に取れた日（`covered_date`と`last_success_at`）と最後の失敗（`last_error`）を出す。失敗は今までどおりTOPの「要対応」にも出る
- **知らせ:** 株価・EDINET・配当予想・銘柄の一覧がそれぞれ2回続けて失敗したら、`%LOCALAPPDATA%/stock_local/通知.md`に書き、トーストで知らせる（BrainSyncと同じ形）。直ったら「解消」を書く。記録は同じ場所の`run.log`、状態は`state.json`
- **止める・入れ直す:** `powershell -ExecutionPolicy Bypass -File register_task.ps1 [-Remove]`

### 配当カレンダーの決算月も書き出す（2026-12-17、brain #-596）
- 毎回EDINETのあとに`scripts/build_div_calendar.py`で`stock/div_calendar.csv`（銘柄ごとの決算月・中間配当の割合）を作り、変わったときだけcommit・push（`step_calendar`、`--calendar-only`で単独）。失敗の種類名は`calendar`。詳細は`docs/div_calendar.md`（`[ST-DIVCAL]`）
