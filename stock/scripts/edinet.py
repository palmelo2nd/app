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
    # 金融の会社向けに足した2つ（2026-12-25、brain #-636）。経常利益（IFRS・米国基準は税引前利益）と1株当たり純資産。
    # この2つは日本基準を先に見る：IFRSへ移った年の報告書は、IFRSの欄が当期・前期だけで日本基準の欄が5年分あり、
    # IFRSを先にすると前の年と基準が混ざる（東京海上8766：税引前利益5,963億円と経常利益1兆4,600億円。検査役が見つけた）
    "ordinary_profit": ["OrdinaryIncomeLoss", "ProfitLossBeforeTaxIFRS", "ProfitLossBeforeTaxUSGAAP"],
    # IFRSの EquityToAssetRatioIFRS は、名前と違い「1株当たり親会社所有者帰属持分」（上の equity_ratio で使わない理由）
    "bps": ["NetAssetsPerShare", "EquityToAssetRatioIFRS", "EquityAttributableToOwnersOfParentPerShareUSGAAP"],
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
# 銀行の預金・貸出金（連結の貸借対照表。当期・前期の2年だけ）。5年の表の預金・貸出金は単体なので、
# 持株会社（三菱UFJなど）では出ない（2026-12-25、brain #-636）
BANK_BS = {"deposits": "jppfs_cor:DepositsLiabilitiesBNK", "loans": "jppfs_cor:LoansAndBillsDiscountedAssetsBNK"}

BASE_FIELDS = ["revenue", "eps", "roe", "equity_ratio", "op_cf", "cash",
               "dividend", "interim", "payout_nc", "eps_nc", "shares", "op_income"]
EXTRA_FIELDS = ["ordinary_profit", "bps", "deposits", "loans"]  # 2026-12-25、brain #-636
# 「剰余金の配当」の表（配当政策。当期の基準日の配当ごとの行）の配当の総額の合計。期末〜提出日に分割がある年に、
# 報告書の1株配当が当時の額か分割後の額かを、総額÷期末の株数で見分ける（2026-12-28、brain #-678、ご本人了承）
DIV_FIELDS = ["div_total"]
DIV_TOTAL = "jpcrp_cor:TotalAmountOfDividendsDividendsOfSurplus"
RAW_FIELDS = BASE_FIELDS + EXTRA_FIELDS + DIV_FIELDS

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


# ---- 決算期の並び（2026-12-25、brain #-635） ----
# 5年の表には各年の期間の日付が無い。決算期を変えた会社は「前の年の欄＝ちょうど1年前の期」が成り立たないので、
# その会社の報告書たちの期末（表紙の当期・前期の期間）を並べて、前の年の欄を1つ前・2つ前の期に当てる。
FULL_DAYS = 340         # これより短い期を、決算期の変更の短い期（変則決算）とみなす
MAX_PERIOD_DAYS = 560   # 1つの期の最長（決算期の変更の期は18か月まで）。これより離れた期末は1つ前の期とみなさない
SAME_PERIOD_DAYS = 60   # 期末がこれ以内の違いなら同じ期（52週決算の会社は期末の日が年ごとに数日動く）


def company_periods(reps: list[dict]) -> dict:
    """会社の報告書たちから、分かっている期末と期の始まり {期末: 始まり or None}。
    rep の periods（{rel: (始まり, 期末)}。表紙から読めた当期・前期）と fy_end を使う。"""
    known = {}
    for rep in reps:
        known.setdefault(rep["fy_end"], None)
        for rel, (start, end) in (rep.get("periods") or {}).items():
            if end:
                if start or end not in known:
                    known[end] = start or known.get(end)
    return known


def prev_end(end: date, known: dict, ends: list[date]) -> date:
    """endの期の1つ前の期の期末。期の始まりが分かればその前日、分からなければ並びの中の直前の期末
    （18か月以内）、それも無ければちょうど1年前。"""
    start = known.get(end)
    if start:
        return start - timedelta(days=1)
    cands = [e for e in ends if end - timedelta(days=MAX_PERIOD_DAYS) <= e < end - timedelta(days=SAME_PERIOD_DAYS)]
    return max(cands) if cands else year_end_for(end, 1)


