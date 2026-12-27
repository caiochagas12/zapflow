import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';
const t = await startTestServer();
try {
  const created = await t.api('/api/orders', { method: 'POST', body: { customer_name: 'Cliente R06', items: [{ item_name: 'Produto R06', quantity: 3, unit_price: 10 }] } });
  assert.equal(created.status, 200, JSON.stringify(created)); const id = created.json.order.id;
  const version = Number(created.json.order.aggregate_version || 1);
  const firstEdit = await t.api(`/api/orders/${id}`, { method: 'PATCH', body: { notes: 'primeira edição', expectedVersion: version } }); assert.equal(firstEdit.status, 200, JSON.stringify(firstEdit));
  const staleEdit = await t.api(`/api/orders/${id}`, { method: 'PATCH', body: { notes: 'edição obsoleta', expectedVersion: version } }); assert.equal(staleEdit.status, 409); assert.equal(staleEdit.json.code, 'ORDER_VERSION_CONFLICT');
  const staleMove = await t.api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: id, toStage: 'preparo', expectedVersion: version } }); assert.equal(staleMove.status, 409); assert.equal(staleMove.json.code, 'ORDER_VERSION_CONFLICT');
  const list = await t.api('/api/operations/orders?q=Cliente%20R06'); assert.equal(list.status, 200, JSON.stringify(list)); assert.equal(list.json.total, 1);
  const ws = await t.api('/api/operations/workspace'); assert.equal(ws.status, 200); assert.ok(ws.json.remainingByProduct.some((x) => x.product === 'Produto R06'));
  const log = await t.api(`/api/orders/${id}/logistics`, { method: 'PATCH', body: { state: 'retirada', expectedDeliveryAt: '2099-01-02', recipient: 'Cliente R06' } }); assert.equal(log.status, 200, JSON.stringify(log)); assert.equal(log.json.order.logistics_state, 'retirada');
  const calendar = await t.api('/api/operations/orders?from=2099-01-01&to=2099-01-31'); assert.equal(calendar.status, 200); assert.ok(calendar.json.orders.some((x) => x.id === id), 'calendar range includes scheduled order');
  const pickup = await t.api('/api/operations/orders?logistics=retirada'); assert.equal(pickup.status, 200); assert.ok(!pickup.json.orders.some((x) => x.id === id), 'pickup filter excludes order without completed production and quality check');
  const dup = await t.api(`/api/orders/${id}/duplicate`, { method: 'POST', body: {} }); assert.equal(dup.status, 201, JSON.stringify(dup)); assert.notEqual(dup.json.order.id, id);
  const productionException = await t.api(`/api/orders/${id}/production-exception`, { method: 'POST', body: { reason: 'Autorização isolada R06 para validar logística' } }); assert.equal(productionException.status, 201, JSON.stringify(productionException));
  const progress = await t.api(`/api/production/orders/${id}/progress`, { method: 'POST', body: { lineId: created.json.order.items[0].id, completedQty: 3, cancelledQty: 0 } }); assert.equal(progress.status, 200, JSON.stringify(progress));
  const movedToPrep = await t.api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: id, toStage: 'preparo', expectedVersion: progress.json.aggregate_version, override: true, reopenCompleted: true } }); assert.equal(movedToPrep.status, 200, JSON.stringify(movedToPrep));
  const movedToQuality = await t.api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: id, toStage: 'conferencia', expectedVersion: movedToPrep.json.entity.aggregate_version, override: true, overrideReason: 'Conferência de retirada R06' } }); assert.equal(movedToQuality.status, 200, JSON.stringify(movedToQuality));
  const delivered = await t.api(`/api/orders/${id}/logistics`, { method: 'PATCH', body: { state: 'entregue', actualDeliveryAt: '2099-01-03', recipient: 'Cliente R06' } }); assert.equal(delivered.status, 200, JSON.stringify(delivered));
  console.log('R06 operations workspace: PASS');
} finally { t.stop(); }
