# 開発方針：reading（book・dream・rules・log）

> **2026-11-17：旧book・旧dreamアプリを統合してreadingにした**（brain #1695、仕様は`office/lab/works/261116_テキスト情報のアプリ可視化.md`の「運用の案 第3版」）。
> - 1フォルダ1アプリ。画面は`index.html`1つで、`?m=book`／`dream`／`rules`／`log`で機能を切り替える（無ければ表紙＝4機能のメニュー）。Service Workerが画面を1件（SCOPE）として持つため、HTMLを機能ごとに分けない
> - 機能ごとのJS：`js/modes/book.js`（旧book）・`js/modes/dream.js`・`rules.js`・`log.js`（3つとも`js/modes/shelf.js`の棚→目次付きページの読み取り専用ビューアにデータの置き場所を渡すだけ。旧dream）。入口は`js/app.js`
> - データ：bookの本は暗号化版`book_data`（2026-11-19〜。それまでは`app_data/reading/01_book`＝旧`book/`＋旧dreamのd07→旧`b18_雑学と学びの記録`＋旧`b19_学びの途中経過`。2026-12-02からl08・l09）／`02_dream`（旧dreamのd01〜d05、一覧は`dreams.md`）／`03_rules`・`04_log`（一覧は`shelf.md`の`shelfData`）
> - **5分おきの写し**（2026-12-12〜、brain #-468。それまでは毎朝1回）：PCのタスク「ReadingCopy」（登録は`myself/.claude/skills/morning-weather/auto/register_reading_copy.ps1`）が`reading_copy.py --auto`を5分おき（BrainSyncの1分前）に動かし、`03_rules`・`04_log`の全部と、l09（book_dataの`l09_学びの途中経過.enc`。book_dataで別にpull・commit・push）、`02_dream/d03`の月ごとの記録（IDがcで始まるページ）を作り直す。app_dataは変わったファイルだけをローカルでcommitし、pushはBrainSyncに任せる。BrainSyncの実行中・gitの操作の途中・mainでない・GitHubより遅れていてその遅れが`reading/`か`docs/`に触るときは、その回を見送る。記録は`%LOCALAPPDATA%/reading_copy/copy.log`、止まったら定期処理の見張り（`office/tools/task_watch.py`）が知らせる。**これらは手で直さない**（次の回に上書きされる）。l09の既読・マーカーは引き継ぐ。`--commit`（自分でpull・push）・`--only`は手で試す用
> - 端末のキー：トークン・暗号化の鍵・本棚の進捗・未送信は旧bookのLocalStorageのキー（`book_`）をそのまま使う（作り直さずに引き継ぐため）。Cache Storageは`reading-shell`（アプリ本体）・`reading-offline`（端末に保存した本）。旧`book-offline`の保存は引き継がないので、圏外で読む本は保存し直す
> - 「キャッシュ更新」は`reading-shell`とreadingのService Workerだけを消す。`reading-offline`は消さない

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[RD-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`（普段は読まない。不具合の調べ物のときだけ読む）。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[RD-CRYPT]` | bookの暗号化版（book_data） | `docs/crypt.md` | `js/modules/crypto.js`・`js/modes/book.js` |
| `[RD-BOOK]` | bookのデータ（本の一覧・ページ・既読・マーカー） | `docs/book_data.md` | `js/modes/book.js`・`js/modules/dataModel.js`・`js/modules/github.js`・`js/modules/storage.js` |
| `[RD-SHELF]` | 本棚（カード一覧・進捗表示） | `docs/bookshelf.md` | `js/modes/book.js` |
| `[RD-LEDGER]` | 本棚の下の本の台帳の表（済み・順番待ち。logのl04の写しを読む） | `docs/bookshelf.md` | `js/modes/book.js` |
| `[RD-FIG]` | 図版（ページ画像） | `docs/figures.md` | `js/modes/book.js` |
| `[RD-NEWS]` | 新聞ビュー（日経新聞・アーカイブ・テーマ記事） | `docs/newspaper.md` | `js/modes/book.js` |
| `[RD-OFFLINE]` | 端末に保存した本・圏外（SW） | `docs/offline.md` | `js/modules/offline.js`・`js/modules/shell.js`・`sw.js` |
| `[RD-TABS]` | コンテンツ領域の上部タブ（サマリー／本文／TIPS／要点／QA） | `docs/content_tabs.md` | `js/modes/book.js` |
| `[RD-MODES]` | dream・rules・log（棚の読み取り専用ビューア・まとめて端末に保存） | `docs/shelf_modes.md` | `js/modes/shelf.js`・`js/modes/dream.js`・`js/modes/rules.js`・`js/modes/log.js`・`js/modules/shelfStorage.js`・`js/modules/shelfOffline.js` |
| `[RD-REPORT]` | （2026-12-22から使わない。報告書は報告書アプリ`report`へ移り、写しl05を作らなくなった。コードは残置で、l05が無ければ出ない。brain #-618）報告書の確認の状態（logの「報告書」で未確認・保留・承認・却下を押して変える）と、章＝ジャンル・目次の上の絞り込み（状態・ジャンル） | `docs/report_status.md` | `js/modules/reportStatus.js`・`js/modes/shelf.js` |
| `[RD-ZOOM]` | 図の全画面・拡大（Mermaid） | このファイルの1. ファイル構成 | `js/modules/diagramZoom.js` |

---

- bookの暗号化版（book_data） → `docs/crypt.md`（`[RD-CRYPT]`）

**Why:** myselfワークスペースの`book-reading`スキルで文字起こしした専門書の本文を、トークンを使わずに何度でも読み返せるようにするためのビューア。brainの「読書メモ」機能（本→章メモ→QAカード）とは別に、ページ単位の完全な逐語転記＋ページ画像との照合を主目的として独立させた（2026-09-27、ユーザー判断）。
**How to apply:** 新機能追加・変更時は必ずこのルールを参照すること。brain/cookと共通する設計思想（[ルートCLAUDE.md](../CLAUDE.md)参照）は重複説明を省略している。

---

## 1. ファイル構成

| ファイル | 役割 |
|---|---|
| `index.html` | エントリポイント。DOM構造のみ（機能の切り替え・常時表示バー・サイドバー・本文） |
| `css/style.css` | UIデザイン。常時表示バーはbrainと同一スタイル・文言（Excel出力／入力ボタンのみ非搭載）。末尾に機能の切り替えと表紙のメニュー |
| `js/app.js` | 入口。`?m=`で機能のJSを読み込んで`start()`を呼ぶ。無ければ表紙 |
| `js/modes/book.js` | book（旧bookのapp.js） |
| `js/modes/shelf.js` | dream・rules・logが共通で使う読み取り専用ビューア（旧dreamのapp.js） |
| `js/modes/dream.js`・`rules.js`・`log.js` | `shelf.js`へデータの置き場所（フォルダ・一覧ファイル）を渡す |
| `js/modules/shelfStorage.js` | dream・rules・logの写し（`reading_cache_`。置き場は`cacheStore.js`、トークンはbookと共通の`book_pat_token`） |
| `js/modules/github.js` | GitHub API通信（`fetchFile`／`saveFile`。既読チェックの保存に`saveFile`を使う） |
| `js/modules/storage.js` | bookの写し（`book_`接頭辞。本文・図版の写しは`cacheStore.js`、トークン・鍵・進捗はLocalStorage） |
| `js/modules/cacheStore.js` | 本文・一覧・図版の写しの置き場（IndexedDB「reading」。起動時に全部をメモリへ読む。前の版のLocalStorageの写しを移し、旧dreamの`dream_cache_`を消す。2026-12-06、brain #-351：LocalStorageは全アプリで約5MBを分け合い、readingの写しで埋まって日記が投稿できなくなったため） |
| `js/modules/offline.js` | 端末に保存した本（Cache Storage`reading-offline`）と、その目録（LocalStorage`reading_offline_index`）。3.9節 |
| `js/modules/shelfOffline.js` | dream・rules・logの「まとめて端末に保存」（保存・差し替え・削除）と、3機能のデータの置き場所`SHELF_CONFIGS`、mermaidの読み込み`loadMermaid`。6節 |
| `js/modules/shell.js` | Service Workerの登録と、残してもらうファイルの一覧（4機能のJSとそのimportを全部たどる）。`js/app.js`が全機能で呼ぶ。3.9節 |
| `sw.js` | Service Worker（中身は共通部品`../common/sw_core.js`、2026-11-30、brain #-183）。アプリ本体（画面・JS・CSS・CDN）をCache Storage`reading-shell`に残し、圏外でもアプリを開けるようにする。3.9節 |
| `js/modules/dataModel.js` | books.md／本ごとのファイルのFront Matter（JSON）パース、章・ページの並べ替え |
| `js/modules/reportStatus.js` | logの「報告書」の確認の状態（元の報告書と写しへの書き込み・未送信）。`docs/report_status.md` |
| `js/modules/diagramZoom.js` | Mermaid図を幅に合わせて縮め、押すと全画面で拡大・移動できるようにする（book・shelfの`renderMermaidBlocks`から。2026-11-22、brain #-19） |

- 2. データ → `docs/book_data.md`（`[RD-BOOK]`）

## 3. 常時表示バー（brainとの相違点）

- brainと同じ位置づけの「読込」「保存」「トークン入力」「同期ステータス」「キャッシュ更新」「バージョン表示」を踏襲
- 「保存」ボタンは、トークンのLocalStorage保存に加えて、既読チェックなど未保存の変更があれば選択中の本のファイル（`reading/01_book/<書籍ID>.md`）へGitHub APIで書き戻す（brainの「保存」相当。ただし本文自体は編集不可、既読フラグのみが書き込み対象）
- 保存競合（409）は、GitHubの今の版を取り直し、この端末で変えた既読・マーカーだけを重ねて送り直す（2026-11-07から。以前はアラートのみ）。詳細は3.9節の「未送信と同期」
- Excel出力／入力ボタンは搭載しない

- 3.5 本棚（複数の本のカード一覧、入口画面） → `docs/bookshelf.md`（`[RD-SHELF]`）

- 3.6 図版（グラフ等、表以外でMarkdownに落としにくいページ画像） → `docs/figures.md`（`[RD-FIG]`）

- 3.7 本棚の進捗表示（ネットワーク通信なし・キャッシュのみ） → `docs/bookshelf.md`（`[RD-SHELF]`）

- 3.8 新聞ビュー（「本」ではなく日々の新聞記事をアーカイブ付きで読む、2026-10-05追加・同日に記事単位アーカイブ方式へ再設計） → `docs/newspaper.md`（`[RD-NEWS]`）

- 3.9 端末に保存した本（圏外で読む、2026-11-07追加） → `docs/offline.md`（`[RD-OFFLINE]`）

- 4. コンテンツ領域（上部タブ：サマリー／本文／TIPS／要点／QA） → `docs/content_tabs.md`（`[RD-TABS]`）

---

- 6. dream・rules・log（旧dreamアプリ、2026-11-17に統合） → `docs/shelf_modes.md`（`[RD-MODES]`）
