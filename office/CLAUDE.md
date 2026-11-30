# 開発方針：office（オフィスの作業風景）

**Why:** 各部署の会話の状態を、オフィスの絵の人物の動きで眺め、押せば案件の状況も確かめられるようにする（lab：`office/lab/works/261130_オフィスの作業風景アニメーション.md`、brain #-112・#-186）。
**How to apply:** 画面・データの形・定期処理は[README.md](README.md)。共通ルールは[ルートCLAUDE.md](../CLAUDE.md)、見た目は[DESIGN.md](../DESIGN.md)。

- 読み取り専用。データ`app_data/office/status.json`はPCの定期処理（`tools/office_status.py`）だけが書く。アプリから書き込む機能は足さない。手でも直さない（1分後に上書きされる）
- 定期処理は共有の作業ツリー（`data/app_data`）を使わず、GitHub APIでこの1ファイルだけを書く（他部署のgit操作とぶつからないため）
- status.jsonにsession_idは載せない
- 絵はSVGの簡単な図形で自作する（外部の素材は使わない）。スマホの縦長を先に考える
- 席（部署）の並びと色は`js/app.js`の`DEPTS`。部署が増えたらここと、`office/CLAUDE.md`の呼び名の表を合わせる
- localStorageのキーは`office_`で始める

## 履歴
- 2026-11-30：作成（v1）。部屋の絵・状態ごとの動き・押すと案件の情報・1分ごとの読み直し。歩く・受け渡しは後で（#-112で広げ方を決める）
