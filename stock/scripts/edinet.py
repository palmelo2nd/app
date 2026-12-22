# [ST-EDINET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
"""
EDINET（金融庁）の有価証券報告書のCSV（API v2 の type=5）から、業績8項目と配当実績を読み、
株式分割を今の株数の基準にそろえるための共通部品（2026-12-14、brain #-492）。fetch_edinet.py から使う。

読む場所は「主要な経営指標等の推移」（5年分）。コンテキストIDの頭 CurrentYear〜Prior4Year で年を決め、
決算期末の年をアプリの年にする。値の場所と分割のそろえ方の決まりは docs/edinet.md。
"""
import csv
import io
import math
import re
import zipfile
from calendar import monthrange
from datetime import date, timedelta

REL = {"CurrentYear": 0, "Prior1Year": 1, "Prior2Year": 2, "Prior3Year": 3, "Prior4Year": 4}
SUMMARY = "SummaryOfBusinessResults"
NON = "NonConsolidatedMember"

# 連結の表の要素（jpcrp_cor:<名前>SummaryOfBusinessResults）。先に当たったものを使う
CAND = {
    "revenue": ["RevenueIFRS", "NetSalesIFRS", "RevenuesUSGAAP", "NetSalesUSGAAP", "NetSales", "Revenue",
                "OperatingRevenue1", "OperatingRevenue2", "GrossOperatingRevenue", "OrdinaryIncome"],
    "eps": ["BasicEarningsLossPerShareIFRS", "BasicEarningsLossPerShareUSGAAP", "BasicEarningsLossPerShare"],
    "roe": ["RateOfReturnOnEquityIFRS", "RateOfReturnOnEquityUSGAAP", "RateOfReturnOnEquity"],
    # IFRSの EquityToAssetRatioIFRS は1株当たり持分なので使わない
    "equity_ratio": ["RatioOfOwnersEquityToGrossAssetsIFRS", "EquityToAssetRatioUSGAAP", "EquityToAssetRatio"],
    "op_cf": ["CashFlowsFromUsedInOperatingActivitiesIFRS", "CashFlowsFromUsedInOperatingActivitiesUSGAAP",
              "NetCashProvidedByUsedInOperatingActivities"],
    "cash": ["CashAndCashEquivalentsIFRS", "CashAndCashEquivalentsUSGAAP", "CashAndCashEquivalents"],
}
# 提出会社（単体）の表
NONCONS = {
    "dividend": "DividendPaidPerShare",
    "interim": "InterimDividendPaidPerShare",
    "payout_nc": "PayoutRatio",
    "eps_nc": "BasicEarningsLossPerShare",
    "shares": "TotalNumberOfIssuedShares",
}
# 営業利益（損益計算書。当期・前期の2年だけ）
OPINC = ["jpigp_cor:OperatingProfitLossIFRS", "jppfs_cor:OperatingIncome"]
# 保険会社の売上＝経常収益（損益計算書。当期・前期の2年だけ）。主要な経営指標の表には会社独自の
# 保険料等収入・資産運用収益しか無いため（第一ライフ・かんぽ・T&D・ライフネット。2026-12-22、brain #-607）
REVENUE_INS = "jppfs_cor:OperatingIncomeINS"
REVENUE_WORDS = ["売上", "営業収益"]

RAW_FIELDS = ["revenue", "eps", "roe", "equity_ratio", "op_cf", "cash",
              "dividend", "interim", "payout_nc", "eps_nc", "shares", "op_income"]

SPLIT_DIV_DAYS = 7   # 基準日の何日前より後の権利落ちを、その配当より後の分割とみなすか（権利落ちは基準日の1〜3営業日前）
SPLIT_SUB_DAYS = 4   # 提出日の何日前より後の権利落ちを、報告書に入っていない分割とみなすか（効力発生は権利落ちの数日後）
BASIS_TOLERANCE = 0.05  # 分割の基準の倍率を当てはめるときの許す幅


class ReadError(Exception):
    """CSVが読めない・必要な値がないとき。"""


def num(text):
    if text is None:
        return None
    try:
        return float(str(text).replace(",", ""))
    except ValueError:
        return None


