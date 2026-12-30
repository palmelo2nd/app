# 開発方針：Stock 投資管理アプリ

**Why:** 再起動後も方針がぶれないよう、全ルールをここに集約する。新機能追加・バグ修正のたびに必ずこのファイルを参照すること。
**How to apply:** 新機能追加・バグ修正・リファクタリング時は必ずこのルールに照らし合わせる。

「何ができるか」（ページ単位の機能一覧）は [`README.md`](./README.md) を参照。README.mdはまとまった機能を実装・変更したら都度更新する（[4. ドキュメント保守方針](#4-ドキュメント保守方針)）。

---

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[ST-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[ST-DATA]` | データファイルの分離（作り直せるデータ／積み上げるデータ、個人／共有） | `docs/data_files.md` | `js/app.js`・`js/modules/csv.js` |
| `[ST-DIV]` | 配当履歴 | `docs/dividend.md` | `js/modules/brokerCsv.js`（旧`notebooks/C04`は非公開へ移した） |
| `[ST-TARGET]` | 更新の対象（上場廃止・master外の継続更新） | `docs/targets.md` | `scripts/update_listings.py`・`../.github/workflows/update-listings.yml`・`scripts/build_stock_master.py`・`scripts/fetch_softhompo.py` |
| `[ST-PRICE]` | 株価の取得・自動更新・品質チェック | `docs/prices.md` | `scripts/fetch_softhompo.py`・`scripts/softhompo.py`・`scripts/rebuild_softhompo.py`・`scripts/build_latest_prices.py`・`scripts/validate_prices.py`・`scripts/check_freshness.py`・`scripts/clean_missing_close.py`・`scripts/remove_price_dates.py`・`scripts/trim_old_years.py`・`../.github/workflows/fetch-stock-prices-bulk.yml`・`../.github/workflows/validate-stock-prices.yml`・`../.github/workflows/check-price-freshness.yml`・`../.github/workflows/clean-missing-close.yml`・`../.github/workflows/remove-price-dates.yml` |
| `[ST-EDINET]` | 業績8項目（と金融向けの4項目）・配当実績の取得（EDINETの有価証券報告書。株式分割を今の基準にそろえる） | `docs/edinet.md` | `scripts/fetch_edinet.py`・`scripts/edinet.py`・`scripts/edinet_prelisting.py`（上場前の年、1回きり）・`scripts/edinet_periods.py`（決算期を変えた会社の期の日付、1回きり）・`scripts/edinet_extra.py`（金融向けの4項目の取り直し、1回きり）・`scripts/edinet_divtotal.py`（配当の総額の埋め直し、1回きり）・`tools/register_extra_task.ps1`（その予約「EdinetExtra」）・`scripts/build_split_history.py`・`../.github/workflows/fetch-edinet.yml`・`js/app.js`（`loadDividendStatus`）・`js/modules/dashboardAttention.js` |
| `[ST-LOCAL]` | 株価・EDINETを手元のPCの定期処理で取る（タスクスケジューラ「StockLocal」。2026-12-16、brain #-579） | `docs/local.md` | `tools/stock_local.py`・`tools/register_task.ps1`・`js/app.js`（`loadPriceFetchStatus`） |
| `[ST-FORECAST]` | 配当予想を会社の決算短信から取る（保有・ラベルと、配当のある内国株式の全部3,206社。2026-12-16、brain #-580・#-581） | `docs/forecast.md` | `scripts/fetch_div_forecast.py`・`tools/stock_local.py`（`step_forecast`）・`js/app.js`（`loadForecastStatus`）・`js/modules/dashboardAttention.js` |
| `[ST-DIVCAL]` | 配当カレンダー（配当履歴で、過去12か月の実績と先12か月の入金予定を月ごとに並べる。決算月・中間配当の割合はEDINETから書き出す。2026-12-17、brain #-596） | `docs/div_calendar.md` | `js/modules/dividendCalendar.js`・`js/app.js`（`renderDividendCalendar`）・`scripts/build_div_calendar.py`・`tools/stock_local.py`（`step_calendar`） |
| `[ST-IRBANK]` | IRBANK企業ID取得・業績情報取得（ローカル専用） | `docs/irbank.md` | （旧`notebooks/C01`・`C07`は2026-12-13に`data/stock_archive/code_notebooks_irbank/`へ移した。実行しない） |
| `[ST-SCORE]` | SIM・DEF・業績スコア | `docs/scores.md` | `js/modules/defensiveScore.js`・`js/modules/financialScore.js`・`js/modules/portfolioScore.js`・`js/modules/scoreConditions.js`・`js/modules/holdingsSummary.js` |
| `[ST-UPLOAD]` | TOPのまとめてアップロード（中身で種類を判定し、保有銘柄・売買履歴・配当履歴を更新。計画書：`app_data/docs/stock/261209_まとめてアップロード.md`） | `README.md`（2. TOP） | `js/modules/brokerCsv.js`（`detectBrokerCsvKind`）・`js/app.js`（`importUploadedText`・`save*ToGitHub`・登録に続くスコア計算`runScoreAfterUpload`） |
| `[ST-TOP]` | TOPの要対応・今の資産（評価額・損益・年間配当・達成率。計画書：`app_data/docs/stock/261211_TOPの今の資産と要対応.md`）・直近の成績（スコアの直近の記録・実現損益の今年・先月・今月。2026-12-20、brain #-614。先月・今月は2026-12-22、brain #-622） | `README.md`（2. TOP） | `js/modules/holdingsSummary.js`・`js/modules/dashboardAttention.js`・`js/modules/dashboardRecent.js`・`js/app.js`（`loadDashboardSummary`・`renderDashboardRecent`） |
| `[ST-BREAKEVEN]` | TOPのブル・ベアの損益の境界（所有者Tの日経平均ブル・ベアのETFごとに、損益ゼロになる日経平均の水準を表と直近6か月の図で出す。2026-12-29、brain #-690） | `docs/breakeven.md` | `js/modules/leverageEtf.js`・`js/app.js`（`renderBreakeven`・`renderBreakevenChart`）・`scripts/fetch_nikkei_close.py`・`tools/stock_local.py`（`step_nikkei`） |
| `[ST-SOURCES]` | 情報源（データタブ「その他：情報源」。各データの取り元・頻度・最後に取れた日時・状態を1つの表で出す。読むだけ。2026-12-29、brain #-683） | `docs/sources.md` | `js/modules/sourceStatus.js`・`js/app.js`（`loadSources`）・`tools/source_check.mjs`（秘書の朝の点検へ出す。brain #-695） |
| `[ST-PEER]` | 同業他社との比較（ラベルの点検の中で、同じ業種の売上か業績スコアの近い5社と業種の中央値を同じ指標で並べる。概要にDEF・優待も。2026-12-29、brain #-685） | `docs/peer.md` | `js/modules/peerCompare.js`・`js/app.js`（`renderLabelPeers`） |
| `[ST-YUTAIREC]` | 優待の記録と金額（届いた優待1回分を`yutai_history.csv`に実感の金額で残す画面。銘柄の年の価値＝手入力＞記録＞サイトの額面。保有・候補一覧の「配当＋優待」の利回り、配当履歴の年ごと・銘柄ごとの配当＋優待。表示だけで点数は変えない。2026-12-29、brain #-698） | `docs/yutai_record.md` | `js/modules/yutaiValue.js`・`js/app.js`（`loadYutaiRecords`・`loadYutaiValueInputs`・`holdingYieldColumns`・`renderDividendYutai`）・`tools/yutai_value_check.mjs` |
| `[ST-CHART]` | チャート（自前描画） | `README.md` | `js/modules/chartGeometry.js` |
| `[ST-OFFLINE]` | 圏外でも前回の内容で表示（読んだファイルを全部Cache Storageの`stock-data`に残し、圏外・8秒で返らないときは端末の版と読み込んだ日時を出す。圏外では書き込まない。2026-12-17、brain #-598） | `docs/offline.md` | `js/modules/github.js`・`js/modules/shell.js`・`sw.js`・`js/app.js`（冒頭の`onOfflineFallback`・再読込ボタン） |
| `[ST-YUTAI]` | 株主優待の一覧（優待のある上場銘柄すべて約1,700社の権利確定月・必要株数・内容。かぶらいふから手元のPCで月1回。手で直す分を優先して重ねる。データタブ「その他：優待」。2026-12-17、brain #-602）・新設・変更・記念・廃止を毎日読み、保有・ラベルの銘柄をTOPの要対応に出す（2026-12-28、brain #-688） | `docs/yutai.md` | `scripts/fetch_yutai.py`・`scripts/fetch_yutai_news.py`・`tools/stock_local.py`（`step_yutai`・`step_yutai_news`）・`js/modules/yutai.js`・`js/modules/dashboardAttention.js`・`js/app.js`（`loadYutai`・`renderYutaiNews`） |

---

## 1. ファイル構成・命名規則

| ファイル | 役割 |
|---|---|
| `index.html` | エントリポイント。DOM構造のみ。JSロジックは書かない |
| `css/style.css` | UIデザイン・レイアウト定義 |
| `js/app.js` | 管制塔。イベント監視・DOM操作・各ページの制御に専念 |
| `js/modules/*.js` | 機能ロジック。1機能1ファイル |
| `scripts/*.py` | GitHub Actions上で実行するデータ取得・加工・検証スクリプト |
| `notebooks/*.ipynb` | ローカル（Jupyter）専用で実行するデータ取得・分析。GitHub Actions側でブロックされる／対話的な試行錯誤が要る機能はこちら |
| `.github/workflows/*.yml` | （`app/.github/workflows/`。リポジトリ直下）ワークフロー定義 |

### 現在の modules 構成

`storage.js`（トークンのLocalStorageキャッシュ）／`github.js`（GitHub API通信。読んだファイルを端末に残す`[ST-OFFLINE]`も持つ）／`shell.js`（Service Workerの登録。2026-12-17追加）／`csv.js`（CSVパース・書き出し）／`brokerCsv.js`（証券会社ネイティブCSVのパース）／`holdingsSummary.js`（保有銘柄の階層集計）／`dashboardAttention.js`（TOPの要対応の判定）／`dashboardRecent.js`（TOPの直近の成績：スコアの直近の記録の選び方と実現損益の期間合計。2026-12-20追加）／`defensiveScore.js`（SIMのディフェンシブ度スコア算出）／`portfolioScore.js`（スコアページのポートフォリオスコア算出）／`chartGeometry.js`（レーダーチャート・積み上げ棒グラフの座標計算）／`scoreConditions.js`（スコアタブの計算条件のCSV行⇔パラメータ変換）／`financialScore.js`（データタブ「業績」モードの業績スコア算出。2026-10-31追加）／`dividendCalendar.js`（配当カレンダーの実績と予定の月ごとの集計。2026-12-17追加）／`yutai.js`（株主優待の一覧の重ね合わせと絞り込み。2026-12-17追加）／`leverageEtf.js`（日経平均のブル・ベアのETFの表と損益の境界の計算・図の座標。2026-12-29追加）／`sourceStatus.js`（情報源の表の行と状態の判定。2026-12-29追加）／`peerCompare.js`（同業他社との比較の指標・比べる会社の選び方・中央値。2026-12-29追加）／`yutaiValue.js`（優待の額面の読み取り・銘柄の年の価値・配当＋優待の利回り・年ごとの合計。2026-12-29追加）／`pendingMerge.js`（売買履歴・配当履歴の仮登録から追記する行を選ぶ重複判定。2026-12-30追加、brain #-700）。

### modules の関数構成（必須4段落）

1. インポート（外部モジュール。Web標準APIのみの場合は「なし」と明記）
2. インプット（引数でデータ・トークンを受け取る）
3. メイン機能（計算・データ加工・API通信）
4. アウトプット（`return` で返す）

**禁止事項（modules内）:**
- `document.getElementById` 等のDOM操作は絶対禁止
- OWNER名・REPO名・パス等の環境依存定数をハードコードしない（引数として受け取る。定数自体は`js/app.js`側で管理する）

### scripts/*.py の規約

- 1スクリプト1責務（例: 株価取得／銘柄マスタ生成／鮮度チェック／品質チェック／既存データの修復）。
- `argparse`で実行時引数を受け取る。出力先パス等の環境依存値もデフォルト値込みで引数化し、ハードコードしない。
- ファイル冒頭のdocstringに、スクリプトの概要・入力・出力・将来の拡張について記載する（既存スクリプトのスタイルに合わせる）。
- アプリのフロントエンドから状態を表示する用途がある場合は`--report`引数でJSON出力できるようにする（例: `freshness_report.json`、`validation_report.json`）。

### notebooks/*.ipynb の規約

- **使いどころ**：GitHub Actionsから実行できない（サイト側がクラウドIPをブロックする等）機能や、`past/`の旧Jupyter実装を新データ構成に合わせて作り直す機能。それ以外（GitHub Actionsで動く定型処理）は`scripts/*.py`に置く。
- 1機能1notebook。命名は`past/`の旧ファイル名を踏襲する（例：`past/C01_...`を作り直す場合は`notebooks/C01_...`）。
- 出力データの保存先は必ずデータリポジトリ（`../../../data/stock_data/stock/`、ローカルパス`stock_data/stock/`）。[データファイルの分離方針](#データファイルの分離方針作り直せるデータと積み上げるデータを混ぜない)に従い、`master.csv`とは別ファイルに保存する。
- 実行後の`stock_data`側の変更（コミット・push）はユーザーが手動で行う（本アプリはユーザー自身がgit同期を管理する運用のため、notebook側からの自動push処理は実装しない）。
- 中断・再実行に対応する（対話実行中にKernelを止める可能性があるため）：既に取得済み（`status=ok`等）の行はスキップし、一定件数ごとに逐次保存する。

### .github/workflows/*.yml の規約

- `workflow_dispatch`で手動起動し、実行時パラメータは`inputs`で受け取る（コード側からは`dispatchWorkflow`でPOSTする）。
- 同じファイル（群）へ書き込む系のワークフローは、対象ファイルごとのconcurrencyグループ（例: `stock/prices/`書き込み系＝`stock-prices-write`、`stock/irbank.csv`書き込み系＝`stock-irbank-write`、業績・配当（EDINET）＝`stock-edinet-write`）を共有し、同時書き込みによるgit rebase競合を防ぐ（`cancel-in-progress: false`で先行実行を止めずキュー待ちさせる）。新しく書き込み先ファイルを増やす場合は、既存グループに混ぜず新しいグループ名を割り当てる（無関係な書き込み同士が互いを待つ無駄を避けるため）。
- （2026-12-11から該当なし。株価は1ファイルで全銘柄そろうため1回のコミットで済む）大量データを扱うワークフローは一定件数（既存実装は200件。2026-11-02に20件から変更：1日約209回のコミットで履歴が膨らんだため。失敗しても--mode updateが翌晩に取り直す）のサブバッチ単位で都度コミット・pushし、途中で失敗しても成功分は失われないようにする。
- コードリポジトリ（`palmelo2nd/app`）・共通データリポジトリ（`palmelo2nd/stock_data`）の両方をcheckoutし、変更は共通データリポジトリ側にのみコミット・pushする。

---

## 2. データ操作・通信ルール（最優先）

### リポジトリ構成

| 種別 | リポジトリ | ブランチ | ローカルパス |
|---|---|---|---|
| コードリポジトリ | `palmelo2nd/app` | `main` | `app/stock` |
| データリポジトリ（個人データ） | `palmelo2nd/app_data` | `main` | `app_data/stock` |
| 共通データリポジトリ | `palmelo2nd/stock_data` | `main` | `stock_data/stock` |

- **共通／個人の分離（2026-11-02）**：全用途で同じデータ（`prices/`・`latest_prices.csv`・`bulk_update_status.json`・`master.csv`・`delisted.csv`・`delisting_schedule.csv`・`delisting_candidates.csv`・`extra_targets.csv`・`financials*.csv`・`dividends.csv`・`div_calendar.csv`・`yutai.csv`・`yutai_manual.csv`・`yutai_news.csv`・`edinet/`・`edinet_status.json`・`split_history.csv`・`listing_dates.csv`（上場日、2026-12-18）・`irbank*.csv`・`scores.csv`・品質チェックのレポート類・`input/listed_companies`）は`stock_data`（コード上は`MARKET_REPO`）、個人データ（`holdings.csv`・`realized_gains.csv`・`dividend_history.csv`・`yutai_history.csv`・`labels.csv`・`label_reviews.csv`・`score_*.csv`・`asset_info.csv`・`users/`・`input/trades`）は`app_data`（`DATA_REPO`）。ワークフロー・notebook・scriptsの出力先は`stock_data`。旧`stock/past/`はローカルの`Desktop/office/app/data/stock_archive/`へ移した（git管理外）
- **株価の保持期間**：`stock/prices`は「過去10年＋今年」を保持し、毎年1/1に最古の1年を`stock_archive`へ移す（初回2027/1/1に2013〜2016年）。手順：stock_dataをpull → `python scripts/trim_old_years.py --dry-run`で確認 → 実行 → stock_dataでcommit・push。保管先は`stock_archive/prices/<年>.csv`（code,date,close）。ディフェンシブ判定の期間入力は最大10年。業績（`financials.csv`）・配当実績（`dividends.csv`）も同じ「過去10年＋今年」で、同じ台本が同じ日に`stock_archive/irbank_old/financials_old.csv`・`dividends_old.csv`へ移す（`--only financials`で業績・配当だけ）。EDINETの組み立ても、それより前の年は書かない（2026-12-18、ご本人「過去10年分を追う」、brain #-608。この日に2016年以前を移した。2027年1月の回は業績・配当は0行の見込み）

- **このコードの置き場は公開リポジトリ（2026-12-11、brain #-72）**：証券会社のCSVや、保有・損益の出力が残ったノートブックを置かない（動作確認用の実ファイルは`data/stock_archive/`へ）。`code/.gitignore`で`stock/`の下のCSVを除外している。旧`past/`は`data/stock_archive/code_past_notebooks/`へ移し、履歴からも消した

### トークン（常時表示バー）

- コードリポジトリ（`app`）・データリポジトリ（`app_data`）・共通データリポジトリ（`stock_data`）のすべてに対して、**Actions・Contentsをread/writeできる単一のPAT**を使う。ワークフロー起動（`dispatchWorkflow`＝Actions権限）、ファイル読み書き（`fetchFile`／`commitFile`等＝Contents権限）のすべてに共通で使う。
- PW欄右の「保存」ボタンを押した時点でLocalStorageに保存（キー：`stock_token`）。入力するたびに自動保存する方式ではない（2026-08-17変更：ローカルに一度保存すれば十分なため、不要な書き込みをなくした）。旧・ID/PW2欄時代の値（`stock_id_token`／`stock_pw_token`）、さらに旧い単一PAT欄時代の値（`stock_pat_token`）が残っている場合は引き継ぐ。
- **経緯（2026-08-11）**：以前はリポジトリごとにID（`app`用）／PW（`app_data`用）の2欄に分け、最小権限の原則を意図していた。しかし[保有銘柄の保存機能](./README.md#31-保有銘柄)（`commitFile`でブラウザから直接データリポジトリへ書き込む初めての機能）を追加した際、PW側PATのContents書き込み権限が不足していることが判明し（`fetchFile`等の読み取りは動いていたため気づかれていなかった）、調査の過程で両リポジトリ・両権限をまとめた単一トークン運用に切り替える方針になった。最小権限の原則より運用の単純さを優先した判断であり、意図的な設計変更である（元に戻す場合は`getTokenValue`を`getCodeTokenValue`/`getDataTokenValue`に再分割し、呼び出し箇所ごとに正しいリポジトリの権限を持つトークンを渡すよう戻すこと）。

### オフライン対応方針（2026-12-17改め、brain #-598）

- 一度読んだファイルは全部（約8MB）Cache Storageの`stock-data`に残し、圏外・8秒で返らないときは端末の版を出す。圏外では書き込まない → `docs/offline.md`（`[ST-OFFLINE]`）
- それまでの方針（軽量データだけLocalStorageに残し、重量データは除外する。未実装のまま）は、LocalStorageの5MBに入らないため、この形に替えた

### データパース・整合性

- CSV／JSONのパースはキー名（プロパティ名・列名）ベースで行う。行番号・インデックス依存のアクセスは禁止。

- データファイルの分離方針（「作り直せるデータ」と「積み上げるデータ」を混ぜない） → `docs/data_files.md`（`[ST-DATA]`）

- 配当履歴（`stock/dividend_history.csv`）は売買履歴と全く同じ構造を踏襲する（2026-10-08追加） → `docs/dividend.md`（`[ST-DIV]`）

- 上場廃止は、東証の上場廃止一覧で廃止日を過ぎたものだけ月1回自動で`stock/delisted.csv`へ登録し、それ以外は候補を出して人が登録する。新しく上場した会社はEDINETの会社一覧から足す（2026-12-14） → `docs/targets.md`（`[ST-TARGET]`）

- 株価とEDINETは、手元のPCの定期処理（StockLocal）で取る。GitHubからはSoftHompoに断られるため（2026-12-16） → `docs/local.md`（`[ST-LOCAL]`）

- 株価はSoftHompoの日別ファイルから平日の朝に1日1回取る。分割は当日に推定して直し、翌月の分割データで確かめる。yfinanceは使わない（Yahooの規約。2026-12-11） → `docs/prices.md`（`[ST-PRICE]`）

- 業績8項目（`financials*.csv`）と配当実績（`dividends.csv`）は、EDINETの有価証券報告書から毎日取り、株式分割を今の株数の基準にそろえて書く。配当・EPSはその年の報告書の値だけを使う。EDINETで入らなかった古い年はIRBANK由来のまま（2026-12-14、brain #-492） → `docs/edinet.md`（`[ST-EDINET]`）

- 配当予想は、保有・ラベルと配当のある内国株式の全部（2026-12-17、#-581で3,206社）を対象に、会社のIRページの決算短信から決算の時期に取る。自動取得を禁じている会社は手入力（2026-12-16、brain #-580）。一覧がJavaScriptの会社は手元のPCのブラウザ（Playwright）で開いて読み、読めなければ手入力（2026-12-17、brain #-588） → `docs/forecast.md`（`[ST-FORECAST]`）

- 株主優待の一覧は、優待情報サイト（かぶらいふ）の権利確定月別の一覧から手元のPCで月1回取る。手で直した分（`yutai_manual.csv`）を優先する（2026-12-17、brain #-602） → `docs/yutai.md`（`[ST-YUTAI]`）

- IRBANK企業ID取得（旧`notebooks/C01`）は規約により実行しない。ノートブックは非公開の`data/stock_archive/code_notebooks_irbank/`へ移した → `docs/irbank.md`（`[ST-IRBANK]`）

---

## 3. 実装の心得

- SIM・DEF・業績スコア → `docs/scores.md`（`[ST-SCORE]`）

- グローバル状態（現在のフィルタ状態、ポーリングの世代カウンタ等）は`js/app.js`側で保持する。
- **ワークフロー起動・進捗ポーリングの定石**：起動直前に「それまでの最新」のrun／commitをベースラインとして記録しておき、以降はそのid／shaから変化したかどうかで「新しい実行・新しいコミット」を判定する。作成時刻での比較は行わない（ブラウザ側の時計とGitHubサーバー側の時計がズレていても正しく動くようにするため）。既存実装（`trackBulkUpdateProgress`・`waitForWorkflowRun`等）を参考にする。
- DOM内のテキストをデータソースとして直接扱うことは禁止。CSV／JSON等のデータ構造を常に正とする。
- 外部ライブラリ（`marked.js`等）は`index.html`でCDN経由ロードし、JS側では`window.marked`等グローバルオブジェクト経由で使う。modules内での個別インポートは禁止。
- チャート描画は外部グラフライブラリを使わず自前実装する。横棒グラフ・ヒストグラムはdiv要素（CSSで幅・高さを制御）、五角形レーダーチャート・折れ線グラフのように形状上SVGが自然なものは`<svg>`を自前実装する（[スコアページのレーダー/時系列グラフ](./README.md#43-スコア履歴)で導入。座標計算は`js/modules/chartGeometry.js`のようなDOM操作を持たない純粋関数のモジュールに分離し、`<svg>`要素の組み立て自体は`js/app.js`側で行う）。
- 仕様の不明点は勝手に進めず、必ずユーザーに確認する。
- **キャッシュバスティング（2026-09-09導入）**：`index.html`の`css/style.css`／`js/app.js`参照、`js/app.js`の全import文、`js/modules/brokerCsv.js`が内部importする`csv.js`には、ブラウザキャッシュ対策として`?v=N`をクエリ文字列で付けている（Why：更新後もブラウザがESモジュール・CSSを古いまま使い続け、動作確認が困難になっていたため）。**How to apply:** `js/app.js`・`js/modules/*.js`・`css/style.css`のいずれかを変更してコミットする際は、上記すべての`?v=N`を同じ新しい値（現在の値+1）に一括で書き換えること（`grep -rn "?v=" index.html js/app.js js/modules/brokerCsv.js`で現在の値を確認できる）。import文のModuleSpecifierは仕様上「文字列リテラルのみ」（変数・テンプレートリテラル不可）のため、`CACHE_VERSION`のような変数化はできず、各行に直接書く。あわせて[5. Info]タブに「キャッシュを回避して再読み込み」ボタンを設置しており、`?v=N`更新を忘れた場合やそれでも反映されない場合の手動の逃げ道として使える。

---

## 4. ドキュメント保守方針

- まとまった機能を実装・変更したら、都度[`README.md`](./README.md)の該当章に反映する。
- **Why:** READMEはページ単位で章立てされた「何ができるか」を示す利用者・開発者向け資料であり、実装と乖離すると資料としての価値が下がる。
- **How to apply:** 新機能追加・既存機能の仕様変更・タブ構成の変更など、ひとまとまり完了したタイミングで該当章を更新する。些細な内部リファクタや未完成の途中変更では都度更新しなくてよい。章構成そのものが大きく変わった場合は、README同士の使い回しやコード未確認での推測記述はせず、実装（`index.html`／`js/app.js`／`js/modules/*.js`／`scripts/*.py`）を実際に確認してから書く。
