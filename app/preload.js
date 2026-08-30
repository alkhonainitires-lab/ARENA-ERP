'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Expose a minimal, safe API surface to the renderer via contextBridge.
 * The renderer (index.html) calls `window.api.*` which proxies to the IPC
 * handlers registered in main.js.
 */
contextBridge.exposeInMainWorld('api', {
  appInfo: () => ipcRenderer.invoke('app:info'),

  listAccounts: () => ipcRenderer.invoke('accounts:list'),

  createJournal: (opts) => ipcRenderer.invoke('journal:create', opts),
  listJournals: () => ipcRenderer.invoke('journal:list'),
  postJournal: (name) => ipcRenderer.invoke('journal:post', name),
  cancelJournal: (name) => ipcRenderer.invoke('journal:cancel', name),

  createInvoice: (opts) => ipcRenderer.invoke('invoice:create', opts),
  listInvoices: () => ipcRenderer.invoke('invoice:list'),
  postInvoice: (name) => ipcRenderer.invoke('invoice:post', name),

  trialBalance: (opts) => ipcRenderer.invoke('report:trialBalance', opts),
  generalLedger: (opts) => ipcRenderer.invoke('report:generalLedger', opts),
  balanceSheet: (asOfDate) => ipcRenderer.invoke('report:balanceSheet', asOfDate),
  profitLoss: (opts) => ipcRenderer.invoke('report:profitLoss', opts),
});
