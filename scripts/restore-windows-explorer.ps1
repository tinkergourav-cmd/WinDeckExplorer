$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$watcher = Join-Path $root 'native\bin\WinDeckWatcher.exe'

# 1. Gracefully stop WinDeckWatcher
if (Test-Path $watcher) {
    Start-Process -FilePath $watcher -ArgumentList '--stop' -WindowStyle Hidden -Wait
    Start-Sleep -Milliseconds 150
}
Get-Process -Name 'WinDeckWatcher' -ErrorAction SilentlyContinue | Stop-Process -Force

# 2. Remove user-level HKCU Directory & Drive overrides
Remove-Item -Path 'HKCU:\Software\Classes\Directory\shell\open' -Recurse -Force
if (Test-Path 'HKCU:\Software\Classes\Directory\shell') {
    Remove-ItemProperty -Path 'HKCU:\Software\Classes\Directory\shell' -Name '(Default)' -Force
    $sub = Get-ChildItem 'HKCU:\Software\Classes\Directory\shell'
    $props = (Get-Item 'HKCU:\Software\Classes\Directory\shell').ValueCount
    if (-not $sub -and $props -eq 0) {
        Remove-Item -Path 'HKCU:\Software\Classes\Directory\shell' -Force
    }
}

Remove-Item -Path 'HKCU:\Software\Classes\Drive\shell\open' -Recurse -Force
if (Test-Path 'HKCU:\Software\Classes\Drive\shell') {
    Remove-ItemProperty -Path 'HKCU:\Software\Classes\Drive\shell' -Name '(Default)' -Force
    $sub2 = Get-ChildItem 'HKCU:\Software\Classes\Drive\shell'
    $props2 = (Get-Item 'HKCU:\Software\Classes\Drive\shell').ValueCount
    if (-not $sub2 -and $props2 -eq 0) {
        Remove-Item -Path 'HKCU:\Software\Classes\Drive\shell' -Force
    }
}

# 3. Remove Windows Sign-In auto-start entries
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
Remove-ItemProperty -Path $runKey -Name 'WinDeckExplorer' -Force
Remove-ItemProperty -Path $runKey -Name 'WinDeckWatcher' -Force

# 4. Notify Windows Shell immediately
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ShellNotifyRestore {
    [DllImport("shell32.dll")]
    public static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@ -ErrorAction SilentlyContinue
[ShellNotifyRestore]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)

Write-Output "RESTORED"
