# 開発方針：shogi（将棋検討）

**Why:** 戦法・定跡の研究を主に、自分の対局の振り返りを従にした自分用の将棋検討アプリ（設計部：`office/works/261126_将棋検討アプリ.md`、brain #-46）。第1段（brain #-229）の計画書は`app_data/docs/shogi/261201_第1段_盤面と研究ノート.md`。
**How to apply:** 共通ルールは[ルートCLAUDE.md](../CLAUDE.md)、見た目は[DESIGN.md](../DESIGN.md)。アプリをまたぐことは[MAP.md](../MAP.md)。

## 機能の索引（2026-12-01）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[SG-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`（普段は読まない）。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[SG-BOARD]` | 局面・合法手・指し手の表記・盤の操作 | `docs/board.md` | `js/modules/shogi.js`・`js/app.js` |
| `[SG-NOTE]` | 研究ノート（分岐の木・メモ） | `docs/note.md` | `js/modules/tree.js`・`js/app.js` |
| `[SG-SYNC]` | 端末への保存・GitHubとの保存と読込・ぶつかったときのまとめ | `docs/note.md` | `js/modules/storage.js`・`js/modules/github.js`・`js/app.js` |
| `[SG-CRYPT]` | ノートの暗号化（readingの本と同じパスフレーズ） | `docs/note.md` | `js/modules/crypto.js`・`js/app.js` |
| `[SG-KIF]` | KIFの読み書き | `docs/kif.md` | `js/modules/kif.js` |
| `[SG-PROB]` | 詰将棋・次の一手の問題集（解く・解答・記録）と、編集部の書き起こしの形 | `docs/problem.md` | `js/modules/problem.js`・`js/mate_worker.js`・`js/app.js`・`~/.claude/scripts/book/shogi_problem_add.mjs` |
| `[SG-WARS]` | 将棋ウォーズの昇段の記録（life.mdの表の写しを折れ線で見る。読むだけ） | `docs/wars.md` | `js/modules/wars.js`・`js/app.js`・`myself/.claude/skills/morning-weather/auto/reading_copy.py` |
| `[SG-ENGINE]` | 評価値（やねうら王のブラウザ版）・見出しの補い | `docs/engine.md` | `js/modules/engine.js`・`sw.js`・`js/modules/shell.js`・`engine/` |
| `[SG-OFFLINE]` | 圏外対策 | `docs/engine.md` | `sw.js`・`js/modules/shell.js` |

---

## 毎回守ること
- 指し手はUSI形式（`7g7f`・`8h2b+`・`P*5e`）で持つ。表示（▲７六歩）は`shogi.js`の`moveLabel`で作る。エンジン・KIF・第2段の対局との突き合わせが同じ形で済むため
- `js/modules/`はDOMを触らない。DOMは`js/app.js`だけ
- localStorageのキーは`shogi_`、Cache Storageは`shogi-`で始める。「キャッシュ更新」は`shogi-shell`と自分のSWだけ消す
- `engine/`の中は手で直さない（npmの写し。GPL-3.0）。エンジンのファイルには`?v=`を付けない。入れ替えるときはファイル名を変える
- `sw.js`は見出し（COOP/COEP）を補う役も持つ。`../common/sw_core.js`を読むので、共通部品の決まり（`MAP.md`の4節）に従う
- 後の段（第2段：対局の取り込みと研究から外れた所の検出、第3段：PCの解析結果の受け渡し・本の棋譜のまとめ取り込み）をふさがない。ノードの`eval`欄は第3段用に空けてある

## 確かめ方
- 盤と指し手：`node`で`shogi.js`を読み、初期局面からの局面数（perft）が 30／900／25470／719731 になるか
- 画面：Playwright（Pythonの`playwright`）。サーバーは**同時に複数の応答を返せるもの**を使う（`python -m http.server`は1本ずつなので、エンジンの起動が十数秒止まる）。GitHubは`context.route`で偽物にし、待つときは`time.sleep`ではなく`page.wait_for_timeout`（sync版はPlaywrightを呼んでいる間しか偽物が応答しない）。偽物のGitHubを使う試験はSWを止める（`service_workers='block'`）
