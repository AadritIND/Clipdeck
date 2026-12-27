'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  protocol,
  screen,
  shell,
} = require('electron');
const { autoUpdater } = require('electron-updater');
const { JsonFile } = require('./store');

const APP_ID = 'com.clipdeck.app';
const ROOT = path.join(__dirname, '..');
const PRELOAD = path.join(__dirname, 'preload.js');
const RENDERER = path.join(__dirname, 'renderer', 'index.html');
const APP_ICON = app.isPackaged
  ? path.join(process.resourcesPath, 'icon.png')
  : path.join(ROOT, 'build', 'icon.png');
const TRAY_ICON = app.isPackaged
  ? path.join(process.resourcesPath, 'tray.png')
  : path.join(ROOT, 'build', 'tray.png');

const MAX_CLIPS = 120;
const MAX_TEXT = 1_000_000;
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RETENTION_DAYS = 4;
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 30;
const REMOVED_RETENTION_MS = 7 * DAY_MS;
const RETENTION_SWEEP_MS = 60 * 60 * 1000;
const POLL_MS = 850;
const EDGE_POLL_MS = 55;
const EDGE_PX = 10;
// The deck only drops after the cursor rests on the top-centre edge this long.
// The user can adjust the delay between these limits from the deck settings.
const DEFAULT_EDGE_DWELL_MS = 1600;
const MIN_EDGE_DWELL_MS = 500;
const MAX_EDGE_DWELL_MS = 5000;
const LEAVE_GRACE_MS = 180;
const UPDATE_CHECK_DELAY_MS = 12_000;
const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const UPDATE_REVEAL_INTERVAL_MS = 30 * 60 * 1000;
const RELEASES_API = 'https://api.github.com/repos/AadritIND/Clipdeck/releases/latest';
const RELEASES_URL = 'https://github.com/AadritIND/Clipdeck/releases/latest';
const RELEASE_FETCH_MIN_MS = 10 * 60 * 1000;
const PASSWORD_MODES = ['mark', 'clear', 'off'];
const CLIP_GUARD_READY_TIMEOUT_MS = 4000;
const CLIP_GUARD_RESTART_MS = 1500;

// The renderer loads local files and image thumbnails through this scheme.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'clipdeck',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

app.setAppUserModelId(APP_ID);
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}
if (process.argv.includes('--inspect-ui')) {
  app.commandLine.appendSwitch('remote-debugging-port', '9222');
}

let panel = null;
let tray = null;
let clipStore = null;
let settingsStore = null;
let mediaDir = '';
let clips = [];
let removedClips = [];
let settings = {
  launchAtLogin: true,
  paused: false,
  seenWelcome: false,
  edgeDwellMs: DEFAULT_EDGE_DWELL_MS,
  retentionDays: DEFAULT_RETENTION_DAYS,
  historyLimit: MAX_CLIPS,
  passwordMode: 'mark',
  excludedApps: [],
};

let isReady = false;
let isOpen = false;
let isQuitting = false;
let revealQueued = false;
let pointerEntered = false;
let lastInsideAt = 0;
let hideTimer = null;
let edgeTimer = null;
let pollTimer = null;
let retentionTimer = null;
let blurArmAt = 0;
let edgeArmedAt = 0;
let edgeMustLeave = false;
let activeShortcut = '';
let pollBusy = false;
let lastTextHash = '';
let lastImageHash = '';
let watcherArmed = false;
let readyWarned = false;
let updateTimer = null;
let updateBusy = false;
let manualUpdateCheck = false;
let releaseBusy = false;
let releaseFetchedAt = 0;
let updateState = {
  enabled: false,
  status: 'idle',
  version: null,
  percent: 0,
  message: '',
  checkedAt: 0,
  notes: '',
  notesVersion: null,
  releaseUrl: RELEASES_URL,
  downloadUrl: '',
};

let clipGuard = null;
let clipGuardState = 'starting';
// Capture waits for the Windows guard on the first start so content that is
// already on the clipboard with a no-history flag is never saved.
let clipGuardFirstSettled = process.platform !== 'win32';
let clipGuardRestartTimer = null;
let clipMeta = {
  seq: 0,
  app: '',
  exclude: false,
  viewerIgnore: false,
  canInclude: 2,
  flagsOk: true,
};

const launchedHidden = process.argv.includes('--hidden') || process.argv.includes('--silent');
const idPattern = /^[a-zA-Z0-9-]{6,64}$/;

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function hashOf(value) {
  return crypto.createHash('sha1').update(value).digest('hex');
}

function newId() {
  return crypto.randomUUID();
}

function normalizePasswordMode(value) {
  return PASSWORD_MODES.includes(value) ? value : 'mark';
}

function normalizeAppName(value) {
  let name = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^.*[\\/]/, '');
  if (name.endsWith('.exe')) name = name.slice(0, -4);
  if (!/^[a-z0-9._ -]{1,80}$/.test(name)) return '';
  return name.trim();
}

function normalizeAppList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const list = [];
  for (const entry of value) {
    const name = normalizeAppName(entry);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    list.push(name);
    if (list.length >= 100) break;
  }
  return list;
}

