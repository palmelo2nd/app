# [ST-EDINET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/edinet.md）
"""
決算期を変えた会社の報告書を取り直し、edinet/values.csv の期間の2列（period_start・period_end）を埋める1回きりの台本
（2026-12-25、brain #-635）。

毎日の取得（fetch_edinet.py）は、2026-12-25から報告書の表紙の当期・前期の期間を values.csv に書く。それより前に取った
報告書は2列が空で、組み立ては会社の報告書たちの期末の並びから各欄の期末を当てる。決算期を変えた会社だけは、
変更の期の始まりが分かると確かなので、その会社の報告書を取り直して2列を埋める。値（売上・EPSなど）は書き換えない。

対象：報告書の期末の並びが1年ずつでない会社（間が350〜380日でない）の、有価証券報告書と訂正（120・130）で、2列が空のもの。
上場前の書類（edinet_prelisting.py で足した届出書 030）は対象外。

使い方（手元のPC）：
  python edinet_periods.py --env-file office/research/.env [--dry-run] [--max-docs N]
"""
import argparse
import sys
import time
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path

import edinet as ed
import fetch_edinet as fe

SAVE_EVERY = 50


def irregular_codes(values: dict) -> set[str]:
    ends = defaultdict(set)
    for rows in values.values():
        for r in rows:
            if r["rel"] == "0":
                ends[r["code"]].add(r["fy_end"])
    out = set()
    for c, s in ends.items():
        e = sorted(date.fromisoformat(x) for x in s)
        if any(not (350 <= (b - a).days <= 380) for a, b in zip(e, e[1:])):
            out.add(c)
    return out


def dei_periods(rows) -> dict:
    dei = {el[10:]: val for el, _, _, val in rows if el.startswith("jpdei_cor:")}
    return {0: (ed.iso_date(dei.get("CurrentFiscalYearStartDateDEI")),
                ed.iso_date(dei.get("CurrentFiscalYearEndDateDEI") or dei.get("CurrentPeriodEndDateDEI"))),
            1: (ed.iso_date(dei.get("PreviousFiscalYearStartDateDEI")), ed.iso_date(dei.get("PreviousFiscalYearEndDateDEI")))}


def main():
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data-dir", type=Path, default=here.parents[2] / "data/stock_data/stock")
    parser.add_argument("--env-file", type=Path, default=None)
    parser.add_argument("--doc-cache", type=Path, default=None, help="取ってある書類（docID.zip）の置き場")
    parser.add_argument("--max-docs", type=int, default=100000)
    parser.add_argument("--dry-run", action="store_true", help="対象の数だけ出す")
    args = parser.parse_args()

    docs_path, values_path = args.data_dir / "edinet/docs.csv", args.data_dir / "edinet/values.csv"
    docs = {r["doc_id"]: r for r in fe.read_csv(docs_path)}
    values = defaultdict(list)
    for r in fe.read_csv(values_path):
        values[r["doc_id"]].append(r)
    codes = irregular_codes(values)
    targets = [doc_id for doc_id, rows in values.items()
               if rows and rows[0]["code"] in codes and docs.get(doc_id, {}).get("status") == "ok"
               and docs[doc_id]["doc_type"] in ("120", "130") and not any(r.get("period_end") for r in rows)]
    targets.sort(key=lambda d: docs[d]["submitted"], reverse=True)  # 新しい順（EDINETは10年より前の書類を出さない）
    print(f"決算期の並びが1年ずつでない会社 {len(codes)}社、取り直す報告書 {len(targets)}冊", flush=True)
    if args.dry_run:
        return
    client = fe.Client(fe.read_key(args.env_file), None, args.doc_cache)
    if args.doc_cache:
        args.doc_cache.mkdir(parents=True, exist_ok=True)
    done, filled, mismatch, errors = 0, 0, [], []

    def save():
        fe.write_csv(values_path, [r for k in sorted(values) for r in values[k]], fe.VALUE_HEADERS)

    for doc_id in targets[:args.max_docs]:
        rows = values[doc_id]
        try:
            for attempt in range(4):  # 通信が切れたら10秒おいて3回まで取り直す（2026-12-25、1,200冊ほどで2回切れた）
                try:
                    raw = client.document_csv(doc_id)
                    break
                except fe.ApiError as e:
                    if "404" in str(e) or attempt == 3:
                        raise
                    time.sleep(10)
            if args.doc_cache and not (args.doc_cache / f"{doc_id}.zip").exists():
                (args.doc_cache / f"{doc_id}.zip").write_bytes(raw)  # 取り直しを繰り返さないように残す
            periods = dei_periods(ed.read_zip(raw))
        except (fe.ApiError, ed.ReadError) as e:
            errors.append(f"{doc_id} {rows[0]['code']}：{e}")
            if isinstance(e, fe.ApiError) and "404" not in str(e):
                print(f"通信の失敗で止めます：{e}", flush=True)
                break
            continue
        if periods[0][1] and periods[0][1].isoformat() != rows[0]["fy_end"]:
            # 当期の期末が今の値と違う書類は、ほかの欄の当て方も信用できないので書かない
            mismatch.append(f"{doc_id} {rows[0]['code']}（表紙{periods[0][1]}、値{rows[0]['fy_end']}）")
        else:
            for r in rows:
                rel = int(r["rel"])
                if rel in periods:
                    fe.set_period(r, periods[rel])
            filled += 1
        done += 1
        if done % SAVE_EVERY == 0:
            save()
            print(f"  {done}冊", flush=True)
    save()
    print(f"埋めた {filled}冊・期末が違うので書かなかった {len(mismatch)}冊・取れない {len(errors)}冊", flush=True)
    for m in mismatch:
        print("  期末が違う:", m)
    for m in errors:
        print("  取れない:", m)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
