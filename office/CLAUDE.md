# 開発方針：office（オフィスの作業風景）

**Why:** 各部署の会話の状態を、オフィスの絵の人物の動きで眺め、押せば案件の状況も確かめられるようにする（lab：`office/lab/works/261130_オフィスの作業風景アニメーション.md`、brain #-112・#-186）。
**How to apply:** 画面・データの形・定期処理は[README.md](README.md)。共通ルールは[ルートCLAUDE.md](../CLAUDE.md)、見た目は[DESIGN.md](../DESIGN.md)。

## 機能の索引（2026-12-01、brain #-223）

機能を触るときは、この表の資料を読んでから直す。資料の見出しとコードの冒頭コメントに同じ記号がある（`grep -rn "\[OF-" .`で両方を辿れる）。新しい機能を作ったら記号を付けてこの表に足す。履歴は`HISTORY.md`（普段は読まない。不具合の調べ物のときだけ読む）。

| 記号 | 機能 | 資料 | 主なコード |
|---|---|---|---|
| `[OF-VIEW]` | 部屋の絵・状態ごとの動き・案件の情報 | `README.md` | `js/app.js` |
| `[OF-STATUS]` | 状態のまとめの定期処理（OfficeStatusPush） | `README.md` | `tools/office_status.py`・`tools/register_task.ps1` |
| `[OF-PORTAL]` | 作業のポータル：社長と秘書の席・掲示板・書類ケース・未決ボックス（portal.json） | `README.md`の「作業のポータル」 | `js/app.js`・`tools/office_status.py`の`build_portal` |

---

- 読み取り専用。データ`app_data/office/status.json`・`portal.json`はPCの定期処理（`tools/office_status.py`）だけが書く。アプリから書き込む機能は足さない。手でも直さない（台帳が変わるか15分たつと上書きされる）
- 定期処理は共有の作業ツリー（`data/app_data`）を使わず、GitHub APIでこの2ファイルだけを書く（他部署のgit操作とぶつからないため）
- status.jsonにsession_idは載せない
- 絵はSVGの簡単な図形で自作する（外部の素材は使わない）。スマホの縦長を先に考える
- 席（部署）の並びと色は`js/app.js`の`DEPTS`（秘書は上の段の`SECRETARY`）。部署が増えたらここと、`office/CLAUDE.md`の呼び名の表を合わせる
- localStorageのキーは`office_`で始める
