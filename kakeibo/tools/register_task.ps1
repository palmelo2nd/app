# [KB-RECEIPT] feature marker (see kakeibo/CLAUDE.md, feature index; brain #219)
# Register the Task Scheduler task "KakeiboReceipt" (2026-12-07).
# Runs receipt_worker.py every minute with pythonw.exe (no console window).
# It git-pulls family_data and starts `claude -p` only when a receipt image is waiting.
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as cp932.
# Usage:  powershell -ExecutionPolicy Bypass -File register_task.ps1          (register / update)
#         powershell -ExecutionPolicy Bypass -File register_task.ps1 -Remove  (unregister)
param([switch]$Remove)

$name = "KakeiboReceipt"
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    "removed $name"
    exit 0
}

$py = "C:\Users\fuji1\miniforge3\pythonw.exe"
$script = Join-Path $PSScriptRoot "receipt_worker.py"
$action = New-ScheduledTaskAction -Execute $py -Argument "-I `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
    -Description "kakeibo: read receipt images in family_data with claude -p (brain #219)" -Force | Out-Null
"registered $name"
