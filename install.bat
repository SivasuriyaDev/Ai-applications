@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title MX Studio - Desktop Auto-Fix Installer

set "LOG_FILE=%~dp0install-desktop.log"
set "FROM_START=0"
set "NO_LAUNCH=0"
if /I "%~1"=="--from-start" set "FROM_START=1"
if /I "%~1"=="--no-launch" set "NO_LAUNCH=1"
if /I "%~2"=="--no-launch" set "NO_LAUNCH=1"

echo ============================================================================ > "%LOG_FILE%"
echo MX Studio Desktop Auto-Fix Installer - %DATE% %TIME% >> "%LOG_FILE%"
echo Project Dir: %~dp0 >> "%LOG_FILE%"
echo ============================================================================ >> "%LOG_FILE%"

echo.
echo ============================================================================
echo   MX Studio - Windows Desktop Auto-Fix Installer
echo ============================================================================
echo.

if not exist "%~dp0package.json" (
  echo [ERROR] package.json not found in "%~dp0".
  echo Please place install.bat in the MX Studio root folder.
  pause
  exit /b 1
)

:: ----------------------------------------------------------------------------
:: 1. Check & Auto-Install / Upgrade Node.js (Requires v20+)
:: ----------------------------------------------------------------------------
echo [1/6] Checking Node.js environment...
call :CheckNodeVersion
if %NODE_OK%==1 goto :NodeReady

echo [Auto-Fix] Node.js v20+ not detected. Attempting automatic install via winget...
where winget >nul 2>&1
if errorlevel 1 goto :NodeMissingManual

echo [Auto-Fix] Installing OpenJS.NodeJS.LTS...
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements >> "%LOG_FILE%" 2>&1
call :RefreshPath
if exist "C:\Program Files\nodejs\node.exe" set "PATH=C:\Program Files\nodejs;%PATH%"
call :CheckNodeVersion
if %NODE_OK%==1 goto :NodeReady

:NodeMissingManual
echo.
echo [ERROR] Node.js v20+ is required and could not be installed automatically.
echo Please install Node.js LTS from https://nodejs.org/ and re-run install.bat.
echo Details saved to: "%LOG_FILE%"
pause
exit /b 1

:NodeReady
echo [OK] Node.js %NODE_VER% ready.

:: ----------------------------------------------------------------------------
:: 2. Check & Auto-Install FFmpeg and yt-dlp (Non-fatal if offline)
:: ----------------------------------------------------------------------------
echo.
echo [2/6] Checking desktop media tools (FFmpeg / yt-dlp)...
where ffmpeg >nul 2>&1
if not errorlevel 1 goto :CheckYtDlp

where winget >nul 2>&1
if not errorlevel 1 (
  echo [Auto-Fix] Installing FFmpeg via winget...
  winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements >> "%LOG_FILE%" 2>&1
  call :RefreshPath
)
where ffmpeg >nul 2>&1
if errorlevel 1 (
  echo [WARN] FFmpeg not found on PATH. Basic playback works; MKV/TS remuxing requires FFmpeg.
) else (
  echo [OK] FFmpeg installed and ready.
)

:CheckYtDlp
where yt-dlp >nul 2>&1
if not errorlevel 1 (
  echo [OK] yt-dlp ready.
  goto :SetupFiles
)
where winget >nul 2>&1
if not errorlevel 1 (
  echo [Auto-Fix] Installing yt-dlp via winget...
  winget install -e --id yt-dlp.yt-dlp --accept-package-agreements --accept-source-agreements >> "%LOG_FILE%" 2>&1
  call :RefreshPath
)
where yt-dlp >nul 2>&1
if errorlevel 1 (
  echo [INFO] yt-dlp optional tool not installed; built-in extractors remain active.
) else (
  echo [OK] yt-dlp installed and ready.
)

:: ----------------------------------------------------------------------------
:: 3. Auto-Fix Configuration Files & Folders (.env, data\, port 3000 locks)
:: ----------------------------------------------------------------------------
:SetupFiles
echo.
echo [3/6] Preparing configuration and JSON storage folders...
if not exist "%~dp0.env" (
  if exist "%~dp0.env.example" (
    copy /Y "%~dp0.env.example" "%~dp0.env" >nul
    echo [Auto-Fix] Created .env from .env.example.
  )
)
if not exist "%~dp0data" (
  mkdir "%~dp0data"
  echo [Auto-Fix] Created data\ folder for JSON storage.
)

:: Free port 3000 if a stale server instance holds file locks on node_modules
for /f "tokens=5" %%P in ('netstat -ano -p tcp 2^>nul ^| findstr /R /C:":3000 .*LISTENING"') do (
  if not "%%P"=="0" (
    echo [Auto-Fix] Stopping existing server on port 3000 [PID %%P] before install...
    taskkill /F /PID %%P >nul 2>&1
  )
)

:: ----------------------------------------------------------------------------
:: 4. Self-Healing npm Dependency Installation
:: ----------------------------------------------------------------------------
echo.
echo [4/6] Installing dependencies with automatic error recovery...
call npm.cmd install --no-audit --no-fund >> "%LOG_FILE%" 2>&1
if not errorlevel 1 (
  if exist "%~dp0node_modules\.bin\vite.cmd" if exist "%~dp0node_modules\.bin\tsx.cmd" goto :DepsReady
)

