<#
.SYNOPSIS
  Builds and installs Sway (formerly Pi desktop) on Windows.

.DESCRIPTION
  - Builds the Rust/Tauri app (cargo build --release)
  - Installs it to %LOCALAPPDATA%\Programs\pi-app
  - Adds a `pi` shim so:  pi        -> terminal pi, exactly as before
                          pi app    -> desktop app (in the current folder)
  - Installs the companion pi extension (/gui command + display/progress tools)
  - Creates Desktop and Start Menu shortcuts

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -SkipBuild -NoDesktopShortcut
#>
[CmdletBinding()]
param(
  [switch]$SkipBuild,
  [switch]$NoDesktopShortcut
)

$ErrorActionPreference = 'Stop'
$root    = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest    = Join-Path $env:LOCALAPPDATA 'Programs\pi-app'
$shimDir = Join-Path $dest 'bin'
$destExe = Join-Path $dest 'pi-app.exe'

function Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }
function Info($msg) { Write-Host "    $msg" -ForegroundColor DarkGray }
function WriteUtf8NoBom($path, $text) { [IO.File]::WriteAllText($path, $text, (New-Object Text.UTF8Encoding($false))) }

# --------------------------------------------------------------------------- 1. find the real pi
Step 'Locating pi'
$realPi = $null
foreach ($c in @(Get-Command pi -All -ErrorAction SilentlyContinue)) {
  $p = $c.Source
  if (-not $p) { continue }
  if ($p.StartsWith($shimDir, [StringComparison]::OrdinalIgnoreCase)) { continue }
  if ($p -match '\.(cmd|exe|bat)$') { $realPi = $p; break }
}
if (-not $realPi) {
  foreach ($cand in @((Join-Path $env:APPDATA 'npm\pi.cmd'), (Join-Path $env:USERPROFILE '.bun\bin\pi.exe'))) {
    if (Test-Path $cand) { $realPi = $cand; break }
  }
}
if (-not $realPi) {
  throw "pi was not found. Install it first:  npm install -g @earendil-works/pi-coding-agent"
}
Info "pi: $realPi"

# --------------------------------------------------------------------------- 1b. terminal component
# xterm.js renders the in-app Terminal mode. It is fetched with npm (pi itself needs Node, so npm is there).
$xtermDir = Join-Path $root 'ui\vendor\xterm'
if (-not $SkipBuild -and -not (Test-Path (Join-Path $xtermDir 'xterm.js'))) {
  Step 'Fetching the in-app terminal component (xterm.js)'
  if (Get-Command npm -ErrorAction SilentlyContinue) {
    $tmp = Join-Path $env:TEMP "pi-app-xterm-$PID"
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    & cmd.exe /d /c "npm install --prefix ""$tmp"" --no-audit --no-fund --loglevel=error @xterm/xterm@5 @xterm/addon-fit@0.10 2>&1"
    $ErrorActionPreference = $prevEap
    $lib = Join-Path $tmp 'node_modules\@xterm\xterm'
    $fit = Join-Path $tmp 'node_modules\@xterm\addon-fit\lib\addon-fit.js'
    if ((Test-Path (Join-Path $lib 'lib\xterm.js')) -and (Test-Path $fit)) {
      New-Item -ItemType Directory -Force -Path $xtermDir | Out-Null
      Copy-Item (Join-Path $lib 'lib\xterm.js'), (Join-Path $lib 'css\xterm.css'), $fit $xtermDir -Force
      Info 'xterm.js ready'
    } else {
      Write-Warning 'Could not download xterm.js; Terminal mode will open a separate window instead.'
    }
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  } else {
    Write-Warning 'npm not found; Terminal mode will open a separate window instead.'
  }
}

