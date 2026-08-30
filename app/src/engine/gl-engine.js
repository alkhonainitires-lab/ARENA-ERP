'use strict';

/**
 * General Ledger Engine
 * -----------------------------------------------------------------
 * A faithful JavaScript port of the core ERPNext accounting engine:
 *
 *   reference/erpnext-accounts/general_ledger.py   (make_gl_entries, process_gl_map,
 *                                                     merge_similar_entries,
 *                                                     toggle_debit_credit_if_negative,
 *                                                     process_debit_credit_difference,
 *                                                     make_round_off_gle,
 *                                                     make_reverse_gl_entries)
 *   reference/erpnext-accounts/base_gl_composer.py(get_gl_dict — doc-level fields)
 *
 * Design notes
 * ------------
 *  - The engine is "pure" with respect to the DB: every function in this file
 *    takes a `db` handle, so the exact same code runs under Electron (main
 *    process) and in the Node test suite.
 *  - Money is stored as REAL but always rounded to the configured precision
 *    (default 2) to avoid floating drift, mirroring ERPNext's `flt`.
 *
 * The entry point for callers is `postGL(db, glMap, opts)`.
 */

const { randomUUID } = require('crypto');

/** ERPNext `flt` — coerce to a number rounded to `precision` decimals. */
function flt(value, precision = 2) {
  if (value === null || value === undefined || value === '') return 0;
  const num = Number(value);
  if (Number.isNaN(num)) return 0;
  const factor = Math.pow(10, precision);
  return Math.round((num + Number.EPSILON) * factor) / factor;
}

/** Get the default precision for money (mirrors get_currency_precision). */
function getCurrencyPrecision() {
  return 2;
}

/**
 * Resolve the fiscal year for a posting date inside a company.
 * Simple single-company lookup (ERPNext: get_fiscal_year).
 */
function getFiscalYear(db, postingDate, company) {
  const rows = db
    .prepare(
      `SELECT name FROM fiscal_year
       WHERE company = ? AND start_date <= ? AND end_date >= ?
       ORDER BY start_date DESC LIMIT 1`
    )
    .all(company, postingDate, postingDate);
  if (!rows.length) {
    throw new Error(`No fiscal year defined for ${company} on ${postingDate}.`);
  }
  return rows[0].name;
}

/** Company-level defaults used by the engine (round off account/cost center/currency). */
function getCompanyDefaults(db, company) {
  const row = db
    .prepare(
      `SELECT default_currency AS currency,
              round_off_account AS roundOffAccount,
              round_off_cost_center AS roundOffCostCenter
       FROM company WHERE name = ?`
    )
    .get(company);
  if (!row) throw new Error(`Company "${company}" not found.`);
  if (!row.roundOffAccount) {
    throw new Error(`Please set "Round Off Account" for Company "${company}".`);
  }
  if (!row.roundOffCostCenter) {
    throw new Error(`Please set "Round Off Cost Center" for Company "${company}".`);
  }
  return row;
}

/**
 * The fields that determine whether two GL entries are "the same head" and can
 * be merged. ERPNext: get_merge_properties.
 */
function getMergeProperties(dimensions = []) {
  return [
    'account',
    'cost_center',
    'party',
    'party_type',
    'voucher_detail_no',
    'against_voucher',
    'against_voucher_type',
    'project',
    'finance_book',
    'voucher_no',
    ...dimensions,
  ];
}

function getMergeKey(entry, properties) {
  return properties.map((f) => entry[f] === null || entry[f] === undefined || entry[f] === '' ? '' : String(entry[f])).join('|');
}

/** Find an existing entry in `glMap` with the same merge key. */
function checkIfInList(entry, glMap) {
  for (const e of glMap) {
    if (e.mergeKey === entry.mergeKey) return e;
  }
  return null;
}

/**
 * Merge entries that share the same account + dimensions. When `mergeEntries`
 * is false (e.g. the user disabled "Merge account heads"), keep them separate.
 */
