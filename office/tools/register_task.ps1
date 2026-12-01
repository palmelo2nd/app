# [OF-STATUS] feature marker (see office/CLAUDE.md, feature index; brain #-223)
# Register the Task Scheduler task "OfficeStatusPush" (brain #-186, 2026-11-30).
# Runs office_status.py --watch with pythonw.exe (no console window). It stays resident and
# pushes within seconds of a ledger change (brain #-241, 2026-12-02; before that it ran once a minute).
# The trigger still fires every minute; IgnoreNew skips it while the watcher runs, so a crash recovers within a minute.
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as cp932.
# Usage:  powershell -ExecutionPolicy Bypass -File register_task.ps1          (register / update)
#         powershell -ExecutionPolicy Bypass -File register_task.ps1 -Remove  (unregister)
param([switch]$Remove)

$name = "OfficeStatusPush"
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    "removed $name"
    exit 0
}

$py = "C:\Users\fuji1\miniforge3\pythonw.exe"
$script = Join-Path $PSScriptRoot "office_status.py"
$action = New-ScheduledTaskAction -Execute $py -Argument "-I `"$script`" --watch"
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 1)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
    -Description "office app: push ops ledger summary to app_data/office/status.json (brain #-186)" -Force | Out-Null
"registered $name"
