'use strict';

/**
 * Build a GL dict from a document (and optional row args).
 *
 * This is a port of ERPNext's `get_gl_dict` (reference/erpnext-accounts/
 * base_gl_composer.py); it populates the doc-level fields that every GL entry
 * carries (company, posting_date, fiscal_year, voucher_type/no, remarks,
 * is_opening, party, accounting dimensions, ...) on top of the row-specific
 * args returned by each composer.
 */

const { getFiscalYear, getCompanyDefaults } = require('./gl-engine');

/**
 * @param {Database} db
 * @param {object} doc  document-level object { company, doctype, name, posting_date, remark, is_opening, currency, ... }
 * @param {object} args row-level fields (account, debit, credit, ...)
 */
function getGLDict(db, doc, args) {
  const postingDate = args.posting_date || doc.posting_date;
  const gl = {
    company: doc.company,
    posting_date: postingDate,
    fiscal_year: getFiscalYear(db, postingDate, doc.company),
    voucher_type: doc.doctype,
    voucher_no: doc.name,
    voucher_subtype: getVoucherSubtype(doc),
    remarks: doc.remark || args.remarks || '',
    debit: 0,
    credit: 0,
    debit_in_account_currency: 0,
    credit_in_account_currency: 0,
    is_opening: doc.is_opening || 'No',
    party_type: null,
    party: null,
    project: doc.project || null,
    post_net_value: args.post_net_value ? 1 : 0,
  };

  // accounting dimensions are intentionally minimal in this port —
  // see docs/PORTING_NOTES.md. Costs/projects flow through args below.

  Object.assign(gl, args); // row-level fields win

  // transaction currency/rate
  const companyDefaults = getCompanyDefaults(db, doc.company);
  if (!gl.transaction_currency) {
    gl.transaction_currency = doc.currency || companyDefaults.currency;
  }
  if (gl.transaction_exchange_rate === undefined || gl.transaction_exchange_rate === null) {
    gl.transaction_exchange_rate = 1;
  }
  if (gl.debit_in_account_currency === undefined) gl.debit_in_account_currency = gl.debit || 0;
  if (gl.credit_in_account_currency === undefined) gl.credit_in_account_currency = gl.credit || 0;
  if (gl.debit_in_transaction_currency === undefined) {
    gl.debit_in_transaction_currency = gl.debit_in_account_currency / gl.transaction_exchange_rate;
  }
  if (gl.credit_in_transaction_currency === undefined) {
    gl.credit_in_transaction_currency = gl.credit_in_account_currency / gl.transaction_exchange_rate;
  }

  // if the row carries an explicit account currency but no currency fields,
  // ensure the account-currency fields are set
  if (gl.account_currency && !gl.debit_in_account_currency) {
    gl.debit_in_account_currency = gl.debit || 0;
    gl.credit_in_account_currency = gl.credit || 0;
  }

  return gl;
}

/**
 * Voucher subtype used for reporting classification.
 * Simplified version of ERPNext `get_voucher_subtype`.
 */
function getVoucherSubtype(doc, isReturn) {
  if (isReturn !== undefined) {
    if (doc.doctype === 'Sales Invoice' && isReturn) return 'Credit Note';
    if (doc.doctype === 'Purchase Invoice' && isReturn) return 'Debit Note';
  }
  return doc.doctype;
}

module.exports = { getGLDict, getVoucherSubtype };
