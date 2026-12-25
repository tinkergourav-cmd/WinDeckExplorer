/* WinDeck Explorer v3 — Fluent Windows 11 Explorer + Side Preview + Clean Project Pin Workbench */

const PROJECT_COLORS = ['blue', 'rose', 'emerald', 'violet', 'amber', 'cyan'];
const VIEW_ORDER = ['details', 'columns', 'tiles', 'md-icons', 'lg-icons', 'xl-icons'];
const ARCHIVE_EXTS = new Set(['zip', '7z', 'rar', 'tar', 'gz', 'tgz']);
const ROTATABLE_IMG_EXTS = new Set(['jpg', 'jpeg', 'png', 'bmp', 'gif', 'tif', 'tiff']);
const WALLPAPER_EXTS = new Set(['jpg', 'jpeg', 'png', 'bmp', 'webp', 'tif', 'tiff']);
const TEXT_EDIT_EXTS = new Set([
  'txt', 'md', 'json', 'js', 'jsx', 'ts', 'tsx', 'css', 'scss', 'html', 'htm', 'xml', 'svg',
  'csv', 'tsv', 'log', 'ps1', 'bat', 'cmd', 'sh', 'py', 'cs', 'cpp', 'c', 'h', 'java', 'go',
  'rs', 'sql', 'yml', 'yaml', 'toml', 'ini', 'env', 'srt', 'vtt', 'cfg', 'conf', 'gitignore',
]);
const PRINTABLE_EXTS = new Set([
  'jpg', 'jpeg', 'png', 'bmp', 'gif', 'tif', 'tiff', 'webp', 'pdf', 'txt', 'rtf', 'doc', 'docx', 'xls', 'xlsx', 'html', 'htm',
]);
const MEDIA_THUMB_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff',
  'mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'wmv', 'flv', 'psd', 'pdf',
]);
const mediaVersionBump = {};
const thumbAspectCache = new Map(); // path|mtimeMs -> naturalWidth / naturalHeight
const collapsedDateGroups = new Set();
const DATE_GROUP_ORDER = [
  'Today',
  'Yesterday',
  'Last week',
  'Earlier this month',
  'Last month',
  'Earlier this year',
  'A long time ago',
];

function isDownloadsPath(dirPath) {
  if (!dirPath) return false;
  const dl = systemFolders.find((f) => f.id === 'downloads')?.path;
  return Boolean(dl && normCmpPath(dl) === normCmpPath(dirPath));
}

function isDateGroupedForPath(dirPath) {
  if (!dirPath || dirPath === 'This PC') return false;
  const map = state?.settings?.groupByDateFolders || {};
  const key = normCmpPath(dirPath);
  if (typeof map[key] === 'boolean') return map[key];
  return isDownloadsPath(dirPath); // Auto-ON for Downloads by default!
}

function getDateGroupBucket(item, nowMs, bounds) {
  const ts = Math.max(item.mtimeMs || 0, item.birthtimeMs || 0);
  if (ts >= bounds.startOfToday) return 'Today';
  if (ts >= bounds.startOfYesterday) return 'Yesterday';
  if (ts >= bounds.startOfLastWeek) return 'Last week';
  if (ts >= bounds.startOfThisMonth) return 'Earlier this month';
  if (ts >= bounds.startOfLastMonth) return 'Last month';
  if (ts >= bounds.startOfThisYear) return 'Earlier this year';
  return 'A long time ago';
}

function getDateBounds(nowMs) {
  const d = new Date(nowMs);
  const startOfToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const startOfYesterday = startOfToday - 86400000;
  const startOfLastWeek = startOfToday - 7 * 86400000;
  const startOfThisMonth = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const startOfLastMonth = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
  const startOfThisYear = new Date(d.getFullYear(), 0, 1).getTime();
  return { startOfToday, startOfYesterday, startOfLastWeek, startOfThisMonth, startOfLastMonth, startOfThisYear };
}

function groupItemsByDate(items, nowMs) {
  const bounds = getDateBounds(nowMs);
  const buckets = new Map();
  for (const g of DATE_GROUP_ORDER) buckets.set(g, []);
  for (const it of items) {
    const b = getDateGroupBucket(it, nowMs, bounds);
    buckets.get(b).push(it);
  }
  const result = [];
  for (const g of DATE_GROUP_ORDER) {
    const arr = buckets.get(g);
    if (arr.length > 0) result.push({ name: g, items: arr });
  }
  return result;
}

function getRecencyInfo(item, nowMs, startOfTodayMs) {
  if (state?.settings?.highlightRecent === false || !item || item.type === 'drive') return null;
  const ts = Math.max(item.mtimeMs || 0, item.birthtimeMs || 0);
  if (!ts) return null;
  const ageMs = nowMs - ts;
  if (ageMs >= -60000 && ageMs < 3600000) {
    const mins = Math.max(0, Math.floor(ageMs / 60000));
    return { tier: 'hour', cls: 'recent-hour', label: mins < 2 ? 'Just now' : `${mins}m ago` };
  }
  if (ts >= startOfTodayMs) {
    return { tier: 'today', cls: 'recent-today', label: 'Today' };
  }
  return null;
}

function getAdaptiveMetrics(vm) {
  if (vm === 'xl-icons') return { stageH: 204, iconW: 124, minMediaW: 112, maxRatio: 2.35, minRatio: 0.48 };
  if (vm === 'lg-icons') return { stageH: 152, iconW: 104, minMediaW: 90,  maxRatio: 2.35, minRatio: 0.48 };
  return                        { stageH: 108, iconW: 86,  minMediaW: 76,  maxRatio: 2.35, minRatio: 0.48 };
}

function calcAdaptiveTileWidth(ar, vm) {
  const m = getAdaptiveMetrics(vm);
  const clampedAr = Math.max(m.minRatio, Math.min(m.maxRatio, ar || 1));
  return Math.max(m.minMediaW, Math.round(m.stageH * clampedAr) + 10);
}

let state = null;
let systemFolders = [];
let drivesList = [];
let tabHistories = {};
let currentEntries = [];
let visibleItems = [];
let selectedPaths = new Set();
let lastClickedPath = null;
let flashPath = null;
let explorerSearch = '';
let deepSearchMode = false;
let deepSearchResults = null;
let deepSearchTimer = null;
let pinSearch = '';
let pinFilter = 'all';
let pinExistsMap = {};
let defaultStatus = { registryEnabled: false, watcherRunning: false, startupEnabled: false, desktopRestoreExists: false };
let internalDrag = null;
let saveDebounce = null;
let toastTimer = null;
let previewReqSeq = 0;
let currentPreviewPath = null;
let quickLookPath = null;
let isInlineRenaming = false;
let lastMouseNavTime = 0;

// macOS Finder Column View (Miller Columns) state
let millerCols = [];         // [{ dirPath, items }]
let millerActiveColIdx = 0;
let millerColWidths = {};    // dirPath -> px width
let millerDefaultWidth = 225;
let millerLoadSeq = 0;
let resizingMiller = null;   // { colIdx, startX, startW, uniform }

// Marquee (Drag-Box) Multi-Selection state
let marqueeState = null;     // { startX, startY, container, colIdx, active, additive, toggle, initialSet }
let justFinishedMarquee = false;
let marqueeAutoScrollRaf = null;

let typeAheadBuf = '';
let typeAheadTimer = null;

const undoStack = [];
const redoStack = [];

// ==================== HELPERS ====================
function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[m]));
}

function uid(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function baseName(p) {
  if (!p || p === 'This PC') return 'This PC';
  const clean = p.replace(/[\\/]+$/, '');
  if (/^[a-zA-Z]:$/.test(clean)) return `${clean}\\`;
  const idx = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function fileStem(p) {
  const b = baseName(p);
  const dot = b.lastIndexOf('.');
  return dot > 0 ? b.slice(0, dot) : b;
}

function parentPath(p) {
  if (!p || p === 'This PC') return null;
  const clean = p.replace(/[\\/]+$/, '');
  if (/^[a-zA-Z]:$/.test(clean)) return 'This PC';
  const idx = clean.lastIndexOf('\\');
  if (idx < 0) return 'This PC';
  const parent = clean.slice(0, idx);
  return /^[a-zA-Z]:$/.test(parent) ? `${parent}\\` : parent;
}

function shortPath(p) {
  if (!p) return '';
  const parts = p.split('\\').filter(Boolean);
  if (parts.length <= 3) return p;
  return `${parts[0]}\\…\\${parts[parts.length - 2]}\\${parts[parts.length - 1]}`;
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, i);
  return `${val >= 10 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

function formatDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return 'Today, ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function getEndOfTodayMs() {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function getActiveProject() {
  return state.projects.find((p) => p.id === state.activeProjectId) || state.projects[0];
}

function ensureProjectTabs(proj) {
  if (!proj) return [{ id: uid('etab'), path: 'This PC' }];
  if (!Array.isArray(proj.explorerTabs) || proj.explorerTabs.length === 0) {
    const fallbackPath = proj.rootPath || 'This PC';
    proj.explorerTabs = [{ id: uid('etab'), path: fallbackPath }];
    proj.activeExplorerTabId = proj.explorerTabs[0].id;
  }
  if (!proj.explorerTabs.some((t) => t.id === proj.activeExplorerTabId)) {
    proj.activeExplorerTabId = proj.explorerTabs[0].id;
  }
  return proj.explorerTabs;
}

function getProjectTabs(proj = getActiveProject()) {
  return ensureProjectTabs(proj);
}

function getActiveTab() {
  const proj = getActiveProject();
  const tabs = ensureProjectTabs(proj);
  return tabs.find((t) => t.id === proj.activeExplorerTabId) || tabs[0];
}

function setActiveTabId(id) {
  const proj = getActiveProject();
  proj.activeExplorerTabId = id;
}

function setProjectTabs(nextTabs) {
  const proj = getActiveProject();
  proj.explorerTabs = nextTabs;
  ensureProjectTabs(proj);
}

function ensureTabHistory(tab) {
  if (!tabHistories[tab.id]) tabHistories[tab.id] = { history: [tab.path], idx: 0 };
  return tabHistories[tab.id];
}

function scheduleSave() {
  clearTimeout(saveDebounce);
  saveDebounce = setTimeout(() => { window.windeck.saveState(state); }, 160);
}

function showToast(html, opts = {}) {
  const el = document.getElementById('toast');
  const inner = document.getElementById('toast-inner');
  inner.innerHTML = `<span>${html}</span>${opts.undoable ? '<button id="toast-undo-btn" class="btn btn-primary" style="padding:2px 8px;">Undo</button>' : ''}`;
  if (opts.undoable) {
    document.getElementById('toast-undo-btn').onclick = () => {
      el.classList.remove('show');
      performUndo();
    };
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), opts.undoable ? 4200 : 2400);
}

// ==================== ICONS & THUMBNAILS ====================
function svgIcon(type, ext = '', size = 20) {
  if (type === 'drive') {
    return `<svg width="${size}" height="${size}" style="color:#38bdf8;flex-shrink:0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="6" width="20" height="12" rx="2"/><line x1="6" y1="14" x2="10" y2="14"/><circle cx="17" cy="14" r="1" fill="currentColor"/></svg>`;
  }
  if (type === 'folder') {
    return `<svg width="${size}" height="${size}" style="color:#f59e0b;flex-shrink:0" viewBox="0 0 24 24" fill="currentColor"><path d="M2 6a2 2 0 0 1 2-2h5.2a2 2 0 0 1 1.6.8L12.2 6.5H20a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6z" fill-opacity="0.28"/><path d="M2 8.5h20V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.5z" fill-opacity="0.92"/><path d="M2 6a2 2 0 0 1 2-2h5.2a2 2 0 0 1 1.6.8L12.2 6.5H20a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
  }
  const colorMap = {
    aep: '#a855f7', prproj: '#a855f7', psd: '#3b82f6', ai: '#f97316', fig: '#c084fc',
    mp4: '#ec4899', mov: '#ec4899', mkv: '#ec4899', avi: '#ec4899', webm: '#ec4899',
    mp3: '#8b5cf6', wav: '#8b5cf6', flac: '#8b5cf6',
    png: '#14b8a6', jpg: '#14b8a6', jpeg: '#14b8a6', webp: '#14b8a6', svg: '#f97316',
    pdf: '#ef4444', docx: '#3b82f6', doc: '#3b82f6', xlsx: '#10b981', csv: '#10b981',
    zip: '#eab308', rar: '#eab308', '7z': '#eab308', tar: '#eab308', gz: '#eab308',
    js: '#eab308', jsx: '#38bdf8', ts: '#38bdf8', tsx: '#38bdf8', json: '#f59e0b', html: '#f97316', css: '#6366f1',
  };
  const col = colorMap[(ext || '').toLowerCase()] || '#94a3b8';
  return `<svg width="${size}" height="${size}" style="color:${col};flex-shrink:0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
}

function itemThumbHtml(item, sizeClass = 'thumb-sm', px = 48) {
  if (item.type === 'drive' || item.type === 'folder' || !item.path || item.path === 'This PC') {
    const svgPx = sizeClass === 'thumb-tile-xl' ? 74
      : sizeClass === 'thumb-tile-lg' ? 50
      : sizeClass === 'thumb-tile-md' ? 36
      : sizeClass === 'thumb-lg' ? 34
      : sizeClass === 'thumb-md' ? 24 : 18;
    return svgIcon(item.type, item.ext, svgPx);
  }
  const vBump = mediaVersionBump[item.path.toLowerCase()] || '';
  const url = window.windeck.thumbUrl(item.path, px, vBump);
  const fallbackPx = sizeClass.includes('xl') ? 60 : sizeClass.includes('lg') ? 38 : 20;
  return `<img class="${sizeClass}" loading="lazy" src="${esc(url)}" alt="" data-thumb-fallback="next" /><span style="display:none">${svgIcon(item.type, item.ext, fallbackPx)}</span>`;
}

// ==================== UNDO / REDO ====================
function pushUndo(action) {
  undoStack.push(action);
  if (undoStack.length > 30) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
}

function updateUndoButtons() {
  document.getElementById('btn-undo').disabled = undoStack.length === 0;
  document.getElementById('btn-redo').disabled = redoStack.length === 0;
}

async function performUndo() {
  const act = undoStack.pop();
  if (!act) return;
  try {
    if (act.kind === 'rename') {
      const res = await window.windeck.renameItem(act.newPath, baseName(act.oldPath));
      if (res.ok) {
        updatePinsForRename(act.newPath, act.oldPath);
        redoStack.push(act);
        await loadCurrentDirectory();
        selectOnlyPath(act.oldPath);
        showToast(`Undid rename &rarr; <strong>${esc(baseName(act.oldPath))}</strong>`);
      }
    } else if (act.kind === 'create') {
      await window.windeck.trashItems([act.path]);
      redoStack.push(act);
      await loadCurrentDirectory();
      showToast('Undid creation (moved to Recycle Bin)');
    } else if (act.kind === 'move') {
      for (const op of [...act.ops].reverse()) {
        await window.windeck.transferItems([op.dest], parentPath(op.src), 'move');
      }
      redoStack.push(act);
      await loadCurrentDirectory();
      showToast(`Undid move of ${act.ops.length} item(s)`);
    } else if (act.kind === 'copy') {
      await window.windeck.trashItems(act.ops.map((o) => o.dest));
      redoStack.push(act);
      await loadCurrentDirectory();
      showToast('Undid copy (sent copies to Recycle Bin)');
    }
  } catch (err) {
    showToast(`Undo failed: ${esc(err.message)}`);
  }
  updateUndoButtons();
}

async function performRedo() {
  const act = redoStack.pop();
  if (!act) return;
  try {
    if (act.kind === 'rename') {
      const res = await window.windeck.renameItem(act.oldPath, baseName(act.newPath));
      if (res.ok) {
        updatePinsForRename(act.oldPath, act.newPath);
        undoStack.push(act);
        await loadCurrentDirectory();
        selectOnlyPath(act.newPath);
        showToast(`Redid rename &rarr; <strong>${esc(baseName(act.newPath))}</strong>`);
      }
    } else if (act.kind === 'create') {
      const res = act.isFile
        ? await window.windeck.createFile(parentPath(act.path), baseName(act.path))
        : await window.windeck.createFolder(parentPath(act.path), baseName(act.path));
      if (res.ok) {
        undoStack.push({ kind: 'create', path: res.path, isFile: act.isFile });
        await loadCurrentDirectory();
        showToast('Redid creation');
      }
    } else if (act.kind === 'move') {
      for (const op of act.ops) {
        await window.windeck.transferItems([op.src], parentPath(op.dest), 'move');
      }
      undoStack.push(act);
      await loadCurrentDirectory();
      showToast('Redid move');
    }
  } catch (err) {
    showToast(`Redo failed: ${esc(err.message)}`);
  }
  updateUndoButtons();
}

function updatePinsForRename(oldPath, newPath) {
  let changed = false;
  for (const p of state.projects) {
    for (const pin of p.pins) {
      if (pin.path.toLowerCase() === oldPath.toLowerCase()) { pin.path = newPath; changed = true; }
    }
  }
  if (changed) { scheduleSave(); renderWorkbench(); }
}

// ==================== NAVIGATION (INCLUDING MOUSE BACK / FORWARD BUTTONS!) ====================
async function goBack() {
  const tab = getActiveTab();
  const h = ensureTabHistory(tab);
  if (h.idx > 0) {
    h.idx--;
    tab.path = h.history[h.idx];
    selectedPaths.clear();
    scheduleSave();
    renderHeader();
    await loadCurrentDirectory();
    updateSidePreview(null);
  }
}

async function goForward() {
  const tab = getActiveTab();
  const h = ensureTabHistory(tab);
  if (h.idx < h.history.length - 1) {
    h.idx++;
    tab.path = h.history[h.idx];
    selectedPaths.clear();
    scheduleSave();
    renderHeader();
    await loadCurrentDirectory();
    updateSidePreview(null);
  }
}

function triggerMouseNav(dir) {
  const now = Date.now();
  if (now - lastMouseNavTime < 180) return; // Dedupe between Electron app-command and mouseup button 3/4
  lastMouseNavTime = now;
  if (dir === 'back') goBack();
  else if (dir === 'forward') goForward();
}

async function navigateTo(targetPath, opts = {}) {
  const clean = targetPath || 'This PC';
  if (opts.newTab) {
    const nt = { id: uid('etab'), path: clean };
    getProjectTabs().push(nt);
    setActiveTabId(nt.id);
    tabHistories[nt.id] = { history: [clean], idx: 0 };
  } else {
    const tab = getActiveTab();
    const h = ensureTabHistory(tab);
    if (tab.path !== clean) {
      h.history = h.history.slice(0, h.idx + 1);
      h.history.push(clean);
      h.idx = h.history.length - 1;
      tab.path = clean;
    }
  }

  explorerSearch = '';
  deepSearchResults = null;
  document.getElementById('explorer-search').value = '';
  selectedPaths.clear();
  lastClickedPath = null;
  if (opts.selectPath) {
    selectedPaths.add(opts.selectPath);
    lastClickedPath = opts.selectPath;
    flashPath = opts.selectPath;
  }

  if (state.settings.layout === 'pins-only' && opts.fromPin) {
    state.settings.layout = 'split';
  }

  scheduleSave();
  renderHeader();
  applyLayout();
  await loadCurrentDirectory();

  if (opts.selectPath) {
    scrollItemIntoView(opts.selectPath);
    updateSidePreview(opts.selectPath);
  } else {
    updateSidePreview(null);
  }
}

function isMillerView() {
  return state?.settings?.explorerView === 'columns' && !deepSearchResults && getActiveTab()?.path !== 'This PC';
}

function sortEntriesList(list) {
  const { sortBy = 'name', sortDir = 'asc' } = state.settings;
  const dirMul = sortDir === 'desc' ? -1 : 1;
  return [...list].sort((a, b) => {
    const aDir = a.type === 'folder' || a.type === 'drive';
    const bDir = b.type === 'folder' || b.type === 'drive';
    if (aDir !== bDir) return aDir ? -1 : 1;
    if (sortBy === 'date') return (a.mtimeMs - b.mtimeMs) * dirMul;
    if (sortBy === 'size') return (a.size - b.size) * dirMul;
    if (sortBy === 'type') return (a.ext || '').localeCompare(b.ext || '') * dirMul;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dirMul;
  });
}

function getAllLoadedEntries() {
  if (deepSearchResults) return deepSearchResults;
  if (isMillerView()) return millerCols.flatMap((c) => c.items || []);
  return currentEntries;
}

function buildAncestorChain(targetPath) {
  if (!targetPath || targetPath === 'This PC') return ['This PC'];
  const chain = [];
  let cur = targetPath;
  while (cur && cur !== 'This PC') {
    chain.unshift(cur);
    cur = parentPath(cur);
  }
  return chain;
}

async function loadMillerColumnsForPath(targetPath, selectPath = null) {
  const seq = ++millerLoadSeq;
  const chain = buildAncestorChain(targetPath);
  const results = await Promise.all(chain.map((dir, idx) => (
    idx === chain.length - 1
      ? window.windeck.listDir(dir, state.settings.showHidden)
      : window.windeck.listDirQuiet(dir, state.settings.showHidden)
  )));
  if (seq !== millerLoadSeq) return;

  millerCols = results.map((res, idx) => ({
    dirPath: res.ok ? res.path : chain[idx],
    items: res.ok ? sortEntriesList(res.items || []) : [],
  }));
  millerActiveColIdx = Math.max(0, millerCols.length - 1);
  currentEntries = millerCols[millerActiveColIdx]?.items || [];
  visibleItems = currentEntries;

  if (selectPath) {
    // Find which column holds selectPath (usually the last one)
    const foundCol = millerCols.findIndex((c) => c.items.some((i) => i.path.toLowerCase() === selectPath.toLowerCase()));
    if (foundCol >= 0) {
      millerActiveColIdx = foundCol;
      visibleItems = millerCols[foundCol].items;
    }
  }
  renderExplorer();
  scrollMillerToEnd(true);
}

function scrollRowIntoColBody(colBody, row) {
  if (!colBody || !row) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top < colBody.scrollTop) colBody.scrollTop = Math.max(0, top - 6);
  else if (bottom > colBody.scrollTop + colBody.clientHeight) {
    colBody.scrollTop = bottom - colBody.clientHeight + 6;
  }
}

function scrollMillerToEnd(instant = false) {
  const doScroll = () => {
    const mc = document.querySelector('.miller-container');
    if (!mc) return;
    // Scroll ONLY vertically inside each column first (NEVER use scrollIntoView which yanks horizontal scroll!)
    mc.querySelectorAll('.miller-col-body').forEach((colBody) => {
      const target = colBody.querySelector('.miller-row.selected, .miller-row.ancestor-selected');
      if (target) scrollRowIntoColBody(colBody, target);
    });
    const targetLeft = Math.max(0, mc.scrollWidth - mc.clientWidth);
    if (instant) mc.scrollLeft = targetLeft;
    else mc.scrollTo({ left: targetLeft, behavior: 'smooth' });
  };
  doScroll();
  requestAnimationFrame(() => {
    doScroll();
    requestAnimationFrame(doScroll);
  });
}

// Only the latest folder request may update the screen (a slow folder must not overwrite a newer one)
let dirLoadSeq = 0;
async function loadCurrentDirectory() {
  const seq = ++dirLoadSeq;
  const tab = getActiveTab();
  if (state.settings.explorerView === 'columns' && tab.path !== 'This PC' && !deepSearchResults) {
    const sel = selectedPaths.size === 1 ? Array.from(selectedPaths)[0] : null;
    await loadMillerColumnsForPath(tab.path, sel);
    updateStatusAndButtons();
    return;
  }
  millerLoadSeq++;
  const slowTimer = setTimeout(() => {
    if (seq === dirLoadSeq) document.getElementById('explorer-items').innerHTML = '<div class="empty-drop" style="margin-top:24px;">Opening folder...</div>';
  }, 400);
  const res = await window.windeck.listDir(tab.path, state.settings.showHidden);
  clearTimeout(slowTimer);
  if (seq !== dirLoadSeq) return;
  if (!res.ok) {
    showToast(`Cannot open folder: ${esc(res.error || 'Access denied')}`);
    currentEntries = [];
  } else {
    tab.path = res.path;
    currentEntries = res.items || [];
  }
  renderExplorer();
  updateStatusAndButtons();
}

async function refreshDrivesAndPaths() {
  drivesList = await window.windeck.getDrives();
  const proj = getActiveProject();
  if (proj) pinExistsMap = await window.windeck.checkPaths(proj.pins.map((p) => p.path));
}

async function refreshDefaultStatus() {
  defaultStatus = await window.windeck.getDefaultExplorerStatus();
  const dot = document.getElementById('default-status-dot');
  const label = document.getElementById('default-status-label');
  const active = defaultStatus.registryEnabled && defaultStatus.watcherRunning;
  dot.classList.toggle('on', active);
  label.textContent = active ? 'Default ON' : '';
}

// ==================== IN-PLACE SELECTION (ZERO DOM REBUILD) ====================
function syncSelectionDom() {
  const container = document.getElementById('explorer-items');
  if (isMillerView()) {
    const cols = container.querySelectorAll('.miller-col');
    cols.forEach((colEl, idx) => {
      const nextDir = millerCols[idx + 1]?.dirPath?.toLowerCase() || '';
      const isActiveCol = idx === millerActiveColIdx;
      colEl.querySelectorAll('[data-exp-path]').forEach((row) => {
        const p = row.dataset.expPath;
        const isSel = isActiveCol && selectedPaths.has(p);
        const isAnc = !isSel && nextDir && p.toLowerCase() === nextDir;
        row.classList.toggle('selected', isSel);
        row.classList.toggle('ancestor-selected', Boolean(isAnc));
      });
    });
  } else {
    container.querySelectorAll('[data-exp-path]').forEach((el) => {
      el.classList.toggle('selected', selectedPaths.has(el.dataset.expPath));
    });
  }
  updateStatusAndButtons();

  if (selectedPaths.size === 1) {
    updateSidePreview(Array.from(selectedPaths)[0]);
  } else if (selectedPaths.size > 1) {
    renderMultiSelectionPreview();
  } else {
    updateSidePreview(null);
  }
}

function selectOnlyPath(p, scroll = false) {
  selectedPaths.clear();
  if (p) { selectedPaths.add(p); lastClickedPath = p; }
  syncSelectionDom();
  if (scroll && p) scrollItemIntoView(p);
}

