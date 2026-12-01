# [OF-STATUS] 機能の記号（資料はoffice/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
"""オフィスの作業風景（officeアプリ）用に、案件の台帳から状態のまとめを作り、GitHub APIで app_data/office/status.json を書く。

2026-11-30 作成（brain #-186、仕様：office/lab/works/261130_オフィスの作業風景アニメーション.md）。
- PCのタスクスケジューラ「OfficeStatusPush」から pythonw.exe -I で --watch 付きで起動され、常駐して
  台帳を WATCH_SEC 秒ごとに見張り、変わったらすぐ書く（2026-12-02、brain #-241。それまでは1分ごとに起動していた）。
  タスクは1分ごとに起動を試み、動いているあいだは重ねて起動しない（落ちても1分以内に立ち直る）
- 共有の作業ツリー（data/app_data）は触らない。GitHub Contents APIでこのファイルだけを書く（他部署のgit操作とぶつからないため）
- 書くのは、まとめに変化があったときと、変化がなくても前回の書き込みから HEARTBEAT_MIN 分たったとき
  （アプリは更新時刻が30分より古いと「PCの更新が止まっています」と出すため、止まっていないことを知らせる）
- session_id は載せない
- トークンは office/ops/.env の OFFICE_STATUS_TOKEN（ご本人が手で入れる。app_dataに書けるもの。gitには入らない）
- 状態の控えとエラーの記録は %LOCALAPPDATA%/office_status/ に置く
使い方：python -I office_status.py [--watch | --dry-run]
  （--watch は常駐して見張る。なしは1回だけ。--dry-run はまとめを表示するだけで書かない）
"""
import base64
import datetime as dt
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

OFFICE = Path(r"C:\Users\fuji1\Desktop\office")
LEDGER_DIR = OFFICE / "ops" / "案件"
ENV_FILE = OFFICE / "ops" / ".env"
STATE_DIR = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "office_status"
STATE_FILE = STATE_DIR / "last.json"
LOG_FILE = STATE_DIR / "error.log"

OWNER, REPO, PATH = "palmelo2nd", "app_data", "office/status.json"
API = f"https://api.github.com/repos/{OWNER}/{REPO}/contents/{PATH}"
HEARTBEAT_MIN = 15
WATCH_SEC = 2  # 台帳を見る間隔（ファイルの日時を見るだけなので軽い）
SHOW = {"送信済み", "待ち", "保留"}  # 区切り・完了は出さない（席は空き）


def now_str():
    return dt.datetime.now().strftime("%Y-%m-%dT%H:%M")


_last_log = None


def log(msg):
    global _last_log
    if msg == _last_log:  # 常駐中は同じエラーを続けて書かない
        return
    _last_log = msg
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    lines = LOG_FILE.read_text(encoding="utf-8").splitlines()[-50:] if LOG_FILE.exists() else []
    lines.append(f"{now_str()} {msg}")
    LOG_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")


def read_token():
    if not ENV_FILE.exists():
        return ""
    for line in ENV_FILE.read_text(encoding="utf-8-sig").splitlines():
        k, _, v = line.partition("=")
        if k.strip() == "OFFICE_STATUS_TOKEN":
            return v.strip().strip('"').strip("'")
    return ""


def build_items():
    items = []
    for f in sorted(LEDGER_DIR.glob("*.json")):
        try:
            led = json.loads(f.read_text(encoding="utf-8"))
        except Exception as e:  # 書きかけの台帳は次の回に読む
            log(f"台帳が読めません {f.name}: {e}")
            continue
        if led.get("状態") in ("完了", "中断"):
            continue
        case, title = led.get("案件", f.stem), led.get("件名", "")
        reqs = led.get("依頼", [])
        live = [r for r in reqs if r.get("状態") in SHOW]
        # 2部署以上の案件は管理部が取りまとめている（受け渡しの残りがあるあいだ席に出す）
        if led.get("管理部") and live:
            items.append({"部署": "管理部", "案件": case, "件名": title, "brain": case,
                          "状態": "取りまとめ", "依頼元": "秘書", "受付": min(r.get("受付", "") for r in reqs)})
        for r in live:
            items.append({"部署": r.get("送り先", ""), "案件": case, "件名": title, "brain": r.get("brain", ""),
                          "状態": r.get("状態", ""), "依頼元": r.get("依頼元", ""), "受付": r.get("受付", "")})
    items.sort(key=lambda x: x["受付"])
    return items