# --------------------------------------------------------------------------- 2. build
$exe = Join-Path $root 'src-tauri\target\release\pi-app.exe'
if (-not $SkipBuild) {
  Step 'Building Sway (first build downloads crates and takes a few minutes)'
  if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    throw 'cargo was not found. Install Rust from https://rustup.rs (MSVC toolchain), then re-run.'
  }
  # An optimized build needs several GB of scratch space. If the drive it would use is too full, build
  # on the local fixed drive with the most free space instead (not USB sticks or network drives), and
  # only stop with a clear message when no drive has room.
  $needGb = 6
  $freeOn = {
    param($path)
    $q = (Split-Path -Qualifier ([System.IO.Path]::GetFullPath($path))).TrimEnd(':')
    $d = Get-PSDrive -Name $q -ErrorAction SilentlyContinue
    if ($d -and $d.Free -ne $null) { [math]::Round($d.Free / 1GB, 1) } else { $null }
  }
  $targetDir = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $root 'src-tauri\target' }
  $freeGb = & $freeOn $targetDir
  if ($freeGb -ne $null) { Info "free space where Sway builds ($targetDir): $freeGb GB" }
  if ($freeGb -ne $null -and $freeGb -lt $needGb) {
    $here = (Split-Path -Qualifier ([System.IO.Path]::GetFullPath($targetDir)))
    $other = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' -ErrorAction SilentlyContinue |
      Where-Object { $_.DeviceID -ne $here -and $_.FreeSpace -ge ($needGb + 2) * 1GB } |
      Sort-Object FreeSpace -Descending | Select-Object -First 1
    if ($other) {
      $targetDir = Join-Path ($other.DeviceID + '\') 'sway-build\target'
      $env:CARGO_TARGET_DIR = $targetDir
      Info "only $freeGb GB free on $here, so building on $($other.DeviceID) instead ($([math]::Round($other.FreeSpace / 1GB, 1)) GB free): $targetDir"
    } else {
      throw "Only $freeGb GB free on drive $here, and no other drive has $needGb GB free. Building Sway needs about $needGb GB. Free some space (for example empty the Recycle Bin, or run Disk Cleanup), then run this again."
    }
  }
  Push-Location (Join-Path $root 'src-tauri')
  # Cargo writes normal progress to stderr; Windows PowerShell 5.1 turns redirected stderr into
  # error records, which 'Stop' would treat as fatal. Run it through cmd so output stays plain text.
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & cmd.exe /d /c "cargo build --release 2>&1"
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevEap
    Pop-Location
  }
  if ($code -ne 0) {
    $left = & $freeOn $targetDir
    if ($left -ne $null -and $left -lt 1) { throw "cargo build failed because the drive with $targetDir ran out of space ($left GB left). Free at least $needGb GB and run this again." }
    throw "cargo build failed (exit $code). See the errors above."
  }
}
# The build may have gone to another drive (see above) or to CARGO_TARGET_DIR.
$built = Join-Path $(if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $root 'src-tauri\target' }) 'release\pi-app.exe'
if (Test-Path $built) { $exe = $built }
if (-not (Test-Path $exe)) { throw "Build output not found: $exe (run without -SkipBuild)" }

# --------------------------------------------------------------------------- 3. install the app
Step "Installing to $dest"
# A running Sway locks pi-app.exe: give it a few seconds to finish closing, then close it.
$running = Get-Process pi-app -ErrorAction SilentlyContinue | Where-Object { -not $_.Path -or ($_.Path -ieq $destExe) }
if ($running) {
  Info 'Sway is running; closing it to install the new version'
  $running | ForEach-Object { try { [void]$_.CloseMainWindow() } catch {} }
  $running | Wait-Process -Timeout 8 -ErrorAction SilentlyContinue
  Get-Process pi-app -ErrorAction SilentlyContinue | Where-Object { -not $_.Path -or ($_.Path -ieq $destExe) } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 800
}
New-Item -ItemType Directory -Force -Path $dest, $shimDir | Out-Null
Copy-Item $exe $destExe -Force
WriteUtf8NoBom (Join-Path $dest 'real-pi.txt') $realPi
Copy-Item (Join-Path $root 'uninstall.ps1') (Join-Path $dest 'uninstall.ps1') -Force

# --------------------------------------------------------------------------- 4. `pi` shims
Step 'Adding the `pi app` command'
WriteUtf8NoBom (Join-Path $shimDir 'pi-app-shim.marker') "Shims created by Pi desktop. Real pi: $realPi`r`n"

$cmdShim = @"
@echo off
rem Pi desktop shim: "pi app [folder]" opens the desktop app, anything else runs terminal pi.
if /I "%~1"=="app" (
  start "" "%~dp0..\pi-app.exe" %*
  exit /b 0
)
"$realPi" %*
"@
WriteUtf8NoBom (Join-Path $shimDir 'pi.cmd') ($cmdShim -replace "`r?`n", "`r`n")

