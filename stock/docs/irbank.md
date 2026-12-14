# [ST-IRBANK] IRBANK企業ID取得・業績情報取得（ローカル専用）

stockのCLAUDE.mdから切り出した機能別の資料（2026-12-01、brain #-223）。関係するコードの冒頭コメントにも同じ記号`[ST-IRBANK]`がある。

### 規約により、ページの自動取得はしない（2026-12-11、brain #-72）

- IRBANKの利用規約（2026-11-30更新、https://corp.irbank.net/terms/ の第9条2項・第13条6号）は、スクレイピングなど自動的手段でのデータ取得を量にかかわらず禁止している（違約金の定めあり）。例外は公式のIRBANK Connect（API・MCP）
- このため、下の`C01`・`C04`・`C07`は**実行しない**。同じ方式の自動化も作らない。
- 3本のノートブックは、取得した社名などの一覧が出力に残っていたため、2026-12-13に公開リポジトリから外し、PCの中だけの`app/data/stock_archive/code_notebooks_irbank/`へ移した（brain #788。過去のcommitには残る。履歴からは消していない）。下の説明は当時の記録
- 2026-12-14から、業績・配当実績はEDINETから取る（`docs/edinet.md`、brain #-492）。IRBANK由来の値は、EDINETの値が入った年から置き換わり、入らなかった古い年だけ残る

### IRBANK企業ID取得（`notebooks/C01_IRBANK企業ID取得.ipynb`）はローカル（Jupyter）実行専用

- **Why（2026-08-11判断）:** GitHub Actionsのランナーから`irbank.net`へアクセスすると、robots.txtで`Allow: /`とされている直URL（`https://irbank.net/{code}`）ですら一律403 Forbiddenが返ることを診断ログ付きで確認した（User-Agent変更では回避できず、同じページがローカルからの通常アクセスでは問題なく取得できたことから、IRBANK側がGitHub ActionsのデータセンターIPレンジをブロックしていると判断）。プロキシ・IP偽装等でこのブロックを回避する実装は行わない方針（サイト側のアクセス制御を尊重する）。当初は`scripts/fetch_irbank_ids.py`というCLIスクリプトとして実装したが、この機能はGitHub Actionsで動かせず`scripts/*.py`の役割（GitHub Actions上で実行するスクリプト）に合致しないため、[notebooks/*.ipynb](#notebooksipynbの規約)に一本化し、CLIスクリプトは削除した。
- **How to apply:** `notebooks/C01_IRBANK企業ID取得.ipynb`をJupyterで開いてセルを順に実行すると、既定値だけでローカルの`../../../data/stock_data/stock/master.csv`を読み、`../../../data/stock_data/stock/irbank.csv`を更新する（未取得銘柄のみ対象、取得済みはスキップ）。実行後は`app_data`側の変更を自分でコミット・pushする（ユーザーがgit同期を自分で行う運用と一致）。アプリ側（`index.html`の「現在の状態」パネル）は`stock/irbank.csv`を読むだけなので、ローカル実行後にpushすれば自動的に反映される。
- **同じ制約を受ける関連機能（2026-08-23追加）:** `notebooks/C04_配当情報取得.ipynb`（`past/(chk済)_C04_1_業績情報取得.ipynb`を移植したもの。IRBANKから年別1株配当を取得し`stock/dividends.csv`を更新する）も同じ理由でローカル実行専用。入力は`01_IDmap.csv`ではなく`stock/irbank.csv`（このC01の出力）を使う点が旧実装との違い。保存形式も旧実装の「銘柄コード×年の横持ち表」から、他の移行済みデータと同じ「1行=1レコード」の縦持ち形式（`code, year, amount, is_forecast, updated_at`）に変更した。
- **業績情報取得（2026-10-31追加）:** `notebooks/C07_業績情報取得.ipynb`も同じ理由でローカル実行専用。高配当ラベル判定用に、IRBANK決算ページから業績指標（売上高・EPS・営業利益率・ROE・自己資本比率・営業CF・現金等・配当性向）の年別推移を取得し`stock/financials.csv`（縦持ち：`code, metric, year, value, is_forecast, updated_at`。金額は円単位、%系は%の数値）を更新する。移植元は`past/`ではなく、さらに前の世代の`C:\Users\fuji1\Desktop\#Python\250811_株式投資自動化\Python\01_Code\02_データ取得.ipynb`（主要8項目の定義は同フォルダ`plan01_基本設計.ipynb`、スコア化は`03_スコア化R1.ipynb`）のため、番号は`past/`の続き（C07）とした。**1株配当は取得しない**（`stock/dividends.csv`と二重管理になり、8766の株式分割補正のような手動修正が片方にしか反映されなくなるため。減配判定は`dividends.csv`を使う）。旧実装は金額の「兆」単位に未対応だった不具合があったため、抽出はC04と同じ`dl.gdl`を直接読む方式に作り直している。
