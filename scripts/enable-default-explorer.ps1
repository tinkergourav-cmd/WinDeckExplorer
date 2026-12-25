$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $root 'native\bin\WinDeckLauncher.exe'
$watcher  = Join-Path $root 'native\bin\WinDeckWatcher.exe'

if (-not (Test-Path $launcher)) { throw "WinDeckLauncher.exe not found at $launcher" }
if (-not (Test-Path $watcher))  { throw "WinDeckWatcher.exe not found at $watcher" }

# 1. Always write the self-contained 1-click Desktop Emergency Restore script FIRST!
$restoreBatContent = @"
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
"@

$localRestoreBat = Join-Path $PSScriptRoot 'Restore_Windows_Explorer.bat'
Set-Content -Path $localRestoreBat -Value $restoreBatContent -Encoding ASCII

$desktopDir = [Environment]::GetFolderPath('Desktop')
if ($desktopDir -and (Test-Path $desktopDir)) {
    $desktopRestoreBat = Join-Path $desktopDir 'Restore_Windows_Explorer.bat'
    Set-Content -Path $desktopRestoreBat -Value $restoreBatContent -Encoding ASCII
}

# 2. No folder-open override: it would also hijack double-clicks inside Windows Explorer.
#    WinDeckWatcher alone sends folders opened by other apps to WinDeck. Remove an older override if it is ours.
foreach ($kind in 'Directory', 'Drive') {
    $shellKey = "HKCU:\Software\Classes\$kind\shell"
    $cmd = (Get-ItemProperty "$shellKey\open\command" -ErrorAction SilentlyContinue).'(Default)'
    if ($cmd -like '*WinDeckLauncher.exe*') {
        Remove-Item "$shellKey\open" -Recurse -Force
        Remove-ItemProperty $shellKey -Name '(Default)' -Force -ErrorAction SilentlyContinue
    }
}

# 3. Register Windows Sign-In auto-start (minimized to tray + Watcher)
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
New-Item -Path $runKey -Force | Out-Null
Set-ItemProperty -Path $runKey -Name 'WinDeckExplorer' -Value "`"$launcher`" --background"
Set-ItemProperty -Path $runKey -Name 'WinDeckWatcher'  -Value "`"$watcher`""

# 4. Notify Windows Shell of association change immediately
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ShellNotify {
    [DllImport("shell32.dll")]
    public static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@ -ErrorAction SilentlyContinue
[ShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)

# 5. Start WinDeckWatcher.exe right now ONLY if running on the interactive Default desktop
#    (If run from an isolated automation desktop, main.js auto-starts Watcher on the real Default desktop when opened)
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class WinDeckDesktopCheck {
    [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint dwThreadId);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformationW(IntPtr hObj, int nIndex, StringBuilder pvInfo, int nLength, out int lpnLengthNeeded);
    public static string Name() {
        var h = GetThreadDesktop(GetCurrentThreadId());
        var sb = new StringBuilder(128);
        int needed;
        GetUserObjectInformationW(h, 2, sb, 256, out needed);
        return sb.ToString();
    }
}
"@ -ErrorAction SilentlyContinue

$deskName = 'Default'
try { $deskName = [WinDeckDesktopCheck]::Name() } catch {}

$running = Get-Process -Name 'WinDeckWatcher' -ErrorAction SilentlyContinue
if (-not $running -and $deskName -eq 'Default') {
    Start-Process -FilePath $watcher -WindowStyle Hidden
}

Write-Output "ENABLED (Desktop=$deskName)"