def column_ends(rep: dict, known: dict, ends: list[date]) -> dict[int, date]:
    """報告書の5年の表の各欄（rel）の期末。"""
    out = {0: rep["fy_end"]}
    periods = rep.get("periods") or {}
    cur = rep["fy_end"]
    for rel in range(1, 5):
        p = periods.get(rel)
        cur = p[1] if p and p[1] else prev_end(cur, known, ends)
        out[rel] = cur
    return out


def period_days(end: date, known: dict, ends: list[date]) -> int:
    return (end - prev_end(end, known, ends)).days


def short_periods(all_ends: set[date], known: dict, ends: list[date]) -> dict[date, int]:
    """書かない短い期 {期末: 日数}。同じ年に12か月の期もある短い期（変則決算）は書かない（2026-12-25、ご本人決定）。
    短い期しか無い年は書く。"""
    by_year = {}
    for e in all_ends:
        by_year.setdefault(e.year, []).append(e)
    out = {}
    for y, es in by_year.items():
        full = [e for e in es if period_days(e, known, ends) >= FULL_DAYS]
        if not full:
            continue
        for e in es:
            d = period_days(e, known, ends)
            if d < FULL_DAYS:  # 12か月の期のすぐ後の短い期も外す（9444は2026-04-30の後に2026-05-08までの8日の期）
                out[e] = d
    return out


def extract(rows) -> dict:
    """1冊の報告書から {code, fy_end, standard, has_cons, has_opinc, years: {rel: {field: 値の文字列}}, notes} を作る。
    値は報告書のまま（分割の調整なし、ROEなどは小数）。"""
    dei = {}
    cons, non = {}, {}
    opinc = {}
    bank_bs = {}
    company_rev = {}
    ins_rev = {}
    div_total = []
    for el, label, ctx, val in rows:
        if el.startswith("jpdei_cor:"):
            dei[el[10:]] = val
            continue
        if el == DIV_TOTAL and ctx.startswith("FilingDateInstant"):
            div_total.append(num(val))
            continue
        base, _, mem = ctx.partition("_")
        rel = next((v for k, v in REL.items() if base.startswith(k)), None)
        if rel is None:
            continue
        if el in OPINC and base in ("CurrentYearDuration", "Prior1YearDuration") and mem in ("", NON):
            opinc.setdefault((el, mem), {})[rel] = val
            continue
        if el in BANK_BS.values() and base in ("CurrentYearInstant", "Prior1YearInstant") and mem in ("", NON):
            bank_bs.setdefault((el, mem), {})[rel] = val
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
    for field, el in BANK_BS.items():
        for mem in (main_mem, ""):
            if (el, mem) in bank_bs:
                for rel, v in bank_bs[(el, mem)].items():
                    years[rel][field] = v
                break
    if div_total and all(v is not None and v > 0 for v in div_total):
        years[0]["div_total"] = f"{sum(div_total):.10g}"
    if not any(num(years[0].get(f)) is not None for f in ("revenue", "eps", "dividend")):
        raise ReadError("主要な経営指標等の推移の値がありません")
    # 当期と前期の期間（表紙の情報）。5年の表には期間の日付が無いので、決算期を変えた会社の年を当てるのに使う（2026-12-25、brain #-635）
    periods = {0: (iso_date(dei.get("CurrentFiscalYearStartDateDEI")), fy_end),
               1: (iso_date(dei.get("PreviousFiscalYearStartDateDEI")), iso_date(dei.get("PreviousFiscalYearEndDateDEI")))}
    return {"code": code, "fy_end": fy_end, "standard": standard, "has_cons": has_cons,
            "has_opinc": has_opinc, "years": years, "notes": notes, "periods": periods}


def iso_date(text):
    try:
        return date.fromisoformat((text or "").strip()[:10])
    except ValueError:
        return None


# ---- 分割 ----

