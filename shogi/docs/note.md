# [SG-NOTE] 研究ノート／[SG-SYNC] 保存と読込

## データの形（`app_data/shogi/`）
- `index.json`：`{ "notes": [ { "id", "name", "updated" } ] }`（ノートの一覧）
- `notes/<id>.json`：1ノート＝1ファイル
  ```
  { id, name, created, updated, start, root, next,
    nodes: { <id>: { move, children, comment, eval } } }
  ```
  - `start`：開始局面のSFEN（平手は`startpos`）。`move`：USI形式（根はnull）
  - `children`：先頭が本筋、2番目以降が変化。`next`：次に使うノード番号
  - `eval`：第3段でPCの解析結果を書く欄（今は空）
- 研究ノートは戦法ごとに1冊（2026-12-01、ご本人）

## 木の操作（`js/modules/tree.js`）
- 盤で指すと、その手が既にあれば進み、無ければ変化として末尾に足す（`addMove`）
- 「本筋にする」＝兄弟の先頭へ（`makeMain`）。「削除」＝その手と先をすべて消す（`deleteFrom`）
- KIFの「今の局面から足す」は`graft`（同じ手はまとめ、メモはつなぐ）

## 保存と読込（`js/app.js`・`storage.js`・`github.js`）
- 変えたら、まず端末（localStorage）に保存し、ノートに「未送信」の印を付ける。GitHubへは「保存」を押したときだけ送る（2026-12-01、ご本人。brainと同じ）
- 保存の順：消したノートを消す→未送信のノートを送る→一覧（GitHubの今の一覧とまとめてから）を送る
- 2台で同じノートを直してぶつかったら（409/422）、GitHubの版にこの端末の手を足してまとめて送る（`mergeNotes`）。メモはこの端末の版が空でなければこの端末の版。片方で消した手は、もう片方に残っていれば戻る
- 他の版に入れ替えるときは、ノードidが違いうるので、同じ手順をたどって今の局面を開き直す（`reopenAtSameMoves`）
- 読込：一覧を読み、未送信のノートは端末の版を残す。開くノートは未送信でなければGitHubから取り直す
