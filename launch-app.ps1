$ErrorActionPreference = 'SilentlyContinue'
$appDir = $PSScriptRoot
$url = 'http://127.0.0.1:3000/api/state'
$appUrl = 'http://localhost:3000'

function Test-ServerReady {
  try {
    $res = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
    return $res.StatusCode -eq 200
  } catch {
    return $false
  }
}

if (-not (Test-ServerReady)) {
  $dataDir = if ($env:VJ_DATA_DIR) { $env:VJ_DATA_DIR } else { Join-Path $env:APPDATA 'VinchurkarBilling' }
  New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
  $outLog = Join-Path $dataDir 'server.out.log'
  $errLog = Join-Path $dataDir 'server.err.log'

  $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
  $nodeExe = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }

  Start-Process -FilePath $nodeExe `
    -ArgumentList '--experimental-sqlite', '--env-file-if-exists=.env', 'server.js' `
    -WorkingDirectory $appDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $outLog `
    -RedirectStandardError $errLog

  for ($i = 0; $i -lt 30; $i++) {
    if (Test-ServerReady) { break }
    Start-Sleep -Milliseconds 400
  }
}

$edgePaths = @(
  'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Microsoft\Edge\Application\msedge.exe'
)
$chromePaths = @(
  'C:\Program Files\Google\Chrome\Application\chrome.exe',
  'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe'
)

$browser = ($edgePaths + $chromePaths | Where-Object { Test-Path $_ } | Select-Object -First 1)
$profileDir = Join-Path $env:LOCALAPPDATA 'VinchurkarBillingApp'
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null

if ($browser) {
  Start-Process -FilePath $browser -ArgumentList "--app=$appUrl", "--user-data-dir=$profileDir"
} else {
  Start-Process $appUrl
}
