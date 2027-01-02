# Index（共通コード）

2026-11-02：旧`index/`を`index_common/`に改名し、転送ページは削除した（入口は`index_my`／`index_fam`／`index_save`のみ）。このフォルダはページを持たず、各入口が読み込む`js/`・`css/`の置き場。

**用途別INDEX（2026-11-02）**：入口は`index_my`（my＝app_data）／`index_fam`（family＝family_data）／`index_save`（save＝save_data）の3つ。各入口の`index.html`は`window.INDEX_CONFIG`で用途を渡し、`index_common/`の`js/app.js`・`css/style.css`を共通で読み込む。メニュー（表示するアプリ）は各データリポジトリの`index/apps.json`（`{"apps": ["stock", ...]}`）で決める。トークンは用途ごとに保存し（`index_pat_token_<データリポジトリ名>`）、INDEXを開くたびにその用途のトークンと`app_data_repo`（読むデータリポジトリ）を各アプリ用キーへ書き込む。stock・cook・diary・typing・note・skillmap・opnoteは`app_data_repo`に従い、その他のアプリはapp_data固定。

既存アプリ（brain・stock・cook・reading・memory・kanzi・diary・typing・skillmap・opnote）へのリンク集。

- **トークン欄／読込／保存**：brainと同じ見た目。「保存」で入力したPATをindex用キーと各アプリのlocalStorageキーへ一括書き込みし、各アプリがそのトークンで起動する（同一オリジンのlocalStorage共有を利用）。「読込」は保存済みトークンを欄に戻す（index未保存なら既存アプリの値を流用）。
- **キャッシュ更新**：キャッシュ破棄＋強制再読込。右隣に`v${N}`でバージョン表示。
- **リンク先**：`../<アプリ名>/`。indexは自前のデータを持たないため`app_data/index`は現状空。
- **圏外（2026-11-27、brain #-105）**：`INDEX_CONFIG`に`shell: true`を付けた入口（今は`index_my`だけ）は、自分のフォルダの`sw.js`（共通部品`../common/sw_core.js`を読む。2026-11-30、#-183。キャッシュ名`index-shell`）で画面と`index_common`のCSS・JSを端末に残す。アプリ一覧（apps.json）はlocalStorageの`index_menu_<データリポジトリ名>`に残し、圏外では前回の一覧を出す。圏外で開けないアプリ（`APPS`に`offline: true`が無いもの。今はreading・brain・note・memory・日記に付いている）は薄く表示して押せなくし、「圏外では開けません」と添える。新しいアプリにsw.jsを入れたら`offline: true`を足す。
- **SWの共通部品（2026-11-30、brain #-179。2026-12-01に`../common/sw_core.js`へ移した、brain #-223）**：`common/sw_core.js`は各アプリの`sw.js`が`importScripts`で読むService Workerの中身（readingのsw.jsと同じ動き）。各アプリの`sw.js`は`self.SHELL_CONFIG = { app: '<アプリ名>' }`（scopeの外も残すなら`extras: ['../index_common/']`）を置いて読むだけにする。キャッシュ名は`<アプリ名>-shell`。`sw_core.js`を直したら、読んでいる全アプリの`sw.js`の`?v=N`を上げる。今はbrain・note・memory・日記・reading・master・index_myが使う（2026-11-30、#-183でreading・master・index_myも移した。設計部：`office/lab/works/261130_圏外対策をほかのアプリへ.md`）
- **エリア（`[IX-AREA]`、2026-12-14、brain #-505）**：`INDEX_CONFIG.area`のある入口（今はindex_myだけ、`area: 'office'`）は、`js/modules/area.js`が右上に「絵／テキスト」を出す。開くたびにテキストで始め、切り替えは覚えない（開いている間だけ。2026-12-16、brain #-546。それまではlocalStorageの`index_view_mode_<データリポジトリ名>`に覚えていた）。絵はofficeの絵（`office/README.md`の「オフィスエリア」）、テキストは、オフィスではアプリの一覧（「オフィス」自身は出さない。`[IX-FOLD]`、2026-12-22、brain #-621：初めから開いた折りたたみ`<details class="app-links-fold">`に入れて、いちばん上に出す）＋その下にofficeのテキストの節（今日の通知・依頼など）、家・ふるさとではアプリの一覧。`?from=map`で開いたら（sessionStorageの`index_from_map`、同じタブのあいだ）左上に「← 全体マップへ」を出す。家・ふるさとのエリア（`[IX-SCENE]`、2026-12-14、brain #-506）：index_famは`area: 'home'`、index_saveは`area: 'parents'`。最初の表示はテキスト。絵は`js/modules/scene.js`（家＝部屋の中に女の人1人・子ども1人、ふるさと＝家と裏の庭に大人2人・猫1匹。人物はofficeの立っている人と同じ描き方）と、その下の知らせのカード（押すと家計簿・日記・操作ノートを開く）。知らせは`js/modules/notices.js`（`[IX-NOTICE]`、masterと共通）で自分の用途のトークンだけで読み、前回の分をlocalStorageの`index_area_notices_<データリポジトリ名>`に残して圏外で出す
- **並べ替え（`[IX-SORT]`、2027-01-03、brain #-716）**：アプリの一覧の下の「並べ替え」で、1列の並びになり、↑↓で動かして「保存」で`index/apps.json`の順を書き換える（形は`{"apps": [...]}`のまま。全端末で同じ並び）。保存の直前に読み直し、画面に出していたアプリが占めていた位置だけを新しい順で埋める（`js/modules/sort.js`の`reorderIds`）。画面に出していないもの（index_myの「オフィス」）と、並べ替えのあいだに足されたアプリは元の位置のまま。新しいアプリはapps.jsonの末尾に足す。アプリが1つだけのとき（今のindex_fam）と圏外・前回の一覧のときはボタンを出さない。ぶつかり（409・422）は1回だけ読み直してやり直す
- **全体マップの絵（`[IX-MAP]`）**：`js/modules/map.js`。masterが使う
- **知らせ（`[IX-NOTICE]`、2026-12-14、brain #-506）**：`js/modules/notices.js`。オフィス＝`app_data/office/portal.json`の未決の件数、家＝`family_data`の`kakeibo/`の最後のコミット日、ふるさと＝`save_data`の`diary/`・`opnote/`の最後のコミット日。masterと家・ふるさとエリアが使う
- キャッシュバスティング：`index.html`と`js/app.js`（import文含む）の`?v=N`を同じ値で更新する。
