# [ST-YUTAI] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/yutai.md）
"""
株主優待の一覧（優待のある上場銘柄すべて）を、優待情報サイト「かぶらいふ（楽しい株主優待＆配当）」の
権利確定月別の一覧から取り、stock_data/stock/yutai.csv に書くスクリプト（2026-12-17、brain #-602。
決定事項は office/works/261217_stockの優待DB.md）。

手元のPCの定期処理（stock/tools/stock_local.py、StockLocal）が月1回動かす。
- 取るページ：https://www.kabuyutai.com/yutai/<月>.html と <月>2.html … <月>N.html（1ページ20社）
- 守り：同じドメインへは --wait-seconds（既定1秒）に1回まで。1回の実行の通信は --max-requests（既定400）まで
- 規約（2026-12-17確認）：利用規約のページは無く、robots.txtも無い（404）。各ページの下に「無断転載禁止」がある。
  取ったデータは非公開の stock_data の中だけで使い、公開しない
- 取る項目：銘柄コード・名前・優待の内容・権利確定月・必要投資金額・優待利回り・長期保有の印（一覧の札の文字）
- 必要株数：サイトの必要投資金額 ÷ サイトの株価参考日の終値（stock_data/stock/prices/<code>.csv）。整数の株数に1%以内で
  合えばその株数（1株・34株など。単元未満でもらえる・分割前の基準の会社）、合わなければ100株単位に丸める。
  100株単位に2%以内で合うときは100株単位を先に採る。株価が無い・参考日より7日以上古いときは空。
  100株単位からも10%以上ずれるときは空にする（当て推量で埋めない）
- 複数の月に載る会社は、権利確定月を「3;9」のようにまとめる（内容・金額は最初に見た月の値）

入力: --data-dir（stock_data/stock）の prices/
出力: 同じフォルダの yutai.csv（作り直す）。取れた社数が --min-rows より少なければ、書かずに終了コード1
      --report で結果（社数・揃った割合・読めなかった例）をJSONで書く。--dry-run は書かずに結果だけ出す
"""
import argparse
import csv
import html
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

JST = timezone(timedelta(hours=9))
BASE = "https://www.kabuyutai.com/yutai/"
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
          "november", "december"]
COLUMNS = ["code", "name", "rights_months", "min_shares", "content", "long_term", "min_invest", "yutai_yield",
           "value_yen", "source", "source_url", "fetched_at"]
SOURCE = "kabuyutai"

BLOCK = re.compile(r'<div class="table_tr">(.*?)<!-- ▲ランキング_ブロック -->', re.S)
TOTAL = re.compile(r"<b>(\d+)</b>件中")
REF_DATE = re.compile(r"株価参考：(\d{4})/(\d{1,2})/(\d{1,2})")


def field(block, label):
    m = re.search(r"<p>【" + label + r"】(.*?)</p>", block, re.S)
    if not m:
        return ""
    return html.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip()


def parse_block(block):
    """1社分のHTMLから項目を取り出す。読めなければ例外（理由つき）。"""
    m = re.search(r'<a href="(https://www\.kabuyutai\.com/kobetu/[^"]+)" class="kigyoumei">([^<]*)</a>（([0-9A-Z]{4,5})）',
                  block)
    if not m:
        raise ValueError("会社名・コードが読めない")
    url, name, code = m.group(1), html.unescape(m.group(2)).strip(), m.group(3)
    months = sorted({int(x) for x in re.findall(r"(\d{1,2})月", field(block, "権利確定月"))})
    invest = re.sub(r"[^\d]", "", field(block, "必要投資金額"))
    yld = re.sub(r"[^\d.]", "", field(block, "優待利回り"))
    tags = re.findall(r'<div class="(chouki[^"]*)[^>]*>([^<]+)<div class="tip_des">', block)
    return {
        "code": code, "name": name, "months": months, "content": field(block, "優待内容"),
        "long_term": ";".join(t[1].strip() for t in tags), "min_invest": invest, "yutai_yield": yld,
        "source_url": url,
    }


class Fetcher:
    def __init__(self, wait, max_requests):
        self.wait, self.max, self.count, self.last = wait, max_requests, 0, 0.0

    def get(self, url):
        if self.count >= self.max:
            raise RuntimeError(f"通信の上限（{self.max}回）を超えました")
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


