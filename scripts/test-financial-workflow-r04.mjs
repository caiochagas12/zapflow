import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';
import { authorizeProductionException } from '../server/order-financial-workflow.mjs';

const { api, stop } = await startTestServer();
try {
  const make = async (payment_terms, custom_deposit_cents) => (await api('/api/orders', { method: 'POST', body: { customer_name: 'Cliente R04', payment_terms, custom_deposit_cents, items: [{ item_name: 'Serviço R04', quantity: 1, total_amount: 100 }] } })).json.order;
  const half = await make('upfront_50');
  const full = await make('upfront_100');
  const delivery = await make('delivery_100');
  const custom = await make('custom', 3333);
  const legacy = (await api('/api/orders', { method: 'POST', body: { customer_name: 'Legado R04.1', items: [{ item_name: 'Legado', quantity: 1, total_amount: 10 }] } })).json.order;
  assert.equal(legacy.deposit_required_cents, 500);
  assert.equal(legacy.payment_policy_enforced, 1);
  const countBeforeInvalid = (await api('/api/bootstrap')).json.orders.length;
  for (const body of [
    { payment_terms: 'unknown' },
    { payment_terms: 'custom', custom_deposit_cents: 1001 },
    { payment_terms: 'custom', custom_deposit_cents: -1 },
    { payment_terms: 'custom', custom_deposit_cents: 'abc' },
  ]) {
    const invalid = await api('/api/orders', { method: 'POST', body: { customer_name: 'Inválido R04', items: [{ item_name: 'Item', quantity: 1, total_amount: 10 }], ...body } });
    assert.equal(invalid.status, 400, JSON.stringify(body));
  }
  assert.equal((await api('/api/bootstrap')).json.orders.length, countBeforeInvalid, 'rejeição não grava pedidos parciais');
  const duplicate = await api(`/api/orders/${custom.id}/duplicate`, { method: 'POST', body: {} });
  assert.equal(duplicate.status, 201);
  const duplicatedFinancial = (await api(`/api/orders/${duplicate.json.order.id}/financial`)).json;
  assert.equal(duplicatedFinancial.terms.depositRequiredCents, 3333);
  assert.equal(duplicatedFinancial.outstandingCents, 10000);
  assert.equal((await api('/api/finance/v3/entries')).json.entries.filter((entry) => entry.order_id === duplicate.json.order.id).length, 1);
  const request = { customer_name: 'Venda idempotente', client_request_id: 'r08-payment-001', initial_received_cents: 5000, payment_method: 'pix', items: [{ item_name: 'Arte', quantity: 1, total_amount: 100 }] };
  const firstRequest = await api('/api/orders', { method: 'POST', body: request });
  const retry = await api('/api/orders', { method: 'POST', body: request });
  assert.equal(firstRequest.status, 200);
  assert.equal(retry.json.deduplicated, true);
  assert.equal(retry.json.order.id, firstRequest.json.order.id);
  const initialSummary = (await api(`/api/orders/${firstRequest.json.order.id}/financial`)).json;
  assert.equal(initialSummary.receivedCents, 5000);
  assert.equal(initialSummary.paymentHistory.length, 1);
  assert.equal(initialSummary.outstandingCents, 5000);
  const invalidReceipt = await api('/api/orders', { method: 'POST', body: { ...request, client_request_id: 'r08-payment-002', initial_received_cents: 10001 } });
  assert.equal(invalidReceipt.status, 400);
  const negotiated = await api('/api/orders', { method: 'POST', body: { customer_name: 'Itens negociados', discount_cents: 2000, freight_cents: 1000, items: [
    { item_name: 'Caneca', quantity: 5, unit_price_cents: 3000 },
    { item_name: 'Camiseta', quantity: 3, unit_price_cents: 5000 },
  ] } });
  assert.equal(negotiated.status, 200);
  assert.equal(negotiated.json.order.subtotal_cents, 30000);
  assert.equal(negotiated.json.order.total_amount, 290);
  assert.equal((await api(`/api/orders/${negotiated.json.order.id}/financial`)).json.terms.depositRequiredCents, 14500);
  const copiedNegotiated = await api(`/api/orders/${negotiated.json.order.id}/duplicate`, { method: 'POST', body: {} });
  assert.equal(copiedNegotiated.json.order.total_amount, 290);
  assert.equal((await api(`/api/orders/${legacy.id}`, { method: 'PATCH', body: { op_stage: 'preparo' } })).status, 200);
  const orders = (await api('/api/bootstrap')).json.orders;
  assert.equal(orders.find((o) => o.id === half.id).financial.terms.depositRequiredCents, 5000);
  assert.equal(orders.find((o) => o.id === full.id).financial.terms.depositRequiredCents, 10000);
  assert.equal(orders.find((o) => o.id === delivery.id).financial.terms.depositRequiredCents, 0);
  assert.equal(orders.find((o) => o.id === custom.id).financial.terms.depositRequiredCents, 3333);

  const queued = await api(`/api/orders/${half.id}`, { method: 'PATCH', body: { op_stage: 'fila_producao' } });
  assert.equal(queued.status, 200, 'política R04 também vale para a etapa legada de produção');
  const blocked = await api(`/api/orders/${half.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } });
  assert.equal(blocked.status, 409, 'sinal pendente bloqueia produção');
  assert.equal((await api(`/api/orders/${delivery.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } })).status, 200, 'pagamento na entrega não bloqueia produção');
  assert.throws(() => authorizeProductionException(half.id, { actor: 'user', reason: 'não autorizado' }), /Apenas gestor/);
  const exception = await api(`/api/orders/${half.id}/production-exception`, { method: 'POST', body: { reason: 'Cliente estratégico' } });
  assert.equal(exception.status, 201);
  assert.equal((await api(`/api/orders/${half.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } })).status, 200);

  const entry = (await api('/api/finance/v3/entries')).json.entries.find((e) => e.order_id === full.id);
  const payments = await Promise.all([
    api(`/api/orders/${full.id}/payment`, { method: 'POST', body: { amount_cents: 5000, method: 'pix' } }),
    api(`/api/orders/${full.id}/payment`, { method: 'POST', body: { amount_cents: 5000, method: 'card' } }),
  ]);
  assert.equal(payments.filter((p) => p.status === 200).length, 2, 'pagamentos parciais concorrentes devem ser aceitos sem duplicar');
  const afterPay = (await api(`/api/orders/${full.id}/financial`)).json;
  assert.equal(afterPay.receivedCents, 10000);
  assert.equal(afterPay.outstandingCents, 0);
  assert.equal((await api(`/api/orders/${full.id}/payment`, { method: 'POST', body: { amount_cents: 1 } })).status, 400);

  const cancel = await api(`/api/orders/${full.id}`, { method: 'PATCH', body: { op_stage: 'cancelado' } });
  assert.equal(cancel.status, 200);
  assert.equal((await api(`/api/orders/${full.id}/financial`)).json.receivedCents, 10000, 'cancelamento não reembolsa automaticamente');
  assert.equal((await api(`/api/orders/${full.id}/refund`, { method: 'POST', body: { amount_cents: 10000 } })).status, 200);
  assert.equal((await api(`/api/orders/${full.id}/financial`)).json.receivedCents, 0);

  const unknown = await api(`/api/orders/${delivery.id}/direct-costs`, { method: 'POST', body: { title: 'Custo ainda desconhecido', status: 'unknown' } });
  assert.equal(unknown.status, 201);
  assert.equal((await api(`/api/orders/${delivery.id}/financial`)).json.grossMarginPct, null);
  const looseSale = await api('/api/orders', { method: 'POST', body: { customer_name: 'Avulso custo', items: [{ item_name: 'Arte avulsa', quantity: 1, unit_price_cents: 10000 }] } });
  const looseLine = (await api(`/api/orders/${looseSale.json.order.id}/financial`)).json.lines?.[0];
  assert.ok(looseLine);
    const zeroCost = await api(`/api/orders/${looseSale.json.order.id}/lines/${looseLine.id}/unit-cost`, { method: 'PATCH', body: { unitCostCents: 0 } });
    assert.equal(zeroCost.status, 200);
    const direct = await api(`/api/orders/${looseSale.json.order.id}/direct-costs`, { method: 'POST', body: { title: 'Custo direto', amount_cents: 4000 } });
    assert.equal(direct.status, 201);
    assert.equal(direct.json.directCostCents, 4000);
    assert.equal(direct.json.grossMarginPct, 60);
  const unknownSale = await api('/api/orders', { method: 'POST', body: { customer_name: 'Avulso sem custo', items: [{ item_name: 'Arte sem custo', quantity: 1, unit_price_cents: 10000 }] } });
  assert.equal((await api(`/api/orders/${unknownSale.json.order.id}/financial`)).json.directCostCents, null);
  const cost = await api(`/api/orders/${delivery.id}/direct-costs`, { method: 'POST', body: { title: 'Frete', amount_cents: 1000, originRefId: 'frete-r04' } });
  assert.equal(cost.status, 201);
  assert.equal((await api(`/api/orders/${delivery.id}/direct-costs`, { method: 'POST', body: { title: 'Frete', amount_cents: 1000, originRefId: 'frete-r04' } })).status, 201);
  console.log('✅ R04 financeiro: termos, sinal, exceção autorizada, pagamentos parciais, estorno, cancelamento e custos auditáveis aprovados.');
} finally { stop(); }
