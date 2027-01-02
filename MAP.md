# アプリをまたぐ全体地図（MAP）

2026-12-01作成（brain #-223。方針は設計部のwork `office/lab/works/261201_アプリコードと解説の見直し.md`）。2つ以上のアプリやデータの形に関わる改修のときに読む。1つのアプリの中のことは、各アプリのCLAUDE.mdの「機能の索引」を見る。

**直す決まり**：アプリをまたぐ改修・データの形を変える改修・共通部品や複製した部品を直す改修では、終わりにこのファイルも直す。

## 1. アプリとデータの置き場

コードはすべてこのリポジトリ（`palmelo2nd/app`、public、GitHub Pagesで配信）。データは用途ごとの別リポジトリ（すべてprivate）で、各アプリはGitHub APIで読み書きする。

| アプリ | 中身 | データ | 記号 |
|---|---|---|---|
| report | 報告書の受信トレイ（各部署の報告・返信のスレッド。2026-12-22） | `app_data/docs/report/`（1件1ファイル。返信は末尾の「## やりとり」）、`app_data/report/keep.md`（お気に入り・メモ。2026-12-26） | RP |
| brain | タスク管理 | `app_data/brain/data.md` | BR |
| note | ナレッジ | `app_data/note/`（1ノート1ファイル） | NT |
| reading | 読む・目指す・決まり・記録 | book＝`book_data`（暗号化）、dream・rules・log＝`app_data/reading/02〜04` | RD |
| memory | 記憶カード | `app_data/memory/data.md` | ME |
| kanzi | 漢字学習（ストア申請準備中） | 進捗＝`app_data`、漢字マスタ＝コード側`kanzi/data/` | KZ |
| stock | 投資管理 | 共通＝`stock_data/stock/`、個人＝`app_data_repo`の`stock/`（`users/`） | ST |
| cook | 料理データベース | `app_data_repo`に従う | CK |
| skillmap・opnote | 両親との取り組み（save向け） | `save_data/skillmap/`・`save_data/opnote/` | SM・ON |
| world・japan | 地図（worldは読み取り専用。japanは段階Bから行ったことのある場所を書く） | コード側`data/`（`tools/build_data.py`で作る）。japanの記録は`app_data/japan/visits.json`（app_data固定、2026-12-08、brain #-417） | WD・JP |
| hobby | 趣味ハブ（読み取り専用） | `app_data/hobby/`（情報部が書く） | HB |
| bodymap | 人体マップ（今のメニューが効く筋肉を人体図の色で見る。筋肉・臓器の名前と基礎知識、がんの説明も。読み取り専用） | `app_data/bodymap/menu.json`（app_data固定。メニューを変えた部署がd03と一緒に直す）。図はコード側 | BM |
| math | 数学の独学サイト（試作。解説と学年別の出題・答え合わせ。検索に出さない。入口はindex_my。2026-12-23） | コード側`data/`（`tools/check.py`が`src/`から検算して書き出す）。記録は残さない | MT |
| office | オフィスの作業風景・作業のポータル・各アプリの入口 | `app_data/office/status.json`・`portal.json`（PCの定期処理が書く）、`office/依頼.json`（アプリが書き、秘書が拾う）、`index/apps.json`（読むだけ） | OF |
| kakeibo | 家計簿（明細の入力・カレンダー・月別/年別/科目別・CSV出力） | `family_data/kakeibo/`（年ごとのCSV＋`categories.json`）。入口はindex_fam | KB |
| yotei | 予定表（家族の予定と、予定ごとのメモのスレッド） | `family_data/yotei/`（開始日の年ごとのJSON＋`tags.json`）。入口はindex_fam | YT |
| family | 家族用の入口（左のサイドメニューで予定表・家計簿・買い物リスト・目標を切り替える枠。2026-12-28） | なし（中のアプリのデータはそれぞれ） | FA |
| kaimono | 買い物リスト（家族で1つのリスト。横棒・並び替え・店などの区切り。2026-12-28、brain #-672） | `family_data/kaimono/list.json`。入口はfamilyの左のメニュー | KM |
| mokuhyo | 目標（人ごとの年・月の目標と、◯△✖の振り返り・次の期間への引き継ぎ・一覧。2027-01-02、brain #-715） | `family_data/mokuhyo/`（年ごとのJSON＋`people.json`）。入口はfamilyの左のメニュー | MH |
| shogi | 将棋検討（研究ノート・KIF・評価値） | `app_data/shogi/`（1ノート1ファイル、暗号化。パスフレーズはreadingの本と同じ） | SG |
| soudan | 相談（ルームと人ごとにClaudeへ聞くチャット。答えるのは家のPC） | `app_data/soudan/`（app_data固定。アプリとPCの両方が書く） | SD |
| master・index_common | 全体マップ（master）と用途別の入口（index_my・index_fam・index_save の中身）。CLAUDE.mdなし（READMEを見る） | 各データリポジトリの`index/apps.json`（一覧の並べ替えで順番だけ書く。形は`{"apps": [...]}`のまま。2027-01-03、brain #-716、`[IX-SORT]`）、masterは全体マップの知らせ（読むだけ） | MA・IX |
| diary・typing・flickflock | CLAUDE.mdなし（READMEを見る）。diaryはsave向け（index_saveのメニュー。myからは2026-12-16に外した、brain #-547） | `app_data_repo`に従う | — |
| kanzi-capacitor・typing-capacitor | kanzi・typingのネイティブアプリ化のラッパー | — | — |