echo [Auto-Fix 1/2] Initial npm install hit an issue. Cleaning npm cache and stale node_modules...
call npm.cmd cache clean --force >> "%LOG_FILE%" 2>&1
if exist "%~dp0node_modules" (
  rmdir /s /q "%~dp0node_modules" >> "%LOG_FILE%" 2>&1
)
if exist "%~dp0package-lock.json" (
  del /f /q "%~dp0package-lock.json" >> "%LOG_FILE%" 2>&1
)
call npm.cmd install --no-audit --no-fund >> "%LOG_FILE%" 2>&1
if not errorlevel 1 (
  if exist "%~dp0node_modules\.bin\vite.cmd" if exist "%~dp0node_modules\.bin\tsx.cmd" goto :DepsReady
)

echo [Auto-Fix 2/2] Retrying with legacy peer dependency resolution...
call npm.cmd install --legacy-peer-deps --no-audit --no-fund >> "%LOG_FILE%" 2>&1
if errorlevel 1 goto :DepsFailed
if not exist "%~dp0node_modules\.bin\vite.cmd" goto :DepsFailed
if not exist "%~dp0node_modules\.bin\tsx.cmd" goto :DepsFailed
goto :DepsReady

:DepsFailed
echo.
echo [ERROR] Dependency installation failed after automatic recovery attempts.
echo Check "%LOG_FILE%" for exact npm error details.
pause
exit /b 1

:DepsReady
echo [OK] All Node dependencies installed cleanly.

:: ----------------------------------------------------------------------------
:: 5. TypeScript Check & Production Build with Auto-Clean Retry
:: ----------------------------------------------------------------------------
echo.
echo [5/6] Verifying TypeScript and building desktop bundle...
call npm.cmd run lint >> "%LOG_FILE%" 2>&1
if errorlevel 1 (
  echo [WARN] TypeScript check reported warnings; continuing to build verification...
)

call npm.cmd run build >> "%LOG_FILE%" 2>&1
if not errorlevel 1 goto :BuildReady

echo [Auto-Fix] Build failed. Clearing stale dist and Vite cache and rebuilding...
if exist "%~dp0dist" rmdir /s /q "%~dp0dist" >> "%LOG_FILE%" 2>&1
if exist "%~dp0node_modules\.vite" rmdir /s /q "%~dp0node_modules\.vite" >> "%LOG_FILE%" 2>&1
call npm.cmd run build >> "%LOG_FILE%" 2>&1
if errorlevel 1 (
  echo [ERROR] Production build failed. Check "%LOG_FILE%" for details.
  pause
  exit /b 1
)

:BuildReady
echo [OK] Desktop build ready in dist\.

:: ----------------------------------------------------------------------------
:: 6. Desktop Shortcut & Launch
:: ----------------------------------------------------------------------------
echo.
echo [6/6] Creating Desktop shortcut...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $desk = [Environment]::GetFolderPath('Desktop'); if ($desk -and (Test-Path $desk)) { $sc = $ws.CreateShortcut((Join-Path $desk 'MX Studio.lnk')); $sc.TargetPath = '%~dp0start.bat'; $sc.WorkingDirectory = '%~dp0'; $sc.Description = 'Launch MX Studio Desktop'; $sc.Save() }" >> "%LOG_FILE%" 2>&1
if not errorlevel 1 (
  echo [OK] Desktop shortcut "MX Studio" created.
) else (
  echo [INFO] Skipped Desktop shortcut; use start.bat in this folder anytime.
)

echo.
echo ============================================================================
echo   Setup Complete! MX Studio is ready at http://localhost:3000
echo ============================================================================
echo.

if %FROM_START%==1 exit /b 0
if %NO_LAUNCH%==1 exit /b 0

choice /C YN /N /T 4 /D Y /M "Launch MX Studio now? [Y/N] (auto-starting in 4s): "
if errorlevel 2 exit /b 0

call "%~dp0start.bat"
exit /b %ERRORLEVEL%

:: ----------------------------------------------------------------------------
:: Subroutines
:: ----------------------------------------------------------------------------
:CheckNodeVersion
set "NODE_OK=0"
set "NODE_VER="
set "NODE_MAJOR=0"
for /f "delims=" %%V in ('node -v 2^>nul') do set "NODE_VER=%%V"
if not defined NODE_VER goto :eof
for /f "tokens=1 delims=v." %%M in ("%NODE_VER%") do set "NODE_MAJOR=%%M"
if "%NODE_MAJOR%"=="" set "NODE_MAJOR=0"
if %NODE_MAJOR% GEQ 20 set "NODE_OK=1"
goto :eof

:RefreshPath
for /f "usebackq delims=" %%P in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$m = [Environment]::GetEnvironmentVariable('Path','Machine'); $u = [Environment]::GetEnvironmentVariable('Path','User'); ($m + ';' + $u)" 2^>nul`) do if not "%%P"=="" set "PATH=%%P"
goto :eof
