import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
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

  console.log('✅ R01 order_lines: backfill, multi-item, centavos, compatibilidade e rollback de validação aprovados.');
} finally {
  stop();
}
