# [ST-EDINET] 業績・配当実績の取得（EDINET）

stockのCLAUDE.mdから切り出した機能別の資料（2026-12-14、brain #-492）。関係するコードの冒頭コメントにも同じ記号`[ST-EDINET]`がある。

### 業績8項目と配当実績は、EDINETの有価証券報告書から毎日取る

- **Why:** それまでのIRBANKは、利用規約で自動取得が禁止されていた（`docs/irbank.md`）。取得元はご本人がEDINET（金融庁のAPI、無料）に決めた。経緯と、情報部が10社で試した結果：`office/works/261211_株価データの取得元.md`の「システム部への要件（配当実績・業績・配当予想、EDINET）」、`research/調査/2026-12-11_株価データの取得元.md`の「EDINETを10社で試した結果」
- **取得（`fetch-edinet.yml` → `scripts/fetch_edinet.py`、部品は`scripts/edinet.py`）:** 毎日JST 6:23に1回（時刻を変えるときはワークフローのcron行も直す）
  1. 前回の続きの日から昨日までの書類一覧（`documents.json?type=2`）を取り、上場中の内国株式（`master.csv`−`delisted.csv`）の有価証券報告書（`docTypeCode` 120）と訂正（130）を`edinet/docs.csv`の取得待ちに足す（取り下げ・CSVの無い書類は除く）。取れなかった日は次の回に取り直す
  2. 初回は10年前まで、1回に400日ずつさかのぼって一覧を取る（`edinet_status.json`の`list_backfill_from`。`backfill_done`で終わり）
  3. 取得待ちを新しい順に、1.1秒以上の間隔でCSV（type=5）を取り、報告書のままの値を`edinet/values.csv`へ（1冊×5年の行。訂正は元の報告書の後に取る）。1回300分まで。続きは次の回
  4. 組み立て：`values.csv`と分割の記録から作り直し、`financials.csv`・`dividends.csv`の該当の年だけを書き換え、`financials_recent.csv`を作り直す
- **キー:** リポジトリ（`palmelo2nd/app`）のsecret`EDINET_API_KEY`。ご本人が登録する（GitHubの`app`リポジトリ → Settings → Secrets and variables → Actions → New repository secret、名前`EDINET_API_KEY`、値はEDINETのAPIキー。チャットに貼らない）。未登録の間、ワークフローは警告を出して何もせずに終わる。ローカルで動かすときは`--env-file office/research/.env`（キーは画面・記録に出さない）
- **EDINETの規約:** アプリの業績・配当の画面に「出典：EDINET（金融庁）のデータを加工して作成」を出す（データタブの「1株配当」「業績」、ラベルの点検の「年別の推移」）

### 値の場所（「主要な経営指標等の推移」、5年分）

- コンテキストIDの頭`CurrentYear`〜`Prior4Year`で年を決め、決算期末の年をアプリの年にする（`jpdei_cor:CurrentFiscalYearEndDateDEI`）
- 連結の表（コンテキストIDに`_NonConsolidatedMember`が付かない）の`jpcrp_cor:<名前>SummaryOfBusinessResults`。会計基準で名前が違うので、`edinet.py`の`CAND`の順に探す。連結の表が無い会社は同じ名前を`_NonConsolidatedMember`で読む
  - 売上が標準の欄に無い会社（トヨタ）は、会社独自の欄（`…KeyFinancialData`など。項目名が空のことがあるので、名前のRevenue・NetSalesでも探す）。それも無ければ知らせる
  - ROE・自己資本比率は小数なので×100。IFRSの`EquityToAssetRatioIFRS`は1株当たり持分なので使わない。ROEは報告書の値をそのまま使う（今までの値と1〜7％ずれる会社がある。仮1）
- 営業利益率：損益計算書の`jpigp_cor:OperatingProfitLossIFRS`・`jppfs_cor:OperatingIncome`（コンテキストIDが`CurrentYearDuration`・`Prior1YearDuration`ちょうど。セグメント付きは除く）÷売上。営業利益の無い会社（銀行・米国基準の一部。オリックスなど）は空欄にする（仮2。IRBANK由来の値も消す）
- 配当実績：提出会社の表の`DividendPaidPerShare…`（年間）と`InterimDividendPaidPerShare…`（中間）
- 連結の配当性向：採った配当÷採ったEPS×100。EPSが0以下の年は出さない
- 同じ年は、決算期末が新しい報告書の値を採る（同じ期末なら後に出た訂正）。会社が過去の年を直していることがあるため

### 株式分割（全部の値を今の株数の基準にそろえて保存する）

- 分割の記録：2021年11月以前は`split_history.csv`（SoftHompoの「株式分割・併合データ」の年別ファイル2011〜2021年から`scripts/build_split_history.py`で1回作った。zipは`data/stock_archive/softhompo/split/`）、2021年12月以降は株価の取得が書く`price_splits.csv`（`confirmed`・`estimated`）
- **配当とEPSは、その年の報告書（当期の欄。訂正を含む）の値だけを使う**。前の年の欄は、会社によって当時の額のまま・前期だけ直す（三井住友FGの配当は2024年3月期を翌年の報告書で直し、その前は当時のまま）・全部直すが混ざり、基準が決められないため。そのため10年分の配当・EPSには、各年の報告書が要る（全部の報告書を取る）
- 配当：当時に払った額。期末の基準日の7日前より後の権利落ちの分割で割る。期の途中（中間の基準日〜期末）で分割した年は、中間配当が当時の額の会社（トヨタ2022年3月期：120÷5＋28＝52円）と、分割後にそろえた額で書く会社（三井住友FG2025年3月期：60＋62＝122円）がある。単体の配当性向×単体EPSに近いほうを採る
- EPS：会計の決まりで、報告書の提出日までの分割を反映した額。提出日の4日前より後の権利落ちの分割で割る（訂正は元の報告書の提出日）。期末〜提出日に分割がある年は、倍率 k＝配当÷（単体の配当性向×単体EPS）で確かめ、kが1なら当時のまま（期末より後の分割で割る）、分割の比率なら提出日の基準。どちらでもなければ知らせて、前の値のまま
- 提出日より後の分割（花王2026年6月・三井住友FG2026年9月）は、分割の記録で割る

### 取れない・読めないとき

- 一覧が取れない日・通信の失敗：その回はそこで止め、`last_error`に書いてワークフローを失敗で終える（取った分はコミットする。GitHubからメールが届く）。次の回に取り直す
- 書類が読めない（404・CSVが無い・欄が無い）・欄が足りない・分割の基準が決められない：その会社・年は前の値のまま、`edinet_status.json`の`notices`に出す（毎回作り直す）。アプリではデータタブ「1株配当」の「現在の状態」、保有銘柄ならTOPの「要対応」に出る
- EDINETで入らなかった年（IRBANK由来の古い年）はそのまま残す。10年分がそろったら、残った古い年をご本人に相談する（決定 2026-12-12）

### 試し方

- 10社の確かめ（2026-12-14）：情報部の試しの10社（4452・2914・1928・3382・7203・9432・9433・8316・8591・4661）で、売上・EPS・自己資本比率・営業CF・現金・配当は今の値と1％未満で一致（花王2025年の営業CFだけ有報1,997億円／今1,956億円、ROEは仮1のとおり）。分割のある7社の配当・EPSも今の基準で一致
- 手元で試すとき：`--data-dir`に写しを置き、`--codes`で会社を絞る。取ってある一覧・書類は`--list-cache`・`--doc-cache`で使える。組み立てだけは`--build-only`
