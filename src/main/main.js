const { app, BrowserWindow, ipcMain, shell, Tray, Menu, nativeImage, protocol, clipboard, screen, globalShortcut, net: electronNet } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const { Readable } = require('stream');
const { spawn, execFile } = require('child_process');

// ==================== PATHS & CONSTANTS ====================
const APP_ROOT = path.resolve(__dirname, '..', '..');
const RESOURCES_ROOT = app.isPackaged ? process.resourcesPath : APP_ROOT;
const NATIVE_BIN_DIR = path.join(RESOURCES_ROOT, 'native', 'bin');
const SHELL_HELPER_EXE = path.join(NATIVE_BIN_DIR, 'WinDeckShellHelper.exe');
const SCRIPTS_DIR = path.join(RESOURCES_ROOT, 'scripts');
const ASSETS_DIR = path.join(RESOURCES_ROOT, 'assets');

const LOCAL_APP_DATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const DATA_DIR = path.join(LOCAL_APP_DATA, 'WinDeckExplorer');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const STATE_BACKUP_FILE = path.join(DATA_DIR, 'state.backup.json');
const THUMB_CACHE_DIR = path.join(DATA_DIR, 'thumbs');
const BYPASS_FILE = path.join(DATA_DIR, 'bypass-once.txt');
const PIPE_PATH = '\\\\.\\pipe\\WinDeckExplorerIPC';

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(THUMB_CACHE_DIR, { recursive: true });

// ==================== SINGLE INSTANCE LOCK ====================
const IS_SELF_TEST = process.argv.includes('--self-test');
const gotLock = IS_SELF_TEST ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

// Register custom schemes for thumbnails & byte-range streamed media/PDFs
protocol.registerSchemesAsPrivileged([
  { scheme: 'windeck-thumb', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'windeck-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

let mainWindow = null;
let tray = null;
let isQuitting = false;
let activeWatcher = null;
let watchedDirPath = null;
let watchDebounce = null;
let pipeServer = null;
let pendingOpenRequest = null;
let activeGlobalHotkey = '';
let globalHotkeyRegistered = false;

function registerGlobalOpenShortcut(accelerator) {
  try {
    if (activeGlobalHotkey) {
      globalShortcut.unregister(activeGlobalHotkey);
      activeGlobalHotkey = '';
      globalHotkeyRegistered = false;
    }
  } catch {}
  const acc = String(accelerator || '').trim();
  if (!acc || IS_SELF_TEST) return { ok: true, accelerator: '', active: false };
  try {
    const ok = globalShortcut.register(acc, () => {
      bringWindowToFront();
    });
    if (ok) {
      activeGlobalHotkey = acc;
      globalHotkeyRegistered = true;
    }
    return { ok, accelerator: acc, active: ok };
  } catch {
    return { ok: false, accelerator: acc, active: false };
  }
}

// ==================== SHELL HELPER PERSISTENT WORKER ====================
class ShellHelperWorker {
  constructor() {
    this.proc = null;
    this.reqId = 1;
    this.pending = new Map();
    this.buffer = '';
  }

  ensureStarted() {
    if (this.proc && !this.proc.killed) return;
    if (!fs.existsSync(SHELL_HELPER_EXE)) return;

    this.proc = spawn(SHELL_HELPER_EXE, ['--server'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          const cb = this.pending.get(msg.id);
          if (cb) {
            this.pending.delete(msg.id);
            cb.resolve(msg);
          }
        } catch {}
      }
    });

    this.proc.on('exit', () => {
      this.proc = null;
      for (const [, cb] of this.pending) {
        cb.reject(new Error('Shell helper exited'));
      }
      this.pending.clear();
    });
  }

  request(payload, timeoutMs = 8000) {
    this.ensureStarted();
    if (!this.proc) return Promise.resolve({ ok: false, error: 'Shell helper unavailable' });

    const id = this.reqId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: 'Timeout' });
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => { clearTimeout(timer); resolve(val); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });

      try {
        this.proc.stdin.write(JSON.stringify({ id, ...payload }) + '\n', 'utf8');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: err.message });
      }
    });
  }

  stop() {
    if (this.proc) {
      try { this.proc.kill(); } catch {}
      this.proc = null;
    }
  }
}

const shellWorker = new ShellHelperWorker();

// ==================== PERSISTENT STATE & TODAY EXPIRY ====================
function getEndOfTodayMs() {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function getSystemFolders() {
  const home = os.homedir();
  const candidates = [
    { id: 'desktop', name: 'Desktop', path: app.getPath('desktop') },
    { id: 'downloads', name: 'Downloads', path: app.getPath('downloads') },
    { id: 'documents', name: 'Documents', path: app.getPath('documents') },
    { id: 'pictures', name: 'Pictures', path: app.getPath('pictures') },
    { id: 'videos', name: 'Videos', path: app.getPath('videos') },
    { id: 'music', name: 'Music', path: app.getPath('music') },
    { id: 'home', name: path.basename(home) || 'User', path: home },
  ];
  return candidates.filter((c) => c.path && fs.existsSync(c.path));
}

function createDefaultState() {
  const desktop = app.getPath('desktop');
  const downloads = app.getPath('downloads');
  const documents = app.getPath('documents');
  const defaultRoot = fs.existsSync('D:\\') ? 'D:\\' : documents;

  return {
    version: 2,
    activeProjectId: 'proj-default',
    settings: {
      theme: 'dark',
      layout: 'split',          // 'split' | 'wide-pins' | 'bottom' | 'pins-only' | 'explorer-only'
      splitPercent: 56,
      previewOpen: false,       // Side panel shows Pins first; Preview is one click away
      sideBoth: false,          // true = Pins and Preview stacked together
      sidePanelWidth: 380,
      sideSplitPercent: 52,
      listColWidths: null,      // { name, date, type, size } px once the user resizes a column
      previewWidth: 320,
      sidebarDrawerOpen: true,  // Optional left panel (Ctrl+B); when hidden, the Places menu takes over
      pinView: 'icons',         // 'icons' | 'compact' | 'list'
      explorerView: 'details',  // 'xl-icons' | 'lg-icons' | 'md-icons' | 'tiles' | 'details' | 'columns'
      thumbFit: 'adaptive',     // 'adaptive' (Per-File Aspect Ratio!) | 'grid' (Uniform Square/Crop Grid)
      highlightRecent: true,    // Highlight <1h (emerald) and Today (amber) files with zero CPU overhead
      groupByDateFolders: {},   // Per-folder date grouping overrides (Downloads auto-ON by default!)
      showHidden: false,
      autoJumpRoot: false,
      minimizeToTray: true,
      contextMenuMode: 'modern', // 'modern' (WinDeck + Show more options) | 'windows' (Full Native Windows Menu)
      globalHotkey: 'Super+Shift+E', // Global shortcut to open WinDeck from anywhere (unoccupied on Windows 10/11!)
      sortBy: 'name',
      sortDir: 'asc',
    },
    explorerTabs: [
      { id: 'etab-1', path: defaultRoot },
      { id: 'etab-2', path: downloads },
    ],
    activeExplorerTabId: 'etab-1',
    expiredTodayHistory: [],
    projects: [
      {
        id: 'proj-default',
        name: 'General Workspace',
        color: 'blue',
        rootPath: defaultRoot,
        explorerTabs: [
          { id: 'etab-1', path: defaultRoot },
          { id: 'etab-2', path: downloads },
        ],
        activeExplorerTabId: 'etab-1',
        activePinTabId: 'all',
        pinTabs: [
          { id: 'tab-core', name: 'Core Folders' },
          { id: 'tab-work', name: 'Working Files' },
          { id: 'tab-assets', name: 'Assets & Drops' },
        ],
        pins: [
          {
            id: 'pin-init-1',
            path: desktop,
            alias: 'Desktop',
            type: 'folder',
            ext: '',
            scope: 'permanent',
            tabId: 'tab-core',
            createdAt: Date.now(),
          },
          {
            id: 'pin-init-2',
            path: downloads,
            alias: 'Downloads (Today)',
            type: 'folder',
            ext: '',
            scope: 'today',
            tabId: 'tab-assets',
            createdAt: Date.now(),
            expiresAt: getEndOfTodayMs(),
          },
          {
            id: 'pin-init-3',
            path: documents,
            alias: 'Documents',
            type: 'folder',
            ext: '',
            scope: 'permanent',
            tabId: 'tab-core',
            createdAt: Date.now(),
          },
        ],
      },
    ],
  };
}

let appState = null;

function migrateSettings(saved) {
  const defaults = createDefaultState().settings;
  const merged = { ...defaults, ...(saved || {}) };
  // First start after the one-side-panel redesign: begin with the new default panels
  if (saved && saved.sideBoth === undefined) {
    merged.previewOpen = defaults.previewOpen;
    merged.sidebarDrawerOpen = defaults.sidebarDrawerOpen;
  }
  // Migrate v1 explorerView values cleanly
  if (merged.explorerView === 'list') merged.explorerView = 'details';
  if (merged.explorerView === 'grid') merged.explorerView = 'lg-icons';
  return merged;
}

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.projects) && parsed.projects.length > 0) {
        try { fs.copyFileSync(STATE_FILE, STATE_BACKUP_FILE); } catch {}
        appState = { ...createDefaultState(), ...parsed };
        appState.settings = migrateSettings(parsed.settings);
        if (!Array.isArray(appState.expiredTodayHistory)) appState.expiredTodayHistory = [];
        purgeExpiredTodayPins();
        return appState;
      }
    }
  } catch {
    try {
      if (fs.existsSync(STATE_BACKUP_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(STATE_BACKUP_FILE, 'utf8'));
        if (parsed && Array.isArray(parsed.projects)) {
          appState = { ...createDefaultState(), ...parsed };
          appState.settings = migrateSettings(parsed.settings);
          return appState;
        }
      }
    } catch {}
  }
  appState = createDefaultState();
  saveState(appState);
  return appState;
}

