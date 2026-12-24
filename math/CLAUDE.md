# 開発方針：math（数学の独学サイト）

**Why:** 小学算数〜大学数学を一般の人が独学できるサイト（解説・練習問題・答え合わせ）を、小さく始めて徐々にAIに任せて運用する（brain #-615。進め方は`app_data/docs/report/261222_設計部_数学の独学サイトの進め方.md`、work`office/works/261222_数学の独学サイト.md`）。
**How to apply:** 毎回、作業の前に判断の台帳`app_data/docs/math/判断の台帳.md`を読む。共通ルールは[ルートCLAUDE.md](../CLAUDE.md)、色は[DESIGN.md](../DESIGN.md)。

## 機能の索引

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[MT-DATA]` | 単元の一覧と問題のデータ（学年・領域・流れ・前提） | `README.md` | `data/units.json`・`data/problems/<単元>.json` |
| `[MT-CHECK]` | 検算の台本（答えをひな形から計算・条件・文の数・説明の主張・ページの印） | `README.md` | `tools/check.py` |
| `[MT-UNIT]` | 解説ページ（1単元1ページ） | `README.md` | `units/<単元>.html` |
| `[MT-PRACTICE]` | 学年別の出題と答え合わせ | `README.md` | `practice.html`・`js/practice.js` |
| `[MT-JUDGE]` | 答えの判定（答えの種類ごと） | `README.md` | `js/judge.js` |
| `[MT-TOP]` | トップ（学年の入口・流れで読む） | `README.md` | `index.html`・`js/top.js` |

---

- 試作。全ページに`<meta name="robots" content="noindex, nofollow">`を付ける（検索に出さない。一般公開はご本人に聞く）。Index（my）のメニューに載せた（2026-12-23、ご本人指定）
- 1単元の作り方（毎回同じ）：①学習指導要領の原文で範囲を確かめる ②`src/<単元>.json`に型（ひな形）・問題（型・数字・文・AIの答え）・例題・説明の主張を書く ③`units/<単元>.html`に解説を書く（印は`data-mark="kenzan"`・`data-mark="prev"`）④`python -I math/tools/check.py <単元>`が全部通ったら`data/problems/`へ書き出される ⑤`data/units.json`の状態を「公開」にする ⑥検査役・反論役 ⑦報告書と台帳
- 解説ページの数は、式の形で書くか、計算の式を添えて台本が照らせる形で書く（文章の中だけの数を残さない。第2回から。2026-12-24、ご本人決定。第1回の文章中の数は検査役が目で確かめ済み）
- 答えはAIが解かない。`data/problems/`は手で直さず、`src/`を直して台本を回す。台本に無い型・主張は、台本に確かめ方を足してから使う
- 他サイトの問題文・数字は写さない。型の「出どころ」に参考にした指導要領の箇所を書き、文は自作
- 学習の記録は残さない・送らない（ご本人以外の記録を預からない）。残すなら止めて聞く
- 答えの種類は`js/judge.js`の`JUDGES`に足す（形の変更に数えない）。データの形（列）を変えるのは止めて聞く
- 本文は読み物なので16px（DESIGN.mdの13pxより大きい）
- localStorage・Cache Storageを使うときは`math_`／`math-`で始める
