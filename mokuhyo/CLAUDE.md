# 目標（mokuhyo）

家族が人ごとに年・月の目標を書いて共有し、期間の終わりに◯△✖で振り返って、次の期間の目標につなげるアプリ。2027-01-02に第1段（brain #-715）。入口はfamilyの左のメニュー「目標」。計画書と経緯：`app_data/docs/family/270102_目標.md`（非公開側）、案件のwork：`office/works/270102_familyの目標.md`

## 毎回守る決まり
- データは`family_data/mokuhyo/`に固定（`app_data_repo`には従わない）。`<年>.json`にその年の年の目標（`period:'2027'`）と月の目標（`period:'2027-01'`）を入れる。人は`people.json`（無いときはパパ・ママ）
- 家族の名前はコードに書かない（公開リポジトリ）。名前は`people.json`だけに置き、画面の下の「人の名前を直す・足す」で直す。人はidで持ち、名前を直しても目標はそのまま。人は消せない（消すと目標の持ち主が分からなくなるため）
- トークンは`mokuhyo_pat_token`（familyが開くたびに共通のキーから写す）→無ければ`index_pat_token_family_data`。`index_common`の`APP_TOKEN_KEYS`・officeの`HANDOFF_KEYS`には**足さない**（予定表・家計簿・買い物リストと同じ理由）
- 保存は買い物リストと同じ「ファイルを読み直す→操作をidで1件だけ当てる→保存、409・422なら読み直してやり直す」。未送信は1本の列（`mokuhyo_pending`）に、どのファイルへの操作か（`file`）を付けて積む。操作の種類を足すときは`model.js`の`applyGoalOp`・`applyPeopleOp`に足す
- 評価の操作（grade）は送った欄だけ当てる。メモだけ直すときは印を送らない（ほかの端末が付けた印を古い値で消さないため。検査役の指摘）
- 振り返りの◯△✖のボタンとメモの欄は、期間の終わり（月は25日から、年は12月から）と過ぎた期間だけに出す（`reviewTime`）。それ以外は「…」の画面から付けられる
- 引き継ぎ：前の期間の△✖とまだ評価していない目標を、次の期間の「〇月から引き継ぐ」に出す。引き継いだ目標は`from`に元のidを持ち、同じ元から同じ人・期間へ二重に入れない
- ◯△✖のボタンは押し下げで入力欄から外さない（メモの欄から外れると描き直しで押したボタンが消え、印が付かないため）。描き直しでも、打ちかけの追加の欄・振り返りのメモと入力の場所は残す（`render`の冒頭）
- familyの中では右上の歯車（`#open-settings`）がfamilyのCSSで隠れる。人の名前の欄は設定に入れず、画面の下に置く（familyの中でも直せるように）
- localStorageのキーは`mokuhyo_`、Cache Storageは`mokuhyo-shell`。「キャッシュ更新」は`mokuhyo-shell`と自分のSWだけ消す
- 見た目：`DESIGN.md`に沿う。◯△✖の色は`css/style.css`の`--g-*`（◯＝緑・△＝橙・✖＝赤）
- キャッシュバスティング：`index.html`と全importの`?v=N`をそろえて上げる（今は1）

## 機能の索引
| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| [MH-DATA] | データの形・期間・操作の当て方 | 上の決まり・計画書の「設計」 | `js/modules/model.js` |
| [MH-SYNC] | 保存と同期（未送信・圏外・ぶつかり、ファイルごと） | 上の決まり | `js/app.js`の`commit`・`sendOp`・`flush`・`refresh`、`js/modules/github.js`・`storage.js` |
| [MH-VIEW] | 月・年の画面（人ごとの箱・追加） | `README.md` | `js/app.js`の`renderNav`・`renderPeriod`・`addGoal` |
| [MH-REVIEW] | 振り返り（◯△✖・メモ・知らせ）と引き継ぎ | 上の決まり | `js/app.js`の`setGrade`・`saveReview`・`carryList`・`carryGoal` |
| [MH-LIST] | 一覧（その年の年・月の目標と評価） | `README.md` | `js/app.js`の`renderList` |
| [MH-EDIT] | 直す・並び替え・削除（下から出る小さい画面） | `README.md` | `js/app.js`の`renderSheet`・`sheetAction` |
| [MH-PEOPLE] | 人の名前を直す・足す | 上の決まり | `js/app.js`の`renderPeople` |
| [MH-SET] | 設定（トークン・キャッシュ更新） | `README.md` | `js/app.js`の`renderSettings`・`resetCache` |

## 動作確認
- Playwright（Python版、`C:/Users/fuji1/miniforge3/python.exe -X utf8`）で、`code/`をローカルのサーバーで開き、`api.github.com`を手元の辞書に差し替えて2台で確かめる。日付は`page.clock.set_system_time`で決める
- 2027-01-02の確認の台本：`office/myself/temp/mokuhyo_test/test.py`（55項目。振り返り・引き継ぎ・年の振り返り・2台・409・メモだけの保存で相手の印を消さない・圏外・一覧・人の名前・familyの中での表示。引数で`code/`の場所を渡せる）
