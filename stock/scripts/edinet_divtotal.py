# [ST-EDINET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/edinet.md）
"""
取ってある報告書（保管庫のzip）を読み直し、edinet/values.csv の当期の行の div_total（剰余金の配当の総額の合計）を
埋める1回きりの台本（2026-12-28、brain #-678、ご本人了承）。

毎日の取得（fetch_edinet.py）は、2026-12-28から div_total も読む。それより前に取った報告書は空なので、
保管庫（data/stock_archive/edinet636/docs など。edinet_extra.py が取り直したもの）のzipから読む。
EDINETからは取らない。values.csv は毎日の取得（StockLocal）も書くので、StockLocalの印（running.lock）が
無いときだけ、印を置いて書く。組み立て（financials.csv など）は、次のStockLocalの回か fetch_edinet.py --build-only。

使い方（手元のPC）：
  python edinet_divtotal.py [--zip-dir DIR ...] [--dry-run]
"""
import argparse
import sys
import time
from pathlib import Path

import edinet as ed
import fetch_edinet as fe
from edinet_extra import lock_path


def main():
    here = Path(__file__).resolve().parent
    archive = here.parents[2] / "data/stock_archive"
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data-dir", type=Path, default=here.parents[2] / "data/stock_data/stock")
    parser.add_argument("--zip-dir", type=Path, action="append",
                        help="報告書のzipの置き場（何度でも。既定は保管庫のedinet636・edinet635・edinet608のdocs）")
    parser.add_argument("--dry-run", action="store_true", help="読むだけで values.csv を書かない")
    parser.add_argument("--no-lock", action="store_true", help="StockLocalの印を見ない（写しのデータで試すとき）")
    args = parser.parse_args()
    dirs = args.zip_dir or [archive / d / "docs" for d in ("edinet636", "edinet635", "edinet608")]
    zips = {}
    for d in reversed(dirs):  # 先に書いた置き場を優先
        for p in d.glob("*.zip"):
            zips[p.stem] = p

    path = args.data_dir / "edinet/values.csv"
    rows = fe.read_csv(path)
    targets = sorted({r["doc_id"] for r in rows if r["rel"] == "0"})
    got, missing, failed = {}, 0, 0
    started = time.monotonic()
    for i, doc_id in enumerate(targets, 1):
        p = zips.get(doc_id)
        if not p:
            missing += 1
            continue
        try:
            rep = ed.extract(ed.read_zip(p.read_bytes()))
        except ed.ReadError:
            failed += 1
            continue
        v = rep["years"].get(0, {}).get("div_total")
        if v:
            got[doc_id] = f"{ed.num(v):.10g}"  # 毎日の取得（fetch_edinet.py）と同じ書き方
        if i % 2000 == 0:
            print(f"  {i}/{len(targets)}冊（{time.monotonic() - started:.0f}秒）", flush=True)
    print(f"読んだ: {len(targets)}冊のうち総額あり{len(got)}冊・zip無し{missing}冊・読めない{failed}冊")
    if args.dry_run:
        return

    lock = lock_path()
    if not args.no_lock:
        if lock.exists() and (time.time() - lock.stat().st_mtime) / 60 < 180:
            sys.exit("StockLocalが動いているので書きません。あとで動かし直してください")
        lock.parent.mkdir(parents=True, exist_ok=True)
        lock.write_text("edinet_divtotal", encoding="utf-8")
    try:
        rows = fe.read_csv(path)  # 読んでいる間に書き換わっていてもよいように読み直す
        n = 0
        for r in rows:
            if r["rel"] == "0" and r["doc_id"] in got and not r.get("div_total"):
                r["div_total"] = got[r["doc_id"]]
                n += 1
        fe.write_csv(path, rows, fe.VALUE_HEADERS)
        print(f"values.csv の div_total を{n}行埋めました")
    finally:
        if not args.no_lock:
            lock.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
