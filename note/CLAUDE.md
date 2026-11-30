# 開発方針：ナレッジ（note）

**Why:** brainから外したナレッジ（brain_tempに仮置きしていた72件）の移行先として作った、Obsidian風の自作ナレッジアプリ（2026-11-06作成、brain #1388）。ほぼiPhoneで、手順・コマンド・社内ルール・連絡先などを調べて見るのが主な使い方。Claude（秘書など）が.mdファイルを直接読み書きすることも想定する。
**How to apply:** 新機能の追加・変更のときに読む。計画と経緯は`app_data/docs/note/261106_ナレッジアプリ最小版.md`（段階①〜③のタスク・決まったこと）。共通ルールは[ルートCLAUDE.md](../CLAUDE.md)、見た目は[DESIGN.md](../DESIGN.md)。

---

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[NT-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`（普段は読まない。不具合の調べ物のときだけ読む）。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[NT-SYNC]` | 読み込み・保存・圏外（オフラインファースト、写真、マージ） | `docs/sync.md` | `js/app.js`・`js/modules/github.js`・`js/modules/storage.js`・`js/modules/merge.js`・`js/modules/photo.js`・`js/modules/shell.js`・`sw.js` |
| `[NT-VIEW]` | 表示（Markdown・検索・リンク・タグ・グラフ） | `docs/view.md` | `js/modules/markdown.js`・`js/modules/noteModel.js`・`js/modules/graph.js`・`js/graphView.js` |

---

## 1. ファイル構成

| ファイル | 役割 |
|---|---|
| `index.html` | エントリポイント。DOM構造のみ（上のバー・左の一覧・右のノート） |
| `css/style.css` | DESIGN.mdの`:root`変数で作る。760px以下は一覧とノートを画面で切り替える |
| `js/app.js` | 画面制御（読込・保存・衝突の解消・一覧・表示・編集） |
| `js/modules/github.js` | フォルダ一覧（SHA付き）・ファイル取得・保存 |
| `js/modules/storage.js` | LocalStorage（`note_`接頭辞。一覧・本文・未送信・下書き） |
| `js/modules/noteModel.js` | Front Matterの読み書き、ファイル名の生成、検索 |
| `js/modules/markdown.js` | Markdown→HTMLの自作変換（外部ライブラリなし） |
| `js/modules/merge.js` | 他の端末と同時に直したときの3方向マージ（行単位） |
| `js/modules/graph.js` | グラフのノード・線の組み立てと色分け（画面は触らない） |
| `js/modules/photo.js` | 画像をブラウザ内で縮めてJPEGにする（diaryと同じ） |
| `js/modules/shell.js` | Service Workerの登録と`navigator.storage.persist()`（brainの複製） |
| `sw.js` | Service Worker。中身は共通部品`../common/sw_core.js`（キャッシュ名`note-shell`） |
| `js/graphView.js` | グラフ画面（操作部品・force-graphでの描画） |
| `js/vendor/force-graph.min.js` | グラフ描画のライブラリ（force-graph 1.52.0、MIT、`force-graph.LICENSE.txt`）。CDNに頼らず同梱し、`index.html`で`?v=1.52.0`を付けて読む |

## 2. データ

- 保存先：`app_data/note/`（`app_data_repo`に従う。diaryと同じ）。**ノート1枚＝1つの.md**、ファイル名は`<ID>_<作成時の題名>.md`
- 先頭にJSONのFront Matter（book・diaryと同じ形、1行）：`{"id","title","category","tags","created","updated"}`。日時は`yyyy/mm/dd HH:MM`
  - **題名は`title`が正。ファイル名は作成後に変えない**（Why：GitHub上の改名は削除＋作成の2操作で、途中で失敗すると二重・欠けが出るため）
  - IDは`n`＋yymmddHHMMSS（新規）、移行分は`n`＋brain_tempのID（4桁ゼロ埋め）
  - ファイル名で置き換える文字は`\ / : * ? " < > |`と改行・タブだけ（`_`へ）。題名部分は30文字まで
  - Front Matterが無い・壊れている.mdも本文だけのノートとして読む（Claudeが手で置いたファイルなど）
- **How to apply:** Claudeが直接ノートを足すときも、上の形（1行のJSON Front Matter＋本文、ファイル名`<ID>_<題名>.md`）で書くこと。

- 3. 読み込み・保存（オフラインファースト） → `docs/sync.md`（`[NT-SYNC]`）

- 4. 表示 → `docs/view.md`（`[NT-VIEW]`）

## 5. 動作確認

- Playwrightで、GitHub APIをモック（メモリ上のリポジトリ。PUTはSHAが合わなければ409）して確認する。確認項目：読込・検索・分類・表示（コード・表・入れ子・リンク）・編集→保存・新規作成・衝突→別ノート保存・圏外での保存→再読込→オンラインで送信・下書き・iPhone幅（390px）での画面切り替えと横スクロールなし
- キャッシュバスティング：`index.html`と全import文の`?v=N`を同じ値で上げる（現在v7）
