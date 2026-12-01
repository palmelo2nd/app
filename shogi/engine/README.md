# エンジン（やねうら王 ブラウザ版）

- 出どころ：npm `@mizarjp/yaneuraou.k-p` 7.6.3-alpha.0（https://github.com/mizar/YaneuraOu.wasm）の`lib/`から、`yaneuraou.k-p.js`・`.wasm`・`.worker.js`をそのまま写した（手で直さない）
- 評価関数：NNUE K-P（水匠ペティット 2021-11を内蔵）
- ライセンス：GPL-3.0（`LICENSE.md`）。元のコードは上の出どころから入手できる
- 動かすにはSharedArrayBufferが要るため、ページにCOOP/COEPの見出しが必要。GitHub Pagesでは付けられないので、`../sw.js`が見出しを補う
