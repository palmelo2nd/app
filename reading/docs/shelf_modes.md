# [RD-MODES] dream・rules・log（棚の読み取り専用ビューア・まとめて端末に保存）

readingのCLAUDE.mdから切り出した機能別の資料（2026-12-01、brain #-223）。関係するコードの冒頭コメントにも同じ記号`[RD-MODES]`がある。

## 6. dream・rules・log（旧dreamアプリ、2026-11-17に統合）

- 棚（一覧）→目次付きページの読み取り専用ビューア（`js/modes/shelf.js`）。書き込みはClaude（スクリプト）だけで、ユーザーは閲覧
- dream（目指す）：`reading/02_dream/`。一覧`dreams.md`（`dreamData`）、本体`<ID>.md`（`chapterData`＋`pageData`。bookの本と同じ形式）。ページ追記は`~/.claude/scripts/book/book_data.py`の`add-page`/`add-chapter`にファイルパスを明示して行う（`add-book`はbook専用のため使わず、`dreams.md`は直接編集）。d02の自動ページは`myself/financial-plan/money_book.py`、d03の振り返り（p0003）は`myself/39challenge/challenge_review.py`、d03の月ごとの記録（c…）は`reading_copy.py`が書く
- 分類の見出し（2026-12-10、brain #-438）：一覧の項目に`分類`があれば、bookの本棚と同じ`<details class="shelf-group">`で分類ごとに区切り、たためる（今はdreamだけ。`資産形成`）。並びは`SHELF_CONFIGS`の`categories`→載っていない分類→「その他」（`分類`の無い項目）で、分類の中は一覧の順。たたんだ状態はLocalStorage`reading_shelf_collapsed_<機能>`に端末ごとに覚える。`分類`が1つも無い一覧（rules・log）は見出しを出さない。bookの側（`book.js`の`renderShelf`）は別に持つので、見た目を変えるときは両方を合わせる
- rules（決まり）：`reading/03_rules/`。一覧`shelf.md`（`shelfData`）。r01_ルールとスキル（CLAUDE.md群・スキルと付属資料・作業役）／r02_秘書ノートの案内（myself/README.md）／r03_くらしの決まり（life.mdの家事の曜日表・39チャレンジの運用ルール）。すべて5分おきの写し（`reading_copy.py --auto`、brain #-468）
- log（記録）：`reading/04_log/`。一覧`shelf.md`。（l05_報告書は2026-12-22に報告書アプリへ移した。brain #-618）旧l05_報告書（`docs/report/`。確認の状態ごとの章。readingから状態を押して変えられる：`docs/report_status.md`、`[RD-REPORT]`）／l01_作業ログ（worklog）／l02_取り組みの現在地（HUB・各スレッドの引き継ぎ・labのworks）／l03_出張と宿泊（life.md）／l04_本の台帳（office/book/台帳.md。見出しごとに1ページ、2026-12-02、brain #-262）。すべて5分おきの写し
- 載せないもの：life.mdのプロフィール・目標ビジョン（目標ビジョンはdreamのd04にある）、capture_today.md、temp、スクリプト類
- **まとめて端末に保存**（2026-11-27、v6、brain #-107。決定は設計部のwork`office/lab/works/261127_readingのdream等の端末保存.md`）：一覧の上の欄の「まとめて端末に保存」で、その機能の一覧ファイルと全項目の本体をCache Storage`reading-offline`（bookの本と同じ。キー`./__offline/app_data/<パス>`）へ入れる（`js/modules/shelfOffline.js`）。目録は`reading_offline_index`の`shelf:<機能>`（`kind: 'shelf'`、ファイルごとのsha・大きさ）
  - 読む順番：GitHub → 端末に保存した分 → LocalStorageの一時キャッシュ。保存した機能は、LocalStorageに本文を入れない（約5MBを全アプリで共有しているため）
  - 更新：電波のある所で開いたら、フォルダ一覧1回でSHAを比べ、変わったファイルだけ差し替える（`refreshShelf`。rules・logは5分おきに変わりうるため）。bookの「端末に保存した本」にも並び、「更新あり」（`isShelfStale`）・「すべて同期」・「削除」もそこから
  - 図：本文の```mermaidは文字なので本文と一緒に入る。描く部品（CDNのmermaidと、図の種類ごとに後から読む部品）は、保存のときに種類ごとに1つ見えない所で描いて`reading-shell`に残す（`warmDiagrams`）
  - 読むだけなので、bookのような未送信・同期のしくみは無い。自動では消さない（消すのは「端末から削除」か一覧の「削除」）
  - 3機能の置き場所（フォルダ・一覧ファイル）を変えたら`SHELF_CONFIGS`を直す（dream.js・rules.js・log.jsとbookの一覧が使う）
  - 動作確認：PlaywrightでContents APIを模擬し、保存→圏外で読み込み直し→開いたことのない項目・図・rulesが読める、GitHub側で1ファイル変える→開くとそのファイルだけ取り直す、bookの一覧に並び「更新あり」「すべて同期」「削除」、390px幅。最後にiPhone実機（機内モード）
  - あわせて`shelfStorage.js`の`saveCache`の容量超過を握りつぶすようにした（読込が「通信失敗」扱いになっていた。bookで直したのと同じ不具合）

### 旧dream/CLAUDE.md（2026-11-17時点の内容。dreamのパスは`dream/`→`reading/02_dream/`に読み替える）

### 1. ファイル構成

| ファイル | 役割 |
|---|---|
| `index.html` | エントリポイント。常時表示バーはbookと同一 |
| `css/style.css` | bookのCSSから必要部分を抽出。Mermaid用のステータス色（`.todo/.doing/.done`）を含む |
| `js/app.js` | 棚（一覧）→ 目次付きページビュー。Mermaid遅延ロード |
| `js/modules/github.js` | `fetchFile`のみ（読み取り専用） |
| `js/modules/storage.js` | LocalStorageキャッシュ（`dream_`接頭辞。トークンは`book_pat_token`へのフォールバックあり） |
| `js/modules/dataModel.js` | Front Matter（JSON）パース、章・ページの並べ替え |

### 2. データ（旧）
- リモート: `palmelo2nd/app_data` の `dream/` 配下（ローカル: `app_data/dream/`）
- `dream/dreams.md`：`dreamData`（一覧。ID・名前・概要・ステータス・開始日）
- `dream/<ID>.md`：`chapterData`（ID・章タイトル・開始順序）＋`pageData`（ID・順序・表示ページ・PDFページ・本文）。bookの本ファイルと同形式
- 読み取り専用（既読・ハイライト・画像は無し）。ページ追記は`.claude/skills/book-reading/scripts/book_data.py`の`add-page`/`add-chapter`にファイルパスを明示して行う（`add-book`はbook専用のため使わず、`dreams.md`は直接編集）

### 3. 教養マップのルール

- 1ページ目＝全体マップ（株式投資を中心に8分野（確率・統計、行動経済学、心理学、経営・戦略論、経済学、地政学、会計・財務、産業・技術）。分野間の関係図で、その先のブランチは持たない）。分野に着手したら、その分野を中心とした分野別マップのページを追加する（例：2p＝株式投資のマップ）
- 状態は文字色で表す：灰＝未着手（`:::todo`）／青太字＝進行中（`:::doing`）／緑太字＝完了（`:::done`）。ルート円は白地＋状態色の枠線
- 完了の基準：分野ごとに「人に語れるテーマ」を数個作れたら完了（完成のない分野なので区切りとして）
- Mermaidのmindmapは`classDef`が使えないため、ノード直下の別行に`:::クラス名`を書く（同一行は構文エラー）。色付けはCSS側

### 4. キャッシュバスティング

`?v=N`をCSS/JSに付与。バージョンバッジは`app.js`の`import.meta.url`由来のため、app.jsを上げた時のみ表示が変わる。