def read_zip(raw: bytes) -> list[tuple[str, str, str, str]]:
    """type=5 のzipを [(要素ID, 項目名, コンテキストID, 値)] にする。中のCSVはUTF-16のタブ区切り。"""
    rows = []
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile as e:
        raise ReadError(f"zipが開けません（{e}）")
    with z:
        names = [n for n in z.namelist() if n.lower().endswith(".csv")]
        if not names:
            raise ReadError("zipの中にCSVがありません")
        for n in names:
            data = z.read(n)
            for enc in ("utf-16", "utf-8-sig", "cp932"):
                try:
                    text = data.decode(enc)
                    break
                except UnicodeDecodeError:
                    continue
            else:
                raise ReadError(f"{n}の文字コードが読めません")
            reader = csv.reader(io.StringIO(text), delimiter="\t")
            header = next(reader, None)
            if not header or len(header) < 9:
                raise ReadError(f"{n}の列の並びが想定と違います")
            for c in reader:
                if len(c) >= 9:
                    rows.append((c[0], c[1], c[2], c[8]))
    return rows


def is_revenue(el: str, label: str) -> bool:
    """会社独自の欄が売上か（トヨタの OperatingRevenuesIFRSKeyFinancialData など。項目名が空のことがある）。"""
    if label:
        return any(w in label for w in REVENUE_WORDS) and "原価" not in label
    name = el.split(":")[-1]
    if re.fullmatch(r"(Operating)?(Revenues?|Income)(IFRS)?KeyFinancialData", name):
        return True  # 項目名が空のIFRSの売上（ユキグニファクトリーの IncomeIFRSKeyFinancialData など）
    return any(w in name for w in ("Revenue", "NetSales")) and not any(w in name for w in ("Cost", "PerShare", "Ratio"))


def month_end(y: int, m: int) -> date:
    return date(y, m, monthrange(y, m)[1])


def year_end_for(fy_end: date, rel: int) -> date:
    """報告書の期末からrel年前の期末（月末決算なら月末、そうでなければ同じ日）。"""
    y = fy_end.year - rel
    if fy_end.day == monthrange(fy_end.year, fy_end.month)[1]:
        return month_end(y, fy_end.month)
    return date(y, fy_end.month, min(fy_end.day, monthrange(y, fy_end.month)[1]))


def interim_date(ye: date) -> date:
    """中間配当の基準日（期末の6か月前の月末）。"""
    m = ye.month - 6
    y = ye.year
    if m <= 0:
        m += 12
        y -= 1
    return month_end(y, m)


