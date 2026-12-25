!macro customInstall
  ; Keep WinDeck quietly ready in System Tray at Windows sign-in so Win+Shift+E opens it instantly anytime!
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "WinDeckExplorer" '"$INSTDIR\WinDeck Explorer.exe" --background'
!macroend

!macro customUnInstall
  ; Automatically stop WinDeckWatcher and restore default Windows Explorer on uninstall
  nsExec::ExecToLog 'taskkill /F /IM WinDeckWatcher.exe'
  DeleteRegKey HKCU "Software\Classes\Directory\shell\open"
  DeleteRegValue HKCU "Software\Classes\Directory\shell" ""
  DeleteRegKey HKCU "Software\Classes\Drive\shell\open"
  DeleteRegValue HKCU "Software\Classes\Drive\shell" ""
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "WinDeckExplorer"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "WinDeckWatcher"
!macroend
