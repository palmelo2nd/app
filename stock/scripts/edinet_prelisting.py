# [ST-EDINET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引、stock/docs/edinet.md）
"""
上場前の年を、EDINETの上場前の書類で埋める1回きりの台本（2026-12-18、brain #-608）。

毎日の取得（fetch_edinet.py）は、書類一覧の証券コード（secCode）で会社を見分けるので、次の書類を拾えない。
そのため、上場中の会社なのにEDINETで入らない年（IRBANK由来のまま残った年）があった。
  - 上場前の有価証券報告書（120・130）：社債などで上場前から報告書を出していた会社（東京地下鉄など）。一覧に証券コードが無い
  - 上場のときの有価証券届出書（030）：「主要な経営指標等の推移」に上場前の5年分がある
これらを、会社のEDINETコード（上場後の書類の一覧から引く）で見つけ、取り込み、edinet/docs.csv・values.csv に足す。
足した書類は毎日の組み立て（fetch_edinet.py の build）で、ほかの報告書と同じに使われる（期末が古いので、上場後の年は上書きしない）。

株式分割：上場前の分割は分割の記録（SoftHompoは上場後だけ）に無い。上場前の書類の発行済株式数と、上場後の最初の報告書の
発行済株式数を、記録にある分割でそろえて比べ、0.67〜1.5倍に収まらなければ（記録に無い分割があるとみて）
EPS・配当は取り込まない（values.csv のその欄を空にする）。売上・ROE・自己資本比率・営業CF・現金・営業利益率は株数に関係ないので取り込む。

対象は、上場中の内国株式で、IRBANK由来のまま残った年（financials.csv・dividends.csv にあって、EDINETで入らない年。2013年以降）が、
書類の5年分に入る会社だけ。

使い方（手元のPC。書類一覧は先に --lists のフォルダへ日付.jsonで取っておく）：
  python edinet_prelisting.py --env-file office/research/.env --lists <一覧のフォルダ> --doc-cache <書類の置き場> [--dry-run]
"""
import argparse
import csv
import json
import re
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import edinet as ed
import fetch_edinet as fe

SHARES_MIN, SHARES_MAX = 0.67, 1.5
SPLIT_FIELDS = ("eps", "eps_nc", "dividend", "interim", "payout_nc")
FROM_YEAR = 2013


def gap_years(data_dir: Path, values: dict, docs: dict, codes: set[str]) -> dict[str, set[int]]:
    """会社ごとの、EDINETで入らない年（年ごと全部の項目が無い年）。"""
    covered = defaultdict(set)
    for doc_id, rows in values.items():
        d = docs.get(doc_id)
        if not d or d["status"] != "ok":
            continue
        for r in rows:
            y = ed.year_end_for(date.fromisoformat(r["fy_end"]), int(r["rel"])).year
            covered[r["code"]].add(y)
    gaps = defaultdict(set)
    for name, ycol in (("financials.csv", "year"), ("dividends.csv", "year")):
        for r in fe.read_csv(data_dir / name):
            c, y = r["code"], int(r[ycol])
            if c in codes and y >= FROM_YEAR and r.get("is_forecast") == "False" and y not in covered[c]:
                gaps[c].add(y)
    return gaps


def shift_filing(rows):
    """有価証券届出書は、決算の済んだ最新の期（CurrentFiscalYearEndDateDEI）とその前の4年を Prior1Year〜Prior5Year に書く
    （CurrentYear は進行中の期）。有価証券報告書と同じに読めるよう、年を1つずつずらす（D＆Mカンパニー・ウェルプレイドで確かめた）。"""
    names = {f"Prior{n}Year": ("CurrentYear" if n == 1 else f"Prior{n - 1}Year") for n in range(1, 6)}
    out = []
    for el, label, ctx, val in rows:
        if el.startswith("jpdei_cor:"):
            pass
        else:
            m = re.match(r"(Prior[1-5]Year|CurrentYear)(.*)", ctx)
            if not m:
                continue
            if m.group(1) == "CurrentYear":
                continue  # 進行中の期（四半期など）は使わない
            ctx = names[m.group(1)] + m.group(2)
        out.append((el, label, ctx, val))
    return out


