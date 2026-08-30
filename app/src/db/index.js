'use strict';

/**
 * Database wrapper. Opens a better-sqlite3 database, applies the schema and
 * seeds defaults (company, chart of accounts, cost centers, fiscal year).
 *
 * The engine is DB-agnostic: it receives a `db` handle, so the same engine
 * code runs inside Electron (via IPC on the main process) and in the Node
 * test suite.
 */

const path = require('path');
const Database = require('better-sqlite3');
const { SCHEMA } = require('./schema');

function openDatabase(filePath = undefined) {
  // default to an in-memory DB if no path (handy for tests)
  const db = new Database(filePath || ':memory:');
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

/**
 * Seed the minimal chart of accounts used by the engine.
 * Returns { created: [...], skipped: [...] }.
 */
function seedChartOfAccounts(db, opts = {}) {
  const company = opts.company || 'Default Company';
  const currency = opts.currency || 'USD';
  const upsertCompany = db.prepare(`
    INSERT INTO company (name, default_currency)
    VALUES (@name, @default_currency)
    ON CONFLICT(name) DO UPDATE SET default_currency=excluded.default_currency
  `);
  upsertCompany.run({ name: company, default_currency: currency });

  const upsertAccount = db.prepare(`
    INSERT INTO account (name, parent_account, is_group, account_type, root_type, account_currency, company, is_balance_sheet)
    VALUES (@name, @parent_account, @is_group, @account_type, @root_type, @account_currency, @company, @is_balance_sheet)
    ON CONFLICT(name) DO NOTHING
  `);
  const upsertCostCenter = db.prepare(`
    INSERT INTO cost_center (name, parent_cost_center, is_group, company)
    VALUES (@name, @parent_cost_center, @is_group, @company)
    ON CONFLICT(name) DO NOTHING
  `);

  const P = (name, parent, isGroup, type, rootType, bs = 1) =>
    upsertAccount.run({
      name,
      parent_account: parent,
      is_group: isGroup ? 1 : 0,
      account_type: type || null,
      root_type: rootType,
      account_currency: currency,
      company,
      is_balance_sheet: bs,
    });

  // ---- Assets ----
  P('All Assets', null, true, null, 'Asset');
  P('Fixed Assets', 'All Assets', true, null, 'Asset');
  P('Office Equipment', 'Fixed Assets', false, null, 'Asset', 1);
  P('Current Assets', 'All Assets', true, null, 'Asset');
  P('Cash', 'Current Assets', false, 'Cash', 'Asset', 1);
  P('Bank', 'Current Assets', false, 'Bank', 'Asset', 1);
  P('Accounts Receivable', 'Current Assets', false, 'Receivable', 'Asset', 1);
  P('Stock', 'Current Assets', false, 'Stock', 'Asset', 1);

  // ---- Liabilities ----
  P('All Liabilities', null, true, null, 'Liability');
  P('Current Liabilities', 'All Liabilities', true, null, 'Liability');
  P('Accounts Payable', 'Current Liabilities', false, 'Payable', 'Liability', 1);
  P('VAT Payable', 'Current Liabilities', false, 'Tax', 'Liability', 1);
  P('GST Payable', 'Current Liabilities', false, 'Tax', 'Liability', 1);

  // ---- Equity ----
  P('All Equity', null, true, null, 'Equity');
  P('Owner Equity', 'All Equity', false, null, 'Equity', 1);
  P('Retained Earnings', 'All Equity', false, null, 'Equity', 1);
  P('Opening Balance Equity', 'All Equity', false, null, 'Equity', 1);

  // ---- Income ----
  P('All Income', null, true, null, 'Income', 0);
  P('Sales', 'All Income', false, 'Income', 'Income', 0);
  P('Sales - Domestic', 'Sales', false, 'Income', 'Income', 0);
  P('Sales - Export', 'Sales', false, 'Income', 'Income', 0);
  P('Other Income', 'All Income', false, 'Income', 'Income', 0);

  // ---- Expenses ----
  P('All Expenses', null, true, null, 'Expense', 0);
  P('Cost of Goods Sold', 'All Expenses', false, 'Expense', 'Expense', 0);
  P('Operating Expenses', 'All Expenses', false, 'Expense', 'Expense', 0);
  P('Salaries', 'Operating Expenses', false, 'Expense', 'Expense', 0);
  P('Rent', 'Operating Expenses', false, 'Expense', 'Expense', 0);
  P('Round Off', 'All Expenses', false, 'Round Off', 'Expense', 0);

  // cost centers (kept minimal)
  upsertCostCenter.run({ name: 'Main', parent_cost_center: null, is_group: 0, company });
  upsertCostCenter.run({ name: 'Service', parent_cost_center: null, is_group: 0, company });

  // company round-off defaults
  db.prepare(`
    UPDATE company SET round_off_account = 'Round Off', round_off_cost_center = 'Main' WHERE name = ?
  `).run(company);

  // a default fiscal year for the current year
  const now = new Date();
  const year = now.getFullYear();
  const fyName = `${year}-${year + 1}`;
  db.prepare(`
    INSERT INTO fiscal_year (name, company, start_date, end_date)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(name) DO NOTHING
  `).run(fyName, company, `${year}-04-01`, `${year + 1}-03-31`);

  return { company, currency };
}

module.exports = { openDatabase, seedChartOfAccounts };
