# [RD-CRYPT] bookの暗号化版（book_data）

readingのCLAUDE.mdから切り出した機能別の資料（2026-12-01、brain #-223）。関係するコードの冒頭コメントにも同じ記号`[RD-CRYPT]`がある。

> **2026-11-19：bookの本は暗号化版（`palmelo2nd/book_data`、ローカル`app/book_data/`）へ切り替えた**（brain #1520、v2〜。v3で従来版への切り替えを外した）。誤って公開しても本文（市販の本・新聞を含む）が読めないようにするため。同日、app_dataの`reading/01_book/`・旧`book/`は履歴ごと消した（git filter-repo＋強制push。消す前の控えは`C:/Users/fuji1/backup/261119_app_data_履歴削除前.bundle`、gitの対象外）
> - アプリは暗号化版だけを読む（`js/modes/book.js`の`ENCRYPTED`は常にtrue。falseの分岐は従来版の名残）。初回はパスフレーズを入れて「読込」（鍵は端末に覚える）。平文の正本はローカルの原文`office/book/原文/`（下記）
> - 構成：`books.enc`（本の一覧）・`<書籍ID>.enc`（章・本文）・`<書籍ID>.state.enc`（既読・ハイライト・アーカイブ。アプリが書く）・`<書籍ID>/images/<名前>.enc`（図版・表紙）・`_covers/`（共通表紙、平文）・`keycheck.json`
> - 書き込み：本文・章・図版・本の一覧は`~/.claude/scripts/book/book_data.py`に`.enc`のパスを渡す（復号→書き換え→暗号化。鍵は`C:/Users/fuji1/.book_data.env`）。どの本も暗号化の前に原文（平文、gitの対象外）`office/book/原文/<書籍ID>.md`・`<書籍ID>/images/`へ本文を書き、ローカルに平文の正本を残す（2026-11-19、本人の希望。`book_crypto.py`の`save_book`・`write_image`）。市販の本は原文`office/book/原文/`に書いて`book_encrypt.py`で反映。中身を見るのは`book_list.py <.enc>`（`--page <順序>`で全文）。書く前に`book_data`をpull、書いたらbook_dataでcommit・push
> - 書き込む側（2026-11-19に切り替え）：book-reading・nikkei-digest（office/book）、info-collect（office/research）、skill-inventory（office/assistant。2026-12-17にmyselfから移した）、night-trivia（`learning_add.py`）・5分おきの`reading_copy.py`（l09）・`inventory_prep.py`（l04を読む）（myself）
> - 以下の節の`app_data/reading/01_book/<…>.md`は、暗号化版の同じ名前の`.enc`と読み替える（データの形は同じ。既読などだけ`.state.enc`に分かれる）
> - 暗号化版の構成・形式は`~/.claude/scripts/book/book_crypto.py`の冒頭、移行・照合は同`book_migrate.py`。アプリ側は`js/modules/crypto.js`（Python側と同じ形式）
> - 暗号化版では本文（`<書籍ID>.enc`）を書き戻さず、既読・ハイライト・アーカイブだけを`<書籍ID>.state.enc`へ保存する。本棚の進捗は本を開いた・保存した時点の値を`book_progress_<書籍ID>`に平文で覚えて出す
> - 本文の印〔推測〕〔要確認〕〔メモ〕は表示時にバッジ化（`decorateTextMarks`）。サマリータブに〔要確認〕の一覧（ページ移動つき）
