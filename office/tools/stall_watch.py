# [OF-STALL] 機能の記号（資料はoffice/CLAUDE.mdの機能の索引）
"""使用量の上限で止まったままの部署の会話を見つけ、「今日の通知」に出す1行を返す。

2026-12-12 作成（brain #-463、合格の条件：office/works/261212_止まった会話の自動の再開.md）。
- office_status.py（OfficeStatusPush）の常駐から呼ばれる。AIは使わず、PCに残る会話の記録（~/.claude/projects の .jsonl）を読むだけ
- 会話を起こす（続きを送る）ことはしない。PCの定期処理から、Remote Controlで動いている会話へ送る手段が無いため
  （claude -p には send_message が無く、claude --resume は動いている会話の写しを別に作ってしまう。確かめた結果はworkファイル）
- 5時間枠：枠が戻る時刻を過ぎても止まったままなら出す。週の枠など5時間枠以外：止まった時点で出す（自分では戻らないため）
- 止まったまま：本筋（サブエージェントでない）の最後の発言が、上限の文面の合成メッセージであること。その後にご本人や管理部の発言があれば外れる
使い方：python -I -X utf8 stall_watch.py（今の判定を表示するだけ）
"""
import datetime as dt
import json
import re
import sys
import time
from pathlib import Path

PROJECTS = Path.home() / ".claude" / "projects"
PREFIX = "C--Users-fuji1-Desktop-office-"
# 記録のフォルダ（office\<管理名>）→呼び名
DEPTS = {"myself": "秘書", "app": "システム部", "book": "編集部", "research": "情報部", "study": "研究室",
         "lab": "設計部", "idea": "企画部", "ops": "管理部", "assistant": "秘書補佐",
         "blog": "第1事業部"}
CHECK_SEC = 300        # 記録を見直す間隔（秒）
FIVE_HOUR_KEEP_H = 24  # 5時間枠で止まってから、この時間を過ぎたら出さない（片付け忘れの古い会話を出し続けないため）
OTHER_KEEP_H = 8 * 24  # 週の枠など
TAIL_BYTES = 256 * 1024
HEAD_BYTES = 64 * 1024
LIMIT_RE = re.compile(r"hit your (.+?) limit")
RESET_RE = re.compile(r"resets (.+?)(?: \(|$)")
RESUME_TEXT = "枠が戻りました。止まったところから続けてください。頼まれた範囲を超えて新しい作業は始めないでください"


def parse_ts(s):
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone()


def reset_at(when, text):
    """「resets 2:10am」を、止まった時刻より後の最初のその時刻にする。読めなければ5時間後。"""
    m = RESET_RE.search(text)
    if m:
        for fmt in ("%I:%M%p", "%I%p"):
            try:
                t = dt.datetime.strptime(m.group(1).strip().lower(), fmt).time()
            except ValueError:
                continue
            r = when.replace(hour=t.hour, minute=t.minute, second=0, microsecond=0)
            return r if r > when else r + dt.timedelta(days=1)
    return when + dt.timedelta(hours=5)


def _lines(path, tail):
    size = path.stat().st_size
    with open(path, "rb") as f:
        if tail and size > TAIL_BYTES:
            f.seek(size - TAIL_BYTES)
            f.readline()  # 途中から読んだ行は捨てる
        data = f.read(TAIL_BYTES if tail else HEAD_BYTES)
    out = []
    for raw in data.splitlines():
        try:
            out.append(json.loads(raw))
        except ValueError:
            continue
    return out


def _text(msg):
    c = (msg or {}).get("content")
    if isinstance(c, str):
        return c
    if isinstance(c, list):
        return " ".join(x.get("text", "") for x in c if isinstance(x, dict) and x.get("type") == "text")
    return ""


