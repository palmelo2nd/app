# 開発方針：漢字学習アプリ（Webフロントエンド版）

**Why:** 再起動時にも一貫した設計・実装を維持するための厳格ルール集。[[project-brain-dev-policy]]（Second Brain全体の方針）を漢字学習アプリ向けに具体化したもの。
**How to apply:** 新機能追加・バグ修正・リファクタリング時は必ずこのルールを参照すること。

---

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[KZ-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`（普段は読まない。不具合の調べ物のときだけ読む）。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[KZ-MASTER]` | 漢字マスタ・熟語データのスコープ | `docs/master_scope.md` | `js/modules/dataModel.js`・`data/kanjiMaster.json` |
| `[KZ-SCREEN]` | 画面構成（TOP／リリース／開発／設定） | `docs/screens.md` | `js/app.js` |
| `[KZ-FILTER]` | 級フィルタと出題形式タブ | `docs/kyu_filter.md` | `js/modules/quiz.js`・`js/modules/dataModel.js`・`js/app.js` |
| `[KZ-DEV]` | 開発タブ（例文・対象級・読み・書き・筆順などのレビュー） | `docs/dev_tab.md` | `js/modules/devReview.js`・`js/modules/storage.js` |
| `[KZ-QUIZ]` | クイズの出題・正答率と出題の重み | `README.md` | `js/modules/quiz.js`・`js/modules/progress.js` |
| `[KZ-TODO]` | 懸念点・今後の課題 | `docs/issues.md` | — |

---

## 1. ファイル構成・命名規則

| ファイル | 役割 |
|---|---|
| `index.html` | エントリポイント。DOM構造のみ。直接JSロジックは書かない |
| `css/style.css` | UIデザイン・レイアウト定義 |
| `js/app.js` | メイン制御（管制塔）。イベント監視・DOM操作に専念 |
| `js/modules/*.js` | 機能ロジック。1機能1ファイル |
| `data/kanjiMaster.json` | 漢字マスタ（後述）。コードリポジトリに同梱する静的アセット |
| （開発タブ） | **開発者専用機能**（`jukugo.json`の例文・対象級レビュー用）。本体アプリと同じ`index.html`/`js/app.js`内にナビゲーションタブとして統合されている（後述）。エンドユーザーには通常使わせない想定だが、配布物からは分離していない |

### 現在の modules 構成
`github.js`（リモート通信）／`storage.js`（LocalStorageキャッシュ。進捗トークン・キャッシュに加え、開発タブの未保存編集の永続化も担う）／`dataModel.js`（進捗データのMarkdownパース／文字列化、`kanjiMaster.json`・`jukugo.json`の列定義、学年⇔級の対応表）／`quiz.js`（読みクイズ・意味熟語クイズの出題ロジック）／`progress.js`（正答率集計・出題重み付け・苦手漢字抽出）／`devReview.js`（開発タブ：例文・対象級レビューのフィルタリング・編集差分マージ）

### modules の関数構成（必須4段落）
1. インポート（外部モジュール・ライブラリ）
2. インプット（引数でデータ・トークンを受け取る）
3. メイン機能（計算・データ加工・API通信）
4. アウトプット（`return` で結果を返す）

**禁止:** modules内でのDOM操作（`document.getElementById` 等）、OWNERやREPO名などの定数のハードコード（必ずインプットとして受け取る。定数自体は`js/app.js`側で管理する）。

---

## 2. データの分離方針（最重要・brainとの違い）

このアプリは「漢字マスタ（読み・意味・熟語）」と「学習進捗」を、**保存場所ごと完全に分離**する。brain（Second Brain）のmasterData/mainDataはどちらもユーザーが編集しうるため1つのdata.mdにまとめているが、漢字マスタはユーザーが編集しない固定の参照データなので、進捗と一緒くたにGitHubへ毎回PUTするのは無駄が大きく、方針を変えている。

| データ | 保存場所 | 性質 | 読み書き |
|---|---|---|---|
| 漢字マスタ（単漢字1対1の情報：`漢字`/`級`/`学年`/`画数`/`部首`/`部首名`/`音読み`/`訓読み`/`意味`/`送り仮名例`） | `code/kanzi/data/kanjiMaster.json`（**コードリポジトリ** `palmelo2nd/app`、ローカルの`code/kanzi`配下。GitHub上のリポジトリルート自体には`code/`は無く、`kanzi/data/kanjiMaster.json`が実際のリポジトリ内パス） | 固定。ユーザーは編集しない | 通常の`fetch('data/kanjiMaster.json')`で読み込むのみ。GitHub API・PAT不要 |
| 熟語マスタ（複数の漢字にまたがる情報：`種別`/`語`/`読み`/`意味`/`例文`/`使用漢字ID`/`対象級`/`構成`/`対象級_確認状態`/`熟字訓`/`類義語`/`対義語`/`出典`（`種別`='故事・諺'のみ）） | `code/kanzi/data/jukugo.json`（**コードリポジトリ**、同上。リポジトリ内パスは`kanzi/data/jukugo.json`） | 固定。ユーザーは編集しない | 通常時は同上（`fetch`のみ）。**例外**：開発タブ（4章参照）は、レビュー結果を保存する際にのみGitHub API（`CODE_OWNER`/`CODE_REPO`/`JUKUGO_REMOTE_PATH`＝`kanzi/data/jukugo.json`）でこのファイルへPUTする。`使用漢字ID`で`kanjiMaster.json`側の`ID`と紐付ける（2026-08-29、二字熟語〜四字熟語・故事諺を統合した単一の表として`kanjiMaster.json`から分離） |
| 学習進捗（`progressData`：出題回数・正解回数・連続正解・最終学習日時） | `data/kanzi/data.md`（**データリポジトリ** `palmelo2nd/app_data`、`kanzi/data.md`） | ユーザーごとに増減する | `github.js`＋`storage.js`経由。オフライン完全対応（後述） |

**2026-09-14、`RELEASE_BUILD=true`時だけ読む軽量版を追加**：`kanjiMaster_10_9kyu.json`（240字、約123KB）・`jukugo_10_9kyu.json`（430語、約233KB）。全12級分の本体（合計約9.2MB）を配布ビルドが起動のたびに無条件で読み込んでいた（`RELEASE_KYU_LIST`＝10級・9級しか使わないのに）ため、strokeOrder.jsonと同じ理由で追加した。**strokeOrder.jsonとの違い**：本体側からは10級・9級分を除去していない（開発時は対象級プルダウンで全級へ切り替えるため、`state.kanjiData`/`state.jukugoData`は単一の配列として全件を保持する必要があり、本体を削ると開発タブでの全級レビュー・8級以上のクイズ確認ができなくなる）。軽量版は本体からの抽出コピーで、`loadKanjiMaster()`/`loadJukugoMaster()`が`RELEASE_BUILD`の値で読み込み先を切り替える（`js/app.js`冒頭のコメント参照）。熟語の軽量版は「使用漢字IDが全て10級・9級の漢字IDに含まれる」語を抽出したもので、これは`getScopedJukugoList`／`buildReadingQuiz`等の実行時フィルタ（使用漢字が全て対象級以下）と同じ判定基準のため、軽量版でも実際に出題されうる語の集合は本体を読んだ場合と一致する（`対象級`列の値が実際と食い違っている既知の課題〈8章参照〉の影響を受けない、より確実な抽出基準）。

**漢字マスタ・熟語マスタを増補・修正する場合**（学年配当の追加・意味や熟語の追加など）は、`code/kanzi/data/kanjiMaster.json`・`data/jukugo.json`を直接編集し、コードリポジトリ側でコミットする（データリポジトリではない）。データ構造の設計根拠・全体像は[00_市場調査/出題範囲（公式基準）.md](./00_市場調査/出題範囲（公式基準）.md)・[01_技術調査/データ構造設計.md](./01_技術調査/データ構造設計.md)を参照。

- 漢字マスタのスコープ（現状の既知の制約、2026-08-30更新） → `docs/master_scope.md`（`[KZ-MASTER]`）

## 3. 学習進捗データの通信ルール（最優先）

### オフライン完全対応
- 進捗の読み書きは `github.js`（リモート）と `storage.js`（LocalStorageキャッシュ）を必ず経由する。
- **読み込み:** GitHub API → 成功時はテキスト＋SHA をLocalStorageキャッシュ。失敗時はキャッシュから復元。
- **書き込み:** クイズ・フラッシュカードで1問回答するたびに、即座にLocalStorageへ反映する（`app.js`の`persistLocal`）。GitHubへのPUTは設定タブの「保存」ボタン押下時のみ行う（毎回API通信しない）。圏外・保存失敗時もデータはローカルに保持される。

### データパース・整合性
- `progressData`の行はIDをキーに`.find(r => r['ID'] === id)`でアクセスする。行番号・インデックス依存のアクセスは禁止。
- 出題対象は毎回`js/modules/quiz.js`の重み付け抽選（`progress.js`の`calcWeight`）で選ぶ。未学習・正答率が低い漢字ほど出やすい。

---

## 4. 実装の心得

- グローバル状態（`state`：現在のSHA・漢字マスタ・進捗配列・選択中の学年など）は `js/app.js` の`state`オブジェクトで一元管理する。
- DOM内テキストをデータソースとして直接扱うことは禁止。`state`を常に正とする。
- 外部ライブラリを追加する場合は`index.html`でCDN経由ロードし、JS側では`window.xxx`等グローバルオブジェクト経由で使う。modules内での個別インポート禁止（現状、外部ライブラリは未使用）。
- 仕様の不明点は勝手に進めずユーザーに確認する。
- **キャッシュバスティング（2026-09-13導入、stockアプリと同じ方式）**：`index.html`の`css/style.css`／`js/app.js`参照、`js/app.js`の全import文、`js/modules/quiz.js`が内部importする`progress.js`・`devReview.js`には、ブラウザキャッシュ対策として`?v=N`をクエリ文字列で付けている（Why：ES modulesはURLごとにブラウザキャッシュされるため、更新後もブラウザが古いモジュールを使い続け、動作確認が困難になっていたため）。**How to apply:** `js/app.js`・`js/modules/*.js`・`css/style.css`のいずれかを変更してコミットする際は、上記すべての`?v=N`を同じ新しい値（現在の値+1）に一括で書き換えること（`grep -rn "?v=" index.html js/app.js js/modules/quiz.js`で現在の値を確認できる）。import文のModuleSpecifierは仕様上「文字列リテラルのみ」（変数・テンプレートリテラル不可）のため、`CURRENT_VERSION`のような変数化はできず、各行に直接書く。あわせて常時表示ヘッダー（`<header class="app-header">`）に「キャッシュを消して再読み込み」ボタン（⟳、`force-reload-btn`）を設置しており、`?v=N`更新を忘れた場合やそれでも反映されない場合の手動の逃げ道として使える。同じヘッダー右上には現在のバージョン（`v${N}`）を表示するバッジ（`app-version-badge`）があり、`js/app.js`が自分自身の`import.meta.url`から`?v=N`の値を読み取って表示するため、バッジ表示のための追加の同期作業は不要。
- 画面構成（TOP／リリース／開発／設定） → `docs/screens.md`（`[KZ-SCREEN]`）

---

- 5. 級フィルタと出題形式タブの扱い（2026-08-31、学年フィルタから全面刷新） → `docs/kyu_filter.md`（`[KZ-FILTER]`）

---

- 6. 開発タブ（例文・対象級・送り仮名・読み・書き・筆順・誤字訂正レビュー、開発者専用） → `docs/dev_tab.md`（`[KZ-DEV]`）

---

## 7. ドキュメント保守方針

- [[feedback-readme-maintenance]]と同様、まとまった機能を実装・変更したら都度`README.md`に反映する。章構成そのものが大きく変わった場合は、実装（`index.html`/`js/app.js`/`js/modules/*.js`）を実際に確認してから書く。

---

- 8. 懸念点・今後の課題（2026-09-01時点） → `docs/issues.md`（`[KZ-TODO]`）
