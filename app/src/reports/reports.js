'use strict';

/**
 * Reporting layer on top of gl_entry.
 *   - trialBalance   — per-account debit/credit/closing (as of a date)
 *   - generalLedger  — voucher entries + running balance for one account
 *   - balanceSheet   — Assets / Liabilities / Equity totals
 *   - profitAndLoss  — Income / Expense totals for a period
 */

/** Per-account rows from the GL, grouped by account, up to a date. */
function accountBalances(db, { asOfDate = null, company = null } = {}) {
  const cond = [];
  const params = {};
  cond.push('g.is_cancelled = 0');
  if (asOfDate) {
    cond.push('g.posting_date <= @asOfDate');
    params.asOfDate = asOfDate;
  }
  if (company) {
    cond.push('g.company = @company');
    params.company = company;
  }
  const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT g.account,
              a.root_type,
              SUM(g.debit) AS debit,
              SUM(g.credit) AS credit
       FROM gl_entry g
       LEFT JOIN account a ON a.name = g.account
       ${where}
       GROUP BY g.account, a.root_type
       HAVING SUM(g.debit) <> 0 OR SUM(g.credit) <> 0`
    )
    .all(params);
  return rows;
}

function trialBalance(db, opts = {}) {
  const rows = accountBalances(db, opts).map((r) => {
    const balance = flt(r.debit) - flt(r.credit);
    return { ...r, debit: flt(r.debit), credit: flt(r.credit), balance };
  });
  const totals = rows.reduce(
    (acc, r) => {
      acc.debit += r.debit;
      acc.credit += r.credit;
      return acc;
    },
    { debit: 0, credit: 0 }
  );
  return { rows, totals: { debit: flt(totals.debit), credit: flt(totals.credit) } };
}

/** Unposted GL rows for one account (running balance). */
function generalLedger(db, { account, fromDate = null, toDate = null } = {}) {
  if (!account) throw new Error('account is required');
  const cond = ['g.account = @account', 'g.is_cancelled = 0'];
  const params = { account };
  if (fromDate) {
    cond.push('g.posting_date >= @fromDate');
    params.fromDate = fromDate;
  }
  if (toDate) {
    cond.push('g.posting_date <= @toDate');
    params.toDate = toDate;
  }
  const rows = db
    .prepare(
      `SELECT * FROM gl_entry g
       WHERE ${cond.join(' AND ')}
       ORDER BY g.posting_date, g.id`
    )
    .all(params);

  let running = 0;
  return rows.map((r) => {
    running += flt(r.debit) - flt(r.credit);
    return { ...r, running_balance: flt(running) };
  });
}

/** Balance sheet style totals by root_type. */
function balanceSheet(db, asOfDate) {
  const rows = accountBalances(db, { asOfDate }).map((r) => {
    const closing = flt(r.debit) - flt(r.credit);
    return { ...r, closing };
  });
  const byType = {};
  const order = ['Asset', 'Liability', 'Equity'];
  for (const t of order) byType[t] = 0;
  for (const r of rows) {
    // Asset => asset side (debit positive), Liability/Equity => credit positive
    let val = r.closing;
    if (r.root_type === 'Liability' || r.root_type === 'Equity') val = r.credit - r.debit;
    byType[r.root_type] = (byType[r.root_type] || 0) + val;
  }
  return {
    assets: flt(byType.Asset || 0),
    liabilities: flt(byType.Liability || 0),
    equity: flt(byType.Equity || 0),
    rows: rows.map((r) => {
      const val = r.root_type === 'Asset' ? r.closing : r.credit - r.debit;
      return { ...r, value: flt(val) };
    }),
  };
}

/** Profit & Loss for a period. */
function profitAndLoss(db, { fromDate, toDate } = {}) {
  if (!fromDate || !toDate) throw new Error('fromDate and toDate are required');
  const rows = db
    .prepare(
      `SELECT g.account, a.root_type, SUM(g.debit) AS debit, SUM(g.credit) AS credit
       FROM gl_entry g
       LEFT JOIN account a ON a.name = g.account
       WHERE g.is_cancelled = 0 AND g.posting_date BETWEEN @fromDate AND @toDate
         AND a.root_type IN ('Income','Expense')
       GROUP BY g.account, a.root_type
       ORDER BY a.root_type, g.account`
    )
    .all({ fromDate, toDate });

  let income = 0;
  let expense = 0;
  const mapped = rows.map((r) => {
    // Income is credit-positive, Expense is debit-positive
    const amount = r.root_type === 'Income' ? flt(r.credit) - flt(r.debit) : flt(r.debit) - flt(r.credit);
    if (r.root_type === 'Income') income += amount;
    else expense += amount;
    return { ...r, amount: flt(amount) };
  });
  return {
    income: flt(income),
    expense: flt(expense),
    netProfit: flt(income - expense),
    rows: mapped,
  };
}

function flt(v) {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
}

module.exports = { trialBalance, generalLedger, balanceSheet, profitAndLoss };
