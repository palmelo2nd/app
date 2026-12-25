# [ST-EDINET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/edinet.md）
"""
取ってある報告書を取り直し、edinet/values.csv の金融向けの4列（ordinary_profit・bps・deposits・loans）を埋める
1回きりの台本（2026-12-25、brain #-636）。

毎日の取得（fetch_edinet.py）は、2026-12-25から4列も読む。それより前に取った報告書は4列が空なので、全部の報告書
（約3万9千冊）を取り直す（ご本人決定：全社）。金融の4業種（銀行・保険・証券・その他金融）を先に、それぞれ新しい順に取る。
EDINETは10年より前の書類を出さない（404）。

values.csv は毎日の取得（StockLocal）も書くので、この台本は直接は書かない。取った値はまず保管庫の fill.csv に足し、
--merge-every 冊ごとと最後に、StockLocalの印（running.lock）が無いときだけ、印を置いて values.csv へ写す。
組み立て（financials.csv など）は、次のStockLocalの回が行う（急ぐときは fetch_edinet.py --build-only）。
止めても、次に動かすと続きから取る（fill_done.csv に済んだ書類を書く）。

ログオンのときと毎日10:20に、タスクスケジューラ「EdinetExtra」が続きから動かす（動いている回があれば何もしない。
全部済んだら予約を自分で消して終わる）。

使い方（手元のPC）：
  python edinet_extra.py --env-file office/research/.env [--only-financial] [--max-docs N] [--dry-run] [--merge-only]
"""
import argparse
import csv
import os
import subprocess
import sys
import time
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import edinet as ed
import fetch_edinet as fe

FIN_INDUSTRIES = {"銀行業", "保険業", "証券、商品先物取引業", "その他金融業"}
FILL_HEADERS = ["doc_id", "rel"] + ed.EXTRA_FIELDS
DONE_HEADERS = ["doc_id", "status", "message", "at"]


def lock_path() -> Path:
    base = os.environ.get("STOCK_LOCAL_STATE") or str(Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "stock_local")
    return Path(base) / "running.lock"


def append(path: Path, headers: list[str], rows: list[dict]):
    new = not path.exists()
    with path.open("a", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=headers, extrasaction="ignore", lineterminator="\n")
        if new:
            w.writeheader()
        w.writerows(rows)


def merge(data_dir: Path, work: Path, log) -> bool:
    """fill.csv を values.csv へ写す。StockLocalが動いているときは写さない（False）。"""
    lock = lock_path()
    if lock.exists() and (time.time() - lock.stat().st_mtime) / 60 < 180:
        log("  StockLocalが動いているので、今回は values.csv へ写しません")
        return False
    lock.parent.mkdir(parents=True, exist_ok=True)
    lock.write_text(f"{os.getpid()} edinet_extra {datetime.now().isoformat(timespec='seconds')}", encoding="utf-8")
    try:
        fill = defaultdict(dict)
        for r in fe.read_csv(work / "fill.csv"):
            fill[r["doc_id"]][r["rel"]] = r
        path = data_dir / "edinet/values.csv"
        rows = fe.read_csv(path)
        n = 0
        for r in rows:
            got = fill.get(r["doc_id"])
            if got is None:
                continue
            f = got.get(r["rel"], {})
            for k in ed.EXTRA_FIELDS:
                if r.get(k, "") != f.get(k, ""):
                    r[k] = f.get(k, "")
                    n += 1
        fe.write_csv(path, rows, fe.VALUE_HEADERS)
        log(f"  values.csv へ写した（{len(fill)}冊、{n}か所）")
        return True
    finally:
        lock.unlink(missing_ok=True)


