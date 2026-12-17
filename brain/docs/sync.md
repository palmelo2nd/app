# [BR-SYNC] 読み書き・同期・圏外（端末内キャッシュ、3者マージ、SW）

brainのCLAUDE.mdから切り出した機能別の資料（2026-12-01、brain #-223）。関係するコードの冒頭コメントにも同じ記号`[BR-SYNC]`がある。

### オフライン完全対応
- データ読み書きは `github.js`（リモート）と `storage.js`（LocalStorageキャッシュ）を必ず経由する。
- **読み込み:** 起動時は先に端末内キャッシュを表示し、続けてGitHub APIから読む。端末内に未保存の変更があれば、同期済みの基準・端末・GitHubの3-wayマージで両方を残す（無ければGitHubの内容にする）。通信に失敗したらキャッシュの内容のまま使う。
- **書き込み:** 保存ボタン押下 → 即座にLocalStorage更新 → GitHubへPUT送信。圏外失敗時もデータはローカルに保持＋ユーザー通知。
- **同期の決まり（2026-11-11、v74）:** (1) 端末内キャッシュへ書くときは`saveCache`を直接呼ばず、`app.js`の`writeLocalCache`／`refreshLocalCache`／`persistLocalCache`を通す（未保存の変更があるとき、同期済みの基準`brain_cached_base`を一緒に残すため。これが無いと、開き直したときに未保存分を見分けられず消える）。(2) GitHubとの通信は`loadFromGitproject`／`saveToGithub`（中で`runSync`を通り、1つずつ順番に実行される）を使い、`fetchFile`／`saveFile`を新しい場所から直接呼ばない。(3) `lastSyncedMarkdown`（同期済みの基準）に入れてよいのは、GitHubから読んだ内容・GitHubへ送って成功した内容・端末内に残した基準だけ（マージ後の内容や未保存分を含むキャッシュを入れると、保存を押しても「変更なし」と判定されて送られない）。経緯：`app_data/docs/brain/261111_同期の取りこぼし対策.md`
- **アプリ本体（2026-11-30、v88、brain #-179）:** `sw.js`（中身は共通部品`../common/sw_core.js`、キャッシュ名`brain-shell`）が画面・JS・CSS・CDNを端末に残し、圏外で新しく開いても画面が出る。登録は`js/modules/shell.js`の`registerShellWorker`（起動時）。保存のたびに`requestPersistentStorage`（`navigator.storage.persist()`）を呼ぶ。iPhoneではホーム画面に置いてもらう（置かないと7日使わないと消えることがある）。「キャッシュ更新」は`brain-`で始まるキャッシュとbrainのSWだけを消す。経緯：`office/lab/works/261130_圏外対策をほかのアプリへ.md`
- **注意:** LocalStorageキャッシュが残っていると、GitHub側を更新してもアプリ表示が古いままになることがある。データ不整合の調査時はまず「キャッシュ更新／Load」操作を確認する。
- **読めないときは保存しない（2026-12-17、v108・v109、brain #-599）:** GitHub上のdata.mdが読めない（Front Matterが無い・JSONが壊れている・mainDataが配列でない）ときは、`parseMarkdown`が`ok: false`を返す。`app.js`はその内容を画面にもマージにも使わず（`applyContent`はfalseを返して何も変えない）、`remoteUnreadable`を立てて保存・自動保存を止め、赤いバッジとalert（起動中1回）で知らせる。画面は端末内の前回の内容のまま。直したdata.mdを「Load」で読めたら解除する。端末内キャッシュが読めないときも使わない。また、同期済みの内容より`SHRINK_CONFIRM_ROWS`（20）行以上減る保存と、マスタが空になる保存は、手動の「Save」と409のあとのマージ保存ではconfirmで確かめ（`confirmLargeShrink`）、自動保存では送らずバッジで知らせる。Why：12/17、部署の書き込みで文の中に生の改行が入りJSONが壊れたdata.mdを、アプリが空として読んで3者マージし、2行だけで保存してほぼ全件が消えた。How to apply：`parseMarkdown`を新しく使うときは、GitHubや端末から読んだ内容なら`ok`を確かめる