function mergeSimilarEntries(glMap, mergeEntries = true) {
  if (!mergeEntries) return glMap.map((e) => ({ ...e }));
  const props = getMergeProperties();
  const merged = [];
  for (const entry of glMap) {
    const copy = { ...entry };
    copy.mergeKey = getMergeKey(copy, props);
    if (copy._skipMerge) {
      merged.push(copy);
      continue;
    }
    const sameHead = checkIfInList(copy, merged);
    if (sameHead) {
      sameHead.debit = flt(sameHead.debit) + flt(copy.debit);
      sameHead.credit = flt(sameHead.credit) + flt(copy.credit);
      sameHead.debit_in_account_currency = flt(sameHead.debit_in_account_currency) + flt(copy.debit_in_account_currency);
      sameHead.credit_in_account_currency = flt(sameHead.credit_in_account_currency) + flt(copy.credit_in_account_currency);
      sameHead.debit_in_transaction_currency = flt(sameHead.debit_in_transaction_currency) + flt(copy.debit_in_transaction_currency);
      sameHead.credit_in_transaction_currency = flt(sameHead.credit_in_transaction_currency) + flt(copy.credit_in_transaction_currency);
    } else {
      merged.push(copy);
    }
  }
  // drop entries that net to zero
  const precision = getCurrencyPrecision();
  return merged.filter((e) => flt(e.debit, precision) !== 0 || flt(e.credit, precision) !== 0);
}

/**
 * Toggle debit/credit on negative amounts and net-out negative values.
 * ERPNext: toggle_debit_credit_if_negative.
 */
function toggleDebitCreditIfNegative(glMap) {
  const pairMap = {
    debit: 'credit',
    debit_in_account_currency: 'credit_in_account_currency',
    debit_in_transaction_currency: 'credit_in_transaction_currency',
  };
  for (const entry of glMap) {
    for (const [debitField, creditField] of Object.entries(pairMap)) {
      let debit = flt(entry[debitField]);
      let credit = flt(entry[creditField]);

      // If both are negative and equal, they cancel: flip sign of both.
      if (debit < 0 && credit < 0 && debit === credit) {
        debit *= -1;
        credit *= -1;
      }
      // Negative debit => shift it into credit.
      if (debit < 0) {
        credit = credit - debit;
        debit = 0;
      }
      // Negative credit => shift it into debit.
      if (credit < 0) {
        debit = debit - credit;
        credit = 0;
      }
      // Net-out when the entry flags post_net_value.
      if (entry.post_net_value && debit && credit) {
        if (debit > credit) {
          debit = debit - credit;
          credit = 0;
        } else {
          credit = credit - debit;
          debit = 0;
        }
      }
      entry[debitField] = flt(debit);
      entry[creditField] = flt(credit);
    }
  }
  return glMap;
}

/**
 * The post-processing pipeline applied to a raw GL map before saving.
 * ERPNext: process_gl_map.
 */
function processGLMap(glMap, mergeEntries = true) {
  if (!glMap || !glMap.length) return [];
  let out = glMap.map((e) => ({ ...e })); // don't mutate caller's rows
  // (cost center allocation & accounting dimension offsetting are intentionally
  //  left out of this minimal engine — see docs/PORTING_NOTES.md)
  out = mergeSimilarEntries(out, mergeEntries);
  out = toggleDebitCreditIfNegative(out);
  return out;
}

function getDebitCreditDifference(glMap, precision) {
  let diff = 0;
  let trxDiff = 0;
  for (const entry of glMap) {
    entry.debit = flt(entry.debit, precision);
    entry.credit = flt(entry.credit, precision);
    diff += entry.debit - entry.credit;
    entry.debit_in_transaction_currency = flt(entry.debit_in_transaction_currency, precision);
    entry.credit_in_transaction_currency = flt(entry.credit_in_transaction_currency, precision);
    trxDiff += entry.debit_in_transaction_currency - entry.credit_in_transaction_currency;
  }
  return [flt(diff, precision), flt(trxDiff, precision)];
}

/**
 * How much debit/credit mismatch we tolerate before throwing.
 * ERPNext: get_debit_credit_allowance (±5 cents for manual vouchers, ±0.5 otherwise).
 */
function getDebitCreditAllowance(voucherType, precision) {
  if (voucherType === 'Journal Entry' || voucherType === 'Payment Entry') {
    return 5 / Math.pow(10, precision);
  }
  return 0.5;
}

function raiseDebitCreditNotEqualError(debitCreditDiff, voucherType, voucherNo) {
  throw new Error(
    `Debit and Credit not equal for ${voucherType} #${voucherNo}. Difference is ${debitCreditDiff}.`
  );
}

function hasOpeningEntries(glMap) {
  return glMap.some((e) => e.is_opening === 'Yes');
}

/**
 * Append a "round off" GL entry to absorb a tiny debit/credit mismatch.
 * ERPNext: make_round_off_gle.
 */