function saveState(nextState) {
  appState = nextState;
  const tmpFile = STATE_FILE + '.tmp';
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(appState, null, 2), 'utf8');
    fs.renameSync(tmpFile, STATE_FILE);
  } catch {
    try { fs.writeFileSync(STATE_FILE, JSON.stringify(appState, null, 2), 'utf8'); } catch {}
  }
}

function purgeExpiredTodayPins() {
  if (!appState) return false;
  const now = Date.now();
  let changed = false;
  for (const proj of appState.projects) {
    const keep = [];
    for (const pin of proj.pins) {
      if (pin.scope === 'today' && pin.expiresAt && pin.expiresAt <= now) {
        changed = true;
        appState.expiredTodayHistory.unshift({
          ...pin,
          projectId: proj.id,
          projectName: proj.name,
          expiredAt: now,
        });
      } else {
        keep.push(pin);
      }
    }
    proj.pins = keep;
  }
  if (changed) {
    appState.expiredTodayHistory = appState.expiredTodayHistory.slice(0, 40);
    saveState(appState);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('state-updated', appState);
    }
  }
  return changed;
}

// ==================== CLI & NAMED PIPE ACTIVATION ====================
function normalizeWinPath(p) {
  if (!p) return '';
  let out = String(p).trim().replace(/^"+|"+$/g, '');
  if (/^[a-zA-Z]:$/.test(out)) out += '\\';
  return out;
}

function parseLaunchArgs(argv) {
  let openPath = '';
  let selectPath = '';
  let background = false;
  let newTab = false;

  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (!a) continue;
    if (a === '.' || path.resolve(a) === APP_ROOT) continue;
    if (a === '--background' || a === '--tray') background = true;
    else if (a === '--new-tab') newTab = true;
    else if (a === '--self-test') continue;
    else if ((a === '--select' || a === '/select') && argv[i + 1]) {
      selectPath = normalizeWinPath(argv[++i]);
    } else if (a.toLowerCase().startsWith('/select,')) {
      selectPath = normalizeWinPath(a.slice(8));
    } else if (a === '--open' && argv[i + 1]) {
      openPath = normalizeWinPath(argv[++i]);
    } else if (!a.startsWith('--') && !a.startsWith('-') && fs.existsSync(normalizeWinPath(a))) {
      openPath = normalizeWinPath(a);
    }
  }
  return { openPath, selectPath, background, newTab };
}

function bringWindowToFront() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(false);
    return;
  }
  if (!mainWindow.isVisible()) mainWindow.show();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.setAlwaysOnTop(true);
  mainWindow.focus();
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(false);
    }
  }, 120);
}

function handleExternalOpen(req) {
  const openPath = normalizeWinPath(req.path || req.openPath || '');
  const selectPath = normalizeWinPath(req.select || req.selectPath || '');
  const newTab = Boolean(req.newTab);

  bringWindowToFront();
  if (!openPath && !selectPath) return;

  const payload = { path: openPath, select: selectPath, newTab };
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('external-open', payload);
  } else {
    pendingOpenRequest = payload;
  }
}

function startNamedPipeServer() {
  try {
    pipeServer = net.createServer((socket) => {
      let data = '';
      socket.setEncoding('utf8');
      socket.on('data', (chunk) => {
        data += chunk;
        let nl;
        while ((nl = data.indexOf('\n')) !== -1) {
          const line = data.slice(0, nl).trim();
          data = data.slice(nl + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.action === 'activate' || msg.action === 'open') {
              handleExternalOpen(msg);
            }
          } catch {}
        }
      });
    });
    pipeServer.on('error', () => {});
    pipeServer.listen(PIPE_PATH);
  } catch {}
}

// ==================== WINDOW & TRAY ====================
function createWindow(startHidden = false) {
  const iconPath = path.join(ASSETS_DIR, 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: !startHidden,
    title: 'WinDeck Explorer',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: appState?.settings?.theme === 'light' ? '#f4f6fb' : '#111318',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      plugins: true, // Enables built-in Chromium PDF viewer inside the Side Preview Panel!
    },
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingOpenRequest) {
      mainWindow.webContents.send('external-open', pendingOpenRequest);
      pendingOpenRequest = null;
    }
  });

  mainWindow.on('app-command', (_e, cmd) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (cmd === 'browser-backward') mainWindow.webContents.send('nav-command', 'back');
    else if (cmd === 'browser-forward') mainWindow.webContents.send('nav-command', 'forward');
  });

  mainWindow.on('close', (e) => {
    if (!isQuitting && appState?.settings?.minimizeToTray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    stopWatchingDir();
  });
}

function createTray() {
  const trayIconPath = path.join(ASSETS_DIR, 'tray-icon.png');
  const icon = fs.existsSync(trayIconPath)
    ? nativeImage.createFromPath(trayIconPath)
    : nativeImage.createEmpty();

  tray = new Tray(icon);
  tray.setToolTip('WinDeck Explorer — Project Pin Workbench');

  const menu = Menu.buildFromTemplate([
    { label: 'Open WinDeck Explorer', click: () => bringWindowToFront() },
    { label: 'Open Classic Windows Explorer (Bypass)', click: () => openInClassicExplorer('This PC', false) },
    { type: 'separator' },
    {
      label: 'Restore Default Windows Explorer',
      click: async () => {
        await runPowerShellScript('restore-windows-explorer.ps1');
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('default-status-changed');
        }
      },
    },
    { type: 'separator' },
    { label: 'Quit WinDeck Explorer', click: () => { isQuitting = true; app.quit(); } },
  ]);

  tray.setContextMenu(menu);
  tray.on('click', () => bringWindowToFront());
  tray.on('double-click', () => bringWindowToFront());
}

// ==================== FILESYSTEM HELPERS ====================
function stopWatchingDir() {
  if (activeWatcher) {
    try { activeWatcher.close(); } catch {}
    activeWatcher = null;
    watchedDirPath = null;
  }
  if (watchDebounce) {
    clearTimeout(watchDebounce);
    watchDebounce = null;
  }
}

function watchDir(dirPath) {
  if (!dirPath || dirPath === 'This PC' || dirPath === watchedDirPath) return;
  stopWatchingDir();
  try {
    if (!fs.existsSync(dirPath)) return;
    watchedDirPath = dirPath;
    activeWatcher = fs.watch(dirPath, { persistent: false }, () => {
      if (watchDebounce) clearTimeout(watchDebounce);
      watchDebounce = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('dir-changed', dirPath);
        }
      }, 200);
    });
    activeWatcher.on('error', () => stopWatchingDir());
  } catch {}
}

async function listDirectory(dirPath, showHidden = false) {
  if (!dirPath || dirPath === 'This PC') {
    const res = await shellWorker.request({ cmd: 'drives' });
    const drives = (res.ok && Array.isArray(res.drives)) ? res.drives : [];
    return {
      path: 'This PC',
      isRoot: true,
      items: drives.map((d) => ({
        name: `${d.label || 'Local Disk'} (${d.name})`,
        path: d.path,
        type: 'drive',
        ext: '',
        size: d.totalBytes || 0,
        freeBytes: d.freeBytes || 0,
        totalBytes: d.totalBytes || 0,
        driveType: d.driveType || 'Fixed',
        mtimeMs: 0,
      })),
    };
  }

  const normalized = normalizeWinPath(dirPath);
  const entries = await fsp.readdir(normalized, { withFileTypes: true });
  const items = [];

  await Promise.all(entries.map(async (entry) => {
    const name = entry.name;
    if (!showHidden && (
      name.startsWith('.') ||
      name.startsWith('$') ||
      name.toLowerCase() === 'desktop.ini' ||
      name.toLowerCase() === 'thumbs.db' ||
      name === 'System Volume Information'
    )) {
      return;
    }
    const fullPath = path.join(normalized, name);
    try {
      const stat = await fsp.stat(fullPath);
      const isDir = stat.isDirectory();
      const ext = isDir ? '' : path.extname(name).replace(/^\./, '').toLowerCase();
      items.push({
        name,
        path: fullPath,
        type: isDir ? 'folder' : 'file',
        ext,
        size: isDir ? 0 : stat.size,
        mtimeMs: stat.mtimeMs,
        birthtimeMs: stat.birthtimeMs,
      });
    } catch {}
  }));

  return { path: normalized, isRoot: false, items };
}

