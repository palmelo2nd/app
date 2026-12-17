# [ST-DIVCAL] 配当カレンダー（2026-12-17、brain #-596）

方針・要件・合格の条件：`office/works/261217_配当カレンダー.md`（設計部、#-578）。

## 何をするか
データタブの配当履歴の「受取金額の推移・配当カレンダー」の「カレンダー」で、過去12か月（今月を含む）の受取実績と、今月から先12か月の入金予定を月ごとに並べる。銘柄選びで、入金の少ない月を見るため。

## データ
- `stock_data/stock/div_calendar.csv`（共有・作り直せるデータ）：`scripts/build_div_calendar.py`が`edinet/values.csv`から作る。列は`code, fy_end_month, interim_ratio, fy_end, dividend, interim, doc_id, submitted`。銘柄ごとに最新の決算期（fy_endが最新、同じ期なら提出日が新しい訂正）の`rel=0`の行を使う。`interim_ratio`＝中間配当÷年間配当（中間配当が空なら0、年間配当が0か空なら空）。中身が変わったときだけ書き換える（更新日時の列は持たない）
- 定期処理：StockLocal（`tools/stock_local.py`の`step_calendar`）が毎回EDINETのあとに動かし、変わったときだけcommit・push（`[ST-LOCAL]`）。手で動かすなら`python -I tools/stock_local.py --calendar-only`
- アプリが読むもの：`holdings.csv`・`dividend_history.csv`（個人）、`dividends.csv`・`div_calendar.csv`・`master.csv`（共有）

## 計算（`js/modules/dividendCalendar.js`の`buildDividendCalendar`）
- 実績：`dividend_history.csv`の`amount`（税引後）を、選んだ所有者で絞って月ごとに足す
- 予定の金額：保有の行ごとに 株数×年間1株配当。年間1株配当はTOPの「今の資産」と同じ（`buildDividendPickMap`、予想優先、年度は昨年〜来年）。特定口座は20.315%を引き、NISAは引かない
- 入金月：①その銘柄の過去24か月の実績の月（所有者を問わない）。2か月で中間配当の割合（0より大きく1未満）があれば、決算月＋9か月に近いほうを中間として割合で分け、それ以外は過去の受取額の比で分ける ②実績が無ければ決算月＋3か月（期末）・＋9か月（中間。割合が0より大きいとき）③どちらも無ければ「予定なし」
- 年間1株配当の無い銘柄（ETFなど）：実績のある所有者の過去12か月の受取額÷その所有者の今の株数で1株あたりの手取りを見積もる（税は実績のまま）。無ければ「予定なし」
- 外すもの：`master.csv`の`asset_type`が投資信託の銘柄と、`master.csv`に無い銘柄
- 「少」の印：予定の12か月の平均の半分に満たない月
- 実績の記録が1件も無い所有者（今はY）は、「実績は未記録」と添える

## 確かめたこと
- 2026-12-17に実データで合格の条件を確かめた。結果（金額・銘柄）は個人のデータなので、この公開の置き場には書かず、`office/works/261217_配当カレンダー.md`の「システム部の実装の結果」に置いた
