# 相談（soudan）

話題を限定したルームで、スマホ・PCの使い方などをClaudeに相談するチャット。人を選ぶと、その人のメモに合わせて答える。ご本人専用（my）。2026-12-10に第1段（brain #-443）・人ごとの回答（#-445）。計画書：`app_data/docs/soudan/261210_相談アプリ第1段.md`、案件の現在地：`office/works/261210_相談アプリの構想.md`

## 毎回守る決まり
- 使う人をご本人以外へ広げない（契約のアカウントを他の人に使わせることになるため。広げるときは、つなぎ方から見直す）。人のメモ（#-445）も、ご本人がその人になったつもりで試すためのもの。メニューはindex_myだけ、データはapp_data固定（`app_data_repo`には従わない）
- 答えるのは家のPCの`claude -p`。`SOUDAN_ANTHROPIC_KEY`があればAPI、無ければMaxの契約で答える（2026-12-10、brain #-444。`docs/worker.md`）。キーは子プロセスにだけ渡し、アプリやGitHubには置かない。APIで失敗してもMaxへ黙って切り替えない。**Claudeに渡す道具はRead・WebSearch・WebFetchだけ、`--restricted`を外さない**。書き込みはスクリプトが行う。道具を足すときは、相談の文やWebページに紛れた指示で何ができてしまうかを先に考える
- 相談のファイルはアプリとPCの両方が書く。必ず読み直してから直し、409・422ならやり直す（手元の写しで上書きしない）
- 相談の形・返事待ちの決まりは`js/modules/talk.js`（`waiting`）と`tools/soudan_worker.py`（`pending`）の2か所にある。片方を変えたら合わせる
- localStorageのキーは`soudan_`、Cache Storageは`soudan-shell`、IndexedDBは`soudan`。「キャッシュ更新」は`soudan-`のキャッシュと自分のSWだけ消す
- キャッシュバスティング：`index.html`と全importの`?v=N`をそろえて上げる（今は2）

## 機能の索引
| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| [SD-TALK] | 相談（送る・表示・返事待ち）、データの形 | `README.md`・`docs/worker.md` | `js/app.js`の`send`・`renderTalk`、`js/modules/talk.js` |
| [SD-SYNC] | 読み書き・端末の写し・返事の確認 | `docs/worker.md` | `js/app.js`の`refresh`・`startPolling`、`js/modules/github.js`・`store.js` |
| [SD-PHOTO] | 写真を縮めて添える | `README.md` | `js/modules/photo.js` |
| [SD-SET] | 設定（モデル・上限・ルーム・トークン） | `README.md` | `js/app.js`の`renderSettings`・`saveSettings` |
| [SD-PEOPLE] | 人の切り替え・人ごとのメモ・メモの候補 | `docs/people.md` | `js/modules/people.js`、`js/app.js`の`openQuestions`・`saveAnswers`・`addToMemo`・`saveMemo`、PC側の`read_memo`・`memo_part`・`split_candidate` |
| [SD-WORKER] | PC側の返事づくり | `docs/worker.md` | `tools/soudan_worker.py`・`register_task.ps1` |

## 動作確認
- 台本：`office/myself/temp/soudan_test/`。`test_app.py`（画面、Playwright）と`test_worker.py`（PC側。`REAL=1`で実際のClaudeに4問聞く）。どちらも`fake_github.py`（GitHubのまね）を使い、本物のapp_dataには触らない。`soudan_worker.py`は書き換えるとすぐ常駐中のものに効くので、写しを直して`WORKER_PY=<写し>`で試してから置き換える（`CASES=`で実際に聞く問いを絞れる）
- `soudan_worker.py`は`SOUDAN_API`・`SOUDAN_ENV`・`SOUDAN_STATE`で接続先と置き場を差し替えられる