def split_factor(splits: list[tuple[date, float]], after: date) -> float:
    """afterより後の権利落ち日の分割比率の積（今の株数の基準へ直す倍率）。"""
    f = 1.0
    for ex, ratio in splits:
        if ex > after:
            f *= ratio
    return f


def restated_basis(prev_today, col, f_ye: float, f_sub: float):
    """前の年の欄（col、報告書のそのまま）が、どの基準で書かれているか。prev_today は前の年の値を今の基準にしたもの。
    提出日の基準（期末〜提出日の分割まで反映）なら "sub"、期末の基準なら "ye"、決められなければ None（2026-12-28、brain #-678）。"""
    if not prev_today or not col or prev_today * col <= 0:
        return None
    d_sub = abs(math.log(col / (prev_today * f_sub)))
    d_ye = abs(math.log(col / (prev_today * f_ye)))
    if d_sub <= BASIS_TOLERANCE and d_sub < d_ye:
        return "sub"
    if d_ye <= BASIS_TOLERANCE and d_ye < d_sub:
        return "ye"
    return None


DIV_TOTAL_MIN_RATIO = 1.9    # 総額で見分けるのは、分割の比率がこれ以上のときだけ（自己株式の分で総額÷株数は1株配当より小さい）
DIV_TOTAL_RANGE = (0.85, 1.6)  # 1株配当×株数÷総額がこの間なら、その基準（上側は自己株式の分。カプコン2021年は1.27）


def by_div_total(dv, shares, total, ratio: float):
    """報告書の1株配当（dv）が、期末の株数の基準（当時の額）か分割後の額かを、剰余金の配当の総額で見分ける。
    期末の株数は、期末より後に効力が出る分割の前の数。"sub"（分割後の額）・"ye"（当時の額）・None（2026-12-28、brain #-678）。"""
    if not dv or not shares or not total or dv <= 0 or ratio < DIV_TOTAL_MIN_RATIO:
        return None
    x = dv * shares / total
    lo, hi = DIV_TOTAL_RANGE
    if lo <= x * ratio <= hi and x < lo:
        return "sub"
    if lo <= x <= hi:
        return "ye"
    return None


