# [ST-BREAKEVEN] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/breakeven.md）
"""
日経平均の前日終値を、SBI証券のログインなしの指数のページ（日経平均の詳細）から1日1回読み、
stock_data/stock/nikkei225.csv（列 date,close）に足すスクリプト（2026-12-29、brain #-690の続き。取り元はご本人決定）。

- 読むのは、そのページが値を出すために読み込むデータ（vc.iris.sbisec.co.jp の listAndChart.do、ricCode=.N225）を1回だけ。
  ページのHTMLそのものには値が無く、このデータから「前日終値」と日付が入る
- 使うのは「前日終値（close）」と「その日付（closeDate、yy/mm/dd）」だけ。現在値・高値・安値は使わない
- 前の行は残す（過去分はご本人が手で集めて入れる）。同じ日付の行は新しい値で置き換え、日付の順に並べる
- 値の形がおかしい（銘柄が.N225でない・数字でない・1万〜50万の外・日付が読めない・未来の日付）ときは書かずに終了コード1
- 中身が変わらなければ書かない（commitを増やさないため）

使い方：python fetch_nikkei_close.py --data-dir <stock_data/stock> [--dry-run]
"""
import argparse
import csv
import datetime as dt
import re
import sys
import urllib.request
from pathlib import Path

URL = ("https://vc.iris.sbisec.co.jp/vc/psdata/listAndChart.do"
       "?hash=0cbea9fe533abd7d5cdda1df814cb2fe9df44ce8&investor=visitor&callback=cb&ricCode=.N225")
REFERER = ("https://site1.sbisec.co.jp/ETGate/?_ControlID=WPLETmgR001Control&_PageID=WPLETmgR001Mdtl20"
           "&_DataStoreID=DSWPLETmgR001Control&_ActionID=DefaultAID&burl=iris_indexDetail&cat1=market&cat2=index"
           "&dir=tl1-idxdtl%7Ctl2-.N225%7Ctl5-jpn&file=index.html&getFlg=on")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) personal-stock-app"
JST = dt.timezone(dt.timedelta(hours=9))
FILE = "nikkei225.csv"


def fetch():
    req = urllib.request.Request(URL, headers={"User-Agent": UA, "Referer": REFERER})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("cp932", errors="replace")


def field(text, name):
    m = re.search(rf"\b{name}\s*:\s*'([^']*)'", text)
    return m.group(1).strip() if m else None


def parse(text):
    """データから (date YYYY-MM-DD, close float) を返す。形がおかしければ ValueError。"""
    if field(text, "ricCode") != ".N225":
        raise ValueError("日経平均（.N225）のデータが見つかりません（ページの形が変わったかもしれません）")
    raw_close, raw_date = field(text, "close"), field(text, "closeDate")
    try:
        close = float((raw_close or "").replace(",", ""))
    except ValueError:
        raise ValueError(f"前日終値が数字ではありません：{raw_close!r}")
    if not 10000 <= close <= 500000:
        raise ValueError(f"前日終値が想定の範囲の外です：{close}")
    try:
        date = dt.datetime.strptime(raw_date or "", "%y/%m/%d").date()
    except ValueError:
        raise ValueError(f"前日終値の日付が読めません：{raw_date!r}")
    if date > dt.datetime.now(JST).date():
        raise ValueError(f"前日終値の日付が未来です：{date}")
    return date.isoformat(), close


def merge(path, date, close):
    """既存の行に足す。変わったら True。"""
    rows = {}
    if path.exists():
        with path.open(encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                if r.get("date") and r.get("close"):
                    rows[r["date"].strip()] = r["close"].strip()
    value = f"{close:.2f}"
    if rows.get(date) == value:
        return False, rows
    rows[date] = value
    return True, rows


def write(path, rows):
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["date", "close"])
        for d in sorted(rows):
            w.writerow([d, rows[d]])
    tmp.replace(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", required=True)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    path = Path(a.data_dir) / FILE
    try:
        date, close = parse(fetch())
    except Exception as e:
        print(f"日経平均の前日終値を取れませんでした：{e}", file=sys.stderr)
        return 1
    changed, rows = merge(path, date, close)
    print(f"日経平均の前日終値：{date} {close:,.2f}（{'新しい値' if changed else '変わりなし'}、全{len(rows)}行）")
    if changed and not a.dry_run:
        write(path, rows)
    return 0


if __name__ == "__main__":
    sys.exit(main())
