# WinDeck Explorer

Windows 11 File Explorer replacement featuring **Project-Isolated Pin Workspaces**, **Pin Tab Groups**, **Temporary ("This Week") vs. Permanent Pins**, and a **Single-Click Side Preview Panel**.

## Install
Download `WinDeck-Explorer-Setup-<version>.exe` from [Releases](https://github.com/tinkergourav-cmd/WinDeckExplorer/releases/latest) and run it. The installer is not code-signed, so Windows SmartScreen may show a warning.

## Key Features
- **Project Isolation**: Switch projects from the top bar — only the active project's pinned folders & files appear.
- **Pin Tab Groups**: Organize dozens of pins per project into custom tabs (`All`, `Core Folders`, `Working Files`, etc.).
- **This Week vs. Permanent Pins**: Collapsible This Week drop-strip for temporary pins (with Expired recovery history) alongside clean Permanent pins.
- **Single-Click Side Preview Panel & Spacebar QuickLook**: Instant preview for Images, PDFs, Videos (byte-range streaming), Audio, Code/Text, and folder/file metadata (`Alt + P` to toggle, `Space` for fullscreen QuickLook).
- **Full Windows Explorer Ergonomics**:
  - Real `C:\` / `D:\` browsing, multi-tab explorer, live folder watch, native Windows thumbnails, Windows Properties (`Alt + Enter`), Recycle Bin safe delete, and native `CF_HDROP` clipboard Cut/Copy/Paste.
  - **Mouse Back & Forward Side Buttons** (`XButton1` / `XButton2`) + `Alt + Left/Right/Up` + `Backspace`.
  - **Open with another app...** (native Windows 11 app chooser dialog) in right-click menus, Side Preview Panel, and QuickLook.
  - **Compress to ZIP & Extract** (single or multiple selected files/folders; supports `.zip`, `.7z`, `.rar`, `.tar`, `.gz`).
  - **Create New Folder & New File** (right-click folder background or toolbar **+ New ▾** menu: `.txt`, `.md`, `.json`, or any custom filename/extension).
  - **Inline `F2` Rename**, **`Ctrl + Z` / `Ctrl + Y` Undo/Redo**, arrow-key & type-ahead navigation, `Ctrl + Scroll` view zoom, and recursive subfolder search.

## Emergency 1-Click Restore
Double-click **`Restore_Windows_Explorer.bat`** on your Desktop (or click **Settings → Restore Default** inside the app) to instantly revert to standard Windows File Explorer at any time.

## When WinDeck opens instead of Windows Explorer
This is off until you turn it on in **Settings**. After that, folders opened by other apps go to WinDeck, and Windows Explorer windows you open yourself stay as they are. `Win + Shift + E` opens WinDeck.

## Build from source
Needs Windows, Node.js and .NET Framework 4.

```powershell
npm install
npm start            # run without installing
npm run build:exe    # build the installer into dist\
```

`npm test` changes real settings on the PC it runs on: folder-opening registry keys, autostart and the clipboard.