def adjust(rep: dict, splits: list[tuple[date, float]], ends: dict | None = None, skip=frozenset(),
           ref_eps: dict | None = None, ctx: dict | None = None) -> tuple[dict, list[str]]:
    """1冊の報告書（values.csvの行をまとめたもの）の各年を、今の株数の基準にそろえる。
    rep: {code, fy_end(date), submitted(date), basis_date(date), has_opinc, years: {rel: {field: float or None}}}
    返り値: ({year: {metric: 値}}, 知らせ)。metric は financials.csv の名前と dividend（1株配当）。

    配当とEPSは、その年の報告書（当期＝rel 0。訂正を含む）の値だけを使う。前の年の欄は、会社によって
    当時の額のまま・前期だけ直す・全部直すが混ざり、基準が決められないため（三井住友FGで確かめた）。
    - 配当：当期の報告書の額は当時に払った額。中間は中間の基準日、期末は期末より後の分割で割る
    - EPS：会計の決まりで、報告書の提出日までの分割を反映した額（basis_dateは訂正なら元の提出日）。
      提出日より後の分割で割る。期末〜提出日に分割がある年は、単体の配当性向で確かめ、決められなければ
      後の報告書の同じ期のEPS（ref_eps、今の基準）に近いほうを採る（2026-12-25、brain #-635）
    ends: {rel: その欄の期末}（column_ends。無ければ1年ずつ）。skip: 書かない短い期の期末
    ctx: 期末〜提出日に分割がある年の基準の見分けに使う、前の年のEPS・配当（今の基準）{prev_eps, prev_div}
      （2026-12-28、brain #-678）。倍率kが1のとき、報告書が分割後の額で書いた（378Aヒット2026年6月期：EPS 70.42円）
      のか当時の額のままなのかが決まらないため、前の年の欄が分割の分だけ書き直されていれば提出日の基準とみる
"""
    out, notes = {}, []
    basis = rep.get("basis_date") or rep["submitted"]
    for rel, v in rep["years"].items():
        ye = (ends or {}).get(rel) or year_end_for(rep["fy_end"], rel)
        if ye in skip:
            continue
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
                elif abs(f_ye / f_sub - 1) > 1e-9 and (restated_basis(
                        (ctx or {}).get("prev_div"), rep["years"].get(1, {}).get("dividend"), f_ye, f_sub) == "sub"
                        or by_div_total(dv, v.get("shares"), v.get("div_total"), f_ye / f_sub) == "sub"):
                    # 期末〜提出日に分割：前の年の配当の欄まで分割後の額へ書き直した会社（2497・3191・7717・9780）と、
                    # 配当の総額÷期末の株数が1株配当の分割の比率倍になる会社（378A：総額2億8,546万円÷713.66万株＝40円、
                    # 報告書は20円）は、分割後の額。ほかは当時の額とみる（カプコン2021年：71円×株数÷総額＝1.27）
                    o["dividend"] = dv / f_sub
                else:
                    o["dividend"] = dv / f_ye
            eps = v.get("eps")
            eps_by_col = None
            if abs(f_ye / f_sub - 1) > 1e-9:
                eps_by_col = restated_basis((ctx or {}).get("prev_eps"), rep["years"].get(1, {}).get("eps"), f_ye, f_sub)
            if eps is not None:
                if abs(f_ye / f_sub - 1) < 1e-9:
                    o["eps"] = eps / f_sub
                elif eps_by_col == "sub":
                    # 前の年の欄を分割の分だけ書き直していれば、会計の決まりどおり提出日の基準（378A・カプコン2021年など）。
                    # 書き直していないように見えるときは前の年の値の誤りもありうるので、下の確かめに回す
                    o["eps"] = eps / f_sub
                else:
                    # 期末〜提出日に分割：報告書のEPSと当時の額の倍率 k＝配当÷（単体の配当性向×単体EPS）
                    k = dv / (pr * en) if dv and pr and en and pr > 0 and en > 0 else None
                    # 順は、k が分割の比率 → 後の報告書の同じ期のEPS → k が1。k が1は、配当も分割後の額で書いた会社
                    # （378A）と見分けられないので最後にする（2026-12-28、brain #-678。6586の2017年。検査役が見つけた）
                    # 訂正の報告書は、元の提出日が分からず提出日を基準の日にしているものがあり（8739の2022年）、
                    # 後の報告書と比べると誤るので、今までどおり k が1を先に見る
                    ref = (ref_eps or {}).get(ye)
                    k1 = k is not None and abs(k - 1) <= BASIS_TOLERANCE
                    if k is not None and abs(k / (f_ye / f_sub) - 1) <= BASIS_TOLERANCE:
                        o["eps"] = eps / f_sub      # 提出日の基準（会計の決まりどおり）
                    elif k1 and rep.get("correction"):
                        o["eps"] = eps / f_ye       # 当時のまま
                    elif ref and ref * eps > 0 and min(
                            abs(math.log((eps / f_sub) / ref)), abs(math.log((eps / f_ye) / ref))) <= BASIS_TOLERANCE:
                        # 後の報告書の同じ期のEPS（会計の決まりで分割を反映して書き直す）に近いほうを採る
                        o["eps"] = eps / f_sub if abs(math.log((eps / f_sub) / ref)) <= abs(math.log((eps / f_ye) / ref)) else eps / f_ye
                    elif k1:
                        o["eps"] = eps / f_ye       # 当時のまま
                    else:
                        kt = "配当性向が無く確かめられない" if k is None else f"倍率{k:.3f}"
                        notes.append(f"{year}年のEPSの分割の基準が決められません（{kt}、期末〜提出日の分割{f_ye / f_sub:g}倍）")
            # 1株当たり純資産：EPSと同じ決まり（提出日までの分割を反映）なので、EPSと同じ倍率で割る。
            # EPSの基準が決められない年は書かない（2026-12-25、brain #-636）
            bps = v.get("bps")
            if bps is not None:
                if eps is None or abs(f_ye / f_sub - 1) < 1e-9:
                    o["bps"] = bps / f_sub
                elif o.get("eps") is not None:
                    o["bps"] = bps * o["eps"] / eps
        for field in ("revenue", "op_cf", "cash", "ordinary_profit", "deposits", "loans"):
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


