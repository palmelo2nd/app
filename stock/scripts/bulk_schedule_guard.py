# [ST-PRICE] 機能の記号（資料はstock/CLAUDE.mdの機能の索引）
"""
株価の全銘柄更新（fetch-stock-prices-bulk.yml）の、実行の要否と取得範囲を決めるスクリプト。

GitHubの定期実行は予定より2〜21時間遅れて始まるため（2026-12-11、brain #-433）、予約を複数入れておき、
実際に始まった時刻でここが判定する。
  - 直近の取引日の分を取得済み、または先に始まった同じワークフローが動いていれば、実行しない（run=false）
  - 取引日の判定は「平日の16:00（JST）を過ぎたら、その日の終値が確定」とする。祝日は見ない（空振りするだけ）
  - 16:00より前に始まったときは、end_dateで当日を除き、取引時間中の途中の値を保存しない
手動実行（workflow_dispatch）は常に実行し、これまでどおり当日の途中の値も取得する（end_dateは空）。

状態の確認に失敗したときは、更新が止まらないよう「実行する」に倒す。

結果は --github-output のファイル（GITHUB_OUTPUT）へ run / end_date / covered_date として書く。
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import date, datetime, time, timedelta, timezone

JST = timezone(timedelta(hours=9))
CLOSE_TIME = time(16, 0)  # 大引け15:30＋yfinanceの遅れ（約20分）の余裕
API_BASE = "https://api.github.com"


def last_closed_weekday(now: datetime) -> date:
    """終値が確定している直近の平日（JST）を返す。"""
    now = now.astimezone(JST)
    day = now.date() if now.time() >= CLOSE_TIME else now.date() - timedelta(days=1)
    while day.weekday() >= 5:
        day -= timedelta(days=1)
    return day


def decide(event: str, now: datetime, covered_date: str | None, older_run_active: bool) -> dict:
    """covered_date: 前回の全銘柄更新が取得を終えた取引日（YYYY-MM-DD。無ければNone）。"""
    target = last_closed_weekday(now)
    result = {"run": True, "end_date": "", "covered_date": target.isoformat(), "reason": "手動実行"}
    if event != "schedule":
        return result
    # yfinanceのendはその日を含まないため、翌日を渡す
    result["end_date"] = (target + timedelta(days=1)).isoformat()
    if covered_date and covered_date >= target.isoformat():
        result.update(run=False, reason=f"{target}の分は取得済み")
    elif older_run_active:
        result.update(run=False, reason="先に始まった全銘柄更新が実行中")
    else:
        result["reason"] = f"{target}の分が未取得"
    return result


def api_get(path: str, token: str, accept: str = "application/vnd.github+json") -> bytes:
    request = urllib.request.Request(f"{API_BASE}{path}", headers={"Accept": accept, "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def load_covered_date(repo: str, path: str, token: str) -> str | None:
    try:
        return json.loads(api_get(f"/repos/{repo}/contents/{path}", token, "application/vnd.github.raw+json"))["covered_date"]
    except urllib.error.HTTPError as e:
        print(f"前回の記録を読めません（HTTP {e.code}）。未取得とみなします")
    except Exception as e:
        print(f"前回の記録を読めません（{type(e).__name__}）。未取得とみなします")
    return None


def has_older_active_run(repo: str, workflow: str, run_id: int, token: str) -> bool:
    """自分より先に始まった未完了の実行があるか（互いに譲り合わないよう、idの小さいほうを優先する）。"""
    try:
        runs = json.loads(api_get(f"/repos/{repo}/actions/workflows/{workflow}/runs?per_page=20", token))["workflow_runs"]
        return any(r["id"] < run_id and r["status"] != "completed" for r in runs)
    except Exception as e:
        print(f"ほかの実行を確かめられません（{type(e).__name__}）。実行中のものは無いとみなします")
        return False


def main():
    parser = argparse.ArgumentParser(description="株価の全銘柄更新の要否と取得範囲を決める")
    parser.add_argument("--event", required=True, help="github.event_name")
    parser.add_argument("--data-repo", default="palmelo2nd/stock_data")
    parser.add_argument("--status-path", default="stock/bulk_update_status.json")
    parser.add_argument("--workflow", default="fetch-stock-prices-bulk.yml")
    parser.add_argument("--github-output", default=os.environ.get("GITHUB_OUTPUT"))
    args = parser.parse_args()

    covered_date, older = None, False
    if args.event == "schedule":
        covered_date = load_covered_date(args.data_repo, args.status_path, os.environ["DATA_REPO_TOKEN"])
        older = has_older_active_run(
            os.environ["GITHUB_REPOSITORY"], args.workflow, int(os.environ["GITHUB_RUN_ID"]), os.environ["GITHUB_TOKEN"]
        )
    result = decide(args.event, datetime.now(JST), covered_date, older)
    print(f"判定: {'実行する' if result['run'] else '実行しない'}（{result['reason']}、取得の終わり: {result['end_date'] or '現在まで'}）")
    if args.github_output:
        with open(args.github_output, "a", encoding="utf-8") as f:
            f.write(f"run={'true' if result['run'] else 'false'}\n")
            f.write(f"end_date={result['end_date']}\n")
            f.write(f"covered_date={result['covered_date']}\n")


if __name__ == "__main__":
    sys.exit(main())