$psReal = $realPi -replace "'", "''"
$ps1Shim = @"
# Pi desktop shim: "pi app [folder]" opens the desktop app, anything else runs terminal pi.
if (`$args.Count -gt 0 -and `$args[0] -eq 'app') {
  `$exe = Join-Path `$PSScriptRoot '..\pi-app.exe'
  `$argv = @('app') + @(`$args | Select-Object -Skip 1 | ForEach-Object { '"' + (`$_ -replace '"', '\"') + '"' })
  Start-Process -FilePath `$exe -ArgumentList `$argv -WorkingDirectory (Get-Location).ProviderPath
  exit 0
}
& '$psReal' @args
exit `$LASTEXITCODE
"@
WriteUtf8NoBom (Join-Path $shimDir 'pi.ps1') $ps1Shim

# Git Bash / MSYS: npm puts an extensionless `pi` script next to pi.cmd.
$posixReal = [IO.Path]::Combine([IO.Path]::GetDirectoryName($realPi), 'pi')
if (Test-Path $posixReal) {
  $posix = $posixReal -replace '\\', '/'
  if ($posix -match '^([A-Za-z]):(.*)$') { $posix = '/' + $Matches[1].ToLower() + $Matches[2] }
  $shShim = "#!/bin/sh`n# Pi desktop shim`nif [ `"`$1`" = app ]; then `"`$(dirname `"`$0`")/../pi-app.exe`" `"`$@`" & exit 0; fi`nexec `"$posix`" `"`$@`"`n"
  WriteUtf8NoBom (Join-Path $shimDir 'pi') $shShim
}

# Put the shim folder first on the user PATH.
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$parts = @($userPath -split ';' | Where-Object { $_ -and ($_.TrimEnd('\') -ine $shimDir.TrimEnd('\')) })
[Environment]::SetEnvironmentVariable('Path', (@($shimDir) + $parts) -join ';', 'User')
$env:Path = "$shimDir;" + (($env:Path -split ';' | Where-Object { $_ -and ($_.TrimEnd('\') -ine $shimDir.TrimEnd('\')) }) -join ';')
Info "Added $shimDir to the start of your user PATH"

$machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$realDir = [IO.Path]::GetDirectoryName($realPi).TrimEnd('\')
if ($machinePath -and (($machinePath -split ';') | Where-Object { $_.TrimEnd('\') -ieq $realDir })) {
  Write-Warning "pi lives in a SYSTEM PATH folder ($realDir), which Windows searches before user PATH entries."
  Write-Warning "'pi app' won't reach the shim. Use 'pi-app' instead, or move $shimDir into the system PATH ahead of it."
}

# --------------------------------------------------------------------------- 5. pi extension
Step 'Installing pi extensions (/gui, display, progress, Pi Brain memory)'
$agentDir = if ($env:PI_CODING_AGENT_DIR) { $env:PI_CODING_AGENT_DIR } else { Join-Path $env:USERPROFILE '.pi\agent' }
$extDir = Join-Path $agentDir 'extensions'
New-Item -ItemType Directory -Force -Path $extDir | Out-Null
Copy-Item (Join-Path $root 'extension\pi-app.ts') (Join-Path $extDir 'pi-app.ts') -Force
Copy-Item (Join-Path $root 'extension\pi-brain.ts') (Join-Path $extDir 'pi-brain.ts') -Force
Copy-Item (Join-Path $root 'extension\sway-context.ts') (Join-Path $extDir 'sway-context.ts') -Force
Copy-Item (Join-Path $root 'extension\sway-guard.ts') (Join-Path $extDir 'sway-guard.ts') -Force
Info "-> $extDir\pi-app.ts, pi-brain.ts, sway-context.ts, sway-guard.ts"
$brainDir = if ($env:PI_BRAIN_DIR) { $env:PI_BRAIN_DIR } else { Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Pi Brain' }
Info "Pi Brain vault: $brainDir (created on the first pi session; open it with /brain)"

# --------------------------------------------------------------------------- 6. shortcuts
Step 'Creating shortcuts'
$shell = New-Object -ComObject WScript.Shell
function New-Shortcut($path, $target, $arguments, $description) {
  $lnk = $shell.CreateShortcut($path)
  $lnk.TargetPath = $target
  if ($arguments) { $lnk.Arguments = $arguments }
  $lnk.WorkingDirectory = $env:USERPROFILE
  $lnk.IconLocation = "$destExe,0"
  $lnk.Description = $description
  $lnk.Save()
}
$programs = [Environment]::GetFolderPath('Programs')
$desktop = [Environment]::GetFolderPath('Desktop')
# The app was called "Pi" before it became Sway: drop the old shortcuts.
foreach ($old in @((Join-Path $programs 'Pi.lnk'), (Join-Path $desktop 'Pi.lnk'))) { if (Test-Path $old) { Remove-Item $old -Force } }
New-Shortcut (Join-Path $programs 'Sway.lnk') $destExe $null 'Sway: pi and your coding CLIs in one app'
New-Shortcut (Join-Path $programs 'Pi Terminal.lnk') $realPi $null 'Pi coding agent (terminal)'
Info 'Start Menu: Sway, Pi Terminal'
if (-not $NoDesktopShortcut) {
  New-Shortcut (Join-Path $desktop 'Sway.lnk') $destExe $null 'Sway: pi and your coding CLIs in one app'
  Info 'Desktop: Sway'
}

# --------------------------------------------------------------------------- done
Write-Host ''
Write-Host 'Sway is installed.' -ForegroundColor Green
Write-Host '  pi            terminal mode, same as before'
Write-Host '  pi app        desktop app in the current folder   (pi app C:\path\to\project also works)'
Write-Host '  /gui          inside terminal pi: move the session to the desktop app'
Write-Host '  /terminal     inside the desktop app: move the session back to the terminal'
Write-Host ''
Write-Host 'Open a NEW terminal window so the updated PATH is picked up.' -ForegroundColor Yellow
