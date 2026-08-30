'use strict';

/**
 * Sales Invoice service (simplified).
 * Demonstrates how document-level GL rules compose into a GL map:
 *
 *   Dr  Accounts Receivable        = grand_total (net + tax)
 *   Cr  Sales (income)             = net_total
 *   Cr  VAT Payable                = tax
 *   Dr  Cost of Goods Sold         = item cost           (if stock costs provided)
 *   Cr  Stock                      = item cost
 *
 * Port of the posting rules in erpnext-accounts/sales_invoice_gl_composer.py
 * (the real one also handles discounts, deferred revenue, POS, etc.).
 */

const { randomUUID } = require('crypto');
const { getGLDict } = require('../engine/gl-dict');
const { postGL, reverseGLEntries, getCompanyDefaults } = require('../engine/gl-engine');

function createSalesInvoice(db, opts) {
  const {
    company,
    customer,
    postingDate,
    taxRate = 0,
    remark = '',
    // items: [{ item, qty, rate, cost }]
    items = [],
  } = opts;

  if (!items.length) throw new Error('Invoice needs at least one line item.');

  const name = `SI-${Date.now()}-${randomUUID().slice(0, 4)}`;
  let netTotal = 0;
  let tax = 0;
  let cogs = 0;

  const lines = items.map((it) => {
    const qty = +it.qty || 0;
    const rate = +it.rate || 0;
    const cost = +it.cost || 0;
    const amount = qty * rate;
    netTotal += amount;
    cogs += qty * cost;
    return { ...it, qty, rate, cost, amount };
  });
  tax = netTotal * (+taxRate / 100);
  const grandTotal = netTotal + tax;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO sales_invoice
         (name, company, customer, posting_date, tax_rate, net_total, tax_amount, grand_total, docstatus, remark)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(name, company, customer, postingDate, taxRate, netTotal, tax, grandTotal, remark);

    const ins = db.prepare(
      `INSERT INTO sales_invoice_item (name, parent, idx, item, qty, rate, amount, cost)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    lines.forEach((l, i) => ins.run(`${name}-${i + 1}`, name, i + 1, l.item, l.qty, l.rate, l.amount, l.cost));
  });
  tx();

  return { name, netTotal, tax, grandTotal, lines };
}

function buildInvoiceGLMap(db, invoiceName) {
  const header = db.prepare('SELECT * FROM sales_invoice WHERE name = ?').get(invoiceName);
  if (!header) throw new Error(`Sales Invoice "${invoiceName}" not found.`);

  const lines = db.prepare('SELECT * FROM sales_invoice_item WHERE parent = ? ORDER BY idx').all(invoiceName);
  const companyCur = getCompanyDefaults(db, header.company).currency;

  const doc = {
    company: header.company,
    doctype: 'Sales Invoice',
    name: header.name,
    posting_date: header.posting_date,
    remark: header.remark,
    is_opening: 'No',
    currency: companyCur,
  };

  const glMap = [];
  const total = header.grand_total;
  const net = header.net_total;
  const tax = header.tax_amount;

  // 1) Dr Receivable (customer)
  glMap.push(
    getGLDict(db, doc, {
      account: 'Accounts Receivable',
      party_type: 'Customer',
      party: header.customer,
      against: header.customer,
      debit: total,
      credit: 0,
      account_currency: companyCur,
    })
  );

  // 2) Cr Sales (income)
  glMap.push(
    getGLDict(db, doc, {
      account: 'Sales',
      party_type: null,
      party: null,
      against: header.customer,
      debit: 0,
      credit: net,
      account_currency: companyCur,
    })
  );

  // 3) Cr VAT Payable
  if (flt(tax)) {
    glMap.push(
      getGLDict(db, doc, {
        account: 'VAT Payable',
        against: header.customer,
        debit: 0,
        credit: tax,
        account_currency: companyCur,
      })
    );
  }

  // 4) stock effect (if any costs provided)
  const cogs = lines.reduce((s, l) => s + l.qty * l.cost, 0);
  if (flt(cogs)) {
    glMap.push(
      getGLDict(db, doc, {
        account: 'Cost of Goods Sold',
        against: header.customer,
        debit: cogs,
        credit: 0,
        account_currency: companyCur,
      })
    );
    glMap.push(
      getGLDict(db, doc, {
        account: 'Stock',
        against: header.customer,
        debit: 0,
        credit: cogs,
        account_currency: companyCur,
      })
    );
  }

  return glMap;
}

function flt(v) {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
}

function postSalesInvoice(db, invoiceName) {
  const glMap = buildInvoiceGLMap(db, invoiceName);
  const result = postGL(db, glMap, { mergeEntries: true });
  db.prepare('UPDATE sales_invoice SET docstatus = 1 WHERE name = ?').run(invoiceName);
  return result;
}

function cancelSalesInvoice(db, invoiceName) {
  const header = db.prepare('SELECT * FROM sales_invoice WHERE name = ?').get(invoiceName);
  if (!header) throw new Error(`Sales Invoice "${invoiceName}" not found.`);
  if (header.docstatus !== 1) throw new Error('Only posted invoices can be cancelled.');
  const result = reverseGLEntries(db, 'Sales Invoice', invoiceName);
  db.prepare('UPDATE sales_invoice SET docstatus = 2 WHERE name = ?').run(invoiceName);
  return result;
}

module.exports = {
  createSalesInvoice,
  postSalesInvoice,
  cancelSalesInvoice,
  buildInvoiceGLMap,
};