MISMATCH = 0.3  # その年の報告書と、後の報告書の同じ年の売上がこれ以上違えば、その年の報告書の値を採る


def combine(reports: list[dict], adjusted: list[dict], skip=frozenset()) -> tuple[dict, list[str]]:
    """同じ会社の報告書たちから、年・項目ごとに、決算期末が新しい報告書（同じ期末なら後に出た訂正）の値を採る。
    ただし、その年の報告書（当期の欄）と売上が3割以上違う年は、その年の報告書の値を採り、知らせる。
    決算期の変更による年のずれは column_ends で直したので（2026-12-25、brain #-635）、残るのは会計基準の変更
    （IFRS・収益認識の基準）などで後の報告書が過去の売上を書き直した年。
    返り値 ({year: {metric: 値}}, 知らせ)。payout（連結の配当性向）は採った配当÷EPS。EPSが0以下なら出さない（None）。"""
    order = sorted(range(len(reports)), key=lambda i: (reports[i]["fy_end"], reports[i]["submitted"], reports[i]["doc_id"]), reverse=True)
    own = {}  # year -> その年の報告書（新しい訂正を先に）の値
    for i in order:
        if reports[i]["fy_end"] in skip:  # 書かない短い期の報告書は、その年の報告書にしない
            continue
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
            notes.append(f"{year}年の売上が、その年の報告書と後の報告書で3割以上違います（会計基準の変更などで書き直したとみられます。その年の報告書の値を使いました）")
            for m in list(cur):
                if m in o:
                    cur[m] = o[m]
    for year, cur in result.items():
        d, e = cur.get("dividend"), cur.get("eps")
        if d is not None and e is not None:
            cur["payout"] = d / e * 100 if e > 0 else None
    return result, notes


# ---- 記録に無い分割・併合（2026-12-25、brain #-635） ----
# 分割の記録（SoftHompo）に無い分割・併合があると、EPS・配当の基準がずれる。発行済株式数がきれいな倍率で変わり、
# かつ後の報告書の同じ期のEPS（会計の決まりで分割を反映して書き直す）も同じ倍率で変わっていれば、分割とみて当てる
# （ご本人決定：両方で確かめられたものだけ自動、片方だけは知らせ）。
SPLIT_RATIOS = [1.5, 2, 2.5, 3, 4, 5, 10, 20, 50, 100, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 10]
SHARES_TOLERANCE = 0.02  # 株数の倍率をきれいな倍率とみなす幅
EFFECT_DAYS = 4          # 分割の効力は権利落ちの数日後（3/28権利落ち→4/1効力）。当てる日を決めるときに使う
EFFECT_RANGE = range(0, 9)  # 期末の株数に入るかは会社と年で数日違う（6383は3/30権利落ちで3/31の株数に入る、
                            # 7733は3/27権利落ちで入らない）。この幅のどれかで倍率が1に近ければ、記録どおりとみなす
NO_CHANGE = 1.12         # 株数の倍率がこの幅（1/1.12〜1.12）なら、分割・併合は無いとみなす
MIN_EPS = 1.0            # 比べるEPSの絶対値の下限（小さいと丸めで倍率が決まらない）


def recorded_between(splits: list[tuple[date, float]], a: date, b: date, effect_days: int = EFFECT_DAYS) -> float:
    """期末aの後、期末bまでに効力が出た分割の倍率の積。"""
    f = 1.0
    for ex, ratio in splits:
        if a < ex + timedelta(days=effect_days) <= b:
            f *= ratio
    return f


