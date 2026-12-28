'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('bluebatt', {
  getState: () => ipcRenderer.invoke('state:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  refresh: () => ipcRenderer.invoke('app:refresh'),
  renameDevice: (id, name) => ipcRenderer.invoke('device:rename', { id, name }),
  getDpi: (id) => ipcRenderer.invoke('device:getDpi', id),
  setDpi: (id, dpi) => ipcRenderer.invoke('device:setDpi', { id, dpi }),
  uploadArt: (id) => ipcRenderer.invoke('art:upload', id),
  resetArt: (id) => ipcRenderer.invoke('art:reset', id),
  openArtDir: () => ipcRenderer.invoke('art:openDir'),
  refindArt: (id) => ipcRenderer.invoke('art:refind', id),

  queryHistory: (opts) => ipcRenderer.invoke('history:query', opts),
  historyDevices: () => ipcRenderer.invoke('history:devices'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),

  testNotify: () => ipcRenderer.invoke('notify:test'),
  previewVoice: (text) => ipcRenderer.invoke('voice:preview', text),
  listVoices: () => ipcRenderer.invoke('voice:list'),
  openVoiceFolder: () => ipcRenderer.invoke('voice:openFolder'),

  minimize: () => ipcRenderer.invoke('app:minimize'),
  hide: () => ipcRenderer.invoke('app:hide'),
  quit: () => ipcRenderer.invoke('app:quit'),

  openDataDir: () => ipcRenderer.invoke('shell:openDataDir'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  createShortcut: () => ipcRenderer.invoke('shortcut:create'),

  setOsd: (on) => ipcRenderer.invoke('osd:set', on),
  closeOsd: () => ipcRenderer.invoke('osd:close'),

  // 桌面 Widget
  widgetHeight: (h) => ipcRenderer.send('widget:height', h),
  widgetClose: () => ipcRenderer.invoke('widget:close'),
  widgetOpenMain: () => ipcRenderer.invoke('widget:openMain'),

  // 灵动岛
  islandBounds: (b) => ipcRenderer.send('island:bounds', b),
  islandOpenClient: (key) => ipcRenderer.invoke('island:openClient', key),
  islandSimulate: (key) => ipcRenderer.invoke('island:simulate', key),
  islandStatus: () => ipcRenderer.invoke('island:status'),
  islandClose: () => ipcRenderer.invoke('island:close'),
  islandOpenMain: () => ipcRenderer.invoke('island:openMain'),

  // 外部集成
  rtssStatus: () => ipcRenderer.invoke('rtss:status'),
  g24Scan: () => ipcRenderer.invoke('g24:scan'),
  diagnostics: () => ipcRenderer.invoke('app:diagnostics'),
  copyText: (t) => ipcRenderer.invoke('clipboard:write', t),

  onDevices: on('state:devices'),
  onStatus: on('state:status'),
  onSettings: on('settings:changed'),
  onOsdDevices: on('osd:devices'),
  onConnect: on('connect:show'),
  onG24: on('state:g24'),
  onIslandUnread: on('island:unread'),
  onIslandMessage: on('island:message'),
  onIslandListener: on('island:listener'),
  onIslandWeather: on('island:weather'),
});
