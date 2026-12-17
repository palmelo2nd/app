# [ST-TARGET] 更新の対象（上場廃止・master外の継続更新）

stockのCLAUDE.mdから切り出した機能別の資料（2026-12-01、brain #-223）。関係するコードの冒頭コメントにも同じ記号`[ST-TARGET]`がある。

### 銘柄の一覧を月1回見直す（東証の上場廃止一覧・EDINETの会社一覧。2026-12-14、brain #788）

- **Why:** 上場廃止を登録せず、株価の止まった銘柄が「日付問題」に残り続けていた（12/11時点で41件）。新しく上場した会社も、`master.csv`（東証の`data_j.xls`を手で取り込む）を作り直すまで対象にならなかった。取得元はご本人が決めた（`office/works/261211_株価データの取得元.md`の決定事項。東証の一覧は12/14にご本人の提案で加えた）
- **How to apply:** `scripts/update_listings.py`を、手元のPCの定期処理（`tools/stock_local.py`、StockLocal）が毎月3日かその後の最初の回（9時以降、株価のあと）に動かす（2026-12-17、brain #-594。それまでは`.github/workflows/update-listings.yml`が毎月3日にGitHubで動かしていたが、jpx.co.jpにGitHubから断られるおそれがあるため移した。ymlは手で動かす入口として残し、予約は外した）。通信は東証の一覧とEDINETの会社一覧の2回で、間は5秒。失敗した日は1回だけで次の日に取り直し、2回続けて失敗したら`%LOCALAPPDATA%/stock_local/通知.md`へ（`docs/local.md`）。手で動かすときは`python -I tools/stock_local.py --listings-only --force`
  1. 東証の「上場廃止銘柄一覧」（jpx.co.jp。今年1月〜廃止予定まで）のコード・廃止日・理由だけを`stock/delisting_schedule.csv`へ。廃止日を過ぎた銘柄は`stock/delisted.csv`へ自動で登録する（noteに理由と廃止日）。JPXのサイトの利用条件は二次利用を制限しているため、取る項目を絞り、非公開の`stock_data`の中だけで使う（ご本人了承）
  2. EDINETの会社一覧（キー不要）で、`master.csv`に無い上場会社のうち、SoftHompoの株価に載っている（`bulk_update_status.json`の`untracked_codes`。`fetch_softhompo.py`が毎朝書く）ものを`master.csv`へ足す（`source=edinet`、名前は「株式会社」を外したもの、業種はEDINETのものを今の33業種に当てる）。今ある行の名前・業種は変えない（業種が違う137社も今のまま）
  3. どちらの一覧でも確かめられない上場中の内国株式（4桁のコードだけ。優先株など5桁はEDINETに載らない）を`stock/delisting_candidates.csv`へ（毎回作り直す）。確定は人が行う：データタブ「株価」の「現在の状態」の「上場廃止の候補」から「登録欄へ入れる」→ 上場廃止でないものを消して「登録」
- TOPの「要対応」：保有銘柄が東証の一覧に載ったら「上場廃止の予定があります」、候補があれば「上場廃止の候補」を出す
- 東証の一覧が年明けに作り直される場合、前の年の12月4日以降の廃止は自動では登録されず、候補（EDINETから消えたもの）に回る【1月の一覧の中身は未確認】
- 取れない・形が違うときは、ファイルを変えずに失敗で終わる（StockLocalの通知に出る）。試すときは`--dry-run`、手元のファイルで試すときは`--jpx-file`・`--edinet-file`

### 上場廃止銘柄は自動判定せず、人が確認して手動登録する（`stock/delisted.csv`）

- **2026-12-14改め:** 東証の上場廃止一覧で廃止日を過ぎたものは自動で登録する（上の節）。公式の一覧なので、下の誤検知の心配は当たらない。それ以外は今までどおり人が登録する。

