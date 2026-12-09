@echo off
title Agiva RE4 Remake Bridge (ws-mod :7827 -> RE4 :8082)
echo ====================================================
echo   Agiva RE4 Remake Companion Bridge
echo ====================================================
echo.

if not exist "%~dp0AgivaRE4Bridge.exe" (
    echo [ERROR] AgivaRE4Bridge.exe tidak ditemukan!
    pause
    exit /b 1
)

"%~dp0AgivaRE4Bridge.exe"
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Bridge berhenti dengan kode %errorlevel%.
    pause
)