function scrollItemIntoView(p) {
  const el = document.querySelector(`[data-exp-path="${CSS.escape(p)}"]`);
  if (!el) return;
  const colBody = el.closest('.miller-col-body');
  if (colBody) {
    scrollRowIntoColBody(colBody, el);
    const colEl = colBody.closest('.miller-col');
    const mc = document.querySelector('.miller-container');
    if (colEl && mc) {
      const left = colEl.offsetLeft;
      const right = left + colEl.offsetWidth;
      if (left < mc.scrollLeft) mc.scrollLeft = left;
      else if (right > mc.scrollLeft + mc.clientWidth) mc.scrollLeft = right - mc.clientWidth;
    }
    return;
  }
  el.scrollIntoView({ block: 'nearest' });
}

function updateStatusAndButtons() {
  const tab = getActiveTab();
  const isThisPC = tab.path === 'This PC';
  const selCount = selectedPaths.size;

  document.getElementById('btn-new-menu').disabled = isThisPC;
  document.getElementById('btn-paste').disabled = isThisPC;
  document.getElementById('btn-copy').disabled = selCount === 0 || isThisPC;
  document.getElementById('btn-cut').disabled = selCount === 0 || isThisPC;
  document.getElementById('btn-rename').disabled = selCount !== 1 || isThisPC;
  const singlePath = selCount === 1 ? Array.from(selectedPaths)[0] : null;
  const allLoaded = getAllLoadedEntries();
  const singleEntry = singlePath ? allLoaded.find((x) => x.path === singlePath) : null;
  document.getElementById('btn-open-with').disabled = !singleEntry || singleEntry.type !== 'file';
  document.getElementById('btn-zip').disabled = selCount === 0 || isThisPC;
  document.getElementById('btn-delete').disabled = selCount === 0 || isThisPC;
  updateUndoButtons();
  document.getElementById('exp-toolbar').classList.toggle('has-selection', selCount > 0 && !isThisPC);

  let totalSelBytes = 0;
  let fileSelCount = 0;
  if (selCount > 0) {
    for (const it of allLoaded) {
      if (selectedPaths.has(it.path) && it.type === 'file') {
        totalSelBytes += it.size || 0;
        fileSelCount++;
      }
    }
  }
  const sizePart = fileSelCount > 0 ? ` (${formatBytes(totalSelBytes)})` : '';
  const searchNote = deepSearchResults ? (deepSearchResults.length >= 150 ? ' · first 150 matches only, type more to narrow' : ' · subfolder search') : '';
  document.getElementById('exp-status-left').textContent =
    `${visibleItems.length} item${visibleItems.length === 1 ? '' : 's'}${selCount > 0 ? ` · ${selCount} selected${sizePart}` : ''}${searchNote}`;
}

// ==================== INLINE F2 RENAME ====================
function startInlineRename(targetPath) {
  if (!targetPath || targetPath === 'This PC' || isInlineRenaming) return;
  const el = document.querySelector(`[data-exp-path="${CSS.escape(targetPath)}"]`);
  if (!el) return;
  const nameSpan = el.querySelector('.item-name-label');
  if (!nameSpan) return;

  isInlineRenaming = true;
  const originalName = baseName(targetPath);
  const itemType = el.dataset.expType;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'inline-rename-input';
  input.value = originalName;
  input.onclick = (e) => e.stopPropagation();
  input.ondblclick = (e) => e.stopPropagation();

  nameSpan.style.display = 'none';
  nameSpan.parentNode.insertBefore(input, nameSpan.nextSibling);
  input.focus();

  const dotIdx = itemType === 'file' ? originalName.lastIndexOf('.') : -1;
  if (dotIdx > 0) input.setSelectionRange(0, dotIdx);
  else input.select();

  let finished = false;
  async function commit(save) {
    if (finished) return;
    finished = true;
    isInlineRenaming = false;
    const nextName = input.value.trim();
    input.remove();
    nameSpan.style.display = '';

    if (!save || !nextName || nextName === originalName) return;
    const res = await window.windeck.renameItem(targetPath, nextName);
    if (!res.ok) { showToast(`Rename failed: ${esc(res.error)}`); return; }
    pushUndo({ kind: 'rename', oldPath: targetPath, newPath: res.newPath });
    updatePinsForRename(targetPath, res.newPath);
    await loadCurrentDirectory();
    selectOnlyPath(res.newPath, true);
    showToast(`Renamed to <strong>${esc(nextName)}</strong>`, { undoable: true });
  }

  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  input.addEventListener('blur', () => commit(true));
}

// ==================== NEW FILE / FOLDER & ZIP / UNZIP OPERATIONS ====================
async function createNewFolderInline() {
  const curDir = getActiveTab().path;
  if (!curDir || curDir === 'This PC') return;
  const res = await window.windeck.createFolder(curDir, 'New Folder');
  if (!res.ok) { showToast(`Error: ${esc(res.error)}`); return; }
  pushUndo({ kind: 'create', path: res.path, isFile: false });
  await loadCurrentDirectory();
  selectOnlyPath(res.path, true);
  startInlineRename(res.path);
}

async function createNewFileInline(defaultName = 'New Text Document.txt') {
  const curDir = getActiveTab().path;
  if (!curDir || curDir === 'This PC') return;
  const res = await window.windeck.createFile(curDir, defaultName);
  if (!res.ok) { showToast(`Error: ${esc(res.error)}`); return; }
  pushUndo({ kind: 'create', path: res.path, isFile: true });
  await loadCurrentDirectory();
  selectOnlyPath(res.path, true);
  startInlineRename(res.path);
}

function openNewCustomFileModal() {
  const curDir = getActiveTab().path;
  if (!curDir || curDir === 'This PC') return;
  openModal({
    title: 'Create New File',
    confirmLabel: 'Create File',
    bodyHtml: `
      <div>
        <label class="field-label">File Name (include any extension)</label>
        <input id="inp-custom-file" class="text-input" type="text" value="notes.txt" placeholder="e.g. script.jsx, notes.md, index.html, data.json" />
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;">
        <button type="button" data-tpl="notes.txt" class="btn">.txt</button>
        <button type="button" data-tpl="README.md" class="btn">.md</button>
        <button type="button" data-tpl="data.json" class="btn">.json</button>
        <button type="button" data-tpl="script.jsx" class="btn">.jsx</button>
        <button type="button" data-tpl="index.html" class="btn">.html</button>
        <button type="button" data-tpl="sheet.csv" class="btn">.csv</button>
      </div>
    `,
    onConfirm: async () => {
      const name = document.getElementById('inp-custom-file').value.trim();
      if (!name) return false;
      const res = await window.windeck.createFile(curDir, name);
      if (!res.ok) { showToast(`Error: ${esc(res.error)}`); return false; }
      pushUndo({ kind: 'create', path: res.path, isFile: true });
      await loadCurrentDirectory();
      selectOnlyPath(res.path, true);
      showToast(`Created file <strong>${esc(res.name)}</strong>`, { undoable: true });
    },
  });
  document.querySelectorAll('[data-tpl]').forEach((b) => {
    b.onclick = () => {
      const inp = document.getElementById('inp-custom-file');
      inp.value = b.dataset.tpl;
      inp.focus();
      const dot = inp.value.lastIndexOf('.');
      if (dot > 0) inp.setSelectionRange(0, dot);
    };
  });
}

async function compressSelectedToZip() {
  const paths = Array.from(selectedPaths);
  const curDir = getActiveTab().path;
  if (paths.length === 0 || !curDir || curDir === 'This PC') return;
  showToast(`Compressing ${paths.length} item${paths.length === 1 ? '' : 's'} to ZIP...`);
  const res = await window.windeck.zipItems(paths, curDir);
  if (!res.ok) { showToast(`Zip failed: ${esc(res.error)}`); return; }
  await loadCurrentDirectory();
  selectOnlyPath(res.zipPath, true);
  showToast(`Created <strong>${esc(res.name)}</strong>`);
}

async function extractArchive(archivePath, mode = 'folder') {
  if (!archivePath) return;
  showToast(`Extracting <strong>${esc(baseName(archivePath))}</strong>...`);
  const res = await window.windeck.unzipItem(archivePath, mode);
  if (!res.ok) { showToast(`Extract failed: ${esc(res.error)}`); return; }
  await loadCurrentDirectory();
  if (mode === 'folder' && res.destDir) selectOnlyPath(res.destDir, true);
  showToast(`Extracted to <strong>${esc(baseName(res.destDir))}</strong>`);
}

// ==================== SINGLE-CLICK SIDE PREVIEW PANEL & QUICKLOOK ====================
async function updateSidePreview(targetPath) {
  currentPreviewPath = targetPath;
  const body = document.getElementById('preview-pane-body');
  if (!state.settings.previewOpen) return;

  if (!targetPath || targetPath === 'This PC') {
    body.innerHTML = `<div class="preview-empty">
      <svg width="34" height="34" style="opacity:0.4;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 15-5-5L5 21"/></svg>
      <div style="font-weight:600;color:var(--fg);">Click any file to preview</div>
      <div style="font-size:12px;">Images, PDFs, Videos, Audio, Code &amp; Metadata.<br/>Press <span class="kbd">Space</span> for fullscreen QuickLook.</div>
    </div>`;
    return;
  }

  const reqId = ++previewReqSeq;
  const info = await window.windeck.getPreview(targetPath);
  if (reqId !== previewReqSeq) return;
  if (!info || !info.ok) {
    body.innerHTML = '<div class="preview-empty"><div>Preview unavailable.</div></div>';
    return;
  }

  let stageHtml = '';
  const vBump = mediaVersionBump[targetPath.toLowerCase()] || '';
  const mediaUrl = window.windeck.mediaUrl(targetPath, vBump);
  const thumb256 = window.windeck.thumbUrl(targetPath, 256, vBump);
  const extLow = (info.ext || '').toLowerCase();
  const isArchive = info.kind !== 'folder' && ARCHIVE_EXTS.has(extLow);
  const isRotatableImg = info.kind === 'image' && ROTATABLE_IMG_EXTS.has(extLow);
  const isWallpaperImg = info.kind === 'image' && WALLPAPER_EXTS.has(extLow);

  if (info.kind === 'image') {
    stageHtml = `<div class="preview-stage"><img id="pv-img-el" class="preview-img" src="${esc(mediaUrl)}" alt="" title="Click for QuickLook" /></div>`;
  } else if (info.kind === 'pdf') {
    stageHtml = `<div class="preview-stage pdf-stage"><iframe class="preview-pdf" src="${esc(mediaUrl)}#toolbar=1&navpanes=0&view=FitH"></iframe></div>`;
  } else if (info.kind === 'video') {
    stageHtml = `<div class="preview-stage" id="pv-video-stage"><video id="pv-video-el" class="preview-video" controls playsinline preload="metadata" src="${esc(mediaUrl)}"></video></div>`;
  } else if (info.kind === 'audio') {
    stageHtml = `<div class="preview-stage"><div class="preview-audio-wrap">
      <svg width="42" height="42" style="color:#8b5cf6;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
      <audio controls preload="metadata" src="${esc(mediaUrl)}"></audio>
    </div></div>`;
  } else if (info.kind === 'text') {
    stageHtml = `<div class="preview-stage" style="align-items:stretch;justify-content:flex-start;"><pre class="preview-code">${esc(info.text)}${info.truncated ? '\n\n… (truncated)' : ''}</pre></div>`;
  } else if (info.kind === 'folder') {
    const fsStats = info.folderStats || { folders: 0, files: 0, previewNames: [] };
    stageHtml = `<div class="preview-stage" style="flex-direction:column;gap:10px;padding:14px;align-items:stretch;">
      <div style="display:flex;align-items:center;gap:12px;">
        ${svgIcon('folder', '', 40)}
        <div>
          <div style="font-weight:700;font-size:13px;">${fsStats.folders} folder${fsStats.folders === 1 ? '' : 's'} · ${fsStats.files} file${fsStats.files === 1 ? '' : 's'}</div>
          <div style="font-size:12px;color:var(--muted);">Double-click to open</div>
        </div>
      </div>
      ${fsStats.previewNames.length > 0 ? `<div style="display:flex;flex-direction:column;gap:4px;border-top:1px solid var(--border);padding-top:8px;">
        ${fsStats.previewNames.map((n) => `<div style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--fg-soft);">${svgIcon(n.isDir ? 'folder' : 'file', '', 13)}<span class="truncate">${esc(n.name)}</span></div>`).join('')}
      </div>` : '<div style="font-size:12px;color:var(--muted);">Empty folder</div>'}
    </div>`;
  } else {
    stageHtml = `<div class="preview-stage" style="flex-direction:column;gap:8px;padding:18px;">
      <img style="max-width:130px;max-height:130px;object-fit:contain;" src="${esc(thumb256)}" alt="" data-thumb-fallback="hide" />
      <div style="font-size:12px;color:var(--muted);">${(info.ext || 'File').toUpperCase()} file</div>
    </div>`;
  }

  body.innerHTML = `
    ${stageHtml}
    <div style="display:flex;gap:5px;flex-wrap:wrap;">
      <button id="pv-act-open" class="btn btn-primary" style="flex:1;justify-content:center;">${info.kind === 'folder' ? 'Open Folder' : 'Open'}</button>
      ${info.kind !== 'folder' ? '<button id="pv-act-openwith" class="btn" title="Choose another app to open this file">Open with...</button>' : ''}
      ${isArchive ? '<button id="pv-act-extract" class="btn btn-amber">Extract</button>' : ''}
    </div>
    ${(isRotatableImg || isWallpaperImg) ? `<div class="pv-mini-bar">
      ${isRotatableImg ? '<button id="pv-act-rotl" class="btn" title="Rotate 90° Left">&#8634; Left</button>' : ''}
      ${isRotatableImg ? '<button id="pv-act-rotr" class="btn" title="Rotate 90° Right">&#8635; Right</button>' : ''}
      ${isWallpaperImg ? '<button id="pv-act-wall" class="btn" title="Set as Desktop Wallpaper">Wallpaper</button>' : ''}
      <button id="pv-act-paint" class="btn" title="Edit in Paint">Paint</button>
    </div>` : ''}
    <div class="pv-mini-bar">
      <button id="pv-act-pin" class="btn">Pin</button>
      <button id="pv-act-today" class="btn btn-amber">This Week</button>
      <button id="pv-act-props" class="btn" title="Windows Properties (Alt+Enter)">Properties</button>
      <button id="pv-act-winmenu" class="btn" title="Full Windows Options (WinRAR, Adobe, 7-Zip, Defender, Send to...)">More...</button>
    </div>
    <div class="preview-meta-card" id="pv-meta-card">
      <div class="meta-row"><span class="meta-label">Name</span><span class="meta-val truncate" title="${esc(info.name)}">${esc(info.name)}</span></div>
      <div class="meta-row"><span class="meta-label">Type</span><span class="meta-val truncate" id="pv-type-val">${info.kind === 'folder' ? 'File Folder' : (info.ext || 'File').toUpperCase()}</span></div>
      ${info.kind !== 'folder' ? `<div class="meta-row"><span class="meta-label">Size</span><span class="meta-val">${formatBytes(info.size)}</span></div>` : ''}
      <div class="meta-row hidden" id="pv-dim-row"><span class="meta-label">Dimensions</span><span class="meta-val" id="pv-dim-val"></span></div>
      ${info.lineCount ? `<div class="meta-row"><span class="meta-label">Lines</span><span class="meta-val">${info.lineCount.toLocaleString()}</span></div>` : ''}
      <div id="pv-ext-rows"></div>
      ${info.birthtimeMs ? `<div class="meta-row"><span class="meta-label">Created</span><span class="meta-val">${formatDate(info.birthtimeMs)}</span></div>` : ''}
      <div class="meta-row"><span class="meta-label">Modified</span><span class="meta-val">${formatDate(info.mtimeMs)}</span></div>
      <div class="meta-row"><span class="meta-label">Path</span><span class="meta-val truncate" title="${esc(info.path)}">${esc(shortPath(info.path))}</span></div>
    </div>
  `;

  const imgEl = document.getElementById('pv-img-el');
  if (imgEl) {
    imgEl.onload = () => {
      const dimRow = document.getElementById('pv-dim-row');
      const dimVal = document.getElementById('pv-dim-val');
      if (dimRow && dimVal && imgEl.naturalWidth) {
        dimRow.classList.remove('hidden');
        const mp = ((imgEl.naturalWidth * imgEl.naturalHeight) / 1e6).toFixed(1);
        dimVal.textContent = `${imgEl.naturalWidth} × ${imgEl.naturalHeight} px${mp >= 0.5 ? ` (${mp} MP)` : ''}`;
      }
    };
    imgEl.onclick = () => openQuickLook(targetPath);
  }
  const vidEl = document.getElementById('pv-video-el');
  if (vidEl) {
    vidEl.onloadedmetadata = () => {
      const dimRow = document.getElementById('pv-dim-row');
      const dimVal = document.getElementById('pv-dim-val');
      if (dimRow && dimVal && vidEl.videoWidth) {
        dimRow.classList.remove('hidden');
        const dur = isFinite(vidEl.duration) ? ` · ${Math.round(vidEl.duration)}s` : '';
        dimVal.textContent = `${vidEl.videoWidth} × ${vidEl.videoHeight}${dur}`;
      }
    };
    vidEl.onerror = () => {
      const stage = document.getElementById('pv-video-stage');
      if (stage) {
        stage.innerHTML = `<div style="padding:18px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:8px;">
          <img style="max-width:170px;max-height:130px;border-radius:8px;" src="${esc(thumb256)}" alt="" />
          <div style="font-size:12px;color:var(--muted);">Codec not playable inline — click Open</div>
        </div>`;
      }
    };
  }

  document.getElementById('pv-act-open').onclick = () => (info.kind === 'folder' ? navigateTo(targetPath) : window.windeck.openItem(targetPath));
  const owBtn = document.getElementById('pv-act-openwith');
  if (owBtn) owBtn.onclick = () => window.windeck.openWith(targetPath);
  const exBtn = document.getElementById('pv-act-extract');
  if (exBtn) exBtn.onclick = () => extractArchive(targetPath, 'folder');
  const rotL = document.getElementById('pv-act-rotl');
  if (rotL) rotL.onclick = () => rotateImageAndRefresh(targetPath, 'left');
  const rotR = document.getElementById('pv-act-rotr');
  if (rotR) rotR.onclick = () => rotateImageAndRefresh(targetPath, 'right');
  const wallBtn = document.getElementById('pv-act-wall');
  if (wallBtn) wallBtn.onclick = () => setWallpaperAction(targetPath);
  const paintBtn = document.getElementById('pv-act-paint');
  if (paintBtn) paintBtn.onclick = () => window.windeck.editWithTool(targetPath, 'paint');
  document.getElementById('pv-act-pin').onclick = () => addPin({ path: targetPath, type: info.kind === 'folder' ? 'folder' : 'file', ext: info.ext, scope: 'permanent' });
  document.getElementById('pv-act-today').onclick = () => addPin({ path: targetPath, type: info.kind === 'folder' ? 'folder' : 'file', ext: info.ext, scope: 'today' });
  document.getElementById('pv-act-props').onclick = () => window.windeck.showProperties(targetPath);
  document.getElementById('pv-act-winmenu').onclick = () => openNativeWindowsMenu([targetPath], { bg: false });

  // Asynchronously enrich metadata card with native Windows Shell extended properties!
  if (info.kind !== 'folder') {
    window.windeck.getExtendedDetails(targetPath).then((detRes) => {
      if (reqId !== previewReqSeq || !detRes?.ok || !detRes.details) return;
      const d = detRes.details;
      const typeEl = document.getElementById('pv-type-val');
      if (typeEl && d['Item type']) typeEl.textContent = d['Item type'];

      const dimRow = document.getElementById('pv-dim-row');
      const dimVal = document.getElementById('pv-dim-val');
      if (dimRow && dimVal && dimRow.classList.contains('hidden')) {
        if (d['Dimensions']) {
          dimRow.classList.remove('hidden');
          dimVal.textContent = d['Dimensions'];
        } else if (d['Frame width'] && d['Frame height']) {
          dimRow.classList.remove('hidden');
          dimVal.textContent = `${d['Frame width']} × ${d['Frame height']}`;
        }
      }

      const extRowsEl = document.getElementById('pv-ext-rows');
      if (!extRowsEl) return;
      const order = [
        ['Length', 'Duration'],
        ['Frame rate', 'Frame rate'],
        ['Total bitrate', 'Bitrate'],
        ['Bit rate', 'Bitrate'],
        ['Bit depth', 'Bit depth'],
        ['Camera model', 'Camera'],
        ['Date taken', 'Date taken'],
        ['Contributing artists', 'Artist'],
        ['Album', 'Album'],
        ['Title', 'Title'],
        ['Authors', 'Author'],
        ['Product name', 'Product'],
        ['File version', 'Version'],
        ['Company', 'Publisher'],
      ];
      const shownLabels = new Set();
      const rows = [];
      for (const [k, label] of order) {
        if (d[k] && !shownLabels.has(label)) {
          shownLabels.add(label);
          rows.push(`<div class="meta-row"><span class="meta-label">${esc(label)}</span><span class="meta-val truncate" title="${esc(d[k])}">${esc(d[k])}</span></div>`);
        }
      }
      extRowsEl.innerHTML = rows.join('');
    }).catch(() => {});
  }
}

function renderMultiSelectionPreview() {
  if (!state.settings.previewOpen) return;
  const body = document.getElementById('preview-pane-body');
  const source = getAllLoadedEntries();
  let totalBytes = 0, folders = 0, files = 0;
  for (const it of source) {
    if (selectedPaths.has(it.path)) {
      if (it.type === 'folder') folders++;
      else { files++; totalBytes += it.size || 0; }
    }
  }
  body.innerHTML = `
    <div class="preview-stage" style="flex-direction:column;gap:6px;padding:24px;text-align:center;">
      <div style="font-size:26px;font-weight:700;color:var(--primary);">${selectedPaths.size}</div>
      <div style="font-weight:600;">Items Selected</div>
      <div style="font-size:12px;color:var(--muted);">${folders} folder${folders === 1 ? '' : 's'} · ${files} file${files === 1 ? '' : 's'}${files > 0 ? ` · ${formatBytes(totalBytes)}` : ''}</div>
    </div>
    <button id="pv-multi-zip" class="btn btn-primary" style="justify-content:center;">Compress ${selectedPaths.size} Items to ZIP</button>
    <div class="pv-mini-bar">
      <button id="pv-multi-copy" class="btn">Copy</button>
      <button id="pv-multi-cut" class="btn">Cut</button>
      <button id="pv-multi-winmenu" class="btn" title="Windows Shell Menu (WinRAR, 7-Zip, Adobe Combine...)">More...</button>
      <button id="pv-multi-del" class="btn btn-danger">Recycle</button>
    </div>
  `;
  document.getElementById('pv-multi-zip').onclick = compressSelectedToZip;
  document.getElementById('pv-multi-copy').onclick = () => copySelected('copy');
  document.getElementById('pv-multi-cut').onclick = () => copySelected('cut');
  document.getElementById('pv-multi-winmenu').onclick = () => openNativeWindowsMenu(Array.from(selectedPaths), { bg: false });
  document.getElementById('pv-multi-del').onclick = () => recycleSelected();
}

async function openQuickLook(targetPath) {
  if (!targetPath || targetPath === 'This PC') return;
  quickLookPath = targetPath;
  const info = await window.windeck.getPreview(targetPath);
  if (!info || !info.ok) return;

  document.getElementById('ql-title').textContent = info.name;
  document.getElementById('ql-meta').textContent = info.kind === 'folder' ? 'Folder' : `${(info.ext || 'File').toUpperCase()} · ${formatBytes(info.size)}`;
  document.getElementById('ql-open-with').classList.toggle('hidden', info.kind === 'folder');
  const content = document.getElementById('quicklook-content');
  const mediaUrl = window.windeck.mediaUrl(targetPath);

  if (info.kind === 'image') content.innerHTML = `<img src="${esc(mediaUrl)}" alt="" />`;
  else if (info.kind === 'pdf') content.innerHTML = `<iframe src="${esc(mediaUrl)}#toolbar=1"></iframe>`;
  else if (info.kind === 'video') content.innerHTML = `<video controls autoplay playsinline src="${esc(mediaUrl)}"></video>`;
  else if (info.kind === 'audio') {
    content.innerHTML = `<div style="width:420px;text-align:center;display:flex;flex-direction:column;gap:16px;align-items:center;">
      <svg width="56" height="56" style="color:#8b5cf6;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
      <div style="font-weight:600;">${esc(info.name)}</div>
      <audio controls autoplay style="width:100%;" src="${esc(mediaUrl)}"></audio>
    </div>`;
  } else if (info.kind === 'text') {
    content.innerHTML = `<pre>${esc(info.text)}${info.truncated ? '\n\n… (truncated)' : ''}</pre>`;
  } else {
    content.innerHTML = `<div style="text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;">
      <img style="width:160px;height:160px;object-fit:contain;" src="${esc(window.windeck.thumbUrl(targetPath, 256))}" alt="" />
      <div style="font-weight:600;font-size:15px;">${esc(info.name)}</div>
      <div style="color:var(--muted);font-size:12px;">${esc(info.path)}</div>
    </div>`;
  }
  document.getElementById('quicklook-backdrop').classList.remove('hidden');
}

function closeQuickLook() {
  const bd = document.getElementById('quicklook-backdrop');
  if (bd.classList.contains('hidden')) return;
  bd.classList.add('hidden');
  document.getElementById('quicklook-content').innerHTML = '';
  quickLookPath = null;
}

function stepQuickLook(delta) {
  if (!quickLookPath || visibleItems.length === 0) return;
  const idx = visibleItems.findIndex((x) => x.path === quickLookPath);
  if (idx < 0) return;
  const nextItem = visibleItems[(idx + delta + visibleItems.length) % visibleItems.length];
  selectOnlyPath(nextItem.path, true);
  openQuickLook(nextItem.path);
}

// ==================== PIN MANAGEMENT ====================
function addPin({ path, type, ext = '', scope = 'permanent', tabId = null }) {
  if (!path) return;
  const proj = getActiveProject();
  const targetTab = (tabId && tabId !== 'all')
    ? tabId
    : (proj.activePinTabId !== 'all' ? proj.activePinTabId : (proj.pinTabs[0]?.id || 'tab-core'));

  const existing = proj.pins.find((p) => p.path.toLowerCase() === path.toLowerCase());
  if (existing) {
    existing.scope = scope;
    existing.expiresAt = scope === 'today' ? getEndOfTodayMs() : null;
    if (tabId && tabId !== 'all') existing.tabId = tabId;
    scheduleSave(); renderAllSync();
    showToast(`Updated <strong>${esc(existing.alias || baseName(path))}</strong> &rarr; ${scope === 'today' ? 'This Week' : 'Permanent'}`);
    return;
  }

  proj.pins.unshift({
    id: uid('pin'), path, alias: '', type: type || 'folder', ext: ext || '',
    scope, tabId: targetTab, createdAt: Date.now(),
    expiresAt: scope === 'today' ? getEndOfTodayMs() : null,
  });
  pinExistsMap[path] = true;
  scheduleSave(); renderAllSync();
  const tabName = proj.pinTabs.find((t) => t.id === targetTab)?.name || 'Pins';
  showToast(`Pinned <strong>${esc(baseName(path))}</strong> &rarr; ${esc(proj.name)} / ${esc(tabName)}`);
}

