# [OF-TASKWATCH] 機能の記号（資料はoffice/CLAUDE.mdの機能の索引）
"""PCの定期処理（タスクスケジューラ）の見張り。止まっていれば「今日の通知」に出す1行を返す。

2026-12-11 作成（brain #-461、合格の条件：office/works/261211_定期処理の見張り.md）。
- office_status.py（OfficeStatusPush）の常駐から呼ばれる。知らせるだけで、再登録・再起動はしない
- 見分けるもの：未登録・無効・最後の実行が古い（常駐は動いていない）・失敗で終わった
- 誤報を避けるため、異常が「猶予」の分だけ続けて見えたときに初めて出す。見る間隔が空いたとき（スリープ・再起動）は数え直す
- OfficeStatusPush自身が止まったときは、アプリが更新時刻の古さで知らせる（js/app.jsのstaleText）
使い方：python -I task_watch.py（今の状態と、猶予を待たない判定を表示するだけ。書き込まない）
"""
import json
import subprocess
import sys
import time

# ===== 見張る対象の表。足すのはここに1行 =====
# 型：定期＝決まった間隔で動いて終わる／常駐＝動き続ける／ログオン＝ログオンのときだけ動く（古さは見ない）
# 古い：最後の実行からこの分数を過ぎたら異常（定期だけ）。猶予：異常がこの分数続いたら知らせる
# (タスク名, 型, 古い, 猶予, 止まったときの影響, 直し方＝登録し直すもの)
TASKS = [
    ("BrainSync", "定期", 30, 20, "brainの同期が止まり、アプリとPCの内容がずれます", "app/code/brain/tools/register_task.ps1"),
    ("ClaudeRemoteControlStart", "ログオン", None, 10, "PCを起動しても各部署の会話が立ち上がりません", "myself/auto/remote_control_start.ps1をログオン時に動かすタスク"),
    ("KakeiboReceipt", "定期", 30, 20, "家計簿のレシートが読み取られません", "app/code/kakeibo/tools/register_task.ps1"),
    ("MorningWeatherPrep", "定期", 26 * 60, 60, "朝の天気・予定・gitの点検が作られません", "myself/.claude/skills/morning-weather/auto/run.ps1を毎日2時に動かすタスク"),
    ("ReadingCopy", "定期", 30, 20, "readingの写し（ルール・作業ログ・報告書など）が更新されません", "myself/.claude/skills/morning-weather/auto/register_reading_copy.ps1"),
    ("OfficeStatusPush", "常駐", None, 10, "オフィスアプリの状態と今日の通知が更新されません", "app/code/office/tools/register_task.ps1"),
    ("SoudanWorker", "常駐", None, 10, "相談アプリに答えが返りません", "app/code/soudan/tools/register_task.ps1"),
]

CHECK_SEC = 300       # 状態を見る間隔（秒）
GAP_SEC = 900         # 前に見てからこれより空いたら、スリープ・再起動とみなして数え直す
BLIND_MIN = 60        # 状態を読めないことがこの分数続いたら、それも知らせる
# 失敗とみなさない結果コード
OK_RESULTS = {
    0,
    0x41301,          # 実行中
    0x41303,          # まだ一度も動いていない（定期は古さで見る）
    0x41325,          # 起動待ち
    0x800710E0,       # 動いている最中の新しい起動が断られた（常駐の毎分の起動の試み）
}

# 見つからないタスクは出さず、読めないときは終了コード1にする（読めないことを「未登録」と取り違えないため）
PROBE_PS = r"""
$ErrorActionPreference = 'Stop'
try {
  $names = '@NAMES@' -split ','
  $epoch = [datetime]'1970-01-01'
  $out = @(Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\' -and $names -contains $_.TaskName } | ForEach-Object {
    $i = $_ | Get-ScheduledTaskInfo
    $last = $null
    if ($i.LastRunTime -and $i.LastRunTime.Year -gt 2000) { $last = [long]($i.LastRunTime.ToUniversalTime() - $epoch).TotalSeconds }
    @{ name = $_.TaskName; state = [string]$_.State; result = [long]$i.LastTaskResult; last = $last }
  })
  ConvertTo-Json -Compress -InputObject @{ tasks = $out }
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
"""