def extract(rows) -> dict:
    """1冊の報告書から {code, fy_end, standard, has_cons, has_opinc, years: {rel: {field: 値の文字列}}, notes} を作る。
    値は報告書のまま（分割の調整なし、ROEなどは小数）。"""
    dei = {}
    cons, non = {}, {}
    opinc = {}
    company_rev = {}
    ins_rev = {}
    for el, label, ctx, val in rows:
        if el.startswith("jpdei_cor:"):
            dei[el[10:]] = val
            continue
        base, _, mem = ctx.partition("_")
        rel = next((v for k, v in REL.items() if base.startswith(k)), None)
        if rel is None:
            continue
        if el in OPINC and base in ("CurrentYearDuration", "Prior1YearDuration") and mem in ("", NON):
            opinc.setdefault((el, mem), {})[rel] = val
            continue
        if el == REVENUE_INS and base in ("CurrentYearDuration", "Prior1YearDuration") and mem in ("", NON):
            ins_rev.setdefault(mem, {})[rel] = val
            continue
        if not el.endswith(SUMMARY) and not el.endswith("KeyFinancialData"):
            continue
        if mem == "":
            target = cons
        elif mem == NON:
            target = non
        else:
            continue
        target.setdefault(el, {})[rel] = val
        if not el.startswith("jpcrp_cor:") and is_revenue(el, label):
            company_rev.setdefault(mem, {}).setdefault(el, {})[rel] = val

    code = (dei.get("SecurityCodeDEI") or "")[:4]
    if not re.fullmatch(r"[0-9][0-9A-Z]{3}", code):
        code = ""  # 上場直後の報告書などで「－」のことがある。呼ぶ側が一覧の証券コードを使う（2026-12-18、brain #-608）
    fy_text = dei.get("CurrentFiscalYearEndDateDEI") or dei.get("CurrentPeriodEndDateDEI") or ""
    try:
        fy_end = date.fromisoformat(fy_text)
    except ValueError:
        raise ReadError("決算期末（CurrentFiscalYearEndDateDEI）がありません")
    # 「FY40」と書く会社がある（日本ライフライン。2026-12-18、brain #-608）。四半期・中間（Q・HY）だけを除く
    if not (dei.get("TypeOfCurrentPeriodDEI") or "FY").startswith("FY"):
        raise ReadError(f"年度の報告書ではありません（{dei.get('TypeOfCurrentPeriodDEI')}）")

    # 連結の表があるか。子会社がなくなった会社は、連結の欄が「－」のまま残るので、値があるかで見る。
    # 期末に子会社ができた年は、連結の欄が貸借対照表の項目（純資産・自己資本比率など）だけで売上・EPSが「－」なので、
    # 売上かEPSの値があるかで見る（2026-12-18、brain #-608。それまでは「主要な経営指標等の推移の値がありません」で読めなかった）
    pl_names = {f"jpcrp_cor:{n}{s}" for n in CAND["revenue"] + CAND["eps"] for s in (SUMMARY, "KeyFinancialData")}
    has_cons = dei.get("WhetherConsolidatedFinancialStatementsArePreparedDEI") != "false" and (any(
        k in pl_names and any(num(v) is not None for v in vals.values()) for k, vals in cons.items())
        or any(num(v) is not None for vals in company_rev.get("", {}).values() for v in vals.values()))
    main = cons if has_cons else non
    main_mem = "" if has_cons else NON
    years = {r: {} for r in range(5)}
    notes = []
    standard = ""
    for field, names in CAND.items():
        for n in names:
            # 標準の欄は「…SummaryOfBusinessResults」、会社によって「…KeyFinancialData」（売上収益など）
            el = next((e for e in (f"jpcrp_cor:{n}{SUMMARY}", f"jpcrp_cor:{n}KeyFinancialData")
                       if e in main and any(num(x) is not None for x in main[e].values())), None)
            if el:
                for rel, v in main[el].items():
                    years[rel][field] = v
                if field == "eps":
                    standard = "IFRS" if "IFRS" in n else ("US" if "USGAAP" in n else "JP")
                break
        else:
            if field == "revenue":
                found = company_rev.get(main_mem, {})
                # 「売上」を含むものを先に
                pick = sorted(found, key=lambda e: (0 if "Operating" in e or "NetSales" in e else 1, e))
                ins = ins_rev.get(main_mem, {})
                if any(num(v) is not None for v in ins.values()):
                    for rel, v in ins.items():
                        years[rel]["revenue"] = v
                elif found:
                    for rel, v in found[pick[0]].items():
                        years[rel]["revenue"] = v
                else:
                    notes.append("売上の欄が見つかりません")
    for field, n in NONCONS.items():
        el = f"jpcrp_cor:{n}{SUMMARY}"
        for rel, v in non.get(el, {}).items():
            years[rel][field] = v
    has_opinc = False
    for el in OPINC:
        for mem in (main_mem, ""):
            if (el, mem) in opinc:
                for rel, v in opinc[(el, mem)].items():
                    years[rel]["op_income"] = v
                has_opinc = True
                break
        if has_opinc:
            break
    if not any(num(years[0].get(f)) is not None for f in ("revenue", "eps", "dividend")):
        raise ReadError("主要な経営指標等の推移の値がありません")
    return {"code": code, "fy_end": fy_end, "standard": standard, "has_cons": has_cons,
            "has_opinc": has_opinc, "years": years, "notes": notes}


# ---- 分割 ----

def split_factor(splits: list[tuple[date, float]], after: date) -> float:
    """afterより後の権利落ち日の分割比率の積（今の株数の基準へ直す倍率）。"""
    f = 1.0
    for ex, ratio in splits:
        if ex > after:
            f *= ratio
    return f


