@echo off
setlocal EnableExtensions
title ECO-01A Prototype Launcher

cd /d "%~dp0"
if errorlevel 1 goto :fatal

where.exe node.exe >nul 2>&1
if errorlevel 1 goto :no_node

where.exe npm.cmd >nul 2>&1
if errorlevel 1 goto :no_npm

if not exist "node_modules\vite\bin\vite.js" goto :no_deps

echo.
echo ==========================================
echo          ECO-01A Ecology Prototype
echo ==========================================
echo.
echo   1. WebGPU (recommended)
echo   2. WebGL2 (compatibility mode)
echo   3. Procedural fallback (no GLB)
echo   4. Failure fallback test
echo.
set "MODE="
set /p "MODE=Select mode [1-4]: "

set "QUERY=?backend=webgpu"
if "%MODE%"=="2" set "QUERY=?backend=webgl2"
if "%MODE%"=="3" set "QUERY=?assets=off"
if "%MODE%"=="4" set "QUERY=?fail=daisy"
if not "%MODE%"=="1" if not "%MODE%"=="2" if not "%MODE%"=="3" if not "%MODE%"=="4" goto :bad_choice

set "PORT=5174"
set "URL=http://127.0.0.1:%PORT%/ecology.html%QUERY%"

echo.
echo [1/3] Checking local server...

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/ecology.html' -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content.Contains('ECO-01A')) { exit 0 } } catch {}; exit 1" >nul 2>&1
if errorlevel 1 (
    echo [2/3] Starting Vite development server...
    start "ECO-01A Vite Server" /D "%~dp0" cmd.exe /k "npm.cmd run dev -- --host 127.0.0.1 --port %PORT% --strictPort"
) else (
    echo Reusing the existing ECO-01A server.
)

echo [3/3] Waiting for the page...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$u = 'http://127.0.0.1:%PORT%/ecology.html'; for ($i = 0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri $u -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content.Contains('ECO-01A')) { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1" >nul 2>&1
if errorlevel 1 goto :server_error

echo.
echo Opening:
echo %URL%
start "" "%URL%"
echo.
echo Keep the "ECO-01A Vite Server" window open while playing.
echo Close that server window when you finish.
goto :done

:no_node
echo [ERROR] Node.js was not found in PATH.
echo Install Node.js 22.12 or later, then try again.
goto :pause_error

:no_npm
echo [ERROR] npm.cmd was not found in PATH.
echo Check your Node.js installation.
goto :pause_error

:no_deps
echo [ERROR] Project dependencies are missing.
echo Open a terminal in this folder and run: npm ci
goto :pause_error

:bad_choice
echo [ERROR] Please enter 1, 2, 3, or 4.
goto :pause_error

:server_error
echo [ERROR] The local server did not become ready within 20 seconds.
echo Check the "ECO-01A Vite Server" window for details.
goto :pause_error

:fatal
echo [ERROR] Could not enter the project folder.
goto :pause_error

:pause_error
echo.
pause
exit /b 1

:done
endlocal
exit /b 0
