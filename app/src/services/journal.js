'use strict';

/**
 * Journal Entry service.
 * Builds GL entries from a Journal Entry of debit/credit rows and posts them
 * through the engine. Port of Reference:
 *   erpnext-accounts/journal_entry_gl_composer.py  (JournalEntryGLComposer)
 */

const { randomUUID } = require('crypto');
const { getGLDict } = require('../engine/gl-dict');
const { postGL, reverseGLEntries, getCompanyDefaults } = require('../engine/gl-engine');

/** Create a Journal Entry (docstatus=0 draft). Returns the entry name. */
function createJournalEntry(db, opts) {
  const {
    company,
    postingDate,
    remark = '',
    // rows: [{ account, cost_center, party_type, party, against_account,
    //          debit, credit, account_currency, reference_type, reference_name }]
    rows = [],
  } = opts;

  if (!rows.length) throw new Error("'Entries' cannot be empty.");
  if (rows.length < 2) throw new Error('A journal entry needs at least two account rows.');

  const name = `JE-${Date.now()}-${randomUUID().slice(0, 4)}`;
  const totalDebit = rows.reduce((s, r) => s + +r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + +r.credit, 0);

  // validate balance (ERPNext: validate_total_debit_and_credit)
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error('Total Debit and Credit must be equal for a Journal Entry.');
  }

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO journal_entry
         (name, company, posting_date, voucher_type, remark, total_debit, total_credit, docstatus)
       VALUES (?, ?, ?, 'Journal Entry', ?, ?, ?, 0)`
    ).run(name, company, postingDate, remark, totalDebit, totalCredit);

    const ins = db.prepare(
      `INSERT INTO journal_entry_account
         (name, parent, idx, account, cost_center, party_type, party, against_account,
          debit, credit, account_currency, exchange_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    rows.forEach((r, i) => {
      ins.run(
        `${name}-${i + 1}`,
        name,
        i + 1,
        r.account,
        r.cost_center || null,
        r.party_type || null,
        r.party || null,
        r.against_account || null,
        +r.debit || 0,
        +r.credit || 0,
        r.account_currency || null,
        r.exchange_rate || 1
      );
    });
  });
  tx();
  return name;
}

/** Build the GL map for a journal entry (port of JournalEntryGLComposer.compose). */
function buildJournalGLMap(db, entryName) {
  const header = db.prepare('SELECT * FROM journal_entry WHERE name = ?').get(entryName);
  if (!header) throw new Error(`Journal Entry "${entryName}" not found.`);

  const rows = db
    .prepare('SELECT * FROM journal_entry_account WHERE parent = ? ORDER BY idx')
    .all(entryName);

  const doc = {
    company: header.company,
    doctype: 'Journal Entry',
    name: header.name,
    posting_date: header.posting_date,
    remark: header.remark,
    is_opening: 'No',
    currency: getCompanyDefaults(db, header.company).currency,
  };

  const glMap = [];
  for (const r of rows) {
    if (!flt(r.debit) && !flt(r.credit)) continue;
    const accountCurrency = r.account_currency || doc.currency;
    const gl = getGLDict(db, doc, {
      account: r.account,
      cost_center: r.cost_center,
      party_type: r.party_type,
      party: r.party,
      against: r.against_account,
      debit: r.debit,
      credit: r.credit,
      account_currency: accountCurrency,
      debit_in_account_currency: r.debit,
      credit_in_account_currency: r.credit,
      transaction_currency: doc.currency,
      transaction_exchange_rate: r.exchange_rate || 1,
    });
    glMap.push(gl);
  }
  return glMap;
}

function flt(v) {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
}

/** Post a draft journal entry -> builds GL map and runs engine. */
function postJournalEntry(db, entryName) {
  const glMap = buildJournalGLMap(db, entryName);
  const result = postGL(db, glMap, { mergeEntries: true });
  db.prepare('UPDATE journal_entry SET docstatus = 1 WHERE name = ?').run(entryName);
  return result;
}

/** Cancel a posted journal entry by reversing its GL entries. */
function cancelJournalEntry(db, entryName) {
  const header = db.prepare('SELECT * FROM journal_entry WHERE name = ?').get(entryName);
  if (!header) throw new Error(`Journal Entry "${entryName}" not found.`);
  if (header.docstatus !== 1) throw new Error('Only posted entries can be cancelled.');
  const result = reverseGLEntries(db, 'Journal Entry', entryName);
  db.prepare('UPDATE journal_entry SET docstatus = 2 WHERE name = ?').run(entryName);
  return result;
}

module.exports = { createJournalEntry, postJournalEntry, cancelJournalEntry };
