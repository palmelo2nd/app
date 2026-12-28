# [KB-RECEIPT] 機能の記号（資料はkakeibo/CLAUDE.mdの機能の索引、docs/receipt.md）
"""家計簿のレシートの読み取り（PCの定期処理）。2026-12-07、brain #219。計画書：app_data/docs/kakeibo/261207_家計簿アプリ第2段.md

- タスクスケジューラ「KakeiboReceipt」から1分ごとに pythonw.exe -I で起動される（登録は register_task.ps1）
- 流れ：family_data（手元の写し）を git pull → receipts/inbox に、結果（receipts/results/<id>.json）の無い画像が
  無ければ終わり（Claudeを使わない）→ あれば1分待ってもう一度 pull（続けて撮った分をまとめる）→
  画像を作業用のフォルダに写し、`claude -p --model sonnet`（道具はReadだけ）を1回起こしてまとめて読む →
  結果を receipts/results/<id>.json に書いて commit・push
- 画像は消さない（アプリが確認のあとに画像と結果を消す）。結果のある画像は次から読まない
- 1枚の写真に複数のレシートが写っていれば、レシートごとに分けて結果の「レシート」に並べる（2026-12-09、brain #-423）
- 同じ画像で3回続けて失敗したら、「読み取れませんでした」の結果を書く（アプリで手入力に切り替えられるように）
- 二重起動を防ぐ印・記録は %LOCALAPPDATA%/kakeibo_receipt/（running・state.json・receipt.log・work/）
使い方：python -I receipt_worker.py [--now]（--now は1分待たずにすぐ読む。試すとき用）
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

REPO = Path(os.environ.get("KAKEIBO_REPO") or r"C:\Users\fuji1\Desktop\office\app\data\family_data")
INBOX = "kakeibo/receipts/inbox"
RESULTS = "kakeibo/receipts/results"
CATS = "kakeibo/categories.json"
BRANCH = "main"
STATE_DIR = Path(os.environ.get("KAKEIBO_RECEIPT_STATE") or Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "kakeibo_receipt")
RUNNING = STATE_DIR / "running"
STATE_FILE = STATE_DIR / "state.json"
LOG_FILE = STATE_DIR / "receipt.log"
WORK = STATE_DIR / "work"
RUNNING_STALE_MIN = 15
GATHER_SEC = 60
MAX_FAIL = 3
CLAUDE_TIMEOUT = 600
NOW = "--now" in sys.argv
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
IMAGE_RE = re.compile(r"^([\w-]+)\.(jpe?g|png|webp)$", re.I)


def now_str(fmt="%Y-%m-%d %H:%M:%S"):
    return dt.datetime.now().strftime(fmt)


def log(msg):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    lines = LOG_FILE.read_text(encoding="utf-8").splitlines()[-300:] if LOG_FILE.exists() else []
    lines.append(f"{now_str()} {msg}")
    LOG_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")
    if sys.stdout:
        try:
            print(msg)
        except Exception:
            pass


def git(*args, check=True):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GIT_EDITOR="true")
    r = subprocess.run(["git", *args], cwd=str(REPO), capture_output=True, text=True, encoding="utf-8",
                       errors="replace", env=env, creationflags=NO_WINDOW)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {(r.stderr or r.stdout).strip()[:300]}")
    return r


def pull():
    git("pull", "--rebase", "--autostash", "-q", "origin", BRANCH)


def waiting_images():
    """結果の無い画像（id → パス）"""
    inbox, results = REPO / INBOX, REPO / RESULTS
    if not inbox.is_dir():
        return {}
    done = {p.stem for p in results.glob("*.json")} if results.is_dir() else set()
    out = {}
    for p in sorted(inbox.iterdir()):
        m = IMAGE_RE.match(p.name)
        if m and m.group(1) not in done:
            out[m.group(1)] = p
    return out


def load_state():
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {"fails": {}}


def save_state(state):
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")


def categories():
    try:
        data = json.loads((REPO / CATS).read_text(encoding="utf-8"))
        return {k: [c["name"] for c in v] for k, v in data.items()}
    except Exception:
        return {"支出": ["食費", "外食費", "日用品", "その他"], "収入": ["その他"]}


def build_prompt(files, cats):
    names = "\n".join(f"- {f.name}" for f in files)
    return f"""このフォルダにあるレシートの画像を、Readで1枚ずつ見て、家計簿の明細の案を作ってください。
1枚の画像に複数のレシートが写っていることがあります。そのときは撮り直しを求めず、写っているレシートを1枚ずつ
（左から右、上から下の順に）分けて読み取ってください。

画像：
{names}