def title_of(path, dept):
    """依頼文の「brain #○○「件名」」から題名を作る。常駐の会話など依頼文が無ければ呼び名だけ。"""
    for d in _lines(path, tail=False):
        if d.get("type") == "user" and not d.get("isSidechain"):
            t = _text(d.get("message"))
            if not t:
                continue
            m = re.search(r"(#-?\d+)(「[^」]{1,30}」)?", t)
            return f"{dept} {m.group(1)}{m.group(2) or ''}" if m else dept
    return dept


def stalled(path):
    """止まったままなら (止まった時刻, 上限の文面)、そうでなければ None。"""
    for d in reversed(_lines(path, tail=True)):
        if d.get("type") not in ("user", "assistant") or d.get("isSidechain"):
            continue
        msg = d.get("message") or {}
        if d["type"] == "assistant" and msg.get("model") == "<synthetic>":
            text = _text(msg)
            if LIMIT_RE.search(text) and "resets" in text:
                return parse_ts(d["timestamp"]), text
        return None
    return None


def scan(now, root=PROJECTS):
    """止まったままの会話の一覧 [{部署, 題名, 種類(5時間/その他), 止まった, 戻る, 文面}]。"""
    out = []
    for name, dept in DEPTS.items():
        folder = root / (PREFIX + name)
        if not folder.is_dir():
            continue
        for path in folder.glob("*.jsonl"):
            try:
                if now.timestamp() - path.stat().st_mtime > OTHER_KEEP_H * 3600:
                    continue
                hit = stalled(path)
                if not hit:
                    continue
                when, text = hit
                five = "5-hour" in LIMIT_RE.search(text).group(1)
                if now - when > dt.timedelta(hours=FIVE_HOUR_KEEP_H if five else OTHER_KEEP_H):
                    continue
                out.append({"部署": dept, "題名": title_of(path, dept), "種類": "5時間" if five else "その他",
                            "止まった": when, "戻る": reset_at(when, text) if five else None, "文面": text})
            except Exception:  # 1件の記録が壊れていても、ほかの会話の見張りを止めない
                continue
    return sorted(out, key=lambda x: x["止まった"])


def notices_of(items, now):
    """今日の通知の行。5時間枠は戻る時刻を過ぎたものだけ、それ以外は止まった時点から出す。"""
    out = []
    five = [x for x in items if x["種類"] == "5時間" and now >= x["戻る"]]
    if five:
        back = max(x["戻る"] for x in five).strftime("%H:%M")
        out.append(f"止まった会話{len(five)}件（{'、'.join(x['題名'] for x in five)}）：5時間枠は{back}に戻りましたが、止まったままです。"
                   f"会話を開き「{RESUME_TEXT}」と送ってください")
    for x in items:
        if x["種類"] == "その他":
            m = RESET_RE.search(x["文面"])
            when = f"（{m.group(1)}に戻る見込み）" if m else ""
            out.append(f"週の枠など5時間枠以外の上限で止まった会話：{x['題名']}{when}。続けるかどうかをご判断ください")
    return out


class Watcher:
    """CHECK_SEC ごとに記録を見直す。常駐の中で1つ作って使い回す。"""

    def __init__(self, root=PROJECTS, clock=None, log=print):
        self.root, self.log = root, log
        self.clock = clock or (lambda: dt.datetime.now().astimezone())
        self.last, self.out = None, []

    def notices(self):
        now = self.clock()
        if self.last is not None and 0 <= (now - self.last).total_seconds() < CHECK_SEC:
            return self.out
        self.last = now
        try:
            self.out = notices_of(scan(now, self.root), now)
        except Exception as e:
            self.log(f"止まった会話の見張り：{type(e).__name__}: {e}")
        return self.out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    t = dt.datetime.now().astimezone()
    items = scan(t)
    for x in items:
        print(x["題名"], x["種類"], x["止まった"].strftime("%m/%d %H:%M"), "→", x["戻る"] and x["戻る"].strftime("%m/%d %H:%M"))
    print("\n".join(notices_of(items, t)) or "（通知なし）")