// Heuristic for password-like text: a single token with mixed character
// classes, a known secret prefix, or a key=value secret assignment.
// Only new copies are checked; stored clips are never changed.
function looksLikePassword(text) {
  const value = String(text || '').trim();
  if (value.length < 8 || value.length > 256) return false;
  if (/^(sk-|pk-|rk-|ghp_|gho_|ghs_|ghu_|github_pat_|xox[baprs]-|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|eyJ[A-Za-z0-9_-]{8,}\.|glpat-|npm_|pypi-)/.test(value)) return true;
  if (/^(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|auth[_-]?token|client[_-]?secret)\s*[:=]\s*\S{4,}$/i.test(value)) return true;
  if (/\s/.test(value)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return false;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return false;
  // File paths are common copies, not passwords.
  if (/^[A-Za-z]:[\\/]/.test(value) || value.includes('\\') || /^\.\.?\//.test(value) || value.startsWith('/')) {
    return false;
  }
  if (value.length < 10) return false;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return false;
  if (/^[0-9a-f]{32,}$/i.test(value)) return true;
  if (!/^[A-Za-z0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?`~]{10,128}$/.test(value)) return false;
  const lower = /[a-z]/.test(value);
  const upper = /[A-Z]/.test(value);
  const digit = /[0-9]/.test(value);
  // A hyphen or underscore alone does not make a token password-like, so
  // slugs such as "invoice-2026-0001" stay normal text.
  const strongSymbol = /[^A-Za-z0-9_-]/.test(value);
  if (upper && lower && digit) return true;
  if (upper && lower && strongSymbol) return true;
  if ((lower || upper) && digit && strongSymbol) return true;
  return false;
}

function clampEdgeDwell(value) {
  const ms = Math.round(Number(value));
  if (!Number.isFinite(ms)) return DEFAULT_EDGE_DWELL_MS;
  return Math.max(MIN_EDGE_DWELL_MS, Math.min(MAX_EDGE_DWELL_MS, ms));
}

function edgeDwellSeconds() {
  return (clampEdgeDwell(settings.edgeDwellMs) / 1000).toFixed(1);
}

function clampRetentionDays(value) {
  const days = Math.round(Number(value));
  if (!Number.isFinite(days)) return DEFAULT_RETENTION_DAYS;
  return Math.max(MIN_RETENTION_DAYS, Math.min(MAX_RETENTION_DAYS, days));
}

function humanCount(n) {
  return n === 1 ? '1 clip' : `${n} clips`;
}

function clipPath(id, suffix = '') {
  return path.join(mediaDir, `${id}${suffix}.png`);
}

function removeMedia(id) {
  for (const file of [clipPath(id), clipPath(id, '.thumb')]) {
    try {
      fs.unlinkSync(file);
    } catch {
      /* already gone */
    }
  }
}

function publicClip(clip) {
  const image = clip.kind === 'image';
  return {
    id: clip.id,
    kind: clip.kind,
    text: clip.text || '',
    thumb: image ? `clipdeck://thumb/${clip.id}.png?v=${clip.createdAt}` : null,
    full: image ? `clipdeck://media/${clip.id}.png?v=${clip.createdAt}` : null,
    createdAt: clip.createdAt,
    lastUsedAt: clip.lastUsedAt,
    pinned: Boolean(clip.pinned),
    chars: clip.chars || 0,
    bytes: clip.bytes || 0,
    width: clip.width || 0,
    height: clip.height || 0,
    sensitive: Boolean(clip.sensitive),
  };
}

function publicRemovedClip(clip) {
  return { ...publicClip(clip), removedAt: clip.removedAt };
}

function allItems() {
  return clips.map(publicClip);
}

function allRemoved() {
  return removedClips.map(publicRemovedClip);
}

function saveClips() {
  clipStore.data.clips = clips;
  clipStore.data.removed = removedClips;
  clipStore.save();
}

function saveSettings() {
  settingsStore.data = { ...settingsStore.data, ...settings };
  settingsStore.save();
}

function sendToPanel(channel, payload) {
  if (panel && !panel.isDestroyed() && !panel.webContents.isDestroyed()) {
    panel.webContents.send(channel, payload);
  }
}

function broadcastClips() {
  sendToPanel('clips:updated', allItems());
  sendToPanel('removed:updated', allRemoved());
  updateTrayMenu();
}

function statePayload() {
  return {
    paused: Boolean(settings.paused),
    launchAtLogin: isLaunchAtLogin(),
    edgeDwellMs: clampEdgeDwell(settings.edgeDwellMs),
    retentionDays: clampRetentionDays(settings.retentionDays),
    shortcut: activeShortcut,
    passwordMode: settings.passwordMode,
    excludedApps: [...settings.excludedApps],
    version: app.getVersion(),
    platform: process.platform,
    electron: true,
    update: { ...updateState },
  };
}

function broadcastState() {
  sendToPanel('state:changed', statePayload());
  updateTrayMenu();
}

/* ------------------------------------------------------------------ */
/* storage                                                             */
/* ------------------------------------------------------------------ */

function isStoredClip(value) {
  if (!value || typeof value !== 'object') return false;
  if (!idPattern.test(String(value.id || ''))) return false;
  if (value.kind !== 'text' && value.kind !== 'image') return false;
  if (value.kind === 'text' && typeof value.text !== 'string') return false;
  if (value.kind === 'image' && !fs.existsSync(clipPath(value.id))) return false;
  return true;
}

function normalizeStored(value) {
  const clip = {
    id: value.id,
    kind: value.kind,
    text: value.kind === 'text' ? value.text : '',
    hash: typeof value.hash === 'string' ? value.hash : '',
    createdAt: Number(value.createdAt) || Date.now(),
    lastUsedAt: Number(value.lastUsedAt) || Number(value.createdAt) || Date.now(),
    pinned: Boolean(value.pinned),
    chars: Number(value.chars) || 0,
    bytes: Number(value.bytes) || 0,
    width: Number(value.width) || 0,
    height: Number(value.height) || 0,
  };
  // Only marked clips carry the flag, so existing saved clips stay unchanged.
  if (value.sensitive) clip.sensitive = true;
  return clip;
}

function normalizeRemoved(value) {
  return {
    ...normalizeStored(value),
    removedAt: Number(value.removedAt) || Date.now(),
  };
}

function initStorage() {
  const base = app.getPath('userData');
  mediaDir = path.join(base, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });

  clipStore = new JsonFile(path.join(base, 'clips.json'), { clips: [], removed: [] });
  settingsStore = new JsonFile(path.join(base, 'settings.json'), settings);
  settings = { ...settings, ...settingsStore.data };
  settings.edgeDwellMs = clampEdgeDwell(settings.edgeDwellMs);
  settings.retentionDays = clampRetentionDays(settings.retentionDays);
  settings.passwordMode = normalizePasswordMode(settings.passwordMode);
  settings.excludedApps = normalizeAppList(settings.excludedApps);

  // One-time repair: v1's dev-mode login item could vanish across restarts.
  // Re-arm startup once, then respect whatever the user chooses afterwards.
  if (!settings.autostartFixed) {
    settings.launchAtLogin = true;
    settings.autostartFixed = true;
    saveSettings();
  }

  const stored = Array.isArray(clipStore.data.clips) ? clipStore.data.clips : [];
  clips = stored.filter(isStoredClip).map(normalizeStored);
  const storedRemoved = Array.isArray(clipStore.data.removed) ? clipStore.data.removed : [];
  removedClips = storedRemoved.filter(isStoredClip).map(normalizeRemoved);

  // Repair any missing hashes so dedupe keeps working after upgrades.
  for (const clip of [...clips, ...removedClips]) {
    if (!clip.hash) {
      clip.hash =
        clip.kind === 'text'
          ? hashOf(`text:${clip.text}`)
          : hashOf(fs.readFileSync(clipPath(clip.id)));
    }
  }
  saveClips();
}

function pruneClips() {
  const limit = Math.max(20, Number(settings.historyLimit) || MAX_CLIPS);
  if (clips.length <= limit) return;
  const kept = [];
  const dropped = [];
  for (const clip of clips) {
    if (clip.pinned || kept.length < limit) kept.push(clip);
    else dropped.push(clip);
  }
  clips = kept;
  for (const clip of dropped) removeMedia(clip.id);
}

function purgeExpiredRemoved(now) {
  const kept = [];
  const expired = [];
  for (const clip of removedClips) {
    if (Number(clip.removedAt) + REMOVED_RETENTION_MS <= now) expired.push(clip);
    else kept.push(clip);
  }
  if (!expired.length) return 0;
  removedClips = kept;
  for (const clip of expired) removeMedia(clip.id);
  console.log(
    `[retention] cleared ${expired.length} clip${expired.length === 1 ? '' : 's'} from recently removed`,
  );
  return expired.length;
}

function purgeInactiveClips(now = Date.now()) {
  const cutoff = now - clampRetentionDays(settings.retentionDays) * DAY_MS;
  const kept = [];
  const removed = [];
  const cleared = [];
  for (const clip of clips) {
    const lastActive = Math.max(Number(clip.lastUsedAt) || 0, Number(clip.createdAt) || 0) || now;
    if (!clip.pinned && lastActive <= cutoff) {
      // Marked sensitive clips are deleted for good instead of entering the
      // seven-day Removed tab.
      if (clip.sensitive) cleared.push(clip);
      else removed.push(clip);
    } else kept.push(clip);
  }

  for (const clip of cleared) removeMedia(clip.id);

  const expiredCount = purgeExpiredRemoved(now);
  if (!removed.length && !cleared.length) {
    if (expiredCount) {
      saveClips();
      broadcastClips();
    }
    return 0;
  }

  clips = kept;
  for (const clip of removed) removedClips.unshift({ ...clip, removedAt: now });
  saveClips();
  if (cleared.length) {
    console.log(
      `[retention] cleared ${cleared.length} marked sensitive clip${cleared.length === 1 ? '' : 's'} for good`,
    );
  }
  if (removed.length) {
    console.log(
      `[retention] moved ${removed.length} inactive unpinned clip${removed.length === 1 ? '' : 's'} to recently removed`,
    );
  }
  broadcastClips();
  return removed.length + cleared.length;
}

function restoreRemovedEntry(entry, now) {
  if (entry.kind === 'image' && !fs.existsSync(clipPath(entry.id))) {
    removeMedia(entry.id);
    return false;
  }
  const clip = { ...entry };
  delete clip.removedAt;
  clip.lastUsedAt = now;
  clip.pinned = false;

  // If the same content was copied again after cleanup, keep that copy and
  // drop the old duplicate.
  const duplicate = clips.find((item) => item.hash && item.hash === clip.hash);
  if (duplicate) {
    duplicate.lastUsedAt = now;
    clips = [duplicate, ...clips.filter((item) => item !== duplicate)];
    if (clip.kind === 'image' && clip.id !== duplicate.id) removeMedia(clip.id);
  } else {
    clips.unshift(clip);
  }
  pruneClips();
  return true;
}

function restoreRemovedClip(id, now = Date.now()) {
  const empty = { items: allItems(), removed: allRemoved() };
  if (!idPattern.test(String(id || ''))) return { ok: false, ...empty };
  const entry = removedClips.find((item) => item.id === id);
  if (!entry) return { ok: false, ...empty };
  removedClips = removedClips.filter((item) => item !== entry);
  const ok = restoreRemovedEntry(entry, now);
  saveClips();
  broadcastClips();
  return { ok, items: allItems(), removed: allRemoved() };
}

/* ------------------------------------------------------------------ */
/* clipboard guard (Windows)                                           */
/* ------------------------------------------------------------------ */

function handleClipGuardLine(line) {
  let meta;
  try {
    meta = JSON.parse(line);
  } catch {
    return;
  }
  if (!meta || typeof meta !== 'object') return;
  clipMeta = {
    seq: Number(meta.seq) || 0,
    app: normalizeAppName(meta.app || ''),
    exclude: Boolean(meta.exclude),
    viewerIgnore: Boolean(meta.viewerIgnore),
    canInclude: Number.isFinite(Number(meta.canInclude)) ? Number(meta.canInclude) : 2,
    flagsOk: meta.flagsOk !== false,
  };
  if (!clipGuardFirstSettled) {
    clipGuardFirstSettled = true;
    console.log('[privacy] clipboard guard ready');
  }
}

function startClipGuard() {
  if (process.platform !== 'win32' || isQuitting) return;
  let script = '';
  try {
    script = fs.readFileSync(path.join(__dirname, 'clip-guard.ps1'), 'utf8');
  } catch (error) {
    console.error('[privacy] clipboard guard script is missing', error.message);
    clipGuardState = 'unavailable';
    clipGuardFirstSettled = true;
    return;
  }
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  let child;
  try {
    child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-EncodedCommand',
        encoded,
      ],
      {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, CLIPDECK_GUARD_PARENT: String(process.pid) },
      },
    );
  } catch (error) {
    console.error('[privacy] could not start the clipboard guard', error.message);
    clipGuardState = 'unavailable';
    clipGuardFirstSettled = true;
    return;
  }

  clipGuard = child;
  clipGuardState = 'starting';
  clipMeta = { seq: 0, app: '', exclude: false, viewerIgnore: false, canInclude: 2, flagsOk: true };

  const settle = setTimeout(() => {
    if (clipGuard !== child || clipGuardState !== 'starting') return;
    clipGuardState = 'unavailable';
    if (!clipGuardFirstSettled) {
      clipGuardFirstSettled = true;
      console.warn(
        '[privacy] clipboard guard did not start; Windows clipboard flags and excluded apps are not checked',
      );
    }
  }, CLIP_GUARD_READY_TIMEOUT_MS);

  let buffer = '';
  let errBuffer = '';
  if (child.stdout) {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) handleClipGuardLine(line);
      }
      if (buffer.length > 8192) buffer = '';
    });
  }
  if (child.stderr) {
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      errBuffer = (errBuffer + chunk).slice(-2000);
    });
  }

  child.on('error', (error) => {
    clearTimeout(settle);
    console.error('[privacy] clipboard guard failed:', error && error.message ? error.message : error);
    if (clipGuard !== child) return;
    clipGuard = null;
    clipGuardState = 'unavailable';
    clipGuardFirstSettled = true;
  });

  child.on('exit', (code) => {
    clearTimeout(settle);
    if (clipGuard !== child) return;
    clipGuard = null;
    if (isQuitting) return;
    if (clipGuardState === 'starting') {
      clipGuardState = 'unavailable';
      if (!clipGuardFirstSettled) clipGuardFirstSettled = true;
    }
    if (errBuffer.trim()) {
      console.warn('[privacy] clipboard guard output:', errBuffer.trim().split(/\r?\n/).slice(-2).join(' | '));
    }
    console.warn(`[privacy] clipboard guard stopped (${code}); restarting`);
    clipMeta = { seq: 0, app: '', exclude: false, viewerIgnore: false, canInclude: 2, flagsOk: true };
    clipGuardState = 'starting';
    clearTimeout(clipGuardRestartTimer);
    clipGuardRestartTimer = setTimeout(() => {
      if (!isQuitting) startClipGuard();
    }, CLIP_GUARD_RESTART_MS);
  });
}

