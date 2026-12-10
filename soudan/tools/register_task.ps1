# [SD-WORKER] feature marker (see soudan/CLAUDE.md, feature index; brain #-443)
# Register the Task Scheduler task "SoudanWorker" (2026-12-10).
# Runs soudan_worker.py with pythonw.exe (no console window). It stays resident and checks for questions every 20 seconds.
# The trigger fires every minute; IgnoreNew skips it while the worker runs, so a crash or an update recovers within a minute.
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as cp932.
# Usage:  powershell -ExecutionPolicy Bypass -File register_task.ps1          (register / update)
#         powershell -ExecutionPolicy Bypass -File register_task.ps1 -Remove  (stop and unregister)
param([switch]$Remove)

$name = "SoudanWorker"
if ($Remove) {
    Stop-ScheduledTask -TaskName $name
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    "removed $name"
    exit 0
}

$py = "C:\Users\fuji1\miniforge3\pythonw.exe"
$script = Join-Path $PSScriptRoot "soudan_worker.py"
$action = New-ScheduledTaskAction -Execute $py -Argument "-I `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
    -Description "soudan app: answer questions in app_data/soudan with claude -p (brain #-443)" -Force | Out-Null
"registered $name"