def api(method, token, body=None):
    req = urllib.request.Request(API, method=method, data=json.dumps(body).encode() if body else None, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
        "User-Agent": "office-status", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.loads(res.read().decode())


def remote_sha(token):
    try:
        return api("GET", token)["sha"]
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def push_if_needed():
    """まとめが変わったか、前回から HEARTBEAT_MIN 分たったら書く。"""
    global _last_log
    items = build_items()
    digest = hashlib.sha256(json.dumps(items, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    doc = {"更新": now_str(), "依頼": items}
    text = json.dumps(doc, ensure_ascii=False, indent=1) + "\n"
    state = json.loads(STATE_FILE.read_text(encoding="utf-8")) if STATE_FILE.exists() else {}
    last = state.get("pushed_at")
    if state.get("digest") == digest and last:
        age = dt.datetime.now() - dt.datetime.fromisoformat(last)
        if age < dt.timedelta(minutes=HEARTBEAT_MIN):
            return

    token = read_token()
    if not token:
        log(f"トークンがありません（{ENV_FILE} に OFFICE_STATUS_TOKEN=...）")
        return
    body = {"message": f"office: 状態のまとめ {doc['更新']}",
            "content": base64.b64encode(text.encode("utf-8")).decode()}
    sha = state.get("sha")
    for attempt in range(2):
        if sha:
            body["sha"] = sha
        else:
            body.pop("sha", None)
        try:
            res = api("PUT", token, body)
            break
        except urllib.error.HTTPError as e:
            if attempt == 0 and e.code in (409, 422):  # 控えのshaが古い：取り直して1回だけやり直す
                sha = remote_sha(token)
                continue
            log(f"書き込みに失敗しました（HTTP {e.code}）")
            return
        except Exception as e:
            log(f"書き込みに失敗しました（{e}）")
            return
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps({"digest": digest, "pushed_at": dt.datetime.now().isoformat(timespec="seconds"),
                                      "sha": res["content"]["sha"]}), encoding="utf-8")
    _last_log = None  # 書けたら、次に同じエラーが出たときもまた記録する


def ledger_stamp():
    """台帳フォルダの各ファイルの名前・更新日時・大きさ（変化の見張り用）。"""
    try:
        return tuple(sorted((f.name, f.stat().st_mtime_ns, f.stat().st_size) for f in LEDGER_DIR.glob("*.json")))
    except OSError:
        return None


def watch():
    """常駐して台帳を見張る。変化を見たら、次の回（書きかけを避けるため WATCH_SEC 秒後）にまとめて書く。"""
    stamp, pending, last_check = ledger_stamp(), True, 0.0
    while True:
        cur = ledger_stamp()
        if cur != stamp:
            stamp, pending = cur, True  # まだ書き途中かもしれないので、もう1回待つ
        elif pending or time.monotonic() - last_check >= 60:  # 生存の書き込みの確認は1分ごと
            pending, last_check = False, time.monotonic()
            try:
                push_if_needed()
            except Exception as e:
                log(f"書き込みに失敗しました（{type(e).__name__}: {e}）")
        time.sleep(WATCH_SEC)


def main():
    if "--dry-run" in sys.argv:
        sys.stdout.reconfigure(encoding="utf-8")
        print(json.dumps({"更新": now_str(), "依頼": build_items()}, ensure_ascii=False, indent=1))
    elif "--watch" in sys.argv:
        watch()
    else:
        push_if_needed()


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"止まりました（{type(e).__name__}: {e}）")
