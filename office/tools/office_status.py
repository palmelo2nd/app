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
2026-12-02 追加（brain #-254、仕様：同じworkの「決定事項（第2段）」）：作業のポータル用に app_data/office/portal.json も書く。
- 中身：天気（myself/temp/morning_prep/<yymmdd>_天気.md の本文）・チャレンジ（myself/39challenge/2026-2027.csv の直近7日と累計pt）・
  やりたいこと（schedule.py --yaritai の出力）・判断待ち（台帳で「保留」「確認待ち」の依頼と、各部署のworkファイルで現在地の状態がご本人待ちのもの）
- 1分ごとに作り直し、中身が変わったときだけ書く（status.json のような生存の書き込みはしない）
2026-12-03 追加（brain #-292）：今日の通知（[OF-NOTICE]。定期の要実施・2時のgitの点検・曜日の定例・d02の入力待ち・月曜の情報収集）と、
  チャレンジの設定数（d03の目標一覧の項目数）も載せる
2026-12-11 追加（brain #-461）：今日の通知に、定期処理の見張り（[OF-TASKWATCH]、task_watch.py）を足す
2026-12-12 追加（brain #-463）：今日の通知に、上限で止まったままの会話（[OF-STALL]、stall_watch.py）を足す
2026-12-13 追加（brain #-469）：ポータルに未確認の報告書（app_data/docs/report の「確認：未確認」）を載せる。未決ボックスの赤い数字はこの件数
使い方：python -I office_status.py [--watch | --dry-run]
  （--watch は常駐して見張る。なしは1回だけ。--dry-run はまとめを表示するだけで書かない）
"""
import base64
import csv
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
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
PORTAL_PATH = "office/portal.json"
PORTAL_STATE_FILE = STATE_DIR / "last_portal.json"
WEATHER_DIR = OFFICE / "myself" / "temp" / "morning_prep"
CHALLENGE_CSV = OFFICE / "myself" / "39challenge" / "2026-2027.csv"
SCHEDULE_PY = OFFICE / "myself" / ".claude" / "skills" / "morning-weather" / "auto" / "schedule.py"
PERIODIC_PY = OFFICE / "myself" / "39challenge" / "periodic_status.py"
THEMES_MD = OFFICE / "research" / ".claude" / "skills" / "info-collect" / "themes.md"
INVENTORY_L04 = OFFICE / "app" / "data" / "book_data" / "l04_スキルと記憶の棚卸し.enc"
D03_FILE = OFFICE / "app" / "data" / "app_data" / "reading" / "02_dream" / "d03_習慣チャレンジ.md"
CHALLENGE_DAYS = 7
# workファイルの置き場所（共通のwork-fileスキルの表）。部署の呼び名・フォルダ・探す形
D02_FILE = OFFICE / "app" / "data" / "app_data" / "reading" / "02_dream" / "d02_お金の目標と実績.md"
SCORE_CSV = OFFICE / "app" / "data" / "app_data" / "stock" / "score_history.csv"
RESEARCH_DIR = OFFICE / "research" / "調査"
# ご本人への報告書（handoffスキルの「ご本人への報告書」。名前が「_」で始まるものはreadingに載らないので数えない）
REPORT_DIR = OFFICE / "app" / "data" / "app_data" / "docs" / "report"
REPLY_STALE_MIN = 30  # 報告書の返信がこの分数を過ぎても対応待ちなら、届け損ねとして通知に出す（brain #-620）
# 2026-12-06（brain #-373）：#-354で未完了のworkを全部署共有のoffice/works/に集めた。部署は現在地の「担当：<呼び名>」から取る
# （部署が空の行）。lab/works・myself/worksには完了済みだけが残るが、古い置き場として読み続ける
WORK_DIRS = [("", OFFICE / "works", "*.md"),
             ("設計部", OFFICE / "lab" / "works", "*.md"),
             ("システム部", OFFICE / "app" / "data" / "app_data" / "docs", "*/*.md"),
             ("情報部", OFFICE / "research" / "調査", "*.md"),
             ("秘書", OFFICE / "myself" / "works", "*.md")]
HEARTBEAT_MIN = 15
PORTAL_SEC = 60  # ポータルを作り直す間隔（秒）
WATCH_SEC = 2  # 台帳を見る間隔（ファイルの日時を見るだけなので軽い）
SHOW = {"送信済み", "待ち", "保留", "確認待ち"}  # 区切り・完了は出さない（席は空き）。確認待ちは2026-12-06、brain #-353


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


def api(method, token, body=None, path=PATH):
    url = f"https://api.github.com/repos/{OWNER}/{REPO}/contents/{path}"
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body else None, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
        "User-Agent": "office-status", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.loads(res.read().decode())


def remote_sha(token, path=PATH):
    try:
        return api("GET", token, path=path)["sha"]
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def build_cleanup():
    """[OF-PORTAL] 秘書の片付けの確認待ち：台帳の状態が「完了」で、`片付け`の欄が空の文字列の案件。
    欄そのものがない台帳（2026-12-02より前に作ったもの）は片付け済みとみなして数えない（ops/CLAUDE.mdの台帳の形）。"""
    out = []
    for f in sorted(LEDGER_DIR.glob("*.json")):
        try:
            led = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        if led.get("状態") == "完了" and led.get("片付け", None) == "":
            done = max((r.get("完了") or "" for r in led.get("依頼", [])), default="")
            out.append({"案件": led.get("案件", f.stem), "件名": led.get("件名", ""), "完了": done})
    out.sort(key=lambda x: x["完了"])
    return out


def build_secretary():
    """[OF-ASK] 秘書の今の会話のid：台帳の`秘書`欄のうち、受付（依頼の受付のいちばん新しいもの）がいちばん新しい台帳のもの。
    アプリの「秘書の会話を開く」が https://claude.ai/code/<id> を開くのに使う（無ければ空。論点17の案B、brain #-267）。"""
    best = ("", "")
    for f in LEDGER_DIR.glob("*.json"):
        try:
            led = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        sid = led.get("秘書") or ""
        if not sid:
            continue
        got = max((r.get("受付") or "" for r in led.get("依頼", [])), default="")
        if got > best[0]:
            best = (got, sid)
    return best[1]


