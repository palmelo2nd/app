# [ST-PRICE][ST-TARGET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
"""
SoftHompoから未取得の日の終値を取り、全銘柄の株価CSV（stock/prices/{code}.csv）へ足すスクリプト（2026-12-11、brain #-458）。

手元のPCの定期処理（stock/tools/stock_local.py、2026-12-16〜。GitHubからはSoftHompoに403で断られるため。brain #-579）が平日の朝に実行する。全銘柄で1ファイルなので、通信はページ1回＋未取得の日の分だけ。
  - その日の確認を終えていれば何もしない（個人のサイトのため、1日1回にとどめる。--forceで確認し直す）
  - 取引のない銘柄（終値が「－」）は、その日の行を足さない
  - 分割・併合のフラグがあれば、比率を値動きから推定して過去の値を直す。決めきれないものは保留にして知らせる
  - 分割・併合データ（翌月21日以降に公開）が出たら、推定を確かめ、違えば直す
  - 取れない・形が違うときは、その日以降の株価を変えずに終了コード1で終わる（記録のlast_errorをTOPの「要対応」に出す）

入力: --data-dir（stock_data/stock）のmaster.csv・delisted.csv・extra_targets.csv・prices/・price_splits.csv
出力: prices/・price_splits.csv・bulk_update_status.json（どの日まで取ったか・最後の失敗・保留の銘柄・対象外の銘柄など）
"""
import argparse
import csv
import json
import re
import sys
import time
import urllib.request
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import softhompo as sh

JST = timezone(timedelta(hours=9))
BASE_URL = "https://softhompo.a.la9.jp/Data/"
PAGE = "StockData.html"
WAIT_SECONDS = 3           # 続けて取るときの間隔
MISSING_DAY_SHARE = 0.2    # 前日比と手元の前の終値が合わない銘柄がこの割合を超えたら、間の日が抜けているとみなす
OPEN_HOUR = 9              # 前の営業日の分が出そろう時刻（JST）
NOTE_DAYS = 7              # 知らせを残す日数


