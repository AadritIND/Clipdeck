/* ClipDeck renderer — sidebar filters, clip list, live preview. Vanilla and in sync with the main process. */
(function () {
  'use strict';

  const api = window.clipdeck;
  const Icons = window.Icons || {};
  const $ = (selector, root = document) => root.querySelector(selector);
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const icon = (name) => {
    const node = el('span', 'ico');
    node.innerHTML = Icons[name] || '';
    return node;
  };

  const stage = $('#stage');
  const deck = $('#deck');
  const empty = $('#empty');
  const noResults = $('#noResults');
  const noQuery = $('#noQuery');
  const clearFilters = $('#clearFilters');
  const removedEmpty = $('#removedEmpty');
  const listPane = $('#listPane');
  const previewPane = $('#previewPane');
  const listTitle = $('#listTitle');
  const stack = $('#stack');
  const stackScroll = $('#stackScroll');
  const chips = $('#chips');
  const search = $('#search');
  const searchClear = $('#searchClear');
  const slashHint = $('#slashHint');
  const clipCount = $('#clipCount');
  const livePill = $('#livePill');
  const liveLabel = $('#liveLabel');
  const loginToggle = $('#loginToggle');
  const loginLabel = $('#loginLabel');
  const hotkeyText = $('#hotkeyText');
  const ver = $('#ver');
  const updateBtn = $('#updateBtn');
  const updateLabel = $('#updateLabel');
  const settingsBtn = $('#settingsBtn');
  const settingsIcon = $('#settingsIcon');
  const settingsOverlay = $('#settingsOverlay');
  const settingsPop = $('#settingsPop');
  const settingsClose = $('#settingsClose');
  const dwellRange = $('#dwellRange');
  const dwellValue = $('#dwellValue');
  const retentionRange = $('#retentionRange');
  const retentionValue = $('#retentionValue');
  const privacyModeGroup = $('#passwordModeGroup');
  const privacyModeValue = $('#privacyModeValue');
  const excludeInput = $('#excludeInput');
  const excludeAdd = $('#excludeAdd');
  const excludeList = $('#excludeList');
  const settingsVersion = $('#settingsVersion');
  const updateStatus = $('#updateStatus');
  const updateChecked = $('#updateChecked');
  const updateError = $('#updateError');
  const updateErrorText = $('#updateErrorText');
  const updateClear = $('#updateClear');
  const updateCheckNow = $('#updateCheckNow');
  const updatePrimary = $('#updatePrimary');
  const updateNotesTitle = $('#updateNotesTitle');
  const updateNotes = $('#updateNotes');
  const updateDownloadLink = $('#updateDownloadLink');
  const updateReleaseLink = $('#updateReleaseLink');
  const toastZone = $('#toastZone');
  const receipt = $('#receipt');

  const filters = [
    { id: 'all', label: 'All clips' },
    { id: 'text', label: 'Text' },
    { id: 'links', label: 'Links' },
    { id: 'images', label: 'Images' },
    { id: 'pinned', label: 'Pinned' },
    { id: 'removed', label: 'Removed' },
  ];

  const filterIcons = {
    all: 'layers',
    text: 'text',
    links: 'link',
    images: 'image',
    pinned: 'pin',
    removed: 'clock',
  };

  const state = {
    items: [],
    removed: [],
    filter: 'all',
    query: '',
    activeId: null,
    receiptId: null,
    paused: false,
    launchAtLogin: false,
    edgeDwellMs: 1600,
    retentionDays: 4,
    passwordMode: 'mark',
    excludedApps: [],
    shortcut: 'Ctrl+Alt+V',
    version: '1.1.7',
    platform: 'win32',
    update: {
      enabled: false,
      status: 'idle',
      version: null,
      percent: 0,
      message: '',
      checkedAt: 0,
      notes: '',
      notesVersion: null,
      releaseUrl: '',
      downloadUrl: '',
    },
    isOpen: false,
    copying: false,
    deleting: false,
  };

  let previewTimer = 0;
  let closeTimer = 0;
  let settingsOpen = false;

  /* ------------------------------------------------------------
     small helpers
     ------------------------------------------------------------ */

  function relativeTime(timestamp) {
    const then = Number(timestamp) || Date.now();
    const diff = Math.max(0, Date.now() - then);
    if (diff < 45 * 1000) return 'just now';
    if (diff < 60 * 1000) return `${Math.max(1, Math.round(diff / 1000))}s ago`;
    if (diff < 3600 * 1000) return `${Math.round(diff / 60000)}m ago`;
    if (diff < 86400 * 1000) return `${Math.round(diff / 3600000)}h ago`;
    if (diff < 7 * 86400 * 1000) return `${Math.round(diff / 86400000)}d ago`;
    try {
      return new Date(then).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch {
      return '';
    }
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }

  function shortNumber(n) {
    if (n < 1000) return String(n);
    if (n < 1000000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
    return `${(n / 1000000).toFixed(1)}m`;
  }

  function isUrl(text) {
    const value = (text || '').trim();
    if (!value || /\s/.test(value)) return false;
    if (!/^(https?:\/\/|www\.)/i.test(value)) return false;
    try {
      const url = new URL(/^www\./i.test(value) ? `https://${value}` : value);
      return url.hostname.includes('.');
    } catch {
      return false;
    }
  }

  function looksLikeCode(text) {
    const value = (text || '').trim();
    if (value.length < 14) return false;
    const signals = [
      /[{};]\s*$/m,
      /^\s*(const|let|var|function|class|import|export|def|fn|SELECT|npm|git|yarn|pnpm)\b/m,
      /=>|<\/?[a-z][\w-]*[\s>]/i,
      /^\s*[.#][\w-]+\s*\{/m,
      /^\s*<[a-z][\w-]*(\s|>)/im,
    ];
    const hits = signals.reduce((sum, pattern) => sum + (pattern.test(value) ? 1 : 0), 0);
    return hits > 0 && (value.includes('\n') || /=>|;\s*$|[{}]/.test(value));
  }

  function classify(item) {
    if (!item) return { key: 'text', label: 'Text', icon: 'text' };
    if (item.kind === 'image') return { key: 'image', label: 'Image', icon: 'image' };
    const text = item.text || '';
    if (isUrl(text)) return { key: 'link', label: 'Link', icon: 'link' };
    if (looksLikeCode(text)) return { key: 'text', label: 'Code', icon: 'code' };
    if (text.includes('\n')) return { key: 'text', label: 'Note', icon: 'text' };
    return { key: 'text', label: 'Text', icon: 'text' };
  }

  function matchesQuery(item) {
    const query = state.query.trim().toLowerCase();
    if (!query) return true;
    const type = classify(item);
    const haystack = [item.text || '', type.label, item.kind];
    if (item.kind === 'image') haystack.push('image screenshot picture', `${item.width}x${item.height}`);
    return haystack.join(' ').toLowerCase().includes(query);
  }

  function filterKey(id) {
    if (id === 'links') return 'link';
    if (id === 'images') return 'image';
    return id;
  }

  function visibleItems() {
    if (state.filter === 'removed') return state.removed.filter(matchesQuery);
    const matching = state.items.filter(matchesQuery);
    if (state.filter === 'pinned') return matching.filter((item) => item.pinned);
    if (state.filter === 'all') return matching;
    return matching.filter((item) => classify(item).key === filterKey(state.filter));
  }

  function countFor(filterId) {
    if (filterId === 'removed') return state.removed.filter(matchesQuery).length;
    const list = state.items.filter(matchesQuery);
    if (filterId === 'all') return list.length;
    if (filterId === 'pinned') return list.filter((item) => item.pinned).length;
    return list.filter((item) => classify(item).key === filterKey(filterId)).length;
  }

  function listSignature(items) {
    return items
      .map((item) => `${item.id}:${item.pinned ? 1 : 0}:${item.createdAt}:${(item.text || '').length}`)
      .join('|');
  }

  /* ------------------------------------------------------------
     sidebar filters
     ------------------------------------------------------------ */

  function buildChips() {
    const nodes = filters.map((filter) => {
      const button = el('button', 'nav-item');
      button.type = 'button';
      button.dataset.filter = filter.id;
      button.setAttribute('role', 'tab');
      button.append(icon(filterIcons[filter.id] || 'layers'));
      button.append(el('span', 'nav-label', filter.label));
      button.append(el('span', 'n', '0'));
      button.addEventListener('click', () => {
        if (state.filter === filter.id) return;
        state.filter = filter.id;
        if (state.query) {
          state.query = '';
          search.value = '';
          searchClear.hidden = true;
          slashHint.hidden = false;
        }
        state.activeId = null;
        renderAll({ animate: true });
        search.focus({ preventScroll: true });
      });
      return button;
    });
    chips.replaceChildren(...nodes);
  }

  function syncChips() {
    for (const tab of chips.children) {
      const id = tab.dataset.filter;
      tab.classList.toggle('is-active', id === state.filter);
      tab.setAttribute('aria-selected', String(id === state.filter));
      const badge = tab.querySelector('.n');
      if (badge) badge.textContent = String(countFor(id));
    }
    const activeFilter = filters.find((entry) => entry.id === state.filter);
    if (listTitle && activeFilter) listTitle.textContent = activeFilter.label;
  }

  function syncCounts() {
    const total = state.items.length;
    const label = String(total);
    if (clipCount.textContent !== label) {
      clipCount.textContent = label;
      clipCount.classList.remove('is-bumping');
      void clipCount.offsetWidth;
      clipCount.classList.add('is-bumping');
    }
  }

  /* ------------------------------------------------------------
     clip rows
     ------------------------------------------------------------ */

  function clipRow(item, index, viewingRemoved) {
    const type = classify(item);
    const row = el('div', 'clip');
    row.dataset.id = item.id;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(item.id === state.activeId));
    row.style.setProperty('--i', String(Math.min(index, 9)));
    if (item.id === state.activeId) row.classList.add('is-active');

    const lead = el('span', 'lead');
    if (item.kind === 'image' && item.thumb) {
      const img = document.createElement('img');
      img.src = item.thumb;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.draggable = false;
      lead.append(img);
    } else {
      lead.append(icon(type.icon));
    }
    row.append(lead);

    const body = el('span', 'clip-body');
    const text = el('span', 'clip-text');
    if (item.kind === 'image') {
      text.textContent =
        item.width && item.height ? `Image · ${item.width} × ${item.height}` : 'Image clip';
    } else {
      const compact = (item.text || '').replace(/\s+/g, ' ').trim();
      text.textContent = compact || 'Empty clip';
    }
    text.title = item.kind === 'image' ? 'Image clip' : (item.text || '').slice(0, 400);
    body.append(text);

    const meta = el('span', 'clip-meta');
    if (item.sensitive && !viewingRemoved) {
      meta.append(el('span', 'type is-sensitive', 'Sensitive'));
      meta.append(el('span', 'meta-sep', '·'));
    }
    meta.append(el('span', 'type', type.label));
    meta.append(el('span', 'meta-sep', '·'));
    const ageTime = viewingRemoved ? item.removedAt : item.createdAt;
    const age = el('span', 'age', relativeTime(ageTime));
    age.dataset.time = String(ageTime);
    age.title = viewingRemoved ? 'Time since removal' : 'Time added';
    meta.append(age);
    if (item.pinned && !viewingRemoved) {
      meta.append(el('span', 'meta-sep', '·'));
      meta.append(el('span', 'pin-flag', 'Pinned'));
    }
    body.append(meta);
    row.append(body);

    const actions = el('span', 'actions');
    if (viewingRemoved) {
      const undoButton = el('button', 'undo-btn', 'Undo');
      undoButton.type = 'button';
      undoButton.dataset.act = 'restore';
      undoButton.title = item.removedAt
        ? `Restore this clip (removed ${relativeTime(item.removedAt)})`
        : 'Restore this clip';
      undoButton.setAttribute('aria-label', undoButton.title);
      actions.append(undoButton);
    } else {
      const pinButton = el('button', 'mini' + (item.pinned ? ' is-on' : ''));
      pinButton.type = 'button';
      pinButton.dataset.act = 'pin';
      pinButton.title = item.pinned ? 'Unpin' : 'Pin';
      pinButton.setAttribute('aria-label', pinButton.title);
      pinButton.append(icon('pin'));

      const deleteButton = el('button', 'mini');
      deleteButton.type = 'button';
      deleteButton.dataset.act = 'delete';
      deleteButton.title = 'Delete';
      deleteButton.setAttribute('aria-label', 'Delete clip');
      deleteButton.append(icon('trash'));

      actions.append(pinButton, deleteButton);
    }
    row.append(actions);

    return row;
  }

  function renderList(visible, animate, viewingRemoved) {
    stack.dataset.animate = animate ? 'on' : 'off';
    const fragment = document.createDocumentFragment();
    visible.forEach((item, index) => fragment.append(clipRow(item, index, viewingRemoved)));
    stack.replaceChildren(fragment);
    if (animate) stackScroll.scrollTop = 0;
  }

  function syncActiveClasses() {
    for (const row of stack.children) {
      const active = row.dataset.id === state.activeId;
      row.classList.toggle('is-active', active);
      row.setAttribute('aria-selected', String(active));
    }
  }

  /* ------------------------------------------------------------
     preview
     ------------------------------------------------------------ */

  function renderReceipt(item, animateSwap, viewingRemoved) {
    if (!item) {
      state.receiptId = null;
      receipt.replaceChildren();
      return;
    }

    const changed = item.id !== state.receiptId;
    state.receiptId = item.id;
    const type = classify(item);
    const visible = visibleItems();
    const index = visible.findIndex((entry) => entry.id === item.id);

    receipt.classList.remove('is-copied', 'is-leaving');

    const head = el('header', 'preview-head');
    const badges = el('div', 'preview-badges');
    const typeBadge = el('span', 'badge');
    typeBadge.append(icon(type.icon), el('span', '', type.label));
    badges.append(typeBadge);
    if (item.sensitive && !viewingRemoved) badges.append(el('span', 'badge is-sensitive', 'Sensitive'));
    if (item.pinned && !viewingRemoved) badges.append(el('span', 'badge is-pin', 'Pinned'));
    head.append(badges);

    const meta = el('div', 'preview-meta');
    meta.append(
      el(
        'span',
        '',
        item.kind === 'image'
          ? item.width && item.height
            ? `${item.width} × ${item.height}`
            : 'Image'
          : `${shortNumber(item.chars || (item.text || '').length)} characters`,
      ),
    );
    meta.append(el('span', 'meta-sep', '·'));
    const ageTime = viewingRemoved ? item.removedAt : item.createdAt;
    const age = el('span', 'preview-age', relativeTime(ageTime));
    age.dataset.time = String(ageTime);
    age.title = viewingRemoved ? 'Time since removal' : 'Time added';
    meta.append(age);
    head.append(meta);

    const body = el('div', 'preview-body');
    if (item.kind === 'image') {
      const figure = el('div', 'preview-image');
      const img = document.createElement('img');
      img.src = item.thumb || item.full || '';
      img.alt = 'Clipboard image';
      img.draggable = false;
      img.decoding = 'async';
      const caption = el('div', 'preview-caption');
      caption.append(el('span', 'cap-title', 'Image capture'));
      caption.append(
        el(
          'span',
          '',
          `${formatBytes(item.bytes) || 'Image'}${item.width && item.height ? ` · ${item.width} × ${item.height}` : ''}`,
        ),
      );
      figure.append(img, caption);
      body.append(figure);
    } else {
      const isCode = looksLikeCode(item.text);
      const text = el(isCode ? 'pre' : 'p', 'preview-text' + (isCode ? ' is-code' : ''));
      text.textContent = item.text || '';
      body.append(text);
    }

    const foot = el('footer', 'preview-foot');
    foot.append(
      el(
        'span',
        'preview-pos',
        `${index >= 0 ? String(index + 1).padStart(2, '0') : '--'} of ${String(visible.length).padStart(2, '0')}`,
      ),
    );

    const actions = el('div', 'preview-actions');

    if (viewingRemoved) {
      const restoreButton = el('button', 'btn-primary');
      restoreButton.type = 'button';
      restoreButton.title = 'Undo this removal and restore the clip';
      restoreButton.setAttribute('aria-label', restoreButton.title);
      restoreButton.append(icon('clock'), el('span', '', 'Restore'), el('kbd', '', '↵'));
      restoreButton.addEventListener('click', () => restoreItem(item.id));
      actions.append(restoreButton);
    } else {
      const copyButton = el('button', 'btn-primary');
      copyButton.type = 'button';
      copyButton.append(icon('copy'), el('span', '', 'Copy'), el('kbd', '', '↵'));

      const pinButton = el('button', 'btn-icon' + (item.pinned ? ' is-on' : ''));
      pinButton.type = 'button';
      pinButton.title = item.pinned ? 'Unpin clip' : 'Pin clip';
      pinButton.setAttribute('aria-label', pinButton.title);
      pinButton.append(icon('pin'));

      const deleteButton = el('button', 'btn-icon is-danger');
      deleteButton.type = 'button';
      deleteButton.title = 'Delete clip';
      deleteButton.setAttribute('aria-label', 'Delete clip');
      deleteButton.append(icon('trash'));

      actions.append(copyButton, pinButton, deleteButton);
      copyButton.addEventListener('click', () => copyItem(item.id));
      pinButton.addEventListener('click', () => pinItem(item.id));
      deleteButton.addEventListener('click', () => deleteItem(item.id));
    }
    foot.append(actions);

    receipt.replaceChildren(head, body, foot);

    if (animateSwap && changed) {
      body.animate(
        [
          { opacity: 0, transform: 'translateY(4px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 190, easing: 'cubic-bezier(.22,1,.36,1)' },
      );
    }
  }

  /* ------------------------------------------------------------
     render everything
     ------------------------------------------------------------ */

  function renderAll(options) {
    const animate = Boolean(options && options.animate);
    const viewingRemoved = state.filter === 'removed';
    const source = viewingRemoved ? state.removed : state.items;
    const visible = visibleItems();
    const showEmpty = !viewingRemoved && state.items.length === 0;
    const showRemovedEmpty = viewingRemoved && !state.query.trim() && visible.length === 0;

    empty.hidden = !showEmpty;
    if (removedEmpty) removedEmpty.hidden = !showRemovedEmpty;
    syncCounts();
    syncChips();

    if (showEmpty) {
      noResults.hidden = true;
      listPane.hidden = true;
      previewPane.hidden = true;
      stack.replaceChildren();
      receipt.replaceChildren();
      state.activeId = null;
      state.receiptId = null;
      return;
    }

    if (!visible.length) {
      noResults.hidden = showRemovedEmpty;
      listPane.hidden = true;
      previewPane.hidden = true;
      stack.replaceChildren();
      receipt.replaceChildren();
      state.activeId = null;
      state.receiptId = null;
      if (!showRemovedEmpty) {
        const fallback = viewingRemoved
          ? 'recently removed'
          : filters.find((entry) => entry.id === state.filter).label.toLowerCase();
        noQuery.textContent = state.query.trim() || fallback;
      }
      return;
    }

    noResults.hidden = true;
    listPane.hidden = false;
    previewPane.hidden = false;

    if (!visible.some((item) => item.id === state.activeId)) state.activeId = visible[0].id;

    renderList(visible, animate, viewingRemoved);
    const active = source.find((item) => item.id === state.activeId) || visible[0];
    renderReceipt(active, false, viewingRemoved);
  }

  /* ------------------------------------------------------------
     actions
     ------------------------------------------------------------ */

  async function copyItem(id) {
    if (state.copying || !id) return;
    state.copying = true;
    try {
      const result = await api.copy(id);
      if (!result || !result.ok) {
        toast('That clip could not be copied', 'warn');
        return;
      }
      if (Array.isArray(result.items)) state.items = result.items;

      const row = Array.from(stack.children).find((entry) => entry.dataset.id === id);
      if (row) {
        row.classList.add('is-copied');
        setTimeout(() => row.classList.remove('is-copied'), 600);
      }
      receipt.classList.add('is-copied');

      setTimeout(() => {
        if (state.isOpen) api.hide();
      }, 400);
    } catch (error) {
      console.error('copy failed', error);
      toast('That clip could not be copied', 'warn');
    } finally {
      setTimeout(() => {
        state.copying = false;
      }, 300);
    }
  }

  async function pinItem(id) {
    if (!id) return;
    try {
      const result = await api.pin(id);
      if (!result || !result.ok) return;
      if (Array.isArray(result.items)) state.items = result.items;
      if (!visibleItems().some((item) => item.id === state.activeId)) {
        const remaining = visibleItems();
        state.activeId = remaining.length ? remaining[0].id : null;
      }
      renderAll({ animate: false });
      toast(result.pinned ? 'Pinned' : 'Unpinned', result.pinned ? 'pin' : 'check');
    } catch (error) {
      console.error('pin failed', error);
    }
  }

  async function deleteItem(id) {
    if (!id || state.deleting) return;
    state.deleting = true;
    const row = Array.from(stack.children).find((entry) => entry.dataset.id === id);
    if (row) row.classList.add('is-removing');
    if (state.activeId === id) receipt.classList.add('is-leaving');
    await new Promise((resolve) => setTimeout(resolve, 170));
    try {
      const result = await api.remove(id);
      if (result && Array.isArray(result.items)) state.items = result.items;
      if (!visibleItems().some((item) => item.id === state.activeId)) {
        const remaining = visibleItems();
        state.activeId = remaining.length ? remaining[0].id : null;
      }
      receipt.classList.remove('is-leaving');
      renderAll({ animate: false });
      toast('Clip deleted');
    } catch (error) {
      console.error('delete failed', error);
    } finally {
      state.deleting = false;
    }
  }

  async function restoreItem(id) {
    if (!id || !apiavailable('restoreRemoved')) return;
    try {
      const result = await api.restoreRemoved(id);
      if (result && Array.isArray(result.items)) state.items = result.items;
      if (result && Array.isArray(result.removed)) state.removed = result.removed;
      if (!visibleItems().some((item) => item.id === state.activeId)) {
        const remaining = visibleItems();
        state.activeId = remaining.length ? remaining[0].id : null;
      }
      renderAll({ animate: false });
      if (result && result.ok) toast('Clip restored');
      else toast('That clip could not be restored', 'warn');
    } catch (error) {
      console.error('restore failed', error);
      toast('That clip could not be restored', 'warn');
    }
  }

  /* ------------------------------------------------------------
     stage
     ------------------------------------------------------------ */

  function openStage(reason, focusSearch) {
    closeSettings();
    clearTimeout(previewTimer);
    clearTimeout(closeTimer);
    document.body.classList.remove('is-idle');
    state.isOpen = true;
    state.query = '';
    search.value = '';
    searchClear.hidden = true;
    slashHint.hidden = false;
    state.filter = 'all';
    state.activeId = state.items[0] ? state.items[0].id : null;
    state.receiptId = null;

    renderAll({ animate: true });
    stackScroll.scrollTop = 0;
    stage.dataset.state = 'open';
    pulseLive();

    if (focusSearch !== false) {
      requestAnimationFrame(() => search.focus({ preventScroll: true }));
    } else {
      requestAnimationFrame(() => search.blur());
    }

    if (apiavailable('list')) {
      api
        .list()
        .then((items) => {
          if (!Array.isArray(items)) return;
          if (listSignature(items) === listSignature(state.items)) return;
          state.items = items;
          if (!items.some((item) => item.id === state.activeId)) {
            state.activeId = items[0] ? items[0].id : null;
          }
          renderAll({ animate: false });
        })
        .catch(() => {});
    }
  }

  function closeStage() {
    if (!state.isOpen) return;
    closeSettings();
    state.isOpen = false;
    state.copying = false;
    stage.dataset.state = 'closed';
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (state.isOpen) return;
      if (apiavailable('concealed')) api.concealed();
      document.body.classList.add('is-idle');
      if (window.__clipdeckMock) {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(() => {
          if (!state.isOpen) openStage('preview', true);
        }, 1500);
      }
    }, 300);
  }

  function pulseLive() {
    livePill.classList.remove('is-spiking');
    void livePill.offsetWidth;
    livePill.classList.add('is-spiking');
    setTimeout(() => livePill.classList.remove('is-spiking'), 760);
  }

  function applyUpdateState(next) {
    if (!next || typeof next !== 'object') return;
    const previousStatus = state.update.status;
    state.update = { ...state.update, ...next };
    syncUpdateButton();
    syncUpdateCenter();

    if (state.isOpen && previousStatus !== state.update.status) {
      if (state.update.status === 'available') {
        toast(`ClipDeck v${state.update.version || ''} is available`);
      } else if (state.update.status === 'downloaded') {
        toast('Update ready — restart to install');
      }
    }
  }

  function syncUpdateButton() {
    if (!updateBtn || !updateLabel) return;
    const update = state.update || {};
    const status = update.status || 'idle';
    const visible =
      status === 'available' ||
      status === 'downloading' ||
      status === 'downloaded' ||
      status === 'error';

    updateBtn.hidden = !visible;
    if (!visible) return;

    const version = update.version ? `v${update.version}` : '';
    const percent = Math.max(0, Math.min(100, Math.round(Number(update.percent) || 0)));
    updateBtn.dataset.state = status;
    updateBtn.style.setProperty('--progress', `${percent}%`);
    updateBtn.disabled = status === 'downloading';

    if (status === 'available') {
      updateLabel.textContent = version ? `Update to ${version}` : 'Update available';
      updateBtn.title = version ? `Download ClipDeck ${version}` : 'Download the update';
      updateBtn.setAttribute('aria-label', updateBtn.title);
    } else if (status === 'downloading') {
      updateLabel.textContent = `Downloading ${percent}%`;
      updateBtn.title = 'Downloading the ClipDeck update';
      updateBtn.setAttribute('aria-label', updateBtn.title);
    } else if (status === 'downloaded') {
      updateLabel.textContent = 'Restart to update';
      updateBtn.title = version ? `Install ClipDeck ${version} and restart` : 'Install the update and restart';
      updateBtn.setAttribute('aria-label', updateBtn.title);
    } else {
      updateLabel.textContent = 'Retry update';
      updateBtn.title = update.message || 'Check for updates again';
      updateBtn.setAttribute('aria-label', updateBtn.title);
    }
  }

  function syncUpdateCenter() {
    if (!settingsVersion) return;
    const update = state.update || {};
    const status = update.status || 'idle';
    const percent = Math.max(0, Math.min(100, Math.round(Number(update.percent) || 0)));
    const version = update.version ? `v${update.version}` : '';

    settingsVersion.textContent = `v${state.version}`;

    let label = 'Up to date';
    if (!update.enabled) {
      label = update.message || 'Update checks are available in the installed app.';
    } else if (status === 'checking') {
      label = 'Checking for updates…';
    } else if (status === 'available') {
      label = version ? `Version ${version} is available` : 'An update is available';
    } else if (status === 'downloading') {
      label = `Downloading update ${percent}%`;
    } else if (status === 'downloaded') {
      label = version ? `Version ${version} is ready to install` : 'Update is ready to install';
    } else if (status === 'error') {
      label = 'Update failed';
    } else if (update.checkedAt) {
      label = 'Up to date';
    } else {
      label = 'Not checked yet';
    }
    if (updateStatus) updateStatus.textContent = label;

    if (updateChecked) {
      updateChecked.textContent = update.checkedAt
        ? `Last check: ${formatCheckedAt(update.checkedAt)}`
        : 'Last check: Never';
    }

    const showError = Boolean(
      update.enabled && update.message && status !== 'checking' && status !== 'downloading',
    );
    if (updateError) updateError.hidden = !showError;
    if (showError && updateErrorText) updateErrorText.textContent = update.message;

    const busy = status === 'checking' || status === 'downloading';
    if (updateCheckNow) {
      updateCheckNow.disabled = busy || !update.enabled;
      updateCheckNow.textContent = status === 'checking' ? 'Checking…' : 'Check now';
    }

    if (updatePrimary) {
      const action =
        status === 'available'
          ? 'download'
          : status === 'downloaded'
            ? 'install'
            : status === 'downloading'
              ? 'busy'
              : '';
      updatePrimary.hidden = !action;
      if (action === 'download') {
        updatePrimary.disabled = false;
        updatePrimary.textContent = version ? `Download ${version}` : 'Download update';
      } else if (action === 'install') {
        updatePrimary.disabled = false;
        updatePrimary.textContent = 'Restart to update';
      } else if (action === 'busy') {
        updatePrimary.disabled = true;
        updatePrimary.textContent = `Downloading ${percent}%`;
      }
    }

    const notes = String(update.notes || '').trim();
    if (updateNotesTitle) {
      const notesVersion = update.notesVersion ? ` · v${update.notesVersion}` : '';
      updateNotesTitle.textContent = `Release notes${notesVersion}`;
    }
    if (updateNotes) {
      updateNotes.textContent = notes || 'No release notes are available yet. Check for updates to load them.';
      updateNotes.classList.toggle('is-empty', !notes);
    }
  }

  function formatCheckedAt(timestamp) {
    const then = Number(timestamp) || 0;
    if (!then) return 'Never';
    try {
      return new Date(then).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }

  function applyState(next) {
    if (!next || typeof next !== 'object') return;
    if (typeof next.paused === 'boolean') state.paused = next.paused;
    if (typeof next.launchAtLogin === 'boolean') state.launchAtLogin = next.launchAtLogin;
    if (Number.isFinite(Number(next.edgeDwellMs))) state.edgeDwellMs = Number(next.edgeDwellMs);
    if (Number.isFinite(Number(next.retentionDays))) state.retentionDays = Number(next.retentionDays);
    if (typeof next.passwordMode === 'string') state.passwordMode = next.passwordMode;
    if (Array.isArray(next.excludedApps)) state.excludedApps = next.excludedApps.slice();
    if (typeof next.shortcut === 'string' && next.shortcut) state.shortcut = next.shortcut;
    if (typeof next.version === 'string' && next.version) state.version = next.version;
    if (typeof next.platform === 'string') state.platform = next.platform;
    if (next.update && typeof next.update === 'object') applyUpdateState(next.update);

    livePill.classList.toggle('is-paused', state.paused);
    livePill.setAttribute('aria-pressed', String(state.paused));
    livePill.title = state.paused ? 'Clipboard watcher paused — click to resume' : 'Clipboard watcher — click to pause';
    liveLabel.textContent = state.paused ? 'Paused' : 'Watching';

    loginToggle.setAttribute('aria-checked', String(state.launchAtLogin));
    loginLabel.textContent = state.platform === 'darwin' ? 'Start at login' : 'Start with Windows';

    hotkeyText.textContent = state.shortcut || 'Top edge';
    ver.textContent = `v${state.version}${window.__clipdeckMock ? ' · Preview' : ''}`;
    syncDwellControl();
    syncRetentionControl();
    syncPrivacyControls();
    syncUpdateCenter();
  }

  function syncPrivacyControls() {
    if (privacyModeGroup) {
      const mode = state.passwordMode || 'mark';
      for (const button of privacyModeGroup.querySelectorAll('[data-mode]')) {
        const on = button.dataset.mode === mode;
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
      }
      if (privacyModeValue) {
        privacyModeValue.textContent = mode === 'clear' ? 'Auto-clear' : mode === 'off' ? 'Off' : 'Mark';
      }
    }
    if (!excludeList) return;
    const apps = Array.isArray(state.excludedApps) ? state.excludedApps : [];
    if (!apps.length) {
      excludeList.replaceChildren(el('li', 'exclude-empty', 'No excluded apps.'));
      return;
    }
    const rows = apps.map((app) => {
      const item = el('li', 'exclude-item');
      item.append(el('span', 'exclude-name', app));
      const remove = el('button', 'exclude-remove', '×');
      remove.type = 'button';
      remove.dataset.app = app;
      remove.title = `Stop excluding ${app}`;
      remove.setAttribute('aria-label', remove.title);
      item.append(remove);
      return item;
    });
    excludeList.replaceChildren(...rows);
  }

  function normalizeAppInput(value) {
    let name = String(value || '')
      .trim()
      .toLowerCase()
      .replace(/^.*[\\/]/, '');
    if (name.endsWith('.exe')) name = name.slice(0, -4);
    name = name.trim();
    return /^[a-z0-9._ -]{1,80}$/.test(name) ? name : '';
  }

  async function changePasswordMode(mode) {
    if (!apiavailable('setPasswordMode')) {
      state.passwordMode = mode;
      syncPrivacyControls();
      return;
    }
    try {
      const result = await api.setPasswordMode(mode);
      if (result) applyState(result);
      const label = mode === 'clear' ? 'Auto-clear' : mode === 'off' ? 'Off' : 'Mark';
      toast(`Password-like clips: ${label}`);
    } catch (error) {
      console.error('could not save the privacy mode', error);
      toast('Could not save the privacy setting', 'warn');
    }
  }

  async function changeExcludedApps(apps) {
    if (!apiavailable('setExcludedApps')) {
      state.excludedApps = apps.slice();
      syncPrivacyControls();
      return;
    }
    try {
      const result = await api.setExcludedApps(apps);
      if (result) applyState(result);
    } catch (error) {
      console.error('could not save excluded apps', error);
      toast('Could not save the excluded apps', 'warn');
      syncPrivacyControls();
    }
  }

  function syncDwellControl() {
    if (!dwellRange || !dwellValue) return;
    const seconds = Math.max(0.5, Math.min(5, (Number(state.edgeDwellMs) || 1600) / 1000));
    const value = seconds.toFixed(1);
    dwellRange.value = value;
    dwellValue.textContent = `${value} s`;
  }

  function retentionLabel(days) {
    const value = Math.max(1, Math.min(30, Math.round(Number(days) || 4)));
    return value === 1 ? '1 day' : `${value} days`;
  }

  function syncRetentionControl() {
    if (!retentionRange || !retentionValue) return;
    const days = Math.max(1, Math.min(30, Math.round(Number(state.retentionDays) || 4)));
    retentionRange.value = String(days);
    retentionValue.textContent = retentionLabel(days);
  }

  function setSettingsOpen(open) {
    if (!settingsPop || !settingsBtn) return;
    settingsOpen = Boolean(open);
    if (settingsOverlay) settingsOverlay.hidden = !settingsOpen;
    settingsPop.hidden = !settingsOpen;
    settingsBtn.setAttribute('aria-expanded', String(settingsOpen));
    if (settingsOpen) {
      syncDwellControl();
      syncRetentionControl();
      syncPrivacyControls();
      syncUpdateCenter();
      if (dwellRange) requestAnimationFrame(() => dwellRange.focus({ preventScroll: true }));
    }
  }

  function closeSettings() {
    setSettingsOpen(false);
  }

  function apiavailable(name) {
    return api && typeof api[name] === 'function';
  }

  /* ------------------------------------------------------------
     feedback
     ------------------------------------------------------------ */

  function toast(message, kind) {
    toastZone.replaceChildren();
    const node = el('div', 'toast' + (kind === 'warn' ? ' is-warn' : ''));
    node.append(el('span', '', message));
    toastZone.append(node);
    setTimeout(() => {
      node.classList.add('is-out');
      setTimeout(() => node.remove(), 180);
    }, 1750);
  }

  /* ------------------------------------------------------------
     selection
     ------------------------------------------------------------ */

  function setActive(id, options) {
    if (!id) return;
    if (id !== state.activeId) {
      state.activeId = id;
      syncActiveClasses();
      const viewingRemoved = state.filter === 'removed';
      const source = viewingRemoved ? state.removed : state.items;
      const item = source.find((entry) => entry.id === id);
      if (item) renderReceipt(item, true, viewingRemoved);
    }
    if (options && options.scroll) {
      const row = Array.from(stack.children).find((entry) => entry.dataset.id === id);
      if (row) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function moveActive(direction) {
    const visible = visibleItems();
    if (!visible.length) return;
    const index = visible.findIndex((item) => item.id === state.activeId);
    const next = Math.max(0, Math.min(visible.length - 1, (index < 0 ? 0 : index) + direction));
    setActive(visible[next].id, { scroll: true });
  }

  /* ------------------------------------------------------------
     events
     ------------------------------------------------------------ */

  function bind() {
    const searchIcon = $('#searchIcon');
    const closeIcon = $('#closeIcon');
    const settingsCloseIcon = $('#settingsCloseIcon');
    if (searchIcon) searchIcon.innerHTML = Icons.search || '';
    if (closeIcon) closeIcon.innerHTML = Icons.close || '';
    if (settingsIcon) settingsIcon.innerHTML = Icons.settings || '';
    if (settingsCloseIcon) settingsCloseIcon.innerHTML = Icons.close || '';

    $('#closeBtn').addEventListener('click', () => api.hide());

    if (settingsBtn) {
      settingsBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        setSettingsOpen(!settingsOpen);
      });
    }

    if (settingsClose) {
      settingsClose.addEventListener('click', () => {
        closeSettings();
        if (settingsBtn) settingsBtn.focus({ preventScroll: true });
      });
    }

    if (settingsOverlay) {
      settingsOverlay.addEventListener('click', (event) => {
        if (event.target === settingsOverlay) {
          closeSettings();
          if (settingsBtn) settingsBtn.focus({ preventScroll: true });
        }
      });
    }

    if (settingsPop) settingsPop.addEventListener('click', (event) => event.stopPropagation());

    if (updateCheckNow) {
      updateCheckNow.addEventListener('click', async () => {
        if (!apiavailable('checkForUpdates')) return;
        try {
          const next = await api.checkForUpdates();
          if (next) applyUpdateState(next);
        } catch (error) {
          console.error('update check failed', error);
          applyUpdateState({ status: 'error', message: 'Could not check for updates' });
        }
      });
    }

    if (updatePrimary) {
      updatePrimary.addEventListener('click', async () => {
        const status = state.update.status;
        try {
          if (status === 'downloaded') {
            if (apiavailable('installUpdate')) await api.installUpdate();
            return;
          }
          if (status === 'available' && apiavailable('downloadUpdate')) {
            const next = await api.downloadUpdate();
            if (next) applyUpdateState(next);
          }
        } catch (error) {
          console.error('update action failed', error);
          applyUpdateState({ status: 'error', message: 'Could not start the update' });
        }
      });
    }

    if (updateClear) {
      updateClear.addEventListener('click', async () => {
        if (!apiavailable('clearUpdateError')) {
          applyUpdateState({ message: '', status: 'idle' });
          return;
        }
        try {
          const next = await api.clearUpdateError();
          if (next) applyUpdateState(next);
        } catch (error) {
          console.error('could not clear the update error', error);
        }
      });
    }

    if (updateDownloadLink) {
      updateDownloadLink.addEventListener('click', async () => {
        if (!apiavailable('openDownload')) {
          toast('Download links open in the installed app', 'warn');
          return;
        }
        try {
          const result = await api.openDownload();
          if (!result || !result.ok) toast('Could not open the download page', 'warn');
        } catch {
          toast('Could not open the download page', 'warn');
        }
      });
    }

    if (updateReleaseLink) {
      updateReleaseLink.addEventListener('click', async () => {
        if (!apiavailable('openReleaseNotes')) return;
        try {
          const result = await api.openReleaseNotes();
          if (!result || !result.ok) toast('Could not open the release page', 'warn');
        } catch {
          toast('Could not open the release page', 'warn');
        }
      });
    }

    if (dwellRange) {
      dwellRange.addEventListener('input', () => {
        const seconds = Number(dwellRange.value);
        if (Number.isFinite(seconds)) dwellValue.textContent = `${seconds.toFixed(1)} s`;
      });

      dwellRange.addEventListener('change', async () => {
        const seconds = Number(dwellRange.value);
        if (!Number.isFinite(seconds) || !apiavailable('setEdgeDwell')) return;
        try {
          const result = await api.setEdgeDwell(seconds);
          applyState(result);
        } catch {
          toast('Could not save the delay', 'warn');
          syncDwellControl();
        }
      });
    }

    if (retentionRange) {
      retentionRange.addEventListener('input', () => {
        const days = Number(retentionRange.value);
        if (Number.isFinite(days)) retentionValue.textContent = retentionLabel(days);
      });

      retentionRange.addEventListener('change', async () => {
        const days = Number(retentionRange.value);
        if (!Number.isFinite(days) || !apiavailable('setRetentionDays')) return;
        try {
          const result = await api.setRetentionDays(days);
          applyState(result);
          toast(`Unused clips kept for ${retentionLabel(days)}`);
        } catch {
          toast('Could not save the cleanup setting', 'warn');
          syncRetentionControl();
        }
      });
    }

    if (privacyModeGroup) {
      privacyModeGroup.addEventListener('click', (event) => {
        if (!(event.target instanceof Element)) return;
        const button = event.target.closest('[data-mode]');
        if (!button) return;
        const mode = button.dataset.mode;
        if (!mode || mode === state.passwordMode) return;
        changePasswordMode(mode);
      });
    }

    if (excludeAdd && excludeInput) {
      const submitExcludedApp = () => {
        const name = normalizeAppInput(excludeInput.value);
        if (!name) {
          toast('Use a process name, like KeePassXC.exe', 'warn');
          return;
        }
        if (state.excludedApps.includes(name)) {
          toast(`${name} is already excluded`, 'warn');
          excludeInput.value = '';
          return;
        }
        excludeInput.value = '';
        changeExcludedApps([...state.excludedApps, name]).then(() => {
          toast(`Excluded ${name}`);
        });
      };
      excludeAdd.addEventListener('click', submitExcludedApp);
      excludeInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          submitExcludedApp();
        }
      });
    }

    if (excludeList) {
      excludeList.addEventListener('click', (event) => {
        if (!(event.target instanceof Element)) return;
        const button = event.target.closest('.exclude-remove');
        if (!button) return;
        const app = button.dataset.app;
        if (!app) return;
        changeExcludedApps(state.excludedApps.filter((entry) => entry !== app)).then(() => {
          toast(`Stopped excluding ${app}`);
        });
      });
    }

    search.addEventListener('input', () => {
      state.query = search.value;
      searchClear.hidden = !search.value;
      slashHint.hidden = Boolean(search.value);
      state.activeId = null;
      renderAll({ animate: false });
    });

    searchClear.addEventListener('click', () => {
      search.value = '';
      state.query = '';
      searchClear.hidden = true;
      slashHint.hidden = false;
      state.activeId = null;
      renderAll({ animate: false });
      search.focus({ preventScroll: true });
    });

    clearFilters.addEventListener('click', () => {
      state.query = '';
      state.filter = 'all';
      search.value = '';
      searchClear.hidden = true;
      slashHint.hidden = false;
      state.activeId = null;
      renderAll({ animate: true });
      search.focus({ preventScroll: true });
    });

    livePill.addEventListener('click', async () => {
      const next = !state.paused;
      try {
        const result = await api.setPaused(next);
        applyState(result);
        toast(state.paused ? 'Watcher paused' : 'Watcher live', state.paused ? 'warn' : 'check');
      } catch {
        toast('Could not change the watcher', 'warn');
      }
    });

    loginToggle.addEventListener('click', async () => {
      const next = !state.launchAtLogin;
      try {
        const result = await api.setLaunchAtLogin(next);
        applyState(result);
        if (state.launchAtLogin === next) {
          toast(next ? 'Starts with Windows' : 'Autostart off');
        } else {
          toast('Windows blocked the change', 'warn');
        }
      } catch {
        toast('Could not update autostart', 'warn');
      }
    });

    if (updateBtn) {
      updateBtn.addEventListener('click', async () => {
        if (updateBtn.hidden || updateBtn.disabled) return;
        const status = state.update.status;
        try {
          if (status === 'downloaded') {
            if (apiavailable('installUpdate')) await api.installUpdate();
            return;
          }

          let next = null;
          if ((status === 'available' || status === 'error') && apiavailable('downloadUpdate')) {
            if (status === 'available' || state.update.version) {
              next = await api.downloadUpdate();
            }
          }
          if (!next && status === 'error' && apiavailable('checkForUpdates')) {
            next = await api.checkForUpdates();
          }
          if (next) applyUpdateState(next);
        } catch (error) {
          console.error('update action failed', error);
          applyUpdateState({ status: 'error', message: 'Could not start the update' });
        }
      });
    }

    stack.addEventListener('click', (event) => {
      if (!(event.target instanceof Element)) return;
      const row = event.target.closest('.clip');
      if (!row) return;
      const action = event.target.closest('button[data-act]');
      if (action) {
        if (action.dataset.act === 'pin') pinItem(row.dataset.id);
        else if (action.dataset.act === 'delete') deleteItem(row.dataset.id);
        else if (action.dataset.act === 'restore') restoreItem(row.dataset.id);
        return;
      }
      if (state.filter === 'removed') {
        setActive(row.dataset.id, { scroll: false });
        return;
      }
      copyItem(row.dataset.id);
    });

    stack.addEventListener('mouseover', (event) => {
      if (!(event.target instanceof Element)) return;
      const row = event.target.closest('.clip');
      if (row && row.dataset.id !== state.activeId) setActive(row.dataset.id);
    });

    deck.addEventListener('mouseenter', () => {
      if (apiavailable('pointer')) api.pointer(true);
    });

    deck.addEventListener('mouseleave', () => {
      if (apiavailable('pointer')) api.pointer(false);
    });

    document.addEventListener('keydown', (event) => {
      if (!state.isOpen) return;
      if (event.key === 'Escape' && settingsOpen) {
        closeSettings();
        if (settingsBtn) settingsBtn.focus({ preventScroll: true });
        event.preventDefault();
        return;
      }
      const inField = event.target instanceof Element && Boolean(event.target.closest('input, textarea'));
      if (inField && event.target !== search) return;
      const inSearch = document.activeElement === search;
      const onButton = event.target instanceof Element && Boolean(event.target.closest('button'));

      if (event.key === 'Escape') {
        if (search.value) {
          search.value = '';
          state.query = '';
          searchClear.hidden = true;
          slashHint.hidden = false;
          state.activeId = null;
          renderAll({ animate: false });
        } else {
          api.hide();
        }
        event.preventDefault();
        return;
      }

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        moveActive(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }

      const viewingRemoved = state.filter === 'removed';

      if (event.key === 'Enter' && !onButton) {
        if (state.activeId) {
          event.preventDefault();
          if (viewingRemoved) restoreItem(state.activeId);
          else copyItem(state.activeId);
        }
        return;
      }

      if (
        !viewingRemoved &&
        (event.key === 'Delete' || event.key === 'Backspace') &&
        !inSearch &&
        !onButton
      ) {
        if (state.activeId) {
          event.preventDefault();
          deleteItem(state.activeId);
        }
        return;
      }

      if (!viewingRemoved && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        if (state.activeId) pinItem(state.activeId);
        return;
      }

      if ((event.ctrlKey || event.metaKey) && /^[1-9]$/.test(event.key)) {
        const visible = visibleItems();
        const target = visible[Number(event.key) - 1];
        if (target) {
          event.preventDefault();
          if (viewingRemoved) restoreItem(target.id);
          else copyItem(target.id);
        }
        return;
      }

      if (event.key === '/' && !inSearch) {
        event.preventDefault();
        search.focus({ preventScroll: true });
      }
    });

    window.addEventListener('clipdeck:mock-hide', () => closeStage());

    if (apiavailable('onReveal')) {
      api.onReveal((payload) => openStage((payload && payload.reason) || 'event', !payload || payload.focused !== false));
    }
    if (apiavailable('onConceal')) api.onConceal(() => closeStage());
    if (apiavailable('onUpdate')) {
      api.onUpdate((items) => {
        if (!Array.isArray(items)) return;
        state.items = items;
        if (!items.some((item) => item.id === state.activeId)) {
          state.activeId = items[0] ? items[0].id : null;
        }
        renderAll({ animate: false });
        pulseLive();
      });
    }
    if (apiavailable('onRemoved')) {
      api.onRemoved((list) => {
        if (!Array.isArray(list)) return;
        state.removed = list;
        if (state.filter === 'removed') renderAll({ animate: false });
        else syncChips();
      });
    }
    if (apiavailable('onState')) api.onState((next) => applyState(next));
    if (apiavailable('onUpdateState')) api.onUpdateState((next) => applyUpdateState(next));

    setInterval(() => {
      if (!state.isOpen) return;
      for (const node of document.querySelectorAll('[data-time]')) {
        const timestamp = Number(node.dataset.time);
        if (timestamp) node.textContent = relativeTime(timestamp);
      }
    }, 30000);
  }

  /* ------------------------------------------------------------
     boot
     ------------------------------------------------------------ */

  async function boot() {
    buildChips();
    bind();
    stack.setAttribute('role', 'listbox');
    stack.setAttribute('aria-label', 'Clips');

    try {
      const initial = await api.getState();
      applyState(initial);
      state.items = Array.isArray(initial.items) ? initial.items : [];
      state.removed = Array.isArray(initial.removed) ? initial.removed : [];
      state.activeId = state.items[0] ? state.items[0].id : null;
      renderAll({ animate: true });
      if (!api.isElectron) {
        openStage('preview', true);
      } else {
        document.body.classList.add('is-idle');
      }
    } catch (error) {
      console.error('boot failed', error);
      renderAll({ animate: true });
    }

    setTimeout(() => {
      if (!state.isOpen && !api.isElectron) openStage('preview', true);
    }, 2400);
  }

  boot();
})();