def infer_splits(reps: list[dict], ends: list[dict[int, date]], splits: list[tuple[date, float]], from_year: int) -> list[dict]:
    """記録に無い分割・併合を探す。reps と ends は同じ並び（ends[i] は reps[i] の column_ends）。
    返り値 [{ex_date, ratio, period_from, period_to, shares_ratio, eps_ratio, status}]。
    status は applied（株数とEPSの両方で同じ倍率）か candidate（株数だけ）。ex_date は当てるための仮の日。"""
    order = sorted(range(len(reps)), key=lambda i: (reps[i]["fy_end"], reps[i]["submitted"]), reverse=True)
    own = {}      # 期末 -> その期の報告書の番号（新しい訂正を先に）
    for i in order:
        own.setdefault(reps[i]["fy_end"], i)
    # 期末 -> 発行済株式数。その期の報告書の当期の欄だけを使う（後の報告書の5年の表には、併合の後の株数で
    # 過去の株数を書き直す会社がある。4043トクヤマ）。その期の報告書が無い期（上場前など）は、EPS・配当を
    # その年の報告書からしか取らないので、分割がずれても値に響かない
    shares = {}
    for e, i in own.items():
        sh = reps[i]["years"].get(0, {}).get("shares")
        if sh:
            shares[e] = sh

    def eps_today(i, rel):
        """報告書iの欄relのEPSを、記録にある分割で今の基準にしたもの（報告書の提出日までの分割は反映済みとみる）。"""
        e = reps[i]["years"].get(rel, {}).get("eps")
        if e is None or abs(e) < MIN_EPS:
            return None
        basis = reps[i].get("basis_date") or reps[i]["submitted"]
        return e / split_factor(splits, basis - timedelta(days=SPLIT_SUB_DAYS))

    def eps_jump(p_end, q_end):
        """期末p_endの期の報告書のEPSと、期末q_endの報告書の同じ期のEPSの倍率（今の基準どうし）。"""
        i, j = own.get(p_end), own.get(q_end)
        if i is None or j is None:
            return None
        rel = next((r for r, e in ends[j].items() if abs((e - p_end).days) <= SAME_PERIOD_DAYS and r > 0), None)
        a, b = eps_today(i, 0), eps_today(j, rel) if rel is not None else None
        if a is None or b is None or a * b <= 0:
            return None
        return a / b

    out = []
    es = sorted(shares)
    for k in range(1, len(es)):
        a, b = es[k - 1], es[k]
        if b.year < from_year:
            continue
        v0 = reps[own[a]]["years"].get(0, {})
        if v0.get("eps") is None and v0.get("dividend") is None:
            continue  # 期aの報告書にEPS・配当が無い（上場前など）なら、分割がずれても値に響かない
        rs = [shares[b] / (shares[a] * recorded_between(splits, a, b, d)) for d in EFFECT_RANGE]
        if any(abs(math.log(x)) <= math.log(NO_CHANGE) for x in rs):
            continue
        r = shares[b] / (shares[a] * recorded_between(splits, a, b))
        near = min(SPLIT_RATIOS, key=lambda x: abs(math.log(r / x)))
        if abs(r / near - 1) > SHARES_TOLERANCE:
            continue
        found = None
        # 分割が報告書aの提出の後なら、報告書aのEPSと報告書bの前の年のEPSの間に倍率が出る。
        # 期末aと提出の間なら、報告書aはもう反映して書いているので、1つ前の期の報告書と報告書aの間に出る
        prev = es[k - 2] if k >= 2 else None
        for p, q, when in ((a, b, "after_submit"), (prev, a, "before_submit")):
            if p is None:
                continue
            j = eps_jump(p, q)
            if j is not None and abs(math.log(j / near)) <= BASIS_TOLERANCE:
                found = (j, when)
                break
        item = {"period_from": a, "period_to": b, "ratio": near, "shares_ratio": r,
                "eps_ratio": found[0] if found else None, "status": "applied" if found else "candidate"}
        if found:
            i = own.get(a)
            basis = (reps[i].get("basis_date") or reps[i]["submitted"]) if i is not None else a
            # 当てる日：提出の後なら報告書aの提出日の翌日、提出の前なら期末aの翌日（どちらも期末bより前）
            ex = basis + timedelta(days=1) if found[1] == "after_submit" else a + timedelta(days=1)
            item["ex_date"] = min(ex, b - timedelta(days=EFFECT_DAYS))
        else:
            item["ex_date"] = None
        out.append(item)
    return out
