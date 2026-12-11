# [ST-PRICE] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
"""
SoftHompo（https://softhompo.a.la9.jp/Data/StockData.html）の株価・株式分割データを読み、
銘柄別の株価CSV（stock/prices/{code}.csv。列: date, close）へ反映するための共通部品（2026-12-11、brain #-458）。

fetch_softhompo.py（毎日の取得）とrebuild_softhompo.py（過去分の作り直し）から使う。

株価ファイル：1日1CSV（UTF-8 BOM付き）。`!`で始まる行は見出し。終値は12列目（午後）、「－」なら8列目（午前）、
両方「－」はその日の取引なし（行を足さない）。分割の調整はされていない。2列目のフラグで権利落ちが分かるが、
権利落ちの日は前日比が「－」なので、比率は当日の値動きから推定し、翌月21日以降の分割・併合データで確かめる。
"""
import csv
import io
import math
import re
import zipfile
from datetime import date
from pathlib import Path

PRICE_COLUMNS = {0: "コード", 1: "フラグ", 3: "銘柄名", 7: "終値", 11: "終値", 13: "前日比"}
MIN_ROWS = 3000  # これより少ない日は、形が変わったか途中で切れたファイルとみなす（実際は約4,200行）

SPLIT_FLAGS = set("NWTR")       # 新株落ち（分割）を含む記号
MERGE_FLAGS = set("CEFY")       # 併合を含む記号
MIXED_FLAGS = set("SUBZ")       # 併合と新株落ちが同時（比率を推定しない）

# 推定に使う比率の候補。2倍未満は値動きと区別しにくいため推定せず、分割データが出るまで保留にする
RATIO_CANDIDATES = [2, 3, 4, 5, 10, 15, 20, 25, 30, 50, 100, 200, 400]
RATIO_AMBIGUOUS = [1.5, 2.5]  # これに近い値動きは、候補の比率に当てはめず保留にする
RATIO_TOLERANCE = math.log(1.25)  # 1日の値動きとして許す幅

SPLITS_HEADERS = ["code", "ex_date", "ratio", "status", "updated_at"]
# status: confirmed＝分割データで確定／estimated＝値動きから推定して反映済み／pending＝比率が分からず未反映／
#         none＝その月の分割データに載らなかった（株主割当の増資など。直さない）


class FormatError(Exception):
    """ファイルの形が想定と違うとき。"""


def to_number(text: str):
    try:
        return float(text.replace(",", ""))
    except ValueError:
        return None


def parse_prices(raw: bytes, day: str) -> dict[str, dict]:
    """1日分のCSVを {code: {close, diff, flag}} にする。closeはその日の取引がなければNone。day: YYYY-MM-DD"""
    rows = list(csv.reader(io.StringIO(raw.decode("utf-8-sig"))))
    header = next((r for r in rows if r and r[0].startswith("!") and "コード" in r[0]), None)
    if header is None or any(i >= len(header) or name not in header[i] for i, name in PRICE_COLUMNS.items()):
        raise FormatError(f"{day}の列の並びが想定と違います")
    y, m, d = (int(v) for v in day.split("-"))
    if not any(f"{y}年{m}月{d}日" in r[0] for r in rows if r and r[0].startswith("!")):
        raise FormatError(f"{day}のファイルの中の日付が違います")
    result = {}
    for r in rows:
        if not r or r[0].startswith("!") or len(r) < 14:
            continue
        close = to_number(r[11])
        if close is None:
            close = to_number(r[7])  # 午後に取引がないときは午前の終値
        result[r[0].strip()] = {"close": close, "diff": to_number(r[13]), "flag": r[1].strip()}
    if len(result) < MIN_ROWS:
        raise FormatError(f"{day}の銘柄数が{len(result)}件しかありません")
    if sum(v["close"] is not None for v in result.values()) < MIN_ROWS / 2:
        raise FormatError(f"{day}の終値がほとんど読めません")
    return result


def read_price_zip(raw: bytes) -> dict[str, bytes]:
    """日別・月別のzipを {YYYY-MM-DD: CSVの中身} にする（日付順）。"""
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        days = {}
        for name in sorted(z.namelist()):
            m = re.search(r"stq_(\d{4})(\d{2})(\d{2})\.csv$", name)
            if m:
                days["-".join(m.groups())] = z.read(name)
    if not days:
        raise FormatError("zipの中に株価のCSVがありません")
    return days


