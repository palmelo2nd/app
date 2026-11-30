# [OF-STATUS] 機能の記号（資料はoffice/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
"""オフィスの作業風景（officeアプリ）用に、案件の台帳から状態のまとめを作り、GitHub APIで app_data/office/status.json を書く。

2026-11-30 作成（brain #-186、仕様：office/lab/works/261130_オフィスの作業風景アニメーション.md）。
- PCのタスクスケジューラ「OfficeStatusPush」から1分ごとに pythonw.exe -I で起動される（登録は register_task.ps1）
- 共有の作業ツリー（data/app_data）は触らない。GitHub Contents APIでこのファイルだけを書く（他部署のgit操作とぶつからないため）
- 書くのは、まとめに変化があったときと、変化がなくても前回の書き込みから HEARTBEAT_MIN 分たったとき
  （アプリは更新時刻が30分より古いと「PCの更新が止まっています」と出すため、止まっていないことを知らせる）
- session_id は載せない
- トークンは office/ops/.env の OFFICE_STATUS_TOKEN（ご本人が手で入れる。app_dataに書けるもの。gitには入らない）
- 状態の控えとエラーの記録は %LOCALAPPDATA%/office_status/ に置く
使い方：python -I office_status.py [--dry-run]（--dry-run はまとめを表示するだけで書かない）
"""
import base64
import datetime as dt
import hashlib
import json
import os
import sys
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
SHOW = {"送信済み", "待ち", "保留"}  # 区切り・完了は出さない（席は空き）


def now_str():
    return dt.datetime.now().strftime("%Y-%m-%dT%H:%M")


def log(msg):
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


def main():
    items = build_items()
    digest = hashlib.sha256(json.dumps(items, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    doc = {"更新": now_str(), "依頼": items}
    text = json.dumps(doc, ensure_ascii=False, indent=1) + "\n"
    if "--dry-run" in sys.argv:
        sys.stdout.reconfigure(encoding="utf-8")
        print(text)
        return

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


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"止まりました（{type(e).__name__}: {e}）")
