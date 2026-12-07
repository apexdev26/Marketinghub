# Stops the local MarketingHub demo started by scripts\keep-running.ps1: the supervisor, the app on :3100, the job
# scheduler and the database (shut down cleanly with pg_ctl, so it never leaves a stuck process behind).
# The login task is paused, so nothing starts again until you run scripts\start-local.ps1 (or sign in again with
# the task re-enabled). Your data in .pgdata is kept.
#   powershell -ExecutionPolicy Bypass -File scripts\stop-local.ps1
$root = Split-Path -Parent $PSScriptRoot
$task = "MarketingHub-KeepRunning"

# 1. Pause the login / every-5-minutes task, then stop the supervisor so nothing restarts.
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Disable-ScheduledTask -TaskName $task | Out-Null; Write-Host "Paused the $task task." }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'keep-running\.ps1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Host "Stopped the keep-running script." }

# 2. The app on :3100 and the scheduler.
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'next start -p 3100|scripts[/\\]cron-loop\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Host "Stopped $(if ($_.CommandLine -match 'cron-loop') { 'the scheduler' } else { 'the app on :3100' })." }

# 3. The database: clean shutdown first, then its launcher.
$pgctl = Join-Path $root "node_modules\@embedded-postgres\windows-x64\native\bin\pg_ctl.exe"
if ((Test-Path $pgctl) -and (Test-Path (Join-Path $root ".pgdata\postmaster.pid"))) {
  & $pgctl stop -D (Join-Path $root ".pgdata") -m fast -w | Out-Null
  Write-Host "Database stopped."
}
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'local-postgres\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Host "MarketingHub is stopped. Start it again with: powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1"