async function searchRecursive(rootDir, query, showHidden = false, limit = 150) {
  if (!rootDir || rootDir === 'This PC' || !query || !query.trim()) return [];
  const q = query.trim().toLowerCase();
  const skipDirs = new Set(['node_modules', '.git', '$recycle.bin', 'system volume information', 'windows']);
  const results = [];
  const queue = [{ dir: normalizeWinPath(rootDir), depth: 0 }];

  while (queue.length > 0 && results.length < limit) {
    const { dir, depth } = queue.shift();
    if (depth > 5) continue;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (results.length >= limit) break;
      const name = entry.name;
      if (!showHidden && (name.startsWith('.') || name.startsWith('$'))) continue;
      const fullPath = path.join(dir, name);
      const isDir = entry.isDirectory();
      if (name.toLowerCase().includes(q)) {
        try {
          const stat = await fsp.stat(fullPath);
          const ext = isDir ? '' : path.extname(name).replace(/^\./, '').toLowerCase();
          results.push({
            name,
            path: fullPath,
            relDir: path.relative(rootDir, dir) || '.',
            type: isDir ? 'folder' : 'file',
            ext,
            size: isDir ? 0 : stat.size,
            mtimeMs: stat.mtimeMs,
          });
        } catch {}
      }
      if (isDir && !skipDirs.has(name.toLowerCase()) && depth < 5) {
        queue.push({ dir: fullPath, depth: depth + 1 });
      }
    }
  }
  return results;
}

function getUniqueDestPath(destDir, baseName, isCopy) {
  let candidate = path.join(destDir, baseName);
  if (!fs.existsSync(candidate)) return candidate;

  const parsed = path.parse(baseName);
  const stem = parsed.name;
  const ext = parsed.ext;
  let counter = 1;
  while (fs.existsSync(candidate)) {
    const suffix = isCopy
      ? (counter === 1 ? ' - Copy' : ` - Copy (${counter})`)
      : ` (${counter})`;
    candidate = path.join(destDir, `${stem}${suffix}${ext}`);
    counter++;
  }
  return candidate;
}

async function copyRecursive(src, dest) {
  const stat = await fsp.stat(src);
  if (stat.isDirectory()) {
    await fsp.mkdir(dest, { recursive: true });
    const entries = await fsp.readdir(src);
    for (const entry of entries) {
      await copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    await fsp.copyFile(src, dest);
  }
}

async function moveSafe(src, dest) {
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      await copyRecursive(src, dest);
      await fsp.rm(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

// Big video folders can take many minutes to zip; do not report a failure while the work is still running
const ARCHIVE_TIMEOUT_MS = 60 * 60 * 1000;

function findRustyFilesExe() {
  const roots = [LOCAL_APP_DATA, path.join(LOCAL_APP_DATA, 'Programs'), process.env.ProgramFiles || 'C:\\Program Files'];
  for (const root of roots) {
    for (const sub of ['current', '']) {
      const exe = path.join(root, 'rustyfiles', sub, 'rustyfiles.exe');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}

function openInRustyFiles(targetPath) {
  const exe = findRustyFilesExe();
  if (!exe) return Promise.resolve({ ok: false, notInstalled: true });
  const args = targetPath && targetPath !== 'This PC' ? [targetPath] : [];
  return new Promise((resolve) => {
    const child = spawn(exe, args, { detached: true, stdio: 'ignore' });
    child.once('error', (err) => resolve({ ok: false, error: err.message }));
    child.once('spawn', () => { child.unref(); resolve({ ok: true }); });
  });
}

function openInClassicExplorer(targetPath, selectItem = false) {
  try { fs.writeFileSync(BYPASS_FILE, String(Date.now() + 5000), 'utf8'); } catch {}
  if (selectItem && targetPath && targetPath !== 'This PC') {
    spawn('explorer.exe', [`/select,"${targetPath}"`], {
      detached: true, stdio: 'ignore', windowsVerbatimArguments: true,
    }).unref();
  } else if (targetPath && targetPath !== 'This PC') {
    spawn('explorer.exe', [`"${targetPath}"`], {
      detached: true, stdio: 'ignore', windowsVerbatimArguments: true,
    }).unref();
  } else {
    spawn('explorer.exe', [], { detached: true, stdio: 'ignore' }).unref();
  }
}

function runPowerShellScript(scriptName) {
  return new Promise((resolve) => {
    const scriptPath = path.join(SCRIPTS_DIR, scriptName);
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { windowsHide: true, timeout: 15000 },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: (stdout || '').trim(),
          stderr: (stderr || '').trim(),
        });
      }
    );
  });
}

// ==================== CUSTOM PROTOCOLS (THUMBNAILS & RANGE-STREAMED MEDIA/PDF) ====================
function setupProtocols() {
  protocol.handle('windeck-thumb', async (request) => {
    try {
      const url = new URL(request.url);
      const targetPath = url.searchParams.get('path');
      const size = Math.min(384, Math.max(32, parseInt(url.searchParams.get('size') || '96', 10)));
      if (!targetPath || !fs.existsSync(targetPath)) return new Response('', { status: 404 });

      const stat = await fsp.stat(targetPath);
      const hash = crypto.createHash('md5').update(`${targetPath}|${stat.mtimeMs}|${size}`).digest('hex');
      const cachedPng = path.join(THUMB_CACHE_DIR, `${hash}.png`);

      if (!fs.existsSync(cachedPng)) {
        await shellWorker.request({ cmd: 'thumb', path: targetPath, out: cachedPng, size }, 5000);
      }
      if (fs.existsSync(cachedPng)) {
        const bytes = await fsp.readFile(cachedPng);
        return new Response(bytes, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=3600' } });
      }
      return new Response('', { status: 404 });
    } catch {
      return new Response('', { status: 404 });
    }
  });

  // Full HTTP 206 byte-range streaming for instant 4K video scrubbing, audio playback, images & interactive PDFs!
  protocol.handle('windeck-media', async (request) => {
    try {
      const url = new URL(request.url);
      const targetPath = url.searchParams.get('path');
      if (!targetPath || !fs.existsSync(targetPath)) return new Response('', { status: 404 });

      const stat = await fsp.stat(targetPath);
      if (stat.isDirectory()) return new Response('', { status: 400 });
      const total = stat.size;
      const ext = path.extname(targetPath).toLowerCase();
      const mimeMap = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.bmp': 'image/bmp',
        '.ico': 'image/x-icon',
        '.avif': 'image/avif',
        '.mp4': 'video/mp4',
        '.m4v': 'video/mp4',
        '.mov': 'video/mp4',
        '.webm': 'video/webm',
        '.ogg': 'audio/ogg',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.flac': 'audio/flac',
        '.m4a': 'audio/mp4',
        '.aac': 'audio/aac',
        '.pdf': 'application/pdf',
      };
      const contentType = mimeMap[ext] || 'application/octet-stream';
      const rangeHeader = request.headers.get('range');

      if (rangeHeader && total > 0) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (m) {
          const start = m[1] ? parseInt(m[1], 10) : 0;
          const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : Math.min(total - 1, start + 2 * 1024 * 1024 - 1);
          if (start >= total || start > end) {
            return new Response('', { status: 416, headers: { 'content-range': `bytes */${total}` } });
          }
          const chunkSize = end - start + 1;
          const nodeStream = fs.createReadStream(targetPath, { start, end });
          const webStream = Readable.toWeb(nodeStream);
          return new Response(webStream, {
            status: 206,
            headers: {
              'content-type': contentType,
              'content-length': String(chunkSize),
              'content-range': `bytes ${start}-${end}/${total}`,
              'accept-ranges': 'bytes',
            },
          });
        }
      }

      const nodeStream = fs.createReadStream(targetPath);
      const webStream = Readable.toWeb(nodeStream);
      return new Response(webStream, {
        status: 200,
        headers: {
          'content-type': contentType,
          'content-length': String(total),
          'accept-ranges': 'bytes',
          'content-disposition': 'inline',
        },
      });
    } catch {
      return new Response('', { status: 404 });
    }
  });
}

