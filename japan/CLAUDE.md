# japan（日本地図アプリ）の決まり

共通ルールは `app/CLAUDE.md` と `app/DESIGN.md`。ここには japan だけの決まりを書く。worldの作り（`world/CLAUDE.md`）を流用しているが、コードは複製して japan に持つ（部品はアプリごとに持つ、2026-11-24）。

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[JP-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[JP-MAP]` | 地図の表示・都道府県を知る | `README.md` | `js/app.js` |
| `[JP-DATA]` | 県の境界・表の作成 | このファイル | `tools/build_data.py`・`tools/prefs_table.py` |
| `[JP-VISIT]` | 行ったことのある場所（旅行・ピン・レイヤー・一括入力） | `docs/visits.md` | `js/app.js`の`[JP-VISIT]`の節・`js/modules/visits.js` |
| `[JP-SYNC]` | 記録の保存と同期（未送信・ぶつかり・トークン） | `docs/visits.md` | `js/app.js`の同期の節・`js/modules/github.js`・`storage.js` |
| `[JP-GEO]` | ピンの県の判定 | `docs/visits.md` | `js/modules/geo.js` |

---

- **公開リポジトリに置かないもの**：APIキー・トークンなどの端末ごとの設定（localStorage に `japan-` で始まるキーで置く）、再配布できないデータ、段階Bの行ったことのある場所の記録（非公開の`app_data/japan/visits.json`にアプリからGitHub APIで置く。コード側の`data/`には置かない）。**Why:** `app` は public で GitHub Pages から誰でも読めるため。
- **キャッシュ名**：Cache Storage・localStorage のキーは `japan-` で始める。「キャッシュ更新」で消すのも `japan-` で始まるものだけ（`app/CLAUDE.md` 2章）。
- **地図ライブラリ**：MapLibre GL JS 6（worldと同じ版を固定で書く）。日本語の文字は端末の字（`localIdeographFontFamily`）。表示は平面だけ（地球儀なし。labで決定）。
- **データは `tools/build_data.py` で作る**（手で `data/` を直さない）。県の表（ふりがな・英語・地方・県庁所在地、政令指定都市の県庁のある区 `CAPITAL_WARD`）は `tools/prefs_table.py`。
  - 島を落とすのは県ごとにまとめた後（`-filter-islands`）。まとめる前に面積で落とすと、内陸の小さな飛び地が穴になる
  - 竹島・沖ノ鳥島・南鳥島・尖閣諸島は `KEEP_BOXES` で残し、簡略化しない（mapshaper の `-simplify keep-shapes` や `-clean` で消えたため）。データを作り直したら、この4つと北方領土（択捉・国後・色丹・歯舞）が `borders.json` に入っているかを確かめる
  - 出典：画面に「国土数値情報（行政区域データ）をもとに作成（加工）」と出す（国土数値情報の利用規約。国が作ったように見せない）
- **県庁所在地の印**は県庁（東京都は都庁）の位置で、`tools/prefs_table.py` の `CAPITAL_OFFICE` に持つ（2026-12-02、brain #-240。それまでは市区の面の代表点で、仙台市などで20km前後ずれていた）。位置だけ直すときは `tools/set_capitals.py`（各県庁がその県の面の中にあるかも確かめる）。
- **タップの判定**は県の面で行う（県庁所在地の点ではない）。真下に県がなければ半径8・16・24pxで近い県を探す（沖縄・離島を押しやすくするため。`js/app.js` の `prefAtPoint`）。
- **`?v=`は`index.html`・`js/app.js`のimport（`js/modules/*.js?v=`）・`DATA_VERSION`で全部そろえる**（段階Bでモジュールを足した。2026-12-08、v4）。
- **データのキャッシュバスティング**：`data/` は `?v=`（`js/app.js` の `DATA_VERSION`＝自分の `?v=`）で読む。データを作り直したら `index.html` の `?v=` を上げる。

経緯：`app_data/docs/japan/261125_段階A_都道府県を知る.md`・`261208_段階B_行ったことのある場所.md`
