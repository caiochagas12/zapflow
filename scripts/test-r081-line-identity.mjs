import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { startTestServer } from './lib/servidor-de-teste.mjs';

const { api, stop } = await startTestServer();
const differences = [];
const expectStatus = (label, response, status) => { if (response.status !== status) differences.push(`${label}: expected ${status}, got ${response.status}: ${response.text}`); };
const order = async (id) => (await api('/api/bootstrap')).json.orders.find((row) => row.id === id);
const linePayload = (line) => ({ id: line.id, item_name: line.item_name, product_id: line.product_id, variant_id: line.variant_id, quantity: line.ordered_qty, unit: line.unit, unit_price_cents: line.unit_price_cents });
const create = (name, items) => api('/api/orders', { method: 'POST', body: { customer_name: name, items } });
try {
  const created = await api('/api/orders', { method: 'POST', body: { customer_name: 'R08.1A synthetic', initial_received_cents: 2900, payment_method: 'pix', items: [
    { item_name: 'Line with operations', product_id: 'prod_site', quantity: 2, unit_price_cents: 1200, unit: 'un' },
    { item_name: 'Line with operations', product_id: 'prod_site', quantity: 1, unit_price_cents: 900, unit: 'un' },
    { item_name: 'Line to reprice', quantity: 1, unit_price_cents: 2500, unit: 'un' },
  ] } });
  assert.equal(created.status, 200, created.text);
  const orderId = created.json.order.id;
  let persisted = (await api('/api/bootstrap')).json.orders.find((order) => order.id === orderId);
  const operationalLine = persisted.items.find((line) => line.item_name === 'Line with operations');
  const duplicateLine = persisted.items.filter((line) => line.item_name === 'Line with operations').find((line) => line.id !== operationalLine.id);
  const repricedLine = persisted.items.find((line) => line.item_name === 'Line to reprice');

  const personalization = await api(`/api/orders/${orderId}/lines/${operationalLine.id}/personalizations`, { method: 'POST', body: { unitIndex: 1, specs: { color: 'azul', label: 'synthetic' } } });
  assert.equal(personalization.status, 201, personalization.text);
  const progress = await api(`/api/production/orders/${orderId}/progress`, { method: 'POST', body: { lineId: operationalLine.id, completedQty: 1, cancelledQty: 0 } });
  assert.equal(progress.status, 200, progress.text);
  const exception = await api(`/api/orders/${orderId}/production-exception`, { method: 'POST', body: { reason: 'R08.1B fixture authorization' } });
  assert.equal(exception.status, 201, exception.text);

  const edited = await api(`/api/orders/${orderId}`, { method: 'PATCH', body: { op_stage: 'preparo', items: [
    { item_name: 'Line with operations', product_id: 'prod_site', quantity: 1, unit_price_cents: 900 },
    { id: operationalLine.id, item_name: operationalLine.item_name, quantity: 2, unit_price_cents: 1200 },
    { id: repricedLine.id, item_name: repricedLine.item_name, quantity: 1, unit_price_cents: 2100 },
  ] } });
  assert.equal(edited.status, 200, edited.text);
  persisted = (await api('/api/bootstrap')).json.orders.find((order) => order.id === orderId);
  const idsAfterEdit = persisted.items.map((line) => line.id);
  const personalizations = (await api(`/api/orders/${orderId}/personalizations`)).json.personalizations;
  const production = (await api(`/api/production/orders/${orderId}`)).json;
  const linkedProgress = production.lines.find((line) => line.id === operationalLine.id);
  const observations = {
    idsBefore: [operationalLine.id, repricedLine.id],
    idsAfter: idsAfterEdit,
    personalizationBeforeLine: operationalLine.id,
    personalizationAfterLines: personalizations.map((item) => item.order_line_id),
    progressBeforeLine: operationalLine.id,
    progressAfterLine: linkedProgress?.id ?? null,
    progressAfter: linkedProgress ?? null,
    totalAfter: persisted.total_amount,
    expectedTotalCents: 5400,
    newLineId: persisted.items.find((line) => line.id !== operationalLine.id && line.id !== duplicateLine.id && line.id !== repricedLine.id)?.id,
    duplicateLineId: duplicateLine.id,
    stageAfterCombinedPatch: persisted.op_stage,
  };
  if (!idsAfterEdit.includes(operationalLine.id) || !idsAfterEdit.includes(repricedLine.id) || !idsAfterEdit.includes(duplicateLine.id)) differences.push(`existing line IDs missing after edit: ${JSON.stringify(idsAfterEdit)}`);
  if (!isDeepStrictEqual(personalizations.map((item) => item.order_line_id), [operationalLine.id])) differences.push(`personalization association: expected ${operationalLine.id}, got ${JSON.stringify(personalizations.map((item) => item.order_line_id))}`);
  if (linkedProgress?.id !== operationalLine.id || linkedProgress?.completed_qty !== 1) differences.push(`production progress association/state: ${JSON.stringify(linkedProgress)}`);
  if (persisted.total_amount * 100 !== 5400) differences.push(`total cents: expected 5400, got ${persisted.total_amount * 100}`);
  if (persisted.op_stage !== 'preparo') differences.push(`combined stage not persisted: ${persisted.op_stage}`);
  const freeSeed = await create('R08.1B free removal', [
    { item_name: 'Avulsa sem custo', quantity: 1, unit_price_cents: 100 },
    { item_name: 'Companion free line', quantity: 2, unit_price_cents: 250 },
  ]);
  expectStatus('free removal seed', freeSeed, 200);
  const freeOrderId = freeSeed.json.order.id;
  persisted = await order(freeOrderId);
  const freeLine = persisted.items.find((line) => line.item_name === 'Avulsa sem custo');
  assert.equal(freeLine.product_id, null);
  assert.equal(freeLine.unit_cost_cents, null);
  assert.equal(freeLine.completed_qty, 0);
  assert.equal(freeLine.cancelled_qty, 0);
  assert.equal(freeLine.stock_state, 'none');
  assert.deepEqual((await api(`/api/orders/${freeOrderId}/attachments`)).json.attachments.filter((row) => row.order_line_id === freeLine.id), []);
  assert.deepEqual((await api(`/api/orders/${freeOrderId}/personalizations`)).json.personalizations.filter((row) => row.order_line_id === freeLine.id), []);
  assert.deepEqual((await api(`/api/orders/${freeOrderId}/artwork`)).json.artwork.filter((row) => row.order_line_id === freeLine.id), []);
  const freeBefore = persisted;
  const removeFree = await api(`/api/orders/${freeOrderId}`, { method: 'PATCH', body: { items: freeBefore.items.filter((line) => line.id !== freeLine.id).map(linePayload) } });
  expectStatus('unlinked line removal', removeFree, 200);
  persisted = await order(freeOrderId);
  if (persisted.items.some((line) => line.id === freeLine.id)) differences.push('removed free line still persisted');
  if (!isDeepStrictEqual(persisted.items.map((line) => line.id), freeBefore.items.filter((line) => line.id !== freeLine.id).map((line) => line.id))) differences.push(`free removal changed unrelated IDs: ${JSON.stringify(persisted.items.map((line) => line.id))}`);
  if (persisted.total_amount * 100 !== 500) differences.push(`free removal total: expected 500, got ${persisted.total_amount * 100}`);
  const followup = await api(`/api/orders/${freeOrderId}`, { method: 'PATCH', body: { items: persisted.items.map((line) => ({ ...linePayload(line), unit_price_cents: 300 })) } });
  expectStatus('PATCH after rereading removed line', followup, 200);
  persisted = await order(freeOrderId);
  if (!isDeepStrictEqual(persisted.items.map((line) => line.id), freeBefore.items.filter((line) => line.id !== freeLine.id).map((line) => line.id))) differences.push('followup PATCH changed retained line identity');
  if (persisted.total_amount * 100 !== 600) differences.push(`followup total: expected 600, got ${persisted.total_amount * 100}`);

  persisted = await order(orderId);
  const removeLinked = await api(`/api/orders/${orderId}`, { method: 'PATCH', body: { items: persisted.items.filter((line) => line.id !== operationalLine.id).map(linePayload) } });
  expectStatus('linked line removal', removeLinked, 409);
  if (removeLinked.status !== 409) differences.push(`personalized/progress line removal: ${removeLinked.text}`);
  persisted = await order(orderId);
  if (!persisted.items.some((line) => line.id === operationalLine.id)) differences.push('linked removal changed persisted order');

  const costSeed = await create('R08.1B historical cost protection', [
    { item_name: 'Historical cost', quantity: 1, unit_price_cents: 500, unit_cost_cents: 125 },
    { item_name: 'Keep this line', quantity: 1, unit_price_cents: 300 },
  ]);
  expectStatus('historical cost seed', costSeed, 200);
  const costOrderId = costSeed.json.order.id;
  persisted = await order(costOrderId);
  const costLine = persisted.items.find((line) => line.item_name === 'Historical cost');
  assert.equal(costLine.unit_cost_cents, 125);
  const costRemoval = await api(`/api/orders/${costOrderId}`, { method: 'PATCH', body: { items: persisted.items.filter((line) => line.id !== costLine.id).map(linePayload) } });
  expectStatus('historical cost removal protection', costRemoval, 409);
  const afterCostRemoval = await order(costOrderId);
  if (!afterCostRemoval.items.some((line) => line.id === costLine.id) || afterCostRemoval.total_amount !== persisted.total_amount) differences.push('historical cost rejection changed order state');

  for (const reverse of [false, true]) {
    const one = await api('/api/orders', { method: 'POST', body: { customer_name: `same-product-${reverse}`, items: [{ item_name: 'Repeated', product_id: 'prod_site', quantity: 1, unit_price_cents: 1000 }] } });
    expectStatus('one-line seed', one, 200);
    const originalId = one.json.order.items[0].id;
    const added = { item_name: 'Repeated', product_id: 'prod_site', quantity: 1, unit_price_cents: 1200 };
    const explicit = { id: originalId, item_name: 'Repeated', product_id: 'prod_site', quantity: 1, unit_price_cents: 1000 };
    const res = await api(`/api/orders/${one.json.order.id}`, { method: 'PATCH', body: { items: reverse ? [explicit, added] : [added, explicit] } });
    expectStatus('same-product insertion', res, 200);
    const after = await order(one.json.order.id);
    const addedId = after.items.find((line) => line.unit_price_cents === 1200)?.id;
    if (!addedId || addedId === originalId || !after.items.some((line) => line.id === originalId && line.unit_price_cents === 1000)) differences.push(`same-product insertion identity reverse=${reverse}: ${JSON.stringify(after.items)}`);
  }

  const rollbackServer = await startTestServer({ env: { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --import=${new URL('./lib/fail-r081-line-update.mjs', import.meta.url).href}` } });
  try {
    const rollbackSeed = await rollbackServer.api('/api/orders', { method: 'POST', body: { customer_name: 'R08.1B rollback', items: [{ item_name: 'Rollback trigger', quantity: 1, unit_price_cents: 1000 }] } });
    expectStatus('rollback seed', rollbackSeed, 200);
    const rollbackOrderId = rollbackSeed.json.order.id;
    const authorization = await rollbackServer.api(`/api/orders/${rollbackOrderId}/production-exception`, { method: 'POST', body: { reason: 'R08.1B rollback fixture' } });
    expectStatus('rollback production authorization', authorization, 201);
    const beforeRollback = (await rollbackServer.api('/api/bootstrap')).json.orders.find((row) => row.id === rollbackOrderId);
    const historyBefore = (await rollbackServer.api(`/api/kanban/history?board=operational&entityId=${rollbackOrderId}`)).json.history;
    const rollback = await rollbackServer.api(`/api/orders/${rollbackOrderId}`, { method: 'PATCH', body: { op_stage: 'preparo', items: beforeRollback.items.map((line) => ({ ...linePayload(line), unit_price_cents: 1200 })) } });
    expectStatus('combined move and line failure', rollback, 400);
    const afterRollback = (await rollbackServer.api('/api/bootstrap')).json.orders.find((row) => row.id === rollbackOrderId);
    const historyAfter = (await rollbackServer.api(`/api/kanban/history?board=operational&entityId=${rollbackOrderId}`)).json.history;
    const rollbackState = (row) => ({ op_stage: row.op_stage, aggregate_version: row.aggregate_version, total_amount: row.total_amount, items: row.items.map((line) => ({ id: line.id, item_name: line.item_name, unit_price_cents: line.unit_price_cents, line_total_cents: line.line_total_cents })) });
    if (!isDeepStrictEqual(rollbackState(afterRollback), rollbackState(beforeRollback))) differences.push(`rollback did not restore order state: ${JSON.stringify({ before: rollbackState(beforeRollback), after: rollbackState(afterRollback), response: rollback.text })}`);
    if (!isDeepStrictEqual(historyAfter, historyBefore)) differences.push(`rollback left Kanban history: ${JSON.stringify({ before: historyBefore, after: historyAfter })}`);
  } finally { rollbackServer.stop(); }
  console.log(JSON.stringify({ orderId, observations, differences }, null, 2));
  assert.deepEqual(differences, [], 'Order-line identity regression');
} finally { stop(); }
