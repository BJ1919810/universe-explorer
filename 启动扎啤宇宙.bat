@echo off
setlocal EnableExtensions
title Universe Explorer Launcher

cd /d "%~dp0"
if errorlevel 1 goto :fatal

where.exe node.exe >nul 2>&1
if errorlevel 1 goto :no_node

where.exe npm.cmd >nul 2>&1
if errorlevel 1 goto :no_npm

if not exist "node_modules\vite\bin\vite.js" goto :no_deps

echo.
echo ==========================================
echo          UNIVERSE EXPLORER
echo ==========================================
echo.
echo   1. Main world (default procedural system)
echo   2. Cluster voyage (M6.1, seed 42)
echo   3. Solar system
echo   4. Lagoon ocean
echo   5. Coastal beach
echo   6. Deep sea
echo   7. Ice moon (sector cell 2,0,0)
echo   8. Moonlit Ridge - cinematic view (F2 toggles HUD)
echo.
set "MODE="
set /p "MODE=Select world [1-8]: "

set "ROUTE=/"
if "%MODE%"=="2" set "ROUTE=/?system=sector&seed=42"
if "%MODE%"=="3" set "ROUTE=/?system=solar"
if "%MODE%"=="4" set "ROUTE=/?preset=Lagoon"
if "%MODE%"=="5" set "ROUTE=/?preset=Beach"
if "%MODE%"=="6" set "ROUTE=/?preset=DeepSea"
if "%MODE%"=="7" set "ROUTE=/?system=sector&seed=42&cell=2,0,0"
if "%MODE%"=="8" set "ROUTE=/?preset=MoonlitRidge&immersive=1"
if not "%MODE%"=="1" if not "%MODE%"=="2" if not "%MODE%"=="3" if not "%MODE%"=="4" if not "%MODE%"=="5" if not "%MODE%"=="6" if not "%MODE%"=="7" if not "%MODE%"=="8" goto :bad_choice

set "PORT=5173"
set "BASE=http://127.0.0.1:%PORT%"
set "URL=%BASE%%ROUTE%"

echo.
echo [1/3] Checking the main game server...

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%BASE%/' -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content.Contains('Universe Explorer') -and $r.Content.Contains('/src/main.ts')) { exit 0 } } catch {}; exit 1" >nul 2>&1
if errorlevel 1 (
    echo [2/3] Starting the main game...
    start "Universe Explorer Vite Server" /D "%~dp0" cmd.exe /k "npm.cmd run dev -- --host 127.0.0.1 --port %PORT% --strictPort"
) else (
    echo Reusing the existing Universe Explorer server.
)

echo [3/3] Waiting for the main game...
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$u = '%BASE%/'; for ($i = 0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri $u -TimeoutSec 2; if ($r.StatusCode -eq 200 -and $r.Content.Contains('Universe Explorer') -and $r.Content.Contains('/src/main.ts')) { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1" >nul 2>&1
if errorlevel 1 goto :server_error

echo.
echo Opening:
echo %URL%
start "" "%URL%"
echo.
echo Keep the "Universe Explorer Vite Server" window open while playing.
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
echo [ERROR] Please enter a number from 1 to 8.
goto :pause_error

:server_error
echo [ERROR] The main game server did not become ready within 20 seconds.
echo Check the "Universe Explorer Vite Server" window for details.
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