def fetch_month(fetcher, month_name, problems):
    """1か月分の全ページを取り、(社のリスト, 一覧の件数, 株価参考日) を返す。"""
    first = fetcher.get(BASE + f"{month_name}.html")
    m = TOTAL.search(first)
    if not m:
        raise RuntimeError(f"{month_name}：件数が読めない（ページの形が変わった）")
    total = int(m.group(1))
    r = REF_DATE.search(first)
    ref = f"{int(r.group(1)):04d}-{int(r.group(2)):02d}-{int(r.group(3)):02d}" if r else ""
    pages = [first]
    for p in range(2, (total + 19) // 20 + 1):
        pages.append(fetcher.get(BASE + f"{month_name}{p}.html"))
    rows = []
    for page in pages:
        for block in BLOCK.findall(page):
            try:
                rows.append(parse_block(block))
            except ValueError as e:
                problems.append({"month": month_name, "reason": str(e), "html": re.sub(r"\s+", " ",
                                 re.sub(r"<[^>]+>", " ", block)).strip()[:160]})
    return rows, total, ref


STALE_DAYS = 7  # 株価参考日よりこれ以上古い終値は使わない（株価が止まった会社で必要株数を誤らないため）


def close_on(prices_dir, code, date):
    """date以前で最も近い終値（STALE_DAYS日以内）。無ければNone。"""
    path = prices_dir / f"{code}.csv"
    if not path.exists() or not date:
        return None
    best = None
    with path.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            d = row.get("date", "")
            if d <= date and row.get("close"):
                try:
                    best = (d, float(row["close"])) if best is None or d > best[0] else best
                except ValueError:
                    pass
    if not best:
        return None
    gap = (datetime.fromisoformat(date) - datetime.fromisoformat(best[0])).days
    return best[1] if gap <= STALE_DAYS else None


def min_shares(invest, close):
    if not invest or not close:
        return ""
    raw = int(invest) / close
    lot = max(1, round(raw / 100)) * 100
    if abs(raw - lot) / lot < 0.02:   # 100株単位にほぼ合えば100株単位（99.2株→100株）
        return str(lot)
    n = max(1, round(raw))
    if abs(raw - n) / n < 0.01:   # 1株・34株・50株など、サイトの金額がその株数ちょうど（単元未満・分割前の基準）
        return str(n)
    return str(lot) if abs(raw - lot) / lot < 0.1 else ""


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument("--data-dir", default=str(Path(__file__).resolve().parents[3] / "data" / "stock_data" / "stock"))
    ap.add_argument("--months", default="1-12", help="例：3 / 3,9 / 1-12")
    ap.add_argument("--wait-seconds", type=float, default=1.0)
    ap.add_argument("--max-requests", type=int, default=400)
    ap.add_argument("--min-rows", type=int, default=1000, help="これより少なければ書かない（ページの形が変わったとみなす）")
    ap.add_argument("--report", default="")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    nums = set()
    for part in a.months.split(","):
        lo, _, hi = part.partition("-")
        nums.update(range(int(lo), int(hi or lo) + 1))
    data_dir = Path(a.data_dir)
    fetcher = Fetcher(a.wait_seconds, a.max_requests)
    fetched_at = datetime.now(JST).isoformat(timespec="seconds")
    problems, totals, by_code, refs = [], {}, {}, {}

    for n in sorted(nums):
        rows, total, ref = fetch_month(fetcher, MONTHS[n - 1], problems)
        totals[n] = {"listed": total, "parsed": len(rows)}
        for row in rows:
            cur = by_code.get(row["code"])
            if cur:
                cur["months"] = sorted(set(cur["months"]) | set(row["months"]) | {n})
            else:
                row["months"] = sorted(set(row["months"]) | {n})
                row["ref"] = ref
                by_code[row["code"]] = row
        print(f"{n}月：一覧{total}件・読めた{len(rows)}件（株価参考{ref}）", flush=True)

    out = []
    for code in sorted(by_code):
        r = by_code[code]
        close = close_on(data_dir / "prices", code, r["ref"])
        out.append({
            "code": code, "name": r["name"], "rights_months": ";".join(str(m) for m in r["months"]),
            "min_shares": min_shares(r["min_invest"], close), "content": r["content"], "long_term": r["long_term"],
            "min_invest": r["min_invest"], "yutai_yield": r["yutai_yield"], "value_yen": "", "source": SOURCE,
            "source_url": r["source_url"], "fetched_at": fetched_at,
        })
    n_all = len(out)
    both = sum(1 for r in out if r["rights_months"] and r["min_shares"])
    report = {
        "fetched_at": fetched_at, "requests": fetcher.count, "months": totals, "companies": n_all,
        "rights_and_shares": both, "rights_and_shares_ratio": round(both / n_all, 3) if n_all else 0,
        "no_shares": [{"code": r["code"], "name": r["name"], "min_invest": r["min_invest"]}
                      for r in out if not r["min_shares"]][:20],
        "problems": problems[:20],
    }
    print(f"合計{n_all}社・権利確定月と必要株数が揃った{both}社（{report['rights_and_shares_ratio']:.1%}）・"
          f"読めなかったブロック{len(problems)}件・通信{fetcher.count}回")
    if a.report:
        Path(a.report).write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    if a.dry_run:
        return 0
    if n_all < a.min_rows:
        print(f"取れた社数が{n_all}社で、--min-rows（{a.min_rows}）より少ないため書きません", file=sys.stderr)
        return 1
    with (data_dir / "yutai.csv").open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        w.writerows(out)
    print(f"書き出し：{data_dir / 'yutai.csv'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
