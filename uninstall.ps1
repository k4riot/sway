<#
.SYNOPSIS
  Removes Sway (formerly Pi desktop): app files, `pi app` shim + PATH entry, shortcuts and the companion extension.
  Terminal pi itself and your sessions are left untouched.
#>
$ErrorActionPreference = 'Stop'
$dest    = Join-Path $env:LOCALAPPDATA 'Programs\pi-app'
$shimDir = Join-Path $dest 'bin'

if (Get-Process pi-app -ErrorAction SilentlyContinue) { throw 'Close Sway first.' }

$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$kept = @($userPath -split ';' | Where-Object { $_ -and ($_.TrimEnd('\') -ine $shimDir.TrimEnd('\')) })
[Environment]::SetEnvironmentVariable('Path', ($kept -join ';'), 'User')

foreach ($lnk in @(
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'Pi.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'Pi Terminal.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'Sway.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sway.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Pi.lnk'))) {
  if (Test-Path $lnk) { Remove-Item $lnk -Force }
}

$agentDir = if ($env:PI_CODING_AGENT_DIR) { $env:PI_CODING_AGENT_DIR } else { Join-Path $env:USERPROFILE '.pi\agent' }
$ext = Join-Path $agentDir 'extensions\pi-app.ts'
if (Test-Path $ext) { Remove-Item $ext -Force }
$brainExt = Join-Path $agentDir 'extensions\pi-brain.ts'
if (Test-Path $brainExt) { Remove-Item $brainExt -Force }
# The Pi Brain vault (Documents\Pi Brain) is your data and is kept.

# The script may live inside $dest; remove the folder after this process exits.
Start-Process -WindowStyle Hidden -FilePath cmd.exe -ArgumentList '/c', "timeout /t 2 >nul & rmdir /s /q `"$dest`""
Write-Host 'Sway removed. (Settings remain in %APPDATA%\pi-app; delete that folder too if you like.)' -ForegroundColor Green
