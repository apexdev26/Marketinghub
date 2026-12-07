# Keeps the local demo running: PostgreSQL (:5433), the app (http://localhost:3100) and the job scheduler.
# Checks every 30 seconds and starts whatever isn't running (crash, reboot, the Claude app closing its preview).
# If the app answers but is broken for 2 minutes (e.g. its build was damaged), it rebuilds and restarts the app it started.
# Logs: .\logs\*.log    Remove autostart: powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove
# Local development only - production uses docker-compose / your hosting platform (docs/DEPLOYMENT.md).
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
New-Item -ItemType Directory -Force (Join-Path $root "logs") | Out-Null

# Only one supervisor at a time.
$mutex = New-Object System.Threading.Mutex($false, "Global\MarketingHubKeepRunning")
if (-not $mutex.WaitOne(0)) { Write-Host "keep-running is already active."; exit 0 }

# Settings from .env (CRON_SECRET for the scheduler).
foreach ($line in Get-Content (Join-Path $root ".env")) {
  if ($line -match '^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?(.*?)"?\s*$') { [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], "Process") }
}
$env:APP_INTERNAL_URL = "http://localhost:3100"
$node = (Get-Command node).Source

function Test-Port([int]$port) {
  $c = New-Object System.Net.Sockets.TcpClient
  try { return $c.ConnectAsync("127.0.0.1", $port).Wait(1500) -and $c.Connected } catch { return $false } finally { $c.Dispose() }
}
# 200 = healthy, 503 = the app runs but the database doesn't answer, anything else = the app itself is broken.
function Get-Health {
  try { return [int](Invoke-WebRequest "http://localhost:3100/api/health" -UseBasicParsing -TimeoutSec 15).StatusCode }
  catch { if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode } else { return 0 } }
}
function Write-Log([string]$msg) {
  Add-Content -Path (Join-Path $root "logs\keep-running.log") -Value ("{0:u} {1}" -f (Get-Date).ToUniversalTime(), $msg)
}
function Start-Hidden([string]$name, [string[]]$nodeArgs) {
  Write-Log "starting $name"
  Start-Process -FilePath $node -ArgumentList $nodeArgs -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $root "logs\$name.log") -RedirectStandardError (Join-Path $root "logs\$name.err.log") -PassThru
}
function Invoke-Build {
  Write-Log "building the app (npm run build)"
  & npm run build *> (Join-Path $root "logs\build.log")
  Write-Log "build finished (exit $LASTEXITCODE)"
}

$app = $null
$scheduler = $null
$unhealthy = 0
Write-Log "supervisor started"
while ($true) {
  if (-not (Test-Port 5433)) {
    Start-Hidden "postgres" @("scripts/local-postgres.mjs") | Out-Null
    for ($i = 0; $i -lt 30 -and -not (Test-Port 5433); $i++) { Start-Sleep 1 }
  }
  if (Test-Port 5433) {
    if (-not (Test-Port 3100)) {
      if (-not (Test-Path (Join-Path $root ".next\BUILD_ID"))) { Invoke-Build }
      $app = Start-Hidden "app" @("node_modules/next/dist/bin/next", "start", "-p", "3100")
      $unhealthy = 0
      Start-Sleep 15
    } elseif (($h = Get-Health) -eq 200) {
      $unhealthy = 0
    } elseif ($h -eq 503) {
      # A rebuild won't help: the database on :5433 accepts connections but doesn't answer (e.g. a leftover process).
      Write-Log "database on :5433 is not answering - stop the leftover postgres.exe processes; it is restarted automatically"
    } else {
      $unhealthy++
      Write-Log "app on :3100 is not healthy ($unhealthy)"
      # Broken for ~2 minutes: rebuild and restart - but only an app this script started itself.
      if ($unhealthy -ge 4 -and $app -and -not $app.HasExited) {
        Write-Log "restarting the app with a fresh build"
        Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
        Invoke-Build
        $app = $null
        $unhealthy = 0
        continue
      }
    }
  }
  # Scheduled jobs (reminders, report schedules, Slack alerts...) against the local app.
  if ((-not $scheduler -or $scheduler.HasExited) -and $env:CRON_SECRET -and $env:CRON_SECRET.Length -ge 16) {
    $scheduler = Start-Hidden "scheduler" @("scripts/cron-loop.mjs")
  }
  Start-Sleep 30
}
