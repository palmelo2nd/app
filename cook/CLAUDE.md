# 開発方針：料理データベース・調理支援アプリ（Webフロントエンド版）

**Why:** 再起動時にも一貫した設計・実装を維持するための厳格ルール集。brainアプリと同一のアーキテクチャ（GitHub同期・オフライン対応・Excel入出力）を踏襲しつつ、料理という異なるデータ構造を扱う。
**How to apply:** 新機能追加・バグ修正・リファクタリング時は必ずこのルールを参照すること。brainのCLAUDE.mdと共通する設計思想は重複説明を省略しているため、不明点はbrain側も参照する。

---

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[CK-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`（普段は読まない。不具合の調べ物のときだけ読む）。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[CK-FIELDS]` | 構造化フィールド（JSON文字列で保持） | `docs/fields.md` | `js/modules/cook.js`・`js/modules/dataModel.js` |
| `[CK-DISH]` | 料理タブ（属性を含む） | `docs/dish_tab.md` | `js/app.js`・`js/modules/cook.js` |
| `[CK-EASY]` | かんたんタブ | `docs/easy_tab.md` | `js/app.js` |
| `[CK-ING]` | 食材の即席登録・統合 | `docs/ingredients.md` | `js/app.js`・`js/modules/cook.js` |
| `[CK-RESUME]` | 現状と再開時の次の一手（2026-10-12中断時点） | `docs/resume.md` | — |
| `[CK-EXCEL]` | Excel入出力 | `README.md` | `js/modules/excel.js` |

---

## 1. ファイル構成・命名規則

| ファイル | 役割 |
|---|---|
| `index.html` | エントリポイント。DOM構造のみ。直接JSロジックは書かない |
| `css/style.css` | UIデザイン・レイアウト定義 |
| `js/app.js` | メイン制御（管制塔）。イベント監視・DOM操作に専念 |
| `js/modules/*.js` | 機能ロジック。1機能1ファイル |

### 現在の modules 構成
`github.js`（リモート通信）／`storage.js`（LocalStorageキャッシュ）／`dataModel.js`（テーブルごとの列定義・Markdownパース／文字列化）／`excel.js`（Excelエクスポート・インポート）／`master.js`（マスタ整合性チェック）／`cook.js`（料理ドメインロジック：材料リスト等の構造化フィールドの読み書き、逆引き検索、買い物リスト集計、献立の調理タイミング計算、フィルタ）。

brainにある `merge.js`（3-wayマージ）は未実装。保存競合（409）時は自動マージせず、ユーザーに「読込してから編集し直す」よう促すアラートを出すのみ（[3. 実装の心得](#3-実装の心得)参照）。

### modules の関数構成（必須4段落）
1. インポート（外部モジュール・ライブラリ）
2. インプット（引数でデータ・トークンを受け取る）
3. メイン機能（計算・データ加工・API通信）
4. アウトプット（`return` で結果を返す）

**禁止:** modules内でのDOM操作（`document.getElementById` 等）、OWNERやREPO名などの定数のハードコード（必ずインプットとして受け取る）。

---

## 2. データ操作・通信ルール（最優先）

### データファイル
- リモートのデータ本体は GitHub リポジトリ `palmelo2nd/app_data` 内 `cook/data.md`。Front Matter（`---` で囲んだJSON）に `ingredientData` / `toolData` / `dishData` / `mealPlanData` / `masterData` の5配列を保持する。
- アプリ本体のコードは別リポジトリ（GitHub Pages 想定。リモート: `palmelo2nd/app`）で管理する。**データとコードは別リポジトリ**であり、変更時はそれぞれ個別にコミット・pushする必要がある点に注意。
- ローカルパス: コード = `app/cook`、データ = `app_data/cook`（`data.md`）。
- GitHub PAT（トークン）はbrainと共用可能（`app_data`・`app`両リポジトリへの権限があれば良い）。localStorageのキーはbrainと衝突しないよう `cook_` 接頭辞で分離している（`storage.js`）。

### テーブル構成（brainの「タスク／ナレッジ／INBOX混在方式」とは異なる方針）
食材・調理器具・料理・献立は列構成が大きく異なるため、brainのような1テーブル混在（`データ区分`列での判別）ではなく、**テーブル（配列）自体を分ける**方針を採用している（2026-09-20、ユーザー判断により変更）。
- `ingredientData`（食材）／`toolData`（調理器具）／`dishData`（料理）／`mealPlanData`（献立）の4テーブル＋`masterData`（カテゴリ・タグ・ステータス等の選択肢とマスタ変数の自己登録）。
- 各テーブルの列定義は `dataModel.js` の `INGREDIENT_COLUMNS` / `TOOL_COLUMNS` / `DISH_COLUMNS` / `MEALPLAN_COLUMNS` / `MASTER_DATA_COLUMNS`。
- IDはテーブルごとに独立して採番する（`app.js` の `nextId(rows)` に対象テーブルを渡す）。材料リストの食材ID・使用調理器具の調理器具ID・構成料理リストの料理IDは、参照先のテーブルが列の意味から一意に決まるため、テーブルをまたいでIDが重複しても曖昧さは生じない。

- 構造化フィールド（JSON文字列で保持） → `docs/fields.md`（`[CK-FIELDS]`）

- 料理タブ（メイン・2026-10-10刷新） → `docs/dish_tab.md`（`[CK-DISH]`）

- かんたんタブ（2026-10-05追加） → `docs/easy_tab.md`（`[CK-EASY]`）

- 食材の即席登録（2026-10-06追加） → `docs/ingredients.md`（`[CK-ING]`）

### 参照整合性（brainの「親ID存在チェック」に相当）
食材ID／調理器具ID／料理IDへの参照（材料リスト・使用調理器具・構成料理リスト内）は、`master.js` の `computeMasterWarnings` で実在チェックされ、存在しない参照があれば警告バナーに表示される。行削除時（`app.js` の `deleteIngredient`/`deleteTool`/`deleteDish`）は、参照している側のリストから当該IDを自動的に取り除く後処理を必ず行う。

### オフライン完全対応
- データ読み書きは `github.js`（リモート）と `storage.js`（LocalStorageキャッシュ）を必ず経由する。
- **読み込み:** GitHub API → 成功時はテキストをLocalStorageキャッシュ。失敗時はキャッシュから復元。
- **書き込み:** 保存ボタン押下 → 即座にLocalStorage更新 → GitHubへPUT送信。圏外失敗時もデータはローカルに保持。
- 自動保存：1分ごとに、トークン設定済み・データ読込済みかつ変更がある場合のみ自動保存する（`app.js` の `setInterval`）。

---

## 3. 実装の心得

- グローバル状態（`currentIngredientData`・`currentToolData`・`currentDishData`・`currentMealPlanData`・`currentMasterData`・各タブの選択中ID・編集中の構造化フィールド作業配列等）は `js/app.js` で保持する。
- DOM内テキストをデータソースとして直接扱うことは禁止。上記のグローバル状態を常に正とする。
- 外部ライブラリ（marked.js、SheetJS/XLSX）は `index.html` でCDN経由ロード、JS側では `window.marked` / `window.XLSX` 等グローバルオブジェクト経由で使用。modules内での個別インポート禁止。
- **保存競合（409）**：brainのような3-wayマージは未実装。保存失敗時は「他の端末で更新されています。読込してから編集し直してください」とアラートするのみ。複数端末からの同時編集が頻発するようであれば、`merge.js` の移植を検討する。
- 仕様の不明点は勝手に進めずユーザーに確認する。
- **キャッシュバスティング（brain/stock/kanziと同じ方式）**：`index.html`の`css/style.css`・`js/app.js`参照、および`js/app.js`の全import文に`?v=N`をクエリ文字列で付けている。JS/CSSのいずれかを変更してコミットする際は、これらすべての`?v=N`を同じ新しい値（現在値+1）に一括で書き換えること（`grep -rn "?v=" index.html js/app.js`で現在値を確認できる）。import文のModuleSpecifierは文字列リテラルのみのため、各行に直接書く必要がある。画面右上の「vバッジ」（`app-version-badge`）は`js/app.js`が自身の`import.meta.url`から`?v=N`を読み取って表示するため、追加の同期作業は不要。

---

## 4. ドキュメント保守方針

- 一定のまとまった機能を実装・変更したら、都度[README.md](./README.md)に反映する。
- **Why:** READMEはページ単位で章立てされた「何ができるか」を示す利用者・開発者向け資料であり、実装と乖離すると資料としての価値が下がる。
- **How to apply:** 新機能追加・既存機能の仕様変更・タブ構成の変更など、ひとまとまり完了したタイミングで該当章を更新する。些細な内部リファクタや未完成の途中変更では都度更新しなくてよい。

- 5. 現状と再開時の次の一手（2026-10-12に一旦中断） → `docs/resume.md`（`[CK-RESUME]`）
