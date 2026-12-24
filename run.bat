@echo off
setlocal
title STOWRITHM - Launching Platform

cd /d "%~dp0"

if not exist "backend\.venv\Scripts\python.exe" (
    echo [ERROR] Backend environment missing. Please run setup.bat first.
    pause
    exit /b 1
)

if not exist "frontend\node_modules" (
    echo [ERROR] Frontend dependencies missing. Please run setup.bat first.
    pause
    exit /b 1
)

echo Starting STOWRITHM Backend API on http://127.0.0.1:8000 ...
start "STOWRITHM API" cmd /k "cd /d ""%~dp0backend"" && .venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000"

timeout /t 2 /nobreak >nul

echo Starting STOWRITHM Frontend UI on http://localhost:5173 ...
start "STOWRITHM UI" cmd /k "cd /d ""%~dp0frontend"" && npm run dev -- --port 5173"

echo.
echo ========================================================
echo   STOWRITHM is starting!
echo   Frontend UI : http://localhost:5173
echo   Backend API : http://127.0.0.1:8000/docs
echo ========================================================
pause
exit /b 0
