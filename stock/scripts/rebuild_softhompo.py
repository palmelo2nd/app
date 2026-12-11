# [ST-PRICE] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
"""
手元に保存したSoftHompoのzipから、2021年12月以降の株価CSVを作り直すスクリプト（ローカル専用。2026-12-11、brain #-458）。

それより前（その銘柄がSoftHompoに載り始める前）の株価（旧yfinance由来）は残す。旧データは配当と分割の調整が入った値なので、重なる最初の日の比で全体を定数倍し、
つなぎ目に段差が出ないようにする（それより前の日々の値動きの割合は変わらない）。

使い方（通信はしない。zipは stock_archive/softhompo/{month,day,split}/ に置く）:
    python rebuild_softhompo.py --dry-run     # 要約だけ
    python rebuild_softhompo.py               # prices/・price_splits.csv・bulk_update_status.jsonを書く

作り直しは「今の株価CSVの2021年11月以前」を土台にするので、何度実行しても同じ結果になる（定数倍は重なる日の比で決まるが、
2回目以降は比が1になる）。2回目以降は重なる日が無くならないよう、2021年12月以降の行がある状態で実行すること。
"""
import argparse
import json
import math
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

import softhompo as sh
from fetch_softhompo import close_pending, load_target_codes

START = "2021-12-01"
JST = timezone(timedelta(hours=9))


