# [ST-EDINET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
"""
SoftHompoの「株式分割・併合データ」の年別ファイル（2011年〜）から、2021年11月以前の分割の記録
（stock/split_history.csv。列: code, ex_date, ratio）を作るスクリプト（2026-12-14、brain #-492）。

EDINETの配当・EPSを今の株数の基準にそろえるため（fetch_edinet.py）。2021年12月以降の分割は、
毎日の株価の取得（fetch_softhompo.py）が price_splits.csv に書くので、ここでは扱わない。
過去の分は変わらないので、1回作れば足りる（ローカル専用。zipは data/stock_archive/softhompo/split/ に置く）。

入力: --zip-dir の <年>.zip（2011〜2021）
出力: --out（既定 stock_data/stock/split_history.csv）
"""
import argparse
import csv
import sys
from pathlib import Path

import softhompo as sh

UNTIL = "2021-12-01"  # これより前の権利落ち日だけ（以降は price_splits.csv）


def main():
    here = Path(__file__).resolve().parent
    office_app = here.parents[2]
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--zip-dir", type=Path, default=office_app / "data/stock_archive/softhompo/split")
    parser.add_argument("--out", type=Path, default=office_app / "data/stock_data/stock/split_history.csv")
    args = parser.parse_args()

    rows = {}
    for z in sorted(args.zip_dir.glob("20[0-9][0-9].zip")):
        if z.stem > UNTIL[:4]:
            continue
        for e in sh.read_split_zip(z.read_bytes()):
            if e["ex_date"] < UNTIL:
                rows[(e["code"], e["ex_date"])] = e
    with args.out.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["code", "ex_date", "ratio"])
        for (code, ex_date), e in sorted(rows.items(), key=lambda kv: (kv[0][1], kv[0][0])):
            w.writerow([code, ex_date, f"{e['ratio']:.6g}"])
    print(f"{args.out}: {len(rows)}件")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
