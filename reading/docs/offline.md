# [RD-OFFLINE] 端末に保存した本・圏外（SW）

readingのCLAUDE.mdから切り出した機能別の資料（2026-12-01、brain #-223）。関係するコードの冒頭コメントにも同じ記号`[RD-OFFLINE]`がある。

## 3.9 端末に保存した本（圏外で読む、2026-11-07追加）

計画と経緯：`app_data/docs/book/261107_オフライン保存.md`

- **保存は本ごとにユーザーが明示的に行い、自動では消さない**（ユーザー判断）。本を開いたサイドバーの「端末に保存」（「図版も含める」を外すと本文＋表紙だけ）、消すのは「端末から削除」か本棚の下の「端末に保存した本」の「削除」。保存前に容量の目安（GitHubのフォルダ一覧の大きさ）を出す
- 保存先はCache Storage`reading-offline`（2026-11-17まで`book-offline`）。GitHubから取ったままの形で持つ（暗号化版は暗号文のまま。表示のたびに端末の鍵で復号）。キーは`./__offline/<リポジトリ名>/<GitHub上のパス>`で、従来版と暗号化版は混ざらない。目録はLocalStorage`reading_offline_index`（`<リポジトリ名>:<書籍ID>` → sha・stateSha・容量・図版の一覧など）
  - Why：LocalStorageは同じドメインの全アプリで約5MBしか無く、図版の多い本（約11MB）が入らない
- 読む順番：本文は GitHub → 端末に保存した本 → LocalStorageの一時キャッシュ。図版・表紙は`getImageSrc`で 端末に保存した本 → LocalStorage → GitHub
- **更新**：電波のある所で本を開くと、保存した本が古ければ新しい版に差し替え、増えた図版を取りに行く（`refreshOfflineCopy`、ユーザー判断）。「読込」のあとフォルダ一覧1回で古くなった保存本を調べ、本棚に「更新あり」を出す（`checkSavedBooksForUpdates`）
- **未送信と同期**：既読・マーカー・アーカイブを変えるたびに、LocalStorage`book_pending_<リポジトリ名>:<書籍ID>`へ「未送信」として残す（`baseState`＝読み込んだ時点・`state`＝今）。圏外でタブが閉じても消えない。送るのは「保存」か本棚の「すべて同期」（`syncBook`）。GitHubの今の版を取り、この端末で変えた所だけを重ねて送る（`mergeStates`：既読は両方で違う値にしたら既読を優先、マーカーは両方の追加を残し、この端末で消した物は消す）。送る間に他の端末が保存したら（409）取り直して最大3回
- アプリ本体は`sw.js`：画面（HTML）はネット優先（4秒で端末の版）、`?v=N`付きのJS・CSSとCDNは端末優先。`registerShellWorker`（`js/modules/shell.js`、2026-11-27から`js/app.js`が全機能で呼ぶ。それまではbookだけ）が、読み込んだファイルと4機能のJS（importをたどった全部）の一覧と今の版を渡して残してもらう。SWが消すのは今の版と違う`?v=N`だけ（2026-11-27まで「今読んだもの以外」を消していたため、最後に開いた機能のJSしか残らなかった）。GitHub APIには関与しない
- **How to apply:**
  - 「キャッシュ更新」は`reading-shell`とreadingのService Workerだけを消す。`reading-offline`は絶対に消さない（他のアプリの「キャッシュ更新」も自分の名前のキャッシュだけ消す。ルートCLAUDE.md参照）
  - 既読・マーカーを変える処理を足したら`markUnsaved()`を呼ぶこと（未送信として残すため）
  - 本のファイル・図版の置き場（パス）を変えたら、`offlineImageNames`・`estimateBookSize`・`checkSavedBooksForUpdates`も合わせて直す
  - iPhoneのSafariは、ホーム画面に追加していないサイトの保存データを7日使わないと消すことがある。圏外で使う本人にはreadingのURLをホーム画面に置いてもらう（`navigator.storage.persist()`は保存時に呼んでいる）
- 動作確認：PlaywrightでGitHub Contents APIを模擬（メモリ上のリポジトリ、PUTはSHAが合わなければ409）し、従来版・暗号化版の両方で、保存→圏外で読み込み直し→本文・図版が出る、圏外で既読・マーカー削除→読み込み直しても残る→他の端末の変更と同期、削除、iPhone幅（390px）で横スクロールなし、を確かめる。最後にiPhone実機（機内モード）