function makeRoundOffGLE(db, glMap, debitCreditDiff, trxCurDebitCreditDiff, precision) {
  const company = glMap[0].company;
  const defaults = getCompanyDefaults(db, company);
  const account = defaults.roundOffAccount;
  const costCenter = defaults.roundOffCostCenter;

  const roundOffGLE = {
    account,
    cost_center: costCenter,
    debit_in_account_currency: debitCreditDiff < 0 ? Math.abs(debitCreditDiff) : 0,
    credit_in_account_currency: debitCreditDiff > 0 ? debitCreditDiff : 0,
    debit: debitCreditDiff < 0 ? Math.abs(debitCreditDiff) : 0,
    credit: debitCreditDiff > 0 ? debitCreditDiff : 0,
    debit_in_transaction_currency: trxCurDebitCreditDiff < 0 ? Math.abs(trxCurDebitCreditDiff) : 0,
    credit_in_transaction_currency: trxCurDebitCreditDiff > 0 ? trxCurDebitCreditDiff : 0,
    party_type: null,
    party: null,
    is_opening: hasOpeningEntries(glMap) ? 'Yes' : 'No',
    against_voucher_type: null,
    against_voucher: null,
    remarks: 'Round Off',
  };
  // inherit voucher-level fields
  for (const k of ['voucher_type', 'voucher_no', 'company', 'posting_date', 'voucher_subtype', 'transaction_currency', 'transaction_exchange_rate']) {
    roundOffGLE[k] = glMap[0][k];
  }
  // inherit accounting dimensions from the voucher if present
  for (const k of ['project', 'finance_book']) {
    roundOffGLE[k] = glMap[0][k];
  }
  glMap.push(roundOffGLE);
  return glMap;
}

/**
 * Verify the map balances and add a round-off GLE for a small difference.
 * ERPNext: process_debit_credit_difference.
 */
function processDebitCreditDifference(db, glMap, precision) {
  const voucherType = glMap[0].voucher_type;
  const voucherNo = glMap[0].voucher_no;
  const allowance = getDebitCreditAllowance(voucherType, precision);

  let [diff, trxDiff] = getDebitCreditDifference(glMap, precision);

  if (Math.abs(diff) > allowance) {
    raiseDebitCreditNotEqualError(diff, voucherType, voucherNo);
  } else if (Math.abs(diff) >= 1 / Math.pow(10, precision)) {
    makeRoundOffGLE(db, glMap, diff, trxDiff, precision);
  }

  // re-check after round-off
  [diff, trxDiff] = getDebitCreditDifference(glMap, precision);
  if (Math.abs(diff) > allowance) {
    raiseDebitCreditNotEqualError(diff, voucherType, voucherNo);
  }
}

/** Persist a single GL entry row. */
function insertGLEntry(db, entry) {
  const name = entry.name || `GLE-${Date.now()}-${randomUUID().slice(0, 8)}`;
  db.prepare(
    `INSERT INTO gl_entry
       (name, company, posting_date, fiscal_year, voucher_type, voucher_no, voucher_subtype,
        account, cost_center, party_type, party, against,
        debit, credit, debit_in_account_currency, credit_in_account_currency,
        transaction_currency, transaction_exchange_rate,
        debit_in_transaction_currency, credit_in_transaction_currency,
        against_voucher_type, against_voucher, voucher_detail_no,
        is_opening, is_cancelled, post_net_value, project, remarks)
     VALUES
       (@name, @company, @posting_date, @fiscal_year, @voucher_type, @voucher_no, @voucher_subtype,
        @account, @cost_center, @party_type, @party, @against,
        @debit, @credit, @debit_in_account_currency, @credit_in_account_currency,
        @transaction_currency, @transaction_exchange_rate,
        @debit_in_transaction_currency, @credit_in_transaction_currency,
        @against_voucher_type, @against_voucher, @voucher_detail_no,
        @is_opening, @is_cancelled, @post_net_value, @project, @remarks)`
  ).run({
    name,
    company: entry.company,
    posting_date: entry.posting_date,
    fiscal_year: entry.fiscal_year || getFiscalYear(db, entry.posting_date, entry.company),
    voucher_type: entry.voucher_type,
    voucher_no: entry.voucher_no,
    voucher_subtype: entry.voucher_subtype || entry.voucher_type,
    account: entry.account,
    cost_center: entry.cost_center || null,
    party_type: entry.party_type || null,
    party: entry.party || null,
    against: entry.against || null,
    debit: flt(entry.debit),
    credit: flt(entry.credit),
    debit_in_account_currency: flt(entry.debit_in_account_currency),
    credit_in_account_currency: flt(entry.credit_in_account_currency),
    transaction_currency: entry.transaction_currency || getCompanyDefaults(db, entry.company).currency,
    transaction_exchange_rate: flt(entry.transaction_exchange_rate || 1, 6),
    debit_in_transaction_currency: flt(entry.debit_in_transaction_currency),
    credit_in_transaction_currency: flt(entry.credit_in_transaction_currency),
    against_voucher_type: entry.against_voucher_type || null,
    against_voucher: entry.against_voucher || null,
    voucher_detail_no: entry.voucher_detail_no || null,
    is_opening: entry.is_opening || 'No',
    is_cancelled: entry.is_cancelled ? 1 : 0,
    post_net_value: entry.post_net_value ? 1 : 0,
    project: entry.project || null,
    remarks: entry.remarks || '',
  });
  return name;
}