def dei_value(rows, name):
    return next((v for el, _, _, v in rows if el == f"jpdei_cor:{name}"), "")


def known_revenue(values, docs) -> dict[str, dict[int, float]]:
    """会社ごとの、今ある報告書（上場後）の年ごとの売上。届出書の年の当て方を確かめるのに使う。"""
    out = defaultdict(dict)
    for doc_id, rows in values.items():
        d = docs.get(doc_id)
        if not d or d["status"] != "ok":
            continue
        for r in rows:
            v = ed.num(r["revenue"])
            if v:
                out[r["code"]][ed.year_end_for(date.fromisoformat(r["fy_end"]), int(r["rel"])).year] = v
    return out


def pick_filing(rows, known: dict[int, float]):
    """届出書の年の当て方を決める。会社によって、CurrentYear の欄に決算の済んだ最新の期を書く書類（Ａｉロボティクス）と、
    Prior1Year〜Prior5Year に書く書類（ウェルプレイド・ライゼスト）がある。両方で読み、上場後の報告書と重なる年の売上が
    合うほうを採る。重なる年が無ければ、CurrentYear の欄に値があればそのまま、無ければずらして読む。"""
    tries = []
    for name, rs in (("そのまま", rows), ("ずらす", shift_filing(rows))):
        try:
            rep = ed.extract(rs)
        except ed.ReadError as e:
            tries.append((name, None, str(e)))
            continue
        hit = miss = 0
        for rel, v in rep["years"].items():
            rv = ed.num(v.get("revenue"))
            y = ed.year_end_for(rep["fy_end"], rel).year
            if rv and y in known:
                if abs(rv / known[y] - 1) < 0.005:
                    hit += 1
                else:
                    miss += 1
        tries.append((name, rep, (hit, miss)))
    ok = [t for t in tries if t[1] is not None]
    if not ok:
        return None, tries[0][2]
    scored = [t for t in ok if t[2][0] + t[2][1] > 0]
    if scored:
        best = max(scored, key=lambda t: (t[2][0] - t[2][1]))
        if best[2][0] == 0 or best[2][1] > 0:
            return None, f"上場後の報告書と売上が合いません（{'・'.join(f'{t[0]} 一致{t[2][0]}・不一致{t[2][1]}' for t in scored)}）"
        return best[1], best[0]
    has_current = any(ctx.startswith("CurrentYear") and el.endswith(ed.SUMMARY) and ed.num(v) is not None for el, _, ctx, v in rows)
    want = "そのまま" if has_current else "ずらす"
    pick = next((t for t in ok if t[0] == want), ok[0])
    return pick[1], pick[0]