function stopClipGuard() {
  clearTimeout(clipGuardRestartTimer);
  if (clipGuard) {
    try {
      clipGuard.kill();
    } catch {
      /* already gone */
    }
    clipGuard = null;
  }
}

function clipboardSkipReason() {
  if (!clipMeta.flagsOk) return 'the Windows clipboard flags could not be read';
  if (clipMeta.exclude || clipMeta.viewerIgnore || clipMeta.canInclude === 0 || clipMeta.canInclude === -1) {
    return 'the source app marked it not for history';
  }
  if (clipMeta.app && settings.excludedApps.includes(clipMeta.app)) {
    return `excluded app (${clipMeta.app})`;
  }
  return '';
}

/* ------------------------------------------------------------------ */
/* clipboard capture                                                   */
/* ------------------------------------------------------------------ */

function bumpExisting(clip, now) {
  clip.createdAt = now;
  clip.lastUsedAt = now;
  clips = [clip, ...clips.filter((entry) => entry !== clip)];
  saveClips();
  broadcastClips();
}

function captureText(text, hash) {
  if (text.length > MAX_TEXT) return;
  let sensitive = false;
  if (settings.passwordMode !== 'off' && looksLikePassword(text)) {
    if (settings.passwordMode === 'clear') {
      console.log('[privacy] skipped password-like text (auto-clear is on)');
      return;
    }
    sensitive = true;
  }
  const now = Date.now();
  console.log(`[clipboard] text captured (${text.length} chars)${sensitive ? ' · marked sensitive' : ''}`);
  const existing = clips.find((clip) => clip.hash === hash);
  if (existing) {
    bumpExisting(existing, now);
    return;
  }
  const clip = {
    id: newId(),
    kind: 'text',
    text,
    hash,
    createdAt: now,
    lastUsedAt: now,
    pinned: false,
    chars: text.length,
  };
  if (sensitive) clip.sensitive = true;
  clips.unshift(clip);
  pruneClips();
  saveClips();
  broadcastClips();
}

