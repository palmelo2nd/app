# [BR-PCSYNC] feature marker (see brain/CLAUDE.md, feature index; brain #-223)
# Register the Task Scheduler task "BrainSync" (brain #-187, 2026-11-30).
# Runs brain_sync.py every 5 minutes with pythonw.exe (no console window).
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as cp932.
# Usage:  powershell -ExecutionPolicy Bypass -File register_task.ps1          (register / update)
#         powershell -ExecutionPolicy Bypass -File register_task.ps1 -Remove  (unregister)
param([switch]$Remove)

$name = "BrainSync"
if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    "removed $name"
    exit 0
}

$py = "C:\Users\fuji1\miniforge3\pythonw.exe"
$script = Join-Path $PSScriptRoot "brain_sync.py"
$action = New-ScheduledTaskAction -Execute $py -Argument "-I `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 4) `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings `
    -Description "brain: pull/push app_data every 5 min with task-level merge (brain #-187)" -Force | Out-Null
"registered $name"