def adjust(rep: dict, splits: list[tuple[date, float]]) -> tuple[dict, list[str]]:
    """1冊の報告書（values.csvの行をまとめたもの）の各年を、今の株数の基準にそろえる。
    rep: {code, fy_end(date), submitted(date), basis_date(date), has_opinc, years: {rel: {field: float or None}}}
    返り値: ({year: {metric: 値}}, 知らせ)。metric は financials.csv の名前と dividend（1株配当）。

    配当とEPSは、その年の報告書（当期＝rel 0。訂正を含む）の値だけを使う。前の年の欄は、会社によって
    当時の額のまま・前期だけ直す・全部直すが混ざり、基準が決められないため（三井住友FGで確かめた）。
    - 配当：当期の報告書の額は当時に払った額。中間は中間の基準日、期末は期末より後の分割で割る
    - EPS：会計の決まりで、報告書の提出日までの分割を反映した額（basis_dateは訂正なら元の提出日）。
      提出日より後の分割で割る。期末〜提出日に分割がある年は、単体の配当性向で確かめる"""
    out, notes = {}, []
    basis = rep.get("basis_date") or rep["submitted"]
    for rel, v in rep["years"].items():
        ye = year_end_for(rep["fy_end"], rel)
        year = ye.year
        o = {}
        if rel == 0:
            f_ye = split_factor(splits, ye - timedelta(days=SPLIT_DIV_DAYS))
            f_sub = split_factor(splits, basis - timedelta(days=SPLIT_SUB_DAYS))
            dv, it = v.get("dividend"), v.get("interim")
            pr, en = v.get("payout_nc"), v.get("eps_nc")
            if dv is not None:
                f_it = split_factor(splits, interim_date(ye) - timedelta(days=SPLIT_DIV_DAYS))
                if it is not None and 0 < it <= dv and abs(f_it / f_ye - 1) > 1e-9:
                    # 期の途中（中間の基準日〜期末）に分割：中間配当が当時の額（トヨタ2022年3月期）か、
                    # 分割後にそろえた額（三井住友FG2025年3月期）かを、単体の配当性向×単体EPS（期末の基準の配当）で見分ける
                    mixed = it * f_ye / f_it + (dv - it)   # 中間が当時の額なら、期末の基準ではこの額
                    implied = pr * en * f_ye / f_sub if pr and en and pr > 0 and en > 0 else None
                    if implied and abs(math.log(dv / implied)) < abs(math.log(mixed / implied)):
                        o["dividend"] = dv / f_ye
                    else:
                        o["dividend"] = mixed / f_ye
                else:
                    o["dividend"] = dv / f_ye
            eps = v.get("eps")
            if eps is not None:
                if abs(f_ye / f_sub - 1) < 1e-9:
                    o["eps"] = eps / f_sub
                else:
                    # 期末〜提出日に分割：報告書のEPSと当時の額の倍率 k＝配当÷（単体の配当性向×単体EPS）
                    k = dv / (pr * en) if dv and pr and en and pr > 0 and en > 0 else None
                    if k is not None and abs(k / (f_ye / f_sub) - 1) <= BASIS_TOLERANCE:
                        o["eps"] = eps / f_sub      # 提出日の基準（会計の決まりどおり）
                    elif k is not None and abs(k - 1) <= BASIS_TOLERANCE:
                        o["eps"] = eps / f_ye       # 当時のまま
                    else:
                        kt = "配当性向が無く確かめられない" if k is None else f"倍率{k:.3f}"
                        notes.append(f"{year}年のEPSの分割の基準が決められません（{kt}、期末〜提出日の分割{f_ye / f_sub:g}倍）")
        for field in ("revenue", "op_cf", "cash"):
            if v.get(field) is not None:
                o[field] = v[field]
        for field in ("roe", "equity_ratio"):
            if v.get(field) is not None:
                o[field] = v[field] * 100
        if rel <= 1:
            rv, oi = v.get("revenue"), v.get("op_income")
            if rep["has_opinc"]:
                if rv and oi is not None:
                    o["op_margin"] = oi / rv * 100
            else:
                o["op_margin"] = None  # 営業利益が出せない会社（銀行など）は空欄（仮2）
        out[year] = o
    return out, notes


MISMATCH = 0.3  # その年の報告書と、後の報告書の同じ年の売上がこれ以上違えば、決算期の変更などで年がずれたとみなす


def combine(reports: list[dict], adjusted: list[dict]) -> tuple[dict, list[str]]:
    """同じ会社の報告書たちから、年・項目ごとに、決算期末が新しい報告書（同じ期末なら後に出た訂正）の値を採る。
    ただし、その年の報告書（当期の欄）と売上が3割以上違う年は、決算期の変更で5年の表の年がずれたとみて、
    その年の報告書の値を採り、知らせる。
    返り値 ({year: {metric: 値}}, 知らせ)。payout（連結の配当性向）は採った配当÷EPS。EPSが0以下なら出さない（None）。"""
    order = sorted(range(len(reports)), key=lambda i: (reports[i]["fy_end"], reports[i]["submitted"], reports[i]["doc_id"]), reverse=True)
    own = {}  # year -> その年の報告書（新しい訂正を先に）の値
    for i in order:
        if reports[i]["fy_end"].year not in own:
            own[reports[i]["fy_end"].year] = adjusted[i].get(reports[i]["fy_end"].year, {})
    result, notes = {}, []
    for i in order:
        for year, vals in adjusted[i].items():
            cur = result.setdefault(year, {})
            for m, val in vals.items():
                if m not in cur:
                    cur[m] = val
    for year, cur in result.items():
        o = own.get(year)
        if o and o.get("revenue") and cur.get("revenue") and abs(cur["revenue"] / o["revenue"] - 1) > MISMATCH:
            notes.append(f"{year}年の売上が、その年の報告書と後の報告書で3割以上違います（決算期の変更など。その年の報告書の値を使いました）")
            for m in list(cur):
                if m in o:
                    cur[m] = o[m]
    for year, cur in result.items():
        d, e = cur.get("dividend"), cur.get("eps")
        if d is not None and e is not None:
            cur["payout"] = d / e * 100 if e > 0 else None
    return result, notes
