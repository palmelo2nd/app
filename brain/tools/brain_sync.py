# [BR-PCSYNC] 機能の記号（資料はbrain/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
"""brainの定期同期：app_data（共有の作業ツリー）のローカルcommitを、5分おきにGitHubとpull・pushする。

2026-11-30 作成（brain #-187、仕様：office/lab/works/261128_brainの同期の切り替え.md の決定事項）。
- PCのタスクスケジューラ「BrainSync」から5分おきに pythonw.exe -I で起動される（登録は register_task.ps1）
- AI（秘書・各部署）はbrain/data.mdをcommitだけし、pushはこの処理に任せる
- 流れ：fetch → 先行だけならpush／遅れだけなら早送り／両方なら、別の作業ツリー（%LOCALAPPDATA%/brain_sync/wt）で
  ローカルのコミットをGitHubの最新の上に1つずつ積み直す。brain/data.mdは、アプリと同じタスク単位の3者マージ
  （app/code/brain/js/modules/merge.js の mergeMainData と同じ規則）で合わせる。積み直せたらpushし、
  共有の作業ツリーを `git reset --keep` で新しい先頭に移す（ほかの部署の未コミットの変更は残る）
- 同じタスクを両方で直していた・ほかのファイルがぶつかった・JSONが壊れていたときは、pushを止める。
  共有の作業ツリーには触らない（別の作業ツリーで試すので、元に戻すものがない）。通知ファイルに書き、トーストで知らせる
- 走らない条件：AIの書き込み中の印（app_data/.git/brain-writing.lock、30分より古いものは無視）がある／
  brain/data.mdに未コミットの変更がある／gitの操作（rebase・merge・cherry-pick・index.lock）が途中／mainにいない
- 走っている間は app_data/.git/brain-sync.running を置く（AIはこれがあれば少し待ってから書く）
- 続けて FAIL_NOTIFY 回失敗したら（ネットにつながらないなど）通知する。直ったら通知ファイルに「解消」を書く
- 状態の控え・記録・通知は %LOCALAPPDATA%/brain_sync/ に置く（state.json・sync.log・通知.md）
使い方：python -I brain_sync.py [--dry-run]（--dry-run は判定と積み直しの試しだけで、pushも作業ツリーの移動もしない）
"""
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

REPO = Path(os.environ.get("BRAIN_SYNC_REPO") or r"C:\Users\fuji1\Desktop\office\app\data\app_data")  # 試験用に差し替えられる
GIT_DIR = REPO / ".git"
BRAIN = "brain/data.md"
BRANCH = "main"
WRITE_LOCK = GIT_DIR / "brain-writing.lock"
RUNNING = GIT_DIR / "brain-sync.running"
LOCK_STALE_MIN = 30
FAIL_NOTIFY = 3
SKIP_NOTIFY = 6

STATE_DIR = Path(os.environ.get("BRAIN_SYNC_STATE") or Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "brain_sync")
STATE_FILE = STATE_DIR / "state.json"
LOG_FILE = STATE_DIR / "sync.log"
NOTICE_FILE = STATE_DIR / "通知.md"
WT = STATE_DIR / "wt"

MAIN_COLUMNS = ["ID", "システム", "タイトル", "内容", "作成日時", "更新日時", "カテゴリ", "ステータス", "優先度",
                "開始予定", "終了予定", "完了日", "見積時間", "実績時間", "親ID"]
DRY = "--dry-run" in sys.argv


class Stop(Exception):
    """pushを止めて知らせる（同じタスクのぶつかりなど、人の判断が要るもの）。"""


class Retry(Exception):
    """今回は見送る（次の回にやり直す）。続けば失敗として数える。"""


def now_str():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M")


def log(msg):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    lines = LOG_FILE.read_text(encoding="utf-8").splitlines()[-300:] if LOG_FILE.exists() else []
    lines.append(f"{now_str()} {msg}")
    LOG_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")
    if DRY:
        print(msg)


def git(*args, cwd=REPO, check=True):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_EDITOR="true")
    r = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True, text=True, encoding="utf-8",
                       errors="replace", env=env, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if check and r.returncode != 0:
        raise Retry(f"git {' '.join(args)}: {(r.stderr or r.stdout).strip()[:300]}")
    return r


