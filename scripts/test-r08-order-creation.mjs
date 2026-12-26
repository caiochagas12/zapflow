import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const create = (body) => api('/api/orders', { method: 'POST', body });
const financial = async (id) => (await api(`/api/orders/${id}/financial`)).json;
const base = (name, amount = 300) => ({ customer_name: name, items: [{ item_name: 'Serviço', quantity: 1, unit_price_cents: amount * 100 }] });
try {
  const first = await create(base('R08-01'));
  assert.equal(first.status, 200);
  assert.equal(first.json.order.payment_policy_enforced, 1);
  assert.equal((await financial(first.json.order.id)).terms.depositRequiredCents, 15000);
  assert.equal((await financial(first.json.order.id)).receivedCents, 0);
  assert.equal((await financial(first.json.order.id)).outstandingCents, 30000);
  assert.equal((await api(`/api/orders/${first.json.order.id}`, { method: 'PATCH', body: { op_stage: 'preparo' } })).status, 200);
  assert.equal((await api(`/api/orders/${first.json.order.id}`, { method: 'PATCH', body: { op_stage: 'fila_producao' } })).status, 200);
  assert.equal((await api(`/api/orders/${first.json.order.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } })).status, 409);
  console.log('R08-01 PASS');

  const multi = await create({ customer_name: 'R08-02', discount_cents: 2000, freight_cents: 1000, items: [
    { item_name: 'Caneca', quantity: 5, unit_price_cents: 3000 },
    { item_name: 'Camiseta', quantity: 3, unit_price_cents: 5000 },
  ] });
  assert.equal(multi.status, 200);
  assert.equal(multi.json.order.subtotal_cents, 30000);
  assert.equal(multi.json.order.items.reduce((sum, line) => sum + line.line_total_cents, 0), 30000);
  assert.equal(multi.json.order.total_amount, 290);
  assert.equal((await financial(multi.json.order.id)).terms.depositRequiredCents, 14500);
  assert.equal((await api('/api/finance/v3/entries')).json.entries.find((entry) => entry.order_id === multi.json.order.id).amount_cents, 29000);
  const quotation = await api(`/api/orders/${multi.json.order.id}/documents/quotation`);
  assert.equal(quotation.status, 200);
  assert.match(quotation.text, /Desconto: R\$ 20\.00/);
  assert.match(quotation.text, /Frete: R\$ 10\.00/);
  assert.match(quotation.text, /Total ao cliente: R\$ 290,00/);
  console.log('R08-02 PASS');

  const paid = await create({ ...base('R08-03', 290), initial_received_cents: 14500, payment_method: 'pix' });
  assert.equal(paid.status, 200);
  const paidSummary = await financial(paid.json.order.id);
  assert.equal(paidSummary.outstandingCents, 14500);
  assert.equal(paidSummary.paymentHistory.length, 1);
  assert.equal(paidSummary.paymentHistory[0].method, 'pix');
  assert.equal((await api(`/api/orders/${paid.json.order.id}`, { method: 'PATCH', body: { op_stage: 'preparo' } })).status, 200);
  console.log('R08-03 PASS');

  const full = await create({ ...base('R08-04'), payment_terms: 'upfront_100' });
  assert.equal((await financial(full.json.order.id)).terms.depositRequiredCents, 30000);
  console.log('R08-04 PASS');

  const delivery = await create({ ...base('R08-05'), payment_terms: 'delivery_100' });
  assert.equal((await financial(delivery.json.order.id)).terms.depositRequiredCents, 0);
  assert.equal((await financial(delivery.json.order.id)).outstandingCents, 30000);
  console.log('R08-05 PASS');

  const custom = await create({ ...base('R08-06'), payment_terms: 'custom', custom_deposit_cents: 8000, initial_received_cents: 5000, payment_method: 'pix' });
  const customSummary = await financial(custom.json.order.id);
  assert.equal(customSummary.depositOutstandingCents, 3000);
  assert.equal(customSummary.outstandingCents, 25000);
  console.log('R08-06 PASS');

  const exception = await api(`/api/orders/${first.json.order.id}/production-exception`, { method: 'POST', body: { reason: 'Autorização registrada R08' } });
  assert.equal(exception.status, 201);
  assert.equal(exception.json.productionException.reason, 'Autorização registrada R08');
  assert.ok(exception.json.productionException.actor && exception.json.productionException.created_at);
  assert.equal((await financial(first.json.order.id)).receivedCents, 0);
  assert.equal((await api(`/api/orders/${first.json.order.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } })).status, 200);
  console.log('R08-07 PASS');

  const count = (await api('/api/bootstrap')).json.orders.length;
  for (const change of [{ discount_cents: 30001 }, { freight_cents: -1 }, { initial_received_cents: 30001 }, { initial_received_cents: 100, payment_method: {} }, { payment_terms: 'invalid' }, { payment_terms: 'custom', custom_deposit_cents: 30001 }, { deadline_at: '2026-02-30' }, { responsible_id: 'unknown' }, { items: [{ item_name: 'Invalido', quantity: -1, unit_price_cents: 100 }] }, { items: [{ item_name: 'Invalido', quantity: 1, unit_price_cents: -1 }] }, { items: [{ item_name: 'Invalido', quantity: 1, unit_price_cents: 1.5 }] }, { items: [{ product_id: 'unknown', quantity: 1 }] }]) {
    assert.equal((await create({ ...base('R08-08'), ...change })).status, 400, JSON.stringify(change));
  }
  assert.equal((await api('/api/bootstrap')).json.orders.length, count);
  assert.equal((await api(`/api/orders/${paid.json.order.id}`, { method: 'PATCH', body: { total_amount: 100 } })).status, 409);
  assert.equal((await financial(paid.json.order.id)).outstandingCents, 14500);
  console.log('R08-08 PASS');

  const legacy = (await api('/api/bootstrap')).json.orders.find((order) => !order.payment_policy_enforced);
  assert.ok(legacy);
  assert.equal((await financial(legacy.id)).terms.depositRequiredCents, 0);
  assert.equal((await api(`/api/orders/${legacy.id}`, { method: 'PATCH', body: { op_stage: 'preparo' } })).status, 200);
  console.log('R08-09 PASS');

  const request = { ...base('R08-10'), client_request_id: 'r08-retry-001', initial_received_cents: 15000, payment_method: 'pix' };
  const once = await create(request);
  const again = await create(request);
  assert.equal(again.json.deduplicated, true);
  assert.equal(again.json.order.id, once.json.order.id);
  assert.equal((await financial(once.json.order.id)).paymentHistory.length, 1);
  assert.equal((await create({ ...request, customer_name: 'Outro cliente' })).status, 409);
  console.log('R08-10 PASS');

  const metadata = await create({ ...base('R08-11'), deadline_at: '2027-01-10', event_date: '2027-01-12', production_priority: 'urgente', logistics_state: 'entrega', delivery_address: 'Rua Teste 12', expected_delivery_at: '2027-01-11', delivery_instructions: 'Portaria' });
  assert.equal(metadata.status, 200);
  const stored = (await api('/api/bootstrap')).json.orders.find((order) => order.id === metadata.json.order.id);
  assert.deepEqual([stored.deadline_at, stored.event_date, stored.production_priority, stored.logistics_state, stored.delivery_address, stored.expected_delivery_at], ['2027-01-10', '2027-01-12', 'urgente', 'entrega', 'Rua Teste 12', '2027-01-11']);
  assert.ok(stored.responsible_id);
  console.log('R08-11 PASS');

  const copied = await api(`/api/orders/${multi.json.order.id}/duplicate`, { method: 'POST', body: {} });
  assert.equal(copied.status, 201);
  assert.equal(copied.json.order.total_amount, 290);
  assert.equal((await financial(copied.json.order.id)).terms.depositRequiredCents, 14500);
  const edited = await api(`/api/orders/${multi.json.order.id}`, { method: 'PATCH', body: { items: [
    { item_name: 'Caneca', quantity: 5, unit_price_cents: 3100 },
    { item_name: 'Camiseta', quantity: 3, unit_price_cents: 5000 },
  ] } });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.total_amount, 295);
  assert.equal((await financial(multi.json.order.id)).terms.depositRequiredCents, 14750);
  assert.equal((await api('/api/finance/v3/entries')).json.entries.find((entry) => entry.order_id === multi.json.order.id).amount_cents, 29500);
  const noted = await api(`/api/orders/${multi.json.order.id}`, { method: 'PATCH', body: { notes: 'Sem alterar valores' } });
  assert.equal(noted.status, 200);
  assert.equal(noted.json.total_amount, 295);
  assert.equal(noted.json.items.length, 2);
  console.log('R08-12 PASS');

  const newCustomer = await create({ ...base('R08-13'), new_customer: { name: 'Cliente R08', phone: '5511999000808', origin: 'Balcão' } });
  assert.equal(newCustomer.status, 200);
  const reused = await create({ ...base('R08-13b'), new_customer: { name: 'Cliente R08', phone: '5511999000808' } });
  assert.equal(reused.json.order.contact_id, newCustomer.json.order.contact_id);
  assert.equal((await create({ ...base('R08-13c'), contact_id: 'unknown' })).status, 400);
  const otherUnit = await api('/api/rede/empresas', { method: 'POST', body: { nome: 'R08 isolamento', unidade: { nome: 'Outra unidade', uf: 'SP' } } });
  assert.equal(otherUnit.status, 200);
  const crossUnit = await api('/api/orders', { method: 'POST', headers: { 'x-zapflow-unidade': otherUnit.json.unidade.id }, body: { ...base('R08-13d'), contact_id: newCustomer.json.order.contact_id } });
  assert.equal(crossUnit.status, 400);
  console.log('R08-13 PASS');

  const failureServer = await startTestServer({ env: { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${new URL('./lib/fail-order-payment.mjs', import.meta.url).href}` } });
  try {
    const beforeFailure = (await failureServer.api('/api/bootstrap')).json.orders.length;
    const failedPayment = await failureServer.api('/api/orders', { method: 'POST', body: { ...base('R08-14'), initial_received_cents: 1000, payment_method: 'pix', client_request_id: 'r08-fail-payment' } });
    assert.equal(failedPayment.status, 400);
    assert.equal((await failureServer.api('/api/bootstrap')).json.orders.length, beforeFailure);
    assert.equal((await failureServer.api('/api/finance/v3/entries')).json.entries.some((entry) => entry.title?.includes('R08-14')), false);
  } finally { failureServer.stop(); }
  console.log('R08-14 PASS');
} finally { stop(); }
