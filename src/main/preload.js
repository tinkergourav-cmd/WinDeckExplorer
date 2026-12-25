const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('windeck', {
  // Persistent State & Window
  getState: () => ipcRenderer.invoke('state:get'),
  saveState: (nextState) => ipcRenderer.invoke('state:save', nextState),
  toggleFullscreen: () => ipcRenderer.invoke('win:toggleFullscreen'),

  // Filesystem
  getSystemFolders: () => ipcRenderer.invoke('fs:systemFolders'),
  getDrives: () => ipcRenderer.invoke('fs:drives'),
  listDir: (dirPath, showHidden) => ipcRenderer.invoke('fs:listDir', dirPath, showHidden),
  listDirQuiet: (dirPath, showHidden) => ipcRenderer.invoke('fs:listDirQuiet', dirPath, showHidden),
  searchRecursive: (dirPath, query, showHidden) => ipcRenderer.invoke('fs:searchRecursive', dirPath, query, showHidden),
  checkPaths: (paths) => ipcRenderer.invoke('fs:checkPaths', paths),
  openItem: (fullPath) => ipcRenderer.invoke('fs:openItem', fullPath),
  openWith: (fullPath) => ipcRenderer.invoke('fs:openWith', fullPath),
  getOpenWithApps: (fullPath) => ipcRenderer.invoke('fs:getOpenWithApps', fullPath),
  invokeOpenWithApp: (fullPath, appName, uiName) => ipcRenderer.invoke('fs:invokeOpenWithApp', fullPath, appName, uiName),
  nativeContextMenu: (paths, opts) => ipcRenderer.invoke('fs:nativeContextMenu', paths, opts),
  rotateImage: (fullPath, direction) => ipcRenderer.invoke('fs:rotateImage', fullPath, direction),
  setWallpaper: (fullPath) => ipcRenderer.invoke('fs:setWallpaper', fullPath),
  createShortcut: (targetPath) => ipcRenderer.invoke('fs:createShortcut', targetPath),
  shellVerb: (fullPath, verb) => ipcRenderer.invoke('fs:shellVerb', fullPath, verb),
  editWithTool: (fullPath, tool) => ipcRenderer.invoke('fs:editWithTool', fullPath, tool),
  getExtendedDetails: (fullPath) => ipcRenderer.invoke('fs:getExtendedDetails', fullPath),
  zipItems: (paths, destDir) => ipcRenderer.invoke('fs:zip', paths, destDir),
  unzipItem: (archivePath, mode) => ipcRenderer.invoke('fs:unzip', archivePath, mode),
  showProperties: (fullPath) => ipcRenderer.invoke('fs:showProperties', fullPath),
  openRusty: (targetPath) => ipcRenderer.invoke('fs:openRusty', targetPath),
  openClassicExplorer: (targetPath, selectItem) => ipcRenderer.invoke('fs:openClassicExplorer', targetPath, selectItem),
  openTerminal: (dirPath) => ipcRenderer.invoke('fs:openTerminal', dirPath),
  createFolder: (parentDir, name) => ipcRenderer.invoke('fs:createFolder', parentDir, name),
  createFile: (parentDir, name) => ipcRenderer.invoke('fs:createFile', parentDir, name),
  renameItem: (oldPath, newName) => ipcRenderer.invoke('fs:rename', oldPath, newName),
  trashItems: (paths) => ipcRenderer.invoke('fs:trash', paths),
  transferItems: (srcPaths, destDir, mode) => ipcRenderer.invoke('fs:transfer', srcPaths, destDir, mode),
  saveDroppedBuffer: (destDir, fileName, uint8Array) => ipcRenderer.invoke('fs:saveDroppedBuffer', destDir, fileName, uint8Array),
  saveDroppedUrl: (destDir, urlStr, suggestedName) => ipcRenderer.invoke('fs:saveDroppedUrl', destDir, urlStr, suggestedName),
  getPreview: (fullPath) => ipcRenderer.invoke('fs:preview', fullPath),

  // Real Windows Clipboard (CF_HDROP)
  setClipboardFiles: (mode, paths) => ipcRenderer.invoke('clip:setFiles', mode, paths),
  copyText: (text) => ipcRenderer.invoke('clip:copyText', text),
  pasteInto: (destDir) => ipcRenderer.invoke('clip:pasteInto', destDir),

  // Native Drag-and-Drop (Out into After Effects/Desktop, In from Windows/Chrome/Apps)
  startNativeDrag: (paths) => ipcRenderer.send('fs:startDrag', paths),
  getPathForDroppedFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },

  // Thumbnail & Streamed Media/PDF URLs (optional cache-buster v for rotated/edited images)
  thumbUrl: (fullPath, size = 96, v = '') =>
    `windeck-thumb://item?path=${encodeURIComponent(fullPath)}&size=${size}${v ? `&v=${encodeURIComponent(v)}` : ''}`,
  mediaUrl: (fullPath, v = '') =>
    `windeck-media://item?path=${encodeURIComponent(fullPath)}${v ? `&v=${encodeURIComponent(v)}` : ''}`,

  // Safe Default Windows Explorer Integration
  getDefaultExplorerStatus: () => ipcRenderer.invoke('defaultExplorer:status'),
  enableDefaultExplorer: () => ipcRenderer.invoke('defaultExplorer:enable'),
  disableDefaultExplorer: () => ipcRenderer.invoke('defaultExplorer:disable'),
  getAppPaths: () => ipcRenderer.invoke('app:getPaths'),
  getHotkeyStatus: () => ipcRenderer.invoke('hotkey:status'),
  setGlobalHotkey: (accelerator) => ipcRenderer.invoke('hotkey:set', accelerator),
  setStartupEnabled: (enabled) => ipcRenderer.invoke('startup:set', enabled),

  // Push Events from Main Process
  onExternalOpen: (cb) => ipcRenderer.on('external-open', (_e, payload) => cb(payload)),
  onDirChanged: (cb) => ipcRenderer.on('dir-changed', (_e, dirPath) => cb(dirPath)),
  onStateUpdated: (cb) => ipcRenderer.on('state-updated', (_e, nextState) => cb(nextState)),
  onDefaultStatusChanged: (cb) => ipcRenderer.on('default-status-changed', () => cb()),
  onNavCommand: (cb) => ipcRenderer.on('nav-command', (_e, dir) => cb(dir)),
  onNativeDragEnded: (cb) => ipcRenderer.on('native-drag-ended', () => cb()),
});
