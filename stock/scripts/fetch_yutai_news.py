# [ST-YUTAI] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/yutai.md）
"""
株主優待の新設・変更・記念・廃止を、かぶらいふ（楽しい株主優待＆配当）のトップの更新履歴と一覧4ページから毎日読み、
stock_data/stock/yutai_news.csv に足していくスクリプト（2026-12-28、brain #-688）。

手元のPCの定期処理（stock/tools/stock_local.py、StockLocal）が1日1回動かす。月1回の全件の取り直し（fetch_yutai.py）とは別。
- 読むページ（通信は5回だけ。同じドメインへは --wait-seconds（既定1秒）に1回まで）：
  トップ（更新履歴）・yutai_new.html（新設、60日以内）・yutai_change.html（変更、60日以内）・
  yutai_kinen.html（記念・特別）・yutai_haisi.html（廃止、1年以内）
- 一覧の1社ごとに：種類・銘柄コード・名前・発表日・優待の内容・権利確定月・変更の中身（変更の一覧の「変更内容」）・ページのURL
- トップの更新履歴（新設・変更・記念・廃止の札）の会社がどの一覧にも無ければ、yutai.csv のページのURLからコードを引いて足す（中身は空）
- 前の回の行は残す（一覧から消えても記録として持つ）。同じ「種類・コード・発表日」は1行で、初めて見た日（first_seen）は変えない。
  発表日が --keep-days（既定400日）より古い行は消す
- 4ページとも1社も読めなければ、ページの形が変わったとみなし、書かずに終了コード1

出力: --data-dir（stock_data/stock）の yutai_news.csv。中身が変わらなければ書かない（commitを増やさないため）
"""
import argparse
import csv
import html
import re
import sys
import time
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

JST = timezone(timedelta(hours=9))
SITE = "https://www.kabuyutai.com/"
PAGES = [("new", "yutai_new.html"), ("change", "yutai_change.html"), ("kinen", "yutai_kinen.html"),
         ("haisi", "yutai_haisi.html")]
TOP_CLASS = {"sinsetu": "new", "henkou": "change", "kinen": "kinen", "haisi": "haisi"}  # トップの更新履歴の札
COLUMNS = ["kind", "code", "name", "announced", "content", "rights_months", "detail", "source_url", "first_seen"]

BLOCK = re.compile(r'<div class="table_tr[^"]*">(.*?)<!-- ▲ランキング_ブロック -->', re.S)
COMPANY = re.compile(r'<a href="(https://www\.kabuyutai\.com/kobetu/[^"]+)" class="kigyoumei">([^<]*)</a>（([0-9A-Z]{4,5})）')
KAIJI = re.compile(r'<p class="kaiji[^"]*">\s*(\d{1,2})月(\d{1,2})日')
TOP_DAY = re.compile(r"<div>\s*<dt>(\d{1,2})/(\d{1,2})</dt>(.*?)</div>", re.S)
TOP_ITEM = re.compile(r'<dd class="(\w+)"><a href="(https://www\.kabuyutai\.com/kobetu/[^"]+)">([^<]*)</a>')


def text_of(fragment):
    return html.unescape(re.sub(r"<[^>]+>", "", fragment)).strip()


def field(block, label):
    m = re.search(r"<p>【[^】]*" + label + r"】(.*?)</p>", block, re.S)
    return text_of(m.group(1)) if m else ""


def infer_date(month, day, today):
    """「12月28日」に年を付ける。今日より後になるなら前の年（2月29日は、うるう年の側を採る）。"""
    for year in (today.year, today.year - 1, today.year - 2, today.year - 3, today.year - 4):
        try:
            d = date(year, month, day)
        except ValueError:   # 平年の2月29日
            continue
        if d <= today + timedelta(days=1):
            return d
    raise ValueError(f"{month}月{day}日に年を付けられない")


def parse_list(kind, page, today, problems):
    rows = []
    for block in BLOCK.findall(page):
        m = COMPANY.search(block)
        if not m:
            problems.append(f"{kind}：会社名・コードが読めない")
            continue
        k = KAIJI.search(block)
        announced = infer_date(int(k.group(1)), int(k.group(2)), today).isoformat() if k else ""
        months = sorted({int(x) for x in re.findall(r"(\d{1,2})月", field(block, "権利確定月"))})
        details = [text_of(li) for li in re.findall(r"<li[^>]*>(.*?)</li>",
                   (re.search(r'<ol class="henkou_box[^"]*">(.*?)</ol>', block, re.S) or [None, ""])[1], re.S)]
        rows.append({
            "kind": kind, "code": m.group(3), "name": text_of(m.group(2)), "announced": announced,
            "content": field(block, "優待内容"), "rights_months": ";".join(str(x) for x in months),
            "detail": " / ".join(d for d in details if d), "source_url": m.group(1),
        })
    return rows