def download(path: str) -> bytes:
    request = urllib.request.Request(BASE_URL + path, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def read_codes(path: Path, keep=lambda row: True) -> set[str]:
    if not path.exists():
        return set()
    with path.open(encoding="utf-8-sig", newline="") as f:
        return {r["code"].strip() for r in csv.DictReader(f) if r.get("code") and keep(r)}


def load_target_codes(data_dir: Path, asset_types: list[str]) -> set[str]:
    """更新の対象＝master.csvの上場中（指定の種類）−delisted.csv＋extra_targets.csv（両方に登録された銘柄は更新する）。"""
    listed = read_codes(data_dir / "master.csv", lambda r: r["status"] == "listed" and r["asset_type"] in asset_types)
    return (listed - read_codes(data_dir / "delisted.csv")) | read_codes(data_dir / "extra_targets.csv")


def parse_links(html: str) -> dict:
    """ページのリンクから、日別・月別の株価と、月別・年別の分割データの場所を集める。"""
    links = {"day": {}, "month": {}, "split_month": {}, "split_year": {}}
    for m in re.finditer(r"""href\s*=\s*["']?((?:stock|split)/[^"'\s>]+\.zip)""", html):
        path = m[1]
        if d := re.fullmatch(r"stock/thisMonth/stq_(\d{4})(\d{2})(\d{2})\.zip", path):
            links["day"]["-".join(d.groups())] = path
        elif d := re.fullmatch(r"stock/pastMonth/(\d{4})(\d{2})\.zip", path):
            links["month"][f"{d[1]}-{d[2]}"] = path
        elif d := re.fullmatch(r"split/thisMonth/18_kenri(\d{2})(\d{2})\.zip", path):
            links["split_month"][f"20{d[1]}-{d[2]}"] = path
        elif d := re.fullmatch(r"split/pastMonth/(\d{4})\.zip", path):
            links["split_year"][d[1]] = path
    if not links["month"] or not (links["split_month"] or links["split_year"]):
        raise sh.FormatError("ページの中に株価データのリンクが見つかりません")
    return links


def months_to_fetch(links: dict, covered: str, checked_month: str) -> list[str]:
    """日別の一覧から消えた分を補うために取る月別ファイル。前回までの月に平日が残っていなければ取らない。"""
    def last_weekday(month: str) -> str:
        y, m = (int(v) for v in month.split("-"))
        day = date(y, m, monthrange(y, m)[1])
        while day.weekday() >= 5:
            day -= timedelta(days=1)
        return day.isoformat()
    return [m for m in sorted(links["month"]) if m > checked_month and last_weekday(m) > covered]


class PriceStore:
    """株価CSVの読み書きをまとめる。saveを呼ぶまでファイルは変えない。"""
    def __init__(self, directory: Path):
        self.directory, self.cache, self.changed = directory, {}, set()

    def get(self, code: str):
        if code not in self.cache:
            self.cache[code] = sh.load_prices(self.directory / f"{code}.csv")
        return self.cache[code]

    def set(self, code: str, rows):
        self.cache[code] = rows
        self.changed.add(code)

    def save(self):
        for code in self.changed:
            sh.save_prices(self.directory / f"{code}.csv", self.cache[code])


def apply_day(day: str, quotes: dict, targets: set[str], store: PriceStore, splits: list[dict], now: str) -> dict:
    """1日分の終値を足す。分割・併合のフラグがあれば過去の値を直す。戻り値は件数などの要約。"""
    known = {(s["code"], s["ex_date"]) for s in splits}
    added = compared = mismatched = 0
    for code in sorted(targets & quotes.keys()):
        quote, rows = quotes[code], store.get(code)
        if rows and rows[-1][0] >= day:
            continue
        prev = rows[-1][1] if rows else None
        close = quote["close"]
        if rows and sh.has_split_flag(quote["flag"]) and (code, day) not in known:
            ratio = sh.estimate_ratio(quote["flag"], prev, close)
            splits.append({"code": code, "ex_date": day, "ratio": ratio, "status": "estimated" if ratio else "pending", "updated_at": now})
            if ratio:
                rows = sh.adjust_before(rows, day, ratio)
        elif prev and close is not None and quote["diff"] is not None:
            compared += 1
            base = close - quote["diff"]
            mismatched += abs(prev - base) > max(1.0, base * 0.001)
        if close is not None:
            store.set(code, rows + [(day, close)])
            added += 1
    return {"added": added, "compared": compared, "mismatched": mismatched}


def close_pending(splits: list[dict], checked_month: str, now: str):
    """その月の分割データが出ても載っていない保留分は、分割ではなかった（株主割当の増資など）として閉じる。"""
    for s in splits:
        if s["status"] == "pending" and s["ex_date"][:7] <= checked_month:
            s.update(status="none", updated_at=now)


def apply_split_data(entries: list[dict], targets: set[str], store: PriceStore, splits: list[dict], now: str) -> list[str]:
    """公開された分割・併合データで、推定・保留の比率を確定する。おかしいものは直さず、知らせの文を返す。"""
    by_key = {(s["code"], s["ex_date"]): s for s in splits}
    notes = []
    for e in entries:
        code, ex_date, ratio = e["code"], e["ex_date"], e["ratio"]
        if code not in targets:
            continue
        current = by_key.get((code, ex_date))
        applied = current["ratio"] if current and current["status"] in ("estimated", "confirmed") else 1.0
        if abs(applied / ratio - 1) > 1e-6:
            rows = store.get(code)
            move = sh.move_at(rows, ex_date)
            if move is not None:
                if not sh.is_plausible(move * applied, ratio):  # applied分は調整済みなので元の値動きに戻して比べる
                    notes.append(f"{code}の{ex_date}の分割データ（{ratio:g}倍）が値動きと合いません")
                    continue
                store.set(code, sh.adjust_before(rows, ex_date, ratio / applied))
            elif not rows or rows[0][0] >= ex_date:
                continue  # 権利落ち前の株価がないので直すものがない
            else:
                store.set(code, sh.adjust_before(rows, ex_date, ratio / applied))
        if current:
            current.update(ratio=ratio, status="confirmed", updated_at=now)
        else:
            splits.append({"code": code, "ex_date": ex_date, "ratio": ratio, "status": "confirmed", "updated_at": now})
    return notes


def fetch_split_entries(links: dict, checked: str, get) -> tuple[list[dict], str]:
    """まだ確かめていない月の分割・併合データを取る。"""
    entries, newest = [], checked
    for month in sorted(m for m in links["split_month"] if m > checked):
        entries += sh.read_split_zip(get(links["split_month"][month]))
        newest = max(newest, month)
    # 年が変わると月別の一覧から消えて年別にまとまる
    for year in sorted(y for y in links["split_year"] if f"{y}-12" > checked):
        if f"{year}-12" in links["split_month"]:
            continue
        found = [e for e in sh.read_split_zip(get(links["split_year"][year])) if e["ex_date"][:7] > checked]
        entries += found
        newest = max([newest] + [e["ex_date"][:7] for e in found])
    return entries, newest


def main():
    parser = argparse.ArgumentParser(description="SoftHompoから未取得の日の終値を取り、株価CSVへ足す")
    parser.add_argument("--data-dir", default="../../../data/stock_data/stock", help="stock_dataのstockフォルダ")
    parser.add_argument("--asset-types", default="内国株式,ETF・ETN", help="master.csvから対象にするasset_type（カンマ区切り）")
    parser.add_argument("--force", action="store_true", help="その日の確認が済んでいても、もう一度確かめる")
    parser.add_argument("--max-requests", type=int, default=0, help="1回の実行での通信の上限（0は上限なし）。超えたら打ち切る")
    parser.add_argument("--wait-seconds", type=float, default=WAIT_SECONDS, help="続けて取るときの間隔（秒）")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    status_path, splits_path = data_dir / "bulk_update_status.json", data_dir / "price_splits.csv"
    status = json.loads(status_path.read_text(encoding="utf-8"))
    now_dt = datetime.now(JST)
    now, today = now_dt.strftime("%Y-%m-%d %H:%M:%S"), now_dt.date().isoformat()
    if status.get("checked_date") == today and not args.force:
        print(f"今日（{today}）の確認は済んでいるため、何もしません")
        return 0

    if now_dt.hour < OPEN_HOUR and not args.force:
        # 予約の実行が遅れて夜中に始まったとき。ここで確認済みにすると、朝に出る分をその日に取れなくなる
        print(f"{OPEN_HOUR}時より前のため、何もしません")
        return 0

    requests = 0

    def get(path: str) -> bytes:
        nonlocal requests
        if args.max_requests and requests >= args.max_requests:
            raise RuntimeError(f"通信の上限（{args.max_requests}回）に達したため打ち切りました")
        if requests:
            time.sleep(max(args.wait_seconds, WAIT_SECONDS))
        requests += 1
        return download(path)

    targets = load_target_codes(data_dir, [a.strip() for a in args.asset_types.split(",") if a.strip()])
    store, splits = PriceStore(data_dir / "prices"), sh.load_splits(splits_path)
    covered, notes, error = status["covered_date"], [], None

    try:
        links = parse_links(get(PAGE).decode("utf-8-sig"))
        checked_month = status.get("checked_month", "")
        days = {}  # 日付 → CSVの中身
        for month in months_to_fetch(links, covered, checked_month):
            days.update({d: raw for d, raw in sh.read_price_zip(get(links["month"][month])).items() if d > covered})
            checked_month = month
        for day in sorted(d for d in links["day"] if d > covered and d not in days):
            days.update(sh.read_price_zip(get(links["day"][day])))
        for day in sorted(days):
            quotes = sh.parse_prices(days[day], day)
            result = apply_day(day, quotes, targets, store, splits, now)
            print(f"{day}: 終値を{result['added']}銘柄に追加（前日比が合わない {result['mismatched']}/{result['compared']}）")
            if result["compared"] and result["mismatched"] / result["compared"] > MISSING_DAY_SHARE:
                notes.append(f"{day}の前日比が合わない銘柄が多く、間の日が抜けている可能性があります")
            covered = day
            # 載っているのに取引がない銘柄（更新が止まっているのとは違うので、鮮度チェックで数えない）
            status["no_trade_codes"] = sorted(c for c in targets & quotes.keys() if quotes[c]["close"] is None)
            # 載っているが対象外の銘柄（update_listings.pyが、新しく上場した会社を東証の銘柄か見分けるのに使う）
            status["untracked_codes"] = sorted(quotes.keys() - targets)
        status["checked_month"] = checked_month

        entries, checked_split = fetch_split_entries(links, status.get("split_checked_month", ""), get)
        notes += apply_split_data(entries, targets, store, splits, now)
        close_pending(splits, checked_split, now)
        status["split_checked_month"] = checked_split
        status["checked_date"] = today
    except Exception as e:  # 通信・形の違いのどちらでも、そこまでに読めた日の分だけ残して知らせる
        error = f"{type(e).__name__}: {e}"
        print(f"取得できませんでした: {error}", file=sys.stderr)

    store.save()
    sh.save_splits(splits_path, splits)
    status.update(
        covered_date=covered,
        finished_at=now_dt.isoformat(timespec="seconds"),
        last_error=f"{today} {error}" if error else "",
        **({} if error else {"last_success_at": now_dt.isoformat(timespec="seconds")}),
        pending_splits=sorted({s["code"] for s in splits if s["status"] == "pending"}),
    )
    # 知らせは1週間残す（TOPの「要対応」に出す）
    oldest = (now_dt.date() - timedelta(days=NOTE_DAYS)).isoformat()
    status["notes"] = [n for n in status.get("notes", []) if n["date"] > oldest] + [{"date": today, "text": t} for t in notes]
    status_path.write_text(json.dumps(status, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"完了: {covered}の分まで取得済み／直したファイル{len(store.changed)}件／通信{requests}回")
    return 1 if error else 0


if __name__ == "__main__":
    sys.exit(main())