家計簿の科目（この中から選ぶ。合うものが無ければ「その他」）：
- 支出：{"、".join(cats.get("支出", []))}
- 収入：{"、".join(cats.get("収入", []))}

各レシートについて、次を読み取ってください。
- 日付（YYYY-MM-DD。年が無ければ今年 {now_str("%Y")} 年）、お店の名前、支払った合計（税込・値引き後、円の整数）
- 品目：名前・金額（そのレシートでの税込の実額。値引きは差し引く）・科目
- 明細案：品目を科目ごとにまとめた明細。各科目の金額の和が、支払った合計とちょうど同じになるようにする
  （外税・値引き・端数は、金額の大きい科目に寄せて合わせる）。メモはお店の名前。区分は「支出」、種別は「日常」
- 科目の選び方：
  - 旅行先で買ったもの（空港・ホテル・旅館・観光地・サービスエリア・駅の土産物店などのお店、またはレシートの住所が
    旅先とわかるもの）は、食べ物・日用品など中身にかかわらず、全部を科目「旅行」の明細1件にまとめ、種別は「一時」にする。
    品目の科目も「旅行」にし、「注意」に「旅行先と判断（<決め手。例：那覇空港>）」と書く
  - 家は奈良県と大阪府にある。お店の名前・住所・電話番号（市外局番）・店名の地名から、奈良県と大阪府以外の
    都道府県のお店とわかれば旅行先とする（例：千歳・那覇・羽田の空港の店、他県の駅や店）。
    都道府県がわからないお店は旅行先にしない（2026-12-28、ご本人指定）
  - 1枚のレシートに食費・日用品など複数の科目が混ざるときは、品目ごとに科目を分ける。品目の一部が読み取りにくいときは、
    読めなかった分の金額を、読めた品目のうち金額の多い科目に足す（読めない品目のために「その他」を作らない）
- 読めなかったところ・自信の無いところは「注意」に短く書く（無ければ空の文字列）
- 品目が小さくて読めないときも、日付・お店・合計が読めれば、合計の全額を一番ありそうな科目（読めた品目があれば、その中で金額の多い科目）1件にした明細案を作り、
  「注意」に「品目は読めませんでした」と書く
- 1枚の画像に写ったレシートどうしや、ほかの画像のレシートと同じもの（日付・お店・合計が同じ）は、両方に残したうえで「注意」に書く
- レシートでない画像・読めない画像は、レシートを空の配列にして、画像の「注意」に理由を書く

答えは次のJSONだけを返してください（前後に文章を付けない）。画像のファイル名（拡張子を除く）をidにし、
画像1枚につき1つ、その画像に写っているレシートを「レシート」に並べます。
{{"images": [{{"id": "…", "注意": "",
  "レシート": [{{"日付": "YYYY-MM-DD", "お店": "…", "合計": 0,
    "品目": [{{"名前": "…", "金額": 0, "科目": "…"}}],
    "明細案": [{{"日付": "YYYY-MM-DD", "区分": "支出", "科目": "…", "メモ": "…", "金額": 0, "種別": "日常"}}],
    "注意": ""}}]}}]}}
