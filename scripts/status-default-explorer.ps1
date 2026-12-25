$ErrorActionPreference = 'SilentlyContinue'
$regEnabled = [bool](Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run').WinDeckWatcher
$watcherRunning = [bool](Get-Process -Name 'WinDeckWatcher')
$runExp = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run').WinDeckExplorer
$startupEnabled = [bool]$runExp
$desktopRestore = Test-Path (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Restore_Windows_Explorer.bat')

@{
    registryEnabled = $regEnabled
    watcherRunning = $watcherRunning
    startupEnabled = $startupEnabled
    desktopRestoreExists = $desktopRestore
} | ConvertTo-Json -Compress
