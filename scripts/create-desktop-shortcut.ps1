$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$launcher = Join-Path $root 'native\bin\WinDeckLauncher.exe'
$iconIco  = Join-Path $root 'assets\icon.ico'
$desktop  = [Environment]::GetFolderPath('Desktop')

$wsh = New-Object -ComObject WScript.Shell
$lnk = $wsh.CreateShortcut((Join-Path $desktop 'WinDeck Explorer.lnk'))
$lnk.TargetPath = $launcher
$lnk.WorkingDirectory = $root
$lnk.IconLocation = $iconIco
$lnk.Description = 'WinDeck Explorer — Project-Aware Windows File Explorer'
$lnk.Save()

# Also add to Start Menu Programs so user can pin it to Taskbar easily
$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'WinDeck Explorer.lnk'
$lnk2 = $wsh.CreateShortcut($startMenu)
$lnk2.TargetPath = $launcher
$lnk2.WorkingDirectory = $root
$lnk2.IconLocation = $iconIco
$lnk2.Description = 'WinDeck Explorer — Project-Aware Windows File Explorer'
$lnk2.Save()

Write-Output "Created Desktop & Start Menu shortcuts."
