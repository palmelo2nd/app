# Master（管理者用の入口）

2026-11-02作成。管理者（my）が3つの用途別INDEXを行き来しやすくするためのページ。どのメニューからもリンクしない。

- **トークン**：my（app_data）／save（save_data）／family（family_data）の3つを、用途別INDEXと同じキー（`index_pat_token_<データリポジトリ名>`）に保存する。保存しても「現在の用途」（`app_data_repo`）は変えない（切り替えは移動先のINDEXが行う）。
- **開く**：`../index_my/`等へ普通に移動するだけ。移動先のINDEXが自分の用途のトークンを読み込み、各アプリへ引き継ぐ。URLにはトークンを載せない。
- **表示の条件**：公開ページなので開くこと自体は防げない。myのトークンでapp_dataに届くことを確かめたときだけ「開く」を出す（各用途の行は、その用途のトークンも届くときだけ）。
- **圏外（2026-11-27、brain #-105）**：`sw.js`（共通部品`common/sw_core.js`を読む。2026-11-30、#-183。キャッシュ名`master-shell`）が画面と`../index_common/`のCSS・JSを端末に残すので、一度開いた端末なら圏外でも開ける。GitHubに届かない用途は、前回「確認OK」だった結果（localStorageの`master_last_ok`）でリンクを出し、「前回確認OK」と添える。master→index_my→readingと圏外でたどれる（index_save・index_famは対象外）。
- **注意**：saveやfamilyのINDEXを開いたあとにbrain等を直接開くと、トークンが切り替わったままで読み込めない。Masterに戻ってmyを開けば元に戻る。
- **全体マップ（`[MA-MAP]`、2026-12-14、brain #-505。方針：`office/works/261214_オフィスを全体マップに広げる.md`）**：右上の「絵／テキスト」（開くたびテキストで始め、切り替えは覚えない。2026-12-16、brain #-546。それまではlocalStorageの`master_view_mode`、既定は絵）。絵は`index_common/js/modules/map.js`の地図（オフィス＝my・家＝family・ふるさと＝save）と知らせのカード。トークンの行は地図の下の`<details>`にたたむ（myが届かないときは開く）。テキストは今までの画面。各エリアへは`?from=map`を付けて移る（エリアの左上に「全体マップへ」を出すため）。知らせは各用途のトークンで、その用途のデータだけ読む：オフィス＝`app_data/office/portal.json`の未確認の報告書と判断待ちの件数、家＝`family_data`の`kakeibo/`の最後のコミット日、ふるさと＝`save_data`の`diary/`・`opnote/`の最後のコミット日。前回の知らせは`master_map_notices`に残し、圏外で出す。知らせの読み方は`index_common/js/modules/notices.js`（家・ふるさとエリアと共通。2026-12-14、brain #-506で移した）
- キャッシュバスティング：`index.html`と`js/app.js`（import文含む）の`?v=N`を揃える。共通の`storage.js`・`style.css`はindex_commonの値（現在v6）に合わせる。
