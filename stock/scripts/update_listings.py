# [ST-TARGET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
"""
銘柄の一覧を月1回見直すスクリプト（2026-12-14、brain #788。決定事項はoffice/works/261211_株価データの取得元.md）。

手元のPCの定期処理（stock/tools/stock_local.py、StockLocal）が月1回（3日かその後の最初の回）実行する
（2026-12-17、brain #-594。jpx.co.jpにGitHubから断られるおそれがあるため。update-listings.ymlは手で動かす入口だけ残した）。
通信は東証の一覧1回・EDINETの会社一覧1回の2回だけで、間は--wait-seconds（既定5秒）あける。
  1. 東証の「上場廃止銘柄一覧」（https://www.jpx.co.jp/listing/stocks/delisted/index.html）を取り、
     コード・廃止日・理由だけをdelisting_schedule.csvへ書く（予定を含む。TOPの「要対応」が保有銘柄の予定を出す）。
     廃止日を過ぎた銘柄は、delisted.csvへ自動で登録する（noteに理由と廃止日）。
     JPXのサイトの利用条件（二次利用の制限）に配慮し、取る項目を絞り、非公開のstock_dataの中だけで使う
  2. EDINETの会社一覧（キー不要）で、master.csvに無い上場会社のうち、SoftHompoの株価に載っている
     （bulk_update_status.jsonのuntracked_codes。東証の銘柄）ものを、master.csvへ足す（source=edinet）。
     今ある行の名前・業種は変えない
  3. master.csvで上場中の内国株式のうち、EDINETの会社一覧にも東証の廃止一覧にも無いものを、
     delisting_candidates.csvへ書く（作り直す。確定は人がデータタブ「株価」の上場廃止の登録で行う）。
     優先株など5桁のコードはEDINETに載らないので除く

入力: --data-dir（stock_data/stock）のmaster.csv・delisted.csv・extra_targets.csv・bulk_update_status.json
出力: 同じフォルダのdelisting_schedule.csv・delisted.csv・master.csv・delisting_candidates.csv
取れない・形が違うときは、ファイルを変えずに終了コード1で終わる（--dry-runは書かずに結果だけ出す）
"""
import argparse
import time
import csv
import html
import io
import json
import re
import sys
import urllib.request
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

JST = timezone(timedelta(hours=9))
JPX_URL = "https://www.jpx.co.jp/listing/stocks/delisted/index.html"
EDINET_URL = "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/codelist/Edinetcode.zip"
MIN_JPX_ROWS = 5        # これより少なければ、ページの形が変わったとみなす（年明けは一覧が短くなりうるため小さめ）
MIN_EDINET_LISTED = 3000
NAME_DROP = re.compile(r"株式会社|[\s　]+")

SCHEDULE_COLUMNS = ["code", "delist_date", "reason", "fetched_at"]
CANDIDATE_COLUMNS = ["code", "name", "reason", "detected_at"]


class FormatError(Exception):
    pass


def download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def read_csv(path: Path) -> tuple[list[str], list[dict]]:
    if not path.exists():
        return [], []
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        return list(reader.fieldnames or []), list(reader)


