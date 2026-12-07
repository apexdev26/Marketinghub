# Starts the local MarketingHub demo again (database + http://localhost:3100 + scheduler) and re-enables the login task.
#   powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1
$task = "MarketingHub-KeepRunning"
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
  Enable-ScheduledTask -TaskName $task | Out-Null
  Start-ScheduledTask -TaskName $task
} else {
  Start-Process wscript.exe -ArgumentList "`"$(Join-Path $PSScriptRoot 'keep-running.vbs')`""
}
Write-Host "Starting MarketingHub - http://localhost:3100 is ready in about 30 seconds."
