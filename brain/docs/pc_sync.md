# [BR-PCSYNC] PCの定期同期（BrainSync）

brainのCLAUDE.mdから切り出した機能別の資料（2026-12-01、brain #-223）。関係するコードの冒頭コメントにも同じ記号`[BR-PCSYNC]`がある。

### PCの定期同期（2026-11-30、brain #-187）
- `tools/brain_sync.py`をタスクスケジューラ「BrainSync」が5分おきに動かす（登録は`tools/register_task.ps1`）。app_data（共有の作業ツリー）のローカルcommitをfetchして、先行ならpush、遅れなら早送り、両方なら別の作業ツリー（`%LOCALAPPDATA%/brain_sync/wt`）でGitHubの最新の上に積み直してpushし、共有の作業ツリーを`git reset --keep`で動かす。brain/data.mdは`merge.js`の`mergeMainData`と同じタスク単位の3者マージで合わせる（Python版。`dataModel.js`の`normalizeMainRow`・`compactMainRow`・`stringifyMarkdown`と同じ形で書く。**これらの規則を変えたら`brain_sync.py`も合わせる**）
- 同じタスクを両方で直した・brain以外のファイルがぶつかった・JSONが壊れているときはpushを止め、共有の作業ツリーには触らない。`%LOCALAPPDATA%/brain_sync/通知.md`に書いてトーストを出す。3回続けて失敗・30分続けて見送りでも知らせる。記録は同じ場所の`sync.log`・`state.json`
- 走らない条件：`app_data/.git/brain-writing.lock`（AIの書き込み中の印。30分より古いものは無視）／brain/data.mdに未コミットの変更／gitの操作の途中／main以外。走っている間は`app_data/.git/brain-sync.running`を置く
- 作業ツリーの移動とcommitの重なり（2026-12-29、brain #-697）：HEADを確かめてから`reset --keep`までの間にほかの部署のcommitが入ると、そのcommitがmainから外れる（2026-12-28 11:45に起きた）。resetの直前にHEADをもう一度確かめ、reset後はmainのreflog（`reset: moving to <新しい先頭>`の行の元の値）を見て、元の先頭でなければ外れたcommitを`refs/brain-sync/rescue/<日時>`に残し、resetの前へ戻す（次の回に積み直す）。戻す間にさらにcommitが入っていたら戻さず通知する（`git cherry-pick`で拾い直す）
- 試験：`BRAIN_SYNC_REPO`・`BRAIN_SYNC_STATE`で作業ツリーと控えの場所を差し替えられる。`--dry-run`は判定と積み直しの試しだけ