def write_csv(path: Path, columns: list[str], rows: list[dict]):
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=columns, lineterminator="\n", extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def parse_jpx(page: str) -> list[dict]:
    """上場廃止銘柄一覧の表を [{code, delist_date(YYYY-MM-DD), reason}] にする。"""
    result = []
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S):
        cells = [html.unescape(re.sub(r"<[^>]+>|\s+", " ", c)).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        if len(cells) < 5 or not re.fullmatch(r"\d{4}/\d{2}/\d{2}", cells[0]):
            continue
        code = cells[2].replace(" ", "")
        if not re.fullmatch(r"[0-9A-Z]{4,5}", code):
            raise FormatError(f"東証の廃止一覧のコードが読めません: {cells[2]}")
        result.append({"code": code, "delist_date": cells[0].replace("/", "-"), "reason": cells[4]})
    if len(result) < MIN_JPX_ROWS:
        raise FormatError(f"東証の廃止一覧が{len(result)}件しか読めません")
    return result


def parse_edinet(raw_zip: bytes) -> dict[str, dict]:
    """EDINETコードリストの上場会社を {4桁コード: {name, industry}} にする（証券コードは5桁で末尾0）。"""
    with zipfile.ZipFile(io.BytesIO(raw_zip)) as z:
        text = z.read(next(n for n in z.namelist() if n.lower().endswith(".csv"))).decode("cp932")
    rows = list(csv.reader(io.StringIO(text)))
    header = rows[1] if len(rows) > 1 else []
    try:
        i_listed, i_name, i_industry, i_code = (header.index(c) for c in ("上場区分", "提出者名", "提出者業種", "証券コード"))
    except ValueError:
        raise FormatError("EDINETの会社一覧の列が想定と違います")
    result = {}
    for r in rows[2:]:
        if len(r) <= max(i_listed, i_code) or r[i_listed] != "上場" or not r[i_code]:
            continue
        code5 = r[i_code].strip()
        code = code5[:4] if len(code5) == 5 and code5.endswith("0") else code5
        result[code] = {"name": NAME_DROP.sub("", r[i_name]), "industry": r[i_industry].strip()}
    if len(result) < MIN_EDINET_LISTED:
        raise FormatError(f"EDINETの上場会社が{len(result)}件しか読めません")
    return result


def industry_table(master_rows: list[dict]) -> dict[str, dict]:
    """33業種の名前 → {33業種コード・17業種}（master.csvの今の行から作る）。表記ゆれ（末尾の「業」）も引けるようにする。"""
    table = {}
    for r in master_rows:
        name = r.get("industry33_name", "")
        if name and name not in table:
            table[name] = {k: r.get(k, "") for k in ("industry33_code", "industry33_name", "industry17_code", "industry17_name")}
    for name, v in list(table.items()):
        table.setdefault(name.rstrip("業"), v)
        table.setdefault(name + "業", v)
    return table


def plan_updates(master_rows, delisted_rows, extra_codes, untracked, jpx, edinet, now: str):
    """書き込む内容を計算する（ファイルには触らない）。"""
    today = now[:10]
    master = {r["code"]: r for r in master_rows}
    delisted_codes = {r["code"] for r in delisted_rows}

    # 1. 廃止日を過ぎた銘柄をdelisted.csvへ（master.csvにある銘柄だけ）
    new_delisted = []
    for e in sorted(jpx, key=lambda e: (e["delist_date"], e["code"])):
        if e["delist_date"] <= today and e["code"] in master and e["code"] not in delisted_codes:
            new_delisted.append({"code": e["code"], "note": f"東証の上場廃止一覧：{e['reason']}（{e['delist_date']}）", "updated_at": now})
            delisted_codes.add(e["code"])

    # 2. 新しく上場した会社をmaster.csvへ（SoftHompoに載っている＝東証の銘柄だけ）
    industries = industry_table(master_rows)
    new_master = []
    if untracked is not None:
        for code in sorted(set(edinet) - master.keys()):
            if code not in untracked:
                continue
            ind = industries.get(edinet[code]["industry"], {"industry33_name": edinet[code]["industry"]})
            new_master.append({
                "id": code, "code": code, "name": edinet[code]["name"], "market": "", "segment": "", "asset_type": "内国株式",
                "industry33_code": ind.get("industry33_code", ""), "industry33_name": ind.get("industry33_name", ""),
                "industry17_code": ind.get("industry17_code", ""), "industry17_name": ind.get("industry17_name", ""),
                "scale_code": "", "scale_name": "", "status": "listed", "source": "edinet", "as_of": today,
            })

    # 3. どちらの一覧からも確かめられない上場中の内国株式は候補に
    jpx_codes = {e["code"] for e in jpx}
    candidates = [
        {"code": r["code"], "name": r["name"], "reason": "EDINETの会社一覧に無く、東証の上場廃止一覧にも無い", "detected_at": today}
        for r in master_rows
        if r["status"] == "listed" and r["asset_type"] == "内国株式" and len(r["code"]) == 4
        and r["code"] not in edinet and r["code"] not in jpx_codes
        and r["code"] not in delisted_codes and r["code"] not in extra_codes
    ]
    schedule = [{**e, "fetched_at": now} for e in sorted(jpx, key=lambda e: (e["delist_date"], e["code"]))]
    return new_delisted, new_master, candidates, schedule


def main():
    parser = argparse.ArgumentParser(description="東証の上場廃止一覧とEDINETの会社一覧で、銘柄の一覧を見直す")
    parser.add_argument("--data-dir", default="../../../data/stock_data/stock", help="stock_dataのstockフォルダ")
    parser.add_argument("--jpx-file", help="東証の廃止一覧のHTMLを、取りに行かずにこのファイルから読む（試験用）")
    parser.add_argument("--edinet-file", help="EDINETのzipを、取りに行かずにこのファイルから読む（試験用）")
    parser.add_argument("--dry-run", action="store_true", help="書き込まずに結果だけ出す")
    parser.add_argument("--wait-seconds", type=float, default=5, help="2つの一覧を取る間の秒数")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    now = datetime.now(JST).strftime("%Y-%m-%d %H:%M:%S")
    try:
        jpx_raw = Path(args.jpx_file).read_bytes() if args.jpx_file else download(JPX_URL)
        jpx = parse_jpx(jpx_raw.decode("utf-8"))
        if not args.jpx_file and not args.edinet_file:
            time.sleep(max(args.wait_seconds, 0))
        edinet = parse_edinet(Path(args.edinet_file).read_bytes() if args.edinet_file else download(EDINET_URL))
    except Exception as e:
        print(f"取得できませんでした: {type(e).__name__}: {e}", file=sys.stderr)
        return 1

    master_cols, master_rows = read_csv(data_dir / "master.csv")
    delisted_cols, delisted_rows = read_csv(data_dir / "delisted.csv")
    _, extra_rows = read_csv(data_dir / "extra_targets.csv")
    status_path = data_dir / "bulk_update_status.json"
    status = json.loads(status_path.read_text(encoding="utf-8")) if status_path.exists() else {}
    untracked = set(status["untracked_codes"]) if "untracked_codes" in status else None

    new_delisted, new_master, candidates, schedule = plan_updates(
        master_rows, delisted_rows, {r["code"] for r in extra_rows}, untracked, jpx, edinet, now)

    print(f"東証の廃止一覧：{len(jpx)}件（うち廃止日を過ぎてdelisted.csvへ足す{len(new_delisted)}件）")
    for r in new_delisted:
        print(f"  除外へ {r['code']} {r['note']}")
    if untracked is None:
        print("新しく上場した会社：bulk_update_status.jsonにuntracked_codesがまだ無いため、今回は足しません")
    else:
        print(f"新しく上場した会社：master.csvへ{len(new_master)}件")
        for r in new_master:
            print(f"  追加 {r['code']} {r['name']}（{r['industry33_name']}）")
    print(f"上場廃止の候補：{len(candidates)}件")
    for r in candidates:
        print(f"  候補 {r['code']} {r['name']}")
    if args.dry_run:
        return 0

    write_csv(data_dir / "delisting_schedule.csv", SCHEDULE_COLUMNS, schedule)
    write_csv(data_dir / "delisting_candidates.csv", CANDIDATE_COLUMNS, candidates)
    if new_delisted:
        write_csv(data_dir / "delisted.csv", delisted_cols or ["code", "note", "updated_at"], delisted_rows + new_delisted)
    if new_master:
        write_csv(data_dir / "master.csv", master_cols, master_rows + new_master)
    return 0


if __name__ == "__main__":
    sys.exit(main())