function captureImage(image, hash) {
  const now = Date.now();
  const existing = clips.find((clip) => clip.hash === hash);
  if (existing) {
    bumpExisting(existing, now);
    return;
  }

    const png = image.toPNG();
  if (!png || png.length > MAX_IMAGE_BYTES) return;
  const id = newId();
  const size = image.getSize();
  console.log(`[clipboard] image captured (${size.width}x${size.height}, ${Math.round(png.length / 1024)} KB)`);
  try {
    fs.writeFileSync(clipPath(id), png);
    const thumbWidth = Math.min(640, size.width);
    const thumb = size.width > thumbWidth ? image.resize({ width: thumbWidth, quality: 'good' }) : image;
    fs.writeFileSync(clipPath(id, '.thumb'), thumb.toPNG());
  } catch (error) {
    console.error('[clipboard] could not persist image', error);
    removeMedia(id);
    return;
  }

  clips.unshift({
    id,
    kind: 'image',
    text: '',
    hash,
    createdAt: now,
    lastUsedAt: now,
    pinned: false,
    bytes: png.length,
    width: size.width,
    height: size.height,
  });
  pruneClips();
  saveClips();
  broadcastClips();
}

function pollClipboard() {
  if (pollBusy || settings.paused) return;
  if (!clipGuardFirstSettled) return;
  if (!isReady) {
    if (!readyWarned) {
      readyWarned = true;
      console.log('[clipboard] waiting for the panel to load');
    }
    return;
  }
  if (!watcherArmed) {
    watcherArmed = true;
    console.log('[clipboard] watcher armed');
  }
  pollBusy = true;
  try {
    const text = clipboard.readText();
    if (text && text.trim()) {
      const hash = hashOf(`text:${text}`);
      if (hash !== lastTextHash) {
        lastTextHash = hash;
        lastImageHash = '';
        const reason = clipboardSkipReason();
        if (reason) {
          console.log(`[privacy] skipped clipboard capture: ${reason}`);
          return;
        }
        captureText(text, hash);
      }
      return;
    }

    const image = clipboard.readImage();
    if (image.isEmpty()) return;
    const size = image.getSize();
    if (size.width < 8 || size.height < 8) return;

    // Hash a tiny probe so a 4K screenshot isn't reserialized every tick.
    const probe = image.resize({ width: 48, height: 48, quality: 'good' });
    const hash = hashOf(probe.toBitmap());
    if (hash !== lastImageHash) {
      lastImageHash = hash;
      lastTextHash = '';
      const reason = clipboardSkipReason();
      if (reason) {
        console.log(`[privacy] skipped clipboard capture: ${reason}`);
        return;
      }
      captureImage(image, hash);
    }
  } catch (error) {
    console.error('[clipboard] poll failed', error);
  } finally {
    pollBusy = false;
  }
}

/* ------------------------------------------------------------------ */
/* startup shortcut                                                    */
/* ------------------------------------------------------------------ */

function startupLinkPath() {
  return path.join(
    app.getPath('appData'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'ClipDeck.lnk',
  );
}

/**
 * A real Startup shortcut is far more dependable than app.setLoginItemSettings
 * when the app runs from electron.exe in development: it points at the project
 * by absolute path, survives restarts, and shows up in Task Manager > Startup.
 */
function updateWindowsShortcut(enabled) {
  const link = startupLinkPath();
  try {
    if (!enabled) {
      fs.rmSync(link, { force: true });
    } else {
      fs.mkdirSync(path.dirname(link), { recursive: true });
      const script = [
        '$ErrorActionPreference = "Stop"',
        '$ws = New-Object -ComObject WScript.Shell',
        '$sc = $ws.CreateShortcut($env:CLIPDECK_LINK)',
        '$sc.TargetPath = $env:CLIPDECK_TARGET',
        '$sc.Arguments = $env:CLIPDECK_ARGS',
        '$sc.WorkingDirectory = $env:CLIPDECK_CWD',
        '$sc.IconLocation = "$($env:CLIPDECK_TARGET),0"',
        '$sc.Description = "ClipDeck clipboard deck"',
        '$sc.Save()',
      ].join('; ');
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
        {
          windowsHide: true,
          timeout: 20000,
          env: {
            ...process.env,
            CLIPDECK_LINK: link,
            CLIPDECK_TARGET: process.execPath,
            CLIPDECK_ARGS: app.isPackaged ? '--hidden' : `"${ROOT}" --hidden`,
            CLIPDECK_CWD: app.isPackaged ? path.dirname(process.execPath) : ROOT,
          },
        },
      );
      console.log(`[login] startup shortcut written: ${fs.existsSync(link)}`);
    }
  } catch (error) {
    console.error('[login] could not update the startup shortcut:', error.message);
  }
  return fs.existsSync(link);
}

