# [SG-NOTE] 研究ノート／[SG-SYNC] 保存と読込／[SG-CRYPT] ノートの暗号化

## データの形（`app_data/shogi/`）
- `index.json`：`{ "notes": [ { "id", "name", "updated" } ] }`（ノートの一覧）
- `notes/<id>.enc`：1ノート＝1ファイル。中身（下のJSON）を暗号化してある（`[SG-CRYPT]`、下の節）
  ```
  { id, name, created, updated, start, root, next,
    nodes: { <id>: { move, children, comment, eval } } }
  ```
  - `start`：開始局面のSFEN（平手は`startpos`）。`move`：USI形式（根はnull）
  - `children`：先頭が本筋、2番目以降が変化。`next`：次に使うノード番号
  - `eval`：第3段でPCの解析結果を書く欄（今は空）
- `keycheck.json`：鍵の照合用（book_dataの`keycheck.json`の写し）
- 研究ノートは戦法ごとに1冊（2026-12-01、ご本人）

## [SG-CRYPT] ノートの暗号化（2026-12-02、brain #-261）
- 本の解説（原文）を入れたノートがGitHubに平文で残らないよう、全部のノートを暗号化して置く（ご本人決定：本のノートだけでなく全部。作りを1通りにするため）。一覧`index.json`は名前と日時だけなので平文
- 形式・パスフレーズはreadingの本（book_data）と同じ（`js/modules/crypto.js`はreadingの複製。AAD＝`shogi/notes/<id>.enc`）。`keycheck.json`はbook_dataのものの写しで、同じsaltなので同じ鍵になる。**book_dataのパスフレーズを変えたら、こちらも全部のノートを暗号化し直し、keycheck.jsonを写し直す**
- 端末：初回は上のバーの「パスフレーズ」欄に入れて読込を押す。鍵は`shogi_key`に覚え、欄は隠れる。端末の写し（localStorage）は平文のまま
- 編集部の追加・差し替え：`~/.claude/scripts/book/shogi_note_add.mjs`・`shogi_note_replace.mjs`（どちらも`shogi_note_crypto.mjs`で暗号化。鍵は`C:/Users/fuji1/.book_data.env`）。中身を見るときは`shogi_note_crypto.mjs`の`readNote`
- 平文だったころの`notes/*.json`は、app_dataの履歴から消した（2026-12-02）

## 木の操作（`js/modules/tree.js`）
- 盤で指すと、その手が既にあれば進み、無ければ変化として末尾に足す（`addMove`）
- 「本筋にする」＝兄弟の先頭へ（`makeMain`）。「削除」＝その手と先をすべて消す（`deleteFrom`）
- KIFの「今の局面から足す」は`graft`（同じ手はまとめ、メモはつなぐ）

## 解説の出し方（2026-12-02、brain #-233）
- メモ（ノードの`comment`）の目印：行頭「【図】」＝まとまりの解説、行頭「【注】」＝その手だけの一言。目印の行から次の目印の行の手前までが1つのまとまり。目印より前の文は、その手だけの一言（ご本人が自分で書いたメモはこれ）。決まりは編集部の`book-reading`スキルの将棋の本の節
- 画面の「解説」の欄：上にその手の一言、下に、根から今の局面までにたどってきた手順で一番近い【図】（今の局面より前なら「N手前の図の解説」と添える）。`tree.js`の`splitComment`・`explanationAt`
- メモは「この局面のメモを書く・直す」を開いて直す（そのまま書けば一言、行頭に【図】を付ければまとまりの解説）

## ノートの切り替え（2026-12-02、brain #-233）
- プルダウンで選ぶとすぐ開く。端末に無いノートは、取り込み中は盤を空けて「読み込み中」と出し、取れたら開く。取り終える前に別のノートを選んだら、後から選んだほうだけ開く（`state.wantId`）
- 開いたら状態の行に「「名前」を開きました（N手）」と出す

## 保存と読込（`js/app.js`・`storage.js`・`github.js`）
- 変えたら、まず端末（localStorage）に保存し、ノートに「未送信」の印を付ける。GitHubへは「保存」を押したときだけ送る（2026-12-01、ご本人。brainと同じ）
- 保存の順：消したノートを消す→未送信のノートを送る→一覧（GitHubの今の一覧とまとめてから）を送る
- 2台で同じノートを直してぶつかったら（409/422）、GitHubの版にこの端末の手を足してまとめて送る（`mergeNotes`）。メモはこの端末の版が空でなければこの端末の版。片方で消した手は、もう片方に残っていれば戻る
- 他の版に入れ替えるときは、ノードidが違いうるので、同じ手順をたどって今の局面を開き直す（`reopenAtSameMoves`）
- 読込：一覧を読み、未送信のノートは端末の版を残す。開くノートは未送信でなければGitHubから取り直す
