# [ST-DIVCAL] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/div_calendar.md）
"""配当カレンダー用に、銘柄ごとの決算月と中間配当の割合を edinet/values.csv から書き出す（2026-12-17、brain #-596）。

入力：<data-dir>/edinet/values.csv（fetch_edinet.py が書く。約16万行。rel=0 がその報告書の期の値）
出力：<data-dir>/div_calendar.csv（列：code, fy_end_month, interim_ratio, fy_end, dividend, interim, doc_id, submitted）
  - 銘柄ごとに、いちばん新しい決算期（fy_end が最新。同じ期なら提出日が新しい訂正報告書）の rel=0 の行を使う。
    決算月を変えた会社も、最新の期の月になる
  - interim_ratio ＝ 中間配当 ÷ 年間配当（0〜1、小数3桁）。年間配当が0か空なら空、中間配当が空なら0（中間配当なし）
  - アプリ（データタブの配当履歴の配当カレンダー）が、予定の入金月の推定（期末＝決算月の3か月後、中間＝9か月後）と、
    中間・期末の分け方に使う
  - 中身が変わらなければファイルを書き換えない（毎日のcommitを増やさないため、更新日時の列は持たない）
使い方：python build_div_calendar.py [--data-dir ../../data/stock_data/stock]
将来：EDINETに無いETFの分配月は、ここではなくアプリが配当履歴の実績の月から推定する。
"""
import argparse
import csv
import io
from pathlib import Path

HEADERS = ["code", "fy_end_month", "interim_ratio", "fy_end", "dividend", "interim", "doc_id", "submitted"]


def to_num(text):
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def fmt(n):
    return "" if n is None else (str(int(n)) if float(n).is_integer() else f"{n:g}")


def build(values_path):
    latest = {}  # code -> rel=0 の行
    with values_path.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            if r.get("rel") != "0" or not r.get("code") or not r.get("fy_end"):
                continue
            key = (r["fy_end"], r.get("submitted", ""))
            old = latest.get(r["code"])
            if old is None or key > (old["fy_end"], old.get("submitted", "")):
                latest[r["code"]] = r
    out = []
    for code in sorted(latest):
        r = latest[code]
        dividend, interim = to_num(r.get("dividend")), to_num(r.get("interim"))
        if dividend and dividend > 0:
            ratio = f"{min(max((interim or 0) / dividend, 0), 1):.3f}"
        else:
            ratio = ""
        out.append({
            "code": code, "fy_end_month": str(int(r["fy_end"][5:7])), "interim_ratio": ratio, "fy_end": r["fy_end"],
            "dividend": fmt(dividend), "interim": fmt(interim), "doc_id": r.get("doc_id", ""), "submitted": r.get("submitted", ""),
        })
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--data-dir", default=str(Path(__file__).resolve().parents[3] / "data" / "stock_data" / "stock"))
    args = p.parse_args()
    data = Path(args.data_dir)
    rows = build(data / "edinet" / "values.csv")
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=HEADERS, lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    out = data / "div_calendar.csv"
    text = buf.getvalue()
    if out.exists() and out.read_text(encoding="utf-8") == text:
        print(f"変更なし：{len(rows)}銘柄")
        return 0
    out.write_text(text, encoding="utf-8", newline="")
    print(f"書き出し：{out}（{len(rows)}銘柄）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
