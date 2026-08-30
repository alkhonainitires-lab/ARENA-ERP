'use strict';

/**
 * Engine smoke tests — run with:  node tests/engine.test.js
 *
 * Each scenario runs against a fresh in-memory database so results are
 * isolated and deterministic.
 *
 * Verifies the core accounting behaviour of the ported engine:
 *  1. balanced journal entry posts and balances
 *  2. unbalanced entry is rejected
 *  3. tiny mismatch produces a Round Off GL entry
 *  4. cancelling reverses the entries (net = 0)
 *  5. sales invoice posts the correct debit/credit split
 *  6. reports (general ledger, balance sheet, P&L) compute
 */

const assert = require('assert');
const { openDatabase, seedChartOfAccounts } = require('../app/src/db');
const {
  postJournalEntry,
  cancelJournalEntry,
  createJournalEntry,
} = require('../app/src/services/journal');
const {
  createSalesInvoice,
  postSalesInvoice,
} = require('../app/src/services/sales-invoice');
const { postGL } = require('../app/src/engine/gl-engine');
const { getGLDict } = require('../app/src/engine/gl-dict');
const {
  trialBalance,
  generalLedger,
  balanceSheet,
  profitAndLoss,
} = require('../app/src/reports/reports');

let passed = 0;
function ok(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}\n    ${e.message}`);
    process.exitCode = 1;
  }
}

function freshDb() {
  const db = openDatabase();
  seedChartOfAccounts(db, { company: 'Test Co', currency: 'USD' });
  return db;
}

console.log('\n[1] Balanced Journal Entry');
const db1 = freshDb();
ok('posts and the trial balance balances', () => {
  const name = createJournalEntry(db1, {
    company: 'Test Co',
    postingDate: '2026-08-01',
    remark: 'Cash received',
    rows: [
      { account: 'Cash', debit: 1000, credit: 0 },
      { account: 'Sales', debit: 0, credit: 1000 },
    ],
  });
  postJournalEntry(db1, name);
  const tb = trialBalance(db1, { company: 'Test Co' });
  assert.strictEqual(Math.round(tb.totals.debit), Math.round(tb.totals.credit));
  assert.strictEqual(Math.round(tb.totals.debit), 1000);
});

console.log('\n[2] Unbalanced Journal Entry');
const db2 = freshDb();
ok('is rejected before posting', () => {
  assert.throws(() => {
    createJournalEntry(db2, {
      company: 'Test Co',
      postingDate: '2026-08-02',
      rows: [
        { account: 'Cash', debit: 500, credit: 0 },
        { account: 'Sales', debit: 0, credit: 400 },
      ],
    });
  }, /equal/i);
});

console.log('\n[3] Round Off');
const db3 = freshDb();
ok('tiny mismatch posts a Round Off GLE', () => {
  const doc = {
    company: 'Test Co',
    doctype: 'Journal Entry',
    name: 'JE-ROUND',
    posting_date: '2026-08-03',
    remark: 'round off test',
    is_opening: 'No',
    currency: 'USD',
  };
  const map = [
    getGLDict(db3, doc, { account: 'Cash', debit: 100.03, credit: 0, account_currency: 'USD' }),
    getGLDict(db3, doc, { account: 'Sales', debit: 0, credit: 100.0, account_currency: 'USD' }),
  ];
  postGL(db3, map, { mergeEntries: true });
  const roundOff = db3.prepare(`SELECT COUNT(*) AS c FROM gl_entry WHERE account = 'Round Off'`).get();
  assert.strictEqual(roundOff.c, 1);
});

console.log('\n[4] Cancel');
const db4 = freshDb();
ok('cancelling reverses entries, the voucher has zero active rows, net is zero', () => {
  const name = createJournalEntry(db4, {
    company: 'Test Co',
    postingDate: '2026-08-04',
    remark: 'to cancel',
    rows: [
      { account: 'Cash', debit: 700, credit: 0 },
      { account: 'Sales', debit: 0, credit: 700 },
    ],
  });
  postJournalEntry(db4, name);
  cancelJournalEntry(db4, name);
  // no active (is_cancelled=0) rows remain for the voucher
  const active = db4
    .prepare("SELECT COUNT(*) AS c FROM gl_entry WHERE is_cancelled=0 AND voucher_no=@n")
    .get({ n: name });
  assert.strictEqual(active.c, 0);
  // and the trial balance nets to zero
  const tb = trialBalance(db4, { company: 'Test Co' });
  assert.strictEqual(Math.round(tb.totals.debit), 0);
  assert.strictEqual(Math.round(tb.totals.credit), 0);
});

console.log('\n[5] Sales Invoice');
const db5 = freshDb();
ok('posts Receivable / Sales / VAT / COGS split and balances', () => {
  const inv = createSalesInvoice(db5, {
    company: 'Test Co',
    customer: 'ACME',
    postingDate: '2026-08-05',
    taxRate: 15,
    items: [{ item: 'Widget', qty: 2, rate: 50, cost: 30 }],
  });
  postSalesInvoice(db5, inv.name);
  const tb = trialBalance(db5, { company: 'Test Co' });
  const recv = tb.rows.find((r) => r.account === 'Accounts Receivable');
  const sales = tb.rows.find((r) => r.account === 'Sales');
  const vat = tb.rows.find((r) => r.account === 'VAT Payable');
  const cogs = tb.rows.find((r) => r.account === 'Cost of Goods Sold');
  const stock = tb.rows.find((r) => r.account === 'Stock');
  assert.strictEqual(Math.round(recv.debit), 115);   // 100 net + 15 VAT
  assert.strictEqual(Math.round(sales.credit), 100);
  assert.strictEqual(Math.round(vat.credit), 15);
  assert.strictEqual(Math.round(cogs.debit), 60);    // 2 * 30
  assert.strictEqual(Math.round(stock.credit), 60);
  assert.strictEqual(Math.round(tb.totals.debit), Math.round(tb.totals.credit));
});

console.log('\n[6] Reports');
const db6 = freshDb();
ok('general ledger running balance, balance sheet & P&L compute', () => {
  const name = createJournalEntry(db6, {
    company: 'Test Co',
    postingDate: '2026-08-06',
    rows: [
      { account: 'Cash', debit: 500, credit: 0 },
      { account: 'Sales', debit: 0, credit: 500 },
    ],
  });
  postJournalEntry(db6, name);
  const gl = generalLedger(db6, { account: 'Sales' });
  assert.ok(gl.length >= 1);
  const bs = balanceSheet(db6, '2026-08-31');
  assert.strictEqual(typeof bs.assets, 'number');
  const pnl = profitAndLoss(db6, { fromDate: '2026-08-01', toDate: '2026-08-31' });
  assert.ok(pnl.income > 0);
  assert.strictEqual(Math.round(pnl.netProfit * 100) / 100, Math.round((pnl.income - pnl.expense) * 100) / 100);
});

console.log(`\n${passed} checks passed.\n`);