def read_split_zip(raw: bytes) -> list[dict]:
    """分割・併合データのzipを [{code, ex_date, ratio}] にする。ratio＝分割後÷分割前の株数（1→2の分割は2、10→1の併合は0.1）。
    株式無償割当ては「1株に0.05株を足す」という書き方なので1を足す。新株予約権・株主割当ては比率が決まらないので読み飛ばす。"""
    entries = []
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        for name in sorted(n for n in z.namelist() if n.endswith(".csv")):
            rows = list(csv.reader(io.StringIO(z.read(name).decode("utf-8-sig"))))
            if not any("分割比率1" in c for r in rows for c in r):
                raise FormatError(f"{name}の列の並びが想定と違います")
            for r in rows:
                if not r or r[0].startswith("!") or len(r) < 6:
                    continue
                before, after = to_number(r[4]), to_number(r[5])
                m = re.fullmatch(r"(\d{4})/(\d{1,2})/(\d{1,2})", r[2].strip())
                if not m or not before or not after:
                    raise FormatError(f"{name}に読めない行があります（{r[0]}）")
                kind = r[6] if len(r) > 6 else ""
                if "新株予約権" in kind or "株主割当" in kind:
                    continue
                if "無償割当" in kind:
                    after += before
                ex_date = f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}"
                entries.append({"code": r[0].strip(), "ex_date": ex_date, "ratio": after / before})
    return entries


def has_split_flag(flag: str) -> bool:
    return bool(set(flag) & (SPLIT_FLAGS | MERGE_FLAGS | MIXED_FLAGS))


def estimate_ratio(flag: str, prev_close: float, close: float):
    """フラグと値動きから分割・併合の比率を推定する。決めきれなければNone。"""
    if set(flag) & MIXED_FLAGS or not prev_close or not close:
        return None
    merge = bool(set(flag) & MERGE_FLAGS)
    move = close / prev_close if merge else prev_close / close
    if move <= 0:
        return None
    ranked = sorted((abs(math.log(move / c)), c) for c in RATIO_CANDIDATES + RATIO_AMBIGUOUS)
    (best, ratio), (second, _) = ranked[0], ranked[1]
    if ratio in RATIO_AMBIGUOUS or best > RATIO_TOLERANCE or second - best < math.log(1.1):
        return None
    return 1 / ratio if merge else float(ratio)


def load_prices(path: Path) -> list[tuple[str, float]]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return [(r["date"][:10], float(r["close"])) for r in csv.DictReader(f) if r["close"]]


def save_prices(path: Path, rows: list[tuple[str, float]]):
    with path.open("w", encoding="utf-8", newline="") as f:
        f.write("date,close\n")
        f.writelines(f"{d},{round(c, 2)}\n" for d, c in rows)


def adjust_before(rows: list[tuple[str, float]], ex_date: str, ratio: float) -> list[tuple[str, float]]:
    """権利落ち日より前の終値を、分割後の基準に直す。"""
    return [(d, round(c / ratio, 2) if d < ex_date else c) for d, c in rows]


def move_at(rows: list[tuple[str, float]], ex_date: str):
    """権利落ち日をまたぐ値動き（前の終値÷後の終値）。どちらかが無い・間が1か月を超えて空くときは、比べられないのでNone。"""
    before = [r for r in rows if r[0] < ex_date]
    after = [r for r in rows if r[0] >= ex_date]
    if not before or not after or not after[0][1]:
        return None
    if (date.fromisoformat(after[0][0]) - date.fromisoformat(before[-1][0])).days > 31:
        return None
    return before[-1][1] / after[0][1]


def is_plausible(move: float, ratio: float) -> bool:
    """分割データの比率が、権利落ち日をまたぐ値動きと合うか。1円単位の安い銘柄は丸めでずれるため、大きい比率ではその分を許す。"""
    gap = abs(math.log(move / ratio))
    return gap < math.log(2) or gap < abs(math.log(move)) / 2


def load_splits(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return [{**r, "ratio": float(r["ratio"]) if r["ratio"] else None} for r in csv.DictReader(f)]


def save_splits(path: Path, splits: list[dict]):
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=SPLITS_HEADERS, lineterminator="\n")
        writer.writeheader()
        for s in sorted(splits, key=lambda s: (s["ex_date"], s["code"])):
            writer.writerow({**s, "ratio": "" if s["ratio"] is None else f"{s['ratio']:.10g}"})