function isLaunchAtLogin() {
  try {
    if (process.platform === 'win32') return fs.existsSync(startupLinkPath());
    if (process.platform === 'darwin') return Boolean(app.getLoginItemSettings().openAtLogin);
  } catch {
    /* unreadable */
  }
  return false;
}

function setLaunchAtLogin(enabled) {
  try {
    if (process.platform === 'win32') return updateWindowsShortcut(Boolean(enabled));
    if (process.platform === 'darwin') {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
      return isLaunchAtLogin();
    }
  } catch (error) {
    console.error('[login] could not update the startup item', error);
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* panel                                                               */
/* ------------------------------------------------------------------ */

function boundsFor(display) {
  const area = display.workArea;
  // A compact centered workspace: a sidebar, a clip list, and a preview.
  // It stays anchored to the top edge where the pointer reveals it.
  const width = Math.round(
    Math.min(920, Math.max(800, area.width * 0.62), area.width - 32),
  );
  const height = Math.round(
    Math.min(510, Math.max(430, area.height * 0.48), area.height - 24),
  );
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y),
    width,
    height,
  };
}

function insideBounds(point, bounds) {
  return (
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
  );
}

function createPanel() {
  panel = new BrowserWindow({
    ...boundsFor(screen.getPrimaryDisplay()),
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    title: 'ClipDeck',
    icon: APP_ICON,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: true,
    },
  });

  panel.setMenu(null);
  panel.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform === 'darwin') {
    panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  panel.loadFile(RENDERER);

  panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  panel.webContents.on('will-navigate', (event) => event.preventDefault());
  panel.webContents.on('did-fail-load', (_event, code, description) => {
    console.error('[panel] failed to load', code, description);
  });
  panel.webContents.on('render-process-gone', (_event, details) => {
    console.error('[panel] renderer gone', details);
  });
  panel.webContents.on('console-message', (...args) => {
    const first = args[0];
    if (first && typeof first === 'object' && typeof first.message === 'string') {
      console.log('[renderer]', first.message);
    } else if (typeof args[2] === 'string') {
      console.log('[renderer]', args[2]);
    }
  });

  panel.on('blur', () => {
    if (!isOpen || isQuitting) return;
    if (Date.now() < blurArmAt) return;
    if (panel.webContents.isDevToolsOpened()) return;
    hidePanel('blur');
  });

  panel.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    hidePanel('close');
  });

  panel.on('closed', () => {
    panel = null;
  });

  panel.webContents.on('did-finish-load', () => {
    isReady = true;
    console.log('[panel] renderer loaded');
    panel.webContents.send('updates:state', { ...updateState });
    if (revealQueued) {
      revealQueued = false;
      revealPanel('queued');
    }
  });
}

function revealPanel(reason = 'manual') {
  if (!panel || panel.isDestroyed()) return;
  if (!isReady) {
    revealQueued = true;
    return;
  }

  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const bounds = boundsFor(display);
  panel.setBounds(bounds);
  panel.setAlwaysOnTop(true, 'screen-saver');

  if (!isOpen) {
    clearTimeout(hideTimer);
    console.log('[panel] reveal ←', reason);
    isOpen = true;
    pointerEntered = reason === 'edge' || insideBounds(cursor, bounds);
    lastInsideAt = Date.now();
    blurArmAt = Date.now() + 320;
    saveSettings();
    updateTrayMenu();
  }

  if (panel.isMinimized()) panel.restore();

  // Hovering the screen edge must never steal keystrokes from the app you are
  // typing in. Hotkey/tray openings do take focus so the keyboard works there.
  if (reason === 'edge') {
    panel.showInactive();
  } else {
    panel.show();
    panel.focus();
    panel.webContents.focus();
  }
  panel.webContents.send('panel:reveal', { reason, focused: reason !== 'edge' });
  maybeCheckForUpdates();
}

function hidePanel(reason = 'manual') {
  if (!panel || panel.isDestroyed() || !isOpen) return;
  isOpen = false;
  pointerEntered = false;
  console.log('[panel] hide ←', reason);
  edgeMustLeave = true;
  updateTrayMenu();
  panel.webContents.send('panel:conceal', { reason });
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (!isOpen && panel && !panel.isDestroyed()) panel.hide();
  }, 430);
}

function finishHide() {
  clearTimeout(hideTimer);
  if (!isOpen && panel && !panel.isDestroyed()) panel.hide();
}

function togglePanel(reason) {
  if (isOpen) hidePanel(reason);
  else revealPanel(reason);
}

/* ------------------------------------------------------------------ */
/* edge detection                                                      */
/* ------------------------------------------------------------------ */

function watchEdge() {
  if (!isReady || !panel) return;
  const point = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(point);
  const area = display.workArea;
  const half = Math.min(480, area.width * 0.25);
  const inEdge =
    point.y >= area.y - 1 &&
    point.y <= area.y + EDGE_PX &&
    Math.abs(point.x - (area.x + area.width / 2)) <= half;

  if (!inEdge) {
    edgeArmedAt = 0;
    edgeMustLeave = false;
    return;
  }

  if (isOpen) return;
  if (edgeMustLeave) return;

  if (!edgeArmedAt) {
    edgeArmedAt = Date.now();
    return;
  }
  if (Date.now() - edgeArmedAt < clampEdgeDwell(settings.edgeDwellMs)) return;

  edgeArmedAt = 0;
  revealPanel('edge');
}

function watchDismissal(point) {
  if (!isOpen || !panel) return;
  const bounds = panel.getBounds();
  if (insideBounds(point, bounds)) {
    pointerEntered = true;
    lastInsideAt = Date.now();
    return;
  }
  // Only close after the pointer has actually been inside once: a keyboard-open
  // panel with the cursor parked elsewhere should not vanish immediately.
  if (pointerEntered && Date.now() - lastInsideAt > LEAVE_GRACE_MS) {
    hidePanel('leave');
  }
}

function startMonitors() {
  pollTimer = setInterval(pollClipboard, POLL_MS);
  retentionTimer = setInterval(purgeInactiveClips, RETENTION_SWEEP_MS);
  edgeTimer = setInterval(() => {
    if (!panel || !isReady) return;
    const point = screen.getCursorScreenPoint();
    watchEdge();
    watchDismissal(point);
  }, EDGE_POLL_MS);
}

