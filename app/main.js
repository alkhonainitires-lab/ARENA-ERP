'use strict';

/**
 * Electron main process.
 *
 * Owns the SQLite database (single writer, on the main process) and exposes a
 * small IPC surface to the renderer. All accounting logic lives in
 * src/engine, src/services and src/reports.
 */

const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

const { openDatabase, seedChartOfAccounts } = require('./src/db');
const { createJournalEntry, postJournalEntry, cancelJournalEntry } = require('./src/services/journal');
const { createSalesInvoice, postSalesInvoice } = require('./src/services/sales-invoice');
const reports = require('./src/reports/reports');

// ---------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------
let db = null;

function initDb() {
  const dbPath = path.join(app.getPath('userData'), 'accounting.db');
  db = openDatabase(dbPath);
  // seed a default chart of accounts on first run (idempotent)
  seedChartOfAccounts(db, { company: 'Default Company', currency: 'USD' });
  return dbPath;
}

// ---------------------------------------------------------------------
// IPC handlers
// ---------------------------------------------------------------------
function registerIpc() {
  ipcMain.handle('app:info', () => ({
    dbPath: db ? db.name : null,
  }));

  ipcMain.handle('accounts:list', () =>
    db.prepare('SELECT * FROM account ORDER BY name').all()
  );

  ipcMain.handle('journal:create', (_e, opts) => createJournalEntry(db, opts));
  ipcMain.handle('journal:list', () =>
    db
      .prepare(
        `SELECT j.name, j.posting_date, j.remark, j.total_debit, j.total_credit, j.docstatus,
                jr.account AS first_account, jr.debit, jr.credit
         FROM journal_entry j
         LEFT JOIN journal_entry_account jr ON jr.parent = j.name AND jr.idx = 1
         ORDER BY j.created_at`
      )
      .all()
  );
  ipcMain.handle('journal:post', (_e, name) => postJournalEntry(db, name));
  ipcMain.handle('journal:cancel', (_e, name) => cancelJournalEntry(db, name));

  ipcMain.handle('invoice:create', (_e, opts) => createSalesInvoice(db, opts));
  ipcMain.handle('invoice:list', () =>
    db.prepare('SELECT * FROM sales_invoice ORDER BY created_at').all()
  );
  ipcMain.handle('invoice:post', (_e, name) => postSalesInvoice(db, name));

  ipcMain.handle('report:trialBalance', (_e, opts) => reports.trialBalance(db, opts));
  ipcMain.handle('report:generalLedger', (_e, opts) => reports.generalLedger(db, opts));
  ipcMain.handle('report:balanceSheet', (_e, asOfDate) => reports.balanceSheet(db, asOfDate));
  ipcMain.handle('report:profitLoss', (_e, opts) => reports.profitAndLoss(db, opts));
}

// ---------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------
function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    title: 'Accounting Engine Desktop',
  });
  win.loadFile(path.join(__dirname, 'src', 'ui', 'index.html'));
}

app.whenReady().then(() => {
  initDb();
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
