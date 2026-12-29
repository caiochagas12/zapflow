import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') throw new Error('Execute em banco isolado.');

const RealDate = Date;
const fixed = RealDate.parse('2026-12-30T00:14:00.000Z');
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fixed])); }
  static now() { return fixed; }
};
process.env.ZAPFLOW_SEED_EXAMPLES = '0';
try {
  const { db, DB_PATH } = await import('../server/db.mjs');
  assert.equal(DB_PATH, ':memory:');
  const { createFinancialEntry, registerEntryPayment, registerEntryRefund, computeFinancialOverview } = await import('../server/finance-v3.mjs');
  const entry = body => createFinancialEntry(body).entries[0];
  const income = entry({ entry_type: 'income', title: 'Receita parcial fixture', amount: 240, due_date: '2026-12-29' });
  registerEntryPayment(income.id, { amount: 120, paid_at: '2026-12-28T01:30:00.000Z' });
  registerEntryPayment(income.id, { amount: 60, paid_at: '2026-12-28T03:10:00.000Z' });
  registerEntryRefund(income.id, { amount: 20 });
  const expense = entry({ entry_type: 'expense', title: 'Despesa paga fixture', amount: 50, status: 'paid', paid_at: '2026-12-28T04:10:00.000Z' });
  registerEntryRefund(expense.id, { amount: 5 });
  const partialExpense = entry({ entry_type: 'expense', title: 'Despesa parcial fixture', amount: 75, due_date: '2026-12-30' });
  registerEntryPayment(partialExpense.id, { amount: 20, paid_at: '2026-12-27T20:00:00.000Z' });
  const legacy = entry({ entry_type: 'income', title: 'Receita legada fixture', amount: 33, status: 'paid', paid_at: '2026-12-26T20:00:00.000Z' });
  db.prepare('DELETE FROM fin_entry_payments WHERE entry_id=?').run(legacy.id);
  const canceled = entry({ entry_type: 'income', title: 'Receita cancelada fixture', amount: 100, due_date: '2026-12-29' });
  db.prepare("UPDATE fin_entries SET status='canceled' WHERE id=?").run(canceled.id);
  const overview = computeFinancialOverview({ days: 7, period: 'daily' });
  const point = date => overview.cashflowSeries.find(row => row.date === date);
  assert.equal(point('2026-12-26').realizedInBrl, 33, 'legado sem eventos: data de pagamento persistida');
  assert.deepEqual(point('2026-12-27'), { date: '2026-12-27', realizedInBrl: 120, realizedOutBrl: 20, forecastInBrl: 0, forecastOutBrl: 0, netRealizedBrl: 100 });
  assert.deepEqual(point('2026-12-28'), { date: '2026-12-28', realizedInBrl: 60, realizedOutBrl: 50, forecastInBrl: 0, forecastOutBrl: 0, netRealizedBrl: 10 });
  assert.deepEqual(point('2026-12-29'), { date: '2026-12-29', realizedInBrl: 5, realizedOutBrl: 20, forecastInBrl: 60, forecastOutBrl: 0, netRealizedBrl: -15 });
  assert.deepEqual(point('2026-12-30'), { date: '2026-12-30', realizedInBrl: 0, realizedOutBrl: 0, forecastInBrl: 0, forecastOutBrl: 55, netRealizedBrl: 0 });
  assert.equal(overview.summary.receivedBrl, 193, 'resumo net existente preservado');
  assert.equal(overview.summary.paidExpensesBrl, 65);
  assert.equal(overview.cashflowSeries.reduce((sum, row) => sum + row.netRealizedBrl, 0), 128);
  const monthly = computeFinancialOverview({ days: 90, period: 'monthly' }).cashflowSeries;
  assert.deepEqual(monthly.find(row => row.date === '2026-12'), { date: '2026-12', realizedInBrl: 218, realizedOutBrl: 90, forecastInBrl: 60, forecastOutBrl: 55, netRealizedBrl: 128 });
  const noDate = entry({ entry_type: 'income', title: 'Receita sem data verificavel fixture', amount: 40, status: 'paid' });
  db.prepare("UPDATE fin_entry_payments SET paid_at=' ' WHERE entry_id=?").run(noDate.id);
  db.prepare("UPDATE fin_entries SET paid_at=NULL, due_date='' WHERE id=?").run(noDate.id);
  assert.deepEqual(computeFinancialOverview({ days: 7, period: 'daily' }).cashflowSeries, overview.cashflowSeries, 'sem data verificavel nao inventar um dia');
  db.prepare('DELETE FROM fin_entry_payments WHERE entry_id=?').run(noDate.id);
  assert.deepEqual(computeFinancialOverview({ days: 7, period: 'daily' }).cashflowSeries, overview.cashflowSeries, 'nem no fallback legado');
  console.log('PASS_DASHBOARD_CASHFLOW_LEDGER: parcial, datas de Brasilia, estornos, saldo previsto, legado, cancelado e mensal');
} finally {
  globalThis.Date = RealDate;
}