/* ------------------------------------------------------------------ */
/* tray                                                                */
/* ------------------------------------------------------------------ */

function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const launchAtLogin = isLaunchAtLogin();
  const menu = Menu.buildFromTemplate([
    {
      label: isOpen ? 'Hide ClipDeck' : 'Open ClipDeck',
      accelerator: activeShortcut || undefined,
      click: () => togglePanel('tray'),
    },
    { type: 'separator' },
    {
      label: settings.paused ? 'Resume watching clipboard' : 'Pause watching clipboard',
      click: () => setPaused(!settings.paused),
    },
    {
      label: 'Launch at login',
      type: 'checkbox',
      checked: launchAtLogin,
      click: (item) => {
        const actual = setLaunchAtLogin(item.checked);
        settings.launchAtLogin = actual;
        saveSettings();
        broadcastState();
      },
    },
    { type: 'separator' },
    updateTrayItem(),
    { type: 'separator' },
    { label: humanCount(clips.length), enabled: false },
    {
      label: 'Clear history…',
      enabled: clips.length > 0,
      click: () => clearHistory(true),
    },
    { type: 'separator' },
    { label: 'Quit ClipDeck', click: quitApp },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(
    `ClipDeck — ${humanCount(clips.length)}${settings.paused ? ' · paused' : ''} · hold top edge ${edgeDwellSeconds()}s`,
  );
}

function createTray() {
  let icon = nativeImage.createFromPath(TRAY_ICON);
  if (icon.isEmpty()) icon = nativeImage.createFromPath(APP_ICON);
  tray = new Tray(icon);
  tray.setToolTip('ClipDeck');
  tray.on('click', () => togglePanel('tray'));
  tray.on('double-click', () => revealPanel('tray'));
  updateTrayMenu();
}

/* ------------------------------------------------------------------ */
/* actions                                                             */
/* ------------------------------------------------------------------ */

function setPaused(paused) {
  settings.paused = Boolean(paused);
  saveSettings();
  broadcastState();
  if (!settings.paused) {
    pollClipboard();
  }
}

function clearHistory(confirmFirst) {
  if (confirmFirst && clips.length > 0) {
    const choice = dialog.showMessageBoxSync({
      type: 'warning',
      buttons: ['Cancel', 'Clear everything'],
      defaultId: 0,
      cancelId: 0,
      title: 'Clear ClipDeck history?',
      message: 'Clear all clipboard history?',
      detail: 'Pinned clips and saved images will be deleted. This cannot be undone.',
      noLink: true,
    });
    if (choice !== 1) return { ok: false, cancelled: true, items: allItems() };
  }
  for (const clip of clips) removeMedia(clip.id);
  for (const clip of removedClips) removeMedia(clip.id);
  clips = [];
  removedClips = [];
  saveClips();
  broadcastClips();
  return { ok: true, items: [], removed: [] };
}

function quitApp() {
  isQuitting = true;
  stopClipGuard();
  clearInterval(pollTimer);
  clearInterval(retentionTimer);
  clearInterval(edgeTimer);
  clearTimeout(hideTimer);
  globalShortcut.unregisterAll();
  if (tray && !tray.isDestroyed()) tray.destroy();
  app.quit();
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  ipcMain.handle('state:get', () => ({
    ...statePayload(),
    items: allItems(),
    removed: allRemoved(),
  }));

  ipcMain.handle('clips:list', () => allItems());

  ipcMain.handle('removed:list', () => allRemoved());
  ipcMain.handle('removed:restore', (_event, id) => restoreRemovedClip(id));

  ipcMain.handle('clips:copy', (_event, id) => {
    if (!idPattern.test(String(id || ''))) return { ok: false, items: allItems() };
    const clip = clips.find((entry) => entry.id === id);
    if (!clip) return { ok: false, items: allItems() };

    try {
      if (clip.kind === 'image') {
        const image = nativeImage.createFromPath(clipPath(clip.id));
        if (image.isEmpty()) {
          removeMedia(clip.id);
          clips = clips.filter((entry) => entry !== clip);
          saveClips();
          broadcastClips();
          return { ok: false, items: allItems() };
        }
        clipboard.writeImage(image);
        lastImageHash = clip.hash;
        lastTextHash = '';
      } else {
        clipboard.writeText(clip.text);
        lastTextHash = clip.hash;
        lastImageHash = '';
      }
      clip.lastUsedAt = Date.now();
      saveClips();
      return { ok: true, kind: clip.kind, items: allItems() };
    } catch (error) {
      console.error('[clipboard] copy failed', error);
      return { ok: false, items: allItems() };
    }
  });

  ipcMain.handle('clips:pin', (_event, id) => {
    const clip = clips.find((entry) => entry.id === id);
    if (!clip) return { ok: false, items: allItems() };
    clip.pinned = !clip.pinned;
    saveClips();
    updateTrayMenu();
    return { ok: true, pinned: clip.pinned, items: allItems() };
  });

  ipcMain.handle('clips:remove', (_event, id) => {
    const clip = clips.find((entry) => entry.id === id);
    if (!clip) return { ok: false, items: allItems() };
    clips = clips.filter((entry) => entry !== clip);
    removeMedia(clip.id);
    saveClips();
    updateTrayMenu();
    return { ok: true, items: allItems() };
  });

  ipcMain.handle('clips:clear', () => clearHistory(false));

  ipcMain.handle('watch:set', (_event, paused) => {
    setPaused(paused);
    return statePayload();
  });

  ipcMain.handle('settings:launchAtLogin', (_event, enabled) => {
    const actual = setLaunchAtLogin(enabled);
    settings.launchAtLogin = actual;
    saveSettings();
    broadcastState();
    return { ...statePayload(), launchAtLogin: actual };
  });

  ipcMain.handle('settings:edgeDwell', (_event, seconds) => {
    settings.edgeDwellMs = clampEdgeDwell(Number(seconds) * 1000);
    saveSettings();
    broadcastState();
    return statePayload();
  });

  ipcMain.handle('settings:retentionDays', (_event, days) => {
    settings.retentionDays = clampRetentionDays(days);
    saveSettings();
    purgeInactiveClips();
    broadcastState();
    return statePayload();
  });

  ipcMain.handle('privacy:setPasswordMode', (_event, mode) => {
    settings.passwordMode = normalizePasswordMode(mode);
    saveSettings();
    broadcastState();
    return statePayload();
  });

  ipcMain.handle('privacy:setExcludedApps', (_event, apps) => {
    settings.excludedApps = normalizeAppList(apps);
    saveSettings();
    broadcastState();
    return statePayload();
  });

  ipcMain.handle('updates:get', () => ({ ...updateState }));
  ipcMain.handle('updates:check', () => checkForUpdates(true));
  ipcMain.handle('updates:download', () => downloadUpdate());
  ipcMain.handle('updates:install', () => installUpdate());
  ipcMain.handle('updates:clearError', () => clearUpdateError());
  ipcMain.handle('updates:openDownload', () => openUpdateLink('download'));
  ipcMain.handle('updates:openRelease', () => openUpdateLink('release'));

  ipcMain.on('panel:hide', () => hidePanel('renderer'));
  ipcMain.on('panel:concealed', () => finishHide());
  ipcMain.on('panel:pointer', (_event, inside) => {
    if (!isOpen) return;
    if (inside) {
      pointerEntered = true;
      lastInsideAt = Date.now();
    } else if (pointerEntered) {
      lastInsideAt = Math.min(lastInsideAt, Date.now() - LEAVE_GRACE_MS - 1);
    }
  });
}

/* ------------------------------------------------------------------ */
/* shortcuts                                                           */
/* ------------------------------------------------------------------ */

function registerShortcuts() {
  const candidates = ['Control+Alt+V', 'Control+Shift+Space', 'Control+Alt+C'];
  for (const accelerator of candidates) {
    try {
      if (globalShortcut.register(accelerator, () => togglePanel('hotkey'))) {
        activeShortcut = accelerator;
        break;
      }
    } catch {
      /* try the next one */
    }
  }
  if (!activeShortcut) console.warn('[shortcut] no global shortcut could be registered');
}

/* ------------------------------------------------------------------ */
/* updates                                                             */
/* ------------------------------------------------------------------ */

function downloadUrlFor(version) {
  const clean = String(version || '').replace(/^v/i, '');
  return clean
    ? `https://github.com/AadritIND/Clipdeck/releases/download/v${clean}/ClipDeck-Setup-${clean}.exe`
    : RELEASES_URL;
}

function cleanReleaseNotes(value) {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    return value
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return typeof entry === 'string' ? entry : '';
        const note = String(entry.note || '').trim();
        const version = String(entry.version || '').replace(/^v/i, '');
        if (!note) return '';
        return version ? `v${version}\n${note}` : note;
      })
      .filter(Boolean)
      .join('\n\n');
  }
  return '';
}

