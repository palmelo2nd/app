# [ST-EDINET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
"""
EDINET（金融庁）のAPIから有価証券報告書を取り、内国株式の業績8項目（financials.csv）と配当実績（dividends.csv）を
今の株数の基準にそろえて書くスクリプト（2026-12-14、brain #-492。IRBANKの自動取得の代わり）。

手元のPCの定期処理（stock/tools/stock_local.py、2026-12-16〜。brain #-579）が毎日1回実行する。
  1. 書類一覧：前回の続きの日から昨日までの日付ごとの一覧（documents.json?type=2）を取り、上場中の内国株式の
     有価証券報告書（docTypeCode 120）と訂正（130）を edinet/docs.csv の取得待ちに足す。取れなかった日は次の回に取り直す
  2. 過去の分（初回）：10年前まで、1回に --backfill-days 日ずつ、さかのぼって一覧を取る
  3. 書類：取得待ちを新しい順に、1秒以上の間隔でCSV（type=5）を取り、値を edinet/values.csv に置く（報告書のまま）。
     配当・EPSはその年の報告書だけから取るので、全部の年の報告書を取る
  4. 組み立て：values.csv と分割の記録（split_history.csv＋price_splits.csv）から、年・項目ごとに新しい報告書の値を採り、
     financials.csv・dividends.csv の該当の年を置き換え、financials_recent.csv を作り直す。
     EDINETで入らなかった年（IRBANK由来の古い年など）はそのまま残す
  取れない・読めない書類は、値を変えずに edinet_status.json の notices に出す（アプリのデータ更新＞配当情報・TOPの要対応）。

キー: 環境変数 EDINET_API_KEY（GitHubのsecret）。ローカルでは --env-file の EDINET_API_KEY=… を読む。画面・記録に出さない。
入力: --data-dir（stock_data/stock）の master.csv・delisted.csv・split_history.csv・price_splits.csv
出力: edinet/docs.csv・edinet/values.csv・edinet_status.json・financials.csv・financials_recent.csv・dividends.csv
"""
import argparse
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import edinet as ed

JST = timezone(timedelta(hours=9))
API = "https://api.edinet-fsa.go.jp/api/v2/"
WAIT_SECONDS = 1.1
YEARS_BACK = 10
# 知らせは上限なしで全部書き、種類（kind）を付ける。アプリは種類ごとの件数と保有分を出す（2026-12-22、brain #-607。前は300件で切っていた）
NOTICE_KINDS = [  # (種類, 文に含まれる言葉)。上から順に当てる
    ("year_shift", "3割以上違います"),       # 処理済み：決算期の変更などで年がずれた年は、その年の報告書の値を使った
    ("eps_split", "分割の基準が決められません"),  # EPSは前の値のまま
    ("no_revenue", "売上の欄が見つかりません"),
    ("irregular", "決算期の変更による"),       # 処理済み：12か月でない期（2026-12-25、brain #-635）
    ("split_candidate", "記録に無い分割"),     # 株数だけがきれいな倍率で変わった。EPSで確かめられないので当てていない
]


def notice_kind(message: str) -> str:
    return next((k for k, w in NOTICE_KINDS if w in message), "other")
SAVE_EVERY = 50  # 書類をこの件数ごとに保存する（手元のPCで止まっても失うのは1分ほど。2026-12-16、brain #-579。前は200）
DOC_HEADERS = ["doc_id", "code", "doc_type", "parent_doc_id", "period_end", "submitted", "status", "message", "updated_at"]
VALUE_HEADERS = (["doc_id", "code", "fy_end", "submitted", "basis_date", "rel", "has_opinc"] + ed.BASE_FIELDS
                 + ["period_start", "period_end"] + ed.EXTRA_FIELDS + ed.DIV_FIELDS)
