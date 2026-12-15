import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop, base } = await startTestServer();
try {
  const bootstrap = await api('/api/bootstrap');
  assert.ok(bootstrap.json.orders.some((item) => item.items?.length >= 1), 'migração inicial deve expor linhas para pedidos legados');

  const created = await api('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Pedido multi fictício',
      items: [
        { item_name: 'Arte A', quantity: 2, total_amount: 20.01 },
        { item_name: 'Arte B', quantity: 1, total_amount: 5.01 },
      ],
    },
  });
  assert.equal(created.status, 200);
  const order = created.json.order;
  assert.equal(order.items.length, 2);
  assert.equal(order.items_count, 2);
  assert.equal(order.total_amount, 25.02, 'agregado deve somar em centavos');
  const key = (await api('/api/system/keys', { method: 'POST', body: { name: 'R01 teste' } })).json.key;
  const legacyRead = await fetch(`${base}/api/v1/orders`, { headers: { Authorization: `Bearer ${key}` } });
  const legacyPayload = await legacyRead.json();
  assert.equal(legacyRead.status, 200);
  assert.equal(legacyPayload.orders.find((item) => item.id === order.id).items.length, 2, 'API legada não pode reduzir pedido multi-item a um item');


  const edited = await api(`/api/orders/${order.id}`, {
    method: 'PATCH',
    body: { items: [{ item_name: 'Arte C', quantity: 3, total_amount: 7.77 }] },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.json.items.length, 1);
  assert.equal(edited.json.total_amount, 7.77);

  const invalid = await api(`/api/orders/${order.id}`, {
    method: 'PATCH',
    body: { items: [{ item_name: 'Inválido', quantity: 0, total_amount: 1 }] },
  });
  assert.equal(invalid.status, 400);
  assert.equal((await api('/api/bootstrap')).json.orders.find((item) => item.id === order.id).items.length, 1, 'falha não deve truncar linhas');

  const legacyPatch = await api(`/api/orders/${order.id}`, { method: 'PATCH', body: { notes: 'compatível' } });
  assert.equal(legacyPatch.status, 200);
  assert.equal(legacyPatch.json.items.length, 1, 'PATCH legado deve preservar as linhas');

  const productA = (await api('/api/catalog/v3/products', { method: 'POST', body: { name: 'R01 A', item_type: 'physical', category: 'R01', price: 12, cost: 3, stock: 10, unit: 'un' } })).json.product;
  const productB = (await api('/api/catalog/v3/products', { method: 'POST', body: { name: 'R01 B', item_type: 'physical', category: 'R01', price: 8, cost: 2, stock: 10, unit: 'un' } })).json.product;
  const stock = async (id) => Number((await api('/api/catalog/v3/products')).json.products.find((p) => p.id === id).stock);
  const multiStock = (await api('/api/orders', { method: 'POST', body: { customer_name: 'Estoque multi', payment_terms: 'delivery_100', items: [
    { product_id: productA.id, quantity: 2 },
    { product_id: productB.id, quantity: 1 },
  ] } })).json.order;
  const costBefore = multiStock.items.find((item) => item.product_id === productA.id).unit_cost_cents;
  assert.equal(costBefore, 300, 'custo histórico nasce em centavos');
  assert.equal(await stock(productA.id), 10, 'pedido recebido reserva sem consumir estoque físico');
  assert.equal((await api(`/api/orders/${multiStock.id}`, { method: 'PATCH', body: { op_stage: 'preparo' } })).status, 200);
  assert.equal(await stock(productA.id), 8, 'confirmação baixa cada linha');
  const entries = (await api('/api/finance/v3/entries')).json.entries.filter((entry) => entry.order_id === multiStock.id);
  assert.equal(entries.length, 1, 'um pedido multi-item gera um único título financeiro');
  assert.equal((await api(`/api/orders/${multiStock.id}`, { method: 'PATCH', body: { op_stage: 'cancelado' } })).status, 200);
  assert.equal(await stock(productA.id), 10, 'cancelamento devolve cada linha');
  assert.equal((await api(`/api/orders/${multiStock.id}`, { method: 'PATCH', body: { op_stage: 'preparo' } })).status, 200);
  assert.equal(await stock(productA.id), 8, 'reabertura reaplica cada linha');
  assert.equal((await api(`/api/orders/${multiStock.id}`, { method: 'PATCH', body: { op_stage: 'cancelado' } })).status, 200);
  assert.equal(await stock(productA.id), 10, 'segundo cancelamento não duplica movimentos');

  const snapshotOrder = (await api('/api/orders', { method: 'POST', body: { customer_name: 'Snapshot', items: [{ product_id: productB.id, quantity: 1 }] } })).json.order;
  await api(`/api/catalog/v3/products/${productB.id}`, { method: 'PATCH', body: { cost: 99, price: 99 } });
  const snapshotAfterCatalogChange = (await api('/api/bootstrap')).json.orders.find((item) => item.id === snapshotOrder.id);
  assert.equal(snapshotAfterCatalogChange.items[0].unit_cost_cents, 200, 'custo histórico não acompanha alteração posterior do catálogo');

  const concurrent = (await api('/api/orders', { method: 'POST', body: { customer_name: 'Concorrência', items: [{ item_name: 'Inicial', total_amount: 1 }] } })).json.order;
  const concurrentResults = await Promise.all([
    api(`/api/orders/${concurrent.id}`, { method: 'PATCH', body: { items: [{ item_name: 'Concorrente A', total_amount: 2 }] } }),
    api(`/api/orders/${concurrent.id}`, { method: 'PATCH', body: { items: [{ item_name: 'Concorrente B', total_amount: 3 }] } }),
  ]);
  assert.ok(concurrentResults.every((result) => result.status === 200), 'modificações concorrentes devem ser serializadas pelo SQLite');
  assert.equal((await api('/api/bootstrap')).json.orders.find((item) => item.id === concurrent.id).items.length, 1, 'concorrência não cria linhas duplicadas');

  console.log('✅ R01 order_lines: backfill, multi-item, centavos, compatibilidade e rollback de validação aprovados.');
} finally {
  stop();
}
