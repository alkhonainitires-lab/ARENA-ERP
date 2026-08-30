'use strict';

/**
 * Database schema (SQLite) for the Accounting Engine desktop app.
 *
 * The tables mirror the core ERPNext doctypes needed by the accounting engine
 * (Company, Account, Cost Center, Fiscal Year, Journal Entry, GL Entry).
 * See: reference/erpnext-accounts/*.py
 */

const SCHEMA = `
PRAGMA foreign_keys = OFF;

-- ---------------------------------------------------------------
-- Company
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS company (
  name TEXT PRIMARY KEY,
  default_currency TEXT NOT NULL DEFAULT 'USD',
  round_off_account TEXT,
  round_off_cost_center TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------
-- Cost Center  (group / leaf)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cost_center (
  name TEXT PRIMARY KEY,
  parent_cost_center TEXT,
  is_group INTEGER NOT NULL DEFAULT 0,
  company TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------
-- Account  (chart of accounts, hierarchical)
--   root_type: Asset | Liability | Equity | Income | Expense
--   account_type: Bank | Cash | Receivable | Payable | Stock |
--                 Income | Expense | Tax | Round Off | ...
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS account (
  name TEXT PRIMARY KEY,
  parent_account TEXT,
  is_group INTEGER NOT NULL DEFAULT 0,
  account_type TEXT,
  root_type TEXT,
  account_currency TEXT,
  company TEXT NOT NULL,
  is_balance_sheet INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_account_root ON account(root_type, company);
CREATE INDEX IF NOT EXISTS idx_account_parent ON account(parent_account);

-- ---------------------------------------------------------------
-- Fiscal Year
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS fiscal_year (
  name TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  is_closed INTEGER NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------
-- Journal Entry  (header)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS journal_entry (
  name TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  posting_date TEXT NOT NULL,
  voucher_type TEXT NOT NULL DEFAULT 'Journal Entry',
  remark TEXT,
  multi_currency INTEGER NOT NULL DEFAULT 0,
  total_debit REAL NOT NULL DEFAULT 0,
  total_credit REAL NOT NULL DEFAULT 0,
  docstatus INTEGER NOT NULL DEFAULT 0,     -- 0=draft, 1=posted
  created_at TEXT DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------
-- Journal Entry Account  (the ledger rows of a journal entry)
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS journal_entry_account (
  name TEXT PRIMARY KEY,
  parent TEXT NOT NULL,                      -- journal_entry.name
  idx INTEGER NOT NULL DEFAULT 1,
  account TEXT NOT NULL,
  cost_center TEXT,
  party_type TEXT,
  party TEXT,
  against_account TEXT,
  debit REAL NOT NULL DEFAULT 0,
  credit REAL NOT NULL DEFAULT 0,
  account_currency TEXT,
  exchange_rate REAL,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (parent) REFERENCES journal_entry(name)
);

-- ---------------------------------------------------------------
-- Sales Invoice  (header)  — simple example of a transactional doc
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales_invoice (
  name TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  customer TEXT,
  posting_date TEXT NOT NULL,
  tax_rate REAL NOT NULL DEFAULT 0,
  net_total REAL NOT NULL DEFAULT 0,
  tax_amount REAL NOT NULL DEFAULT 0,
  grand_total REAL NOT NULL DEFAULT 0,
  docstatus INTEGER NOT NULL DEFAULT 0,
  remark TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sales_invoice_item (
  name TEXT PRIMARY KEY,
  parent TEXT NOT NULL,
  idx INTEGER NOT NULL DEFAULT 1,
  item TEXT,
  qty REAL NOT NULL DEFAULT 0,
  rate REAL NOT NULL DEFAULT 0,
  amount REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (parent) REFERENCES sales_invoice(name)
);

-- ---------------------------------------------------------------
-- GL Entry  (the immutable posting ledger)
--   This is the heart of the engine. See reference general_ledger.py
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gl_entry (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  company TEXT NOT NULL,
  posting_date TEXT NOT NULL,
  fiscal_year TEXT NOT NULL,
  voucher_type TEXT NOT NULL,
  voucher_no TEXT NOT NULL,
  voucher_subtype TEXT,
  account TEXT NOT NULL,
  cost_center TEXT,
  party_type TEXT,
  party TEXT,
  against TEXT,
  debit REAL NOT NULL DEFAULT 0,
  credit REAL NOT NULL DEFAULT 0,
  debit_in_account_currency REAL NOT NULL DEFAULT 0,
  credit_in_account_currency REAL NOT NULL DEFAULT 0,
  transaction_currency TEXT,
  transaction_exchange_rate REAL NOT NULL DEFAULT 1,
  debit_in_transaction_currency REAL NOT NULL DEFAULT 0,
  credit_in_transaction_currency REAL NOT NULL DEFAULT 0,
  against_voucher_type TEXT,
  against_voucher TEXT,
  voucher_detail_no TEXT,
  is_opening TEXT NOT NULL DEFAULT 'No',
  is_cancelled INTEGER NOT NULL DEFAULT 0,
  post_net_value INTEGER NOT NULL DEFAULT 0,
  project TEXT,
  remarks TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_gl_voucher ON gl_entry(voucher_type, voucher_no);
CREATE INDEX IF NOT EXISTS idx_gl_account ON gl_entry(account);
CREATE INDEX IF NOT EXISTS idx_gl_date ON gl_entry(posting_date);
`;

module.exports = { SCHEMA };