# period_start・period_end：その欄の期間（表紙の当期・前期の期間。当期と前期の欄だけ、ほかは空。2026-12-25、brain #-635）
# ordinary_profit・bps・deposits・loans：金融の会社向けに足した4項目（2026-12-25、brain #-636。それより前に取った報告書は
# edinet_extra.py が取り直して埋める。埋まるまでは空）
INFERRED_HEADERS = ["code", "ex_date", "ratio", "period_from", "period_to", "shares_ratio", "eps_ratio", "status", "updated_at"]
FIN_HEADERS = ["code", "metric", "year", "value", "is_forecast", "updated_at"]
DIV_HEADERS = ["code", "year", "amount", "is_forecast", "updated_at", "source"]
# dividends.csv の source（書いた元。2026-12-17、brain #-594）：edinet＝この台本の実績／tanshin＝配当予想の台本
# （fetch_div_forecast.py）／manual＝アプリの「1株配当の手動登録」／irbank＝2026-12-14より前（IRBANKの時代）
FIN_METRICS = ["revenue", "op_margin", "eps", "roe", "equity_ratio", "op_cf", "cash", "payout",
               "ordinary_profit", "bps", "deposits", "loans"]  # 後ろの4つは2026-12-25、brain #-636
YEN_METRICS = {"revenue", "op_cf", "cash", "ordinary_profit", "deposits", "loans"}
RECENT_FROM_YEAR = 2014
KEEP_PAST_YEARS = 10  # 「過去10年＋今年」だけ書く。それより前は毎年1月に trim_old_years.py が保管庫へ移す（2026-12-18、brain #-608）


class ApiError(Exception):
    pass


# ---- 通信 ----

class Client:
    def __init__(self, key: str, list_cache: Path | None = None, doc_cache: Path | None = None):
        self.key = key
        self.list_cache = list_cache
        self.doc_cache = doc_cache
        self.last = 0.0

    def _get(self, path: str, params: str) -> bytes:
        wait = WAIT_SECONDS - (time.monotonic() - self.last)
        if wait > 0:
            time.sleep(wait)
        url = f"{API}{path}?{params}&Subscription-Key={self.key}"
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                body = r.read()
        except urllib.error.HTTPError as e:
            raise ApiError(f"HTTP {e.code}（{path}）") from None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise ApiError(f"通信できません（{path}：{type(e).__name__}）") from None
        finally:
            self.last = time.monotonic()
        return body

    def day_list(self, day: str) -> list[dict]:
        if self.list_cache and (self.list_cache / f"{day}.json").exists():
            data = json.loads((self.list_cache / f"{day}.json").read_text(encoding="utf-8"))
        else:
            body = self._get("documents.json", f"date={day}&type=2")
            try:
                data = json.loads(body.decode("utf-8"))
            except ValueError:
                raise ApiError(f"{day}の書類一覧がJSONではありません") from None
        meta = data.get("metadata", {})
        if str(meta.get("status")) != "200":
            raise ApiError(f"{day}の書類一覧が取れません（{meta.get('status')} {meta.get('message')}）")
        return data.get("results") or []

    def document_csv(self, doc_id: str) -> bytes:
        if self.doc_cache and (self.doc_cache / f"{doc_id}.zip").exists():
            return (self.doc_cache / f"{doc_id}.zip").read_bytes()
        body = self._get(f"documents/{doc_id}", "type=5")
        if body[:1] == b"{":  # エラーはJSONで返る
            try:
                meta = json.loads(body.decode("utf-8")).get("metadata", {})
            except ValueError:
                meta = {}
            raise ApiError(f"書類が取れません（{meta.get('status')} {meta.get('message')}）")
        return body