function removePin(pinId) {
  const proj = getActiveProject();
  const pin = proj.pins.find((p) => p.id === pinId);
  proj.pins = proj.pins.filter((p) => p.id !== pinId);
  scheduleSave(); renderAllSync();
  if (pin) showToast(`Unpinned <strong>${esc(pin.alias || baseName(pin.path))}</strong>`);
}

function togglePinScope(pinId, forceScope = null) {
  const proj = getActiveProject();
  const pin = proj.pins.find((p) => p.id === pinId);
  if (!pin) return;
  pin.scope = forceScope || (pin.scope === 'today' ? 'permanent' : 'today');
  pin.expiresAt = pin.scope === 'today' ? getEndOfTodayMs() : null;
  scheduleSave(); renderWorkbench(); renderExplorer();
  showToast(pin.scope === 'permanent'
    ? `Kept <strong>${esc(pin.alias || baseName(pin.path))}</strong> permanently`
    : `Moved <strong>${esc(pin.alias || baseName(pin.path))}</strong> to Today`);
}

function movePinToTab(pinId, tabId) {
  const proj = getActiveProject();
  const pin = proj.pins.find((p) => p.id === pinId);
  if (!pin || tabId === 'all') return;
  pin.tabId = tabId;
  scheduleSave(); renderWorkbench();
  const tabName = proj.pinTabs.find((t) => t.id === tabId)?.name || '';
  showToast(`Moved <strong>${esc(pin.alias || baseName(pin.path))}</strong> &rarr; ${esc(tabName)}`);
}

async function openPin(pin, inNewTab = false) {
  if (pinExistsMap[pin.path] === false) { showToast(`Path missing on disk: ${esc(pin.path)}`); return; }
  if (pin.type === 'folder' || pin.type === 'drive') {
    await navigateTo(pin.path, { newTab: inNewTab, fromPin: true });
  } else {
    const dir = parentPath(pin.path);
    if (dir) await navigateTo(dir, { newTab: inNewTab, selectPath: pin.path, fromPin: true });
  }
}

async function switchProject(projectId) {
  state.activeProjectId = projectId;
  document.getElementById('project-dropdown').classList.add('hidden');
  const proj = getActiveProject();
  const tabs = ensureProjectTabs(proj);
  tabs.forEach((t) => ensureTabHistory(t));
  pinExistsMap = await window.windeck.checkPaths(proj.pins.map((p) => p.path));
  selectedPaths.clear();
  scheduleSave();
  if (state.settings.autoJumpRoot && proj.rootPath) await navigateTo(proj.rootPath);
  else {
    renderAllSync();
    await loadCurrentDirectory();
  }
  showToast(`Switched to <strong>${esc(proj.name)}</strong> (${tabs.length} tab${tabs.length === 1 ? '' : 's'} · ${proj.pins.length} pins)`);
}

// ==================== RENDERING ====================
function applyTheme() {
  document.documentElement.classList.toggle('light', state.settings.theme === 'light');
}

// The side panel shows Pins, Preview, or both. `previewOpen` stays the single source of truth for the preview.
function isSideLayout(lay = state.settings.layout || 'split') {
  return lay === 'split' || lay === 'wide-pins';
}

function getPanelVisibility() {
  const lay = state.settings.layout || 'split';
  const pv = Boolean(state.settings.previewOpen);
  const both = Boolean(state.settings.sideBoth);
  if (isSideLayout(lay)) return { pins: both || !pv, preview: pv, both: both && pv };
  if (lay === 'bottom') return { pins: true, preview: pv, both: false };
  if (lay === 'pins-only') return { pins: true, preview: false, both: false };
  return { pins: false, preview: pv, both: false };
}

function applyLayout() {
  const $ = (id) => document.getElementById(id);
  const main = $('workspace-main');
  const expZone = $('explorer-zone');
  const side = $('side-panel');
  const wb = $('pin-workbench');
  const pvPane = $('preview-pane');
  const lay = state.settings.layout || 'split';
  if (state.settings.sideBoth && isSideLayout(lay)) state.settings.previewOpen = true;
  const vis = getPanelVisibility();
  const pinsOnly = lay === 'pins-only';

  main.classList.toggle('layout-bottom', lay === 'bottom');
  document.querySelector('.exp-nav-bar').classList.toggle('hidden', pinsOnly);
  $('exp-toolbar').classList.toggle('hidden', pinsOnly);
  $('btn-exit-focus').classList.toggle('hidden', !pinsOnly);
  expZone.classList.toggle('hidden', pinsOnly);
  side.classList.toggle('hidden', !vis.pins && !vis.preview);
  side.classList.toggle('solo', pinsOnly);
  $('splitter').classList.toggle('hidden', pinsOnly || (lay === 'bottom' ? !vis.preview : !vis.pins && !vis.preview));
  $('side-switch').classList.toggle('hidden', !isSideLayout(lay));
  wb.classList.toggle('hidden', !vis.pins);
  pvPane.classList.toggle('hidden', !vis.preview);
  $('preview-splitter').classList.toggle('hidden', !vis.both);

  const w = state.settings.sidePanelWidth || 380;
  expZone.style.flex = lay === 'wide-pins' ? '0 0 36%' : '1 1 0%';
  side.style.flex = pinsOnly || lay === 'wide-pins' ? '1 1 0%' : `0 0 ${w}px`;
  pvPane.style.width = lay === 'bottom' ? `${w}px` : '';
  pvPane.style.flex = vis.both ? `0 0 ${state.settings.sideSplitPercent || 52}%` : '1 1 0%';
  wb.style.flex = '1 1 0%';

  const drawerOpen = Boolean(state.settings.sidebarDrawerOpen);
  $('sidebar-drawer').classList.toggle('hidden', !drawerOpen);
  $('btn-sidebar-toggle').classList.toggle('active', drawerOpen);
  $('places-wrap').classList.toggle('hidden', drawerOpen);

  $('btn-side-pins').classList.toggle('active', vis.pins && !vis.both);
  $('btn-side-preview').classList.toggle('active', vis.preview && !vis.both);
  $('btn-side-both').classList.toggle('active', vis.both);
  $('btn-preview-toggle').classList.toggle('btn-primary', vis.preview);
  if (!vis.preview) document.querySelectorAll('#preview-pane-body video, #preview-pane-body audio').forEach((m) => m.pause());

  document.querySelectorAll('.layout-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.layout === lay);
  });
  syncRowRight();
}

function setSidePanel(mode) {
  state.settings.sideBoth = mode === 'both';
  state.settings.previewOpen = mode !== 'pins';
  scheduleSave(); applyLayout();
  if (state.settings.previewOpen) refreshPreviewForSelection();
}

function refreshPreviewForSelection() {
  if (selectedPaths.size > 1) renderMultiSelectionPreview();
  else updateSidePreview(selectedPaths.size === 1 ? Array.from(selectedPaths)[0] : null);
}

// ---- Resizable list columns (drag a divider, or double-click it to fit the longest text) ----
const LIST_COLS = { name: [140, 1600], date: [70, 400], type: [50, 300], size: [56, 220] };
let resizingListCol = null;

function applyListColWidths() {
  const c = document.getElementById('explorer-items');
  const widths = state.settings.listColWidths || {};
  Object.keys(LIST_COLS).forEach((k) => {
    if (widths[k]) c.style.setProperty(`--lc-${k}`, `${widths[k]}px`);
    else c.style.removeProperty(`--lc-${k}`);
  });
  c.classList.toggle('lc-custom', Boolean(widths.name));
  syncRowRight();
}

function setListColWidth(key, px) {
  const [min, max] = LIST_COLS[key];
  if (!state.settings.listColWidths) state.settings.listColWidths = {};
  state.settings.listColWidths[key] = Math.max(min, Math.min(max, Math.round(px)));
}

// Name stretches to fill until the first resize; after that every column keeps its own width, like Windows Explorer
function freezeNameCol() {
  if (state.settings.listColWidths?.name) return;
  const cell = document.querySelector('.list-header [data-lc="name"]');
  if (cell) setListColWidth('name', cell.getBoundingClientRect().width);
}

function fitListCol(key) {
  const c = document.getElementById('explorer-items');
  freezeNameCol();
  c.style.setProperty(`--lc-${key}`, 'max-content');
  let w = 0;
  c.querySelectorAll(`[data-lc="${key}"]`).forEach((el) => { w = Math.max(w, el.getBoundingClientRect().width); });
  setListColWidth(key, w + 6);
  scheduleSave(); applyListColWidths();
}

// Keep the hover buttons (Path / Pin / Week) on screen when the list is wider than the window
function syncRowRight() {
  const c = document.getElementById('explorer-items');
  c.style.setProperty('--row-right', `${Math.max(0, c.scrollWidth - c.clientWidth - c.scrollLeft)}px`);
}

async function setExplorerView(viewMode) {
  const prev = state.settings.explorerView;
  state.settings.explorerView = viewMode;
  scheduleSave();
  if (viewMode === 'columns' && prev !== 'columns') {
    await loadCurrentDirectory();
  } else {
    renderExplorer();
  }
}

