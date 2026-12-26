import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
try {
  const req = async (path, body) => {
    const response = await api(path, body ? { method: 'POST', body } : {});
    if (response.status >= 400) throw new Error(response.text);
    return response.json;
  };

  const createPaidOrder = async () => {
    const { order } = await req('/api/orders', {
      customer_name: 'Teste',
      items: [{ item_name: 'Teste', quantity: 1, unit_price_cents: 1000 }],
    });
    const path = `/api/orders/${order.id}`;
    await req(`${path}/payment`, { amount: 10, amountCents: 1000, method: 'pix' });
    const production = await req(`/api/production/orders/${order.id}`);
    return { id: order.id, path, originalLineId: production.lines[0].id, expectedVersion: production.aggregate_version };
  };

  const createProduct = async (name, stock) => req('/api/products', {
    name, category: 'Teste', price: 10, stock, track_stock: true, item_type: 'physical', unit: 'un',
  });

  const stockedOrder = async () => {
    const first = await createProduct('Original A', 5);
    const second = await createProduct('Original B', 5);
    const replacement = await createProduct('Substituta', 1);
    const { order } = await req('/api/orders', {
      customer_name: 'Teste estoque',
      items: [
        { product_id: first.id, item_name: first.name, quantity: 1, unit_price_cents: 1000 },
        { product_id: second.id, item_name: second.name, quantity: 2, unit_price_cents: 1000 },
      ],
    });
    await req(`/api/orders/${order.id}/payment`, { amount: 30, amountCents: 3000, method: 'pix' });
    const production = await req(`/api/production/orders/${order.id}`);
    const originalLine = production.lines.find((line) => line.product_id === first.id);
    return { path: `/api/orders/${order.id}`, order, first, second, replacement, originalLine, expectedVersion: production.aggregate_version };
  };

  const exchange = async (order, unitPriceCents) => req(`${order.path}/exchanges`, {
    expectedVersion: order.expectedVersion,
    originalLineId: order.originalLineId,
    itemName: 'Novo', quantity: 1, unitPriceCents,
  });

  const increased = await createPaidOrder();
  const increaseResult = await exchange(increased, 1500);
  assert.equal(increaseResult.amountDueCents, 500);
  assert.equal(increaseResult.creditCents, 0);
  assert.equal(increaseResult.order.payment_status, 'partial');
  assert.equal(increaseResult.order.paid_at, '');
  const settled = await req(`${increased.path}/payment`, { amount: 5, amountCents: 500, method: 'pix' });
  assert.equal(settled.entry.status, 'paid');
  assert.equal(settled.entry.paid_cents, 1500);
  assert.ok(settled.entry.paid_at);

  const decreased = await createPaidOrder();
  const decreaseResult = await exchange(decreased, 700);
  assert.equal(decreaseResult.amountDueCents, 0);
  assert.equal(decreaseResult.creditCents, 300);

  const unchanged = await createPaidOrder();
  const unchangedResult = await exchange(unchanged, 1000);
  assert.equal(unchangedResult.amountDueCents, 0);
  assert.equal(unchangedResult.creditCents, 0);
  assert.equal(unchangedResult.order.payment_status, 'paid');
  assert.ok(unchangedResult.order.paid_at);

  const removableProduct = await createProduct('Removível', 2);
  const keptProduct = await createProduct('Mantido', 2);
  const removeOrder = await req('/api/orders', { customer_name: 'Remoção', items: [
    { product_id: removableProduct.id, item_name: removableProduct.name, quantity: 1, unit_price_cents: 1000 },
    { product_id: keptProduct.id, item_name: keptProduct.name, quantity: 1, unit_price_cents: 1000 },
  ] });
  await req(`/api/orders/${removeOrder.order.id}/payment`, { amount: 20, amountCents: 2000, method: 'pix' });
  const removeProduction = await req(`/api/production/orders/${removeOrder.order.id}`);
  const removedLine = removeProduction.lines.find((line) => line.product_id === removableProduct.id);
  const removed = await req(`/api/orders/${removeOrder.order.id}/exchanges`, { action: 'remove', originalLineId: removedLine.id, expectedVersion: removeProduction.aggregate_version });
  assert.equal(removed.amountDueCents, 0);
  assert.equal(removed.creditCents, 1000);
  assert.equal(Math.round(removed.order.total_amount * 100), 1000);
  assert.equal(removed.order.payment_status, 'paid');
  const removalHistory = (await req(`/api/orders/${removeOrder.order.id}/exchanges`)).exchanges;
  assert.equal(removalHistory.length, 1);
  assert.equal(JSON.parse(removalHistory[0].original_snapshot_json).id, removedLine.id);
  assert.equal(JSON.parse(removalHistory[0].replacement_snapshot_json), null);
  assert.notEqual(removalHistory[0].replacement_line_id, removedLine.id);
  const afterRemoval = await req(`/api/production/orders/${removeOrder.order.id}`);
  // Removed lines remain in exchange history, but productionSummary exposes only active lines.
  assert.equal(afterRemoval.lines.some((line) => line.id === removedLine.id), false);
  assert.equal(afterRemoval.lines.filter((line) => line.cancelled_qty < line.ordered_qty).length, 1);
  assert.equal((await req('/api/catalog/v3/products')).products.find((p) => p.id === removableProduct.id).available_stock, 2);

  const addedProduct = await createProduct('Adicionado', 1);
  const addBase = await createPaidOrder();
  const add = await req(`${addBase.path}/exchanges`, { action: 'add', expectedVersion: addBase.expectedVersion, productId: addedProduct.id, itemName: addedProduct.name, quantity: 1, unitPriceCents: 500 });
  assert.equal(Math.round(add.order.total_amount * 100), 1500);
  assert.equal(add.amountDueCents, 500);
  assert.equal(add.creditCents, 0);
  assert.equal(add.order.payment_status, 'partial');
  const addHistory = (await req(`${addBase.path}/exchanges`)).exchanges;
  assert.equal(addHistory.length, 1);
  assert.equal(JSON.parse(addHistory[0].original_snapshot_json), null);
  assert.equal(JSON.parse(addHistory[0].replacement_snapshot_json).item_name, addedProduct.name);
  assert.notEqual(addHistory[0].original_line_id, addHistory[0].replacement_line_id);
  const afterAdd = await req(`/api/production/orders/${addBase.id}`);
  assert.equal(afterAdd.lines.filter((line) => line.cancelled_qty < line.ordered_qty).length, 2);
  assert.equal((await req('/api/catalog/v3/products')).products.find((p) => p.id === addedProduct.id).available_stock, 0);

  const stocked = await stockedOrder();
  const tryExchange = (quantity) => req(`${stocked.path}/exchanges`, {
    expectedVersion: stocked.expectedVersion, originalLineId: stocked.originalLine.id,
    productId: stocked.replacement.id, itemName: stocked.replacement.name, quantity, unitPriceCents: 1000,
  });
  const insufficient = await api(`${stocked.path}/exchanges`, { method: 'POST', body: {
    expectedVersion: stocked.expectedVersion, originalLineId: stocked.originalLine.id,
    productId: stocked.replacement.id, itemName: stocked.replacement.name, quantity: 2, unitPriceCents: 1000,
  }});
  assert.equal(insufficient.status, 409);
  const rolledBack = await req(`/api/production/orders/${stocked.order.id}`);
  assert.equal(rolledBack.lines.find((line) => line.id === stocked.originalLine.id).cancelled_qty, 0);
  assert.equal(rolledBack.lines.length, 2);
  assert.equal((await req('/api/catalog/v3/products')).products.find((p) => p.id === stocked.first.id).stock, 5);
  assert.equal((await req(`${stocked.path}/exchanges`)).exchanges.length, 0);
  const successful = await tryExchange(1);
  assert.equal(successful.exchange.replacement_snapshot_json && JSON.parse(successful.exchange.replacement_snapshot_json).ordered_qty, 1);
  assert.equal((await req('/api/catalog/v3/products')).products.find((p) => p.id === stocked.first.id).stock, 5);
  const afterExchange = (await req('/api/catalog/v3/products')).products;
  assert.equal(afterExchange.find((p) => p.id === stocked.first.id).available_stock, 5);
  assert.equal(afterExchange.find((p) => p.id === stocked.replacement.id).available_stock, 0);
  assert.equal((await req(`${stocked.path}/exchanges`)).exchanges.length, 1);
  assert.equal(successful.order.payment_status, 'paid');

  console.log('Order exchange API scenarios passed.');
} finally {
  await stop();
}
