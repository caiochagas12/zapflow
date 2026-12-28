import assert from 'node:assert/strict';

if (process.env.NODE_ENV !== 'test' || process.env.ZAPFLOW_TEST_MEMORY !== '1') {
  throw new Error('Execute em NODE_ENV=test ZAPFLOW_TEST_MEMORY=1.');
}
process.env.ZAPFLOW_SEED_EXAMPLES = '0';
const RealDate = Date;
let fixed = RealDate.parse('2026-12-05T00:14:00.000Z');
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [fixed])); }
  static now() { return fixed; }
};

try {
  const { db, localDay, operationTimezone } = await import('../server/db.mjs');
  assert.equal(operationTimezone(), 'America/Sao_Paulo');
  assert.equal(localDay('2026-12-05T00:14:00.000Z'), '2026-12-04');
  assert.equal(localDay('2026-12-05T02:59:59.999Z'), '2026-12-04');
  assert.equal(localDay('2026-12-05T03:00:00.000Z'), '2026-12-05');
  assert.equal(localDay('2026-12-04'), '2026-12-04');
  assert.equal(localDay('2026-01-01'), '2026-01-01');

  const { createFinancialEntry, registerEntryPayment, computeFinancialOverview } = await import('../server/finance-v3.mjs');
  const { createCatalogProduct, createOrUpdateSupplier, createPurchaseOrder, receivePurchaseOrder } = await import('../server/catalog-v3.mjs');
  const supplier = createOrUpdateSupplier({ name: 'Fornecedor ficticio', phone: '5511999901103' });
  const product = createCatalogProduct({ name: 'Insumo ficticio', item_type: 'raw_material', price: 0, cost: 9, unit: 'un', stock: 0 });

  const income = createFinancialEntry({ entry_type: 'income', title: 'Receita ficticia', amount: 123 }).entries[0];
  assert.equal(income.competence_date, '2026-12-04');
  assert.equal(income.due_date, '2026-12-04');
  const paid = registerEntryPayment(income.id, { amount: 123 }).entry;
  assert.equal(paid.status, 'paid');
  assert.equal(paid.paid_at, '2026-12-05T00:14:00.000Z');
  const po = createPurchaseOrder({ supplier_id: supplier.id, items: [{ product_id: product.id, quantity: 2, unit_cost: 9 }] });
  const { financeEntryId } = receivePurchaseOrder(po.id);
  const expense = db.prepare('SELECT * FROM fin_entries WHERE id=?').get(financeEntryId);
  assert.equal(expense.competence_date, '2026-12-04');
  assert.equal(expense.due_date, '2026-12-04');
  assert.equal(expense.amount_cents, 1800);
  const beforeMidnight = computeFinancialOverview({ days: 1, period: 'daily' }).cashflowSeries.find(x => x.date === '2026-12-04');
  assert.equal(beforeMidnight.realizedInBrl, 123);
  assert.equal(beforeMidnight.forecastOutBrl, 18);

  fixed = RealDate.parse('2026-12-05T03:00:00.000Z');
  const next = createFinancialEntry({ entry_type: 'income', title: 'Receita dia seguinte ficticia', amount: 45 }).entries[0];
  assert.equal(next.competence_date, '2026-12-05');
  assert.equal(next.due_date, '2026-12-05');
  registerEntryPayment(next.id, { amount: 45 });
  const days = computeFinancialOverview({ days: 2, period: 'daily' }).cashflowSeries;
  assert.equal(days.find(x => x.date === '2026-12-04').realizedInBrl, 123);
  assert.equal(days.find(x => x.date === '2026-12-05').realizedInBrl, 45);
  // Complemento para caminhos financeiros ainda nao exercitados neste EVAL.
  const fs = await import('node:fs');
  for (const f of ['server/finance-v3.mjs', 'server/catalog-v3.mjs']) {
    const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /(created_at|paid_at|\bnow)\b[^;\n]*\)?\.slice\(0, 10\)/, f + ' nao corta data em UTC');
  }
  console.log('OK: receita, reposicao e fluxo de caixa separam os dias de Brasilia.');
} finally { globalThis.Date = RealDate; }