def main():
    here = Path(__file__).resolve().parent
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--data-dir", type=Path, default=here.parents[2] / "data/stock_data/stock")
    p.add_argument("--env-file", type=Path, default=None)
    p.add_argument("--lists", type=Path, required=True, help="書類一覧（日付.json）の置き場")
    p.add_argument("--doc-cache", type=Path, required=True, help="書類（docID.zip）の置き場。無ければ取ってここに置く")
    p.add_argument("--codes", default="", help="この証券コードだけ（カンマ区切り）")
    p.add_argument("--dry-run", action="store_true", help="対象の書類を数えるだけ")
    args = p.parse_args()
    data_dir = args.data_dir
    now = fe.datetime.now(fe.JST).strftime("%Y-%m-%d %H:%M:%S")
    docs_path, values_path = data_dir / "edinet/docs.csv", data_dir / "edinet/values.csv"
    docs = {r["doc_id"]: r for r in fe.read_csv(docs_path)}
    values = defaultdict(list)
    for r in fe.read_csv(values_path):
        values[r["doc_id"]].append(r)
    codes = fe.target_codes(data_dir)
    if args.codes:
        codes &= set(args.codes.split(","))
    gaps = gap_years(data_dir, values, docs, codes)
    print(f"抜けた年のある会社: {len(gaps)}社・{sum(len(v) for v in gaps.values())}社年")

    # 一覧：EDINETコード→証券コード（上場後の書類から）と、会社ごとの上場後の最初の有価証券報告書の提出日
    items = []
    for f in sorted(args.lists.glob("*.json")):
        items += json.loads(f.read_text(encoding="utf-8")).get("results") or []
    ecode, first_listed = {}, {}
    for r in items:
        c = (r.get("secCode") or "")[:4]
        if c in codes and r.get("edinetCode"):
            ecode[r["edinetCode"]] = c
            if r.get("docTypeCode") == "120":
                s = r.get("submitDateTime") or ""
                if c not in first_listed or s < first_listed[c]:
                    first_listed[c] = s
    cands = []
    for r in items:
        c = ecode.get(r.get("edinetCode") or "")
        if not c or c not in gaps or r["docID"] in docs:
            continue
        if r.get("withdrawalStatus") not in (None, "0") or r.get("csvFlag") != "1":
            continue
        t, sec, s = r.get("docTypeCode"), (r.get("secCode") or ""), (r.get("submitDateTime") or "")
        if t in ("120", "130") and not sec:
            pass  # 上場前の有価証券報告書（証券コードが一覧に無い）
        elif t == "030" and (c not in first_listed or s < first_listed[c]):
            pass  # 上場前（最初の有価証券報告書より前）の有価証券届出書
        else:
            continue
        cands.append({**r, "code": c})
    print(f"候補の書類: {len(cands)}冊（{len({x['code'] for x in cands})}社）")
    if args.dry_run:
        for x in sorted(cands, key=lambda x: (x["code"], x["submitDateTime"])):
            print(" ", x["code"], x["docTypeCode"], x["docID"], x["submitDateTime"][:10], x.get("periodEnd"), x.get("filerName"))
        return

    client = fe.Client(fe.read_key(args.env_file), None, args.doc_cache)
    args.doc_cache.mkdir(parents=True, exist_ok=True)
    splits = fe.load_splits(data_dir)
    # 上場後の最初の報告書（期末がいちばん古い、ok の書類）の当期の発行済株式数
    base_shares = {}
    for doc_id, rows in values.items():
        d = docs.get(doc_id)
        if not d or d["status"] != "ok":
            continue
        for r in rows:
            if r["rel"] == "0" and r["shares"]:
                key = (r["fy_end"], d["submitted"])
                if r["code"] not in base_shares or key < base_shares[r["code"]][0]:
                    base_shares[r["code"]] = (key, float(r["shares"]), date.fromisoformat(r["fy_end"]))
    added, dropped, errors, skipped, fy_changed = 0, [], [], [], []
    known_rev = known_revenue(values, docs)
    change_at, added_ids = {}, defaultdict(list)
    for x in sorted(cands, key=lambda x: x["submitDateTime"]):
        doc_id, c = x["docID"], x["code"]
        if c in base_shares and x["submitDateTime"][:10] >= base_shares[c][0][1][:10]:
            skipped.append(f"{c} {doc_id}（{x['docTypeCode']}、提出{x['submitDateTime'][:10]}）")
            continue  # 今ある最初の報告書より後に出た書類は取らない
        cache = args.doc_cache / f"{doc_id}.zip"
        try:
            raw = client.document_csv(doc_id)
            if not cache.exists():
                cache.write_bytes(raw)
            rows_ = ed.read_zip(raw)
            if x["docTypeCode"] == "030":
                rep, how = pick_filing(rows_, known_rev.get(c, {}))
                if rep is None:
                    raise ed.ReadError(how)
            else:
                rep = ed.extract(rows_)
            prev = dei_value(rows_, "PreviousFiscalYearEndDateDEI")
            if prev and prev != ed.year_end_for(rep["fy_end"], 1).isoformat():
                # 決算期を変えた会社は、前の年の欄の期末が1年ずつではない（ライオン事務器）。当期の欄だけ使う
                for rel in range(1, 5):
                    rep["years"][rel] = {}
                fy_changed.append(f"{c} {doc_id}（期末{rep['fy_end']}、前期末{prev}）")
                change_at[c] = max(change_at.get(c, rep["fy_end"]), rep["fy_end"])
        except (fe.ApiError, ed.ReadError) as e:
            errors.append(f"{c} {doc_id}（{x['docTypeCode']}）：{e}")
            continue
        if c in base_shares and rep["fy_end"] >= base_shares[c][2]:
            # 上場後の増資などの届出書。今ある報告書より古い期の書類だけを使う（上場後の年を上書きしない）
            skipped.append(f"{c} {doc_id}（{x['docTypeCode']}、期末{rep['fy_end']}）")
            continue
        if rep["code"] and rep["code"] != c:
            errors.append(f"{c} {doc_id}：証券コードが違います（{rep['code']}）")
            continue
        y = {rel: v for rel, v in rep["years"].items() if any(ed.num(v.get(f)) is not None for f in ed.RAW_FIELDS)}
        if not y:
            errors.append(f"{c} {doc_id}：値がありません")
            continue
        # 記録に無い分割の確かめ（発行済株式数）
        keep_split = False
        sh = ed.num(rep["years"][0].get("shares"))
        if c in base_shares and sh:
            _, bs, bye = base_shares[c]
            f = ed.split_factor([s for s in splits.get(c, []) if s[0] <= bye], rep["fy_end"])
            ratio = bs / (sh * f)
            keep_split = SHARES_MIN <= ratio <= SHARES_MAX
        if not keep_split:
            dropped.append(f"{c} {doc_id}（{rep['fy_end']}）")
        sub = (x.get("submitDateTime") or "")[:16]
        docs[doc_id] = {"doc_id": doc_id, "code": c, "doc_type": x["docTypeCode"], "parent_doc_id": x.get("parentDocID") or "",
                        "period_end": rep["fy_end"].isoformat(), "submitted": sub, "status": "ok", "message": "", "updated_at": now}
        rows = []
        for rel, v in y.items():
            row = {"doc_id": doc_id, "code": c, "fy_end": rep["fy_end"].isoformat(), "submitted": sub[:10], "basis_date": sub[:10],
                   "rel": rel, "has_opinc": "1" if rep["has_opinc"] else "0"}
            for fld in ed.RAW_FIELDS:
                n = ed.num(v.get(fld))
                row[fld] = "" if n is None or (fld in SPLIT_FIELDS and not keep_split) else f"{n:.10g}"
            rows.append(row)
        values[doc_id] = rows
        added_ids[c].append(doc_id)
        added += 1
    # 決算期を変えた会社は、足した書類の、変更より前の年の欄を外す（期末を1年ずつと見ると年がずれるため）
    for c, at in change_at.items():
        for doc_id in added_ids[c]:
            values[doc_id] = [r for r in values[doc_id]
                              if r["rel"] == 0 or ed.year_end_for(date.fromisoformat(r["fy_end"]), int(r["rel"])) >= at]
    fe.write_csv(values_path, [r for k in sorted(values) for r in values[k]], fe.VALUE_HEADERS)
    fe.write_csv(docs_path, sorted(docs.values(), key=lambda d: (d["submitted"], d["doc_id"])), fe.DOC_HEADERS)
    print(f"取り込み: {added}冊（EPS・配当を外した{len(dropped)}冊）、読めない{len(errors)}冊")
    print(f"上場後の書類として使わなかった{len(skipped)}冊、決算期の変更で当期だけ使った{len(fy_changed)}冊")
    for m in fy_changed:
        print("  当期だけ:", m)
    for m in dropped:
        print("  EPS・配当を外した:", m)
    for m in errors:
        print("  読めない:", m)
    print("このあと fetch_edinet.py --build-only で組み立てる")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
