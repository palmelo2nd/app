# [ST-FORECAST] 配当予想を会社の決算短信から取る

stockのCLAUDE.mdから切り出した機能別の資料（2026-12-16、brain #-580）。関係するコードの冒頭コメントにも同じ記号`[ST-FORECAST]`がある。経緯：`office/works/261211_株価データの取得元.md`の「配当予想の対象と動かし方」

### 保有と気になる銘柄だけ、会社のIRページの決算短信から取る

- **Why:** 配当予想は有価証券報告書に無い。全銘柄を取れるTDnetは規約で自動取得できない（JPXの規約・robots.txt）。ご本人の決定で、保有と気になる銘柄（2026-12-16時点で153社）だけ、会社のIRページから取る
- **対象:** `app_data/stock/holdings.csv`の銘柄と、`labels.csv`で高配当か優待が1の銘柄のうち、内国株式（`master.csv`の`asset_type`）。実行のたびに決めるので、ラベルを付け外しすれば次の回から変わる。ETF・REITは対象外（分配金の見込みは手入力の決定どおり）
  - 2026-12-16 ご本人「合計400社まで」：業績スコアの高い順に、配当のある内国株式から247社を足した（仮。別の案は配当利回りの高い順）。この分は登録の表の`target`が`extra`の行で持つ（ラベルとは別）。外すときは行を消すか`target`を空にする。上場廃止（`delisted.csv`）は対象から外す
- **会社ごとの登録:** `stock_data/stock/div_forecast_sources.csv`（非公開。列：`code,name,target,mode,list_url,link_regex,pdf_host,robots,terms,terms_url,checked_on,note`）
  - `mode`が`auto`の会社だけ取りに行く。`manual`は手入力（自動取得を禁じている・PDFが外部の配信サービスでrobots.txtが禁止・一覧のページがJavaScriptで読み込み、など。理由は`note`）
  - 登録のとき、一覧のページとPDFのドメインのrobots.txtと、サイトの利用条件（クローラ・自動収集の禁止の有無）を確かめ、`robots`・`terms`・`checked_on`に残す。外部の配信サービス（eir-parts.net・xj-storage.jp・release.tdnet.info）はrobots.txtで全面禁止なので`manual`
  - 対象に入ったのに登録が無い会社は「未登録」として、保有銘柄ならTOPの「要対応」に出る。登録を足すときは、この表に1行足す
- **取り方（`scripts/fetch_div_forecast.py`）:** 手元のPCの定期処理（`tools/stock_local.py`、[ST-LOCAL]）が、株価のあと・EDINETの前に1日1回動かす
  - 決算の時期だけ：前の決算短信の日から80日たつまでは見に行かない。80〜130日は3日おき、それ以外とまだ取れていない会社は7日おき
  - 1社につき1回に、一覧のページ1回。新しい決算短信のリンクがあるときだけPDFを1回。通信の間隔は5秒以上。取りに行く前に毎回robots.txtを読み、禁止なら取りに行かない
  - 一覧のページで`link_regex`（空なら「決算短信」）に合う最初のPDFのリンクを最新とする（英文・説明資料・訂正などは除く）
  - PDFの1〜2ページ目の「配当の状況」の「（予想）」の行から年間の額を抜き出す（PyMuPDF、AIは使わない）。PDFは保存しない
  - 読み取りの工夫（2026-12-16の試しで見つけた書き方）：太字を重ね書きしたPDF（「年1月期年1月期…」と繰り返して読める）は繰り返しを1つにする／令和（「令和8年」「9年8月期」）を西暦に直す／「2026年度」は3月決算として翌年を年にする／「(予想)」が数字の行の後に回る会社／合計の位置は表の「円 銭」の列の数と、同じ年の実績の行の列の数から決める（配当性向が次の文字とくっついて小数2けたに見えるため）／gzipで送る会社
  - 今の株数の基準へ：決算短信の日より後の株式分割の比率で割る（`split_history.csv`＋`price_splits.csv`）
- **読めないとき（`status=manual_needed`）:** 年間が「－」（期中の分割）・予想が未定・注記に決算短信の日より後の株式分割・PDFの証券コードが違う・一覧にリンクが無い。値は書かず、保有銘柄ならTOPの「要対応」に「配当予想の手入力をお願いします」と出る。データタブ「配当情報」の「1株配当の手動登録」で予想を登録すれば（90日以内の更新）消える
- **書き出し:** `stock_data/stock/div_forecasts.csv`（会社ごとの結果。列：`code,name,status,fiscal_year,amount,raw_amount,split_ratio,source_date,title,pdf_url,message,checked_at,updated_at`）と、`dividends.csv`の予想の行（`is_forecast=True`、年は決算期末の年）。実績のある年は予想で戻さない。EDINETの実績が入れば同じ年が実績に置き換わる
- **アプリ:** データタブ「配当情報」に会社ごとの状態の表。「銘柄別の1株配当」では「会社予想（決算短信 yyyy/mm/dd）」と出る。予想が取れている銘柄は、最後に一覧を確かめた日を取得日とみなし、TOPの「1株配当が90日以上前」から消える
- **まだしていないこと:** 決算の日以外の「配当予想の修正」のお知らせ（RSS）は見ていない。次の決算短信で直る
- **手で動かす:** `python scripts/fetch_div_forecast.py --data-dir <stock_data/stock> --app-data-dir <app_data/stock> [--codes 9433,2914] [--force] [--dry-run]`（`--force`は決算の時期の止めを外す。robots.txtと間隔は外さない）
