# 買い物リスト（kaimono）

家族（パパ・ママ）で1つの買い物リストを共有するアプリ。追加・編集・削除、買ったら横棒、↑↓とドラッグで並び替え、店・カテゴリ・イベントの「区切り」を項目の間に入れる。2026-12-28に第1段（brain #-672）。入口はfamilyの左のメニュー「買い物」。計画書と経緯：`app_data/docs/family/261228_買い物リスト.md`（非公開側）

## 毎回守る決まり
- データは`family_data/kaimono/list.json`に固定（`app_data_repo`には従わない）。並び＝配列の順。区切りは`type:'head'`の行で、下に並んだ項目がその区切りのもの（項目に区切りのidは持たせない）
- トークンは`kaimono_pat_token`（右上の設定で登録）→無ければ`index_pat_token_family_data`。`index_common`の`APP_TOKEN_KEYS`・officeの`HANDOFF_KEYS`には**足さない**（予定表・家計簿と同じ理由）
- 保存は「ファイルを読み直す→操作をidで1件だけ当てる→保存、409・422なら読み直してやり直す」。ファイル全体を手元の写しで上書きしない。並び替えは「どの行の直後か（`after`）」で送る（位置の番号では送らない。相手が同時に足し・消しても崩れないため）。操作の種類を足すときは`model.js`の`applyOp`に足す
- 「買った物を片付ける」は、押した時点で買った印のあった行のidだけを送る（相手がその後に付けた印の行は消さない）
- ドラッグはつまみ（≡）だけで始める（行のほかの場所はスマホの縦の送りに使うため。つまみは`touch-action:none`）。ドラッグ中は読み直しで描き直さない（`state.dragging`）
- localStorageのキーは`kaimono_`、Cache Storageは`kaimono-shell`。「キャッシュ更新」は`kaimono-shell`と自分のSWだけ消す
- 見た目：`DESIGN.md`に沿う。区切りの色は`css/style.css`の`--k-*`（店＝緑・カテゴリ＝青・イベント＝橙）
- キャッシュバスティング：`index.html`と全importの`?v=N`をそろえて上げる（今は1）

## 機能の索引
| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| [KM-DATA] | リストの形・操作の当て方 | 計画書の「設計」 | `js/modules/model.js` |
| [KM-SYNC] | 保存と同期（未送信・圏外・ぶつかり） | 上の決まり | `js/app.js`の`commit`・`sendOp`・`flush`・`refresh`、`js/modules/github.js`・`storage.js` |
| [KM-LIST] | 一覧・横棒・残りの数 | `README.md` | `js/app.js`の`render`・`rowHtml` |
| [KM-ADD] | 追加と「この下に追加」 | `README.md` | `js/app.js`の`addFromBar` |
| [KM-MOVE] | 並び替え（↑↓・ドラッグ） | 上の決まり | `js/app.js`の`moveBy`・`startDrag` |
| [KM-EDIT] | 編集・削除（下から出る小さい画面） | `README.md` | `js/app.js`の`renderSheet`・`sheetAction` |
| [KM-HEAD] | 区切り（店・カテゴリ・イベント） | 上の決まり | `js/modules/model.js`の`KINDS`、`css/style.css`の`--k-*` |
| [KM-SET] | 設定（トークン・キャッシュ更新） | `README.md` | `js/app.js`の`renderSettings`・`resetCache` |

## 動作確認
- Playwright（Python版、`C:/Users/fuji1/miniforge3/python.exe -X utf8`）で、`code/`をローカルのサーバーで開き、`api.github.com`を手元の辞書に差し替えて2台で確かめる
- 2026-12-28の確認の台本：`office/myself/temp/kaimono_test/test.py`（31項目。同時の追加・409・圏外・ドラッグ・familyの中での表示）
