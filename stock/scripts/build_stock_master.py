# [ST-TARGET] 機能の記号（資料はstock/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
"""
JPXが公開する「東証上場銘柄一覧」（data_j.xls形式）を読み込み、今後のスコア計算・属性管理で
扱いやすい形式のCSV（銘柄マスタ）に変換するスクリプト。

入力: data_j_*.xls（ユーザーが外部から取り込む生データ。既定の置き場所は
      ../../../data/stock_data/stock/input/listed_companies/）
出力: {output}（既定: ../../../data/stock_data/stock/master.csv）
列: id, code, name, market, segment, asset_type,
    industry33_code, industry33_name, industry17_code, industry17_name,
    scale_code, scale_name, status, source, as_of

2026-08-26判断: 「コード→銘柄名」の対応を、他のデータ（保有銘柄・売買履歴等）が参照する際の正の基準にしたいため、
出力先に既存のmaster.csvがあれば洗い替えではなく差分マージする（積み上げ型）。
- 入力（今回のJPX一覧）に存在するコードは、名前・市場区分等を最新の内容に更新する（status="listed"、as_ofも更新）
- 入力に存在しないが既存master.csvにあるコード（上場廃止・銘柄コード変更等で一覧から消えたもの）は行を削除せず残し、
  status="listed"だった場合のみ"delisted"に切り替える（それ以外のフィールド・as_ofは最後に確認できた時点のまま変更しない）。
  fetch_prices.pyのload_codes_from_masterは既にstatus=="listed"のみを対象にしているため、この扱いだけで
  株価取得対象からは自然に外れる。
- コードを持たない米国投信等を追加する場合は、source列を "us_fund" 等に分けて管理する想定（未実装）
- id列は現時点ではcodeをそのまま使っているが、証券コードは稀に別銘柄へ再利用されることがあるため、
  過去銘柄・削除銘柄を本格的に扱い始める際は、code非依存の連番ID等への切替を検討すること
"""
import argparse
import re
import sys
from pathlib import Path

import pandas as pd

SOURCE_COLUMNS = {
    "日付": "as_of_raw",
    "コード": "code",
    "銘柄名": "name",
    "市場・商品区分": "market",
    "33業種コード": "industry33_code",
    "33業種区分": "industry33_name",
    "17業種コード": "industry17_code",
    "17業種区分": "industry17_name",
    "規模コード": "scale_code",
    "規模区分": "scale_name",
}

OUTPUT_COLUMNS = [
    "id", "code", "name", "market", "segment", "asset_type",
    "industry33_code", "industry33_name",
    "industry17_code", "industry17_name",
    "scale_code", "scale_name",
    "status", "source", "as_of",
]

# 市場・商品区分は "プライム（内国株式）" のように「市場区分（資産種別）」の形式のものと、
# "ETF・ETN" のように資産種別のみのものが混在しているため、可能な範囲で分解する
SEGMENT_PATTERN = re.compile(r"^(プライム|スタンダード|グロース)（(.+)）$")


def load_source(path: Path) -> pd.DataFrame:
    df = pd.read_excel(path)
    missing = set(SOURCE_COLUMNS) - set(df.columns)
    if missing:
        raise ValueError(f"想定した列が見つかりません: {missing}（ファイル形式が変わった可能性があります）")
    return df.rename(columns=SOURCE_COLUMNS)


def parse_market(market: str) -> tuple[str, str]:
    """market文字列を (segment, asset_type) に分解する。例: 'プライム（内国株式）' -> ('プライム', '内国株式')"""
    m = SEGMENT_PATTERN.match(market)
    if m:
        return m.group(1), m.group(2)
    return "", market  # ETF・ETN, PRO Market, REIT等, 出資証券 などは市場区分の概念が無いためasset_typeのみ


def build_master(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()

    # "-"（業種・規模が未分類。ETF・REIT等）は空欄扱いにする
    for col in ["industry33_code", "industry33_name", "industry17_code", "industry17_name", "scale_code", "scale_name"]:
        df[col] = df[col].astype(str).replace("-", "")

    df["code"] = df["code"].astype(str)
    df["id"] = df["code"]  # 現時点ではcodeをそのままidに使う（将来コード無し銘柄を追加する際は別採番する）

    segments = df["market"].apply(parse_market)
    df["segment"]    = segments.apply(lambda t: t[0])
    df["asset_type"] = segments.apply(lambda t: t[1])

    df["status"] = "listed"
    df["source"] = "tse_data_j"
    df["as_of"]  = pd.to_datetime(df["as_of_raw"], format="%Y%m%d").dt.strftime("%Y-%m-%d")

    return df[OUTPUT_COLUMNS]


def merge_master(fresh: pd.DataFrame, existing: pd.DataFrame) -> pd.DataFrame:
    """今回のJPX一覧から作った fresh を、既存の master.csv（existing）に積み上げマージする。
    fresh側にあるコードは最新内容で上書きする。existing側にしか無い行のうち、
    source="tse_data_j"（過去のJPX一覧由来）のものだけを「一覧から消えた銘柄」とみなし、
    行を保持したまま status のみ "delisted" に切り替える（listed以外のstatusは変更しない）。
    source が tse_data_j 以外の行（投信名をcodeとして手動登録した行など）はJPX一覧の対象外なので、
    fresh に無くても常にそのまま保持する（delisted化しない）。"""
    fresh_codes = set(fresh["code"])
    stale = existing[~existing["code"].isin(fresh_codes)].copy()
    from_jpx = stale["source"] == "tse_data_j"
    stale.loc[from_jpx & (stale["status"] == "listed"), "status"] = "delisted"
    merged = pd.concat([fresh, stale], ignore_index=True)
    return merged.sort_values("code").reset_index(drop=True)


def main():
    parser = argparse.ArgumentParser(description="JPX上場銘柄一覧（data_j.xls）を銘柄マスタCSVに変換する")
    parser.add_argument("--input", required=True, help="変換元のExcelファイル（data_j_*.xls。通常は ../../../data/stock_data/stock/input/listed_companies/ 配下）")
    parser.add_argument("--output", default="../../../data/stock_data/stock/master.csv", help="出力先CSVパス")
    args = parser.parse_args()

    input_path = Path(args.input)
    if not input_path.exists():
        print(f"入力ファイルが見つかりません: {input_path}", file=sys.stderr)
        sys.exit(1)

    df = load_source(input_path)
    master = build_master(df)

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    if output_path.exists():
        existing = pd.read_csv(output_path, dtype=str).fillna("")
        before = len(existing)
        master = merge_master(master, existing)
        non_listed = len(master[master["status"] != "listed"])
        print(f"既存master.csv（{before}件）に積み上げマージしました（今回listed{len(master) - non_listed}件＋保持中の非listed{non_listed}件＝計{len(master)}件）")

    master.to_csv(output_path, index=False)
    print(f"保存しました: {output_path}（{len(master)}件）")


if __name__ == "__main__":
    main()
