'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = async (ch, ...args) => {
  const r = await ipcRenderer.invoke(ch, ...args);
  if (!r || !r.ok) throw new Error((r && r.error) || 'Unknown error');
  return r.data;
};

const CHANNELS = ['mail:new', 'mail:changed', 'mail:refresh', 'mail:poll', 'acct:status', 'open:message', 'compose:new',
  'compose:mailto', 'toast', 'scheduled:changed'];

contextBridge.exposeInMainWorld('maypen', {
  invoke,
  on: (ch, fn) => {
    if (!CHANNELS.includes(ch)) return;
    ipcRenderer.on(ch, (_e, data) => fn(data));
  },
  pathForFile: file => { try { return webUtils.getPathForFile(file); } catch { return null; } },
  platform: process.platform,
});