function renderHeader() {
  const proj = getActiveProject();
  const tabs = ensureProjectTabs(proj);
  const tabsEl = document.getElementById('explorer-tabs');
  tabsEl.innerHTML = tabs.map((t) => {
    const active = t.id === proj.activeExplorerTabId;
    return `<div data-etab="${t.id}" class="etab ${active ? 'active' : ''}" title="${esc(t.path)}">
      ${svgIcon(t.path === 'This PC' ? 'drive' : 'folder', '', 13)}
      <span class="truncate">${esc(baseName(t.path))}</span>
      ${tabs.length > 1 ? `<button data-close-etab="${t.id}" class="etab-close" title="Close tab (Ctrl+W)">&times;</button>` : ''}
    </div>`;
  }).join('');

  document.documentElement.dataset.proj = proj.color || 'blue';
  document.getElementById('active-project-dot').className = `proj-dot ${proj.color || 'blue'}`;
  document.getElementById('active-project-name').textContent = proj.name;
  document.getElementById('active-project-count').textContent = proj.pins.length;
  document.getElementById('chk-auto-jump-root').checked = Boolean(state.settings.autoJumpRoot);

  document.getElementById('project-list').innerHTML = state.projects.map((p) => {
    const active = p.id === proj.id;
    const tCnt = p.pins.filter((x) => x.scope === 'today').length;
    const pCnt = p.pins.filter((x) => x.scope === 'permanent').length;
    return `<div class="proj-item ${active ? 'active' : ''}" data-select-proj="${p.id}">
      <div style="display:flex;align-items:center;gap:9px;min-width:0;flex:1;cursor:pointer;">
        <span class="proj-dot ${p.color || 'blue'}"></span>
        <div style="min-width:0;flex:1;">
          <div style="font-weight:600;font-size:12px;" class="truncate">${esc(p.name)}</div>
          <div style="font-size:11px;color:var(--muted);">${p.pinTabs.length} tabs · ${pCnt} permanent · ${tCnt} this week</div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
        ${active ? '<span class="badge primary">Active</span>' : ''}
        ${state.projects.length > 1 ? `<button data-del-proj="${p.id}" class="icon-btn" title="Delete project" style="width:22px;height:22px;">&times;</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

function renderQuickPlacesAndDrawer() {
  const curPath = getActiveTab().path.toLowerCase();
  const keyFor = new Map(getPlaceShortcuts().map((p, i) => [p.path.toLowerCase(), `Alt+${i + 1}`]));
  keyFor.set('this pc', 'Alt+0');
  const kbd = (p) => (keyFor.has(p.toLowerCase()) ? `<kbd>${keyFor.get(p.toLowerCase())}</kbd>` : '');
  const drives = drivesList.map((d) => ({ name: `${d.label || 'Disk'} (${d.name})`, path: d.path, free: d.freeBytes > 0 ? `${formatBytes(d.freeBytes)} free` : '' }));
  const item = (p, icon, cls) => `
    <button data-nav-path="${esc(p.path)}" class="${cls} ${curPath === p.path.toLowerCase() ? 'active' : ''}" title="${esc(p.path)}">
      ${svgIcon(icon, '', 15)}<span class="nav-text"><span class="truncate">${esc(p.name)}</span>${p.free ? `<small>${esc(p.free)}</small>` : ''}</span>${kbd(p.path)}
    </button>`;
  const folderItems = (cls) => systemFolders.map((f) => item(f, 'folder', cls)).join('');
  const driveItems = (cls) => [{ name: 'This PC', path: 'This PC' }, ...drives].map((d) => item(d, 'drive', cls)).join('');

  document.getElementById('nav-system').innerHTML = folderItems('nav-item');
  document.getElementById('nav-drives').innerHTML = driveItems('nav-item');
  // Same places for when the left panel is hidden
  document.getElementById('quick-places-strip').innerHTML =
    `<div class="menu-caption">Folders</div>${folderItems('nav-item qchip')}<div class="menu-caption">Drives</div>${driveItems('nav-item qchip')}`;
}

function getPlaceShortcuts() {
  const main = ['desktop', 'downloads', 'documents', 'pictures', 'videos']
    .map((id) => systemFolders.find((f) => f.id === id)).filter(Boolean);
  return [...main, ...drivesList].slice(0, 9).map((p) => ({ name: p.name, path: p.path }));
}

const MILLER_CHEVRON_SVG = '<span class="miller-chevron"><svg width="9" height="9" viewBox="0 0 12 12" fill="currentColor"><path d="M3.5 2L9 6 3.5 10z"/></svg></span>';

// New columns open wide enough for their longest name (within reason); dragging or double-clicking overrides it
let millerWidthLocked = false;
let textMeasureCtx = null;
function autoMillerWidth(items) {
  if (!textMeasureCtx) textMeasureCtx = document.createElement('canvas').getContext('2d');
  textMeasureCtx.font = '500 12.5px "Segoe UI Variable Text", "Segoe UI", sans-serif';
  const longest = items.slice().sort((a, b) => b.name.length - a.name.length).slice(0, 12);
  const widest = longest.reduce((m, it) => Math.max(m, textMeasureCtx.measureText(it.name).width), 0);
  const now = Date.now();
  const hasPill = items.some((it) => getRecencyInfo(it, now, getDateBounds(now).startOfToday));
  return Math.max(190, Math.min(380, Math.ceil(widest) + (hasPill ? 138 : 84)));
}

function renderMillerColumnHtml(col, colIdx, pinnedMap) {
  const q = explorerSearch.trim().toLowerCase();
  const colItems = (colIdx === millerActiveColIdx && q)
    ? col.items.filter((it) => it.name.toLowerCase().includes(q))
    : col.items;
  const nextDir = millerCols[colIdx + 1]?.dirPath?.toLowerCase() || '';
  const isActiveCol = colIdx === millerActiveColIdx;
  const w = millerColWidths[col.dirPath] || (millerWidthLocked ? millerDefaultWidth : autoMillerWidth(col.items));

  return `<div class="miller-col" data-col-idx="${colIdx}" data-col-dir="${esc(col.dirPath)}" style="width:${w}px;">
    <div class="miller-col-body" data-col-body="${colIdx}" data-col-dir="${esc(col.dirPath)}">
      ${colItems.length === 0
        ? '<div class="miller-empty">Empty folder</div>'
        : colItems.map((it) => {
            const isSel = isActiveCol && selectedPaths.has(it.path);
            const isAnc = !isSel && nextDir && it.path.toLowerCase() === nextDir;
            const isFlash = flashPath && flashPath.toLowerCase() === it.path.toLowerCase();
            const isDir = it.type === 'folder' || it.type === 'drive';
            const pin = pinnedMap.get(it.path.toLowerCase());
            const rec = getRecencyInfo(it, Date.now(), getDateBounds(Date.now()).startOfToday);
            return `<div draggable="true" data-exp-path="${esc(it.path)}" data-exp-type="${it.type}" data-exp-ext="${esc(it.ext || '')}" data-miller-col="${colIdx}"
              class="miller-row ${rec ? rec.cls : ''} ${isSel ? 'selected' : isAnc ? 'ancestor-selected' : ''} ${isFlash ? 'row-flash' : ''}" title="${esc(it.name)}">
              ${itemThumbHtml(it, 'thumb-sm', 48)}
              <span class="item-name-label miller-row-name truncate">${esc(it.name)}</span>
              ${rec ? `<span class="recency-pill ${rec.tier}" style="font-size:9px;padding:0 5px;">${esc(rec.label)}</span>` : ''}
              ${pin ? `<span style="width:6px;height:6px;border-radius:999px;background:${pin.scope === 'today' ? 'var(--amber)' : 'var(--primary)'};flex-shrink:0;" title="${pin.scope === 'today' ? 'Pinned for This Week' : 'Pinned'}"></span>` : ''}
              ${isDir ? MILLER_CHEVRON_SVG : ''}
              <div class="row-pin-hover">
                <button data-quick-copy-path="${esc(it.path)}" class="quick-pin-btn" title="Copy full path">&#128203;</button>
                <button data-quick-pin="permanent" data-path="${esc(it.path)}" data-type="${it.type}" data-ext="${esc(it.ext || '')}" class="quick-pin-btn perm" title="Pin permanently">Pin</button>
                <button data-quick-pin="today" data-path="${esc(it.path)}" data-type="${it.type}" data-ext="${esc(it.ext || '')}" class="quick-pin-btn today" title="Pin for This Week">Week</button>
              </div>
            </div>`;
          }).join('')}
    </div>
    <div class="miller-resizer" data-miller-resizer="${colIdx}" title="Drag to resize · Alt+Drag all columns · Double-click to auto-fit"></div>
  </div>`;
}

async function openMillerFolderInNextCol(colIdx, folderPath, pushHistory = true) {
  const seq = ++millerLoadSeq;
  const tab = getActiveTab();
  if (pushHistory && tab.path !== folderPath) {
    const h = ensureTabHistory(tab);
    h.history = h.history.slice(0, h.idx + 1);
    h.history.push(folderPath);
    h.idx = h.history.length - 1;
    tab.path = folderPath;
    scheduleSave();
    renderHeader();
  } else {
    tab.path = folderPath;
  }

  const res = await window.windeck.listDir(folderPath, state.settings.showHidden);
  if (seq !== millerLoadSeq) return;
  const childItems = res.ok ? sortEntriesList(res.items || []) : [];

  // Trim columns after colIdx and append the new child column WITHOUT rebuilding colIdx's DOM!
  millerCols = [...millerCols.slice(0, colIdx + 1), { dirPath: res.ok ? res.path : folderPath, items: childItems }];
  currentEntries = childItems;

  const mc = document.querySelector('.miller-container');
  if (mc) {
    mc.querySelectorAll('.miller-col').forEach((el) => {
      if (parseInt(el.dataset.colIdx, 10) > colIdx) el.remove();
    });
    const proj = getActiveProject();
    const pinnedMap = new Map(proj.pins.map((p) => [p.path.toLowerCase(), p]));
    mc.insertAdjacentHTML('beforeend', renderMillerColumnHtml(millerCols[colIdx + 1], colIdx + 1, pinnedMap));
    scrollMillerToEnd(true);
  } else {
    renderExplorer();
    scrollMillerToEnd(true);
  }

  // Update breadcrumbs & quick places & selection states in-place!
  renderQuickPlacesAndDrawer();
  const crumbs = [];
  let c = tab.path;
  while (c) { crumbs.unshift(c); c = parentPath(c); }
  document.getElementById('breadcrumbs').innerHTML = crumbs.map((cp, idx) => `
    ${idx > 0 ? '<span class="crumb-sep">&rsaquo;</span>' : ''}
    <button data-crumb="${esc(cp)}" class="crumb-btn ${idx === crumbs.length - 1 ? 'current' : ''}">${esc(baseName(cp))}</button>
  `).join('');
  syncSelectionDom();
}

function trimMillerColumnsAfter(colIdx) {
  if (millerCols.length <= colIdx + 1) return;
  millerCols = millerCols.slice(0, colIdx + 1);
  const mc = document.querySelector('.miller-container');
  if (mc) {
    mc.querySelectorAll('.miller-col').forEach((el) => {
      if (parseInt(el.dataset.colIdx, 10) > colIdx) el.remove();
    });
  }
}

function renderExplorer() {
  renderQuickPlacesAndDrawer();
  const tab = getActiveTab();
  const h = ensureTabHistory(tab);
  document.getElementById('btn-back').disabled = h.idx <= 0;
  document.getElementById('btn-forward').disabled = h.idx >= h.history.length - 1;
  document.getElementById('btn-up').disabled = !parentPath(tab.path);

  const vm = state.settings.explorerView || 'details';
  document.querySelectorAll('.exp-view-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.expview === vm);
  });
  const isThisPC = tab.path === 'This PC';
  const groupBtn = document.getElementById('btn-group-date');
  const isGrouped = !isThisPC && vm !== 'columns' && isDateGroupedForPath(tab.path);
  if (groupBtn) {
    groupBtn.classList.remove('hidden');
    groupBtn.classList.toggle('btn-primary', isGrouped);
  }
  const fitBtn = document.getElementById('btn-thumb-fit');
  document.getElementById('btn-reset-columns').disabled = vm !== 'details';
  const isGalleryGrid = vm === 'xl-icons' || vm === 'lg-icons' || vm === 'md-icons';
  if (fitBtn) {
    fitBtn.classList.toggle('hidden', !isGalleryGrid);
    const isAdaptive = (state.settings.thumbFit || 'adaptive') !== 'grid';
    fitBtn.textContent = isAdaptive ? 'Auto' : 'Grid';
    fitBtn.classList.toggle('btn-primary', isAdaptive);
  }
  document.getElementById('btn-search-deep').classList.toggle('active', deepSearchMode);

  const crumbs = [];
  let c = tab.path;
  while (c) { crumbs.unshift(c); c = parentPath(c); }
  document.getElementById('breadcrumbs').innerHTML = crumbs.map((cp, idx) => `
    ${idx > 0 ? '<span class="crumb-sep">&rsaquo;</span>' : ''}
    <button data-crumb="${esc(cp)}" class="crumb-btn ${idx === crumbs.length - 1 ? 'current' : ''}">${esc(baseName(cp))}</button>
  `).join('');

  const container = document.getElementById('explorer-items');
  const proj = getActiveProject();
  const pinnedMap = new Map(proj.pins.map((p) => [p.path.toLowerCase(), p]));

  // macOS Finder Column View (Miller Columns!)
  if (vm === 'columns' && !isThisPC && !deepSearchResults) {
    container.classList.add('miller-mode');
    if (millerCols.length === 0) {
      millerCols = [{ dirPath: tab.path, items: sortEntriesList(currentEntries) }];
      millerActiveColIdx = 0;
    }
    const q = explorerSearch.trim().toLowerCase();
    const activeCol = millerCols[millerActiveColIdx] || millerCols[millerCols.length - 1];
    visibleItems = q
      ? (activeCol?.items || []).filter((it) => it.name.toLowerCase().includes(q))
      : (activeCol?.items || []);

    container.innerHTML = `<div class="miller-container">
      ${millerCols.map((col, idx) => renderMillerColumnHtml(col, idx, pinnedMap)).join('')}
    </div>`;
    updateStatusAndButtons();
    flashPath = null;
    return;
  }

  container.classList.remove('miller-mode');
  applyListColWidths();
  const q = explorerSearch.trim().toLowerCase();
  let items = deepSearchResults
    ? [...deepSearchResults]
    : currentEntries.filter((it) => !q || it.name.toLowerCase().includes(q));

  if (!isThisPC) items = sortEntriesList(items);
  visibleItems = items;
  const { sortBy = 'name', sortDir = 'asc' } = state.settings;

  const nowMs = Date.now();
  const startOfTodayMs = getDateBounds(nowMs).startOfToday;

  const renderDetailsRow = (it) => {
    const pin = pinnedMap.get(it.path.toLowerCase());
    const sel = selectedPaths.has(it.path);
    const isFlash = flashPath && flashPath.toLowerCase() === it.path.toLowerCase();
    const rec = getRecencyInfo(it, nowMs, startOfTodayMs);
    const dateText = !rec ? formatDate(it.mtimeMs)
      : rec.tier === 'hour' ? rec.label
        : (it.mtimeMs >= startOfTodayMs ? formatDate(it.mtimeMs) : 'Added today');
    return `<div draggable="true" data-exp-path="${esc(it.path)}" data-exp-type="${it.type}" data-exp-ext="${esc(it.ext || '')}"
      class="exp-row ${rec ? rec.cls : ''} ${sel ? 'selected' : ''} ${isFlash ? 'row-flash' : ''}" title="${esc(it.name)}">
      <div class="exp-row-name" data-lc="name">
        ${itemThumbHtml(it, 'thumb-sm', 48)}
        <span class="item-name-label truncate" style="font-weight:${it.type === 'folder' ? '600' : '400'};">${esc(it.name)}</span>
        ${it.relDir && it.relDir !== '.' ? `<span style="font-size:11px;color:var(--muted);flex-shrink:0;">(${esc(it.relDir)})</span>` : ''}
        ${pin ? `<span class="badge ${pin.scope === 'today' ? 'amber' : 'primary'}" style="flex-shrink:0;">${pin.scope === 'today' ? 'Week' : 'Pinned'}</span>` : ''}
      </div>
      <span class="exp-row-meta truncate ${rec ? `rec-text ${rec.tier}` : ''}" data-lc="date" title="Modified ${esc(new Date(it.mtimeMs || 0).toLocaleString())}">${esc(dateText)}</span>
      <span class="exp-row-meta truncate" data-lc="type">${it.type === 'folder' ? 'Folder' : (it.ext || 'File').toUpperCase()}</span>
      <span class="exp-row-meta truncate right" data-lc="size">${it.type === 'folder' ? '' : formatBytes(it.size)}</span>
      <div class="row-pin-hover">
        <button data-quick-copy-path="${esc(it.path)}" class="quick-pin-btn" title="Copy full path">Path</button>
        <button data-quick-pin="permanent" data-path="${esc(it.path)}" data-type="${it.type}" data-ext="${esc(it.ext || '')}" class="quick-pin-btn perm" title="Pin permanently">Pin</button>
        <button data-quick-pin="today" data-path="${esc(it.path)}" data-type="${it.type}" data-ext="${esc(it.ext || '')}" class="quick-pin-btn today" title="Pin for This Week">Week</button>
      </div>
    </div>`;
  };

  if (isThisPC) {
    container.innerHTML = `<div class="drives-grid">
      ${items.map((d) => {
        const used = Math.max(0, (d.totalBytes || 0) - (d.freeBytes || 0));
        const pct = d.totalBytes > 0 ? Math.min(100, Math.round((used / d.totalBytes) * 100)) : 0;
        return `<div class="drive-card" data-exp-path="${esc(d.path)}" data-exp-type="drive" data-exp-ext="">
          <div style="display:flex;align-items:center;gap:10px;">
            ${svgIcon('drive', '', 26)}
            <div style="min-width:0;flex:1;">
              <div style="font-weight:700;font-size:13px;" class="truncate">${esc(d.name)}</div>
              <div style="font-size:11px;color:var(--muted);">${esc(d.driveType || 'Drive')}</div>
            </div>
          </div>
          <div class="drive-bar-track"><div class="drive-bar-fill" style="width:${pct}%"></div></div>
          <div style="font-size:11px;color:var(--muted);">${formatBytes(d.freeBytes)} free of ${formatBytes(d.totalBytes)} (${pct}% used)</div>
        </div>`;
      }).join('')}
    </div>`;
  } else if (items.length === 0) {
    container.innerHTML = `<div class="empty-drop" style="margin-top:24px;">
      ${q ? (deepSearchMode ? 'No items found in subfolders.' : 'No matches here. Click <strong>Sub</strong> in search to include subfolders.') : 'This folder is empty. Right-click to create a new folder or file.'}
    </div>`;
  } else if (vm === 'details') {
    const arrow = (col) => (sortBy === col ? (sortDir === 'asc' ? ' &#9650;' : ' &#9660;') : '');
    const headerHtml = `
      <div class="list-header no-select">
        ${[['name', 'Name'], ['date', 'Date modified'], ['type', 'Type'], ['size', 'Size']].map(([k, label]) => `<div class="lh-cell" data-lc="${k}">
          <button data-sort="${k}" class="sort-col ${k === 'size' ? 'right' : ''}">${label}${arrow(k)}</button>
          <span class="lh-grip" data-list-grip="${k}" title="Drag to resize. Double-click to fit the longest text"></span>
        </div>`).join('')}
      </div>`;

    if (isGrouped) {
      const groups = groupItemsByDate(items, nowMs);
      container.innerHTML = headerHtml + `<div style="margin-top:4px;">
        ${groups.map((g) => {
          const isCol = collapsedDateGroups.has(g.name);
          return `<div class="date-group-section ${isCol ? 'collapsed' : ''}" data-date-group="${esc(g.name)}">
            <button type="button" class="date-group-head no-select" data-toggle-dgroup="${esc(g.name)}">
              <span class="date-group-chevron">&#9662;</span>
              <span>${esc(g.name)}</span>
              <span class="date-group-count">${g.items.length}</span>
              <span class="date-group-line"></span>
            </button>
            <div class="date-group-body">${g.items.map(renderDetailsRow).join('')}</div>
          </div>`;
        }).join('')}
      </div>`;
    } else {
      container.innerHTML = headerHtml + `<div style="margin-top:2px;">${items.map(renderDetailsRow).join('')}</div>`;
    }
  } else {
    const isTiles = vm === 'tiles';
    const isAdaptive = !isTiles && (state.settings.thumbFit || 'adaptive') !== 'grid';
    const hasAnyMedia = !isTiles && items.some((it) => it.type === 'file' && MEDIA_THUMB_EXTS.has((it.ext || '').toLowerCase()));
    const sizeCls = vm === 'xl-icons' ? 'grid-xl' : vm === 'lg-icons' ? 'grid-lg' : 'grid-md';
    const gridCls = isTiles
      ? 'exp-grid-tiles'
      : isAdaptive
        ? `exp-grid-adaptive ${sizeCls} ${hasAnyMedia ? '' : 'icons-only'}`
        : (vm === 'xl-icons' ? 'exp-grid-xl' : vm === 'lg-icons' ? 'exp-grid-lg' : 'exp-grid-md');
    const thumbPx = vm === 'xl-icons' ? 384 : vm === 'lg-icons' ? 256 : vm === 'md-icons' ? 192 : 96;
    const folderSvgPx = vm === 'xl-icons' ? 68 : vm === 'lg-icons' ? 54 : 42;
    const metrics = getAdaptiveMetrics(vm);

    const renderTileCard = (it) => {
      const pin = pinnedMap.get(it.path.toLowerCase());
      const sel = selectedPaths.has(it.path);
      const isFlash = flashPath && flashPath.toLowerCase() === it.path.toLowerCase();
      const extLow = (it.ext || '').toLowerCase();
      const rec = getRecencyInfo(it, nowMs, startOfTodayMs);

      if (isTiles) {
        return `<div draggable="true" data-exp-path="${esc(it.path)}" data-exp-type="${it.type}" data-exp-ext="${esc(it.ext || '')}"
          class="exp-tile tile-horiz ${rec ? rec.cls : ''} ${sel ? 'selected' : ''} ${isFlash ? 'row-flash' : ''}">
          ${itemThumbHtml(it, 'thumb-tile-md', 96)}
          <div style="width:100%;min-width:0;flex:1;">
            <div style="display:flex;align-items:center;gap:5px;">
              <div class="item-name-label truncate" style="font-weight:600;font-size:12px;" title="${esc(it.name)}">${esc(it.name)}</div>
              ${rec ? `<span class="recency-pill ${rec.tier}">${esc(rec.label)}</span>` : ''}
            </div>
            <div style="font-size:11px;color:var(--muted);">${it.type === 'folder' ? 'Folder' : `${(it.ext || 'File').toUpperCase()} · ${formatBytes(it.size)}`}</div>
          </div>
          ${pin ? `<span class="badge ${pin.scope === 'today' ? 'amber' : 'primary'}">${pin.scope === 'today' ? 'Today' : 'Pinned'}</span>` : ''}
          <div class="row-pin-hover">
            <button data-quick-copy-path="${esc(it.path)}" class="quick-pin-btn" title="Copy full path">Path</button>
            <button data-quick-pin="permanent" data-path="${esc(it.path)}" data-type="${it.type}" data-ext="${esc(it.ext || '')}" class="quick-pin-btn perm">Pin</button>
            <button data-quick-pin="today" data-path="${esc(it.path)}" data-type="${it.type}" data-ext="${esc(it.ext || '')}" class="quick-pin-btn today">Week</button>
          </div>
        </div>`;
      }

      const isMedia = it.type === 'file' && MEDIA_THUMB_EXTS.has(extLow);
      const vBump = mediaVersionBump[it.path.toLowerCase()] || '';
      const cacheKey = `${it.path.toLowerCase()}|${it.mtimeMs || 0}|${vBump}`;
      const thumbSrc = it.type === 'file' ? window.windeck.thumbUrl(it.path, thumbPx, vBump) : '';

      let tileStyle = '';
      if (isAdaptive) {
        if (isMedia) {
          const cachedAr = thumbAspectCache.get(cacheKey);
          const initW = cachedAr ? calcAdaptiveTileWidth(cachedAr, vm) : Math.round(metrics.stageH * 0.92);
          tileStyle = `style="width:${initW}px;"`;
        } else {
          tileStyle = `style="width:${metrics.iconW}px;"`;
        }
      }

      const stageContent = (it.type === 'folder' || it.type === 'drive')
        ? svgIcon(it.type, '', folderSvgPx)
        : isMedia
          ? `<img class="exp-thumb-media" decoding="async" src="${esc(thumbSrc)}" alt="" data-thumb-fallback="next" data-ar-key="${esc(cacheKey)}" data-ar-vm="${vm}" /><span style="display:none">${svgIcon('file', extLow, folderSvgPx * 0.7)}</span>`
          : `<img class="exp-thumb-icon-img" decoding="async" src="${esc(thumbSrc)}" alt="" data-thumb-fallback="next" /><span style="display:none">${svgIcon('file', extLow, folderSvgPx * 0.7)}</span>`;

      return `<div draggable="true" ${tileStyle} data-exp-path="${esc(it.path)}" data-exp-type="${it.type}" data-exp-ext="${esc(it.ext || '')}"
        class="exp-tile ${isMedia ? 'media-tile' : 'icon-tile'} ${rec ? rec.cls : ''} ${sel ? 'selected' : ''} ${isFlash ? 'row-flash' : ''}" title="${esc(it.name)}">
        <div class="exp-thumb-stage ${isMedia ? '' : 'icon-stage'}">
          ${isMedia && extLow ? `<span class="exp-thumb-badge">${esc(extLow)}</span>` : ''}
          ${rec ? `<span class="exp-thumb-recency ${rec.tier}">${esc(rec.label)}</span>` : ''}
          ${stageContent}
        </div>
        <div class="exp-tile-caption">
          <div class="item-name-label exp-tile-name" title="${esc(it.name)}">${esc(it.name)}</div>
          <div class="exp-tile-sub">
            <span>${it.type === 'folder' ? 'Folder' : (isMedia ? formatBytes(it.size) : `${(extLow || 'File').toUpperCase()} · ${formatBytes(it.size)}`)}</span>
            ${pin ? `<span class="badge ${pin.scope === 'today' ? 'amber' : 'primary'}" style="padding:0 5px;font-size:9.5px;">${pin.scope === 'today' ? 'Week' : 'Pin'}</span>` : ''}
          </div>
        </div>
        <div class="row-pin-hover">
          <button data-quick-copy-path="${esc(it.path)}" class="quick-pin-btn" title="Copy full path">Path</button>
          <button data-quick-pin="permanent" data-path="${esc(it.path)}" data-type="${it.type}" data-ext="${esc(it.ext || '')}" class="quick-pin-btn perm">Pin</button>
          <button data-quick-pin="today" data-path="${esc(it.path)}" data-type="${it.type}" data-ext="${esc(it.ext || '')}" class="quick-pin-btn today">Week</button>
        </div>
      </div>`;
    };

    if (isGrouped) {
      const groups = groupItemsByDate(items, nowMs);
      container.innerHTML = groups.map((g) => {
        const isCol = collapsedDateGroups.has(g.name);
        return `<div class="date-group-section ${isCol ? 'collapsed' : ''}" data-date-group="${esc(g.name)}">
          <button type="button" class="date-group-head no-select" data-toggle-dgroup="${esc(g.name)}">
            <span class="date-group-chevron">&#9662;</span>
            <span>${esc(g.name)}</span>
            <span class="date-group-count">${g.items.length}</span>
            <span class="date-group-line"></span>
          </button>
          <div class="date-group-body ${gridCls}" data-gallery-vm="${vm}">${g.items.map(renderTileCard).join('')}</div>
        </div>`;
      }).join('');
    } else {
      container.innerHTML = `<div class="${gridCls}" data-gallery-vm="${vm}">${items.map(renderTileCard).join('')}</div>`;
    }
    if (isAdaptive) {
      container.querySelectorAll('img[data-ar-key]').forEach((img) => {
        if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
          const ar = img.naturalWidth / img.naturalHeight;
          thumbAspectCache.set(img.dataset.arKey, ar);
          const tile = img.closest('.exp-tile');
          if (tile) tile.style.width = `${calcAdaptiveTileWidth(ar, vm)}px`;
        }
      });
    }
  }

  updateStatusAndButtons();
  syncRowRight();
  flashPath = null;
}

// ==================== CLEAN, AIRY v3 PIN WORKBENCH RENDERER ====================
function renderWorkbench() {
  const proj = getActiveProject();
  document.getElementById('wb-project-dot').className = `proj-dot ${proj.color || 'blue'}`;
  document.getElementById('wb-project-title').textContent = proj.name;
  document.getElementById('wb-footer-info').textContent = `${proj.pins.length} pin${proj.pins.length === 1 ? '' : 's'} · ${proj.pinTabs.length} tabs`;

  document.querySelectorAll('.pin-view-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.pinview === state.settings.pinView);
  });
  document.getElementById('pin-filter-select').value = pinFilter;

  // Row 2: Single-line crisp Pin Tabs (NEVER wraps!)
  const allActive = proj.activePinTabId === 'all';
  let tabsHtml = `<div data-pintab="all" class="ptab ${allActive ? 'active' : ''}">
    <span>All</span><span class="ptab-count">${proj.pins.length}</span>
  </div>`;
  tabsHtml += proj.pinTabs.map((t) => {
    const active = proj.activePinTabId === t.id;
    const cnt = proj.pins.filter((p) => p.tabId === t.id).length;
    return `<div data-pintab="${t.id}" data-drop-tab="${t.id}" class="ptab ${active ? 'active' : ''}" title="${esc(t.name)} — drop items or pins here">
      <span>${esc(t.name)}</span>
      <span class="ptab-count">${cnt}</span>
      ${proj.pinTabs.length > 1 ? `<button data-del-pintab="${t.id}" class="ptab-del" title="Delete tab">&times;</button>` : ''}
    </div>`;
  }).join('');
  document.getElementById('pin-tabs-strip').innerHTML = tabsHtml;

  const q = pinSearch.trim().toLowerCase();
  const filtered = proj.pins.filter((pin) => {
    if (proj.activePinTabId !== 'all' && pin.tabId !== proj.activePinTabId) return false;
    if (pinFilter === 'today' && pin.scope !== 'today') return false;
    if (pinFilter === 'permanent' && pin.scope !== 'permanent') return false;
    if (pinFilter === 'folder' && pin.type !== 'folder' && pin.type !== 'drive') return false;
    if (pinFilter === 'file' && pin.type !== 'file') return false;
    if (q) {
      const hay = `${pin.alias || ''} ${baseName(pin.path)} ${pin.path}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const todayPins = filtered.filter((p) => p.scope === 'today');
  const permPins = filtered.filter((p) => p.scope === 'permanent');
  const histCount = (state.expiredTodayHistory || []).length;

  // SMART COLLAPSIBLE TODAY SECTION (34px slim drop-strip when 0 items, full clean group when 1+ items!)
  const todayWrap = document.getElementById('today-wrap');
  if (pinFilter === 'permanent') {
    todayWrap.classList.add('hidden');
  } else {
    todayWrap.classList.remove('hidden');
    if (todayPins.length === 0) {
      todayWrap.innerHTML = `<div class="today-collapsed-bar no-select" data-drop-scope="today">
        <div style="display:flex;align-items:center;gap:7px;min-width:0;">
          <svg width="13" height="13" style="flex-shrink:0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          <span class="truncate"><strong>This Week (0)</strong> · Drop here for 7-day pin</span>
        </div>
        ${histCount > 0 ? `<button id="btn-expired-history" class="btn btn-ghost" style="padding:2px 7px;color:var(--amber);font-weight:600;">History (${histCount})</button>` : ''}
      </div>`;
    } else {
      todayWrap.innerHTML = `<div class="pin-group" data-drop-scope="today">
        <div class="group-head no-select">
          <span class="group-label amber">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            <span>This Week</span>
            <span id="count-today" class="badge amber">${todayPins.length}</span>
          </span>
          <div style="display:flex;align-items:center;gap:4px;">
            ${histCount > 0 ? `<button id="btn-expired-history" class="btn btn-ghost" style="padding:2px 6px;">History (${histCount})</button>` : ''}
            <button id="btn-clear-today" class="btn btn-ghost" style="padding:2px 6px;color:var(--amber);">Clear</button>
          </div>
        </div>
        <div id="pins-today-container"></div>
      </div>`;
      renderPinList(document.getElementById('pins-today-container'), todayPins, 'today', proj);
    }
  }

  // PERMANENT SECTION (Flat & Airy — NO nested boxes!)
  const permSection = document.getElementById('section-permanent');
  permSection.classList.toggle('hidden', pinFilter === 'today');
  document.getElementById('count-permanent').textContent = permPins.length;
  renderPinList(document.getElementById('pins-permanent-container'), permPins, 'permanent', proj);
}

function renderPinList(container, pins, scope, proj) {
  if (!container) return;
  if (pins.length === 0) {
    container.innerHTML = `<div class="empty-drop">
      No permanent pins in this tab yet. Drag files/folders here or hover an item in Explorer and click <strong>Pin</strong>.
    </div>`;
    return;
  }

  const tabNameMap = new Map(proj.pinTabs.map((t) => [t.id, t.name]));
  const mode = state.settings.pinView || 'icons';
  const showTabHint = proj.activePinTabId === 'all';
  const isToday = scope === 'today';

  const hoverActionButtons = (pin) => `<div class="pin-hover-actions">
    <button data-pin-act="copy-path" data-pin-id="${pin.id}" class="icon-btn" style="width:24px;height:24px;" title="Copy full path">&#128203;</button>
    <button data-pin-act="toggle-scope" data-pin-id="${pin.id}" class="icon-btn" style="width:24px;height:24px;color:var(--amber);" title="${pin.scope === 'today' ? 'Keep Forever (Permanent)' : 'Move to This Week (7 days)'}">&#9733;</button>
    <button data-pin-act="open-tab" data-pin-id="${pin.id}" class="icon-btn" style="width:24px;height:24px;" title="Open in new tab">&#8599;</button>
    <button data-pin-act="remove" data-pin-id="${pin.id}" class="icon-btn" style="width:24px;height:24px;color:var(--danger);" title="Unpin">&times;</button>
  </div>`;

  if (mode === 'icons') {
    container.innerHTML = `<div class="pins-grid-large">
      ${pins.map((pin) => {
        const title = pin.alias || baseName(pin.path);
        const missing = pinExistsMap[pin.path] === false;
        const tabName = tabNameMap.get(pin.tabId) || '';
        return `<div draggable="true" data-pin-id="${pin.id}" class="pin-card ${isToday ? 'today-card' : ''} ${missing ? 'missing' : ''}" title="${esc(pin.path)}">
          ${itemThumbHtml(pin, 'thumb-lg', 96)}
          <div style="min-width:0;flex:1;">
            <div style="font-weight:600;font-size:12.5px;line-height:1.3;" class="truncate">${esc(title)}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px;" class="truncate">${esc(shortPath(pin.path))}</div>
            ${showTabHint && tabName ? `<div style="font-size:11px;color:var(--muted);margin-top:4px;opacity:0.85;" class="truncate">${esc(tabName)}</div>` : ''}
            ${missing ? '<span class="badge danger" style="margin-top:4px;">Missing</span>' : ''}
          </div>
          ${hoverActionButtons(pin)}
        </div>`;
      }).join('')}
    </div>`;
  } else if (mode === 'compact') {
    container.innerHTML = `<div class="pins-grid-compact">
      ${pins.map((pin) => {
        const title = pin.alias || baseName(pin.path);
        const missing = pinExistsMap[pin.path] === false;
        return `<div draggable="true" data-pin-id="${pin.id}" class="pin-card compact ${isToday ? 'today-card' : ''} ${missing ? 'missing' : ''}" title="${esc(pin.path)}">
          ${itemThumbHtml(pin, 'thumb-md', 64)}
          <div style="min-width:0;flex:1;">
            <div style="font-weight:600;font-size:12px;" class="truncate">${esc(title)}</div>
            <div style="font-size:11px;color:var(--muted);" class="truncate">${esc(showTabHint ? (tabNameMap.get(pin.tabId) || '') : baseName(parentPath(pin.path) || ''))}</div>
          </div>
          <div class="pin-hover-actions">
            <button data-pin-act="copy-path" data-pin-id="${pin.id}" class="icon-btn" style="width:22px;height:22px;" title="Copy full path">&#128203;</button>
            <button data-pin-act="remove" data-pin-id="${pin.id}" class="icon-btn" style="width:22px;height:22px;color:var(--danger);" title="Unpin">&times;</button>
          </div>
        </div>`;
      }).join('')}
    </div>`;
  } else {
    // CLEAN FULL-WIDTH LIST VIEW — 100% READABLE NAMES, ZERO CRAMPED BADGES!
    container.innerHTML = `<div class="pins-list">
      ${pins.map((pin) => {
        const title = pin.alias || baseName(pin.path);
        const missing = pinExistsMap[pin.path] === false;
        const tabName = tabNameMap.get(pin.tabId) || '';
        const subLine = [shortPath(pin.path), showTabHint && tabName ? tabName : ''].filter(Boolean).join('  ·  ');
        return `<div draggable="true" data-pin-id="${pin.id}" class="pin-list-row ${isToday ? 'today-card' : ''} ${missing ? 'missing' : ''}" title="${esc(pin.path)}">
          ${itemThumbHtml(pin, 'thumb-md', 64)}
          <div class="pin-row-text">
            <div class="pin-row-title truncate">${esc(title)}${missing ? ' <span class="badge danger">Missing</span>' : ''}</div>
            <div class="pin-row-sub truncate">${esc(subLine)}</div>
          </div>
          ${hoverActionButtons(pin)}
        </div>`;
      }).join('')}
    </div>`;
  }
}

function renderAllSync() {
  applyTheme();
  applyLayout();
  renderHeader();
  renderExplorer();
  renderWorkbench();
}

// ==================== MODALS ====================
let modalConfirmFn = null;
function openModal({ title, bodyHtml, confirmLabel = 'Save', hideConfirm = false, onConfirm = null }) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  const confirmBtn = document.getElementById('modal-confirm');
  confirmBtn.textContent = confirmLabel;
  confirmBtn.classList.toggle('hidden', hideConfirm);
  modalConfirmFn = onConfirm;
  document.getElementById('modal-backdrop').classList.remove('hidden');
  const firstInput = document.querySelector('#modal-body input[type="text"]');
  if (firstInput) setTimeout(() => { firstInput.focus(); firstInput.select(); }, 30);
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
  modalConfirmFn = null;
}

document.getElementById('modal-close').onclick = closeModal;
document.getElementById('modal-cancel').onclick = closeModal;
document.getElementById('modal-backdrop').onclick = (e) => { if (e.target.id === 'modal-backdrop') closeModal(); };
document.getElementById('modal-confirm').onclick = async () => {
  if (!modalConfirmFn) { closeModal(); return; }
  const keepOpen = await modalConfirmFn();
  if (keepOpen !== false) closeModal();
};

function openShortcutsModal() {
  const rows = [
    ['Open WinDeck from ANY app (Global)', formatHotkeyLabel(state.settings.globalHotkey || 'Super+Shift+E')],
    ['Full Windows Right-Click Menu (WinRAR, Adobe, 7-Zip)', 'Shift + Right-Click or Shift + F10'],
    ['macOS Column View (Miller Columns)', 'View menu, Ctrl + 3, or Ctrl + Shift + 6'],
    ['Navigate Columns (in Cols view)', 'Left / Right Arrows (Alt+Drag divider resizes all)'],
    ['Drag-Box Multi-Selection', 'Click & drag empty space (Ctrl/Shift to add)'],
    ['Open folder / file', 'Double-Click or Enter'],
    ['Back / Forward', 'Mouse Side Buttons or Alt + Left / Right'],
    ['Preview file in Side Panel', 'Single-Click (Alt + P to toggle)'],
    ['Fullscreen QuickLook', 'Space (Left / Right arrows browse)'],
    ['Rename inline', 'F2'],
    ['Copy / Cut / Paste', 'Ctrl + C / X / V'],
    ['Desktop, Downloads, Documents, Pictures, Videos', 'Alt + 1 to Alt + 5'],
    ['Drives, in order', 'Alt + 6 to Alt + 9'],
    ['This PC', 'Alt + 0'],
    ['Open this folder in Windows Explorer', 'Alt + W'],
    ['Open this folder in RustyFiles', 'Alt + R'],
    ['Copy this folder\'s path', 'Alt + C'],
    ['Copy path of selected files', 'Ctrl + Shift + C'],
    ['Pin selected (or the open folder)', 'Alt + K'],
    ['Pin for This Week', 'Alt + Shift + K'],
    ['Switch project', 'Alt + O'],
    ['Group by date', 'Ctrl + G'],
    ['Fit a column to the longest name', 'Double-Click the divider'],
    ['Undo / Redo', 'Ctrl + Z / Ctrl + Y'],
    ['New Folder', 'Ctrl + Shift + N'],
    ['Compress to ZIP / Extract', 'Right-click selected item(s) or the ... menu'],
    ['Open with another app', 'Right-click file or Preview panel'],
    ['Move to Recycle Bin', 'Delete or Ctrl + D'],
    ['Properties', 'Alt + Enter'],
    ['Edit Address Bar', 'Alt + D, Ctrl + L, or F4'],
    ['Search (with Subfolder option)', 'Ctrl + F or F3'],
    ['New / Close / Switch Tabs', 'Ctrl + T / Ctrl + W / Ctrl + Tab'],
    ['Zoom Explorer Views', 'Ctrl + Mouse Wheel or Ctrl + Shift + 1..6'],
    ['Show / Hide Left Panel', 'Ctrl + B'],
  ];
  openModal({
    title: 'Keyboard & Mouse Shortcuts',
    hideConfirm: true,
    bodyHtml: `<div style="display:flex;flex-direction:column;gap:5px;">
      ${rows.map(([label, keys]) => `<div class="meta-row" style="padding:5px 0;border-bottom:1px solid var(--border);">
        <span>${esc(label)}</span><span class="kbd">${esc(keys)}</span>
      </div>`).join('')}
    </div>`,
  });
}

function openNewProjectModal() {
  document.getElementById('project-dropdown').classList.add('hidden');
  const curPath = getActiveTab().path;
  openModal({
    title: 'New Project Workspace',
    confirmLabel: 'Create Project',
    bodyHtml: `
      <div><label class="field-label">Project Name</label><input id="inp-proj-name" class="text-input" type="text" placeholder="e.g. Project Yula, Client Reel..." /></div>
      <div><label class="field-label">Initial Pin Tabs (comma separated)</label><input id="inp-proj-tabs" class="text-input" type="text" value="Footage, Assets, Exports" /></div>
      <div><label class="field-label">Accent Color</label>
        <div id="proj-color-picker" style="display:flex;gap:8px;">
          ${PROJECT_COLORS.map((c, idx) => `<button type="button" data-pcol="${c}" class="proj-dot ${c}" style="width:22px;height:22px;${idx === 0 ? 'outline:2px solid var(--fg);outline-offset:2px;' : 'opacity:0.65;'}"></button>`).join('')}
        </div>
      </div>
      <div style="font-size:12px;color:var(--muted);">Project root folder: <strong>${esc(curPath)}</strong></div>
    `,
    onConfirm: async () => {
      const name = document.getElementById('inp-proj-name').value.trim();
      if (!name) return false;
      const rawTabs = document.getElementById('inp-proj-tabs').value.split(',').map((s) => s.trim()).filter(Boolean);
      const tabs = (rawTabs.length ? rawTabs : ['General']).map((t) => ({ id: uid('tab'), name: t }));
      const selCol = document.querySelector('#proj-color-picker button[data-selected="1"]')?.dataset.pcol || 'blue';
      const initTab = { id: uid('etab'), path: curPath };
      const newProj = {
        id: uid('proj'),
        name,
        color: selCol,
        rootPath: curPath,
        explorerTabs: [initTab],
        activeExplorerTabId: initTab.id,
        activePinTabId: 'all',
        pinTabs: tabs,
        pins: [],
      };
      state.projects.push(newProj);
      state.activeProjectId = newProj.id;
      ensureTabHistory(initTab);
      scheduleSave(); renderAllSync(); await loadCurrentDirectory();
      showToast(`Created isolated project <strong>${esc(name)}</strong>`);
    },
  });
  const btns = document.querySelectorAll('#proj-color-picker button');
  if (btns[0]) btns[0].dataset.selected = '1';
  btns.forEach((b) => {
    b.onclick = () => {
      btns.forEach((x) => { x.style.outline = 'none'; x.style.opacity = '0.65'; x.dataset.selected = '0'; });
      b.style.outline = '2px solid var(--fg)'; b.style.outlineOffset = '2px'; b.style.opacity = '1'; b.dataset.selected = '1';
    };
  });
}

function openNewPinTabModal() {
  const proj = getActiveProject();
  openModal({
    title: `Add Pin Tab to "${proj.name}"`,
    confirmLabel: 'Add Tab',
    bodyHtml: `<div><label class="field-label">Pin Tab Name</label><input id="inp-tab-name" class="text-input" type="text" placeholder="e.g. Renders, AE Comps, Characters..." /></div>`,
    onConfirm: () => {
      const name = document.getElementById('inp-tab-name').value.trim();
      if (!name) return false;
      const nt = { id: uid('tab'), name };
      proj.pinTabs.push(nt);
      proj.activePinTabId = nt.id;
      scheduleSave(); renderAllSync();
      showToast(`Added pin tab <strong>${esc(name)}</strong>`);
    },
  });
}

function openRenamePinModal(pin) {
  openModal({
    title: 'Rename Pin Label (Alias)',
    confirmLabel: 'Save Label',
    bodyHtml: `<div><label class="field-label">Friendly label (does not rename real file on disk)</label><input id="inp-pin-alias" class="text-input" type="text" value="${esc(pin.alias || '')}" placeholder="${esc(baseName(pin.path))}" /></div>`,
    onConfirm: () => {
      pin.alias = document.getElementById('inp-pin-alias').value.trim();
      scheduleSave(); renderWorkbench();
      showToast('Updated pin label');
    },
  });
}

function openExpiredHistoryModal() {
  const hist = state.expiredTodayHistory || [];
  openModal({
    title: 'Recently Expired Temporary Pins',
    hideConfirm: true,
    bodyHtml: hist.length === 0
      ? '<div class="empty-drop">No expired temporary pins yet.</div>'
      : hist.map((item, idx) => `<div class="setting-card">
          <div style="min-width:0;flex:1;">
            <div style="font-weight:600;font-size:12px;" class="truncate">${esc(item.alias || baseName(item.path))}</div>
            <div style="font-size:11px;color:var(--muted);" class="truncate">${esc(item.path)}</div>
          </div>
          <div style="display:flex;gap:5px;flex-shrink:0;">
            <button data-restore-hist="${idx}" data-scope="today" class="btn btn-amber">This Week</button>
            <button data-restore-hist="${idx}" data-scope="permanent" class="btn btn-primary">Keep</button>
          </div>
        </div>`).join(''),
  });
  document.querySelectorAll('[data-restore-hist]').forEach((btn) => {
    btn.onclick = () => {
      const idx = parseInt(btn.dataset.restoreHist, 10);
      const item = state.expiredTodayHistory[idx];
      if (!item) return;
      addPin({ path: item.path, type: item.type, ext: item.ext, scope: btn.dataset.scope });
      state.expiredTodayHistory.splice(idx, 1);
      scheduleSave(); closeModal(); renderWorkbench();
    };
  });
}

function formatHotkeyLabel(acc) {
  if (!acc) return 'Disabled';
  return acc.replace('Super', 'Win').replace('CommandOrControl', 'Ctrl').replace(/\+/g, ' + ');
}

async function openSettingsModal() {
  await refreshDefaultStatus();
  const pathsInfo = await window.windeck.getAppPaths();
  const hkStatus = await window.windeck.getHotkeyStatus();
  const isDefaultOn = defaultStatus.registryEnabled && defaultStatus.watcherRunning;
  const curHk = hkStatus?.accelerator ?? state.settings.globalHotkey ?? 'Super+Shift+E';

  openModal({
    title: 'Settings & Default Windows Explorer',
    hideConfirm: true,
    bodyHtml: `
      <div class="setting-card ${hkStatus?.active ? 'highlight-ok' : ''}">
        <div>
          <div style="font-weight:700;font-size:13px;">Global Quick-Open Shortcut</div>
          <div style="font-size:12px;color:var(--muted);margin-top:2px;">
            Open WinDeck from anywhere (just like <strong>Win+E</strong>, without conflicting with Windows).
          </div>
          <div style="margin-top:6px;">
            <span class="badge ${hkStatus?.active ? 'success' : ''}">${hkStatus?.active ? 'Active: ' + esc(formatHotkeyLabel(curHk)) : (curHk ? 'Unavailable' : 'Off')}</span>
          </div>
        </div>
        <select id="sel-global-hotkey" class="filter-select" style="height:30px;padding:0 8px;font-size:12px;">
          <option value="Super+Shift+E" ${curHk === 'Super+Shift+E' ? 'selected' : ''}>Win + Shift + E</option>
          <option value="Super+Alt+E" ${curHk === 'Super+Alt+E' ? 'selected' : ''}>Win + Alt + E</option>
          <option value="CommandOrControl+Alt+E" ${curHk === 'CommandOrControl+Alt+E' ? 'selected' : ''}>Ctrl + Alt + E</option>
          <option value="Alt+Shift+E" ${curHk === 'Alt+Shift+E' ? 'selected' : ''}>Alt + Shift + E</option>
          <option value="" ${!curHk ? 'selected' : ''}>Disabled</option>
        </select>
      </div>
      <div class="setting-card">
        <div>
          <div style="font-weight:600;font-size:12px;">Start Quietly at Windows Sign-In</div>
          <div style="font-size:12px;color:var(--muted);">Keeps <strong>${esc(formatHotkeyLabel(curHk))}</strong> ready immediately after reboot</div>
        </div>
        <input id="chk-startup-login" type="checkbox" ${hkStatus?.openAtLogin ? 'checked' : ''} />
      </div>
      <div class="setting-card ${isDefaultOn ? 'highlight-ok' : ''}">
        <div>
          <div style="font-weight:700;font-size:13px;">Default Windows File Explorer</div>
          <div style="font-size:12px;color:var(--muted);margin-top:2px;">
            Folders opened by other apps (Chrome <strong>Show in folder</strong>, After Effects <strong>Reveal in Explorer</strong>) open in WinDeck. Windows Explorer that you open yourself stays as it is.
          </div>
          <div style="display:flex;gap:5px;margin-top:7px;flex-wrap:wrap;">
            <span class="badge ${defaultStatus.registryEnabled ? 'success' : ''}">Folders: ${defaultStatus.registryEnabled ? 'ON' : 'OFF'}</span>
            <span class="badge ${defaultStatus.watcherRunning ? 'success' : ''}">Watcher: ${defaultStatus.watcherRunning ? 'ON' : 'OFF'}</span>
            <span class="badge ${defaultStatus.desktopRestoreExists ? 'success' : ''}">Desktop Restore: ${defaultStatus.desktopRestoreExists ? 'Ready' : 'Off'}</span>
          </div>
        </div>
        <button id="btn-toggle-default" class="btn ${isDefaultOn ? 'btn-danger' : 'btn-primary'}">
          ${isDefaultOn ? 'Restore Default' : 'Set as Default'}
        </button>
      </div>
      <div class="setting-card">
        <div><div style="font-weight:600;font-size:12px;">Appearance Theme</div><div style="font-size:12px;color:var(--muted);">Dark or Light Fluent mode</div></div>
        <button id="btn-toggle-theme" class="btn">${state.settings.theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}</button>
      </div>
      <div class="setting-card">
        <div>
          <div style="font-weight:600;font-size:12px;">Right-Click Context Menu</div>
          <div style="font-size:12px;color:var(--muted);">Modern menu includes "Show more options" · Shift+Right-Click always opens full Windows menu (WinRAR, Adobe, 7-Zip, Defender)</div>
        </div>
        <button id="btn-toggle-ctxmode" class="btn">${state.settings.contextMenuMode === 'windows' ? 'Full Windows' : 'WinDeck Modern'}</button>
      </div>
      <div class="setting-card">
        <div>
          <div style="font-weight:600;font-size:12px;">Highlight Recent Files (&lt;1 Hour &amp; Today)</div>
          <div style="font-size:12px;color:var(--muted);">Green highlight for files created/edited in the last 1 hour, amber for Today</div>
        </div>
        <input id="chk-highlight-recent" type="checkbox" ${state.settings.highlightRecent !== false ? 'checked' : ''} />
      </div>
      <div class="setting-card">
        <div><div style="font-weight:600;font-size:12px;">Show Hidden Files &amp; Folders</div><div style="font-size:12px;color:var(--muted);">Show dotfiles and hidden items</div></div>
        <input id="chk-show-hidden" type="checkbox" ${state.settings.showHidden ? 'checked' : ''} />
      </div>
      <div class="setting-card">
        <div><div style="font-weight:600;font-size:12px;">Keep Running in System Tray on Close</div><div style="font-size:12px;color:var(--muted);">Instant ~20ms open on Win+E &amp; After Effects</div></div>
        <input id="chk-min-tray" type="checkbox" ${state.settings.minimizeToTray ? 'checked' : ''} />
      </div>
      <div class="setting-card">
        <div><div style="font-weight:600;font-size:12px;">Emergency Recovery &amp; Classic Bypass</div><div style="font-size:12px;color:var(--muted);">Desktop: <code>${esc(baseName(pathsInfo.desktopRestore))}</code></div></div>
        <button id="btn-open-classic" class="btn">Classic Explorer</button>
      </div>
    `,
  });

  document.getElementById('sel-global-hotkey').onchange = async (e) => {
    const val = e.target.value;
    const res = await window.windeck.setGlobalHotkey(val);
    state.settings.globalHotkey = val;
    showToast(val
      ? (res.active ? `Global shortcut set to <strong>${esc(formatHotkeyLabel(val))}</strong>` : `Could not register ${esc(formatHotkeyLabel(val))} (try another)`)
      : 'Global shortcut disabled');
    openSettingsModal();
  };
  document.getElementById('chk-startup-login').onchange = async (e) => {
    const res = await window.windeck.setStartupEnabled(e.target.checked);
    showToast(res.ok ? (e.target.checked ? 'WinDeck will stay ready in tray at Windows startup' : 'Removed from Windows startup') : 'Could not update startup setting');
  };
  document.getElementById('btn-toggle-default').onclick = async () => {
    const btn = document.getElementById('btn-toggle-default');
    btn.disabled = true;
    btn.textContent = isDefaultOn ? 'Restoring...' : 'Enabling...';
    const res = isDefaultOn ? await window.windeck.disableDefaultExplorer() : await window.windeck.enableDefaultExplorer();
    await refreshDefaultStatus();
    showToast(res.ok ? (isDefaultOn ? 'Restored Windows File Explorer' : 'WinDeck is now Default File Explorer') : `Error: ${esc(res.error)}`);
    openSettingsModal();
  };
  document.getElementById('btn-toggle-theme').onclick = () => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    scheduleSave(); applyTheme(); openSettingsModal();
  };
  document.getElementById('btn-toggle-ctxmode').onclick = () => {
    state.settings.contextMenuMode = state.settings.contextMenuMode === 'windows' ? 'modern' : 'windows';
    scheduleSave(); openSettingsModal();
    showToast(state.settings.contextMenuMode === 'windows'
      ? 'Right-click will open Full Windows Shell Menu directly'
      : 'Right-click will open WinDeck Modern Menu (with Show more options)');
  };
  document.getElementById('chk-highlight-recent').onchange = (e) => {
    state.settings.highlightRecent = e.target.checked; scheduleSave(); renderExplorer();
  };
  document.getElementById('chk-show-hidden').onchange = async (e) => {
    state.settings.showHidden = e.target.checked; scheduleSave(); await loadCurrentDirectory();
  };
  document.getElementById('chk-min-tray').onchange = (e) => {
    state.settings.minimizeToTray = e.target.checked; scheduleSave();
  };
  document.getElementById('btn-open-classic').onclick = () => {
    window.windeck.openClassicExplorer(getActiveTab().path, false);
    closeModal();
    showToast('Opened Classic Windows Explorer (bypassed for 5s)');
  };
}

// ==================== CLIPBOARD & RECYCLE ====================
async function copySelected(mode = 'copy') {
  const paths = Array.from(selectedPaths);
  if (paths.length === 0) return;
  const res = await window.windeck.setClipboardFiles(mode, paths);
  if (res.ok) showToast(`${mode === 'cut' ? 'Cut' : 'Copied'} ${paths.length} item${paths.length > 1 ? 's' : ''}`);
}

async function pasteHere() {
  const destDir = getActiveTab().path;
  if (!destDir || destDir === 'This PC') return;
  const res = await window.windeck.pasteInto(destDir);
  if (!res.ok) { showToast(esc(res.error || 'Nothing to paste')); return; }
  if (res.ops?.length > 0) pushUndo({ kind: res.mode === 'cut' ? 'move' : 'copy', ops: res.ops });
  await loadCurrentDirectory();
  showToast(`${res.mode === 'cut' ? 'Moved' : 'Pasted'} ${res.count} item(s)`, { undoable: true });
}

async function recycleSelected() {
  const paths = Array.from(selectedPaths);
  if (paths.length === 0) return;
  const res = await window.windeck.trashItems(paths);
  selectedPaths.clear();
  await loadCurrentDirectory();
  updateSidePreview(null);
  showToast(`Moved ${res.trashed} item${res.trashed === 1 ? '' : 's'} to Windows Recycle Bin`);
}

// ==================== NATIVE FILE ACTIONS & CONTEXT MENU ENGINE ====================
const CTX_ICONS = {
  open: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
  openWith: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h7M17.5 14v7"/></svg>',
  eye: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
  tab: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="12" y1="12" x2="12" y2="17"/><line x1="9.5" y1="14.5" x2="14.5" y2="14.5"/></svg>',
  paint: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18.37 2.63 14 7l-1.59-1.59a2 2 0 0 0-2.82 0L8 7l9 9 1.59-1.59a2 2 0 0 0 0-2.82L17 10l4.37-4.37a2.12 2.12 0 1 0-3-3Z"/><path d="M9 8c-2 3-4 3.5-7 4l8 10c2-1 6-5 6-7"/></svg>',
  wallpaper: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/><circle cx="8" cy="8" r="1.5"/><path d="m22 13-5-4-7 6"/></svg>',
  rotRight: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>',
  rotLeft: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
  notepad: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
  print: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
  zip: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/></svg>',
  copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  link: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
  path: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>',
  props: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  winMore: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 15 15 9"/><path d="M10 9h5v5"/></svg>',
  folderNew: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/><line x1="12" y1="10" x2="12" y2="16"/><line x1="9" y1="13" x2="15" y2="13"/></svg>',
  fileNew: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/></svg>',
  paste: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>',
  pin: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
  clock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  terminal: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
  explorer: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
  app: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M9 12h6M12 9v6"/></svg>',
  chevron: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="9 18 15 12 9 6"/></svg>',
};

async function openNativeWindowsMenu(paths, opts = {}) {
  hideCtx();
  const valid = (Array.isArray(paths) ? paths : [paths]).filter((p) => p && p !== 'This PC');
  if (valid.length === 0) return;
  const res = await window.windeck.nativeContextMenu(valid, opts);
  if (res?.action === 'rename' && valid.length === 1) {
    startInlineRename(valid[0]);
    return;
  }
  if (res?.invoked) {
    setTimeout(() => { loadCurrentDirectory(); }, 320);
  }
}

async function rotateImageAndRefresh(fullPath, direction = 'right') {
  const res = await window.windeck.rotateImage(fullPath, direction);
  if (!res.ok) {
    showToast(`Rotate failed: ${esc(res.error || 'Unsupported format')}`);
    return;
  }
  mediaVersionBump[fullPath.toLowerCase()] = String(Date.now());
  await loadCurrentDirectory();
  if (currentPreviewPath && currentPreviewPath.toLowerCase() === fullPath.toLowerCase()) {
    updateSidePreview(fullPath);
  }
  showToast(`Rotated ${direction === 'left' ? 'left 90°' : 'right 90°'}`);
}

async function setWallpaperAction(fullPath) {
  const res = await window.windeck.setWallpaper(fullPath);
  showToast(res.ok ? 'Desktop wallpaper updated!' : `Could not set wallpaper: ${esc(res.error || '')}`);
}

async function duplicateSelected() {
  const paths = Array.from(selectedPaths);
  if (paths.length === 0) return;
  const destDir = parentPath(paths[0]) || getActiveTab().path;
  if (!destDir || destDir === 'This PC') return;
  const res = await window.windeck.transferItems(paths, destDir, 'copy');
  if (res.ok && res.count > 0) {
    pushUndo({ kind: 'copy', ops: res.ops });
    await loadCurrentDirectory();
    showToast(`Duplicated ${res.count} item${res.count > 1 ? 's' : ''}`, { undoable: true });
  }
}

async function createShortcutAction(targetPath) {
  const res = await window.windeck.createShortcut(targetPath);
  if (res.ok) {
    await loadCurrentDirectory();
    showToast(`Created shortcut <strong>${esc(res.name)}</strong>`);
  } else {
    showToast(`Shortcut failed: ${esc(res.error || '')}`);
  }
}

// ==================== CONTEXT MENU + CASCADING SUBMENU ====================
const ctxEl = document.getElementById('context-menu');
const ctxSubEl = document.getElementById('context-submenu');
let ctxSubCloseTimer = null;

function hideCtxSub() {
  clearTimeout(ctxSubCloseTimer);
  ctxSubEl.classList.add('hidden');
  ctxEl.querySelectorAll('.ctx-item.sub-open').forEach((el) => el.classList.remove('sub-open'));
}

function hideCtx() {
  hideCtxSub();
  ctxEl.classList.add('hidden');
}

ctxSubEl.addEventListener('mouseenter', () => clearTimeout(ctxSubCloseTimer));
ctxSubEl.addEventListener('mouseleave', () => {
  ctxSubCloseTimer = setTimeout(hideCtxSub, 220);
});

async function openSubmenuForItem(anchorBtn, item) {
  clearTimeout(ctxSubCloseTimer);
  ctxEl.querySelectorAll('.ctx-item.sub-open').forEach((el) => el.classList.remove('sub-open'));
  anchorBtn.classList.add('sub-open');

  const anchorRect = anchorBtn.getBoundingClientRect();
  const renderSubItems = (subList) => {
    ctxSubEl.innerHTML = subList.map((si) => {
      if (si.divider) return '<div class="ctx-divider"></div>';
      if (si.header) return `<div class="ctx-header truncate">${esc(si.header)}</div>`;
      return `<button class="ctx-item ${si.danger ? 'danger' : ''}">
        <span class="ctx-item-left">${si.icon ? `<span class="ctx-item-icon">${si.icon}</span>` : ''}<span class="truncate">${esc(si.label)}</span></span>
        ${si.badge ? `<span class="ctx-item-badge">${esc(si.badge)}</span>` : ''}
      </button>`;
    }).join('');

    const actionable = subList.filter((i) => !i.divider && !i.header);
    ctxSubEl.querySelectorAll('.ctx-item').forEach((b, idx) => {
      b.onclick = () => { hideCtx(); actionable[idx].action(); };
    });

    ctxSubEl.classList.remove('hidden');
    const sr = ctxSubEl.getBoundingClientRect();
    let left = anchorRect.right + 4;
    if (left + sr.width > window.innerWidth - 8) left = Math.max(8, anchorRect.left - sr.width - 4);
    let top = anchorRect.top - 5;
    if (top + sr.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - sr.height - 8);
    ctxSubEl.style.left = `${left}px`;
    ctxSubEl.style.top = `${top}px`;
  };

  if (typeof item.loadSubmenu === 'function') {
    if (!item._cachedSub) {
      renderSubItems([{ header: 'Loading apps...' }]);
      item._cachedSub = await item.loadSubmenu();
    }
    if (ctxEl.classList.contains('hidden')) return;
    renderSubItems(item._cachedSub);
  } else if (Array.isArray(item.submenu)) {
    renderSubItems(item.submenu);
  }
}

function showCtx(x, y, items, quickBar = null) {
  hideCtxSub();
  let html = '';
  if (quickBar && quickBar.length > 0) {
    html += `<div class="ctx-icon-bar">${quickBar.map((b, i) => `
      <button class="ctx-icon-btn ${b.cls || ''}" data-ctx-qb="${i}" title="${esc(b.title)}">${b.svg}<span>${esc(b.shortLabel || '')}</span></button>
    `).join('')}</div>`;
  }
  html += items.map((it) => {
    if (it.divider) return '<div class="ctx-divider"></div>';
    if (it.header) return `<div class="ctx-header truncate">${esc(it.header)}</div>`;
    const hasSub = Boolean(it.submenu || it.loadSubmenu);
    const rightPart = hasSub
      ? `<span class="ctx-item-badge">${CTX_ICONS.chevron}</span>`
      : (it.badge ? `<span class="ctx-item-badge">${esc(it.badge)}</span>` : '');
    return `<button class="ctx-item ${it.danger ? 'danger' : ''} ${it.cls || ''} ${hasSub ? 'has-sub' : ''}">
      <span class="ctx-item-left">
        ${it.icon ? `<span class="ctx-item-icon">${it.icon}</span>` : ''}
        <span class="truncate">${esc(it.label)}</span>
      </span>
      ${rightPart}
    </button>`;
  }).join('');
  ctxEl.innerHTML = html;

  if (quickBar) {
    ctxEl.querySelectorAll('[data-ctx-qb]').forEach((btn) => {
      const idx = parseInt(btn.dataset.ctxQb, 10);
      btn.onclick = () => { hideCtx(); quickBar[idx].action(); };
    });
  }
  const actionable = items.filter((i) => !i.divider && !i.header);
  ctxEl.querySelectorAll('.ctx-item').forEach((btn, idx) => {
    const item = actionable[idx];
    const hasSub = Boolean(item.submenu || item.loadSubmenu);
    if (hasSub) {
      btn.addEventListener('mouseenter', () => openSubmenuForItem(btn, item));
      btn.onclick = () => {
        if (item.action) { hideCtx(); item.action(); }
        else openSubmenuForItem(btn, item);
      };
    } else {
      btn.addEventListener('mouseenter', () => {
        ctxSubCloseTimer = setTimeout(hideCtxSub, 140);
      });
      btn.onclick = () => { hideCtx(); item.action(); };
    }
  });

  ctxEl.classList.remove('hidden');
  const rect = ctxEl.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 10));
  const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 10));
  ctxEl.style.left = `${left}px`;
  ctxEl.style.top = `${top}px`;
}

// CSP-safe thumbnail load (Adaptive per-file aspect ratio!) & error fallback handlers
document.addEventListener('load', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || !img.dataset.arKey) return;
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    const ar = img.naturalWidth / img.naturalHeight;
    thumbAspectCache.set(img.dataset.arKey, ar);
    const grid = img.closest('.exp-grid-adaptive');
    const tile = img.closest('.exp-tile');
    if (grid && tile) {
      const vm = img.dataset.arVm || state.settings.explorerView || 'xl-icons';
      tile.style.width = `${calcAdaptiveTileWidth(ar, vm)}px`;
    }
  }
}, true);

document.addEventListener('error', (e) => {
  const img = e.target;
  if (!img || img.tagName !== 'IMG' || !img.dataset.thumbFallback) return;
  img.style.display = 'none';
  if (img.dataset.thumbFallback === 'next' && img.nextElementSibling) {
    img.nextElementSibling.style.display = 'inline-flex';
  }
}, true);

// ==================== GLOBAL EVENTS ====================
function closeMenus() {
  document.querySelectorAll('.dropdown').forEach((d) => d.classList.add('hidden'));
}

document.addEventListener('click', async (e) => {
  if (!e.target.closest('#project-switcher-wrap')) document.getElementById('project-dropdown').classList.add('hidden');
  if (!e.target.closest('#new-menu-wrap')) document.getElementById('new-dropdown').classList.add('hidden');
  if (!e.target.closest('#context-menu') && !e.target.closest('#context-submenu')) hideCtx();
  const inMenu = e.target.closest('.menu-wrap');
  document.querySelectorAll('.menu-wrap > .dropdown[data-autoclose]').forEach((d) => { if (d.parentElement !== inMenu) d.classList.add('hidden'); });
  const menuBtn = e.target.closest('[data-menu-btn]');
  if (menuBtn) { menuBtn.parentElement.querySelector('.dropdown').classList.toggle('hidden'); return; }
  if (e.target.closest('.dropdown[data-autoclose] button')) closeMenus();

  if (e.target.closest('#btn-project-switcher')) { document.getElementById('project-dropdown').classList.toggle('hidden'); return; }
  if (e.target.closest('#btn-new-menu')) { document.getElementById('new-dropdown').classList.toggle('hidden'); return; }

  const delProj = e.target.closest('[data-del-proj]');
  if (delProj) {
    e.stopPropagation();
    const pid = delProj.dataset.delProj;
    const doomed = state.projects.find((p) => p.id === pid);
    if (!doomed || state.projects.length < 2) return;
    closeMenus();
    openModal({
      title: 'Delete this project?',
      confirmLabel: 'Delete project',
      bodyHtml: `<div><strong>${esc(doomed.name)}</strong> and its ${doomed.pins.length} pin${doomed.pins.length === 1 ? '' : 's'} and tabs will be removed from WinDeck. Your files on disk are not touched. This cannot be undone.</div>`,
      onConfirm: async () => {
        const wasActive = state.activeProjectId === pid;
        state.projects = state.projects.filter((p) => p.id !== pid);
        if (wasActive) { state.activeProjectId = state.projects[0].id; selectedPaths.clear(); }
        scheduleSave(); renderAllSync();
        if (wasActive) await loadCurrentDirectory();
        showToast('Deleted project workspace');
      },
    });
    return;
  }

  const selProj = e.target.closest('[data-select-proj]');
  if (selProj) { await switchProject(selProj.dataset.selectProj); return; }

  if (e.target.closest('#btn-new-project')) { openNewProjectModal(); return; }
  if (e.target.closest('#btn-settings')) { openSettingsModal(); return; }
  if (e.target.closest('#btn-shortcuts')) { openShortcutsModal(); return; }

  const layBtn = e.target.closest('.layout-btn');
  if (layBtn) { state.settings.layout = layBtn.dataset.layout; scheduleSave(); applyLayout(); return; }

  const evBtn = e.target.closest('.exp-view-btn');
  if (evBtn) { setExplorerView(evBtn.dataset.expview); return; }

  if (e.target.closest('#btn-group-date')) {
    const curDir = getActiveTab().path;
    if (!curDir || curDir === 'This PC') { showToast('Open a folder first to group by date'); return; }
    if (!state.settings.groupByDateFolders || typeof state.settings.groupByDateFolders !== 'object') {
      state.settings.groupByDateFolders = {};
    }
    const key = normCmpPath(curDir);
    const nextVal = !isDateGroupedForPath(curDir);
    state.settings.groupByDateFolders[key] = nextVal;
    if (nextVal && state.settings.explorerView === 'columns') {
      state.settings.explorerView = 'details';
    }
    scheduleSave();
    renderExplorer();
    showToast(nextVal ? `Grouped <strong>${esc(baseName(curDir))}</strong> by date` : `Date grouping turned off for <strong>${esc(baseName(curDir))}</strong>`);
    return;
  }

  const toggleDGroup = e.target.closest('[data-toggle-dgroup]');
  if (toggleDGroup) {
    const gName = toggleDGroup.dataset.toggleDgroup;
    if (collapsedDateGroups.has(gName)) collapsedDateGroups.delete(gName);
    else collapsedDateGroups.add(gName);
    const sec = toggleDGroup.closest('.date-group-section');
    if (sec) sec.classList.toggle('collapsed', collapsedDateGroups.has(gName));
    return;
  }

  if (e.target.closest('#btn-thumb-fit')) {
    state.settings.thumbFit = (state.settings.thumbFit || 'adaptive') === 'grid' ? 'adaptive' : 'grid';
    scheduleSave();
    renderExplorer();
    showToast(state.settings.thumbFit === 'adaptive' ? 'Gallery: Adaptive (Matches each file\'s aspect ratio)' : 'Gallery: Uniform Grid');
    return;
  }

  const pvBtn = e.target.closest('.pin-view-btn');
  if (pvBtn) { state.settings.pinView = pvBtn.dataset.pinview; scheduleSave(); renderWorkbench(); return; }

  // Explorer tabs (isolated per Project Workspace!)
  const closeTab = e.target.closest('[data-close-etab]');
  if (closeTab) {
    e.stopPropagation();
    const id = closeTab.dataset.closeEtab;
    const proj = getActiveProject();
    setProjectTabs(getProjectTabs(proj).filter((t) => t.id !== id));
    if (proj.activeExplorerTabId === id) setActiveTabId(getProjectTabs(proj)[0].id);
    scheduleSave(); renderHeader(); await loadCurrentDirectory(); return;
  }
  const etab = e.target.closest('[data-etab]');
  if (etab) {
    setActiveTabId(etab.dataset.etab);
    selectedPaths.clear(); scheduleSave(); renderHeader(); await loadCurrentDirectory(); return;
  }
  if (e.target.closest('#btn-new-tab')) { await navigateTo(getActiveTab().path, { newTab: true }); return; }

  const crumb = e.target.closest('[data-crumb]');
  if (crumb) { await navigateTo(crumb.dataset.crumb); return; }
  const nav = e.target.closest('[data-nav-path]');
  if (nav) { await navigateTo(nav.dataset.navPath); return; }

  const sortCol = e.target.closest('[data-sort]');
  if (sortCol) {
    const col = sortCol.dataset.sort;
    if (state.settings.sortBy === col) state.settings.sortDir = state.settings.sortDir === 'asc' ? 'desc' : 'asc';
    else { state.settings.sortBy = col; state.settings.sortDir = 'asc'; }
    scheduleSave(); renderExplorer(); return;
  }

  const qcopy = e.target.closest('[data-quick-copy-path]');
  if (qcopy) {
    e.stopPropagation();
    const fp = qcopy.dataset.quickCopyPath;
    if (fp) {
      window.windeck.copyText(fp);
      showToast(`Copied path: <strong>${esc(baseName(fp))}</strong>`);
    }
    return;
  }

  const qpin = e.target.closest('[data-quick-pin]');
  if (qpin) {
    e.stopPropagation();
    addPin({ path: qpin.dataset.path, type: qpin.dataset.type, ext: qpin.dataset.ext, scope: qpin.dataset.quickPin });
    return;
  }

  // Explorer item selection — IN-PLACE DOM UPDATE ONLY (supports Miller Columns + Marquee!)
  if (justFinishedMarquee) return;
  const expItem = e.target.closest('[data-exp-path]');
  if (expItem) {
    if (isInlineRenaming) return;
    const p = expItem.dataset.expPath;
    const t = expItem.dataset.expType;
    if (t === 'drive') { await navigateTo(p); return; }

    // macOS Finder Column View click behavior!
    if (expItem.dataset.millerCol !== undefined && isMillerView()) {
      const colIdx = parseInt(expItem.dataset.millerCol, 10);
      const col = millerCols[colIdx];
      if (!col) return;
      millerActiveColIdx = colIdx;
      visibleItems = col.items;

      if (e.ctrlKey) {
        if (selectedPaths.has(p)) selectedPaths.delete(p);
        else selectedPaths.add(p);
        trimMillerColumnsAfter(colIdx);
      } else if (e.shiftKey && lastClickedPath) {
        const i1 = col.items.findIndex((x) => x.path === lastClickedPath);
        const i2 = col.items.findIndex((x) => x.path === p);
        if (i1 >= 0 && i2 >= 0) {
          selectedPaths.clear();
          for (let i = Math.min(i1, i2); i <= Math.max(i1, i2); i++) selectedPaths.add(col.items[i].path);
        } else {
          selectedPaths.clear();
          selectedPaths.add(p);
        }
        trimMillerColumnsAfter(colIdx);
      } else {
        selectedPaths.clear();
        selectedPaths.add(p);
        if (t === 'folder') {
          lastClickedPath = p;
          await openMillerFolderInNextCol(colIdx, p, true);
          return;
        } else {
          trimMillerColumnsAfter(colIdx);
          const tab = getActiveTab();
          if (tab.path !== col.dirPath) {
            tab.path = col.dirPath;
            renderHeader();
            renderQuickPlacesAndDrawer();
            const crumbs = [];
            let c = tab.path;
            while (c) { crumbs.unshift(c); c = parentPath(c); }
            document.getElementById('breadcrumbs').innerHTML = crumbs.map((cp, idx) => `
              ${idx > 0 ? '<span class="crumb-sep">&rsaquo;</span>' : ''}
              <button data-crumb="${esc(cp)}" class="crumb-btn ${idx === crumbs.length - 1 ? 'current' : ''}">${esc(baseName(cp))}</button>
            `).join('');
          }
        }
      }
      lastClickedPath = p;
      syncSelectionDom();
      return;
    }

    if (e.ctrlKey) {
      if (selectedPaths.has(p)) selectedPaths.delete(p);
      else selectedPaths.add(p);
    } else if (e.shiftKey && lastClickedPath) {
      const i1 = visibleItems.findIndex((x) => x.path === lastClickedPath);
      const i2 = visibleItems.findIndex((x) => x.path === p);
      if (i1 >= 0 && i2 >= 0) {
        selectedPaths.clear();
        for (let i = Math.min(i1, i2); i <= Math.max(i1, i2); i++) selectedPaths.add(visibleItems[i].path);
      }
    } else {
      selectedPaths.clear();
      selectedPaths.add(p);
    }
    lastClickedPath = p;
    syncSelectionDom();
    return;
  }

  if (e.target.id === 'explorer-items' || e.target.classList.contains('miller-col-body')) {
    selectedPaths.clear();
    syncSelectionDom();
    return;
  }

  // Pin Tabs & Pin Workbench dynamic buttons
  const delPTab = e.target.closest('[data-del-pintab]');
  if (delPTab) {
    e.stopPropagation();
    const proj = getActiveProject();
    const tid = delPTab.dataset.delPintab;
    const fallback = proj.pinTabs.find((t) => t.id !== tid);
    if (!fallback) return;
    proj.pins.forEach((p) => { if (p.tabId === tid) p.tabId = fallback.id; });
    proj.pinTabs = proj.pinTabs.filter((t) => t.id !== tid);
    if (proj.activePinTabId === tid) proj.activePinTabId = 'all';
    scheduleSave(); renderAllSync(); showToast(`Deleted tab (pins moved to ${esc(fallback.name)})`); return;
  }
  const ptab = e.target.closest('[data-pintab]');
  if (ptab) { getActiveProject().activePinTabId = ptab.dataset.pintab; scheduleSave(); renderWorkbench(); return; }

  if (e.target.closest('#btn-add-pin-tab')) { openNewPinTabModal(); return; }
  if (e.target.closest('#btn-expired-history')) { openExpiredHistoryModal(); return; }
  if (e.target.closest('#btn-clear-today')) {
    const proj = getActiveProject();
    const cleared = proj.pins.filter((p) => p.scope === 'today' && (proj.activePinTabId === 'all' || p.tabId === proj.activePinTabId));
    cleared.forEach((p) => state.expiredTodayHistory.unshift({ ...p, projectId: proj.id, projectName: proj.name, expiredAt: Date.now() }));
    state.expiredTodayHistory = state.expiredTodayHistory.slice(0, 40);
    proj.pins = proj.pins.filter((p) => !cleared.includes(p));
    scheduleSave(); renderAllSync(); showToast(`Cleared ${cleared.length} temporary pin(s)`); return;
  }

  if (e.target.closest('#btn-copy-cur-path')) {
    e.stopPropagation();
    const curDir = getActiveTab().path;
    if (curDir && curDir !== 'This PC') {
      window.windeck.copyText(curDir);
      showToast(`Copied folder path: <strong>${esc(curDir)}</strong>`);
    }
    return;
  }

  const pinAct = e.target.closest('[data-pin-act]');
  if (pinAct) {
    e.stopPropagation();
    const id = pinAct.dataset.pinId;
    const pin = getActiveProject().pins.find((x) => x.id === id);
    if (!pin) return;
    if (pinAct.dataset.pinAct === 'copy-path') { window.windeck.copyText(pin.path); showToast(`Copied path: <strong>${esc(baseName(pin.path))}</strong>`); }
    else if (pinAct.dataset.pinAct === 'remove') removePin(id);
    else if (pinAct.dataset.pinAct === 'toggle-scope') togglePinScope(id);
    else if (pinAct.dataset.pinAct === 'open-tab') await openPin(pin, true);
    return;
  }

  const pinCard = e.target.closest('[data-pin-id]');
  if (pinCard) {
    const pin = getActiveProject().pins.find((x) => x.id === pinCard.dataset.pinId);
    if (pin) await openPin(pin, e.ctrlKey);
  }
});

// Double-click ALWAYS opens folders & files cleanly! (+ Auto-fit Miller Column Divider!)
document.addEventListener('dblclick', async (e) => {
  if (isInlineRenaming) return;

  // Double-click a Miller Column divider -> auto-fit column width to longest filename (exact macOS Finder!)
  const listGrip = e.target.closest('[data-list-grip]');
  if (listGrip) { fitListCol(listGrip.dataset.listGrip); return; }
  const mResizer = e.target.closest('[data-miller-resizer]');
  if (mResizer) {
    const colIdx = parseInt(mResizer.dataset.millerResizer, 10);
    const colEl = document.querySelector(`.miller-col[data-col-idx="${colIdx}"]`);
    const col = millerCols[colIdx];
    if (colEl && col) {
      // Measure the real text, so the longest name fits exactly
      colEl.style.width = '145px';
      let extra = 0;
      colEl.querySelectorAll('.miller-row-name').forEach((el) => { extra = Math.max(extra, el.scrollWidth - el.clientWidth); });
      const fitted = Math.max(170, Math.min(1000, colEl.offsetWidth + extra + 4));
      millerColWidths[col.dirPath] = fitted;
      colEl.style.width = `${fitted}px`;
      colEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    return;
  }

  const expItem = e.target.closest('[data-exp-path]');
  if (expItem) {
    if (e.target.closest('[data-quick-pin], [data-quick-copy-path]')) return;
    const p = expItem.dataset.expPath;
    const t = expItem.dataset.expType;
    if (expItem.dataset.millerCol !== undefined && isMillerView() && t === 'folder') {
      const colIdx = parseInt(expItem.dataset.millerCol, 10);
      await openMillerFolderInNextCol(colIdx, p, true);
      if (millerCols[colIdx + 1]?.items?.length > 0) {
        millerActiveColIdx = colIdx + 1;
        visibleItems = millerCols[colIdx + 1].items;
        selectOnlyPath(visibleItems[0].path, true);
      }
      return;
    }
    if (t === 'folder' || t === 'drive') await navigateTo(p);
    else {
      const res = await window.windeck.openItem(p);
      if (!res.ok) showToast(`Failed to open: ${esc(res.error)}`);
    }
    return;
  }
  const pinCard = e.target.closest('[data-pin-id]');
  if (pinCard) {
    const pin = getActiveProject().pins.find((x) => x.id === pinCard.dataset.pinId);
    if (pin && pin.type === 'file') await window.windeck.openItem(pin.path);
  }
});

// Mouse Side Buttons (Back = 3, Forward = 4) + Middle-Click (1)
document.addEventListener('mouseup', (e) => {
  if (e.button === 3) { e.preventDefault(); triggerMouseNav('back'); return; }
  if (e.button === 4) { e.preventDefault(); triggerMouseNav('forward'); return; }
  if (internalDrag) setTimeout(() => { internalDrag = null; }, 120);
});

document.addEventListener('auxclick', async (e) => {
  if (e.button === 3) { e.preventDefault(); triggerMouseNav('back'); return; }
  if (e.button === 4) { e.preventDefault(); triggerMouseNav('forward'); return; }
  if (e.button !== 1) return;
  const etab = e.target.closest('[data-etab]');
  const curTabs = getProjectTabs();
  if (etab && curTabs.length > 1) {
    e.preventDefault();
    const id = etab.dataset.etab;
    const proj = getActiveProject();
    setProjectTabs(curTabs.filter((t) => t.id !== id));
    if (proj.activeExplorerTabId === id) setActiveTabId(getProjectTabs(proj)[0].id);
    scheduleSave(); renderHeader(); await loadCurrentDirectory(); return;
  }
  const pinCard = e.target.closest('[data-pin-id]');
  if (pinCard) {
    e.preventDefault();
    const pin = getActiveProject().pins.find((x) => x.id === pinCard.dataset.pinId);
    if (pin) await openPin(pin, true);
    return;
  }
  const expItem = e.target.closest('[data-exp-path]');
  if (expItem && (expItem.dataset.expType === 'folder' || expItem.dataset.expType === 'drive')) {
    e.preventDefault();
    await navigateTo(expItem.dataset.expPath, { newTab: true });
  }
});

// Right-Click Fluent Windows 11 Context Menus + Real "Open with >" Apps + Authentic Native Windows Shell Menu ("Show more options")!
document.addEventListener('contextmenu', (e) => {
  const expItem = e.target.closest('[data-exp-path]');
  if (expItem) {
    e.preventDefault();
    const p = expItem.dataset.expPath;
    const t = expItem.dataset.expType;
    const ext = (expItem.dataset.expExt || '').toLowerCase();
    if (!selectedPaths.has(p)) selectOnlyPath(p);

    const selList = Array.from(selectedPaths);
    const selCount = selList.length;

    // Shift+Right-Click OR Full Windows Menu preference -> open 100% authentic native Windows Shell Menu immediately!
    if (e.shiftKey || state.settings.contextMenuMode === 'windows') {
      openNativeWindowsMenu(selList, { bg: false, extended: e.shiftKey });
      return;
    }

    const isArchive = selCount === 1 && t === 'file' && ARCHIVE_EXTS.has(ext);
    const isRotatableImg = selCount === 1 && t === 'file' && ROTATABLE_IMG_EXTS.has(ext);
    const isWallpaperImg = selCount === 1 && t === 'file' && WALLPAPER_EXTS.has(ext);
    const isTextEditable = selCount === 1 && t === 'file' && (TEXT_EDIT_EXTS.has(ext) || !ext);
    const isPrintable = selCount === 1 && t === 'file' && PRINTABLE_EXTS.has(ext);
    const proj = getActiveProject();

    const quickBar = [
      { shortLabel: 'Cut', title: 'Cut (Ctrl+X)', svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>', action: () => copySelected('cut') },
      { shortLabel: 'Copy', title: 'Copy (Ctrl+C)', svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>', action: () => copySelected('copy') },
      { shortLabel: 'Rename', title: 'Rename (F2)', svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>', action: () => startInlineRename(p) },
      { shortLabel: 'Pin', title: `Pin to ${proj.name}`, svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>', action: () => selList.forEach((fp) => { const found = getAllLoadedEntries().find((x) => x.path === fp); addPin({ path: fp, type: found?.type || t, ext: found?.ext || ext, scope: 'permanent' }); }) },
      { shortLabel: 'Week', title: 'Pin for This Week (7 days)', cls: 'amber', svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>', action: () => selList.forEach((fp) => { const found = getAllLoadedEntries().find((x) => x.path === fp); addPin({ path: fp, type: found?.type || t, ext: found?.ext || ext, scope: 'today' }); }) },
      { shortLabel: 'Delete', title: 'Recycle Bin (Del)', cls: 'danger', svg: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>', action: () => recycleSelected() },
    ];

    const menu = [];
    if (selCount === 1) {
      menu.push({ icon: CTX_ICONS.open, label: t === 'file' ? 'Open' : 'Open Folder', badge: 'Enter', action: () => (t === 'file' ? window.windeck.openItem(p) : navigateTo(p)) });
      if (t === 'file') {
        menu.push({
          icon: CTX_ICONS.openWith,
          label: 'Open with',
          action: () => window.windeck.openWith(p),
          loadSubmenu: async () => {
            const res = await window.windeck.getOpenWithApps(p);
            const apps = res?.ok && Array.isArray(res.apps) ? res.apps : [];
            const rows = apps.map((app) => ({
              icon: CTX_ICONS.app,
              label: app.uiName,
              action: async () => {
                const r = await window.windeck.invokeOpenWithApp(p, app.appName, app.uiName);
                if (!r.ok) window.windeck.openWith(p);
              },
            }));
            if (rows.length > 0) rows.push({ divider: true });
            rows.push({ icon: CTX_ICONS.openWith, label: 'Choose another app...', action: () => window.windeck.openWith(p) });
            return rows;
          },
        });
        menu.push({ icon: CTX_ICONS.eye, label: 'QuickLook Preview', badge: 'Space', action: () => openQuickLook(p) });
      } else {
        menu.push({ icon: CTX_ICONS.tab, label: 'Open in New Tab', action: () => navigateTo(p, { newTab: true }) });
      }
      menu.push({ divider: true });
    }

    // File-type specific smart Windows 11 actions (Images, Text, Printable)
    if (isWallpaperImg || isRotatableImg) {
      if (isWallpaperImg) menu.push({ icon: CTX_ICONS.wallpaper, label: 'Set as desktop background', action: () => setWallpaperAction(p) });
      if (isRotatableImg) {
        menu.push({ icon: CTX_ICONS.rotRight, label: 'Rotate right', action: () => rotateImageAndRefresh(p, 'right') });
        menu.push({ icon: CTX_ICONS.rotLeft, label: 'Rotate left', action: () => rotateImageAndRefresh(p, 'left') });
      }
      menu.push({ icon: CTX_ICONS.paint, label: 'Edit with Paint', action: () => window.windeck.editWithTool(p, 'paint') });
      menu.push({ divider: true });
    } else if (isTextEditable) {
      menu.push({ icon: CTX_ICONS.notepad, label: 'Edit in Notepad', action: () => window.windeck.editWithTool(p, 'notepad') });
      menu.push({ divider: true });
    }

    if (isPrintable) {
      menu.push({ icon: CTX_ICONS.print, label: 'Print', action: () => window.windeck.shellVerb(p, 'print') });
    }

    // Archive / ZIP Actions (works for 1 OR multiple selected items!)
    if (isArchive) {
      menu.push({ icon: CTX_ICONS.zip, label: `Extract to "${fileStem(p)}\\"`, action: () => extractArchive(p, 'folder') });
      menu.push({ icon: CTX_ICONS.zip, label: 'Extract Here', action: () => extractArchive(p, 'here') });
    }
    menu.push({
      icon: CTX_ICONS.zip,
      label: selCount > 1 ? `Compress ${selCount} items to ZIP` : 'Compress to ZIP file',
      action: compressSelectedToZip,
    });
    menu.push({ divider: true });
    menu.push({ icon: CTX_ICONS.copy, label: selCount > 1 ? `Duplicate ${selCount} items` : 'Duplicate', action: duplicateSelected });
    if (selCount === 1) {
      menu.push({ icon: CTX_ICONS.link, label: 'Create shortcut', action: () => createShortcutAction(p) });
    }
    menu.push(
      { icon: CTX_ICONS.path, label: 'Copy as path', badge: 'Ctrl+Shift+C', action: () => { window.windeck.copyText(selList.join('\n')); showToast('Copied path'); } },
      { icon: CTX_ICONS.props, label: 'Properties', badge: 'Alt+Enter', action: () => window.windeck.showProperties(p) },
      { divider: true },
      {
        icon: CTX_ICONS.winMore,
        label: 'Show more options',
        badge: 'Shift+F10',
        cls: 'ctx-win-more',
        action: () => openNativeWindowsMenu(selList, { bg: false, extended: false }),
      },
    );
    showCtx(e.clientX, e.clientY, menu, quickBar);
    return;
  }

  const pinCard = e.target.closest('[data-pin-id]');
  if (pinCard) {
    e.preventDefault();
    const proj = getActiveProject();
    const pin = proj.pins.find((x) => x.id === pinCard.dataset.pinId);
    if (!pin) return;
    if (e.shiftKey) {
      openNativeWindowsMenu([pin.path], { bg: false, extended: true });
      return;
    }
    const menu = [
      { header: pin.alias || baseName(pin.path) },
      { icon: CTX_ICONS.open, label: pin.type === 'file' ? 'Locate & Preview' : 'Open Folder', action: () => openPin(pin, false) },
      ...(pin.type === 'file' ? [
        { icon: CTX_ICONS.open, label: 'Open', action: () => window.windeck.openItem(pin.path) },
        { icon: CTX_ICONS.openWith, label: 'Open with another app...', action: () => window.windeck.openWith(pin.path) },
        { icon: CTX_ICONS.eye, label: 'QuickLook Preview', action: () => openQuickLook(pin.path) },
      ] : []),
      { icon: CTX_ICONS.tab, label: 'Open in New Tab', action: () => openPin(pin, true) },
      { icon: CTX_ICONS.notepad, label: 'Rename Pin Label (Alias)...', action: () => openRenamePinModal(pin) },
      { divider: true },
      { icon: pin.scope === 'today' ? CTX_ICONS.pin : CTX_ICONS.clock, label: pin.scope === 'today' ? 'Keep Forever (Permanent)' : 'Move to This Week (7 days)', action: () => togglePinScope(pin.id) },
      { divider: true },
      { header: 'Move to Pin Tab' },
      ...proj.pinTabs.map((t) => ({ label: t.name, badge: pin.tabId === t.id ? 'Current' : '', action: () => movePinToTab(pin.id, t.id) })),
      { divider: true },
      { icon: CTX_ICONS.path, label: 'Copy Full Path', action: () => { window.windeck.copyText(pin.path); showToast('Copied path'); } },
      { icon: CTX_ICONS.winMore, label: 'Show more options', cls: 'ctx-win-more', action: () => openNativeWindowsMenu([pin.path], { bg: false }) },
      { label: 'Unpin from Project', danger: true, action: () => removePin(pin.id) },
    ];
    showCtx(e.clientX, e.clientY, menu);
    return;
  }

  // Right-click empty area of Explorer (or any Miller Column!) -> New Folder + New File + Show more options!
  if (e.target.closest('#explorer-items') && getActiveTab().path !== 'This PC') {
    e.preventDefault();
    const millerColEl = e.target.closest('[data-col-dir]');
    const curDir = millerColEl ? millerColEl.dataset.colDir : getActiveTab().path;
    if (millerColEl) {
      getActiveTab().path = curDir;
      millerActiveColIdx = parseInt(millerColEl.dataset.colIdx || millerColEl.dataset.colBody || '0', 10);
    }
    if (e.shiftKey || state.settings.contextMenuMode === 'windows') {
      openNativeWindowsMenu([curDir], { bg: true, extended: e.shiftKey });
      return;
    }
    showCtx(e.clientX, e.clientY, [
      { header: 'Create New' },
      { icon: CTX_ICONS.folderNew, label: 'New Folder', badge: 'Ctrl+Shift+N', action: createNewFolderInline },
      { icon: CTX_ICONS.fileNew, label: 'New Text File (.txt)', action: () => createNewFileInline('New Text Document.txt') },
      { icon: CTX_ICONS.notepad, label: 'New File (Custom type)...', action: openNewCustomFileModal },
      { divider: true },
      { icon: CTX_ICONS.paste, label: 'Paste Here', badge: 'Ctrl+V', action: pasteHere },
      { divider: true },
      { icon: CTX_ICONS.pin, label: 'Pin This Folder (Permanent)', action: () => addPin({ path: curDir, type: 'folder', scope: 'permanent' }) },
      { icon: CTX_ICONS.clock, label: 'Pin This Folder (This Week)', action: () => addPin({ path: curDir, type: 'folder', scope: 'today' }) },
      { divider: true },
      { icon: CTX_ICONS.terminal, label: 'Open PowerShell Here', action: () => window.windeck.openTerminal(curDir) },
      { icon: CTX_ICONS.explorer, label: 'Open in Classic Windows Explorer', action: () => window.windeck.openClassicExplorer(curDir, false) },
      { icon: CTX_ICONS.props, label: 'Folder Properties', action: () => window.windeck.showProperties(curDir) },
      { divider: true },
      {
        icon: CTX_ICONS.winMore,
        label: 'Show more options',
        badge: 'Shift+F10',
        cls: 'ctx-win-more',
        action: () => openNativeWindowsMenu([curDir], { bg: true, extended: false }),
      },
    ]);
  }
});

// ==================== TOOLBAR, NEW MENU, PATH BAR, PIN SEARCH ====================
document.getElementById('act-new-folder').onclick = () => { document.getElementById('new-dropdown').classList.add('hidden'); createNewFolderInline(); };
document.getElementById('act-new-txt').onclick = () => { document.getElementById('new-dropdown').classList.add('hidden'); createNewFileInline('New Text Document.txt'); };
document.getElementById('act-new-md').onclick = () => { document.getElementById('new-dropdown').classList.add('hidden'); createNewFileInline('notes.md'); };
document.getElementById('act-new-json').onclick = () => { document.getElementById('new-dropdown').classList.add('hidden'); createNewFileInline('data.json'); };
document.getElementById('act-new-custom').onclick = () => { document.getElementById('new-dropdown').classList.add('hidden'); openNewCustomFileModal(); };

document.getElementById('btn-sidebar-toggle').onclick = () => {
  state.settings.sidebarDrawerOpen = !state.settings.sidebarDrawerOpen;
  scheduleSave(); applyLayout();
};
async function runScreenColorPicker() {
  if (!window.EyeDropper) {
    showToast('Color picker is not supported on this system');
    return;
  }
  try {
    const picker = new window.EyeDropper();
    const res = await picker.open();
    if (res && res.sRGBHex) {
      const hex = res.sRGBHex.toUpperCase();
      await window.windeck.copyText(hex);
      ['color-picker-dot', 'pv-color-dot'].forEach((id) => {
        const dot = document.getElementById(id);
        if (dot) { dot.style.background = hex; dot.style.display = 'inline-block'; }
      });
      showToast(`<span style="display:inline-block;width:11px;height:11px;border-radius:3px;background:${esc(hex)};vertical-align:-1px;margin-right:6px;border:1px solid rgba(255,255,255,0.4);"></span>Copied <strong>${esc(hex)}</strong>`);
    }
  } catch {
    // User pressed Esc to cancel picker
  }
}
document.getElementById('btn-color-picker').onclick = runScreenColorPicker;
document.getElementById('btn-preview-color-picker').onclick = runScreenColorPicker;
document.getElementById('btn-open-win-explorer').onclick = () => {
  const curDir = getActiveTab().path || 'This PC';
  window.windeck.openClassicExplorer(curDir, false);
  showToast(`Opened <strong>${esc(baseName(curDir))}</strong> in Windows File Explorer`);
};
document.getElementById('btn-open-rusty').onclick = async () => {
  const curDir = getActiveTab().path || 'This PC';
  const res = await window.windeck.openRusty(curDir);
  if (res.ok) showToast(`Opened <strong>${esc(baseName(curDir))}</strong> in RustyFiles`);
  else showToast(res.notInstalled ? 'RustyFiles is not installed on this PC yet' : `RustyFiles did not open: ${esc(res.error || '')}`);
};
document.getElementById('btn-preview-toggle').onclick = () => setSidePanel(state.settings.previewOpen ? 'pins' : 'preview');
document.getElementById('btn-preview-close').onclick = () => setSidePanel('pins');
document.getElementById('btn-side-pins').onclick = () => setSidePanel('pins');
document.getElementById('btn-side-preview').onclick = () => setSidePanel('preview');
document.getElementById('btn-side-both').onclick = () => setSidePanel(getPanelVisibility().both ? 'pins' : 'both');
document.getElementById('btn-exit-focus').onclick = () => { state.settings.layout = 'split'; scheduleSave(); applyLayout(); };
document.getElementById('btn-reset-columns').onclick = () => { state.settings.listColWidths = null; scheduleSave(); applyListColWidths(); };
document.getElementById('explorer-items').addEventListener('scroll', syncRowRight, { passive: true });
window.addEventListener('resize', syncRowRight);

// Pin what is selected; with nothing selected, pin the open folder
function pinSelection(scope) {
  const items = getAllLoadedEntries().filter((x) => selectedPaths.has(x.path));
  if (items.length === 0) {
    document.getElementById(scope === 'today' ? 'btn-pin-cur-today' : 'btn-pin-cur-perm').click();
    return;
  }
  items.forEach((it) => addPin({ path: it.path, type: it.type, ext: it.ext, scope }));
  if (items.length > 1) showToast(`Pinned <strong>${items.length} items</strong> &rarr; ${scope === 'today' ? 'This Week' : 'Permanent'}`);
}
document.getElementById('btn-pin-selected').onclick = () => pinSelection('permanent');
document.getElementById('btn-pin-selected-week').onclick = () => pinSelection('today');
document.getElementById('btn-preview-quicklook').onclick = () => { if (currentPreviewPath) openQuickLook(currentPreviewPath); };
document.getElementById('ql-close').onclick = closeQuickLook;
document.getElementById('ql-prev').onclick = () => stepQuickLook(-1);
document.getElementById('ql-next').onclick = () => stepQuickLook(1);
document.getElementById('ql-open').onclick = () => { if (quickLookPath) window.windeck.openItem(quickLookPath); };
document.getElementById('ql-open-with').onclick = () => { if (quickLookPath) window.windeck.openWith(quickLookPath); };
document.getElementById('quicklook-backdrop').onclick = (e) => { if (e.target.id === 'quicklook-backdrop') closeQuickLook(); };

document.getElementById('btn-back').onclick = goBack;
document.getElementById('btn-forward').onclick = goForward;
document.getElementById('btn-up').onclick = async () => { const p = parentPath(getActiveTab().path); if (p) await navigateTo(p); };
document.getElementById('btn-refresh').onclick = async () => { await refreshDrivesAndPaths(); await loadCurrentDirectory(); renderWorkbench(); };

const pathWrap = document.getElementById('path-bar-wrap');
const crumbsEl = document.getElementById('breadcrumbs');
const pathInput = document.getElementById('path-input');
function startEditingPath() {
  crumbsEl.classList.add('hidden');
  pathInput.classList.remove('hidden');
  pathInput.value = getActiveTab().path;
  pathInput.focus(); pathInput.select();
}
function stopEditingPath() { pathInput.classList.add('hidden'); crumbsEl.classList.remove('hidden'); }
pathWrap.addEventListener('click', (e) => { if (!e.target.closest('[data-crumb], #btn-copy-cur-path')) startEditingPath(); });
pathInput.addEventListener('blur', stopEditingPath);
pathInput.addEventListener('keydown', async (e) => {
  if (e.key === 'Enter') { const val = pathInput.value.trim(); stopEditingPath(); if (val) await navigateTo(val); }
  else if (e.key === 'Escape') stopEditingPath();
});

document.getElementById('btn-pin-cur-perm').onclick = () => {
  const p = getActiveTab().path;
  addPin({ path: p, type: p === 'This PC' || /^[a-zA-Z]:\\?$/.test(p) ? 'drive' : 'folder', scope: 'permanent' });
};
document.getElementById('btn-pin-cur-today').onclick = () => {
  const p = getActiveTab().path;
  addPin({ path: p, type: p === 'This PC' || /^[a-zA-Z]:\\?$/.test(p) ? 'drive' : 'folder', scope: 'today' });
};
document.getElementById('btn-copy').onclick = () => copySelected('copy');
document.getElementById('btn-cut').onclick = () => copySelected('cut');
document.getElementById('btn-paste').onclick = pasteHere;
document.getElementById('btn-rename').onclick = () => { if (selectedPaths.size === 1) startInlineRename(Array.from(selectedPaths)[0]); };
document.getElementById('btn-open-with').onclick = () => { if (selectedPaths.size === 1) window.windeck.openWith(Array.from(selectedPaths)[0]); };
document.getElementById('btn-zip').onclick = compressSelectedToZip;

// Allow mouse wheel to scroll Pin Tabs horizontally cleanly
document.getElementById('pin-tabs-strip').addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaY) > 0) { e.preventDefault(); e.currentTarget.scrollLeft += e.deltaY; }
}, { passive: false });
document.getElementById('btn-delete').onclick = recycleSelected;
document.getElementById('btn-undo').onclick = performUndo;
document.getElementById('btn-redo').onclick = performRedo;

// Expandable Pin Search & Compact Pin Filter
document.getElementById('btn-pin-search-toggle').onclick = () => {
  const bar = document.getElementById('wb-search-bar');
  bar.classList.toggle('hidden');
  document.getElementById('btn-pin-search-toggle').classList.toggle('active', !bar.classList.contains('hidden'));
  if (!bar.classList.contains('hidden')) document.getElementById('pin-search').focus();
  else { pinSearch = ''; document.getElementById('pin-search').value = ''; renderWorkbench(); }
};
document.getElementById('btn-pin-search-close').onclick = () => {
  document.getElementById('wb-search-bar').classList.add('hidden');
  document.getElementById('btn-pin-search-toggle').classList.remove('active');
  pinSearch = ''; document.getElementById('pin-search').value = ''; renderWorkbench();
};
document.getElementById('pin-search').oninput = (e) => { pinSearch = e.target.value; renderWorkbench(); };
document.getElementById('pin-filter-select').onchange = (e) => { pinFilter = e.target.value; renderWorkbench(); };

function triggerSearch() {
  clearTimeout(deepSearchTimer);
  if (!deepSearchMode || !explorerSearch.trim()) { deepSearchResults = null; renderExplorer(); return; }
  deepSearchTimer = setTimeout(async () => {
    const q = explorerSearch.trim();
    if (!q) { deepSearchResults = null; renderExplorer(); return; }
    const res = await window.windeck.searchRecursive(getActiveTab().path, q, state.settings.showHidden);
    if (explorerSearch.trim() === q) { deepSearchResults = res.ok ? res.items : []; renderExplorer(); }
  }, 240);
}
document.getElementById('explorer-search').oninput = (e) => { explorerSearch = e.target.value; triggerSearch(); };
document.getElementById('btn-search-deep').onclick = () => {
  deepSearchMode = !deepSearchMode;
  document.getElementById('btn-search-deep').classList.toggle('active', deepSearchMode);
  triggerSearch();
};
document.getElementById('chk-auto-jump-root').onchange = (e) => { state.settings.autoJumpRoot = e.target.checked; scheduleSave(); };

document.getElementById('explorer-items').addEventListener('wheel', (e) => {
  if (e.ctrlKey) {
    e.preventDefault();
    const idx = VIEW_ORDER.indexOf(state.settings.explorerView || 'details');
    const next = e.deltaY < 0 ? Math.min(VIEW_ORDER.length - 1, idx + 1) : Math.max(0, idx - 1);
    if (next !== idx) setExplorerView(VIEW_ORDER[next]);
    return;
  }
  // Shift + Mouse Wheel scrolls Miller Columns horizontally cleanly!
  if (e.shiftKey && isMillerView()) {
    const mc = document.querySelector('.miller-container');
    if (mc) {
      e.preventDefault();
      mc.scrollLeft += e.deltaY;
    }
  }
}, { passive: false });

// ==================== KEYBOARD SHORTCUTS ====================
document.addEventListener('keydown', async (e) => {
  if (isInlineRenaming) return;

  const qlOpen = !document.getElementById('quicklook-backdrop').classList.contains('hidden');
  if (qlOpen) {
    if (e.key === 'Escape' || e.key === ' ') { e.preventDefault(); closeQuickLook(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepQuickLook(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stepQuickLook(-1); }
    return;
  }

  const modalOpen = !document.getElementById('modal-backdrop').classList.contains('hidden');
  if (e.key === 'Escape') {
    closeModal(); hideCtx();
    closeMenus();
    return;
  }
  if (modalOpen) {
    if (e.key === 'Enter' && modalConfirmFn) {
      e.preventDefault();
      const keepOpen = await modalConfirmFn();
      if (keepOpen !== false) closeModal();
    }
    return;
  }

  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

  const key = e.key.toLowerCase();
  if (e.key === 'F1') { e.preventDefault(); openShortcutsModal(); return; }
  if (e.key === 'F2' && selectedPaths.size === 1) { e.preventDefault(); startInlineRename(Array.from(selectedPaths)[0]); return; }
  if (e.key === 'F3' || (e.ctrlKey && (key === 'f' || key === 'e'))) { e.preventDefault(); document.getElementById('explorer-search').focus(); document.getElementById('explorer-search').select(); return; }
  if (e.key === 'F4' || (e.altKey && key === 'd') || (e.ctrlKey && key === 'l')) { e.preventDefault(); startEditingPath(); return; }
  if (e.key === 'F5') { e.preventDefault(); await loadCurrentDirectory(); return; }
  if (e.shiftKey && e.key === 'F10') {
    e.preventDefault();
    if (selectedPaths.size > 0) {
      await openNativeWindowsMenu(Array.from(selectedPaths), { bg: false, extended: false });
    } else if (getActiveTab().path && getActiveTab().path !== 'This PC') {
      await openNativeWindowsMenu([getActiveTab().path], { bg: true, extended: false });
    }
    return;
  }
  if (e.key === 'F11') { e.preventDefault(); await window.windeck.toggleFullscreen(); return; }

  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); await goBack(); return; }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); await goForward(); return; }
  if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); document.getElementById('btn-up').click(); return; }
  if (e.altKey && !e.ctrlKey) {
    const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code || '');
    if (digit) {
      e.preventDefault();
      const place = digit[1] === '0' ? { path: 'This PC' } : getPlaceShortcuts()[Number(digit[1]) - 1];
      if (place) await navigateTo(place.path, { fromPin: true });
      return;
    }
    if (key === 'w') { e.preventDefault(); document.getElementById('btn-open-win-explorer').click(); return; }
    if (key === 'r') { e.preventDefault(); document.getElementById('btn-open-rusty').click(); return; }
    if (key === 'c') { e.preventDefault(); document.getElementById('btn-copy-cur-path').click(); return; }
    if (key === 'k') { e.preventDefault(); pinSelection(e.shiftKey ? 'today' : 'permanent'); return; }
    if (key === 'o') { e.preventDefault(); document.getElementById('btn-project-switcher').click(); return; }
  }
  if (e.ctrlKey && !e.altKey && !e.shiftKey && key === 'g') { e.preventDefault(); document.getElementById('btn-group-date').click(); return; }
  if (e.altKey && key === 'p') { e.preventDefault(); document.getElementById('btn-preview-toggle').click(); return; }
  if (e.altKey && e.key === 'Enter' && selectedPaths.size === 1) { e.preventDefault(); window.windeck.showProperties(Array.from(selectedPaths)[0]); return; }

  if (e.ctrlKey && key === 't') { e.preventDefault(); await navigateTo(getActiveTab().path, { newTab: true }); return; }
  if ((e.ctrlKey && key === 'w') || (e.ctrlKey && e.key === 'F4')) {
    const tabs = getProjectTabs();
    if (tabs.length > 1) {
      e.preventDefault();
      const cur = getActiveTab().id;
      setProjectTabs(tabs.filter((t) => t.id !== cur));
      setActiveTabId(getProjectTabs()[0].id);
      scheduleSave(); renderHeader(); await loadCurrentDirectory();
    }
    return;
  }
  if (e.ctrlKey && e.key === 'Tab') {
    e.preventDefault();
    const proj = getActiveProject();
    const tabs = getProjectTabs(proj);
    const idx = tabs.findIndex((t) => t.id === proj.activeExplorerTabId);
    const next = (idx + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length;
    setActiveTabId(tabs[next].id);
    scheduleSave(); renderHeader(); await loadCurrentDirectory(); return;
  }
  // macOS Finder shortcut: Ctrl+3 toggles Column View (Miller Columns)!
  if (e.ctrlKey && !e.shiftKey && e.key === '3' && !getProjectTabs()[2]) {
    e.preventDefault();
    await setExplorerView('columns');
    return;
  }
  if (e.ctrlKey && !e.shiftKey && e.key >= '1' && e.key <= '9') {
    const idx = parseInt(e.key, 10) - 1;
    const tabs = getProjectTabs();
    if (tabs[idx]) {
      e.preventDefault();
      setActiveTabId(tabs[idx].id);
      scheduleSave(); renderHeader(); await loadCurrentDirectory();
    }
    return;
  }
  const viewDigit = /^(?:Digit|Numpad)([1-6])$/.exec(e.code || '')?.[1]; // with Shift held, e.key is '!' and not '1'
  if (e.ctrlKey && e.shiftKey && viewDigit) {
    e.preventDefault();
    await setExplorerView({ '1': 'xl-icons', '2': 'lg-icons', '3': 'md-icons', '4': 'tiles', '5': 'details', '6': 'columns' }[viewDigit]);
    return;
  }

  if (e.ctrlKey && e.shiftKey && key === 'n') { e.preventDefault(); await createNewFolderInline(); return; }
  if (e.ctrlKey && e.shiftKey && key === 'c' && selectedPaths.size > 0) {
    e.preventDefault(); window.windeck.copyText(Array.from(selectedPaths).join('\n')); showToast('Copied full path(s)'); return;
  }
  if (e.ctrlKey && key === 'b') { e.preventDefault(); document.getElementById('btn-sidebar-toggle').click(); return; }
  if (e.ctrlKey && key === 'a') { e.preventDefault(); selectedPaths = new Set(visibleItems.map((i) => i.path)); syncSelectionDom(); return; }
  if (e.ctrlKey && key === 'c') { e.preventDefault(); await copySelected('copy'); return; }
  if (e.ctrlKey && key === 'x') { e.preventDefault(); await copySelected('cut'); return; }
  if (e.ctrlKey && key === 'v') { e.preventDefault(); await pasteHere(); return; }
  if (e.ctrlKey && key === 'z') { e.preventDefault(); await performUndo(); return; }
  if (e.ctrlKey && key === 'y') { e.preventDefault(); await performRedo(); return; }
  if ((e.key === 'Delete' || (e.ctrlKey && key === 'd')) && selectedPaths.size > 0) { e.preventDefault(); await recycleSelected(); return; }
  if (e.key === 'Backspace') { e.preventDefault(); document.getElementById('btn-up').click(); return; }

  if (e.key === ' ' && selectedPaths.size === 1) { e.preventDefault(); await openQuickLook(Array.from(selectedPaths)[0]); return; }

  if (e.key === 'Enter' && selectedPaths.size === 1) {
    const p = Array.from(selectedPaths)[0];
    const item = visibleItems.find((i) => i.path === p);
    if (item) {
      e.preventDefault();
      if (item.type === 'folder' || item.type === 'drive') await navigateTo(p);
      else await window.windeck.openItem(p);
    }
    return;
  }

  // Authentic macOS Miller Columns Arrow Key Navigation (Left/Right traverse hierarchy, Up/Down step column!)
  if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && isMillerView()) {
    e.preventDefault();
    const activeCol = millerCols[millerActiveColIdx];
    if (!activeCol) return;

    if (e.key === 'ArrowRight') {
      const selPath = selectedPaths.size === 1 ? Array.from(selectedPaths)[0] : null;
      const selItem = activeCol.items.find((i) => i.path === selPath);
      if (selItem && selItem.type === 'folder') {
        if (!millerCols[millerActiveColIdx + 1] || millerCols[millerActiveColIdx + 1].dirPath.toLowerCase() !== selItem.path.toLowerCase()) {
          await openMillerFolderInNextCol(millerActiveColIdx, selItem.path, true);
        }
        const nextCol = millerCols[millerActiveColIdx + 1];
        if (nextCol && nextCol.items.length > 0) {
          millerActiveColIdx++;
          visibleItems = nextCol.items;
          const first = nextCol.items[0];
          selectedPaths.clear();
          selectedPaths.add(first.path);
          lastClickedPath = first.path;
          if (first.type === 'folder') await openMillerFolderInNextCol(millerActiveColIdx, first.path, true);
          else syncSelectionDom();
          scrollItemIntoView(first.path);
          scrollMillerToEnd();
        }
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      if (millerActiveColIdx > 0) {
        const currentDir = activeCol.dirPath;
        millerActiveColIdx--;
        const parentCol = millerCols[millerActiveColIdx];
        visibleItems = parentCol.items;
        trimMillerColumnsAfter(millerActiveColIdx + 1);
        getActiveTab().path = currentDir;
        selectedPaths.clear();
        selectedPaths.add(currentDir);
        lastClickedPath = currentDir;
        syncSelectionDom();
        scrollItemIntoView(currentDir);
      }
      return;
    }

    const colItems = activeCol.items;
    if (colItems.length === 0) return;
    const curIdx = lastClickedPath ? colItems.findIndex((i) => i.path === lastClickedPath) : -1;
    let nextIdx = curIdx;
    if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = colItems.length - 1;
    else if (e.key === 'ArrowDown') nextIdx = curIdx < 0 ? 0 : Math.min(colItems.length - 1, curIdx + 1);
    else if (e.key === 'ArrowUp') nextIdx = curIdx < 0 ? 0 : Math.max(0, curIdx - 1);

    const target = colItems[nextIdx];
    if (target) {
      if (e.shiftKey && curIdx >= 0) {
        selectedPaths.add(target.path); lastClickedPath = target.path;
        trimMillerColumnsAfter(millerActiveColIdx);
        syncSelectionDom(); scrollItemIntoView(target.path);
      } else {
        selectedPaths.clear(); selectedPaths.add(target.path); lastClickedPath = target.path;
        if (target.type === 'folder') await openMillerFolderInNextCol(millerActiveColIdx, target.path, true);
        else { trimMillerColumnsAfter(millerActiveColIdx); syncSelectionDom(); }
        scrollItemIntoView(target.path);
      }
    }
    return;
  }

  if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && visibleItems.length > 0) {
    e.preventDefault();
    const curIdx = lastClickedPath ? visibleItems.findIndex((i) => i.path === lastClickedPath) : -1;
    let nextIdx = curIdx;
    if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = visibleItems.length - 1;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') nextIdx = curIdx < 0 ? 0 : Math.min(visibleItems.length - 1, curIdx + 1);
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') nextIdx = curIdx < 0 ? 0 : Math.max(0, curIdx - 1);

    const target = visibleItems[nextIdx];
    if (target) {
      if (e.shiftKey && curIdx >= 0) {
        selectedPaths.add(target.path); lastClickedPath = target.path; syncSelectionDom(); scrollItemIntoView(target.path);
      } else selectOnlyPath(target.path, true);
    }
    return;
  }

  if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key.length === 1 && /[\w\-.]/.test(e.key)) {
    typeAheadBuf += e.key.toLowerCase();
    clearTimeout(typeAheadTimer);
    typeAheadTimer = setTimeout(() => { typeAheadBuf = ''; }, 750);
    const match = visibleItems.find((it) => it.name.toLowerCase().startsWith(typeAheadBuf));
    if (match) selectOnlyPath(match.path, true);
  }
});

// ==================== DRAG & DROP + MARQUEE DRAG-SELECTION ENGINE ====================
const marqueeBoxEl = document.getElementById('selection-marquee');

function startMarqueeCheck(e) {
  if (e.button !== 0 || isInlineRenaming) return;
  if (e.target.closest('button, input, select, .list-header, .miller-resizer, .row-pin-hover, .drive-card')) return;
  const expRoot = e.target.closest('#explorer-items');
  if (!expRoot) return;

  const hitItem = e.target.closest('[data-exp-path]');
  const hitUnselectedMeta = hitItem && e.target.closest('.exp-row-meta') && !hitItem.classList.contains('selected');

  // Start marquee if clicking empty space (margins, between tiles, below rows, empty column space)
  // OR clicking the blank Date/Type/Size right-side columns of an unselected Details row!
  if (hitItem && !hitUnselectedMeta) return;

  const millerBody = e.target.closest('.miller-col-body');
  const container = millerBody || expRoot;
  const colIdx = millerBody ? parseInt(millerBody.dataset.colBody, 10) : null;

  e.preventDefault();
  marqueeState = {
    startX: e.clientX,
    startY: e.clientY,
    curX: e.clientX,
    curY: e.clientY,
    container,
    colIdx,
    active: false,
    additive: e.ctrlKey || e.shiftKey,
    toggle: e.ctrlKey,
    initialSet: new Set(selectedPaths),
  };
}

function updateMarqueeSelection() {
  if (!marqueeState || !marqueeState.active) return;
  const x1 = Math.min(marqueeState.startX, marqueeState.curX);
  const y1 = Math.min(marqueeState.startY, marqueeState.curY);
  const x2 = Math.max(marqueeState.startX, marqueeState.curX);
  const y2 = Math.max(marqueeState.startY, marqueeState.curY);

  marqueeBoxEl.style.left = `${x1}px`;
  marqueeBoxEl.style.top = `${y1}px`;
  marqueeBoxEl.style.width = `${Math.max(1, x2 - x1)}px`;
  marqueeBoxEl.style.height = `${Math.max(1, y2 - y1)}px`;

  if (marqueeState.colIdx !== null && isMillerView()) {
    millerActiveColIdx = marqueeState.colIdx;
    visibleItems = millerCols[millerActiveColIdx]?.items || [];
    trimMillerColumnsAfter(millerActiveColIdx);
  }

  const hitPaths = new Set();
  const rows = marqueeState.container.querySelectorAll('[data-exp-path]');
  rows.forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.right >= x1 && r.left <= x2 && r.bottom >= y1 && r.top <= y2) {
      hitPaths.add(el.dataset.expPath);
    }
  });

  if (marqueeState.toggle) {
    selectedPaths = new Set(marqueeState.initialSet);
    for (const hp of hitPaths) {
      if (marqueeState.initialSet.has(hp)) selectedPaths.delete(hp);
      else selectedPaths.add(hp);
    }
  } else if (marqueeState.additive) {
    selectedPaths = new Set([...marqueeState.initialSet, ...hitPaths]);
  } else {
    selectedPaths = hitPaths;
  }
  if (hitPaths.size > 0) lastClickedPath = Array.from(hitPaths)[hitPaths.length - 1];
  syncSelectionDom();
}

document.addEventListener('mousedown', (e) => {
  // Miller Column Divider Resize (Normal = single column, Alt+Drag = ALL columns uniformly!)
  const mResizer = e.target.closest('[data-miller-resizer]');
  if (mResizer && e.button === 0) {
    e.preventDefault();
    const colIdx = parseInt(mResizer.dataset.millerResizer, 10);
    const colEl = document.querySelector(`.miller-col[data-col-idx="${colIdx}"]`);
    if (colEl) {
      resizingMiller = {
        colIdx,
        startX: e.clientX,
        startW: colEl.getBoundingClientRect().width,
        uniform: e.altKey,
      };
      mResizer.classList.add('dragging');
      document.body.classList.add('no-select');
    }
    return;
  }
  startMarqueeCheck(e);
});

const dragPillEl = document.getElementById('drag-pill');
let springHoverTimer = null;
let springHoverKey = '';
let lastDragLeaveTimer = null;

function normCmpPath(p) {
  return String(p || '').replace(/[\\/]+$/, '').toLowerCase();
}

function getDriveLetter(p) {
  const m = /^([a-zA-Z]):/.exec(String(p || '').trim());
  return m ? m[1].toUpperCase() : '';
}

function isSameDrive(p1, p2) {
  const d1 = getDriveLetter(p1);
  const d2 = getDriveLetter(p2);
  return Boolean(d1 && d2 && d1 === d2);
}

function isInvalidFolderDrop(srcPaths, destDir) {
  if (!destDir || destDir === 'This PC') return true;
  const destCmp = normCmpPath(destDir);
  for (const s of srcPaths || []) {
    const sCmp = normCmpPath(s);
    if (!sCmp) continue;
    if (destCmp === sCmp || destCmp.startsWith(sCmp + '\\')) return true;
  }
  return false;
}

// Critical Windows/Chromium fix: NEVER set dropEffect to a value rejected by effectAllowed (that causes the 🚫 ban cursor!).
function pickAllowedDropEffect(dt, desired = 'move') {
  if (!dt) return 'copy';
  const ea = String(dt.effectAllowed || 'all').toLowerCase();
  if (ea === 'none') return 'none';
  if (desired === 'move' && (ea === 'all' || ea === 'uninitialized' || ea === 'move' || ea === 'copymove' || ea === 'linkmove')) {
    return 'move';
  }
  if (ea === 'all' || ea === 'uninitialized' || ea.includes('copy')) return 'copy';
  if (ea.includes('move')) return 'move';
  if (ea.includes('link')) return 'link';
  return 'copy';
}

function canAcceptDragPayload(e) {
  if (internalDrag) return true;
  const types = Array.from(e.dataTransfer?.types || []);
  return types.some((t) =>
    t === 'Files' ||
    t === 'text/uri-list' ||
    t === 'text/html' ||
    t === 'DownloadURL' ||
    t === 'application/x-moz-file'
  );
}

function cancelSpringHover() {
  if (springHoverTimer) { clearTimeout(springHoverTimer); springHoverTimer = null; }
  springHoverKey = '';
}

function hideDragPill() {
  if (dragPillEl) dragPillEl.classList.add('hidden');
}

function showDragPill(clientX, clientY, tag, text, variant = 'move') {
  if (!dragPillEl) return;
  dragPillEl.className = `drag-pill ${variant}`;
  dragPillEl.innerHTML = `<span class="drag-pill-tag">${esc(tag)}</span><span>${esc(text)}</span>`;
  dragPillEl.classList.remove('hidden');
  const r = dragPillEl.getBoundingClientRect();
  const lx = Math.max(8, Math.min(clientX + 16, window.innerWidth - r.width - 10));
  const ly = Math.max(8, Math.min(clientY + 18, window.innerHeight - r.height - 10));
  dragPillEl.style.left = `${lx}px`;
  dragPillEl.style.top = `${ly}px`;
}

function clearDropVisuals() {
  cancelSpringHover();
  hideDragPill();
  document.querySelectorAll('.drop-active, .drop-target, .drop-target-invalid, .drop-col-target, .drop-bg-target')
    .forEach((el) => el.classList.remove('drop-active', 'drop-target', 'drop-target-invalid', 'drop-col-target', 'drop-bg-target'));
}

function resolveDropTarget(target) {
  if (!target || !target.closest) return null;

  const pinTab = target.closest('[data-drop-tab]');
  if (pinTab) return { kind: 'pin-tab', el: pinTab, tabId: pinTab.dataset.dropTab };

  const pinScope = target.closest('[data-drop-scope]');
  if (pinScope) return { kind: 'pin-scope', el: pinScope, scope: pinScope.dataset.dropScope };

  // Hovered folder or drive row/tile/card inside Explorer or Miller Columns
  const folderItem = target.closest('[data-exp-type="folder"], [data-exp-type="drive"]');
  if (folderItem && folderItem.dataset.expPath && folderItem.dataset.expPath !== 'This PC') {
    return {
      kind: 'folder',
      el: folderItem,
      destDir: folderItem.dataset.expPath,
      millerCol: folderItem.dataset.millerCol !== undefined ? parseInt(folderItem.dataset.millerCol, 10) : null,
    };
  }

  // Hovered Explorer Tab in top header
  const etab = target.closest('[data-etab]');
  if (etab) {
    const tabObj = getProjectTabs().find((t) => t.id === etab.dataset.etab);
    if (tabObj && tabObj.path && tabObj.path !== 'This PC') {
      return { kind: 'etab', el: etab, tabId: tabObj.id, destDir: tabObj.path };
    }
  }

  // Hovered Breadcrumb segment
  const crumb = target.closest('[data-crumb]');
  if (crumb && crumb.dataset.crumb && crumb.dataset.crumb !== 'This PC') {
    return { kind: 'crumb', el: crumb, destDir: crumb.dataset.crumb };
  }

  // Hovered Quick Place chip or Sidebar folder/drive
  const navBtn = target.closest('[data-nav-path]');
  if (navBtn && navBtn.dataset.navPath && navBtn.dataset.navPath !== 'This PC') {
    return { kind: 'nav', el: navBtn, destDir: navBtn.dataset.navPath };
  }

  // Hovered Miller Column body
  const millerBody = target.closest('[data-col-dir]');
  if (millerBody && millerBody.dataset.colDir && millerBody.dataset.colDir !== 'This PC') {
    return { kind: 'miller-col', el: millerBody, destDir: millerBody.dataset.colDir };
  }

  // Explorer main area background (accept drops anywhere across the Explorer pane!)
  const expArea = target.closest('#explorer-items, .exp-files-col, .exp-inner-body, #explorer-zone');
  if (expArea && !target.closest('#preview-pane')) {
    const curDir = getActiveTab().path;
    if (curDir && curDir !== 'This PC') {
      return { kind: 'exp-bg', el: document.getElementById('explorer-items'), destDir: curDir };
    }
  }

  return null;
}

function getDraggedInternalPaths() {
  if (internalDrag?.kind === 'explorer') return internalDrag.items.map((x) => x.path);
  if (internalDrag?.kind === 'pin') return [internalDrag.path];
  return [];
}

function extractDiskPathsFromDataTransfer(dt) {
  const out = [];
  const seen = new Set();
  const add = (p) => {
    const clean = String(p || '').trim();
    if (clean && !seen.has(clean.toLowerCase())) {
      seen.add(clean.toLowerCase());
      out.push(clean);
    }
  };
  for (const f of Array.from(dt?.files || [])) {
    const fp = window.windeck.getPathForDroppedFile(f);
    if (fp) add(fp);
  }
  if (out.length === 0 && dt) {
    const uriList = dt.getData('text/uri-list') || '';
    for (const rawLine of uriList.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (/^file:\/\//i.test(line)) {
        try {
          let decoded = decodeURIComponent(line.replace(/^file:\/+/i, ''));
          if (/^[a-zA-Z]:/.test(decoded)) decoded = decoded.replace(/\//g, '\\');
          else decoded = '\\\\' + decoded.replace(/\//g, '\\');
          add(decoded);
        } catch {}
      }
    }
  }
  return out;
}

function extractBrowserUrlFromDataTransfer(dt) {
  if (!dt) return null;
  const html = dt.getData('text/html') || '';
  if (html) {
    const imgMatch = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
    if (imgMatch && imgMatch[1]) {
      const altMatch = /<img[^>]+alt=["']([^"']+)["']/i.exec(html);
      return { url: imgMatch[1].replace(/&amp;/g, '&'), name: altMatch ? altMatch[1] : '' };
    }
  }
  const uriList = dt.getData('text/uri-list') || '';
  for (const rawLine of uriList.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^(https?|data):/i.test(line)) return { url: line, name: '' };
  }
  return null;
}

function handleDragHover(e) {
  if (!canAcceptDragPayload(e)) return;
  clearTimeout(lastDragLeaveTimer);

  const zone = resolveDropTarget(e.target);
  if (!zone) {
    // Still prevent default so Chromium never tries to navigate the window on stray drop!
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    clearDropVisuals();
    return;
  }

  e.preventDefault();
  const internalPaths = getDraggedInternalPaths();

  // Clear previous highlights without canceling an active matching spring timer
  document.querySelectorAll('.drop-active, .drop-target, .drop-target-invalid, .drop-col-target, .drop-bg-target')
    .forEach((el) => el.classList.remove('drop-active', 'drop-target', 'drop-target-invalid', 'drop-col-target', 'drop-bg-target'));

  // 1. Pin Workbench drop zones
  if (zone.kind === 'pin-tab' || zone.kind === 'pin-scope') {
    cancelSpringHover();
    if (e.dataTransfer) e.dataTransfer.dropEffect = pickAllowedDropEffect(e.dataTransfer, 'copy');
    zone.el.classList.add('drop-active');
    const label = zone.kind === 'pin-tab'
      ? `Pin to tab "${getActiveProject().pinTabs.find((t) => t.id === zone.tabId)?.name || 'Tab'}"`
      : (zone.scope === 'today' ? 'Pin for This Week (auto-expires in 7 days)' : 'Pin permanently to Project');
    showDragPill(e.clientX, e.clientY, 'PIN', label, 'pin');
    return;
  }

  // 2. Folder / Drive / Tab / Breadcrumb / Quick Place / Miller Column / Background
  const destDir = zone.destDir;
  if (internalPaths.length > 0 && isInvalidFolderDrop(internalPaths, destDir)) {
    cancelSpringHover();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    if (zone.kind === 'folder') zone.el.classList.add('drop-target-invalid');
    showDragPill(e.clientX, e.clientY, 'BLOCKED', 'Cannot drop a folder into itself', 'invalid');
    return;
  }

  // Determine natural Windows File Explorer mode: same drive = Move (Ctrl=Copy), cross-drive = Copy (Shift=Move)
  let desiredMode = 'move';
  if (internalDrag?.kind === 'pin') {
    desiredMode = e.shiftKey ? 'move' : 'copy';
  } else if (e.ctrlKey) {
    desiredMode = 'copy';
  } else if (e.shiftKey) {
    desiredMode = 'move';
  } else if (internalPaths.length > 0) {
    desiredMode = isSameDrive(internalPaths[0], destDir) ? 'move' : 'copy';
  } else {
    desiredMode = 'copy';
  }

  // Check if dragging internal files over their own parent folder background (smooth pass-through, no-op unless Ctrl held)
  const isSameParentBg = (zone.kind === 'exp-bg' || zone.kind === 'miller-col') &&
    internalPaths.length > 0 &&
    !e.ctrlKey &&
    internalPaths.every((sp) => normCmpPath(parentPath(sp)) === normCmpPath(destDir));

  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = pickAllowedDropEffect(e.dataTransfer, desiredMode);
  }

  // Highlight target cleanly
  if (zone.kind === 'folder' || zone.kind === 'etab' || zone.kind === 'crumb' || zone.kind === 'nav') {
    zone.el.classList.add('drop-target');
  } else if (zone.kind === 'miller-col' && !isSameParentBg) {
    zone.el.classList.add('drop-col-target');
  } else if (zone.kind === 'exp-bg' && !isSameParentBg) {
    zone.el?.classList.add('drop-bg-target');
  }

  // Spring-loaded hover:
  // A) Inactive Explorer Tab -> switches to that tab after 450ms so you can drop into subfolders inside it!
  // B) Miller Column folder row -> reveals its child column right next to cursor after 480ms!
  if (zone.kind === 'etab' && zone.tabId !== getActiveProject().activeExplorerTabId) {
    const key = `etab:${zone.tabId}`;
    if (springHoverKey !== key) {
      cancelSpringHover();
      springHoverKey = key;
      springHoverTimer = setTimeout(async () => {
        springHoverTimer = null;
        setActiveTabId(zone.tabId);
        scheduleSave(); renderHeader(); await loadCurrentDirectory();
      }, 450);
    }
  } else if (zone.kind === 'folder' && zone.millerCol !== null && isMillerView()) {
    const key = `mfolder:${zone.millerCol}:${destDir.toLowerCase()}`;
    if (springHoverKey !== key) {
      cancelSpringHover();
      springHoverKey = key;
      springHoverTimer = setTimeout(() => {
        springHoverTimer = null;
        const alreadyOpen = millerCols[zone.millerCol + 1]?.dirPath?.toLowerCase() === destDir.toLowerCase();
        if (!alreadyOpen) openMillerFolderInNextCol(zone.millerCol, destDir, false);
      }, 480);
    }
  } else {
    cancelSpringHover();
  }

  // Floating Drag Action Pill
  if (isSameParentBg) {
    hideDragPill();
  } else {
    const count = internalPaths.length;
    const itemWord = count > 1 ? `${count} items` : (count === 1 ? baseName(internalPaths[0]) : 'files');
    const tag = desiredMode === 'copy' ? 'COPY' : 'MOVE';
    const hint = (desiredMode === 'move' && internalPaths.length > 0) ? ' (Ctrl to copy)' : '';
    showDragPill(e.clientX, e.clientY, tag, `${itemWord} → ${baseName(destDir)}${hint}`, desiredMode);
  }
}

document.addEventListener('dragstart', (e) => {
  if (isInlineRenaming || marqueeState) { e.preventDefault(); return; }
  const expItem = e.target.closest('[data-exp-path]');
  if (expItem) {
    const p = expItem.dataset.expPath;
    if (!p || p === 'This PC' || expItem.dataset.expType === 'drive') { e.preventDefault(); return; }
    const paths = selectedPaths.has(p) ? Array.from(selectedPaths) : [p];
    const allLoaded = getAllLoadedEntries();
    internalDrag = {
      kind: 'explorer',
      items: paths.map((fp) => {
        const found = allLoaded.find((x) => x.path === fp);
        return { path: fp, type: found?.type || expItem.dataset.expType, ext: found?.ext || expItem.dataset.expExt };
      }),
    };
    e.preventDefault();
    window.windeck.startNativeDrag(paths);
    return;
  }
  const pinCard = e.target.closest('[data-pin-id]');
  if (pinCard) {
    const pin = getActiveProject().pins.find((x) => x.id === pinCard.dataset.pinId);
    if (!pin) return;
    internalDrag = { kind: 'pin', pinId: pin.id, path: pin.path };
    if (e.altKey) { e.preventDefault(); window.windeck.startNativeDrag([pin.path]); }
    else { e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', pin.id); }
  }
});

document.addEventListener('dragenter', handleDragHover);
document.addEventListener('dragover', handleDragHover);

document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) {
    clearTimeout(lastDragLeaveTimer);
    lastDragLeaveTimer = setTimeout(clearDropVisuals, 80);
  }
});

document.addEventListener('dragend', () => {
  internalDrag = null;
  clearDropVisuals();
});

// Safety net: if a native OLE drag ended outside WinDeck (e.g. into After Effects), never keep stale internalDrag!
let pointerClearTimer = null;
window.addEventListener('pointermove', (e) => {
  if (e.buttons === 0 && internalDrag && !pointerClearTimer) {
    pointerClearTimer = setTimeout(() => {
      pointerClearTimer = null;
      internalDrag = null;
      clearDropVisuals();
    }, 260);
  }
}, { passive: true });

document.addEventListener('drop', async (e) => {
  if (!canAcceptDragPayload(e)) return;
  e.preventDefault();

  const zone = resolveDropTarget(e.target);
  const savedInternal = internalDrag;
  internalDrag = null;
  clearDropVisuals();

  if (!zone) return;

  const droppedDiskPaths = extractDiskPathsFromDataTransfer(e.dataTransfer);

  // 1. Pin Tab Drop
  if (zone.kind === 'pin-tab') {
    const targetTabId = zone.tabId;
    if (savedInternal?.kind === 'pin') movePinToTab(savedInternal.pinId, targetTabId);
    else if (savedInternal?.kind === 'explorer') savedInternal.items.forEach((it) => addPin({ ...it, scope: 'permanent', tabId: targetTabId }));
    else {
      for (const fp of droppedDiskPaths) {
        const info = await window.windeck.getPreview(fp);
        addPin({ path: fp, type: info.kind === 'folder' ? 'folder' : 'file', ext: info.ext || '', scope: 'permanent', tabId: targetTabId });
      }
    }
    return;
  }

  // 2. Pin Scope (Today / Permanent) Drop
  if (zone.kind === 'pin-scope') {
    const targetScope = zone.scope;
    if (savedInternal?.kind === 'pin') togglePinScope(savedInternal.pinId, targetScope);
    else if (savedInternal?.kind === 'explorer') savedInternal.items.forEach((it) => addPin({ ...it, scope: targetScope }));
    else {
      for (const fp of droppedDiskPaths) {
        const info = await window.windeck.getPreview(fp);
        addPin({ path: fp, type: info.kind === 'folder' ? 'folder' : 'file', ext: info.ext || '', scope: targetScope });
      }
    }
    return;
  }

  // 3. Real Folder Transfer / External App Drop (Folder Row, Miller Column, Explorer Tab, Breadcrumb, Quick Place, or Background!)
  const destDir = zone.destDir;
  if (!destDir || destDir === 'This PC') return;

  const srcPaths = savedInternal?.kind === 'explorer'
    ? savedInternal.items.map((x) => x.path)
    : savedInternal?.kind === 'pin'
      ? [savedInternal.path]
      : droppedDiskPaths;

  if (srcPaths.length > 0) {
    if (isInvalidFolderDrop(srcPaths, destDir)) {
      showToast('Cannot drop a folder inside itself');
      return;
    }
    let mode = 'move';
    if (savedInternal?.kind === 'pin') {
      mode = e.shiftKey ? 'move' : 'copy';
    } else if (e.ctrlKey) {
      mode = 'copy';
    } else if (e.shiftKey) {
      mode = 'move';
    } else {
      mode = isSameDrive(srcPaths[0], destDir) ? 'move' : 'copy';
    }

    const res = await window.windeck.transferItems(srcPaths, destDir, mode);
    if (res.ok && res.count > 0) {
      pushUndo({ kind: mode, ops: res.ops });
      await loadCurrentDirectory();
      showToast(`${mode === 'copy' ? 'Copied' : 'Moved'} ${res.count} item${res.count > 1 ? 's' : ''} → <strong>${esc(baseName(destDir))}</strong>`, { undoable: true });
    } else if (!res.ok && res.error) {
      showToast(`Drop failed: ${esc(res.error)}`);
    }
    return;
  }

  // 4. Virtual File Blobs dragged from another app (browser, chat, email, Figma, etc.) with no disk path!
  const blobFiles = Array.from(e.dataTransfer?.files || []).filter((f) => !window.windeck.getPathForDroppedFile(f));
  if (blobFiles.length > 0) {
    let savedCount = 0;
    for (const f of blobFiles) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const r = await window.windeck.saveDroppedBuffer(destDir, f.name || 'Dropped File', bytes);
        if (r.ok) savedCount++;
      } catch {}
    }
    if (savedCount > 0) {
      await loadCurrentDirectory();
      showToast(`Saved ${savedCount} dropped file${savedCount > 1 ? 's' : ''} → <strong>${esc(baseName(destDir))}</strong>`);
    }
    return;
  }

  // 5. Image or Link dragged directly from Chrome / Edge / Web Browser!
  const webDrop = extractBrowserUrlFromDataTransfer(e.dataTransfer);
  if (webDrop?.url) {
    showToast('Saving dropped item...');
    const r = await window.windeck.saveDroppedUrl(destDir, webDrop.url, webDrop.name);
    if (r.ok) {
      await loadCurrentDirectory();
      showToast(`Saved <strong>${esc(r.name)}</strong> → <strong>${esc(baseName(destDir))}</strong>`);
    } else {
      showToast(`Could not save dropped item: ${esc(r.error || '')}`);
    }
  }
});

// ==================== SPLITTERS ====================
const splitter = document.getElementById('splitter');
let resizingMain = false;
splitter.addEventListener('mousedown', (e) => {
  e.preventDefault();
  resizingMain = true;
  if (state.settings.layout === 'wide-pins') state.settings.layout = 'split';
  splitter.classList.add('dragging');
  document.body.classList.add('no-select');
});

// Between Preview (top) and Pins (bottom) when both are shown
const pvSplitter = document.getElementById('preview-splitter');
let resizingPreview = false;
pvSplitter.addEventListener('mousedown', (e) => {
  e.preventDefault();
  resizingPreview = true;
  pvSplitter.classList.add('dragging');
  document.body.classList.add('no-select');
});

document.getElementById('explorer-items').addEventListener('mousedown', (e) => {
  const grip = e.target.closest('[data-list-grip]');
  if (!grip || e.button !== 0) return;
  e.preventDefault();
  const key = grip.dataset.listGrip;
  resizingListCol = { key, startX: e.clientX, startW: grip.parentElement.getBoundingClientRect().width, moved: false };
  document.body.classList.add('no-select');
});

// While dragging a file: hovering the side panel brings Pins forward, hovering Places opens its list
let dragFromPreview = false;
let sideSpringTimer = null;
document.addEventListener('dragstart', (e) => { dragFromPreview = Boolean(e.target.closest?.('#preview-pane')); }, true);
document.addEventListener('dragover', (e) => {
  const t = e.target;
  if (!t?.closest) return;
  const places = document.getElementById('places-dropdown');
  if (t.closest('#btn-places')) places.classList.remove('hidden');
  else if (!t.closest('#places-wrap')) places.classList.add('hidden');
  if (!dragFromPreview && t.closest('#side-panel') && !getPanelVisibility().pins) {
    if (!sideSpringTimer) {
      sideSpringTimer = setTimeout(() => { sideSpringTimer = null; setSidePanel('pins'); }, t.closest('#btn-side-pins') ? 60 : 350);
    }
  } else { clearTimeout(sideSpringTimer); sideSpringTimer = null; }
}, true);
function endDragSprings() {
  clearTimeout(sideSpringTimer); sideSpringTimer = null; dragFromPreview = false;
  document.getElementById('places-dropdown').classList.add('hidden');
}
document.addEventListener('dragend', endDragSprings, true);
document.addEventListener('drop', () => setTimeout(endDragSprings, 0), true);

window.addEventListener('mousemove', (e) => {
  if (resizingMain) {
    const rect = document.getElementById('workspace-main').getBoundingClientRect();
    state.settings.sidePanelWidth = Math.max(280, Math.min(Math.round(rect.width - 360), Math.round(rect.right - e.clientX)));
    applyLayout();
  } else if (resizingPreview) {
    const top = document.getElementById('preview-pane').getBoundingClientRect().top;
    const h = document.getElementById('side-panel').getBoundingClientRect();
    state.settings.sideSplitPercent = Math.max(20, Math.min(75, Math.round(((e.clientY - top) / h.height) * 100)));
    applyLayout();
  } else if (resizingListCol) {
    const dx = e.clientX - resizingListCol.startX;
    if (!resizingListCol.moved && Math.abs(dx) < 3) return;
    if (!resizingListCol.moved) { freezeNameCol(); resizingListCol.moved = true; }
    setListColWidth(resizingListCol.key, resizingListCol.startW + dx);
    applyListColWidths();
  } else if (resizingMiller) {
    const newW = Math.max(145, Math.min(1000, Math.round(resizingMiller.startW + (e.clientX - resizingMiller.startX))));
    if (resizingMiller.uniform || e.altKey) {
      millerDefaultWidth = newW;
      millerColWidths = {};
      millerWidthLocked = true;
      document.querySelectorAll('.miller-col').forEach((el) => { el.style.width = `${newW}px`; });
    } else {
      const col = millerCols[resizingMiller.colIdx];
      const colEl = document.querySelector(`.miller-col[data-col-idx="${resizingMiller.colIdx}"]`);
      if (col && colEl) {
        millerColWidths[col.dirPath] = newW;
        colEl.style.width = `${newW}px`;
      }
    }
  } else if (marqueeState) {
    marqueeState.curX = e.clientX;
    marqueeState.curY = e.clientY;
    const dist = Math.hypot(e.clientX - marqueeState.startX, e.clientY - marqueeState.startY);
    if (!marqueeState.active && dist > 4) {
      marqueeState.active = true;
      marqueeBoxEl.classList.remove('hidden');
      document.body.classList.add('no-select');
    }
    if (marqueeState.active) {
      // Auto-scroll smoothly near top/bottom edge of container
      const cr = marqueeState.container.getBoundingClientRect();
      if (e.clientY > cr.bottom - 26) marqueeState.container.scrollTop += 14;
      else if (e.clientY < cr.top + 26) marqueeState.container.scrollTop -= 14;
      updateMarqueeSelection();
    }
  }
});

window.addEventListener('mouseup', () => {
  if (resizingMain) { resizingMain = false; splitter.classList.remove('dragging'); document.body.classList.remove('no-select'); scheduleSave(); }
  if (resizingPreview) { resizingPreview = false; pvSplitter.classList.remove('dragging'); document.body.classList.remove('no-select'); scheduleSave(); }
  if (resizingListCol) { if (resizingListCol.moved) scheduleSave(); resizingListCol = null; document.body.classList.remove('no-select'); }
  if (resizingMiller) {
    document.querySelectorAll('.miller-resizer.dragging').forEach((el) => el.classList.remove('dragging'));
    document.body.classList.remove('no-select');
    resizingMiller = null;
  }
  if (marqueeState) {
    if (marqueeState.active) {
      marqueeBoxEl.classList.add('hidden');
      document.body.classList.remove('no-select');
      justFinishedMarquee = true;
      setTimeout(() => { justFinishedMarquee = false; }, 100);
    }
    marqueeState = null;
  }
});

// ==================== PUSH EVENTS ====================
window.windeck.onExternalOpen(async ({ path: openPath, select: selectPath, newTab }) => {
  if (selectPath) {
    const dir = parentPath(selectPath) || openPath || 'This PC';
    await navigateTo(dir, { newTab: Boolean(newTab), selectPath, fromPin: true });
    showToast(`Revealed <strong>${esc(baseName(selectPath))}</strong>`);
  } else if (openPath) {
    await navigateTo(openPath, { newTab: Boolean(newTab), fromPin: true });
  }
});
window.windeck.onDirChanged(async (changedPath) => {
  if (!isInlineRenaming && !internalDrag && ctxEl.classList.contains('hidden') && getActiveTab().path.toLowerCase() === changedPath.toLowerCase()) {
    await loadCurrentDirectory();
  }
});
window.windeck.onStateUpdated((nextState) => { state = nextState; renderAllSync(); });
window.windeck.onDefaultStatusChanged(() => { refreshDefaultStatus(); });
window.windeck.onNavCommand((dir) => { triggerMouseNav(dir); });
window.windeck.onNativeDragEnded(() => { internalDrag = null; clearDropVisuals(); endDragSprings(); });

// ==================== INIT ====================
async function init() {
  state = await window.windeck.getState();
  systemFolders = await window.windeck.getSystemFolders();
  await refreshDrivesAndPaths();
  await refreshDefaultStatus();

  // Seamless migration: move legacy top-level explorerTabs onto active project, and ensure every project owns its own tabs!
  const activeProj = getActiveProject();
  if (activeProj && (!Array.isArray(activeProj.explorerTabs) || activeProj.explorerTabs.length === 0)) {
    if (Array.isArray(state.explorerTabs) && state.explorerTabs.length > 0) {
      activeProj.explorerTabs = state.explorerTabs.map((t) => ({ ...t }));
      activeProj.activeExplorerTabId = state.activeExplorerTabId || activeProj.explorerTabs[0].id;
    }
  }
  state.projects.forEach((p) => {
    ensureProjectTabs(p).forEach((t) => ensureTabHistory(t));
  });

  renderAllSync();
  await loadCurrentDirectory();
  updateSidePreview(null);
}

init();
