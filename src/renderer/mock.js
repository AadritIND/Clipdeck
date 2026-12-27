/* Browser-only fallback so the deck can be previewed outside Electron. */
(function () {
  'use strict';
  if (window.clipdeck) return;

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function mockImage() {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 600;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f5f5f3';
    ctx.fillRect(0, 0, 960, 600);

    ctx.fillStyle = '#12151b';
    roundRect(ctx, 54, 54, 380, 492, 28);
    ctx.fill();

    ctx.fillStyle = '#2f5bff';
    ctx.beginPath();
    ctx.arc(700, 250, 130, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 104, 132, 190, 30, 15);
    ctx.fill();
    roundRect(ctx, 104, 178, 120, 30, 15);
    ctx.fill();

    ctx.fillStyle = '#8ea7ff';
    ctx.font = '600 15px "Segoe UI", sans-serif';
    ctx.fillText('ClipDeck', 104, 96);

    ctx.fillStyle = 'rgba(233,236,242,.55)';
    ctx.font = '400 14px "Segoe UI", sans-serif';
    ctx.fillText('A calm place for everything', 104, 448);
    ctx.fillText('you copy.', 104, 470);

    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 536, 392, 350, 150, 18);
    ctx.fill();

    ctx.fillStyle = '#14161a';
    ctx.font = '600 20px "Segoe UI", sans-serif';
    ctx.fillText('Clean preview', 560, 432);

    ctx.fillStyle = '#858b95';
    ctx.font = '400 14px "Segoe UI", sans-serif';
    ctx.fillText('960 × 600 · 2.4 MB', 560, 458);

    ctx.fillStyle = '#2f5bff';
    roundRect(ctx, 560, 484, 96, 34, 10);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = '600 13px "Segoe UI", sans-serif';
    ctx.fillText('Copy', 590, 506);

    return canvas.toDataURL('image/png');
  }

  const now = Date.now();
  const image = mockImage();

  const items = [
    {
      id: 'mock-9',
      kind: 'text',
      text: 'S3cure!Passw0rd-2026',
      createdAt: now - 18 * 1000,
      lastUsedAt: now - 18 * 1000,
      pinned: false,
      chars: 19,
      bytes: 0,
      width: 0,
      height: 0,
      sensitive: true,
    },
    {
      id: 'mock-1',
      kind: 'text',
      text: 'Make the next thing feel inevitable.',
      createdAt: now - 42 * 1000,
      lastUsedAt: now - 42 * 1000,
      pinned: true,
      chars: 38,
      bytes: 0,
      width: 0,
      height: 0,
    },
    {
      id: 'mock-2',
      kind: 'text',
      text: 'https://developer.mozilla.org/en-US/docs/Web/CSS/backdrop-filter',
      createdAt: now - 4 * 60 * 1000,
      lastUsedAt: now - 4 * 60 * 1000,
      pinned: false,
      chars: 66,
      bytes: 0,
      width: 0,
      height: 0,
    },
    {
      id: 'mock-3',
      kind: 'text',
      text: 'const deck = new ClipDeck({\n  edge: "top-centre",\n  motion: "spring",\n  alwaysOnTop: true\n});\n\ndeck.summon();',
      createdAt: now - 11 * 60 * 1000,
      lastUsedAt: now - 11 * 60 * 1000,
      pinned: false,
      chars: 107,
      bytes: 0,
      width: 0,
      height: 0,
    },
    {
      id: 'mock-4',
      kind: 'image',
      text: '',
      thumb: image,
      full: image,
      createdAt: now - 26 * 60 * 1000,
      lastUsedAt: now - 26 * 60 * 1000,
      pinned: false,
      chars: 0,
      bytes: 2480000,
      width: 960,
      height: 600,
    },
    {
      id: 'mock-5',
      kind: 'text',
      text: 'Launch plan — Thursday\n\n• 09:00  final pass on the drop animation\n• 10:30  record the 20s loop\n• 13:00  ship to the deck\n• 16:00  watch people use it without instructions',
      createdAt: now - 48 * 60 * 1000,
      lastUsedAt: now - 48 * 60 * 1000,
      pinned: false,
      chars: 190,
      bytes: 0,
      width: 0,
      height: 0,
    },
    {
      id: 'mock-6',
      kind: 'text',
      text: '#12151B  ·  #F5F5F3  ·  #2F5BFF  ·  #8EA7FF',
      createdAt: now - 2 * 60 * 60 * 1000,
      lastUsedAt: now - 2 * 60 * 60 * 1000,
      pinned: false,
      chars: 43,
      bytes: 0,
      width: 0,
      height: 0,
    },
    {
      id: 'mock-7',
      kind: 'text',
      text: 'hello@clipdeck.studio',
      createdAt: now - 5 * 60 * 60 * 1000,
      lastUsedAt: now - 5 * 60 * 60 * 1000,
      pinned: false,
      chars: 21,
      bytes: 0,
      width: 0,
      height: 0,
    },
    {
      id: 'mock-8',
      kind: 'text',
      text: 'A clipboard should feel less like a spreadsheet and more like a drawer that knows what you need.',
      createdAt: now - 26 * 60 * 60 * 1000,
      lastUsedAt: now - 26 * 60 * 60 * 1000,
      pinned: false,
      chars: 101,
      bytes: 0,
      width: 0,
      height: 0,
    },
  ];

  const removedItems = [
    {
      id: 'mock-removed-1',
      kind: 'text',
      text: 'Draft notes from Tuesday — moved out by automatic cleanup.',
      createdAt: now - 9 * 24 * 60 * 60 * 1000,
      lastUsedAt: now - 5 * 24 * 60 * 60 * 1000,
      removedAt: now - 2 * 60 * 60 * 1000,
      pinned: false,
      chars: 60,
      bytes: 0,
      width: 0,
      height: 0,
    },
  ];

  let paused = false;
  let launchAtLogin = true;
  let edgeDwellMs = 1600;
  let retentionDays = 4;
  let passwordMode = 'mark';
  let excludedApps = [];
  let checkedAt = Date.now() - 42 * 60 * 1000;
  const notes =
    'ClipDeck 1.1.7\n\n• Smaller panel.\n• New setting to choose how many days unused clips are kept before auto-cleanup (1 to 30 days).';

  const clone = () => JSON.parse(JSON.stringify(items));
  const cloneRemoved = () => JSON.parse(JSON.stringify(removedItems));
  const update = () => ({
    enabled: true,
    status: 'idle',
    version: null,
    percent: 0,
    message: '',
    checkedAt,
    notes,
    notesVersion: '1.1.7',
    releaseUrl: 'https://github.com/AadritIND/Clipdeck/releases/latest',
    downloadUrl: 'https://github.com/AadritIND/Clipdeck/releases/latest',
  });
  const state = () => ({
    items: clone(),
    removed: cloneRemoved(),
    paused,
    launchAtLogin,
    edgeDwellMs,
    retentionDays,
    passwordMode,
    excludedApps: excludedApps.slice(),
    shortcut: 'Ctrl+Alt+V',
    version: '1.1.7',
    platform: 'win32',
    update: update(),
    electron: false,
  });

  window.clipdeck = {
    isElectron: false,
    getState: async () => state(),
    list: async () => clone(),
    getRemoved: async () => cloneRemoved(),
    restoreRemoved: async (id) => {
      const index = removedItems.findIndex((entry) => entry.id === id);
      if (index < 0) return { ok: false, items: clone(), removed: cloneRemoved() };
      const [entry] = removedItems.splice(index, 1);
      const restored = { ...entry, lastUsedAt: Date.now() };
      delete restored.removedAt;
      items.unshift(restored);
      return { ok: true, items: clone(), removed: cloneRemoved() };
    },
    copy: async (id) => {
      const item = items.find((entry) => entry.id === id);
      if (!item) return { ok: false, items: clone() };
      item.lastUsedAt = Date.now();
      if (item.kind === 'text' && navigator.clipboard) {
        navigator.clipboard.writeText(item.text).catch(() => {});
      }
      return { ok: true, kind: item.kind, items: clone() };
    },
    pin: async (id) => {
      const item = items.find((entry) => entry.id === id);
      if (!item) return { ok: false, items: clone() };
      item.pinned = !item.pinned;
      return { ok: true, pinned: item.pinned, items: clone() };
    },
    remove: async (id) => {
      const index = items.findIndex((entry) => entry.id === id);
      if (index >= 0) items.splice(index, 1);
      return { ok: index >= 0, items: clone() };
    },
    clear: async () => {
      items.length = 0;
      return { ok: true, items: [] };
    },
    setPaused: async (value) => {
      paused = Boolean(value);
      return state();
    },
    setLaunchAtLogin: async (value) => {
      launchAtLogin = Boolean(value);
      return state();
    },
    setEdgeDwell: async (seconds) => {
      edgeDwellMs = Math.round(Math.max(0.5, Math.min(5, Number(seconds) || 1.6)) * 1000);
      return state();
    },
    setRetentionDays: async (days) => {
      retentionDays = Math.round(Math.max(1, Math.min(30, Number(days) || 4)));
      return state();
    },
    setPasswordMode: async (mode) => {
      passwordMode = ['mark', 'clear', 'off'].includes(mode) ? mode : 'mark';
      return state();
    },
    setExcludedApps: async (apps) => {
      excludedApps = Array.isArray(apps)
        ? apps
            .map((entry) =>
              String(entry || '')
                .trim()
                .toLowerCase()
                .replace(/^.*[\\/]/, '')
                .replace(/\.exe$/, ''),
            )
            .filter((entry) => /^[a-z0-9._ -]{1,80}$/.test(entry))
            .slice(0, 100)
        : [];
      return state();
    },
    checkForUpdates: async () => {
      checkedAt = Date.now();
      return update();
    },
    downloadUpdate: async () => update(),
    installUpdate: async () => ({ ok: true, ...update() }),
    clearUpdateError: async () => update(),
    openDownload: async () => ({ ok: true, url: update().downloadUrl }),
    openReleaseNotes: async () => ({ ok: true, url: update().releaseUrl }),
    hide: () => window.dispatchEvent(new CustomEvent('clipdeck:mock-hide')),
    concealed: () => {},
    pointer: () => {},
    onReveal: () => () => {},
    onConceal: () => () => {},
    onUpdate: () => () => {},
    onRemoved: () => () => {},
    onState: () => () => {},
    onUpdateState: () => () => {},
  };

  window.__clipdeckMock = true;
})();
