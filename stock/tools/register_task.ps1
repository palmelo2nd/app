# [ST-LOCAL] feature marker (see stock/CLAUDE.md, feature index; stock/docs/local.md)
# Register the Task Scheduler task "StockLocal" (brain #-579, 2026-12-16).
# Runs stock_local.py (prices from SoftHompo, then EDINET) every day at 9:30 and at logon, with pythonw.exe (no window).
# The script itself skips weekends / before 9:00 / within 20 hours of the last success for prices.
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as cp932.
# Usage:  powershell -ExecutionPolicy Bypass -File register_task.ps1          (register / update)
#         powershell -ExecutionPolicy Bypass -File register_task.ps1 -Remove  (unregister)
param([switch]$Remove)

$name = "StockLocal"
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    "removed $name"
    exit 0
}

$py = "C:\Users\fuji1\miniforge3\pythonw.exe"
$script = Join-Path $PSScriptRoot "stock_local.py"
$action = New-ScheduledTaskAction -Execute $py -Argument "-I `"$script`""
$daily = New-ScheduledTaskTrigger -Daily -At "09:30"
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$logon.Delay = "PT3M"   # wait for the network after logon
# EDINET backfill can take many hours on the first days, so allow a long run (the script saves its progress as it goes)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 72) `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger @($daily, $logon) -Settings $settings `
    -Description "stock: fetch prices (SoftHompo) and EDINET on this PC and push to stock_data (brain #-579)" -Force | Out-Null
"registered $name"
