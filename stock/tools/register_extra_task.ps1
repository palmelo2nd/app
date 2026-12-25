# [ST-EDINET] feature marker (see stock/CLAUDE.md, feature index; stock/docs/edinet.md)
# Register the Task Scheduler task "EdinetExtra" (brain #-636, 2026-12-25).
# Runs scripts/edinet_extra.py (one-time refetch of all EDINET reports for 4 new columns) at logon and every day at 10:20,
# so it resumes after a restart. The script does nothing if another run is active or everything is done.
# Remove it when the refetch is finished. Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less files as cp932).
# Usage:  powershell -ExecutionPolicy Bypass -File register_extra_task.ps1          (register / update)
#         powershell -ExecutionPolicy Bypass -File register_extra_task.ps1 -Remove  (unregister)
param([switch]$Remove)

$name = "EdinetExtra"
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    "removed $name"
    exit 0
}

$py = "C:\Users\fuji1\miniforge3\pythonw.exe"
$dir = Join-Path $PSScriptRoot "..\scripts"
$script = Join-Path $dir "edinet_extra.py"
$envFile = "C:\Users\fuji1\Desktop\office\research\.env"
$log = "C:\Users\fuji1\Desktop\office\app\data\stock_archive\edinet636_all.log"
$action = New-ScheduledTaskAction -Execute $py -Argument "`"$script`" --env-file `"$envFile`" --log `"$log`"" -WorkingDirectory $dir
$daily = New-ScheduledTaskTrigger -Daily -At "10:20"
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$logon.Delay = "PT5M"
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 72) `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger @($daily, $logon) -Settings $settings `
    -Description "stock: one-time refetch of EDINET reports for ordinary profit / BPS / deposits / loans (brain #-636)" -Force | Out-Null
"registered $name"