def probe():
    """タスクスケジューラの今の状態 {名前: {state, result, last}}。読めなければ例外。"""
    script = PROBE_PS.replace("@NAMES@", ",".join(t[0] for t in TASKS))
    res = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script],
                         capture_output=True, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if res.returncode != 0:
        raise RuntimeError(f"タスクスケジューラを読めません（{res.stderr.decode('cp932', 'replace').strip()[-200:]}）")
    return {t["name"]: t for t in json.loads(res.stdout.decode("utf-8", "replace"))["tasks"]}


def judge(task, st, now):
    """1つのタスクの判定。正常は None、判定できない（動いている最中）は "保留"、異常は (何が起きたか, 直し方)。"""
    name, kind, old_min, _, _, fix = task
    if st is None:
        return "タスクスケジューラに未登録です", f"{fix}で登録し直す"
    if st["state"] == "Disabled":
        return "無効になっています", "タスクスケジューラで有効に戻す"
    if st["state"] == "Running":
        return None if kind == "常駐" else "保留"  # 定期は終わってから結果を見る
    result, last = st["result"] & 0xFFFFFFFF, st["last"]
    if result not in OK_RESULTS:
        return f"失敗で終わっています（結果0x{result:X}）", "処理の記録でエラーを調べる"
    if kind == "常駐":
        return "動いていません（常駐のはずが止まっています）", "タスクスケジューラで実行し、処理の記録でエラーを調べる"
    if kind == "定期":
        if last is None:
            return "登録後まだ一度も動いていません", "タスクスケジューラで起動の条件を確かめて実行する"
        if now - last > old_min * 60:
            return (f"最後の実行が{time.strftime('%m/%d %H:%M', time.localtime(last))}で止まっています",
                    "タスクスケジューラで起動の条件を確かめて実行する")
    return None


class Watcher:
    """異常が続いた時間を覚えておき、猶予を過ぎたものだけを知らせる。常駐の中で1つ作って使い回す。"""

    def __init__(self, probe=probe, clock=time.time, log=print):
        self.probe, self.clock, self.log = probe, clock, log
        self.since, self.found = {}, {}   # タスク名→異常を見始めた時刻／今の異常
        self.blind_since = None
        self.last_check = None
        self.out = []

    def notices(self):
        now = self.clock()
        if self.last_check is not None and 0 <= now - self.last_check < CHECK_SEC:
            return self.out
        if self.last_check is None or not 0 <= now - self.last_check <= GAP_SEC:
            self.since, self.found, self.blind_since = {}, {}, None
        self.last_check = now
        try:
            states = self.probe()
        except Exception as e:
            self.log(f"定期処理の見張り：{e}")
            if self.blind_since is None:
                self.blind_since = now
            blind = now - self.blind_since >= BLIND_MIN * 60
            # 読めない間は、すでに出している知らせをそのまま残す
            self.out = [x for x in self.out if not x.startswith("見張り：")] + (
                ["見張り：定期処理の状態を読めません。ほかの定期処理が止まっても知らせられません。秘書へ「定期処理の見張りを調べて」とお伝えください"] if blind else [])
            return self.out
        self.blind_since = None
        self.out = []
        for task in TASKS:
            name, grace, effect = task[0], task[3], task[4]
            bad = judge(task, states.get(name), now)
            if bad is None:
                self.since.pop(name, None)
                self.found.pop(name, None)
                continue
            if bad != "保留":
                self.found[name] = bad
                self.since.setdefault(name, now)
            if name in self.found and now - self.since[name] >= grace * 60:
                what, fix = self.found[name]
                self.out.append(f"{name}：{what}。影響：{effect}。直し方：{fix}")
        return self.out


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cur, t = probe(), time.time()
    for task in TASKS:
        print(task[0], cur.get(task[0]), "→", judge(task, cur.get(task[0]), t) or "正常")