def main():
    parser = argparse.ArgumentParser(description="SoftHompoのzipから2021年12月以降の株価CSVを作り直す")
    parser.add_argument("--archive", default="../../../data/stock_archive/softhompo")
    parser.add_argument("--data-dir", default="../../../data/stock_data/stock")
    parser.add_argument("--asset-types", default="内国株式,ETF・ETN")
    parser.add_argument("--report", default=None, help="銘柄ごとのつなぎ目の倍率などを書き出すCSV")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    archive, data_dir = Path(args.archive), Path(args.data_dir)
    now_dt = datetime.now(JST)
    now = now_dt.strftime("%Y-%m-%d %H:%M:%S")

    # 1. 全部の日を読み、銘柄ごとの調整なしの系列と、フラグの付いた日を集める
    raw: dict[str, list] = {}
    flagged: dict[tuple, dict] = {}
    all_days = {}
    for path in sorted(archive.glob("month/*.zip")) + sorted(archive.glob("day/*.zip")):
        for day, content in sh.read_price_zip(path.read_bytes()).items():
            if day >= START:
                all_days[day] = content
    quotes = {}
    for day in sorted(all_days):
        quotes = sh.parse_prices(all_days[day], day)
        for code, q in quotes.items():
            if sh.has_split_flag(q["flag"]):
                prev = raw.get(code)
                flagged[(code, day)] = {"flag": q["flag"], "prev": prev[-1][1] if prev else None, "close": q["close"]}
            if q["close"] is not None:
                raw.setdefault(code, []).append((day, q["close"]))
    days = sorted(all_days)
    print(f"{days[0]}〜{days[-1]} の{len(days)}日、{len(raw)}銘柄を読みました")

    # 2. 分割・併合の一覧を作る（分割データを正とし、載っていないフラグの日＝ETFなどは値動きから推定する）
    targets = load_target_codes(data_dir, [a.strip() for a in args.asset_types.split(",") if a.strip()])
    existing = {p.stem for p in (data_dir / "prices").glob("*.csv")}
    wanted = targets | existing
    splits, odd = [], []
    entries = {(e["code"], e["ex_date"]): e["ratio"] for p in sorted(archive.glob("split/*.zip")) for e in sh.read_split_zip(p.read_bytes())}
    last_split_month = max(k[1][:7] for k in entries)
    for (code, ex_date), ratio in sorted(entries.items()):
        if code not in wanted or ex_date < START or code not in raw or raw[code][0][0] >= ex_date:
            continue
        move = sh.move_at(raw[code], ex_date)
        if move is not None and not sh.is_plausible(move, ratio):
            odd.append(f"{code} {ex_date} 分割データ{ratio:g}倍・値動き{move:.3g}倍・フラグ{flagged.get((code, ex_date), {}).get('flag', 'なし')}")
            continue
        splits.append({"code": code, "ex_date": ex_date, "ratio": ratio, "status": "confirmed", "updated_at": now})
    for (code, day), f in sorted(flagged.items()):
        if code not in wanted or (code, day) in entries or f["prev"] is None:
            continue
        ratio = sh.estimate_ratio(f["flag"], f["prev"], f["close"])
        splits.append({"code": code, "ex_date": day, "ratio": ratio, "status": "estimated" if ratio else "pending", "updated_at": now})
        print(f"  分割データにない: {code} {day} フラグ{f['flag']} {f['prev']}→{f['close']} 推定{ratio}")
    close_pending(splits, last_split_month, now)
    print("分割・併合:", dict(Counter(s["status"] for s in splits)), "／分割データと値動きが合わない:", odd)
    by_code: dict[str, list] = {}
    for s in splits:
        if s["status"] in ("confirmed", "estimated"):
            by_code.setdefault(s["code"], []).append(s)

    # 3. 銘柄ごとに、調整した新しい系列と、つなぎ目を合わせた旧データをつなぐ
    report, untouched = [], []
    for code in sorted(wanted):
        series = raw.get(code)
        if not series:
            untouched.append(code)
            continue
        for s in by_code.get(code, []):
            series = [(d, c / s["ratio"] if d < s["ex_date"] else c) for d, c in series]
        path = data_dir / "prices" / f"{code}.csv"
        if code not in quotes and not path.exists():
            continue  # もう載っていない銘柄のファイルは新しく作らない
        old = sh.load_prices(path)
        old_map = dict(old)
        # SoftHompoに載り始める前は旧データを残す（持株会社化などで途中からコードが変わった銘柄は、載り始めが2021年12月より後になる）
        # 2021年12月以降に上場した銘柄は残さない（旧データの上場前後に、実際の取引ではない値が入っていることがある）
        before = [(d, c) for d, c in old if d < series[0][0]] if old and old[0][0] < START else []
        # 旧データの配当調整が壊れて0以下・無限大になっている日があれば、その日までは全部捨てる
        broken = [i for i, (_, c) in enumerate(before) if not (math.isfinite(c) and c > 0)]
        if broken:
            print(f"  旧データが壊れているため{before[broken[-1]][0]}までを除く: {code}")
            before = before[broken[-1] + 1:]
        factor, anchor = 1.0, ""
        if before:
            anchor = next((d for d, _ in series if old_map.get(d)), "")
            if not anchor:
                print(f"  重なる日がなく、つなげません: {code}", file=sys.stderr)
                untouched.append(code)
                continue
            factor = dict(series)[anchor] / old_map[anchor]
        new = [(d, c * factor) for d, c in before] + series
        report.append((code, anchor, factor, len(before), len(series), len([d for d, _ in old if d >= START])))
        if not args.dry_run:
            sh.save_prices(path, [(d, round(c, 2)) for d, c in new])
    print(f"作り直し{len(report)}銘柄／SoftHompoに無くそのまま{len(untouched)}銘柄: {untouched}")
    if args.report:
        with open(args.report, "w", encoding="utf-8", newline="\n") as f:
            f.write("code,anchor,factor,old_rows,new_rows,replaced_rows\n")
            f.writelines(",".join(str(v) for v in r) + "\n" for r in report)

    if args.dry_run:
        return
    sh.save_splits(data_dir / "price_splits.csv", splits)
    status = {
        "covered_date": days[-1], "finished_at": now_dt.isoformat(timespec="seconds"),
        "no_trade_codes": sorted(c for c in targets & quotes.keys() if quotes[c]["close"] is None),
        "checked_month": "", "split_checked_month": last_split_month, "checked_date": now_dt.date().isoformat(),
        "last_error": "", "pending_splits": sorted({s["code"] for s in splits if s["status"] == "pending"}), "notes": [],
    }
    (data_dir / "bulk_update_status.json").write_text(json.dumps(status, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
