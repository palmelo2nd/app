# family（家族用アプリの入口）

予定表（`../yotei/`）と家計簿（`../kakeibo/`）を、上のタブで切り替えて1つの入口から使うための枠。2026-12-28作成（brain #-669の続きでご本人依頼）。入口はindex_famで、`family_data/index/apps.json`には`{"id": "family", "name": "<家の名前>"}`の形で載せる。

## 毎回守る決まり
- 家の名前（名字）は公開のコードに書かない（コードは公開リポジトリ）。表示名はfamily_dataの`index/apps.json`の`name`から読み、`family_name`に覚える。コードの中の名前は`family`
- 予定表・家計簿のコードは変えない。下の枠（iframe）に各アプリの`index.html`をそのまま出す。同じドメインなので、トークン・端末の保存・未送信・Service Workerはそれぞれのアプリのものを使う
- 枠は初めて開いたときに作り、切り替えても消さない（入力の途中を消さないため）
- 安全域（ノッチ・ホームバー）は枠の外側で空ける（枠の中には安全域が伝わらないため）
- localStorageのキーは`family_`（`family_tab`＝最後のタブ、`family_name`＝表示名）、Cache Storageは`family-shell`
- キャッシュバスティング：`index.html`と`js/app.js`の`?v=N`をそろえて上げる（今は1）
- 新しい家族用アプリを足すときは、`js/app.js`の`APPS`と`index.html`のボタンに足す

## 機能の索引
| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| [FA-TAB] | 上のタブで切り替え・最後のタブを覚える・`?tab=yotei|kakeibo`で開く | このファイル | `js/app.js`の`show` |
| [FA-NAME] | 表示名（非公開のapps.jsonから） | このファイル | `js/app.js`の`loadName` |