def parse_top(page, today):
    """トップの更新履歴から (種類, 発表日, URL, 名前) を返す。"""
    i = page.find('id="rireki_list"')
    if i < 0:
        return []
    out = []
    for mo, dy, body in TOP_DAY.findall(page[i:i + 60000]):
        d = infer_date(int(mo), int(dy), today).isoformat()
        for cls, url, name in TOP_ITEM.findall(body):
            if cls in TOP_CLASS:
                out.append((TOP_CLASS[cls], d, url, text_of(name)))
    return out


class Fetcher:
    def __init__(self, wait):
        self.wait, self.last, self.count = wait, 0.0, 0

    def get(self, url):
        gap = self.wait - (time.time() - self.last)
        if gap > 0:
            time.sleep(gap)
        self.count += 1
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read().decode("utf-8", errors="replace")
        finally:
            self.last = time.time()


def read_csv(path):
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def main():
    ap = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    ap.add_argument("--data-dir", default=str(Path(__file__).resolve().parents[3] / "data" / "stock_data" / "stock"))
    ap.add_argument("--wait-seconds", type=float, default=1.0)
    ap.add_argument("--keep-days", type=int, default=400)
    ap.add_argument("--html-dir", default="", help="試験用：ページを取りに行かず、このフォルダの top.html と一覧4つを読む")
    ap.add_argument("--today", default="", help="試験用：今日の日付（YYYY-MM-DD）")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    data_dir = Path(a.data_dir)
    today = date.fromisoformat(a.today) if a.today else datetime.now(JST).date()
    if a.html_dir:
        load = lambda name: (Path(a.html_dir) / name).read_text(encoding="utf-8")
        fetcher = None
    else:
        fetcher = Fetcher(a.wait_seconds)
        load = lambda name: fetcher.get(SITE + ("" if name == "top.html" else name))

    problems, found = [], []
    top = parse_top(load("top.html"), today)
    for kind, name in PAGES:
        rows = parse_list(kind, load(name), today, problems)
        print(f"{name}：{len(rows)}件", flush=True)
        found.extend(rows)
    if not found:
        print("一覧4ページとも1社も読めません（ページの形が変わった可能性）。書きません", file=sys.stderr)
        return 1

    # トップの更新履歴にあってどの一覧にも無い会社は、yutai.csvのURLからコードを引いて足す
    # （トップの札と一覧の種類・日付がずれることがある。例：記念の一覧の会社がトップでは「変更」。一覧にあれば一覧を採る）
    url_code = {r["source_url"]: (r["code"], r["name"]) for r in read_csv(data_dir / "yutai.csv") if r.get("source_url")}
    seen = {r["source_url"] for r in found}
    top_added, top_unknown = 0, []
    for kind, d, url, name in top:
        if url in seen:
            continue
        if url not in url_code:
            top_unknown.append(name)
            continue
        code, _ = url_code[url]
        found.append({"kind": kind, "code": code, "name": name, "announced": d, "content": "", "rights_months": "",
                      "detail": "", "source_url": url})
        seen.add(url)
        top_added += 1

    path = data_dir / "yutai_news.csv"
    old_rows = read_csv(path)
    old = {(r["kind"], r["code"], r["announced"]): r for r in old_rows}
    merged = dict(old)
    for r in found:
        key = (r["kind"], r["code"], r["announced"])
        prev = old.get(key)
        row = dict(r, first_seen=prev["first_seen"] if prev else today.isoformat())
        if prev:   # トップからだけ足した行（中身が空）で、前に一覧から取った中身を消さない
            row = {c: (row[c] if row[c] else prev.get(c, "")) for c in COLUMNS}
        merged[key] = row
    limit = (today - timedelta(days=a.keep_days)).isoformat()
    out = sorted((r for r in merged.values() if (r["announced"] or r["first_seen"]) >= limit),
                 key=lambda r: (r["announced"], r["kind"], r["code"]), reverse=True)
    new_count = sum(1 for k in merged if k not in old)
    print(f"読めた{len(found)}件（トップから足した{top_added}件）・新しく見た{new_count}件・全{len(out)}行・通信{fetcher.count if fetcher else 0}回")
    if top_unknown:
        print(f"トップの更新履歴でコードが分からない会社：{'、'.join(top_unknown[:10])}")
    for p in problems[:10]:
        print(f"読めなかった：{p}")
    if a.dry_run:
        return 0
    if [tuple(r.get(c, "") for c in COLUMNS) for r in out] == [tuple(r.get(c, "") for c in COLUMNS) for r in old_rows]:
        print("変わりなし（書きません）")
        return 0
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(out)
    print(f"書き出し：{path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
