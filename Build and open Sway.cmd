@echo off
title Sway - build, install and open
cd /d "%~dp0"
echo Building and installing Sway. The first build downloads crates and can take several minutes...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "& '%~dp0install.ps1' 2>&1 | Tee-Object -FilePath '%~dp0build.log'; exit $LASTEXITCODE"
if errorlevel 1 (
  echo.
  echo Build or install failed. The full log is in build.log next to this file.
  pause
  exit /b 1
)
if not exist "%LOCALAPPDATA%\Programs\pi-app\pi-app.exe" (
  echo.
  echo pi-app.exe was not installed. See build.log.
  pause
  exit /b 1
)
echo.
echo Opening Sway...
start "" /D "%USERPROFILE%" "%LOCALAPPDATA%\Programs\pi-app\pi-app.exe"
timeout /t 6 >nul