def build_status():
    return {"依頼": build_items(), "片付け待ち": build_cleanup(), "秘書": build_secretary()}


def push_if_needed():
    """まとめが変わったか、前回から HEARTBEAT_MIN 分たったら書く。"""
    body = build_status()
    digest = hashlib.sha256(json.dumps(body, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    doc = {"更新": now_str(), **body}
    text = json.dumps(doc, ensure_ascii=False, indent=1) + "\n"
    state = json.loads(STATE_FILE.read_text(encoding="utf-8")) if STATE_FILE.exists() else {}
    last = state.get("pushed_at")
    if state.get("digest") == digest and last:
        age = dt.datetime.now() - dt.datetime.fromisoformat(last)
        if age < dt.timedelta(minutes=HEARTBEAT_MIN):
            return

    res = put_file(PATH, text, state.get("sha"), f"office: 状態のまとめ {doc['更新']}")
    if res is None:
        return
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps({"digest": digest, "pushed_at": dt.datetime.now().isoformat(timespec="seconds"),
                                      "sha": res["content"]["sha"]}), encoding="utf-8")


def put_file(path, text, sha, message):
    """GitHub Contents APIで1ファイルを書く。成功したら応答を、だめなら None を返す（理由は error.log へ）。"""
    global _last_log
    token = read_token()
    if not token:
        log(f"トークンがありません（{ENV_FILE} に OFFICE_STATUS_TOKEN=...）")
        return None
    body = {"message": message, "content": base64.b64encode(text.encode("utf-8")).decode()}
    for attempt in range(2):
        if sha:
            body["sha"] = sha
        else:
            body.pop("sha", None)
        try:
            res = api("PUT", token, body, path=path)
            break
        except urllib.error.HTTPError as e:
            if attempt == 0 and e.code in (409, 422):  # 控えのshaが古い：取り直して1回だけやり直す
                sha = remote_sha(token, path)
                continue
            log(f"{path} の書き込みに失敗しました（HTTP {e.code}）")
            return None
        except Exception as e:
            log(f"{path} の書き込みに失敗しました（{e}）")
            return None
    _last_log = None  # 書けたら、次に同じエラーが出たときもまた記録する
    return res


# ===== [OF-PORTAL] 作業のポータル（portal.json。2026-12-02、brain #-254） =====

def read_text(path, limit=None):
    try:
        with open(path, encoding="utf-8-sig") as f:
            return f.read() if limit is None else "".join(f.readline() for _ in range(limit))
    except OSError:
        return None


def build_weather():
    """その日の天気のファイル（無ければいちばん新しいもの）の本文。先頭の<!-- auto ... -->は外す。"""
    files = sorted(WEATHER_DIR.glob("*_天気.md"))
    if not files:
        return None
    f = files[-1]
    lines = [l for l in (read_text(f) or "").splitlines() if not (l.startswith("<!--") and l.rstrip().endswith("-->"))]
    ymd = f.name[:6]
    return {"日付": f"20{ymd[:2]}-{ymd[2:4]}-{ymd[4:6]}", "本文": "\n".join(lines).strip()}


def build_challenge():
    """チャレンジの直近の記録（新しい順）。値は 1＝できた／0＝できなかった／-＝対象外／空＝未記入（CSVのまま）。"""
    text = read_text(CHALLENGE_CSV)
    if not text:
        return None
    rows = list(csv.reader(text.splitlines()))
    if len(rows) < 2:
        return None
    head = rows[0]
    try:
        i_total, i_add, i_memo = head.index("累計pt"), head.index("追加pt"), head.index("メモ")
    except ValueError:
        log("チャレンジのCSVに累計pt・追加pt・メモの列がありません")
        return None
    recs = []
    for r in rows[1:]:
        if not r or not r[0]:
            continue
        r = r + [""] * (len(head) - len(r))
        recs.append({"日付": r[0], "値": r[1:i_total], "累計pt": r[i_total], "追加pt": r[i_add], "メモ": r[i_memo]})
    total = next(((x["累計pt"], x["日付"]) for x in reversed(recs) if x["累計pt"]), ("", ""))
    return {"項目": head[1:i_total], "記録": recs[-CHALLENGE_DAYS:][::-1], "累計pt": total[0], "累計の日付": total[1]}


def build_yaritai():
    """schedule.py --yaritai の出力（「やりたいこと」の答えの形のMarkdown）。"""
    try:
        res = subprocess.run([sys.executable, "-I", "-X", "utf8", str(SCHEDULE_PY), "--yaritai"],
                             capture_output=True, timeout=60, cwd=str(SCHEDULE_PY.parent),
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception as e:
        log(f"schedule.py が動きません（{e}）")
        return None
    if res.returncode != 0:
        log(f"schedule.py が失敗しました（{res.stderr.decode('utf-8', 'replace').strip()[-200:]}）")
        return None
    return res.stdout.decode("utf-8", "replace").replace(chr(13) + chr(10), chr(10)).strip()  # Windowsの改行をそろえる


def work_waiting():
    """workファイルで、現在地の状態がご本人待ち（「待ち」と「本人」を含み、完了でない）のもの。"""
    out = []
    for dept, base, pattern in WORK_DIRS:
        for f in sorted(base.glob(pattern)):
            lines = (read_text(f, 20) or "").splitlines()
            state_line = next((l.split("：", 1)[1] for l in lines if l.startswith("- 状態：")), "")
            state = state_line.split("｜")[0].strip()
            if not state or state.startswith("完了") or "待ち" not in state or "本人" not in state:
                continue  # 札の継続・定期も「待ち」を含まないので出さない
            who = re.search(r"担当：([^｜\s]+)", state_line)
            dept = who.group(1) if who else (dept or "未定")
            title = next((l[2:].strip() for l in lines if l.startswith("# ")), f.stem)
            m = re.search(r"#-?\d+", next((l for l in lines if l.startswith("- brain：")), ""))
            upd = re.search(r"更新：(\d{4}-\d{2}-\d{2})", "\n".join(lines))
            out.append({"種類": "work", "部署": dept, "案件": m.group(0) if m else "", "件名": title,
                        "待ち": state, "ファイル": f.relative_to(OFFICE).as_posix(), "更新": upd.group(1) if upd else ""})
    return out


def ledger_on_hold():
    """台帳で「保留」「確認待ち」の依頼（その部署の会話がご本人の答え・確認を待っている）。
    確認待ち＝対話の依頼で、ご本人と話さないまま作業を終えたもの（2026-12-06、brain #-352・#-353）。"""
    out = []
    for f in sorted(LEDGER_DIR.glob("*.json")):
        try:
            led = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        if led.get("状態") in ("完了", "中断"):
            continue
        for r in led.get("依頼", []):
            st = r.get("状態")
            if st in ("保留", "確認待ち"):
                why = "保留（ご本人への質問など）" if st == "保留" else "確認待ち（ご本人がその会話で確かめる）"
                out.append({"種類": st, "部署": r.get("送り先", ""), "案件": led.get("案件", f.stem),
                            "件名": led.get("件名", ""), "待ち": f"{r.get('送り先', '')}の会話で{why}",
                            "brain": r.get("brain", ""), "更新": (r.get("受付") or "")[:10]})
    return out


def unconfirmed_reports():
    """未決ボックスの赤い数字（2026-12-13、brain #-469）：ご本人がまだ確認していない報告書。
    「確認：」の行が「未確認」のもの（行が無いものも未確認。readingのreportStatus.jsのpageStatusと同じ見方）。
    共有の作業ツリーの写しを読むだけなので、readingのボタンで変えた分は、BrainSyncのpull（5分ほど）のあとに減る。新しい順。"""
    out = []
    for f in sorted(REPORT_DIR.glob("*.md"), reverse=True):
        if f.name.startswith("_"):
            continue
        lines = (read_text(f) or "").splitlines()  # readingと同じく全体で最初の「確認：」を見る
        head = chr(10).join(lines)
        m = re.search(r"確認：\s*(未確認|保留|承認|却下)", head)
        if m and m.group(1) != "未確認":
            continue
        title = next((l[2:].strip() for l in lines if l.startswith("# ")), f.stem)
        field = lambda k: (re.search(k + r"：\s*([^｜\n]+)", head) or [None, ""])[1].strip()
        dept = field("部署")
        if dept and title.startswith(dept + "："):
            title = title[len(dept) + 1:]  # 1行目の「<呼び名>：」は部署の欄と重なるので外す
        out.append({"件名": title, "部署": dept, "日付": field("日付"), "brain": field("brain"),
                    "ファイル": f.relative_to(OFFICE).as_posix()})
    return out


def strip_tags(html):
    t = re.sub(r"<[^>]+>", "", html)
    return t.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&").strip()


def build_money():
    """お金の実績（2026-12-02、brain #-265）。dreamのd02「現在地」の最初の判定の表を行ごとそのまま（行は決め打ちしない）と、
    stockのscore_history.csvの最新の行の配当総額・達成率。d02は共有の作業ツリーの写しを読むだけ（pullはしない）。"""
    out = {}
    text = read_text(D02_FILE)
    if text:
        try:
            meta = json.loads(re.split(r"^---\s*$", text, maxsplit=2, flags=re.M)[1])  # 先頭の---と次の行頭の---のあいだのJSON
            page = next(p for p in meta.get("pageData", []) if p.get("表示ページ") == "現在地")
            body = page.get("本文", "")
            head = re.search(r"^##\s+(.*判定.*)$", body, re.M)
            table = re.search(r"<table.*?</table>", body[head.start() if head else 0:], re.S)
            if table:
                rows = [[strip_tags(c) for c in re.findall(r"<t[hd][^>]*>(.*?)</t[hd]>", tr, re.S)]
                        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", table.group(0), re.S)]
                out["判定"] = {"見出し": head.group(1).strip() if head else "", "表": [r for r in rows if r]}
        except Exception as e:
            log(f"d02の判定の表が読めません（{type(e).__name__}: {e}）")
    text = read_text(SCORE_CSV)
    if text:
        rows = [r for r in csv.DictReader(text.splitlines()) if r.get("recorded_at")]
        if rows:
            r = rows[-1]
            try:
                out["配当"] = {"日付": r["recorded_at"][:10], "配当総額": int(float(r["total_dividend"])),
                              "達成率": float(r["achievement_rate"]), "条件": r.get("note", "")}
            except (KeyError, ValueError) as e:
                log(f"score_history.csvの最新の行が読めません（{e}）")
    return out or None


def build_shelf():
    """本棚の調べ物（2026-12-02、brain #-265）：情報部の調査ファイルのうち、ご本人がまだ見ていないもの。
    札の確かめ方（chousaスキルの「状態の札」に合わせてそろえた）：現在地の「- 状態：」が「仮登録」か「完了」で始まり、
    「確認済み」を含まないもの。進行中・待ちは調べ途中なので出さない。状態の行のない古いファイルも出さない。"""
    out = []
    for f in sorted(RESEARCH_DIR.glob("*.md")):
        lines = (read_text(f, 20) or "").splitlines()
        state = next((l.split("：", 1)[1] for l in lines if l.startswith("- 状態：")), "").split("｜")[0].strip()
        if not state or "確認済み" in state or not (state.startswith("仮登録") or state.startswith("完了")):
            continue
        title = next((l[2:].strip() for l in lines if l.startswith("# ")), f.stem)
        out.append({"件名": title, "日付": f.name[:10], "状態": state, "ファイル": f.relative_to(OFFICE).as_posix()})
    return {"調べ物": out[::-1]}


def challenge_count():
    """チャレンジの設定数：dreamのd03「目標一覧」の進捗ログで、行頭が丸数字の項目の数（2026-12-03、brain #-292）。"""
    text = read_text(D03_FILE)
    if not text:
        return None
    try:
        meta = json.loads(re.split(r"^---\s*$", text, maxsplit=2, flags=re.M)[1])
        body = next(p for p in meta.get("pageData", []) if p.get("表示ページ") == "目標一覧").get("本文", "")
    except Exception as e:
        log(f"d03の目標一覧が読めません（{type(e).__name__}: {e}）")
        return None
    return len(re.findall(r"^- [①-⑳㉑-㉟㊱-㊿]", body, re.M))


# ===== [OF-NOTICE] 今日の通知（2026-12-03、brain #-292。仕様：lab/works/261203_おはようをオフィスで見る.md の論点3） =====
# 秘書のおはようの「今日の通知」（morning-weatherスキルの手順8）のうち、PCで分かるものを載せる。
# 残った会話・アプリからの依頼・やりたいことの昇格検討は載せない（了承が要るので会話のおはようで出す）。
# 1件＝{"種類": 定期・git・定例・d02・情報収集, "本文": 一行}。

def prep_file(name):
    """今日の2時の下書き（temp/morning_prep/<yymmdd>_<name>.md）。無ければ None（前の日のものは使わない）。"""
    return read_text(WEATHER_DIR / f"{dt.date.today():%y%m%d}_{name}.md")


def md_section(text, heading_start):
    """「## <heading_start>…」の下の箇条書きの行（次の##まで）。"""
    out, on = [], False
    for l in text.splitlines():
        if l.startswith("## "):
            on = l[3:].startswith(heading_start)
        elif on and l.startswith("- "):
            out.append(l[2:].strip())
    return out


def notice_periodic():
    """定期の項目で「要実施」のもの。CSVから今計算する（報告後すぐ消えるように）。動かなければ2時の下書きを読む。"""
    text = None
    try:
        res = subprocess.run([sys.executable, "-I", "-X", "utf8", str(PERIODIC_PY)], capture_output=True, timeout=30,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if res.returncode == 0:
            text = res.stdout.decode("utf-8", "replace")
        else:
            log(f"periodic_status.py が失敗しました（{res.stderr.decode('utf-8', 'replace').strip()[-200:]}）")
    except Exception as e:
        log(f"periodic_status.py が動きません（{e}）")
    text = text or prep_file("periodic") or ""
    return [{"種類": "定期", "本文": l[2:].strip()} for l in text.splitlines() if l.startswith("- ") and "：要実施" in l]


def notice_git():
    """2時のpushし忘れの点検で「問題なし」以外の行。brain同期は最新の1行だけ見て、解消していれば出さない。"""
    text = prep_file("git")
    if not text:
        return []
    out, sync_seen = [], False
    for l in text.splitlines():
        if not l.startswith("- ") or l.strip() == "- 問題なし":
            continue
        body = l[2:].strip()
        if body.startswith("brain同期："):
            if sync_seen:
                continue
            sync_seen = True  # 新しい順に並んでいるので最初の行が最新
            if "解消" in body:
                continue
        out.append({"種類": "git", "本文": body})
    return out


def csv_done_today(col_prefix):
    text = read_text(CHALLENGE_CSV) or ""
    rows = list(csv.reader(text.splitlines()))
    if not rows:
        return False
    i = next((j for j, h in enumerate(rows[0]) if h.startswith(col_prefix)), None)
    today = dt.date.today().isoformat()
    return i is not None and any(r and r[0] == today and len(r) > i and r[i] == "1" for r in rows[1:])


_inventory_cache = {}


def inventory_done_today():
    """火曜の棚卸しの済み（2026-12-07から。それまでは月曜）：bookのl04（暗号化）の最新ページの日付が今日か。inventory_prep.pyの調べ方を使う。
    l04の更新日時が変わらないうちは調べ直さない（復号を毎分しないため）。"""
    try:
        key = (dt.date.today(), INVENTORY_L04.stat().st_mtime)
    except OSError:
        return None
    if key not in _inventory_cache:
        try:
            if str(SCHEDULE_PY.parent) not in sys.path:
                sys.path.insert(0, str(SCHEDULE_PY.parent))
            import inventory_prep
            _inventory_cache.clear()
            _inventory_cache[key] = inventory_prep.last_used("skill-inventory")[0] == dt.date.today().isoformat()
        except Exception as e:
            log(f"棚卸しの済みを調べられません（{type(e).__name__}: {e}）")
            return None
    return _inventory_cache[key]


def notice_routine():
    """曜日の定例（2026-12-07から。brain #-338、lab「秘書の振り返り系を平日に割り振る」）：
    月＝情報収集／火＝棚卸し／水＝週のフォロー・昇格検討／木＝振返（済みでも出す）／金＝企画の日。土日は出さない。"""
    wd = dt.date.today().weekday()
    mark = lambda b: "不明" if b is None else ("済み" if b else "未実施")
    if wd == 0:
        dates = re.findall(r"\| (\d{4}-\d{2}-\d{2}) \| [^|]*\|\s*$", read_text(THEMES_MD) or "", re.M)
        info = (max(dates) == dt.date.today().isoformat()) if dates else None
        out = [{"種類": "定例", "本文": f"月曜の定例：情報収集{mark(info)}"}]
        if info is False:
            out.append({"種類": "定例", "本文": "情報収集は情報部で「今週の情報収集更新」とお声がけください"})
        return out
    if wd == 1:
        inv = inventory_done_today()
        out = [{"種類": "定例", "本文": f"火曜の定例：棚卸し{mark(inv)}"}]
        if inv is False:
            out.append({"種類": "定例", "本文": "棚卸しは秘書で「棚卸し」とお声がけください" + ("（月初の点検も）" if dt.date.today().day <= 7 else "")})
        return out
    if wd == 2:
        return [{"種類": "定例", "本文": "水曜の定例：週のフォロー（止まったタスク・work・保留の会話）とやりたいことの昇格検討。秘書のおはようでどうぞ"}]
    if wd == 3:
        return [{"種類": "定例", "本文": f"木曜の定例：振返{mark(csv_done_today('⑳'))}"}]
    if wd == 4:
        return [{"種類": "定例", "本文": "今日は企画の日です。企画部で構想の見直しと、週の枠の残りでバッファの作業をどうぞ（リセットは日曜7時）"}]
    return []


def notice_d02():
    """毎月1日のd02の下準備：入力の状況の表で「未」のもの。そろっていれば作り直せると出す。"""
    text = prep_file("d02")
    if not text:
        return []
    m = re.search(r"# (\d{4})-(\d{2})分", text)
    month = f"{int(m.group(2))}月分の" if m else ""
    missing = [c[0].split("（")[0] for c in (
        [x.strip() for x in l.strip().strip("|").split("|")] for l in text.splitlines() if l.startswith("|"))
        if len(c) >= 2 and c[1] == "未"]
    body = f"{month}d02は{'・'.join(missing)}の入力待ちでございます" if missing else f"{month}d02を作り直せます（入力がそろっています）"
    return [{"種類": "d02", "本文": body}]


def notice_info():
    """月曜のYouTube・ブログの情報収集の結果（weekly_auto.pyの下書き）。"""
    text = prep_file("情報収集")
    if not text:
        return []
    out = []
    videos = [v for v in md_section(text, "載せた動画") if v != "なし"]
    for v in videos:
        out.append({"種類": "情報収集", "本文": f"載せた動画・記事：{v}"})
    if videos:
        out.append({"種類": "情報収集", "本文": "お読みになって確かめたら、情報部で【仮】を外してテーマの最終要約に反映できます"})
    for h in ("追う人の表の見直し候補", "追うブログの表の見直し候補"):
        for v in md_section(text, h):
            out.append({"種類": "情報収集", "本文": f"{h}：{v}（了承いただければ情報部がfollow.mdを直します）"})
    for v in md_section(text, "失敗・メモ"):
        out.append({"種類": "情報収集", "本文": f"失敗・メモ：{v}"})
    for v in md_section(text, "同期"):
        if "失敗" in v:
            out.append({"種類": "情報収集", "本文": f"同期：{v}"})
    return out


def notice_news():
    """月曜のニュースの定期収集の結果（weekly_news.pyの下書き、brain #-411）。種類は情報収集にまとめる。"""
    text = prep_file("ニュース")
    if not text:
        return []
    out = []
    pages = [v for v in md_section(text, "載せたページ") if v != "なし"]
    for v in pages:
        out.append({"種類": "情報収集", "本文": f"ニュース：{v}"})
    if pages:
        out.append({"種類": "情報収集", "本文": "お読みになって確かめたら、情報部で【仮】を外し、趣味ハブの候補を反映できます"})
    for v in md_section(text, "失敗・メモ"):
        out.append({"種類": "情報収集", "本文": f"ニュースの失敗・メモ：{v}"})
    for v in md_section(text, "同期"):
        if "push済み" not in v:
            out.append({"種類": "情報収集", "本文": f"ニュースの同期：{v}"})
    return out


def notice_report_genre():
    """[OF-NOTICE] 報告書の「ジャンル：」の書き忘れ・一覧に無いジャンル（2026-12-14、brain #-500。決まりは handoff の「ご本人への報告書」）。
    報告書アプリ（app/code/report）ではこれらが「その他」のジャンルに入る（2026-12-22、brain #-618。それまではreadingの「その他」の章）。秘書が見て、書いた部署へ直しを頼む。"""
    path = REPORT_DIR / "_ジャンル一覧.md"
    genres = {l[2:].strip() for l in (read_text(path) or "").splitlines() if l.startswith("- ")}
    out = []
    for f in sorted(REPORT_DIR.glob("*.md"), reverse=True):
        if f.name.startswith("_"):
            continue
        m = re.search(r"^(?:- )?ジャンル：\s*([^｜\n]+)", read_text(f) or "", re.M)
        g = m.group(1).strip() if m else ""
        if g in genres:
            continue
        why = f"ジャンル「{g}」が一覧に無い" if g else "「ジャンル：」の行が無い"
        out.append({"種類": "報告書", "本文": f"{f.stem}：{why}（報告書アプリで「その他」になる。書いた部署へ直しを頼む）"})
    return out


def notice_report_replies():
    """[OF-NOTICE] 報告書へのご本人の返信で、届いていないかもしれないもの（2026-12-22、brain #-618。#-620で届け損ねだけに絞った）。
    報告書アプリで書いた返信は、報告書の末尾の「## やりとり」に「### 1｜ご本人｜yyyy-mm-dd HH:MM｜対応待ち」の形で入る。
    届けるのは管理部の見張り（ops/tools/report_watch.py）で、部署は始めたら札を対応中にする（handoffの「報告書への返信」）。
    ここには、返信の日時とファイルの更新（pull・やり直し）の新しいほうから30分を過ぎても対応待ちのままのものだけを出す。"""
    out = []
    limit = dt.datetime.now() - dt.timedelta(minutes=REPLY_STALE_MIN)
    for f in sorted(REPORT_DIR.glob("*.md"), reverse=True):
        if f.name.startswith("_"):
            continue
        parts = f.stem.split("_")
        dept = parts[1] if len(parts) > 2 else ""
        try:
            mtime = dt.datetime.fromtimestamp(f.stat().st_mtime)
        except OSError:
            continue
        for m in re.finditer(r"^### (\d+(?:-\d+)*)｜ご本人｜([^｜\n]+)｜対応待ち\s*$", read_text(f) or "", re.M):
            when = m.group(2).strip()
            try:
                since = max(dt.datetime.strptime(when, "%Y-%m-%d %H:%M"), mtime)
            except ValueError:
                since = mtime
            if since > limit:
                continue
            out.append({"種類": "報告書の返信", "本文": f"{f.stem}：返信#{m.group(1)}（{when}）が{REPLY_STALE_MIN}分を過ぎても対応待ち。{dept or '書いた部署'}へ届いていないかもしれない（管理部の見張りを確かめる）"})
    return out


_task_watcher = None


def notice_tasks():
    """[OF-TASKWATCH] 止まっている定期処理（brain #-461）。対象の表と判定は task_watch.py。"""
    global _task_watcher
    if _task_watcher is None:
        here = str(Path(__file__).resolve().parent)
        if here not in sys.path:  # -I で動かすと、このフォルダが探す先に入らない
            sys.path.insert(0, here)
        import task_watch
        _task_watcher = task_watch.Watcher(log=log)
    return [{"種類": "定期処理", "本文": x} for x in _task_watcher.notices()]


_stall_watcher = None


def notice_stalls():
    """[OF-STALL] 使用量の上限で止まったままの会話（brain #-463）。判定は stall_watch.py。"""
    global _stall_watcher
    if _stall_watcher is None:
        here = str(Path(__file__).resolve().parent)
        if here not in sys.path:
            sys.path.insert(0, here)
        import stall_watch
        _stall_watcher = stall_watch.Watcher(log=log)
    return [{"種類": "会話", "本文": x} for x in _stall_watcher.notices()]


def build_notice():
    out = []
    for f in (notice_tasks, notice_stalls, notice_routine, notice_periodic, notice_git, notice_d02, notice_info, notice_news, notice_report_genre, notice_report_replies):
        try:
            out += f()
        except Exception as e:
            log(f"今日の通知の{f.__name__}が失敗しました（{type(e).__name__}: {e}）")
    return {"日付": dt.date.today().isoformat(), "一覧": out}


def build_portal():
    ch = build_challenge()
    if ch is not None:
        ch["設定数"] = challenge_count()
    return {"天気": build_weather(), "チャレンジ": ch, "今日の通知": build_notice(), "やりたいこと": build_yaritai(),
            "判断待ち": ledger_on_hold() + work_waiting(),
            "未確認の報告書": unconfirmed_reports(), "お金": build_money(), "本棚": build_shelf()}


def push_portal_if_needed():
    """ポータルの中身が変わったときだけ書く。"""
    body = build_portal()
    digest = hashlib.sha256(json.dumps(body, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    state = json.loads(PORTAL_STATE_FILE.read_text(encoding="utf-8")) if PORTAL_STATE_FILE.exists() else {}
    if state.get("digest") == digest:
        return
    doc = {"更新": now_str(), **body}
    text = json.dumps(doc, ensure_ascii=False, indent=1) + "\n"
    res = put_file(PORTAL_PATH, text, state.get("sha"), f"office: ポータル {doc['更新']}")
    if res is None:
        return
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    PORTAL_STATE_FILE.write_text(json.dumps({"digest": digest, "sha": res["content"]["sha"]}), encoding="utf-8")


def ledger_stamp():
    """台帳フォルダの各ファイルの名前・更新日時・大きさ（変化の見張り用）。"""
    try:
        return tuple(sorted((f.name, f.stat().st_mtime_ns, f.stat().st_size) for f in LEDGER_DIR.glob("*.json")))
    except OSError:
        return None


def watch():
    """常駐して台帳を見張る。変化を見たら、次の回（書きかけを避けるため WATCH_SEC 秒後）にまとめて書く。"""
    stamp, pending, last_check, last_portal = ledger_stamp(), True, 0.0, -PORTAL_SEC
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
        if time.monotonic() - last_portal >= PORTAL_SEC:  # ポータルは1分ごとに作り直す（変わったときだけ書く）
            last_portal = time.monotonic()
            try:
                push_portal_if_needed()
            except Exception as e:
                log(f"ポータルの書き込みに失敗しました（{type(e).__name__}: {e}）")
        time.sleep(WATCH_SEC)


def main():
    if "--dry-run" in sys.argv:
        sys.stdout.reconfigure(encoding="utf-8")
        print(json.dumps({"更新": now_str(), **build_status()}, ensure_ascii=False, indent=1))
        print(json.dumps(build_portal(), ensure_ascii=False, indent=1))
    elif "--watch" in sys.argv:
        watch()
    else:
        push_if_needed()
        push_portal_if_needed()


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"止まりました（{type(e).__name__}: {e}）")
