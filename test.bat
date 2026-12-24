@echo off
setlocal
title STOWRITHM - Automated Test Suite

cd /d "%~dp0"
set "FAILED=0"

echo [1/2] Running Backend Pytest Suite...
pushd backend
if not exist ".venv\Scripts\pytest.exe" (
    echo [ERROR] pytest not found. Run setup.bat first.
    popd
    exit /b 1
)
".venv\Scripts\pytest.exe"
if errorlevel 1 set "FAILED=1"
popd

echo [2/3] Running Frontend Vitest Suite...
pushd frontend
call npm test
if errorlevel 1 set "FAILED=1"

echo [3/3] Running Frontend Type-Check & Build...
call npm run build
if errorlevel 1 set "FAILED=1"
popd

if "%FAILED%"=="1" (
    echo.
    echo [FAIL] One or more checks failed.
    exit /b 1
)

echo.
echo [PASS] All STOWRITHM automated checks passed!
exit /b 0
