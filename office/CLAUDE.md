# 開発方針：office（オフィスの作業風景）

**Why:** 各部署の会話の状態を、オフィスの絵の人物の動きで眺め、押せば案件の状況も確かめられるようにする（lab：`office/lab/works/261130_オフィスの作業風景アニメーション.md`、brain #-112・#-186）。
**How to apply:** 画面・データの形・定期処理は[README.md](README.md)。共通ルールは[ルートCLAUDE.md](../CLAUDE.md)、見た目は[DESIGN.md](../DESIGN.md)。

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[OF-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`（普段は読まない。不具合の調べ物のときだけ読む）。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[OF-VIEW]` | 部屋の絵・状態ごとの動き・案件の情報 | `README.md` | `js/app.js` |
| `[OF-STATUS]` | 状態のまとめの定期処理（OfficeStatusPush） | `README.md` | `tools/office_status.py`・`tools/register_task.ps1` |
| `[OF-PORTAL]` | 作業のポータル：社長と秘書の席・掲示板（天気・チャレンジ・お金の実績）・書類ケース・未決ボックス（未確認の報告書と判断待ち）・本棚・片付けの確認待ち（portal.json・status.json） | `README.md`の「作業のポータル」 | `js/app.js`・`tools/office_status.py`の`build_portal`・`build_cleanup`・`unconfirmed_reports` |
| `[OF-NOTICE]` | 掲示板の今日の通知（定期の要実施・gitの点検・曜日の定例・d02・情報収集・ニュース・報告書のジャンルの書き忘れ・報告書の返信の対応待ち）とチャレンジの設定数 | `README.md`の「今日の通知」 | `tools/office_status.py`の`build_notice`・`notice_news`・`notice_report_genre`・`notice_report_replies`・`challenge_count`・`js/app.js`の`renderNotice` |
| `[OF-TASKWATCH]` | 定期処理の見張り（未登録・無効・古い・失敗を今日の通知に出す。対象の表） | `README.md`の「定期処理の見張り」 | `tools/task_watch.py`（確かめは`tools/test_task_watch.py`）・`tools/office_status.py`の`notice_tasks`・`js/app.js`の`staleText` |
| `[OF-STALL]` | 上限で止まったままの会話を今日の通知に出す（5時間枠は戻った時刻を過ぎてから・週の枠はすぐ） | `README.md`の「止まった会話の見張り」 | `tools/stall_watch.py`（確かめは`tools/test_stall_watch.py`）・`tools/office_status.py`の`notice_stalls` |
| `[OF-APPS]` | オフィスの物から各アプリを開く（物との対応・案内板） | `README.md`の「アプリを開く物」 | `js/app.js`の`APP_PLACE`・`appProp` |
| `[OF-ASK]` | 書類ケースのやりたいことから秘書へ依頼（依頼.json） | `README.md`の「秘書への依頼」 | `js/app.js`の`sendAsk`・`renderOpenSecretary`・`tools/office_status.py`の`build_secretary`・`js/modules/github.js`の`putFile` |
| `[OF-AREA]` | index_myの「オフィスエリア」として組み込まれる（`window.OFFICE_EMBED`のとき上のバーはindex_myのものを使い、index_myの「絵／テキスト」に従って絵かテキストの節を出す）。`index.html`はindex_myへ移るだけ | `README.md`の「オフィスエリア」・`index_common/README.md` | `js/app.js`の`EMBED`・`start`・`setTextMode`・`refreshNow`・`index_common/js/modules/area.js` |
| `[OF-TEXT]` | テキスト表示（index_myの「テキスト」。絵の代わりに箇条書き。アプリの一覧はindex_myのもの） | `README.md`の「テキスト表示」 | `js/app.js`の`renderText`・`textSec`ほか`text`で始まる関数・`js/modules/storage.js`の`loadTextMode` |

---

- テキスト版（index_myの「テキスト」、開くたびこちら）とビジュアル版（絵）を並行して開発する。機能を足す・直すときは、両方に入れる（見るだけの情報も、秘書への依頼・アプリを開くなどの操作も）。片方だけにするときは、理由をREADMEに書く（2026-12-03、ご本人。lab「officeのテキスト化」、brain #-295・#-296）
- データ`app_data/office/status.json`・`portal.json`はPCの定期処理（`tools/office_status.py`）だけが書く。手でも直さない（台帳が変わるか15分たつと上書きされる）。アプリが書くのは`office/依頼.json`（秘書への依頼）だけ（2026-12-02、brain #-265。それまでは読み取り専用）。ほかに書き込む機能は足さない
- 定期処理は共有の作業ツリー（`data/app_data`）を使わず、GitHub APIでこの2ファイルだけを書く（他部署のgit操作とぶつからないため）
- status.jsonにsession_idは載せない
- 絵はSVGの簡単な図形で自作する（外部の素材は使わない）。スマホの縦長を先に考える
- 席（部署）の並びと色は`js/app.js`の`DESK_DEPTS`（個別の机、2列×3段）・`SECRETARY`（上の段）・`MANAGER`（入口の受付）。部署が増えたらここと、`office/CLAUDE.md`の呼び名の表を合わせる
- アプリが増えたら、`js/app.js`の`APP_NAMES`（名前。index_commonの`APPS`と同じ）に足す。物を決めたら`APP_PLACE`と絵に足す（決めないうちは受付の案内板に出る）
- localStorageのキーは`office_`で始める
- **オフィスエリア（2026-12-14、brain #-505）**：このアプリの絵は、index_myの「絵」からも同じ`js/app.js`を読み込んで出す（`[OF-AREA]`）。上のバーやDOMContentLoadedに頼る処理を足すときは、`EMBED`のとき（index_myの中）でも動くか確かめる。CSS・JSの`?v=N`を上げたら、`index_common/js/modules/area.js`の`AREAS.office`の`?v=N`も同じ値にする（index_myのsw.jsは`../office/js/`・`../office/css/`も端末に残す）。2026-12-16（brain #-546）からは、index_myのテキストにもこのアプリのテキストの節を出し（アプリの一覧の上）、`office/index.html`はindex_myへ移るだけにした（入口をindex_myに一本化）
- チャレンジの表示用ID・表示名（朝・昼・夜・定期）は`js/app.js`の`CHALLENGE_IDS`に持つ。元は`myself/life.md`の習慣チャレンジ。life.mdで項目が増えたり動いたりしたら合わせる（2026-12-02、brain #-272）
