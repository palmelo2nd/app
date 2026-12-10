# [SD-WORKER] PC側の返事づくりと、データの流れ

## 流れ
1. アプリが`app_data/soudan/talks/<id>.json`に本人の発言を足す（写真は先に`images/<id>.jpg`へ）
2. PC（タスクスケジューラ「SoudanWorker」、`tools/soudan_worker.py`が常駐）が20秒ごとに`talks/`の一覧をETag付きで見る。shaの変わった相談だけ読み、返事のない最後の発言があれば答える。質問が無ければClaudeは起動しない
3. `%LOCALAPPDATA%/soudan/work/`を空にして写真だけを置き、ルームの設定・人のメモ（`docs/people.md`）・直近10発言を標準入力で`claude -p`に渡す
4. 返事を質問のすぐ後ろに足して書き戻す。アプリは返事待ちの間だけ15秒ごとに確かめる（最長5分。あとは開いたときと「更新」）

app_dataの手元の写し（各部署が共有）には触らず、すべてGitHub APIで読み書きする。トークンは`office/ops/.env`の`OFFICE_STATUS_TOKEN`（officeアプリと共用）。

## Claudeへのつなぎ方（2026-12-10、brain #-444）
- トークンと同じファイルに`SOUDAN_ANTHROPIC_KEY`の行があればAPI（使った分だけ、Maxに付く毎月のAPIクレジットから引かれる）。行が無いか空ならMaxの契約。質問のたびに読むので、入れ替えても再起動は要らない
- APIのときは1問0.5ドルで打ち切る（`MAX_USD`）。どちらで答えたかと費用の目安は`worker.log`、正確な残高はConsoleのBillingで見る
- PCのほかのClaude Codeに使われないよう、環境変数`ANTHROPIC_API_KEY`には設定しない

## 相談の形
`{ id, 人, ルーム, 題名, 作成, 発言: [{ id, 誰, 本文, 画像, 日時, 返信先, 種別, 状況, モデル, メモの候補 }] }`
- `誰`：本人／Claude。`返信先`：Claudeの発言が答えた質問のid（返事待ちかどうかはこれで決める）
- `人`・`メモの候補`：`docs/people.md`
- `種別`：「お知らせ」＝上限・失敗の知らせ（次の質問でClaudeに渡す履歴からは外す）
- `状況`：本人の発言に付く、返事が遅れている理由（利用枠・クレジット切れ）。返事が付くと消える

## うまくいかないとき
| 起きたこと | 動き |
|---|---|
| Claudeの失敗・3分で答えが出ない | 1回やり直し、だめなら理由を「お知らせ」で返す |
| Maxの利用枠切れ | 返事待ちのまま30分ごとにやり直す。回数には数えない |
| APIのクレジット切れ・Consoleの支出上限 | Maxの枠切れと同じく、返事待ちのまま30分ごとにやり直す。Maxには切り替えない |
| APIキーの間違い | 2回失敗したら理由（Invalid API key）を「お知らせ」で返す |
| 1日の上限 | 「お知らせ」で返す。回数はPCの`state.json`に持つ |
| PCが止まっている | アプリが、3分を超えた返事待ちに案内を出す（PCは稼働の記録を書かない。コミットを増やさないため） |

- 記録：`%LOCALAPPDATA%/soudan/worker.log`（時間と費用の目安）・`state.json`
- 登録・解除：`powershell -ExecutionPolicy Bypass -File soudan/tools/register_task.ps1`（`-Remove`で解除）。`soudan_worker.py`を直すと、常駐中のものは自分で終わり、1分以内に新しい版で起動し直す
