# Registers the local MarketingHub keep-running script (current user, no admin rights): it starts at login and is
# re-checked every 5 minutes, so it comes back if it ever stops. Launched through keep-running.vbs (hidden, detached).
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1            # install and start now
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove    # remove it again
param([switch]$Remove)
$name = "MarketingHub-KeepRunning"
if ($Remove) {
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Removed $name. (Servers already running keep running until you close them or sign out.)"
  exit 0
}
$vbs = Join-Path $PSScriptRoot "keep-running.vbs"
$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbs`"" -WorkingDirectory (Split-Path -Parent $PSScriptRoot)
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$every5 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName $name -Action $action -Trigger @($atLogon, $every5) -Settings $settings -Description "Keeps the local MarketingHub demo (http://localhost:3100) running" -Force | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host "Installed $name - MarketingHub starts at every login, is re-checked every 5 minutes, and is starting now (http://localhost:3100)."
