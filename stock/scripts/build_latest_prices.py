# [ST-PRICE] 機能の記号（資料はstock/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
"""
株価CSV（stock/prices/{code}.csv）の最新の終値を集め、stock/latest_prices.csv（code, date, close, jump_date）に書き出す。

アプリのラベル画面で全銘柄の配当利回りを出すために使う（2026-11-01追加）。株価CSVは銘柄ごとの別ファイルで、
アプリから全銘柄分を1件ずつ取得すると数千回のAPI呼び出しになるため、最新値だけを1ファイルにまとめておく。
jump_dateは直近1年で終値が前日比で急変した最後の日か、株式分割・併合の権利落ち日（price_splits.csv）の遅いほう
（株価は分割の日に過去の分まで直すので、値動きだけでは分割が見えない。2026-12-11、brain #-458）。配当データ（dividends.csv）は
分割後も取り直されず分割前の基準のまま残ることがあり、その場合は利回りが数倍に跳ねるため、アプリで注意を出すのに使う。
fetch-stock-prices-bulk.ymlの最後（毎晩の全銘柄更新の後）に実行する。手元で実行する場合：
    python stock/scripts/build_latest_prices.py --dir ../data/stock_data/stock/prices --output ../data/stock_data/stock/latest_prices.csv
"""
import argparse
import csv
from datetime import date, timedelta
from pathlib import Path

JUMP_LOOKBACK_DAYS = 400   # 急変を探す期間（最新日から遡る日数）
JUMP_RATIO_LOW = 0.7       # 前日比がこの範囲外なら急変とみなす（分割検出の目安。memory/配当データの株式分割対応パターンと同じ基準）
JUMP_RATIO_HIGH = 1.4


def read_latest(path: Path):
    """CSVを読み、(最終日, 最終終値, 直近の急変日 or '') を返す。データ行が無ければNone。"""
    rows = []
    with path.open(encoding="utf-8") as f:
        for line in f:
            parts = line.strip().split(",")
            if len(parts) < 2 or parts[0] == "date":
                continue
            try:
                close = float(parts[1])
            except ValueError:
                continue
            if close > 0:
                rows.append((parts[0], parts[1], close))
    if not rows:
        return None
    last_date = rows[-1][0]
    since = (date.fromisoformat(last_date) - timedelta(days=JUMP_LOOKBACK_DAYS)).isoformat()
    jump_date = ""
    for (_, _, prev), (d, _, cur) in zip(rows, rows[1:]):
        if d >= since and not (JUMP_RATIO_LOW <= cur / prev <= JUMP_RATIO_HIGH):
            jump_date = d
    return last_date, rows[-1][1], jump_date


def read_split_dates(path: str | None) -> dict[str, str]:
    """price_splits.csvから {code: 最後の権利落ち日} を作る。"""
    latest: dict[str, str] = {}
    if path and Path(path).exists():
        with open(path, encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                latest[r["code"]] = max(latest.get(r["code"], ""), r["ex_date"])
    return latest


def main():
    parser = argparse.ArgumentParser(description="最新株価の一覧（latest_prices.csv）を作る")
    parser.add_argument("--dir", required=True, help="株価CSVのディレクトリ（stock/prices）")
    parser.add_argument("--output", required=True, help="出力先（stock/latest_prices.csv）")
    parser.add_argument("--splits", default=None, help="分割・併合の一覧（stock/price_splits.csv）")
    args = parser.parse_args()
    split_dates = read_split_dates(args.splits)

    rows = []
    for path in sorted(Path(args.dir).glob("*.csv")):
        latest = read_latest(path)
        if latest:
            since = (date.fromisoformat(latest[0]) - timedelta(days=JUMP_LOOKBACK_DAYS)).isoformat()
            split_date = split_dates.get(path.stem, "")
            jump_date = max(latest[2], split_date if split_date >= since else "")
            rows.append({"code": path.stem, "date": latest[0], "close": latest[1], "jump_date": jump_date})

    with open(args.output, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["code", "date", "close", "jump_date"], lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print(f"保存しました: {args.output}（{len(rows)}銘柄）")


if __name__ == "__main__":
    main()