- 入口：`index_my`（my＝`app_data`）／`index_fam`（`family_data`）／`index_save`（`save_data`）。中身は`index_common/`（`js/app.js`の`APPS`がアプリの一覧。メニューは各データリポジトリの`index/apps.json`）。管理者用の`master`は3つの入口とトークンをまとめる
- 全体マップ（2026-12-14、brain #-505）：`master`は「全体マップ」（絵＝オフィス・家・ふるさとの地図と知らせ、テキスト＝今までのMaster）。地図の部品は`index_common/js/modules/map.js`、各入口の絵／テキストの切り替えは`index_common/js/modules/area.js`。index_myの絵（オフィスエリア）とテキストのオフィスの節は`office/js/app.js`をそのまま読み込む（`window.OFFICE_EMBED`。2026-12-16、brain #-546でofficeはindex_myへ一本化し、`office/index.html`はindex_myへ移るだけ）。master・index_my・index_fam・index_saveは開くたびテキストで始める（切り替えは覚えない）。officeのCSS・JSの`?v=N`を上げたら`area.js`の値も合わせる。全体マップの知らせは、masterが3つのトークンでそれぞれの用途のデータだけ読む。家・ふるさとのエリア（2026-12-14、brain #-506）：index_fam・index_saveにも「絵／テキスト」。絵は`index_common/js/modules/scene.js`、知らせは`index_common/js/modules/notices.js`（masterと共通。各入口は自分の用途のトークンだけで読む）
- トークン：入口で保存すると、同じドメインのlocalStorageを通して各アプリのキーへ書き込む。`app_data_repo`（読むデータリポジトリ）も入口が渡す。stock・cook・diary・typing・note・skillmap・opnoteは`app_data_repo`に従い（shogi・japanはapp_data固定、kakeibo・yotei・kaimono・mokuhyoはfamily_data固定）、ほかはapp_data固定。kakeibo・yotei・kaimono・mokuhyoのトークンは自分のキー（`kakeibo_pat_token`・`yotei_pat_token`・`kaimono_pat_token`・`mokuhyo_pat_token`）か`index_pat_token_family_data`を読み、`APP_TOKEN_KEYS`には入れない（index_myで上書きされないため）。officeも、読み込めたトークンを同じキー（＋hobby・flickflock）へ書き、`app_data_repo`をapp_dataにする（officeから開いたアプリで入れ直さないため。2026-12-05。キーの一覧は`index_common/js/modules/storage.js`の`APP_TOKEN_KEYS`と`office/js/modules/storage.js`の`HANDOFF_KEYS`の2か所にあるので、アプリが増えたら両方に足す）

## 2. データの流れ（アプリの外から書くもの）

