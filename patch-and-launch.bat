@echo off
title Codex Patcher
echo ============================================
echo   Codex One-Click Patcher
echo ============================================
echo.

cd /d "%~dp0"

where node >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Node.js not found! Please install Node.js first.
    echo https://nodejs.org/
    echo.
    pause
    exit /b 1
)

echo Running patcher...
echo.
node patch-codex.js
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Patch failed!
    pause
    exit /b 1
)

echo.
echo ============================================
echo   Launching patched Codex...
echo ============================================
cd /d "%~dp0codex-portable"
start "" "Codex.exe"

exit /b 0
