# 開発方針：bodymap（人体マップ）

画面・データの形は[README.md](README.md)。共通ルールは`app/CLAUDE.md`、見た目は[DESIGN.md](../DESIGN.md)。計画と経緯：`app_data/docs/bodymap/261210_最初の版_筋トレとストレッチ.md`・`261210_筋肉の基礎知識.md`・`261210_臓器の基礎知識.md`・`261211_病気のレイヤー_がん.md`

## 機能の索引
新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[BM-VIEW]` | 図・レイヤー・説明・逆引き | `README.md` | `js/app.js` |
| `[BM-LOAD]` | 筋肉ごとの合計と色の段の計算 | `README.md` | `js/modules/load.js` |
| `[BM-MUSCLE]` | 筋肉の名前・基礎知識・図の線との対応（自動で作る。手で直さない） | `README.md` | `tools/build_muscles.py`・`js/modules/muscles.js` |
| `[BM-ORGAN]` | 臓器の図・説明・一覧（`organs.js`・`organ_male.js`・`organ_female.js`は自動で作る。手で直さない） | `README.md` | `js/modules/organ_view.js`・`tools/build_organs.py` |
| `[BM-CANCER]` | 病気（がん）の説明・一覧・統計（`cancers.js`は自動で作る。手で直さない） | `README.md` | `js/modules/cancer_view.js`・`tools/build_cancers.py` |
| `[BM-FIG]` | 図の線（自動で作る。手で直さない） | `README.md` | `tools/build_figure.py`・`js/modules/figure.js` |
| `[BM-DATA]` | メニューの読み込みと端末の写し | `README.md` | `js/modules/github.js`・`storage.js` |

---

- 読み取り専用。メニューは個人の記録なので、公開のコード側に書かない（`menu.json`だけに置く）
- d03から自動で読まない（文章なので、言い回しが変わると壊れる）。メニューを変えた部署が`menu.json`も直す
- 図のMITの表示（`LICENSE-figure.txt`・`figure.js`の冒頭・画面の出典）を消さない
- 筋肉の説明を直すときは、情報部の元データ（`office/research/調査/2026-12-10_人体マップ_筋肉の元データ.json`）か`build_muscles.py`の`NOTES`を直して作り直す。元データの「今のメニュー」は個人の記録なので、公開の`muscles.js`に出さない（台本が検査する）
- 筋肉の名前は`menu.json`との合言葉。変えるときは`menu.json`も同時に直す
- 診断・症状からの判定は作らない。色は「集まり具合の目安」と画面に書いておく
- 臓器の図のCC BY 4.0の表示（`organ_*.js`の冒頭・画面の出典）を消さない
- 臓器の説明を直すときは、情報部の元データ（`office/research/調査/2026-12-10_人体マップ_臓器の元データ.json`）か`build_organs.py`の`NOTES`・`FIGURE_NOTES`を直して作り直す。「関係するがん」の病名は出さず、「病気」への移動ボタンだけを置く（病気のレイヤーで説明と一緒に出す。2026-12-10、ご本人。台本が病名の混入を検査する）
- がんの説明を直すときは、情報部の元データ（`office/research/調査/2026-12-11_人体マップ_がんの対応表.json`）か`build_cancers.py`の`NOTES`を直して作り直す。作業用の言葉の混入は台本が検査する
- がんの人数と5年生存率は、押したら開く形にする（2026-12-11、ご本人）。生存率・死亡数を図の色に使わない。近くの臓器で代わりに示すがん（`PLACES`）は、注意の文を消さない
- 大腸がん検診の便の検査は、2027年4月に2日分から1日分へ変わる。統計は年1回更新される。そのころ元データから作り直す
- 新しいレイヤーは`LAYERS`に足す。臓器の図は筋肉と別の図なので、重ねずに切り替える
- localStorageのキーは`bodymap_`で始める