async function refreshReleaseInfo(force = false) {
  if (releaseBusy) return;
  if (!force && releaseFetchedAt && Date.now() - releaseFetchedAt < RELEASE_FETCH_MIN_MS) return;
  releaseBusy = true;
  try {
    const response = await fetch(RELEASES_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'ClipDeck',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    const data = await response.json();
    const version = String((data && data.tag_name) || '').replace(/^v/i, '') || null;
    const assets = Array.isArray(data && data.assets) ? data.assets : [];
    const installer = assets.find((asset) =>
      /^ClipDeck-Setup-.*\.exe$/i.test(String((asset && asset.name) || '')),
    );
    releaseFetchedAt = Date.now();
    setUpdateState({
      notes: cleanReleaseNotes(data && data.body),
      notesVersion: version,
      releaseUrl: (data && data.html_url) || RELEASES_URL,
      downloadUrl:
        (installer && installer.browser_download_url) || downloadUrlFor(version),
    });
  } catch (error) {
    console.error(
      '[updater] could not load the release notes:',
      error && error.message ? error.message : error,
    );
  } finally {
    releaseBusy = false;
  }
}

function clearUpdateError() {
  if (updateState.status === 'checking' || updateState.status === 'downloading') {
    return { ...updateState };
  }
  const status =
    updateState.status === 'error' ? (updateState.version ? 'available' : 'idle') : updateState.status;
  setUpdateState({
    status,
    message: '',
    percent: status === 'available' ? 0 : updateState.percent,
  });
  return { ...updateState };
}

async function openUpdateLink(kind) {
  const url =
    kind === 'release'
      ? updateState.releaseUrl || RELEASES_URL
      : updateState.downloadUrl ||
        (updateState.version ? downloadUrlFor(updateState.version) : RELEASES_URL);
  try {
    await shell.openExternal(url);
    return { ok: true, url };
  } catch (error) {
    console.error('[updater] could not open the link', error && error.message ? error.message : error);
    return { ok: false, url };
  }
}

function updateTrayItem() {
  if (!app.isPackaged) {
    return { label: 'Check for updates…', enabled: false };
  }
  if (updateState.status === 'available') {
    return {
      label: `Download update v${updateState.version || ''}`.trim(),
      click: () => downloadUpdate(),
    };
  }
  if (updateState.status === 'downloading') {
    return {
      label: `Downloading update… ${Math.round(updateState.percent || 0)}%`,
      enabled: false,
    };
  }
  if (updateState.status === 'downloaded') {
    return { label: 'Restart to install the update', click: () => installUpdate() };
  }
  if (updateState.status === 'checking') {
    return { label: 'Checking for updates…', enabled: false };
  }
  return { label: 'Check for updates…', click: () => checkForUpdates(true) };
}

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  sendToPanel('updates:state', { ...updateState });
  updateTrayMenu();
}

function showUpdateBalloon(title, content) {
  if (!tray || tray.isDestroyed()) return;
  try {
    tray.displayBalloon({
      title,
      content,
      icon: nativeImage.createFromPath(APP_ICON),
      noSound: true,
    });
  } catch {
    /* Notifications are optional. */
  }
}

