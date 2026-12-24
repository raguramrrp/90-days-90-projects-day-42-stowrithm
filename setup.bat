@echo off
setlocal enabledelayedexpansion
title STOWRITHM - Windows Setup

echo ========================================================
echo   STOWRITHM - Automated Windows Environment Setup
echo ========================================================

cd /d "%~dp0"

set "PY_CMD="
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
    set "PY_CMD=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
) else (
    where python >nul 2>&1
    if !errorlevel! equ 0 set "PY_CMD=python"
)

if "%PY_CMD%"=="" (
    echo [ERROR] Python 3.11 or 3.12 was not found. Please install Python 3.12 and re-run setup.bat.
    pause
    exit /b 1
)

echo [1/5] Using Python: %PY_CMD%
"%PY_CMD%" --version

if not exist "data" mkdir "data"
if not exist ".env" (
    copy ".env.example" ".env" >nul
    echo [INFO] Created .env from .env.example (please review SECRET_KEY for production).
)

echo [2/5] Creating backend virtual environment...
if not exist "backend\.venv\Scripts\python.exe" (
    "%PY_CMD%" -m venv "backend\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment.
        pause
        exit /b 1
    )
)

echo [3/5] Installing Python backend dependencies...
"backend\.venv\Scripts\pip.exe" install -r "backend\requirements.txt"
if errorlevel 1 (
    echo [ERROR] Backend dependency installation failed.
    pause
    exit /b 1
)

echo [4/5] Initializing database and baseline planning dataset...
pushd backend
".venv\Scripts\python.exe" -c "from app.database import Base, engine, SessionLocal; from app.seed import seed_database; Base.metadata.create_all(bind=engine); db=SessionLocal(); seed_database(db, force=False); db.close(); print('Database ready.')"
if errorlevel 1 (
    popd
    echo [ERROR] Database initialization failed.
    pause
    exit /b 1
)
popd

echo [5/5] Installing frontend dependencies...
where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js / npm not found. Install Node.js 20+ and re-run setup.bat.
    pause
    exit /b 1
)

pushd frontend
call npm install
if errorlevel 1 (
    popd
    echo [ERROR] Frontend dependency installation failed.
    pause
    exit /b 1
)
popd

echo.
echo [SUCCESS] STOWRITHM setup complete! Run run.bat to start the platform.
pause
exit /b 0