- **Why（2026-08-17判断）:** yfinanceでの株価取得失敗だけを根拠に上場廃止と自動判定すると、一時的な取得エラーを誤って上場廃止と判定するリスクがある（旧`past/`実装で問題視されていた点）。この誤検知リスクを避けるため、自動判定は行わず、鮮度チェックの「更新最終日」で取得が止まっている銘柄をユーザー自身が確認し、`stock/delisted.csv`（`code, note, updated_at`）へ手動登録する方式にした。登録は「作り直せるデータ」ではなく「積み上げるデータ」なので、[データファイルの分離方針](#データファイルの分離方針作り直せるデータと積み上げるデータを混ぜない)に従い`master.csv`とは別ファイルにしている。
- **How to apply:** `scripts/fetch_prices.py`（`--master`モード）・`scripts/check_freshness.py`・`scripts/validate_prices.py`はいずれも`--exclude-file`引数でこのファイルを受け取り、対象コードの絞り込み（`fetch_prices.py`）・スキャン対象ファイルの除外（`check_freshness.py`／`validate_prices.py`）に使う。ファイルが存在しない（1件も登録されていない）場合は空集合として扱い、エラーにはしない。ブラウザ側（`js/app.js`の`delisted-register-btn`）は`commitFile`で直接この一覧を書き換える（labels.csv等と異なり、仮登録の中間状態を持たない単純な追加・削除）。将来的に`master.csv`の再生成でコードが消えたことを根拠にした自動判定を追加する場合も、この手動登録と共存させる方針（[README.md 添付6](../README.md#添付6-保留事項今後の検討課題)参照）。

### master.csvに無いが継続更新したい対象は`stock/extra_targets.csv`で管理する（N225・未反映の新規上場銘柄）

- **2026-12-11変更（brain #-458）:** 取得元をSoftHompoに替え、指数（N225）は対象から外した。`yf_ticker`列は使わない（列は残してある）。読むのは`scripts/fetch_softhompo.py`の`load_target_codes`。以下はyfinanceの頃の記録。

- **Why（2026-08-17判断）:** bulk更新（`fetch_prices.py --master`）の対象は`master.csv`（JPX公式データから機械的に再生成される「作り直せるデータ」）だけを見て決まるため、①N225のような指数（そもそも銘柄ではなくmaster.csvには載らない）や、②新規上場銘柄でまだ`master.csv`に反映されていないもの（`build_stock_master.py`の実行頻度に依存する）は、`master.csv`を更新しない限り自動更新の対象に含められない。これらは「継続的に差分更新したい」という点で共通しており、`stock/delisted.csv`（更新を止めたい対象の除外リスト）とは正反対の「母集団に追加したい対象の登録リスト」として、別ファイルで管理する方針にした。
- **How to apply:** `stock/extra_targets.csv`（列：`code, yf_ticker, note, updated_at`）。`scripts/fetch_prices.py`の`load_extra_targets`が読み込み、(a) `code_to_ticker`が使うティッカー上書き辞書（`yf_ticker`列。空欄なら`INDEX_TICKERS`の既定値→通常銘柄`{code}.T`の順で解決）と、(b) `--master`モード・`offset=0`のサブバッチにのみ合流させる追加コードリスト、の2つの用途に使う（`offset>0`では合流させないため重複取得を防止。`master.csv`側に後から反映されて重複しても、合流時に`dict.fromkeys`で除去するため実害は無い）。N225の`^N225`変換自体は`INDEX_TICKERS`にハードコードされたまま残しており、`extra_targets.csv`が空でもN225は動く（後方互換・ブートストラップ対策）。ブラウザ側（`js/app.js`の`extra-target-register-btn`）は`delisted-register-btn`と全く同じ操作感（`commitFile`で即コミット、仮登録の中間状態なし）で、`yf_ticker`列は空欄のまま登録する（東証の通常銘柄は上書き不要なため。特殊ティッカーが必要な場合はGitHub側でファイルを直接編集する想定）。