function initUpdater() {
  updateState.enabled = app.isPackaged;
  if (!app.isPackaged) {
    updateState.message = 'Update checks are available in the installed Windows app.';
    return;
  }

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = console;

  autoUpdater.on('update-available', (info) => {
    const version = info && info.version ? info.version : null;
    const notes = cleanReleaseNotes(info && info.releaseNotes);
    setUpdateState({
      status: 'available',
      version,
      percent: 0,
      message: '',
      checkedAt: Date.now(),
      ...(notes ? { notes, notesVersion: version } : {}),
    });
    refreshReleaseInfo(true);
    if (manualUpdateCheck) {
      showUpdateBalloon(
        'ClipDeck update available',
        `Version ${updateState.version} is ready to download.`,
      );
      manualUpdateCheck = false;
    }
  });

  autoUpdater.on('update-not-available', () => {
    setUpdateState({
      status: 'idle',
      version: null,
      percent: 0,
      message: '',
      checkedAt: Date.now(),
    });
    if (manualUpdateCheck) {
      showUpdateBalloon(
        'ClipDeck is up to date',
        `You are running the latest version (${app.getVersion()}).`,
      );
      manualUpdateCheck = false;
    }
  });

  autoUpdater.on('download-progress', (progress) => {
    setUpdateState({
      status: 'downloading',
      percent: Math.max(0, Math.min(100, Math.round(Number(progress && progress.percent) || 0))),
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    setUpdateState({
      status: 'downloaded',
      version: info && info.version ? info.version : updateState.version,
      percent: 100,
      message: '',
      checkedAt: Date.now(),
    });
    showUpdateBalloon('ClipDeck update ready', 'Open the deck and choose Restart to update.');
  });

  autoUpdater.on('error', (error) => {
    const message = error && error.message ? error.message : String(error || 'Unknown update error');
    console.error('[updater]', message);
    const wasDownloading = updateState.status === 'downloading';
    const wasManual = manualUpdateCheck;
    manualUpdateCheck = false;
    setUpdateState({
      status: wasManual || wasDownloading ? 'error' : 'idle',
      percent: wasDownloading ? updateState.percent : 0,
      message,
      checkedAt: Date.now(),
    });
    if (wasManual) {
      showUpdateBalloon('ClipDeck update check failed', 'Open the tray menu to try again.');
    }
  });

  updateTimer = setInterval(() => checkForUpdates(false), UPDATE_CHECK_INTERVAL_MS);
  setTimeout(maybeCheckForUpdates, UPDATE_CHECK_DELAY_MS);
  refreshReleaseInfo();
  updateTrayMenu();
}

async function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    return { ...updateState, message: 'Update checks are available in the installed app.' };
  }
  if (updateBusy || updateState.status === 'downloaded') return { ...updateState };

  updateBusy = true;
  manualUpdateCheck = Boolean(manual);
  if (manual) {
    setUpdateState({ status: 'checking', message: 'Checking for updates…', percent: 0 });
  }

  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    const message = error && error.message ? error.message : String(error || 'Unknown update error');
    console.error('[updater] check failed', message);
    const wasManual = manualUpdateCheck;
    manualUpdateCheck = false;
    setUpdateState({
      status: wasManual
        ? 'error'
        : updateState.status === 'available' || updateState.status === 'downloaded'
          ? updateState.status
          : 'idle',
      message,
      checkedAt: Date.now(),
    });
    if (wasManual) {
      showUpdateBalloon('ClipDeck update check failed', 'Open the tray menu to try again.');
    }
  } finally {
    updateBusy = false;
  }

  refreshReleaseInfo(Boolean(manual));
  return { ...updateState };
}

async function downloadUpdate() {
  if (!app.isPackaged) return { ...updateState };
  if (updateBusy) return { ...updateState };
  if (updateState.status !== 'available' && updateState.status !== 'error') {
    return { ...updateState };
  }

  updateBusy = true;
  manualUpdateCheck = false;
  setUpdateState({ status: 'downloading', percent: 0, message: '' });

  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    const message = error && error.message ? error.message : String(error || 'Unknown update error');
    console.error('[updater] download failed', message);
    setUpdateState({ status: 'error', message, checkedAt: Date.now() });
  } finally {
    updateBusy = false;
  }

  return { ...updateState };
}

function installUpdate() {
  if (updateState.status !== 'downloaded') return { ok: false, ...updateState };
  setImmediate(() => {
    try {
      isQuitting = true;
      autoUpdater.quitAndInstall(true, true);
    } catch (error) {
      isQuitting = false;
      console.error('[updater] could not start the installer', error);
    }
  });
  return { ok: true, ...updateState };
}

function maybeCheckForUpdates() {
  if (!app.isPackaged || updateBusy || updateState.status === 'downloaded') return;
  if (Date.now() - updateState.checkedAt < UPDATE_REVEAL_INTERVAL_MS) return;
  checkForUpdates(false);
}

/* ------------------------------------------------------------------ */
/* app lifecycle                                                       */
/* ------------------------------------------------------------------ */

app.on('second-instance', () => revealPanel('second-instance'));

app.on('before-quit', () => {
  isQuitting = true;
  stopClipGuard();
  clearInterval(pollTimer);
  clearInterval(retentionTimer);
  clearInterval(edgeTimer);
  clearInterval(updateTimer);
  globalShortcut.unregisterAll();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // Tray app: stay alive until Quit is chosen.
});

app.on('activate', () => {
  if (!isQuitting) revealPanel('activate');
});

app.whenReady().then(() => {
  initStorage();
  purgeInactiveClips();
  startClipGuard();

  protocol.handle('clipdeck', (request) => {
    try {
      const url = new URL(request.url);
      const route = url.hostname;
      const raw = decodeURIComponent(url.pathname.replace(/^\//, ''));
      if (!/^[a-zA-Z0-9-]+\.png$/.test(raw)) {
        return new Response('Not found', { status: 404 });
      }
      const name = route === 'thumb' ? raw.replace(/\.png$/, '.thumb.png') : raw;
      if (route !== 'thumb' && route !== 'media') {
        return new Response('Not found', { status: 404 });
      }
      const file = path.join(mediaDir, name);
      if (!file.startsWith(mediaDir + path.sep) || !fs.existsSync(file)) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(fs.readFileSync(file), {
        headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' },
      });
    } catch {
      return new Response('Bad request', { status: 400 });
    }
  });

  const firstRun = !settings.seenWelcome;
  if (firstRun) {
    settings.seenWelcome = true;
    saveSettings();
  }

  // Keep an existing login shortcut pointed at this executable. This matters
  // when moving from the dev build to the installed app: the shortcut should
  // follow the executable that is actually running.
  if (settings.launchAtLogin || isLaunchAtLogin()) {
    const actual = setLaunchAtLogin(true);
    settings.launchAtLogin = actual;
    saveSettings();
  }
  console.log(
    `[login] start at login: ${isLaunchAtLogin() ? 'on' : 'off'}${process.platform === 'win32' ? ` · ${startupLinkPath()}` : ''}`,
  );

  initUpdater();
  createPanel();
  createTray();
  registerIpc();
  registerShortcuts();
  updateTrayMenu();
  startMonitors();

  // Capture the already-loaded clipboard shortly after boot.
  setTimeout(pollClipboard, 700);

  panel.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (firstRun && !launchedHidden) {
        revealPanel('welcome');
        setTimeout(() => {
          try {
            tray.displayBalloon({
              title: 'ClipDeck is live',
              content: `Rest the cursor on the top-centre edge for ${edgeDwellSeconds()} seconds, or press ${activeShortcut}. Closing the panel leaves ClipDeck in the tray.`,
              icon: nativeImage.createFromPath(APP_ICON),
              noSound: true,
            });
          } catch {
            /* balloons are a nice-to-have */
          }
        }, 1800);
      }
    }, 500);
  });

  console.log(
    `[clipdeck] ready · ${clips.length} clips · shortcut ${activeShortcut || 'none'} · paused ${settings.paused ? 'yes' : 'no'}`,
  );
});

process.on('uncaughtException', (error) => {
  console.error('[clipdeck] uncaught exception', error);
});