/**
 * Save a full GL map (after validation) and persist each entry.
 * Wraps everything in a transaction. ERPNext: save_entries.
 */
function saveEntries(db, glMap) {
  const tx = db.transaction((entries) => {
    for (const entry of entries) {
      insertGLEntry(db, entry);
    }
  });
  tx(glMap);
}

/**
 * Post a GL map — the main entry point.
 *
 * @param {Database} db
 * @param {Array<object>} glMap   raw GL dicts produced by a composer
 * @param {object} opts   { cancel=false, mergeEntries=true }
 */
function postGL(db, glMap, opts = {}) {
  const { cancel = false, mergeEntries = true } = opts;
  if (!glMap || !glMap.length) return { posted: 0 };

  const precision = getCurrencyPrecision();

  if (cancel) {
    // reverse every active GL entry of the voucher
    return reverseGLEntries(db, glMap[0].voucher_type, glMap[0].voucher_no);
  }

  const processed = processGLMap(glMap, mergeEntries);
  if (!processed.length) {
    throw new Error(
      'Incorrect number of General Ledger Entries found. You might have selected a wrong Account in the transaction.'
    );
  }
  processDebitCreditDifference(db, processed, precision);
  saveEntries(db, processed);
  return { posted: processed.length };
}

/**
 * Cancel a voucher by inserting reversed GL entries (debit<->credit).
 * ERPNext: make_reverse_gl_entries + set_as_cancel.
 */
function reverseGLEntries(db, voucherType, voucherNo) {
  const rows = db
    .prepare(
      `SELECT * FROM gl_entry WHERE voucher_type = ? AND voucher_no = ? AND is_cancelled = 0`
    )
    .all(voucherType, voucherNo);
  if (!rows.length) return { reversed: 0 };

  const tx = db.transaction((entries) => {
    for (const e of entries) {
      db.prepare('UPDATE gl_entry SET is_cancelled = 1 WHERE id = ?').run(e.id);
      const reversed = {
        name: `GLE-${Date.now()}-${randomUUID().slice(0, 8)}`,
        company: e.company,
        posting_date: e.posting_date,
        fiscal_year: e.fiscal_year,
        voucher_type: e.voucher_type,
        voucher_no: e.voucher_no,
        voucher_subtype: e.voucher_subtype,
        account: e.account,
        cost_center: e.cost_center,
        party_type: e.party_type,
        party: e.party,
        against: e.against,
        debit: e.credit,
        credit: e.debit,
        debit_in_account_currency: e.credit_in_account_currency,
        credit_in_account_currency: e.debit_in_account_currency,
        transaction_currency: e.transaction_currency,
        transaction_exchange_rate: e.transaction_exchange_rate,
        debit_in_transaction_currency: e.credit_in_transaction_currency,
        credit_in_transaction_currency: e.debit_in_transaction_currency,
        against_voucher_type: e.against_voucher_type,
        against_voucher: e.against_voucher,
        voucher_detail_no: e.voucher_detail_no,
        is_opening: e.is_opening,
        is_cancelled: 1,
        post_net_value: e.post_net_value,
        project: e.project,
        remarks: `On cancellation of ${voucherNo}`,
      };
      insertGLEntry(db, reversed);
    }
  });
  tx(rows);
  return { reversed: rows.length };
}

module.exports = {
  flt,
  getCurrencyPrecision,
  getFiscalYear,
  getCompanyDefaults,
  getMergeProperties,
  mergeSimilarEntries,
  toggleDebitCreditIfNegative,
  processGLMap,
  getDebitCreditDifference,
  getDebitCreditAllowance,
  makeRoundOffGLE,
  processDebitCreditDifference,
  saveEntries,
  postGL,
  reverseGLEntries,
};
