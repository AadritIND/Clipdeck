'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const handler = (_event, payload) => callback(payload || {});
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('clipdeck', {
  isElectron: true,
  getState: () => invoke('state:get'),
  list: () => invoke('clips:list'),
  getRemoved: () => invoke('removed:list'),
  restoreRemoved: (id) => invoke('removed:restore', String(id)),
  copy: (id) => invoke('clips:copy', String(id)),
  pin: (id) => invoke('clips:pin', String(id)),
  remove: (id) => invoke('clips:remove', String(id)),
  clear: () => invoke('clips:clear'),
  setPaused: (paused) => invoke('watch:set', Boolean(paused)),
  setLaunchAtLogin: (enabled) => invoke('settings:launchAtLogin', Boolean(enabled)),
  setEdgeDwell: (seconds) => invoke('settings:edgeDwell', Number(seconds)),
  setRetentionDays: (days) => invoke('settings:retentionDays', Number(days)),
  setPasswordMode: (mode) => invoke('privacy:setPasswordMode', String(mode)),
  setExcludedApps: (apps) => invoke('privacy:setExcludedApps', Array.isArray(apps) ? apps.map(String) : []),
  getUpdateState: () => invoke('updates:get'),
  checkForUpdates: () => invoke('updates:check'),
  downloadUpdate: () => invoke('updates:download'),
  installUpdate: () => invoke('updates:install'),
  clearUpdateError: () => invoke('updates:clearError'),
  openDownload: () => invoke('updates:openDownload'),
  openReleaseNotes: () => invoke('updates:openRelease'),
  hide: () => ipcRenderer.send('panel:hide'),
  concealed: () => ipcRenderer.send('panel:concealed'),
  pointer: (inside) => ipcRenderer.send('panel:pointer', Boolean(inside)),
  onReveal: (callback) => subscribe('panel:reveal', callback),
  onConceal: (callback) => subscribe('panel:conceal', callback),
  onUpdate: (callback) => subscribe('clips:updated', callback),
  onRemoved: (callback) => subscribe('removed:updated', callback),
  onState: (callback) => subscribe('state:changed', callback),
  onUpdateState: (callback) => subscribe('updates:state', callback),
});
