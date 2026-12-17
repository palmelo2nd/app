# [ST-OFFLINE] 圏外でも前回の内容で表示（2026-12-17、brain #-598）

方針・要件・合格の条件：`office/works/261217_stockを圏外でも前回の内容で表示.md`（設計部、#-597）。

## 何をするか
圏外や電波の弱い所でstockを開いても、前回読み込んだ内容（TOP・保有・配当・スコアなど）を出す。圏外では書き込まない。

## 仕組み
- **アプリ本体**：`sw.js`（中身は共通部品`../common/sw_core.js`、キャッシュ名`stock-shell`）。登録と残すファイルの一覧は`js/modules/shell.js`（kakeiboの複製）を`js/app.js`の冒頭で呼ぶ
- **データ**：`js/modules/github.js`の`fetchFile`・`fetchFileIfExists`（読む入口はこの2つだけ）が、読めたファイルを全部Cache Storageの`stock-data`に残す（鍵はGitHub APIのURL＝リポジトリとパスごと。PWの一般ユーザーも`stock/users/{PW}/`で分かれる）。404は「無い」の印として残す。`commitFile`で書いた内容も上書きして残す
- **端末の版を使うとき**：圏外（`navigator.onLine`がfalse・通信の失敗）、応答が8秒で返らない、5xx。401・403・404などは今までどおり（取り違えないため）。期限で消さない。端末にも無いファイルは今までどおり「取得失敗」
- **表示**：端末の版を使ったら`onOfflineFallback`で知らせ、`js/app.js`が画面の上の`#offline-banner`に「圏外のため、M/D HH:MM に読み込んだ内容です（保存はできません）」を出す（使ったファイルのうち一番古い日時）
- **書き込み**：端末の版を一度でも使った画面、または`navigator.onLine`がfalseのときは、`commitFile`・`dispatchWorkflow`が「圏外では保存できません（…電波のある所で開き直してください）」の例外を投げる（古い内容をもとにGitHubを上書きしないため。電波が戻っても開き直すまでは書かない）。未送信を残す仕組みは作らない。スコアタブの「銘柄提案」は、圏外では計算結果だけ出し、スコア履歴・使用回数の保存を飛ばす（`js/app.js`の`isOfflineMode()`）
- **再読込ボタン**：消すのは`stock-shell`とstockのService Workerだけで、`stock-data`は消さない。圏外では押しても消さずに知らせる（アプリ本体を消すと電波が戻るまで開けなくなるため）
- **消されないように**：`stock-data`に初めて残すときに`navigator.storage.persist()`を頼む（1画面1回）
- **INDEX**：`index_common/js/app.js`の`APPS`でstockに`offline: true`

## 容量
読むファイルの合計はおよそ8MB（共有の市場データが大半）。LocalStorage（5MB）には入らないのでCache Storageにした。銘柄提案のSIMで読んだ銘柄ごとの株価（`stock/prices/{code}.csv`）も残る

## 確かめ方
PlaywrightでGitHub APIをローカルのデータリポジトリから返して一度開き、`context.set_offline(True)`で新しく開く→TOPが同じ・帯が出る・`commitFile`が止まる・再読込で`stock-data`が残る。応答を10秒遅らせて8秒で端末の版に切り替わること。実機はiPhoneのホーム画面から機内モードで開く
