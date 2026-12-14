# 開発方針：タスク管理アプリ（Webフロントエンド版）

**Why:** 再起動時にも一貫した設計・実装を維持するための厳格ルール集。
**How to apply:** 新機能追加・バグ修正・リファクタリング時は必ずこのルールを参照すること。

---

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[BR-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`（普段は読まない。不具合の調べ物のときだけ読む）。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[BR-SYNC]` | 読み書き・同期・圏外（端末内キャッシュ、3者マージ、SW） | `docs/sync.md` | `js/app.js`・`js/modules/github.js`・`js/modules/storage.js`・`js/modules/merge.js`・`js/modules/shell.js`・`sw.js` |
| `[BR-PCSYNC]` | PCの定期同期（BrainSync） | `docs/pc_sync.md` | `tools/brain_sync.py`・`tools/register_task.ps1` |
| `[BR-COLS]` | 列の定義とマスタ整合性 | このファイル | `js/modules/dataModel.js`・`js/modules/master.js` |
| `[BR-ID]` | IDの採番と行の削除 | `docs/id.md` | `js/modules/task.js`・`js/modules/calendar.js` |
| `[BR-DAYPLAN]` | 1日タスク（日別タイムライン・週ビュー） | `docs/dayplan.md` | `js/views/dayPlan.js`・`js/views/weekPlan.js`・`js/modules/calendar.js` |
| `[BR-FILTER]` | フィルタ | このファイル | `js/modules/task.js`・`js/views/filters.js` |
| `[BR-CAL]` | カレンダー | `README.md`の1.3 | `js/modules/calendar.js` |
| `[BR-GANTT]` | ガントチャート | `README.md`の1.4 | `js/views/gantt.js`・`js/modules/gantt.js` |
| `[BR-WORK]` | 勤務歴 | `README.md`の1.6 | `js/views/workCalendar.js`・`js/modules/workCalendar.js` |
| `[BR-PJ]` | プロジェクト（ツリー・管理表） | `README.md`の1.7・1.14 | `js/views/projectTree.js`・`js/views/projectAdmin.js` |
| `[BR-REPORT]` | 報告（完了日カレンダー。2026-12-13、計画書`app_data/docs/brain/261213_報告の完了日カレンダー.md`。成果の報告日（2026-12-14まで「完了にする日」）は`終了予定`、完了日（任意）は`完了日`、案件の親子はシステム列`親案件ID`。brainの`親ID`は報告の行に使わない） | `README.md`の1.8 | `js/views/report.js`・`js/modules/report.js` |
| `[BR-LIST]` | タスクの一覧（対応中ほか・タスク一覧） | `README.md`の1.11・1.15 | `js/views/taskLists.js`・`js/views/taskTable.js` |
| `[BR-RECUR]` | 繰返しタスク | `README.md`の1.12 | `js/views/recurringList.js`・`js/modules/recurring.js` |
| `[BR-MM]` | MM（マインドマップ） | `README.md`の1.17 | `js/views/mindMap.js`・`js/modules/mindMap.js`・`js/views/diagramZoom.js` |
| `[BR-EXCEL]` | Excel入出力 | `README.md` | `js/modules/excel.js` |
| `[BR-AUTHOR]` | 投稿者・最終更新者 | `README.md` | `js/modules/author.js` |
| `[BR-CONFLICT]` | 競合解決モーダル | `docs/sync.md` | `js/views/conflictModal.js` |

---

## 1. ファイル構成・命名規則

| ファイル | 役割 |
|---|---|
| `index.html` | エントリポイント。DOM構造のみ。直接JSロジックは書かない |
| `css/style.css` | UIデザイン・レイアウト定義 |
| `js/app.js` | メイン制御（管制塔）。イベント監視・DOM操作に専念 |
| `js/modules/*.js` | 機能ロジック。1機能1ファイル |
| `js/views/*.js` | 画面（ビュー）ごとのDOM操作。app.jsから部品（ctx）を受け取って動く（2026-10-30〜、app.jsの分割で順次移行中） |

### 現在の modules 構成
`github.js`（リモート通信）／`storage.js`（LocalStorageキャッシュ）／`dataModel.js`（列定義・Markdownパース／文字列化）／`task.js`（タスクロジック・フィルタ、1日タスク判定`isDayPlanRow`・通常タスク判定`isNormalTaskRow`）／`calendar.js`（カレンダー表示ロジック）／`master.js`（マスタ整合性チェック）／`recurring.js`（繰り返しタスク）／`excel.js`（Excelエクスポート・インポート）／`workCalendar.js`／`merge.js`（mainDataの3-wayマージ。ID列をキーに base/local/remote を比較し自動解決。保存フロー内 `app.js` の `mergeMainData` 呼び出しから使用）／`report.js`（報告タブ）／`author.js`（投稿者・最終更新者。2026-11-23に旧`aiReview.js`（AI確認タブ）から改めた）／`gantt.js`（ガントチャートのマーカー・週の列）／`mindMap.js`（MMタブの描くノードとMermaidの文）

### 現在の views 構成（2026-10-30〜）
`projectTree.js`（プロジェクトツリー）／`gantt.js`（ガントチャート）／`workCalendar.js`（勤務歴）／`info.js`（タスク一覧の下のREADME・生データのExpander。旧Infoタブ）／`conflictModal.js`（競合解決モーダル）／`report.js`（報告）／`dayPlan.js`（日別タイムライン・1日タスク）／`taskLists.js`（対応中／対応待ち／属性未設定の一覧）／`projectAdmin.js`（プロジェクト管理表）／`recurringList.js`（繰返しタスク）／`filters.js`（フィルタの描画）／`taskTable.js`（タスク一覧・PJ一括編集）／`weekPlan.js`（週ビュー。1日分の描画は`dayPlan.js`の`renderDayLanes`を使う）／`mindMap.js`（MM＝マインドマップ）／`diagramZoom.js`（図の全画面・拡大。readingの同名部品の複製）

### modules の関数構成（必須4段落）
1. インポート（外部モジュール・ライブラリ）
2. インプット（引数でデータ・トークンを受け取る）
3. メイン機能（計算・データ加工・API通信）
4. アウトプット（`return` で結果を返す）

**禁止:** modules内でのDOM操作（`document.getElementById` 等）、OWNERやREPO名などの定数のハードコード（必ずインプットとして受け取る）。

### views の書き方（2026-10-30導入）
- 1ビュー1ファイル。`export function createXxxView(ctx)` の形で、app.jsの状態・関数は引数の`ctx`経由でだけ使う（`currentMainData`は`getMainData()`のような取得関数で渡す。ES modulesでは他ファイルの`let`変数を書き換えられないため）。戻り値は`{ render, ... }`など、app.jsから呼ぶ関数だけ。
- ビュー内で閉じる状態（そのビューだけの選択集合など）はビューのファイル内に持つ。
- ファイル冒頭のコメントに、ctxで受け取る部品の一覧を書く（何に依存しているかを一目で分かるようにするため）。
- 計算だけの処理は引き続き`js/modules/`に置き、views から import する。

---

## 2. データ操作・通信ルール（最優先）

### データファイル
- リモートのデータ本体は GitHub リポジトリ `palmelo2nd/app_data` 内 `brain/data.md`（旧 `todo.md`）。Front Matter（`---` で囲んだJSON）に `mainData` / `masterData` を保持する。
- アプリ本体のコードは別リポジトリ（GitHub Pages 想定。リモート: `palmelo2nd/app`）で管理する。**データとコードは別リポジトリ**であり、変更時はそれぞれ個別にコミット・pushする必要がある点に注意。
- ローカルパス: コード = `app/brain`、データ = `app_data/brain`（`data.md`）。

- オフライン完全対応 → `docs/sync.md`（`[BR-SYNC]`）

- PCの定期同期（2026-11-30、brain #-187） → `docs/pc_sync.md`（`[BR-PCSYNC]`）

### [BR-COLS] データパース・整合性
- Markdownデータ属性の操作はオブジェクトのキー名ベースで行う。行番号・インデックス依存のアクセスは禁止。
- 列名（変数名）を変更する場合、以下の3箇所すべてを揃える必要がある（1箇所でも漏れると `master.js` の整合性チェックで警告が出る）:
  1. `dataModel.js` の `MAIN_DATA_COLUMNS` / `MASTER_DATA_COLUMNS`
  2. `data.md` 内の実データの **キー名**（各行のプロパティ名）
  3. `data.md` の `masterData` 内、`(M)変数名` 列の**値**として登録されている変数名一覧（キー名とは別に、値として変数名文字列が保持されている）

- IDの採番と行の削除（2026-11-11、v77） → `docs/id.md`（`[BR-ID]`）

- 1日タスクのルール（2026-11-05、ユーザー指定） → `docs/dayplan.md`（`[BR-DAYPLAN]`）

---

## 3. 実装の心得

- グローバル状態（現在のSHA、パース済みタスク配列等）は `js/app.js` または専用状態管理オブジェクトで保持する。
- DOM内テキストをデータソースとして直接扱うことは禁止。データ構造を常に正とする。
- 外部ライブラリ（marked.js、SheetJS/XLSX等）は `index.html` でCDN経由ロード、JS側では `window.marked` / `window.XLSX` 等グローバルオブジェクト経由で使用。modules内での個別インポート禁止。
- データは「マスタ系（`masterData`：カテゴリ・ステータス・優先度の選択肢と変数定義）」と「メイン系（`mainData`：日々のタスク・INBOX・報告等）」に分離して管理する（`dataModel.js` の `MAIN_DATA_COLUMNS` / `MASTER_DATA_COLUMNS` として実装済み）。
- 仕様の不明点は勝手に進めずユーザーに確認する。
- **キャッシュバスティング（2026-09-13導入、stock/kanziアプリと同じ方式）**：`index.html`の`css/style.css`／`js/app.js`参照、`js/app.js`の全import文、`js/modules/calendar.js`（`task.js`）・`excel.js`（`dataModel.js`）・`merge.js`（`task.js`・`dataModel.js`）・`report.js`（`task.js`）・`author.js`（`task.js`）・`recurring.js`（`dataModel.js`・`task.js`）が内部importする分には、ブラウザキャッシュ対策として`?v=N`をクエリ文字列で付けている（Why：ES modulesはURLごとにブラウザキャッシュされるため、更新後もブラウザが古いモジュールを使い続け、動作確認が困難になっていたため。従来はcss=8・app.js=20と別々の値で管理されており、内部importのモジュール群には一切`?v=N`が付いていなかった＝個々のmodules更新がキャッシュされ続けるリスクがあった。この変更で1本の値に統一した）。**How to apply:** `js/app.js`・`js/modules/*.js`・`css/style.css`のいずれかを変更してコミットする際は、上記すべての`?v=N`を同じ新しい値（現在の値+1）に一括で書き換えること（`grep -rn "?v=" index.html js`で現在の値を確認できる。2026-10-30から`js/views/*.js`のimportも対象）。import文のModuleSpecifierは仕様上「文字列リテラルのみ」（変数・テンプレートリテラル不可）のため、`CURRENT_VERSION`のような変数化はできず、各行に直接書く。既存の「キャッシュ更新」ボタン（top-bar、`cache-reset-btn`）がキャッシュ破棄＋強制再読込の手動の逃げ道を担っており、そのすぐ右に現在のバージョン（`v${N}`）を表示するバッジ（`app-version-badge`）を追加した。`js/app.js`が自分自身の`import.meta.url`から`?v=N`の値を読み取って表示するため、バッジ表示のための追加の同期作業は不要。

---

## [BR-FILTER] 4. カテゴリフィルタ・状態管理のルール

- フィルタ状態の取得・適用は `task.js` / `calendar.js` に集約する（ステータス・プロジェクトの複数選択フィルタとして実装済み。タグは2026-10-28に廃止）。
- 絞り込み表示時は元データ（マスター配列）を破壊せず、フィルタ済み複製配列（シャローコピー）を描画用に渡す。

```js
// js/app.js の新機能追加パターン（例）
import { filterTasks } from './modules/task.js';
const filtered = filterTasks(allTasks, selectedCategory);
updateView(filtered); // 画面描画
```

---

## 5. ドキュメント保守方針

- このアプリに限らず、`brain`配下の各アプリ（`code/brain`、`code/stock`等）で、一定のまとまった機能を実装・変更したら、都度そのアプリの`README.md`に反映する。
- **Why:** READMEはページ単位で章立てされた「何ができるか」を示す利用者・開発者向け資料であり、実装と乖離すると資料としての価値が下がる。
- **How to apply:** 新機能追加・既存機能の仕様変更・タブ/ページ構成の変更など、ひとまとまり完了したタイミングで該当章を更新する。些細な内部リファクタや未完成の途中変更では都度更新しなくてよい。章構成そのものが大きく変わった場合は、README同士の使い回しやコード未確認での推測記述はせず、実装（`index.html`/`js/app.js`/`js/modules/*.js`）を実際に確認してから書く。READMEの章立てスタイルはアプリごとに確立された慣習を踏襲し、勝手に統一しない。