def main():
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data-dir", type=Path, default=here.parents[2] / "data/stock_data/stock")
    parser.add_argument("--work-dir", type=Path, default=here.parents[2] / "data/stock_archive/edinet636",
                        help="fill.csv・fill_done.csv・取った書類（docs/）の置き場（git管理外）")
    parser.add_argument("--env-file", type=Path, default=None)
    parser.add_argument("--only-financial", action="store_true", help="金融の4業種だけ")
    parser.add_argument("--max-docs", type=int, default=100000)
    parser.add_argument("--merge-every", type=int, default=1000)
    parser.add_argument("--dry-run", action="store_true", help="対象の数だけ出す")
    parser.add_argument("--merge-only", action="store_true", help="取らずに values.csv へ写すだけ")
    parser.add_argument("--reread", action="store_true",
                        help="取ってある書類（docs/）を読み直して fill.csv を作り直し、values.csv へ写す（読み方を直したとき）")
    parser.add_argument("--log", type=Path, default=None, help="出力を足していくファイル（pythonw.exeで窓を出さずに動かすとき）")
    args = parser.parse_args()
    if args.log:
        sys.stdout = sys.stderr = open(args.log, "a", encoding="utf-8")
    log = lambda s: print(f"{datetime.now():%m/%d %H:%M} {s}", flush=True)
    work = args.work_dir
    (work / "docs").mkdir(parents=True, exist_ok=True)
    if args.merge_only:
        merge(args.data_dir, work, log)
        return
    if args.reread:
        fill = []
        for r in fe.read_csv(work / "fill_done.csv"):
            z = work / "docs" / f"{r['doc_id']}.zip"
            if r["status"] != "ok" or not z.exists():
                continue
            rep = ed.extract(ed.read_zip(z.read_bytes()))
            for rel, v in rep["years"].items():
                vals = {k: ed.num(v.get(k)) for k in ed.EXTRA_FIELDS}
                if any(x is not None for x in vals.values()):
                    fill.append({"doc_id": r["doc_id"], "rel": str(rel),
                                 **{k: "" if x is None else f"{x:.10g}" for k, x in vals.items()}})
        fe.write_csv(work / "fill.csv", fill, FILL_HEADERS)
        log(f"読み直した：{len({f['doc_id'] for f in fill})}冊")
        merge(args.data_dir, work, log)
        return

    industry = {r["code"]: r.get("industry33_name", "") for r in fe.read_csv(args.data_dir / "master.csv")}
    docs = {r["doc_id"]: r for r in fe.read_csv(args.data_dir / "edinet/docs.csv")}
    values = defaultdict(list)
    for r in fe.read_csv(args.data_dir / "edinet/values.csv"):
        values[r["doc_id"]].append(r)
    done = {r["doc_id"] for r in fe.read_csv(work / "fill_done.csv")}
    targets = [d for d, rows in values.items()
               if rows and d not in done and docs.get(d, {}).get("status") == "ok"
               and docs[d]["doc_type"] in ("120", "130")
               and not any(r.get(k) for r in rows for k in ed.EXTRA_FIELDS)]
    is_fin = lambda d: industry.get(values[d][0]["code"]) in FIN_INDUSTRIES
    if args.only_financial:
        targets = [d for d in targets if is_fin(d)]
    targets.sort(key=lambda d: docs[d]["submitted"], reverse=True)
    targets.sort(key=lambda d: 0 if is_fin(d) else 1)
    log(f"取り直す報告書 {len(targets)}冊（金融 {sum(1 for d in targets if is_fin(d))}冊）、済み {len(done)}冊")
    if args.dry_run:
        return

    if not targets:
        log("取り直す報告書はありません（済み）")
        if not args.only_financial:
            # 全部済んだら、続きから動かす予約「EdinetExtra」を自分で消す
            r = subprocess.run(["schtasks", "/Delete", "/TN", "EdinetExtra", "/F"], capture_output=True, text=True)
            log(f"予約EdinetExtraを消しました" if r.returncode == 0 else f"予約EdinetExtraは無いか消せません（{r.returncode}）")
        return
    # 二重に動かさない：動いている回は1冊ごとに印を新しくする。10分より新しい印があれば何もしない
    # （ログオンと毎日の予約「EdinetExtra」で続きから動かすため。2026-12-25）
    running = work / "running.txt"
    if running.exists() and time.time() - running.stat().st_mtime < 600:
        log("ほかの回が動いているので、何もしません")
        return
    client = fe.Client(fe.read_key(args.env_file), None, work / "docs")
    n, since_merge, stats = 0, 0, defaultdict(int)
    for doc_id in targets[:args.max_docs]:
        rows = values[doc_id]
        running.write_text(f"{os.getpid()} {doc_id}", encoding="utf-8")
        cached = (work / "docs" / f"{doc_id}.zip").exists()
        status, message, fill = "ok", "", []
        try:
            for attempt in range(4):  # 通信が切れたら10秒おいて3回まで取り直す
                try:
                    raw = client.document_csv(doc_id)
                    break
                except fe.ApiError as e:
                    if "404" in str(e) or attempt == 3:
                        raise
                    time.sleep(10)
            if not cached:
                (work / "docs" / f"{doc_id}.zip").write_bytes(raw)
            rep = ed.extract(ed.read_zip(raw))
            if rep["fy_end"].isoformat() != rows[0]["fy_end"]:
                status, message = "mismatch", f"期末が違う（書類{rep['fy_end']}、値{rows[0]['fy_end']}）"
            else:
                for rel, v in rep["years"].items():
                    vals = {k: ed.num(v.get(k)) for k in ed.EXTRA_FIELDS}
                    if any(x is not None for x in vals.values()):
                        fill.append({"doc_id": doc_id, "rel": str(rel),
                                     **{k: "" if x is None else f"{x:.10g}" for k, x in vals.items()}})
        except fe.ApiError as e:
            if "404" not in str(e):
                log(f"通信の失敗で止めます：{doc_id} {e}")
                break
            status, message = "error", str(e)
        except ed.ReadError as e:
            status, message = "error", str(e)
        append(work / "fill.csv", FILL_HEADERS, fill)
        append(work / "fill_done.csv", DONE_HEADERS,
               [{"doc_id": doc_id, "status": status, "message": message, "at": datetime.now().isoformat(timespec="seconds")}])
        stats[status] += 1
        n += 1
        since_merge += 1
        if n % 200 == 0:
            log(f"  {n}冊（{dict(stats)}）")
        if since_merge >= args.merge_every and merge(args.data_dir, work, log):
            since_merge = 0
    merge(args.data_dir, work, log)
    running.unlink(missing_ok=True)
    log(f"終わり：{n}冊（{dict(stats)}）")


if __name__ == "__main__":
    if sys.stdout:
        sys.stdout.reconfigure(encoding="utf-8")
    main()
