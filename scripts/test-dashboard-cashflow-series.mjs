import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, novoCliente } = await startTestServer({ env: { ZAPFLOW_SEED_EXAMPLES: '0' } });
const ok = async (path, options, client = api) => {
  const res = await client(path, options);
  assert.ok(res.status < 300, path + ': ' + res.status);
  return res.json;
};

try {
  const contact = await ok('/api/contacts', { method: 'POST', body: { name: 'Cliente fixture painel', phone: '5511999008721' } });
  await ok('/api/orders', { method: 'POST', body: {
    contact_id: contact.id, customer_name: contact.name, payment_terms: 'upfront_50',
    initial_received_cents: 12000, payment_method: 'pix',
    items: [{ item_name: 'Caneca fixture', quantity: 5, unit_price: 48 }],
  } });
  await ok('/api/finance/v3/entries', { method: 'POST', body: {
    entry_type: 'expense', title: 'Despesa fixture', amount: 39.55, status: 'paid',
  } });

  for (const days of [7, 30, 90]) {
    const overview = await ok('/api/finance/v3/overview?days=' + days + '&period=daily');
    const bootstrap = (await ok('/api/bootstrap?days=' + days)).unifiedMetrics;
    const unified = await ok('/api/metrics/unified?days=' + days);
    assert.equal(overview.summary.receivedBrl, 120, 'fixture: financeiro recebeu R$120');
    assert.equal(overview.summary.billedBrl, 240);
    assert.equal(overview.summary.paidExpensesBrl, 39.55);
    assert.equal(bootstrap.finance.receivedBrl, 120, 'resumo Dashboard recebeu R$120');
    const series = bootstrap.finance.activitySeries7d;
    assert.equal(series.length, 7);
    assert.equal(new Set(series.map(point => point.date)).size, 7);
    const sums = Object.fromEntries(['receivedBrl', 'billedBrl', 'expensesBrl'].map(key =>
      [key, Number(series.reduce((sum, point) => sum + point[key], 0).toFixed(2))]));
    console.log('Dashboard vs Financeiro', days, JSON.stringify(sums));
    assert.deepEqual(sums, { receivedBrl: 120, billedBrl: 120, expensesBrl: 39.55 }, 'serie do Dashboard deve mostrar os valores reais');
    for (const point of series) {
      const f = overview.cashflowSeries.find(row => row.date === point.date);
      assert.equal(point.receivedBrl, f?.realizedInBrl ?? 0);
      assert.equal(point.billedBrl, Number(((f?.realizedInBrl ?? 0) + (f?.forecastInBrl ?? 0)).toFixed(2)));
      assert.equal(point.expensesBrl, f?.realizedOutBrl ?? 0);
    }
    assert.deepEqual(unified.finance.activitySeries7d, series, 'endpoint e bootstrap devem concordar');
  }

  const unit = (await ok('/api/rede')).unidadeAtual.id;
  const role = (await ok('/api/rede/cargos')).cargos.find(c => c.nome === 'Recepcionista');
  await ok('/api/rede/pessoas', { method: 'POST', body: {
    nome: 'Recepcao fixture', email: 'recepcao@dashboard.fixture', senha: 'SenhaForte123',
    acessos: [{ tipo: 'unidade', alvoId: unit, cargoId: role.id }],
  } });
  const restricted = novoCliente();
  assert.equal((await restricted.entrar('recepcao@dashboard.fixture', 'SenhaForte123')).status, 200);
  assert.deepEqual((await ok('/api/bootstrap?days=30', {}, restricted)).unifiedMetrics.finance.activitySeries7d, []);
  assert.deepEqual((await ok('/api/metrics/unified?days=30', {}, restricted)).finance.activitySeries7d, []);
  console.log('PASS_DASHBOARD_CASHFLOW_SERIES: 7/30/90 dias, bootstrap/metrics e permissoes');
} finally {
  stop();
}
