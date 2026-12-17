@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title MX Studio - Desktop Server

echo.
echo ============================================================================
echo   MX Studio Desktop Launcher
echo ============================================================================
echo.

:: Auto-heal missing dependencies by running install.bat
if not exist "%~dp0node_modules\.bin\tsx.cmd" (
  echo [Auto-Fix] Dependencies missing. Running install.bat first...
  call "%~dp0install.bat" --from-start
  if errorlevel 1 exit /b 1
)

:: Auto-create .env and data\ folder if missing
if not exist "%~dp0.env" (
  if exist "%~dp0.env.example" (
    copy /Y "%~dp0.env.example" "%~dp0.env" >nul
    echo [Auto-Fix] Restored missing .env file.
  )
)
if not exist "%~dp0data" mkdir "%~dp0data"

:: Auto-build production bundle if missing
if not exist "%~dp0dist\index.html" (
  echo [Auto-Fix] Building missing dist\ bundle...
  call npm.cmd run build
  if errorlevel 1 (
    echo [WARN] Build failed; falling back to Vite dev server mode...
    set "NODE_ENV=development"
    goto :FreePort
  )
)
set "NODE_ENV=production"

:FreePort
for /f "tokens=5" %%P in ('netstat -ano -p tcp 2^>nul ^| findstr /R /C:":3000 .*LISTENING"') do (
  if not "%%P"=="0" (
    echo [Auto-Fix] Clearing previous instance on port 3000 [PID %%P]...
    taskkill /F /PID %%P >nul 2>&1
  )
)

echo [Starting] MX Studio on http://localhost:3000 ...
start "" /B powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://localhost:3000'"

:RunLoop
call "%~dp0node_modules\.bin\tsx.cmd" "%~dp0server.ts"
set "EXIT_CODE=%ERRORLEVEL%"
if "%EXIT_CODE%"=="0" goto :Done

echo.
echo [Auto-Fix] Server stopped unexpectedly (code %EXIT_CODE%).
choice /C YN /N /T 5 /D Y /M "Run auto-repair and restart server? [Y/N] (auto in 5s): "
if errorlevel 2 goto :Done

call "%~dp0install.bat" --from-start
if errorlevel 1 exit /b 1
goto :FreePort

:Done
endlocal