def git_bytes(*args, cwd=REPO):
    r = subprocess.run(["git", *args], cwd=str(cwd), capture_output=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return r.returncode, r.stdout


# ===== brain/data.md の読み書き（app/code/brain/js/modules/dataModel.js と同じ形） =====

def normalize_row(row):
    out = {c: row.get(c, "") if row.get(c) is not None else "" for c in MAIN_COLUMNS}
    for k, v in row.items():
        if k not in out:
            out[k] = v
    for k, v in out.items():
        if isinstance(v, str) and "\r" in v:
            out[k] = re.sub(r"\r+\n", "\n", v).replace("\r", "\n")
    sys_v = out["システム"]
    if isinstance(sys_v, str) and sys_v.strip().startswith("{"):
        try:
            out["システム"] = json.loads(sys_v)
        except ValueError:
            pass
    return out


def compact_row(row):
    out = {}
    for k, v in normalize_row(row).items():
        if v == "" or v is None or (isinstance(v, dict) and not v):
            continue
        out[k] = v
    return out


def rows_equal(a, b):
    if a is None or b is None:
        return a is b
    return json.dumps(compact_row(a), ensure_ascii=False) == json.dumps(compact_row(b), ensure_ascii=False)


def parse_brain(text, label):
    m = re.match(r"^---\r?\n([\s\S]*?)\r?\n---", text)
    if not m:
        raise Stop(f"{label}のbrain/data.mdに先頭の---がありません")
    try:
        d = json.loads(m.group(1))
    except ValueError as e:
        raise Stop(f"{label}のbrain/data.mdのJSONが壊れています（{e}）")
    return d.get("mainData", []), d.get("masterData", [])


def stringify_brain(main, master):
    payload = json.dumps({"mainData": [compact_row(r) for r in main], "masterData": master},
                         ensure_ascii=False, indent=2)
    return f"---\n{payload}\n---\n\n# タスク一覧\n"


def merge_brain(base_text, local_text, remote_text):
    """タスク単位の3者マージ（merge.js の mergeMainData と同じ規則）。ぶつかりがあれば Stop。"""
    b_main, b_master = parse_brain(base_text, "元")
    l_main, l_master = parse_brain(local_text, "ローカル")
    r_main, r_master = parse_brain(remote_text, "GitHub")
    bm = {str(r.get("ID")): r for r in b_main}
    lm = {str(r.get("ID")): r for r in l_main}
    rm = {str(r.get("ID")): r for r in r_main}
    merged, conflicts, seen = [], [], set()
    for rid in [*bm, *lm, *rm]:
        if rid in seen:
            continue
        seen.add(rid)
        base, local, remote = bm.get(rid), lm.get(rid), rm.get(rid)
        lc, rc = not rows_equal(base, local), not rows_equal(base, remote)
        if not lc and not rc:
            if local is not None:
                merged.append(local)
        elif lc and not rc:
            if local is not None:
                merged.append(local)
        elif rc and not lc:
            if remote is not None:
                merged.append(remote)
        elif local is not None and remote is not None and rows_equal(local, remote):
            merged.append(local)
        elif local is None and remote is None:
            pass
        else:
            title = (local or remote or base or {}).get("タイトル", "")
            conflicts.append(f"#{rid} {title}")
    js = lambda x: json.dumps(x, ensure_ascii=False, sort_keys=True)
    if js(l_master) == js(r_master) or js(l_master) == js(b_master):
        master = r_master
    elif js(r_master) == js(b_master):
        master = l_master
    else:
        conflicts.append("masterData（カテゴリ・ステータス等の設定）")
    if conflicts:
        raise Stop("同じタスクをAIとアプリの両方で直しています：" + "、".join(conflicts))
    return stringify_brain(merged, master)


def show(rev, cwd=REPO):
    code, out = git_bytes("show", f"{rev}:{BRAIN}", cwd=cwd)
    return out.decode("utf-8") if code == 0 else None


# ===== 状態・通知 =====

def load_state():
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_state(st):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")


def notify(title, body):
    """通知ファイルに追記し、Windowsのトーストで知らせる。"""
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    old = NOTICE_FILE.read_text(encoding="utf-8") if NOTICE_FILE.exists() else "# brainの定期同期の通知（新しいものが上）\n"
    head, _, rest = old.partition("\n")
    NOTICE_FILE.write_text(f"{head}\n\n## {now_str()} {title}\n{body}\n{rest}", encoding="utf-8")
    log(f"通知：{title}：{body}")
    if DRY:
        return
    ps = ("[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]|Out-Null;"
          "$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent(1);"
          "$t=$x.GetElementsByTagName('text');"
          f"$t.Item(0).AppendChild($x.CreateTextNode('brain同期：{title}'))|Out-Null;"
          "$n=[Windows.UI.Notifications.ToastNotification]::new($x);"
          "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier("
          "'{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show($n)")
    try:
        subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, timeout=30,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:
        pass


# ===== 同期 =====

def preconditions():
    if WRITE_LOCK.exists():
        age = (time.time() - WRITE_LOCK.stat().st_mtime) / 60
        if age < LOCK_STALE_MIN:
            return "AIの書き込み中"
        log(f"書き込み中の印が{age:.0f}分前のまま残っています（無視して進めます）")
    for name in ("index.lock", "rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"):
        if (GIT_DIR / name).exists():
            return f"gitの操作が途中（{name}）"
    br = git("symbolic-ref", "--short", "-q", "HEAD", check=False).stdout.strip()
    if br != BRANCH:
        return f"{BRANCH}ではない（{br or '切り離し'}）"
    if git("status", "--porcelain", "--", BRAIN).stdout.strip():
        return "brain/data.mdに未コミットの変更"
    return None


def rebuild(local_head, remote_head):
    """別の作業ツリーで、ローカルのコミットをGitHubの最新の上に積み直す。新しい先頭を返す。"""
    git("worktree", "prune", check=False)
    if WT.exists():
        git("worktree", "remove", "--force", str(WT), check=False)
        shutil.rmtree(WT, ignore_errors=True)
    git("worktree", "add", "--detach", str(WT), remote_head)
    try:
        commits = git("rev-list", "--reverse", f"{remote_head}..{local_head}").stdout.split()
        for c in commits:
            if len(git("rev-list", "--parents", "-n", "1", c).stdout.split()) > 2:
                continue  # マージコミットは積まない（中身は親のコミットで積まれる）
            r = git("cherry-pick", "--no-commit", c, cwd=WT, check=False)
            unmerged = set(git("diff", "--name-only", "--diff-filter=U", cwd=WT).stdout.split())
            touched = git("diff-tree", "--no-commit-id", "--name-only", "-r", c).stdout.split()
            if unmerged - {BRAIN}:
                raise Stop("brain以外のファイルがぶつかりました：" + "、".join(sorted(unmerged - {BRAIN}))
                           + f"（コミット {c[:9]}）")
            if r.returncode != 0 and not unmerged:
                raise Retry(f"cherry-pick {c[:9]}: {(r.stderr or r.stdout).strip()[:300]}")
            if BRAIN in touched:
                base, local = show(f"{c}^"), show(c)
                remote = show("HEAD", cwd=WT)
                if local is None:  # このコミットでbrainを消した（想定外）
                    raise Stop(f"コミット {c[:9]} がbrain/data.mdを消しています")
                text = local if base is None or remote is None else merge_brain(base, local, remote)
                (WT / BRAIN).write_bytes(text.encode("utf-8"))
                git("add", "--", BRAIN, cwd=WT)
            if git("diff", "--cached", "--quiet", cwd=WT, check=False).returncode == 0:
                git("reset", "-q", "--hard", "HEAD", cwd=WT)
                continue  # GitHub側に同じ変更が入っている
            git("commit", "-q", "--no-verify", "-C", c, cwd=WT)
        new_head = git("rev-parse", "HEAD", cwd=WT).stdout.strip()
        text = show(new_head, cwd=WT)
        if text is not None:
            parse_brain(text, "積み直した後")
        return new_head
    finally:
        git("cherry-pick", "--abort", cwd=WT, check=False)
        git("worktree", "remove", "--force", str(WT), check=False)
        shutil.rmtree(WT, ignore_errors=True)
        git("worktree", "prune", check=False)


def move_worktree(old_head, new_head):
    """共有の作業ツリーを新しい先頭へ動かす。動かしてよいときだけ（作業中の変更が重なれば見送る）。"""
    if git("rev-parse", "HEAD").stdout.strip() != old_head:
        log("同期中に新しいコミットが入ったので、作業ツリーの移動は次の回に回します")
        return False
    if preconditions():
        log("同期中に書き込みが始まったので、作業ツリーの移動は次の回に回します")
        return False
    if git("rev-parse", "HEAD").stdout.strip() != old_head:  # preconditionsのgit statusの間に入ったcommitも拾う
        log("同期中に新しいコミットが入ったので、作業ツリーの移動は次の回に回します")
        return False
    r = git("reset", "-q", "--keep", new_head, check=False)
    if r.returncode != 0:
        raise Retry("作業ツリーの移動を見送りました（未コミットの変更と重なるファイルがあります）："
                    + (r.stderr or r.stdout).strip()[:300])
    # 確かめてからresetまでのわずかな間にcommitが入ると、そのcommitがmainから外れる（2026-12-28 11:45に起きた。brain #-697）。
    # resetの直前のmainをreflogで見て、old_headでなければ、外れたcommitを控えの参照に残し、resetの前に戻す
    before = reset_from(new_head)
    if before is None or before == old_head:
        return True
    ref = f"refs/brain-sync/rescue/{dt.datetime.now().strftime('%Y%m%d-%H%M%S')}"
    git("update-ref", ref, before, check=False)
    back = None
    if git("rev-parse", "HEAD").stdout.strip() == new_head:
        back = git("reset", "-q", "--keep", before, check=False)
    if back is not None and back.returncode == 0:
        log(f"作業ツリーの移動とcommit（{before[:9]}）が重なったので、移動の前に戻しました（控え：{ref}）。次の回に積み直します")
        return False
    notify("commitが外れた可能性があります",
           f"作業ツリーの移動とcommitが重なりました。外れたcommitは {ref}（{before[:9]}）に残しています。"
           f"app_dataで `git cherry-pick {old_head[:9]}..{before[:9]}` で拾い直してください。")
    return False


def reset_from(new_head):
    """mainのreflogから、new_headへのreset（このプロセスが今したもの）の直前の値を返す。見つからなければNone。"""
    path = GIT_DIR / "logs" / "refs" / "heads" / BRANCH
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()[-50:]
    except OSError:
        return None
    for line in reversed(lines):
        head, _, msg = line.partition("\t")
        parts = head.split(" ")
        if len(parts) >= 2 and parts[1] == new_head and msg.startswith("reset: moving to"):
            return parts[0]
    return None


def sync():
    why = preconditions()
    if why:
        log(f"見送り：{why}")
        return "skip"
    git("fetch", "-q", "origin", BRANCH)
    local = git("rev-parse", "HEAD").stdout.strip()
    remote = git("rev-parse", f"origin/{BRANCH}").stdout.strip()
    if local == remote:
        return "same"
    ahead = int(git("rev-list", "--count", f"{remote}..{local}").stdout)
    behind = int(git("rev-list", "--count", f"{local}..{remote}").stdout)
    if behind == 0:
        if not DRY:
            git("push", "-q", "origin", f"HEAD:{BRANCH}")
        log(f"push：{ahead}件")
        return "push"
    if ahead == 0:
        if not DRY:
            move_worktree(local, remote)
        log(f"取り込み：{behind}件")
        return "pull"
    new_head = rebuild(local, remote)
    if DRY:
        log(f"試し：積み直しできます（ローカル{ahead}件・GitHub{behind}件）")
        return "rebuild"
    if new_head != remote:
        r = git("push", "-q", "origin", f"{new_head}:{BRANCH}", check=False)
        if r.returncode != 0:
            raise Retry("push失敗（GitHub側が先に進んだ可能性。次の回にやり直します）：" + r.stderr.strip()[:200])
    git("fetch", "-q", "origin", BRANCH)
    move_worktree(local, new_head)
    log(f"積み直してpush：ローカル{ahead}件・GitHub{behind}件")
    return "rebuild"


def main():
    st = load_state()
    if RUNNING.exists() and time.time() - RUNNING.stat().st_mtime < 10 * 60:
        return
    if not DRY:
        RUNNING.write_text(now_str(), encoding="utf-8")
    try:
        result = sync()
        if result == "skip":  # 見送りは成功にも失敗にも数えない。30分続いたら一度だけ知らせる（書き込みの印の消し忘れ・commit忘れ）
            st["skips"] = st.get("skips", 0) + 1
            if st["skips"] == SKIP_NOTIFY:
                notify("30分見送りが続いています", "理由は sync.log の最後の行を見てください（brain/data.mdのcommit忘れ・書き込み中の印の消し忘れ・gitの操作の途中など）。")
            return
        st["skips"] = 0
        if st.get("fails", 0) >= FAIL_NOTIFY or st.get("stopped"):
            notify("解消", "同期が元どおり動きました。")
        st.update(fails=0, stopped="", last_ok=now_str(), last=result)
    except Stop as e:
        key = str(e)
        if st.get("stopped") != key:
            notify("pushを止めました", f"{e}\n共有の作業ツリーはそのままです。秘書が app_data で `git pull --rebase` して"
                   f"brain/data.mdを直し、pushしてください（判断が要るものだけご本人に確認）。直れば次の回から元どおり動きます。")
        st.update(stopped=key, last="stop")
    except Exception as e:  # Retry・ネットの不通・想定外のエラー
        st["fails"] = st.get("fails", 0) + 1
        st["last"] = "fail"
        log(f"失敗（{st['fails']}回目）：{e}")
        if st["fails"] == FAIL_NOTIFY:
            notify("続けて失敗しています", f"{FAIL_NOTIFY}回続けて同期できませんでした。最後のエラー：{e}")
    finally:
        if not DRY:
            RUNNING.unlink(missing_ok=True)
        save_state(st)


if __name__ == "__main__":
    main()
