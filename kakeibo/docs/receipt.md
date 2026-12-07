# [KB-RECEIPT] レシートの読み取り

2026-12-07、第2段（brain #219）。計画書：`app_data/docs/kakeibo/261207_家計簿アプリ第2段.md`。Claude APIは使わず、ご本人のPCのClaude Code（`claude -p --model sonnet`）で読む。

## 流れ
1. アプリ（入力画面の「レシートを読み取る」）：写真を白黒・長い辺1,200px・JPEG（質0.7）に縮め、`family_data/kakeibo/receipts/inbox/<撮った日時>-<6文字>.jpg`にPUTする（1枚40KB前後）
2. PC（タスクスケジューラ「KakeiboReceipt」、1分ごと、`tools/receipt_worker.py`）：family_dataの手元の写しをgit pull→結果の無い画像が無ければ終わり（Claudeを使わない）→あれば1分待ってもう一度pull（続けて撮った分をまとめる）→画像を`%LOCALAPPDATA%/kakeibo_receipt/work/`へ写し、そこで`claude -p`を1回起こす（道具はReadだけ。指示は標準入力。科目は`categories.json`から渡す）→`receipts/results/<id>.json`を書いてcommit・push
3. アプリ：入力画面の上に「読み取り待ち N件／確認待ち N件」。一覧（inboxとresults）の確認は、開いたとき・入力画面に戻ったときに5分に1回まで。送ったあとは2分半後と5分後にも確かめる。確認の画面で「いま確かめる」もできる
4. 確認の画面：画像・お店・合計・明細の和（合わなければ赤）・注意・品目。明細案の行（科目・金額・メモ・日付・区分・種別）を直し、行を外す・足すができる。「登録」で明細に入れ（通常の保存と同じ未送信の流れ）、画像と結果をDELETEする。「捨てる」は画像と結果だけ消す

## 結果のファイル（`receipts/results/<id>.json`）
`{ id, 日付, お店, 合計, 品目: [{名前, 金額, 科目}], 明細案: [{日付, 区分, 科目, メモ, 金額, 種別}], 注意, 読み取り日時 }`
- 明細案は科目ごとにまとめ、和が合計に合うように外税・値引きを寄せる（Claudeへの指示）。合わなければworkerが「注意」に書き足す
- 同じ画像で3回続けて失敗したら、明細案が空の「読み取れませんでした」の結果を書く（アプリで手入力に切り替える）

## 決まり
- 消すのはアプリだけ（workerは画像を消さない。結果がある画像は次から読まない）。消せなかった分は`kakeibo_receipt_done`に覚えて一覧から外し、次の確認で消し直す
- 画像はgitの履歴に残る（承知のうえ。2026-12-07、ご本人）
- 二重起動の印・記録：`%LOCALAPPDATA%/kakeibo_receipt/`（`running`は15分より古ければ無視、`receipt.log`、`state.json`＝失敗の回数）
- 使用量の目安：1枚で10〜15秒、0.03〜0.1ドル相当（2026-12-07、試しのレシート）
- 登録・解除：`powershell -ExecutionPolicy Bypass -File kakeibo/tools/register_task.ps1`（`-Remove`で解除）
