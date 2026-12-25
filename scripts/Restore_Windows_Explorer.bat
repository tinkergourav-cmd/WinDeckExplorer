@echo off
title Restore Default Windows File Explorer
echo =========================================================
echo   Restoring Default Windows File Explorer...
echo =========================================================
echo.

REM 1. Stop WinDeck Watcher safely
taskkill /F /IM WinDeckWatcher.exe >nul 2>&1

REM 2. Remove user-level (HKCU) folder/drive overrides
reg delete "HKCU\Software\Classes\Directory\shell\open" /f >nul 2>&1
reg delete "HKCU\Software\Classes\Directory\shell" /ve /f >nul 2>&1
reg delete "HKCU\Software\Classes\Drive\shell\open" /f >nul 2>&1
reg delete "HKCU\Software\Classes\Drive\shell" /ve /f >nul 2>&1

REM 3. Remove Windows startup entries
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "WinDeckExplorer" /f >nul 2>&1
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "WinDeckWatcher" /f >nul 2>&1

echo.
echo [DONE] Normal Windows File Explorer has been restored!
echo You can now use Win+E and double-click folders normally.
echo.
timeout /t 4 >nul
