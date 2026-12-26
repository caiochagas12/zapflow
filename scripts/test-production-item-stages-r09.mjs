import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const ok = (response, status = 200) => { assert.equal(response.status, status, response.text); return response.json; };
const getOrder = async (id) => (await api('/api/bootstrap')).json.orders.find((row) => row.id === id);
const itemPayload = (line) => ({ id: line.id, item_name: line.item_name, product_id: line.product_id, variant_id: line.variant_id, quantity: line.ordered_qty, unit: line.unit, unit_price_cents: line.unit_price_cents });
try {
  const created = await api('/api/orders', { method: 'POST', body: { customer_name: 'R09 item stages', items: [
    { item_name: 'Produto A', quantity: 1, unit_price_cents: 1000 },
    { item_name: 'Produto B', quantity: 1, unit_price_cents: 2000, artwork_approval_required: true },
  ] } });
  const orderId = ok(created).order.id;
  let order = await getOrder(orderId);
  let production = (await api(`/api/production/orders/${orderId}`)).json;
  assert.equal(production.mode, 'order', 'legacy order tracking remains the default');
  const oldFinancial = (await api(`/api/orders/${orderId}/financial`)).json;
  const oldLogistics = (await api(`/api/orders/${orderId}/logistics`)).json.logistics;
  production = ok(await api(`/api/production/orders/${orderId}/mode`, { method: 'PATCH', body: { mode: 'item', expectedVersion: order.aggregate_version } }));
  assert.equal(production.mode, 'item');
  assert.deepEqual(production.lines.map((line) => line.production_stage), ['recebido', 'recebido']);
  let a = production.lines.find((line) => line.item_name === 'Produto A');
  let b = production.lines.find((line) => line.item_name === 'Produto B');
  const guardOrder = ok(await api('/api/orders', { method: 'POST', body: { customer_name: 'R09 deposit guard', items: [{ item_name: 'Guardado', quantity: 1, unit_price_cents: 1000 }] } })).order;
  let guardProduction = ok(await api(`/api/production/orders/${guardOrder.id}/mode`, { method: 'PATCH', body: { mode: 'item', expectedVersion: guardOrder.aggregate_version } }));
  const guardLine = guardProduction.lines[0];
  guardProduction = ok(await api(`/api/production/orders/${guardOrder.id}/lines/${guardLine.id}/stage`, { method: 'PATCH', body: { toStage: 'preparo', expectedVersion: guardProduction.aggregate_version } }));
  guardProduction = ok(await api(`/api/production/orders/${guardOrder.id}/lines/${guardLine.id}/stage`, { method: 'PATCH', body: { toStage: 'fila_producao', expectedVersion: guardProduction.aggregate_version } }));
  const depositBlocked = await api(`/api/production/orders/${guardOrder.id}/lines/${guardLine.id}/stage`, { method: 'PATCH', body: { toStage: 'em_producao', expectedVersion: guardProduction.aggregate_version } });
  assert.equal(depositBlocked.status, 409, 'the agreed deposit is required before production proper');
  const exception = await api(`/api/orders/${orderId}/production-exception`, { method: 'POST', body: { reason: 'R09 test fixture' } });
  ok(exception, 201);

  production = ok(await api(`/api/production/orders/${orderId}/lines/${a.id}/stage`, { method: 'PATCH', body: { toStage: 'preparo', expectedVersion: production.aggregate_version } }));
  production = ok(await api(`/api/production/orders/${orderId}/lines/${b.id}/stage`, { method: 'PATCH', body: { toStage: 'preparo', expectedVersion: production.aggregate_version } }));
  const progressVersion = production.aggregate_version;
  ok(await api(`/api/production/orders/${orderId}/progress`, { method: 'POST', body: { lineId: a.id, completedQty: 0, expectedVersion: progressVersion } }));
  const staleAfterProgress = await api(`/api/production/orders/${orderId}/lines/${a.id}/stage`, { method: 'PATCH', body: { toStage: 'aprovacao', expectedVersion: progressVersion } });
  assert.equal(staleAfterProgress.status, 409, 'progress edits invalidate stale stage moves');
  production = (await api(`/api/production/orders/${orderId}`)).json;
  order = await getOrder(orderId);
  assert.equal(order.op_stage, 'preparo', 'the order summary follows when all item stages align');
  production = ok(await api(`/api/production/orders/${orderId}/mode`, { method: 'PATCH', body: { mode: 'order', expectedVersion: production.aggregate_version } }));
  assert.equal(production.mode, 'order', 'return to order mode is allowed when all item stages align');
  production = ok(await api(`/api/production/orders/${orderId}/mode`, { method: 'PATCH', body: { mode: 'item', expectedVersion: production.aggregate_version } }));
  a = production.lines.find((line) => line.id === a.id);
  b = production.lines.find((line) => line.id === b.id);

  const stale = await api(`/api/production/orders/${orderId}/lines/${a.id}/stage`, { method: 'PATCH', body: { toStage: 'aprovacao', expectedVersion: production.aggregate_version - 1 } });
  assert.equal(stale.status, 409, 'stale line movement is rejected');

  const blocked = await api(`/api/production/orders/${orderId}/blockers`, { method: 'POST', body: { reason: 'R09 pending blocker' } });
  ok(blocked, 201);
  const blockedMove = await api(`/api/production/orders/${orderId}/lines/${a.id}/stage`, { method: 'PATCH', body: { toStage: 'aprovacao', expectedVersion: production.aggregate_version } });
  assert.equal(blockedMove.status, 409, 'order blockers also hold item stage changes');
  ok(await api(`/api/production/blockers/${blocked.json.blocker.id}`, { method: 'PATCH', body: {} }));

  production = ok(await api(`/api/production/orders/${orderId}/lines/${b.id}/stage`, { method: 'PATCH', body: { toStage: 'aprovacao', expectedVersion: production.aggregate_version } }));
  const missingArtwork = await api(`/api/production/orders/${orderId}/lines/${b.id}/stage`, { method: 'PATCH', body: { toStage: 'fila_producao', expectedVersion: production.aggregate_version } });
  assert.equal(missingArtwork.status, 409, 'required artwork blocks production before upload');
  const queue = ok(await api('/api/operations/workspace'));
  assert.ok(queue.artworkToCreate.some((task) => task.lineId === b.id));
  const filtered = ok(await api('/api/operations/orders?artwork=create'));
  assert.ok(filtered.orders.some((entry) => entry.id === orderId));
  const pendingArtwork = await api(`/api/orders/${orderId}/lines/${b.id}/artwork-versions`, { method: 'POST', body: { observations: 'R13 pending art' } });
  ok(pendingArtwork, 201);
  const artBlocked = await api(`/api/production/orders/${orderId}/lines/${b.id}/stage`, { method: 'PATCH', body: { toStage: 'fila_producao', expectedVersion: production.aggregate_version } });
  assert.equal(artBlocked.status, 409, 'pending artwork blocks entry into production');
  production = ok(await api(`/api/production/orders/${orderId}/lines/${a.id}/stage`, { method: 'PATCH', body: { toStage: 'aprovacao', expectedVersion: production.aggregate_version } }));
  const review = await api(`/api/orders/${orderId}/artwork/${pendingArtwork.json.artwork.id}/review`, { method: 'POST', body: { action: 'approved' } });
  ok(review);
  production = ok(await api(`/api/production/orders/${orderId}/lines/${b.id}/stage`, { method: 'PATCH', body: { toStage: 'fila_producao', expectedVersion: production.aggregate_version } }));
  production = ok(await api(`/api/production/orders/${orderId}/lines/${b.id}/stage`, { method: 'PATCH', body: { toStage: 'aprovacao', expectedVersion: production.aggregate_version } }));

  const movedA = production.lines.find((line) => line.id === a.id);
  const jump = await api(`/api/production/orders/${orderId}/lines/${a.id}/stage`, { method: 'PATCH', body: { toStage: 'em_producao', expectedVersion: production.aggregate_version } });
  assert.equal(jump.status, 409, 'item skips require authorization');
  production = ok(await api(`/api/production/orders/${orderId}/lines/${a.id}/stage`, { method: 'PATCH', body: { toStage: 'em_producao', expectedVersion: production.aggregate_version, override: true } }));
  production = ok(await api(`/api/production/orders/${orderId}/lines/${a.id}/stage`, { method: 'PATCH', body: { toStage: 'fila_producao', expectedVersion: production.aggregate_version } }));
  assert.equal(production.lines.find((line) => line.id === a.id).production_stage, 'fila_producao', 'one-step rework is allowed');

  const beforeEditStages = new Map(production.lines.map((line) => [line.id, line.production_stage]));
  order = await getOrder(orderId);
  const financialBeforeOrderEdit = (await api(`/api/orders/${orderId}/financial`)).json;
  assert.deepEqual({ received: financialBeforeOrderEdit.receivedCents, outstanding: financialBeforeOrderEdit.outstandingCents, terms: financialBeforeOrderEdit.terms }, { received: oldFinancial.receivedCents, outstanding: oldFinancial.outstandingCents, terms: oldFinancial.terms });
  const patched = await api(`/api/orders/${orderId}`, { method: 'PATCH', body: { notes: 'edited after individual movement', items: [...order.items.map(itemPayload), { item_name: 'Produto C novo', quantity: 1, unit_price_cents: 500 }] } });
  ok(patched);
  order = await getOrder(orderId);
  production = (await api(`/api/production/orders/${orderId}`)).json;
  for (const [lineId, stage] of beforeEditStages) assert.equal(production.lines.find((line) => line.id === lineId).production_stage, stage, 'editing the order preserves item stages');
  const c = production.lines.find((line) => line.item_name === 'Produto C novo');
  assert.equal(c.production_stage, order.op_stage, 'new line starts at the order stage');
  const financialAfterOrderEdit = (await api(`/api/orders/${orderId}/financial`)).json;
  const logisticsAfterOrderEdit = (await api(`/api/orders/${orderId}/logistics`)).json.logistics;
  const advanceC = await api(`/api/production/orders/${orderId}/lines/${c.id}/stage`, { method: 'PATCH', body: { toStage: 'fila_producao', expectedVersion: production.aggregate_version } });
  production = ok(advanceC);
  assert.equal(production.lines.find((line) => line.id === c.id).production_stage, 'fila_producao', 'a new line can advance after being added');

  const divergentMode = await api(`/api/production/orders/${orderId}/mode`, { method: 'PATCH', body: { mode: 'order', expectedVersion: production.aggregate_version } });
  assert.equal(divergentMode.status, 409, 'divergent item stages cannot be discarded by switching modes');
  order = await getOrder(orderId);
  const divergentStages = new Map(production.lines.map((line) => [line.id, line.production_stage]));
  const parentMove = await api(`/api/orders/${orderId}`, { method: 'PATCH', body: { op_stage: 'preparo' } });
  assert.equal(parentMove.status, 409, 'a whole-order move cannot overwrite divergent item stages');
  const reorder = await api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: orderId, toStage: order.op_stage, expectedVersion: production.aggregate_version } });
  ok(reorder);
  production = (await api(`/api/production/orders/${orderId}`)).json;
  for (const [lineId, stage] of divergentStages) assert.equal(production.lines.find((line) => line.id === lineId).production_stage, stage, 'same-column reorder preserves item stages');
  order = await getOrder(orderId);
  const removeMovedLine = await api(`/api/orders/${orderId}`, { method: 'PATCH', body: { items: order.items.filter((line) => line.id !== a.id).map(itemPayload) } });
  assert.equal(removeMovedLine.status, 409, 'a line with stage history cannot be deleted');
  assert.ok((await getOrder(orderId)).items.some((line) => line.id === a.id));

  const incompleteOrderCompletion = await api(`/api/orders/${orderId}`, { method: 'PATCH', body: { op_stage: 'concluido' } });
  assert.equal(incompleteOrderCompletion.status, 409, 'the order cannot complete while any item quantity remains pending');
  const history = (await api(`/api/kanban/history?board=operational&entityId=${orderId}`)).json.history;
  assert.ok(history.some((entry) => entry.meta?.lineId === a.id), 'line movements have an auditable history entry');
  assert.ok(history.some((entry) => entry.meta?.lineId === b.id));
  assert.ok(history.some((entry) => entry.meta?.lineId === c.id));
  const financial = (await api(`/api/orders/${orderId}/financial`)).json;
  const logistics = (await api(`/api/orders/${orderId}/logistics`)).json.logistics;
  assert.deepEqual({ received: financial.receivedCents, outstanding: financial.outstandingCents, terms: financial.terms }, { received: financialAfterOrderEdit.receivedCents, outstanding: financialAfterOrderEdit.outstandingCents, terms: financialAfterOrderEdit.terms }, 'production stage updates leave finance unchanged');
  assert.deepEqual(logistics, oldLogistics, 'production stage updates leave logistics untouched');
  assert.deepEqual(logisticsAfterOrderEdit, oldLogistics, 'adding a line does not change logistics');

  const legacySeed = await api('/api/orders', { method: 'POST', body: { customer_name: 'R09 legacy order', items: [{ item_name: 'Legacy line', quantity: 1, unit_price_cents: 100 }] } });
  const legacy = ok(legacySeed).order;
  ok(await api(`/api/orders/${legacy.id}`, { method: 'PATCH', body: { op_stage: 'preparo' } }));
  ok(await api(`/api/orders/${legacy.id}`, { method: 'PATCH', body: { op_stage: 'fila_producao' } }));
  assert.equal((await api(`/api/orders/${legacy.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } })).status, 409, 'legacy flow requires the deposit before production proper');
  const legacyException = await api(`/api/orders/${legacy.id}/production-exception`, { method: 'POST', body: { reason: 'R09 legacy fixture' } });
  ok(legacyException, 201);
  ok(await api(`/api/orders/${legacy.id}`, { method: 'PATCH', body: { op_stage: 'em_producao' } }));
  const legacyDetail = (await api(`/api/production/orders/${legacy.id}`)).json;
  assert.equal(legacyDetail.mode, 'order', 'orders without item control keep legacy mode');
  assert.equal(legacyDetail.lines[0].production_stage, 'em_producao');

  const singleSeed = await api('/api/orders', { method: 'POST', body: { customer_name: 'R09 single item', items: [{ item_name: 'Single pending line', quantity: 1, unit_price_cents: 100 }] } });
  const single = ok(singleSeed).order;
  ok(await api(`/api/orders/${single.id}/production-exception`, { method: 'POST', body: { reason: 'R09 single fixture' } }), 201);
  let singleProduction = ok(await api(`/api/production/orders/${single.id}/mode`, { method: 'PATCH', body: { mode: 'item', expectedVersion: single.aggregate_version } }));
  const singleLine = singleProduction.lines[0];
  singleProduction = ok(await api(`/api/production/orders/${single.id}/lines/${singleLine.id}/stage`, { method: 'PATCH', body: { toStage: 'preparo', expectedVersion: singleProduction.aggregate_version } }));
  const singleIncomplete = await api(`/api/orders/${single.id}`, { method: 'PATCH', body: { op_stage: 'concluido', override: true, overrideReason: 'R09 must not bypass item completion' } });
  assert.equal(singleIncomplete.status, 409, 'item mode enforces completion even for a one-line order');
  ok(await api(`/api/orders/${single.id}`, { method: 'PATCH', body: { op_stage: 'cancelado' } }));
  const canceledItemMove = await api(`/api/production/orders/${single.id}/lines/${singleLine.id}/stage`, { method: 'PATCH', body: { toStage: 'aprovacao', expectedVersion: singleProduction.aggregate_version } });
  assert.equal(canceledItemMove.status, 409, 'canceled orders cannot accept item stage changes');

  const product = ok(await api('/api/catalog/v3/products', { method: 'POST', body: { name: 'R09 stock control', item_type: 'physical', category: 'R09', price: 5, cost: 2, stock: 8, unit: 'un' } }), 201).product;
  const stockedSeed = await api('/api/orders', { method: 'POST', body: { customer_name: 'R09 stock control', payment_terms: 'delivery_100', items: [{ product_id: product.id, quantity: 2 }] } });
  const stockedOrderId = ok(stockedSeed).order.id;
  let stocked = await getOrder(stockedOrderId);
  const stockedLine = stocked.items[0];
  const stockBeforeStage = (await api(`/api/catalog/v3/products/${product.id}`)).json.product.stock;
  const orderStockBeforeStage = stocked.stock_state;
  const lineStockBeforeStage = stockedLine.stock_state;
  let stockProduction = ok(await api(`/api/production/orders/${stockedOrderId}/mode`, { method: 'PATCH', body: { mode: 'item', expectedVersion: stocked.aggregate_version } }));
  stockProduction = ok(await api(`/api/production/orders/${stockedOrderId}/lines/${stockedLine.id}/stage`, { method: 'PATCH', body: { toStage: 'preparo', expectedVersion: stockProduction.aggregate_version } }));
  stocked = await getOrder(stockedOrderId);
  assert.equal((await api(`/api/catalog/v3/products/${product.id}`)).json.product.stock, stockBeforeStage, 'item stage movement does not alter catalog stock');
  assert.equal(stocked.stock_state, orderStockBeforeStage);
  assert.equal(stocked.items[0].stock_state, lineStockBeforeStage);

  const nullableServer = await startTestServer({ env: { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${new URL('./lib/leave-r09-line-stage-null.mjs', import.meta.url).href}` } });
  try {
    const seed = await nullableServer.api('/api/orders', { method: 'POST', body: { customer_name: 'R09 nullable line', items: [{ item_name: 'Existing line', quantity: 1, unit_price_cents: 100 }] } });
    const nullableOrderId = ok(seed).order.id;
    let current = await (async () => (await nullableServer.api('/api/bootstrap')).json.orders.find((row) => row.id === nullableOrderId))();
    ok(await nullableServer.api(`/api/orders/${nullableOrderId}/production-exception`, { method: 'POST', body: { reason: 'R09 null stage fixture' } }), 201);
    let mode = ok(await nullableServer.api(`/api/production/orders/${nullableOrderId}/mode`, { method: 'PATCH', body: { mode: 'item', expectedVersion: current.aggregate_version } }));
    current = await (async () => (await nullableServer.api('/api/bootstrap')).json.orders.find((row) => row.id === nullableOrderId))();
    const added = await nullableServer.api(`/api/orders/${nullableOrderId}`, { method: 'PATCH', body: { items: [...current.items.map(itemPayload), { item_name: 'Nullable new line', quantity: 1, unit_price_cents: 200 }] } });
    ok(added);
    mode = (await nullableServer.api(`/api/production/orders/${nullableOrderId}`)).json;
    const nullableLine = mode.lines.find((line) => line.item_name === 'Nullable new line');
    const advanced = await nullableServer.api(`/api/production/orders/${nullableOrderId}/lines/${nullableLine.id}/stage`, { method: 'PATCH', body: { toStage: 'preparo', expectedVersion: mode.aggregate_version } });
    const after = ok(advanced);
    assert.equal(after.lines.find((line) => line.id === nullableLine.id).production_stage, 'preparo', 'new lines with a null legacy stage can advance');
  } finally { nullableServer.stop(); }
  console.log('R09 item production stages: PASS');
} finally { stop(); }