"""


def find_claude():
    for name in ("claude.cmd", "claude.exe", "claude"):
        p = shutil.which(name)
        if p:
            return p
    p = Path(os.environ.get("APPDATA", "")) / "npm" / "claude.cmd"
    return str(p) if p.exists() else "claude"


def extract_json(text):
    text = text.strip()
    m = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    if m:
        text = m.group(1)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < 0:
        raise ValueError("JSONが見つかりません")
    return json.loads(text[start:end + 1])


def read_with_claude(images):
    """画像（id → パス）をまとめて読み、id → 結果の辞書を返す"""
    if WORK.exists():
        shutil.rmtree(WORK, ignore_errors=True)
    WORK.mkdir(parents=True, exist_ok=True)
    files = []
    for rid, src in images.items():
        dst = WORK / src.name
        shutil.copyfile(src, dst)
        files.append(dst)
    # 指示は標準入力で渡す（claude.cmd経由だと、引数の改行で指示が切れるため）
    cmd = [find_claude(), "-p", "--model", "sonnet",
           "--tools", "Read", "--allowedTools", "Read", "--output-format", "json",
           "--strict-mcp-config", "--no-session-persistence"]
    r = subprocess.run(cmd, cwd=str(WORK), capture_output=True, text=True, encoding="utf-8", errors="replace",
                       timeout=CLAUDE_TIMEOUT, creationflags=NO_WINDOW, input=build_prompt(files, categories()))
    if r.returncode != 0 or not r.stdout.strip():
        raise RuntimeError(f"claude（{r.returncode}）: {(r.stderr or r.stdout).strip()[:300]}")
    outer = json.loads(r.stdout)
    if outer.get("is_error"):
        raise RuntimeError(f"claude: {str(outer.get('result'))[:300]}")
    cost = outer.get("total_cost_usd")
    log(f"claude 完了（{len(files)}枚、{outer.get('duration_ms', 0) // 1000}秒、目安{cost}ドル）")
    data = extract_json(outer.get("result") or "")
    return {str(x.get("id")): x for x in data.get("images", data.get("receipts", []))}


def num(v):
    try:
        return int(round(float(str(v).replace(",", "").replace("円", ""))))
    except Exception:
        return 0


def normalize_receipt(raw):
    """レシート1枚の形をそろえ、明細案の和と合計が合うかを確かめる"""
    date = str(raw.get("日付") or "")
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", date):
        date = now_str("%Y-%m-%d")
    shop = str(raw.get("お店") or "")
    rows = []
    for x in raw.get("明細案") or []:
        amount = num(x.get("金額"))
        if amount <= 0:
            continue
        rows.append({"日付": str(x.get("日付") or date) if re.match(r"^\d{4}-\d{2}-\d{2}$", str(x.get("日付") or "")) else date,
                     "区分": "収入" if x.get("区分") == "収入" else "支出", "科目": str(x.get("科目") or "その他"),
                     "メモ": str(x.get("メモ") or shop), "金額": amount, "種別": "一時" if x.get("種別") == "一時" else "日常"})
    total = num(raw.get("合計"))
    note = str(raw.get("注意") or "")
    if rows and total and sum(r["金額"] for r in rows) != total:
        note = (note + " " if note else "") + f"明細案の和（{sum(r['金額'] for r in rows):,}円）が合計（{total:,}円）と合いません"
    return {"日付": date, "お店": shop, "合計": total,
            "品目": [{"名前": str(i.get("名前") or ""), "金額": num(i.get("金額")), "科目": str(i.get("科目") or "")}
                    for i in raw.get("品目") or []],
            "明細案": rows, "注意": note}


def normalize(rid, raw):
    """画像1枚の結果：{id, レシート: [...], 注意, 読み取り日時}（2026-12-09、brain #-423で1枚に複数のレシートへ）
    古い形（画像1枚＝レシート1枚で、日付などが直下にある）が返ってきても、レシート1枚として包む"""
    receipts = raw.get("レシート")
    if isinstance(receipts, list):
        note = str(raw.get("注意") or "")
    else:
        receipts, note = [raw], ""
    return {"id": rid, "レシート": [normalize_receipt(x) for x in receipts if isinstance(x, dict)],
            "注意": note, "読み取り日時": now_str()}


def write_results(results):
    out = REPO / RESULTS
    out.mkdir(parents=True, exist_ok=True)
    paths = []
    for rid, res in results.items():
        p = out / f"{rid}.json"
        p.write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        paths.append(f"{RESULTS}/{rid}.json")
    git("add", "--", *paths)
    git("commit", "-q", "-m", f"kakeibo: レシートの読み取り結果 {len(paths)}件", "--", *paths)
    for attempt in range(4):
        try:
            pull()
            git("push", "-q", "origin", BRANCH)
            return
        except RuntimeError as e:
            if attempt == 3:
                raise
            log(f"push やり直し：{e}")
            time.sleep(5 * (attempt + 1))


def main():
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    if RUNNING.exists() and time.time() - RUNNING.stat().st_mtime < RUNNING_STALE_MIN * 60:
        return
    RUNNING.write_text(now_str(), encoding="utf-8")
    try:
        pull()
        if not waiting_images():
            return
        if not NOW:
            time.sleep(GATHER_SEC)
            pull()
        images = waiting_images()
        if not images:
            return
        log(f"読み取り開始：{', '.join(images)}")
        state = load_state()
        fails = state.setdefault("fails", {})
        try:
            got = read_with_claude(images)
            error = None
        except Exception as e:
            got, error = {}, str(e)
            log(f"読み取り失敗：{error}")
        results = {}
        for rid in images:
            if rid in got:
                results[rid] = normalize(rid, got[rid])
                fails.pop(rid, None)
            else:
                fails[rid] = fails.get(rid, 0) + 1
                if fails[rid] >= MAX_FAIL:
                    results[rid] = {"id": rid, "レシート": [],
                                    "注意": f"読み取れませんでした（{error or '結果にありません'}）。手で入力してください",
                                    "読み取り日時": now_str()}
                    fails.pop(rid, None)
        save_state(state)
        if results:
            write_results(results)
            log(f"結果を書きました：{', '.join(results)}")
    except Exception as e:
        log(f"エラー：{e}")
    finally:
        RUNNING.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