def read_key(env_file: Path | None) -> str:
    key = os.environ.get("EDINET_API_KEY", "").strip()
    if not key and env_file and env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if line.startswith("EDINET_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"').strip("'")
    if not key:
        sys.exit("EDINET_API_KEY がありません（GitHubのsecret、またはローカルの--env-file）")
    return key


# ---- ファイル ----

def read_csv(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def write_csv(path: Path, rows: list[dict], headers: list[str]):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with tmp.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=headers, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows(rows)
    tmp.replace(path)


def write_status(path: Path, status: dict):
    """一時ファイルを経て置き換える（書く途中で止まっても壊れた状態ファイルを残さない）。"""
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(status, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def target_codes(data_dir: Path) -> set[str]:
    listed = {r["code"] for r in read_csv(data_dir / "master.csv") if r.get("status") == "listed" and r.get("asset_type") == "内国株式"}
    return listed - {r["code"] for r in read_csv(data_dir / "delisted.csv")}


def load_splits(data_dir: Path) -> dict[str, list[tuple[date, float]]]:
    out = defaultdict(dict)
    for r in read_csv(data_dir / "split_history.csv"):
        out[r["code"]][r["ex_date"]] = float(r["ratio"])
    for r in read_csv(data_dir / "price_splits.csv"):
        if r.get("status") in ("confirmed", "estimated") and r.get("ratio"):
            out[r["code"]][r["ex_date"]] = float(r["ratio"])
    return {c: sorted((date.fromisoformat(d), v) for d, v in m.items()) for c, m in out.items()}


# ---- 1・2 書類一覧 ----

def add_hits(results: list[dict], codes: set[str], docs: dict, now: str) -> int:
    n = 0
    for r in results:
        code = (r.get("secCode") or "")[:4]
        if code not in codes or r.get("docTypeCode") not in ("120", "130"):
            continue
        if r.get("withdrawalStatus") not in (None, "0"):
            continue
        doc_id = r["docID"]
        if doc_id in docs:
            continue
        no_csv = r.get("csvFlag") != "1"  # CSVの無い書類は取らず、知らせに出す
        docs[doc_id] = {"doc_id": doc_id, "code": code, "doc_type": r["docTypeCode"], "parent_doc_id": r.get("parentDocID") or "",
                        "period_end": r.get("periodEnd") or "", "submitted": (r.get("submitDateTime") or "")[:16],
                        "status": "error" if no_csv else "queued", "message": "CSVが無い書類（一覧のcsvFlag）" if no_csv else "",
                        "updated_at": now}
        n += 1
    return n


def fetch_lists(client: Client, status: dict, codes: set[str], docs: dict, today: date, backfill_days: int, now: str, log) -> list[str]:
    errors = []
    yesterday = today - timedelta(days=1)
    # 前に進む分（前回の続き〜昨日）。初回は昨日の分から始め、さかのぼりも昨日の前の日から
    checked = status.get("list_checked_until")
    day = date.fromisoformat(checked) + timedelta(days=1) if checked else yesterday
    if not checked:
        status["list_backfill_from"] = yesterday.isoformat()
    added = 0
    while day <= yesterday:
        try:
            added += add_hits(client.day_list(day.isoformat()), codes, docs, now)
        except ApiError as e:
            errors.append(str(e))
            break
        status["list_checked_until"] = day.isoformat()
        day += timedelta(days=1)
    log(f"書類一覧（前へ）: {status.get('list_checked_until')}まで、取得待ちに{added}件")
    # さかのぼる分
    limit = date(today.year - YEARS_BACK, today.month, min(today.day, 28))
    back = date.fromisoformat(status.get("list_backfill_from") or (yesterday + timedelta(days=1)).isoformat())
    added, n = 0, 0
    while n < backfill_days and back > limit and not errors:
        d = back - timedelta(days=1)
        try:
            added += add_hits(client.day_list(d.isoformat()), codes, docs, now)
        except ApiError as e:
            errors.append(str(e))
            break
        back = d
        status["list_backfill_from"] = d.isoformat()
        n += 1
    status["backfill_done"] = back <= limit
    log(f"書類一覧（さかのぼり）: {status.get('list_backfill_from')}まで（{n}日）、取得待ちに{added}件")
    return errors


# ---- 3 書類 ----

def fy_of(doc: dict) -> str:
    return doc.get("period_end") or ""


def fetch_docs(client: Client, docs: dict, values: dict, deadline: float, max_docs: int, now: str, log, save=None) -> tuple[list[str], list[dict]]:
    notices, errors = [], []
    done = 0
    while done < max_docs and time.monotonic() < deadline:
        queue = [d for d in docs.values() if d["status"] == "queued"]
        if not queue:
            break
        # 元の報告書を新しい順に。訂正は元が済んでから（元を取っていなければ最後に）
        def waiting(d):
            parent = docs.get(d.get("parent_doc_id") or "")
            return d["doc_type"] == "130" and parent is not None and parent["status"] == "queued"
        queue.sort(key=lambda d: d["submitted"], reverse=True)
        queue.sort(key=waiting)
        doc = queue[0]
        try:
            rep = ed.extract(ed.read_zip(client.document_csv(doc["doc_id"])))
            if rep["code"] and rep["code"] != doc["code"]:  # 報告書に証券コードが無い（「－」）ときは一覧の値を使う
                raise ed.ReadError(f"証券コードが一覧（{doc['code']}）と違います（{rep['code']}）")
            # EPSの基準の日：訂正は元の報告書の提出日（元が一覧に無ければ訂正の提出日）
            parent = docs.get(doc.get("parent_doc_id") or "") if doc["doc_type"] == "130" else None
            basis_date = (parent or doc)["submitted"][:10]
            rows = []
            for rel, v in rep["years"].items():
                if not any(v.get(f) not in (None, "") for f in ed.RAW_FIELDS):
                    continue
                row = {"doc_id": doc["doc_id"], "code": doc["code"], "fy_end": rep["fy_end"].isoformat(),
                       "submitted": doc["submitted"][:10], "basis_date": basis_date, "rel": rel, "has_opinc": "1" if rep["has_opinc"] else "0"}
                for f in ed.RAW_FIELDS:
                    x = ed.num(v.get(f))
                    row[f] = "" if x is None else f"{x:.10g}"
                set_period(row, rep["periods"].get(rel))
                rows.append(row)
            values[doc["doc_id"]] = rows
            if doc["doc_type"] == "130" or not doc.get("period_end"):
                doc["period_end"] = rep["fy_end"].isoformat()
            doc["status"], doc["message"] = "ok", "／".join(rep["notes"])
            for msg in rep["notes"]:
                notices.append({"code": doc["code"], "doc_id": doc["doc_id"], "message": msg, "date": now[:10]})
        except ApiError as e:
            log(f"  {doc['doc_id']} {doc['code']}: {e}")
            doc["message"], doc["updated_at"] = str(e), now
            if "404" not in str(e):
                # 通信の失敗は取得待ちのまま、この回は打ち切る（次の回に取り直す）
                errors.append(f"{doc['doc_id']}（{doc['code']}）：{e}")
                break
            doc["status"] = "error"
            notices.append({"code": doc["code"], "doc_id": doc["doc_id"], "message": f"書類が取れません：{e}", "date": now[:10]})
        except ed.ReadError as e:
            doc["status"], doc["message"] = "error", str(e)
            notices.append({"code": doc["code"], "doc_id": doc["doc_id"], "message": f"読めません：{e}", "date": now[:10]})
        doc["updated_at"] = now
        done += 1
        if done % SAVE_EVERY == 0:
            log(f"  書類 {done}件")
            if save:
                save()  # 途中で止まっても取った分が残るように
    log(f"書類: {done}件を処理（残りの取得待ち {sum(1 for d in docs.values() if d['status'] == 'queued')}件）")
    return errors, notices


def span(days: int) -> str:
    return f"{days}日" if days < 45 else f"{round(days / 30.4)}か月"


def set_period(row: dict, period):
    start, end = period or (None, None)
    row["period_start"] = start.isoformat() if start else ""
    row["period_end"] = end.isoformat() if end else ""


# ---- 4 組み立て ----

def fmt(metric: str, v: float) -> str:
    if metric in YEN_METRICS:
        return str(int(round(v)))
    return f"{v:.2f}".rstrip("0").rstrip(".")


def load_listed_on(data_dir: Path) -> dict[str, date]:
    """上場日（listing_dates.csv）。2026-12-18に東証の新規上場一覧（2021年12月以降）と株価の始まりの日から作った
    （2017年より前から上場の会社と、決め切れない会社は載せていない）。それより後に株価が始まった会社は、株価の最初の日を上場日とみなす。"""
    path = data_dir / "listing_dates.csv"
    out, as_of = {}, ""
    if path.exists():
        for r in read_csv(path):
            if r.get("listed_on"):
                out[r["code"]] = date.fromisoformat(r["listed_on"])
            as_of = max(as_of, r.get("updated_at") or "")
    if as_of:
        for p in (data_dir / "prices").glob("*.csv"):
            if p.stem in out:
                continue
            with p.open(encoding="utf-8") as f:
                next(f, None)
                first = (next(f, "") or "")[:10]
            if first > as_of:
                out[p.stem] = date.fromisoformat(first)
    return out


def build(data_dir: Path, values: dict, docs: dict, now: str, log) -> list[dict]:
    splits = load_splits(data_dir)
    by_code = defaultdict(list)
    for doc_id, rows in values.items():
        d = docs.get(doc_id)
        if not d or d["status"] != "ok" or not rows:
            continue
        rep = {"doc_id": doc_id, "code": rows[0]["code"], "fy_end": date.fromisoformat(rows[0]["fy_end"]),
               "submitted": date.fromisoformat(rows[0]["submitted"]),
               "basis_date": date.fromisoformat(rows[0].get("basis_date") or rows[0]["submitted"]), "has_opinc": rows[0]["has_opinc"] == "1", "years": {},
               "correction": d.get("doc_type") == "130"}
        rep["periods"] = {}
        for r in rows:
            rep["years"][int(r["rel"])] = {f: ed.num(r.get(f)) for f in ed.RAW_FIELDS}
            if r.get("period_end"):
                rep["periods"][int(r["rel"])] = (ed.iso_date(r.get("period_start")), ed.iso_date(r["period_end"]))
        by_code[rep["code"]].append(rep)

    notices = []
    final = {}
    listed_on = load_listed_on(data_dir)
    # 12月は翌年の扱い（2026-12-18、ご本人「1月の更新まで1か月ほどなので、2016年を今移してよい」）
    first_year = (datetime.now(JST) + timedelta(days=31)).year - KEEP_PAST_YEARS
    inferred_rows = []
    irregular_years = defaultdict(set)  # 短い期を外した年。12か月の期に無い項目は、前に書いた短い期の値を消す（検査役が見つけた）
    for code, reps in by_code.items():
        # 決算期の並びから各欄の期末を当てる（決算期を変えた会社の年のずれ。2026-12-25、brain #-635）
        known = ed.company_periods(reps)
        known_ends = sorted(known)
        ends = [ed.column_ends(rep, known, known_ends) for rep in reps]
        all_ends = {e for rep, es in zip(reps, ends) for rel, e in es.items() if rel in rep["years"]}
        skip = ed.short_periods(all_ends, known, known_ends)
        irregular_years[code] = {e.year for e in skip}
        for e, days in sorted(skip.items()):
            if e.year >= first_year:
                notices.append({"code": code, "doc_id": "", "date": now[:10], "message":
                                f"{e.year}年は決算期の変更による{span(days)}の期（{e}まで）があり、12か月の期の値を使いました"})
        for e in sorted(all_ends):
            d = ed.period_days(e, known, known_ends)
            if e.year >= first_year and d < ed.FULL_DAYS and e not in skip and e in known:
                notices.append({"code": code, "doc_id": "", "date": now[:10], "message":
                                f"{e.year}年は決算期の変更による{span(d)}の期（{e}まで）の値です"})
        # 記録に無い分割・併合（株数とEPSの両方で確かめられたものだけ当てる）
        code_splits = splits.get(code, [])
        found = ed.infer_splits(reps, ends, code_splits, first_year)
        for f in found:
            inferred_rows.append({"code": code, "ex_date": f["ex_date"].isoformat() if f["ex_date"] else "",
                                  "ratio": f"{f['ratio']:.6g}", "period_from": f["period_from"].isoformat(),
                                  "period_to": f["period_to"].isoformat(), "shares_ratio": f"{f['shares_ratio']:.4f}",
                                  "eps_ratio": f"{f['eps_ratio']:.4f}" if f["eps_ratio"] else "", "status": f["status"], "updated_at": now})
            if f["status"] == "candidate":
                notices.append({"code": code, "doc_id": "", "date": now[:10], "message":
                                f"{f['period_from']}〜{f['period_to']}に発行済株式数が{f['shares_ratio']:.2f}倍になり、記録に無い分割・併合の"
                                f"疑いがあります（EPSで確かめられないので当てていません）"})
        applied = [(f["ex_date"], f["ratio"]) for f in found if f["status"] == "applied"]
        if applied:
            code_splits = sorted(code_splits + applied)
        ref_eps = later_eps(reps, ends, code_splits)
        # 1回目で各年の配当・EPSを出し、2回目で期末〜提出日に分割がある年の基準を、前の年の欄の書き直しで見分ける
        # （2026-12-28、brain #-678。378Aヒット2026年6月期のEPSが二重に割られていた。配当は今の値では見分けられず未対応）
        # 分割の年が続く会社（3038）は前の年の値が1回目では誤るので、値が落ち着くまで繰り返す（検査役が見つけた）
        first = ed.combine(reps, [ed.adjust(rep, code_splits, es, skip, ref_eps)[0] for rep, es in zip(reps, ends)], skip)[0]
        for _ in range(MAX_CONTEXT_PASSES):
            out = [ed.adjust(rep, code_splits, es, skip, ref_eps, year_context(first, es)) for rep, es in zip(reps, ends)]
            again = ed.combine(reps, [a for a, _ in out], skip)[0]
            if again == first:
                break
            first = again
        adjusted = []
        for rep, (a, notes) in zip(reps, out):
            adjusted.append(a)
            notices += [{"code": code, "doc_id": rep["doc_id"], "message": m, "date": now[:10]} for m in notes]
        final[code], notes = ed.combine(reps, adjusted, skip)
        final[code] = {y: v for y, v in final[code].items() if y >= first_year}  # 古い年は書かない（保管庫へ移した年を戻さない）
        if code in listed_on:
            # 上場前の決算期は書かない（2026-12-18、ご本人「上場の時期より前は業績も株価もローカルへ」、brain #-608）
            fy = max(r["fy_end"] for r in reps)
            final[code] = {y: v for y, v in final[code].items() if ed.year_end_for(fy, fy.year - y) >= listed_on[code]}
        notices += [{"code": code, "doc_id": "", "message": m, "date": now[:10]} for m in notes]

    # financials.csv
    fin = {(r["code"], r["metric"], r["year"]): r for r in read_csv(data_dir / "financials.csv")}
    changed = 0
    for code, years in final.items():
        for year, vals in years.items():
            for m in FIN_METRICS:
                if m not in vals:
                    if year in irregular_years[code] and (code, m, str(year)) in fin                             and fin[(code, m, str(year))]["is_forecast"] == "False":
                        del fin[(code, m, str(year))]
                        changed += 1
                    continue
                key = (code, m, str(year))
                v = vals[m]
                if v is None:
                    if key in fin:
                        del fin[key]
                        changed += 1
                    continue
                text = fmt(m, v)
                old = fin.get(key)
                if not old or old["value"] != text or old["is_forecast"] != "False":
                    fin[key] = {"code": code, "metric": m, "year": str(year), "value": text, "is_forecast": "False", "updated_at": now}
                    changed += 1
    fin_rows = sorted(fin.values(), key=lambda r: (r["code"], r["metric"], int(r["year"])))
    write_csv(data_dir / "financials.csv", fin_rows, FIN_HEADERS)

    # dividends.csv
    div = {(r["code"], r["year"]): r for r in read_csv(data_dir / "dividends.csv")}
    div_changed = 0
    for code, years in final.items():
        for year, vals in years.items():
            if vals.get("dividend") is None:
                old = div.get((code, str(year)))
                if year in irregular_years[code] and old and old["is_forecast"] == "False" and old.get("source") != "manual":
                    del div[(code, str(year))]  # 12か月の期は無配（短い期の配当を残さない）
                    div_changed += 1
                continue
            key = (code, str(year))
            text = fmt("dividend", vals["dividend"])
            old = div.get(key)
            if not old or old["amount"] != text or old["is_forecast"] != "False":
                div[key] = {"code": code, "year": str(year), "amount": text, "is_forecast": "False", "updated_at": now,
                            "source": "edinet"}
                div_changed += 1
            elif old.get("source") == "irbank":
                # 値が同じでも、EDINETで裏付けが取れたので書いた元の印を直す（2026-12-18、brain #-608）
                old["source"], old["updated_at"] = "edinet", now
                div_changed += 1
    write_csv(data_dir / "dividends.csv", sorted(div.values(), key=lambda r: (r["code"], int(r["year"]))), DIV_HEADERS)

    write_recent(data_dir, fin_rows)
    write_csv(data_dir / "edinet/inferred_splits.csv", sorted(inferred_rows, key=lambda r: (r["code"], r["period_to"])), INFERRED_HEADERS)
    log(f"記録に無い分割: 当てた{sum(1 for r in inferred_rows if r['status'] == 'applied')}件・候補{sum(1 for r in inferred_rows if r['status'] == 'candidate')}件")
    log(f"組み立て: {len(final)}社、financials.csv {changed}か所・dividends.csv {div_changed}か所を書き換え")
    return notices


MAX_CONTEXT_PASSES = 5  # year_context の繰り返しの上限


def year_context(first: dict, es: dict) -> dict:
    """報告書の前の年（欄1の期末の年）のEPS・配当（組み立ての値、今の基準）。adjust の ctx（2026-12-28、brain #-678）。"""
    y, py = es[0].year, es.get(1, ed.year_end_for(es[0], 1)).year
    prev = first.get(py, {}) if py != y else {}
    return {"prev_eps": prev.get("eps"), "prev_div": prev.get("dividend")}


def later_eps(reps: list[dict], ends: list[dict], splits: list[tuple[date, float]]) -> dict:
    """{期末: 後の報告書（その期より後に期末がある報告書のうち最も古いもの）の同じ期のEPSを、今の基準にしたもの}。
    期末〜提出日の分割でEPSの基準が決められない年の確かめに使う（2026-12-25、brain #-635）。"""
    out, best = {}, {}
    for rep, es in zip(reps, ends):
        basis = rep.get("basis_date") or rep["submitted"]
        f = ed.split_factor(splits, basis - timedelta(days=ed.SPLIT_SUB_DAYS))
        for rel, e in es.items():
            if rel == 0:
                continue
            v = rep["years"].get(rel, {}).get("eps")
            if v is None:
                continue
            key = (rep["fy_end"], rep["submitted"])
            if e not in best or key < best[e]:
                best[e], out[e] = key, v / f
    return out


def write_recent(data_dir: Path, fin_rows: list[dict]):
    """アプリ用の軽量版（横持ち、金額は百万円）。旧C07のノートブックと同じ形。"""
    table = defaultdict(dict)
    years = set()
    for r in fin_rows:
        y = int(r["year"])
        if y < RECENT_FROM_YEAR:
            continue
        v = float(r["value"])
        table[(r["code"], r["metric"])][y] = str(int(round(v / 1e6))) if r["metric"] in YEN_METRICS else f"{v:.2f}".rstrip("0").rstrip(".")
        years.add(y)
    cols = [str(y) for y in sorted(years)]
    rows = []
    for (code, metric), vals in sorted(table.items()):
        row = {"code": code, "metric": metric}
        row.update({str(y): v for y, v in vals.items()})
        rows.append(row)
    write_csv(data_dir / "financials_recent.csv", rows, ["code", "metric"] + cols)


# ---- 全体 ----

def main():
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data-dir", type=Path, default=here.parents[2] / "data/stock_data/stock")
    parser.add_argument("--env-file", type=Path, default=None, help="ローカル実行のときのキーの置き場（EDINET_API_KEY=…）")
    parser.add_argument("--list-cache", type=Path, default=None, help="取ってある書類一覧（日付.json）の置き場（ローカルの試し用）")
    parser.add_argument("--doc-cache", type=Path, default=None, help="取ってある書類（docID.zip）の置き場（ローカルの試し用）")
    parser.add_argument("--backfill-days", type=int, default=400, help="1回にさかのぼる日数")
    parser.add_argument("--max-docs", type=int, default=100000)
    parser.add_argument("--max-minutes", type=float, default=150, help="書類を取る時間の上限（分）")
    parser.add_argument("--codes", default="", help="試し用：この証券コードだけ（カンマ区切り）")
    parser.add_argument("--skip-lists", action="store_true", help="書類一覧を取らない（取得待ちだけ処理する）")
    parser.add_argument("--build-only", action="store_true", help="取らずに組み立てだけ")
    args = parser.parse_args()

    started = time.monotonic()
    now_dt = datetime.now(JST)
    now = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    data_dir = args.data_dir
    status_path = data_dir / "edinet_status.json"
    docs_path, values_path = data_dir / "edinet/docs.csv", data_dir / "edinet/values.csv"
    status = json.loads(status_path.read_text(encoding="utf-8")) if status_path.exists() else {}
    docs = {r["doc_id"]: r for r in read_csv(docs_path)}
    values = defaultdict(list)
    for r in read_csv(values_path):
        values[r["doc_id"]].append(r)
    log = lambda s: print(s, flush=True)

    errors = []
    if not args.build_only:
        client = Client(read_key(args.env_file), args.list_cache, args.doc_cache)
        codes = target_codes(data_dir)
        if args.codes:
            codes &= set(args.codes.split(","))
        if not args.skip_lists:
            errors += fetch_lists(client, status, codes, docs, now_dt.date(), args.backfill_days, now, log)
        deadline = started + args.max_minutes * 60
        if args.codes:  # 試し：ほかの会社の取得待ちは今回だけ外す
            for d in docs.values():
                if d["code"] not in codes and d["status"] == "queued":
                    d["status"] = "held"
        def save():
            # 値を先に書く（途中で止まっても「済み」なのに値が無い書類を作らない。値だけ先にある書類は次に取り直して置き換わる）
            write_csv(values_path, [r for k in sorted(values) for r in values[k]], VALUE_HEADERS)
            write_csv(docs_path, sorted(docs.values(), key=lambda d: (d["submitted"], d["doc_id"])), DOC_HEADERS)
        if not args.skip_lists and not args.codes:
            # 一覧の進み具合を先に残す（書類の途中でPCが止まっても、次は一覧を取り直さずに続きから）
            save()
            write_status(status_path, status)
        doc_errors, _ = fetch_docs(client, docs, values, deadline, args.max_docs, now, log, save)
        errors += doc_errors
        for d in docs.values():
            if d["status"] == "held":
                d["status"] = "queued"
        save()

    notices = build(data_dir, values, docs, now, log)

    # 知らせは毎回作り直す（直ったものは消える）：読めなかった書類・欄が足りない書類と、組み立ての知らせ
    names = {r["code"]: r["name"] for r in read_csv(data_dir / "master.csv")}
    merged = []
    for d in sorted(docs.values(), key=lambda d: d["submitted"], reverse=True):
        if d["message"] and d["status"] in ("error", "ok"):
            merged.append({"code": d["code"], "doc_id": d["doc_id"], "message": d["message"], "date": d["submitted"][:10]})
    merged += notices
    kind_counts = defaultdict(int)
    for n in merged:
        n["name"] = names.get(n["code"], "")
        n["kind"] = notice_kind(n["message"])
        kind_counts[n["kind"]] += 1
    counts = defaultdict(int)
    for d in docs.values():
        counts[d["status"]] += 1
    status.update({
        "finished_at": now,
        "last_error": "／".join(errors),
        "notices": merged,
        "notice_counts": dict(kind_counts),
        "doc_counts": dict(counts),
        "companies": len({d["code"] for d in docs.values() if d["status"] == "ok"}),
    })
    write_status(status_path, status)
    log(f"記録: {status_path}（知らせ{len(merged)}件{'、失敗あり' if errors else ''}）")
    if errors:
        for e in errors:
            print(f"失敗: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