// ==================== IPC HANDLERS ====================
function registerIpcHandlers() {
  ipcMain.handle('state:get', () => appState);
  ipcMain.handle('state:save', (_e, nextState) => {
    if (!IS_SELF_TEST) saveState(nextState);
    return { ok: true };
  });

  ipcMain.handle('win:toggleFullscreen', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      return { ok: true, fullscreen: mainWindow.isFullScreen() };
    }
    return { ok: false };
  });

  ipcMain.handle('fs:systemFolders', () => getSystemFolders());
  ipcMain.handle('fs:drives', async () => {
    const res = await shellWorker.request({ cmd: 'drives' });
    return res.ok ? res.drives : [];
  });

  ipcMain.handle('fs:listDir', async (_e, dirPath, showHidden) => {
    try {
      const result = await listDirectory(dirPath, showHidden);
      if (!result.isRoot) watchDir(result.path);
      else stopWatchingDir();
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Fast silent listing for Miller Column ancestor/sibling panes without resetting fs.watch
  ipcMain.handle('fs:listDirQuiet', async (_e, dirPath, showHidden) => {
    try {
      const result = await listDirectory(dirPath, showHidden);
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:searchRecursive', async (_e, dirPath, query, showHidden) => {
    try {
      const items = await searchRecursive(dirPath, query, showHidden);
      return { ok: true, items };
    } catch (err) {
      return { ok: false, error: err.message, items: [] };
    }
  });

  ipcMain.handle('fs:checkPaths', async (_e, paths) => {
    const map = {};
    for (const p of paths || []) {
      map[p] = p === 'This PC' || fs.existsSync(p);
    }
    return map;
  });

  const NEIGHBOR_SYNC_MEDIA_EXTS = new Set([
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff',
    '.heic', '.heif', '.avif', '.ico', '.jfif', '.raw', '.cr2', '.nef', '.arw', '.dng',
    '.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.wmv',
    '.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg',
  ]);

  ipcMain.handle('fs:openItem', async (_e, fullPath) => {
    try {
      const ext = path.extname(String(fullPath || '')).toLowerCase();
      if (NEIGHBOR_SYNC_MEDIA_EXTS.has(ext) && fs.existsSync(fullPath)) {
        let hwndStr = '0';
        try {
          if (mainWindow && !mainWindow.isDestroyed()) {
            const buf = mainWindow.getNativeWindowHandle();
            if (buf && buf.length >= 8) hwndStr = buf.readBigInt64LE(0).toString();
            else if (buf && buf.length >= 4) hwndStr = String(buf.readInt32LE(0));
          }
        } catch {}
        const winrtRes = await shellWorker.request({ cmd: 'open-with-neighbors', path: fullPath, hwnd: hwndStr }, 8000);
        if (winrtRes && winrtRes.ok) {
          return { ok: true, method: 'winrt-neighbors' };
        }
      }
      const errMsg = await shell.openPath(fullPath);
      return { ok: !errMsg, error: errMsg || '' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:openWith', (_e, fullPath) => {
    try {
      spawn(SHELL_HELPER_EXE, ['openwith', fullPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:getOpenWithApps', async (_e, fullPath) => {
    try {
      if (!fullPath || !fs.existsSync(fullPath)) return { ok: false, apps: [] };
      const res = await shellWorker.request({ cmd: 'openwith-apps', path: fullPath }, 4000);
      return { ok: Boolean(res.ok), apps: Array.isArray(res.apps) ? res.apps : [] };
    } catch (err) {
      return { ok: false, apps: [], error: err.message };
    }
  });

  ipcMain.handle('fs:invokeOpenWithApp', async (_e, fullPath, appName, uiName) => {
    try {
      const res = await shellWorker.request({ cmd: 'openwith-invoke', path: fullPath, appName: appName || '', uiName: uiName || '' }, 6000);
      return { ok: Boolean(res.ok), error: res.error || '' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:nativeContextMenu', (_e, targetPaths, opts = {}) => {
    return new Promise((resolve) => {
      try {
        const list = (Array.isArray(targetPaths) ? targetPaths : [targetPaths]).filter((p) => p && fs.existsSync(p));
        if (list.length === 0) {
          resolve({ ok: false, error: 'No valid path for native menu.' });
          return;
        }
        const isBg = Boolean(opts.bg);
        const isExt = Boolean(opts.extended);
        const mode = isBg ? (isExt ? 'bg-ext' : 'bg') : (isExt ? 'items-ext' : 'items');
        let px = -1;
        let py = -1;
        if (typeof opts.screenX === 'number' && typeof opts.screenY === 'number' && opts.screenX >= 0 && opts.screenY >= 0) {
          const phys = screen.dipToScreenPoint({ x: Math.round(opts.screenX), y: Math.round(opts.screenY) });
          px = Math.round(phys.x);
          py = Math.round(phys.y);
        }

        const child = spawn(SHELL_HELPER_EXE, ['contextmenu', String(px), String(py), mode, ...list], {
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true,
        });

        let resolved = false;
        let buf = '';
        const finish = (payload) => {
          if (resolved) return;
          resolved = true;
          try { child.unref(); } catch {}
          resolve(payload);
        };

        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
          buf += chunk;
          const nl = buf.indexOf('\n');
          if (nl !== -1) {
            const line = buf.slice(0, nl).trim();
            try { finish(JSON.parse(line)); }
            catch { finish({ ok: true, invoked: false }); }
          }
        });
        child.on('error', (err) => finish({ ok: false, error: err.message }));
        child.on('exit', () => {
          if (!resolved) {
            try { finish(JSON.parse(buf.trim())); }
            catch { finish({ ok: true, invoked: false }); }
          }
        });
      } catch (err) {
        resolve({ ok: false, error: err.message });
      }
    });
  });

  ipcMain.handle('fs:rotateImage', async (_e, fullPath, direction = 'right') => {
    try {
      const res = await shellWorker.request({ cmd: 'rotate-image', path: fullPath, direction }, 15000);
      return { ok: Boolean(res.ok), error: res.error || '' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:setWallpaper', async (_e, fullPath) => {
    try {
      const res = await shellWorker.request({ cmd: 'set-wallpaper', path: fullPath }, 6000);
      return { ok: Boolean(res.ok), error: res.error || '' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:createShortcut', async (_e, targetPath) => {
    try {
      if (!targetPath || !fs.existsSync(targetPath)) return { ok: false, error: 'Target not found.' };
      const dir = path.dirname(targetPath);
      const stem = path.parse(targetPath).name || path.basename(targetPath);
      const shortcutPath = getUniqueDestPath(dir, `${stem} - Shortcut.lnk`, false);
      const res = await shellWorker.request({ cmd: 'create-shortcut', targetPath, shortcutPath }, 6000);
      return { ok: Boolean(res.ok), path: shortcutPath, name: path.basename(shortcutPath), error: res.error || '' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:shellVerb', async (_e, fullPath, verb) => {
    try {
      const res = await shellWorker.request({ cmd: 'shell-verb', path: fullPath, verb: verb || 'open' }, 6000);
      return { ok: Boolean(res.ok), error: res.error || '' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:editWithTool', (_e, fullPath, tool) => {
    try {
      if (!fullPath || !fs.existsSync(fullPath)) return { ok: false, error: 'File not found.' };
      const exe = tool === 'paint' ? 'mspaint.exe' : 'notepad.exe';
      spawn(exe, [fullPath], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:getExtendedDetails', async (_e, fullPath) => {
    try {
      if (!fullPath || fullPath === 'This PC' || !fs.existsSync(fullPath)) return { ok: false, details: {} };
      const res = await shellWorker.request({ cmd: 'file-details', path: fullPath }, 4000);
      return { ok: Boolean(res.ok), details: res.details || {} };
    } catch (err) {
      return { ok: false, details: {}, error: err.message };
    }
  });

  ipcMain.handle('fs:zip', async (_e, srcPaths, destDir) => {
    try {
      const valid = (srcPaths || []).filter((p) => p && fs.existsSync(p));
      if (valid.length === 0) return { ok: false, error: 'No files selected to zip.' };
      const targetDir = destDir && fs.existsSync(destDir) ? destDir : path.dirname(valid[0]);
      const baseTitle = valid.length === 1
        ? path.parse(valid[0]).name
        : (path.basename(targetDir) || 'Archive');
      const destZip = getUniqueDestPath(targetDir, `${baseTitle}.zip`, false);
      const res = await shellWorker.request({ cmd: 'zip', paths: valid, destZip }, ARCHIVE_TIMEOUT_MS);
      if (!res.ok) return { ok: false, error: res.error || 'Zip failed' };
      return { ok: true, zipPath: destZip, name: path.basename(destZip) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:unzip', async (_e, archivePath, mode = 'folder') => {
    try {
      if (!archivePath || !fs.existsSync(archivePath)) return { ok: false, error: 'Archive not found.' };
      const parentDir = path.dirname(archivePath);
      const stem = path.parse(archivePath).name;
      const destDir = mode === 'here'
        ? parentDir
        : getUniqueDestPath(parentDir, stem, false);
      const ext = path.extname(archivePath).toLowerCase();

      if (ext === '.zip') {
        const res = await shellWorker.request({ cmd: 'unzip', archivePath, destDir }, ARCHIVE_TIMEOUT_MS);
        if (!res.ok) return { ok: false, error: res.error || 'Unzip failed' };
        return { ok: true, destDir };
      }

      // Windows 11 built-in bsdtar (supports .7z, .rar, .tar, .gz, .tgz!)
      fs.mkdirSync(destDir, { recursive: true });
      await new Promise((resolve, reject) => {
        execFile('tar.exe', ['-xf', archivePath, '-C', destDir], { windowsHide: true, timeout: ARCHIVE_TIMEOUT_MS }, (err, _o, stderr) => {
          if (err) reject(new Error(stderr || err.message));
          else resolve();
        });
      });
      return { ok: true, destDir };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:showProperties', (_e, fullPath) => {
    try {
      spawn(SHELL_HELPER_EXE, ['properties', fullPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:openClassicExplorer', (_e, targetPath, selectItem) => {
    openInClassicExplorer(targetPath, selectItem);
    return { ok: true };
  });

  ipcMain.handle('fs:openRusty', (_e, targetPath) => openInRustyFiles(targetPath));

  ipcMain.handle('fs:openTerminal', (_e, dirPath) => {
    try {
      const cwd = dirPath && dirPath !== 'This PC' && fs.existsSync(dirPath) ? dirPath : os.homedir();
      spawn('powershell.exe', ['-NoExit', '-Command', `Set-Location -LiteralPath '${cwd.replace(/'/g, "''")}'`], {
        cwd, detached: true, stdio: 'ignore',
      }).unref();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:createFolder', async (_e, parentDir, name) => {
    try {
      const clean = (name || 'New Folder').trim();
      if (!clean || /[<>:"/\\|?*]/.test(clean)) return { ok: false, error: 'Folder name contains invalid characters.' };
      const target = getUniqueDestPath(parentDir, clean, false);
      await fsp.mkdir(target, { recursive: false });
      return { ok: true, path: target, name: path.basename(target) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:createFile', async (_e, parentDir, name) => {
    try {
      const clean = (name || 'New Text Document.txt').trim();
      if (!clean || /[<>:"/\\|?*]/.test(clean)) return { ok: false, error: 'File name contains invalid characters.' };
      const target = getUniqueDestPath(parentDir, clean, false);
      await fsp.writeFile(target, '', 'utf8');
      return { ok: true, path: target, name: path.basename(target) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:rename', async (_e, oldPath, newName) => {
    try {
      const clean = (newName || '').trim();
      if (!clean || /[<>:"/\\|?*]/.test(clean)) return { ok: false, error: 'Name contains invalid Windows characters.' };
      const newPath = path.join(path.dirname(oldPath), clean);
      if (oldPath.toLowerCase() === newPath.toLowerCase()) {
        if (oldPath !== newPath) await fsp.rename(oldPath, newPath);
        return { ok: true, newPath, oldPath };
      }
      if (fs.existsSync(newPath)) return { ok: false, error: 'An item with that name already exists here.' };
      await fsp.rename(oldPath, newPath);
      return { ok: true, newPath, oldPath };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // ALWAYS delete safely to Windows Recycle Bin!
  ipcMain.handle('fs:trash', async (_e, paths) => {
    const failed = [];
    let trashed = 0;
    for (const p of paths || []) {
      try {
        await shell.trashItem(p);
        trashed++;
      } catch (err) {
        failed.push({ path: p, error: err.message });
      }
    }
    return { ok: failed.length === 0, trashed, failed };
  });

  // Real Windows Clipboard (CF_HDROP) Cut/Copy/Paste
  ipcMain.handle('clip:setFiles', async (_e, mode, paths) => {
    return await shellWorker.request({ cmd: 'clip-set', mode, paths });
  });

  ipcMain.handle('clip:copyText', (_e, text) => {
    clipboard.writeText(String(text || ''));
    return { ok: true };
  });

  ipcMain.handle('clip:pasteInto', async (_e, destDir) => {
    try {
      if (!destDir || destDir === 'This PC' || !fs.existsSync(destDir)) {
        return { ok: false, error: 'Select a real folder first.' };
      }
      const clip = await shellWorker.request({ cmd: 'clip-get' });
      if (!clip.ok || !Array.isArray(clip.paths) || clip.paths.length === 0) {
        return { ok: false, error: 'Clipboard has no files to paste.' };
      }
      const isCut = clip.mode === 'cut';
      const ops = [];
      for (const src of clip.paths) {
        if (!fs.existsSync(src)) continue;
        if (destDir.toLowerCase().startsWith((src + '\\').toLowerCase()) || destDir.toLowerCase() === src.toLowerCase()) continue;
        const dest = getUniqueDestPath(destDir, path.basename(src), !isCut);
        if (isCut) await moveSafe(src, dest);
        else await copyRecursive(src, dest);
        ops.push({ src, dest });
      }
      if (isCut && ops.length > 0) clipboard.clear();
      return { ok: true, count: ops.length, mode: clip.mode, ops };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:transfer', async (_e, srcPaths, destDir, mode = 'move') => {
    try {
      const normDest = normalizeWinPath(destDir);
      if (!normDest || normDest === 'This PC' || !fs.existsSync(normDest)) {
        return { ok: false, count: 0, ops: [], error: 'Destination folder not found.' };
      }
      const normDestCmp = normDest.replace(/[\\\/]+$/, '').toLowerCase();
      const ops = [];
      for (const rawSrc of srcPaths || []) {
        const src = normalizeWinPath(rawSrc);
        if (!src || !fs.existsSync(src)) continue;
        const srcParentCmp = path.dirname(src).replace(/[\\\/]+$/, '').toLowerCase();
        const srcCmp = src.replace(/[\\\/]+$/, '').toLowerCase();
        if (srcParentCmp === normDestCmp && mode === 'move') continue;
        if (normDestCmp === srcCmp || normDestCmp.startsWith(srcCmp + '\\')) continue;
        const dest = getUniqueDestPath(normDest, path.basename(src), mode === 'copy');
        if (mode === 'copy') await copyRecursive(src, dest);
        else await moveSafe(src, dest);
        ops.push({ src, dest });
      }
      return { ok: true, count: ops.length, ops };
    } catch (err) {
      return { ok: false, count: 0, ops: [], error: err.message };
    }
  });

  ipcMain.handle('fs:saveDroppedBuffer', async (_e, destDir, fileName, buffer) => {
    try {
      const normDest = normalizeWinPath(destDir);
      if (!normDest || normDest === 'This PC' || !fs.existsSync(normDest)) {
        return { ok: false, error: 'Destination folder not found.' };
      }
      const safeName = (String(fileName || 'Dropped File').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim()) || 'Dropped File';
      const target = getUniqueDestPath(normDest, safeName, false);
      const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
      await fsp.writeFile(target, bytes);
      return { ok: true, path: target, name: path.basename(target) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('fs:saveDroppedUrl', async (_e, destDir, rawUrl, suggestedName = '') => {
    try {
      const normDest = normalizeWinPath(destDir);
      if (!normDest || normDest === 'This PC' || !fs.existsSync(normDest)) {
        return { ok: false, error: 'Destination folder not found.' };
      }
      const u = String(rawUrl || '').trim();
      if (!u) return { ok: false, error: 'Empty URL.' };

      // 1. Inline data: URI (e.g. dragged canvas/base64 image from browser)
      const dataMatch = /^data:([^;,]+);base64,(.+)$/i.exec(u);
      if (dataMatch) {
        const mime = dataMatch[1].toLowerCase();
        const extMap = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'application/pdf': '.pdf' };
        const ext = extMap[mime] || '.bin';
        const base = (suggestedName || 'Dropped Image').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\.[^.]+$/, '');
        const target = getUniqueDestPath(normDest, `${base}${ext}`, false);
        await fsp.writeFile(target, Buffer.from(dataMatch[2], 'base64'));
        return { ok: true, path: target, name: path.basename(target), kind: 'file' };
      }

      // 2. HTTP/HTTPS URL dragged from Chrome/Edge -> download image/media/doc directly, otherwise save Windows .url shortcut!
      if (/^https?:\/\//i.test(u)) {
        const parsed = new URL(u);
        let urlFileName = decodeURIComponent(path.basename(parsed.pathname || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        try {
          const resp = await electronNet.fetch(u, { signal: controller.signal });
          clearTimeout(timer);
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          const isDirectAsset = ct.startsWith('image/') || ct.startsWith('video/') || ct.startsWith('audio/') || ct.includes('pdf') || ct.includes('zip');
          if (resp.ok && isDirectAsset) {
            const arrBuf = await resp.arrayBuffer();
            const extByMime = {
              'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/webp': '.webp',
              'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/avif': '.avif', 'image/bmp': '.bmp',
              'application/pdf': '.pdf', 'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3',
            };
            let finalName = urlFileName || (suggestedName || 'Downloaded').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
            if (!path.extname(finalName)) {
              const mimeKey = Object.keys(extByMime).find((k) => ct.startsWith(k));
              finalName += mimeKey ? extByMime[mimeKey] : '.png';
            }
            const target = getUniqueDestPath(normDest, finalName, false);
            await fsp.writeFile(target, Buffer.from(arrBuf));
            return { ok: true, path: target, name: path.basename(target), kind: 'file' };
          }
        } catch {
          clearTimeout(timer);
        }

        // Fallback: Save a standard Windows Internet Shortcut (.url)
        const title = (suggestedName || parsed.hostname || 'Web Link').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80);
        const target = getUniqueDestPath(normDest, `${title}.url`, false);
        await fsp.writeFile(target, `[InternetShortcut]\r\nURL=${u}\r\n`, 'utf8');
        return { ok: true, path: target, name: path.basename(target), kind: 'url' };
      }

      return { ok: false, error: 'Unsupported URL scheme.' };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.on('fs:startDrag', (event, paths) => {
    const valid = (Array.isArray(paths) ? paths : [paths]).filter((p) => p && fs.existsSync(p));
    if (valid.length === 0) return;
    const iconPath = path.join(ASSETS_DIR, 'tray-icon.png');
    const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    try {
      event.sender.startDrag({ file: valid[0], files: valid, icon });
    } catch {}
    // Notify renderer once native OLE drag completes so internalDrag state is never left stale!
    setTimeout(() => {
      try {
        if (!event.sender.isDestroyed()) event.sender.send('native-drag-ended');
      } catch {}
    }, 300);
  });

  // Rich Side Preview & QuickLook metadata inspector
  ipcMain.handle('fs:preview', async (_e, fullPath) => {
    try {
      if (!fullPath || fullPath === 'This PC' || !fs.existsSync(fullPath)) return { ok: false };
      const stat = await fsp.stat(fullPath);
      const base = {
        ok: true,
        path: fullPath,
        name: path.basename(fullPath) || fullPath,
        size: stat.isDirectory() ? 0 : stat.size,
        mtimeMs: stat.mtimeMs,
        birthtimeMs: stat.birthtimeMs,
        ext: stat.isDirectory() ? '' : path.extname(fullPath).replace(/^\./, '').toLowerCase(),
      };

      if (stat.isDirectory()) {
        let folders = 0;
        let files = 0;
        let previewNames = [];
        try {
          const entries = await fsp.readdir(fullPath, { withFileTypes: true });
          for (const ent of entries) {
            if (ent.name.startsWith('$') || ent.name.toLowerCase() === 'desktop.ini') continue;
            if (ent.isDirectory()) folders++;
            else files++;
            if (previewNames.length < 8) previewNames.push({ name: ent.name, isDir: ent.isDirectory() });
          }
        } catch {}
        return { ...base, kind: 'folder', folderStats: { folders, files, previewNames } };
      }

      const ext = '.' + base.ext;
      if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.ico', '.avif'].includes(ext)) {
        return { ...base, kind: 'image' };
      }
      if (['.pdf'].includes(ext)) {
        return { ...base, kind: 'pdf' };
      }
      if (['.mp4', '.webm', '.mov', '.m4v'].includes(ext)) {
        return { ...base, kind: 'video' };
      }
      if (['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac'].includes(ext)) {
        return { ...base, kind: 'audio' };
      }
      const textExts = [
        '.txt', '.md', '.json', '.js', '.jsx', '.ts', '.tsx', '.css', '.scss', '.html', '.htm',
        '.xml', '.svg', '.csv', '.tsv', '.log', '.ps1', '.bat', '.cmd', '.sh', '.py', '.cs',
        '.cpp', '.c', '.h', '.java', '.go', '.rs', '.sql', '.yml', '.yaml', '.toml', '.ini',
        '.env', '.srt', '.vtt', '.gitignore',
      ];
      if (textExts.includes(ext) && stat.size <= 300000) {
        const raw = await fsp.readFile(fullPath, 'utf8');
        const lines = raw.split(/\r?\n/);
        return { ...base, kind: 'text', text: raw.slice(0, 14000), lineCount: lines.length, truncated: raw.length > 14000 };
      }
      return { ...base, kind: 'other' };
    } catch {
      return { ok: false };
    }
  });

  // Safe Default Windows Explorer Integration
  ipcMain.handle('defaultExplorer:status', async () => {
    const res = await runPowerShellScript('status-default-explorer.ps1');
    try { return { ok: true, ...JSON.parse(res.stdout) }; }
    catch { return { ok: false, registryEnabled: false, watcherRunning: false, startupEnabled: false, desktopRestoreExists: false }; }
  });

  ipcMain.handle('defaultExplorer:enable', async () => {
    const res = await runPowerShellScript('enable-default-explorer.ps1');
    const st = await runPowerShellScript('status-default-explorer.ps1');
    try { return { ok: res.ok, ...JSON.parse(st.stdout), error: res.stderr }; }
    catch { return { ok: res.ok, error: res.stderr }; }
  });

  ipcMain.handle('defaultExplorer:disable', async () => {
    const res = await runPowerShellScript('restore-windows-explorer.ps1');
    const st = await runPowerShellScript('status-default-explorer.ps1');
    try { return { ok: res.ok, ...JSON.parse(st.stdout), error: res.stderr }; }
    catch { return { ok: res.ok, error: res.stderr }; }
  });

  ipcMain.handle('app:getPaths', () => ({
    appRoot: APP_ROOT,
    dataDir: DATA_DIR,
    desktopRestore: path.join(app.getPath('desktop'), 'Restore_Windows_Explorer.bat'),
  }));

  ipcMain.handle('hotkey:status', async () => {
    const acc = appState?.settings?.globalHotkey || '';
    const openAtLogin = await new Promise((resolve) => {
      execFile('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'WinDeckExplorer'], { windowsHide: true }, (err) => {
        resolve(!err);
      });
    });
    return { ok: true, accelerator: acc, active: globalHotkeyRegistered, openAtLogin };
  });

  ipcMain.handle('hotkey:set', (_e, accelerator) => {
    const acc = String(accelerator || '').trim();
    const res = registerGlobalOpenShortcut(acc);
    if (res.ok || !acc) {
      appState.settings.globalHotkey = acc;
      if (!IS_SELF_TEST) saveState(appState);
    }
    return res;
  });

  ipcMain.handle('startup:set', (_e, enabled) => {
    return new Promise((resolve) => {
      const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
      if (enabled) {
        const launcherExe = path.join(NATIVE_BIN_DIR, 'WinDeckLauncher.exe');
        const cmdVal = app.isPackaged
          ? `"${process.execPath}" --background`
          : (fs.existsSync(launcherExe) ? `"${launcherExe}" --background` : `"${process.execPath}" "${APP_ROOT}" --background`);
        execFile('reg.exe', ['add', key, '/v', 'WinDeckExplorer', '/t', 'REG_SZ', '/d', cmdVal, '/f'], { windowsHide: true }, (err) => {
          resolve({ ok: !err, openAtLogin: !err, error: err ? err.message : '' });
        });
      } else {
        execFile('reg.exe', ['delete', key, '/v', 'WinDeckExplorer', '/f'], { windowsHide: true }, () => {
          resolve({ ok: true, openAtLogin: false });
        });
      }
    });
  });
}

async function ensureWatcherIfDefaultEnabled() {
  try {
    const res = await runPowerShellScript('status-default-explorer.ps1');
    const st = JSON.parse(res.stdout || '{}');
    const watcherExe = path.join(NATIVE_BIN_DIR, 'WinDeckWatcher.exe');
    if (st.registryEnabled && !st.watcherRunning && fs.existsSync(watcherExe)) {
      spawn(watcherExe, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
  } catch {}
}

// ==================== COMPREHENSIVE LIVE E2E SELF-TEST ====================
async function runSelfTest() {
  const errors = [];
  mainWindow.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) errors.push(`Console[${level}]: ${message}`);
  });
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    errors.push(`Renderer crashed: ${details.reason}`);
  });

  await new Promise((r) => setTimeout(r, 1200));

  const sandboxRoot = path.join(APP_ROOT, 'TestSandbox');
  const aeRoot = path.join(sandboxRoot, 'Project_A_AfterEffects');
  const aeComp = path.join(aeRoot, '02_Project_Files');

  const testResult = await mainWindow.webContents.executeJavaScript(`(async () => {
    const out = { steps: [] };
    if (!window.windeck) throw new Error('window.windeck missing');

    // 1. Navigate to TestSandbox & verify REAL DOM double-click opens subfolder!
    await navigateTo(${JSON.stringify(sandboxRoot)});
    const folderEl = document.querySelector('[data-exp-path="' + CSS.escape(${JSON.stringify(aeRoot)}) + '"]');
    if (!folderEl) throw new Error('Project_A_AfterEffects folder row not found');

    // Simulate EXACT browser click -> click -> dblclick sequence on the SAME DOM node!
    folderEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    // Confirm DOM node was NOT destroyed by first click!
    if (!document.body.contains(folderEl)) {
      throw new Error('BUG REGRESSION: First click destroyed folder DOM element!');
    }
    folderEl.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    folderEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }));
    await new Promise(r => setTimeout(r, 350));

    if (getActiveTab().path.toLowerCase() !== ${JSON.stringify(aeRoot)}.toLowerCase()) {
      throw new Error('Double-click did NOT open folder! Active path is: ' + getActiveTab().path);
    }
    out.steps.push('REAL DOM double-click opened folder cleanly (no DOM rebuild bug!)');

    // 2. Verify Single-Click Side Preview Panel works on files (text + image + PDF)
    await navigateTo(${JSON.stringify(aeComp)});
    state.settings.previewOpen = true;
    applyLayout();
    const txtFile = ${JSON.stringify(path.join(aeComp, 'Intro_Animation_v3.txt'))};
    const fileRow = document.querySelector('[data-exp-path="' + CSS.escape(txtFile) + '"]');
    if (!fileRow) throw new Error('Sample text file row missing');
    fileRow.click();
    await new Promise(r => setTimeout(r, 250));
    const previewHtml = document.getElementById('preview-pane-body').innerHTML;
    if (!previewHtml.includes('WinDeck Test Project File')) {
      throw new Error('Side Preview Panel did not render single-clicked file preview!');
    }
    out.steps.push('Single-click Side Preview Panel rendered file content cleanly');

    // Test Spacebar QuickLook modal opens & closes cleanly
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
    await new Promise(r => setTimeout(r, 180));
    if (document.getElementById('quicklook-backdrop').classList.contains('hidden')) {
      throw new Error('Spacebar QuickLook did not open');
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    out.steps.push('Spacebar QuickLook modal open/close OK');

    // 3. Test Inline F2 Rename + Ctrl+Z Undo!
    const created = await window.windeck.createFolder(${JSON.stringify(aeComp)}, '_V2_InlineTest');
    if (!created.ok) throw new Error('createFolder failed');
    await loadCurrentDirectory();
    selectOnlyPath(created.path);
    startInlineRename(created.path);
    const inlineInp = document.querySelector('.inline-rename-input');
    if (!inlineInp) throw new Error('Inline F2 rename input did not appear');
    inlineInp.value = '_V2_InlineRenamed';
    inlineInp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    const renamedPath = ${JSON.stringify(path.join(aeComp, '_V2_InlineRenamed'))};
    if (!currentEntries.some(e => e.path.toLowerCase() === renamedPath.toLowerCase())) {
      throw new Error('Inline rename did not rename folder on disk');
    }
    // Undo rename via Ctrl+Z!
    await performUndo();
    await new Promise(r => setTimeout(r, 250));
    if (!currentEntries.some(e => e.path.toLowerCase() === created.path.toLowerCase())) {
      throw new Error('Ctrl+Z Undo rename did not restore original folder name');
    }
    await window.windeck.trashItems([created.path]);
    out.steps.push('Inline F2 Rename + Ctrl+Z Undo + Recycle Bin cleanup OK');

    // 4. Left panel is optional: Ctrl+B hides it and the Places menu takes over, Ctrl+B brings it back
    const drawerEl = document.getElementById('sidebar-drawer');
    const pressCtrlB = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', ctrlKey: true, bubbles: true }));
    if (drawerEl.classList.contains('hidden')) throw new Error('Left panel should be open on first start');
    pressCtrlB();
    if (!drawerEl.classList.contains('hidden') || document.getElementById('places-wrap').classList.contains('hidden')) {
      throw new Error('Ctrl+B did not hide the left panel or the Places menu did not appear');
    }
    pressCtrlB();
    if (drawerEl.classList.contains('hidden')) throw new Error('Ctrl+B did not bring the left panel back');
    if (document.querySelectorAll('#quick-places-strip button').length < 3) {
      throw new Error('Compact Quick Places & Drives strip missing');
    }
    const winExpBtn = document.getElementById('btn-open-win-explorer');
    if (!winExpBtn || typeof winExpBtn.onclick !== 'function') {
      throw new Error('1-click Win Explorer button missing or unwired');
    }
    if (typeof document.getElementById('btn-open-rusty')?.onclick !== 'function') {
      throw new Error('1-click RustyFiles button missing or unwired');
    }
    out.steps.push('Clean UI layout + 1-click Win Explorer button verified');

    // 5. Test Mouse Back / Forward side buttons (XButton1 = 3, XButton2 = 4)
    const beforeBack = getActiveTab().path;
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 3 }));
    await new Promise(r => setTimeout(r, 300));
    if (getActiveTab().path === beforeBack) throw new Error('Mouse Back button (3) did not go back');
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 4 }));
    await new Promise(r => setTimeout(r, 300));
    if (getActiveTab().path.toLowerCase() !== beforeBack.toLowerCase()) throw new Error('Mouse Forward button (4) did not go forward');
    out.steps.push('Mouse Back/Forward side buttons (XButton1/2) OK');

    // 6. Test Multi-File ZIP + UNZIP + Cleanup
    const f1 = await window.windeck.createFile(${JSON.stringify(aeComp)}, '_ZipTestA.txt');
    const f2 = await window.windeck.createFile(${JSON.stringify(aeComp)}, '_ZipTestB.txt');
    const zipRes = await window.windeck.zipItems([f1.path, f2.path], ${JSON.stringify(aeComp)});
    if (!zipRes.ok) throw new Error('Multi-file ZIP failed: ' + zipRes.error);
    const unzipRes = await window.windeck.unzipItem(zipRes.zipPath, 'folder');
    if (!unzipRes.ok) throw new Error('UNZIP failed: ' + unzipRes.error);
    const extracted = await window.windeck.listDir(unzipRes.destDir, false);
    if (!extracted.ok || extracted.items.length !== 2) throw new Error('Unzipped contents mismatch');
    await window.windeck.trashItems([f1.path, f2.path, zipRes.zipPath, unzipRes.destDir]);
    out.steps.push('Multi-file ZIP & UNZIP round-trip OK');

    // 7. Verify Fluent Windows 11 context menu ("Open with", "Show more options", "Edit in Notepad")
    const fileRow2 = document.querySelector('[data-exp-path="' + CSS.escape(txtFile) + '"]');
    fileRow2.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
    const ctxText = document.getElementById('context-menu').innerText;
    if (!ctxText.includes('Open with') || !ctxText.includes('Show more options')) {
      throw new Error('Missing "Open with" or "Show more options" in context menu! Got: ' + ctxText);
    }
    const owApps = await window.windeck.getOpenWithApps(txtFile);
    if (!owApps.ok || !Array.isArray(owApps.apps)) {
      throw new Error('getOpenWithApps failed for .txt');
    }
    hideCtx();
    out.steps.push('Fluent context menu + Open with apps (' + owApps.apps.length + ') + Show more options verified');

    // 8. Test Recursive Subfolder Search
    const searchRes = await window.windeck.searchRecursive(${JSON.stringify(aeRoot)}, 'Hero_Shot', false);
    if (!searchRes.ok || !searchRes.items.some(i => i.name === 'Hero_Shot_4K.txt')) {
      throw new Error('Recursive subfolder search failed');
    }
    out.steps.push('Recursive subfolder search OK');

    // 9. Test Marquee Drag-Box Multi-Selection across multiple items!
    await navigateTo(${JSON.stringify(aeRoot)});
    await setExplorerView('details');
    await new Promise(r => setTimeout(r, 150));
    const allRows = Array.from(document.querySelectorAll('.exp-row'));
    if (allRows.length < 3) throw new Error('Need at least 3 folders in Project_A_AfterEffects for marquee test');
    const rFirst = allRows[0].getBoundingClientRect();
    const rLast = allRows[allRows.length - 1].getBoundingClientRect();
    const expContainer = document.getElementById('explorer-items');
    // Start drag below last row (empty space) and drag upward over all 3 rows!
    expContainer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: rLast.right - 20, clientY: rLast.bottom + 24 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: rFirst.left + 40, clientY: rFirst.top + 5 }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: rFirst.left + 40, clientY: rFirst.top + 5 }));
    if (selectedPaths.size < 3) {
      throw new Error('Marquee drag-selection failed! Selected count: ' + selectedPaths.size);
    }
    out.steps.push('Marquee drag-box multi-selection selected ' + selectedPaths.size + ' items cleanly');

    // 10. Test macOS Finder Column View (Miller Columns) deep-path overflow, auto-scroll backward, & un-squished Preview!
    state.settings.layout = 'explorer-only';
    state.settings.previewOpen = true;
    applyLayout();
    await navigateTo(${JSON.stringify(aeRoot)});
    await setExplorerView('columns');
    await new Promise(r => setTimeout(r, 250));
    // Click 02_Project_Files inside its column -> older left columns must shift backward AND 02_Project_Files contents + Preview must stay 100% visible!
    const subFolderRow = document.querySelector('.miller-row[data-exp-path="' + CSS.escape(${JSON.stringify(aeComp)}) + '"]');
    if (!subFolderRow) throw new Error('02_Project_Files row missing in Miller Column');
    subFolderRow.click();
    await new Promise(r => setTimeout(r, 300));

    const mc = document.querySelector('.miller-container');
    const mcRect = mc.getBoundingClientRect();
    const pvRect = document.getElementById('preview-pane').getBoundingClientRect();
    const cols = document.querySelectorAll('.miller-col');
    const lastColRect = cols[cols.length - 1].getBoundingClientRect();
    if (pvRect.width < 240 || pvRect.right > window.innerWidth + 2) {
      throw new Error('Preview pane was squished/pushed off-screen! width=' + pvRect.width + ' right=' + pvRect.right + ' winW=' + window.innerWidth);
    }
    if (mc.scrollWidth > mc.clientWidth && mc.scrollLeft <= 0) {
      throw new Error('Miller Columns did NOT auto-scroll backward to show deep child folder!');
    }
    if (lastColRect.right > mcRect.right + 4) {
      throw new Error('Newest child column is clipped off-screen! lastRight=' + lastColRect.right + ' mcRight=' + mcRect.right);
    }
    // Verify Left / Right keyboard navigation still works cleanly
    const activeBefore = millerActiveColIdx;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await new Promise(r => setTimeout(r, 200));
    if (millerActiveColIdx !== activeBefore + 1) throw new Error('Miller Right Arrow did not enter child column');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await new Promise(r => setTimeout(r, 200));
    if (millerActiveColIdx !== activeBefore) throw new Error('Miller Left Arrow did not return to parent column');
    out.steps.push('Deep Miller Columns auto-scroll backward + full Preview + visible child items verified (' + cols.length + ' cols, scrollLeft=' + Math.round(mc.scrollLeft) + 'px, previewW=' + Math.round(pvRect.width) + 'px)');

    // 11. Test Bi-Directional Drag-and-Drop: Folder-to-Folder Move (with effectAllowed='copy' like Electron startDrag!) + Ctrl+Z Undo!
    await setExplorerView('details');
    await navigateTo(${JSON.stringify(aeRoot)});
    const dragFile = await window.windeck.createFile(${JSON.stringify(aeRoot)}, '_DragMoveTest.txt');
    if (!dragFile.ok) throw new Error('Could not create drag test file');
    await loadCurrentDirectory();

    const targetFolderEl = document.querySelector('[data-exp-path="' + CSS.escape(${JSON.stringify(aeComp)}) + '"]');
    if (!targetFolderEl) throw new Error('Target folder row missing for drag test');
    internalDrag = { kind: 'explorer', items: [{ path: dragFile.path, type: 'file', ext: 'txt' }] };

    // Simulate Electron startDrag OLE effectAllowed='copy' hovering over a folder in the SAME tab!
    const fakeDt = { effectAllowed: 'copy', dropEffect: 'none', types: ['Files'], files: [], getData: () => '' };
    const overEv = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(overEv, 'dataTransfer', { value: fakeDt });
    overEv.clientX = 320; overEv.clientY = 240;
    targetFolderEl.dispatchEvent(overEv);
    if (!overEv.defaultPrevented || fakeDt.dropEffect === 'none') {
      throw new Error('Drag over folder showed BAN cursor! prevented=' + overEv.defaultPrevented + ' dropEffect=' + fakeDt.dropEffect);
    }
    if (!targetFolderEl.classList.contains('drop-target')) {
      throw new Error('Hovered folder did not get .drop-target visual highlight');
    }
    if (document.getElementById('drag-pill').classList.contains('hidden')) {
      throw new Error('Floating #drag-pill did not appear during folder hover');
    }

    const dropEv = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(dropEv, 'dataTransfer', { value: fakeDt });
    targetFolderEl.dispatchEvent(dropEv);
    await new Promise(r => setTimeout(r, 350));

    const movedPath = ${JSON.stringify(path.join(aeComp, '_DragMoveTest.txt'))};
    const compListing = await window.windeck.listDirQuiet(${JSON.stringify(aeComp)}, false);
    if (!compListing.ok || !compListing.items.some(i => i.path.toLowerCase() === movedPath.toLowerCase())) {
      throw new Error('Dropped file was NOT moved into hovered folder!');
    }
    await performUndo();
    await new Promise(r => setTimeout(r, 300));
    await window.windeck.trashItems([dragFile.path]);
    out.steps.push('Drag-and-drop onto hovered folder (no ban cursor + floating pill + Move + Undo) OK');

    // 12. Test External App Drop (virtual File blob with effectAllowed='copy' dropped into Explorer background!)
    internalDrag = null;
    const extBlob = new File(['Hello dropped from external app!'], '_ExternalDropTest.txt', { type: 'text/plain' });
    const extDt = { effectAllowed: 'copy', dropEffect: 'none', types: ['Files'], files: [extBlob], getData: () => '' };
    const expBgEl = document.getElementById('explorer-items');
    const extOver = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(extOver, 'dataTransfer', { value: extDt });
    extOver.clientX = 400; extOver.clientY = 300;
    expBgEl.dispatchEvent(extOver);
    if (!extOver.defaultPrevented || extDt.dropEffect === 'none') {
      throw new Error('External app drag over Explorer showed BAN cursor! dropEffect=' + extDt.dropEffect);
    }
    const extDrop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(extDrop, 'dataTransfer', { value: extDt });
    expBgEl.dispatchEvent(extDrop);
    await new Promise(r => setTimeout(r, 400));
    const extSavedPath = ${JSON.stringify(path.join(aeRoot, '_ExternalDropTest.txt'))};
    const rootAfterExt = await window.windeck.listDirQuiet(${JSON.stringify(aeRoot)}, false);
    if (!rootAfterExt.ok || !rootAfterExt.items.some(i => i.path.toLowerCase() === extSavedPath.toLowerCase())) {
      throw new Error('External app dropped file was NOT saved into Explorer folder!');
    }
    await window.windeck.trashItems([extSavedPath]);
    out.steps.push('External app drop into Explorer background (zero ban cursor + file saved) OK');

    // 13. Test Image Context Menu (Wallpaper, Rotate Right/Left, Edit with Paint, Create shortcut, Show more options) + Extended Preview Metadata!
    const desDir = ${JSON.stringify(path.join(sandboxRoot, 'Project_B_Design'))};
    const sampleImg = ${JSON.stringify(path.join(sandboxRoot, 'Project_B_Design', 'Logo_Preview.png'))};
    await navigateTo(desDir);
    await new Promise(r => setTimeout(r, 200));
    const imgRow = document.querySelector('[data-exp-path="' + CSS.escape(sampleImg) + '"]');
    if (!imgRow) throw new Error('Sample PNG image missing in Project_B_Design');
    imgRow.click();
    await new Promise(r => setTimeout(r, 550));
    const pvText = document.getElementById('preview-pane-body').innerText;
    if (!pvText.includes('Wallpaper') || !pvText.includes('More...') || !pvText.includes('PNG File')) {
      throw new Error('Upgraded Side Preview Panel missing rich image actions or Windows Item Type! Got: ' + pvText);
    }
    const imgRowFresh = document.querySelector('[data-exp-path="' + CSS.escape(sampleImg) + '"]') || imgRow;
    imgRowFresh.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 260, clientY: 160 }));
    const imgCtxText = document.getElementById('context-menu').innerText;
    for (const needed of ['Set as desktop background', 'Rotate right', 'Rotate left', 'Edit with Paint', 'Create shortcut', 'Show more options']) {
      if (!imgCtxText.includes(needed)) throw new Error('Image context menu missing: ' + needed + ' | ext=' + imgRow.dataset.expExt + ' | type=' + imgRow.dataset.expType + ' | sel=' + selectedPaths.size + ' | got=' + JSON.stringify(imgCtxText));
    }
    const rotRes = await window.windeck.rotateImage(sampleImg, 'right');
    if (!rotRes.ok) throw new Error('rotateImage failed: ' + rotRes.error);
    await window.windeck.rotateImage(sampleImg, 'left');
    out.steps.push('Image Fluent context menu + Rotate 90deg + Rich Windows Preview Metadata OK');

    // 14. Verify Adaptive Per-File Aspect-Ratio Gallery (16:9 wide vs 9:16 tall vs 1:1 square vs compact doc!)
    hideCtx();
    state.settings.thumbFit = 'adaptive';
    await setExplorerView('xl-icons');
    await new Promise(r => setTimeout(r, 700));
    const stageEl = document.querySelector('.exp-thumb-stage');
    const tileEl = document.querySelector('.exp-tile');
    const fitBtnEl = document.getElementById('btn-thumb-fit');
    if (!stageEl || !tileEl || !fitBtnEl || fitBtnEl.classList.contains('hidden')) {
      throw new Error('Adaptive gallery stage or Auto/Grid toggle missing');
    }
    const landTile = document.querySelector('.exp-tile[data-exp-path$="Landscape_16x9.png"]');
    const portTile = document.querySelector('.exp-tile[data-exp-path$="Portrait_9x16.png"]');
    const docTile  = document.querySelector('.exp-tile[data-exp-path$="Notes_Script.txt"]');
    if (landTile && portTile && docTile) {
      const lw = Math.round(landTile.getBoundingClientRect().width);
      const pw = Math.round(portTile.getBoundingClientRect().width);
      const dw = Math.round(docTile.getBoundingClientRect().width);
      if (lw < 310 || pw > 160 || dw > 140) {
        throw new Error('Adaptive widths did not match file aspect ratios! 16:9=' + lw + 'px, 9:16=' + pw + 'px, txt=' + dw + 'px');
      }
      out.steps.push('Adaptive per-file widths verified (16:9=' + lw + 'px wide, 9:16=' + pw + 'px slim, txt=' + dw + 'px compact!)');
    } else {
      out.steps.push('Adaptive gallery stage verified');
    }

    return out;
  })()`);

  // Capture screenshot of Adaptive Mixed-Aspect Gallery (16:9 + 9:16 + 1:1 + doc)!
  mainWindow.showInactive();
  await mainWindow.webContents.executeJavaScript(`(async () => {
    hideCtx();
    state.settings.theme = 'light';
    state.settings.previewOpen = false;
    state.settings.layout = 'explorer-only';
    state.settings.thumbFit = 'adaptive';
    applyTheme();
    applyLayout();
    await setExplorerView('xl-icons');
  })()`);
  await new Promise((r) => setTimeout(r, 850));
  const galShot = await mainWindow.webContents.capturePage();
  fs.writeFileSync(path.join(APP_ROOT, 'tests', 'v8-adaptive-mixed.png'), galShot.toPNG());

  const reportFile = path.join(APP_ROOT, 'tests', 'selftest-report.json');
  if (errors.length > 0) {
    fs.writeFileSync(reportFile, JSON.stringify({ ok: false, errors }, null, 2), 'utf8');
    isQuitting = true;
    app.exit(1);
    return;
  }
  fs.writeFileSync(reportFile, JSON.stringify({ ok: true, steps: testResult.steps, timestamp: new Date().toISOString() }, null, 2), 'utf8');
  isQuitting = true;
  app.exit(0);
}

// ==================== APP LIFECYCLE ====================
app.on('second-instance', (_event, argv) => {
  handleExternalOpen(parseLaunchArgs(argv));
});

app.whenReady().then(() => {
  loadState();
  setupProtocols();
  registerIpcHandlers();

  if (!IS_SELF_TEST) {
    startNamedPipeServer();
    createTray();
    registerGlobalOpenShortcut(appState?.settings?.globalHotkey ?? 'Super+Shift+E');
    ensureWatcherIfDefaultEnabled();
  }

  const initial = parseLaunchArgs(process.argv);
  if (initial.openPath || initial.selectPath) {
    pendingOpenRequest = { path: initial.openPath, select: initial.selectPath, newTab: initial.newTab };
  }
  createWindow(IS_SELF_TEST || initial.background);

  if (IS_SELF_TEST) {
    mainWindow.webContents.once('did-finish-load', () => {
      runSelfTest().catch((err) => {
        fs.writeFileSync(
          path.join(APP_ROOT, 'tests', 'selftest-report.json'),
          JSON.stringify({ ok: false, exception: String(err) }, null, 2),
          'utf8'
        );
        isQuitting = true;
        app.exit(1);
      });
    });
    return;
  }

  setInterval(purgeExpiredTodayPins, 5 * 60 * 1000);
});

app.on('will-quit', () => {
  try { globalShortcut.unregisterAll(); } catch {}
});

app.on('before-quit', () => {
  isQuitting = true;
  stopWatchingDir();
  shellWorker.stop();
  if (pipeServer) { try { pipeServer.close(); } catch {} }
});

app.on('window-all-closed', () => {
  if (isQuitting) app.quit();
});
