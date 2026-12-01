# [SG-ENGINE] 評価値／[SG-OFFLINE] 圏外対策

## エンジン
- やねうら王のブラウザ版`@mizarjp/yaneuraou.k-p` 7.6.3-alpha.0（評価関数 水匠ペティットを内蔵、約1.5MB）。軽い版から始めた（2026-12-01、ご本人）。足りなければ`halfkp`＋別の評価関数（60MB以上）を検討する
- `engine.js`の`createEngine`：`usi`→設定→`isready`。エンジンは忙しい間に届いた命令を、待つ間隔を倍々に延ばして送り直す（上限なし）ので、設定は1つずつ`isready`で区切って送る（続けて送ると十数秒待たされたことがある）
- 「解析」を押している間だけ`go infinite`で動かす（電池のため）。局面を変えると、止めてから新しい局面を解析する
- 評価値はエンジンでは手番の側から見た値。画面では先手から見た値にそろえる。±200未満は「互角」と添える
- 動作確認：PCのChromium、ご本人のiPhone（Safari）で動いた（2026-12-01。配布元はChrome・Firefoxだけを対応に挙げている）
- スレッド数：CPUの数−1（1〜4）。置換表64MB。定跡の本は入っていないので`USI_OwnBook`は切る

## 見出しの補い（COOP/COEP）
- エンジンはSharedArrayBufferを使うので、ページに`Cross-Origin-Embedder-Policy: require-corp`と`Cross-Origin-Opener-Policy: same-origin`が要る。GitHub Pagesでは付けられない
- `sw.js`が、返す応答すべてにこの見出しを足す（coi-serviceworkerと同じ考え方）。共通部品`sw_core.js`を読む前に`respondWith`を包み、`sw_core.js`が扱わなかった同じオリジンの読み込みも見出しを足して返す
- 初めて開いたときはSWがまだ動いていないので、`shell.js`が1回だけ読み直す（`sessionStorage`の`shogi_coi_reloaded`で繰り返しを防ぐ）
- GitHub APIは別オリジンでCORSに対応しているので、見出しがあっても読み書きできる

## 圏外対策
- 画面・JS・CSSは`sw_core.js`が端末に残す（`shogi-shell`）。エンジンの3つのファイルも初めて開いたときに残す（圏外でも評価値を出すため）
- ノートは端末（localStorage）にあるので、圏外でも開いて指し・メモできる。GitHubへは電波が戻ってから「保存」で送る
