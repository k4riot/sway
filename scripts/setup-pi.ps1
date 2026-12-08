<#
.SYNOPSIS
  One-time setup Sway runs on first launch when the pi coding agent isn't installed.

.DESCRIPTION
  Needs no admin rights and changes nothing system-wide:
  - Uses Node.js if it's already installed; otherwise downloads the current LTS as a portable copy into
    %LOCALAPPDATA%\Sway\node (no installer, no PATH changes).
  - Installs the pi coding agent with that Node's npm.
  - Records where pi is (real-pi.txt next to Sway), so Sway finds it straight away without a restart.

.PARAMETER AppDir
  Sway's install folder (where real-pi.txt goes). Sway passes its own folder.
#>
param([string]$AppDir = '')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is many times faster without the progress bar
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Host.UI.RawUI.WindowTitle = 'Sway - one-time setup'

function Say($msg) { Write-Host "  $msg" -ForegroundColor Cyan }
function Done($msg) { Write-Host "  $msg" -ForegroundColor Green }

Write-Host ''
Write-Host '  Setting up Sway (one time, about a minute)' -ForegroundColor White
Write-Host '  ------------------------------------------' -ForegroundColor DarkGray
Write-Host ''

try {
  $pkg = '@earendil-works/pi-coding-agent'
  $portableRoot = Join-Path $env:LOCALAPPDATA 'Sway\node'

  # 1. Find Node.js: on PATH, the standard install folder, or our portable copy.
  $npm = $null
  $cmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
  if ($cmd) { $npm = $cmd.Source }
  if (-not $npm) {
    foreach ($c in @((Join-Path $env:ProgramFiles 'nodejs\npm.cmd'), (Join-Path ${env:ProgramFiles(x86)} 'nodejs\npm.cmd'))) {
      if ($c -and (Test-Path $c)) { $npm = $c; break }
    }
  }
  if (-not $npm -and (Test-Path $portableRoot)) {
    $found = Get-ChildItem $portableRoot -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName 'npm.cmd' } | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($found) { $npm = $found }
  }

  # 2. No Node.js: fetch the current LTS as a portable zip (no admin, nothing installed system-wide).
  $portable = $false
  if (-not $npm) {
    Say 'Downloading Node.js (needed by the pi coding agent)...'
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $index = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
    $lts = $index | Where-Object { $_.lts -and ($_.files -contains "win-$arch-zip") } | Select-Object -First 1
    if (-not $lts) { throw 'Could not find a Node.js LTS download.' }
    $name = "node-$($lts.version)-win-$arch"
    $zip = Join-Path $env:TEMP "$name.zip"
    Invoke-WebRequest "https://nodejs.org/dist/$($lts.version)/$name.zip" -OutFile $zip -UseBasicParsing
    New-Item -ItemType Directory -Force -Path $portableRoot | Out-Null
    Say "Unpacking Node.js $($lts.version)..."
    Expand-Archive -Path $zip -DestinationPath $portableRoot -Force
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
    $npm = Join-Path $portableRoot "$name\npm.cmd"
    if (-not (Test-Path $npm)) { throw "Node.js unpacked, but npm wasn't found at $npm" }
    $portable = $true
    Done "Node.js $($lts.version) ready"
  } else {
    Done "Node.js found: $(Split-Path $npm -Parent)"
  }

  # The portable Node must be first on PATH so npm's install scripts find node.exe.
  $nodeDir = Split-Path $npm -Parent
  $env:Path = "$nodeDir;$env:Path"

  # 3. Install pi.
  Say 'Installing the pi coding agent...'
  & $npm install -g $pkg --no-audit --no-fund --loglevel=error
  if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit code $LASTEXITCODE)" }

  # 4. Find pi and tell Sway where it is.
  $prefix = (& $npm prefix -g).Trim()
  $pi = @((Join-Path $prefix 'pi.cmd'), (Join-Path $env:APPDATA 'npm\pi.cmd'), (Join-Path $nodeDir 'pi.cmd')) |
    Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $pi) { throw "pi installed, but pi.cmd wasn't found under $prefix" }
  if ($AppDir -and (Test-Path $AppDir)) {
    [IO.File]::WriteAllText((Join-Path $AppDir 'real-pi.txt'), $pi, (New-Object Text.UTF8Encoding($false)))
  }
  Done "pi installed: $pi"
  if ($portable) { Write-Host "  (Node.js lives in $portableRoot; delete that folder to remove it.)" -ForegroundColor DarkGray }
  Write-Host ''
  Write-Host '  All set. Sway starts by itself; this window closes in a few seconds.' -ForegroundColor Green
  Start-Sleep -Seconds 4
  exit 0
}
catch {
  Write-Host ''
  Write-Host "  Setup failed: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host '  You can install it by hand instead: install Node.js from https://nodejs.org, then run' -ForegroundColor Yellow
  Write-Host '      npm install -g @earendil-works/pi-coding-agent' -ForegroundColor Yellow
  Write-Host '  and click Try again in Sway.' -ForegroundColor Yellow
  Write-Host ''
  Read-Host '  Press Enter to close'
  exit 1
}
