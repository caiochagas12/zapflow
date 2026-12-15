import assert from 'node:assert/strict';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
try {
  const product = (await api('/api/catalog/v3/products', { method: 'POST', body: { name: 'R03 produto', item_type: 'physical', category: 'R03', price: 20, cost: 5, stock: 20, unit: 'un' } })).json.product;
  const template = await api('/api/production/checklist-templates', { method: 'POST', body: { productId: product.id, name: 'Conferência R03', items: ['Medir', 'Embalar'] } });
  assert.equal(template.status, 201);
  const created = (await api('/api/orders', { method: 'POST', body: { customer_name: 'Cliente R03', payment_terms: 'delivery_100', items: [{ product_id: product.id, quantity: 2 }] } })).json.order;
  const detail = await api(`/api/production/orders/${created.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.lines[0].checklist.length, 1, 'template deve ser instanciado como snapshot');
  assert.equal(detail.json.lines[0].checklist[0].items[0].done, false);
  const blocked = await api(`/api/orders/${created.id}`, { method: 'PATCH', body: { op_stage: 'entrega' } });
  assert.equal(blocked.status, 409, 'pedido incompleto não pode ser entregue');
  const invalid = await api(`/api/production/orders/${created.id}/progress`, { method: 'POST', body: { lineId: detail.json.lines[0].id, completedQty: 3 } });
  assert.equal(invalid.status, 400);
  const progress = await api(`/api/production/orders/${created.id}/progress`, { method: 'POST', body: { lineId: detail.json.lines[0].id, completedQty: 2 } });
  assert.equal(progress.status, 200);
  const blocker = await api(`/api/production/orders/${created.id}/blockers`, { method: 'POST', body: { reason: 'Aguardando conferência' } });
  assert.equal(blocker.status, 201);
  assert.equal((await api(`/api/orders/${created.id}`, { method: 'PATCH', body: { op_stage: 'entrega' } })).status, 409);
  assert.equal((await api(`/api/production/blockers/${blocker.json.blocker.id}`, { method: 'PATCH', body: {} })).status, 200);
  assert.equal((await api(`/api/orders/${created.id}`, { method: 'PATCH', body: { op_stage: 'preparo' } })).status, 200);
  assert.equal((await api(`/api/kanban/move`, { method: 'POST', body: { board: 'operational', entityId: created.id, toStage: 'entrega', override: true, overrideReason: 'Urgência autorizada' } })).status, 200);
  assert.equal((await api(`/api/orders/${created.id}`, { method: 'PATCH', body: { op_stage: 'concluido' } })).status, 200);
  const skipped = (await api(`/api/orders/${created.id}`, { method: 'PATCH', body: { op_stage: 'recebido' } })).status;
  assert.equal(skipped, 409, 'salto sem motivo deve ser recusado');
  const authorizedSkip = await api('/api/kanban/move', { method: 'POST', body: { board: 'operational', entityId: created.id, toStage: 'recebido', override: true, overrideReason: 'Rework autorizado' } });
  assert.equal(authorizedSkip.status, 200);
  const history = (await api(`/api/kanban/history?board=operational&entityId=${created.id}`)).json.history;
  assert.ok(history.some((item) => item.meta?.production), 'movimentos produtivos devem preservar histórico');
  console.log('✅ R03 produção: etapas, salto protegido, progresso por item, bloqueios, checklist snapshot e histórico aprovados.');
} finally { stop(); }