- brain：AI（各部署）が`data.md`を直接書いてcommitし、PCの定期処理BrainSync（`brain/tools/brain_sync.py`、5分おき）がpull・push・タスク単位の3者マージを行う。**`brain/js/modules/dataModel.js`・`merge.js`の規則を変えたら`brain_sync.py`も合わせる**（`[BR-PCSYNC]`）
- reading：bookの本文は編集部などが`~/.claude/scripts/book/book_data.py`で暗号化版へ書く。rules・log（報告書を除く。報告書は2026-12-22から報告書アプリが元のファイルを直接読む）・b19は5分おきの`reading_copy.py --auto`（タスクReadingCopy。app_dataはローカルcommitだけでpushはBrainSync）が写しを作る（手で直さない）
- office：PCの定期処理OfficeStatusPush（`office/tools/office_status.py`、常駐）が案件の台帳から`status.json`を、天気・チャレンジ・やりたいこと（`schedule.py --yaritai`）・判断待ち（台帳とworkファイル）・お金の実績（readingのd02の判定の表、`stock/score_history.csv`の最新の行）・本棚（`research/調査`の確認済みでないもの）から`portal.json`をGitHub APIで書く（2026-12-02、brain #-254・#-265）。秘書への依頼はofficeアプリが`office/依頼.json`に書き、秘書が拾って済みにする（#-265）。同じ常駐がPCの定期処理6つの停止も見張り、今日の通知に出す（対象の表は`office/tools/task_watch.py`。定期処理を新しく作ったら1行足す。2026-12-11、brain #-461、`[OF-TASKWATCH]`）
- shogi：`app_data/shogi/wars.json`（将棋ウォーズの昇段の記録）は`myself/life.md`の「将棋の記録」の写しで、ReadingCopy（`reading_copy.py`）が5分おきに作る（`[SG-WARS]`、2026-12-24）
- shogi：編集部が本のKIFを`~/.claude/scripts/book/shogi_note_add.mjs`で暗号化したノートとして足す（`[SG-CRYPT]`）。詰将棋・手筋の本は問題集として`shogi_problem_add.mjs`で`app_data/shogi/problems/`へ足す（`[SG-PROB]`、2026-12-24）
- opnote：編集部が`opnote/tools/opnote_add.py`で本文を書く
- kakeibo：アプリがレシートの画像を`family_data/kakeibo/receipts/inbox/`に置き、PCの定期処理KakeiboReceipt（`kakeibo/tools/receipt_worker.py`、1分ごと）が`claude -p`で読んで`receipts/results/<id>.json`をgitでpushする。アプリが確認のあとに両方消す（2026-12-07、brain #219、`[KB-RECEIPT]`。2026-12-09、#-423で1枚の写真に複数のレシート＝結果は`レシート`の配列）。科目の一覧は`categories.json`から読む
- soudan：アプリが質問を`talks/<id>.json`に書き、PCの常駐処理SoudanWorker（`soudan/tools/soudan_worker.py`、20秒ごと）が`claude -p`で答えてGitHub APIで書き戻す。人を選んだ相談は、アプリが書いた`people/<id>.md`を読んで合わせる（2026-12-10、brain #-443・#-445、`[SD-WORKER]`・`[SD-PEOPLE]`）
- hobby：情報部が`app_data/hobby/<趣味>.json`を書く
- report：報告書は各部署が書く（共通のhandoffスキル「ご本人への報告書」）。ご本人は報告書アプリで状態（未確認・保留・承認）を押し、返信を「## やりとり」へ書く。部署は返信に答えて札（対応待ち→対応中→完了）を書き換える。対応待ちの返信はofficeの今日の通知に出る（`notice_report_replies`。2026-12-22、brain #-618）。調べ物のジャンルは「調べ物／<分類>」の2段で、情報部が書き、報告書アプリが3段目のフォルダにする。お気に入り・メモはアプリが`app_data/report/keep.md`に書く（2026-12-26、brain #-653）
- bodymap：筋トレ・ストレッチのメニュー（readingのd03）を変えた部署が、`app_data/bodymap/menu.json`も一緒に直す（2026-12-10、brain #-446。d03は文章なので自動では読まない）
- stock：手元のPCの定期処理StockLocal（`stock/tools/stock_local.py`、`[ST-LOCAL]`。2026-12-16にGitHub Actionsから移した）が、株価（SoftHompo）・業績と配当（EDINET、キーは`office/research/.env`）・配当予想・銘柄の一覧・株主優待の一覧（かぶらいふ、月1回）と新設・変更・廃止の知らせ（毎日、`[ST-YUTAI]`）を取り`stock_data`へ書く。品質チェックなどはGitHub Actionsのまま

## 3. 共通の仕組み

- **オフラインファースト**：GitHub API＋LocalStorageの二重化（LocalStorageは全アプリで約5MBを分け合うので、大きい写しや未送信はIndexedDBへ。readingの写しと日記の未送信は2026-12-06に移した、brain #-351。報告書の写しは2026-12-23、brain #-629。IndexedDBの小さな置き場`idb.js`はdiaryとreportが複製で持つ）。各アプリの`js/modules/github.js`・`storage.js`が持つ（アプリごとに中身が違う。複製ではなく別物として扱う）
- **キャッシュバスティング**：`?v=N`。アプリごとに関係するファイルの値をそろえて+1。`tools/check_version.py`がpre-pushで確かめる（警告だけ）
- **圏外対策（Service Worker）**：`common/sw_core.js`（共通部品）を、各アプリの`sw.js`（数行）が`importScripts`で読む。使っているのはbrain・note・memory・diary・reading・master・index_my・shogi・kakeibo・soudan・yotei・kaimono・mokuhyo・stock・report（shogiの`sw.js`は見出しCOOP/COEPの補いも持つ。`shogi/docs/engine.md`）。`sw_core.js`を直したら全部の`sw.js`の`?v=N`を上げる。圏外で開けるアプリは`index_common/js/app.js`の`APPS`に`offline: true`を付ける
- **キャッシュ名**：Cache Storage・localStorageのキーは`<アプリ名>-`／`<アプリ名>_`で始め、「キャッシュ更新」は自分の分だけ消す（`app/CLAUDE.md`の2節）
- **見た目**：`DESIGN.md`

## 4. 共通部品と複製している部品

置き場の決まり（2026-12-01）：基本はアプリごとに複製して持つ。3つ以上のアプリで同じものを使う部品だけを`common/`に置く。

| 部品 | 置き場 | 使うアプリ | 直すとき |
|---|---|---|---|
| 未送信の積み方（端末に当てて積む→読み直してidで当てる→保存、409・422はやり直す） | 各アプリの`js/app.js`の同期の節（複製） | kakeibo（`[KB-SYNC]`、年ごとのCSVに1件ずつ）・yotei（`[YT-SYNC]`、年ごとのJSONに予定・書き込みを1件ずつ。`js/modules/model.js`の`applyOp`）・kaimono（`[KM-SYNC]`、list.jsonに1行ずつ。`js/modules/model.js`の`applyOp`）・mokuhyo（`[MH-SYNC]`、年ごとのJSONとpeople.jsonに1件ずつ。`js/modules/model.js`の`applyGoalOp`・`applyPeopleOp`）・japan（`[JP-SYNC]`、visits.jsonにまとめて。ぶつかりは両方残す`js/modules/visits.js`） | 片方を直したら、もう片方に要るか確かめる |
| Service Workerの中身 | `common/sw_core.js`（共通） | brain・note・memory・diary・reading・master・index_my・shogi・kakeibo・soudan・yotei・kaimono・mokuhyo・stock・report | 全部の`sw.js`の`?v=N`を上げる |
| SWの登録と残すファイルの一覧 | 各アプリの`js/modules/shell.js`（複製） | brain・note・memory・diary・kakeibo・soudan・yotei・kaimono・mokuhyo・stock・report（ほぼ同じ。stockは端末に残すのをgithub.jsが持つので`requestPersistentStorage`を外した版）、reading（4機能をたどる別版）、shogi（見出しのための1回の読み直しと、エンジンを先に残す引数を足した版） | 4つを合わせて直す。**共通化の候補**（3つ以上で使う。readingとnoteの違いを引数にすれば`common/`へ移せる。次に直すときに移す） |
| 図の全画面・拡大 | `reading/js/modules/diagramZoom.js`・`brain/js/views/diagramZoom.js`（複製） | reading・brain | 両方を合わせて直す |
| 暗号化（book_dataの形式） | `reading/js/modules/crypto.js`・`shogi/js/modules/crypto.js`（複製。PythonはBook側`~/.claude/scripts/book/book_crypto.py`） | reading・shogi | 形式を変えるときは両方とPython側を合わせる。shogiの`keycheck.json`はbook_dataの写し |
| 3者マージ | 各アプリの`js/modules/merge.js` | brain・note・memory（それぞれ別の作り） | brainはBrainSyncのPython版も合わせる |
| Excel入出力・マスタ整合性 | `excel.js`・`master.js` | brain・cook（cookはbrainから派生） | 片方を直したら、もう片方に要るか確かめる |
